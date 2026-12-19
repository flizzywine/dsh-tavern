import assert from 'node:assert/strict'
import test from 'node:test'
import { helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTavernScriptDispatch } from '../tavern-plugin/lib/domain/tavern-script-dispatch.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

test('卡片重载后只接受新生命周期的就绪状态，初始化与结算各自写入', async () => {
  const gate = createTavernScriptDispatch()
  const before = { stat_data: { balance: 10 }, schema: {} }
  const after = { stat_data: { balance: 12 }, schema: {} }
  let chat = { id: 'c', sessionId: 's', mode: 'story', cardPath: 'card', mvu: { enabled: true }, tavernHelperLifecycleRevision: 2,
    messages: [{ role: 'assistant', text: '正文', swipeId: 0, swipes: ['正文'], variables: [before] }] }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => structuredClone(chat),
    writeChat: async next => { chat = structuredClone(next) },
    readCard: async () => ({}), worldBooks: { bound: async () => null }, scriptDispatch: gate
  })
  const run = { durable: true, operationId: 'op', sessionId: 's', messageId: 0, swipeId: 0,
    expectedLifecycleRevision: 2, command: '<UpdateVariable/>' }
  const oldView = { lifecycleRevision: 1 }
  const currentView = { lifecycleRevision: 2 }
  const option = { type: 'message', message_id: 0 }
  await gate.claimWithContext('s', 'browser', true, '', oldView)
  assert.equal((await adapter.settleMvuUpdate(run)).deferredReason, 'runtime-not-ready')
  assert.equal(gate.status('s').busy, false)
  await gate.claimWithContext('s', 'browser', false, 'previous initialization failed', oldView)
  assert.equal((await adapter.settleMvuUpdate(run)).deferredReason, 'runtime-not-ready')
  assert.equal((await adapter.updateVariables('s', option, before, 2, 'host-event-1')).updated, true)
  await gate.claimWithContext('s', 'browser', true, '', currentView)
  const settlement = adapter.settleMvuUpdate(run)
  await tick()
  const { event, leaseToken } = await gate.claimWithContext('s', 'browser', true, '', currentView)
  assert.equal(gate.start('s', event.id, leaseToken, 'browser').started, true)
  await assert.rejects(adapter.updateVariables('s', option, after, 2, 'host-event-1'), { code: 'MVU_SETTLEMENT_EVENT_MISMATCH' })
  await adapter.updateVariables('s', option, after, 2, event.id)
  assert.equal(gate.complete('s', event.id, event.args, 'browser', leaseToken), true)
  const settled = await settlement
  assert.equal(settled.updated, true)
  assert.deepEqual(settled.context.messages[0].variables, after)
})

test('派发时页面已换代，延迟诊断不能把新页面记为旧结算已就绪', async () => {
  const gate = createTavernScriptDispatch()
  gate.touch('s', 'browser', true, '', 2)
  let deferred
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => ({ id: 'c', sessionId: 's', mode: 'story', cardPath: 'card', mvu: { enabled: true }, tavernHelperLifecycleRevision: 2,
      messages: [{ role: 'assistant', text: '正文', swipeId: 0, swipes: ['正文'], variables: [{ stat_data: {}, schema: {} }] }] }),
    writeChat: assert.fail, readCard: async () => ({}), worldBooks: { bound: async () => null }, scriptDispatch: gate,
    diagnostics: { record(sessionId, row) {
      if (row.stage === 'runtime-dispatch') gate.touch(sessionId, 'browser', true, '', 3)
      if (row.stage === 'runtime-deferred') deferred = row.availability
    } }
  })
  const result = await adapter.settleMvuUpdate({ durable: true, operationId: 'op', sessionId: 's', messageId: 0, swipeId: 0,
    expectedLifecycleRevision: 2, command: '<UpdateVariable/>' })
  assert.equal(result.deferredReason, 'delivery-interrupted')
  assert.equal(deferred.lifecycleRevision, 3)
  assert.equal(deferred.ready, false)
})

test('真实 Helper 异步 MESSAGE_RECEIVED 回调携带结算身份，回执丢失重放不会重复修改变量', async () => {
  const chat = { id: 'c', sessionId: 's', mode: 'story', cardPath: 'card', mvu: { enabled: true }, tavernHelperLifecycleRevision: 2,
    messages: [{ role: 'assistant', text: '正文', swipeId: 0, swipes: ['正文'], variables: [{ stat_data: { hp: 10 }, schema: {} }] }] }
  let helper, adapter, workId, seenCode
  const calls = [], writes = []
  adapter = createTavernScriptHostAdapter({ resolveChat: async () => structuredClone(chat), writeChat: async value => writes.push(value),
    readCard: async () => ({}), worldBooks: { bound: async () => null },
    scriptDispatch: { async dispatch(_session, name, args, context, work) {
      workId = work.eventId
      helper.receive({ type: 'dsh-tavern-helper-context', context })
      helper.receive({ type: 'dsh-tavern-helper-event', name, args, eventId: workId })
      for (let i = 0; i < 10; i++) {
        await tick()
        const receipt = helper.sent.find(row => row.type === 'dsh-tavern-helper-event-complete' && row.eventId === workId)
        if (receipt) return { handled: !receipt.error, args: receipt.args, error: receipt.error }
      }
      throw new Error('事件没有及时返回完成回执')
    } } })
  helper = helperHostHarness(await adapter.context('s'), { onCall(call) {
    if (call.type !== 'dsh-tavern-helper-call') return
    calls.push(call)
    queueMicrotask(async () => {
      try {
        assert.equal(call.method, 'updateTavernHelperVariables')
        const result = await adapter.updateVariables('s', call.args.option, call.args.variables, call.lifecycleRevision, call.eventId, call.args.contextBaseline)
        helper.reply(call, result)
      } catch (error) {
        helper.receive({ type: 'dsh-tavern-helper-response', requestId: call.requestId, ok: false, error: error.message, errorCode: error.code })
      }
    })
  } })
  helper.window.eventOn('MESSAGE_RECEIVED', async () => {
    await Promise.resolve()
    const variables = helper.window.getVariables({ type: 'message', message_id: 0 })
    variables.stat_data.hp--
    try { await helper.window.replaceVariables(variables, { type: 'message', message_id: 0 }) }
    catch (error) { seenCode = error.code; throw error }
  })
  const result = await adapter.settleMvuUpdate({ operationId: 'op', sessionId: 's', messageId: 0, swipeId: 0,
    expectedLifecycleRevision: 2, command: '<UpdateVariable/>' })
  assert.equal(result.updated, true)
  assert.equal(result.context.messages[0].variables.stat_data.hp, 9)
  assert.equal(calls[0].eventId, workId)
  assert.equal(writes.length, 0)
  assert.equal(chat.messages[0].variables[0].stat_data.hp, 10)
  helper.receive({ type: 'dsh-tavern-helper-event', name: 'MESSAGE_RECEIVED', args: [0], eventId: workId })
  for (let i = 0; i < 3; i++) await tick()
  const receipt = helper.sent.filter(row => row.type === 'dsh-tavern-helper-event-complete' && row.eventId === workId).at(-1)
  assert.equal(seenCode, undefined)
  assert.equal(receipt.error, undefined)
  assert.equal(calls.length, 1, 'replaying delivery must not decrement hp twice')
  assert.equal(writes.length, 0)
})

test('沙箱接收确认、执行去重、丢失结果重放与 ACK 后去重使用真实 bootstrap', async () => {
  const h = helperHostHarness()
  let finish, executions = 0
  h.window.eventOn('MESSAGE_RECEIVED', async () => { executions++; await new Promise(resolve => { finish = resolve }) })
  const event = { type: 'dsh-tavern-helper-event', eventId: 'dedup', name: 'MESSAGE_RECEIVED', args: [0] }
  h.receive(event)
  await tick()
  for (let i = 0; i < 5; i++) h.receive(event)
  await tick()
  assert.equal(executions, 1)
  assert.equal(h.sent.filter(x => x.type === 'dsh-tavern-helper-event-state').at(-1).phase, 'executing')
  finish(); await tick()
  const receipts = () => h.sent.filter(x => x.type === 'dsh-tavern-helper-event-complete')
  const first = receipts()[0]
  h.receive(event)
  assert.deepEqual(receipts().at(-1), first)
  assert.equal(receipts().length, 2)
  h.receive({ type: 'dsh-tavern-helper-event-ack', eventId: 'dedup' })
  h.receive(event); await tick()
  assert.equal(executions, 1)
  assert.equal(receipts().length, 2)
})
