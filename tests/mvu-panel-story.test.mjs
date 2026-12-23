import assert from 'node:assert/strict'
import test from 'node:test'
import { widgetChatFixture } from './fixtures/widget-variable-chat.mjs'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'
import { compileMvuDerivedGraph } from '../tavern-plugin/lib/domain/mvu-derived-graph.js'
import { panelUpdateForStory, pendingPanelUpdate } from '../tavern-plugin/lib/domain/mvu-panel-derived.js'
import { buildMvuForegroundPolicy } from '../tavern-plugin/lib/domain/mvu-foreground-visibility.js'
import { createTurnOrchestrator } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { createForegroundFrameBuilder, foregroundFrameText } from '../tavern-plugin/lib/domain/agent-input-frame.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createBoundedHistory, storyContextMessageFields } from '../tavern-plugin/lib/domain/bounded-history.js'
import { createSessionSliceReader } from '../tavern-plugin/lib/domain/session-view-reader.js'

test('面板保存后同楼脚本改值并收回可见性，正文只读取仍有效的公开变化', t => prepareStory(t, 'before'))
test('准备正文期间同楼脚本又写入，最终提示按最新存档重建', t => prepareStory(t, 'during'))
test('准备正文期间隐藏了整楼，变量未变也撤回该楼提示', t => prepareStory(t, 'hide'))
test('同一轮再次准备时只更新已失效的提示，保留其他请求内容', t => prepareStory(t, 'retry'))
test('同轮重试读取可见性期间脚本改值并隐藏派生值，仍保留无关提示', t => prepareStory(t, 'retry', { onRead: [false] }))
test('同轮重试重新读取后脚本再次写入，按最后一份存档核对值和可见性', t => prepareStory(t, 'retry', { onRead: [true, false] }))
test('重试写回缓存前脚本再次写入，版本冲突后重新核对', t => prepareStory(t, 'retry', { onPatch: 'before' }))
test('重试写回缓存后返回前又发生写入，仍按最新版本返回', t => prepareStory(t, 'retry', { onPatch: 'after' }))
test('整局更新路径也核对重试期间的写入', t => prepareStory(t, 'retry', { onRead: [false], full: true }))
test('整局更新放弃写回时重新筛选提示，不能把读到的新版本当成写入成功', t => prepareStory(t, 'retry', { onPatch: 'before', full: true }))
test('重试时存档持续变化，停止准备而不返回旧提示', t => prepareStory(t, 'conflict', { onRead: [true, false, true] }))

async function prepareStory(t, change, { onRead = [], onPatch, full = false } = {}) {
  const { db, adapter, timeline, mutate } = await widgetChatFixture(t)
  const mvuVisibility = { '/total': { mode: 'unlisted', revealWhen: { path: '/open', equals: true } } }
  const controllers = [{
    name: 'stock', owner: 'shop', hideCodeUpdatesFromForeground: false, foregroundVisible: ['/total'],
    derivedGraph: compileMvuDerivedGraph({
      '/total': { deps: ['/boxes'], onPanelEdit: true, compute: ({ get }) => get('/boxes') * 6 }
    })
  }]
  const store = {
    chatForSession: () => db.read('fixture'), writeChat: db.write, updateChat: db.update,
    chatHeaderForSession: async (sessionId, fields) => (await db.readSlice(sessionId, [], fields)).chat,
    readCard: async () => ({ name: '仓库', extensions: { dsh_tavern: { mvuVisibility } } }),
    readCardExtensions: async () => ({ mvuVisibility, regexScripts: [] }), readBoundWorldBook: async () => null
  }
  const handlers = createTemplateHandlers({
    ...store, tavernScriptHostAdapter: adapter, mvuControllersFor: async () => controllers
  })
  await mutate(chat => {
    const variables = structuredClone(chat.messages[0].variables)
    Object.assign(variables[0].stat_data, { boxes: 1, total: 6, open: true })
    chat.messages.push({ role: 'user', text: '核对库存' }, { role: 'assistant', turn: 2, text: '已核对', swipeId: 0, variables, is_hidden: false, hidden: false })
  })
  const readFloor = async () => (await db.read('fixture')).messages[2].variables[0]
  const target = { sessionId: 'fixture', option: { type: 'message', message_id: 2, swipe_id: 0 }, expectedLifecycleRevision: 0 }
  const initial = await readFloor()
  await handlers.updateMvuPanelVariables({ ...target, variableUpdate: { afterTurn: 2, before: initial.stat_data },
    variables: { ...initial, stat_data: { ...initial.stat_data, balance: 25, boxes: 2 } } })
  const saved = await readFloor()
  assert.equal(saved.stat_data.total, 12)
  assert.ok((await db.read('fixture')).variableUpdate.changes.some(c => c.path[0] === 'total' && c.to === 12))
  async function scriptWrite(open = false) {
    await handlers.updateTavernHelperVariables({ ...target,
      variables: { ...saved, stat_data: { ...saved.stat_data, boxes: 3, open } } })
    assert.deepEqual((await readFloor()).stat_data, { ...saved.stat_data, boxes: 3, open })
  }
  if (change === 'before') await scriptWrite()

  let plans = 0, retrying = false
  const planner = createContextPlanner({ prompt: () => '' })
  const links = async () => ({ fixture: 'fixture' })
  const history = createBoundedHistory({ links, readWindow: db.readWindow, pageSize: 1 })
  const orchestrator = createTurnOrchestrator({
    store: {
      ...store, writeChatHeader: db.writeHeader, readWindow: db.readWindow, readChangedSlice: db.readChangedSlice,
      async updateChat(...args) {
        if (retrying && full && onPatch === 'before') {
          onPatch = null
          await scriptWrite()
        }
        return db.update(...args)
      },
      async patchChat(...args) {
        if (!retrying || !onPatch) return db.patch(...args)
        if (onPatch === 'before') await scriptWrite()
        const result = await db.patch(...args)
        if (onPatch === 'after') await scriptWrite()
        onPatch = null
        return result
      },
      readChatSlice: createSessionSliceReader({ links, readSlice: db.readSlice }),
      async storyContextForSession(sessionId) {
        const window = await history.forSession(sessionId, {
          storyRows: 1, lastAssistant: true, lastVariables: true, messageFields: storyContextMessageFields,
          enough: rows => rows.some(row => row.role === 'assistant' && !row.placeholder)
        })
        if (!plans) assert.equal(window.from, 2)
        assert.equal(window.chat.messages[2].is_hidden, false)
        assert.equal(window.chat.messages[2].hidden, false)
        return full ? db.read('fixture') : window.chat
      },
      ...(full ? { patchChat: undefined, readChatSlice: undefined } : {})
    },
    timeline, scripts: createScriptContinuity(), frameBuilder: createForegroundFrameBuilder(),
    planner: { async plan(input) {
      plans++
      if ((change === 'during' || change === 'hide') && plans === 1) {
        assert.ok(input.variableUpdate.changes.some(c => c.path[0] === 'total'))
        if (change === 'hide') await mutate(chat => { chat.messages[2].tavernHidden = true })
        else await scriptWrite()
      }
      return planner.plan(input)
    } },
    async mvuPanelRulesFor() {
      if (retrying && onRead.length) await scriptWrite(onRead.shift())
      return { policy: buildMvuForegroundPolicy({ controllers, mvuVisibility }), visibility: mvuVisibility }
    }
  })
  const input = { sessionId: 'fixture', turn: 3, userText: '继续' }
  let { frame } = await orchestrator.prepare(input)
  if (change === 'conflict') {
    retrying = true
    await assert.rejects(orchestrator.prepare(input), { code: 'TAVERN_PREPARE_CONFLICT' })
    assert.equal(plans, 1)
    return
  }
  if (change === 'retry') {
    const initial = frame
    assert.match(foregroundFrameText(initial), /total：6 → 12/)
    if (!onRead.length) await scriptWrite(Boolean(onPatch))
    retrying = true
    frame = (await orchestrator.prepare(input)).frame
    assert.deepEqual((await readFloor()).stat_data, { ...saved.stat_data, boxes: 3, open: false })
    const other = f => f.contributions.filter(c => c.source.sectionKind !== 'variable-update')
    assert.deepEqual(other(frame), other(initial))
    assert.match(frame.context.currentStateProjection, /balance：20 → 25/)
    assert.doesNotMatch(frame.context.currentStateProjection, /boxes：|total：/)
    assert.deepEqual((await db.read('fixture')).foregroundFrames[frame.operationId], frame)
  }
  const text = foregroundFrameText(frame)
  assert.equal(plans, change === 'before' || change === 'retry' ? 1 : 2)
  if (change === 'hide') assert.doesNotMatch(text, /balance：|variable_update/)
  else assert.match(text, /balance：20 → 25/)
  assert.doesNotMatch(text, /boxes：1 → 2|total：/)
}

test('同轮切换候选或替换楼层时，即使值相同也不沿用其他回复的提示', async () => {
  const floor = { turn: 2, messageId: 0, messageUid: 'floor-a', swipeId: 0 }
  const data = { balance: 25 }
  const row = { role: 'assistant', turn: 2, messageUid: 'floor-a', variables: [{ stat_data: data }, { stat_data: data }] }
  const update = pendingPanelUpdate(null, floor, { before: { balance: 20 } }, data)
  const read = (patch, resolve = () => ({})) => panelUpdateForStory({
    messages: [{ ...row, ...patch }, { role: 'assistant', placeholder: true, turn: 3 }], variableUpdate: update
  }, resolve)
  assert.deepEqual(await read({}), update)
  assert.equal(await read({ swipeId: 1 }), null)
  assert.equal(await read({ messageUid: 'floor-b' }), null)
  assert.equal(await read({ variables: [] }), null)
  assert.equal(await read({}, () => { throw new Error('rules unavailable') }), null)
  assert.equal(await read({}, () => ({ policy: buildMvuForegroundPolicy({ controllers: [{ hideAllUpdatesFromForeground: true }] }) })), null)
})

test('脚本改值后再次编辑从脚本写入值开始，数组内任一项隐藏则不发送整组', async () => {
  const floor = { turn: 1, messageId: 0, swipeId: 0 }
  const first = pendingPanelUpdate(null, floor, { before: { boxes: 1, rows: [] } }, { boxes: 2, rows: [{ n: 4 }] })
  const before = { boxes: 3, rows: [{ n: 4 }] }
  const after = { ...before, boxes: 5 }
  const variableUpdate = pendingPanelUpdate(first, floor, { before }, after)
  const chat = { variableUpdate, messages: [{ role: 'assistant', turn: 1, variables: [{ stat_data: after }] }] }
  const visible = await panelUpdateForStory(chat, () => ({ visibility: { '/rows/0/n': { mode: 'masked' } } }))
  assert.deepEqual(visible.changes, [{ path: ['boxes'], from: 3, to: 5 }])
  assert.equal(variableUpdate.changes.length, 2)
})

test('后续玩家楼或模板已携带新快照时，正文按当前值和可见性核对提示', async () => {
  const variables = data => [{ stat_data: data, schema: {} }]
  const data = { boxes: 2, total: 12, open: true, balance: 25 }
  const variableUpdate = pendingPanelUpdate(null, { turn: 1, messageId: 0, swipeId: 0 }, { before: { ...data, boxes: 1, total: 6, balance: 20 } }, data)
  const row = { role: 'assistant', turn: 1, variables: variables(data) }
  const player = { role: 'user', variables: variables({ ...data, boxes: 3, open: false }) }
  const rules = () => ({ visibility: { '/total': { mode: 'unlisted', revealWhen: { path: '/open', equals: true } } } })
  for (const chat of [
    { messages: [row, player] },
    { messages: [row, { ...player, role: 'tavern-helper', tavernRole: 'user' }] },
    { messages: [row], promptTemplateInput: { message: player } }
  ]) {
    const result = await panelUpdateForStory({ ...chat, variableUpdate }, rules)
    assert.deepEqual(result.changes, [{ path: ['balance'], from: 20, to: 25 }])
  }
})
