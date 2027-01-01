import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  CONTEXT_WINDOW_EXCEEDED,
  isContextOverflow,
  normalizeProviderOverflow,
  requestFailureOf,
} from '../tavern-plugin/lib/domain/provider-overflow.js'
import { createTavernRetryLimiter } from '../tavern-plugin/lib/domain/tavern-retry-limiter.js'
import { compareDshVersions, isPreviewHost } from '../tavern-plugin/lib/domain/host-compatibility.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { bindPlayerInbox, registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'
import { createWholeReadGuard, scopeTurnHooks } from '../tavern-plugin/lib/domain/whole-read-guard.js'
import { createSaveTransferLoaders } from '../tavern-plugin/lib/domain/save-transfer-loaders.js'
import { buildGameSave } from '../tavern-plugin/lib/domain/game-save.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { STORY_SUMMARY_NOTE, storySummaryVolumes } from '../tavern-plugin/lib/domain/story-compaction.js'
import { installCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { installTavernCompaction } from '../tavern-plugin/lib/host/compaction.js'
import {
  DEFAULT_CJK_COMPACTION_RETRIES,
  DEFAULT_RETAIN_RATIO,
  compactCjkIfNeeded,
} from '../tavern-plugin/lib/domain/cjk-compaction.js'

function createWaterfallCtx() {
  const listeners = new Map()
  return {
    listeners,
    on(event, fn, opts) {
      const list = listeners.get(event) || []
      if (opts?.prepend) list.unshift(fn)
      else list.push(fn)
      listeners.set(event, list)
      return () => {
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      }
    },
    dispatch(event, payload, fallback = () => undefined) {
      const list = listeners.get(event) || []
      let idx = 0
      const next = () => (idx < list.length ? list[idx++](payload, next) : fallback())
      return next()
    },
  }
}

function makeSession(id = 'play-session') {
  const events = []
  return {
    id,
    events,
    append(type, data) {
      const event = { seq: events.length, type, data }
      events.push(event)
      return event
    },
    snapshotEvents() {
      return Object.freeze(events.slice())
    },
  }
}

test('a bridged request failure triggers Tavern overflow handling only on the native event', async () => {
  for (const [version, expectedIndex] of [
    ['0.3.0-rc.4', 1],
    ['0.4.0-alpha.1', 0],
    ['0.4.0-alpha.2', 0],
    ['0.4.0-rc.1', 0],
    ['0.4.0-rc.2', 0],
    ['0.4.1-alpha.1', 0],
    ['0.4.1-alpha.2', 0],
    ['0.4.0-alpha.3', 1],
    ['0.4.1-alpha.3', 1],
  ]) {
    const ctx = createWaterfallCtx()
    let compacted = 0
    registerRequestHooks({
      ctx, hostCompatibility: { version },
      backgroundAgentRunner: { owns: () => false },
      chatHeaderForSession: async () => ({ mode: 'story' }),
      chatOverflowCompaction: async () => { compacted++; return { changed: true } },
      tavernRetryLimiter: { handle: (_payload, next) => next() },
    })
    const base = { agent: { session: makeSession() }, turn: 1, step: 1 }
    const failure = { code: CONTEXT_WINDOW_EXCEEDED, message: 'too long' }
    const decisions = await Promise.all([
      ctx.dispatch('agent/request-finish', { ...base, attemptId: 1, reason: { kind: 'error', failure } }),
      ctx.dispatch('agent/request-error', { ...base, failure }),
    ])
    assert.equal(compacted, 1)
    assert.deepEqual(decisions[expectedIndex], { kind: 'retry' })
    assert.equal(decisions[1 - expectedIndex], undefined)
  }
})

test('provider-overflow: requestFailureOf and normalizeProviderOverflow cover agent/request-finish and legacy agent/request-error', () => {
  // Normal finishes yield undefined and stay untouched.
  for (const reason of [
    { kind: 'stop' },
    { kind: 'tool-calls' },
    { kind: 'max-tokens', maxTokens: 4096 },
    { kind: 'stop', failure: { message: 'prompt exceeds max length' } },
  ]) {
    const payload = { reason, failure: { message: 'prompt exceeds max length' } }
    assert.equal(requestFailureOf(payload), undefined)
    let passed = false
    assert.equal(normalizeProviderOverflow(payload, () => { passed = true; return 'ok' }), 'ok')
    assert.equal(passed, true)
    assert.equal(payload.reason.failure?.code, undefined)
  }

  // Error and aborted finishes extract and normalize payload.reason.failure.
  for (const kind of ['error', 'aborted']) {
    const payload = { reason: { kind, failure: { code: 'UNKNOWN', message: 'prompt exceeds max length' } } }
    assert.equal(requestFailureOf(payload), payload.reason.failure)
    normalizeProviderOverflow(payload, () => undefined)
    assert.equal(payload.reason.failure.code, CONTEXT_WINDOW_EXCEEDED)
    assert.equal(isContextOverflow(requestFailureOf(payload)), true)
  }

  // Frozen payload.reason is safely replaced instead of throwing in strict mode.
  const frozenPayload = { reason: Object.freeze({ kind: 'error', failure: Object.freeze({ message: 'prompt exceeds max length' }) }) }
  normalizeProviderOverflow(frozenPayload, () => undefined)
  assert.equal(frozenPayload.reason.failure.code, CONTEXT_WINDOW_EXCEEDED)

  // Legacy agent/request-error payload (no reason) continues to work.
  const legacy = { failure: { code: 'PROVIDER_ERROR', message: 'prompt exceeds max length (1261)' } }
  assert.equal(requestFailureOf(legacy), legacy.failure)
  normalizeProviderOverflow(legacy, () => undefined)
  assert.equal(legacy.failure.code, CONTEXT_WINDOW_EXCEEDED)
})

test('agent/request-finish: stop and tool-calls pass through untouched without retry even under always policy', async () => {
  const ctx = createWaterfallCtx()
  const session = makeSession('story-1')
  let overflowCalls = 0
  let downstreamCalls = 0
  const limiter = createTavernRetryLimiter({ owns: async () => true, wait: async () => true, enabled: async () => true })

  // Downstream host hook registered before Tavern hooks (Tavern uses prepend: true).
  ctx.on('agent/request-finish', (_payload, next) => { downstreamCalls++; return next() })
  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    chatForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatOverflowCompaction: async () => { overflowCalls++; return { changed: true } },
    ctx,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: limiter,
  })

  for (const kind of ['stop', 'tool-calls']) {
    const decision = await ctx.dispatch('agent/request-finish', {
      agent: { session },
      turn: 1,
      step: 1,
      config: { provider: 'deepseek', model: 'deepseek-chat' },
      reason: { kind },
      retryPolicy: { mode: 'always', initialDelayMs: 10 },
      signal: new AbortController().signal,
    })
    assert.equal(decision, undefined)
  }
  assert.equal(downstreamCalls, 2)
  assert.equal(overflowCalls, 0)
  assert.equal(session.events.length, 0)
})

test('agent/request-finish: aborted signal never retries transport errors or context overflow', async () => {
  const ctx = createWaterfallCtx()
  const session = makeSession('story-aborted')
  let overflowCalls = 0
  let downstreamRetryCalls = 0
  const limiter = createTavernRetryLimiter({ owns: async () => true, wait: async () => true, enabled: async () => true })

  ctx.on('agent/request-finish', () => { downstreamRetryCalls++; return { kind: 'retry' } })
  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    chatForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatOverflowCompaction: async () => { overflowCalls++; return { changed: true } },
    ctx,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: limiter,
  })

  const ac = new AbortController()
  ac.abort()

  const transportDecision = await ctx.dispatch('agent/request-finish', {
    agent: { session },
    turn: 1,
    step: 1,
    config: { provider: 'deepseek', model: 'deepseek-chat' },
    reason: { kind: 'aborted', failure: { code: 'TRANSPORT', message: 'aborted' } },
    retryPolicy: { mode: 'always', initialDelayMs: 10 },
    signal: ac.signal,
  })
  assert.equal(transportDecision, undefined)

  const overflowDecision = await ctx.dispatch('agent/request-finish', {
    agent: { session },
    turn: 1,
    step: 1,
    config: { provider: 'zhipu', model: 'glm' },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context length exceeded' } },
    signal: ac.signal,
  })
  assert.equal(overflowDecision, undefined)

  // Also test chatOverflowCompaction handler directly with a pass-through retry limiter.
  const ctx2 = createWaterfallCtx()
  let overflowCalls2 = 0
  ctx2.on('agent/request-finish', () => { downstreamRetryCalls++; return { kind: 'retry' } })
  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    chatForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatOverflowCompaction: async () => { overflowCalls2++; return { changed: true } },
    ctx: ctx2,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: { handle: (_p, next) => next() },
  })
  const directOverflowDecision = await ctx2.dispatch('agent/request-finish', {
    agent: { session },
    turn: 2,
    step: 1,
    config: { provider: 'zhipu', model: 'glm' },
    reason: { kind: 'error', failure: { code: 'UNKNOWN', message: 'prompt exceeds max length' } },
    signal: ac.signal,
  })
  assert.equal(directOverflowDecision, undefined)
  assert.equal(overflowCalls, 0)
  assert.equal(overflowCalls2, 0)
  assert.equal(downstreamRetryCalls, 0)
  assert.equal(session.events.length, 0)
})

test('agent/request-finish: max-tokens guard blocks upstream beforeResend for story/script/background and passes through card/non-tavern', async () => {
  const ctx = createWaterfallCtx()
  const modes = new Map([
    ['s-story', { id: 'c-story', mode: 'story' }],
    ['s-script', { id: 'c-script', mode: 'script' }],
    ['s-card', { id: 'c-card', mode: 'card' }],
  ])
  const bgIds = new Set(['s-bg'])
  let compactionBasicCalls = 0
  let beforeResendCalls = 0

  // Simulate upstream dsh-compaction-basic registered on agent/request-finish.
  ctx.on('agent/request-finish', async ({ reason }, next) => {
    compactionBasicCalls++
    if (reason?.kind === 'max-tokens' && reason.maxTokens !== undefined) {
      return { kind: 'retry', beforeResend: async () => { beforeResendCalls++ } }
    }
    return next()
  })

  const limiter = createTavernRetryLimiter({
    owns: async agent => bgIds.has(agent?.session?.id) || modes.has(agent?.session?.id),
    wait: async () => true,
    enabled: async () => true,
  })
  registerRequestHooks({
    backgroundAgentRunner: { owns: id => bgIds.has(id) },
    chatForSession: async id => modes.get(id) ?? null,
    chatHeaderForSession: async id => modes.get(id) ?? null,
    chatOverflowCompaction: async () => ({ changed: true }),
    ctx,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: limiter,
  })

  const signal = new AbortController().signal

  // 1. Foreground story, foreground script, and background agent are all blocked (with AND without maxTokens).
  for (const sessionId of ['s-story', 's-script', 's-bg']) {
    for (const reason of [{ kind: 'max-tokens', maxTokens: 4096 }, { kind: 'max-tokens', recoveredFrom: 'error' }]) {
      const action = await ctx.dispatch('agent/request-finish', {
        agent: { session: makeSession(sessionId) },
        turn: 1,
        step: 1,
        config: { provider: 'deepseek', model: 'deepseek-chat' },
        reason,
        signal,
      })
      assert.equal(action, undefined, `${sessionId} (${JSON.stringify(reason)}) must block downstream beforeResend`)
    }
  }
  assert.equal(compactionBasicCalls, 0)
  assert.equal(beforeResendCalls, 0)

  // 2. Card workbench and non-Tavern sessions pass through to upstream dsh-compaction-basic.
  for (const sessionId of ['s-card', 's-non-tavern']) {
    const action = await ctx.dispatch('agent/request-finish', {
      agent: { session: makeSession(sessionId) },
      turn: 1,
      step: 1,
      config: { provider: 'deepseek', model: 'deepseek-chat' },
      reason: { kind: 'max-tokens', maxTokens: 4096 },
      signal,
    })
    assert.equal(action?.kind, 'retry', `${sessionId} should pass through to host max-tokens retry`)
    assert.equal(typeof action?.beforeResend, 'function')
  }
  assert.equal(compactionBasicCalls, 2)
})

test('agent/request-finish: partial submit_story prose on max-tokens is preserved once without duplicate request or resend', async () => {
  const ctx = createWaterfallCtx()
  const session = makeSession('story-partial')
  const finalized = []
  const failures = []
  let requestCount = 0
  let beforeResendCalls = 0

  // Upstream dsh-compaction-basic handler that would discard streamed prose and resend.
  ctx.on('agent/request-finish', async ({ reason }, next) => {
    if (reason?.kind === 'max-tokens' && reason.maxTokens !== undefined) {
      return { kind: 'retry', beforeResend: async () => { beforeResendCalls++ } }
    }
    return next()
  })

  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    chatForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatOverflowCompaction: async () => ({ changed: true }),
    ctx,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: createTavernRetryLimiter({ owns: async () => true, wait: async () => true, enabled: async () => true }),
  })

  registerTurnLifecycleHooks({
    ctx,
    autoChoices: { cancel() {}, completed: async () => {} },
    pluginBodyGeneration: { validateResult: async () => {} },
    reconcileWhenIdle() {},
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => undefined,
    clearRuntimePresetRequestState() {},
    contentText: () => '继续',
    ensureNativeSystemPrefix: async () => {},
    foregroundStrategies: {},
    nativeWorldBookTemplateContext: async () => ({}),
    publishResourceWorkspace: async () => null,
    readChatCard: async () => undefined,
    requestPerformance: { run: async (_m, _id, op) => op() },
    userMessageForTurn: () => ({ role: 'user', content: [{ type: 'text', text: '继续' }] }),
    requestIdForTurn: () => 'req-partial',
    runtimePrompt: () => '',
    sessionStore: { flush() {} },
    turnOrchestrator: { recordFailure: async value => failures.push(value), modeFor: async () => 'story' },
    foregroundHandoff: { finalize: async value => { finalized.push(value); return {} }, end() {} },
    replaceAssistantReply() {},
  })

  // Simulate DSH 0.4.0 agent-loop retry loop for a turn whose submit_story hits max-tokens.
  session.append('turn/start', { turn: 2 })
  const signal = new AbortController().signal
  for (let attempt = 0; attempt < 3; attempt++) {
    requestCount++
    const stream = [
      { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'tool-call' } },
      {
        type: 'tool-call-chunks',
        index: 0,
        id: `call-${requestCount}`,
        name: 'submit_story',
        args: ['{"content":"雨点敲打在石阶上，', '远处的灯火忽明忽暗。'],
      },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'max-tokens', maxTokens: 4096 } } },
    ]
    const action = await ctx.dispatch('agent/request-finish', {
      agent: { session },
      turn: 2,
      step: 1,
      config: { provider: 'deepseek', model: 'deepseek-chat' },
      reason: { kind: 'max-tokens', maxTokens: 4096 },
      signal,
    })
    if (action?.kind === 'retry') {
      session.append('assistant/attempt', { turn: 2, step: 1, stream })
      await action.beforeResend?.()
      continue
    }
    session.append('assistant/attempt', { turn: 2, step: 1, stream })
    break
  }
  await ctx.dispatch('agent/turn-stopping', { agent: { session }, turn: 2, reason: { kind: 'max-tokens' } })

  assert.equal(requestCount, 1, 'max-tokens must not trigger a second LLM request')
  assert.equal(beforeResendCalls, 0, 'dsh-compaction-basic beforeResend must not run')
  assert.equal(failures.length, 0)
  assert.equal(finalized.length, 1, 'partial submit_story prose must be finalized exactly once')
  assert.equal(finalized[0].assistantText, '雨点敲打在石阶上，远处的灯火忽明忽暗。')
  assert.equal(finalized[0].incomplete, true)
})

test('agent/request-finish: auto-retry enabled vs disabled request counts, provider/failure logging, overflow recovery, and legacy agent/request-error', async () => {
  async function runScenario({ retryEnabled, eventName, reason, failure, retryPolicy, provider = 'deepseek', overflowChanged = false }) {
    const ctx = createWaterfallCtx()
    const session = makeSession('story-retry')
    let downstreamRetries = 0
    let overflowCompactions = 0

    // Simulate upstream dsh-llm-retry (would retry up to 5 times if unblocked).
    const retryHandler = (payload) => {
      if (downstreamRetries < 5 && (requestFailureOf(payload) !== undefined)) {
        downstreamRetries++
        return { kind: 'retry' }
      }
      return undefined
    }
    ctx.on('agent/request-finish', retryHandler)
    ctx.on('agent/request-error', retryHandler)

    const limiter = createTavernRetryLimiter({
      owns: async () => true,
      wait: async () => true,
      enabled: async () => retryEnabled,
    })
    registerRequestHooks({
      backgroundAgentRunner: { owns: () => false },
      chatForSession: async () => ({ id: 'c1', mode: 'story' }),
      chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
      chatOverflowCompaction: async () => { overflowCompactions++; return { changed: overflowChanged } },
      ctx,
      foregroundStrategies: {},
      requestCoordinates: new Map(),
      requestIdForMessages: () => 'req-1',
      sessionStore: { flush: async () => {} },
      tavernRetryLimiter: limiter,
    })

    let requests = 0
    const signal = new AbortController().signal
    session.append('turn/start', { turn: 3 })
    while (requests < 10) {
      requests++
      const payload = eventName === 'agent/request-finish'
        ? {
            agent: { session },
            turn: 3,
            step: 1,
            config: { provider, model: 'deepseek-chat' },
            reason: structuredClone(reason),
            retryPolicy,
            signal,
          }
        : {
            agent: { session },
            turn: 3,
            step: 1,
            provider,
            failure: structuredClone(failure),
            retryPolicy,
            signal,
          }
      const action = await ctx.dispatch(eventName, payload)
      if (action?.kind !== 'retry') break
      if (overflowChanged && overflowCompactions > 0) break // stop after single overflow retry verification
    }
    return { requests, downstreamRetries, overflowCompactions, session }
  }

  // 1. Auto-retry enabled on 0.4.0 agent/request-finish: exactly 2 requests (1 initial + 1 retry), logs normalized provider/failure.
  const enabledRes = await runScenario({
    retryEnabled: true,
    eventName: 'agent/request-finish',
    reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'socket closed' } },
    retryPolicy: { mode: 'normal', maxRetries: 5, retryableCodes: ['TRANSPORT'], initialDelayMs: 5 },
    provider: 'deepseek-official',
  })
  assert.equal(enabledRes.requests, 2)
  assert.equal(enabledRes.downstreamRetries, 0)
  const retryEvents = enabledRes.session.events.filter(e => e.type === 'llm/retry')
  assert.equal(retryEvents.length, 1)
  assert.equal(retryEvents[0].data.provider, 'deepseek-official')
  assert.deepEqual(retryEvents[0].data.failure, { code: 'TRANSPORT', message: 'socket closed' })

  // 2. Auto-retry disabled on 0.4.0 agent/request-finish: exactly 1 request, even with retryPolicy normal, always, or missing.
  for (const retryPolicy of [
    { mode: 'normal', maxRetries: 5, retryableCodes: ['TRANSPORT'] },
    { mode: 'always', initialDelayMs: 5 },
    undefined,
  ]) {
    const disabledRes = await runScenario({
      retryEnabled: false,
      eventName: 'agent/request-finish',
      reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'socket closed' } },
      retryPolicy,
    })
    assert.equal(disabledRes.requests, 1, `auto-retry disabled must make exactly 1 request (policy=${JSON.stringify(retryPolicy)})`)
    assert.equal(disabledRes.downstreamRetries, 0)
    assert.equal(disabledRes.session.events.filter(e => e.type === 'llm/retry').length, 0)
  }

  // 3. Unrecognized overflow on 0.4.0 agent/request-finish normalizes and triggers chatOverflowCompaction even when auto-retry is off.
  const overflowRes = await runScenario({
    retryEnabled: false,
    eventName: 'agent/request-finish',
    reason: { kind: 'error', failure: { code: 'UNKNOWN', message: 'prompt exceeds max length' } },
    retryPolicy: { mode: 'always' },
    provider: 'zhipu',
    overflowChanged: true,
  })
  assert.equal(overflowRes.overflowCompactions, 1)
  assert.equal(overflowRes.downstreamRetries, 0)

  // 4. Legacy agent/request-error continues to work for both retry limiting and overflow compaction.
  const legacyRetry = await runScenario({
    retryEnabled: true,
    eventName: 'agent/request-error',
    failure: { code: 'TRANSPORT', message: 'connection reset' },
    retryPolicy: { mode: 'normal', maxRetries: 5, retryableCodes: ['TRANSPORT'] },
    provider: 'legacy-provider',
  })
  assert.equal(legacyRetry.requests, 2)
  assert.equal(legacyRetry.session.events.find(e => e.type === 'llm/retry').data.provider, 'legacy-provider')

  const legacyOverflow = await runScenario({
    retryEnabled: false,
    eventName: 'agent/request-error',
    failure: { code: 'UNKNOWN', message: 'prompt exceeds max length' },
    provider: 'zhipu',
    overflowChanged: true,
  })
  assert.equal(legacyOverflow.overflowCompactions, 1)
})

test('whole-read-guard: scopes agent/request-finish handlers as per-turn paths', () => {
  const ctx = createWaterfallCtx()
  const guard = createWholeReadGuard({ mode: 'throw', minFloors: 0 })
  const scoped = scopeTurnHooks(ctx, guard)
  let activeInFinish = false
  scoped.on('agent/request-finish', () => {
    activeInFinish = guard.active()
    guard.report('chat-1', 100)
  })
  assert.throws(
    () => ctx.dispatch('agent/request-finish', {}),
    error => error?.code === 'DSH_TAVERN_WHOLE_READ' && error.message.includes('agent/request-finish')
  )
  assert.equal(activeInFinish, true)
})

test('save import: createFromData ownership (no double data.close) and real seed-written-then-start-failed orphan cleanup', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-save-import-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const resourcesDir = path.join(dataRoot, 'resources')
  const sessionsRoot = path.join(root, 'sessions')
  await mkdir(resourcesDir, { recursive: true })
  await mkdir(sessionsRoot, { recursive: true })

  function makeSaveB64() {
    const chat = {
      id: 'old-chat',
      sessionId: 'old-session',
      mode: 'story',
      cardPath: 'cards/a.json',
      cardDefinitionSnapshot: { name: 'A' },
      messages: [{ role: 'assistant', turn: 1, text: '开场剧情' }],
    }
    return buildGameSave({
      chat,
      revisions: [],
      session: {
        header: { id: 'old-session', agentPreset: 'tavern' },
        events: [{ seq: 0, type: 'turn/end', data: { turn: 1 } }],
      },
      plugins: { data: {}, media: {}, attachments: [] },
      tavernVersion: '3.1.0',
    }).toString('base64')
  }

  function buildLoaderEnv({
    failCreateFromData = false, failSetupBeforeCreateFromData = false, legacyHost = false,
    reserveDeletionFails = false, version = '0.4.0-alpha.1', failLegacyCreate = false, failLegacyDispose = false,
    failFlush = false, replaceAtFlush = false, failSeedAcquire = false,
  } = {}) {
    const openWriters = new Set()
    const liveAgents = new Map()
    const workspaceSessions = new Set()
    const reservations = new Map()
    const closeCounts = new Map()
    const createdCalls = []
    let uidCounter = 0

    const sessionDirFor = id => path.join(sessionsRoot, id)
    const sessionFileFor = id => path.join(sessionDirFor(id), 'session.jsonl')

    const persistence = {
      locate: ({ id }) => ({ path: sessionFileFor(id) }),
      ...(legacyHost ? {} : {
        async reserveDeletion(id) {
          if (reserveDeletionFails) throw new Error('SESSION_DELETE_UNSUPPORTED')
          if (openWriters.has(id)) throw new Error(`session "${id}" is already owned by an active write handle`)
          const dir = existsSync(sessionDirFor(id)) ? sessionDirFor(id) : undefined
          const reservation = {
            released: false,
            async delete() {
              if (dir) await rm(dir, { recursive: true, force: true })
              reservations.delete(id)
            },
            async release() {
              this.released = true
              reservations.delete(id)
            },
          }
          reservations.set(id, reservation)
          return reservation
        },
      }),
    }

    const sessionData = legacyHost ? undefined : {
      async create(sessionId, meta, options) {
        createdCalls.push({ kind: 'sessionData.create', sessionId, meta, options })
        const dir = sessionDirFor(sessionId)
        await mkdir(dir, { recursive: true })
        await writeFile(sessionFileFor(sessionId), JSON.stringify({ header: { id: sessionId, ...meta }, seed: options.seed }) + '\n')
        if (failSeedAcquire) throw new Error('seed acquisition failed')
        openWriters.add(sessionId)
        closeCounts.set(sessionId, 0)
        return {
          header: { id: sessionId, ...meta },
          seed: options.seed,
          inheritedEventCount: options.inheritedEventCount,
          async close() {
            closeCounts.set(sessionId, (closeCounts.get(sessionId) || 0) + 1)
            openWriters.delete(sessionId)
          },
        }
      },
    }

    const agents = {
      ...(legacyHost ? {} : {
        async createFromData(data, options) {
          createdCalls.push({ kind: 'agents.createFromData', sessionId: data.header.id, options })
          try {
            if (failCreateFromData) throw new Error('agent startup exploded after seed write')
            const session = { id: data.header.id, events: data.seed }
            const agent = { session }
            liveAgents.set(session.id, agent)
            return {
              agent,
              async dispose() {
                liveAgents.delete(session.id)
                await data.close()
              },
            }
          } catch (error) {
            // Mirror real DSH AgentRegistry/AgentLoop ownership: host closes `data` on failure.
            await data.close()
            throw error
          }
        },
      }),
      async create(input) {
        createdCalls.push({ kind: 'agents.create', input })
        const dir = sessionDirFor(input.sessionId)
        await mkdir(dir, { recursive: true })
        await writeFile(sessionFileFor(input.sessionId), JSON.stringify({ id: input.sessionId }) + '\n')
        if (failLegacyCreate) throw new Error('legacy startup failed after writing the session')
        const session = { id: input.sessionId, events: input.seed }
        const agent = { session }
        liveAgents.set(session.id, agent)
        return {
          agent,
          async dispose() {
            if (failLegacyDispose) throw new Error('legacy writer was not disposed')
            liveAgents.delete(session.id)
          },
        }
      },
    }

    const workspace = {
      id: 'ws-main',
      async attachSession(id) { workspaceSessions.add(id) },
      async detachSession(id) { workspaceSessions.delete(id) },
    }
    const workspaceRegistry = {
      resolveByPath: async () => workspace,
      resolveBySession: id => (workspaceSessions.has(id) ? workspace : undefined),
    }

    const services = new Map([
      ['agents', agents],
      ['sessionData', sessionData],
      ['sessionPersistence', persistence],
      ['workspaceRegistry', workspaceRegistry],
      ['attachments', { saveImage: async () => 'att-1', saveFile: async () => 'att-2' }],
    ])

    const publishedChats = new Map()
    const loaders = createSaveTransferLoaders({
      ctx: { get: name => services.get(name) },
      dataRoot,
      tavernVersion: '3.1.0',
      hostCompatibility: { version: legacyHost ? '0.3.0-rc.4' : version },
      uid: prefix => `${prefix}-${++uidCounter}`,
      agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
      sessionStore: { async flush(session) {
        if (replaceAtFlush) {
          const dir = sessionDirFor(session.id)
          await rename(dir, dir + '-original')
          await mkdir(dir)
          await writeFile(path.join(dir, 'keep'), 'other owner')
        }
        if (failFlush) throw new Error('flush failed')
      } },
      profileData: { writeBytes: async () => {} },
      fileResources: {
        list: async () => [],
        readText: async () => undefined,
        importCard: async () => 'cards/imported.json',
      },
      cardPreparation: { create: () => ({}), present: () => ({ name: 'A' }) },
      cardArchives: {},
      readCard: async () => ({ name: 'A' }),
      deleteCard: async () => {},
      runtimePresets: { fullSnapshot: async () => null },
      sceneWorldbookArchive: { importForSave: async () => {}, forgetChat: async () => {} },
      rawWriteChat: async state => ({ ...state, _storageRevision: 1 }),
      conversationRegistry: {
        publish: async saved => { publishedChats.set(saved.id, saved) },
        remove: async id => { publishedChats.delete(id) },
      },
      adoptConversationConfiguration: chat => chat,
      tavernPresetSetup: preset => {
        if (failSetupBeforeCreateFromData) throw new Error('preset setup failed before createFromData')
        return () => preset
      },
      getPluginApi: () => ({ importGame: async () => {} }),
    })

    return { loaders, openWriters, liveAgents, workspaceSessions, reservations, closeCounts, createdCalls, publishedChats, sessionDirFor }
  }

  // Case 1: Normal 0.4.0 import via sessionData.create + agents.createFromData.
  for (const version of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']) {
    const okEnv = buildLoaderEnv({ version })
    const okResult = await okEnv.loaders.importGameSave({ fileB64: makeSaveB64() })
    assert.equal(okEnv.createdCalls.map(c => c.kind).join(','), 'sessionData.create,agents.createFromData')
    assert.equal(okEnv.closeCounts.get(okResult.sessionId), 1, 'data closed once when handle disposes')
    assert.equal(okEnv.openWriters.size, 0)
    assert.equal(okEnv.liveAgents.size, 0)
    assert.equal(okEnv.workspaceSessions.has(okResult.sessionId), true)
    assert.equal(existsSync(okEnv.sessionDirFor(okResult.sessionId)), true)
  }

  // Case 2: Seed written by sessionData.create, then agents.createFromData throws.
  for (const version of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']) {
    const failStartEnv = buildLoaderEnv({ failCreateFromData: true, version })
    await assert.rejects(
      failStartEnv.loaders.importGameSave({ fileB64: makeSaveB64() }),
      /agent startup exploded after seed write/
    )
    const failedSessionId = failStartEnv.createdCalls[0].sessionId
    assert.equal(failStartEnv.closeCounts.get(failedSessionId), 1, 'must NOT double-close data after createFromData fails')
    assert.equal(existsSync(failStartEnv.sessionDirFor(failedSessionId)), false, 'persisted seed dir must be removed')
    assert.equal(failStartEnv.workspaceSessions.has(failedSessionId), false, 'workspace must not retain session link')
    assert.equal(failStartEnv.liveAgents.has(failedSessionId), false, 'agent registry must not retain failed agent')
    assert.equal(failStartEnv.openWriters.size, 0, 'write handle must be released')
    assert.equal(failStartEnv.reservations.size, 0, 'deletion reservation must be completed')
  }

  // Validate preset setup before acquiring ownership of the session data.
  const failBeforeEnv = buildLoaderEnv({ failSetupBeforeCreateFromData: true })
  await assert.rejects(
    failBeforeEnv.loaders.importGameSave({ fileB64: makeSaveB64() }),
    /preset setup failed before createFromData/
  )
  assert.equal(failBeforeEnv.createdCalls.length, 0, 'a bad preset must not seed a session')
  assert.equal(failBeforeEnv.openWriters.size, 0)

  // A backend can refuse deletion while the session belongs to another writer.
  const fallbackRmEnv = buildLoaderEnv({ failCreateFromData: true, reserveDeletionFails: true })
  await assert.rejects(
    fallbackRmEnv.loaders.importGameSave({ fileB64: makeSaveB64() }),
    /agent startup exploded after seed write/
  )
  const fallbackSessionId = fallbackRmEnv.createdCalls[0].sessionId
  assert.equal(existsSync(fallbackRmEnv.sessionDirFor(fallbackSessionId)), true, 'preserve the session when deletion is refused')

  // 0.3 needs explicit create mode when the two seeded-session APIs are present.
  const host03 = buildLoaderEnv({ version: '0.3.0-rc.4' })
  const result03 = await host03.loaders.importGameSave({ fileB64: makeSaveB64() })
  assert.equal(host03.createdCalls.map(c => c.kind).join(','), 'sessionData.create,agents.createFromData')
  assert.equal(host03.createdCalls[1].options.mode, 'create')
  assert.equal(existsSync(host03.sessionDirFor(result03.sessionId)), true)

  const legacyEnv = buildLoaderEnv({ legacyHost: true })
  const legacyResult = await legacyEnv.loaders.importGameSave({ fileB64: makeSaveB64() })
  assert.equal(legacyEnv.createdCalls.map(c => c.kind).join(','), 'agents.create')
  assert.equal(existsSync(legacyEnv.sessionDirFor(legacyResult.sessionId)), true)

  const failedLegacy = buildLoaderEnv({ legacyHost: true, failLegacyCreate: true })
  await assert.rejects(failedLegacy.loaders.importGameSave({ fileB64: makeSaveB64() }), /legacy startup failed/)
  assert.equal(existsSync(failedLegacy.sessionDirFor(failedLegacy.createdCalls[0].input.sessionId)), true)

  const failedSeed = buildLoaderEnv({ failSeedAcquire: true })
  await assert.rejects(failedSeed.loaders.importGameSave({ fileB64: makeSaveB64() }), /seed acquisition failed/)
  assert.equal(existsSync(failedSeed.sessionDirFor(failedSeed.createdCalls[0].sessionId)), true)

  for (const replaceAtFlush of [false, true]) {
    const env = buildLoaderEnv({ legacyHost: true, failFlush: true, replaceAtFlush })
    await assert.rejects(env.loaders.importGameSave({ fileB64: makeSaveB64() }), /flush failed/)
    const dir = env.sessionDirFor(env.createdCalls[0].input.sessionId)
    assert.equal(existsSync(dir), replaceAtFlush)
    if (replaceAtFlush) assert.equal(existsSync(path.join(dir, 'keep')), true)
  }

  const stillOpen = buildLoaderEnv({ legacyHost: true, failLegacyDispose: true })
  await assert.rejects(stillOpen.loaders.importGameSave({ fileB64: makeSaveB64() }), /legacy writer was not disposed/)
  assert.equal(existsSync(stillOpen.sessionDirFor(stillOpen.createdCalls[0].input.sessionId)), true)
})

test('Workspace v3: getResourceWorkspace handles defaultEnvironmentId, multi-workspace same directory, relocation, and legacy fallback', async () => {
  const sharedDir = '/projects/shared'
  const wsA = { id: 'ws-a', defaultEnvironmentId: 'env-a' }
  const wsB = { id: 'ws-b', defaultEnvironmentId: 'env-b' }
  const wsOld = { id: 'ws-old', defaultEnvironmentId: 'env-old' }
  const wsEmpty = { id: 'ws-empty', defaultEnvironmentId: 'env-empty' }
  const envMainDirs = new Map([
    ['env-a', sharedDir],
    ['env-b', sharedDir],
    ['env-old', '/projects/junction-old'],
    ['env-empty', ''],
  ])
  const workspaces = new Map([wsA, wsB, wsOld, wsEmpty].map(w => [w.id, w]))

  let findMatches = () => []
  const registryV3 = {
    get: id => workspaces.get(id),
    environments: { mainDirectory: id => envMainDirs.get(id) },
    findByMainDirectory: async dir => findMatches(dir),
    resolveByPath: async () => { throw new Error('v3 should prefer findByMainDirectory') },
  }
  const rpcV3 = createResourceHandlers({ ctx: { get: () => registryV3 }, dataRoot: '/data' })

  // 1. Multiple workspaces sharing one main directory: preserve the selected workspaceId (wsB, NOT wsA).
  findMatches = () => [wsA, wsB]
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsB.id }), { workspaceId: wsB.id })
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsA.id }), { workspaceId: wsA.id })

  // 2. Relocated junction pointing to a single canonical workspace -> adopts that single match.
  findMatches = () => [wsA]
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsOld.id }), { workspaceId: wsA.id })

  // 3. Relocated junction matching multiple unrelated workspaces -> preserves current workspace.id.
  findMatches = () => [wsA, wsB]
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsOld.id }), { workspaceId: wsOld.id })

  // 4. Relocated junction with zero matching workspaces -> returns { path: workspacePath }.
  findMatches = () => []
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsOld.id }), { path: '/projects/junction-old' })

  // 5. Missing mainDirectory -> returns { workspaceId }.
  assert.deepEqual(await rpcV3.getResourceWorkspace({ workspaceId: wsEmpty.id }), { workspaceId: wsEmpty.id })

  // 6. Legacy 0.2/0.3 workspace with `workspace.path` and only `resolveByPath`.
  const legacyWs = { id: 'ws-legacy', path: '/legacy/dir' }
  const canonicalWs = { id: 'ws-canonical', path: '/canonical/dir' }
  let legacyResolved = canonicalWs
  const registryLegacy = {
    get: id => (id === legacyWs.id ? legacyWs : undefined),
    resolveByPath: async () => legacyResolved,
  }
  const rpcLegacy = createResourceHandlers({ ctx: { get: () => registryLegacy }, dataRoot: '/data' })
  assert.deepEqual(await rpcLegacy.getResourceWorkspace({ workspaceId: legacyWs.id }), { workspaceId: canonicalWs.id })
  legacyResolved = undefined
  assert.deepEqual(await rpcLegacy.getResourceWorkspace({ workspaceId: legacyWs.id }), { path: '/legacy/dir' })
})

test('P2 compaction: storySummaryVolumes strips <recent-messages> blocks in standalone, trailing, and leading positions', () => {
  const checkpoint = {
    role: 'user',
    source: { kind: 'compact-checkpoint', compactionId: 'cmp-040' },
    content: [
      { type: 'text', text: 'Preamble\n\n<compacted-summary>' },
      { type: 'text', text: STORY_SUMMARY_NOTE },
      { type: 'text', text: '<recent-messages>\n[User] standalone quoted tail\n</recent-messages>' },
      { type: 'text', text: '<recent-messages>\nleading quote\n</recent-messages>\n\n【第 1–3 轮剧情摘要】\n第一卷内容。' },
      { type: 'text', text: '【第 4–6 轮剧情摘要】\n第二卷内容。\n\n<recent-messages>\n[Assistant] trailing quote\n</recent-messages>' },
      { type: 'text', text: '</compacted-summary>\n\n<recent-messages>\nfooter quote\n</recent-messages>' },
    ],
  }
  const volumes = storySummaryVolumes([checkpoint])
  assert.deepEqual(volumes, [
    { text: '【第 1–3 轮剧情摘要】\n第一卷内容。', through: 3 },
    { text: '【第 4–6 轮剧情摘要】\n第二卷内容。', through: 6 },
  ])
})

test('P2 compaction: compactPressure wrappers in auto-compaction.js and host/compaction.js forward 5th arg summaryPaused', async () => {
  // 1. Direct installCompactionPolicy wrapper forwarding.
  const receivedPolicyArgs = []
  const engine = {
    async compactIfNeeded() { return null },
    async compactPressure(...args) { receivedPolicyArgs.push(args); return { ok: true, args } },
  }
  const dispose = installCompactionPolicy(engine, async (_a, _t, _s, fb) => fb(), {
    compactPressure: (native, target, header, signal, modelSwitch, ...rest) =>
      native.call(engine, target, header, signal, modelSwitch, ...rest),
  })
  const ac = new AbortController()
  await engine.compactPressure({ session: { id: 'bg-1' } }, { hdr: 1 }, ac.signal, false, true, 'extra')
  assert.deepEqual(receivedPolicyArgs[0], [{ session: { id: 'bg-1' } }, { hdr: 1 }, ac.signal, false, true, 'extra'])
  dispose()

  // 2. End-to-end host/compaction.js configureAgentCompaction wrapper forwarding.
  const hostReceivedArgs = []
  const hostEngine = {
    async compactIfNeeded() { return null },
    async compactNow() { return null },
    async compactPressure(...args) { hostReceivedArgs.push(args); return { forwarded: true } },
    async compactRegion() { return null },
  }
  const ctx = {
    on() {},
    effect() {},
    get: name => (name === 'agentPresets' ? { serviceFor: () => hostEngine } : name === 'compaction' ? hostEngine : undefined),
    llm: { resolveModelInfo: async () => undefined },
    logger: console,
  }
  const { configureAgentCompaction } = installTavernCompaction(ctx, {
    agentRegistry: new Map(),
    modelSelection: () => null,
    foregroundSessionHost: {},
    wholeReads: { allow: (_label, fn) => fn() },
    readTavernSettings: async () => ({ contextCompaction: { mode: 'manual', rounds: 20, percent: 80, retainRounds: 10 } }),
    runtimePrompt: () => '',
    chatForSession: async () => null,
    chatHeaderForSession: async id => (id === 'play-1' ? { id: 'c1', mode: 'story' } : id === 'card-1' ? { id: 'c2', mode: 'card' } : null),
    sessionStateForSession: async () => null,
    taskStateReader: { forSession: async () => null },
    chatPersistence: { readSlice: async () => null },
    updateChat: async () => {},
    updateChatHeader: async () => {},
    sessionSignals: { publish() {} },
    storyEvents: { emit() {} },
    backgroundTasks: { activity: () => ({ busy: false }), exclusive: async (_id, fn) => fn() },
    backgroundAgentRunner: { owns: id => id === 'bg-1', requestContext: () => null },
    getPluginApi: () => null,
    queueSettlement: async () => {},
  })

  await configureAgentCompaction({ session: { id: 'bg-1' } })
  // Foreground play session stays bypassed (returns null without calling native).
  assert.equal(await hostEngine.compactPressure({ session: { id: 'play-1' } }, { h: 1 }, ac.signal, false, true), null)
  assert.equal(hostReceivedArgs.length, 0)
  // Background and card sessions forward 5th arg summaryPaused = true to native compactPressure.
  assert.deepEqual(await hostEngine.compactPressure({ session: { id: 'bg-1' } }, { h: 2 }, ac.signal, false, true), { forwarded: true })
  assert.deepEqual(await hostEngine.compactPressure({ session: { id: 'card-1' } }, { h: 3 }, ac.signal, true, false), { forwarded: true })
  assert.deepEqual(hostReceivedArgs[0], [{ session: { id: 'bg-1' } }, { h: 2 }, ac.signal, false, true])
  assert.deepEqual(hostReceivedArgs[1], [{ session: { id: 'card-1' } }, { h: 3 }, ac.signal, true, false])
  // Alpha.2 omits the 5th arg; pass-through preserves the 4-arg call without appending extra args.
  assert.deepEqual(await hostEngine.compactPressure({ session: { id: 'bg-1' } }, { h: 4 }, ac.signal, false), { forwarded: true })
  assert.deepEqual(hostReceivedArgs[2], [{ session: { id: 'bg-1' } }, { h: 4 }, ac.signal, false])
})

test('installTavernCompaction enables preview overflow ownership for explicitly supported 0.4 previews only', async () => {
  const ac = new AbortController()
  for (const [version, expectedPreview] of [
    ['0.4.0-alpha.1', true],
    ['0.4.0-alpha.2', true],
    ['0.4.0-rc.1', true],
    ['0.4.0-rc.2', true],
    ['0.4.1-alpha.1', true],
    ['0.4.1-alpha.2', true],
    ['0.3.0-rc.4', false],
    ['0.4.0-alpha.3', false],
    ['0.4.1-alpha.3', false],
  ]) {
    let chatCompactionReads = 0
    const nativeSummarize = async () => 'native-summary'
    const hostEngine = {
      async compactIfNeeded() { return null },
      async compactNow() { return null },
      async compactPressure() { return null },
      async compactRegion() { return null },
      summarize: nativeSummarize,
    }
    const ctx = {
      on() {},
      effect() {},
      get: name => (name === 'agentPresets' ? { serviceFor: () => hostEngine } : name === 'compaction' ? hostEngine : undefined),
      llm: { resolveModelInfo: async () => undefined },
      logger: console,
    }
    const { configureAgentCompaction } = installTavernCompaction(ctx, {
      agentRegistry: new Map(),
      hostCompatibility: { version },
      modelSelection: () => null,
      foregroundSessionHost: {},
      wholeReads: { allow: (_label, fn) => fn() },
      readTavernSettings: async () => ({ contextCompaction: { mode: 'manual', rounds: 20, percent: 80, retainRounds: 10 } }),
      runtimePrompt: () => '',
      chatForSession: async () => { chatCompactionReads++; return null },
      chatHeaderForSession: async id => (id === 'play-1' ? { id: 'c1', mode: 'story' } : null),
      sessionStateForSession: async () => null,
      taskStateReader: { forSession: async () => null },
      chatPersistence: { readSlice: async () => null },
      updateChat: async () => {},
      updateChatHeader: async () => {},
      sessionSignals: { publish() {} },
      storyEvents: { emit() {} },
      backgroundTasks: { activity: () => ({ busy: false }), exclusive: async (_id, fn) => fn() },
      backgroundAgentRunner: { owns: () => false, requestContext: () => null },
      getPluginApi: () => null,
      queueSettlement: async () => {},
    })

    await configureAgentCompaction({ session: { id: 'play-1' } })
    assert.equal(hostEngine.summarize !== nativeSummarize, expectedPreview, `summarize hook for ${version}`)
    assert.equal(await hostEngine.compactIfNeeded({ session: { id: 'play-1' } }, 'context-overflow', ac.signal), null)
    assert.equal(chatCompactionReads, expectedPreview ? 0 : 1, `foreground context-overflow bypass for ${version}`)
  }
})

test('P2 compaction: cjk-compaction uses independent DEFAULT_CJK_COMPACTION_RETRIES=1 and DEFAULT_RETAIN_RATIO=0.16 without reusing maxOverflowRetries', async () => {
  assert.equal(DEFAULT_CJK_COMPACTION_RETRIES, 1)
  assert.equal(DEFAULT_RETAIN_RATIO, 0.16)

  const cjk = size => '\u4e2d\u6587\u304b\u306a'.repeat(Math.ceil(size / 4)).slice(0, size)
  const msg = (role, text) => ({ id: crypto.randomUUID(), role, content: [{ type: 'text', text }], source: { kind: 'human' } })
  const checkpoint = text => ({ id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'plugin', plugin: 'compact' } })

  function runCjk({ config, summarySize }) {
    const messages = [msg('system', cjk(20000))]
    for (let i = 0; i < 12; i++) {
      messages.push(msg('user', '继续' + i), msg('assistant', cjk(12000)))
    }
    const events = messages.map((data, seq) => ({ seq, type: data.role === 'system' ? 'system/message' : `${data.role}/message`, data }))
    const session = {
      get seq() { return events.length },
      surface: { nodes: events.map(e => e.seq) },
      eventAt: seq => events[seq],
      deriveEventMessage: event => event.data,
      requestHeader: () => ({ config: { provider: 'fake', model: 'text' } }),
    }
    const meter = {
      measure() {
        const nodes = session.surface.nodes.map(seq => ({ seq, tokens: Math.ceil(events[seq].data.content[0].text.length / 4) + 8 }))
        const surfaceTokens = nodes.reduce((s, n) => s + n.tokens, 0)
        return { nodes, surfaceTokens, surfaceDeltaTokens: 0, baseline: { kind: 'estimated', tokens: surfaceTokens } }
      },
    }
    let compactCalls = 0
    const engine = {
      config,
      ctx: { get: () => undefined, logger: console },
      async compactRegion(start, end) {
        compactCalls++
        const first = session.surface.nodes.indexOf(start)
        const last = session.surface.nodes.indexOf(end)
        const seq = events.length
        events.push({ seq, type: 'user/message', data: checkpoint(cjk(summarySize(compactCalls))) })
        session.surface.nodes.splice(first, last - first + 1, seq)
        return { shadowedRange: { start, end } }
      },
    }
    return {
      get compactCalls() { return compactCalls },
      run: () => compactCjkIfNeeded({
        engine,
        agent: { session },
        meter,
        llm: { resolveModelInfo: async () => ({ context: { contextWindow: 200000 } }) },
        balancedBefore: () => true,
        trigger: 'pressure',
        signal: new AbortController().signal,
        native: () => assert.fail('unexpected native fallback'),
      }),
    }
  }

  // 1. DSH 0.4.0 BasicCompactionConfig shape (no compactionRetries, no retainRatio, maxOverflowRetries: 0):
  // still uses DEFAULT_RETAIN_RATIO = 0.16 and DEFAULT_CJK_COMPACTION_RETRIES = 1 (allows 2nd attempt to succeed).
  const retryToSucceed = runCjk({
    config: { thresholdRatio: 0.5, maxOverflowRetries: 0, modelPolicies: [] },
    summarySize: call => (call === 1 ? 80000 : 1000),
  })
  const result = await retryToSucceed.run()
  assert.ok(result)
  assert.equal(retryToSucceed.compactCalls, 2, 'must use DEFAULT_CJK_COMPACTION_RETRIES=1 (2 total attempts), not maxOverflowRetries=0')

  // 2. When maxOverflowRetries is 5 and compactionRetries is omitted, must still cap at 2 attempts (1 retry), NOT 6.
  const cappedAtDefault = runCjk({
    config: { thresholdRatio: 0.5, maxOverflowRetries: 5, modelPolicies: [] },
    summarySize: () => 95000,
  })
  await assert.rejects(cappedAtDefault.run(), /cannot reach its safe target/)
  assert.equal(cappedAtDefault.compactCalls, 2, 'must NOT reuse maxOverflowRetries=5')
})

const bootModule = process.env.DSH_BOOT_MODULE
const nativeVersion = bootModule
  ? createRequire(bootModule)('@deepseek-ai/dsh-app-boot/package.json').version
  : ''
const native = {
  skip: !bootModule || !isPreviewHost(nativeVersion),
  timeout: 30000,
}

async function bootJsonlAgentLoop(t) {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  // Trigger lazy host-session-patch preload on dsh-session before booting dsh-session-data-persisted.
  await import(new URL('../../dsh-session/lib/index.js', bootUrl).href).catch(() => {})
  const { boot } = await import(bootUrl.href)
  const { resolveSessionPluginEntries } = await import('./fixtures/dsh-session-boot.mjs')

  const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-real-save-import-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const resourcesDir = path.join(dataRoot, 'resources')
  const sessionsRoot = path.join(root, 'sessions')
  await mkdir(resourcesDir, { recursive: true })
  await mkdir(sessionsRoot, { recursive: true })

  const sessionEntries = await resolveSessionPluginEntries(bootUrl)
  const jsonlUrl = new URL('../../dsh-session-persistence-jsonl/lib/index.js', bootUrl)
  const hasJsonl = await import(jsonlUrl.href).then(() => true, () => false)
  if (!hasJsonl) { t.skip('host lacks dsh-session-persistence-jsonl'); return }

  const nativeToolUrl = new URL('../../dsh-tool-registry-native/lib/index.js', bootUrl)
  const hasNativeTool = await import(nativeToolUrl.href).then(() => true, () => false)
  const entries = [
    { id: 'dsh-fs-local', url: new URL('../../dsh-fs-local/lib/index.js', bootUrl).href },
    { id: 'dsh-working-directory', url: new URL('../../dsh-working-directory/lib/index.js', bootUrl).href },
    { id: 'dsh-session-persistence-jsonl', url: jsonlUrl.href, config: { root: sessionsRoot, compression: 'none' } },
    { id: 'dsh-system-prompt', url: new URL('../../dsh-system-prompt/lib/index.js', bootUrl).href },
    { id: 'dsh-tools', url: new URL('../../dsh-tools/lib/index.js', bootUrl).href },
    ...(hasNativeTool ? [{ id: 'dsh-tool-registry-native', url: nativeToolUrl.href }] : []),
    { id: 'dsh-agent', url: new URL('../../dsh-agent/lib/index.js', bootUrl).href },
    { id: 'dsh-llm', url: new URL('../../dsh-llm/lib/index.js', bootUrl).href },
    ...sessionEntries,
    { id: 'dsh-session-projection', url: new URL('../../dsh-session-projection/lib/index.js', bootUrl).href },
    { id: 'dsh-session-query', url: new URL('../../dsh-session-query/lib/index.js', bootUrl).href },
    { id: 'dsh-token-meter', url: new URL('../../dsh-token-meter/lib/index.js', bootUrl).href },
    { id: 'dsh-commands', url: new URL('../../dsh-commands/lib/index.js', bootUrl).href },
    { id: 'dsh-agent-loop', url: new URL('../../dsh-agent-loop/lib/index.js', bootUrl).href },
  ]
  const cfgPath = path.join(root, 'host.yml')
  await writeFile(cfgPath, entries.map(({ id, url, config }) =>
    `- id: ${id}\n  name: ${url}\n` + (config ? `  config:\n    root: ${JSON.stringify(config.root)}\n    compression: ${config.compression}\n` : '')
  ).join(''))
  const ctx = await boot('dsh-040-real-save-import', cfgPath)
  t.after(() => ctx.fiber.dispose())
  return { ctx, dataRoot, resourcesDir, sessionsRoot, bootUrl }
}

async function checkLatePlayerInbox(t, notifyBinding) {
  const host = await bootJsonlAgentLoop(t)
  if (!host) return
  const { ctx, bootUrl, resourcesDir } = host
  const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
  const agentOptions = { provider: 'queue-test', model: 'text' }
  class Model extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 16384 } } }
  }
  ctx.llm.registerAdapter([agentOptions.provider], new Model())
  let chat
  const sessionId = 'late-bound-story'
  const assembling = Promise.withResolvers()
  registerTurnLifecycleHooks({
    ctx, sessionStore: ctx.sessions, backgroundAgentRunner: { owns: () => false },
    chatHeaderForSession: async () => chat, hookChatForSession: async () => chat,
    autoChoices: { cancel() {} }, foregroundHandoff: { end() {} },
    clearRuntimePresetRequestState() {}, contentText: () => '',
  })
  ctx.on('system-prompt/assemble', async (_, { signal }) => {
    assembling.resolve()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    signal.throwIfAborted()
  })
  const handle = await ctx.agents.create({ sessionId, meta: { cwd: resourcesDir }, agentOptions })
  try {
    chat = { id: 'story', sessionId, mode: 'story', messages: [] }
    if (notifyBinding) bindPlayerInbox(chat, ctx.agents, () => false)
    const send = id => handle.agent.followup({
      id, role: 'user', source: { kind: 'user', rpcId: id }, content: [{ type: 'text', text: id }],
    })
    send('first')
    await assembling.promise
    send('second')
    // Isolate disposal from write batching. The old implementation persisted
    // this insert, then canceled it when the handle was released.
    await ctx.sessions.flush(handle.agent.session)
    const reader = await ctx.sessionPersistence.open(sessionId, 'read')
    try {
      const { events } = await reader.read()
      assert.ok(events.some(e => e.type === 'agent/inbox/spliced' && e.data.inserted.some(m => m.id === 'second')))
    } finally { await reader.close() }
  } finally { await handle.dispose() }
  const restored = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions })
  try {
    assert.deepEqual(restored.agent.inbox.nextTurn.map(m => m.id), ['first', 'second'])
    assert.ok(!restored.agent.session.snapshotEvents().some(e => e.type === 'agent/inbox/spliced' && e.data.outcome === 'canceled'))
  } finally { await restored.dispose() }
}

test('real DSH 0.4.1: dispose during first assembly and resume both queued inputs in order', {
  ...native, skip: native.skip || compareDshVersions(nativeVersion, '0.4.1-alpha.1') < 0,
}, async t => {
  await t.test('story bound after Agent creation', t => checkLatePlayerInbox(t, true))
  await t.test('existing binding discovered by the first inbox event', t => checkLatePlayerInbox(t, false))
})

test('real DSH 0.4.0: session-persistence-jsonl + sessionData.create + agents.createFromData cleans up seed and handles on start failure', native, async t => {
  const host = await bootJsonlAgentLoop(t)
  if (!host) return
  const { ctx, dataRoot, resourcesDir, sessionsRoot } = host

  if (typeof ctx.get('sessionData')?.create !== 'function' || typeof ctx.get('agents')?.createFromData !== 'function') {
    t.skip('host does not expose 0.4.0 sessionData.create + agents.createFromData')
    return
  }

  const workspaceSessions = new Set()
  const fakeWorkspace = {
    id: 'ws-real',
    attachSession: async id => { workspaceSessions.add(id) },
    detachSession: async id => { workspaceSessions.delete(id) },
  }
  const wrappedCtx = {
    get(name) {
      if (name === 'workspaceRegistry') {
        return {
          resolveByPath: async () => fakeWorkspace,
          resolveBySession: id => (workspaceSessions.has(id) ? fakeWorkspace : undefined),
        }
      }
      if (name === 'attachments') return { saveImage: async () => 'att', saveFile: async () => 'att' }
      return ctx.get(name)
    },
  }

  const realSessionData = ctx.get('sessionData')
  // Generate valid native events from a real session so seed validation passes and materializes on disk.
  const srcHandle = await ctx.agents.create({ sessionId: 'seed-source-session', meta: { cwd: resourcesDir } })
  srcHandle.agent.session.append('turn/start', { turn: 1 })
  srcHandle.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const validSeedEvents = srcHandle.agent.session.snapshotEvents().map(e => structuredClone(e))
  await srcHandle.dispose()
  const srcRes = await ctx.get('sessionPersistence').reserveDeletion('seed-source-session')
  await srcRes.delete()

  let createdSessionId = ''
  let closeCalls = 0
  let materializedBeforeFail = false
  const spySessionData = {
    async create(sessionId, meta, options) {
      createdSessionId = sessionId
      const data = await realSessionData.create(sessionId, meta, options)
      // Flush seeded events so the real JSONL session artifact is materialized on disk
      // before agents.createFromData fails, reproducing the exact orphan-session hazard.
      await data.flush()
      const files = await readdir(sessionsRoot, { recursive: true })
      materializedBeforeFail = files.some(name => String(name).includes(sessionId))
      const origClose = data.close.bind(data)
      data.close = async () => { closeCalls++; return await origClose() }
      return data
    },
  }
  const origGet = wrappedCtx.get
  wrappedCtx.get = name => (name === 'sessionData' ? spySessionData : origGet(name))

  const loaders = createSaveTransferLoaders({
    ctx: wrappedCtx,
    dataRoot,
    tavernVersion: '3.1.0',
    hostCompatibility: { version: nativeVersion },
    uid: prefix => `${prefix}-real-1`,
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'm' }) },
    sessionStore: ctx.get('sessions'),
    profileData: { writeBytes: async () => {} },
    fileResources: { list: async () => [], readText: async () => undefined, importCard: async () => 'cards/a.json' },
    cardPreparation: { create: () => ({}), present: () => ({ name: 'A' }) },
    cardArchives: {},
    readCard: async () => ({ name: 'A' }),
    deleteCard: async () => {},
    runtimePresets: { fullSnapshot: async () => null },
    sceneWorldbookArchive: { importForSave: async () => {}, forgetChat: async () => {} },
    rawWriteChat: async state => ({ ...state, _storageRevision: 1 }),
    conversationRegistry: { publish: async () => {}, remove: async () => {} },
    adoptConversationConfiguration: chat => chat,
    tavernPresetSetup: () => () => { throw new Error('real setup boom after seed materialized') },
    getPluginApi: () => ({ importGame: async () => {} }),
  })

  const fileB64 = buildGameSave({
    chat: {
      id: 'old-real-chat',
      sessionId: 'old-real-session',
      mode: 'story',
      cardPath: 'cards/a.json',
      cardDefinitionSnapshot: { name: 'A' },
      messages: [{ role: 'assistant', turn: 1, text: '正文' }],
    },
    revisions: [],
    session: {
      header: { id: 'old-real-session', agentPreset: 'tavern' },
      events: validSeedEvents,
    },
    plugins: { data: {}, media: {}, attachments: [] },
    tavernVersion: '3.1.0',
  }).toString('base64')

  await assert.rejects(
    loaders.importGameSave({ fileB64 }),
    /real setup boom after seed materialized/
  )

  assert.ok(createdSessionId, 'sessionData.create should have been called')
  assert.equal(materializedBeforeFail, true, 'seed must have materialized on disk before createFromData failed')
  assert.equal(closeCalls, 1, 'real DSH createFromData must close data once without double close from Tavern')
  const persistence = ctx.get('sessionPersistence')
  const listed = await persistence.list()
  assert.equal(listed.some(item => item.id === createdSessionId), false, 'real persistence must have no orphan session')
  assert.equal(ctx.get('agents').get(createdSessionId), undefined, 'real AgentRegistry must not retain failed agent')
  assert.equal(workspaceSessions.has(createdSessionId), false, 'workspace must have no session link')
  assert.equal(persistence.tracker.writers.size, 0, 'real persistence tracker must hold zero active writers')
  assert.equal(persistence.tracker.openHandles.size, 0, 'real persistence tracker must hold zero open handles')
  assert.equal(persistence.tracker.reservations.size, 0, 'real persistence tracker must hold zero reservations')
  // Verify no session files remain inside sessionsRoot (ignore root encoding marker if any).
  const rootEntries = await readdir(sessionsRoot, { recursive: true })
  const sessionFiles = rootEntries.filter(name => String(name).includes(createdSessionId))
  assert.deepEqual(sessionFiles, [], 'session directory and log must be completely removed from disk')
})

test('real DSH 0.4.0: AgentLoop + BasicCompactionEngine + llm-retry honors Tavern max-tokens guard and retry settings', native, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot } = await import(bootUrl.href)
  const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', bootUrl))
  const { resolveSessionPluginEntries } = await import('./fixtures/dsh-session-boot.mjs')

  const llmRetryUrl = new URL('../../dsh-llm-retry/lib/index.js', bootUrl)
  const hasLlmRetry = await import(llmRetryUrl.href).then(() => true, () => false)
  if (!hasLlmRetry) { t.skip('host lacks dsh-llm-retry'); return }

  const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-real-loop-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessionEntries = await resolveSessionPluginEntries(bootUrl)
  const nativeToolUrl = new URL('../../dsh-tool-registry-native/lib/index.js', bootUrl)
  const hasNativeTool = await import(nativeToolUrl.href).then(() => true, () => false)
  const entries = [
    { id: 'dsh-system-prompt', url: new URL('../../dsh-system-prompt/lib/index.js', bootUrl).href },
    { id: 'dsh-tools', url: new URL('../../dsh-tools/lib/index.js', bootUrl).href },
    ...(hasNativeTool ? [{ id: 'dsh-tool-registry-native', url: nativeToolUrl.href }] : []),
    { id: 'dsh-agent', url: new URL('../../dsh-agent/lib/index.js', bootUrl).href },
    { id: 'dsh-llm', url: new URL('../../dsh-llm/lib/index.js', bootUrl).href },
    ...sessionEntries,
    { id: 'dsh-session-projection', url: new URL('../../dsh-session-projection/lib/index.js', bootUrl).href },
    { id: 'dsh-token-meter', url: new URL('../../dsh-token-meter/lib/index.js', bootUrl).href },
    { id: 'dsh-commands', url: new URL('../../dsh-commands/lib/index.js', bootUrl).href },
    { id: 'dsh-agent-loop', url: new URL('../../dsh-agent-loop/lib/index.js', bootUrl).href },
    { id: 'dsh-llm-retry', url: llmRetryUrl.href },
  ]
  const cfgPath = path.join(root, 'host.yml')
  await writeFile(cfgPath, entries.map(({ id, url }) => `- id: ${id}\n  name: ${url}\n`).join(''))
  const ctx = await boot('dsh-040-real-loop', cfgPath)
  t.after(() => ctx.stop?.() ?? ctx.dispose?.())

  let scenario = 'seed'
  let streamCalls = 0
  let retryEnabled = false
  let compactionBeforeResendRan = 0

  class ScriptedAdapter extends LlmAdapter {
    async resolveModel(provider, id) {
      return { provider, id, name: id, context: { contextWindow: 16384 }, defaultMaxTokens: 4096 }
    }
    providerRetryPolicy() {
      return {
        mode: 'normal',
        maxRetries: 5,
        retryableCodes: ['TRANSPORT'],
        initialDelayMs: 5,
        maxDelayMs: 20,
        jitterRatio: 0,
      }
    }
    async prepareCall(provider, model, signal) {
      return {
        model: await this.resolveModel(provider, model, signal),
        retryPolicy: this.providerRetryPolicy(),
        stream: input => this.stream(input),
      }
    }
    async *stream() {
      streamCalls++
      if (scenario === 'seed') {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: '历史铺垫。'.repeat(100) }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '历史铺垫。'.repeat(100) } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (scenario === 'max-tokens') {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: '截断前的半段正文。' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '截断前的半段正文。' } }
        yield { type: 'finish', reason: { kind: 'max-tokens', maxTokens: 4096 } }
        return
      }
      if (scenario === 'transport-error') {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'connection dropped' } } }
      }
    }
  }
  ctx.llm.registerAdapter(['scripted-040'], new ScriptedAdapter())

  // Mount real BasicCompactionEngine (its agent/request-finish handler will attempt beforeResend on max-tokens).
  class TrackedCompaction extends BasicCompactionEngine {
    async compactIfNeeded(...args) {
      compactionBeforeResendRan++
      return await super.compactIfNeeded(...args)
    }
  }
  const compactionEngine = new TrackedCompaction(ctx, { auto: false, maxTokens: 2048, maxOverflowRetries: 2 })
  assert.ok(compactionEngine)

  const storySessionIds = new Set()
  const limiter = createTavernRetryLimiter({
    owns: async agent => storySessionIds.has(agent?.session?.id),
    wait: async () => true,
    enabled: async () => retryEnabled,
  })
  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    cardMemory: { appendRecall: async ({ decision }) => decision },
    chatForSession: async id => (storySessionIds.has(id) ? { id: 'c1', mode: 'story' } : null),
    chatHeaderForSession: async id => (storySessionIds.has(id) ? { id: 'c1', mode: 'story' } : null),
    chatOverflowCompaction: async () => ({ changed: false }),
    ctx,
    foregroundStrategies: { prepareStep: async ({ decision }) => decision },
    hostCompatibility: { version: nativeVersion },
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'req-real',
    sessionStore: ctx.get('sessions'),
    tavernRetryLimiter: limiter,
  })

  const handle = await ctx.agents.create({
    sessionId: 'real-story-040',
    meta: { cwd: root },
    agentOptions: { provider: 'scripted-040', model: 'text' },
  })
  t.after(() => handle.dispose())
  const agent = handle.agent
  storySessionIds.add(agent.session.id)

  // Build 2 turns of history so BasicCompactionEngine would find a compactable range if unguarded.
  for (let i = 1; i <= 2; i++) {
    agent.followup({ id: `seed-${i}`, role: 'user', content: [{ type: 'text', text: `第${i}轮` }], source: { kind: 'human' } })
    await agent.whenIdle()
  }

  // 1. max-tokens with maxTokens: 4096 must NOT trigger BasicCompactionEngine beforeResend resend.
  scenario = 'max-tokens'
  streamCalls = 0
  compactionBeforeResendRan = 0
  agent.followup({ id: 'cut-turn', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } })
  await agent.whenIdle()
  assert.equal(streamCalls, 1, 'real DSH 0.4.0 must not resend max-tokens for foreground story')
  assert.equal(compactionBeforeResendRan, 0, 'BasicCompactionEngine beforeResend must not run')

  // 2. TRANSPORT error with auto-retry disabled: exactly 1 request (llm-retry blocked).
  scenario = 'transport-error'
  retryEnabled = false
  streamCalls = 0
  agent.followup({ id: 'err-off', role: 'user', content: [{ type: 'text', text: '再试' }], source: { kind: 'human' } })
  await agent.whenIdle()
  assert.equal(streamCalls, 1, 'auto-retry disabled must block real dsh-llm-retry (1 request total)')

  // 3. TRANSPORT error with auto-retry enabled: exactly 2 requests (1 initial + 1 Tavern retry, NOT 6 from dsh-llm-retry).
  retryEnabled = true
  streamCalls = 0
  agent.followup({ id: 'err-on', role: 'user', content: [{ type: 'text', text: '再试一次' }], source: { kind: 'human' } })
  await agent.whenIdle()
  assert.equal(streamCalls, 2, 'auto-retry enabled must cap real dsh-llm-retry to 1 retry (2 requests total)')
})
