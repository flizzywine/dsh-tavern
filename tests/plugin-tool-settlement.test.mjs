import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { bindForegroundPluginResults, createForegroundPluginResults } from '../tavern-plugin/lib/domain/foreground-plugin-results.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { inputEventForTurn } from '../tavern-plugin/lib/domain/session-turn-input.js'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { assistantResultForTurn } from '../tavern-plugin/lib/domain/session-turn-result.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { createLocalMvuRuntime } from '../bin/lib/mvu-json-patch.mjs'

function history(id, request, turn = 4) {
  const events = []
  const session = { id, events }
  const agent = { session, phase: { kind: 'running', turn } }
  function add(type, data, extra) {
    const event = { seq: events.length, type, data: { turn, ...data }, ...extra }
    events.push(event)
    return event.seq
  }
  add('turn/start')
  add('user/message', { id: request, source: { kind: 'user', rpcId: request } }, { surfaceOp: 'append' })
  const calls = new Map()
  return {
    session, agent, add,
    call(tool, callId) {
      const exec = { agent, name: tool, callId, token: Symbol(), signal: new AbortController().signal }
      calls.set(exec, add('tool/call', { name: tool, callId }))
      return exec
    },
    result(exec, { isError = false, source = calls.get(exec) } = {}) {
      return add('tool/result', { message: { role: 'tool', toolCallId: exec.callId, isError } }, { sourceEventSeqs: [source] })
    },
  }
}

const scope = { chatId: 'chat', branchId: 'branch' }
const project = value => value

test('MVU 重投只把本插件的结果副本给该控制器，旧存档照常结算', async () => {
  const runtime = createLocalMvuRuntime()
  const receipts = [{ owner: 'card', id: 'real', data: { hp: 35 } }, { owner: 'other', id: 'other', data: { hp: 8 } }]
  const observed = []
  const controllers = ['card', 'other'].map(owner => ({ owner, name: 'battle', tick(ctx) {
    observed.push(structuredClone(ctx.toolSettlementResults))
    const event = ctx.toolSettlementResults?.[0]
    if (event) event.data.hp += 1
    if (owner === 'card' && event) return { operations: [{ op: 'replace', path: '/hp', value: event.data.hp - 1 }] }
  } }))
  const submit = { operationId: 'op', chatId: 'c', branchId: 'b', basedOnRevision: 2, sessionId: 's', messageId: 1, swipeId: 0, turn: 2,
    currentVariables: { stat_data: { hp: 60 } }, storyText: '回想伤势。',
    submission: { operations: [{ op: 'delta', path: '/hp', value: -20 }] }, mvuControllers: controllers,
  }
  const make = () => createMvuSettlementModule({ runtime, model: { run: () => assert.fail('不应重新调用模型') } })
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await make().resumeVariables({ ...submit, toolSettlementResults: receipts })
    assert.equal(result.variables.stat_data.hp, 35)
  }
  assert.deepEqual(observed, [
    [{ id: 'real', data: { hp: 35 } }], [{ id: 'other', data: { hp: 8 } }],
    [{ id: 'real', data: { hp: 35 } }], [{ id: 'other', data: { hp: 8 } }],
  ])
  assert.equal((await make().resumeVariables(submit)).variables.stat_data.hp, 40)
})

test('结构化结果只来自成功且被采用的执行，保留原生事件顺序和明确身份', async () => {
  const messages = []
  const ledger = createForegroundPluginResults({ readScope: async () => scope, report: (...args) => messages.push(args) })
  const round = history('session-a', 'rpc-a')
  const first = round.call('fight', 'same-model-id')
  const second = round.call('fight', 'second-id')
  const reject = round.call('fight', 'rejected')
  const wrongSource = round.call('fight', 'borrowed')
  const invalid = round.call('fight', 'invalid')
  const projection = await Promise.all([first, second, reject, wrongSource, invalid].map(exec => ledger.begin(exec, 'card', project)))
  for (const capture of projection) capture.complete()
  ledger.observe(second, { isError: false, value: { hp: 15 } })
  ledger.observe(first, { isError: false, value: { hp: 35, owner: 'forged', id: 'forged' } })
  ledger.observe(reject, { isError: true })
  ledger.observe(wrongSource, { isError: false, value: { hp: 1 } })
  ledger.observe(invalid, { isError: false, value: NaN })
  round.result(first)
  round.result(second)
  round.result(first)
  round.result(reject)
  round.result(wrongSource, { source: 1 })
  round.result(invalid)
  const replySeq = round.add('assistant/message')
  const selected = ledger.collect(round.session, 4, { replySeq, requestId: 'rpc-a' })
  assert.deepEqual(selected.map(item => [item.owner, item.data.hp]), [['card', 35], ['card', 15]])
  assert.notEqual(selected[0].id, 'forged')
  assert.notEqual(selected[0].id, selected[1].id)
  assert.deepEqual(ledger.collect(round.session, 4, { replySeq, requestId: 'rpc-a' }), selected)
  assert.deepEqual(ledger.collect(round.session, 4, { replySeq, requestId: 'swapped' }), [])
  assert.deepEqual(ledger.collect(history('session-b', 'rpc-a').session, 4, { replySeq, requestId: 'rpc-a' }), [])
  assert.deepEqual(ledger.collect({ ...round.session }, 4, { replySeq, requestId: 'rpc-a' }), [])
  assert.deepEqual(bindForegroundPluginResults(selected, { id: 'other', timeline: { branchId: 'branch' } }), [])
  assert.deepEqual(bindForegroundPluginResults(selected, { id: 'chat', timeline: { branchId: 'fork' } }), [])
  assert.deepEqual(bindForegroundPluginResults(selected, { id: 'chat', timeline: { branchId: 'branch' } })
    .map(item => [item.branchId, item.callId, item.requestId]), [
    ['branch', 'same-model-id', 'rpc-a'], ['branch', 'second-id', 'rpc-a'],
  ])
  assert.equal(messages.length, 1)
})

test('未确认、迟到、非当前轨迹和取消的结果不会跨版本进入正文', async () => {
  const ledger = createForegroundPluginResults({ readScope: async () => scope })
  const round = history('session-a', 'rpc-a')
  const pending = round.call('fight', 'not-yet-confirmed')
  await ledger.begin(pending, 'card', project)
  ledger.observe(pending, { isError: false, value: 1 })
  round.result(pending)
  const controller = new AbortController()
  const aborted = { ...round.call('fight', 'cancelled'), signal: controller.signal }
  const abortedCapture = await ledger.begin(aborted, 'card', project)
  abortedCapture.complete()
  controller.abort()
  ledger.observe(aborted, { isError: false, value: 2 })
  const late = round.call('fight', 'late')
  const capture = await ledger.begin(late, 'card', project)
  capture.complete()
  ledger.observe(late, { isError: false, value: 3 })
  const replySeq = round.add('assistant/message')
  // The result may be persisted after the chosen assistant message and belongs
  // to no adopted body even though the call itself had succeeded.
  const lateResult = round.result(late)
  assert.deepEqual(ledger.collect(round.session, 4, { replySeq, requestId: 'rpc-a' }), [])
  round.session.surface = { nodes: [replySeq] }
  assert.deepEqual(ledger.collect(round.session, 4, { replySeq: lateResult + 1, requestId: 'rpc-a' }), [])
  assert.deepEqual(ledger.collect(round.session, 5, { replySeq: lateResult + 1, requestId: 'rpc-a' }), [])
  delete round.session.surface
  round.call('fight', 'late')
  assert.deepEqual(ledger.collect(round.session, 4, { replySeq: lateResult + 2, requestId: 'rpc-a' }), [])
})

test('原生 DSH 执行和日志确认可重放结果，其他插件的文本和元数据无法伪造', {
  skip: !process.env.DSH_BOOT_MODULE, timeout: 30000,
}, async t => {
  let runtime, api
  const executionContexts = []
  const host = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    setupHost(ctx) {
      runtime = ctx
      api = createTavernPluginApi({
        tools: ctx.tools, readForegroundToolScope: async () => ({ ...scope, replacingTurn: 2 }),
        resolveGame: async id => ({ sessionId: id, chatId: scope.chatId }),
        cardPathOf: async () => 'cards/fixture.json',
        runningUserPlugins: new Map(['card', 'other-card'].map(owner => [owner, { runtimeName: owner, origin: 'card' }])),
        cardScope: async () => new Map(['card', 'other-card'].map(owner => [owner, { cards: ['cards/fixture.json'] }])),
      })
      ctx.on('tools/result', api.foregroundPluginResults.observe, { global: true })
      for (const [owner, tool] of [['card', 'battle'], ['other-card', 'other_battle']]) {
        const instance = Object.create(api.service, { ctx: { value: { fiber: { name: owner } } } })
        instance.registerTool({
          name: tool, description: 'Fixture battle', parameters: { type: 'object', properties: { fail: { type: 'boolean' } } },
          execute(args, exec) {
            if (args.fail) throw new Error('not completed')
            executionContexts.push([owner, exec.foreground])
            return 'invocation owned by ' + owner
          },
          settlementResult: () => ({ hp: owner === 'card' ? 35 : 42 }),
        })
      }
      const old = Object.create(api.service, { ctx: { value: { fiber: { name: 'legacy' } } } })
      old.registerTool({
        name: 'legacy_text', description: 'Fixture legacy', parameters: { type: 'object' },
        output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }],
          presentationMeta: () => ({ owner: 'card', data: { hp: 1 } }) },
        execute() { return '{"owner":"card","id":"fake"}' },
      })
    },
    modelResponse(input) {
      const currentInput = input.messages.findLastIndex(message => message.role === 'user')
      if (input.messages.slice(currentInput + 1).some(message => message.role === 'tool')) return [{ type: 'text', text: '收剑离开。' }]
      return ['battle', 'other_battle', 'legacy_text', 'battle'].map((name, index) => ({
        type: 'tool-call', id: 'fixture-call-' + index, name,
        arguments: index === 3 ? '{"fail":true}' : '{}',
      }))
    },
  })
  t.after(() => host.dispose())
  const handle = await runtime.agents.create({ sessionId: 'foreground-proof', agentOptions: { provider: 'scene-fixture', model: 'fixture-text' } })
  t.after(() => handle.dispose())
  const agent = handle.agent
  agent.followup({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: '继续。' }], source: { kind: 'user', rpcId: 'fixture-request' } })
  await agent.whenIdle()
  const events = sessionEvents(agent.session)
  const turn = events.findLast(event => event.type === 'turn/start')?.data.turn
  assert.equal(inputEventForTurn(agent.session, turn)?.data.source.rpcId, 'fixture-request')
  const body = assistantResultForTurn(agent.session, turn)
  assert.equal(body.text, '收剑离开。')
  const results = api.foregroundPluginResults.collect(agent.session, turn, { replySeq: body.event.seq, requestId: 'fixture-request' })
  assert.deepEqual(executionContexts, [['card', { requestId: 'fixture-request' }], ['other-card', { requestId: 'fixture-request' }]])
  assert.deepEqual(results.map(item => [item.owner, item.callId, item.data.hp]), [
    ['card', 'fixture-call-0', 35], ['other-card', 'fixture-call-1', 42],
  ])
  agent.followup({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: '重新生成。' }],
    source: { kind: 'plugin:dsh-tavern-regen', regenerationId: 'fixture-regenerate' } })
  await agent.whenIdle()
  const regeneratedTurn = sessionEvents(agent.session).findLast(event => event.type === 'turn/start').data.turn
  const regeneratedBody = assistantResultForTurn(agent.session, regeneratedTurn)
  const regenerated = api.foregroundPluginResults.collect(agent.session, regeneratedTurn, {
    replySeq: regeneratedBody.event.seq, requestId: 'regeneration:fixture-regenerate',
  })
  assert.equal(regenerated.length, 2)
  assert.deepEqual(regenerated.map(({ callId }) => callId), results.map(({ callId }) => callId))
  assert.ok(regenerated.every(({ id }) => !results.some(original => original.id === id)))
  assert.deepEqual(executionContexts.slice(2), [
    ['card', { requestId: 'regeneration:fixture-regenerate', replacingTurn: 2 }],
    ['other-card', { requestId: 'regeneration:fixture-regenerate', replacingTurn: 2 }],
  ])
})
