import assert from 'node:assert/strict'
import test from 'node:test'

import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { cardMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'

// Limits sit in $meta next to extensible, where the card already describes its variables' structure.
const initial = { 机构: { 混沌: 0, $meta: { limits: { 混沌: { min: 0 } } } },
  成长: { 已标: { 职能: 0, 现实: 0, $meta: { extensible: false, limits: { '*': { min: 0, max: 30 } } } } },
  阶段: 0, $meta: { strictSet: true, limits: { 阶段: { values: [0, 1, 2, 3] } } } }
const card = { spec: 'chara_card_v3', data: { first_mes: '开场。\n<initvar>\n' + JSON.stringify(initial) + '\n</initvar>' } }

test('settlement: an out-of-range delta rolls back with the reason, the corrected batch is saved, the prompt lists the ranges', async () => {
  const currentVariables = { stat_data: { 机构: { 混沌: 2 } }, schema: {} }
  const feedback = [], saved = []
  let prompt
  const module = createMvuSettlementModule({
    model: { async run(request) {
      prompt = request.turnContext
      for (const valueJson of ['-5', '-2']) feedback.push(JSON.parse(await request.onToolCall({ name: 'mvu_submit_update', arguments: { operations: [{ op: 'delta', path: '/stat_data/机构/混沌', valueJson }] } })))
      return { text: '' }
    } },
    // Like the real transaction: MVU adds the delta, then the host's validate decides whether the draft is kept.
    runtime: { async settleMvuUpdate(request) {
      const [operation] = JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])
      const after = { ...currentVariables, stat_data: { 机构: { 混沌: currentVariables.stat_data.机构.混沌 + operation.value } } }
      const validation = request.validate({ before: currentVariables, after })
      if (validation.failures.length) return { updated: false, rejected: true, retryable: true, validation, context: { messages: [{ variables: currentVariables }] } }
      saved.push(after.stat_data.机构.混沌)
      return { updated: true, validation, variables: after }
    } }
  })
  const result = await module.settleVariables({ operationId: 'limits', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's', messageId: 0, swipeId: 0,
    storyText: '异常花掉了两点混沌。', currentVariables, variableLimits: cardMvuLimits(card), backgroundTasks: { posture: false } })
  assert.equal(feedback[0].ok, false)
  assert.equal(feedback[0].retryable, true)
  assert.equal(feedback[0].rolledBack, true)
  // Segmented: only the failing operation goes back, with what it sent, the value now, what is allowed and why.
  assert.equal(feedback[0].segmented, true)
  assert.deepEqual(feedback[0].kept, [])
  assert.equal(feedback[0].currentVariables, undefined)
  const [row] = feedback[0].rejected
  assert.deepEqual({ ...row, reason: undefined }, { path: '/stat_data/机构/混沌', op: 'delta', submitted: -5, current: 2, allowed: '应不小于 0', reason: undefined })
  assert.match(row.reason, /\/stat_data\/机构\/混沌 应不小于 0；这批操作执行后是 -3（执行前 2）/)
  assert.equal(feedback[1].ok, true)
  assert.deepEqual(saved, [0])
  assert.equal(result.receipt.status, 'updated')
  assert.match(prompt, /<variable_limits>\n[\s\S]*\/stat_data\/机构\/混沌：应不小于 0\n\/stat_data\/成长\/已标\/\*：应在 0 到 30 之间/)
})

test('limits: maxStep rejects oversized single-turn jumps and includes the rule in descriptions', async () => {
  const { clampToLimit, describeMvuLimits, initialMvuLimitViolations, limitFailuresAt, validateMvuLimits } = await import('../tavern-plugin/lib/domain/mvu-limits.js')
  const { errors, normalized } = validateMvuLimits({ 好感: 10, 精度: 0.1, $meta: { limits: { 好感: { min: 0, max: 100, maxStep: 5 }, 精度: { maxStep: 0.3 } } } })
  assert.deepEqual(errors, [])
  assert.match(describeMvuLimits(normalized), /单轮净变化绝对值不超过 5/)
  assert.equal(limitFailuresAt(normalized, ['好感'], 15, 10).length, 0)
  assert.equal(limitFailuresAt(normalized, ['精度'], 0.4, 0.1).length, 0, 'IEEE-754 浮点误差不应误报超限')

  const failures = limitFailuresAt(normalized, ['好感'], 20, 10)
  assert.equal(failures.length, 1)
  assert.equal(failures[0].rule, 'range')
  assert.match(failures[0].message, /单轮净变化绝对值不超过 5/)

  const badType = limitFailuresAt(normalized, ['精度'], 'not-a-number', 0.1)
  assert.equal(badType.length, 1)
  assert.equal(badType[0].rule, 'type')
  assert.equal(initialMvuLimitViolations({ 好感: 10, 精度: 'bad' }, normalized).length, 1)

  const invalid = validateMvuLimits({
    a: 0, b: '1/2', c: 0,
    $meta: { limits: { a: { maxStep: -1 }, b: { meter: true, maxStep: 1 }, c: { maxStep: '5' } } }
  })
  assert.equal(invalid.errors.length, 3)

  const clampedMeta = validateMvuLimits({ 值: 10, $meta: { limits: { 值: { min: 0, max: 100, maxStep: 5, clamp: true } } } })
  assert.deepEqual(clampedMeta.errors, [])
  assert.equal(clampToLimit(clampedMeta.normalized[0], 30, 10), 15)
  assert.equal(clampToLimit(clampedMeta.normalized[0], -20, 10), 5)
  assert.equal(clampToLimit(clampedMeta.normalized[0], -20, 2), 0)

  // 动态变量首次创建（before === undefined）：不受 maxStep 阻拦，但仍受 min/max 约束；下一轮有基准后生效
  const dynamicMeta = validateMvuLimits({ 关系: { $meta: { extensible: true, limits: { '*': { min: 0, max: 100, maxStep: 5 } } } } })
  assert.deepEqual(dynamicMeta.errors, [])
  assert.equal(limitFailuresAt(dynamicMeta.normalized, ['关系', '新角色'], 40, undefined).length, 0)
  assert.equal(limitFailuresAt(dynamicMeta.normalized, ['关系', '新角色'], 120, undefined).length, 1)
  assert.equal(limitFailuresAt(dynamicMeta.normalized, ['关系', '新角色'], 50, 40).length, 1)

  // integer + maxStep + clamp 组合：即使 maxStep 为小数，夹紧结果也必须保持整数
  const intClampMeta = validateMvuLimits({ 整值: 10, $meta: { limits: { 整值: { min: 0, max: 100, integer: true, maxStep: 2.5, clamp: true } } } })
  assert.deepEqual(intClampMeta.errors, [])
  assert.equal(clampToLimit(intClampMeta.normalized[0], 20, 10), 12)
  assert.equal(clampToLimit(intClampMeta.normalized[0], 0, 10), 8)
})
