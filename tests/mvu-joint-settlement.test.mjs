import assert from 'node:assert/strict'
import test from 'node:test'

import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'

const balance = '/stat_data/balance'
const spend = { op: 'delta', path: balance, valueJson: '-20' }
const boxes = value => ({ op: 'replace', path: '/stat_data/boxes', valueJson: String(value) })

async function settle(controller, batches, extraControllers = [], backfillTools = []) {
  const input = {
    operationId: 'purchase', chatId: 'c', branchId: 'main', sessionId: 's', basedOnRevision: 1,
    turn: 1, messageId: 0, swipeId: 0, storyText: '已经结账。',
    currentVariables: { stat_data: { balance: 100, boxes: 0 } },
    variableLimits: validateMvuLimits({ boxes: 0, $meta: { limits: { boxes: { integer: true } } } }).normalized,
    variableClassification: controller.classification, mvuControllers: [controller, ...extraControllers], backfillTools
  }
  const replies = [], submissions = []
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      for (const operations of batches) {
        if (typeof operations === 'string') {
          const ruling = JSON.parse(await onToolCall({ name: operations, arguments: {} }))
          assert.equal(ruling.backfill, true)
          continue
        }
        const reply = JSON.parse(await onToolCall({ name: 'mvu_submit_update', arguments: { operations } }))
        replies.push(reply)
        if (reply.ok || !reply.retryable) break
      }
      return { text: '' }
    } },
    runtime: { async settleMvuUpdate({ baselineVariables, command, validate }) {
      const variables = structuredClone(baselineVariables)
      for (const op of JSON.parse(command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])) {
        const key = op.path.slice(1)
        if (op.op === 'delta') variables.stat_data[key] += op.value
        else {
          assert.equal(op.op, 'replace')
          variables.stat_data[key] = op.value
        }
      }
      const validation = await validate({ before: baselineVariables, after: variables })
      if (validation.failures.length) return { updated: false, rejected: true, retryable: true, validation, variables: baselineVariables }
      return { updated: true, validation, variables }
    } }
  })
  const result = await module.settleVariables({ ...input, onSubmission: value => submissions.push(value) })
  assert.equal(result.receipt.status, 'updated')
  const submission = submissions.at(-1)
  const replay = await module.resumeVariables({ ...input, submission })
  assert.deepEqual(replay.variables, result.variables)
  return { state: result.variables.stat_data, submission, replies }
}

test('共同增量恰好抵消，补交其他字段时仍保留模型算入的原始增量', async () => {
  const controller = {
    owner: 'shop', name: 'offset', classification: { '/balance': { llm: true, code: true, deltaOnly: true } },
    modulate: () => ({ codeDeltas: { '/balance': 20 } })
  }
  const { state, replies } = await settle(controller, [[spend, boxes(1.5)], [boxes(2)]])
  assert.deepEqual(state, { balance: 100, boxes: 2 })
  assert.deepEqual(replies[0].kept, [balance])
})

test('同一路径多笔增量经过两次退回，模型停止补交后仍按原始顺序合计', async () => {
  const controller = {
    owner: 'shop', name: 'total', classification: { '/balance': { llm: true, code: true, deltaOnly: true } },
    modulate: () => ({ codeDeltas: { '/balance': -5 } })
  }
  const { state, submission } = await settle(controller, [[spend, { ...spend, valueJson: '3' }, boxes(1.5)], [boxes(2.5)]])
  assert.deepEqual(state, { balance: 78, boxes: 0 })
  assert.deepEqual(submission.operations.map(op => op.value), [-20, 3])
})

test('补交前工具才认领保留路径，工具结果优先，重投不再扣款', async () => {
  const backfill = {
    definition: { name: 'checkout' }, results: [],
    run: () => ({ backfill: true, balance: 80 }),
    settle: results => ({ tool: 'checkout', operations: [{ op: 'replace', path: balance, value: JSON.parse(results[0]).balance }] })
  }
  const { state, replies, submission } = await settle({ owner: 'shop', name: 'test' },
    [[spend, boxes(1.5)], 'checkout', [boxes(2)]], [], [backfill])
  assert.deepEqual(replies[0].kept, [balance])
  assert.deepEqual(state, { balance: 80, boxes: 2 })
  assert.deepEqual(submission.operations.map(op => op.path), ['/stat_data/boxes'])
})

test('两层调节依赖补交后的数量，重新计算时读模型原价', async () => {
  const discount = {
    owner: 'shop', name: 'discount', classification: { '/balance': { llm: true, code: true } },
    modulate({ llmOperations }) {
      return { operations: llmOperations.map(op => op.path === balance ? { ...op, value: op.value / 2 } : op) }
    }
  }
  const total = {
    owner: 'shop', name: 'total',
    modulate({ baseline, llmOperations, getOperation }) {
      const count = getOperation('/boxes').value
      return { operations: llmOperations.map(op => op.path === balance
        ? { ...op, op: 'replace', value: baseline.balance + op.value * count } : op) }
    }
  }
  const { state } = await settle(discount, [[spend, boxes(1.5)], [boxes(3)]], [total])
  assert.deepEqual(state, { balance: 70, boxes: 3 })
})

test('调节后的数量未通过时，反馈列出模型提交的原值', async () => {
  const controller = {
    owner: 'shop', name: 'pairs',
    modulate: ({ llmOperations }) => ({ operations: llmOperations.map(op => op.path === balance ? op : { ...op, value: op.value / 2 }) })
  }
  const { state, replies } = await settle(controller, [[spend, boxes(3)], [boxes(4)]])
  assert.equal(replies[0].rejected[0].submitted, 3)
  assert.deepEqual(state, { balance: 80, boxes: 2 })
})

test('调节改变操作集合时转整批重交，不用上一次的保留项覆盖新提交', async () => {
  const controller = {
    owner: 'shop', name: 'filter',
    modulate({ llmOperations, getOperation }) {
      if (getOperation('/boxes')?.value === 2.5) return { operations: llmOperations.filter(op => op.path !== balance) }
    }
  }
  const { state, replies } = await settle(controller, [[spend, boxes(1.5)], [boxes(2.5)], [{ ...spend, valueJson: '-7' }, boxes(3)]])
  assert.deepEqual(replies[0].kept, [balance])
  assert.equal(replies[1].segmented, undefined)
  assert.match(replies[1].error, /重新提交完整 operations/)
  assert.equal(replies[1].currentVariables, undefined)
  assert.equal(replies[1].retryable, true)
  assert.deepEqual(state, { balance: 93, boxes: 3 })
})

test('控制器就地改写目标再改回，仍按整批重交', async () => {
  const rename = (from, to) => ({
    owner: 'shop', name: to,
    modulate({ getOperation }) {
      const op = getOperation(from)
      if (op) op.path = to
    }
  })
  const other = '/stat_data/other'
  const { state, replies } = await settle(rename(balance, other),
    [[spend, boxes(1.5)], [{ ...spend, valueJson: '-7' }, boxes(3)]], [rename(other, balance)])
  assert.equal(replies[0].segmented, undefined)
  assert.deepEqual(state, { balance: 93, boxes: 3 })
})

for (const [name, expected, rule, modulate] of [
  ['折扣', 90, { llm: true, code: true }, ({ llmOperations }) => ({
    operations: llmOperations.map(op => op.path === balance ? { ...op, value: op.value / 2 } : op)
  })],
  ['共同增量', 75, { llm: true, code: true, deltaOnly: true }, () => ({ codeDeltas: { '/balance': -5 } })]
]) {
  const controller = { owner: 'shop', name: 'checkout', classification: { '/balance': rule }, modulate }
  for (const [action, retry, count] of [['补交', [boxes(2)], 2], ['重复提交已保留项', [spend, boxes(2)], 2], ['放弃错项', [], 0]]) {
    test(name + '：其他字段退回后' + action + '，保留原始提议且只结算一次', async () => {
      const direct = await settle(controller, [[spend, boxes(count)]])
      assert.deepEqual(direct.state, { balance: expected, boxes: count })
      const { state, submission, replies } = await settle(controller, [[spend, boxes(1.5)], retry])
      assert.deepEqual(state, direct.state)
      assert.equal(replies[0].segmented, true)
      assert.deepEqual(replies[0].kept, [balance])
      assert.equal(replies[1].ok, true)
      if (retry.includes(spend)) assert.deepEqual(replies[1].ignored, [balance])
      assert.deepEqual(submission.operations.filter(op => op.path === balance), [{ op: 'delta', path: balance, value: -20 }])
    })
  }
}
