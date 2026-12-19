import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPluginGameModes } from '../tavern-plugin/lib/domain/plugin-game-mode.js'
import { createGameModeAgents } from '../tavern-plugin/lib/domain/game-mode-agents.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { registerPluginMember } from '../tavern-plugin/lib/domain/background-members.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

test('long legacy game saves preserve accepted actor checkpoints across seek and redo', async () => {
  const gameId = 'long-game'
  const frames = Array.from({ length: 140_000 }, (_, index) => ({ id: String(index), state: { index }, events: [] }))
  const checkpoint = (traceSessionId, parent = gameId) => ({ gameId: parent, traceSessionId, traceBoundary: 1 })
  frames[3].agentCheckpoints = { alice: checkpoint('alice-early'), carried: checkpoint('carried') }
  frames.at(-2).agentCheckpoints = { alice: checkpoint('alice-current'), carried: checkpoint('foreign', 'other-game') }
  frames.at(-1).agentCheckpoints = { bob: checkpoint('bob-current') }
  let doc = { key: 'test:table', version: 1, revision: 1, cursor: frames.length - 1, frames }
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {} })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), advance: ({ state }) => ({ state }), project: ({ state }) => state })

  const initial = await modes.view(gameId)
  assert.deepEqual(initial.actorTraceIds, ['alice-current', 'bob-current'])
  assert.equal(initial.length, 140_000)
  const seek = cursor => modes.execute(gameId, { op: 'seek', revision: doc.revision, cursor })
  assert.deepEqual((await seek(3)).actorTraceIds, ['alice-early', 'carried'])
  assert.equal((await seek(0)).actorTraceIds, undefined, 'older nodes need no checkpoint field')
  const redone = await seek(frames.length - 1)
  assert.equal(redone.length, frames.length, 'seeking leaves future nodes available')
  assert.deepEqual(redone.actorTraceIds, initial.actorTraceIds)
  const trimmed = await modes.execute(gameId, { op: 'advance', revision: doc.revision })
  assert.equal(trimmed.length, 31)
  assert.deepEqual(trimmed.actorTraceIds, initial.actorTraceIds, 'window compaction carries the last checkpoint per actor')
})

test('fixed game actors reuse native children across restart and never read discarded future context', async t => {
  const root = await mkdtemp(join(tmpdir(), 'game-actors-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = createPluginData({ store: createProfileDataStore({ dataRoot: root }) })
  for (const name of ['npc-a', 'npc-b']) t.after(registerPluginMember({ owner: 'actor-test', name, title: name }))
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { modelResponse: () => [{ type: 'text', text: 'PRIVATE_FUTURE_RESULT' }] })
  t.after(() => native.dispose())
  const agent = createGameModeAgents({ data, resolveGame: async () => ({ chatId: 'test-chat' }), runTask: input => native.runBackground({
    ...input, sessionId: input.gameId, task: 'plugin', persistent: Boolean(input.member),
    selection: { provider: 'scene-fixture', model: 'fixture-text' }, ownPrefix: true,
    taskText: input.prompt, messages: [],
  }) })
  const call = (member, prompt) => agent({ owner: 'actor-test', gameId: 'scene-parent', id: member, member, system: 'Your assigned role only.', prompt })
  const first = await call('npc-a', 'FUTURE_SECRET')
  const other = await call('npc-b', 'OTHER_ROLE_SECRET')
  assert.equal(native.traceEvents(first.traceSessionId).find(e => e.type === 'turn/start').data.turn, 1)
  assert.notEqual(first.traceSessionId, other.traceSessionId)
  await native.restart()
  const repeated = await call('npc-a', 'REWOUND_PUBLIC_CONTEXT')
  assert.equal(repeated.traceSessionId, first.traceSessionId)
  const last = native.requests.at(-1)
  const text = JSON.stringify(last.messages)
  assert.match(text, /REWOUND_PUBLIC_CONTEXT/)
  assert.doesNotMatch(text, /FUTURE_SECRET|PRIVATE_FUTURE_RESULT|OTHER_ROLE_SECRET/)
  assert.equal((last.tools || []).length, 0)
  assert.equal((await native.backgroundChildren()).length, 2)
  assert.equal(await data.readModeAgent('test-chat', 'different-parent', 'plugin:actor-test:npc-a'), '', 'fork/import cannot borrow a child from another parent')
})

test('continuous gameplay actors remember their own last match and restore the selected node', async t => {
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE)
  t.after(() => native.dispose())
  let doc
  const selection = { provider: 'scene-fixture', model: 'fixture-text' }
  const streamed = []
  const runAgent = createGameModeAgents({ resolveGame: async gameId => ({ sessionId: gameId }), runTask: input => native.runBackground({
    ...input, sessionId: input.gameId, task: 'plugin', persistent: Boolean(input.actor), selection: input.selection,
    ownPrefix: true, taskText: input.prompt, taskContext: input.opening, messages: [],
  }) })
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {}, runAgent })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ agent, acceptAgent, input }) {
      const result = await agent({ id: input.id, system: 'Use only facts for the current match.', prompt: input.text,
        onText: text => streamed.push(text),
        conversation: { title: input.id, chapter: input.chapter, opening: input.opening,
          compactionPrompt: 'Summarize only this player’s history.', selection } })
      assert.equal(streamed.at(-1), result.text)
      acceptAgent(result)
      if (input.fail) throw new Error('unaccepted action')
      return { state: {} }
    }
  })
  const game = 'scene-parent'
  await modes.execute(game, { op: 'create', key: 'test:table' })
  assert.equal((await modes.view(game)).actorTraceIds, undefined)
  const act = (id, chapter, opening, text, fail) => modes.execute(game, { op: 'advance', revision: doc.revision,
    input: { id, chapter, opening, text, ...(fail ? { fail } : {}) } })
  const history = () => JSON.stringify(native.requests.at(-1).messages)
  await act('alice', 'first', 'Alice seat 2, seer', 'ALICE_FIRST_SECRET')
  const checkpoint = doc.frames[1].agentCheckpoints.alice
  await act('bob', 'first', 'Bob seat 5, wolf', 'BOB_FIRST_SECRET')
  const bob = doc.frames[2].agentCheckpoints.bob.traceSessionId
  assert.deepEqual((await modes.view(game)).actorTraceIds, [checkpoint.traceSessionId, bob])
  assert.doesNotMatch(history(), /ALICE_FIRST_SECRET/)
  await native.restart()
  await act('alice', 'second', 'Alice seat 5, villager', 'ALICE_FUTURE_SECRET')
  assert.match(history(), /ALICE_FIRST_SECRET/)
  assert.match(history(), /Alice seat 5, villager/)
  assert.doesNotMatch(history(), /BOB_FIRST_SECRET/)
  assert.equal(doc.frames[3].agentCheckpoints.alice.traceSessionId, checkpoint.traceSessionId)
  await assert.rejects(act('alice', 'second', 'DO_NOT_REPEAT_OPENING', 'UNACCEPTED_SECRET', true), /unaccepted action/)
  await act('alice', 'second', 'DO_NOT_REPEAT_OPENING', 'SECOND_MATCH_ANOTHER_TURN')
  assert.doesNotMatch(history(), /UNACCEPTED_SECRET|DO_NOT_REPEAT_OPENING/)
  await modes.execute(game, { op: 'seek', revision: doc.revision, cursor: 1 })
  assert.deepEqual((await modes.view(game)).actorTraceIds, [checkpoint.traceSessionId])
  assert.equal((await modes.view('different-parent')).actorTraceIds, undefined)
  await act('alice', 'first', 'DO_NOT_REPEAT_OPENING', 'FIRST_MATCH_NEW_BRANCH')
  assert.match(history(), /ALICE_FIRST_SECRET/)
  assert.doesNotMatch(history(), /ALICE_FUTURE_SECRET|BOB_FIRST_SECRET|DO_NOT_REPEAT_OPENING|Alice seat 5/)
})

test('an actor whose system prompt changed after its checkpoint restores the story and keeps the current system prompt', async t => {
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE)
  t.after(() => native.dispose())
  let doc
  const selection = { provider: 'scene-fixture', model: 'fixture-text' }
  const runAgent = createGameModeAgents({ resolveGame: async gameId => ({ sessionId: gameId }), runTask: input => native.runBackground({
    ...input, sessionId: input.gameId, task: 'plugin', persistent: Boolean(input.actor), selection: input.selection,
    ownPrefix: true, taskText: input.prompt, taskContext: input.opening, messages: [],
  }) })
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {}, runAgent })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ agent, acceptAgent, input }) {
      const result = await agent({ id: 'alice', system: input.system, prompt: input.text,
        conversation: { title: 'alice', chapter: input.chapter, opening: 'Alice seat 2', selection } })
      acceptAgent(result)
      if (input.fail) throw new Error('unaccepted action')
      return { state: {} }
    }
  })
  const game = 'scene-parent'
  await modes.execute(game, { op: 'create', key: 'test:table' })
  const act = (system, chapter, text, fail) => modes.execute(game, { op: 'advance', revision: doc.revision,
    input: { system, chapter, text, ...(fail ? { fail } : {}) } })
  const history = () => JSON.stringify(native.requests.at(-1))
  await act('Rules before the card update.', 'first', 'ALICE_FIRST_SECRET')
  // The card updates while the game is closed: the resumed actor rewrites its
  // system head after the accepted checkpoint, in a turn nobody accepts.
  await native.restart()
  await assert.rejects(act('Rules after the card update.', 'second', 'UNACCEPTED_SECRET', true), /unaccepted action/)
  await act('Rules after the card update.', 'second', 'NEXT_MATCH')
  assert.match(history(), /ALICE_FIRST_SECRET/)
  assert.match(history(), /NEXT_MATCH/)
  assert.match(history(), /Rules after the card update\./)
  assert.doesNotMatch(history(), /UNACCEPTED_SECRET|Rules before the card update\./)
})

test('prepared actor turns only advance the checkpoints explicitly accepted by a committed action', async () => {
  let doc, boundary = 0
  const calls = [], streamed = []
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next },
    allowed: async () => {}, runAgent: async request => {
      calls.push(request)
      request.onText?.(request.prompt)
      return { text: request.prompt, traceSessionId: request.id, traceBoundary: ++boundary }
    } })
  const call = (agent, id) => agent({ id, system: 'fixed', prompt: `<vote>${id}</vote>`, onText: text => streamed.push(text),
    conversation: { title: id, chapter: 'match' } })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    prepare: ({ agent }) => Promise.all(['alice', 'bob'].map(id => call(agent, id))),
    async advance({ agent, prepared, acceptAgent, input }) {
      if (input === 'prepare') {
        const [alice] = await prepared()
        acceptAgent(alice)
        assert.throws(() => acceptAgent(alice), /不属于当前历史/)
      } else await Promise.all(['alice', 'bob'].map(id => call(agent, id)))
      return { state: {} }
    } })
  await modes.execute('game', { op: 'create', key: 'test:table' })
  await modes.prepare('game', doc.revision)
  await modes.execute('game', { op: 'advance', revision: doc.revision, input: 'prepare' })
  const accepted = doc.frames[1].agentCheckpoints.alice
  assert.deepEqual(Object.keys(doc.frames[1].agentCheckpoints), ['alice'])
  assert.deepEqual(streamed, ['<vote>alice</vote>', '<vote>bob</vote>'])
  await modes.execute('game', { op: 'advance', revision: doc.revision })
  assert.deepEqual(calls.at(-2).checkpoint, accepted)
  assert.equal(calls.at(-1).checkpoint, undefined)
  assert.equal(doc.frames[2].agentCheckpoints, undefined)
})

test('an actor keeps its checkpoint through the later steps of its turn and after its node leaves the undo window', async () => {
  let doc, boundary = 0
  const calls = []
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next },
    allowed: async () => {}, runAgent: async request => {
      calls.push(request)
      return { text: request.prompt, traceSessionId: request.id, traceBoundary: ++boundary }
    } })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ agent, acceptAgent, input }) {
      if (input?.id) acceptAgent(await agent({ id: input.id, system: 'fixed', prompt: 'speak', conversation: { title: input.id, chapter: 'match' } }))
      return { state: {}, ...(input?.turnEnd === false ? { turnEnd: false } : {}) }
    } })
  const act = input => modes.execute('game', { op: 'advance', revision: doc.revision, input })
  await modes.execute('game', { op: 'create', key: 'test:table' })
  await act({ id: 'alice', turnEnd: false })
  const alice = doc.frames[1].agentCheckpoints.alice
  await act({ id: 'bob' })
  assert.equal(doc.frames.length, 2, 'both steps are one turn')
  assert.deepEqual(Object.keys(doc.frames[1].agentCheckpoints).sort(), ['alice', 'bob'], 'the later step keeps the earlier step\'s checkpoint')
  for (let i = 0; i < 35; i++) await act({})
  assert.equal(doc.frames.length, 31)
  await act({ id: 'alice' })
  assert.deepEqual(calls.at(-1).checkpoint, alice, 'a quiet actor resumes from its last checkpoint')
})

test('an actor reply reports the provider usage of its request', async t => {
  const usage = { inputTokens: 120, outputTokens: 7 }
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { modelResponse: () => (async function* () {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'usage', usage }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })() })
  t.after(() => native.dispose())
  let doc, reported
  const runAgent = createGameModeAgents({ resolveGame: async gameId => ({ sessionId: gameId }), runTask: input => native.runBackground({
    ...input, sessionId: input.gameId, task: 'plugin', persistent: Boolean(input.actor), selection: input.selection,
    ownPrefix: true, taskText: input.prompt, taskContext: input.opening, messages: [],
  }) })
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {}, runAgent })
  modes.register('test', { name: 'table', version: 1, create: () => ({ state: {} }), project: () => ({}),
    async advance({ agent, acceptAgent }) {
      const result = await agent({ id: 'alice', system: 'fixed', prompt: 'speak',
        conversation: { title: 'alice', chapter: 'match', selection: { provider: 'scene-fixture', model: 'fixture-text' } } })
      reported = result.usage
      acceptAgent(result)
      return { state: {} }
    } })
  await modes.execute('scene-parent', { op: 'create', key: 'test:table' })
  await modes.execute('scene-parent', { op: 'advance', revision: doc.revision })
  assert.equal(reported?.inputTokens, usage.inputTokens)
  assert.equal(reported?.outputTokens, usage.outputTokens)
})
