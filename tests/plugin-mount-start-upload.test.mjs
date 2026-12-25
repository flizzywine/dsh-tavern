import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import vm from 'node:vm'
import { sourceFunction } from './fixtures/source-function.mjs'

const client = file => readFileSync(new URL(`../tavern-plugin/src/client/${file}.js`, import.meta.url), 'utf8')
const extensions = client('features/plugin-extensions')
const sidebar = client('features/sidebar')
const script = new vm.Script([
  client('modules/session-compat'), client('features/card-plugins'),
  sourceFunction(extensions, 'createTavernUiExtensions'),
  'const tavernUiExtensions = createTavernUiExtensions(); this.ui = tavernUiExtensions;',
  sourceFunction(extensions, 'findTavernStagePluginPanel'),
  ...['openPlayCard', 'stageOpens', 'whenStageAvailable'].map(name => sourceFunction(sidebar, name))
].join('\n'))

const card = { path: 'cards/upload.json', gameMode: 'uploaded:play' }
function page() {
  const window = new EventTarget()
  window.document = new EventTarget()
  window.document.visibilityState = 'visible'
  const entries = [{ id: 'base', rev: '1' }]
  const created = [], reads = [], gate = Promise.withResolvers()
  let notify, hold = 0, held = false
  const view = () => context.ui.gameModeView(card.gameMode)?.render()
  const context = vm.createContext({
    window, CustomEvent, busy: false, pendingChatImport: null,
    setOpeningCardName() {}, setBusy() {}, setError() {},
    tavernErrorHub: { report() {}, resolve() {} },
    call: async method => { assert.equal(method, 'prepareCardStage'); return { stage: false } },
    async newConversation(game) { created.push([game.path, view()]) },
    async rpc(method) {
      if (method === 'cardPluginScopes') return { scopes: {} }
      assert.equal(method, 'pagePluginGraph')
      // Freeze the answer at request time. The outside upload cannot change a reply in transit.
      const graph = { entries: structuredClone(entries) }
      reads.push(graph.entries.map(row => row.id))
      if (reads.length === hold) { held = true; await gate.promise }
      return { graph, settled: true, scopes: {}, globalOwners: graph.entries.map(row => row.id) }
    }
  })
  script.runInContext(context)
  const sessions = { current: 'old', list: { subscribe(fn) { notify = fn; return () => {} } } }
  const modules = { entries: { async sync(graph) {
    if (graph.entries.some(row => row.id === 'uploaded') && !context.ui.gameModeView(card.gameMode)) {
      const plugin = Object.create(context.ui.service, { ctx: { value: { fiber: { name: 'uploaded' } } } })
      plugin.registerGameModeView({ name: 'play', presentation: 'page', render: () => 'game page' })
    }
  } } }
  context.followTavernPagePlugins({ inject: (_, run) => run({ modules, sessions, effect: fn => fn() }) })
  const changed = () => window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
  return async (trigger, leg) => {
    if (trigger !== 'cold') {
      changed()
      await turn()
      assert.ok(reads.length, 'initial graph was not requested')
    }
    reads.length = 0
    hold = leg
    let lookup
    if (trigger === 'panel') lookup = context.findTavernStagePluginPanel('old', 'base', 'board')
    if (trigger === 'wake') window.dispatchEvent(new Event('online'))
    if (trigger === 'change') changed()
    // Drain immediate RPC continuations. Some clients do not read a graph for every trigger or leg.
    await turn()
    const inFlight = held
    entries.push({ id: 'uploaded', rev: '1' }) // no local change event for importCardUpload
    const start = context.openPlayCard(card)
    await turn()
    gate.resolve()
    await Promise.all([lookup, start])
    const atCreate = [...created], beforeSwitch = [...reads]
    sessions.current = 'new'
    notify()
    await turn()
    return { inFlight, beforeSwitch, atCreate, afterSwitch: view() }
  }
}

for (const trigger of ['cold', 'idle', 'panel', 'wake', 'change']) {
  for (const leg of ['cold', 'idle'].includes(trigger) ? [0] : [1, 2]) {
    test(`outside upload: ${trigger} ${leg || 'start'} must load the game page before creating the chat`, { timeout: 5000 }, async t => {
      const result = await page()(trigger, leg)
      t.diagnostic(JSON.stringify(result))
      assert.deepEqual(result.atCreate, [[card.path, 'game page']], 'a later session switch cannot repair the start order')
      assert.equal(result.afterSwitch, 'game page')
    })
  }
}
