import assert from 'node:assert/strict'
import test from 'node:test'
import { assertConversationExportable, assertConversationForkable, forkConversationChat } from '../tavern-plugin/lib/domain/conversation-fork.js'
import { createConversationForkRuntime } from '../tavern-plugin/lib/domain/conversation-fork-runtime.js'

function sourceChat() {
  return {
    id: 'chat-source', sessionId: 'session-source', cardPath: 'cards/a.json', cardName: '阿青', mode: 'story',
    _storageRevision: 17, createdAt: 1, updatedAt: 2, settleStatus: 'done', settleError: null,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场' },
      { role: 'user', text: '进门' },
      { role: 'assistant', turn: 2, text: '她抬起头。', variables: [{ hp: 9 }] }
    ],
    posture: '门内', worldBookReads: { gate: 2 }, tavernPluginData: { phone: { chats: ['保留'] } },
    candidates: { items: ['旧候选'] }, candidateAgent: { sessionId: 'background-old' },
    nativeCommits: { 2: { old: true } }, suppressedDshTurns: [9], regeneratedDshTurns: { 2: 9 },
    timeline: {
      schemaVersion: 1, branchId: 'branch-source', revision: 4,
      checkpoints: [{ id: 'checkpoint-4', beforeRevision: 12 }],
      participants: { background: { sessionId: 'background-old', lifetime: 'chat' } },
      operations: { completed: { id: 'completed', kind: 'body', status: 'completed' } }
    }
  }
}

test('分叉只接受没有前台或后台未完成工作的游玩对话', () => {
  assert.equal(assertConversationForkable(sourceChat()), true)
  assert.throws(() => assertConversationForkable({ ...sourceChat(), mode: 'card' }), /只有游玩对话/)
  assert.throws(() => assertConversationForkable(sourceChat(), { agentRunning: true }), /正文仍在生成/)
  const settling = sourceChat()
  settling.timeline.operations.running = { kind: 'body', status: 'completed', background: { phase: 'pending' } }
  assert.throws(() => assertConversationForkable(settling), /状态结算/)
  assert.throws(() => assertConversationForkable({
    ...sourceChat(),
    mvu: { enabled: true, openingInitialization: { status: 'pending' } }
  }), /MVU 开局状态尚未初始化完成/)
  const dangling = sourceChat()
  dangling.messages.push({ role: 'user', text: '未完成' })
  assert.throws(() => assertConversationForkable(dangling), /尚未产生正文/)
})

test('导出检查真实结算任务和时间线，允许遗留的结算标记', () => {
  const chat = { ...sourceChat(), settleStatus: 'pending' }
  assert.doesNotThrow(() => assertConversationExportable(chat))
  assert.throws(() => assertConversationForkable(chat), /尚未完成状态结算/)
  assert.throws(() => assertConversationExportable(chat, { settlementRunning: true }), /尚未完成状态结算/)
  chat.timeline.operations.completed.background = { phase: 'pending' }
  assert.throws(() => assertConversationExportable(chat), /尚未完成生成或状态结算/)
})

test('story and workbench forks preserve the selected prefix without inheriting runtime ownership', async () => {
  const runtimeFields = {
    backgroundHistoryIds: ['source-worker'], contextCompaction: { operation: { status: 'running' } },
    rollbackUndo: { ready: true }, taskMailbox: { pending: true }, foregroundFrames: { 2: { chatId: 'chat-source' } },
    retiredForegroundSessionIds: ['source-retired'], retiredForegroundOwner: 'chat-source'
  }
  const source = { ...sourceChat(), ...runtimeFields }
  const fork = forkConversationChat(source, { chatId: 'chat-fork', sessionId: 'session-fork' })
  assert.deepEqual(fork.messages, source.messages)
  assert.deepEqual(fork.timeline.participants, {})
  assert.notEqual(fork.timeline.branchId, source.timeline.branchId)
  for (const [key, value] of Object.entries(runtimeFields)) {
    assert.deepEqual(source[key], value, key)
    assert.equal(Object.hasOwn(fork, key), false, key)
  }
  fork.messages.push({ role: 'assistant', turn: 3, text: 'forked story' })
  source.messages.push({ role: 'assistant', turn: 3, text: 'source story' })
  assert.notEqual(fork.messages.at(-1).text, source.messages.at(-1).text)

  const workbench = { ...source, mode: 'card', workspace: { prepared: { request: 'source-only' } }, pendingCardChanges: { name: 'draft' } }
  let branch
  const reply = (seq, id) => ({ seq, type: 'assistant/message', data: { message: { id, source: { kind: 'model' }, content: [{ type: 'text', text: id }] } } })
  const events = [{ seq: 0, type: 'turn/start', data: { turn: 1 } }, reply(1, 'first workbench reply'),
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 3, type: 'turn/start', data: { turn: 2 } }, reply(4, 'later workbench reply'),
    { seq: 5, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }]
  const service = createConversationForkRuntime({
    chatForSession: async () => workbench,
    foregroundSessionHost: { sessions: new Map([[workbench.sessionId, { events }]]), agents: new Map() },
    storyReconciliation: {}, uid: prefix => prefix + '-workbench-fork',
    conversationRegistry: { async publish(chat) { branch = chat } },
    getSessionController: () => ({ async fork({ sessionId, atSeq }) {
      assert.equal(sessionId, workbench.sessionId)
      assert.equal(atSeq, 2)
      return { sessionId: 'workbench-fork' }
    } })
  })
  const receipt = await service.forkWorkbench({ sessionId: workbench.sessionId, messageId: 'first workbench reply' })
  assert.equal(receipt.messageCount, 1)
  assert.deepEqual(branch.messages.map(row => row.text), ['first workbench reply'])
  for (const key of Object.keys(runtimeFields)) assert.equal(Object.hasOwn(branch, key), false, key)
  assert.deepEqual(workbench.workspace.prepared, { request: 'source-only' })
  assert.equal(branch.workspace.prepared, null)
})
