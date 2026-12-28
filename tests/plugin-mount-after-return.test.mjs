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

async function run(t, disableB) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'after-return-')), pluginsDir = join(dataRoot, 'plugins')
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
    resolveGame: async sessionId => ({ sessionId }), cardPathOf: async id => paths[id] })
  host.service.handle.call({ ctx: { fiber: { name: 'slot' } } }, 'slot/choice', () => true)
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  // Control transport delivery only. Both handlers have returned before either reply reaches the client.
  const sampled = Promise.withResolvers(), committed = Promise.withResolvers()
  const deliverRead = Promise.withResolvers(), deliverWrite = Promise.withResolvers()
  let held = false
  await page.exposeFunction('transport', async (method, args, applied) => {
    const reply = structuredClone(await handlers[method](args))
    if (applied && reply.scopes && !held) {
      held = true
      sampled.resolve(reply.scopes.slot)
      await deliverRead.promise
    }
    if (method === 'setCardPlugins') {
      committed.resolve(reply.plugins[0].enabled)
      await deliverWrite.promise
    }
    return reply
  })
  await page.setContent('<aside></aside><main></main>')
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, main = document.querySelector('main'), root = modules['react-dom/client'].createRoot(main)
    const paths = ${JSON.stringify(paths)}, liveTavernView = {getSnapshot:id=>({view:{mode:'card',card:{path:paths[id]}}})}
    let current = 'a', notify, applied = false
    const rpc = (method,args) => transport(method,args,applied), tavernMainSessionId = () => current
    const useLiveTavernView = liveTavernView.getSnapshot, tavernPluginBoundary = () => ({children}) => children
    const tavernErrorHub = {report(){},resolve(){}}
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
      for (const record of records) for (const node of record.addedNodes) if (node.dataset?.plugin) mounted.push(node.textContent)
    }).observe(main,{childList:true,subtree:true})
    const entries = { async sync(graph) {
      for (const {id:name} of graph.entries) if (!registered.has(name)) {
        registered.add(name)
        const plugin = Object.create(tavernUiExtensions.service,{ctx:{value:{fiber:{name}}}})
        plugin.registerComposerSlot({id:'choice',render:({sessionId})=>React.createElement('button',null,name+':'+sessionId)})
      }
      applied = true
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
    window.changed = new Promise(resolve=>window.addEventListener('dsh-tavern-card-plugins-changed',()=>resolve(),{once:true}))
  ` })
  const toggle = page.locator('aside button')
  await toggle.waitFor()
  const opening = page.evaluate(() => window.openGame('b'))
  assert.deepEqual(await sampled.promise, cardIds)
  if (disableB) {
    await toggle.click()
    assert.equal(await committed.promise, false)
    assert.deepEqual((await cardPlugins.scope()).get('slot').cards, [paths.a])
    await assert.rejects(host.callHandler('slot/choice', { gameId: 'b' }), /本局关闭/)
  } else assert.equal(await host.callHandler('slot/choice', { gameId: 'b' }), true)
  deliverRead.resolve()
  const before = await opening
  deliverWrite.resolve()
  if (disableB) {
    const after = await page.evaluate(async () => { await window.changed; return window.frame() })
    assert.deepEqual(after.visible, ['shared:b'])
    assert.deepEqual((await page.evaluate(() => window.openGame('a'))).visible, ['slot:a', 'shared:a'])
    assert.equal(await host.callHandler('slot/choice', { gameId: 'a' }), true)
  }
  return before
}

test('stable B: a delayed reply still mounts both the shared card choice and global choice', { timeout: 15000 }, async t => {
  const frame = await run(t, false)
  assert.deepEqual(frame.visible, ['slot:b', 'shared:b'])
  assert.ok(frame.mounted.includes('slot:b'))
})

test('afterReturn: disabling B after the snapshot must not mount its stale choice before the toggle response', { timeout: 15000 }, async t => {
  const frame = await run(t, true)
  assert.ok(!frame.mounted.includes('slot:b'), JSON.stringify(frame))
  assert.deepEqual(frame.visible, ['shared:b'])
})
