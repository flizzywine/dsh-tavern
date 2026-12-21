import assert from 'node:assert/strict'
import test from 'node:test'
import { createClockController, minimumMinutes } from '../examples/mvu-clock/controller.mjs'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { validateMvuClassification } from '../tavern-plugin/lib/domain/mvu-classification.js'
import { compileMvuDerivedGraph, mergeDerivedAutoClassification } from '../tavern-plugin/lib/domain/mvu-derived-graph.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'

test('同段可重叠，只有确认分开的时段相加', () => {
  assert.equal(minimumMinutes([]), 0)
  assert.equal(minimumMinutes([[6, 9]]), 9)
  assert.equal(minimumMinutes([[6], [9]]), 15)
  assert.equal(minimumMinutes([[6, 9], [3]]), 12)
  for (const invalid of [[[]], [[-1]], [[2.5]], [[Number.MAX_SAFE_INTEGER], [1]]]) {
    assert.throws(() => minimumMinutes(invalid), RangeError)
  }
})

const initial = {
  累计分钟: 1436, 天数: 1, 当前时间: '23:56', 最近估时: 9, 件数: 0, 工序: '冷机',
  $meta: { limits: { 最近估时: { min: 0, integer: true }, 件数: { min: 0, integer: true } } }
}

async function settle(submissions, { before = initial, confirmedPhases } = {}) {
  const controller = { owner: 'example', ...createClockController({ confirmedPhases }) }
  const { normalized, errors } = validateMvuClassification(controller.classification)
  assert.deepEqual(errors, [])
  controller.derivedGraph = compileMvuDerivedGraph(controller.derived, { ...controller, classification: normalized })
  controller.classification = mergeDerivedAutoClassification(normalized, controller.derivedGraph)
  const input = {
    operationId: 'clock', chatId: 'c', branchId: 'b', sessionId: 's', basedOnRevision: 1,
    turn: 1, messageId: 0, swipeId: 0, storyText: '本轮正文。', currentVariables: { stat_data: before },
    variableLimits: validateMvuLimits(before).normalized, variableClassification: controller.classification,
    mvuControllers: [controller], backgroundTasks: { posture: false }
  }
  const replies = []
  let submitted
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      for (const values of submissions) {
        const operations = Object.entries(values).map(([key, value]) => ({
          op: 'replace', path: '/stat_data/' + key, valueJson: JSON.stringify(value)
        }))
        const reply = JSON.parse(await onToolCall({ name: 'mvu_submit_update', arguments: { operations } }))
        replies.push(reply)
        if (reply.ok || !reply.retryable) break
      }
      return { text: '' }
    } },
    // 用内存执行示例涉及的顶层 replace，分段校验、控制器和重放走宿主实现。
    runtime: { async settleMvuUpdate({ baselineVariables, command, validate }) {
      const variables = structuredClone(baselineVariables)
      for (const op of JSON.parse(command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])) {
        assert.equal(op.op, 'replace')
        const key = op.path.slice(1)
        assert.ok(Object.hasOwn(variables.stat_data, key))
        variables.stat_data[key] = op.value
      }
      const validation = await validate({ before: baselineVariables, after: variables })
      if (validation.failures.length) return { updated: false, rejected: true, retryable: true, validation, variables: baselineVariables }
      return { updated: true, validation, variables }
    } }
  })
  const result = await module.settleVariables({ ...input, onSubmission(value) { submitted = value } })
  assert.equal(replies.at(-1).ok, true)
  const replay = await module.resumeVariables({ ...input, submission: submitted })
  assert.deepEqual(replay.variables, result.variables)
  return { state: result.variables.stat_data, replies }
}

test('同值仍算本轮估时，分段补交和重放都只跨一次午夜，下一轮不沿用旧值', async () => {
  const { state, replies } = await settle([{ 最近估时: 9, 件数: 1.5 }, { 件数: 2 }])
  assert.equal(replies[0].segmented, true)
  assert.deepEqual(replies[0].kept, ['/stat_data/最近估时'])
  assert.deepEqual(state, { ...initial, 件数: 2, 累计分钟: 1445, 天数: 2, 当前时间: '00:05' })
  const next = await settle([{ 件数: 3 }], { before: state })
  assert.deepEqual(next.state, { ...state, 件数: 3 })
})

test('整轮估时已包含行动，已确认的时段只提供下限', async () => {
  const confirmedPhases = ({ baseline, state }) => baseline.工序 === '冷机' && state.工序 === '完成' ? [[6, 9], [3]] : []
  for (const [values, elapsed] of [
    [{ 工序: '冷机', 最近估时: 0 }, 0],
    [{ 工序: '完成' }, 12],
    [{ 工序: '完成', 最近估时: 8 }, 12],
    [{ 工序: '完成', 最近估时: 17 }, 17]
  ]) {
    const { state } = await settle([values], { confirmedPhases })
    assert.equal(state.累计分钟, initial.累计分钟 + elapsed)
  }
})

test('被放弃的动作不保留下限，通过的估时仍然生效', async () => {
  const confirmedPhases = ({ baseline, state }) => state.件数 > baseline.件数 ? [[12]] : []
  const { state, replies } = await settle([{ 最近估时: 3, 件数: 1.5 }, {}], { confirmedPhases })
  assert.equal(replies[0].segmented, true)
  assert.equal(state.件数, 0)
  assert.equal(state.累计分钟, initial.累计分钟 + 3)
})

test('不合规的估时被退回，重交时从相同起点计算', async () => {
  const { state, replies } = await settle([{ 最近估时: 2.5 }, { 最近估时: 4 }])
  assert.equal(replies[0].ok, false)
  assert.equal(state.累计分钟, 1440)
  assert.equal(state.当前时间, '00:00')
})
