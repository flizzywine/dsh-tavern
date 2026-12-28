import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createCardPlugins } from '../tavern-plugin/lib/domain/card-plugins.js'
import { castManifestPath } from '../tavern-plugin/lib/domain/cast-assets.js'
import { createPagePluginGraph } from '../tavern-plugin/lib/domain/page-plugin-graph.js'
import { registerRunningUserPlugin } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'

function feature(file, start, end) {
  const text = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  return text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)))
}

async function fixture(t, rebind) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'mount-rebind-')), pluginsDir = join(dataRoot, 'plugins')
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  async function put(file, value) {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(value))
  }
  const slot = { name: 'slot', folder: 'slot', origin: 'card', bound: true, sha256: '1'.repeat(64) }
  const shared = { name: 'shared', folder: 'shared', origin: 'global', bound: false, sha256: '' }
  const plugins = [slot, shared], ids = ['a', 'b']
  for (const { name } of plugins) {
    await put(join(pluginsDir, name, 'package.json'), { name, version: '1.0.0', dsh: { client: { platform: 'web' } } })
  }
  t.after(registerRunningUserPlugin(shared.name, { ...shared, cardIds: [] }))
  let release
  async function bind(card) {
    release?.()
    for (const id of ids) await put(castManifestPath(dataRoot, id), {
      plugins: id === card ? [{ name: slot.name, sha256: slot.sha256, enabled: true }] : []
    })
    await put(join(pluginsDir, slot.folder, '.dsh-card.json'), { cards: [card], sha256: slot.sha256 })
    release = registerRunningUserPlugin(slot.name, { ...slot, cardIds: [card] })
  }
  await bind('b')
  t.after(() => release())
  const cards = createCardPlugins({ dataRoot, pluginsDir, cardPaths: async () => ids })
  let sampled = false
  const cardPlugins = { async scope() {
    const snapshot = await cards.scope()
    if (!sampled) {
      sampled = true
      assert.deepEqual(snapshot.get('slot').cards, ['b'])
      // The old read has completed, but no reply or change notification has reached the page.
      if (rebind) await bind('a')
    }
    return snapshot
  } }
  const service = { graph: () => ({ entries: plugins.map(({ name }) => ({ id: name, rev: '1' })) }),
    clientPath: id => join(pluginsDir, id, 'client.js') }
  const pagePluginGraph = createPagePluginGraph({ modules: () => service, pluginsDir, sync: async () => ({ plugins }), cardPlugins })
  const handlers = createCardHandlers({ pagePluginGraph, cardPlugins })
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  await page.exposeFunction('rpc', method => handlers[method]())
  await page.setContent('<main></main>')
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, main = document.querySelector('main'), root = modules['react-dom/client'].createRoot(main)
    const liveTavernView = {getSnapshot: id => ({view:{mode:'card',card:{path:id}}})}, useLiveTavernView = liveTavernView.getSnapshot
    let current = 'a', notify
    const tavernMainSessionId = () => current, tavernPluginBoundary = () => ({children}) => children
    const tavernErrorHub = {report(){}, resolve(){}}
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', 'function TavernStagePluginPanel(')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    const registered = new Set(), mounted = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.dataset?.plugin) mounted.push(node.textContent)
      }
    }).observe(main, {childList:true, subtree:true})
    const entries = {async sync(graph) {
      for (const {id:name} of graph.entries) if (!registered.has(name)) {
        registered.add(name)
        const plugin = Object.create(tavernUiExtensions.service, {ctx:{value:{fiber:{name}}}})
        plugin.registerComposerSlot({id:'choice',render:({sessionId}) => React.createElement('button',null,name+':'+sessionId)})
      }
    }}
    followTavernPagePlugins({inject:(_,run) => run({modules:{entries},effect:fn=>fn(),
      sessions:{list:{subscribe(fn){notify=fn;return ()=>{}}}}})})
    window.openGame = async id => {
      mounted.length = 0
      if (current === id) window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
      else { current = id; notify() }
      modules['react-dom'].flushSync(() => root.render(React.createElement(TavernComposerSlot,{sessionId:id,useSession:f=>f({})})))
      await tavernCardPluginScopes.load()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { mounted: [...mounted], visible: [...main.querySelectorAll('button')].map(el => el.innerText) }
    }
  ` })
  return { bind, open: id => page.evaluate(id => window.openGame(id), id), async active() {
    assert.ok(sampled)
    return (await cards.scope()).get('slot').cards
  } }
}

test('stable B: same browser revision renders the bound choice and the global choice', async t => {
  const p = await fixture(t, false)
  const frame = await p.open('b')
  assert.deepEqual(await p.active(), ['b'])
  assert.deepEqual(frame.visible, ['slot:b', 'shared:b'])
  assert.ok(frame.mounted.includes('slot:b'))
})

test('rebind B to A during the scope read: no stale B mount, then legitimate A and B mounts recover', async t => {
  const p = await fixture(t, true)
  const frame = await p.open('b')
  assert.deepEqual(await p.active(), ['a'])
  const a = await p.open('a')
  await p.bind('b')
  const b = await p.open('b')
  assert.deepEqual(a.visible, ['slot:a', 'shared:a'])
  assert.deepEqual(b.visible, ['slot:b', 'shared:b'])
  assert.ok(!frame.mounted.includes('slot:b'), JSON.stringify(frame))
  assert.deepEqual(frame.visible, ['shared:b'])
})
