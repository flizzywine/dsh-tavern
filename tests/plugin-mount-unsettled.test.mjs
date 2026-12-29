import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createPlayerActions } from '../tavern-plugin/lib/domain/player-actions.js'

function feature(file, from, until) {
  const source = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  const start = source.indexOf(from), end = source.indexOf(until, start)
  assert.ok(start >= 0 && end > start, file)
  return source.slice(start, end)
}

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
  await page.setContent('<main></main>')
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    let current = 'b', notify
    const tavernMainSessionId = () => current
    const liveTavernView = { getSnapshot: id => ({ view: { mode: 'card', card: { path: 'cards/' + id } } }) }
    const useLiveTavernView = liveTavernView.getSnapshot
    const warnings = [], tavernErrorHub = { report() { warnings.push('shown') }, resolve() { warnings.push('cleared') } }
    const net = { reads: 0, cards: ['cards/b'], ids: ['shared', 'slot'] }
    async function rpc(method) {
      if (method === 'cardPluginScopes') return { scopes: { slot: net.cards } }
      if (method !== 'pagePluginGraph') throw Error(method)
      const n = ++net.reads
      if (n === net.holdAt) {
        net.arrived.resolve()
        await net.release.promise
      }
      if (n >= net.offlineFrom) {
        net.trace.push('offline')
        throw Error('offline')
      }
      const graph = { entries: net.ids.map(id => ({ id, rev: '1' })) }
      // The host does not attach scopes or global owners to an unsettled graph.
      if (net.pending || n === net.unsettledAt) return { graph, settled: false }
      const scopes = {}
      if (net.ids.includes('slot')) scopes.slot = net.cards
      if (net.ids.includes('extra')) scopes.extra = ['cards/b']
      net.trace?.push({ ids: [...net.ids], cards: scopes.slot?.slice() ?? null })
      return { graph, settled: true, globalOwners: ['shared'], scopes }
    }
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', 'function TavernStagePluginPanel(')}
    ${feature('plugin-extensions', 'let tavernPluginBoundaryClass', '// Per-session index of turns')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    const plugin = name => Object.create(tavernUiExtensions.service, { ctx: { value: { fiber: { name } } } })
    const registered = new Map(), seen = { shared: [], slot: [] }
    function Draft({ name, sessionId }) {
      const [text, set] = React.useState('')
      return h(React.Fragment, null,
        h('textarea', { id: name, value: text, onChange: e => set(e.target.value) }),
        h('button', { onClick: () => { window.intent = { plugin: name, sessionId, name: 'choose', payload: { turn: 0 }, requestId: 'old' } } }, name + ':' + sessionId))
    }
    const entries = { async sync(graph) {
      for (const [name, remove] of registered) if (!graph.entries.some(row => row.id === name)) {
        remove(); registered.delete(name)
      }
      for (const { id: name } of graph.entries) if (!registered.has(name)) {
        registered.set(name, plugin(name).registerComposerSlot({ id: 'draft', render: ({ sessionId }) => h(Draft, { name, sessionId }) }))
      }
    } }
    followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => fn(),
      sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
    const render = () => ReactDOM.flushSync(() => root.render(h(TavernComposerSlot, { sessionId: current, useSession: read => read({}) })))
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const pulse = () => document.dispatchEvent(new Event('visibilitychange'))
    const reply = text => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text, streaming: false })
    const snapshot = () => ({ drafts: [...document.querySelectorAll('textarea')].map(el => [el.id, el.value]),
      focus: document.activeElement.id, buttons: [...document.querySelectorAll('button')].map(el => el.textContent) })
    function wake() {
      const before = net.reads
      pulse()
      if (net.reads === before) throw Error('wake did not start a graph read')
      return Promise.resolve(tavernCardPluginScopes.load()).then(paint)
    }
    function hold(offset) {
      net.holdAt = net.reads + offset
      net.arrived = Promise.withResolvers()
      net.release = Promise.withResolvers()
      window.pendingWake = wake()
      return net.arrived.promise
    }
  ` })
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    await tavernCardPluginScopes.load()
    render()
    for (const name of Object.keys(seen)) plugin(name).watchReply('b', state => {
      if (state.text) seen[name].push(state.text)
    })
  })
  await page.fill('#shared', 'global work')
  await page.fill('#slot', 'card work')
  return page
}

for (const read of [1, 2]) test(`same graph unsettled at read ${read}: drafts, focus and both subscriptions survive`, options, async t => {
  const page = await setup(t)
  const result = await page.evaluate(async read => {
    const before = snapshot()
    net.unsettledAt = net.reads + read
    await wake()
    if (net.reads < net.unsettledAt) throw Error('unsettled reply not exercised')
    const during = snapshot()
    reply('during')
    await wake()
    reply('after')
    return { before, during, after: snapshot(), seen }
  }, read)
  const intact = { drafts: [['shared', 'global work'], ['slot', 'card work']], focus: 'slot', buttons: ['shared:b', 'slot:b'] }
  assert.deepEqual(result, { before: intact, during: intact, after: intact,
    seen: { shared: ['during', 'after'], slot: ['during', 'after'] } })
})

for (const change of ['switch', 'install']) test(`${change} clears old mounts before a held wake returns and wins over later wakes`, options, async t => {
  const page = await setup(t)
  const result = await page.evaluate(async change => {
    net.pending = true
    await hold(1)
    if (change === 'switch') {
      current = 'a'; notify(); render()
    } else {
      window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    }
    pulse(); pulse()
    await paint()
    const forced = snapshot()
    net.release.resolve()
    await window.pendingWake
    const unsettled = snapshot()
    net.pending = false
    if (change === 'install') net.ids.push('extra')
    await wake()
    return { forced, unsettled, after: snapshot() }
  }, change)
  for (const state of [result.forced, result.unsettled]) {
    assert.deepEqual(state.drafts, [])
    assert.deepEqual(state.buttons, [])
  }
  assert.deepEqual(result.after.buttons, change === 'switch' ? ['shared:a'] : ['shared:b', 'slot:b', 'extra:b'])
  assert.ok(result.after.drafts.every(([, value]) => value === ''))
})

for (const removed of [false, true]) test(`disable between two reads, module removed=${removed}: no old action, next wake converges`, options, async t => {
  const page = await setup(t)
  const scope = { cards: ['cards/b'] }, effects = [], chat = { id: 'b', cardPath: 'cards/b', messages: [] }
  const host = createTavernPluginApi({
    runningUserPlugins: new Map([['slot', { runtimeName: 'slot', origin: 'card' }]]),
    cardScope: async () => new Map([['slot', scope]]), cardPathOf: async () => chat.cardPath,
    resolveGame: async sessionId => ({ sessionId }), readTurnState: async sessionId => ({ sessionId, turn: 0, settled: true })
  })
  host.service.registerPlayerAction.call({ ctx: { fiber: { name: 'slot' } } }, { name: 'choose', prepare() {
    effects.push('prepare'); return { text: 'pick', prompt: 'pick', data: {} }
  } })
  const actions = createPlayerActions({ read: async () => chat, prepare: host.preparePlayerAction,
    prompt(sessionId, requestId) {
      effects.push('prompt'); chat.messages.push({ role: 'assistant' }); actions.finish({ sessionId, requestId })
    } })
  assert.equal(await host.pluginInGame('slot', 'b'), true)
  await page.getByText('slot:b', { exact: true }).click()
  const old = await page.evaluate(() => window.intent)
  await page.evaluate(() => hold(2))
  scope.cards = []
  await page.evaluate(async removed => {
    net.cards = []
    if (removed) net.ids = ['shared']
    net.release.resolve()
    await window.pendingWake
  }, removed)
  await assert.rejects(actions.submit(old), /只能用于它所在的人物卡|本局关闭/)
  assert.deepEqual([effects, chat.messages], [[], []])
  const after = await page.evaluate(async () => { await wake(); return snapshot() })
  assert.deepEqual(after.buttons, ['shared:b'])
})

for (const mode of ['removed', 'extra module', 'queued offline', 'queued offline without revocation']) {
  test(`new replies before another wake: ${mode}`, options, async t => {
    const page = await setup(t)
    const queued = mode.startsWith('queued'), revoked = mode !== 'queued offline without revocation'
    const result = await page.evaluate(async ({ mode, queued, revoked }) => {
      net.cards = ['cards/a', 'cards/b']
      await wake()
      const a = []
      plugin('slot').watchReply('a', state => { if (state.text) a.push(state.text) })
      function publish(text) {
        tavernUiExtensions.publishReply({ sessionId: 'a', turn: 1, text })
        reply(text)
      }
      publish('before')
      net.trace = []
      net.holdAt = net.reads + (queued ? 1 : 2)
      net.arrived = Promise.withResolvers()
      net.release = Promise.withResolvers()
      const before = net.reads
      window.dispatchEvent(new Event('online'))
      if (net.reads === before) throw Error('online did not start a graph read')
      const finished = tavernCardPluginScopes.load()
      await net.arrived.promise
      if (revoked) net.cards = ['cards/a']
      if (queued) {
        net.offlineFrom = net.reads + 1
        pulse()
      } else {
        net.ids = mode === 'removed' ? ['shared'] : ['shared', 'slot', 'extra']
      }
      net.release.resolve()
      await finished
      // No recovery read: check the live subscriptions, not the eventual button layout.
      publish('fresh')
      return { trace: net.trace, a, b: seen.slot, global: seen.shared }
    }, { mode, queued, revoked })
    const both = { ids: ['shared', 'slot'], cards: ['cards/a', 'cards/b'] }
    const onlyA = { ids: ['shared', 'slot'], cards: ['cards/a'] }
    const changed = mode === 'removed' ? { ids: ['shared'], cards: null } : { ...onlyA, ids: [...onlyA.ids, 'extra'] }
    const all = ['before', 'fresh']
    assert.deepEqual(result, {
      trace: queued ? [revoked ? onlyA : both, 'offline', 'offline', 'offline'] : [both, changed],
      a: mode === 'removed' ? ['before'] : all, b: revoked ? ['before'] : all, global: all,
    }, JSON.stringify(result))
  })
}
