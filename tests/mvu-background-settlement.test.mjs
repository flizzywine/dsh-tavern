import assert from 'node:assert/strict'
import test from 'node:test'

import { MVU_SUBMIT_UPDATE_TOOL, createMvuSettlementModule, normalizeMvuToolSubmission } from "../tavern-plugin/lib/domain/mvu-background-settlement.js"
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'

test('神豪终端清空待办事件后按本轮的终端提交记录核验', async () => {
  const anchor = { branchKey: 'branch', messageId: 3, swipeId: 1, fingerprint: 'source' }
  const event = { type: 'BEHAVIOR', personRef: 'character', score: 50 }
  const key = JSON.stringify(['branch', 3, 1, 'source', 0, 'SIGNIFICANT_BEHAVIOR_SCORE', 'character'])
  const committed = { type: 'SIGNIFICANT_BEHAVIOR_SCORE', status: 'COMMITTED', revision: 2 }
  const baseline = { schemaVersion: 3, meta: { revision: 1 }, pendingEvents: [], operationHistory: {} }
  const input = { operationId: 'event', chatId: 'chat', branchId: 'branch', basedOnRevision: 1, sessionId: 'game',
    messageId: 3, swipeId: 1, storyText: '她点头应允。', currentVariables: { stat_data: { shenghao: baseline } } }
  let after
  const module = createMvuSettlementModule({ model: { async run() { assert.fail('replay must not call a model') } }, runtime: {
    async settleMvuUpdate(request) {
      const variables = { stat_data: { shenghao: after } }
      const validation = await request.validate({ before: request.baselineVariables, after: variables })
      return { variables, validation, rejected: validation.failures.length > 0 }
    }
  } })
  const settle = (events = [event]) => module.resumeProviderVariables({
    ...input, submission: { operations: [{ op: 'replace', path: '/stat_data/shenghao/pendingEvents', value: events }] }
  })
  after = { ...baseline, meta: { revision: 2, sourceAnchor: anchor }, operationHistory: { [key]: committed } }
  const accepted = await settle()
  assert.equal(accepted.receipt.status, 'updated')
  assert.match(accepted.receipt.changes[0].path, /operationHistory/)
  for (const result of [
    await settle([event, { ...event, personRef: 'different' }]),
    await settle([{ ...event, personRef: 'different' }])
  ]) assert.equal(result.receipt.status, 'error')
  after = { ...after, operationHistory: { [key]: { ...committed, revision: 1 } } }
  assert.equal((await settle()).receipt.status, 'error')
  after = { ...after, meta: { revision: 2, sourceAnchor: { ...anchor, swipeId: 0 } }, operationHistory: { [key]: committed } }
  assert.equal((await settle()).receipt.status, 'error')
})

test('本地 provider 复用 durable submission、官方事务和效果审计；无变化提交为 error', async () => {
  const submissions = [], prepared = [], calls = []
  let nextVariables = { stat_data: { hp: 4 }, schema: {} }
  const module = createMvuSettlementModule({ model: { async run() { throw new Error('本地 provider 不应调用模型') } }, runtime: {
    async settleMvuUpdate(input) {
      calls.push(input)
      return { variables: nextVariables, context: { messages: [{ variables: nextVariables }] }, validation: undefined }
    }
  } })
  const base = { operationId: 'provider-op', chatId: 'chat', branchId: 'branch', basedOnRevision: 9, sessionId: 'game', messageId: 1, swipeId: 0,
    storyText: 'HP提升。', currentVariables: { stat_data: { hp: 3 }, schema: {} },
    helperContext: ["刚进入营地。\n<UpdateVariable>_.set('hp', 3);</UpdateVariable>"],
    onSubmission: value => submissions.push(value), onPrepared: value => prepared.push(value) }
  const applied = await module.resumeProviderVariables({ ...base, submission: { operations: [{ op: 'replace', path: '/stat_data/hp', valueJson: '4' }] } })
  assert.equal(applied.receipt.status, 'updated')
  assert.deepEqual(submissions[0].operations, [{ op: 'replace', path: '/stat_data/hp', value: 4 }])
  assert.equal(prepared.length, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].storyText, '刚进入营地。\n\nHP提升。')
  assert.match(calls[0].command, /^<UpdateVariable>\n<JSONPatch>/)

  nextVariables = { stat_data: { hp: 3 }, schema: {} }
  const rejected = await module.resumeProviderVariables({ ...base, submission: { operations: [{ op: 'replace', path: '/stat_data/hp', valueJson: '5' }] } })
  assert.equal(rejected.receipt.status, 'error', 'runtime handled without a change fails the existing audit')
  assert.equal(prepared.length, 1, 'rejected effects are never marked prepared')
  await assert.rejects(module.resumeProviderVariables({ ...base, submission: { operations: [{ op: 'replace', path: '/stat_data/schema', valueJson: '{}' }] } }), /不能访问 MVU/)
  assert.equal(calls.length, 2, 'invalid paths fail before runtime dispatch')
})

test('无控制器的卡暂缓后从原始增量重算，避免再次限制已经截断的结果', async () => {
  const operations = Array.from({ length: 3 }, () => ({ op: 'delta', path: '/stat_data/trust', value: 1 }))
  const input = {
    operationId: 'trust', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '如约归还借物。', currentVariables: { stat_data: { trust: 50 } },
    narrativeDamperRuling: { deltaBudget: 'frozen' },
    variableLimits: validateMvuLimits({ trust: 50, $meta: { limits: { trust: { max: 52, clamp: true } } } }).normalized
  }
  const commands = []
  let saved
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      await onToolCall({ name: 'mvu_submit_update', arguments: { operations } })
      return { text: '' }
    } },
    runtime: { async settleMvuUpdate({ command, baselineVariables }) {
      commands.push(command)
      if (commands.length === 1) return { deferred: true, deferredReason: 'runtime-busy' }
      const ops = JSON.parse(command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])
      const trust = ops.reduce((value, op) => op.op === 'delta' ? value + op.value : op.value, baselineVariables.stat_data.trust)
      return { updated: true, variables: { stat_data: { trust } } }
    } }
  })
  const pending = await module.settleVariables({ ...input, onSubmission: value => { saved = value } })
  assert.equal(pending.receipt.status, 'pending')
  assert.deepEqual(pending.submission, { operations })
  assert.deepEqual(saved, pending.submission)
  const resumed = await module.resumeVariables({ ...input, submission: pending.submission })
  assert.equal(resumed.receipt.status, 'updated')
  assert.equal(commands[1], commands[0])
  assert.equal(resumed.variables.stat_data.trust, 52)
})

test('分段补交后执行器连续两次暂缓，重投时保留通过项、修正项和规则补记', async () => {
  const submissions = [], commands = []
  const ruling = { backfill: true, spent: 20 }
  let checks = 0, firstReply
  const input = {
    operationId: 'purchase', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '已结账，提走两箱货物。',
    currentVariables: { stat_data: { balance: 100, paid: false, boxes: 0 } },
    variableLimits: validateMvuLimits({ boxes: 0, $meta: { limits: { boxes: { integer: true } } } }).normalized,
    onSubmission: value => submissions.push(value),
    backfillTools: [{
      definition: { name: 'checkout' }, results: [], owns: ['/stat_data/balance'],
      run() { checks++; return ruling },
      settle(results) {
        assert.equal(results.length, 1)
        return { tool: 'checkout', operations: [{ op: 'delta', path: '/stat_data/balance', value: -JSON.parse(results[0]).spent }] }
      }
    }]
  }
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      const submit = operations => onToolCall({ name: 'mvu_submit_update', arguments: { operations } })
      const boxes = value => ({ op: 'replace', path: '/stat_data/boxes', valueJson: String(value) })
      await onToolCall({ name: 'checkout', arguments: {} })
      firstReply = JSON.parse(await submit([{ op: 'replace', path: '/stat_data/paid', valueJson: 'true' }, boxes(1.5)]))
      await submit([boxes(2)])
      return { text: '' }
    } },
    runtime: { async settleMvuUpdate({ baselineVariables, command, validate }) {
      commands.push(command)
      if ([2, 3].includes(commands.length)) return { deferred: true, deferredReason: 'runtime-busy' }
      const variables = structuredClone(baselineVariables)
      for (const op of JSON.parse(command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])) {
        const key = op.path.slice(1)
        if (op.op === 'delta') variables.stat_data[key] += op.value
        else variables.stat_data[key] = op.value
      }
      const validation = await validate({ before: baselineVariables, after: variables })
      if (validation.failures.length) return { rejected: true, retryable: true, validation, variables: baselineVariables }
      return { updated: true, validation, variables }
    } }
  })
  let result = await module.settleVariables(input)
  assert.equal(firstReply.segmented, true)
  assert.deepEqual(firstReply.kept, ['/stat_data/paid'])
  const delivery = submissions.at(-1)
  assert.deepEqual(delivery.operations, [
    { op: 'replace', path: '/stat_data/paid', value: true },
    { op: 'replace', path: '/stat_data/boxes', value: 2 }
  ])
  assert.deepEqual(delivery.toolBackfill, { checkout: [JSON.stringify(ruling)] })
  for (let i = 0; i < 2; i++) {
    assert.equal(result.receipt.status, 'pending')
    assert.deepEqual(result.variables, input.currentVariables)
    assert.deepEqual(result.submission, delivery)
    result = await module.resumeVariables({ ...input, submission: result.submission })
  }
  assert.equal(result.receipt.status, 'updated')
  assert.deepEqual(result.variables.stat_data, { balance: 80, paid: true, boxes: 2 })
  assert.deepEqual(commands.slice(2), [commands[1], commands[1]])
  assert.equal(checks, 1)
})

test('规则工具失败要求整批重交时，反馈保留模型调节前的提交值', async () => {
  const price = '/stat_data/price'
  const count = '/stat_data/count'
  let feedback
  const module = createMvuSettlementModule({
    model: { async run({ onToolCall }) {
      feedback = JSON.parse(await onToolCall({
        name: 'mvu_submit_update', arguments: { operations: [{ op: 'replace', path: price, value: 10 }] }
      }))
      return { text: '' }
    } },
    runtime: { async settleMvuUpdate({ baselineVariables, command, validate }) {
      const operations = JSON.parse(command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])
      assert.equal(operations.find(op => op.path === '/price').value, 5)
      // The card script discards the price write, and the rule tool's count also fails validation.
      const candidate = { stat_data: { price: 100, count: 1.5 } }
      const validation = await validate({ before: baselineVariables, after: candidate })
      return { rejected: true, retryable: true, validation, variables: baselineVariables }
    } }
  })
  await module.settleVariables({
    operationId: 'price', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '买了一箱货。', currentVariables: { stat_data: { price: 100, count: 0 } },
    toolResults: [{ tool: 'checkout', operations: [{ op: 'replace', path: count, value: 1.5 }] }],
    variableLimits: validateMvuLimits({ count: 0, $meta: { limits: { count: { integer: true } } } }).normalized,
    mvuControllers: [{
      owner: 'shop', name: 'discount',
      modulate: ({ llmOperations }) => ({ operations: llmOperations.map(op => ({ ...op, value: op.value / 2 })) })
    }]
  })
  assert.equal(feedback.segmented, undefined)
  assert.equal(feedback.retryable, true)
  assert.ok(feedback.failures.some(failure => failure.path === count && failure.segment === 'rules'))
  assert.deepEqual(feedback.rejectedOperations, [{ operation: 'replace', path: price, submittedJson: '10', observedJson: '100' }])
})
test('数字与文本互换同样退回重提：漏了引号的 1999 不会悄悄存成数字，文本也进不了数字字段', async () => {
  // 票号 is empty, so only the MVU schema knows its elements are text.
  const currentVariables={stat_data:{年份:'2024',金币:10,票号:[]},schema:{type:'object',properties:{年份:{type:'string'},金币:{type:'number'},票号:{type:'array',elementType:{type:'string'}}}}}
  async function settle(wrong, right) {
    const feedback=[], dispatched=[]
    const module=createMvuSettlementModule({maxAttempts:2,
      model:{async run(input){
        for (const operation of [wrong, right]) feedback.push(JSON.parse(await input.onToolCall({name:'mvu_submit_update',arguments:{operations:[operation]}})))
        return {text:''}
      }},
      runtime:{async settleMvuUpdate(request){
        dispatched.push(...JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1]))
        return {updated:true,context:{messages:[{variables:{stat_data:{年份:'1999',金币:12,票号:['7']}}}]}}
      }}
    })
    await module.settleVariables({operationId:'kinds',chatId:'c',branchId:'b',basedOnRevision:1,sessionId:'s',messageId:0,swipeId:0,storyText:'年份改成 1999，收下 12 枚金币和 7 号票。',currentVariables})
    assert.equal(feedback[0].ok,false);assert.equal(feedback[0].retryable,true)
    assert.equal(feedback[1].ok,true)
    return {error:feedback[0].error,dispatched}
  }
  const year=await settle({op:'replace',path:'/stat_data/年份',valueJson:'1999'},{op:'replace',path:'/stat_data/年份',valueJson:'"1999"'})
  assert.match(year.error,/\/stat_data\/年份 当前是文本，提交的是数字；文本值要带 JSON 双引号，valueJson 写 "1999"/)
  assert.deepEqual(year.dispatched,[{op:'replace',path:'/年份',value:'1999'}])
  const coins=await settle({op:'replace',path:'/stat_data/金币',valueJson:'"12%"'},{op:'replace',path:'/stat_data/金币',valueJson:'12'})
  assert.match(coins.error,/\/stat_data\/金币 当前是数字，提交的是文本；数字不带引号/)
  assert.deepEqual(coins.dispatched,[{op:'replace',path:'/金币',value:12}])
  const ticket=await settle({op:'insert',path:'/stat_data/票号/-',valueJson:'7'},{op:'insert',path:'/stat_data/票号/-',valueJson:'"7"'})
  assert.match(ticket.error,/\/stat_data\/票号\/- 的列表元素 当前是文本，提交的是数字/)
  assert.equal(ticket.dispatched[0].value,'7')
})

test('valueJson 兼容非字符串 JSON 值，非有限/非法值报错带路径，且单次校验聚合全部错误 (#1825)', async () => {
  const description = MVU_SUBMIT_UPDATE_TOOL.parameters.properties.operations.items.properties.valueJson.description
  assert.match(description, /"999995"/)
  assert.match(description, /"false"/)

  const coerced = normalizeMvuToolSubmission({
    operations: [
      { op: 'replace', path: '/stat_data/war/round', valueJson: 12 },
      { op: 'replace', path: '/stat_data/war/active', valueJson: false },
      { op: 'replace', path: '/stat_data/war/item', valueJson: { 名称: '长剑' } },
      { op: 'replace', path: '/stat_data/war/tags', valueJson: ['a', 'b'] },
      { op: 'replace', path: '/stat_data/war/note', valueJson: null },
      { op: 'delta', path: '/stat_data/relations/间桐樱', valueJson: 3 }
    ]
  })
  assert.deepEqual(coerced.operations.map(op => op.value), [12, false, { 名称: '长剑' }, ['a', 'b'], null, 3])

  assert.throws(() => normalizeMvuToolSubmission({
    operations: [
      { op: 'replace', path: '/stat_data/war/date', valueJson: '-235:00' },
      { op: 'replace', path: '/stat_data/war/round', valueJson: undefined },
      { op: 'replace', path: '/stat_data/war/score', valueJson: Number.NaN }
    ]
  }), error => {
    assert.match(error.message, /变量操作 #1（\/stat_data\/war\/date）/)
    assert.match(error.message, /变量操作 #2（\/stat_data\/war\/round）.*JSON 编码字符串/)
    assert.match(error.message, /变量操作 #3（\/stat_data\/war\/score）.*数字必须有限/)
    return true
  })

  const currentVariables = {
    stat_data: { war: { date: '-236:00', round: 11 }, relations: { 间桐樱: 0 } },
    schema: { type: 'object', properties: { war: { type: 'object', properties: { date: { type: 'string' }, round: { type: 'number' } } }, relations: { type: 'object', properties: { 间桐樱: { type: 'number' } } } } }
  }
  const feedback = []
  const dispatched = []
  const module = createMvuSettlementModule({
    maxAttempts: 3,
    model: {
      async run(input) {
        feedback.push(JSON.parse(await input.onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/war/date', valueJson: '-235:00' },
              { op: 'replace', path: '/stat_data/war/round', valueJson: '"12回合"' },
              { op: 'replace', path: '/stat_data/relations/间桐樱', valueJson: 3 }
            ]
          }
        })))
        feedback.push(JSON.parse(await input.onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/war/date', valueJson: '"-235:00"' },
              { op: 'replace', path: '/stat_data/war/round', valueJson: 12 },
              { op: 'replace', path: '/stat_data/relations/间桐樱', valueJson: 3 }
            ]
          }
        })))
        return { text: '' }
      }
    },
    runtime: {
      async settleMvuUpdate(request) {
        dispatched.push(...JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1]))
        return { updated: true, context: { messages: [{ variables: { stat_data: { war: { date: '-235:00', round: 12 }, relations: { 间桐樱: 3 } } } }] } }
      }
    }
  })

  const settled = await module.settleVariables({
    operationId: 'issue-1825', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '时间来到 -235:00，第 12 回合，好感度 3。', currentVariables
  })
  assert.equal(feedback[0].ok, false)
  assert.equal(feedback[0].retryable, true)
  assert.match(feedback[0].error, /变量操作 #1（\/stat_data\/war\/date）/)
  assert.match(feedback[0].error, /变量操作 #2 类型不一致：\/stat_data\/war\/round.*valueJson 写 JSON 数字字符串（如 "12"）/)
  assert.doesNotMatch(feedback[0].error, /间桐樱/)
  assert.equal(feedback[1].ok, true)
  assert.equal(settled.receipt.status, 'updated')
  assert.deepEqual(dispatched, [
    { op: 'replace', path: '/war/date', value: '-235:00' },
    { op: 'replace', path: '/war/round', value: 12 },
    { op: 'replace', path: '/relations/间桐樱', value: 3 }
  ])
})

test('valueJson 多重引号编码解包：规范化文本、字符串数组与 1~3 层引号包裹的数字，保留正常引号文本 (#1858)', () => {
  const wrap = (value, layers) => {
    let text = value
    for (let i = 0; i < layers; i++) text = JSON.stringify(text)
    return text
  }

  const normalized = normalizeMvuToolSubmission({
    operations: [
      { op: 'delta', path: '/stat_data/玩家/声望', valueJson: wrap('3', 1) },
      { op: 'delta', path: '/stat_data/玩家/体格', valueJson: wrap('-2.5', 2) },
      { op: 'delta', path: '/stat_data/玩家/灵力', valueJson: wrap('10', 3) },
      { op: 'replace', path: '/stat_data/剧情/当前时段', valueJson: wrap('清晨 约06:00', 2) },
      { op: 'replace', path: '/stat_data/剧情/当前相处', valueJson: wrap('', 2) },
      { op: 'replace', path: '/stat_data/剧情/地点', valueJson: wrap('妖怪之山', 3) },
      { op: 'replace', path: '/stat_data/剧情/备注', valueJson: wrap('', 3) },
      { op: 'replace', path: '/stat_data/剧情/标签', valueJson: JSON.stringify([wrap('清晨', 1), wrap('', 1), wrap('妖怪之山', 2)]) },
      // Normal text containing quotes must remain intact.
      { op: 'replace', path: '/stat_data/剧情/台词1', valueJson: JSON.stringify('他说："你好"') },
      { op: 'replace', path: '/stat_data/剧情/台词2', valueJson: JSON.stringify('"你好"他说') },
      { op: 'replace', path: '/stat_data/剧情/台词3', valueJson: JSON.stringify('"你好"和"再见"') },
      { op: 'replace', path: '/stat_data/剧情/台词4', valueJson: JSON.stringify('"第一行\n第二行"') },
      { op: 'replace', path: '/stat_data/剧情/台词5', valueJson: JSON.stringify('"') },
      { op: 'replace', path: '/stat_data/剧情/台词6', valueJson: JSON.stringify('{"k":1}') },
      { op: 'replace', path: '/stat_data/剧情/清空', valueJson: '""' },
      // Already-decoded legacy `value` must not be altered.
      { op: 'replace', path: '/stat_data/剧情/旧值', value: '"保留字面引号"' }
    ]
  })
  assert.deepEqual(normalized.operations.map(op => op.value), [
    3, -2.5, 10,
    '清晨 约06:00', '', '妖怪之山', '',
    ['清晨', '', '妖怪之山'],
    '他说："你好"', '"你好"他说', '"你好"和"再见"', '"第一行\n第二行"', '"', '{"k":1}', '',
    '"保留字面引号"'
  ])

  assert.throws(() => normalizeMvuToolSubmission({
    operations: [
      { op: 'delta', path: '/stat_data/玩家/声望', valueJson: wrap('3', 4) },
      { op: 'delta', path: '/stat_data/玩家/体格', valueJson: wrap('3点', 2) },
      { op: 'delta', path: '/stat_data/玩家/灵力', valueJson: wrap('1e999', 2) },
      { op: 'replace', path: '/stat_data/剧情/地点', valueJson: wrap('妖怪之山', 5) },
      { op: 'delta', path: '/stat_data/玩家/旧字段', value: '3' }
    ]
  }), error => {
    assert.match(error.message, /变量操作 #1（\/stat_data\/玩家\/声望）.*检测到多余外层引号/)
    assert.match(error.message, /变量操作 #2（\/stat_data\/玩家\/体格）.*检测到多余外层引号/)
    assert.match(error.message, /变量操作 #3（\/stat_data\/玩家\/灵力）.*有限数字/)
    assert.match(error.message, /变量操作 #4（\/stat_data\/剧情\/地点）.*检测到过多外层引号/)
    assert.match(error.message, /变量操作 #5（\/stat_data\/玩家\/旧字段）.*delta value 必须是有限数字/)
    return true
  })
})

test('后台结算对数字字段 1~3 层多余引号自动规范化，超层或非数字明确提示多重编码 (#1858)', async () => {
  const wrap = (value, layers) => {
    let text = value
    for (let i = 0; i < layers; i++) text = JSON.stringify(text)
    return text
  }
  const currentVariables = {
    stat_data: {
      剧情: { 当前时段: '黎明', 当前相处: '博丽灵梦', 年份: '2024', 标签: ['旧'] },
      玩家: { 声望: 10, 体格等级: 1, 分数: [5] }
    },
    schema: {
      type: 'object',
      properties: {
        剧情: {
          type: 'object',
          properties: {
            当前时段: { type: 'string' },
            当前相处: { type: 'string' },
            年份: { type: 'string' },
            标签: { type: 'array', elementType: { type: 'string' } }
          }
        },
        玩家: {
          type: 'object',
          properties: {
            声望: { type: 'number' },
            体格等级: { type: 'number' },
            灵力: { type: 'number' },
            分数: { type: 'array', elementType: { type: 'number' } }
          }
        }
      }
    }
  }

  // Happy path: 1~3 extra quote layers on numeric fields (replace/add/insert/array) & multi-encoded text settle in one shot.
  const dispatched = []
  const module = createMvuSettlementModule({
    maxAttempts: 3,
    model: {
      async run(input) {
        const res = JSON.parse(await input.onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/剧情/当前时段', valueJson: wrap('清晨 约06:00', 2) },
              { op: 'replace', path: '/stat_data/剧情/当前相处', valueJson: wrap('', 2) },
              { op: 'replace', path: '/stat_data/剧情/年份', valueJson: wrap('1999', 2) },
              { op: 'insert', path: '/stat_data/剧情/标签/-', valueJson: wrap('新标签', 3) },
              { op: 'replace', path: '/stat_data/玩家/声望', valueJson: wrap('13', 1) },
              { op: 'add', path: '/stat_data/玩家/体格等级', valueJson: wrap('2', 2) },
              { op: 'add', path: '/stat_data/玩家/灵力', valueJson: wrap('50', 3) },
              { op: 'replace', path: '/stat_data/玩家/分数', valueJson: JSON.stringify(['5', wrap('8', 1), wrap('12', 2)]) },
              { op: 'insert', path: '/stat_data/玩家/分数/-', valueJson: wrap('15', 2) }
            ]
          }
        }))
        assert.equal(res.ok, true)
        return { text: '' }
      }
    },
    runtime: {
      async settleMvuUpdate(request) {
        dispatched.push(...JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1]))
        return {
          updated: true,
          context: {
            messages: [{
              variables: {
                stat_data: {
                  剧情: { 当前时段: '清晨 约06:00', 当前相处: '', 年份: '1999', 标签: ['旧', '新标签'] },
                  玩家: { 声望: 13, 体格等级: 2, 灵力: 50, 分数: [5, 8, 12, 15] }
                }
              }
            }]
          }
        }
      }
    }
  })
  const settled = await module.settleVariables({
    operationId: 'issue-1858-happy', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '清晨到来，灵梦离开，声望与体格提升。', currentVariables
  })
  assert.equal(settled.receipt.status, 'updated')
  assert.deepEqual(dispatched, [
    { op: 'replace', path: '/剧情/当前时段', value: '清晨 约06:00' },
    { op: 'replace', path: '/剧情/当前相处', value: '' },
    { op: 'replace', path: '/剧情/年份', value: '1999' },
    { op: 'insert', path: '/剧情/标签/-', value: '新标签' },
    { op: 'replace', path: '/玩家/声望', value: 13 },
    { op: 'add', path: '/玩家/体格等级', value: 2 },
    { op: 'add', path: '/玩家/灵力', value: 50 },
    { op: 'replace', path: '/玩家/分数', value: [5, 8, 12] },
    { op: 'insert', path: '/玩家/分数/-', value: 15 }
  ])

  // Rejection path: 4 extra layers or double-encoded non-numeric text gives explicit extra-quotes hint.
  const feedback = []
  const rejectModule = createMvuSettlementModule({
    maxAttempts: 2,
    model: {
      async run(input) {
        feedback.push(JSON.parse(await input.onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/玩家/声望', valueJson: wrap('13', 4) },
              { op: 'replace', path: '/stat_data/玩家/体格等级', valueJson: wrap('2级', 2) },
              { op: 'replace', path: '/stat_data/玩家/分数', valueJson: JSON.stringify([wrap('5', 3)]) }
            ]
          }
        })))
        feedback.push(JSON.parse(await input.onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/玩家/声望', valueJson: '13' },
              { op: 'replace', path: '/stat_data/玩家/体格等级', valueJson: '2' },
              { op: 'replace', path: '/stat_data/玩家/分数', valueJson: '[5, 8]' }
            ]
          }
        })))
        return { text: '' }
      }
    },
    runtime: {
      async settleMvuUpdate() {
        return {
          updated: true,
          context: {
            messages: [{
              variables: {
                stat_data: {
                  ...currentVariables.stat_data,
                  玩家: { 声望: 13, 体格等级: 2, 分数: [5, 8] }
                }
              }
            }]
          }
        }
      }
    }
  })
  const retried = await rejectModule.settleVariables({
    operationId: 'issue-1858-reject', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '声望和体格提升。', currentVariables
  })
  assert.equal(feedback[0].ok, false)
  assert.equal(feedback[0].retryable, true)
  assert.match(feedback[0].error, /变量操作 #1 类型不一致：\/stat_data\/玩家\/声望.*检测到多余外层引号（多重 JSON 编码）/)
  assert.match(feedback[0].error, /变量操作 #2 类型不一致：\/stat_data\/玩家\/体格等级.*检测到多余外层引号（多重 JSON 编码）/)
  assert.match(feedback[0].error, /变量操作 #3 类型不一致：\/stat_data\/玩家\/分数 的列表元素.*检测到多余外层引号（多重 JSON 编码）/)
  assert.equal(feedback[1].ok, true)
  assert.equal(retried.receipt.status, 'updated')

  // Provider path also normalizes multi-encoded values through resumeProviderVariables.
  const providerDispatched = []
  const providerModule = createMvuSettlementModule({
    model: { async run() { assert.fail('provider must not call model') } },
    runtime: {
      async settleMvuUpdate(request) {
        providerDispatched.push(...JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1]))
        const variables = { stat_data: { ...currentVariables.stat_data, 玩家: { ...currentVariables.stat_data.玩家, 声望: 15 } } }
        return { variables, context: { messages: [{ variables }] } }
      }
    }
  })
  const providerResult = await providerModule.resumeProviderVariables({
    operationId: 'issue-1858-provider', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
    messageId: 0, swipeId: 0, storyText: '声望变为 15。', currentVariables,
    submission: { operations: [{ op: 'replace', path: '/stat_data/玩家/声望', valueJson: wrap('15', 2) }] }
  })
  assert.equal(providerResult.receipt.status, 'updated')
  assert.deepEqual(providerDispatched, [{ op: 'replace', path: '/玩家/声望', value: 15 }])
})

test('必交插件结算工具未提交时写入 receipt.missingRequiredTools，全部交齐时不增加字段 (#1899)', async () => {
  const currentVariables = { stat_data: { hp: 10 } }
  const runtime = {
    async settleMvuUpdate() {
      const variables = { stat_data: { hp: 12 } }
      return { updated: true, variables, context: { messages: [{ variables }] } }
    }
  }
  const runOnce = async (missingRequiredTools) => {
    const mod = createMvuSettlementModule({
      model: {
        async run(request) {
          await request.onToolCall({ name: 'mvu_submit_update', arguments: { operations: [{ op: 'replace', path: '/stat_data/hp', valueJson: '12' }] } })
          return { text: '', ...(missingRequiredTools ? { missingRequiredTools } : {}) }
        }
      },
      runtime
    })
    return mod.settleVariables({
      operationId: 'issue-1899-receipt', chatId: 'c', branchId: 'b', basedOnRevision: 1, sessionId: 's',
      messageId: 0, swipeId: 0, storyText: '体力恢复。', currentVariables
    })
  }
  const missing = await runOnce(['narrative_anchor_submit'])
  assert.equal(missing.receipt.status, 'updated')
  assert.deepEqual(missing.receipt.missingRequiredTools, ['narrative_anchor_submit'])
  const clean = await runOnce(undefined)
  assert.equal(clean.receipt.status, 'updated')
  assert.equal(Object.hasOwn(clean.receipt, 'missingRequiredTools'), false)
})
