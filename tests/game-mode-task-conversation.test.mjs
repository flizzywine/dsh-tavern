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
      return { state: {}, autosave: input.autosave }
    } })
  const game = 'scene-parent'
  await modes.execute(game, { op: 'create', key: 'table:table' })
  return {
    native,
    doc: () => doc,
    execute: request => modes.execute(game, { revision: doc.revision, ...request }),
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

for (const kind of ['manual', 'auto']) test(`${kind} load restores only members present at the save point`, async t => {
  const game = await setup(t)
  await game.act('BEFORE_SAVE')
  const view = await game.execute({ op: 'advance', input: { autosave: 'A' } })
  await game.execute({ op: 'save', slot: 20, name: 'A' })
  await game.act('AFTER_SAVE')
  await game.execute({ op: 'advance', input: { member: 'guest', text: 'LATE_GUEST' } })
  await game.execute({ op: 'load', ...(kind === 'auto' ? { autosave: view.autosaves[0].id } : { slot: 20 }) })
  await game.native.restart()
  await game.act('NEW_BRANCH')
  assert.match(game.history(), /BEFORE_SAVE/)
  assert.doesNotMatch(game.history(), /AFTER_SAVE/)
  await game.execute({ op: 'save', slot: 2, name: 'B' })
  await game.execute({ op: 'load', slot: 2 })
  await game.execute({ op: 'advance', input: { member: 'guest', text: 'NEW_GUEST' } })
  assert.doesNotMatch(game.history(), /LATE_GUEST/)
})

test('undoing a load resumes the conversation before the load', async t => {
  const game = await setup(t)
  await game.execute({ op: 'save', slot: 1, name: 'Start' })
  await game.act('ORIGINAL')
  await game.execute({ op: 'load', slot: 1 })
  await game.seek(1)
  await game.act('CONTINUE')
  assert.match(game.history(), /ORIGINAL/)
})

test('a quiet member keeps their last checkpoint after the frame leaves the undo window', async t => {
  const game = await setup(t)
  await game.act('EARLY_TURN')
  for (let i = 0; i < 35; i++) await game.execute({ op: 'advance', input: {} })
  await game.seek(0)
  await game.act('LATER_TURN')
  assert.match(game.history(), /EARLY_TURN/)
})

async function setupHost(ctx) {
  const patch = await installHostSessionPatch({ hostRequire: createRequire(process.env.DSH_BOOT_MODULE),
    persistence: ctx.get('sessionPersistence'), query: ctx.get('sessionQuery'), sessionData: ctx.get('sessionData') })
  assert.equal(patch.serverReady, true, patch.reason)
  return () => patch.dispose()
}

test('loading a saved branch after continuing another restores its own turns', async t => {
  const game = await setup(t, { setupHost })
  await game.act('COMMON_TURN')
  await game.act('FIRST_BRANCH')
  await game.execute({ op: 'save', slot: 1, name: 'First' })
  await game.seek(1)
  await game.act('SECOND_BRANCH')
  assert.doesNotMatch(game.history(), /FIRST_BRANCH/)
  await game.execute({ op: 'save', slot: 2, name: 'Second' })
  await game.execute({ op: 'load', slot: 1 })
  await game.act('BACK_ON_FIRST')
  assert.match(game.history(), /FIRST_BRANCH/)
  assert.doesNotMatch(game.history(), /SECOND_BRANCH/)
  await game.native.restart()
  await game.execute({ op: 'load', slot: 2 })
  await game.act('BACK_ON_SECOND')
  assert.match(game.history(), /COMMON_TURN/)
  assert.match(game.history(), /SECOND_BRANCH/)
  assert.doesNotMatch(game.history(), /FIRST_BRANCH|BACK_ON_FIRST/)
})

test('physical rotation keeps saved conversation branches resumable across restarts', async t => {
  const game = await setup(t, { setupHost, residentOptions: { maxBackgroundSessionEvents: 100, rotationCarryoverMaxMessages: 6 } })
  const trace = () => game.doc().frames.at(-1).conversationCheckpoints['plugin:table:director'].traceSessionId
  await game.act('COMMON_TURN')
  await game.act('BRANCH_ALPHA')
  const alpha = trace()
  await game.execute({ op: 'save', slot: 1, name: 'Alpha' })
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
  const view = await game.execute({ op: 'advance', input: { autosave: 'Beta' } })
  await game.native.restart()
  await game.execute({ op: 'load', slot: 1 })
  await game.act('RETURN_TO_ALPHA')
  assert.match(game.history(), /COMMON_TURN/)
  assert.match(game.history(), /BRANCH_ALPHA/)
  assert.doesNotMatch(game.history(), /BETA/)
  await game.native.restart()
  await game.execute({ op: 'load', autosave: view.autosaves[0].id })
  await game.act('RETURN_TO_BETA')
  assert.match(game.history(), /BETA_TURN_39_END/)
  assert.doesNotMatch(game.history(), /ALPHA/)
  await game.native.restart()
  await game.execute({ op: 'load', slot: 1 })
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