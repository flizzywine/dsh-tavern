import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inject, resolveAgentCompaction } from '../tavern-plugin/lib/agent-compaction.js'
import { createPlayHandlers } from '../tavern-plugin/lib/rpc/play.js'
import { createBackgroundAgentSessions } from '../tavern-plugin/lib/background-agent-sessions.js'
import { createModelCalls } from '../tavern-plugin/lib/domain/model-calls.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { installTavernCompaction } from '../tavern-plugin/lib/host/compaction.js'

test('relay does not hard-inject the isolated compaction service', () => {
  assert.deepEqual(inject, ['tokenMeter', 'llm', 'sessions'])
})

test('resolveAgentCompaction reads the preset-scoped serviceFor engine', async () => {
  const engine = { compactNow() {}, compactIfNeeded() {} }
  const agent = { ctx: {} }
  let seen
  const service = {
    serviceFor(agentArg, name) {
      seen = [agentArg, name]
      return engine
    }
  }
  const ctx = {
    get(name) {
      assert.equal(name, 'agentPresets')
      // The host may expose the service through Cordis's proxy wrapper.
      return { [Symbol.for('cordis.original')]: service }
    }
  }
  assert.equal(await resolveAgentCompaction(ctx, agent), engine)
  assert.deepEqual(seen, [agent, 'compaction'])
})

test('manual card compaction uses the host-configured engine, while story compaction stays coordinated', async () => {
  const source = readFileSync(new URL('../tavern-plugin/lib/index.js', import.meta.url), 'utf8')
  assert.ok(/createPlayHandlers\(\{[^{}]*\bagentCompaction:\s*configureAgentCompaction\b/.test(source),
    'the host supplies the configured compaction service to the play RPC')
  const { signal } = new AbortController(), agent = {}, calls = []
  const configure = async target => {
    calls.push(['configure', target])
    return { compactNow: async (target, signal) => { calls.push(['compact', target, signal]); return true } }
  }
  const coordinated = { status: 'completed' }
  const handlers = createPlayHandlers({
    chatForSession: async mode => ({ mode }), str: String, compactionAbort: { signal }, agentCompaction: configure,
    withCompactionSession: async (id, run) => { calls.push(['use', id]); return run(agent) },
    autoCompaction: { run: async (id, options) => { calls.push(['coordinate', id, options]); return coordinated } },
  })
  assert.equal((await handlers.runCompaction({ sessionId: 'card' })).result.foreground.status, 'succeeded')
  assert.deepEqual(calls.splice(0), [['use', 'card'], ['configure', agent], ['compact', agent, signal]])
  assert.deepEqual(await handlers.runCompaction({ sessionId: 'story' }), { result: coordinated })
  assert.deepEqual(calls, [['coordinate', 'story', { manual: true, signal }]])

  const offCalls = []
  const offHandlers = createPlayHandlers({
    chatForSession: async mode => ({ mode }), str: String, compactionAbort: { signal },
    autoCompaction: { run: async () => { offCalls.push('coordinate'); return coordinated } },
    readTavernSettings: async () => ({ contextCompaction: { foreground: { mode: 'off' }, background: { mode: 'off' } } }),
  })
  await assert.rejects(() => offHandlers.runCompaction({ sessionId: 'story' }), /上下文压缩已关闭/)
  assert.deepEqual(offCalls, [])

  const skippedCalls = []
  const skippedHandlers = createPlayHandlers({
    chatForSession: async mode => ({ mode }), str: String, compactionAbort: { signal },
    autoCompaction: { run: async () => { skippedCalls.push('run'); return null } },
    readTavernSettings: async () => ({ contextCompaction: { foreground: { mode: 'off' }, background: { mode: 'manual' } } }),
  })
  const skipped = await skippedHandlers.runCompaction({ sessionId: 'story' })
  assert.equal(skipped.result.status, 'completed')
  assert.equal(skipped.result.foreground.status, 'skipped')
  assert.equal(skipped.result.background.status, 'skipped')
  assert.deepEqual(skippedCalls, [])

  const boundCalls = []
  const boundHandlers = createPlayHandlers({
    chatForSession: async mode => ({ mode, sessionId: 'story', timeline: { participants: { background: { sessionId: 'bg-1' } } } }),
    str: String, compactionAbort: { signal },
    autoCompaction: { run: async () => { boundCalls.push('run'); return coordinated } },
    readTavernSettings: async () => ({ contextCompaction: { foreground: { mode: 'off' }, background: { mode: 'manual' } } }),
  })
  assert.deepEqual(await boundHandlers.runCompaction({ sessionId: 'story' }), { result: coordinated })
  assert.deepEqual(boundCalls, ['run'])
})

const previous = Object.freeze({ provider: 'old', model: 'previous', reasoningEffort: 'high' })
const pending = Object.freeze({ provider: 'new', model: 'next' })

function gameModels() {
  const events = [{ type: 'request/header', data: { header: { config: previous } } }, { type: 'model/selection', data: pending }]
  const session = { id: 'story', header: {}, events, requestHeader: () => events[0].data.header,
    readonlyView: () => ({ getState: () => ({ value: { pending } }) }) }
  const agents = new Map([['story', { id: 'story', session }]])
  const calls = createModelCalls({ agents: () => agents })
  return { agents, ...calls }
}

test('percent compaction measures the pending story model and leaves selection, history and settings alone', async () => {
  const { agents, modelSelection } = gameModels()
  const agent = agents.get('story')
  const settings = { contextCompaction: { mode: 'percent', percent: 10, retainRounds: 1 }, defaultCompactionModel: null }
  const chat = { id: 'game', mode: 'story', sessionId: 'story', messages: [1, 2, 3].flatMap(turn => [
    { role: 'user', turn, messageUid: `u${turn}`, text: '继续' }, { role: 'assistant', turn, messageUid: `a${turn}`, text: '剧情'.repeat(100) }
  ]) }
  const history = () => ({ settings, events: agent.session.events, messages: chat.messages })
  const before = structuredClone(history())
  const windows = [], requests = []
  const ctx = { effect() {}, on() {}, get() {}, llm: {
    async resolveModelInfo(provider, model) { windows.push([provider, model]); return { context: { contextWindow: 2000 } } },
    async *stream(request) { requests.push(request); yield { type: 'text-delta', text: '摘要' } }
  } }
  const read = async () => chat
  const { autoCompaction } = installTavernCompaction(ctx, {
    agentRegistry: agents, modelSelection, readTavernSettings: async () => settings, wholeReads: { allow: (_, run) => run() },
    chatForSession: read, sessionStateForSession: read, chatHeaderForSession: read, taskStateReader: { forSession: read },
    updateChat: async (_, change) => change(chat), backgroundAgentRunner: { owns: () => false },
    backgroundTasks: { activity: () => ({}), exclusive: (_, run) => run() }, getPluginApi: () => null,
    sessionSignals: { publish() {} }, storyEvents: { emit() {} }, runtimePrompt: () => '总结'
  })
  const result = await autoCompaction.run('story', { agent })
  assert.equal(result.status, 'completed')
  assert.ok(windows.length && windows.every(([provider, model]) => provider === pending.provider && model === pending.model))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].model, pending.model)
  assert.equal(Object.hasOwn(requests[0], 'reasoningEffort'), false)
  assert.deepEqual(history(), before)
})

test('clerk follows the pending story model only for the queued summary, even after an error', async t => {
  const { agents, backgroundModelSelection } = gameModels()
  const chat = Object.freeze({ mode: 'story', id: 'game', sessionId: 'story', backgroundModelSelection: null })
  const hooks = [], sent = []
  const dispatch = (request, i = 0) => i < hooks.length ? hooks[i](request, () => dispatch(request, i + 1)) : (async function* () {
    sent.push(request)
    if (sent.length === 1) throw new Error('fixture failure')
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
  const ctx = { get() {}, on(name, hook) { if (name === 'llm/stream') hooks.push(hook) }, llm: { stream: dispatch } }
  const session = { id: 'clerk', header: {}, events: [], append(type, data) { this.events.push({ type, data }) } }
  const runner = createBackgroundAgentSessions({
    agents: { get: id => agents.get(id), create: async () => ({ agent: { session }, async dispose() {} }) }, id: () => session.id,
    resolveModelSelection: async input => input.task === 'candidate' ? previous : backgroundModelSelection(chat),
    async compactAgent(agent) {
      const request = { ...previous, sessionId: agent.session.id, purpose: 'compaction', messages: [{ role: 'user', content: [{ type: 'text', text: '总结' }] }] }
      for await (const _ of dispatch(request)) { /* drain */ }
    }
  }, { setup() {}, async execute() {} })
  t.after(() => runner.dispose())
  registerModelStreamHooks({ ctx, agentRegistry: agents, sessionStore: new Map(), backgroundAgentRunner: runner,
    chatHeaderForSession: async id => id === chat.sessionId ? chat : undefined, str: String, requestCoordinates: new Map(),
    compactionModel: async () => ({ provider: 'other', model: 'dedicated' }),
    foregroundStrategies: { projectRequest: () => null, completeRequest() {} }, modelRequestLog: { record: async () => null } })
  await runner.run({ sessionId: 'story', task: 'candidate', persistent: true, selection: previous })
  const original = runner.requestContext(session.id)
  const history = structuredClone(session.events)
  const compact = () => runner.compact({ sessionId: session.id, parentSessionId: 'story' })
  await assert.rejects(compact(), /fixture failure/)
  assert.equal(runner.requestContext(session.id), original)
  await compact()
  assert.equal(runner.requestContext(session.id), original)
  assert.deepEqual(session.events, history)
  assert.deepEqual(sent.map(r => [r.provider, r.model, Object.hasOwn(r, 'reasoningEffort')]), [
    ['new', 'next', false], ['new', 'next', false]
  ])
})
