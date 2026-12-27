import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { installHostSessionPatch } from '../tavern-plugin/lib/domain/host-session-patch.js'
import { resumeGameConversation, rewindBackgroundSurface } from '../tavern-plugin/lib/domain/background-surface.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPluginGameModes } from '../tavern-plugin/lib/domain/plugin-game-mode.js'
import { createPluginTaskExecution } from '../tavern-plugin/lib/domain/plugin-task-execution.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { registerPluginMember } from '../tavern-plugin/lib/domain/background-members.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

// A game mode whose model keeps a conversation through tavern.runTask({ history: 'conversation' }).
async function setup(t, options) {
  const root = await mkdtemp(join(tmpdir(), 'game-task-conversation-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = createPluginData({ store: createProfileDataStore({ dataRoot: root }) })
  t.after(registerPluginMember({ owner: 'table', name: 'director', title: 'director', system: 'Narrate the table.' }))
  t.after(registerPluginMember({ owner: 'table', name: 'guest', title: 'guest', system: 'Join the table.' }))
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, options)
  t.after(() => native.dispose())
  let doc = null
  const modes = createPluginGameModes({ read: () => data.readMode('test-chat'), write: async (_id, rev, next) => {
    await data.writeMode('test-chat', rev, next)
    doc = next
  }, allowed: async () => {},
    runAgent: () => { throw new Error('not used') } })
  const tasks = createPluginTaskExecution({
    runTask: input => native.runBackground({ ...input, sessionId: input.gameId, task: 'plugin', persistent: Boolean(input.member),
      selection: { provider: 'scene-fixture', model: 'fixture-text' }, ownPrefix: true, taskText: input.prompt, messages: [] }),
    data, requireGame: async sessionId => ({ chatId: 'test-chat', sessionId }), choicesFor: async () => ({ disabled: new Set() }),
    recordError: (...args) => { throw new Error('task error: ' + args.join(' ')) }, reservedToolNames: new Set(),
    gameModeConversation: modes.conversation
  })
  modes.register('table', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ gameId, input, signal }) {
      if (input.text) await tasks.runAgent('table', { gameId, member: input.member ?? 'director', history: 'conversation', fromUser: true, prompt: input.text, signal,
        acceptWithoutText: true })
      if (input.fail) throw new Error('unaccepted action')
      return { state: {}, ...(input.turnEnd === false ? { turnEnd: false } : {}) }
    } })
  const game = 'scene-parent'
  await modes.execute(game, { op: 'create', key: 'table:table' })
  return {
    native,
    doc: () => structuredClone(doc),
    execute: request => modes.execute(game, { revision: doc.revision, ...request }),
    // A copied chat brings its game document along; switching to it is writing that document back.
    async restore(saved) { await data.writeMode('test-chat', doc.revision, { ...structuredClone(saved), revision: doc.revision + 1 }); doc = await data.readMode('test-chat') },
    act: (text, fail) => modes.execute(game, { op: 'advance', revision: doc.revision, input: { text, ...(fail ? { fail } : {}) } }),
    seek: cursor => modes.execute(game, { op: 'seek', revision: doc.revision, cursor }),
    history: () => JSON.stringify(native.requests.at(-1).messages)
  }
}

test('a game-mode task conversation follows the game back to the node the player returns to', async t => {
  const game = await setup(t)
  await game.act('STEP_ONE')
  await game.act('STEP_TWO_UNDONE')
  assert.match(game.history(), /STEP_ONE/)
  await game.seek(1)
  await game.act('STEP_THREE')
  assert.match(game.history(), /STEP_ONE/)
  assert.match(game.history(), /STEP_THREE/)
  assert.doesNotMatch(game.history(), /STEP_TWO_UNDONE/)
})

test('a game-mode task conversation forgets an action the game did not commit, and survives a restart', async t => {
  const game = await setup(t)
  await game.act('STEP_ONE')
  await assert.rejects(game.act('FAILED_ACTION', true), /unaccepted action/)
  await game.native.restart()
  await game.act('STEP_TWO')
  assert.match(game.history(), /STEP_ONE/)
  assert.doesNotMatch(game.history(), /FAILED_ACTION/)
})

test('returning to the node before the first task call starts the conversation afresh', async t => {
  const game = await setup(t)
  await game.act('STEP_ONE_UNDONE')
  await game.seek(0)
  await game.act('NEW_FIRST_STEP')
  assert.match(game.history(), /NEW_FIRST_STEP/)
  assert.doesNotMatch(game.history(), /STEP_ONE_UNDONE/)
})

test('steps inside a turn replace its progress; undo returns to the end of the turn before', async t => {
  const game = await setup(t)
  await game.act('TURN_ONE')
  await game.execute({ op: 'advance', input: { text: 'ROUND_A', turnEnd: false } })
  await game.execute({ op: 'advance', input: { member: 'guest', text: 'ROUND_B', turnEnd: false } })
  const view = await game.execute({ op: 'advance', input: { text: 'ROUND_C' } })
  assert.equal(game.doc().frames.length, 3)
  assert.deepEqual([view.turn, view.turnOpen, view.cursor], [3, false, 2])
  assert.deepEqual(Object.keys(game.doc().frames[2].conversationCheckpoints).sort(), ['plugin:table:director', 'plugin:table:guest'])
  await game.seek(1)
  await game.act('REPLAYED_ROUND')
  assert.match(game.history(), /TURN_ONE/)
  assert.doesNotMatch(game.history(), /ROUND_A|ROUND_C/)
  await game.execute({ op: 'advance', input: { member: 'guest', text: 'GUEST_AGAIN' } })
  assert.doesNotMatch(game.history(), /ROUND_B/)
})

test('a turn without a model call is still a turn and reaches no model', async t => {
  const game = await setup(t)
  await game.act('BEFORE_EMPTY')
  const requests = game.native.requests.length
  const view = await game.execute({ op: 'advance', input: {} })
  assert.equal(game.native.requests.length, requests)
  assert.equal(view.turn, 3)
  await game.act('AFTER_EMPTY')
  assert.match(game.history(), /BEFORE_EMPTY/)
  assert.equal((game.history().match(/BEFORE_EMPTY/g) || []).length, 1)
})

test('undo keeps the latest thirty turns', async t => {
  const game = await setup(t)
  let view
  for (let i = 0; i < 40; i++) view = await game.execute({ op: 'advance', input: {} })
  assert.deepEqual([view.length, view.cursor, view.turn], [31, 30, 41])
  assert.equal(game.doc().frames[0].turn, 11)
})

test('a game saved before turns keeps every action as a turn and comes down to the window', async t => {
  const game = await setup(t)
  const legacy = game.doc()
  legacy.frames = Array.from({ length: 50 }, (_, i) => ({ id: 'old-' + i, actionId: 'old-' + i, state: {}, events: [] }))
  legacy.cursor = 49
  await game.restore(legacy)
  const view = await game.execute({ op: 'advance', input: {} })
  assert.deepEqual([view.length, view.turn], [31, 51])
})

test('undo on an older, longer save trims nothing: the step undone can be redone', async t => {
  const game = await setup(t)
  const legacy = game.doc()
  legacy.frames = Array.from({ length: 40 }, (_, i) => ({ id: 'old-' + i, actionId: 'old-' + i, state: {}, events: [] }))
  legacy.cursor = 39
  await game.restore(legacy)
  const back = await game.seek(38)
  assert.deepEqual([back.length, back.cursor, back.turn], [40, 38, 39])
  const redone = await game.seek(39)
  assert.deepEqual([redone.length, redone.turn], [40, 40], 'the newest step is still there')
  const next = await game.execute({ op: 'advance', input: {} })
  assert.deepEqual([next.length, next.turn], [31, 41], 'the next action comes down to the window')
})

test('a quiet member keeps their last checkpoint after the frame leaves the undo window', async t => {
  const game = await setup(t)
  await game.act('EARLY_TURN')
  for (let i = 0; i < 35; i++) await game.execute({ op: 'advance', input: {} })
  await game.seek(0)
  await game.act('LATER_TURN')
  assert.match(game.history(), /EARLY_TURN/)
})

test('a stopped member conversation resumes from its node instead of locking the game', async t => {
  let release = () => {}
  const game = await setup(t, { residentOptions: { modelIdleTimeoutMs: 300 },
    beforeModelRequest: input => JSON.stringify(input.messages).includes('STALLS') ? new Promise(resolve => { release = resolve }) : undefined })
  t.after(() => release())
  await game.act('BEFORE_STOP')
  await assert.rejects(game.act('STALLS'))
  release()
  await game.act('AFTER_STOP')
  assert.match(game.history(), /BEFORE_STOP/)
  assert.doesNotMatch(game.history(), /STALLS/)
})

test('a node naming a log this profile does not have starts the member over', async t => {
  const game = await setup(t)
  await game.act('ON_ANOTHER_MACHINE')
  const imported = game.doc()
  for (const frame of imported.frames) for (const checkpoint of Object.values(frame.conversationCheckpoints ?? {})) checkpoint.traceSessionId = 'background-missing'
  await game.restore(imported)
  await game.act('AFTER_IMPORT')
  assert.match(game.history(), /AFTER_IMPORT/)
  assert.doesNotMatch(game.history(), /ON_ANOTHER_MACHINE/)
})

async function setupHost(ctx) {
  const patch = await installHostSessionPatch({ hostRequire: createRequire(process.env.DSH_BOOT_MODULE),
    persistence: ctx.get('sessionPersistence'), query: ctx.get('sessionQuery'), sessionData: ctx.get('sessionData') })
  assert.equal(patch.serverReady, true, patch.reason)
  return () => patch.dispose()
}

test('switching to a copied game after continuing another restores its own turns', async t => {
  const game = await setup(t, { setupHost })
  await game.act('COMMON_TURN')
  await game.act('FIRST_BRANCH')
  const first = game.doc()
  await game.seek(1)
  await game.act('SECOND_BRANCH')
  assert.doesNotMatch(game.history(), /FIRST_BRANCH/)
  const second = game.doc()
  await game.restore(first)
  await game.act('BACK_ON_FIRST')
  assert.match(game.history(), /FIRST_BRANCH/)
  assert.doesNotMatch(game.history(), /SECOND_BRANCH/)
  await game.native.restart()
  await game.restore(second)
  await game.act('BACK_ON_SECOND')
  assert.match(game.history(), /COMMON_TURN/)
  assert.match(game.history(), /SECOND_BRANCH/)
  assert.doesNotMatch(game.history(), /FIRST_BRANCH|BACK_ON_FIRST/)
})

test('physical rotation keeps copied conversation branches resumable across restarts', async t => {
  const game = await setup(t, { setupHost, residentOptions: { maxBackgroundSessionEvents: 100, rotationCarryoverMaxMessages: 6 } })
  const trace = () => game.doc().frames.at(-1).conversationCheckpoints['plugin:table:director'].traceSessionId
  await game.act('COMMON_TURN')
  await game.act('BRANCH_ALPHA')
  const alpha = trace()
  const alphaCopy = game.doc()
  await game.seek(1)
  await game.act('BRANCH_BETA')
  assert.equal(trace(), alpha)
  const tracks = new Set([alpha])
  for (let i = 0; i < 40; i++) {
    await game.act(`BETA_TURN_${i}_END`)
    tracks.add(trace())
  }
  assert.ok(tracks.size >= 4, 'repeated physical rotation must actually change the session ID')
  assert.doesNotMatch(game.history(), /BRANCH_ALPHA|BETA_TURN_0_END/)
  assert.match(game.history(), /BETA_TURN_38_END/)
  await game.execute({ op: 'advance', input: {} })
  const betaCopy = game.doc()
  await game.native.restart()
  await game.restore(alphaCopy)
  await game.act('RETURN_TO_ALPHA')
  assert.match(game.history(), /COMMON_TURN/)
  assert.match(game.history(), /BRANCH_ALPHA/)
  assert.doesNotMatch(game.history(), /BETA/)
  await game.native.restart()
  await game.restore(betaCopy)
  await game.act('RETURN_TO_BETA')
  assert.match(game.history(), /BETA_TURN_39_END/)
  assert.doesNotMatch(game.history(), /ALPHA/)
  await game.native.restart()
  await game.restore(alphaCopy)
  await game.act('ALPHA_AGAIN')
  assert.match(game.history(), /BRANCH_ALPHA/)
  assert.doesNotMatch(game.history(), /BETA|RETURN_TO_ALPHA/)
})

test('a missing boundary cannot silently resume an unrelated conversation', () => {
  const session = { events: [{ seq: 42, type: 'turn/end' }], surface: { nodes: [] } }
  assert.throws(() => resumeGameConversation(session, 23), /对话边界已不可用/)
})

test('ordinary background rewind still translates pre-V4 coordinates and only cuts the tail', () => {
  const events = [
    { seq: 0, type: 'system/message' },
    { seq: 1, type: 'user/message' },
    { seq: 2, type: 'assistant/message' },
    { seq: 3, type: 'user/message' },
    { seq: 4, type: 'dsh-tavern/session-upgrade-v1', data: { version: 1, seqMap: [[1, 2]] } }
  ]
  const session = { events, surface: { nodes: [0, 1, 2, 3] },
    append(type, data, options) { events.push({ seq: events.length, type, data, ...options }) } }
  assert.equal(rewindBackgroundSurface(session, 1, null, 3), 1)
  assert.deepEqual(events.find(event => event.surfaceOp)?.sourceEventSeqs, [3])
})

test('one member holds one conversation at a time within an action', async t => {
  t.after(registerPluginMember({ owner: 'pair', name: 'director', title: 'director', system: 'Narrate.' }))
  let doc = null, release
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {},
    runAgent: () => { throw new Error('not used') } })
  const tasks = createPluginTaskExecution({
    runTask: () => new Promise(resolve => { release = () => resolve({ text: '', traceSessionId: 'session', traceBoundary: 3 }) }),
    data: {}, requireGame: async sessionId => ({ chatId: 'chat', sessionId }), choicesFor: async () => ({ disabled: new Set() }),
    recordError: () => {}, reservedToolNames: new Set(), gameModeConversation: modes.conversation
  })
  const talk = (gameId, text) => tasks.runAgent('pair', { gameId, member: 'director', history: 'conversation', prompt: text, acceptWithoutText: true })
  modes.register('pair', { name: 'pair', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ gameId }) {
      const first = talk(gameId, 'FIRST')
      await assert.rejects(talk(gameId, 'SECOND'), /不能同时进行/)
      release()
      await first
      return { state: {} }
    } })
  await modes.execute('game', { op: 'create', key: 'pair:pair' })
  await modes.execute('game', { op: 'advance', revision: doc.revision })
  assert.deepEqual(doc.frames[1].conversationCheckpoints, { 'plugin:pair:director': { traceSessionId: 'session', traceBoundary: 3 } })
})

test('resident plugin member without history option persists and reuses its session across restarts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'resident-member-restart-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = createPluginData({ store: createProfileDataStore({ dataRoot: root }) })
  t.after(registerPluginMember({ owner: 'memory-book', name: 'memorist', title: '记忆员', system: '整理记忆。' }))
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE)
  t.after(() => native.dispose())
  const tasks = createPluginTaskExecution({
    runTask: input => native.runBackground({
      ...input,
      sessionId: input.gameId,
      task: 'plugin',
      persistent: Boolean(input.member),
      selection: { provider: 'scene-fixture', model: 'fixture-text' },
      ownPrefix: true,
      taskText: input.prompt,
      messages: []
    }),
    data,
    requireGame: async sessionId => ({ chatId: 'test-chat', sessionId }),
    choicesFor: async () => ({ disabled: new Set() }),
    recordError: (...args) => { throw new Error('task error: ' + args.join(' ')) },
    reservedToolNames: new Set()
  })

  const first = await tasks.runAgent('memory-book', { gameId: 'scene-parent', member: 'memorist', prompt: '第一批剧情' })
  assert.ok(first.traceSessionId)
  await native.restart()
  const second = await tasks.runAgent('memory-book', { gameId: 'scene-parent', member: 'memorist', prompt: '第二批剧情' })
  assert.equal(second.traceSessionId, first.traceSessionId, '重启后应复用同一个常驻插件成员会话，而不是新建子代理')
})