// 世界书条目拖动调注入顺序：planPromptOrderMove 给出最少的条目改动，改完后 promptOrder 读出的先后就是拖放后的先后。
import test from 'node:test'
import assert from 'node:assert/strict'
import { promptOrder, planPromptOrderMove } from '../tavern-plugin/lib/domain/worldbook-prompt-order.js'

const entry = (name, order, extra = {}) => ({ name, order, position: 0, ...extra })

// 把计划写回（与服务端 update 一样只改给出的字段），返回新的条目数组和被改的条目名。
function apply(entries, plan) {
  const patches = new Map(plan.map(item => [item.entry, item.patch]))
  return {
    entries: entries.map(item => patches.has(item) ? { ...item, ...patches.get(item) } : item),
    touched: plan.map(item => item.entry.name)
  }
}
const names = list => list.map(item => item.name)
const groupOrder = (entries, group) => names(promptOrder(entries).filter(item => group.includes(item.name)))

test('前后两条之间有空位时只改被拖的这一条', () => {
  const entries = [entry('甲', 10), entry('乙', 20), entry('丙', 30), entry('丁', 40)]
  const group = promptOrder(entries)
  const { entries: next, touched } = apply(entries, planPromptOrderMove(group, entries[3], entries[1]))
  assert.deepEqual(touched, ['丁'])
  assert.deepEqual(names(promptOrder(next)), ['甲', '丁', '乙', '丙'])
})

test('拖到最前和最后', () => {
  const entries = [entry('甲', 10), entry('乙', 20), entry('丙', 30)]
  const group = promptOrder(entries)
  const top = apply(entries, planPromptOrderMove(group, entries[2], entries[0]))
  assert.deepEqual(top.touched, ['丙'])
  assert.deepEqual(names(promptOrder(top.entries)), ['丙', '甲', '乙'])
  const bottom = apply(entries, planPromptOrderMove(group, entries[0], null))
  assert.deepEqual(bottom.touched, ['甲'])
  assert.deepEqual(names(promptOrder(bottom.entries)), ['乙', '丙', '甲'])
})

test('全是同一个排序值（常见的默认 100）时也排得对，被拖条目之前的条目不动', () => {
  const entries = ['甲', '乙', '丙', '丁', '戊'].map((name, index) => entry(name, 100, { displayIndex: index }))
  const group = promptOrder(entries)
  const before = names(group)
  const moved = group[4], target = group[1]
  const { entries: next, touched } = apply(entries, planPromptOrderMove(group, moved, target))
  const expected = before.filter(name => name !== moved.name)
  expected.splice(expected.indexOf(target.name), 0, moved.name)
  assert.deepEqual(names(promptOrder(next)), expected)
  assert.ok(!touched.includes(before[0]), '放下位置之前的条目不改')
})

test('只排本组：别的组的条目一个也不改', () => {
  const constant = [entry('常甲', 10, { constant: true }), entry('常乙', 20, { constant: true })]
  const keyword = [entry('词甲', 15), entry('词乙', 15), entry('词丙', 15)]
  const entries = [...constant, ...keyword]
  const group = promptOrder(entries).filter(item => !item.constant)
  const moved = group[2]
  const { entries: next, touched } = apply(entries, planPromptOrderMove(group, moved, group[0]))
  assert.ok(touched.every(name => name.startsWith('词')))
  assert.equal(groupOrder(next, ['词甲', '词乙', '词丙'])[0], moved.name)
  assert.deepEqual(groupOrder(next, ['常甲', '常乙']), ['常甲', '常乙'])
})

test('拖到另一个注入位置的条目之间时，跟着放到那个位置', () => {
  const entries = [entry('前甲', 10, { position: 0 }), entry('前乙', 20, { position: 0 }), entry('后甲', 10, { position: 1 }), entry('后乙', 20, { position: 1 })]
  const group = promptOrder(entries)
  assert.deepEqual(names(group), ['前甲', '前乙', '后甲', '后乙'])
  const { entries: next } = apply(entries, planPromptOrderMove(group, entries[0], entries[3]))
  assert.deepEqual(names(promptOrder(next)), ['前乙', '后甲', '前甲', '后乙'])
})

test('放回原处什么也不改', () => {
  const entries = [entry('甲', 10), entry('乙', 20), entry('丙', 30)]
  const group = promptOrder(entries)
  assert.deepEqual(planPromptOrderMove(group, entries[1], entries[2]), [])
  assert.deepEqual(planPromptOrderMove(group, entries[0], entries[0]), [])
})
