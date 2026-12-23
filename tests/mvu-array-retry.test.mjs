import assert from 'node:assert/strict'
import test from 'node:test'

import { createLocalMvuRuntime } from '../bin/lib/mvu-json-patch.mjs'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'

async function settle(stat_data, submissions) {
  const replies = []
  const runtime = createLocalMvuRuntime()
  const module = createMvuSettlementModule({ runtime, model: { async run(request) {
    for (const submission of submissions) {
      const operations = typeof submission === 'function' ? submission(replies.at(-1)) : submission
      const reply = JSON.parse(await request.onToolCall({ name: 'mvu_submit_update', arguments: { operations } }))
      replies.push(reply)
      if (reply.ok || !reply.retryable) break
    }
    return { text: '' }
  } } })
  const result = await module.settleVariables({
    operationId: 'array-retry', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's', messageId: 0, swipeId: 0,
    storyText: '正文。', currentVariables: { stat_data }, variableLimits: validateMvuLimits(stat_data).normalized,
    backgroundTasks: { posture: false }
  })
  return { replies, result }
}

test('retrying an insert and a shifted index produces the same array as a valid first submission', async () => {
  const state = { items: [10, 20], note: '', $meta: { limits: { 'items/*': { integer: true } } } }
  const badInsert = { op: 'insert', path: '/stat_data/items/0', value: 1.5 }
  const fixedInsert = { ...badInsert, value: 2 }
  const replace = { op: 'replace', path: '/stat_data/items/1', value: 99 }
  const note = { op: 'replace', path: '/stat_data/note', value: 'kept' }

  const oneShot = await settle(state, [[fixedInsert, replace, note]])
  assert.equal(oneShot.result.receipt.status, 'updated')
  assert.deepEqual(oneShot.result.variables.stat_data.items, [2, 99, 20])

  // Follow the tool response: resend only the operations it rejected, in the order it returned them.
  const { replies, result } = await settle(state, [
    [badInsert, replace, note],
    reply => reply.rejected.map(({ path }) => path === fixedInsert.path ? fixedInsert : replace)
  ])
  assert.equal(replies[1].ok, true)
  assert.deepEqual(result.variables.stat_data.items, oneShot.result.variables.stat_data.items)
  assert.deepEqual(replies[0].kept, [note.path])
  assert.deepEqual(replies[0].rejected.map(row => row.path), [badInsert.path, replace.path])
  assert.deepEqual(result.variables.stat_data, oneShot.result.variables.stat_data)
})

test('a delete that shifts an invalid value into another nested index rolls back the whole array segment', async () => {
  const state = { rows: [{ qty: 10 }, { qty: 20 }, { qty: 30 }], note: '', $meta: { limits: { 'rows/*/qty': { integer: true } } } }
  const replace = { op: 'replace', path: '/stat_data/rows/2/qty', value: 1.5 }
  const remove = { op: 'remove', path: '/stat_data/rows/0' }
  const note = { op: 'replace', path: '/stat_data/note', value: 'kept' }
  const initial = [replace, note, remove]
  const { replies, result } = await settle(state, [initial, [{ ...replace, value: 99 }, remove]])
  assert.deepEqual(replies[0].kept, [note.path])
  assert.deepEqual(replies[0].rejected.map(row => row.path), [replace.path, remove.path])
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.rows, [{ qty: 20 }, { qty: 99 }])

  const abandoned = await settle(state, [initial, []])
  assert.equal(abandoned.result.receipt.status, 'updated')
  assert.deepEqual(abandoned.result.variables.stat_data.rows, state.rows)
  assert.equal(abandoned.result.variables.stat_data.note, 'kept')
})

test('a cross-array move ties nested writes at both ends to its retry order', async () => {
  const state = {
    left: [{ qty: 10 }, { qty: 20 }], right: [{ qty: 30 }, { qty: 40 }],
    $meta: { limits: { 'left/*/qty': { integer: true } } }
  }
  const patch = [
    { op: 'replace', path: '/stat_data/left/1/qty', value: 1.5 },
    { op: 'move', from: '/stat_data/left/0', path: '/stat_data/right/0' },
    { op: 'replace', path: '/stat_data/right/1/qty', value: 99 }
  ]
  const { replies, result } = await settle(state, [patch, [{ ...patch[0], value: 2 }, ...patch.slice(1)]])
  assert.deepEqual(replies[0].kept, [])
  assert.deepEqual(replies[0].rejected.map(row => row.path), patch.map(operation => operation.path))
  assert.equal(replies[0].rejected[1].from, patch[1].from)
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.left, [{ qty: 2 }])
  assert.deepEqual(result.variables.stat_data.right, [{ qty: 10 }, { qty: 99 }, { qty: 40 }])
})

test('an append retries with writes in its nested array and keeps an independent sibling array', async () => {
  const state = { grid: [[10], [20]], $meta: { limits: { 'grid/*/*': { integer: true } } } }
  const append = { op: 'add', path: '/stat_data/grid/0/-', value: 1.5 }
  const replace = { op: 'replace', path: '/stat_data/grid/0/0', value: 11 }
  const sibling = { op: 'replace', path: '/stat_data/grid/1/0', value: 21 }
  const { replies, result } = await settle(state, [[append, sibling, replace], [{ ...append, value: 2 }, replace]])
  assert.deepEqual(replies[0].kept, [sibling.path])
  assert.deepEqual(replies[0].rejected.map(row => row.path), [append.path, replace.path])
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.grid, [[11, 2], [21]])
})

test('two writes to the same index retry together while independent indexes and numeric object keys can be kept', async () => {
  const state = { items: [10, 20], keyed: { 0: 10, 1: 20 }, $meta: { limits: { 'items/*': { integer: true }, 'keyed/*': { integer: true } } } }
  const replace = { op: 'replace', path: '/stat_data/items/0', value: 1.5 }
  const increment = { op: 'delta', path: '/stat_data/items/0', value: 2 }
  const sibling = { op: 'replace', path: '/stat_data/items/1', value: 99 }
  const badKey = { op: 'add', path: '/stat_data/keyed/0', value: 1.5 }
  const goodKey = { op: 'replace', path: '/stat_data/keyed/1', value: 21 }
  const { replies, result } = await settle(state, [
    [replace, sibling, increment, badKey, goodKey],
    [{ ...replace, value: 2 }, increment, { ...badKey, value: 3 }]
  ])
  assert.deepEqual(replies[0].kept, [sibling.path, goodKey.path])
  assert.deepEqual(replies[0].rejected.map(row => row.path), [replace.path, increment.path, badKey.path])
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.items, [4, 99])
  assert.deepEqual(result.variables.stat_data.keyed, { 0: 3, 1: 21 })
})

test('a retry that would shift a kept index requests a complete ordered submission', async () => {
  const state = { items: [10, 20, 30], count: 1, $meta: { limits: { count: { integer: true } } } }
  const kept = { op: 'replace', path: '/stat_data/items/1', value: 22 }
  const count = { op: 'replace', path: '/stat_data/count', value: 1.5 }
  const insert = { op: 'insert', path: '/stat_data/items/0', value: 2 }
  const shiftedWrite = { op: 'replace', path: '/stat_data/items/2', value: 99 }
  const correctedCount = { ...count, value: 2 }
  const submissions = [[kept, count], [insert, shiftedWrite, correctedCount]]
  const stopped = await settle(state, submissions)
  assert.equal(stopped.result.receipt.status, 'error')
  assert.deepEqual(stopped.result.variables.stat_data, state)

  const { replies, result } = await settle(state, [...submissions, [insert, kept, shiftedWrite, correctedCount]])
  assert.deepEqual(replies[0].kept, [kept.path])
  assert.equal(replies[1].ok, false)
  assert.equal(replies[1].retryable, true)
  assert.equal(Boolean(replies[1].segmented), false)
  assert.match(replies[1].error, /完整 operations/)
  assert.equal(replies[2].ok, true)
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.items, [2, 22, 99, 30])
  assert.equal(result.variables.stat_data.count, 2)
})

test('an array segment too large for piecewise feedback requests a complete ordered submission', async () => {
  const state = { items: Array.from({ length: 40 }, (_, index) => index + 10), $meta: { limits: { 'items/*': { integer: true } } } }
  const insert = { op: 'insert', path: '/stat_data/items/0', value: 1.5 }
  const replacements = state.items.map((_value, index) => ({ op: 'replace', path: '/stat_data/items/' + (index + 1), value: index + 100 }))
  const { replies, result } = await settle(state, [[insert, ...replacements], [{ ...insert, value: 2 }, ...replacements]])
  assert.equal(replies[0].ok, false)
  assert.equal(Boolean(replies[0].segmented), false)
  assert.equal(replies[1].ok, true)
  assert.deepEqual(result.variables.stat_data.items, [2, ...replacements.map(operation => operation.value)])
})

test('a kept move executes once and a new independent array segment can still be submitted', async () => {
  const state = { left: [10, 20], right: [30, 40], count: 1, $meta: { limits: { count: { integer: true } } } }
  const move = { op: 'move', from: '/stat_data/left/0', path: '/stat_data/left/1' }
  const count = { op: 'replace', path: '/stat_data/count', value: 1.5 }
  const { replies, result } = await settle(state, [[move, count], [
    move, { op: 'insert', path: '/stat_data/right/0', value: 2 },
    { op: 'replace', path: '/stat_data/right/1', value: 99 }, { ...count, value: 2 }
  ]])
  assert.deepEqual(replies[0].kept, [move.path])
  assert.deepEqual(replies[1].ignored, [move.path])
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.left, [20, 10])
  assert.deepEqual(result.variables.stat_data.right, [2, 99, 40])
  assert.equal(result.variables.stat_data.count, 2)
})
