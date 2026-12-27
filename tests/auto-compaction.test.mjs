import { projectChatSessionState } from '../tavern-plugin/lib/domain/chat-session-state.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { contextCompactionPolicy, createAutoCompaction } from "../tavern-plugin/lib/domain/auto-compaction.js"
function fixture() {
  let chat = { id: 'chat', mode: 'story', sessionId: 'front', messages: [], timeline: { branchId: 'main', participants: { background: { sessionId: 'back' } } } }
  let policy = { mode: 'manual' }, activity = { phase: 'idle' }, pressure = 0, fail = '', evidence = 'succeeded'
  const calls = [], deps = {
    readState: async () => projectChatSessionState(chat),
    readChat: async () => structuredClone(chat),
    updateChat: async (_id, fn) => {
      const next = fn(structuredClone(chat))
      if (next !== undefined) chat = structuredClone(next)
      return structuredClone(chat)
    },
    policy: async () => policy, activity: () => activity, pressure: async () => pressure === null ? null : { percent: pressure },
    exclusive: async (_id, fn) => fn(), checkpoint: async () => 7, recover: async () => evidence, markBackground: async () => {},
    compact: async (id, side) => { calls.push(side); if (fail === side) throw new Error('fixture failure'); return { message: 'done' } }
  }
  let service = createAutoCompaction(deps)
  return { calls, deps, get chat() { return chat }, set policy(v) { policy = v }, set activity(v) { activity = v }, set pressure(v) { pressure = v }, set fail(v) { fail = v },
    run: options => service.run('front', options), round(n) { chat.messages.push({ role: 'assistant', turn: n }) },
    restart() { service = createAutoCompaction(deps) }, blocked: () => service.blocked(chat),
    recoverOrphaned: (ids, options) => service.recoverOrphaned(ids, options),
    recordBackground: id => service.recordBackground(id) }
}

test('percent mode, unknown capacity, no-progress suppression and branch reset', async () => {
  const h = fixture(); h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }; h.pressure = null; await h.run(); assert.match(h.chat.contextCompaction.warning, /容量/)
  h.pressure = 79; await h.run(); assert.equal(h.calls.length, 0)
  h.pressure = 80; await h.run(); assert.deepEqual(h.calls, ['foreground'])
  await h.run(); assert.deepEqual(h.calls, ['foreground'])
  h.chat.timeline.branchId = 'fork'; h.policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'off' } }; await h.run(); assert.deepEqual(h.calls, ['foreground'])
  h.round(1); await h.run(); assert.deepEqual(h.calls, ['foreground', 'foreground'])
})

test('completed percent compression without afterPercent suppresses repeats when no fresh rounds exist', async () => {
  const h = fixture()
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  h.pressure = 85
  h.round(1)
  await h.run()
  assert.deepEqual(h.calls, ['foreground'])
  delete h.chat.contextCompaction.operation.afterPercent
  h.calls.length = 0
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
})

test('background-only completed operation does not suppress foreground percent compression', async () => {
  const h = fixture()
  h.round(1); h.round(2)
  h.pressure = 90
  const policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: ['1', '2'], backgroundBaseline: ['1', '2'],
    operation: { status: 'completed', rounds: ['1', '2'], foreground: { status: 'skipped' }, background: { status: 'succeeded' } }
  }
  const result = await h.run()
  assert.ok(result)
  assert.deepEqual(h.calls, ['foreground'])
})

test('partial operation with succeeded foreground suppresses repeats without fresh rounds', async () => {
  const h = fixture()
  h.round(1); h.round(2)
  h.pressure = 85
  const policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: ['1', '2'], backgroundBaseline: ['1', '2'],
    operation: { status: 'partial', rounds: ['1', '2'], afterPercent: 85, foreground: { status: 'succeeded' }, background: { status: 'failed' } }
  }
  const result = await h.run()
  assert.equal(result.status, 'partial')
  assert.deepEqual(h.calls, [])
})

test('changing only background policy keeps foreground suppression and warning', async () => {
  const h = fixture()
  h.round(1)
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'manual' } }
  h.pressure = 85
  await h.run()
  assert.deepEqual(h.calls, ['foreground'])
  const warning = h.chat.contextCompaction.warning
  assert.ok(warning)
  h.calls.length = 0
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
  assert.equal(h.chat.contextCompaction.warning, warning)
})

test('changing only foreground policy keeps background failure suppression', async () => {
  const h = fixture()
  h.round(1); h.round(2)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: ['1'], backgroundBaseline: ['1'],
  }
  h.fail = 'background'
  await h.run()
  assert.deepEqual(h.calls, ['foreground', 'background'])
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'manual' }, background: { mode: 'rounds', rounds: 1 } }
  const result = await h.run()
  assert.equal(result.status, 'failed')
  assert.deepEqual(h.calls, [])
})

test('changing only background policy clears warning when no foreground receipt is retained', async () => {
  const h = fixture()
  h.round(1)
  const previousPolicy = contextCompactionPolicy({ foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } })
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'manual' } }
  h.pressure = 10
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(previousPolicy.foreground), backgroundPolicyKey: JSON.stringify(previousPolicy.background),
    baseline: ['1'], backgroundBaseline: ['1'],
    operation: { id: 'old', status: 'failed', rounds: ['1'], foreground: { status: 'skipped' }, background: { status: 'failed', message: '后台失败' } },
    warning: '上下文压缩未全部完成。后台：后台失败 请根据具体原因处理。',
  }
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation, null)
  assert.equal(h.chat.contextCompaction.warning, '')
})

test('changing only background policy clears a stale background failure warning while keeping foreground success', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.fail = 'background'
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /后台：fixture failure/)
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation.status, 'completed')
  assert.equal(h.chat.contextCompaction.operation.background.status, 'skipped')
  assert.doesNotMatch(h.chat.contextCompaction.warning, /后台|fixture failure/)
})

test('changing only foreground policy clears a stale foreground failure warning while keeping background success', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.fail = 'foreground'
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /前台：fixture failure/)
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'off' }, background: { mode: 'rounds', rounds: 1 } }
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation.status, 'completed')
  assert.equal(h.chat.contextCompaction.operation.foreground.status, 'skipped')
  assert.doesNotMatch(h.chat.contextCompaction.warning, /前台|fixture failure/)
})

test('changing only background policy keeps a foreground high-context warning after a partial failure', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.pressure = 85
  h.fail = 'background'
  await h.run()
  assert.equal(h.chat.contextCompaction.operation.status, 'partial')
  assert.equal(h.chat.contextCompaction.operation.afterPercent, 85)
  assert.match(h.chat.contextCompaction.warning, /后台：fixture failure/)
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation.status, 'completed')
  assert.equal(h.chat.contextCompaction.operation.background.status, 'skipped')
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文仍较高/)
  assert.doesNotMatch(h.chat.contextCompaction.warning, /后台|fixture failure/)
  const manual = await h.run({ manual: true })
  assert.equal(manual.status, 'completed')
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文仍较高/)
  assert.doesNotMatch(h.chat.contextCompaction.warning, /后台|fixture failure/)
})

test('changing only background policy keeps a foreground measurement-failure warning after a partial failure', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  let pressureCalls = 0
  h.deps.pressure = async () => {
    pressureCalls += 1
    if (pressureCalls === 3) throw new Error('measurement unavailable')
    return { percent: 85 }
  }
  h.fail = 'background'
  await h.run()
  assert.equal(h.chat.contextCompaction.operation.status, 'partial')
  assert.equal(h.chat.contextCompaction.operation.measurementFailed, true)
  assert.equal(h.chat.contextCompaction.operation.afterPercent, undefined)
  assert.match(h.chat.contextCompaction.warning, /后台：fixture failure/)
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文占用测量失败/)
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation.status, 'completed')
  assert.equal(h.chat.contextCompaction.operation.background.status, 'skipped')
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文占用测量失败/)
  assert.doesNotMatch(h.chat.contextCompaction.warning, /后台|fixture failure/)
  h.deps.pressure = async () => { throw new Error('measurement unavailable') }
  const manual = await h.run({ manual: true })
  assert.equal(manual.status, 'completed')
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文占用测量失败/)
  assert.doesNotMatch(h.chat.contextCompaction.warning, /后台|fixture failure/)
})

test('dismissed high-context warning stays dismissed across a background-only policy change', async () => {
  const h = fixture()
  h.round(1)
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'manual' } }
  h.pressure = 85
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文仍较高/)
  h.chat.contextCompaction.warning = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
  assert.equal(h.chat.contextCompaction.warning, '')
})

test('dismissed measurement-failure warning stays dismissed across a background-only policy change', async () => {
  const h = fixture()
  h.round(1)
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'manual' } }
  let pressureCalls = 0
  h.deps.pressure = async () => {
    pressureCalls += 1
    if (pressureCalls === 3) throw new Error('measurement unavailable')
    return { percent: 85 }
  }
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /压缩后上下文占用测量失败/)
  h.chat.contextCompaction.warning = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'off' } }
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
  assert.equal(h.chat.contextCompaction.warning, '')
})

test('dismissed foreground failure warning stays dismissed across a background-only policy change', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.fail = 'foreground'
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /前台：fixture failure/)
  const operationId = h.chat.contextCompaction.operation.id
  h.chat.contextCompaction.warning = ''
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'off' } }
  assert.equal((await h.run()).id, operationId)
  assert.deepEqual(h.calls, [])
  assert.equal(h.chat.contextCompaction.warning, '')
})

test('dismissed background failure warning stays dismissed across a foreground-only policy change', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.fail = 'background'
  await h.run()
  assert.match(h.chat.contextCompaction.warning, /后台：fixture failure/)
  const operationId = h.chat.contextCompaction.operation.id
  h.chat.contextCompaction.warning = ''
  h.fail = ''
  h.calls.length = 0
  h.policy = { foreground: { mode: 'manual' }, background: { mode: 'rounds', rounds: 1 } }
  assert.equal((await h.run()).id, operationId)
  assert.deepEqual(h.calls, [])
  assert.equal(h.chat.contextCompaction.warning, '')
})

test('background native compaction records its baseline while another operation is running', async () => {
  const h = fixture()
  h.round(1); h.round(2)
  const policy = { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: ['1', '2'], backgroundBaseline: [],
    operation: { id: 'op', status: 'running', rounds: ['1', '2'], foreground: { status: 'succeeded' }, background: { status: 'skipped' } }
  }
  await h.recordBackground('front')
  assert.deepEqual(h.chat.contextCompaction.backgroundBaseline, ['1', '2'])
  assert.equal(h.chat.contextCompaction.operation.status, 'running')
})

test('foreground off still runs background rounds on its own baseline', async () => {
  const h = fixture()
  h.policy = { foreground: { mode: 'off' }, background: { mode: 'rounds', rounds: 1 } }
  await h.run()
  h.round(1)
  const operation = await h.run()
  assert.equal(operation.status, 'completed')
  assert.equal(operation.foreground.status, 'skipped')
  assert.equal(operation.background.status, 'succeeded')
  assert.deepEqual(h.calls, ['background'])
  assert.deepEqual(h.chat.contextCompaction.baseline, [])
  assert.deepEqual(h.chat.contextCompaction.backgroundBaseline, ['1'])
  await h.run()
  assert.deepEqual(h.calls, ['background'], 'background count advances without foreground participation')
})

test('recovering an orphaned completed background operation advances its baseline without recompressing', async () => {
  const h = fixture()
  h.round(1); h.round(2)
  const policy = contextCompactionPolicy({ foreground: { mode: 'off' }, background: { mode: 'rounds', rounds: 1 } })
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(policy.foreground), backgroundPolicyKey: JSON.stringify(policy.background),
    baseline: ['1', '2'], backgroundBaseline: [],
    operation: {
      id: 'orphan', status: 'running', startedAt: 1, rounds: ['1', '2'],
      foreground: { status: 'skipped', sessionId: 'front' },
      background: { status: 'succeeded', sessionId: 'back' }
    }
  }
  h.deps.readMetadataById = async id => id === 'chat' ? structuredClone(h.chat) : null
  h.policy = { foreground: { mode: 'off' }, background: { mode: 'rounds', rounds: 1 } }
  assert.equal(await h.recoverOrphaned(['chat'], { startedBefore: 10 }), 1)
  assert.equal(h.chat.contextCompaction.operation.status, 'completed')
  assert.deepEqual(h.chat.contextCompaction.backgroundBaseline, ['1', '2'])
  await h.run()
  assert.deepEqual(h.calls, [], 'recovered rounds do not run background compaction again')
})

test('background manual skips automatic rounds and off skips manual work', async () => {
  const h = fixture()
  h.policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'manual' } }
  await h.run()
  h.round(1)
  await h.run()
  assert.deepEqual(h.calls, ['foreground'])
  await h.run({ manual: true })
  assert.deepEqual(h.calls, ['foreground', 'foreground', 'background'])
  h.policy = { foreground: { mode: 'off' }, background: { mode: 'off' } }
  assert.equal(await h.run({ manual: true }), null)
  assert.deepEqual(h.calls, ['foreground', 'foreground', 'background'])
})

test('manual retry joining an automatic failure suppression still retries the failed side', async () => {
  const h = fixture(); h.policy = { mode: 'rounds', rounds: 1 }; await h.run(); h.round(1)
  h.fail = 'background'; await h.run(); h.fail = ''
  let release
  const gate = new Promise(resolve => { release = resolve })
  h.deps.policy = async () => { await gate; return { mode: 'rounds', rounds: 1 } }
  const automatic = h.run(); await new Promise(resolve => setImmediate(resolve))
  const manual = h.run({ manual: true }); await new Promise(resolve => setImmediate(resolve)); release()
  await automatic; assert.equal((await manual).status, 'completed')
  assert.deepEqual(h.calls, ['foreground', 'background', 'background'])
})

test('manual joining an automatic one-side job also compresses the missing manual side', async () => {
  for (const scenario of [
    { label: 'background-only automatic', policy: { foreground: { mode: 'manual' }, background: { mode: 'rounds', rounds: 1 } }, first: 'background', missing: 'foreground' },
    { label: 'foreground-only automatic', policy: { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'manual' } }, first: 'foreground', missing: 'background' },
  ]) {
    const h = fixture()
    h.round(1)
    h.policy = scenario.policy
    const normalized = contextCompactionPolicy(scenario.policy)
    h.chat.contextCompaction = {
      sessionId: 'front', branch: 'main',
      policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
      baseline: [], backgroundBaseline: [],
    }
    const original = h.deps.compact
    let startedResolve, releaseResolve
    const started = new Promise(resolve => { startedResolve = resolve })
    const gate = new Promise(resolve => { releaseResolve = resolve })
    h.deps.compact = async (id, side, options, signal, parentSessionId) => {
      if (side === scenario.first) { startedResolve(); await gate }
      return original(id, side, options, signal, parentSessionId)
    }
    const automatic = h.run()
    await started
    const manual = h.run({ manual: true })
    releaseResolve()
    const [autoResult, manualResult] = await Promise.all([automatic, manual])
    assert.equal(autoResult.status, 'completed')
    assert.equal(autoResult[scenario.first].status, 'succeeded')
    assert.equal(autoResult[scenario.missing].status, 'skipped')
    assert.equal(manualResult.status, 'completed')
    assert.equal(manualResult.foreground.status, 'succeeded')
    assert.equal(manualResult.background.status, 'succeeded')
    assert.deepEqual(h.calls, [scenario.first, scenario.missing], `${scenario.label}: reuse the succeeded receipt and only run the missing side`)
  }
})

test('manual join after an automatic side succeeds survives a foreground-only policy change', async () => {
  const h = fixture()
  h.round(1)
  const initial = { foreground: { mode: 'manual' }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(initial)
  h.policy = initial
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  const original = h.deps.compact
  let startedResolve, releaseResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  const gate = new Promise(resolve => { releaseResolve = resolve })
  h.deps.compact = async (id, side, options, signal, parentSessionId) => {
    if (side === 'background') { startedResolve(); await gate }
    return original(id, side, options, signal, parentSessionId)
  }
  const automatic = h.run()
  await started
  const manual = h.run({ manual: true })
  h.policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  releaseResolve()
  const [autoResult, manualResult] = await Promise.all([automatic, manual])
  assert.equal(autoResult.status, 'completed')
  assert.equal(autoResult.background.status, 'succeeded')
  assert.equal(autoResult.foreground.status, 'skipped')
  assert.equal(manualResult.status, 'completed')
  assert.equal(manualResult.foreground.status, 'succeeded')
  assert.equal(manualResult.background.status, 'succeeded')
  assert.deepEqual(h.calls, ['background', 'foreground'], 'background success is reused after the foreground policy change')
})

test('deferred operation advances the succeeded background baseline before a foreground-only policy change', async () => {
  const h = fixture()
  h.round(1)
  const policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  const normalized = contextCompactionPolicy(policy)
  h.policy = policy
  h.chat.contextCompaction = {
    sessionId: 'front', branch: 'main',
    policyKey: JSON.stringify(normalized.foreground), backgroundPolicyKey: JSON.stringify(normalized.background),
    baseline: [], backgroundBaseline: [],
  }
  h.deps.compact = async (_id, side, options) => {
    h.calls.push(side)
    if (side === 'foreground' && !options?.manual) {
      const error = new Error('busy')
      error.code = 'busy'
      throw error
    }
    return { message: 'done' }
  }
  const deferred = await h.run()
  assert.equal(deferred.status, 'deferred')
  assert.equal(deferred.foreground.status, 'pending')
  assert.equal(deferred.background.status, 'succeeded')
  assert.deepEqual(h.chat.contextCompaction.backgroundBaseline, ['1'])
  h.calls.length = 0
  h.policy = { foreground: { mode: 'manual' }, background: { mode: 'rounds', rounds: 1 } }
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
  const manual = await h.run({ manual: true })
  assert.equal(manual.status, 'completed')
  assert.equal(manual.foreground.status, 'succeeded')
  assert.equal(manual.background.status, 'succeeded')
  assert.deepEqual(h.calls, ['foreground'], 'manual retry reuses the deferred background receipt after the foreground policy change')
})

test('manual policy bypasses summary history but enabled policies and running recovery retain it',async()=>{
  const h=fixture()
  h.deps.readMetadata=async()=>({id:'chat',sessionId:'front',mode:'story',contextCompaction:h.chat.contextCompaction})
  let reads=0
  const read=h.deps.readState
  h.deps.readState=async(...args)=>{reads++;return read(...args)}
  await h.run()
  assert.equal(reads,0)
  h.policy={mode:'rounds',rounds:2}
  await h.run()
  assert.equal(reads,1)
  await h.run({manual:true})
  assert.ok(reads>1)
  const beforeRecovery=reads
  h.policy={mode:'manual'}
  // Reuse a real operation shape and re-enter durable recovery on the manual policy.
  h.chat.contextCompaction.operation.status='running'
  await h.run()
  assert.ok(reads>beforeRecovery)
})

test('deferred settlement releases maintenance without rereading the whole Chat or resubmitting the delivery', { timeout: 2000 }, async () => {
  const h = fixture()
  h.activity = { phase: 'pending', role: 'settlement', operationId: 'round' }
  let readChats = 0, settlements = 0
  const read = h.deps.readChat
  h.deps.readChat = (...args) => { readChats++; return read(...args) }
  h.deps.settle = async id => {
    assert.equal(id, 'chat')
    settlements++
    const timeline = h.chat.timeline
    timeline.operations = { wait: { role: 'settlement', status: 'deferred', roundOperationId: 'round', basedOn: { branchId: 'main', revision: 0 } } }
    timeline.revision = 0
  }
  for (let i = 0; i < 2; i++) {
    assert.equal((await h.run({ manual: true })).status, 'deferred')
    assert.equal(h.blocked(), false)
  }
  assert.equal(settlements, 1)
  assert.equal(readChats, 0)
  h.activity = { phase: 'idle' }
  assert.equal((await h.run({ manual: true })).status, 'completed')
})

test('a receipt write failure releases the durable lock and retains completed sides for manual retry', async () => {
  const h = fixture()
  const update = h.deps.updateChat
  h.deps.updateChat = async (id, mutate) => update(id, chat => {
    const next = mutate(chat)
    if (next?.contextCompaction?.operation?.foreground?.status === 'succeeded' && h.failWrite) {
      h.failWrite = false
      throw new Error('receipt write failed')
    }
    return next
  })
  h.failWrite = true
  h.fail = 'background'
  await assert.rejects(h.run({ manual: true }), /receipt write failed/)
  assert.equal(h.blocked(), false)
  assert.equal(h.chat.contextCompaction.operation.status, 'partial')
  assert.equal(h.chat.contextCompaction.operation.foreground.status, 'succeeded')
  h.fail = ''
  assert.equal((await h.run({ manual: true })).status, 'completed')
  assert.deepEqual(h.calls, ['foreground', 'background', 'background'])
})

for (const replacement of [null, { id: 'replacement', status: 'running' }]) test(`a ${replacement ? 'replaced' : 'cleared'} receipt stops dispatch even when the store returns the unchanged chat`, async () => {
  const h = fixture(), marked = []
  h.deps.checkpoint = async () => {
    h.chat.contextCompaction = { operation: replacement, warning: 'new state' }
    return 7
  }
  h.deps.markBackground = async (_, target) => marked.push(target)
  await assert.rejects(h.run({ manual: true }), /对话或操作已变化/)
  assert.deepEqual(marked, [])
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.chat.contextCompaction, { operation: replacement, warning: 'new state' })
})

test('a stopped operation cannot announce foreground completion after its last measurement', async () => {
  const h = fixture(), notified = []
  h.policy = { mode: 'percent' }
  h.deps.pressure = async () => {
    h.chat.contextCompaction.operation.status = 'failed'
    return { percent: 20 }
  }
  h.deps.onForegroundCompacted = id => notified.push(id)
  assert.equal(await h.run({ manual: true }), null)
  assert.equal(h.chat.contextCompaction.operation.status, 'failed')
  assert.deepEqual(notified, [])
})

test('a legacy fork discards a running receipt that addresses the source foreground', async () => {
  const h = fixture()
  h.chat.contextCompaction = { operation: { id: 'source-operation', status: 'running', foregroundSessionId: 'source-front',
    foreground: { status: 'pending' }, background: { status: 'dispatching', before: 2 }, backgroundSessionId: 'source-worker' } }
  h.deps.recover = async () => assert.fail('foreign compaction targets must never be opened')
  assert.equal(await h.run(), null)
  assert.equal(h.chat.contextCompaction.operation, null)
  assert.equal(h.blocked(), false)
  assert.deepEqual(h.calls, [])
})
