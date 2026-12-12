import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPluginGameModes } from '../tavern-plugin/lib/domain/plugin-game-mode.js'
import { createPluginTaskExecution } from '../tavern-plugin/lib/domain/plugin-task-execution.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { registerPluginMember } from '../tavern-plugin/lib/domain/background-members.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

// A game mode whose model keeps a conversation through tavern.runTask({ history: 'conversation' }).
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'game-task-conversation-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = createPluginData({ store: createProfileDataStore({ dataRoot: root }) })
  t.after(registerPluginMember({ owner: 'table', name: 'director', title: 'director', system: 'Narrate the table.' }))
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE)
  t.after(() => native.dispose())
  let doc = null
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {},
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
      await tasks.runAgent('table', { gameId, member: 'director', history: 'conversation', fromUser: true, prompt: input.text, signal,
        acceptWithoutText: true })
      if (input.fail) throw new Error('unaccepted action')
      return { state: {} }
    } })
  const game = 'scene-parent'
  await modes.execute(game, { op: 'create', key: 'table:table' })
  return {
    native,
    doc: () => doc,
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