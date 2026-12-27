import test from 'node:test'
import assert from 'node:assert/strict'
import { installTavernCompaction } from '../tavern-plugin/lib/host/compaction.js'
import { contextCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'

function fixture(contextCompaction, { nonStory = false, nativeResult = null } = {}) {
  const calls = []
  let policy = contextCompaction
  const engine = {
    ctx: {
      tokenMeter: { measure: () => ({}) },
      sessions: { flush: async () => {} },
    },
    async compactIfNeeded(_agent, trigger) { calls.push({ kind: 'native', trigger }); return nativeResult },
    async compactNow() { calls.push({ kind: 'compactNow' }); return nativeResult },
    async compactRegion() { calls.push({ kind: 'compactRegion' }); return null },
    async compactPressure() { calls.push({ kind: 'compactPressure' }); return nativeResult },
  }
  const session = id => ({
    id,
    seq: 1,
    requestHeader: () => ({ config: { provider: 'fixture-provider', model: 'fixture-model' } }),
  })
  const backgroundAgent = { session: session('bg-1'), phase: { kind: 'idle' } }
  const foregroundAgent = { session: session('story-1'), phase: { kind: 'idle' } }
  const background = {
    parentSessionId: nonStory ? 'card-1' : 'story-1',
    selection: { provider: 'fixture-provider', model: 'fixture-model' },
    maxTokens: 128,
    task: 'background',
  }
  const chats = {
    'story-1': {
      id: 'story-1', mode: 'story', sessionId: 'story-1',
      timeline: { branchId: 'main', revision: 0, participants: { background: { sessionId: 'bg-1' } } },
    },
    ...(nonStory ? { 'card-1': { id: 'card-1', mode: 'card', sessionId: 'card-1' } } : {}),
  }
  const meter = { measure: () => ({ totalTokens: 600 }), estimateMessage: () => 0 }
  const deps = {
    agentRegistry: { get: () => null },
    agentDefaultModel: {},
    sessionStore: { get: () => null },
    foregroundSessionHost: {},
    wholeReads: { allow: async (_label, work) => work() },
    readTavernSettings: async () => ({ contextCompaction: policy }),
    runtimePrompt: null,
    chatForSession: async id => chats[id] ? structuredClone(chats[id]) : null,
    chatHeaderForSession: async id => chats[id] ? structuredClone(chats[id]) : null,
    sessionStateForSession: async id => chats[id] ? structuredClone(chats[id]) : null,
    taskStateReader: { forSession: async () => null },
    chatPersistence: { readSlice: async () => ({ chat: null }) },
    updateChat: async (id, mutate) => {
      const next = mutate(structuredClone(chats[id]))
      if (next) chats[id] = next
      return chats[id]
    },
    updateChatHeader: async () => {},
    sessionSignals: { publish() {} },
    storyEvents: { emit() {} },
    backgroundTasks: {
      activity: () => ({ role: '', phase: 'idle', busy: false }),
      exclusive: async (_id, work) => work(),
    },
    backgroundAgentRunner: {
      requestContext: id => id === 'bg-1' ? background : null,
      owns: id => id === 'bg-1',
      compact: async id => { calls.push({ kind: 'compact', id }); return { message: 'done' } },
    },
    getPluginApi: async () => null,
    queueSettlement: async () => {},
  }
  const ctx = {
    effect(setup) { setup() },
    on() {},
    get(name) {
      if (name === 'agentPresets') return { serviceFor: () => engine }
      if (name === 'tokenMeter') return meter
      return undefined
    },
    llm: { resolveModelInfo: async () => ({ context: { contextWindow: 1000 }, defaultMaxTokens: 128 }) },
    logger: { warn() {} },
  }
  const installed = installTavernCompaction(ctx, deps)
  return {
    calls, chats, engine, backgroundAgent, foregroundAgent, installed,
    setPolicy(value) { policy = value },
  }
}

test('foreground off blocks story pressure and overflow recovery', async () => {
  const h = fixture({ foreground: { mode: 'off' }, background: { mode: 'manual' } })
  await h.installed.configureAgentCompaction(h.foregroundAgent)
  assert.equal(await h.engine.compactIfNeeded(h.foregroundAgent, 'pressure'), null)
  assert.equal(await h.engine.compactIfNeeded(h.foregroundAgent, 'context-overflow'), null)
  assert.deepEqual(h.calls, [])
})

test('story background off blocks pressure and overflow, while manual and rounds keep overflow rescue', async () => {
  const off = fixture({ foreground: { mode: 'off' }, background: { mode: 'off' } })
  await off.installed.configureAgentCompaction(off.backgroundAgent)
  assert.equal(await off.engine.compactIfNeeded(off.backgroundAgent, 'pressure'), null)
  assert.equal(await off.engine.compactIfNeeded(off.backgroundAgent, 'context-overflow'), null)
  assert.deepEqual(off.calls, [])

  for (const mode of ['manual', 'rounds']) {
    const h = fixture({ foreground: { mode: 'off' }, background: { mode } })
    await h.installed.configureAgentCompaction(h.backgroundAgent)
    assert.equal(await h.engine.compactIfNeeded(h.backgroundAgent, 'pressure'), null)
    assert.equal(await h.engine.compactIfNeeded(h.backgroundAgent, 'context-overflow'), null)
    assert.deepEqual(h.calls, [{ kind: 'native', trigger: 'context-overflow' }])
  }
})

test('story background percent uses its own input ratio instead of the native threshold', async () => {
  const h = fixture({ foreground: { mode: 'off' }, background: { mode: 'percent', percent: 60 } })
  await h.installed.configureAgentCompaction(h.backgroundAgent)
  await h.engine.compactIfNeeded(h.backgroundAgent, 'pressure')
  assert.deepEqual(h.calls, [{ kind: 'native', trigger: 'context-overflow' }])
  h.setPolicy({ foreground: { mode: 'off' }, background: { mode: 'percent', percent: 61 } })
  h.calls.length = 0
  await h.engine.compactIfNeeded(h.backgroundAgent, 'pressure')
  assert.deepEqual(h.calls, [], '600/1000 is below 61%')
})

test('story background percent overflow still recovers at the provider boundary', async () => {
  const h = fixture({ foreground: { mode: 'off' }, background: { mode: 'percent', percent: 60 } })
  await h.installed.configureAgentCompaction(h.backgroundAgent)
  assert.equal(await h.engine.compactIfNeeded(h.backgroundAgent, 'context-overflow'), null)
  assert.deepEqual(h.calls, [{ kind: 'native', trigger: 'context-overflow' }])
})

test('native manual compaction is blocked when both sides are off', async () => {
  const h = fixture({ foreground: { mode: 'off' }, background: { mode: 'off' } })
  await h.installed.configureAgentCompaction(h.foregroundAgent)
  await assert.rejects(() => h.engine.compactNow(h.foregroundAgent, new AbortController().signal), /上下文压缩已关闭/)
  assert.deepEqual(h.calls, [])

  const background = fixture({ foreground: { mode: 'off' }, background: { mode: 'off' } })
  await background.installed.configureAgentCompaction(background.backgroundAgent)
  await assert.rejects(() => background.engine.compactNow(background.backgroundAgent, new AbortController().signal), /后台上下文压缩已关闭/)
  assert.deepEqual(background.calls, [])
})

test('background off blocks model-switch pressure compaction', async () => {
  const h = fixture({ foreground: { mode: 'rounds', rounds: 20 }, background: { mode: 'off' } })
  await h.installed.configureAgentCompaction(h.backgroundAgent)
  await h.engine.compactPressure(h.backgroundAgent, { provider: 'fixture-provider', model: 'fixture-model' }, new AbortController().signal, true)
  assert.deepEqual(h.calls, [])
})

test('non-story background tasks keep upstream manual gating and treat story off as no automatic compaction', async () => {
  const manual = fixture({ foreground: { mode: 'off' }, background: { mode: 'manual' } }, { nonStory: true })
  await manual.installed.configureAgentCompaction(manual.backgroundAgent)
  assert.equal(await manual.engine.compactIfNeeded(manual.backgroundAgent, 'pressure'), null)
  assert.deepEqual(manual.calls, [], 'manual background policy still suppresses automatic native compaction')

  for (const background of [{ mode: 'rounds', rounds: 1 }, { mode: 'percent', percent: 60 }]) {
    const automatic = fixture({ foreground: { mode: 'off' }, background }, { nonStory: true })
    await automatic.installed.configureAgentCompaction(automatic.backgroundAgent)
    await automatic.engine.compactIfNeeded(automatic.backgroundAgent, 'pressure')
    assert.deepEqual(automatic.calls, [{ kind: 'native', trigger: 'pressure' }], `${background.mode} background policy keeps native compaction`)
  }

  const storyOff = fixture({ foreground: { mode: 'off' }, background: { mode: 'off' } }, { nonStory: true })
  await storyOff.installed.configureAgentCompaction(storyOff.backgroundAgent)
  assert.equal(await storyOff.engine.compactIfNeeded(storyOff.backgroundAgent, 'pressure'), null)
  assert.deepEqual(storyOff.calls, [], 'story off also suppresses automatic native compaction for independent tasks')
  await storyOff.engine.compactIfNeeded(storyOff.backgroundAgent, 'context-overflow')
  assert.deepEqual(storyOff.calls, [{ kind: 'native', trigger: 'context-overflow' }], 'overflow recovery still runs for independent tasks')
})

test('story background native overflow recovery advances background baseline', async () => {
  const settings = { foreground: { mode: 'off' }, background: { mode: 'rounds', rounds: 1 } }
  const h = fixture(settings, { nativeResult: { changed: true } })
  const policy = contextCompactionPolicy(settings)
  h.chats['story-1'].messages = [{ role: 'assistant', turn: 1 }, { role: 'assistant', turn: 2 }]
  h.chats['story-1'].contextCompaction = {
    sessionId: 'story-1', branch: 'main',
    policyKey: JSON.stringify(policy.foreground), backgroundPolicyKey: JSON.stringify(policy.background),
    baseline: ['1', '2'], backgroundBaseline: [],
  }
  await h.installed.configureAgentCompaction(h.backgroundAgent)
  assert.deepEqual(await h.engine.compactIfNeeded(h.backgroundAgent, 'context-overflow'), { changed: true })
  assert.deepEqual(h.chats['story-1'].contextCompaction.backgroundBaseline, ['1', '2'])
  h.calls.length = 0
  await h.installed.autoCompaction.run('story-1')
  assert.deepEqual(h.calls, [], 'background rounds must not recompress recovered rounds')
})

test('story background native manual and model-switch compaction advance background baseline', async () => {
  for (const exercise of [
    async h => h.engine.compactNow(h.backgroundAgent, new AbortController().signal),
    async h => h.engine.compactPressure(h.backgroundAgent, {}, new AbortController().signal, true),
  ]) {
    const settings = { foreground: { mode: 'off' }, background: { mode: 'manual' } }
    const h = fixture(settings, { nativeResult: { changed: true } })
    const policy = contextCompactionPolicy(settings)
    h.chats['story-1'].messages = [{ role: 'assistant', turn: 1 }, { role: 'assistant', turn: 2 }]
    h.chats['story-1'].contextCompaction = {
      sessionId: 'story-1', branch: 'main',
      policyKey: JSON.stringify(policy.foreground), backgroundPolicyKey: JSON.stringify(policy.background),
      baseline: ['1', '2'], backgroundBaseline: [],
    }
    await h.installed.configureAgentCompaction(h.backgroundAgent)
    assert.deepEqual(await exercise(h), { changed: true })
    assert.deepEqual(h.chats['story-1'].contextCompaction.backgroundBaseline, ['1', '2'])
  }
})
