import assert from 'node:assert/strict'
import test from 'node:test'

import { applyMvuOperations, createLocalMvuRuntime } from '../bin/lib/mvu-json-patch.mjs'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { settleToolResults } from '../tavern-plugin/lib/domain/tool-settlement-context.js'
import { backfillRulesCall, checkSettlement, CHECK_BACKFILL, rulesPaths, runRulesCall } from '../tavern-plugin/mods/dice/check-tool.js'
import { compileRulesV2, foldRecords, readRulesState } from '../tavern-plugin/mods/dice/rules-engine.js'

const item = { var: 'bag', key: "'A'" }
const spec = {
  format: 'dsh-rules', version: 2, name: 'inventory',
  state: { bag: { path: '/bag', keys: '*', fields: { count: { min: 0 }, equipped: { initial: false } } } },
  actions: {
    take: { label: '领取', effects: [{ ...item, field: 'count', set: '1' }] },
    stack: { label: '追加', effects: [{ ...item, field: 'count', add: '1' }] },
    equip: { label: '穿戴', effects: [{ ...item, field: 'equipped', set: 'true' }] },
    drop: { label: '移除', effects: [{ ...item, remove: true }] }
  }
}
const rules = compileRulesV2(spec)
const action = name => ({ op: 'act', action: name, reason: 'test' })
function records(snapshot, names) {
  const rows = []
  for (const name of names) rows.push(runRulesCall(rules, rows, action(name), 1, { variables: { snapshot, turn: 1 }, turn: 2 }))
  return rows
}
const settle = results => settleToolResults({ name: 'tavern_check', settlement: checkSettlement }, results)
const texts = rows => rows.map(row => JSON.stringify(row))

test('交替更新、移除和重新领取同一条目，写入结果与逐笔裁定一致', () => {
  for (const [bag, names] of [
    [{}, ['take', 'stack', 'equip', 'drop', 'take']],
    [{ A: { count: 5, equipped: true } }, ['stack', 'drop', 'take', 'stack']],
    [{ A: { count: 5, equipped: true } }, ['drop', 'take', 'equip', 'drop']]
  ]) {
    const snapshot = { bag }
    const rows = records(snapshot, names)
    const expected = foldRecords(rules, readRulesState(rules, snapshot), rows)
    const { operations } = settle(texts(rows))
    const { statData, diagnostics } = applyMvuOperations(snapshot, operations)
    assert.deepEqual(diagnostics, [], names.join(' '))
    assert.deepEqual(statData.bag, expected.bag, names.join(' '))
  }
})

test('移除只覆盖先前的下级字段，保留相似前缀、后续字段和无关内容', () => {
  const snapshot = { bag: { AB: { count: 2, note: '保留' } } }
  const changes = [
    { path: '/bag/A', to: { count: 1, equipped: false } },
    { path: '/bag/A/equipped', from: false, to: true },
    { path: '/bag/A/count', from: 1, to: 2 },
    { path: '/bag/AB/count', from: 2, to: 3 },
    { path: '/bag/A', from: { count: 2, equipped: true } },
    { path: '/bag/A', to: { count: 1, equipped: false } },
    { path: '/bag/A/count', from: 1, to: 4 }
  ]
  const { operations } = settle(texts([{ id: '2-1', changes }]))
  assert.deepEqual(applyMvuOperations(snapshot, operations).statData.bag, { A: { count: 4, equipped: false }, AB: { count: 3, note: '保留' } })
})

test('整项移除淘汰任意深度的旧字段，重新建立后仍可删除其中一项', () => {
  const rows = [
    { id: '2-1', changes: [{ path: '/party/P', to: { bag: { A: { count: 1 } } } }] },
    { id: '2-2', changes: [{ path: '/party/P/bag/A/count', from: 1, to: 2 }] },
    { id: '2-3', changes: [{ path: '/party/P', from: { bag: { A: { count: 2 } } } }] },
    { id: '2-4', changes: [{ path: '/party/P', to: { bag: { B: { count: 1 } } } }] },
    { id: '2-5', changes: [{ path: '/party/P/bag/B', from: { count: 1 } }] }
  ]
  const { operations } = settle(texts(rows))
  assert.deepEqual(operations, [
    { op: 'insert', path: '/stat_data/party/P', value: { bag: { B: { count: 1 } } } },
    { op: 'remove', path: '/stat_data/party/P/bag/B' }
  ])
})

test('前台移除后后台补记领取，恢复投递也只保留新条目的初值', async () => {
  const snapshot = { bag: {} }
  const results = texts(records(snapshot, ['take', 'stack', 'equip', 'drop']))
  const card = { extensions: { 'dsh.rules': spec } }
  const input = {
    operationId: 'bag', chatId: 'c', branchId: 'b', sessionId: 's', basedOnRevision: 1,
    messageId: 0, swipeId: 0, turn: 2, storyText: '旧条目已移除，重新领取一件。',
    currentVariables: { stat_data: snapshot }, toolResults: [settle(results)],
    backfillTools: [{ definition: CHECK_BACKFILL, results, owns: rulesPaths(card), settle,
      run: (args, results) => backfillRulesCall(args, { card, results, variables: { snapshot, turn: 1 }, turn: 2 }) }]
  }
  let saved
  const module = createMvuSettlementModule({ runtime: createLocalMvuRuntime(), model: { async run({ onToolCall }) {
    const ruling = JSON.parse(await onToolCall({ name: 'tavern_check', arguments: action('take') }))
    assert.equal(ruling.backfill, true)
    await onToolCall({ name: 'mvu_submit_update', arguments: { operations: [] } })
    return { text: '' }
  } } })
  const result = await module.settleVariables({ ...input, onSubmission: value => { saved = value } })
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data.bag, { A: { count: 1, equipped: false } })
  const resumed = await module.resumeVariables({ ...input, submission: saved })
  assert.deepEqual(resumed.variables, result.variables)
  assert.deepEqual(snapshot.bag, {})
})
