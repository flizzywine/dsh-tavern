import assert from 'node:assert/strict'
import test from 'node:test'
import { compileMvuDerivedGraph } from '../tavern-plugin/lib/domain/mvu-derived-graph.js'
import { createMvuWriteGate } from '../tavern-plugin/lib/domain/mvu-write-gate.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'
import { applyJsonChanges } from '../tavern-plugin/lib/domain/json-mutation.js'
import { variableUpdateFor, variableUpdateText } from '../tavern-plugin/lib/domain/variable-update.js'
import { MVU_HIDDEN_SENTINEL } from '../tavern-plugin/lib/domain/mvu-visibility.js'
import { currentMvuPanelFloor } from '../tavern-plugin/lib/domain/mvu-panel-derived.js'
import { readMvuVariableFloor } from '../tavern-plugin/lib/domain/mvu-variable-editor.js'
import { createScopedMessages } from '../tavern-plugin/lib/domain/scoped-messages.js'
import { projectTavernHelperContext } from '../tavern-plugin/lib/domain/tavern-helper-context.js'

const start = { 仓库: { 箱数: 1, 件数: 6 }, 满载: false, 已解锁: false, 备注: '' }
const count = { onPanelEdit: true, deps: ['/仓库/箱数'], compute: ({ get }) => get('/仓库/箱数') * 6 }
const boxes = n => ({ ...start, 仓库: { ...start.仓库, 箱数: n } })
const rules = {
  '/满载': { onPanelEdit: true, deps: ['/仓库/件数'], compute: ({ get }) => get('/仓库/件数') >= 12 },
  '/仓库/件数': count,
  '/已解锁': { deps: ['/满载'], compute: assert.fail }
}

function panel({ derived = rules, visibility, limits, controller = {}, patchChat, afterSave } = {}) {
  const floor = stat_data => ({ stat_data: structuredClone(stat_data), schema: {} })
  const chat = { id: 'chat', sessionId: 's', cardPath: 'example.json', mode: 'story', mvu: { enabled: true },
    _storageRevision: 2, tavernHelperLifecycleRevision: 0,
    messages: [{ role: 'assistant', turn: 1, swipeId: 0, variables: [floor(start)] }] }
  const resolveChat = async () => structuredClone(chat)
  const writeChat = async value => {
    for (const key of Object.keys(chat)) if (!Object.hasOwn(value, key)) delete chat[key]
    Object.assign(chat, structuredClone(value))
  }
  const gate = limits && createMvuWriteGate({ limits: validateMvuLimits({ ...start, $meta: { limits } }).normalized })
  const adapter = createTavernScriptHostAdapter({
    resolveChat, writeChat, patchChat,
    readCard: async () => ({}), worldBooks: { bound: async () => null }, scriptDispatch: {},
    variableGate: async () => gate
  })
  const handlers = createTemplateHandlers({
    chatForSession: resolveChat, readCardExtensions: async () => ({ mvuVisibility: visibility }),
    chatHeaderForSession: async () => ({ ...await resolveChat(), messages: [] }),
    updateChat: async (_id, fn) => fn(chat),
    tavernScriptHostAdapter: { async updateVariables(...args) {
      const result = await adapter.updateVariables(...args)
      await afterSave?.()
      return result
    } },
    mvuControllersFor: async () => [{
      owner: 'test', name: 'stock', derivedGraph: compileMvuDerivedGraph(derived),
      tick: assert.fail, modulate: assert.fail, derive: assert.fail, ...controller
    }]
  })
  const saved = () => chat.messages[0].variables[0].stat_data
  const edit = (data, before = saved(), { swipeId = 0, messageId = 0, turn = 1 } = {}) => handlers.updateMvuPanelVariables({
    sessionId: 's', option: { type: 'message', message_id: messageId, swipe_id: swipeId }, expectedLifecycleRevision: 0,
    variables: floor(data), variableUpdate: { afterTurn: turn, before: structuredClone(before) }
  })
  return { saved, chat, edit, handlers, writeChat }
}

test('面板保存后按依赖顺序更新，返回实际值，不执行结算和未选用的剧情条件', async () => {
  const h = panel()
  const result = await h.edit(boxes(2))
  assert.deepEqual(h.saved(), { ...start, 仓库: { 箱数: 2, 件数: 12 }, 满载: true })
  assert.deepEqual(result.variables.stat_data, h.saved())
  assert.deepEqual(h.chat.variableUpdate.changes.map(c => c.path), [['仓库', '箱数']])
})

test('仅在输入发生有效变化且 when 成立时重算，未改变的结果不向下传播', async () => {
  const calls = []
  const h = panel({ derived: {
    ...rules,
    '/仓库/件数': { ...count, when: ({ get }) => get('/仓库/箱数') !== 2, compute() { calls.push('件数'); return 6 } },
    '/满载': { ...rules['/满载'], compute: assert.fail }
  } })
  await h.edit({ ...start, 备注: '开门' })
  await h.edit(boxes(2))
  assert.deepEqual(calls, [])
  await h.edit(boxes(3))
  assert.deepEqual(calls, ['件数'])
  assert.equal(h.saved().满载, false)
})

test('先限幅后推导，显式允许的前台变化采用保存结果', async () => {
  const h = panel({ controller: { hideCodeUpdatesFromForeground: false, foregroundVisible: ['/仓库/件数'] },
    limits: { '仓库/箱数': { min: 0, max: 3, clamp: true } } })
  const r = await h.edit(boxes(9))
  assert.equal(r.clamped.length, 1)
  assert.deepEqual(h.saved().仓库, { 箱数: 3, 件数: 18 })
  assert.deepEqual(h.chat.variableUpdate.changes.map(c => c.to), [3, 18])
})

test('二次校验不通过、回调失败、未声明读取都不留下半次编辑', async () => {
  for (const options of [
    { limits: { '仓库/件数': { max: 10 } } },
    { limits: { '仓库/件数': { max: 10, clamp: true } } },
    ...[() => { throw Error('内部数据') }, ({ get }) => get('/备注'), async () => 12, () => NaN]
      .map(compute => ({ derived: { '/仓库/件数': { ...count, compute } } }))
  ]) {
    const h = panel(options)
    await assert.rejects(h.edit(boxes(2)), /^Error: 变量未保存，请检查卡片的面板派生规则。$/)
    assert.deepEqual(h.saved(), start)
    assert.equal(h.chat.variableUpdate, undefined)
  }
})

test('隐藏派生值在存档中更新，不进入编辑回包和下一轮提示', async () => {
  const h = panel({ visibility: { '/仓库/件数': 'unlisted' }, controller: {
    hideCodeUpdatesFromForeground: false, foregroundVisible: ['/仓库/件数'] } })
  const r = await h.edit({ ...start, 仓库: { 箱数: 2 } }, { ...start, 仓库: { 箱数: 1 } })
  assert.equal(h.saved().仓库.件数, 12)
  assert.doesNotMatch(JSON.stringify([r, h.chat.variableUpdate]), /件数|12/)
})

test('保存后分开返回公开档位和编辑占位符，不返回隐藏原值', async () => {
  const h = panel({ visibility: { '/仓库/件数': { mode: 'tiered', tiers: [[0, '低'], [10, '高']] } } })
  const result = await h.edit(boxes(2))
  assert.equal(h.saved().仓库.件数, 12)
  assert.equal(result.displayData.仓库.件数, '高')
  assert.equal(result.variables.stat_data.仓库.件数, MVU_HIDDEN_SENTINEL)
  assert.doesNotMatch(JSON.stringify(result), /12/)
  const edit = { ...result.variables.stat_data, 备注: '复核' }
  assert.equal((await h.edit(edit, result.variables.stat_data)).updated, true)
  assert.equal(h.saved().仓库.件数, 12)
})

for (const patch of [false, true]) {
  test((patch ? '局部提交' : '整局保存') + '时先提交的请求后返回，正文提示仍与最新存档和可见性一致', async () => {
    const firstCommitted = Promise.withResolvers()
    const release = Promise.withResolvers()
    let saves = 0
    const h = panel({
      visibility: { '/仓库/件数': { mode: 'unlisted', revealWhen: { path: '/已解锁', equals: true } } },
      controller: { hideCodeUpdatesFromForeground: false, foregroundVisible: ['/仓库/件数'] },
      patchChat: patch ? async (id, revision, changes) => {
        assert.equal(revision, h.chat._storageRevision)
        const next = applyJsonChanges(h.chat, changes)
        await h.writeChat({ ...next, _storageRevision: revision + 1 })
        return { id, _storageRevision: revision + 1 }
      } : undefined,
      async afterSave() {
        if (++saves !== 1) return
        firstCommitted.resolve(structuredClone(h.chat.variableUpdate))
        await release.promise
      }
    })
    h.saved().已解锁 = true
    const first = h.edit({ ...boxes(2), 已解锁: true })
    const firstUpdate = await firstCommitted.promise
    try {
      await h.edit({ ...h.saved(), 仓库: { 箱数: 3, 件数: 12 }, 已解锁: false })
    } finally {
      release.resolve()
      await first
    }
    assert.deepEqual(h.saved().仓库, { 箱数: 3, 件数: 18 })
    const update = variableUpdateFor(h.chat)
    assert.doesNotMatch(variableUpdateText(update), /件数|12|18/)
    assert.deepEqual(update.changes.find(c => c.path.includes('箱数')), { path: ['仓库', '箱数'], from: 1, to: 3 })
    assert.equal(firstUpdate.changes.find(c => c.path.includes('件数')).to, 12)
    await h.edit({ ...start, 仓库: { 箱数: 1, 件数: 18 }, 已解锁: true })
    assert.equal(h.chat.variableUpdate, undefined)
  })
}

test('过期快照或候选回复不覆盖存档', async () => {
  const h = panel()
  await h.edit(boxes(2))
  assert.equal((await h.edit(boxes(4), start)).stale, true)
  assert.equal((await h.edit(boxes(4), h.saved(), { swipeId: 1 })).stale, true)
  assert.equal(h.saved().仓库.件数, 12)
})

test('不完整的面板请求不能绕过当前楼层检查直接写入', async () => {
  const h = panel()
  const option = { type: 'message', message_id: 0, swipe_id: 0 }
  for (const patch of [{ variables: {} }, { eventId: 'pending' }, { option: { message_id: 0 } }]) {
    const result = await h.handlers.updateMvuPanelVariables({
      sessionId: 's', option, variables: { stat_data: boxes(2) }, variableUpdate: { afterTurn: 1, before: start }, ...patch
    })
    assert.deepEqual(result, { updated: false, stale: true })
    assert.deepEqual(h.saved(), start)
  }
})

test('换楼后拒绝旧面板，连同轮同值的旧楼也不执行重算', async () => {
  for (const turn of [1, 2]) {
    let calls = 0
    const h = panel({ derived: { '/仓库/件数': { ...count, compute(ctx) { calls++; return count.compute(ctx) } } } })
    const old = structuredClone(h.saved())
    h.chat.messages.push({ role: 'user', text: '继续' }, { ...structuredClone(h.chat.messages[0]), turn })
    h.chat._storageRevision++
    assert.deepEqual(await h.edit(boxes(2), old), { updated: false, stale: true })
    assert.equal(calls, 0)
    assert.equal(h.chat.variableUpdate, undefined)
    const floor = readMvuVariableFloor(projectTavernHelperContext(h.chat), turn)
    assert.equal((await h.edit(boxes(2), floor.statData, floor)).updated, true)
    assert.deepEqual(h.saved(), old)
    assert.equal(h.chat.messages[2].variables[0].stat_data.仓库.件数, 12)
    assert.equal(calls, 1)
  }
})

test('当前楼层无数据或正在生成时不能回写历史楼层，旧轮次不能写入复用的楼层编号', async () => {
  const h = panel()
  h.chat.messages.push({ role: 'assistant', turn: 2, placeholder: true })
  assert.equal((await h.edit(boxes(2))).stale, true)
  assert.equal(currentMvuPanelFloor(h.chat, { forPrompt: true }).turn, 1)
  h.chat.messages[1].regenerationDiscarded = true
  assert.equal(currentMvuPanelFloor(h.chat, { forPrompt: true }), null)
  h.chat.messages[1] = { role: 'assistant', turn: 2 }
  assert.equal((await h.edit(boxes(2))).stale, true)
  assert.equal(currentMvuPanelFloor(h.chat, { forPrompt: true }), null)
  h.chat.messages.shift()
  h.chat.messages[0].variables = [{ stat_data: structuredClone(start), schema: {} }]
  assert.equal((await h.edit(boxes(2))).stale, true)
  assert.deepEqual(h.saved(), start)
})

test('旧开场按第一轮处理，尾部用户输入不影响当前候选回复', async () => {
  const h = panel()
  const opening = h.chat.messages[0]
  delete opening.turn
  opening.greeting = true
  opening.variables.push(structuredClone(opening.variables[0]))
  opening.swipeId = 1
  h.chat.messages.push({ role: 'user', placeholder: true })
  const floor = readMvuVariableFloor(projectTavernHelperContext(h.chat), 1)
  assert.equal((await h.edit(boxes(2))).stale, true)
  assert.equal((await h.edit(boxes(2), floor.statData, floor)).updated, true)
  assert.deepEqual(h.saved(), start)
  assert.equal(h.chat.messages[0].variables[1].stat_data.仓库.件数, 12)
  assert.equal(h.chat.variableUpdate.afterTurn, 1)
})

test('同轮隐藏的助手楼覆盖面板映射，不能改写它下方的旧楼', async () => {
  const h = panel()
  h.chat.messages.push({ role: 'tavern-helper', tavernRole: 'assistant', turn: 1, tavernHidden: true })
  assert.equal(readMvuVariableFloor(projectTavernHelperContext(h.chat), 1), null)
  assert.equal((await h.edit(boxes(2))).stale, true)
  assert.deepEqual(h.saved(), start)
})

test('长对话窗口保留原楼号，遇到缺页或未加载楼层不向前回退', () => {
  const row = { role: 'assistant', turn: 5001, messageUid: 'current', variables: [{ stat_data: start }] }
  const id = 10000
  const tail = [[id, row], [id + 1, { role: 'user', text: '继续' }]]
  const messages = createScopedMessages(id + 2, tail, assert.fail)
  assert.deepEqual(currentMvuPanelFloor({ messages }), {
    messageId: id, messageUid: 'current', turn: 5001, swipeId: 0, variables: row.variables[0], statData: start
  })
  const gap = createScopedMessages(id + 3, tail)
  assert.equal(currentMvuPanelFloor({ messages: gap }), null)
  gap[id + 2] = { stub: true }
  assert.equal(currentMvuPanelFloor({ messages: gap }, { forPrompt: true }), null)
})

test('未选用的中间值保持当前进度，只有声明的依赖变化才触发下游', async () => {
  const h = panel({ derived: {
    '/仓库/件数': { ...count, onPanelEdit: false, compute: assert.fail },
    '/满载': { onPanelEdit: true, deps: ['/仓库/件数', '/备注'],
      compute: ({ get }) => get('/仓库/件数') === 6 && get('/备注') === '小箱' }
  } })
  await h.edit(boxes(3))
  assert.deepEqual(h.saved(), boxes(3))
  await h.edit({ ...boxes(4), 备注: '小箱' })
  assert.equal(h.saved().满载, true)
})

test('直接修改按原权限保存，同时修改来源和结果时拒绝冲突', async () => {
  const h = panel()
  await h.edit({ ...start, 仓库: { 箱数: 1, 件数: 7 } })
  assert.equal(h.saved().仓库.件数, 7)
  await assert.rejects(h.edit({ ...start, 仓库: { 箱数: 3, 件数: 5 } }), /请只修改来源/)
  assert.deepEqual(h.saved().仓库, { 箱数: 1, 件数: 7 })
  await h.edit({ ...start, 仓库: { 箱数: 3, 件数: 18 } })
  assert.equal(h.saved().满载, true)
})

test('数组里的内部结果不随整组变更送入前台', async () => {
  const h = panel({ derived: { '/清单/0/件数': count } })
  h.saved().清单 = [{ 件数: 6 }]
  await h.edit({ ...boxes(2), 清单: [{ 件数: 6 }] })
  assert.equal(h.saved().清单[0].件数, 12)
  assert.deepEqual(h.chat.variableUpdate.changes.map(c => c.path), [['仓库', '箱数']])
})

test('数组元素全部隐藏时，占位符仍可用于下一次编辑的基线', async () => {
  const h = panel({ derived: { '/清单/0/件数': count }, visibility: { '/清单/*/件数': 'unlisted' } })
  h.saved().清单 = [{ 件数: 6 }]
  const before = { ...start, 清单: [MVU_HIDDEN_SENTINEL] }
  const first = await h.edit({ ...boxes(2), 清单: before.清单 }, before)
  assert.equal(first.updated, true)
  assert.deepEqual(first.variables.stat_data.清单, before.清单)
  const second = await h.edit({ ...boxes(3), 清单: before.清单 }, first.variables.stat_data)
  assert.equal(second.updated, true)
  assert.equal(h.saved().清单[0].件数, 18)
  assert.doesNotMatch(JSON.stringify([second, h.chat.variableUpdate]), /12|18/)
})

test('结果必须是已存在的同类型数据，不能借数组长度删除条目', async () => {
  for (const path of ['/清单/length', '/不存在', '/满载']) {
    const h = panel({ derived: { [path]: { ...count, compute: () => 0 } } })
    h.saved().清单 = [1, 2]
    await assert.rejects(h.edit({ ...boxes(2), 清单: [1, 2] }), /变量未保存/)
    assert.deepEqual(h.saved(), { ...start, 清单: [1, 2] })
  }
})

test('读取会话隐藏设置，保留实际存档的非编辑字段', async () => {
  const h = panel()
  h.chat.mvu.visibility = { '/仓库/件数': 'unlisted' }
  h.chat.messages[0].variables[0].schema = { 仓库: 'object' }
  const result = await h.edit({ ...start, 仓库: { 箱数: 2 } }, { ...start, 仓库: { 箱数: 1 } })
  assert.deepEqual(h.chat.messages[0].variables[0].schema, { 仓库: 'object' })
  assert.equal(h.saved().仓库.件数, 12)
  assert.doesNotMatch(JSON.stringify(result), /件数|12/)
})

test('快照卡在条件变化时按新状态回显，撤回已隐藏的待发通知', async () => {
  const h = panel({ visibility: { '/仓库/件数': { mode: 'unlisted', revealWhen: { path: '/已解锁', equals: true } } },
    controller: { hideCodeUpdatesFromForeground: false, foregroundVisible: ['/仓库/件数'] } })
  delete h.chat.cardPath
  h.chat.cardDefinitionSnapshot = {}
  h.saved().已解锁 = true
  await h.edit({ ...boxes(2), 已解锁: true })
  assert.ok(h.chat.variableUpdate.changes.some(c => c.path.includes('件数')))
  const r = await h.edit({ ...h.saved(), 已解锁: false })
  assert.doesNotMatch(JSON.stringify([r, h.chat.variableUpdate]), /件数|12/)
  assert.equal(h.saved().仓库.件数, 12)
})

test('提交版本冲突时不把计算结果套用到其他版本', async () => {
  let attempts = 0
  const h = panel({ patchChat: async () => { attempts++; return null } })
  await assert.rejects(h.edit(boxes(2)), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
  assert.equal(attempts, 1)
  assert.deepEqual(h.saved(), start)
  assert.equal(h.chat.variableUpdate, undefined)
})

test('JSON 新增或删除字段时，提示与楼层写入同一份可序列化的变更', async () => {
  const h = panel({ patchChat: async (id, revision, changes) => {
    assert.deepEqual(JSON.parse(JSON.stringify(changes)), changes)
    assert.ok(changes.some(c => c.path[0] === 'variableUpdate'))
    assert.ok(changes.some(c => c.path[0] === 'messages'))
    const next = applyJsonChanges(h.chat, changes)
    await h.writeChat({ ...next, _storageRevision: revision + 1 })
    return { id, _storageRevision: revision + 1 }
  } })
  const data = { ...start, 货位: '甲' }
  delete data.备注
  await h.edit(data)
  const text = variableUpdateText(variableUpdateFor(h.chat))
  assert.match(text, /货位：（无） → 甲/)
  assert.match(text, /备注： → （无）/)
})

test('旧声明、脚本写入保持原行为，错误选项在注册时拒绝', async () => {
  const legacy = panel({ derived: { '/仓库/件数': { deps: count.deps, compute: assert.fail } } })
  await legacy.edit(boxes(2))
  assert.deepEqual(legacy.saved(), boxes(2))
  const h = panel()
  await h.handlers.updateTavernHelperVariables({ sessionId: 's', option: { type: 'message', message_id: 0 },
    variables: { stat_data: boxes(2), schema: {} } })
  assert.deepEqual(h.saved(), boxes(2))
  for (const entry of [{ ...count, onPanelEdit: 'true' }, { ...count, deps: [] }]) {
    assert.throws(() => compileMvuDerivedGraph({ '/仓库/件数': entry }), /onPanelEdit/)
  }
})
