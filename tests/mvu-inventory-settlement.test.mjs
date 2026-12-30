import assert from 'node:assert/strict'
import test from 'node:test'

import { applyMvuOperations, createLocalMvuRuntime } from '../bin/lib/mvu-json-patch.mjs'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { maskMvuReceipt } from '../tavern-plugin/lib/domain/mvu-visibility.js'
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

const removeFirst = { op: 'remove', path: '/stat_data/items/0' }
const unequip = { op: 'replace', path: '/stat_data/equipped', value: false }

async function largeInventory(size, operations, { script, rulings = [], bag = {}, mvuControllers = [], retry = () => [] } = {}) {
  const snapshot = { items: Array.from({ length: size }, (_, index) => index), equipped: true, bag }
  const runtime = createLocalMvuRuntime()
  const replies = []
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      for (const submit of [() => operations, retry]) {
        const reply = JSON.parse(await onToolCall({ name: 'mvu_submit_update', arguments: { operations: submit(replies[0]) } }))
        replies.push(reply)
        if (!reply.segmented) break
      }
      return { text: '' }
    } },
    runtime: { settleMvuUpdate(request) {
      return runtime.settleMvuUpdate({ ...request, validate({ before, after }) {
        script?.(after.stat_data)
        return request.validate({ before, after })
      } })
    } }
  })
  const result = await module.settleVariables({
    operationId: 'list', chatId: 'c', branchId: 'b', sessionId: 's', basedOnRevision: 1,
    messageId: 0, swipeId: 0, turn: 2, storyText: '整理物品。', currentVariables: { stat_data: snapshot },
    mvuControllers, toolResults: rulings.length ? [settle(texts(records(snapshot, rulings)))] : []
  })
  assert.ok(result.receipt.changes.length + result.receipt.sideEffects.length <= 200)
  assert.equal(snapshot.items.length, size)
  return { replies, receipt: result.receipt, data: result.variables.stat_data }
}

test('列表移位填满回执时，仍能验收后续卸装与规则重新领取的物品', async () => {
  for (const size of [199, 200, 250]) {
    const { replies, receipt, data } = await largeInventory(size, [removeFirst, unequip], {
      rulings: ['take', 'equip', 'drop', 'take']
    })
    assert.equal(replies.length, 1)
    assert.equal(receipt.status, 'updated')
    assert.equal(data.items.length, size - 1)
    assert.equal(data.equipped, false)
    assert.deepEqual(data.bag.A, { count: 1, equipped: false })
  }
})

test('脚本的前 200 处变化不能挤掉唯一的提交结果', async () => {
  const { receipt, data } = await largeInventory(250, [unequip], { script: state => state.items.shift() })
  assert.equal(receipt.status, 'updated')
  assert.deepEqual(receipt.changes.map(row => row.path), [unequip.path])
  assert.equal(data.equipped, false)
})

test('回执截断后，移动的两端和整项修改中的可见字段仍可核对', async () => {
  const move = { op: 'move', from: '/stat_data/equipped', path: '/stat_data/worn' }
  const replace = { op: 'replace', path: '/stat_data/bag', value: { hidden: 2, count: 1 } }
  for (const size of [199, 250]) {
    const { receipt } = await largeInventory(size, [move, replace], {
      bag: { hidden: 1, count: 2 }, script: state => state.items.shift()
    })
    const visible = maskMvuReceipt(receipt, { '/equipped': 'unlisted', '/bag/hidden': 'unlisted' })
    assert.equal(visible.status, 'updated')
    assert.deepEqual(visible.changes.map(row => row.path).sort(), ['/stat_data/bag/count', move.path])
  }
})

test('移动到数组末尾时，回执截断后仍列出隐藏来源的公开去向', async () => {
  const move = { op: 'move', from: '/stat_data/bag/hidden', path: '/stat_data/bag/list/-' }
  const { receipt, data } = await largeInventory(250, [removeFirst, move], { bag: { hidden: 42, list: [] } })
  assert.deepEqual(data.bag, { list: [42] })
  const visible = maskMvuReceipt(receipt, { '/items': 'unlisted', '/bag/hidden': 'unlisted' })
  assert.equal(visible.status, 'updated')
  assert.deepEqual(visible.changes.map(row => row.path), ['/stat_data/bag/list/0'])
})

test('相邻元素相同，移到另一数组末尾不会因来源索引值不变而被退回', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src/0', path: '/stat_data/bag/list/-' }
  for (const size of [250, 1]) {
    const { receipt, data, replies } = await largeInventory(size, [removeFirst, move], {
      bag: { src: [42, 42, 9], list: [] }
    })
    assert.equal(replies.length, 1)
    assert.deepEqual(data.bag, { src: [42, 9], list: [42] })
    assert.ok(receipt.changes.some(row => row.path === '/stat_data/bag/list/0'))
  }
})

test('移动到末尾后按下标插入，回执分别核对移动和插入的最终位置', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src/0', path: '/stat_data/bag/target/-' }
  for (const index of [1, 0]) {
    const add = { op: 'add', path: '/stat_data/bag/target/' + index, value: 99 }
    const { replies, data, receipt } = await largeInventory(250, [removeFirst, move, add], {
      bag: { src: [42, 42, 9], target: [] }
    })
    assert.equal(replies.length, 1)
    assert.deepEqual(data.bag, { src: [42, 9], target: index ? [42, 99] : [99, 42] })
    const moved = receipt.changes.find(row => row.path === '/stat_data/bag/target/' + (1 - index))
    assert.equal(moved?.after, '42')
    assert.equal(receipt.changes.find(row => row.path === add.path)?.after, '99')
  }
})

test('被忽略的移动不能借后续同值写入通过，保留无关的列表操作', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src', path: '/stat_data/bag/target/-' }
  const add = { op: 'add', path: '/stat_data/bag/target/0', value: 42 }
  const { replies, data } = await largeInventory(250, [removeFirst, move, add], {
    bag: { src: 42, target: [] },
    retry: ({ kept }) => kept.includes(add.path) ? [] : [add],
    script: state => {
      if (!Object.hasOwn(state.bag, 'src')) state.bag = { src: 42, target: [42] }
    }
  })
  assert.equal(replies[0].ok, false)
  assert.ok(replies[0].kept.includes(removeFirst.path))
  assert.ok(replies[0].rejected.some(row => row.path === move.path))
  assert.equal(replies[1].ok, true)
  assert.deepEqual(data.bag, { src: 42, target: [42] })
  assert.equal(data.items.length, 249)
})

test('后置控制器追加到模型移动之后，核对顺序与送入运行时的顺序相同', async () => {
  const path = '/stat_data/bag/target/-'
  const move = { op: 'move', from: '/stat_data/bag/src/0', path }
  const { replies, data, receipt } = await largeInventory(250, [removeFirst, move], {
    bag: { src: [42, 42, 9], target: [] },
    mvuControllers: [{ owner: 'test', name: 'append', tick: () => [{ op: 'insert', path, value: 99 }] }]
  })
  assert.equal(replies.length, 1)
  assert.deepEqual(data.bag, { src: [42, 9], target: [42, 99] })
  assert.ok(receipt.changes.some(row => row.path === '/stat_data/bag/target/0'))
})

test('同轮先移除再追加，目标数组长度不变也能核对新值', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src/0', path: '/stat_data/bag/list/-' }
  const remove = { op: 'remove', path: '/stat_data/bag/list/0' }
  const { data } = await largeInventory(250, [removeFirst, remove, move], { bag: { src: [42, 42, 9], list: [8] } })
  assert.deepEqual(data.bag, { src: [42, 9], list: [42] })
})

test('先删后移使首项看起来不变时，仍核对两次列表变更', async () => {
  const from = '/stat_data/bag/src/0'
  const path = '/stat_data/bag/target/-'
  const { replies, data, receipt } = await largeInventory(250, [removeFirst, { op: 'remove', path: from },
    { op: 'move', from, path }], { bag: { src: [9, 42, 9], target: [] } })
  assert.equal(replies.length, 1)
  assert.deepEqual(data.bag, { src: [9], target: [42] })
  const visible = maskMvuReceipt(receipt, { '/items': 'unlisted', '/bag/src': 'unlisted' })
  assert.deepEqual(visible.changes.map(row => row.path), ['/stat_data/bag/target/0'])
})

test('官方运行时按末尾保存越界插入时，回执核对实际保存的下标', async () => {
  const add = { op: 'add', path: '/stat_data/bag/target/3', value: 99 }
  for (const accepted of [true, false]) {
    const { replies, data, receipt } = await largeInventory(250, [removeFirst, add], {
      bag: { target: [9] },
      // The local adapter rejects the index. Model the official draft here.
      script: state => { if (accepted) state.bag.target = [9, 99] }
    })
    assert.deepEqual(data.bag.target, accepted ? [9, 99] : [9])
    if (accepted) {
      assert.equal(replies.length, 1)
      assert.ok(receipt.changes.some(row => row.path === '/stat_data/bag/target/1' && row.after === '99'))
    } else {
      assert.deepEqual(receipt.dropped.map(row => row.path), [add.path])
    }
  }
})

test('截断前已有同级变化时，连续追加的相同值仍各自列出', async () => {
  const moves = ['x', 'y'].map(key => ({ op: 'move', from: '/stat_data/bag/' + key, path: '/stat_data/bag/list/-' }))
  const { receipt, data } = await largeInventory(199, [removeFirst, ...moves], {
    bag: { list: [1], x: 42, y: 42 }, script: state => { state.bag.list[0] = 9 }
  })
  assert.deepEqual(data.bag.list, [9, 42, 42])
  assert.deepEqual(receipt.changes.filter(row => row.path.includes('/list/')).map(row => row.path).sort(),
    ['/stat_data/bag/list/1', '/stat_data/bag/list/2'])
})

test('连续移动同一来源索引时，按每次移出时的值和去向核对', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src/0', path: '/stat_data/bag/list/-' }
  for (const rest of [[8], [42, 7]]) {
    const { receipt, data } = await largeInventory(250, [removeFirst, move, move], {
      bag: { src: [42, 9, ...rest], list: [] }
    })
    assert.deepEqual(data.bag, { src: rest, list: [42, 9] })
    assert.deepEqual(receipt.changes.filter(row => row.path.includes('/list/')).map(row => row.path),
      ['/stat_data/bag/list/0', '/stat_data/bag/list/1'])
  }
})

test('脚本撤销移动时，同级字段或原有数组元素的变化不能充当追加成功', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src', path: '/stat_data/bag/target/-' }
  for (const [target, edited] of [[{}, { other: 1 }], [[1], [2]], [[1], [1, 99]], [[1, 9], [42, 9]]]) {
    const { receipt, data } = await largeInventory(250, [removeFirst, move], {
      bag: { src: 42, target },
      script: state => { state.bag = { src: 42, target: edited } }
    })
    assert.deepEqual(receipt.dropped.map(row => row.path), [move.path])
    assert.deepEqual(data.bag, { src: 42, target: edited })
  }
})

test('同一数组内移到末尾，首个值相同仍能核对重排', async () => {
  const move = { op: 'move', from: '/stat_data/bag/src/0', path: '/stat_data/bag/src/-' }
  for (const src of [[42, 42, 9], [42, 42, 9, 42]]) {
    const { data, receipt } = await largeInventory(250, [removeFirst, move], { bag: { src } })
    assert.deepEqual(data.bag.src, [...src.slice(1), 42])
    assert.ok(receipt.changes.some(row => row.path.startsWith('/stat_data/bag/src/')))
  }
})

test('已认领 200 处变化时，后续操作仍按实际结果验收', async () => {
  const replace = { op: 'replace', path: '/stat_data/items', value: Array.from({ length: 200 }, (_, i) => -i - 1) }
  for (const refused of [false, true]) {
    const { receipt, data } = await largeInventory(200, [replace, unequip], {
      script: state => { if (refused) state.equipped = true }
    })
    assert.equal(receipt.changes.length, 200)
    assert.equal(data.equipped, refused)
    assert.deepEqual((receipt.dropped || []).map(row => row.path), refused ? [unequip.path] : [])
  }
})

test('回执已满时仍能发现脚本确实拒收的字段，保留通过的操作', async () => {
  const { replies, receipt, data } = await largeInventory(250, [removeFirst, unequip], {
    script: state => { state.equipped = true }
  })
  assert.deepEqual(replies[0].kept, [removeFirst.path])
  assert.deepEqual(replies[0].rejected.map(row => row.path), [unequip.path])
  assert.deepEqual(receipt.dropped.map(row => row.path), [unequip.path])
  assert.equal(data.items.length, 249)
  assert.equal(data.equipped, true)
})
