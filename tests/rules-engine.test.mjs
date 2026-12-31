import assert from 'node:assert/strict'
import test from 'node:test'

import { awaitingStopTeammate, bindPlayer, compileRulesV2, readRulesState, rulesConstraints } from '../tavern-plugin/mods/dice/rules-engine.js'
import { backfillRulesCall, checkSettlement, createCheckTool, rulesPaths, runRulesCall, secretVariables } from '../tavern-plugin/mods/dice/check-tool.js'
import { seededDraw } from '../tavern-plugin/mods/dice/check-engine.js'
import { withModHidden } from '../tavern-plugin/lib/mod-tools.js'
import tools from '../tavern-plugin/mods/dice/tools.js'

// A small invented detective game: phases, money and a price table, clue entries that are not fixed, a roll with a
// choice, a secret counter and a derived ending.
const RULES = {
  format: 'dsh-rules', version: 2, name: 'fixture',
  sets: { stats: ['力量', '机敏'] },
  tables: { tools: { 撬棍: { cost: 2 }, 望远镜: { cost: 5 } } },
  state: {
    phase: { path: '/阶段', label: '阶段', values: [0, 1, 2] },
    hp: { path: '/角色/体力', label: '体力', min: 0, max: 'hpMax' },
    hpMax: { path: '/角色/体力上限', label: '体力上限' },
    money: { path: '/角色/钱', label: '钱', min: 0 },
    attrs: { path: '/角色/属性', label: '属性', keys: 'stats', min: 0, max: 5 },
    clues: { path: '/线索', label: '线索', keys: '*', min: 0, max: 9 },
    heat: { path: '/幕后/热度', label: '热度', min: 0, secret: true },
    verdict: { path: '/案件/结局', label: '结局', values: ['', '破案', '失败'] }
  },
  read: { started: '/开场/完成' },
  derived: { ending: { path: '/终局', label: '终局', value: "phase == 2 ? verdict : ''" } },
  actions: {
    start: { label: '开始调查', when: 'started == true and phase == 0', effects: [{ var: 'phase', set: '1' }], text: '调查开始。', stop: '写到侦探到达现场为止。' },
    buy: { label: '买工具', by: 'player', params: { item: { label: '工具', table: 'tools' } },
      require: [{ when: 'money >= item.cost', message: '钱只有 {money}，「{item}」要 {item.cost}：在戏里婉拒。' }],
      effects: [{ var: 'money', add: '-item.cost' }], text: '买下「{item}」，还剩 {money - item.cost}。' },
    note: { label: '记线索', when: 'phase == 1', params: { who: { label: '关于谁', text: { max: 10 } }, n: { label: '几条', int: { min: 1, max: 3, default: 1 } } },
      effects: [{ var: 'clues', key: 'who', add: 'n' }], text: '关于{who}的线索 +{n}。' },
    forget: { label: '划掉线索', params: { who: { label: '关于谁', keyOf: 'clues' } }, effects: [{ var: 'clues', key: 'who', remove: true }] },
    search: { label: '搜查', title: '{stat}', by: 'player', when: 'phase == 1', params: { stat: { label: '属性', set: 'stats' } },
      dice: { d: { count: 2, sides: 6 } }, let: [['total', 'sum(d) + attrs[stat]']],
      choices: [{ id: 'push', label: '咬牙多花几点体力', when: 'total < 9', int: { min: 0, max: 'min(hp - 1, 2)', default: 0 } }],
      then: [['final', 'total + push * 2']],
      outcomes: [{ id: 'hit', label: '找到了', when: 'final >= 9', text: '找到了（{final}）。' }, { id: 'miss', label: '没找到', text: '没找到（{final}）。' }],
      effects: [{ var: 'hp', add: '-push', strict: true }, { var: 'heat', add: '1', when: "outcome == 'miss'" }],
      report: [{ id: 'total', label: '点数', value: 'total' }] },
    hurt: { label: '受伤', params: { points: { label: '点数', int: { min: 1, max: 3 } } },
      choices: [{ id: 'absorb', label: '用哪些属性抵消', hint: '选满 {points} 项才算抵消', pick: { set: 'stats', min: 0, max: 'points' } }],
      then: [['blocked', 'len(absorb) == points']],
      ensure: [{ when: 'len(absorb) == 0 or blocked', message: '要么选满 {points} 项，要么一项都不选。' }],
      effects: [{ var: 'attrs', each: 'absorb', add: '-1', strict: true, when: 'blocked' }, { var: 'hp', add: '-points', when: 'not blocked' }] },
    close: { label: '结案', when: 'phase == 1', params: { result: { label: '结局', options: { 破案: '破案', 失败: '失败' } } },
      effects: [{ var: 'phase', set: '2' }, { var: 'verdict', set: 'result' }], text: '结案：{result}。', stop: '写到侦探离开警局为止。' }
  }
}

const opening = () => ({ 开场: { 完成: true }, 阶段: 0, 角色: { 体力: 5, 体力上限: 5, 钱: 6, 属性: { 力量: 2, 机敏: 1 } }, 线索: { $meta: { extensible: true } }, 幕后: { 热度: 0 }, 案件: { 结局: '' }, 终局: '' })

function game(rules) {
  const records = [], variables = opening()
  let settled = 1
  const write = (path, op, value) => {
    const keys = path.split('/').slice(2), parent = keys.slice(0, -1).reduce((node, key) => node[key] ??= {}, variables)
    if (op === 'remove') delete parent[keys.at(-1)]
    else parent[keys.at(-1)] = value
  }
  return {
    variables, records,
    call(turn, args, seed = 1) {
      try {
        const record = runRulesCall(rules, records, args, seed, { variables: { snapshot: variables, turn: settled }, turn })
        records.push(JSON.parse(JSON.stringify(record)))
        return record
      } catch (error) { return { refused: error.message } }
    },
    settle(turn) {
      const declared = checkSettlement(records.filter(row => row.id && row.turn > settled && row.turn <= turn).map(row => JSON.stringify(row)))
      for (const operation of declared?.operations || []) write(operation.path, operation.op, operation.value)
      settled = turn
      return declared?.operations || []
    }
  }
}
function seedWhere(rules, accept) {
  for (let seed = 1; seed < 5000; seed++) {
    const draw = seededDraw(seed), faces = [draw(6), draw(6)]
    if (accept(faces)) return seed
  }
  throw new Error('no seed')
}

test('a full case: actions with and without dice, refusals, a choice across turns, entries, the derived ending', () => {
  const rules = compileRulesV2(RULES), play = game(rules)
  // Turn 2: the case starts, and the stop says where the reply ends.
  const started = play.call(2, { op: 'act', action: 'start', reason: '侦探出发' })
  assert.deepEqual([started.id, started.status, started.text, started.stop], ['2-1', 'settled', '调查开始。', '写到侦探到达现场为止。'])
  assert.deepEqual(started.changes, [{ path: '/阶段', label: '阶段', from: 0, to: 1 }])
  assert.match(play.call(2, { op: 'act', action: 'start', reason: '再出发' }).refused, /开始调查 \(start\) is not available now; available now: buy \(买工具\), note \(记线索\)/)
  // Within the turn each ruling reads the ones before it: 6 → 1, then the telescope is refused with the card's words.
  play.call(2, { op: 'act', action: 'buy', params: { item: '望远镜' }, reason: '买望远镜' })
  assert.equal(play.call(2, { op: 'act', action: 'buy', params: { item: '撬棍' }, reason: '再买撬棍' }).refused, '钱只有 1，「撬棍」要 2：在戏里婉拒。')
  const noted = play.call(2, { op: 'act', action: 'note', params: { who: '管家', n: 2 }, reason: '记下管家' })
  assert.deepEqual(noted.changes, [{ path: '/线索/管家', label: '线索·管家', to: 2 }])
  assert.match(play.call(2, { op: 'act', action: 'note', params: { who: 'a/b' }, reason: 'r' }).refused, /without \/ or ~/)
  const ops = play.settle(2)
  assert.deepEqual(ops, [{ op: 'replace', path: '/stat_data/阶段', value: 1 }, { op: 'replace', path: '/stat_data/角色/钱', value: 1 }, { op: 'insert', path: '/stat_data/线索/管家', value: 2 }])
  // Turn 3: a search that falls short waits for the player; the int choice previews what each value would do.
  const seed = seedWhere(rules, faces => faces[0] + faces[1] + 1 === 6)
  const waiting = play.call(3, { op: 'act', action: 'search', params: { stat: '机敏' }, reason: '翻抽屉' }, seed)
  assert.equal(waiting.status, 'awaiting')
  assert.deepEqual(waiting.report, { total: { label: '点数', value: 6 } }, 'what is decided before the choice is told')
  assert.deepEqual(waiting.choices[0].preview.map(row => [row.value, row.outcome, row.changes]), [
    [0, '没找到', [{ label: '热度', add: 1, masked: true }]], [1, '没找到', [{ label: '体力', add: -1 }, { label: '热度', add: 1, masked: true }]], [2, '找到了', [{ label: '体力', add: -2 }]]])
  assert.match(play.call(3, { op: 'act', action: 'note', params: { who: '园丁' }, reason: 'r' }).refused, /搜查 3-1 still waits for the player's choice/)
  assert.deepEqual(play.settle(3), [], 'an awaiting record changes nothing')
  // Turn 4: the player answers; the dice replay from the seed.
  const found = play.call(4, { op: 'choose', choice: { push: 2 } })
  assert.deepEqual([found.id, found.of, found.outcome.label, found.text, found.dice], ['4-1', '3-1', '找到了', '找到了（10）。', waiting.dice])
  assert.match(play.call(4, { op: 'choose', choice: {} }).refused, /nothing waits for a choice/)
  // A pick choice the ensure refuses goes back; the record keeps waiting.
  play.call(4, { op: 'act', action: 'hurt', params: { points: 2 }, reason: '被狗咬' })
  assert.equal(play.call(4, { op: 'choose', choice: { absorb: ['力量'] } }).refused, '要么选满 2 项，要么一项都不选。')
  const absorbed = play.call(4, { op: 'choose', choice: { absorb: ['力量', '机敏'] } })
  assert.deepEqual(absorbed.changes.map(row => row.label + ' ' + row.from + '→' + row.to), ['属性·力量 2→1', '属性·机敏 1→0'])
  assert.match(play.call(4, { op: 'act', action: 'hurt', params: { points: 1 }, reason: 'r' }, 1).status, /awaiting/)
  assert.match(play.call(4, { op: 'choose', choice: { absorb: ['机敏'] } }).refused, /属性·机敏 is 0 and must stay within 0\.\.5/, 'a strict effect refuses to leave its range')
  play.call(4, { op: 'choose', choice: {} })
  play.call(4, { op: 'act', action: 'forget', params: { who: '管家' }, reason: '排除管家' })
  play.call(4, { op: 'act', action: 'close', params: { result: '破案' }, reason: '抓到了园丁' })
  const written = play.settle(4)
  assert.deepEqual(written.map(row => row.op + ' ' + row.path.replace('/stat_data', '') + ('value' in row ? '=' + row.value : '')),
    ['replace /角色/体力=2', 'replace /角色/属性/力量=1', 'replace /角色/属性/机敏=0', 'remove /线索/管家', 'replace /阶段=2', 'replace /案件/结局=破案', 'replace /终局=破案'])
  assert.deepEqual(readRulesState(rules, play.variables).clues, {}, 'MVU metadata in the entries is not an entry')
  // Status lists only what is available now and the values; the reply's rulings are bounded.
  const sheet = play.call(5, { op: 'status' })
  assert.deepEqual(sheet.actions.map(row => row.action), ['buy', 'forget', 'hurt'])
  assert.equal(sheet.values.终局, '破案')
})

test('entries with fields and a sum over entries (a management game: staff, products, revenue)', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'shop',
    tables: { tiers: { 新人: { skill: 3, pay: 10 }, 老手: { skill: 8, pay: 30 } } },
    state: {
      cash: { path: '/公司/现金', label: '现金' },
      staff: { path: '/员工', label: '员工', keys: '*', fields: { skill: { label: '能力', min: 0, max: 20 }, pay: { label: '季薪', min: 0 } } },
      goods: { path: '/产品', label: '产品', keys: '*', fields: { units: { label: '销量', min: 0 }, price: { label: '单价', min: 0 }, onSale: { label: '在售', initial: false } } }
    },
    actions: {
      hire: { label: '招人', params: { name: { label: '名字', text: { max: 8 } }, tier: { label: '档次', table: 'tiers' } },
        effects: [{ var: 'staff', key: 'name', field: 'skill', set: 'tier.skill' }, { var: 'staff', key: 'name', field: 'pay', set: 'tier.pay' }] },
      train: { label: '培训', params: { who: { label: '谁', keyOf: 'staff' } }, effects: [{ var: 'staff', key: 'who', field: 'skill', add: '15' }] },
      list: { label: '上架', params: { name: { label: '产品', text: { max: 8 } } },
        effects: [{ var: 'goods', key: 'name', field: 'units', set: '10' }, { var: 'goods', key: 'name', field: 'price', set: '3' }, { var: 'goods', key: 'name', field: 'onSale', set: 'true' }] },
      quarter: { label: '季度结算',
        let: [{ name: 'revenue', each: 'goods', sum: "goods[key]['units'] * goods[key]['price']", when: "goods[key]['onSale']" }, { name: 'wages', each: 'keys(staff)', sum: "staff[key]['pay']" }],
        effects: [{ var: 'cash', add: 'revenue - wages' }], text: '营收 {revenue}，工资 {wages}。' },
      fire: { label: '解雇', params: { who: { label: '谁', keyOf: 'staff' } }, effects: [{ var: 'staff', key: 'who', remove: true }] }
    } })
  assert.throws(() => compileRulesV2({ format: 'dsh-rules', version: 2, name: 'x', state: { s: { path: '/s', keys: '*', fields: { a: {} } } }, actions: { x: { label: 'x', effects: [{ var: 's', key: "'k'", set: '1' }] } } }), /actions\.x\.effects\.0\.field: s has fields: name one of a/)
  const state0 = readRulesState(rules, { 公司: { 现金: 100 }, 员工: { $meta: { extensible: true }, 老周: { 能力: 8, 季薪: 30 } } })
  assert.deepEqual(state0.staff, { 老周: { skill: 0, pay: 0 } }, 'fields are named by their ids; a field the entry lacks starts at its initial value')
  const play = game(rules)
  Object.assign(play.variables, { 公司: { 现金: 100 }, 员工: {}, 产品: {} })
  const hired = play.call(2, { op: 'act', action: 'hire', params: { name: '老周', tier: '老手' }, reason: 'r' })
  assert.deepEqual(hired.changes, [{ path: '/员工/老周', label: '员工·老周', to: { skill: 8, pay: 30 } }])
  play.call(2, { op: 'act', action: 'hire', params: { name: '小李', tier: '新人' }, reason: 'r' })
  assert.deepEqual(play.call(2, { op: 'act', action: 'train', params: { who: '老周' }, reason: 'r' }).changes[0], { path: '/员工/老周/skill', label: '员工·老周·能力', from: 8, to: 20 },
    'a field keeps its own range; a field of an entry already there is a change of that field alone')
  play.call(2, { op: 'act', action: 'list', params: { name: '青鸟' }, reason: 'r' })
  play.call(2, { op: 'act', action: 'list', params: { name: '红雀' }, reason: 'r' })
  assert.equal(play.call(2, { op: 'act', action: 'quarter', reason: 'r' }).text, '营收 60，工资 40。')
  play.call(2, { op: 'act', action: 'fire', params: { who: '小李' }, reason: 'r' })
  assert.deepEqual(play.settle(2).map(row => row.op + ' ' + row.path.replace('/stat_data', '') + ' ' + JSON.stringify(row.value)), [
    // the insert's value is the object the next operation writes into, so it reads as the variables end
    'insert /员工/老周 {"skill":20,"pay":30}', 'remove /员工/小李 undefined', 'replace /员工/老周/skill 20', 'insert /产品/青鸟 {"units":10,"price":3,"onSale":true}', 'insert /产品/红雀 {"units":10,"price":3,"onSale":true}', 'replace /公司/现金 120'])
  assert.equal(play.call(3, { op: 'act', action: 'quarter', reason: 'r' }).text, '营收 60，工资 30。', 'the next turn reads the entries from the variables')
})

test('a field written into an entry the save holds leaves the parts of the entry the rules do not name', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'growth',
    state: { pages: { path: '/能力', label: '能力页', keys: '*', changeLabel: '{key}已练习', fields: { 是否已练习: { label: '是否已练习', values: [false, true] } } } },
    actions: { practise: { label: '练习', params: { ability: { label: '能力', keyOf: 'pages' } }, effects: [{ var: 'pages', key: 'ability', field: '是否已练习', set: 'true' }] } } })
  const play = game(rules)
  Object.assign(play.variables, { 能力: { 近路: { 是否已练习: false, 为人所知: { 我看到的样子: 2 } } } })
  assert.deepEqual(play.call(2, { op: 'act', action: 'practise', params: { ability: '近路' }, reason: 'r' }).changes, [{ path: '/能力/近路/是否已练习', label: '近路已练习', from: false, to: true }])
  assert.deepEqual(play.settle(2).map(row => row.op + ' ' + row.path.replace('/stat_data', '') + ' ' + JSON.stringify(row.value)), ['replace /能力/近路/是否已练习 true'])
  assert.deepEqual(play.variables.能力.近路, { 是否已练习: true, 为人所知: { 我看到的样子: 2 } }, 'the answer counts the rules do not name stay')
  assert.equal(play.call(3, { op: 'act', action: 'practise', params: { ability: '近路' }, reason: 'r' }).changes.length, 0, 'writing the value it already holds changes nothing')
})

test('an entry name of only digits is refused: MVU would insert it as an index', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'log',
    state: { reports: { path: '/任务报告', label: '任务报告', keys: '*', fields: { 名称: { initial: '' } } } },
    actions: { file: { label: '归档', params: { no: { label: '编号', text: { max: 10 } } }, effects: [{ var: 'reports', key: 'no', field: '名称', set: "'永恒之泉'" }] } } })
  const play = game(rules)
  Object.assign(play.variables, { 任务报告: {} })
  assert.match(JSON.stringify(play.call(2, { op: 'act', action: 'file', params: { no: '003' }, reason: 'r' })), /only digits is read as an index; put a word in it, e\.g\. \\"任务003/)
  assert.deepEqual(play.call(2, { op: 'act', action: 'file', params: { no: '任务003' }, reason: 'r' }).changes.map(row => row.path), ['/任务报告/任务003'])
})

test('a free text parameter writes a passage into a variable: lines and any punctuation, up to its max, never an entry name', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'file',
    state: { file: { path: '/任务/档案', label: '档案', initial: '' } },
    actions: { write: { label: '写档案', params: { body: { label: '全文', text: { max: 600, free: true } } }, effects: [{ var: 'file', set: 'body' }] } } })
  assert.throws(() => compileRulesV2({ format: 'dsh-rules', version: 2, name: 'x', state: {}, actions: { x: { label: 'x', params: { t: { text: { max: 201 } } } } } }), /text\.max: must be a whole number from 1 to 200/)
  assert.throws(() => compileRulesV2({ format: 'dsh-rules', version: 2, name: 'x', state: {}, actions: { x: { label: 'x', params: { t: { text: { max: 2001, free: true } } } } } }), /from 1 to 2000/)
  const play = game(rules)
  Object.assign(play.variables, { 任务: { 档案: '' } })
  const body = '类型：钟表｜焦点：恐惧 · 迟到\n领域：3/4 号站台 ~ 地下通道'
  assert.deepEqual(play.call(2, { op: 'act', action: 'write', params: { body }, reason: 'r' }).changes, [{ path: '/任务/档案', label: '档案', from: '', to: body }])
  assert.match(play.call(2, { op: 'act', action: 'write', params: { body: 'x'.repeat(601) }, reason: 'r' }).refused, /must be a text of at most 600 characters/)
})

// A parameter's when may read a parameter the card writes after it (a published card's keys came back sorted: closest
// before item): the parameters are read in the order their formulas need them, whatever order the card writes.
test('a parameter reads another written after it: the parameters are read in the order they need each other', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'enrol',
    state: { bonds: { path: '/特工/关系', label: '关系', keys: '*', min: 0, max: 9 }, notes: { path: '/特工/自评', label: '自评', initial: '' } },
    actions: { enrol: { label: '登记档案',
      params: {
        closest: { label: '最亲近的人', when: "item == 'bonds'", text: { max: 20 } },
        item: { label: '登记哪一项', options: { bonds: '关系', assessment: '自我评估' } },
        picks: { label: '自我评估', when: "item == 'assessment'", text: { max: 20 } },
        second: { label: '第二亲近', when: "item == 'bonds'", text: { max: 20 } }
      },
      effects: [{ var: 'bonds', key: 'closest', set: '6', when: "item == 'bonds'" }, { var: 'bonds', key: 'second', set: '3', when: "item == 'bonds'" },
        { var: 'notes', set: 'picks', when: "item == 'assessment'" }] } } })
  assert.deepEqual(rules.actions.enrol.params.map(row => row.id), ['closest', 'item', 'picks', 'second'], 'the card\'s own order is kept for what the model is told')
  const play = game(rules)
  Object.assign(play.variables, { 特工: { 关系: { $meta: { extensible: true } }, 自评: '' } })
  assert.deepEqual(play.call(2, { op: 'act', action: 'enrol', params: { item: 'bonds', closest: '阿岚', second: '周野' }, reason: 'r' }).changes.map(row => [row.path, row.to]),
    [['/特工/关系/阿岚', 6], ['/特工/关系/周野', 3]])
  assert.deepEqual(play.call(2, { op: 'act', action: 'enrol', params: { item: 'assessment', picks: '冷静' }, reason: 'r' }).changes.map(row => row.to), ['冷静'])
  // A parameter named by its label is told the names to write, so the model fixes the key, not the value.
  assert.match(play.call(2, { op: 'act', action: 'enrol', params: { 登记哪一项: 'bonds' }, reason: 'r' }).refused,
    /takes no parameter 登记哪一项; its parameters, written by the name before the brackets: closest \(最亲近的人\), item \(登记哪一项\)[\s\S]*e\.g\. params: \{"closest"/)
})

test('parameters reading each other in a circle, a name read before it is worked out, or an unknown name are refused when the card is checked', () => {
  const card = params => ({ format: 'dsh-rules', version: 2, name: 'x', state: {}, actions: { pick: { label: '选', params, dice: { d: { count: 1, sides: 6 } } } } })
  assert.throws(() => compileRulesV2(card({ a: { when: 'b', type: 'boolean' }, b: { when: 'c', type: 'boolean' }, c: { when: 'a', type: 'boolean' } })),
    /actions\.pick\.params\.a: parameters read each other in a circle: a → b → c → a; one of them must not read the next/)
  assert.throws(() => compileRulesV2(card({ a: { when: 'a', type: 'boolean' } })), /actions\.pick\.params\.a: parameters read each other in a circle: a → a/)
  assert.throws(() => compileRulesV2(card({ a: { when: 'd', type: 'boolean' } })), /actions\.pick\.params\.a: reads d, which this action works out only after its parameters/)
  assert.throws(() => compileRulesV2(card({ a: { when: 'itme', type: 'boolean' } })), /actions\.pick\.params\.a: reads unknown name itme/)
})

// Dice expressions: NdS terms joined by the formula language; the name reads as the value and the record keeps each die
// with its sides, the expression and its total.
test('a dice expression rolls dice of different sides with a modifier, and its name reads as the total', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'expr',
    tables: { weapons: { 长剑: { n: 1, sides: 8 } } }, state: { bonus: { path: '/加值', initial: 3 } },
    actions: {
      mixed: { label: 'mixed', dice: { r: { roll: '1d6 + 4d100 + 3' } }, text: '{r}' },
      plain: { label: 'plain', dice: { r: { roll: '2d6+bonus', mark: [6] } }, text: '{r}' },
      weapon: { label: 'weapon', params: { w: { table: 'weapons' } }, dice: { hit: { roll: 'd20' }, dmg: { roll: '(w.n)d(w.sides) + bonus' } }, text: '{hit} {dmg}' } } })
  const mixed = runRulesCall(rules, [], { op: 'act', action: 'mixed', reason: 'r' }, 7, { turn: 1 })
  assert.equal(mixed.dice.r.length, 5)
  assert.deepEqual(mixed.faces.r.sides, [6, 100, 100, 100, 100], 'dice of different sides keep each die\'s sides')
  assert.equal(mixed.faces.r.roll, '1d6 + 4d100 + 3')
  assert.equal(mixed.faces.r.total, mixed.dice.r.reduce((a, b) => a + b, 0) + 3)
  assert.equal(mixed.text, String(mixed.faces.r.total))
  const plain = runRulesCall(rules, [], { op: 'act', action: 'plain', reason: 'r' }, 7, { turn: 1 })
  assert.deepEqual([plain.faces.r.sides, plain.faces.r.mark, plain.faces.r.total], [6, [6], plain.dice.r[0] + plain.dice.r[1] + 3])
  const weapon = runRulesCall(rules, [], { op: 'act', action: 'weapon', params: { w: '长剑' }, reason: 'r' }, 7, { turn: 1 })
  assert.deepEqual([weapon.faces.hit.sides, weapon.faces.dmg.sides, weapon.faces.dmg.roll, weapon.text], [20, 8, '1d8 + 3', weapon.dice.hit[0] + ' ' + (weapon.dice.dmg[0] + 3)], 'the expression is shown resolved')
  const best = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'adv', actions: { x: { label: 'x', dice: { r: { roll: 'max(1d20, 1d20) - 1' } } } } })
  assert.equal(runRulesCall(best, [], { op: 'act', action: 'x', reason: 'r' }, 7, { turn: 1 }).faces.r.roll, 'max(1d20, 1d20) - 1', 'anything but a sum stays as written')
  const bad = (dice, pattern) => assert.throws(() => compileRulesV2({ format: 'dsh-rules', version: 2, name: 'x', actions: { x: { label: 'x', dice } } }), pattern)
  bad({ r: { roll: '3 + 4' } }, /actions\.x\.dice\.r\.roll: has no dice/)
  bad({ r: { roll: '1d6 + cash' } }, /reads unknown name cash/)
  bad({ r: { roll: '1d6', count: 1, sides: 6 } }, /give either roll or count and sides/)
})

// Choices in a sequence: a step among them reads the choices before it; a choice that reads one still open is asked
// next time; the manager reports a condition (by gm) himself, with the player's answer.
const SPONSORED = { format: 'dsh-rules', version: 2, name: 'sponsor', state: { gift: { path: '/奖', label: '奖' } },
  tables: { tribute: { 1: { text: '提到蓝色' }, 2: { text: '提到背叛' } } },
  actions: { roll: { label: '掷骰', params: { extra: { type: 'boolean', default: true } },
    dice: { d: { count: 3, sides: 2, mark: [2] }, s: { count: "extra ? 1 : 0", sides: 4, mark: [2] } },
    let: [['raw', 'count(d, 2)'], ['s2', 'count(s, 2)'], ['due', 'len(s) == 1 and s[0] != 2']],
    choices: [
      { id: 'use', label: '额外骰的 2', when: 's2 > 0', options: { add: '计入', sub: '扣除', skip: '忽略' }, default: 'skip' },
      ['n', "raw + (use == 'add' ? s2 : use == 'sub' ? -s2 : 0)"],
      ['top', 'n == 2'],
      { id: 'bonus', label: '奖励', when: 'top', int: { min: 0, max: 2, default: 0 } },
      { id: 'paid', label: '进贡了吗', by: 'gm', when: 'due', hint: "{tribute[s[0] == 1 ? 1 : 2]['text']}", type: 'boolean', default: true }],
    outcomes: [{ id: 'top', label: '顶', when: 'top and (not due or paid)' }, { id: 'ok', label: '成', when: 'n >= 1 and (not due or paid)' }, { id: 'no', label: '败' }],
    effects: [{ var: 'gift', add: 'bonus' }],
    report: [{ id: 'raw', label: '原始', value: 'raw' }, { id: 'n', label: '计数', value: 'n' }] } } }

test('secret for the player only: a report line, a derived value, and the panel, receipts and pages of the card', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'quiet',
    state: { trust: { path: '/信任', label: '信任', min: 0 }, notice: { path: '/幕后/察觉', label: '察觉', min: 0, secret: true } },
    derived: { stage: { path: '/幕后/阶段', label: '阶段', value: 'notice >= 2 ? 1 : 0', secret: true } },
    actions: { push: { label: '推回捷径', effects: [{ var: 'trust', add: '1' }, { var: 'notice', add: '1' }],
      report: [{ id: 'trust', label: '信任', value: 'trust + 1' }, { id: 'next', label: '下一季的捷径', value: "'流片'", secret: true }] } } }
  const play = game(compileRulesV2(source))
  Object.assign(play.variables, { 信任: 0, 幕后: { 察觉: 1, 阶段: 0 } })
  const record = play.call(2, { op: 'act', action: 'push', reason: 'r' })
  assert.deepEqual(record.report, { trust: { label: '信任', value: 1 }, next: { label: '下一季的捷径', value: '流片', secret: true } })
  // secret: true tells the player a change, not its value (masked); the record still has it for the model.
  assert.deepEqual(record.changes.filter(row => row.masked).map(row => [row.label, row.from, row.to, row.secret]), [['察觉', 1, 2, undefined], ['阶段', 0, 1, undefined]])
  // The variable panel, receipts and the card's pages mask them; the card's own rule for a path (here a reveal) wins.
  const card = { extensions: { 'dsh.rules': source } }
  assert.deepEqual(Object.keys(withModHidden(null, card)), ['/幕后/察觉', '/幕后/阶段'])
  const own = { '/幕后/阶段': { mode: 'masked', trend: false, placeholder: '？？？', largeDelta: 10, revealWhen: { path: '/幕后/看见', equals: true } } }
  assert.deepEqual(withModHidden(own, card)['/幕后/阶段'], own['/幕后/阶段'])
  assert.equal(withModHidden(own, { extensions: {} }), own)
  // secret: "unlisted" keeps the name from the player too; anything else is a card error.
  const unlisted = { ...source, state: { ...source.state, notice: { ...source.state.notice, secret: 'unlisted' } } }
  assert.equal(compileRulesV2(unlisted).state.notice.secret, 'unlisted')
  assert.deepEqual(Object.entries(withModHidden(null, { extensions: { 'dsh.rules': unlisted } })).map(([path, rule]) => [path, rule.mode]),
    [['/幕后/察觉', 'unlisted'], ['/幕后/阶段', 'masked']])
  assert.throws(() => compileRulesV2({ ...source, derived: { stage: { ...source.derived.stage, secret: 'yes' } } }), /derived\.stage\.secret: must be true or "unlisted"/)
})

// What the stage is told (the check design's block A): how a group is read and which dice made the number, the main line
// and its target, the outcome's tone, the tags over the dice, a die's look and turn, a hidden roll, and previews for
// options and for a wide range. None of it changes a sum; a card that writes none of it gets the records it got before.
const D20 = { format: 'dsh-rules', version: 2, name: 'd20', state: { hero: { path: '/英雄点', label: '英雄点', min: 0, initial: 2 } },
  actions: { check: { label: '潜行', by: 'player', tags: ['难度 {dc}', "{adv == 'adv' ? '优势' : adv == 'dis' ? '劣势' : ''}"], hidden: 'secret',
    params: { dc: { int: { min: 5, max: 30 } }, mod: { int: { min: -5, max: 10, default: 0 } }, adv: { options: { none: '无', adv: '优势', dis: '劣势' }, default: 'none' }, secret: { type: 'boolean', default: false } },
    dice: { d: { count: "adv == 'none' ? 1 : 2", sides: 20, read: "highest", mark: [20, 1], look: 'main', order: 1 } },
    let: [['nat', 'read(d)'], ['total', 'read(d) + mod']],
    outcomes: [{ id: 'crit', label: '大成功', when: 'nat == 20', tone: 'great' }, { id: 'hit', label: '成功', when: 'total >= dc', tone: 'good' },
      { id: 'fumble', label: '大失败', when: 'nat == 1', tone: 'terrible' }, { id: 'miss', label: '失败', tone: 'bad' }],
    report: [{ id: 'total', label: '总值', value: 'total', main: true, target: { label: '难度', value: 'dc', need: '>=' } }] } } }

test('a group read as its highest die: read(d), each die kept or dropped, the main line and its target, the tone and the tags', () => {
  const rules = compileRulesV2(D20)
  const seed = (() => { for (let s = 1; s < 5000; s++) { const draw = seededDraw(s), a = draw(20), b = draw(20); if (a !== b && a < 20 && b < 20 && a > 1 && b > 1) return s } })()
  const draw = seededDraw(seed), faces = [draw(20), draw(20)], best = Math.max(...faces)
  const record = runRulesCall(rules, [], { op: 'act', action: 'check', params: { dc: 15, mod: 5, adv: 'adv' }, reason: 'r' }, seed, { turn: 1 })
  assert.deepEqual(record.tags, ['难度 15', '优势'])
  assert.equal(record.hidden, undefined)
  assert.deepEqual(record.faces.d, { sides: 20, mark: [20, 1], look: 'main', order: 1, read: 'highest', value: best, flags: faces.map(face => face === best ? 'kept' : 'dropped') })
  assert.deepEqual(record.report.total, { label: '总值', value: best + 5, main: true, target: { label: '难度', value: 15, need: '>=' } })
  assert.deepEqual(record.outcome, best + 5 >= 15 ? { id: 'hit', label: '成功', tone: 'good' } : { id: 'miss', label: '失败', tone: 'bad' })
  const lone = runRulesCall(rules, [], { op: 'act', action: 'check', params: { dc: 15, secret: true }, reason: 'r' }, seed, { turn: 1 })
  assert.deepEqual([lone.tags, lone.hidden, lone.faces.d.flags], [['难度 15'], true, ['kept']], 'an empty tag is left out; a hidden roll says so')
  const bad = (patch, pattern) => assert.throws(() => compileRulesV2({ ...D20, actions: { check: { ...D20.actions.check, ...patch } } }), pattern)
  bad({ dice: { d: { count: 1, sides: 20, read: 'best' } } }, /actions\.check\.dice\.d\.read: is sum, highest, lowest/)
  bad({ dice: { d: { roll: '1d20', read: 'sum' } } }, /a dice expression reads as its value/)
  bad({ dice: { d: { count: 1, sides: 20, read: 'sum', adjusted: '1' } } }, /adjusted: belongs to a group read as a count/)
  bad({ dice: { d: { count: 1, sides: 20, look: 'a b' } } }, /look: must be a short name/)
  bad({ dice: { d: { count: 1, sides: 20, order: 0 } } }, /order: must be a whole number from 1 to 9/)
  bad({ dice: { d: { count: 1, sides: 20 } } }, /read\(\) takes the name of one of this action's dice groups that has read/)
  bad({ outcomes: [{ id: 'x', label: 'x', tone: 'nice' }] }, /outcomes\.0\.tone: must be one of great, good, mixed, bad, terrible/)
  bad({ report: [{ id: 'a', label: 'a', value: '1', target: { label: 't', value: '1', need: '>=' } }] }, /report\.0\.target: belongs to the main line/)
  bad({ report: [{ id: 'a', label: 'a', value: '1', main: true }, { id: 'b', label: 'b', value: '1', main: true }] }, /only one line is the main one/)
  bad({ report: [{ id: 'a', label: 'a', value: '1', main: true, target: { label: 't', value: '1', need: '=>' } }] }, /target\.need: must be one of/)
})

test('a count read: the dice that count, a count against a formula, and the dice the player\'s choice turned', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'pool', state: { qa: { path: '/素质保证', label: '素质保证', min: 0, initial: 3 } },
    actions: {
      roll: { label: '掷骰', dice: { d: { count: 6, sides: 4, mark: [3], read: { count: [3] }, adjusted: 'threes' } },
        let: [['raw', 'read(d)']],
        choices: [{ id: 'threes', label: '调整后 3 的个数', int: { min: 'max(0, raw - qa)', max: 'min(6, raw + qa)', default: 'raw' } }],
        then: [['spent', 'abs(threes - raw)']],
        outcomes: [{ id: 'ok', label: '成功', when: 'threes >= 1', tone: 'good' }, { id: 'no', label: '失败', tone: 'bad' }],
        effects: [{ var: 'qa', add: '-spent', strict: true }],
        report: [{ id: 'threes', label: '3 的个数', value: 'threes', main: true }] },
      many: { label: '数成功', params: { tn: { int: { min: 2, max: 10 } } }, dice: { d: { count: 5, sides: 10, read: { count: '>= tn' } } }, let: [['hits', 'read(d)']], text: '{hits}' } } })
  const seed = (() => { for (let s = 1; s < 5000; s++) { const draw = seededDraw(s), d = Array.from({ length: 6 }, () => draw(4)); if (d.filter(f => f === 3).length === 2) return s } })()
  const draw = seededDraw(seed), d = Array.from({ length: 6 }, () => draw(4))
  const play = game(rules)
  const waiting = play.call(2, { op: 'act', action: 'roll', reason: 'r' }, seed)
  assert.deepEqual([waiting.faces.d.value, waiting.faces.d.flags, waiting.faces.d.after], [2, d.map(f => f === 3 ? 'kept' : 'dropped'), undefined])
  assert.deepEqual(waiting.decided, undefined, 'nothing is fixed before the choice')
  assert.deepEqual(waiting.report, { threes: { label: '3 的个数', main: true, pending: true } }, 'the main line waits for the choice by its label')
  assert.deepEqual(waiting.choices[0].preview.map(row => row.main), [0, 1, 2, 3, 4, 5], 'each value says what the main line would be')
  // Two 3s turned into four: the first two dropped dice turn to 3.
  const done = play.call(2, { op: 'choose', choice: { threes: 4 } })
  const turned = d.map((f, i) => f !== 3 && d.slice(0, i).filter(x => x !== 3).length < 2)
  assert.deepEqual(done.faces.d.flags, d.map((f, i) => turned[i] ? 'changed' : f === 3 ? 'kept' : 'dropped'))
  assert.deepEqual(done.faces.d.after, d.map((f, i) => turned[i] ? 3 : f))
  assert.deepEqual(done.dice.d, d, 'the dice stay as rolled; the record replays from its seed')
  assert.deepEqual([done.outcome.tone, done.report.threes.main, done.changes[0].to], ['good', true, 1])
  // Down to one: the last 3 turns to the lowest face that does not count.
  play.call(3, { op: 'act', action: 'roll', reason: 'r' }, seed)
  const down = play.call(3, { op: 'choose', choice: { threes: 1 } })
  const last = d.lastIndexOf(3)
  assert.deepEqual([down.faces.d.flags[last], down.faces.d.after[last]], ['changed', 1])
  const kept = play.call(4, { op: 'act', action: 'roll', reason: 'r' }, seed)
  assert.deepEqual([kept.status, kept.faces.d.after], ['settled', undefined], 'with no assurance left nothing is asked and no die turns')
  const many = runRulesCall(rules, [], { op: 'act', action: 'many', params: { tn: 6 }, reason: 'r' }, 9, { turn: 1 })
  assert.equal(Number(many.text), many.dice.d.filter(f => f >= 6).length)
  assert.deepEqual(many.faces.d.flags, many.dice.d.map(f => f >= 6 ? 'kept' : 'dropped'))
})

test('dice the rules strike out: two 3s count two, Burnout strikes one, and the main number tells each step', () => {
  // As Triangle Agency: Burnout (one for a quality at 0 assurance, plus any the action adds) strikes a 3 a point,
  // then assurance turns dice; the record names the struck die and the main line adds up from the dice as read.
  const source = (qa, patch = {}) => ({ format: 'dsh-rules', version: 2, name: 'pool', state: { qa: { path: '/素质保证', label: '素质保证', min: 0, initial: qa } },
    actions: {
      roll: { label: '掷骰', params: { moreBurn: { int: { min: 0, max: 9, default: 0 } } },
        dice: { d: { count: 6, sides: 4, mark: [3], read: { count: [3] }, cancel: [{ label: '倦怠', count: 'struck' }], adjusted: 'raw - struck + added - removed' } },
        let: [['raw', 'read(d)'], ['burn', '(qa == 0 ? 1 : 0) + moreBurn'], ['b3', 'max(0, raw - burn)'], ['struck', 'raw - b3']],
        choices: [{ id: 'threes', label: '调整后 3 的个数', int: { min: 'max(0, b3 - qa)', max: 'b3 + min(qa, 6 - raw)', default: 'b3' } }],
        then: [['added', 'max(0, threes - b3)'], ['removed', 'max(0, b3 - threes)']],
        outcomes: [{ id: 'ok', label: '成功', when: 'threes >= 1', tone: 'good' }, { id: 'no', label: '失败', tone: 'bad' }],
        effects: [{ var: 'qa', add: '-(added + removed)', strict: true }],
        report: [{ id: 'threes', label: '3 的个数', value: 'threes', main: true,
          steps: [{ label: '掷出', value: 'raw' }, { label: '倦怠', value: '-struck' }, { label: '素质保证', value: 'added' }, { label: '素质保证', value: '-removed' }] }], ...patch } } })
  const roll = (qa, args = {}, patch) => game(compileRulesV2(source(qa, patch))).call(2, { op: 'act', action: 'roll', reason: 'r', ...args }, seed)
  const seed = (() => { for (let s = 1; s < 5000; s++) { const draw = seededDraw(s), d = Array.from({ length: 6 }, () => draw(4)); if (d.filter(f => f === 3).length === 2) return s } })()
  const draw = seededDraw(seed), d = Array.from({ length: 6 }, () => draw(4)), first = d.indexOf(3), second = d.lastIndexOf(3)
  const kept = d.map(f => f === 3 ? 'kept' : 'dropped')

  // No Burnout (assurance 1): both 3s count, nothing is struck and the main line needs no steps.
  const plainGame = game(compileRulesV2(source(1)))
  plainGame.call(2, { op: 'act', action: 'roll', reason: 'r' }, seed)
  const clean = plainGame.call(2, { op: 'choose', choice: {} })
  assert.deepEqual([clean.report.threes, clean.faces.d.flags, clean.faces.d.cancel], [{ label: '3 的个数', value: 2, main: true }, kept, undefined], 'two 3s count two')

  // The live case: assurance 0, so one Burnout; nothing to choose, it settles at once with one 3.
  const burnt = roll(0)
  assert.equal(burnt.status, 'settled')
  assert.deepEqual(burnt.faces.d.value, 2, 'the group as read keeps both 3s')
  assert.deepEqual(burnt.faces.d.flags, kept.map((flag, i) => i === first ? 'cancelled' : flag), 'the first 3 is the one struck')
  assert.deepEqual(burnt.faces.d.cancel, [{ label: '倦怠', count: 1 }])
  assert.equal(burnt.faces.d.after, undefined, 'a struck die keeps its face: no die turned')
  assert.deepEqual(burnt.report.threes, { label: '3 的个数', value: 1, main: true, steps: [{ label: '掷出', value: 2 }, { label: '倦怠', value: -1 }] })

  // Burnout and assurance together: an awaiting record already shows the struck die; spending 1 assurance turns a die.
  const both = game(compileRulesV2(source(1)))
  const asking = both.call(2, { op: 'act', action: 'roll', params: { moreBurn: 1 }, reason: 'r' }, seed)
  assert.equal(asking.status, 'awaiting')
  assert.deepEqual([asking.faces.d.flags[first], asking.faces.d.cancel], ['cancelled', [{ label: '倦怠', count: 1 }]], 'Burnout is known before the choice')
  const spent = both.call(2, { op: 'choose', choice: { threes: 2 } })
  assert.deepEqual(spent.report.threes.steps, [{ label: '掷出', value: 2 }, { label: '倦怠', value: -1 }, { label: '素质保证', value: 1 }])
  assert.equal(spent.report.threes.value, 2)
  assert.deepEqual([spent.faces.d.flags[first], spent.faces.d.flags[second]], ['cancelled', 'kept'])
  assert.equal(spent.faces.d.flags.filter(flag => flag === 'changed').length, 1, 'the assurance turns one die that did not count, not the struck one')

  assert.match(roll(0, {}, { report: [{ id: 'threes', label: '3 的个数', value: 'threes', main: true, steps: [{ label: '掷出', value: 'raw' }, { label: '倦怠', value: '-burn - 1' }] }] }).refused,
    /report threes: its steps add up to 0, not its value 1/, 'steps that do not add up are the card\'s error')
  assert.throws(() => compileRulesV2(source(0, { report: [{ id: 'a', label: 'a', value: '1', steps: [{ label: 'x', value: '1', when: 'true' }, { label: 'y', value: '0' }] }] })), /steps\.0\.when: the first step is where the number starts/)
  assert.throws(() => compileRulesV2(source(0, { dice: { d: { count: 6, sides: 4, read: 'sum', cancel: [{ label: 'x', count: '1' }] } } })), /cancel: belongs to a group read as a count/)
})

// changeLabel: the name a change goes by on the player's card and in the record, {key} the entry's name.
test('a variable may name its changes for the player (changeLabel, {key} the entry)', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'track', sets: { tracks: ['职能', '现实'] },
    state: { marked: { path: '/成长/已标', label: '已标', changeLabel: '{key}条已标', keys: 'tracks', min: 0 }, time: { path: '/成长/时间', label: '时间', changeLabel: '可用时间', min: 0, initial: 2 } },
    actions: { spend: { label: '花时间', params: { track: { label: '条', set: 'tracks' } }, effects: [{ var: 'time', add: '-1' }, { var: 'marked', key: 'track', add: '1' }] } } }
  const rules = compileRulesV2(source)
  const play = game(rules)
  assert.deepEqual(play.call(2, { op: 'act', action: 'spend', params: { track: '职能' }, reason: 'r' }).changes.map(row => row.label), ['可用时间', '职能条已标'])
  assert.throws(() => compileRulesV2({ ...source, state: { n: { path: '/n', label: 'n', changeLabel: '{key}条' } }, actions: {} }), /changeLabel: \{key\} needs a variable with entries/)
})

test('an effect may name its change over the variable (changeLabel): the same variable spent and restored reads differently', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'qa', sets: { qs: ['专注', '专业'] },
    state: { qa: { path: '/资质保证', label: '资质保证', changeLabel: '{key}资质保证', keys: 'qs', min: 0, initial: 1 }, cap: { path: '/资质上限', label: '资质上限', keys: 'qs', min: 0, initial: 3 }, n: { path: '/n', label: 'n', initial: 0 } },
    actions: { spend: { label: '花', params: { q: { label: '项', set: 'qs' } }, effects: [{ var: 'qa', key: 'q', add: '-1' }] },
      restore: { label: '恢复', effects: [{ var: 'qa', each: 'qs', set: 'cap[key]', changeLabel: '恢复{key}资质保证' }] } } }
  const play = game(compileRulesV2(source))
  assert.deepEqual(play.call(2, { op: 'act', action: 'spend', params: { q: '专注' }, reason: 'r' }).changes.map(row => row.label), ['专注资质保证'])
  assert.deepEqual(play.call(3, { op: 'act', action: 'restore', reason: 'r' }).changes.map(row => row.label), ['恢复专注资质保证', '恢复专业资质保证'])
  assert.throws(() => compileRulesV2({ ...source, actions: { x: { label: 'x', effects: [{ var: 'n', set: '1', changeLabel: '{key}' }] } } }), /changeLabel/)
})
test('an answer waiting under rules the card has since changed: the moot choice says an empty one settles it as the rules now stand', () => {
  const source = choice => ({ format: 'dsh-rules', version: 2, name: 'perk', sets: { qs: ['专注', '专业'] },
    state: { cap: { path: '/资质上限', label: '资质上限', keys: 'qs', min: 0 }, done: { path: '/结算', label: '结算', values: [0, 1] } },
    actions: { settle: { label: '结算', ...(choice ? { choices: [{ id: 'raise', label: '哪项', set: 'qs' }] } : {}),
      effects: [{ var: 'done', set: '1' }, ...(choice ? [{ var: 'cap', key: 'raise', add: '1' }] : [])] } } })
  const asked = runRulesCall(compileRulesV2(source(true)), [], { op: 'act', action: 'settle', reason: 'r' }, 1, { turn: 2 })
  assert.equal(asked.status, 'awaiting')
  const now = compileRulesV2(source(false))
  assert.throws(() => runRulesCall(now, [asked], { op: 'choose', choice: { raise: '专业' } }, 1, { turn: 3 }), /no open choice: op=choose with an empty choice settles it/)
  const settled = runRulesCall(now, [asked], { op: 'choose', choice: {} }, 1, { turn: 3 })
  assert.equal(settled.status, 'settled')
  assert.deepEqual(settled.changes.map(row => row.label), ['结算'])
})

// How much of a variable the player is told, in the writing upstream's engine also reads: internal: true (the rules' own
// bookkeeping: its changes are not told, change rows internal), secret true (told that it changed, not to what: masked) or
// secret "unlisted" (kept everywhere: secret). secret "quiet" is not upstream's: a card with it does not open there.
test('a variable says how much the player is told: internal, secret true or unlisted', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'week',
    state: { phase: { path: '/阶段', label: '阶段', internal: true, initial: 3 }, commend: { path: '/嘉奖', label: '嘉奖', initial: 0 },
      heat: { path: '/幕后/热度', label: '热度', secret: true, initial: 0 }, line: { path: '/幕后/结局线', label: '结局线', secret: 'unlisted', initial: 0 } },
    derived: { end: { path: '/终局', label: '终局', internal: true, value: "phase == 2 ? '新周' : ''" } },
    actions: { week: { label: '新的一周', effects: [{ var: 'phase', set: '2' }, { var: 'heat', add: '1' }, { var: 'line', add: '1' }] }, award: { label: '嘉奖', effects: [{ var: 'commend', add: '1' }] } } }
  const play = game(compileRulesV2(source))
  const flags = row => [row.label, row.internal ? 'internal' : row.masked ? 'masked' : row.secret ? 'secret' : 'told']
  assert.deepEqual(play.call(2, { op: 'act', action: 'week', reason: 'r' }).changes.map(flags), [['阶段', 'internal'], ['热度', 'masked'], ['结局线', 'secret'], ['终局', 'internal']])
  assert.deepEqual(play.call(2, { op: 'act', action: 'award', reason: 'r' }).changes.map(flags), [['嘉奖', 'told']])
  // The panel masks true and hides unlisted; internal shows its value there.
  assert.deepEqual(Object.entries(withModHidden(null, { extensions: { 'dsh.rules': source } })).map(([path, rule]) => [path, rule.mode]), [['/幕后/热度', 'masked'], ['/幕后/结局线', 'unlisted']])
  assert.throws(() => compileRulesV2({ ...source, state: { phase: { path: '/阶段', secret: 'yes' } }, derived: {}, actions: {} }), /state\.phase\.secret: must be true or "unlisted"/)
  assert.throws(() => compileRulesV2({ ...source, state: { phase: { path: '/阶段', secret: 'quiet' } }, derived: {}, actions: {} }), /state\.phase\.secret: must be true or "unlisted"/)
  assert.throws(() => compileRulesV2({ ...source, state: { phase: { path: '/阶段', internal: 'yes' } }, derived: {}, actions: {} }), /state\.phase\.internal: must be true/)
  assert.throws(() => compileRulesV2({ ...source, state: { phase: { path: '/阶段', secret: true, internal: true } }, derived: {}, actions: {} }), /state\.phase\.internal: a secret variable is already kept/)
})
// perform: the record names the performance the skin draws (after the throw, for a ruling with dice); never with a card page or internal.
test('an action may name the performance the skin draws for it (perform)', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'report',
    state: { commend: { path: '/嘉奖', label: '嘉奖', initial: 0 } },
    actions: { settle: { label: '任务结算', perform: '任务报告', effects: [{ var: 'commend', add: '3' }] } } }
  const record = game(compileRulesV2(source)).call(2, { op: 'act', action: 'settle', reason: 'r' })
  assert.equal(record.perform, '任务报告')
  assert.deepEqual(record.changes.map(row => row.label), ['嘉奖'])
  assert.throws(() => compileRulesV2({ ...source, actions: { settle: { label: 's', perform: '' } } }), /actions\.settle\.perform: must name a performance/)
  assert.throws(() => compileRulesV2({ ...source, actions: { settle: { label: 's', perform: 'x', page: 'status' } } }), /keep one/)
  const live = compileRulesV2({ ...source, actions: { stream: { label: '直播', perform: '粉丝变化', dice: { d: { count: 1, sides: 100 } }, effects: [{ var: 'commend', add: '1' }] } } })
  assert.equal(game(live).call(2, { op: 'act', action: 'stream', reason: 'r' }).perform, '粉丝变化')
})

// An internal ruling: its record says so (the player's card tells none of its changes); never one with dice or a page.
test('an action may be internal (the whole ruling is bookkeeping); not with dice or a page', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'start',
    state: { qa: { path: '/资质', label: '资质', initial: 1 } },
    actions: { start: { label: '任务开始', internal: true, effects: [{ var: 'qa', set: '3' }] } } }
  const record = game(compileRulesV2(source)).call(2, { op: 'act', action: 'start', reason: 'r' })
  assert.equal(record.internal, true)
  assert.deepEqual(record.changes.map(row => row.label), ['资质'])
  assert.throws(() => compileRulesV2({ ...source, actions: { start: { label: 's', internal: 'yes' } } }), /actions\.start\.internal: must be true/)
  assert.throws(() => compileRulesV2({ ...source, actions: { start: { label: 's', internal: true, page: 'status' } } }), /drop internal or page/)
  assert.throws(() => compileRulesV2({ ...source, actions: { start: { label: 's', internal: true, dice: { d: { count: 1, sides: 6 } } } } }), /only a ruling without dice is internal/)
})

// page: the card's own page performs a ruling without dice on the stage; the record names it.
test('a ruling without dice may name the card page that performs it (page)', () => {
  const source = { format: 'dsh-rules', version: 2, name: 'track',
    state: { time: { path: '/成长/时间', label: '时间', min: 0, initial: 2 } },
    actions: { spend: { label: '花时间', page: 'status', effects: [{ var: 'time', add: '-1' }] } } }
  const record = game(compileRulesV2(source)).call(2, { op: 'act', action: 'spend', reason: 'r' })
  assert.equal(record.page, 'status')
  assert.deepEqual(record.changes.map(row => [row.path, row.from, row.to]), [['/成长/时间', 2, 1]])
  assert.throws(() => compileRulesV2({ ...source, actions: { spend: { label: 'x', page: 'Status!' } } }), /spend\.page: must be the id of one of the card's pages/)
  assert.throws(() => compileRulesV2({ ...source, actions: { spend: { label: 'x', page: 'status', dice: { d: { count: 1, sides: 6 } } } } }), /only a ruling without dice is performed by a page/)
})
// A boolean flag the ruling turns on (已练习) is told in no preview but is written when the ruling settles; a number is told.
test('a preview leaves out boolean flags but the ruling still writes them', () => {
  const rules = compileRulesV2({ format: 'dsh-rules', version: 2, name: 'flag',
    state: { commend: { path: '/嘉奖', label: '嘉奖', initial: 0 }, pages: { path: '/能力', label: '能力页', keys: '*', changeLabel: '{key}已练习', fields: { 是否已练习: { label: '是否已练习', values: [false, true] } } } },
    actions: { practise: { label: '练习', params: { ability: { label: '能力', keyOf: 'pages' } },
      choices: [{ id: 'n', label: '嘉奖数', int: { min: 1, max: 2, default: 1 } }],
      effects: [{ var: 'pages', key: 'ability', field: '是否已练习', set: 'true' }, { var: 'commend', add: 'n' }] } } })
  const play = game(rules)
  Object.assign(play.variables, { 嘉奖: 0, 能力: { 近路: { 是否已练习: false } } })
  const waiting = play.call(2, { op: 'act', action: 'practise', params: { ability: '近路' }, reason: 'r' })
  assert.deepEqual(waiting.choices[0].preview.map(row => [row.value, row.changes]), [[1, [{ label: '嘉奖', add: 1 }]], [2, [{ label: '嘉奖', add: 2 }]]])
  const settled = play.call(3, { op: 'choose', choice: { n: 1 } })
  assert.ok(settled.changes.some(row => row.path === '/能力/近路/是否已练习' && row.to === true), 'the flag is still a change of the ruling')
  assert.ok(play.settle(3).some(row => row.path.endsWith('/能力/近路/是否已练习') && row.value === true))
  assert.equal(play.variables.能力.近路.是否已练习, true)
})
// A follow-up choice (a result's show): its when alone reads a choice open in the same ask with a
// few values, so it is asked beside that choice, listed with follows {id, values}, previewed under the value it applies to,
// and moot (its answer ignored) when that choice is answered otherwise. The player's line names an option by its label.
const BONUS = { format: 'dsh-rules', version: 2, name: 'bonus', sets: { stats: ['力量', '机敏'] },
  state: { commend: { path: '/嘉奖', label: '嘉奖', initial: 0 }, attrs: { path: '/属性', label: '属性', keys: 'stats', initial: 0 } },
  actions: { roll: { label: '掷骰', dice: { d: { count: 1, sides: 2 } },
    choices: [
      { id: 'bonus', label: '奖励', options: { more: '全员协力：再加任意个', back: '稍后重议：恢复资质', star: { label: '此刻之星', hint: '获得 3 次嘉奖' } }, default: 'star' },
      { id: 'extra', label: '加几个', when: "bonus == 'more'", int: { min: 0, max: 99, default: 0 } },
      { id: 'refill', label: '恢复哪些', when: "bonus == 'back'", pick: { set: 'stats', min: 0, max: 2 } }],
    then: [['final', "3 + (bonus == 'more' ? extra : 0)"]],
    outcomes: [{ id: 'top', label: '三重升华', tone: 'great' }],
    effects: [{ var: 'commend', add: '3', when: "bonus == 'star'" }, { var: 'attrs', each: 'refill', add: '1', when: "bonus == 'back'" }],
    report: [{ id: 'n', label: '3 的个数', value: 'final', main: true }] } } }

test('a follow-up choice is asked beside the choice it follows and applies only to the values it follows', () => {
  const play = game(compileRulesV2(BONUS))
  Object.assign(play.variables, { 嘉奖: 0, 属性: { 力量: 0, 机敏: 0 } })
  const waiting = play.call(2, { op: 'act', action: 'roll', reason: 'r' })
  assert.deepEqual(waiting.choices.map(row => [row.id, row.follows]), [['bonus', undefined], ['extra', { id: 'bonus', values: ['more'] }], ['refill', { id: 'bonus', values: ['back'] }]])
  // Each previewed under its own bonus: extra adds no 嘉奖 (the default 此刻之星 does not apply to it).
  assert.deepEqual(waiting.choices[0].preview.map(row => [row.value, row.changes]), [['more', []], ['back', []], ['star', [{ label: '嘉奖', add: 3 }]]])
  assert.deepEqual(waiting.choices[1].preview.map(row => [row.value, row.main, row.changes]), [[0, 3, []]])
  // An option's hint (what it does) goes out with the choice, for the player's confirm.
  assert.deepEqual(waiting.choices[0].hints, { star: '获得 3 次嘉奖' })
  // 此刻之星 by its label, with the follow-ups the old line still carried: 嘉奖 +3 once, nothing else.
  const star = play.call(3, { op: 'choose', choice: { bonus: '此刻之星', extra: 0, refill: [] } })
  assert.deepEqual([star.status, star.choice, star.changes], ['settled', { bonus: 'star' }, [{ path: '/嘉奖', label: '嘉奖', from: 0, to: 3 }]])
  const more = game(compileRulesV2(BONUS))
  Object.assign(more.variables, { 嘉奖: 0, 属性: { 力量: 0, 机敏: 0 } })
  more.call(2, { op: 'act', action: 'roll', reason: 'r' })
  const added = more.call(3, { op: 'choose', choice: { bonus: 'more', extra: 2 } })
  assert.deepEqual([added.report.n.value, added.changes], [5, []])
})
// A party: each agent keeps assurances, commendations and a burnout counter of their own; chaos and the phase are shared.
const PARTY = {
  format: 'dsh-rules', version: 2, name: 'party',
  sets: { qualities: ['专注', '欺瞒'] },
  party: { path: '/特工表', label: '特工', player: '玩家', initial: { 姓名: '', 关系: { $meta: { extensible: true } } } },
  state: {
    phase: { path: '/阶段', label: '阶段', values: [0, 1] },
    chaos: { path: '/机构/混沌', label: '混沌', min: 0, secret: 'unlisted' },
    team: { path: '/小队', label: '小队', keys: '*', initial: false },
    qa: { path: '/资质保证', per: 'member', label: '资质保证', changeLabel: '{key}资质保证', keys: 'qualities', min: 0, max: 'qaMax[key]' },
    qaMax: { path: '/资质保证上限', per: 'member', label: '资质保证上限', keys: 'qualities', min: 0, max: 9 },
    commend: { path: '/嘉奖', per: 'member', label: '嘉奖' },
    fired: { path: '/任务/开过枪', per: 'member', label: '开过枪', min: 0, max: 1, secret: 'unlisted' },
    marked: { path: '/成长/已标', per: 'member', label: '已标', min: 0 }
  },
  read: { onboarded: { path: '/面谈完成', per: 'member' } },
  derived: { ending: { path: '/终局', label: '终局', value: "marked >= 3 ? '退休' : ''" } },
  actions: {
    enlist: { label: '入职', enlist: true, effects: [{ var: 'qaMax', key: "'欺瞒'", set: '3' }, { var: 'qa', key: "'欺瞒'", set: '3' }] },
    join: { label: '编入小队', effects: [{ var: 'team', key: 'who', set: 'true' }] },
    roll: { label: '掷骰', when: 'onboarded == true', params: { quality: { label: '资质', set: 'qualities' } }, dice: { d: { count: 6, sides: 4 } },
      choices: [{ id: 'spend', label: '花几点', int: { min: 0, max: 'qa[quality]', default: 0 } }],
      effects: [{ var: 'qa', key: 'quality', add: '-spend' }, { var: 'chaos', add: '6 - count(d, 3)' }], text: '{who} 掷了 {quality}。' },
    grow: { label: '标一格', effects: [{ var: 'marked', add: '1' }] },
    restore: { label: '恢复', effects: [{ var: 'qa', for: 'members', when: "who == '玩家' or get(team, who, false)", each: 'qualities', set: 'qaMax[key]' }] },
    chaos: { label: '异常体出手', effects: [{ var: 'chaos', add: '-1' }] }
  }
}

test('a party: each member keeps their own variables, a teammate acts by who and never waits for the player, enlisting inserts the member whole', () => {
  const rules = compileRulesV2(PARTY), play = game(rules)
  Object.assign(play.variables, { 阶段: 1, 机构: { 混沌: 0 }, 小队: {}, 终局: '',
    特工表: { $meta: { extensible: true }, 玩家: { 姓名: '我', 面谈完成: true, 资质保证: { 专注: 2, 欺瞒: 0 }, 资质保证上限: { 专注: 3, 欺瞒: 0 }, 嘉奖: 1, 成长: { 已标: 0 } } } })
  // status lists who for the member's actions, and the members' own values apart.
  const sheet = play.call(2, { op: 'status' })
  assert.deepEqual(sheet.actions.find(row => row.action === 'roll').params.who.oneOf, ['玩家'])
  assert.equal(sheet.actions.find(row => row.action === 'chaos').params?.who, undefined, 'a shared action takes no who')
  assert.deepEqual(sheet.values.特工.玩家.资质保证, { 专注: 2, 欺瞒: 0 })
  assert.match(play.call(2, { op: 'act', action: 'chaos', params: { who: '玩家' }, reason: 'r' }).refused, /give no who/)
  assert.match(play.call(2, { op: 'act', action: 'register', params: { who: '玩家' }, reason: 'r' }).refused, /no action "register"; available now: /, 'a guessed action is told what there is')
  assert.match(play.call(2, { op: 'act', action: 'roll', params: { who: '艾玛', quality: '欺瞒' }, reason: 'r' }).refused, /who must be one of the 特工: 玩家 \(艾玛 is not one yet\)/)
  // Enlisting: the member is inserted whole, as the action leaves it.
  const enlisted = play.call(2, { op: 'act', action: 'enlist', params: { who: '艾玛' }, reason: '艾玛入职' })
  assert.equal(enlisted.who, '艾玛')
  assert.deepEqual(enlisted.changes[0], { path: '/特工表/艾玛', label: '特工·艾玛',
    to: { 姓名: '', 关系: { $meta: { extensible: true } }, 资质保证: { 专注: 0, 欺瞒: 3 }, 资质保证上限: { 专注: 0, 欺瞒: 3 }, 嘉奖: 0, 任务: { 开过枪: 0 }, 成长: { 已标: 0 } } })
  assert.equal(enlisted.changes.length, 1, 'her own changes are folded into the insert')
  assert.match(play.call(2, { op: 'act', action: 'enlist', params: { who: '艾玛' }, reason: 'r' }).refused, /already one of the 特工/)
  assert.deepEqual(play.settle(2), [{ op: 'insert', path: '/stat_data/特工表/艾玛', value: enlisted.changes[0].to }])
  play.variables.特工表.艾玛.面谈完成 = true
  // A teammate's roll: her choice is made once the dice are seen. Given blind with the act it is refused with the fix, nothing rolled.
  assert.match(play.call(3, { op: 'act', action: 'roll', params: { who: '艾玛', quality: '欺瞒' }, choice: { spend: 2 }, reason: '艾玛撒谎' }).refused,
    /掷骰 rolls dice: 艾玛's choices are made after seeing them\. Submit this act without choice/)
  // Without it the record waits for the manager, not the player: its dice, what each value does, and a stop to choose now.
  const rolled = play.call(3, { op: 'act', action: 'roll', params: { who: '艾玛', quality: '欺瞒' }, reason: '艾玛撒谎' })
  assert.deepEqual([rolled.status, rolled.who, rolled.choices.map(row => row.id)], ['awaiting', '艾玛', ['spend']])
  assert.ok(rolled.choices[0].preview.length > 1, 'each value says what it does')
  assert.equal(rolled.stop, awaitingStopTeammate('艾玛'))
  assert.match(play.call(3, { op: 'act', action: 'chaos', reason: 'r' }).refused, /still waits for your choice for 艾玛: op=choose first/)
  // She spends her own assurance, chosen in the same reply.
  const hers = play.call(3, { op: 'choose', choice: { spend: 2 } })
  assert.equal(hers.status, 'settled')
  assert.equal(hers.who, '艾玛')
  assert.equal(hers.text, '艾玛 掷了 欺瞒。')
  assert.deepEqual(hers.changes.filter(row => !row.secret), [{ path: '/特工表/艾玛/资质保证/欺瞒', label: '艾玛·欺瞒资质保证', from: 3, to: 1 }])
  assert.ok(hers.changes.some(row => row.path === '/机构/混沌'), 'chaos is the party\'s')
  // With a teammate in the party, an action of one member names who: left out it is refused with the members and the fix.
  assert.match(play.call(3, { op: 'act', action: 'roll', params: { quality: '专注' }, reason: '我专注' }).refused,
    /there are 2 特工 now \(玩家, 艾玛\), so write who in params: 玩家 for the player's own, a teammate's name for theirs/)
  // The player's own roll still waits for the player, and carries no who.
  const mine = play.call(3, { op: 'act', action: 'roll', params: { who: '玩家', quality: '专注' }, reason: '我专注' })
  assert.equal(mine.status, 'awaiting'); assert.equal(mine.who, undefined)
  const chosen = play.call(3, { op: 'choose', choice: { spend: 1 } })
  assert.deepEqual(chosen.changes.filter(row => !row.secret), [{ path: '/特工表/玩家/资质保证/专注', label: '专注资质保证', from: 2, to: 1 }])
  // Within the turn the records fold per member: her next roll sees her 1 left.
  play.call(3, { op: 'act', action: 'roll', params: { who: '艾玛', quality: '欺瞒' }, reason: 'r' })
  assert.match(play.call(3, { op: 'choose', choice: { spend: 2 } }).refused, /花几点 \(spend\) must be a whole number from 0 to 1/)
  play.call(3, { op: 'choose', choice: { spend: 0 } })
  play.settle(3)
  assert.deepEqual([play.variables.特工表.艾玛.资质保证.欺瞒, play.variables.特工表.玩家.资质保证.专注], [1, 1])
  // for: restored for the player and the teammates on the team only.
  play.call(4, { op: 'act', action: 'join', params: { who: '艾玛' }, reason: '艾玛同行' })
  const restored = play.call(4, { op: 'act', action: 'restore', reason: '任务开始' })
  assert.deepEqual(restored.changes.map(row => [row.path, row.to]), [['/特工表/玩家/资质保证/专注', 3], ['/特工表/艾玛/资质保证/欺瞒', 3]])
  // The derived ending reads the player's own marks, whoever acts.
  for (let n = 0; n < 3; n++) play.call(4, { op: 'act', action: 'grow', params: { who: '艾玛' }, reason: 'r' })
  assert.equal(play.call(4, { op: 'status' }).values.终局, '')
  play.settle(4)
  assert.deepEqual([play.variables.特工表.艾玛.成长.已标, play.variables.终局], [3, ''])
  // The rules own each member's variables at every member's path; secret ones are hidden the same way.
  const card = { extensions: { 'dsh.rules': PARTY } }
  assert.ok(rulesPaths(card).includes('/stat_data/特工表/*/资质保证'))
  assert.equal(secretVariables(card)['/特工表/*/任务/开过枪'], 'unlisted')
})

// A team action: what it does, requires and tells for each member reads that member's own (its steps worked again for them).
const TEAM = {
  format: 'dsh-rules', version: 2, name: 'team',
  tables: { start: { 甲: { a1: true, a2: true } } },
  party: { path: '/特工', label: '特工', player: '玩家' },
  state: {
    team: { path: '/出勤', label: '出勤', keys: '*', initial: false },
    commend: { path: '/嘉奖', per: 'member', label: '嘉奖' },
    marked: { path: '/已标', per: 'member', label: '已标', min: 0 },
    time: { path: '/时间', per: 'member', label: '时间', min: 0 },
    pages: { path: '/能力', per: 'member', label: '能力', keys: '*', fields: { 练: { values: [false, true] } } }
  },
  read: { kind: { path: '/类型', per: 'member' } },
  actions: {
    enlist: { label: '入职', enlist: true, effects: [{ var: 'commend', set: '0' }] },
    join: { label: '编入', effects: [{ var: 'team', key: 'who', set: 'true' }] },
    close: { label: '结算', let: [['best', "commend >= 2 ? 'MVP' : '参与者'"]],
      effects: [{ var: 'commend', add: '1', for: 'members', when: 'get(team, who, false)' }, { var: 'marked', add: '1', for: 'members', when: "get(team, who, false) and best == 'MVP'" },
        { var: 'time', add: '2', for: 'members', when: 'get(team, who, false)' }, { var: 'team', each: 'team', remove: true }],
      report: [{ id: 'standing', label: '评选', for: 'members', when: 'get(team, who, false)', value: 'best' }], text: '结算。' },
    week: { label: '新的一周', require: [{ for: 'members', when: 'time == 0', message: '{who} 还有 {time} 点时间。' }], effects: [], text: '下一周。' },
    practice: { label: '练习', params: { ability: { label: '哪一项', among: 'union(keys(pages), keys(get(start, kind, pages)))' } },
      effects: [{ var: 'pages', key: 'ability', field: '练', set: 'true' }] }
  }
}

test('a team action: for each member it does, requires and reports with that member\'s own values, worked out before its effects', () => {
  const rules = compileRulesV2(TEAM), play = game(rules)
  Object.assign(play.variables, { 出勤: {}, 特工: { $meta: { extensible: true }, 玩家: { 类型: '甲', 嘉奖: 1, 已标: 0, 时间: 0, 能力: {} } } })
  play.call(2, { op: 'act', action: 'enlist', params: { who: '艾玛' }, reason: 'r' })
  play.settle(2)
  play.variables.特工.艾玛.嘉奖 = 2
  for (const who of ['玩家', '艾玛']) play.call(3, { op: 'act', action: 'join', params: { who }, reason: 'r' })
  play.settle(3)
  // It reads no one member's variable outside for: it takes no who even with two members.
  assert.equal(rules.actions.close.member, false)
  const closed = play.call(4, { op: 'act', action: 'close', reason: '结算' })
  assert.deepEqual(closed.report.standing, { label: '评选', value: '玩家：参与者；艾玛：MVP', members: { 玩家: '参与者', 艾玛: 'MVP' } })
  // The player's best is read before the effects (commend 1, not the 2 the first effect leaves): no mark for the player.
  assert.deepEqual(closed.changes.map(row => [row.path, row.to]), [['/特工/玩家/嘉奖', 2], ['/特工/艾玛/嘉奖', 3], ['/特工/艾玛/已标', 1],
    ['/特工/玩家/时间', 2], ['/特工/艾玛/时间', 2], ['/出勤/玩家', undefined], ['/出勤/艾玛', undefined]])
  play.settle(4)
  // A requirement for each member names the one it fails for.
  assert.equal(play.call(5, { op: 'act', action: 'week', reason: 'r' }).refused, '玩家 还有 2 点时间。')
  play.variables.特工.玩家.时间 = 0
  assert.equal(play.call(5, { op: 'act', action: 'week', reason: 'r' }).refused, '艾玛 还有 2 点时间。')
})

// Weighing a member against the others: party[name] is that member's own values, and a step folds them with max or min.
test('a team standing: party holds every member\'s own values; max and min fold a formula over entries, null over none', () => {
  const rules = compileRulesV2({ ...TEAM, actions: { ...TEAM.actions, rank: { label: '评选',
    let: [{ name: 'top', each: 'team', when: 'team[key]', max: "party[key]['commend']" }, { name: 'low', each: 'team', when: 'team[key]', min: "party[key]['commend']" },
      { name: 'none', each: 'team', when: 'false', max: '1' }, ['best', "commend == top ? 'MVP' : commend == low ? '察看期' : '参与者'"]],
    report: [{ id: 'standing', label: '评选', for: 'members', when: 'get(team, who, false)', value: 'best' }, { id: 'none', label: '空', value: 'none == null' }], text: '评。' } } })
  const play = game(rules)
  Object.assign(play.variables, { 出勤: { 玩家: true, 艾玛: true, 希罗: true }, 特工: { $meta: { extensible: true },
    玩家: { 类型: '甲', 嘉奖: 5, 已标: 0, 时间: 0, 能力: {} }, 艾玛: { 类型: '甲', 嘉奖: 9, 已标: 0, 时间: 0, 能力: {} }, 希罗: { 类型: '甲', 嘉奖: 1, 已标: 0, 时间: 0, 能力: {} } } })
  const ranked = play.call(1, { op: 'act', action: 'rank', reason: 'r' })
  assert.deepEqual(ranked.report.standing.members, { 玩家: '参与者', 艾玛: 'MVP', 希罗: '察看期' })
  assert.equal(ranked.report.none.value, true)
  assert.throws(() => compileRulesV2({ ...TEAM, actions: { x: { label: 'x', let: [{ name: 's', each: 'team', sum: '1', max: '1' }] } } }), /one of sum, max or min/)
  assert.throws(() => compileRulesV2({ ...TEAM, state: { ...TEAM.state, party: { path: '/p', label: 'p' } } }), /party/)
})

test('among: a parameter one of the names a formula gives, names the save need not hold yet', () => {
  const rules = compileRulesV2(TEAM), play = game(rules)
  Object.assign(play.variables, { 出勤: {}, 特工: { $meta: { extensible: true }, 玩家: { 类型: '甲', 嘉奖: 0, 已标: 0, 时间: 0, 能力: { 新招: { 练: false } } } } })
  assert.deepEqual(play.call(1, { op: 'status' }).actions.find(row => row.action === 'practice').params.ability.oneOf, ['新招', 'a1', 'a2'])
  assert.deepEqual(play.call(1, { op: 'act', action: 'practice', params: { ability: 'a2' }, reason: 'r' }).changes, [{ path: '/特工/玩家/能力/a2', label: '能力·a2', to: { 练: true } }])
  assert.match(play.call(1, { op: 'act', action: 'practice', params: { ability: 'b' }, reason: 'r' }).refused, /哪一项 \(ability\) must be one of: 新招, a1, a2/)
  assert.throws(() => compileRulesV2({ ...TEAM, actions: { x: { label: 'x', choices: [{ id: 'c', label: 'c', among: 'keys(start)' }] } } }), /a choice is not among names a formula gives/)
})

test('status lists a teammate’s own entries and bounds when only that teammate can act', () => {
  const spec = { ...TEAM, actions: { train: { label: '训练', when: 'time > 0',
    params: { ability: { keyOf: 'pages' }, hours: { int: { min: 1, max: 'time' } } },
    effects: [{ var: 'time', add: '-hours' }] } } }
  const play = game(compileRulesV2(spec))
  play.variables.特工 = { 玩家: { 时间: 0, 能力: { 观察: { 练: false } } }, 队友: { 时间: 3, 能力: { 攀登: { 练: false } } } }
  const [{ params }] = play.call(2, { op: 'status' }).actions
  assert.deepEqual(params.who.oneOf, ['队友'])
  assert.deepEqual(params.ability.oneOf, ['攀登'])
  assert.deepEqual(params.hours, { label: 'hours', int: true, min: 1, max: 3 })
  const result = play.call(2, { op: 'act', action: 'train', reason: 'r',
    params: { who: '队友', ability: params.ability.oneOf[0], hours: params.hours.max } })
  assert.equal(result.changes[0].path, '/特工/队友/时间')
  assert.equal(result.changes[0].to, 0)
})

test('foreground and same-turn backfill status keep shared bounds and describe differing options by who', async () => {
  const spec = { ...TEAM, actions: { practice: TEAM.actions.practice, use: { label: '使用',
    params: { ability: { keyOf: 'pages' }, hours: { int: { min: 1, max: 'time' } } },
    effects: [{ var: 'pages', key: 'ability', remove: true }, { var: 'time', add: '-hours' }] } } }
  const card = { extensions: { 'dsh.rules': spec } }, records = []
  const variables = { turn: 1, snapshot: { 特工: {
    玩家: { 时间: 2, 能力: { 观察: { 练: false } } }, 队友: { 时间: 2, 能力: { 攀登: { 练: false } } } } } }
  const tool = createCheckTool({ activeTurnOf: () => 2, chatForSession: async () => ({ mode: 'story' }), isBackground: () => false,
    readCard: async () => card, results: async () => records, variables: () => variables })
  const front = args => tool.execute(args, { agent: { session: { id: 'front' } } })
  const sheet = async () => (await front({ op: 'status' })).actions
  const back = args => backfillRulesCall(args, { card, turn: 2, variables, results: records })
  const actions = await sheet()
  assert.deepEqual(back({ op: 'status' }).actions, actions)
  assert.deepEqual(actions.map(a => a.action), ['practice', 'use'])
  for (const { params } of actions) {
    assert.deepEqual(params.who.oneOf, ['玩家', '队友'])
    assert.equal(Object.hasOwn(params.ability, 'oneOf'), false)
    assert.deepEqual(params.ability.byWho, { 玩家: { oneOf: ['观察'] }, 队友: { oneOf: ['攀登'] } })
  }
  assert.deepEqual(actions[1].params.hours, { label: 'hours', int: true, min: 1, max: 2 })
  const result = await front({ op: 'act', action: 'use', params: { who: '队友', ability: '攀登', hours: 1 }, reason: 'r' })
  assert.equal(result.changes[0].path, '/特工/队友/能力/攀登')
  records.push(tool.output.render({}, result)[0].text)
  const updated = back({ op: 'status' }).actions
  assert.deepEqual(updated, await sheet())
  assert.deepEqual(updated[1].params.ability.byWho.队友.oneOf, [])
  assert.deepEqual(updated[1].params.hours.byWho, { 玩家: { min: 1, max: 2 }, 队友: { min: 1, max: 1 } })
  assert.throws(() => back({ op: 'act', action: 'use', params: { who: '队友', ability: '观察', hours: 1 }, reason: 'r' }), /no entries/)
})

test('status shares keyOf and among candidates that only differ in order', () => {
  const rules = compileRulesV2({ ...TEAM, actions: { use: { label: '使用', when: 'time > 0',
    params: { ability: { keyOf: 'pages' }, second: { among: 'keys(pages)' },
      related: { among: "ability == '攀登' ? keys(pages) : keys(start)" } },
    effects: [{ var: 'pages', key: 'ability', remove: true }] } } })
  const member = (...names) => ({ 时间: 1, 能力: Object.fromEntries(names.map(name => [name, { 练: false }])) })
  const play = game(rules)
  play.variables.特工 = { 玩家: { ...member('观察'), 时间: 0 }, 甲: member('攀登', '跑步'), 乙: member('跑步', '攀登') }
  const status = () => play.call(2, { op: 'status' }).actions[0].params
  const shared = status()
  assert.deepEqual(shared.who.oneOf, ['甲', '乙'])
  assert.deepEqual(shared.ability, { label: 'ability', oneOf: ['攀登', '跑步'] })
  assert.deepEqual(shared.second, { label: 'second', oneOf: ['攀登', '跑步'] })
  assert.deepEqual(shared.related, { label: 'related' })
  const act = related => play.call(2, { op: 'act', action: 'use', reason: 'r', params: { who: '乙', ability: '攀登', second: '跑步', related } })
  assert.match(act('观察').refused, /related.*must be one of/)
  assert.equal(act('跑步').status, 'settled')
  const different = { 甲: { oneOf: ['攀登', '跑步'] }, 乙: { oneOf: ['跑步'] } }
  assert.deepEqual(status().ability.byWho, different)
  assert.deepEqual(status().second.byWho, different)
})

test('the installed tavernDiceRules service keeps the two-argument player view', async t => {
  const { Context } = await import('@deepseek-ai/cordis')
  const dice = await import('../tavern-plugin/lib/host/mod-dice.mjs')
  const root = new Context()
  t.after(() => root.fiber.dispose())
  root.provide('tavern', { registerMod() {} })
  await root.plugin(dice).await()
  const service = root.get('tavernDiceRules')
  const rules = service.compileRulesV2({ ...TEAM, actions: { practice: { ...TEAM.actions.practice, when: 'time > 0' } } })
  const state = service.readRulesState(rules, { 特工: { 玩家: { 时间: 0, 能力: { 观察: { 练: false } } },
    甲: { 时间: 1, 能力: { 攀登: { 练: false } } }, 乙: { 时间: 1, 能力: { 跑步: { 练: false } } } } })
  assert.equal(service.describeActions.length, 2)
  const actions = service.describeActions(rules, state)
  assert.deepEqual(actions[0].params.who.oneOf, ['甲', '乙'])
  assert.deepEqual(actions[0].params.ability, { label: '哪一项', oneOf: ['观察'] })
  assert.deepEqual(service.describeActions(rules, state, { byWho: true }), actions)
  assert.deepEqual(service.describeActions(rules, state, null), actions)
})

// A catalogue over a base table: the card's fixed items live in the rules, the save holds only what play listed.
const SHOP = {
  format: 'dsh-rules', version: 2, name: 'shop',
  tables: { items: { 回形针: { 价格: 1, 效果: '一枚回形针。' }, 半球: { 价格: 6, 效果: '半个球。' } } },
  state: {
    coins: { path: '/玩家/嘉奖', label: '嘉奖', min: 0 },
    gear: { path: '/玩家/申领物', label: '申领物', keys: '*' },
    catalogue: { path: '/分部/额外申领物', label: '额外申领物', keys: '*', base: 'items', fields: { 价格: { min: 0 }, 效果: { initial: '' }, 来源: { initial: '' } } }
  },
  actions: {
    buy: { label: '申领', params: { item: { label: '申领物', keyOf: 'catalogue' } }, let: [['price', "catalogue[item]['价格']"]],
      require: [{ when: 'coins >= price', message: '不够' }], effects: [{ var: 'coins', add: '-price' }, { var: 'gear', key: 'item', set: 'true' }] },
    list: { label: '上架', params: { item: { label: '名称', text: { max: 20 } }, price: { label: '价格', int: { min: 0, max: 99 } } },
      require: [{ when: 'not has(keys(catalogue), item)', message: '已在目录里' }],
      effects: [{ var: 'catalogue', key: 'item', field: '价格', set: 'price' }, { var: 'catalogue', key: 'item', field: '来源', set: "'死寂'" }] }
  }
}

test('a variable over a base table: the table rows are its entries without the save holding them; play adds entries of its own', () => {
  const rules = compileRulesV2(SHOP), play = game(rules)
  Object.assign(play.variables, { 玩家: { 嘉奖: 10, 申领物: {} }, 分部: { 额外申领物: {} } })
  const sheet = play.call(2, { op: 'status' })
  assert.deepEqual(sheet.actions.find(row => row.action === 'buy').params.item.oneOf, ['回形针', '半球'])
  assert.deepEqual(sheet.values.额外申领物, {}, 'status leaves the table rows to the card')
  const bought = play.call(2, { op: 'act', action: 'buy', params: { item: '半球' }, reason: 'r' })
  assert.deepEqual(bought.changes.map(row => [row.path, row.to]), [['/玩家/嘉奖', 4], ['/玩家/申领物/半球', true]])
  assert.match(play.call(2, { op: 'act', action: 'list', params: { item: '回形针', price: 2 }, reason: 'r' }).refused, /已在目录里/)
  const listed = play.call(2, { op: 'act', action: 'list', params: { item: '线仔', price: 3 }, reason: 'r' })
  assert.deepEqual(listed.changes.map(row => [row.path, row.to]), [['/分部/额外申领物/线仔', { 价格: 3, 效果: '', 来源: '死寂' }]])
  play.settle(2)
  assert.deepEqual(play.variables.分部.额外申领物, { 线仔: { 价格: 3, 效果: '', 来源: '死寂' } }, 'the save holds only the listed one')
  const later = play.call(3, { op: 'status' })
  assert.deepEqual(later.actions.find(row => row.action === 'buy').params.item.oneOf, ['回形针', '半球', '线仔'])
  assert.deepEqual(Object.keys(later.values.额外申领物), ['线仔'])
  const broken = (patch, pattern) => assert.throws(() => compileRulesV2({ ...SHOP, state: { ...SHOP.state, catalogue: { ...SHOP.state.catalogue, ...patch } } }), pattern)
  broken({ base: 'nope' }, /catalogue\.base: names no table/)
  broken({ fields: { 价格: { min: 0 } } }, /row 回形针 has 效果, which is not one of the fields/)
})

test('a party keyed by the player\'s own name: bindPlayer gives the game\'s user name as the player\'s key, and formulas read player', () => {
  const source = { ...PARTY, party: { ...PARTY.party, player: '{{user}}' },
    actions: { ...PARTY.actions, restore: { label: '恢复', effects: [{ var: 'qa', for: 'members', when: 'who == player or get(team, who, false)', each: 'qualities', set: 'qaMax[key]' }] } } }
  const rules = bindPlayer(compileRulesV2(source), '高坂月'), play = game(rules)
  assert.equal(bindPlayer(compileRulesV2(source), '高坂月').party.player, '高坂月')
  Object.assign(play.variables, { 阶段: 1, 机构: { 混沌: 0 }, 小队: {}, 终局: '',
    特工表: { 高坂月: { 面谈完成: true, 资质保证: { 专注: 0, 欺瞒: 0 }, 资质保证上限: { 专注: 3, 欺瞒: 0 }, 嘉奖: 1, 成长: { 已标: 0 } },
      艾玛: { 面谈完成: true, 资质保证: { 专注: 0, 欺瞒: 1 }, 资质保证上限: { 专注: 0, 欺瞒: 3 }, 嘉奖: 0, 成长: { 已标: 0 } } } })
  assert.deepEqual(play.call(2, { op: 'status' }).actions.find(row => row.action === 'roll').params.who.oneOf, ['高坂月', '艾玛'])
  const restored = play.call(2, { op: 'act', action: 'restore', reason: '任务开始' })
  assert.deepEqual(restored.changes.map(row => [row.path, row.to]), [['/特工表/高坂月/资质保证/专注', 3]], 'the player always, a colleague only on the team')
  assert.equal(bindPlayer(compileRulesV2(PARTY), '高坂月').party.player, '玩家', 'a fixed key stays')
  assert.throws(() => bindPlayer(compileRulesV2(source), 'a/b'), /cannot key the player's 特工/)
})

// A member's growth by track: each track's marks sit with that track's other growth (spread {key} paths), and each agent's
// career end is their own (a derived value per member), while the branch's end stays the game's.
const TRACKS = {
  format: 'dsh-rules', version: 2, name: 'tracks',
  sets: { tracks: ['职能', '异常'] },
  party: { path: '/特工', label: '特工', player: '玩家', initial: {} },
  state: {
    loose: { path: '/分部态势/散逸端', label: '散逸端', min: 0 },
    marked: { path: '/{key}成长/已标', per: 'member', label: '已标', changeLabel: '{key}条已标', keys: 'tracks', min: 0, max: 30 },
    practiced: { path: '/异常成长/已练习', per: 'member', label: '已练习', keys: '*' }
  },
  derived: {
    agentEnd: { path: '/特工结局', per: 'member', label: '特工结局', value: "marked['职能'] >= 2 ? '职能退休' : ''" },
    branchEnd: { path: '/分部态势/分部结局', label: '分部结局', value: "loose >= 3 ? '地区抹去' : ''" }
  },
  actions: {
    enlist: { label: '入职', enlist: true, effects: [{ var: 'marked', key: "'异常'", set: '1' }] },
    mark: { label: '标一格', params: { track: { label: '条', set: 'tracks' } }, effects: [{ var: 'marked', key: 'track', add: '1' }] },
    practise: { label: '练习', params: { ability: { label: '能力', text: { max: 20 } } }, effects: [{ var: 'practiced', key: 'ability', set: 'true' }] },
    lose: { label: '散逸端', effects: [{ var: 'loose', add: '3' }] }
  }
}

test('a keyed variable may spread its entries ({key} in its path), and a derived value may be each member\'s own', () => {
  const rules = compileRulesV2(TRACKS), play = game(rules)
  Object.assign(play.variables, { 分部态势: { 散逸端: 0 }, 特工: { 玩家: { 职能成长: { 已标: 1 }, 异常成长: { 已标: 0, 已练习: {} } } } })
  assert.deepEqual(play.call(2, { op: 'status' }).values.特工.玩家, { 已标: { 职能: 1, 异常: 0 }, 已练习: {}, 特工结局: '' })
  const marked = play.call(2, { op: 'act', action: 'mark', params: { track: '职能' }, reason: 'r' })
  assert.deepEqual(marked.changes.map(row => [row.path, row.label, row.to]), [['/特工/玩家/职能成长/已标', '职能条已标', 2], ['/特工/玩家/特工结局', '特工结局', '职能退休']])
  // A new member's spread entries are inserted at their own paths; their own end is computed as they see the game.
  const enlisted = play.call(2, { op: 'act', action: 'enlist', params: { who: '艾玛' }, reason: 'r' })
  assert.deepEqual(enlisted.changes.map(row => [row.path, row.to]), [['/特工/艾玛', { 职能成长: { 已标: 0 }, 异常成长: { 已标: 1, 已练习: {} } }], ['/特工/艾玛/特工结局', '']])
  play.call(2, { op: 'act', action: 'practise', params: { who: '艾玛', ability: '分身' }, reason: 'r' })
  const lost = play.call(2, { op: 'act', action: 'lose', reason: 'r' })
  assert.deepEqual(lost.changes.map(row => [row.path, row.to]), [['/分部态势/散逸端', 3], ['/分部态势/分部结局', '地区抹去']])
  play.settle(2)
  assert.deepEqual(play.variables.特工.艾玛, { 职能成长: { 已标: 0 }, 异常成长: { 已标: 1, 已练习: { 分身: true } }, 特工结局: '' })
  assert.deepEqual([play.variables.特工.玩家.特工结局, play.variables.分部态势.分部结局], ['职能退休', '地区抹去'])
  const later = play.call(3, { op: 'status' }).values.特工
  assert.deepEqual([later.玩家.已标, later.艾玛.已标], [{ 职能: 2, 异常: 0 }, { 职能: 0, 异常: 1 }])
  // The rules own each spread entry's own path at every member.
  const card = { extensions: { 'dsh.rules': TRACKS } }
  for (const path of ['/stat_data/特工/*/职能成长/已标', '/stat_data/特工/*/异常成长/已标', '/stat_data/特工/*/特工结局']) assert.ok(rulesPaths(card).includes(path), path)
  assert.ok(!rulesPaths(card).some(path => path.includes('{key}')))
  const broken = (marked, pattern) => assert.throws(() => compileRulesV2({ ...TRACKS, state: { ...TRACKS.state, marked: { ...TRACKS.state.marked, ...marked } } }), pattern)
  broken({ keys: '*' }, /\{key\} spreads the entries of a variable over a fixed set/)
  broken({ path: '/异常成长/已练习/{key}' }, /overlaps \/异常成长\/已练习/)
})

test('a party is checked when the rules load', () => {
  const broken = (patch, pattern) => assert.throws(() => compileRulesV2({ ...PARTY, ...patch }), pattern)
  broken({ party: undefined }, /state\.qa\.per: a variable per member needs party/)
  broken({ party: { ...PARTY.party, player: 'a/b' } }, /party\.player/)
  broken({ state: { ...PARTY.state, x: { path: '/特工表/x', label: 'x' } } }, /overlaps \/特工表/)
  broken({ state: { ...PARTY.state, x: { path: '/资质保证', per: 'member', label: 'x' } } }, /overlaps \/资质保证/)
  broken({ actions: { ...PARTY.actions, bad: { label: 'b', effects: [{ var: 'chaos', for: 'members', add: '1' }] } } }, /chaos is not kept per member/)
})

// Whole numbers and meters ("current/cap"): a branch's loose ends, an agent's assurances (a meter per quality, its cap kept
// within 9), weather events whose cap the rules work out from the loose ends (strict, and a storm that is not), and an
// emergency bar with a fixed cap.
const METERS = {
  format: 'dsh-rules', version: 2, name: 'meters',
  sets: { qualities: ['专注', '活力'] },
  party: { path: '/特工', label: '特工', player: '玩家', initial: {} },
  state: {
    loose: { path: '/分部态势/散逸端', label: '散逸端', min: 0, integer: true },
    pay: { path: '/分部态势/嘉奖', label: '嘉奖', min: 0, integer: true },
    qa: { path: '/资质保证', per: 'member', label: '资质保证', keys: 'qualities', meter: true, max: 9, initial: '0/0' },
    weather: { path: '/本次任务/天气事件', label: '天气事件', meter: true, cap: 'weatherDue', initial: '0/0', strict: true },
    storm: { path: '/本次任务/风暴', label: '风暴', meter: true, cap: 'weatherDue', initial: '0/0' },
    bar: { path: '/分部态势/稳定紧急事态', label: '稳定紧急事态', meter: true, cap: 9, initial: '0/9' }
  },
  derived: { weatherDue: { path: '/本次任务/应掷天气事件', label: '应掷天气事件', value: 'max(0, 3 - loose)' } },
  actions: {
    spend: { label: '花资质', params: { q: { label: '资质', set: 'qualities' }, n: { label: '几点', int: { min: -3, max: 3 } } }, effects: [{ var: 'qa', key: 'q', add: 'n' }] },
    spendStrict: { label: '硬花资质', params: { q: { label: '资质', set: 'qualities' }, n: { label: '几点', int: { min: -3, max: 3 } } }, effects: [{ var: 'qa', key: 'q', add: 'n', strict: true }] },
    raise: { label: '上限 +1', params: { q: { label: '资质', set: 'qualities' } }, effects: [{ var: 'qa', key: 'q', part: 'cap', add: '1' }], text: "{q}：{qa[q]}/{qaCap[q]}" },
    halve: { label: '半次嘉奖', effects: [{ var: 'pay', add: '0.5' }] },
    lose: { label: '散逸端', params: { n: { label: '几个', int: { min: 1, max: 3 } } }, effects: [{ var: 'loose', add: 'n' }] },
    storm: { label: '风暴', effects: [{ var: 'storm', add: '1' }] }
  }
}
const meterSave = () => ({ 分部态势: { 散逸端: 0, 嘉奖: 0, 稳定紧急事态: '0/9' }, 本次任务: { 天气事件: '0/3', 风暴: '2/3', 应掷天气事件: 3 },
  特工: { 玩家: { 资质保证: { 专注: '2/3', 活力: '1/1' } } } })
function meterGame() {
  const play = game(compileRulesV2(METERS))
  for (const key of Object.keys(play.variables)) delete play.variables[key]
  Object.assign(play.variables, meterSave())
  return play
}

test('a meter is "current/cap": add changes the current within its cap, part: "cap" the cap, and formulas read <id>Cap', () => {
  const play = meterGame(), spend = (n, strict = false, turn = 3) => play.call(turn, { op: 'act', action: strict ? 'spendStrict' : 'spend', params: { q: '专注', n }, reason: 'r' })
  assert.deepEqual(spend(1, false, 2).changes.map(row => [row.path, row.from, row.to]), [['/特工/玩家/资质保证/专注', '2/3', '3/3']])
  play.settle(2)
  assert.deepEqual(spend(1).changes, [], 'over the cap: clamped back, nothing changes')
  assert.match(spend(1, true).refused, /资质保证·专注 \(\/特工\/玩家\/资质保证\/专注\) is 3\/3 and its current must stay within 0\.\.3 \(its cap\), not 4/)
  const raised = play.call(3, { op: 'act', action: 'raise', params: { q: '专注' }, reason: 'r' })
  assert.deepEqual(raised.changes.map(row => [row.path, row.to]), [['/特工/玩家/资质保证/专注', '3/4']])
  assert.equal(raised.text, '专注：3/3', 'text reads the values before the effects: qa the current, qaCap the cap')
  play.settle(3)
  assert.equal(play.variables.特工.玩家.资质保证.专注, '3/4')
  assert.equal(play.call(4, { op: 'status' }).values.特工.玩家.资质保证.专注, '3/4', 'status shows the meter as it is kept')
  const broken = (patch, pattern) => assert.throws(() => compileRulesV2({ ...METERS, ...patch }), pattern)
  broken({ actions: { ...METERS.actions, bad: { label: 'b', effects: [{ var: 'weather', part: 'cap', add: '1' }] } } }, /weather's cap is worked out by the rules/)
  broken({ actions: { ...METERS.actions, bad: { label: 'b', effects: [{ var: 'loose', part: 'cap', add: '1' }] } } }, /loose is not a meter/)
  broken({ state: { ...METERS.state, qa: { ...METERS.state.qa, initial: '0/0.5' } } }, /state\.qa\.initial: must be "current\/cap" in whole numbers/)
  broken({ state: { ...METERS.state, weather: { ...METERS.state.weather, max: 3 } } }, /state\.weather\.max: with cap the rules work the cap out/)
  broken({ state: { ...METERS.state, qaCap: { path: '/别处', label: 'x' } } }, /qaCap is already declared at state\.qa/)
})

test('a meter whose cap the rules work out follows it: a smaller cap clamps the current, or refuses the action when strict', () => {
  const play = meterGame()
  const lost = play.call(2, { op: 'act', action: 'lose', params: { n: 2 }, reason: 'r' })
  assert.deepEqual(lost.changes.map(row => [row.path, row.from, row.to]), [['/分部态势/散逸端', 0, 2], ['/本次任务/应掷天气事件', 3, 1],
    ['/本次任务/天气事件', '0/3', '0/1'], ['/本次任务/风暴', '2/3', '1/1']])
  play.settle(2)
  play.variables.本次任务.天气事件 = '1/1'
  assert.match(play.call(3, { op: 'act', action: 'lose', params: { n: 1 }, reason: 'r' }).refused, /天气事件 \(\/本次任务\/天气事件\) is 1\/1: its cap is now 0 and the current would be over it; it is strict/)
  assert.deepEqual(play.call(3, { op: 'act', action: 'storm', reason: 'r' }).changes, [], 'a cap the rules work out holds an add too')
})

test('a whole number variable refuses a fraction the rules work out, naming its path', () => {
  const play = meterGame()
  assert.match(play.call(2, { op: 'act', action: 'halve', reason: 'r' }).refused, /嘉奖 \(\/分部态势\/嘉奖\) takes whole numbers: the rules worked out 0\.5/)
  assert.throws(() => compileRulesV2({ ...METERS, state: { ...METERS.state, pay: { ...METERS.state.pay, initial: 1.5 } } }), /state\.pay\.initial: must be a whole number/)
})

test('a value the rules read in a shape they cannot read refuses the action, saying where and how to mend it', () => {
  for (const [patch, path, pattern] of [
    [save => { save.特工.玩家.资质保证.专注 = '3' }, '/stat_data/特工/玩家/资质保证/专注', /应为"当前\/上限"，两边是整数。在变量面板把 特工 › 玩家 › 资质保证 › 专注 改成"当前\/上限"，两边是整数（如 "0\/0"），或更新人物卡/],
    [save => { save.分部态势.散逸端 = 1.5 }, '/stat_data/分部态势/散逸端', /现在是 1\.5，应为整数/],
    [save => { save.分部态势.嘉奖 = '2' }, '/stat_data/分部态势/嘉奖', /现在是 "2"，应为整数/]
  ]) {
    const play = meterGame()
    patch(play.variables)
    const { refused } = play.call(2, { op: 'act', action: 'storm', reason: 'r' })
    assert.ok(refused.startsWith('规则读到的变量形状不对'), refused)
    assert.ok(refused.includes(path), refused)
    assert.match(refused, pattern)
  }
  assert.doesNotThrow(() => readRulesState(compileRulesV2(METERS), meterSave()))
})

test('rulesConstraints checks a write by what it changed and what that bears on, without clamping', () => {
  const constraints = rulesConstraints(compileRulesV2(METERS))
  const write = (edit, changed, before = meterSave()) => { const after = structuredClone(before); edit(after); return constraints.check({ before, after, changed, source: 'panel' }) }
  // The panel lowers a cap under the current: one relation failure on that value.
  const capped = write(save => { save.特工.玩家.资质保证.专注 = '3/2' }, ['/stat_data/特工/玩家/资质保证/专注'], { ...meterSave(), 特工: { 玩家: { 资质保证: { 专注: '3/3', 活力: '1/1' } } } })
  assert.deepEqual(capped.map(row => [row.path, row.rule, row.current, row.value]), [['/stat_data/特工/玩家/资质保证/专注', 'relation', '3/3', '3/2']])
  assert.equal(capped[0].message, '资质保证·专注 改为 3/2：当前 3 超过上限 2')
  assert.equal(capped[0].allowed, '"当前/上限"，两边是整数，当前 0 到上限，上限不超过 9')
  assert.deepEqual(write(save => { save.特工.玩家.资质保证.专注 = '3/10' }, ['/stat_data/特工/玩家/资质保证/专注']).map(row => row.rule), ['range'])
  // More loose ends make the weather's cap smaller: found through what reads them, told as how it came about.
  const loose = write(save => { save.分部态势.散逸端 = 2; save.本次任务.天气事件 = '2/3' }, ['/stat_data/分部态势/散逸端'], { ...meterSave(), 本次任务: { 天气事件: '2/3', 风暴: '0/3', 应掷天气事件: 3 } })
  assert.deepEqual(loose.map(row => [row.path, row.rule, row.message]), [['/stat_data/本次任务/天气事件', 'relation', '散逸端改为 2 以后，应掷天气事件变为 1，天气事件上限变为 1，当前 2 超过上限']])
  // An old bad value the write did not touch is not reported; a value in the wrong shape is a type failure.
  const old = { ...meterSave(), 特工: { 玩家: { 资质保证: { 专注: '2/3', 活力: '5/2' } } } }
  assert.deepEqual(write(save => { save.特工.玩家.资质保证.专注 = '1/3' }, ['/stat_data/特工/玩家/资质保证/专注'], old), [])
  for (const value of ['3', '2/3.5', 3]) {
    const failures = write(save => { save.特工.玩家.资质保证.专注 = value }, ['/stat_data/特工/玩家/资质保证/专注'])
    assert.deepEqual(failures.map(row => [row.rule, row.allowed]), [['type', '"当前/上限"，两边是整数，当前 0 到上限，上限不超过 9']], JSON.stringify(value))
  }
  assert.deepEqual(write(save => { save.分部态势.散逸端 = 1.5 }, ['/stat_data/分部态势/散逸端']).map(row => [row.rule, row.allowed]), [['range', '整数，不小于 0']])
  // A cap the rules work out is not the panel's to change; an object written whole is checked value by value.
  assert.deepEqual(write(save => { save.分部态势.稳定紧急事态 = '0/8' }, ['/stat_data/分部态势/稳定紧急事态']).map(row => [row.rule, row.message]), [['range', '稳定紧急事态 改为 0/8：上限由规则算，现在是 9，不能改成 8']])
  assert.deepEqual(write(save => { save.特工.玩家.资质保证 = { 专注: '4/3', 活力: '1/1' } }, ['/stat_data/特工/玩家/资质保证']).map(row => row.path), ['/stat_data/特工/玩家/资质保证/专注'])
  assert.deepEqual(write(save => { save.其他 = { x: 1 } }, ['/stat_data/其他/x']), [], 'a path the rules do not own is not theirs to check')
})

test('rulesConstraints settles a write the rules did not make, and describes each variable', () => {
  const constraints = rulesConstraints(compileRulesV2(METERS))
  const after = { ...meterSave(), 分部态势: { 散逸端: 2, 嘉奖: 0, 稳定紧急事态: '0/9' }, 本次任务: { 天气事件: '2/3', 风暴: '2/3', 应掷天气事件: 3 } }
  const settled = constraints.settle(after)
  assert.deepEqual(settled.本次任务, { 天气事件: '2/3', 风暴: '1/1', 应掷天气事件: 1 }, 'the derived value and a clamped storm; the strict weather left for the check')
  assert.equal(after.本次任务.风暴, '2/3', 'the write it is given is not changed')
  const steady = meterSave()
  assert.equal(constraints.settle(steady), steady, 'nothing to settle: the write as it is')
  const failures = constraints.check({ before: meterSave(), after: settled, changed: ['/stat_data/分部态势/散逸端', '/stat_data/本次任务/应掷天气事件', '/stat_data/本次任务/风暴'], source: 'panel' })
  assert.deepEqual(failures.map(row => [row.path, row.message]), [['/stat_data/本次任务/天气事件', '散逸端改为 2 以后，应掷天气事件变为 1，天气事件上限变为 1，当前 2 超过上限']])
  // A value in a shape the rules cannot read leaves what reads it alone.
  const bad = { ...after, 分部态势: { ...after.分部态势, 散逸端: 'x' } }
  assert.deepEqual(constraints.settle(bad).本次任务, after.本次任务)
  const lines = constraints.describe()
  assert.ok(lines.includes('资质保证（/stat_data/特工/*/资质保证/<条目>）（条目：专注、活力）：「当前/上限」，如 "2/3"，两边是整数；当前不小于 0、不超过上限；上限不超过 9；增减当前用 op="delta" 传整数（如 -1），不要自己拼字符串；只有改上限或两边一起改时才用 replace 写 "当前/上限"；超出范围时按边界收回'), lines.join('\n'))
  assert.ok(lines.includes('散逸端（/stat_data/分部态势/散逸端）：整数，不小于 0；超出范围时按边界收回'), lines.join('\n'))
  assert.ok(lines.some(line => line.startsWith('天气事件（/stat_data/本次任务/天气事件）：') && line.includes('上限由规则算（规则算：weatherDue）') && line.endsWith('超出范围会被退回')), lines.join('\n'))
  assert.ok(lines.includes('应掷天气事件（/stat_data/本次任务/应掷天气事件）：由规则算，不要写'))
})

test('the tool offers the host the paths its rules own and their constraints (variables), the backfill the same paths', () => {
  const tool = tools.find(row => row.name === 'tavern_check'), card = { extensions: { 'dsh.rules': METERS } }
  assert.equal(tool.backfill.owns, tool.variables.owns)
  assert.ok(tool.variables.owns(card).includes('/stat_data/特工/*/资质保证'))
  assert.deepEqual(tool.variables.owns({}), [])
  assert.equal(tool.variables.constraints({}), null)
  const constraints = tool.variables.constraints(card)
  assert.equal(tool.variables.constraints(card), constraints, 'one per game\'s rules')
  assert.deepEqual(constraints.check({ before: meterSave(), after: meterSave(), changed: [] }), [])
  const byUser = { extensions: { 'dsh.rules': { ...METERS, party: { ...METERS.party, player: '{{user}}' } } } }
  const save = { ...meterSave(), 特工: { 高坂月: { 资质保证: { 专注: '2/3', 活力: '1/1' } } } }, after = structuredClone(save)
  after.特工.高坂月.资质保证.专注 = '4/3'
  assert.deepEqual(tool.variables.constraints(byUser, { macroState: { userName: '高坂月' } }).check({ before: save, after, changed: ['/stat_data/特工/高坂月/资质保证/专注'] }).map(row => row.message), ['资质保证·专注 改为 4/3：当前 4 超过上限 3'])
})
