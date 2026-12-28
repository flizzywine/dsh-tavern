import { createHistoryRecall } from '../tavern-plugin/lib/domain/history-recall.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'
import { createDirectorGuideQueues } from '../tavern-plugin/lib/domain/director-guide-queue.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createSpeakerColorWriter } from '../tavern-plugin/lib/domain/stage-speaker-colors.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { applyMvuSettlementEffect } from '../tavern-plugin/lib/domain/mvu-settlement-effect.js'
import { createTurnOrchestrator } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createForegroundFrameBuilder } from '../tavern-plugin/lib/domain/agent-input-frame.js'

function harness(initial) {
  let value = initial === undefined ? undefined : structuredClone(initial)
  let tail = Promise.resolve()
  const data = {
    async readJson() { return value === undefined ? undefined : structuredClone(value) },
    async updateJson(_path, updater) {
      const current = tail.then(async function () {
        const next = await updater(value === undefined ? undefined : structuredClone(value))
        if (next !== undefined) value = structuredClone(next)
        return value === undefined ? undefined : structuredClone(value)
      })
      tail = current.catch(function () {})
      return await current
    },
    async remove() { value = undefined }
  }
  const persistence = createChatPersistence({ data, now: function () { return 1000 } })
  return { persistence, stored: function () { return structuredClone(value) } }
}

function message() {
  return { role: 'assistant', turn: 1, text: '正文', sourceText: '正文', swipes: ['正文'], swipeId: 0,
    variables: [{ stat_data: { hp: 10 }, schema: {} }], displayRuntime: { frames: [{ capturedAt: 1, dom: 'old' }] } }
}

for (const stale of [false, true]) test('正文提交消费最新模板输入且拒绝剧情版本变化：stale=' + stale, async () => {
  const app = harness({id:'chat-1',sessionId:'s',mode:'story',cardPath:'card.json',messages:[],_storageRevision:1,
    mvu:{enabled:true,owner:'official'}})
  let renderDuringCommit = false
  const turns = createTurnOrchestrator({
    store: {
      async chatForSession() {
        const snapshot = await app.persistence.read('chat-1')
        if (renderDuringCommit) {
          renderDuringCommit = false
          await app.persistence.update('chat-1', current => {
            current.promptTemplateInput.message.tavernPluginData.template_rendered = {hash:'rendered-input',swipe:0}
            // 同一分支上推进 revision 只是后台写入；换成另一条分支才是剧情换了。
            if (stale) { current.timeline.revision++; current.timeline.branchId = 'other-branch' }
            return current
          }, {source:'prompt-template.state'})
        }
        return snapshot
      },
      readCard: async () => ({name:'Card'}),
      writeChat: app.persistence.write, updateChat: app.persistence.update
    },
    timeline:createStoryTimeline(), frameBuilder:createForegroundFrameBuilder(),
    planner:{plan:async()=>({text:'context'})},
    projectReply:text=>({sourceText:text,projectionText:text,sessionText:text,displayText:text}),
    projectUserTemplate:async ({text})=>({message:{role:'user',text,variables:[{stat_data:{hp:10}}],tavernPluginData:{}},scopes:{local:{},initial:{}}})
  })
  await turns.prepare({sessionId:'s',turn:1,userText:'continue'})
  renderDuringCommit = true
  const input = {sessionId:'s',turn:1,userText:'continue',assistantText:'reply'}
  if (stale) {
    await assert.rejects(turns.finalize(input), /剧情状态已变化/)
    assert.equal(app.stored().messages.length, 2, '过期提交被拒绝，准备阶段的占位保持待清理状态')
    assert.ok(app.stored().promptTemplateInput)
    return
  }
  const results = await Promise.all([turns.finalize(input), turns.finalize(input)])
  const result = results.find(item => !item.duplicate)
  assert.equal(results.filter(item => item.duplicate).length, 1)
  assert.equal(result.saved,true)
  const saved = app.stored()
  assert.equal(saved.messages.length,2)
  assert.equal(saved.promptTemplateInput,undefined)
  assert.deepEqual(saved.messages[0].tavernPluginData.template_rendered,{hash:'rendered-input',swipe:0})
  assert.equal(saved.messages[1].variables[0].stat_data.hp,10)
  assert.equal(saved.timeline.checkpoints.length,1)
})

for (const mutations of [false, true]) test('真实 MVU 草稿结算与显示捕获并发保存：' + (mutations ? '变量更新' : '空操作'), async () => {
  const app = harness({ id: 'chat-1', sessionId: 's', mvu: { enabled: true }, messages: [message()], _storageRevision: 1 })
  let adapter
  adapter = createTavernScriptHostAdapter({
    resolveChat: () => app.persistence.read('chat-1'), writeChat: app.persistence.write,
    readCard: async () => ({}), worldBooks: { bound: async () => null },
    scriptDispatch: { status: () => ({ ready: true }), dispatch: async (_sessionId, _name, _args, _context, work) => {
      const capture = await app.persistence.read('chat-1')
      capture.messages[0].displayRuntime.frames[0] = { capturedAt: 2, dom: 'new' }
      await app.persistence.write(capture, { source: 'display.capture', touchUpdatedAt: false })
      if (mutations) await adapter.updateVariables('s', { type: 'message', message_id: 0 }, { stat_data: { hp: 9 }, schema: {} }, 0, work.eventId)
      return { handled: true }
    } }
  })
  const receipt = await adapter.settleMvuUpdate({ operationId: 'persist-settlement-1', chatId: 'chat-1', sessionId: 's', messageId: 0, swipeId: 0,
    storyText: '正文', command: '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>' })
  assert.equal(receipt.updated, true)
  const latest = await app.persistence.read('chat-1')
  applyMvuSettlementEffect(latest, receipt.effect)
  await app.persistence.write(latest, { source: 'settlement.commit' })
  assert.equal(app.stored().messages[0].variables[0].stat_data.hp, mutations ? 9 : 10)
  assert.equal(app.stored().messages[0].displayRuntime.frames[0].dom, 'new')
  assert.equal(app.stored().messages[0].text, '正文')
})

for (const captureFirst of [true, false]) test('显示捕获与业务写入独立合并，保存顺序 captureFirst=' + captureFirst, async () => {
  const app = harness({ id: 'chat-1', messages: [message()], _storageRevision: 1 })
  const capture = await app.persistence.read('chat-1'), business = await app.persistence.read('chat-1')
  capture.messages[0].displayRuntime.frames[0].dom = 'new'
  business.messages[0].variables[0].stat_data.hp = 9
  for (const draft of captureFirst ? [capture, business] : [business, capture]) await app.persistence.write(draft)
  assert.equal(app.stored().messages[0].variables[0].stat_data.hp, 9)
  assert.equal(app.stored().messages[0].displayRuntime.frames[0].dom, 'new')
})

for (const change of ['text', 'variables', 'append', 'delete', 'reorder']) test('显示捕获不能掩盖真正的消息冲突：' + change, async () => {
  const app = harness({ id: 'chat-1', messages: [message(), { role: 'user', text: '第二条' }], _storageRevision: 1 })
  const first = await app.persistence.read('chat-1'), second = await app.persistence.read('chat-1')
  first.messages[0].variables[0].stat_data.hp = 8
  first.messages[0].displayRuntime.frames[0].dom = 'new'
  if (change === 'text') second.messages[0].text = '另一正文'
  if (change === 'variables') second.messages[0].variables[0].stat_data.hp = 9
  if (change === 'append') second.messages.push({ role: 'assistant', text: '第三条' })
  if (change === 'delete') second.messages.pop()
  if (change === 'reorder') second.messages.reverse()
  await app.persistence.write(first)
  const before = app.stored()
  await assert.rejects(app.persistence.write(second), error => error.code === 'DSH_TAVERN_CHAT_CONFLICT' && error.path === 'messages')
  assert.deepEqual(app.stored(), before)
})

for (const captureFirst of [true, false]) test('过期显示捕获不附着到已替换的正文：' + captureFirst, async () => {
  const app = harness({ id: 'chat-1', messages: [message()], _storageRevision: 1 })
  const capture = await app.persistence.read('chat-1'), replacement = await app.persistence.read('chat-1')
  capture.messages[0].displayRuntime.frames[0].dom = 'stale'
  replacement.messages[0] = { role: 'assistant', turn: 1, text: '替代正文' }
  for (const draft of captureFirst ? [capture, replacement] : [replacement, capture]) await app.persistence.write(draft)
  assert.deepEqual(app.stored().messages, replacement.messages)
})

test('真实 journal 重开后仍保留并发结算与捕获结果，原历史 revision 不变', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tavern-capture-regression-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  const original = await persistence.write({ id: 'chat-1', messages: [message()] })
  const capture = await persistence.read('chat-1'), business = await persistence.read('chat-1')
  capture.messages[0].displayRuntime.frames[0].dom = 'new'
  business.messages[0].variables[0].stat_data.hp = 9
  await persistence.write(capture, { source: 'display.capture', touchUpdatedAt: false })
  await persistence.write(business, { source: 'tavern-helper.mvu-settlement' })
  const reopened = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  const saved = await reopened.read('chat-1')
  assert.equal(saved.messages[0].variables[0].stat_data.hp, 9)
  assert.equal(saved.messages[0].displayRuntime.frames[0].dom, 'new')
  assert.deepEqual((await reopened.readRevision('chat-1', original._storageRevision)).messages, original.messages)
})

test('并发追加 Guide 保留旧插件队列和两次追加，重开后内容一致', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-guide-queue-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const open = () => createChatPersistence({ store: createChatJournalStore({ dataRoot }) })
  const persistence = open()
  const original = await persistence.write({ id: 'chat', sessionId: 's', messages: [message()] })
  const pluginData = createPluginData({ store: createProfileDataStore({ dataRoot }) })
  await pluginData.saveGame({ chatId: 'chat', owner: 'dsh-tavern-story-director', data: { queue: { items: ['旧内容'], afterTurn: 1 } } })
  const queues = createDirectorGuideQueues({
    headerForSession: async () => original, updateChat: persistence.update, pluginData, isGenerating: () => false
  })
  const results = await Promise.all(['甲', '乙'].map(text => queues.edit('s', { action: 'append', text })))
  assert.ok(results.every(result => result.ok))
  const saved = await open().read('chat')
  assert.deepEqual(saved.directorGuideQueue.pending, ['旧内容', '甲', '乙'])
  assert.deepEqual(results[1].pending, saved.directorGuideQueue.pending)
  assert.equal(saved.updatedAt, original.updatedAt)
  assert.equal(saved._storageRevision, original._storageRevision + 2)
})

test('Guide 写入按提交时的正文和生成状态校验，拒绝时不推进版本', async () => {
  const initial = { id: 'chat', sessionId: 's', messages: [message()], _storageRevision: 1,
    directorGuideQueue: { afterTurn: 1, used: [], pending: ['上一轮指引'] } }
  const app = harness(initial)
  const queues = createDirectorGuideQueues({
    headerForSession: async () => initial, updateChat: app.persistence.update, isGenerating: chat => chat.regenInProgress
  })
  await app.persistence.update('chat', chat => {
    chat.messages.push({ role: 'assistant', text: '新正文', turn: 2 })
    return chat
  })
  await assert.rejects(queues.set('s', ['新指引'], { expectedUsed: 0 }), /正文已推进/)
  assert.equal(app.stored()._storageRevision, 2)
  const saved = await queues.set('s', ['新指引'], { expectedUsed: 1 })
  assert.deepEqual(saved.used, [{ turn: 2, text: '上一轮指引' }])
  await app.persistence.update('chat', chat => ({ ...chat, regenInProgress: true }))
  const before = app.stored()
  const result = await queues.edit('s', { action: 'append', text: '迟到指引' })
  assert.equal(result.ok, false)
  assert.match(result.error, /当前正文保存/)
  assert.deepEqual(app.stored(), before)
})

test('foreground speaker colors survive reopening and stay scoped to their chat', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tavern-speaker-colors-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const open = () => createChatPersistence({store:createChatJournalStore({dataRoot:root})})
  const persistence = open()
  const writes = createChatWrites({persistence, isDeleted:()=>false, candidatesChanged(){}, syncSummary(){}, publish(){}, syncTemplates(){}, queueCompaction(){}})
  const readConfig = async () => ({characters:[{alias:'guest', name:'Guest', color:''}, {alias:'host', name:'Host', color:'#3e6daf'}]})
  const saveColors = createSpeakerColorWriter({updateHeader:writes.updateHeader, readConfig})
  const guest = {alias:'guest',name:'Guest'}
  const line = '@bubble:guest|Guest|neutral|[reply]'
  const colors = []
  for (const index of [0, 1]) {
    const id = `chat-${index}`
    await persistence.write({id,sessionId:id,mode:'story',cardPath:'card.json',messages:[]})
    let calls = 0
    const turns = createTurnOrchestrator({
      store:{chatForSession:session => persistence.read(session),readCard:async()=>({name:'Card'}),
        writeChat:persistence.write,updateChat:persistence.update},
      timeline:createStoryTimeline(),frameBuilder:createForegroundFrameBuilder(),planner:{plan:async()=>({text:'context'})},
      projectReply:text=>({sourceText:text,projectionText:text,sessionText:text,displayText:text}),
      recordSpeakerColors:async (sessionId, text) => {
        calls++
        assert.equal(text,line)
        const saved = await persistence.read(sessionId)
        assert.equal(saved.messages.at(-1).projectionText,line)
        assert.deepEqual(await saveColors(saved, [guest]), [colors[index]])
      }
    })
    const input = {sessionId:id,turn:1,userText:'continue'}
    await turns.prepare(input)
    const before = await persistence.read(id)
    assert.equal(before.temporarySpeakerColors,undefined)
    // The display requests the color before the turn is saved, while the draft still exists.
    if (index === 1) await saveColors(before, [{alias:'opening',name:'Opening'}])
    const [color] = await saveColors(before, [guest])
    assert.match(color, /^#[0-9a-f]{6}$/)
    colors.push(color)
    assert.equal((await turns.finalize({...input,assistantText:line})).saved,true)
    assert.equal(calls,1)
    const reopened = open()
    assert.equal((await reopened.read(id)).temporarySpeakerColors.guest,color)
    assert.equal((await reopened.readRevision(id,before._storageRevision)).temporarySpeakerColors,undefined)
  }
  const reopened = open()
  assert.notEqual(colors[0], colors[1])
  assert.deepEqual((await reopened.read('chat-0')).temporarySpeakerColors, {guest:colors[0]})
  assert.deepEqual(Object.keys((await reopened.read('chat-1')).temporarySpeakerColors).sort(), ['guest','opening'])
})

test('并发写入互不相交的聊天字段时保留双方结果', async function () {
  const app = harness({ id: 'chat-1', messages: [], timeline: { revision: 3 }, taskMailbox: { version: 0 }, _storageRevision: 1 })
  const foreground = await app.persistence.read('chat-1')
  const mailbox = await app.persistence.read('chat-1')
  foreground.messages.push({ role: 'assistant', text: '新正文' })
  mailbox.taskMailbox.version = 1

  await Promise.all([app.persistence.write(foreground), app.persistence.write(mailbox)])

  assert.deepEqual(app.stored().messages, [{ role: 'assistant', text: '新正文' }])
  assert.equal(app.stored().taskMailbox.version, 1)
  assert.equal(app.stored()._storageRevision, 3)
})

test('并发改写同一路径时明确拒绝旧快照覆盖', async function () {
  const app = harness({ id: 'chat-1', posture: '门边', _storageRevision: 4 })
  const first = await app.persistence.read('chat-1')
  const second = await app.persistence.read('chat-1')
  first.posture = '窗边'
  second.posture = '桌边'

  await app.persistence.write(first)
  await assert.rejects(app.persistence.write(second), function (error) {
    return error && error.code === 'DSH_TAVERN_CHAT_CONFLICT' && error.path === 'posture'
  })
  assert.equal(app.stored().posture, '窗边')
})

test('基线回收后拒绝过期 Header，允许内容一致的重试并保留显示捕获', async () => {
  const app = harness({ id: 'chat-1', posture: '门边', messages: [message()], timeline: { updatedAt: 1 }, _storageRevision: 1 })
  const stale = await app.persistence.read('chat-1')
  for (let i = 0; i < 70; i++) {
    await app.persistence.update('chat-1', current => {
      current.taskMailbox = { version: i }
      current.messages[0].displayRuntime.frames[0].dom = 'new'
      return current
    })
  }
  const latest = app.stored()
  await assert.rejects(app.persistence.write(stale), { code: 'DSH_TAVERN_CHAT_CONFLICT', path: '<baseline>' })
  assert.deepEqual(app.stored(), latest)
  Object.assign(stale, { taskMailbox: latest.taskMailbox, timeline: { updatedAt: 0 } })
  await app.persistence.write(stale)
  assert.equal(app.stored().timeline.updatedAt, 1)
  assert.equal(app.stored().messages[0].displayRuntime.frames[0].dom, 'new')
})

test('时间线同一条目被并发改成不同状态时仍然拒绝', async function () {
  const app = harness({ id: 'chat-1', timeline: { updatedAt: 1, operations: { a: { status: 'running' } } }, _storageRevision: 4 })
  const first = await app.persistence.read('chat-1')
  const second = await app.persistence.read('chat-1')
  first.timeline.operations.a.status = 'settled'; first.timeline.updatedAt = 2
  second.timeline.operations.a.status = 'failed'; second.timeline.updatedAt = 3
  await app.persistence.write(first)
  await assert.rejects(app.persistence.write(second), error => error.code === 'DSH_TAVERN_CHAT_CONFLICT' && error.path === 'timeline.operations.a.status')
})

for (const anotherToggle of [false, true]) test('复用已合并的草稿不会撤销隐藏状态或产生伪冲突：' + anotherToggle, async () => {
  const app = harness({ id: 'chat-1', messages: [], hiddenDshErrorTurns: [], _storageRevision: 1 })
  const draft = await app.persistence.read('chat-1')
  await app.persistence.update('chat-1', current => ({ ...current, hiddenDshErrorTurns: [1] }))
  draft.foregroundError = { turn: 2 }
  await app.persistence.write(draft)
  if (anotherToggle) await app.persistence.update('chat-1', current => ({ ...current, hiddenDshErrorTurns: [1, 2] }))
  draft.foregroundError = { turn: 3 }
  await app.persistence.write(draft)
  assert.deepEqual(app.stored().hiddenDshErrorTurns, anotherToggle ? [1, 2] : [1])
})

test('批量隐藏与单条恢复并发时按顺序保留最新选择及剧情', async () => {
  const { setAllFailedErrorVisibility, setFailedErrorVisibility } = await import('../tavern-plugin/lib/domain/failed-error-visibility.js')
  const app = harness({ id: 'chat-1', messages: [{ text: '正文' }], hiddenDshErrorTurns: [], _storageRevision: 1 })
  const events = [1, 2].map(turn => ({ type: 'turn/end', data: { turn, reason: { kind: 'error' } } }))
  await Promise.all([
    app.persistence.update('chat-1', chat => setAllFailedErrorVisibility(chat, events, true).chat),
    app.persistence.update('chat-1', chat => setFailedErrorVisibility(chat, events, 1, false))
  ])
  assert.deepEqual(app.stored().hiddenDshErrorTurns, [2])
  assert.deepEqual(app.stored().messages, [{ text: '正文' }])
})

test('前后台并发召回分别冷却且不覆盖彼此记录或剧情', async () => {
  const app = harness({ id: 'chat-1', messages: [message()], _storageRevision: 1 })
  const results = await Promise.all(Array.from({ length: 20 }, async (_, index) => {
    let result
    await app.persistence.update('chat-1', current => {
      result = createHistoryRecall().recall({ chat: current, turn: 1, radius: 0, trackCooldown: true, audience: index % 2 ? 'background' : 'foreground' })
      return current
    }, { source: 'history-recall', touchUpdatedAt: false })
    return result
  }))
  assert.equal(results.filter(result => result.rounds.length === 1).length, 2)
  const restored = await app.persistence.read('chat-1')
  assert.deepEqual(restored.messages, [message()])
  assert.equal(restored.historyRecallCooldowns.length, 2)
})
