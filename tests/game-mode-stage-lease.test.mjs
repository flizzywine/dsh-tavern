// presentation 'stage'：有舞台消费者时，玩法把舞台作为内存租约借走、不渲染页面；否则同 'page'。
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRequire } from 'node:module'
const {createStageStatusPanel} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/status-panel.cjs')
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { createPluginGameModes } from '../tavern-plugin/lib/domain/plugin-game-mode.js'

const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))

test('stage view lends a lease while a consumer is attached and falls back to the page otherwise', async t => {
  const dom = new JSDOM('<div id="root"></div><div id="hud"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let root, hudRoot
  t.after(async () => {
    if (hudRoot) await act(() => hudRoot.unmount())
    if (root) await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })

  let progress, refresh
  const offView = { view: { stage: { dialogue: false, stage: false } } }
  const ballot = Promise.withResolvers()
  const mode = { key: 'card:mode', revision: 3, cursor: 1, length: 2, data: { day: 1 } }
  let version = 0, scene = { actors: [{ name: '凛', emotion: '微笑' }], lines: [{ id: 'l1', speaker: '凛', text: '早。' }] }
  const extensionWatchers = new Set(), views = new Map(), rpcCalls = [], advances = []
  const changed = () => { version += 1; for (const fn of extensionWatchers) fn() }
  const Hud = () => null
  const view = { owner: 'card-plugin', page: true, stage: { scene: () => scene, hud: Hud }, render: () => React.createElement('span', { id: 'page-view' }, 'page view'), lobby: null }
  views.set('card:mode', view)
  const context = vm.createContext({
    React, ReactDOM, Object, Array, Map, Set, Error, window: dom.window, document: dom.window.document, crypto: globalThis.crypto,
    useTavernUiExtensions: () => React.useSyncExternalStore(fn => { extensionWatchers.add(fn); return () => extensionWatchers.delete(fn) }, () => version),
    tavernSessionSignals: { subscribe: (_session, kind, fn) => {
      if (kind === 'plugin-state:@tavern:game-mode-progress') refresh = fn
      return () => {}
    } },
    tavernPluginBoundary: () => props => props.children,
    // 舞台模式 off for this card until a consumer attaches
    liveTavernView: { getSnapshot: () => offView, subscribe: () => () => {} }, stageClientProblem: { get: () => null, subscribe: () => () => {} },
    tavernUiExtensions: { gameModeView: key => views.get(key) }, randomId: () => 'action-' + advances.length,
    rpc: async (_, args) => {
      if (args.op === 'advance') {
        advances.push(args.input)
        if (args.input.refuse) throw new Error('申领单需要主管签字')
        if (args.input.target) {
          await ballot.promise
          mode.revision++
          mode.data = { votes: [...(mode.data.votes || []), args.input.target] }
          return { mode: { ...mode, busy: false } }
        }
        return {}
      }
      rpcCalls.push(args.op)
      return args.op === 'view' ? { mode: { ...mode, busy: Boolean(progress), progress } } : {}
    }
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const Surface = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePage(') + '; TavernGameModeSurface', context)
  const notices = []
  leases.subscribe('s', lease => notices.push(lease && lease.owner))
  const dialog = () => document.querySelector('[aria-label="专属游玩页面"]')

  root = createRoot(document.getElementById('root'))
  await act(() => root.render(React.createElement(Surface, { sessionId: 's', pageHost: true })))
  assert.ok(dialog(), 'no consumer: page fallback like presentation page')
  assert.equal(document.getElementById('page-view').textContent, 'page view')
  assert.equal(leases.get('s'), null)

  const detach = await act(() => leases.attach('s'))
  assert.equal(dialog(), null, 'attached: no page surface')
  const lease = leases.get('s')
  assert.equal(lease.owner, 'card-plugin')
  assert.deepEqual(lease.scene, scene)
  assert.equal(lease.hud, Hud)
  assert.deepEqual(lease.props.data, { day: 1 })
  assert.equal(lease.props.revision, 3)
  assert.equal(typeof lease.props.advance, 'function')
  // the card's own pages read and drive the game through the lease (DshCardPage.game / advance): the HUD's own values and
  // advance, a refusal rejecting with the plugin's reason
  const game = lease.game
  assert.deepEqual({ key: game.key, revision: game.revision, busy: game.busy, data: game.data }, { key: 'card:mode', revision: 3, busy: false, data: { day: 1 } })
  assert.equal(game.data, lease.props.data, 'the very data the HUD gets')
  await act(async () => { assert.equal(await game.advance({ claim: '咖啡机' }), true) })
  await act(async () => { await assert.rejects(game.advance({ refuse: true }), /申领单需要主管签字/) })
  assert.deepEqual(advances, [{ claim: '咖啡机' }, { refuse: true }])
  assert.equal(leases.get('s').props.error, '申领单需要主管签字', 'the HUD shows the same refusal')
  await act(() => leases.get('s').props.resume())
  await act(() => { progress = { text: '还没说完' }; void refresh() })
  assert.deepEqual(leases.get('s').props.progress, progress)
  assert.equal(leases.get('s').props.revision, 3)
  await act(() => { progress = undefined; void refresh() })
  assert.equal(leases.get('s').props.progress, undefined)

  // The ballot waits for the other seats. Until it lands, a repeat via either legacy surface cannot cast it again.
  let firstVote
  await act(() => { firstVote = leases.get('s').props.advance({ target: 2 }) })
  const voting = leases.get('s')
  assert.equal(voting.game.busy, true)
  assert.equal(await voting.props.advance({ target: 2 }), false)
  await assert.rejects(voting.game.advance({ target: 2 }), /玩法正在推进/)
  await act(async () => { ballot.resolve(); assert.equal(await firstVote, true) })
  assert.deepEqual(advances.filter(input => input.target), [{ target: 2 }])
  for (const surface of [leases.get('s').props, leases.get('s').game]) {
    assert.equal(surface.busy, false)
    assert.equal(surface.revision, 4)
    assert.deepEqual(surface.data.votes, [2])
  }
  // the card's own state (a pick) changed: invalidate() evaluates the scene again - same lease owner, no release between, no
  // second read of the game, no re-registration of the view
  const reads = rpcCalls.length, releasesBefore = notices.filter(owner => owner === null).length, versionBefore = version
  const ownScene = { actors: [], lines: [{ id: 'l2', speaker: '凛', text: '选好了。' }] }
  await act(() => { scene = ownScene; leases.get('s').props.invalidate() })
  assert.deepEqual(leases.get('s').scene, ownScene)
  assert.equal(leases.get('s').owner, 'card-plugin')
  assert.equal(notices.filter(owner => owner === null).length, releasesBefore, 'the lease is never let go in between')
  assert.equal(rpcCalls.length, reads, 'the game is not read again')
  assert.equal(version, versionBefore, 'the view is not registered again')
  const staleInvalidate = leases.get('s').props.invalidate
  hudRoot = createRoot(document.getElementById('hud'))
  await act(() => hudRoot.render(React.createElement(lease.props.GameControls)))
  assert.deepEqual([...document.querySelectorAll('#hud button')].map(button => button.textContent), ['停止', '回退一步', '撤销回退'])
  assert.equal(document.querySelector('#hud button:nth-child(2)').disabled, false, 'step back available at cursor 1')

  // Losing the registration unmounts only the admitted renderer: the stage window and its live game both remain.
  let kept, noticesAfterRemoval = 0
  let registered = {owner: 'card-plugin', render: ({capabilities}) => { kept = capabilities.game; return null }}
  context.tavernUiExtensions.stagePanel = () => registered
  context.useTavernCardPluginScopes = () => {}
  const PluginPanel = vm.runInContext(fragment('function TavernStagePluginPanel(', '// The plugins\' pages of the stage') + '; TavernStagePluginPanel', context)
  const panels = createStageStatusPanel({React, window: dom.window, document, leases, PluginPanel})
  await act(() => hudRoot.render(React.createElement(panels.PluginPanel, {sessionId: 's', plugin: 'card-plugin', id: 'rules'})))
  assert.deepEqual(kept.read().data, {votes: [2]})
  const revoked = kept
  revoked.subscribe(() => { noticesAfterRemoval++ })
  await act(() => { registered = null; changed() })
  assert.match(document.getElementById('hud').textContent, /面板已不可用/)
  assert.ok(leases.get('s').game)
  assert.equal(revoked.read(), null)
  await assert.rejects(revoked.advance({target: 3}), /没有在舞台上进行的玩法/)
  const beforePublish = noticesAfterRemoval
  await act(() => { progress = {text: '等待其他座位'}; void refresh() })
  assert.equal(leases.get('s').game.busy, true)
  assert.equal(noticesAfterRemoval, beforePublish)
  await act(() => { progress = undefined; void refresh() })
  assert.deepEqual(advances.filter(input => input.target), [{target: 2}])
  panels.dispose()

  await act(() => { scene = null; changed() })
  assert.equal(leases.get('s'), null, 'scene null releases the lease')
  assert.equal(dialog(), null, 'still attached: the story returns to the stage, not the page')

  await act(() => { scene = { actors: [], lines: [] }; changed() })
  assert.equal(leases.get('s').owner, 'card-plugin')
  await act(() => { views.delete('card:mode'); changed() })
  assert.equal(leases.get('s'), null, 'unregister releases the lease')

  await act(() => { views.set('card:mode', view); changed() })
  assert.equal(leases.get('s').owner, 'card-plugin')
  await act(() => detach())
  assert.equal(leases.get('s'), null, 'detach releases the lease')
  assert.ok(dialog(), 'no consumer again: page returns')

  await act(() => leases.attach('s'))
  assert.equal(leases.get('s').owner, 'card-plugin')
  await act(() => root.unmount()); root = null
  assert.equal(leases.get('s'), null, 'unmount releases the lease')
  await act(() => staleInvalidate())
  assert.equal(leases.get('s'), null, 'an invalidate after the page has gone publishes nothing')
  assert.ok(notices.includes(null) && notices.includes('card-plugin'))
  assert.deepEqual([...new Set(rpcCalls)], ['view'], 'leasing never writes game, chat or stage state')
})

test('an action publishes temporary player-visible progress; only success writes the log', async () => {
  const saves = new Map()
  let started, complete, changed
  const modes = createPluginGameModes({ read: async id => saves.get(id), allowed: async () => {},
    write: async (id, _, doc) => saves.set(id, doc),
    changed: (id, kind) => { if (kind === 'progress') changed?.(id) } })
  modes.register('card', {
    name: 'mode', version: 1, create: () => ({state:{lines:[]}}), project: ({state}) => state,
    async advance({ publishProgress }) {
      publishProgress({text:'draft'})
      started()
      await new Promise(resolve => { complete = resolve })
      publishProgress({text:'finished draft'})
      return { state:{lines:['final']}, events:['final'] }
    },
  })
  const create = async id => modes.execute(id, {op:'create',key:'card:mode'})
  await create('a'); await create('b')
  async function start(revision) {
    const begin = new Promise(resolve => { started = resolve })
    const run = modes.execute('a', {op:'advance',revision})
    await begin
    return {run}
  }
  let notified = new Promise(resolve => { changed = resolve })
  const first = await start(1)
  assert.equal(await notified, 'a')
  assert.equal((await modes.view('a')).progress.text, 'draft')
  assert.equal((await modes.view('b')).progress, undefined)
  assert.equal(saves.get('a').frames.length, 1)
  complete()
  const committed = await first.run
  assert.deepEqual(committed.data.lines, ['final'])
  assert.equal(committed.progress, undefined)
  const second = await start(2)
  modes.stop('a')
  await assert.rejects(second.run, /玩家已停止/)
  complete()
  assert.equal((await modes.view('a')).progress, undefined)
  assert.equal(saves.get('a').frames.length, 2)
})

test('preparing a private decision neither writes nor blocks the human action and is scoped to its revision', async () => {
  let saved, makeDecision, calls = 0, signal
  const modes = createPluginGameModes({ read: async () => saved, write: async (_, __, doc) => { saved = doc }, allowed: async () => {} })
  modes.register('card', {
    name:'vote', version:1, create:() => ({state:{result:null}}), project:({state}) => state,
    prepare(ctx) { calls++; signal = ctx.signal; return new Promise(resolve => { makeDecision = resolve }) },
    async advance({input, prepared}) { return {state:{result:[input, await prepared()]}} },
  })
  await modes.execute('g', {op:'create',key:'card:vote'})
  await Promise.all([modes.prepare('g',1), modes.prepare('g',1)])
  assert.equal(calls, 1, 'renders of the same revision only start one preparation')
  const waiting = await modes.view('g')
  assert.equal(waiting.busy, false)
  assert.equal(waiting.preparing, true)
  assert.deepEqual(waiting.data, {result:null})
  assert.equal(saved.frames.length, 1)
  const submit = modes.execute('g', {op:'advance',revision:1,input:'human'})
  makeDecision('npc')
  assert.deepEqual((await submit).data.result, ['human','npc'])
  assert.equal(calls, 1, 'submitting while NPCs are thinking joins their existing work')
  await modes.prepare('g',1)
  assert.equal(calls, 1, 'a stale revision cannot start more model work')
  await modes.prepare('g',2)
  const stale = signal
  makeDecision('ready but secret')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal((await modes.view('g')).preparing, true, 'the cancel control does not disclose secret readiness')
  await modes.execute('g', {op:'seek',revision:2,cursor:0})
  assert.equal(stale.aborted, true)
  assert.equal((await modes.view('g')).preparing, false)
  assert.equal(saved.frames.length, 2)
})

test('stage leases: release only by the owner; attach is counted and detach is idempotent', async () => {
  const context = vm.createContext({ Object, Array, Map, Set })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  leases.publish('s', { owner: 'a', scene: { actors: [], lines: [] }, props: {} })
  leases.release('s', 'b')
  assert.equal(leases.get('s').owner, 'a')
  leases.release('s', 'a')
  assert.equal(leases.get('s'), null)
  const one = leases.attach('s'), two = leases.attach('s')
  one(); one()
  assert.equal(leases.attached('s'), true)
  two()
  assert.equal(leases.attached('s'), false)
})
