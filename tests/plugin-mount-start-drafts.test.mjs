import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { sourceFunction } from './fixtures/source-function.mjs'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

function feature(file, from, until) {
  const source = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  const start = source.indexOf(from), end = source.indexOf(until, start)
  assert.ok(start >= 0 && end > start, file)
  return source.slice(start, end)
}

const sidebar = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
const options = { timeout: 15000 }
async function setup(t) {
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
    let current = 'b', notify
    const liveTavernView = { getSnapshot: id => ({ view: { mode: 'card', card: { path: 'cards/' + id } } }) }
    const useLiveTavernView = liveTavernView.getSnapshot, tavernMainSessionId = () => current
    const tavernErrorHub = { report() {}, resolve() {} }
    const host = { cards: ['cards/b'], reads: 0, installed: false }
    async function rpc(method) {
      const scopes = { slot: host.cards }
      if (method === 'cardPluginScopes') return { scopes }
      if (method !== 'pagePluginGraph') throw Error(method)
      if (host.installed) scopes.extra = ['cards/c']
      const graph = { entries: [...Object.keys(scopes), 'shared'].map(id => ({ id, rev: '1' })) }
      const reply = { graph, settled: true, scopes, globalOwners: ['shared'] }
      // Freeze a complete reply, not the host state used by the next read.
      if (++host.reads === host.hold) { host.held = true; await host.gate.promise }
      return reply
    }
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', '// Created on first use: React')}
    ${feature('plugin-extensions', 'let tavernPluginBoundaryClass', '// Per-session index of turns')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    const plugin = name => Object.create(tavernUiExtensions.service, { ctx: { value: { fiber: { name } } } })
    const entries = { async sync(graph) {
      if (graph.entries.some(entry => entry.id === 'extra') && !tavernUiExtensions.gameModeView('extra:play')) {
        // Module activation is asynchronous; let React commit any intermediate permission change.
        await paint()
        host.activating = snapshot()
        if (host.onActivate) host.onActivate()
        plugin('extra').registerGameModeView({ name: 'play', presentation: 'page', render: () => 'game page' })
        plugin('extra').registerComposerSlot({ id: 'new', render: () => h('button', { id: 'installed' }, 'new') })
      }
    } }
    followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => fn(),
      sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const query = () => findTavernStagePluginPanel(current, 'slot', 'board')
    const wake = () => window.dispatchEvent(new Event('online'))
    const changed = () => window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    let busy = false
    const pendingChatImport = null, setOpeningCardName = () => {}, setBusy = value => { busy = value }, setError = () => {}
    const call = async () => ({ stage: false }), starts = []
    const preparePlayConversation = async card => starts.push(['form', card.path])
    const newConversation = async card => starts.push(['create', card.path, tavernUiExtensions.gameModeView(card.gameMode)?.render()])
    ${['openPlayCard', 'stageOpens', 'whenStageAvailable'].map(name => sourceFunction(sidebar, name)).join('\n')}
    const start = () => openPlayCard({ path: 'cards/c', gameMode: 'extra:play', hasOpeningForm: !host.installed })
    const snapshot = () => ({ drafts: [...document.querySelectorAll('textarea')].map(node => [node.id, node.value]),
      focus: document.activeElement.id, selection: [document.activeElement.selectionStart, document.activeElement.selectionEnd],
      installed: document.querySelectorAll('#installed').length })
    const dock = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const panel = modules['react-dom/client'].createRoot(document.querySelector('aside'))
    function render() {
      dock.render(h(TavernComposerSlot, { sessionId: current, useSession: read => read({}) }))
      panel.render(h(TavernStagePluginPanel, { sessionId: current, plugin: 'slot', id: 'board' }))
    }
  ` })
  await page.evaluate(async () => {
    changed()
    await tavernCardPluginScopes.load()
    function Draft({ id }) {
      const [text, set] = React.useState('')
      return h('textarea', { id, value: text, onChange: e => set(e.target.value) })
    }
    plugin('shared').registerComposerSlot({ id: 'draft', render: () => h(Draft, { id: 'global-draft' }) })
    plugin('slot').registerPanel({ id: 'board', title: 'board', stage: true, stageOnly: true,
      render: () => h(Draft, { id: 'card-panel' }) })
    render()
  })
  await page.fill('#global-draft', 'global work')
  await page.fill('#card-panel', 'card work')
  return page
}

const overlap = ['idle', 'panel', 'wake']
for (const mode of ['unchanged form', 'upload', 'upload during activation']) {
  for (const trigger of overlap) for (const focus of ['global-draft', 'card-panel']) {
    test(`start: ${mode}, ${trigger}, preserve ${focus} until the game actually changes`, options, async t => {
      const page = await setup(t)
      const result = await page.evaluate(async ({ mode, trigger, focus }) => {
        const input = document.getElementById(focus)
        input.focus()
        input.setSelectionRange(2, 6)
        const before = snapshot()
        const replies = { shared: [], slot: [] }
        for (const name of Object.keys(replies)) plugin(name).watchReply('b', state => {
          if (state.text) replies[name].push([state.text, state.streaming])
        })
        const say = (text, streaming) => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text, streaming })
        say('part', true)
        host.gate = Promise.withResolvers()
        host.hold = host.reads + (trigger === 'wake' ? 2 : 1)
        const opening = trigger === 'panel' ? query() : trigger === 'wake' ? wake() : null
        await paint()
        if (trigger !== 'idle' && !host.held) throw Error('missing in-flight graph')
        host.installed = mode !== 'unchanged form'
        if (mode === 'upload during activation') host.onActivate = () => say('final', false)
        const pending = start()
        await paint()
        if (!host.held) throw Error('start did not reach graph transport')
        const waiting = snapshot(), premature = [...starts]
        if (!host.onActivate) say('final', false)
        host.gate.resolve()
        await Promise.all([opening, pending])
        await paint()
        const after = snapshot()
        wake()
        await tavernCardPluginScopes.load()
        await paint()
        return { before, waiting, premature, activating: host.activating, after, recovered: snapshot(), starts, replies }
      }, { mode, trigger, focus })
      const intact = { drafts: [['global-draft', 'global work'], ['card-panel', 'card work']],
        focus, selection: [2, 6], installed: 0 }
      const expected = [['part', true], ['final', false]]
      const uploaded = mode !== 'unchanged form'
      assert.deepEqual(result.premature, [])
      assert.deepEqual(result.starts, uploaded ? [['create', 'cards/c', 'game page']] : [['form', 'cards/c']])
      assert.deepEqual(result, { before: intact, waiting: intact, premature: [], activating: uploaded ? intact : undefined,
        after: intact, recovered: intact, starts: result.starts, replies: { shared: expected, slot: expected } })
    })
  }
}

for (const change of ['disable', 'switch']) test(`start: ${change} supersedes a held lookup without restoring B`, options, async t => {
  const page = await setup(t)
  const result = await page.evaluate(async change => {
    host.gate = Promise.withResolvers()
    host.hold = host.reads + 1
    const opening = query()
    await paint()
    if (!host.held) throw Error('missing held lookup')
    host.installed = true
    const pending = start()
    if (change === 'disable') {
      const finish = tavernCardPluginScopes.beginToggle('cards/b')
      host.cards = []
      finish()
    } else {
      current = 'a'
      notify()
      render()
    }
    wake()
    await paint()
    const waiting = snapshot(), restored = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.id === 'card-panel' || node.querySelector?.('#card-panel')) restored.push('card')
      }
    }).observe(document.querySelector('aside'), { childList: true, subtree: true })
    host.gate.resolve()
    await Promise.all([pending, opening])
    await paint()
    const settled = snapshot()
    const found = await query()
    await paint()
    return { waiting, settled, after: snapshot(), restored, found, starts }
  }, change)
  assert.deepEqual(result.starts, [['create', 'cards/c', 'game page']])
  assert.deepEqual(result.restored, [])
  assert.equal(result.found, null)
  for (const state of [result.waiting, result.settled, result.after]) {
    assert.ok(!state.drafts.some(([id]) => id === 'card-panel'))
    assert.equal(state.installed, 0)
  }
  assert.deepEqual(result.after.drafts.map(([id]) => id), ['global-draft'])
})
