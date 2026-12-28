import { workbenchScript } from './fixtures/workbench-ui.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'

function feature(file, from, until) {
  const source = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  const start = source.indexOf(from), end = source.indexOf(until, start)
  assert.ok(start >= 0 && end > start, file)
  return source.slice(start, end)
}

async function setup(t, initialCard = 'b') {
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.setContent('<main></main><aside></aside>')
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement, DshUi = null
    ${workbenchScript}
    let currentCard = ${JSON.stringify(initialCard)}
    const liveTavernView = { getSnapshot: id => ({ view: { mode: 'card', card: { path: 'cards/' + (id === 'b' ? currentCard : id) } } }) }
    const useLiveTavernView = liveTavernView.getSnapshot, tavernMainSessionId = () => 'b'
    const warnings = [], tavernErrorHub = { report() { warnings.push('shown') }, resolve() { warnings.push('cleared') } }
    const host = { reads: 0, cards: ['cards/a', 'cards/b'], offline: false }
    async function rpc(method) {
      if (method === 'cardPluginScopes') return { scopes: { slot: host.cards } }
      if (method !== 'pagePluginGraph') throw Error(method)
      host.reads++
      if (host.offline) throw Error('offline')
      if (host.gate) await host.gate.promise
      const scopes = { slot: host.cards }
      if (host.installed) scopes.extra = ['cards/b']
      return { settled: true, scopes, globalOwners: ['shared'],
        graph: { entries: [...Object.keys(scopes), 'shared'].map(id => ({ id, rev: '1' })) } }
    }
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', "// The plugins' pages of")}
    ${feature('plugin-extensions', 'let tavernPluginBoundaryClass', '// Per-session index of turns')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    const plugin = name => Object.create(tavernUiExtensions.service, { ctx: { value: { fiber: { name } } } })
    const entries = { async sync(graph) {
      if (graph.entries.some(entry => entry.id === 'extra')) {
        plugin('extra').registerComposerSlot({ id: 'new', render: () => h('button', { id: 'new-choice' }, 'new') })
      }
    } }
    followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => fn(),
      sessions: { list: { subscribe: () => () => {} } } }) })
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    function wake(type = 'visibilitychange') {
      const before = host.reads
      const target = type === 'visibilitychange' ? document : window
      target.dispatchEvent(new Event(type))
      // Join only a refresh the event started. Calling load unconditionally would mask a missing listener.
      if (host.reads === before) throw Error('no refresh on ' + type)
      return Promise.resolve(tavernCardPluginScopes.load()).then(paint)
    }
  ` })
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    await tavernCardPluginScopes.load()
    function Draft({ id }) {
      const [text, set] = React.useState('')
      return h('textarea', { id, value: text, onChange: e => set(e.target.value) })
    }
    plugin('shared').registerComposerSlot({ id: 'draft', render: () => h(Draft, { id: 'global-draft' }) })
    plugin('slot').registerPanel({ id: 'board', title: 'board', stage: true, stageOnly: true,
      render: () => h(Draft, { id: 'card-panel' }) })
    const root = selector => modules['react-dom/client'].createRoot(document.querySelector(selector))
    root('main').render(h(TavernComposerSlot, { sessionId: 'b', useSession: read => read({}) }))
    root('aside').render(h(TavernStagePluginPanel, { sessionId: 'b', plugin: 'slot', id: 'board' }))
  })
  await page.fill('#global-draft', 'global work')
  await page.fill('#card-panel', 'card work')
  return page
}

const snapshot = page => page.evaluate(() => ({
  global: [...document.querySelectorAll('#global-draft')].map(node => node.value),
  card: [...document.querySelectorAll('#card-panel')].map(node => node.value),
  focus: document.activeElement.id, warnings: [...warnings]
}))
const intact = { global: ['global work'], card: ['card work'], focus: 'card-panel', warnings: [] }
const options = { timeout: 15000 }

test('unchanged wake preserves both drafts and focus during the read and after repeated wakes', options, async t => {
  const page = await setup(t)
  assert.deepEqual(await snapshot(page), intact)
  await page.evaluate(async () => {
    host.gate = Promise.withResolvers()
    window.pending = wake()
    await paint()
  })
  const during = await snapshot(page)
  await page.evaluate(async () => {
    host.gate.resolve()
    await window.pending
    await wake('online')
  })
  assert.deepEqual([during, await snapshot(page)], [intact, intact])
})

test('first graph read fails: keep drafts and focus, then remove only the disabled card panel on recovery', options, async t => {
  const page = await setup(t)
  await page.focus('#global-draft')
  await page.evaluate(async () => {
    host.offline = true
    await wake()
  })
  const failed = await snapshot(page)
  await page.evaluate(async () => {
    host.cards = ['cards/a']
    host.offline = false
    await wake('online')
  })
  const recovered = await snapshot(page)
  // A different module graph must still be applied, not mistaken for a scopes-only refresh.
  await page.evaluate(async () => {
    host.offline = true
    await wake()
    host.installed = true
    host.offline = false
    await wake('online')
  })
  assert.equal(await page.locator('#new-choice').count(), 1)
  assert.equal(await page.locator('#card-panel').count(), 0)
  assert.deepEqual([failed, recovered], [
    { ...intact, focus: 'global-draft', warnings: ['shown'] },
    { ...intact, card: [], focus: 'global-draft', warnings: ['shown', 'cleared'] }
  ])
})

test('a final reply arriving while the graph is held reaches each active subscriber exactly once', options, async t => {
  const page = await setup(t)
  const seen = await page.evaluate(async () => {
    const events = { shared: [], slot: [] }
    for (const owner of Object.keys(events)) plugin(owner).watchReply('b', state => {
      if (state.text) events[owner].push([state.text, state.streaming])
    })
    const send = (text, streaming) => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text, streaming })
    send('part', true)
    host.gate = Promise.withResolvers()
    const pending = wake()
    await paint()
    send('final', false)
    host.gate.resolve()
    await pending
    await wake('online')
    return events
  })
  const expected = [['part', true], ['final', false]]
  assert.deepEqual(seen, { shared: expected, slot: expected })
})

test('plot compass keeps the novel tab, pasted 5000 characters and textarea focus on wake', options, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const jsx = (type, props, key) => h(type, key === undefined ? props : { ...props, key })
    modules['react/jsx-runtime'] = { jsx, jsxs: jsx, Fragment: modules.react.Fragment }
    window.__ModuleLoader__ = { load(d) { window.compass = d.factory(name => modules[name] || {}) } }
    tavernUiExtensions.attachHost({ sessions: { scope: id => id }, get: () => null,
      betterSidebar: { registerTab(d) { window.tab = d; return () => {} } } })
  })
  await page.addScriptTag({ path: fileURLToPath(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url)) })
  await page.evaluate(() => {
    const ui = plugin('shared')
    ui.callHost = async () => ({ ok: true, enabled: true })
    ui.watchState = ui.watchTurnState = () => () => {}
    compass.apply({ tavernUi: ui })
    const el = document.body.appendChild(document.createElement('section'))
    modules['react-dom/client'].createRoot(el).render(h(tab.component, { scope: { sessionId: 'b' }, visible: true }))
  })
  await page.locator('[role=tab]').filter({ hasText: '小说' }).first().click()
  await page.locator('button').filter({ hasText: '粘贴' }).first().click()
  const area = page.getByLabel('小说片段内容'), draft = '第一章正文'.repeat(1000)
  await area.fill(draft)
  const selected = () => page.locator('[role=tab][aria-selected=true]').first().innerText()
  const before = await selected()
  assert.match(before, /小说/)
  assert.equal((await area.inputValue()).length, 5000)
  await page.evaluate(() => wake())
  const after = await area.evaluateAll(nodes => nodes.map(node => ({ length: node.value.length, focused: node === document.activeElement })))
  assert.deepEqual({ tab: await selected(), after }, { tab: before, after: [{ length: 5000, focused: true }] })
  assert.equal(await area.inputValue(), draft)
})

for (const mode of ['plain', 'nested', 'equal list then nested', 'switch then nested']) {
  test(`work status during resource refresh: ${mode}`, options, async t => {
    const page = await setup(t, 'a')
    const main = ['main', 'modules/library-events'].map(file => readFileSync(new URL('../tavern-plugin/src/client/' + file + '.js', import.meta.url), 'utf8')).join('\n')
    await page.addScriptTag({ content: sourceFunction(main, 'tavernDataChangeAffects') })
    const result = await page.evaluate(async mode => {
      const listChanges = new Set(), pathChanges = new Set()
      const subscribe = (set, fn) => { set.add(fn); return () => set.delete(fn) }
      const list = { getSnapshot: () => ({ byId: { b: { id: 'b', running: false } } }),
        subscribe: fn => subscribe(listChanges, fn) }
      tavernUiExtensions.attachHost({ sessions: { list } })
      // One session changes cards; the plugin is enabled on both and stays installed.
      liveTavernView.subscribe = (id, fn, paths) => paths.some(path => path[0] === 'card') ? subscribe(pathChanges, fn) : () => {}
      const refresh = () => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', {
        detail: { source: 'resources', kinds: ['cards'] },
      }))
      const ui = plugin('slot'), first = [], second = [], replies = []
      const label = state => [currentCard, state.state, state.turn]
      ui.watchReply('b', state => { if (state.text) replies.push([currentCard, state.text]) })
      ui.watchWorkStatus('b', state => {
        first.push(label(state))
        if (state.state !== 'waiting' || state.turn !== 1 || first.length !== 2) return
        if (mode === 'equal list then nested') for (const fn of [...listChanges]) fn()
        if (mode === 'switch then nested') {
          currentCard = 'b'
          for (const fn of [...pathChanges]) fn()
        }
        if (mode !== 'plain') refresh()
      })
      ui.watchWorkStatus('b', state => second.push(label(state)))
      const send = (turn, text) => tavernUiExtensions.publishReply({ sessionId: 'b', turn, text, busy: true, tool: 'ask_user_question' })
      const before = host.reads
      host.gate = Promise.withResolvers()
      refresh()
      if (host.reads === before || !listChanges.size) throw Error('missing graph read or session list listener')
      const finished = tavernCardPluginScopes.load()
      send(1, 'question A')
      const paused = [first.length, second.length, replies.length]
      host.gate.resolve()
      await finished
      await paint()
      const nestedRead = host.reads > before + 2
      send(2, 'next')
      send(2, 'next')
      return { paused, nestedRead, first, second, replies }
    }, mode)
    const switched = mode === 'switch then nested', card = switched ? 'b' : 'a'
    const idle = ['a', 'idle', 0], waiting = ['a', 'waiting', 1], next = [card, 'waiting', 2]
    assert.deepEqual(result, {
      paused: [1, 1, 0], nestedRead: mode !== 'plain',
      first: [idle, waiting, next], second: switched ? [idle, next] : [idle, waiting, next],
      replies: switched ? [['b', 'next']] : [['a', 'question A'], ['a', 'next']],
    }, JSON.stringify(result))
  })
}
