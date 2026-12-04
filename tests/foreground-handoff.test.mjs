import assert from 'node:assert/strict'
import test from 'node:test'

import { createForegroundHandoff } from '../tavern-plugin/lib/domain/foreground-handoff.js'
import { prepareWorldBookRecall } from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { createBackgroundProgress } from '../tavern-plugin/lib/domain/background-progress.js'
import { createSettlementJobs } from '../tavern-plugin/lib/domain/settlement-jobs.js'

test('sending during a silent settlement waits for its failure receipt, then starts the next body without a retry', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date']})
  const chat={id:'waiting',settleStatus:'running',variables:{location:'last-confirmed'}}
  let executions=0,prepared=0,cancelled=0
  const jobs=createSettlementJobs({async run(){
    executions++
    const progress=createBackgroundProgress({onCancel:()=>cancelled++})
    progress.frame({type:'start',attemptId:'settlement'})
    try {await progress.wait(new Promise(()=>{}))}
    catch(error){chat.settleStatus='failed';chat.settleError=error.message}
    finally{progress.dispose()}
  },async onSettled(){}})
  t.after(()=>jobs.dispose())
  const previous=jobs.start(chat.id)
  const handoff=createForegroundHandoff({store:{async chatForSession(){return chat}},
    tasks:{activity(){return {role:'settlement',phase:chat.settleStatus,busy:true}}},
    // the tasks the next turn waits for (upstream workflow.beforeNextTurn: settlement, plugin tasks).
    queueBackground:id=>jobs.start(id),beforeNextTurn:chat=>jobs.pending(chat.id),
    turns:{async finalize(){},async discard(){},async prepare(){
      assert.equal(chat.settleStatus,'failed');assert.match(chat.settleError,/300 秒/)
      assert.deepEqual(chat.variables,{location:'last-confirmed'});prepared++
    }}
  })
  const next=handoff.prepare({sessionId:'s',turn:10,userText:'前往医院'})
  await new Promise(resolve=>setImmediate(resolve))
  t.mock.timers.tick(299999)
  assert.equal(prepared,0)
  t.mock.timers.tick(1)
  await Promise.all([previous,next])
  assert.equal(executions,1);assert.equal(cancelled,1);assert.equal(prepared,1)
})



test('候选重生成跳过普通下一回合的世界同步与失败清理', async () => {
  const order = []
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat', mode: 'story', messages: [{ role: 'assistant', text: '旧正文' }],
      regenInProgress: true, regenRecovery: { candidateFrame: { kind: 'foreground' } } } } },
    tasks: { activity() { throw new Error('候选准备不得读取普通任务状态') } },
    async queueBackground() {},
    async beforeNextTurn() { order.push('beforeNextTurn') },
    async clearFailedTurns() { order.push('clearFailedTurns') },
    async syncWorldBook() { order.push('syncWorldBook') },
    turns: { async finalize() {}, async discard() {}, async prepare() { order.push('prepare'); return { ready: true } } }
  })
  const prepared = await handoff.prepare({ sessionId: 'session', turn: 3, userText: '继续' })
  assert.equal(prepared.ready, true)
  assert.deepEqual(order, ['prepare'])
})

test('a turn that ends in an error records why on its kept input before the discard', async () => {
  const order = []
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat' } } },
    tasks: { activity() { return {} } }, async queueBackground() {},
    defer: work => work(),
    turns: { async finalize() {}, async prepare() {},
      async recordFailure(input) { order.push(['failure', input]) },
      async discard(target) { order.push(['discard', target]) } }
  })
  handoff.end({ sessionId: 's', turn: 4, reason: 'error', error: { code: 'BAD_REQUEST', message: 'API error (400): invalid thinking signature' } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, [
    ['failure', { sessionId: 's', turn: 4, code: 'BAD_REQUEST', message: '这一轮没有生成正文：API error (400): invalid thinking signature' }],
    ['discard', { sessionId: 's', turn: 4 }]
  ])
  // A provider that ends early names only its finish reason; the player reads what happened and what to do.
  order.length = 0
  handoff.end({ sessionId: 's', turn: 6, reason: 'error', error: { code: 'PI_AI_ERROR', message: 'Provider stopped with: MALFORMED_RESPONSE' } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(order[0][1].message, '这一轮没有生成正文：模型提前结束了回答（MALFORMED_RESPONSE），可以重新生成这一轮')
  // A stop by the player is not a failure.
  order.length = 0
  handoff.end({ sessionId: 's', turn: 5, reason: 'aborted' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, [['discard', { sessionId: 's', turn: 5 }]])
})

test('awaitOpening waits for the card scripts only while the MVU opening is pending', async () => {
  let status = 'pending', waited = 0
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { mvu: { enabled: true, owner: 'official', openingInitialization: { status } } } } },
    scriptDispatch: { async waitUntilReady(id) { assert.equal(id, 's'); waited++ } },
    tasks: { activity() { return {} } }, async queueBackground() {},
    turns: { async finalize() {}, async prepare() {}, async discard() {} }
  })
  await handoff.awaitOpening('s')
  status = 'complete'
  await handoff.awaitOpening('s')
  assert.equal(waited, 1)
})

test('正文准备冲突在 DSH 转为 UNKNOWN 前保存原始错误码和请求号', async () => {
  const conflict = { reason: 'header-changed', revision: 7, currentRevision: 8, field: 'timeline' }
  const error = Object.assign(new Error('存档在准备正文期间发生冲突，本轮已停止'), { code: 'TAVERN_PREPARE_CONFLICT', conflict })
  const input = { sessionId: 's', turn: 4, requestId: 'req-4', userText: '继续' }
  const logs = []
  let failure
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat' } } },
    tasks: { activity() { return {} } }, async queueBackground() {},
    logger: { warn: message => logs.push(message) },
    turns: {
      async finalize() {}, async discard() {}, async prepare() { throw error },
      async recordFailure(next) { failure = next }
    }
  })
  await assert.rejects(handoff.prepare(input), caught => caught === error)
  assert.deepEqual(failure, { sessionId: 's', turn: 4, requestId: 'req-4', code: error.code,
    message: '这一轮没有生成正文：' + error.message })
  assert.deepEqual(logs, ['dsh-tavern: 正文准备冲突 ' + JSON.stringify({ sessionId: 's', turn: 4, code: error.code, ...conflict })])
})

test('未提交正文的 completed 回合不触发 replyCommitted 或后台结算，并取消呈现与清理回合', async () => {
  const events = []
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat-1' } } },
    tasks: { activity() { return { role: 'settlement', phase: 'pending', busy: false } } },
    defer: work => work(),
    replyCommitted: id => events.push(['replyCommitted', id]),
    turnDiscarded: (id, turn) => events.push(['turnDiscarded', id, turn]),
    cancelPresentation: id => events.push(['cancelPresentation', id]),
    queueBackground: async id => { events.push(['queueBackground', id]) },
    turns: {
      async finalize(input) { return input.detached ? { saved: false, detached: true } : { saved: true } },
      async prepare() {},
      async discard(target) { events.push(['discard', target]) }
    }
  })

  // 未经过 finalize 提交的 completed 回合（例如空回/无输入回合）：不得触发后台任务
  assert.equal(handoff.end({ sessionId: 's', turn: 2, reason: 'completed' }), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [
    ['cancelPresentation', 's'],
    ['turnDiscarded', 's', 2],
    ['discard', { sessionId: 's', turn: 2 }]
  ])

  // 表面编辑回合（edit: true）静默跳过，既不发 replyCommitted 也不作废
  events.length = 0
  assert.equal(handoff.end({ sessionId: 's', turn: 3, reason: 'completed', edit: true }), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [])

  // 离线重生成临时回合（detached: true）不发 replyCommitted 也不发 turnDiscarded
  events.length = 0
  await handoff.finalize({ sessionId: 's', turn: 4, detached: true })
  assert.equal(handoff.end({ sessionId: 's', turn: 4, reason: 'completed' }), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [])

  // 正常提交的回合照常触发 replyCommitted 与后台结算
  events.length = 0
  await handoff.finalize({ sessionId: 's', turn: 5 })
  assert.equal(handoff.end({ sessionId: 's', turn: 5, reason: 'completed' }), true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [
    ['replyCommitted', 's'],
    ['queueBackground', 'chat-1']
  ])
})

test('空回/报错结束的回合立即取消流式呈现且不触发后台任务', async () => {
  const events = []
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat-2' } } },
    tasks: { activity() { return { role: 'settlement', phase: 'pending', busy: false } } },
    defer: work => work(),
    replyCommitted: id => events.push(['replyCommitted', id]),
    turnDiscarded: (id, turn) => events.push(['turnDiscarded', id, turn]),
    cancelPresentation: id => events.push(['cancelPresentation', id]),
    queueBackground: async id => { events.push(['queueBackground', id]) },
    turns: {
      async finalize() { return { saved: true } },
      async prepare() {},
      async recordFailure(input) { events.push(['recordFailure', input.code]) },
      async discard(target) { events.push(['discard', target.turn]) }
    }
  })
  handoff.end({ sessionId: 's', turn: 7, reason: 'error', error: { code: 'UNKNOWN', message: '模型本轮没有返回正文；请重新生成本轮正文。' } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [
    ['cancelPresentation', 's'],
    ['turnDiscarded', 's', 7],
    ['recordFailure', 'UNKNOWN'],
    ['discard', 7]
  ])
})

test('没有待结算变量时，已提交正文仍可启动结算后插件任务', async () => {
  const queued = []
  let hasAfterTasks = false
  const handoff = createForegroundHandoff({
    store: { async chatForSession() { return { id: 'chat-1' } } },
    tasks: { activity() { return { phase: 'idle' } } },
    turns: { async finalize() { return { saved: true } }, async prepare() {}, async discard() {} },
    defer: work => work(),
    hasAfterTasks: async () => hasAfterTasks,
    queueBackground: async (id, options) => queued.push({ id, ...options }),
  })
  await handoff.finalize({ sessionId: 's', turn: 1 })
  assert.equal(handoff.end({ sessionId: 's', turn: 1, reason: 'completed' }), true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(queued, [])

  hasAfterTasks = true
  await handoff.finalize({ sessionId: 's', turn: 2 })
  assert.equal(handoff.end({ sessionId: 's', turn: 2, reason: 'completed' }), true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(queued, [{ id: 'chat-1', afterOnly: true }])
})
