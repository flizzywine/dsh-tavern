import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'

function feature(file, from, until) {
  const source = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  const start = source.indexOf(from), end = source.indexOf(until, start)
  assert.ok(start >= 0 && end > start, file)
  return source.slice(start, end)
}

const options = { timeout: 15000 }
async function setup(t, { stage = false } = {}) {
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
    const host = { cards: ['cards/b'], settled: true, installed: false }
    async function rpc(method) {
      const scopes = { slot: host.cards }
      if (method === 'cardPluginScopes') return { scopes }
      if (method !== 'pagePluginGraph') throw Error(method)
      if (host.installed) scopes.extra = ['cards/b']
      const graph = { entries: [...Object.keys(scopes), 'shared'].map(id => ({ id, rev: '1' })) }
      const reply = host.settled ? { graph, settled: true, scopes, globalOwners: ['shared'] } : { graph, settled: false }
      // Freeze a complete reply, not the host state used by the next read.
      if (host.gate) { host.held = true; await host.gate.promise }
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
      if (graph.entries.some(entry => entry.id === 'extra')) {
        plugin('extra').registerComposerSlot({ id: 'new', render: () => h('button', { id: 'installed' }, 'new') })
      }
    } }
    followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => fn(),
      sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const query = () => findTavernStagePluginPanel(current, 'slot', 'board')
    const wake = () => window.dispatchEvent(new Event('online'))
    const changed = () => window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    const snapshot = () => ({ drafts: [...document.querySelectorAll('textarea')].map(node => [node.id, node.value]),
      focus: document.activeElement.id, installed: document.querySelectorAll('#installed').length })
    const dock = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const panel = modules['react-dom/client'].createRoot(document.querySelector('aside'))
    function render() {
      dock.render(h(TavernComposerSlot, { sessionId: current, useSession: read => read({}) }))
      panel.render(h(window.StagePanel || TavernStagePluginPanel, { sessionId: current, plugin: 'slot', id: 'board' }))
    }
  ` })
  if (stage) await installStage(page)
  await page.evaluate(async () => {
    changed()
    await tavernCardPluginScopes.load()
    function Draft({ id }) {
      const [text, set] = React.useState('')
      return h('textarea', { id, value: text, onChange: e => set(e.target.value) })
    }
    plugin('shared').registerComposerSlot({ id: 'draft', render: () => h(Draft, { id: 'global-draft' }) })
    plugin('slot').registerPanel({ id: 'board', title: 'board', stage: true, stageOnly: true,
      render: window.StagePanel ? ({ capabilities }) => {
        React.useEffect(() => watchGame(capabilities.game), [capabilities.game])
        return h(Draft, { id: 'card-panel' })
      } : () => h(Draft, { id: 'card-panel' }) })
    render()
  })
  await page.fill('#global-draft', 'global work')
  await page.fill('#card-panel', 'card work')
  return page
}

for (const mode of ['idle', 'unsettled', 'wake in flight']) {
  for (const focus of ['global-draft', 'card-panel']) test(`panel lookup: ${mode}, preserve ${focus} focus and final reply`, options, async t => {
    const page = await setup(t)
    await page.focus('#' + focus)
    const result = await page.evaluate(async mode => {
      const seen = { shared: [], slot: [] }
      for (const owner of Object.keys(seen)) plugin(owner).watchReply('b', state => {
        if (state.text) seen[owner].push([state.text, state.streaming])
      })
      const reply = (text, streaming) => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text, streaming })
      reply('part', true)
      host.settled = mode !== 'unsettled'
      host.gate = Promise.withResolvers()
      if (mode === 'wake in flight') {
        wake()
        if (!host.held) throw Error('wake did not reach the graph transport')
      }
      const opening = query()
      await paint()
      const during = snapshot()
      reply('final', false)
      host.gate.resolve()
      const found = await opening
      await paint()
      const after = snapshot()
      host.settled = true
      wake()
      await tavernCardPluginScopes.load()
      await paint()
      return { during, after, recovered: snapshot(), title: found?.title, seen }
    }, mode)
    const intact = { drafts: [['global-draft', 'global work'], ['card-panel', 'card work']], focus, installed: 0 }
    const replies = [['part', true], ['final', false]]
    assert.deepEqual(result, { during: intact, after: intact, recovered: intact, title: 'board',
      seen: { shared: replies, slot: replies } })
  })
}

for (const change of ['switch', 'install']) test(`panel lookup cannot downgrade ${change} while a wake is pending`, options, async t => {
  const page = await setup(t)
  const result = await page.evaluate(async change => {
    host.gate = Promise.withResolvers()
    wake()
    if (!host.held) throw Error('missing held wake')
    const first = query()
    if (change === 'switch') {
      current = 'a'; notify(); render()
    } else changed()
    host.settled = false
    const next = query()
    wake()
    await paint()
    const forced = snapshot()
    host.gate.resolve()
    const [, blocked] = await Promise.all([first, next, tavernCardPluginScopes.load()])
    await paint()
    const pending = snapshot()
    host.settled = true
    host.installed = change === 'install'
    wake()
    await tavernCardPluginScopes.load()
    const panel = await query()
    await paint()
    return { forced, blocked, pending, final: snapshot(), found: !!panel }
  }, change)
  assert.equal(result.blocked, null)
  assert.deepEqual(result.forced.drafts, [])
  assert.deepEqual(result.pending.drafts, [])
  assert.equal(result.found, change === 'install')
  assert.equal(result.final.installed, change === 'install' ? 1 : 0)
  assert.deepEqual(result.final.drafts, change === 'switch' ? [['global-draft', '']] : [['global-draft', ''], ['card-panel', '']])
})

test('a late wake and panel queries cannot restore a disabled panel or its reply subscription', options, async t => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const seen = [], mounts = []
    plugin('slot').watchReply('b', state => { if (state.text) seen.push(state.text) })
    const reply = text => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text })
    reply('before')
    host.gate = Promise.withResolvers()
    wake()
    if (!host.held) throw Error('missing held wake')
    const opening = query()
    host.cards = []
    changed()
    await paint()
    const disabled = snapshot()
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.id === 'card-panel' || node.querySelector?.('#card-panel')) mounts.push('card')
      }
    }).observe(document.querySelector('aside'), { childList: true, subtree: true })
    host.gate.resolve()
    await Promise.all([opening, tavernCardPluginScopes.load()])
    host.settled = false
    const pending = await query()
    reply('pending')
    host.settled = true
    wake()
    await tavernCardPluginScopes.load()
    const settled = await query()
    reply('after')
    await paint()
    return { disabled, pending, settled, mounts, seen, final: snapshot() }
  })
  assert.ok(!result.disabled.drafts.some(([id]) => id === 'card-panel'))
  assert.deepEqual([result.pending, result.settled, result.mounts, result.seen], [null, null, [], ['before']])
  assert.deepEqual(result.final.drafts.map(([id]) => id), ['global-draft'])
})

async function installStage(page) {
  const main = ['main', 'modules/library-events'].map(file => readFileSync(new URL('../tavern-plugin/src/client/' + file + '.js', import.meta.url), 'utf8')).join('\n')
  const stage = readFileSync(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/status-panel.cjs', import.meta.url), 'utf8')
  await page.addScriptTag({ content: `
    ${sourceFunction(main, 'tavernDataChangeAffects')}
    ${sourceFunction(stage, 'createStageStatusPanel')}
    const listeners = new Set(), updates = []
    let revision = 1, peak = 0, game, stop
    const leases = {
      get: () => ({ game: { key: 'play', revision, data: {} } }),
      subscribe(id, fn) {
        const deliver = () => fn()
        listeners.add(deliver)
        peak = Math.max(peak, listeners.size)
        return () => listeners.delete(deliver)
      }
    }
    window.StagePanel = createStageStatusPanel({ React, window, document, PluginPanel: TavernStagePluginPanel, leases }).PluginPanel
    function watchGame(api) {
      game = api
      listen()
      return () => stop()
    }
    function listen() { stop = game.subscribe(value => updates.push(value?.revision)) }
    function push() { revision++; for (const notify of [...listeners]) notify() }
    function hold(source) {
      host.held = false
      host.gate = Promise.withResolvers()
      window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', { detail: { source, kinds: ['cards'] } }))
      if (!host.held) throw Error('refresh did not reach the graph transport')
    }
    async function release() {
      host.gate.resolve()
      host.gate = null
      await tavernCardPluginScopes.load()
    }
  ` })
}

for (const source of ['resources', 'worldbooks']) for (const resubscribe of [false, true]) {
  test(`focused stage panel: ${source}, ${resubscribe ? 'replace' : 'keep'} subscription while checking access`, options, async t => {
    const page = await setup(t, { stage: true })
    await page.click('#card-panel')
    const result = await page.evaluate(async ({ source, resubscribe }) => {
      await paint()
      const input = document.activeElement
      push()
      hold(source)
      await paint()
      if (resubscribe) { stop(); listen() }
      push()
      const pending = [game.read(), input === document.activeElement, updates.slice()]
      await release()
      await paint()
      const restored = [game.read()?.revision, document.activeElement === input, listeners.size]
      updates.length = 0
      push()
      await paint()
      const received = updates.slice()
      stop()
      push()
      return { pending, restored, received, peak, remaining: listeners.size, afterStop: updates }
    }, { source, resubscribe })
    assert.deepEqual(result, {
      pending: [null, true, [2]], restored: [3, true, 1], received: [4], peak: 1, remaining: 0, afterStop: [4],
    })
  })
}

for (const id of ['card-panel', 'global-draft']) for (const mode of ['single', 'double', 'move focus']) {
  test(`card refresh: ${id}, ${mode}, preserve selection without stealing focus`, options, async t => {
    const page = await setup(t, { stage: true })
    await page.click('#' + id)
    const before = await page.evaluate(async ({ id, mode }) => {
      const input = document.getElementById(id)
      input.setSelectionRange(2, 6, 'backward')
      await paint()
      const value = input.value
      document.body.appendChild(document.createElement('input')).id = 'other'
      hold('cards')
      await paint()
      await release()
      // Observe the revealed editor before the first restoration frame, then hold
      // the second graph across that frame without yielding to another task.
      if (!input.getClientRects().length) throw Error('first refresh did not reveal the editor')
      if (mode !== 'single') hold('cards')
      await paint()
      return value
    }, { id, mode })
    if (mode === 'move focus') await page.click('#other')
    const after = await page.evaluate(async ({ id, mode }) => {
      if (mode !== 'single') await release()
      await paint()
      const input = document.getElementById(id)
      return [document.activeElement.id, input.value, input.selectionStart, input.selectionEnd, input.selectionDirection]
    }, { id, mode })
    assert.deepEqual(after, [mode === 'move focus' ? 'other' : id, before, 2, 6, 'backward'])
  })
}
