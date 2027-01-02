import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createPluginHandlers } from '../tavern-plugin/lib/rpc/plugins.js'
import { UNDO_TURNS, MAX_FRAMES } from '../tavern-plugin/lib/domain/plugin-game-mode.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()

function memoryStore() {
  const files = new Map()
  return {
    async readJson(name) {
      return files.has(name) ? structuredClone(files.get(name)) : null
    },
    async updateJson(name, fn) {
      const next = fn(files.has(name) ? structuredClone(files.get(name)) : null)
      files.set(name, structuredClone(next))
      return next
    },
    async remove(name) {
      files.delete(name)
    },
    raw: files,
  }
}

function createHarness({
  store = memoryStore(),
  cardPathByGame = { 'game-1': 'cards/linwei.json', 'game-2': 'cards/other.json' },
  cardGameModeByGame = { 'game-1': 'card-engine:roommate', 'game-2': '' },
  cardScopes = new Map([
    ['card-engine', { cards: ['cards/linwei.json'] }],
    ['card-other', { cards: ['cards/other.json'] }],
  ]),
  origins = new Map([
    ['card-engine', { origin: 'card', runtimeName: 'card-engine' }],
    ['opening-studio', { origin: 'global', runtimeName: 'opening-studio' }],
    ['card-other', { origin: 'card', runtimeName: 'card-other' }],
  ]),
  disabledByGame = new Map(),
  busyGames = new Set(),
} = {}) {
  const ctx = new cordis.Context()
  const data = createPluginData({ store })
  const games = new Map(Object.keys(cardPathByGame).map(id => [id, { sessionId: id, chatId: 'chat:' + id }]))
  const published = []

  const api = createTavernPluginApi({
    ctx,
    data,
    resolveGame: async id => games.get(id) || null,
    readTurn: async () => null,
    readLatestSettledTurn: async () => null,
    readPendingTurn: async () => null,
    cardPathOf: async id => cardPathByGame[id] || null,
    cardGameModeOf: async id => cardGameModeByGame[id] || '',
    cardScope: async () => cardScopes,
    runningUserPlugins: origins,
    loaderOrigin: () => 'host',
    readActivity: async id => ({ generating: busyGames.has(id), settling: false }),
    publishState: (gameId, plugin, name) => published.push({ gameId, plugin, name }),
    readGameSettings: async () => ({}),
    updateGameSettings: async () => ({}),
  })
  ctx.provide('tavern', api.service)

  async function setDisabled(gameId, pluginIds) {
    const chatId = games.get(gameId).chatId
    await data.updateSettings(chatId, next => { next.disabled = [...pluginIds] })
    disabledByGame.set(gameId, new Set(pluginIds))
  }

  function mountPlugin(name, applyFn) {
    return ctx.plugin({ name, inject: ['tavern'], apply: applyFn })
  }

  return { ctx, api, data, store, games, published, setDisabled, mountPlugin, stop: () => ctx.registry?.clear?.() }
}

test('gameModeHandoff: registration validates handoff shape and non-handoff modes fail closed', { skip: !cordis }, async t => {
  const h = createHarness()
  t.after(() => h.stop())
  let targetTavern, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })

  assert.equal(consumerTavern.capabilities.gameModeHandoff, 1)

  const base = {
    name: 'roommate',
    title: '同居女友',
    version: 1,
    create: () => ({ state: { day: 1 } }),
    advance: ({ state }) => ({ state }),
    project: ({ state }) => ({ day: state.day }),
  }

  assert.throws(() => targetTavern.gameMode({ ...base, handoff: 'bad' }), /handoff 必须为对象/)
  assert.throws(() => targetTavern.gameMode({ ...base, handoff: { contractVersion: 0, initialize: () => {} } }), /contractVersion/)
  assert.throws(() => targetTavern.gameMode({ ...base, handoff: { contractVersion: 1 } }), /initialize/)
  assert.throws(() => targetTavern.gameMode({ ...base, handoff: { contractVersion: 1, initialize: () => {}, supports: 123 } }), /supports/)
  assert.throws(() => targetTavern.gameMode({ ...base, handoff: { contractVersion: 1, initialize: () => {}, deferAutoStart: 'yes' } }), /deferAutoStart/)

  // Register plain mode without handoff
  targetTavern.gameMode(base)

  const resolved = await consumerTavern.gameModeHandoff.resolve({ gameId: 'game-1' })
  assert.deepEqual(resolved, {
    supported: false,
    reason: 'HANDOFF_UNSUPPORTED',
    gameModeKey: 'card-engine:roommate',
    engine: { pluginId: 'card-engine', gameMode: 'roommate', version: 1 },
    adapter: null,
  })

  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:abc', payload: { x: 1 } },
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_UNSUPPORTED'
  )

  await assert.rejects(
    () => consumerTavern.gameModeHandoff.readback({ gameId: 'game-1' }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_NOT_FOUND'
  )
})

test('gameModeHandoff: full resolve -> initialize -> readback lifecycle, restart persistence, idempotency, and conflict fail-closed', { skip: !cordis }, async t => {
  const store = memoryStore()
  const h = createHarness({ store })
  t.after(() => h.stop())
  let targetTavern, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })

  let initCalls = 0
  const registerTarget = tavern => tavern.gameMode({
    name: 'roommate',
    title: '同居女友',
    version: 2,
    create: () => ({ state: { day: 1, source: 'default' } }),
    advance: ({ state, input }) => ({ state: { ...state, day: state.day + 1, last: input } }),
    project: ({ state }) => ({ day: state.day, scene: state.scene }),
    handoff: {
      contractVersion: 1,
      supports({ snapshot }) {
        if (snapshot?.payload?.unsupported) return { supported: false, reason: 'UNSUPPORTED_PAYLOAD' }
        return { supported: true, reason: null }
      },
      async initialize({ snapshot }) {
        initCalls++
        return {
          state: { day: 1, scene: snapshot.payload.scene, secret: 'server-only', vars: snapshot.payload.vars },
          events: [{ type: 'handoff-init' }],
          slotIds: ['protagonist', 'scene', 'variables', 'scene'],
          unsupportedFields: ['weather.fog'],
        }
      },
    },
  })
  registerTarget(targetTavern)

  // Version mismatch in resolve & initialize
  const mismatch = await consumerTavern.gameModeHandoff.resolve({ gameId: 'game-1', contractVersion: 2 })
  assert.equal(mismatch.supported, false)
  assert.equal(mismatch.reason, 'CONTRACT_VERSION_MISMATCH')
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      contractVersion: 2,
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap1', payload: { scene: 'bookstore' } },
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_VERSION_MISMATCH'
  )

  // Adapter supports() rejection
  const rejected = await consumerTavern.gameModeHandoff.resolve({
    gameId: 'game-1',
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:bad', payload: { unsupported: true } },
  })
  assert.equal(rejected.supported, false)
  assert.equal(rejected.reason, 'UNSUPPORTED_PAYLOAD')

  // Resolve succeeds
  const resolved = await consumerTavern.gameModeHandoff.resolve({
    gameId: 'game-1',
    contractVersion: 1,
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap1', payload: { scene: 'bookstore', vars: { mood: 8 } } },
  })
  assert.deepEqual(resolved, {
    supported: true,
    reason: null,
    gameModeKey: 'card-engine:roommate',
    engine: { pluginId: 'card-engine', gameMode: 'roommate', version: 2 },
    adapter: { contractVersion: 1 },
  })

  // Initialize commits initial frame
  const accepted = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: resolved.gameModeKey,
    contractVersion: 1,
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap1', payload: { scene: 'bookstore', vars: { mood: 8 } } },
    requestId: 'handoff:req-1',
  })
  assert.equal(initCalls, 1)
  assert.equal(accepted.accepted, true)
  assert.equal(accepted.gameModeKey, 'card-engine:roommate')
  assert.deepEqual(accepted.engine, { pluginId: 'card-engine', gameMode: 'roommate', version: 2 })
  assert.deepEqual(accepted.adapter, { contractVersion: 1 })
  assert.equal(accepted.snapshotDigest, 'sha256:snap1')
  assert.match(accepted.stateDigest, /^sha256:[0-9a-f]{64}$/)
  assert.equal(accepted.revision, 1)
  assert.equal(accepted.currentRevision, 1)
  assert.deepEqual(accepted.slotIds, ['protagonist', 'scene', 'variables'])
  assert.deepEqual(accepted.unsupportedFields, ['weather.fog'])
  assert.equal('state' in accepted, false, 'raw state must never be leaked to consumer')

  // Public view reflects initialized state without leaking secret
  const view = await h.api.gameModes.view('game-1')
  assert.deepEqual(view.data, { day: 1, scene: 'bookstore' })

  // Idempotent retry with same requestId + snapshotDigest does not re-run initialize
  const retried = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: resolved.gameModeKey,
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap1', payload: { scene: 'bookstore', vars: { mood: 8 } } },
    requestId: 'handoff:req-1',
  })
  assert.equal(initCalls, 1)
  assert.deepEqual(retried, accepted)

  // Different snapshotDigest conflicts
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      gameModeKey: resolved.gameModeKey,
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap2', payload: { scene: 'park' } },
      requestId: 'handoff:req-2',
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_CONFLICT'
  )

  // Different requestId with same snapshotDigest conflicts
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      gameModeKey: resolved.gameModeKey,
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:snap1', payload: { scene: 'bookstore' } },
      requestId: 'handoff:req-other',
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_CONFLICT'
  )

  // Advance the game to revision 2, then verify readback from a fresh host instance (simulating restart)
  await h.api.gameModes.execute('game-1', { op: 'advance', revision: 1, input: 'walk' })
  h.stop()

  const restarted = createHarness({ store })
  t.after(() => restarted.stop())
  let targetTavern2, consumerTavern2
  await restarted.mountPlugin('card-engine', ctx => { targetTavern2 = ctx.tavern })
  await restarted.mountPlugin('opening-studio', ctx => { consumerTavern2 = ctx.tavern })
  registerTarget(targetTavern2)

  const proof = await consumerTavern2.gameModeHandoff.readback({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshotDigest: 'sha256:snap1',
  })
  assert.equal(initCalls, 1, 'readback must not re-run initialize')
  assert.equal(proof.snapshotDigest, accepted.snapshotDigest)
  assert.equal(proof.stateDigest, accepted.stateDigest)
  assert.equal(proof.revision, 1)
  assert.equal(proof.currentRevision, 2)
  assert.deepEqual(proof.slotIds, ['protagonist', 'scene', 'variables'])
  assert.deepEqual(proof.unsupportedFields, ['weather.fog'])

  // Readback mismatch fails closed
  await assert.rejects(
    () => consumerTavern2.gameModeHandoff.readback({ gameId: 'game-1', snapshotDigest: 'sha256:wrong' }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_MISMATCH'
  )
})

test('gameModeHandoff: disabled plugin, scope isolation, existing non-handoff game, busy turn, and project() failure rollback', { skip: !cordis }, async t => {
  const h = createHarness()
  t.after(() => h.stop())
  let targetTavern, consumerTavern, otherCardTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })
  await h.mountPlugin('card-other', ctx => { otherCardTavern = ctx.tavern })

  let breakProject = true
  targetTavern.gameMode({
    name: 'roommate',
    title: '同居女友',
    version: 1,
    create: () => ({ state: { ok: true } }),
    advance: ({ state }) => ({ state }),
    project: ({ state }) => {
      if (breakProject) throw new Error('broken projection')
      return { ok: state.ok }
    },
    handoff: {
      contractVersion: 1,
      initialize: () => ({ state: { ok: true } }),
    },
  })

  // Card-scoped plugin for another card cannot access game-1
  await assert.rejects(
    () => otherCardTavern.gameModeHandoff.resolve({ gameId: 'game-1' }),
    err => err.code === 'TAVERN_PLUGIN_SCOPE'
  )

  // project() failure rolls back cleanly without leaving any persisted mode
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:broken', payload: {} },
    }),
    /broken projection/
  )
  assert.equal(await h.api.gameModes.active('game-1'), false)

  // Target plugin out of card scope (game-2 uses cards/other.json) fails closed
  breakProject = false
  const outOfScope = await consumerTavern.gameModeHandoff.resolve({ gameId: 'game-2', gameModeKey: 'card-engine:roommate' })
  assert.equal(outOfScope.supported, false)
  assert.equal(outOfScope.reason, 'PLUGIN_DISABLED')
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-2',
      gameModeKey: 'card-engine:roommate',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:disabled', payload: {} },
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_UNAVAILABLE'
  )

  // Aborted signal fails closed without persisting state
  const ac = new AbortController()
  ac.abort(new Error('cancelled-by-caller'))
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:aborted', payload: {} },
      signal: ac.signal,
    }),
    /cancelled-by-caller/
  )
  assert.equal(await h.api.gameModes.active('game-1'), false)

  // Busy turn rejection
  const hBusy = createHarness({ busyGames: new Set(['game-1']) })
  t.after(() => hBusy.stop())
  let busyTarget, busyConsumer
  await hBusy.mountPlugin('card-engine', ctx => { busyTarget = ctx.tavern })
  await hBusy.mountPlugin('opening-studio', ctx => { busyConsumer = ctx.tavern })
  busyTarget.gameMode({
    name: 'roommate', title: '同居女友', version: 1,
    create: () => ({ state: {} }), advance: ({ state }) => ({ state }), project: ({ state }) => state,
    handoff: { contractVersion: 1, initialize: () => ({ state: {} }) },
  })
  await assert.rejects(
    () => busyConsumer.gameModeHandoff.initialize({
      gameId: 'game-1',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:busy', payload: {} },
    }),
    err => err.code === 'TAVERN_GAME_MODE_BUSY'
  )

  // Existing game started via normal create() cannot be overwritten by handoff
  await h.api.gameModes.execute('game-1', { op: 'create', key: 'card-engine:roommate' })
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.initialize({
      gameId: 'game-1',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:late', payload: {} },
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_CONFLICT'
  )
})

test('gameModeHandoff: autoStart suppression via reserve(), deferAutoStart, and in-flight busy state', { skip: !cordis }, async t => {
  const h = createHarness()
  t.after(() => h.stop())
  let targetTavern, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  const consumerFork = h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })
  await consumerFork

  let finishInit
  const initStarted = new Promise(resolve => {
    targetTavern.gameMode({
      name: 'roommate',
      title: '同居女友',
      version: 1,
      create: ({ input }) => ({ state: { input } }),
      advance: ({ state }) => ({ state }),
      project: ({ state }) => state,
      handoff: {
        contractVersion: 1,
        async initialize({ snapshot }) {
          resolve()
          await new Promise(done => { finishInit = done })
          return { state: { from: snapshot.payload } }
        },
      },
    })
  })

  const handlers = createPluginHandlers({
    str: v => String(v || ''),
    pluginApi: h.api,
    cardGameModeOf: async id => id === 'game-1' ? 'card-engine:roommate' : '',
  })

  // Before reserve: autoStart is active
  const before = await handlers.gameMode({ sessionId: 'game-1', op: 'list' })
  assert.equal(before.start, 'card-engine:roommate')
  assert.equal(before.modes[0].handoff.contractVersion, 1)

  // reserve() suppresses autoStart until released
  const release = consumerTavern.gameModeHandoff.reserve({ gameId: 'game-1' })
  const reserved = await handlers.gameMode({ sessionId: 'game-1', op: 'list' })
  assert.equal(reserved.start, '')
  release()
  const afterRelease = await handlers.gameMode({ sessionId: 'game-1', op: 'list' })
  assert.equal(afterRelease.start, 'card-engine:roommate')

  // Unloading the reserving plugin automatically releases the autoStart hold
  consumerTavern.gameModeHandoff.reserve({ gameId: 'game-1' })
  assert.equal((await handlers.gameMode({ sessionId: 'game-1', op: 'list' })).start, '')
  await consumerFork.dispose()
  assert.equal((await handlers.gameMode({ sessionId: 'game-1', op: 'list' })).start, 'card-engine:roommate')

  // Re-mount consumer and check in-flight initialize suppresses autoStart & sets busy: true
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })
  const initPromise = consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:inflight', payload: { ok: 1 } },
  })
  await initStarted
  const duringInit = await handlers.gameMode({ sessionId: 'game-1', op: 'list' })
  assert.equal(duringInit.start, '')
  assert.equal(duringInit.busy, true)

  finishInit()
  const proof = await initPromise
  assert.equal(proof.accepted, true)
})

test('gameModeHandoff: deferAutoStart suppresses autoStart in list without requiring reserve()', { skip: !cordis }, async t => {
  const h = createHarness()
  t.after(() => h.stop())
  let targetTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })

  targetTavern.gameMode({
    name: 'roommate',
    title: '同居女友',
    version: 1,
    create: ({ input }) => ({ state: { input } }),
    advance: ({ state }) => ({ state }),
    project: ({ state }) => state,
    handoff: {
      contractVersion: 1,
      deferAutoStart: true,
      initialize: ({ snapshot }) => ({ state: { from: snapshot.payload } }),
    },
  })

  const handlers = createPluginHandlers({
    str: v => String(v || ''),
    pluginApi: h.api,
    cardGameModeOf: async id => id === 'game-1' ? 'card-engine:roommate' : '',
  })

  const listed = await handlers.gameMode({ sessionId: 'game-1', op: 'list' })
  assert.equal(listed.start, '')
  assert.deepEqual(listed.modes[0].handoff, { contractVersion: 1, deferAutoStart: true })

  // Custom input via create still works (e.g. from lobby.start(input))
  const created = await handlers.gameMode({ sessionId: 'game-1', op: 'create', key: 'card-engine:roommate', input: { seed: 42 } })
  assert.deepEqual(created.mode.data, { input: { seed: 42 } })
})

test('gameModeHandoff: mid-flight game removal aborts cleanly, tampered state fails readback, and ambiguous target fails closed', { skip: !cordis }, async t => {
  const store = memoryStore()
  const h = createHarness({
    store,
    cardGameModeByGame: { 'game-1': '', 'game-2': '' },
  })
  t.after(() => h.stop())
  let targetA, targetB, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetA = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })
  await h.mountPlugin('card-other', ctx => { targetB = ctx.tavern })

  let releaseInflight
  const started = new Promise(resolve => {
    targetA.gameMode({
      name: 'mode-a',
      title: 'A',
      version: 1,
      create: () => ({ state: {} }),
      advance: ({ state }) => ({ state }),
      project: ({ state }) => state,
      handoff: {
        contractVersion: 1,
        async initialize({ snapshot }) {
          resolve()
          await new Promise(done => { releaseInflight = done })
          return { state: { v: snapshot.payload } }
        },
      },
    })
  })

  // Mid-flight game removal aborts without leaving partial state
  const pending = consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:removed', payload: { x: 1 } },
  })
  await started
  h.api.gameRemoved('game-1')
  releaseInflight()
  await assert.rejects(() => pending, /停止玩法/)
  assert.equal(await h.api.gameModes.active('game-1'), false)

  // Tampered persisted state fails readback digest check
  targetA.gameMode({
    name: 'mode-fast',
    title: 'Fast',
    version: 1,
    create: () => ({ state: {} }),
    advance: ({ state }) => ({ state }),
    project: ({ state }) => state,
    handoff: {
      contractVersion: 1,
      initialize: ({ snapshot }) => ({ state: { ok: snapshot.payload.ok } }),
    },
  })
  const proof = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: 'card-engine:mode-fast',
    snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:fast', payload: { ok: 1 } },
  })
  assert.equal(proof.accepted, true)

  // Corrupt persisted frame 0 state directly in store
  const chatId = h.games.get('game-1').chatId
  const currentDoc = await h.data.readMode(chatId)
  currentDoc.frames[0].state.ok = 999
  await h.data.writeMode(chatId, currentDoc.revision, currentDoc)
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.readback({ gameId: 'game-1' }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_MISMATCH'
  )

  // Ambiguous target without dsh_tavern.gameMode or gameModeKey fails closed
  const ambiguous = await consumerTavern.gameModeHandoff.resolve({ gameId: 'game-1' })
  assert.equal(ambiguous.supported, false)
  assert.equal(ambiguous.reason, 'AMBIGUOUS_TARGET')

  // Suppress unused variable warning
  assert.ok(targetB)
})

test('gameModeHandoff: readback, restart recovery, and idempotent initialize survive >30-turn undo window pruning', { skip: !cordis }, async t => {
  const store = memoryStore()
  const h = createHarness({ store })
  t.after(() => h.stop())
  let targetTavern, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })

  let initCalls = 0
  const registerTarget = tavern => tavern.gameMode({
    name: 'roommate',
    title: '同居女友',
    version: 2,
    create: () => ({ state: { day: 1, source: 'default' } }),
    advance: ({ state, input }) => ({ state: { ...state, day: state.day + 1, last: input } }),
    project: ({ state }) => ({ day: state.day, scene: state.scene }),
    handoff: {
      contractVersion: 1,
      async initialize({ snapshot }) {
        initCalls++
        return {
          state: { day: 1, scene: snapshot.payload.scene, secret: 'server-only', vars: snapshot.payload.vars },
          events: [{ type: 'handoff-init' }],
          slotIds: ['protagonist', 'scene'],
          unsupportedFields: ['weather.fog'],
        }
      },
    },
  })
  registerTarget(targetTavern)

  const snapshot = { schemaVersion: 1, snapshotDigest: 'sha256:long-game', payload: { scene: 'bookstore', vars: { mood: 8 } } }
  const accepted = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    contractVersion: 1,
    snapshot,
    requestId: 'handoff:long-1',
  })
  assert.equal(initCalls, 1)
  assert.equal(accepted.revision, 1)
  assert.equal(accepted.currentRevision, 1)

  // Advance 34 times (turn 35, revision 35) so the initial frame (turn 1) is pruned by fitWindow()
  const totalAdvances = UNDO_TURNS + 4
  for (let i = 1; i <= totalAdvances; i++) {
    await h.api.gameModes.execute('game-1', { op: 'advance', revision: i, input: `step-${i}` })
  }
  const expectedRevision = 1 + totalAdvances

  const chatId = h.games.get('game-1').chatId
  const prunedDoc = await h.data.readMode(chatId)
  assert.equal(prunedDoc.frames.length, MAX_FRAMES)
  assert.equal(prunedDoc.frames.some(frame => frame.id === prunedDoc.handoff.frameId), false, 'initial frame should be pruned from window')

  // Direct readback succeeds with original digests and latest currentRevision
  const proof = await consumerTavern.gameModeHandoff.readback({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshotDigest: 'sha256:long-game',
  })
  assert.equal(proof.accepted, true)
  assert.equal(proof.snapshotDigest, accepted.snapshotDigest)
  assert.equal(proof.stateDigest, accepted.stateDigest)
  assert.equal(proof.revision, 1)
  assert.equal(proof.currentRevision, expectedRevision)
  assert.deepEqual(proof.slotIds, ['protagonist', 'scene'])
  assert.deepEqual(proof.unsupportedFields, ['weather.fog'])
  assert.equal('state' in proof, false)
  assert.equal('initialState' in proof, false)

  // Restart host instance and verify both readback() and idempotent initialize() retry succeed
  h.stop()
  const restarted = createHarness({ store })
  t.after(() => restarted.stop())
  let targetTavern2, consumerTavern2
  await restarted.mountPlugin('card-engine', ctx => { targetTavern2 = ctx.tavern })
  await restarted.mountPlugin('opening-studio', ctx => { consumerTavern2 = ctx.tavern })
  registerTarget(targetTavern2)

  const proofAfterRestart = await consumerTavern2.gameModeHandoff.readback({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshotDigest: 'sha256:long-game',
  })
  assert.deepEqual(proofAfterRestart, proof)

  const retried = await consumerTavern2.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    contractVersion: 1,
    snapshot,
    requestId: 'handoff:long-1',
  })
  assert.equal(initCalls, 1, 'idempotent initialize retry after >30 turns must not re-run initialize')
  assert.deepEqual(retried, proof)

  // Conflicting initialize still fails closed after pruning
  await assert.rejects(
    () => consumerTavern2.gameModeHandoff.initialize({
      gameId: 'game-1',
      gameModeKey: 'card-engine:roommate',
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:different', payload: { scene: 'park' } },
      requestId: 'handoff:long-2',
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_CONFLICT'
  )

  // Tampering with persisted handoff.initialState fails closed on readback and idempotent initialize
  const docBeforeTamper = await restarted.data.readMode(chatId)
  docBeforeTamper.handoff.initialState.scene = 'tampered-scene'
  await restarted.data.writeMode(chatId, docBeforeTamper.revision, docBeforeTamper)
  await assert.rejects(
    () => consumerTavern2.gameModeHandoff.readback({ gameId: 'game-1' }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_MISMATCH'
  )
  await assert.rejects(
    () => consumerTavern2.gameModeHandoff.initialize({
      gameId: 'game-1',
      gameModeKey: 'card-engine:roommate',
      contractVersion: 1,
      snapshot,
      requestId: 'handoff:long-1',
    }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_MISMATCH'
  )
})

test('gameModeHandoff: legacy 3.7.0 doc without initialState backfills anchor before fitWindow prunes frame 1, and already-lost anchor fails closed', { skip: !cordis }, async t => {
  const store = memoryStore()
  const h = createHarness({ store })
  t.after(() => h.stop())
  let targetTavern, consumerTavern
  await h.mountPlugin('card-engine', ctx => { targetTavern = ctx.tavern })
  await h.mountPlugin('opening-studio', ctx => { consumerTavern = ctx.tavern })

  let initCalls = 0
  targetTavern.gameMode({
    name: 'roommate',
    title: '同居女友',
    version: 1,
    create: () => ({ state: { day: 1 } }),
    advance: ({ state, input }) => ({ state: { ...state, day: state.day + 1, input } }),
    project: ({ state }) => ({ day: state.day }),
    handoff: {
      contractVersion: 1,
      initialize({ snapshot }) {
        initCalls++
        return { state: { day: 1, seed: snapshot.payload.seed } }
      },
    },
  })

  const snapshot = { schemaVersion: 1, snapshotDigest: 'sha256:legacy-save', payload: { seed: 7 } }
  const accepted = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshot,
    requestId: 'handoff:legacy-1',
  })
  assert.equal(initCalls, 1)

  // Simulate a 3.7.0 save where doc.handoff did not yet persist initialState
  const chatId = h.games.get('game-1').chatId
  const legacyDoc = await h.data.readMode(chatId)
  delete legacyDoc.handoff.initialState
  await h.data.writeMode(chatId, legacyDoc.revision, legacyDoc)

  // Advance past the 30-turn undo window (33 advances -> turn 34, revision 34)
  const totalAdvances = UNDO_TURNS + 3
  for (let i = 1; i <= totalAdvances; i++) {
    await h.api.gameModes.execute('game-1', { op: 'advance', revision: i, input: i })
  }
  const expectedRevision = 1 + totalAdvances

  const afterPrune = await h.data.readMode(chatId)
  assert.equal(afterPrune.frames.length, MAX_FRAMES)
  assert.equal(afterPrune.frames.some(frame => frame.id === afterPrune.handoff.frameId), false)
  assert.deepEqual(afterPrune.handoff.initialState, { day: 1, seed: 7 })

  const proof = await consumerTavern.gameModeHandoff.readback({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshotDigest: 'sha256:legacy-save',
  })
  assert.equal(proof.stateDigest, accepted.stateDigest)
  assert.equal(proof.revision, 1)
  assert.equal(proof.currentRevision, expectedRevision)

  const retried = await consumerTavern.gameModeHandoff.initialize({
    gameId: 'game-1',
    gameModeKey: 'card-engine:roommate',
    snapshot,
    requestId: 'handoff:legacy-1',
  })
  assert.equal(initCalls, 1)
  assert.deepEqual(retried, proof)

  // If both the initial frame AND handoff.initialState are gone, readback must fail closed
  delete afterPrune.handoff.initialState
  await h.data.writeMode(chatId, afterPrune.revision, afterPrune)
  await assert.rejects(
    () => consumerTavern.gameModeHandoff.readback({ gameId: 'game-1' }),
    err => err.code === 'TAVERN_GAME_MODE_HANDOFF_NOT_FOUND'
  )
})

