import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { conversationStateAtMessage, conversationForkBoundary } from '../tavern-plugin/lib/domain/conversation-fork-point.js'

// A story Chat whose snapshots are keyed by revision, exactly like storage: here
// revision == message count and each round contributes one checkpoint.
function chain(turns, turnsOf) {
  const messages = []
  const states = new Map()
  for (let turn = 1; turn <= turns; turn++) {
    messages.push({ role: 'user', text: 'input' + turn })
    messages.push({ role: 'assistant', turn: turnsOf ? turnsOf(turn) : turn, text: 'reply' + turn, variables: [{ hp: turn }] })
    states.set(messages.length, {
      id: 'chat', sessionId: 'source', mode: 'story', _storageRevision: messages.length, settleStatus: 'done',
      messages: structuredClone(messages), timeline: { checkpoints: [] }
    })
  }
  const source = structuredClone(states.get(messages.length))
  for (let turn = 1; turn < turns; turn++) source.timeline.checkpoints.push({ turn: turn + 1, beforeRevision: 2 * turn })
  const read = async (_id, revision) => structuredClone(states.get(revision))
  return { source, states, read }
}

test('checkpoint 已含本轮输入时，向更早的提交快照回退取正文结束状态', async () => {
  const messages = []
  for (let turn = 1; turn <= 2; turn++) messages.push({ role: 'user', text: 'in' + turn }, { role: 'assistant', text: 'out' + turn })
  const make = (rows, revision) => ({ id: 'chat', sessionId: 'source', mode: 'story', settleStatus: 'done', _storageRevision: revision,
    messages: structuredClone(messages.slice(0, rows)), timeline: { checkpoints: [] } })
  const states = new Map([[2, make(2, 2)], [3, make(3, 3)], [4, make(3, 4)]])
  // The second round's checkpoint names the state after the player's input row, so the
  // first reply's own snapshot sits before it and no forward probe can reach it.
  const source = make(4, 8)
  source.timeline.checkpoints = [{ beforeRevision: 4 }]
  const selected = await conversationStateAtMessage(source, 1, async (_id, revision) => structuredClone(states.get(revision)))
  assert.equal(selected.state._storageRevision, 2)
  assert.equal(selected.state.messages.length, 2)
})

test('结算修订缺失时，历史分叉从磁盘读取仍存在的正文完成快照', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'fork-checkpoint-reopen-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const id = 'checkpoint-fallback'
  const store = createChatJournalStore({ dataRoot, newConversations: false })
  const opening = [
    { role: 'user', text: '开门' },
    { role: 'assistant', turn: 1, text: '先前修改过的正文', variables: [{ stat_data: { hp: 7 } }] },
  ]
  await store.update(id, () => ({
    id, sessionId: 'checkpoint-session', mode: 'story', _storageRevision: 2, settleStatus: 'done', messages: opening,
    variables: { stat_data: { hp: 7 } },
  }))
  await store.update(id, state => ({
    ...state,
    _storageRevision: 3,
    messages: [...state.messages, { role: 'user', text: '向前走' }, { role: 'assistant', turn: 2, text: '后来正文' }],
    variables: { stat_data: { hp: 4 } },
    timeline: { checkpoints: [{ beforeRevision: 1, afterRevision: 2, operationId: 'first' }], operations: {
      first: { settledRevision: 999 },
    } },
  }))
  // The foreground snapshot remains reachable via its checkpoint. Push it
  // beyond the bounded fallback scan so the recorded references decide.
  for (let revision = 4; revision <= 70; revision++) {
    await store.update(id, state => ({ ...state, _storageRevision: revision, title: 'Later ' + revision }))
  }
  const reopened = createChatJournalStore({ dataRoot })
  const source = await reopened.read(id)
  const resolved = await conversationStateAtMessage(source, 1, reopened.readRevision)
  assert.equal(resolved.state._storageRevision, 2)
  assert.equal(resolved.state.messages[1].text, '先前修改过的正文')
  assert.equal(resolved.state.variables.stat_data.hp, 7)
})

test('历史分叉跳过等待运行时的正文快照，查找已结算状态或仅复制正文', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'fork-waiting-runtime-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const id = 'waiting-runtime'
  const store = createChatJournalStore({ dataRoot, newConversations: false })
  const input = { role: 'user', text: '开门' }
  const reply = { role: 'assistant', turn: 1, text: '正文' }
  const snapshot = (hp, mvu) => [input, { ...reply, variables: [{ stat_data: { hp } }], ...(mvu && { mvu }) }]
  const laterInput = { role: 'user', text: '再走' }
  const snapshots = [
    ['done', [input], 10],
    ['pending', snapshot(10, { pending: true }), 10],
    ['waiting-runtime', snapshot(10, { pending: true, delivery: { prepared: true } }), 10],
    ['done', snapshot(7), 7],
    ['done', snapshot(7), 7],
    ['done', [...snapshot(7), laterInput], 7],
    ['done', [...snapshot(7), laterInput, { role: 'assistant', turn: 2, text: '下一轮' }], 4],
  ]
  const timeline = { checkpoints: [{ beforeRevision: 1, afterRevision: 2, operationId: 'first' }, { beforeRevision: 6, afterRevision: 7 }],
    operations: { first: { settledRevision: 4 } } }
  for (const [index, [settleStatus, messages, hp]] of snapshots.entries()) {
    await store.update(id, () => ({ id, sessionId: id, mode: 'story', _storageRevision: index + 1,
      title: 'Revision ' + (index + 1), messages, settleStatus, variables: { stat_data: { hp } }, ...(index === 6 && { timeline }) }))
  }
  const reopened = createChatJournalStore({ dataRoot })
  const source = await reopened.read(id)
  const select = missing => conversationStateAtMessage(source, 1, async (chatId, revision) => {
    if (missing.includes(revision)) throw Object.assign(new Error('snapshot reclaimed'), { code: 'DSH_TAVERN_REVISION_NOT_FOUND' })
    return await reopened.readRevision(chatId, revision)
  })
  assert.equal((await select([])).state._storageRevision, 4)
  const recovered = await select([1, 4])
  assert.equal(recovered.state._storageRevision, 5)
  assert.equal(recovered.state.settleStatus, 'done')
  assert.equal(recovered.state.variables.stat_data.hp, 7)
  assert.equal(recovered.state.messages[1].variables[0].stat_data.hp, 7)
  const textOnly = await select([1, 4, 5])
  assert.equal(textOnly.textOnly, true)
  assert.deepEqual(textOnly.state.messages.map(message => message.text), ['开门', '正文'])
  assert.equal(textOnly.state.variables, undefined)
  assert.equal(textOnly.state.mvu.enabled, false)
  assert.equal(textOnly.state.messages[1].variables[0].stat_data.hp, 7)
})

test('没有可用快照时只复制正文，已清理或内容不符都不再挡住分叉', async () => {
  const { source, states, read } = chain(3)
  states.get(2).messages[1].text = '其他分支的正文'
  const mismatched = await conversationStateAtMessage(source, 1, read)
  assert.equal(mismatched.textOnly, true)
  assert.equal(mismatched.state.messages[1].text, 'reply1')
  assert.equal(mismatched.state.variables, undefined)
  const missing = await conversationStateAtMessage(source, 1, async () => undefined)
  assert.equal(missing.textOnly, true)
  assert.deepEqual(missing.state.messages.map(row => row.text), ['input1', 'reply1'])
  const reclaimed = await conversationStateAtMessage(source, 1, async () => {
    const error = new Error('gone')
    error.code = 'DSH_TAVERN_REVISION_NOT_FOUND'
    throw error
  })
  assert.equal(reclaimed.textOnly, true)
  assert.equal(reclaimed.state.messages.length, 2)
  // 正在生成的当前对话仍然不能分：那不是历史快照的问题。
  const live = chain(3)
  live.source.regenInProgress = true
  await assert.rejects(conversationStateAtMessage(live.source, 5, live.read), /正文仍在生成/)
})

function native() {
  const events = []
  for (const turn of [1, 2, 3]) {
    events.push({ seq: events.length, type: 'turn/start', data: { turn } })
    events.push({ seq: events.length, type: 'assistant/message', data: { turn, message: { id: 'm' + turn, source: { kind: 'model' }, content: [{ type: 'text', text: 'reply' + turn }] } } })
    events.push({ seq: events.length, type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
  }
  return { events }
}

test('原生分叉边界按所选回合确定，不把后续模型历史带入', () => {
  const session = native()
  assert.equal(conversationForkBoundary(session, {}, 1), 2)
  assert.equal(conversationForkBoundary(session, {}, 2), 5)
  assert.equal(conversationForkBoundary(session, {}, 3), 8)
  assert.throws(() => conversationForkBoundary(session, {}, 4), /边界/)
})

test('开场白 sourceText 元数据（如 <initvar>）在卡片同步后变化时，历史分叉仍命中已结算快照并保留 MVU', async () => {
  const greetingOld = {
    role: 'assistant', greeting: true, turn: 1,
    messageUid: 'uid-greeting-1', openingId: 'alternate:1',
    text: '欢迎来到客栈。',
    sourceText: '欢迎来到客栈。\n<initvar>{"old":1}</initvar>',
  }
  const greetingNew = {
    ...greetingOld,
    sourceText: '欢迎来到客栈。\n<initvar>{"new":2}</initvar>',
  }
  const round4 = [
    { role: 'user', text: '做午饭' },
    {
      role: 'assistant', turn: 4, text: '厨房热气腾腾。',
      variables: [{ stat_data: { 当前时间: '11:40' } }],
      mvu: { pending: false, modified: true, receipt: { status: 'updated', changes: [{ path: '/stat_data/当前时间' }] } },
    },
  ]
  const round5 = [
    { role: 'user', text: '边做饭边聊' },
    { role: 'assistant', turn: 5, text: '午饭做好了。', variables: [{ stat_data: { 当前时间: '12:15' } }] },
  ]
  const rev31 = {
    id: 'chat-mvu', sessionId: 'sess-1', mode: 'story', settleStatus: 'done', _storageRevision: 31,
    mvu: { enabled: true, owner: 'official', runtime: 'magvarupdate' },
    messages: [greetingOld, ...round4],
    timeline: { checkpoints: [], operations: {} },
  }
  const head = {
    id: 'chat-mvu', sessionId: 'sess-1', mode: 'story', settleStatus: 'done', _storageRevision: 73,
    mvu: { enabled: true, owner: 'official', runtime: 'magvarupdate' },
    messages: [greetingNew, ...round4, ...round5],
    timeline: {
      checkpoints: [{ id: 'cp-4', operationId: 'op-4', turn: 4, beforeRevision: 22, afterRevision: 25 }],
      operations: { 'op-4': { settledRevision: 31 } },
    },
  }
  const selected = await conversationStateAtMessage(head, 2, async (_id, rev) => (rev === 31 ? structuredClone(rev31) : undefined))
  assert.equal(selected.textOnly, undefined)
  assert.equal(selected.state._storageRevision, 31)
  assert.equal(selected.state.mvu?.enabled, true)
  assert.equal(selected.state.messages.length, 3)
  assert.equal(selected.state.messages[2].variables[0].stat_data['当前时间'], '11:40')
})
