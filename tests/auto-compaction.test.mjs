import { projectChatSessionState } from '../tavern-plugin/lib/domain/chat-session-state.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutoCompaction } from "../tavern-plugin/lib/domain/auto-compaction.js"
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
    restart() { service = createAutoCompaction(deps) }, blocked: () => service.blocked(chat) }
}

test('percent mode, unknown capacity, no-progress suppression and branch reset', async () => {
  const h = fixture(); h.policy = { mode: 'percent', percent: 80 }; h.pressure = null; await h.run(); assert.match(h.chat.contextCompaction.warning, /容量/)
  h.pressure = 79; await h.run(); assert.equal(h.calls.length, 0)
  h.pressure = 80; await h.run(); assert.equal(h.calls.length, 2)
  await h.run(); assert.equal(h.calls.length, 2)
  h.chat.timeline.branchId = 'fork'; h.policy = { mode: 'rounds', rounds: 1 }; await h.run(); assert.equal(h.calls.length, 2)
  h.round(1); await h.run(); assert.equal(h.calls.length, 4)
})

for (const status of ['succeeded', 'failed']) test(`a late clerk preserves the foreground ${status} check and warning`, async () => {
  const h = fixture()
  h.deps.strategy = async () => ({ foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 1 } })
  delete h.chat.timeline.participants.background
  h.pressure = 0
  await h.run()
  h.round(1)
  h.pressure = 90
  if (status === 'failed') h.fail = 'foreground'
  await h.run()
  assert.deepEqual(h.calls, ['foreground'])
  const warning = h.chat.contextCompaction.warning
  assert.ok(warning)
  h.chat.timeline.participants.background = { sessionId: 'back' }
  await h.run()
  await h.run()
  assert.deepEqual(h.calls, ['foreground', 'background'])
  assert.equal(h.chat.contextCompaction.warning, warning)
  assert.equal(h.chat.contextCompaction.sideChecks.foreground.last.status, status)
})

test('closing a strategy during settlement blocks dispatch and leaves manual compaction available', async () => {
  const h = fixture()
  let strategy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'off' } }
  h.deps.strategy = async () => strategy
  await h.run()
  h.round(1)
  h.activity = { role: 'settlement', phase: 'pending' }
  h.deps.settle = async () => {
    strategy = { foreground: { mode: 'off' }, background: { mode: 'off' } }
    h.activity = {}
  }
  assert.equal(await h.run(), null)
  assert.deepEqual(h.calls, [])
  assert.equal(h.blocked(), false)
  assert.equal((await h.run({ manual: true })).status, 'completed')
  assert.deepEqual(h.calls, ['foreground', 'background'])
})

test('closing during dispatch preserves work already sent and skips an unsent side', async () => {
  const h = fixture()
  let strategy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 1 } }
  h.deps.strategy = async () => strategy
  await h.run()
  h.round(1)
  let release
  const sent = new Promise(resolve => { release = resolve })
  h.deps.checkpoint = async target => { if (target === 'back') await sent; return 7 }
  h.deps.compact = async (_target, side) => {
    h.calls.push(side)
    strategy = { foreground: { mode: 'off' }, background: { mode: 'off' } }
    release()
    return { message: 'done' }
  }
  const result = await h.run()
  assert.deepEqual(h.calls, ['foreground'])
  assert.equal(result.foreground.status, 'succeeded')
  assert.equal(result.background.status, 'skipped')
  assert.equal(h.blocked(), false)
})

test('a recovered legacy dispatching side is reconciled while a pending side obeys off', async () => {
  const h = fixture()
  h.policy = { mode: 'rounds', rounds: 1 }
  await h.run()
  h.round(1)
  await h.run()
  h.calls.length = 0
  Object.assign(h.chat.contextCompaction.operation, {
    status: 'running', foreground: { status: 'dispatching', before: 6 }, background: { status: 'pending' },
  })
  h.deps.strategy = async () => ({ foreground: { mode: 'off' }, background: { mode: 'off' } })
  const result = await h.run()
  assert.deepEqual(h.calls, [])
  assert.equal(result.foreground.status, 'succeeded')
  assert.equal(result.background.status, 'skipped')
  assert.equal(h.blocked(), false)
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
