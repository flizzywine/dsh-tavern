import { createPlayerActions } from '../tavern-plugin/lib/domain/player-actions.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createCardLibraryOps } from '../tavern-plugin/lib/domain/card-library-ops.js'
import { createCardPlugins } from '../tavern-plugin/lib/domain/card-plugins.js'
import { createCastAssets } from '../tavern-plugin/lib/domain/cast-assets.js'
import { createPagePluginGraph } from '../tavern-plugin/lib/domain/page-plugin-graph.js'
import { registerRunningUserPlugin, runningUserPlugins } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'

function feature(file, start, end) {
  const text = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  return text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)))
}

async function setup(t, game) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'cross-window-')), pluginsDir = join(dataRoot, 'plugins')
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const paths = { a: 'cards/a.json', b: 'cards/b.json' }, cardIds = Object.values(paths)
  const slot = { name: 'slot', folder: 'slot', origin: 'card', bound: true, sha256: '1'.repeat(64), cardIds }
  const shared = { name: 'shared', folder: 'shared', origin: 'global', bound: false, sha256: '', cardIds: [] }
  const plugins = [slot, shared]
  for (const row of plugins) {
    await mkdir(join(pluginsDir, row.folder), { recursive: true })
    await writeFile(join(pluginsDir, row.folder, 'package.json'), JSON.stringify({ name: row.name, version: '1.0.0', dsh: { client: { platform: 'web' } } }))
    t.after(registerRunningUserPlugin(row.name, { ...row, runtimeName: row.name }))
  }
  // A and B already share the identical installation. Disabling B keeps A's browser bundle and guard alive.
  await writeFile(join(pluginsDir, 'slot', '.dsh-card.json'), JSON.stringify({ cards: cardIds, sha256: slot.sha256 }))
  const castAssets = createCastAssets({ store: createProfileDataStore({ dataRoot }) })
  for (const path of cardIds) await castAssets.setPlugins(path, [{ ...slot, enabled: true }])
  const cardPlugins = createCardPlugins({ dataRoot, pluginsDir, cardPaths: async () => cardIds })
  const { setCardPlugins } = createCardLibraryOps({ castAssets, cardPlugins })
  const service = { graph: () => ({ entries: plugins.map(({ name }) => ({ id: name, rev: '1' })) }),
    clientPath: id => join(pluginsDir, id, 'client.js') }
  const pagePluginGraph = createPagePluginGraph({ modules: () => service, pluginsDir, sync: async () => ({ plugins }), cardPlugins })
  const handlers = createCardHandlers({ pagePluginGraph, cardPlugins, castAssets, setCardPlugins })
  const host = createTavernPluginApi({ runningUserPlugins, cardScope: () => cardPlugins.scope(),
    readTurnState: async sessionId=>({sessionId,turn:0,key:null,settled:true}), resolveGame: async sessionId => ({ sessionId }), cardPathOf: async id => paths[id] })
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const effects = [], chats = Object.fromEntries(Object.entries(paths).map(([id,cardPath])=>[id,{id,cardPath,messages:[]}]))
  host.service.registerPlayerAction.call({ctx:{fiber:{name:'slot'}}},{name:'choose',prepare({gameId,requestId}) {
    effects.push(['prepare',gameId,requestId]); return {text:'pick',prompt:'pick',data:{gameId}}
  }})
  const actions=createPlayerActions({read:async id=>chats[id],prepare:host.preparePlayerAction,
    prompt(sessionId,requestId,userText){
      const input={sessionId,requestId,userText,turn:1}
      const action=actions.actionFor(input,chats[sessionId],null,true)
      effects.push(['prompt',sessionId,action.requestId]);chats[sessionId].messages.push({role:'assistant',playerAction:action})
      actions.finish(input)
    }})
  async function windowFor(phone){
    const page=await browser.newPage({offline:true,viewport:phone?{width:390,height:844}:{width:1366,height:768}})
    await page.exposeFunction('transport',(method,args)=>handlers[method](args))
    await page.setContent('<aside></aside><main></main>')
    await page.addScriptTag({ content: await browserReactScript() + `
    const ReactDOM = modules["react-dom"], React = modules.react, main = document.querySelector('main'), root = modules['react-dom/client'].createRoot(main)
    const paths = ${JSON.stringify(paths)}, liveTavernView = {getSnapshot:id=>({view:{mode:'card',card:{path:paths[id]}}})}
    let current = 'a', notify
    const visible=()=>[...main.querySelectorAll('button')].map(el=>el.innerText)
    const removed = [], warnings = []; window.reads = 0; window.serial = 0
    const rpc = (method,args) => {
      if (method === 'pagePluginGraph') window.reads++
      return transport(method,args)
    }, tavernMainSessionId = () => current
    const useLiveTavernView = liveTavernView.getSnapshot, tavernPluginBoundary = () => ({children}) => children
    const tavernErrorHub = {report(){warnings.push('shown')},resolve(){warnings.push('cleared')}}
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function TavernCardPluginsSection(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', 'function TavernStagePluginPanel(')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    function Toggle() {
      const state = useTavernCardPlugins(paths.b)
      return state.plugins && tavernCardPluginsToggle(state)
    }
    modules['react-dom/client'].createRoot(document.querySelector('aside')).render(React.createElement(Toggle))
    const registered = new Set(), mounted = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes) if(node.dataset?.plugin) removed.push(node.textContent)
      for (const record of records) for (const node of record.addedNodes) if (node.dataset?.plugin) mounted.push(node.textContent)
    }).observe(main,{childList:true,subtree:true})
    const entries = { async sync(graph) {
      for (const {id:name} of graph.entries) if (!registered.has(name)) {
        registered.add(name)
        const plugin = Object.create(tavernUiExtensions.service,{ctx:{value:{fiber:{name}}}})
        plugin.registerComposerSlot({id:'choice',render:({sessionId})=>React.createElement('button',{onClick:()=>window.intent={sessionId,plugin:name,name:'choose',payload:{turn:0},requestId:String(++window.serial)}},name+':'+sessionId)})
      }
    }}
    followTavernPagePlugins({inject:(_,run)=>run({modules:{entries},effect:fn=>fn(),sessions:{list:{subscribe(fn){notify=fn;return ()=>{}}}}})})
    window.frame = async () => {
      await tavernCardPluginScopes.load()
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      return {mounted:[...mounted],visible:[...main.querySelectorAll('button')].map(el=>el.innerText)}
    }
    window.openGame = id => {
      current = id; notify()
      modules['react-dom'].flushSync(()=>root.render(React.createElement(TavernComposerSlot,{sessionId:id,useSession:f=>f({})})))
      return frame()
    }
    window.arm=()=>{
      mounted.length=removed.length=0
      window.updated=new Promise(resolve=>window.addEventListener('dsh-tavern-card-plugins-changed',()=>resolve(frame()),{once:true}))
    }
    window.readState=()=>({visible:visible(),removed:[...removed],mounted:[...mounted],warnings:[...warnings]})
    ` })
    await page.locator('aside button').waitFor()
    const open=id=>page.evaluate(id=>openGame(id),id)
    assert.deepEqual((await open(game)).visible,['slot:b','shared:b'])
    return {page,open,async choose(id){
      await page.getByText('slot:'+id,{exact:true}).click()
      return page.evaluate(()=>window.intent)
    },async toggle(){
      await page.evaluate(()=>arm());await page.locator('aside button').click()
      return page.evaluate(()=>updated)
    }}
  }
  return {pc:await windowFor(false),phone:await windowFor(true),actions,chats,effects}
}

for(const event of ['online','visibilitychange','pageshow']) test('offline phone: '+event+' refreshes mounted choices without a session switch',{timeout:15000},async t=>{
  const {pc,phone,actions,chats,effects}=await setup(t,'b')
  const delayed=await phone.choose('b')
  // Hold the click at the transport boundary. No response or callback from the phone during commit.
  const frozen=await phone.page.context().newCDPSession(phone.page)
  await frozen.send('Page.setWebLifecycleState',{state:'frozen'})
  assert.deepEqual((await pc.toggle()).visible,['shared:b'])
  await assert.rejects(actions.submit(delayed),/只能用于它所在的人物卡|本局关闭/)
  assert.deepEqual(effects,[])
  assert.deepEqual([chats.a.messages,chats.b.messages],[[],[]])
  await frozen.send('Page.setWebLifecycleState',{state:'active'})
  const result=await phone.page.evaluate(async event=>{
    const before = window.reads
    mounted.length = removed.length = 0
    const target=event==='visibilitychange'?document:window
    target.dispatchEvent(event === 'pageshow' ? new PageTransitionEvent(event, {persisted:true}) : new Event(event))
    // Only join a refresh that actually started. frame()/load() would themselves trigger a read.
    if(window.reads!==before) await tavernCardPluginScopes.load()
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    return {reads:window.reads-before,...readState()}
  },event)
  console.log(event,JSON.stringify(result))
  assert.deepEqual((await phone.open('a')).visible,['slot:a','shared:a'])
  assert.equal((await actions.submit(await phone.choose('a'))).data.gameId,'a')
  assert.deepEqual((await phone.open('b')).visible,['shared:b'])
  assert.deepEqual((await pc.toggle()).visible,['slot:b','shared:b'])
  await phone.open('a')
  assert.deepEqual((await phone.open('b')).visible, ['slot:b', 'shared:b'])
  const fresh=await phone.choose('b')
  assert.equal((await actions.submit(fresh)).data.gameId,'b')
  assert.deepEqual(effects,[['prepare','a','2'],['prompt','a','2'],['prepare','b','3'],['prompt','b','3']])
  assert.deepEqual(result.visible,['shared:b'])
  assert.ok(result.reads > 0)
  assert.ok(!result.mounted.includes('slot:b'))
})

for (const failSecond of [false, true]) test(`wake after another window disables B: second read ${failSecond ? 'fails' : 'succeeds'}`, { timeout: 15000 }, async t => {
  const { pc, phone } = await setup(t, 'b')
  const page = phone.page
  await page.evaluate(() => {
    const events = { a: [], b: [], global: [] }
    for (const [id, session, name] of [['a', 'a', 'slot'], ['b', 'b', 'slot'], ['global', 'b', 'shared']]) {
      const plugin = Object.create(tavernUiExtensions.service, { ctx: { value: { fiber: { name } } } })
      plugin.watchReply(session, state => { if (state.text) events[id].push(state.text) })
    }
    window.sample = text => {
      for (const sessionId of ['a', 'b']) tavernUiExtensions.publishReply({ sessionId, text, turn: 1 })
      return structuredClone(events)
    }
  })
  assert.deepEqual(await page.evaluate(() => sample('before')), { a: ['before'], b: ['before'], global: ['before'] })
  assert.deepEqual((await pc.toggle()).visible, ['shared:b'])
  const result = await page.evaluate(async failSecond => {
    const request = window.transport, replies = []
    const held = Promise.withResolvers(), gate = Promise.withResolvers()
    window.transport = async (method, args) => {
      const reply = await request(method, args)
      if (method === 'pagePluginGraph') {
        replies.push(reply)
        if (replies.length === 2) { held.resolve(); await gate.promise }
      }
      return reply
    }
    const before = window.reads
    window.dispatchEvent(new Event('online'))
    if (window.reads === before) throw Error('wake did not refresh the graph')
    const finished = tavernCardPluginScopes.load()
    await held.promise
    const pending = sample('pending')
    if (failSecond) gate.reject(Error('offline'))
    else gate.resolve()
    await finished
    const after = sample('after')
    window.transport = request
    await frame()
    return { first: replies[0].scopes.slot, pending, after, recovered: sample('recovered') }
  }, failSecond)
  const expected = (...texts) => ({ a: texts, b: ['before'], global: texts })
  assert.deepEqual(result, {
    first: ['cards/a.json'], pending: expected('before', 'pending'), after: expected('before', 'pending', 'after'),
    recovered: expected('before', 'pending', 'after', 'recovered'),
  }, JSON.stringify(result))
})
