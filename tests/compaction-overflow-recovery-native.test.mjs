import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { installCompactionRequestProjection } from '../tavern-plugin/lib/domain/compaction-request.js'
import { installCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { installTavernCompaction } from '../tavern-plugin/lib/host/compaction.js'
import { compactBackgroundIfNeeded } from '../tavern-plugin/lib/domain/background-compaction.js'
import { projectChatHistoryMessages } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { summarizeNativeCompaction } from '../tavern-plugin/lib/domain/bounded-compaction.js'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }

for (const mode of ['history', 'single-message', 'failed-chunk', 'cancelled-chunk', 'truncated-chunk', 'tokenizer-drift', 'optimistic-drift']) {
  test(`32K native overflow recovery: ${mode}`, native, async t => {
    const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
    const preview = typeof BasicCompactionEngine.prototype.routedBudgets === 'function'
    const window = 32768, calls = []
    let enforce = false, fault = mode
    const controller = new AbortController()
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { contextWindow: window,
      async *modelStream(request) {
        const text = JSON.stringify(request.messages)
        const tokens = Math.ceil(text.length / (mode.endsWith('-drift') ? 1 : 4)) + (request.maxTokens || 0)
        if (request.purpose === 'compaction') {
          calls.push({ tokens, text, rejected: enforce && tokens > window })
          if (enforce && tokens > window) {
            const error = Error(`maximum context length ${window}; requested ${tokens}`)
            error.code = 'CONTEXT_WINDOW_EXCEEDED'
            throw error
          }
          if (calls.length === 2) {
            if (fault === 'failed-chunk') { fault = ''; throw Error('injected second chunk failure') }
            if (fault === 'cancelled-chunk') { fault = ''; controller.abort(); request.signal.throwIfAborted() }
          }
        }
        const markers = [...new Set(text.match(/STORY_FACT_\d+/g) || [])]
        // Chinese counts about one token per character: the fake summary stays well inside the 4096-token output cap.
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: request.purpose === 'compaction' ? markers.join(' ') + '\n' + '摘要保留人物关系。'.repeat(200) : '正文已记录。' } }
        const truncated = request.purpose === 'compaction' && calls.length === 2 && fault === 'truncated-chunk'
        if (truncated) fault = ''
        yield { type: 'finish', reason: { kind: truncated ? (preview ? 'max-tokens' : 'length') : 'stop' } }
      }
    })
    t.after(() => h.dispose())
    installCompactionRequestProjection(h.ctx, async () => true)
    // Existing history may come from an earlier larger route or a broken migration.
    // Populate real Session turns before imposing the simulated 32K provider limit.
    for (let i = 0; i < (mode === 'single-message' ? 1 : 6); i++) {
      h.target.agent.followup({ id: `oversized-${i}`, role: 'user', content: [{ type: 'text', text: `STORY_FACT_${i} ` + 'long established story fact '.repeat(mode === 'single-message' ? 8400 : mode === 'optimistic-drift' ? 300 : 1400) }], source: { kind: 'human' } })
      await h.target.agent.whenIdle()
    }
    const agent = h.target.agent, before = [...agent.session.surface.nodes]
    const beforeSize = JSON.stringify(agent.session.deriveMessages()).length
    enforce = true
    const engine = new BasicCompactionEngine(h.ctx, { auto: false, maxTokens: 4096 })
    if (preview) {
      t.after(installCompactionPolicy(engine, (_agent, _trigger, _signal, native) => native(), { summarize: summarizeNativeCompaction }))
    }
    if (mode.endsWith('-chunk')) {
      await assert.rejects(() => engine.compactNow(agent, controller.signal))
      assert.deepEqual(agent.session.surface.nodes, before, 'partial summaries never replace original surface')
      assert.equal(sessionEvents(agent.session).some(event => event.type === 'compaction/summary'), false)
    }
    try { await engine.compactNow(agent, new AbortController().signal) }
    catch (error) { t.diagnostic(JSON.stringify({ cause: error.cause?.message, calls: calls.map(({ tokens, rejected }) => ({ tokens, rejected })) })); throw error }
    assert.ok(calls.length > 1, 'oversized input must be summarized in bounded segments')
    assert.ok(calls.filter(call => !call.rejected).every(call => call.tokens <= window), 'every accepted request fits the provider window')
    if (!mode.endsWith('-drift')) assert.ok(calls.every(call => !call.rejected), 'known tokenizer must not overflow')
    else assert.ok(calls.some(call => call.rejected), 'exercise adaptive retry after provider rejects the estimate')
    const events = sessionEvents(agent.session)
    const summary = events.findLast(event => event.type === 'compaction/summary')
    for (let i = 0; i < (mode === 'single-message' ? 1 : 5); i++) assert.ok(JSON.stringify(summary.data.summary).includes(`STORY_FACT_${i}`), `fact ${i} survives`)
    assert.ok(JSON.stringify(agent.session.deriveMessages()).length < beforeSize / 2, 'effective context shrinks even when one oversized message becomes one summary')
    assert.ok(events.some(event => JSON.stringify(event.data).includes('long established story fact')), 'raw history is retained')
    t.diagnostic(JSON.stringify(calls.map(({ tokens }) => ({ tokens }))))
  })
}


for (const foreground of [true, false]) {
  const mode = foreground ? 'foreground Chat' : 'background native'
  test(`real AgentLoop: ${mode} overflow retains old facts, commits recovery, then resends once`, native, async t => {
    const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
    const preview = typeof BasicCompactionEngine.prototype.routedBudgets === 'function'
    const hostCompatibility = { version: preview ? '0.4.0-alpha.1' : 'legacy' }
    const capacity = 32768, trace = [], summaryFacts = new Set()
    const body = '再写一轮。'
    let playing = false, attempts = 0, agent, chat
    const factsOf = text => [...new Set(text.match(/RECOVERY_FACT_\d+/g) || [])]
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { contextWindow: capacity,
      async *modelStream(request) {
        const serialized = JSON.stringify(request.messages), facts = factsOf(serialized)
        let reply = '正文保留。'
        if (request.purpose === 'compaction') {
          const tokens = Math.ceil(serialized.length / 4) + (request.maxTokens || 0)
          trace.push({ event: 'summary', tokens, facts })
          if (tokens > capacity) {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'maximum context length' } } }
            return
          }
          for (const fact of facts) summaryFacts.add(fact)
          reply = '摘要 ' + facts.join(' ') + '。'
        } else if (playing) {
          attempts++
          const tokens = Math.ceil(serialized.length / 4) + (request.maxTokens || 0)
          trace.push({ event: 'body', call: attempts, tokens, facts, chatCheckpoint: !!chat?.compaction })
          if (attempts === 1) {
            if (preview) assert.ok(tokens > capacity)
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_ERROR', message: 'prompt exceeds max length' } } }
            return
          }
          assert.ok(tokens <= capacity)
          const retried = foreground ? !!chat.compaction
            : sessionEvents(agent.session).some(event => event.type === 'compaction/summary')
          assert.ok(retried, JSON.stringify(trace))
          assert.match(serialized, /RECOVERY_FACT_0/)
          assert.match(serialized, /再写一轮。/)
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    t.after(() => h.dispose())
    agent = h.target.agent
    const id = agent.session.id
    // The preview native guard sees ~50k input; older hosts exercise their intact
    // ordinary recovery using the same terminal event sequence.
    const repeats = preview ? 1500 : 150
    const facts = Array.from({ length: 6 }, (_, i) => 'RECOVERY_FACT_' + i)
    chat = { id: 'test-game', sessionId: id, mode: 'story', messages: [] }
    for (let i = 0; i < facts.length; i++) {
      const text = facts[i] + ' old established story fact '.repeat(repeats)
      chat.messages.push(
        { role: 'user', turn: i + 1, messageUid: 'user-' + i, text },
        { role: 'assistant', turn: i + 1, messageUid: 'assistant-' + i, text: '正文保留。' },
      )
      agent.followup({ id: 'seed-' + i, role: 'user', content: [{ type: 'text', text }], source: { kind: 'human' } })
      await agent.whenIdle()
    }
    const backgroundAgentRunner = { owns: sessionId => !foreground && sessionId === id, requestContext: () => null }
    const readChat = async sessionId => foreground && sessionId === id ? chat : null
    const engine = new BasicCompactionEngine(h.ctx, { auto: true, maxTokens: 4096 })
    const projected = new WeakSet()
    let chatCompaction
    if (foreground) {
      const compaction = installTavernCompaction(h.ctx, {
        hostCompatibility, backgroundAgentRunner, agentRegistry: new Map(), taskStateReader: { forSession: readChat },
        backgroundTasks: { activity: () => null, exclusive: (_id, run) => run() },
        modelSelection: () => ({ provider: 'initialization-fixture', model: 'text' }),
        wholeReads: { allow: (_label, run) => run() },
        chatForSession: readChat,
        // The foreground test exercises Chat recovery, not native pressure.
        chatHeaderForSession: async () => null,
        readTavernSettings: async () => ({ contextCompaction: { retainRounds: 0 } }),
        runtimePrompt: () => '按顺序保留所有既有故事事实。',
        getPluginApi: () => null,
        updateChat: async (_id, update) => { update(chat); trace.push({ event: 'chat-checkpoint' }) },
      })
      chatCompaction = compaction.compactChatForeground
      h.ctx.on('llm/stream', (request, next) => {
        if (!playing || request.purpose === 'compaction' || projected.has(request)) return next()
        // The real request loop resends following the production Chat-history
        // projection. Keep the fixture's unrelated system/lorebook hooks out.
        const projectedRequest = {
          ...request,
          messages: [...projectChatHistoryMessages({ chat, session: agent.session }), request.messages.at(-1)],
        }
        projected.add(projectedRequest)
        return h.ctx.llm.stream(projectedRequest)
      }, { prepend: true })
    }
    installCompactionRequestProjection(h.ctx, sessionId => !foreground && sessionId === id)
    t.after(installCompactionPolicy(engine, (_agent, trigger, _signal, native, forced) =>
      foreground ? null : compactBackgroundIfNeeded({ trigger, forced, native, automatic: false }),
      { summarize: preview ? summarizeNativeCompaction : undefined }))
    registerRequestHooks({
      ctx: h.ctx, hostCompatibility, backgroundAgentRunner,
      chatForSession: readChat, chatHeaderForSession: readChat,
      chatOverflowCompaction: chatCompaction,
      foregroundStrategies: { prepareStep: async ({ decision }) => decision },
      cardMemory: { appendRecall: async ({ decision }) => decision },
      sessionStore: h.ctx.get('sessions'), tavernRetryLimiter: { handle: (_payload, next) => next() },
      requestCoordinates: new Map(), requestIdForMessages: () => 'fixture-recovery',
    })
    for (const event of ['agent/request-error', 'agent/request-finish']) {
      h.ctx.on(event, async (payload, next) => {
        const originalFailure = payload.reason?.failure ?? payload.failure
        const action = await next()
        const failure = payload.reason?.failure ?? payload.failure
        if (playing && failure) trace.push({ event, before: originalFailure?.code, failure: failure.code, action: action?.kind })
        return action
      }, { prepend: true })
    }
    if (foreground) chat.messages.push({ role: 'user', turn: 7, messageUid: 'pending', text: body })
    playing = true
    agent.followup({ id: 'recover-body', role: 'user', content: [{ type: 'text', text: body }], source: { kind: 'human' } })
    await agent.whenIdle()
    t.diagnostic(JSON.stringify(trace))
    assert.equal(attempts, 2)
    assert.ok(facts.every(fact => summaryFacts.has(fact)))
    const retry = trace.find(event => event.action === 'retry')
    assert.equal(retry?.event, preview ? 'agent/request-finish' : 'agent/request-error')
    assert.equal(retry.failure, 'CONTEXT_WINDOW_EXCEEDED')
    const events = sessionEvents(agent.session)
    const summary = foreground ? chat.compaction?.volumes : events.findLast(event => event.type === 'compaction/summary')?.data.summary
    assert.ok(facts.every(fact => JSON.stringify(summary || '').includes(fact)))
    assert.equal(events.filter(event => event.type === 'assistant/message').length, 7)
    assert.equal(events.some(event => event.type === 'compaction/summary'), !foreground)
  })
}
