import assert from 'node:assert/strict'
import test from 'node:test'
import { compileMvuDerivedGraph } from '../tavern-plugin/lib/domain/mvu-derived-graph.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { derivePanelEdit, panelDerivedNodes } from '../tavern-plugin/lib/domain/mvu-panel-derived.js'
import { admitMvuWrite, createMvuWriteGate } from '../tavern-plugin/lib/domain/mvu-write-gate.js'

const clock = { 分钟: 59, 整小时: 0, 已满一小时: false, 标签: '' }
const hours = { onPanelEdit: true, deps: ['/分钟'], compute: ({ get }) => Math.floor(get('/分钟') / 60) }
const controller = (name, derived) => ({ name, derivedGraph: compileMvuDerivedGraph(derived, { name }) })

function edit(controllers, original, changes, limits) {
  const before = { stat_data: original }
  const gate = limits && createMvuWriteGate({ limits: validateMvuLimits({ ...original, $meta: { limits } }).normalized })
  const checked = admitMvuWrite(gate, { source: 'panel', before, after: { stat_data: { ...original, ...changes } } })
  return derivePanelEdit(panelDerivedNodes(controllers), gate, before, checked).variables.stat_data
}

test('跨控制器按依赖顺序计算，支持数字、布尔值和字符串目标', () => {
  const controllers = [
    controller('a', { '/标签': { onPanelEdit: true, deps: ['/已满一小时'], compute: ({ get }) => get('/已满一小时') ? '已满' : '' } }),
    controller('b', { '/已满一小时': { onPanelEdit: true, deps: ['/整小时'], compute: ({ get }) => get('/整小时') >= 1 } }),
    controller('c', { '/整小时': hours })
  ]
  assert.deepEqual(edit(controllers, clock, { 分钟: 60 }), { 分钟: 60, 整小时: 1, 已满一小时: true, 标签: '已满' })
})

test('多个控制器合并后检测到循环时停止保存', () => {
  const a = controller('a', { '/整小时': hours })
  const b = controller('b', { '/分钟': { onPanelEdit: true, deps: ['/整小时'], compute: assert.fail } })
  assert.throws(() => panelDerivedNodes([a, b]), /派生依赖/)
})

test('when 读取的开关也要列入 deps，单独打开开关可触发计算', () => {
  const original = { ...clock, 分钟: 60, 启用: false }
  const when = ({ get }) => get('/启用')
  const guarded = controller('clock', { '/整小时': { ...hours, deps: ['/分钟', '/启用'], when } })
  assert.equal(edit([guarded], original, { 启用: true }).整小时, 1)
  const missing = controller('clock', { '/整小时': { ...hours, when } })
  assert.throws(() => edit([missing], original, { 分钟: 61 }), /变量未保存/)
})

test('重算以保存前目标的类型为准，新填或临时改成数字都不能代替正确的初值', () => {
  const controllers = [controller('clock', { '/整小时': hours })]
  for (const original of [{ 分钟: 59 }, { 分钟: 59, 整小时: '0' }, { 分钟: 59, 整小时: null }]) {
    assert.throws(() => edit(controllers, original, { 分钟: 60, 整小时: 1 }), /变量未保存/)
  }
})

test('输入限幅回原值时跳过计算，派生结果还需限幅时拒绝整次保存', () => {
  const limits = { 分钟: { max: 120, clamp: true }, 整小时: { max: 1, clamp: true } }
  const unchanged = controller('clock', { '/整小时': { ...hours, compute: assert.fail } })
  const original = { ...clock, 分钟: 120 }
  assert.deepEqual(edit([unchanged], original, { 分钟: 180 }, limits), original)
  assert.throws(() => edit([controller('clock', { '/整小时': hours })], clock, { 分钟: 180 }, limits), /变量未保存/)
})
