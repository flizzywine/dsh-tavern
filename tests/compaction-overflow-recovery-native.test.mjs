import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { installCompactionRequestProjection } from '../tavern-plugin/lib/domain/compaction-request.js'
import { installCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { installTavernCompaction } from '../tavern-plugin/lib/host/compaction.js'
import { projectChatHistoryMessages } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { summarizeNativeCompaction } from '../tavern-plugin/lib/domain/bounded-compaction.js'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { isPreviewHost } from '../tavern-plugin/lib/domain/host-compatibility.js'
const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }
const nativeVersion = process.env.DSH_BOOT_MODULE
  ? createRequire(process.env.DSH_BOOT_MODULE)('@deepseek-ai/dsh-app-boot/package.json').version
  : ''

for (const mode of ['history', 'single-message', 'failed-chunk', 'cancelled-chunk', 'truncated-chunk', 'tokenizer-drift', 'optimistic-drift']) {
  test(`32K native overflow recovery: ${mode}`, native, async t => {
    const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
    const preview = isPreviewHost(nativeVersion)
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
  const faults = ['none', 'policy-off', 'transport-once', 'truncated-once', 'transport', 'truncated', 'cancelled', 'body-max-tokens']
  if (foreground) faults.push('resend-overflow', 'cancelled-before-commit')

  for (const fault of faults) test(`real AgentLoop: ${mode} overflow (${fault})`, native, async t => {
    const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
    const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', bootUrl))
    const preview = isPreviewHost(nativeVersion)
    if (!preview && !['none', 'policy-off'].includes(fault)) return t.skip('0.4 preview request-finish fault matrix')
    const hostCompatibility = { version: nativeVersion }
    const capacity = 32768, trace = []
    const facts = Array.from({ length: 6 }, (_, i) => 'RECOVERY_FACT_' + i)
    const summaryFacts = new Set()
    const body = '再写一轮。'
    const bodyRoute = { provider: 'initialization-fixture', model: 'text' }
    const summaryRoute = { provider: 'recovery-summary-fixture', model: 'summary' }
    let playing = false, attempts = 0, summaries = 0, agent, chat

    const modelStream = async function* (request, provider = bodyRoute.provider) {
      const serialized = JSON.stringify(request.messages)
      const included = [...new Set(serialized.match(/RECOVERY_FACT_\d+/g) || [])]
      const tokens = Math.ceil(serialized.length / 4) + (request.maxTokens || 0)
      const model = typeof request.model === 'string' ? request.model : request.model?.id
      const shouldFail = kind => fault === kind || (fault === kind + '-once' && summaries === 2)
      let reply = '正文保留。', finish = { kind: 'stop' }
      if (request.purpose === 'compaction') {
        summaries++
        trace.push({ event: 'summary', tokens, included, provider, model })
        assert.equal(provider, summaryRoute.provider)
        assert.equal(model, summaryRoute.model)
        if (summaries > 1 && shouldFail('transport')) throw Error('fixture summary transport failure')
        if (summaries === 2 && fault === 'cancelled') {
          agent.cancel({ kind: 'user' })
          request.signal?.throwIfAborted()
        }
        if (tokens > capacity) {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'maximum context length' } } }
          return
        }
        for (const fact of included) summaryFacts.add(fact)
        reply = '摘要 ' + included.join(' ') + '。'
        if (summaries > 1 && shouldFail('truncated')) finish = { kind: 'max-tokens', maxTokens: request.maxTokens }
      } else if (playing) {
        attempts++
        trace.push({ event: 'body', call: attempts, tokens, included, provider, model })
        assert.equal(provider, bodyRoute.provider)
        assert.equal(model, bodyRoute.model)
        if (fault === 'body-max-tokens') {
          reply = '截断前的半段正文。'
          finish = { kind: 'max-tokens', maxTokens: 4096 }
        } else if (attempts === 1 || fault === 'resend-overflow') {
          if (preview && attempts === 1) assert.ok(tokens > capacity)
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_ERROR', message: 'prompt exceeds max length' } } }
          return
        } else {
          assert.ok(tokens <= capacity)
          assert.ok(foreground ? chat.compaction : sessionEvents(agent.session).some(event => event.type === 'compaction/summary'))
          assert.ok(facts.every(fact => included.includes(fact)))
          assert.match(serialized, /再写一轮。/)
        }
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
      yield { type: 'finish', reason: finish }
    }
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { contextWindow: capacity, modelStream })
    t.after(() => h.dispose())
    const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
    class SummaryAdapter extends LlmAdapter {
      async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: capacity } } }
      async *stream(input) { yield* modelStream(input, summaryRoute.provider) }
    }
    h.ctx.llm.registerAdapter([summaryRoute.provider], new SummaryAdapter())
    agent = h.target.agent
    const id = agent.session.id
    chat = { id: 'test-game', sessionId: id, mode: fault === 'truncated-once' ? 'script' : 'story', messages: [] }
    for (let i = 0; i < facts.length; i++) {
      // Preview preflight sees a genuinely oversized region. For older hosts
      // exercise their ordinary terminal-event contract without the preview adapter.
      const text = facts[i] + ' old established story fact '.repeat(preview ? 1500 : 150)
      chat.messages.push(
        { role: 'user', turn: i + 1, messageUid: 'user-' + i, text },
        { role: 'assistant', turn: i + 1, messageUid: 'assistant-' + i, text: '正文保留。' },
      )
      agent.followup({ id: 'seed-' + i, role: 'user', content: [{ type: 'text', text }], source: { kind: 'human' } })
      await agent.whenIdle()
    }

    const backgroundAgentRunner = {
      owns: sessionId => !foreground && sessionId === id,
      requestContext: sessionId => !foreground && sessionId === id
        ? (fault === 'policy-off'
          ? { task: 'settlement', parentSessionId: 'parent-story', selection: bodyRoute }
          : { task: 'generic', gameModeActor: true, compactionPrompt: 'Keep all facts.', selection: bodyRoute }) : null,
    }
    const parent = { id: 'parent-story', mode: 'story', timeline: { participants: { background: { sessionId: id } } } }
    const readChat = async sessionId => foreground && sessionId === id ? chat
      : fault === 'policy-off' && !foreground && sessionId === 'parent-story' ? parent : null
    const engine = new BasicCompactionEngine(h.ctx, {
      auto: true, thresholdRatio: 0.5, ...(!preview ? { maxTokens: 4096 } : {}),
      summarizationProvider: summaryRoute.provider, summarizationModel: summaryRoute.model,
    })
    h.ctx.on('tavern/resolve-compaction', () => engine)
    const compaction = installTavernCompaction(h.ctx, {
      hostCompatibility, backgroundAgentRunner, agentRegistry: new Map(), taskStateReader: { forSession: readChat },
      backgroundTasks: { activity: () => null, exclusive: (_id, run) => run() },
      modelSelection: () => bodyRoute,
      wholeReads: { allow: (_label, run) => run() },
      chatForSession: readChat, chatHeaderForSession: readChat, sessionStateForSession: readChat,
      readTavernSettings: async () => ({ contextCompaction: { mode: 'manual', retainRounds: 0 }, defaultCompactionModel: summaryRoute }),
      runtimePrompt: () => '按顺序保留所有既有故事事实。',
      getPluginApi: () => fault === 'policy-off' ? { compactionPolicies: {
        registered: true,
        forGame: async gameId => {
          assert.equal(gameId, foreground ? id : 'parent-story')
          return foreground ? { foreground: { mode: 'off' } } : { background: { mode: 'off' } }
        },
      } } : null,
      updateChat: async (_id, update) => {
        if (playing && fault === 'cancelled-before-commit') agent.cancel({ kind: 'user' })
        const old = chat.compaction
        update(chat)
        if (chat.compaction !== old) trace.push({ event: 'chat-checkpoint' })
      },
    })
    await compaction.configureAgentCompaction(agent)
    if (preview && foreground && fault === 'none') {
      assert.equal(await engine.compactIfNeeded(agent, 'context-overflow', new AbortController().signal), null)
      assert.equal(summaries, 0, 'native overflow cannot start another foreground Chat summary')
    }
    if (foreground) {
      const projected = new WeakSet()
      h.ctx.on('llm/stream', (request, next) => {
        if (!playing || request.purpose === 'compaction' || projected.has(request)) return next()
        const projectedRequest = {
          ...request,
          messages: [...projectChatHistoryMessages({ chat, session: agent.session }), request.messages.at(-1)],
        }
        projected.add(projectedRequest)
        return h.ctx.llm.stream(projectedRequest)
      }, { prepend: true })
    }

    installCompactionRequestProjection(h.ctx, sessionId => !foreground && sessionId === id)
    registerRequestHooks({
      ctx: h.ctx, hostCompatibility, backgroundAgentRunner,
      chatForSession: readChat, chatHeaderForSession: readChat,
      chatOverflowCompaction: (sessionId, options) =>
        compaction.compactChatForeground(sessionId, { ...options, retainRoundsOverride: 0, trigger: 'context-overflow' }),
      foregroundStrategies: { prepareStep: async ({ decision }) => decision },
      cardMemory: { appendRecall: async ({ decision }) => decision },
      sessionStore: h.ctx.get('sessions'), tavernRetryLimiter: { handle: (_payload, next) => next() },
      requestCoordinates: new Map(), requestIdForMessages: () => 'fixture-recovery',
    })
    for (const event of ['agent/request-error', 'agent/request-finish']) {
      h.ctx.on(event, async (payload, next) => {
        const before = payload.reason?.failure?.code ?? payload.failure?.code
        const action = await next()
        const failure = payload.reason?.failure ?? payload.failure
        if (playing) trace.push({ event, before, failure: failure?.code, action: action?.kind })
        return action
      }, { prepend: true })
    }
    if (foreground) chat.messages.push({ role: 'user', turn: 7, messageUid: 'pending', text: body })
    const originalChat = structuredClone(chat)
    const initialGeneration = agent.session.surface.replaceGeneration
    playing = true
    agent.followup({ id: 'recover-body', role: 'user', content: [{ type: 'text', text: body }], source: { kind: 'human' } })
    await agent.whenIdle()
    t.diagnostic(JSON.stringify(trace))

    const recovered = fault === 'none' || fault === 'resend-overflow'
    const events = sessionEvents(agent.session)
    const chatWrites = trace.filter(event => event.event === 'chat-checkpoint').length
    const nativeWrites = events.filter(event => event.type === 'compaction/summary').length
    const retries = trace.filter(event => event.action === 'retry')
    assert.equal(attempts, recovered ? 2 : 1)
    assert.equal(retries.length, recovered ? 1 : 0)
    assert.equal(chatWrites, recovered && foreground ? 1 : 0)
    assert.equal(nativeWrites, recovered && !foreground ? 1 : 0)

    if (recovered) {
      assert.ok(facts.every(fact => summaryFacts.has(fact)))
      assert.equal(retries[0].event, preview ? 'agent/request-finish' : 'agent/request-error')
      assert.equal(retries[0].failure, 'CONTEXT_WINDOW_EXCEEDED')
      const summary = foreground ? chat.compaction?.volumes : events.findLast(event => event.type === 'compaction/summary')?.data.summary
      assert.ok(facts.every(fact => JSON.stringify(summary || '').includes(fact)))
      if (preview) assert.equal(summaries, foreground ? 5 : 9)
    } else {
      const expectedSummaries = { 'policy-off': 0, 'body-max-tokens': 0, 'cancelled-before-commit': 5 }
      assert.equal(summaries, expectedSummaries[fault] ?? 2)
      assert.deepEqual(chat, originalChat)
      assert.equal(agent.session.surface.replaceGeneration, initialGeneration)
      assert.ok(facts.every(fact => JSON.stringify(agent.session.deriveMessages()).includes(fact)))
    }
    const assistant = events.filter(event => event.type === 'assistant/message')
    assert.equal(assistant.length, fault === 'none' || fault === 'body-max-tokens' ? 7 : 6)
    if (fault === 'body-max-tokens') assert.match(JSON.stringify(assistant.at(-1).data), /截断前的半段正文。/)
  })
}
