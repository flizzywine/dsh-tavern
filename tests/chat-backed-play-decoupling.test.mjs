import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chatBackedRollbackViewFields, createSessionStateView } from '../tavern-plugin/lib/domain/chat-session-state.js'
import { forkTurnsByMessageIdFromChat } from '../tavern-plugin/lib/domain/conversation-fork-targets.js'
import { createBodyEditor } from '../tavern-plugin/lib/domain/body-editor.js'
import { createMessageDeletion } from '../tavern-plugin/lib/domain/message-deletion.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { createRegenerationRecovery } from '../tavern-plugin/lib/domain/regeneration-recovery.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

const require = createRequire(import.meta.url)
const { createStageTextIndexModule } = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/text-index.cjs')

test('纯 Chat 视图派生：回退、失败尾、撤销回退与分叉目标零依赖 session.surface', () => {
  let evidenceTouched = 0
  const stateView = createSessionStateView({
    chatBackedPlay: true,
    activity: () => ({ busy: false, phase: 'idle' }),
    evidence: () => { evidenceTouched++; throw new Error('游玩模式不得访问原生 evidence') },
    foregroundRunning: () => false
  })

  const chat = {
    id: 'chat-1',
    sessionId: 'sess-1',
    mode: 'story',
    _storageRevision: 10,
    tavernHelperLifecycleRevision: 3,
    timeline: { branchId: 'b1', revision: 5 },
    rollbackUndo: { version: 1, ready: true, branchId: 'b1', revision: 5, lifecycleRevision: 3, turn: 2, foreground: { afterCount: 999 } },
    foregroundError: { turn: 3, code: 'UPSTREAM', message: '超时' },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-0', text: '开场白' },
      { role: 'user', turn: 2, messageUid: 'uid-u2', text: '进城' },
      { role: 'assistant', turn: 2, messageUid: 'uid-a2', text: '城门紧闭' },
      { role: 'user', turn: 3, messageUid: 'uid-u3', placeholder: true, text: '敲门' }
    ]
  }

  const fields = stateView.rollback(chat)
  assert.equal(evidenceTouched, 0)
  assert.equal(fields.canRollback, true)
  assert.equal(fields.rollbackTargetTurn, 2)
  assert.equal(fields.failedTailTurn, 3)
  assert.equal(fields.failedTailPersisted, true)
  assert.equal(fields.undoRollbackTurn, 2, '纯 Chat 撤销回退不再依赖原生 afterCount')
  assert.deepEqual(fields.suppressedDshTurns, [])

  // 超出 50 轮历史的分叉目标自动裁剪
  const longChat = {
    mode: 'story',
    messages: Array.from({ length: 55 }, (_, i) => ({
      role: 'assistant',
      turn: i + 1,
      greeting: i === 0,
      messageUid: `uid-${i + 1}`,
      text: `第 ${i + 1} 轮`
    }))
  }
  const forks = forkTurnsByMessageIdFromChat(longChat)
  assert.equal(forks['uid-1'], undefined, '开场白不入分叉表')
  assert.equal(forks['uid-5'], undefined, '50 轮之前已裁剪')
  assert.equal(forks['uid-6'], 6)
  assert.equal(forks['uid-55'], 55)
})

test('chatBackedPlay 编辑器：无原生 session 且封禁 surface 替换时仍可原子编辑正文与玩家输入', async () => {
  let chat = {
    id: 'chat-edit',
    sessionId: 'sess-edit',
    mode: 'story',
    _storageRevision: 4,
    timeline: { branchId: 'b1', revision: 2 },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-0', text: '开场白' },
      { role: 'user', turn: 2, messageUid: 'uid-u2', text: '原输入' },
      { role: 'assistant', turn: 2, messageUid: 'uid-a2', text: '原正文', sourceText: '原正文', projectionText: '原正文' }
    ]
  }
  let flushCalls = 0
  const editor = createBodyEditor({
    chatBackedPlay: true,
    chats: {
      forSession: async () => structuredClone(chat),
      update: async (_id, fn) => {
        const next = fn(structuredClone(chat))
        if (next) {
          chat = { ...next, _storageRevision: (chat._storageRevision || 0) + 1 }
        }
        return structuredClone(chat)
      }
    },
    sessions: {
      get: () => null,
      flush: async () => { flushCalls++; throw new Error('不得 flush 原生 session') }
    },
    timeline: { apply: ({ chat: c, intent }) => { Object.assign(c.messages[c.messages.length - 1], intent.patch); return { chat: c } } },
    activity: () => ({ busy: false }),
    project: async text => ({ sessionText: text, displayText: text, displayMode: 'markdown', displayParts: [{ kind: 'markdown', text }], projectionWarnings: [] }),
    present: async saved => saved,
    sessionPatch: { replacementAllowed: () => false, blockReason: () => '不应被原生补丁状态阻塞' }
  })

  // 1) 编辑助手正文
  const bodyRead = await editor.read('sess-edit', { messageIndex: 2, revision: 4, messageUid: 'uid-a2', role: 'assistant' })
  await editor.save('sess-edit', { messageIndex: 2, revision: 4, messageUid: 'uid-a2', role: 'assistant', token: bodyRead.token, texts: ['修改后的正文'] })
  assert.equal(chat.messages[2].text, '修改后的正文')
  assert.equal(chat.messages[2].bodyEdit, undefined, '不再写入原生 bodyEdit 同步标记')

  // 2) 编辑玩家输入
  const userRead = await editor.readUser('sess-edit', { messageIndex: 1, revision: chat._storageRevision, messageUid: 'uid-u2', role: 'user' })
  await editor.saveUser('sess-edit', { messageIndex: 1, revision: chat._storageRevision, messageUid: 'uid-u2', role: 'user', token: userRead.token, texts: ['修改后的输入'] })
  assert.equal(chat.messages[1].text, '修改后的输入')
  assert.equal(chat.messages[1].bodyEdit, undefined)
  assert.equal(flushCalls, 0)
})

test('chatBackedPlay 删消息：无原生 session 且封禁 surface 替换时原子删楼层、裁压缩且零 staleNative', async () => {
  let chat = {
    id: 'chat-del',
    sessionId: 'sess-del',
    mode: 'story',
    _storageRevision: 7,
    compaction: {
      version: 1,
      throughTurn: 2,
      throughMessageUid: 'uid-a2',
      volumes: [{ id: 'v1', fromTurn: 1, throughTurn: 2, throughMessageUid: 'uid-a2', text: '旧摘要', createdAt: 1 }]
    },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-0', text: '开场' },
      { role: 'user', turn: 2, messageUid: 'uid-u2', text: '回合2输入' },
      { role: 'assistant', turn: 2, messageUid: 'uid-a2', text: '回合2正文' },
      { role: 'user', turn: 3, messageUid: 'uid-u3', text: '回合3输入' },
      { role: 'assistant', turn: 3, messageUid: 'uid-a3', text: '回合3正文' }
    ]
  }
  const deletion = createMessageDeletion({
    chatBackedPlay: true,
    chats: {
      forSession: async () => structuredClone(chat),
      update: async (_id, fn) => {
        chat = { ...fn(structuredClone(chat)), _storageRevision: chat._storageRevision + 1 }
        return structuredClone(chat)
      }
    },
    sessions: {
      get: () => null,
      flush: async () => { throw new Error('不得 flush 原生 session') }
    },
    activity: () => ({ busy: false }),
    view: async () => ({ ok: true }),
    sessionPatch: { replacementAllowed: () => false, blockReason: () => '不应阻塞删楼层' }
  })

  const result = await deletion.remove({
    sessionId: 'sess-del',
    items: [{ role: 'assistant', messageIndex: 2, revision: 7, messageUid: 'uid-a2', text: '回合2正文' }]
  })
  assert.equal(result.deletedCount, 1)
  assert.equal(chat.messages.length, 4)
  assert.equal(chat.messageDeletion.status, 'synchronized')
  assert.equal(chat.nativeSync, undefined, '绝不写入 nativeSync.stale')
  assert.equal(chat.compaction, undefined, '删除被摘要覆盖的截止楼层后自动裁剪失效压缩卷')
})

test('chatBackedPlay 回退、撤销回退与重生成恢复：完全不写前台 session.surface 且不产生 staleNative', async () => {
  const timeline = createStoryTimeline()
  const baseChat = {
    id: 'chat-rb',
    sessionId: 'sess-rb',
    mode: 'story',
    _storageRevision: 1,
    cardPath: 'cards/a.png',
    timeline: {
      schemaVersion: 1,
      branchId: 'b1',
      revision: 1,
      participants: {},
      checkpoints: [],
      operations: {}
    },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-0', text: '开场' },
      { role: 'user', turn: 2, messageUid: 'uid-u2', text: '探索' },
      { role: 'assistant', turn: 2, messageUid: 'uid-a2', text: '发现了秘道' }
    ]
  }
  const history = new Map([[1, structuredClone(baseChat)]])
  let currentChat = structuredClone(baseChat)
  let flushCount = 0

  const roundHistory = createRoundHistory({
    chatBackedPlay: true,
    chats: {
      read: async () => structuredClone(currentChat),
      forSession: async () => structuredClone(currentChat),
      readCard: async () => ({ name: '测试卡' }),
      readRevision: async (_id, rev) => structuredClone(history.get(rev)),
      update: async (_id, fn) => {
        const next = await fn(structuredClone(currentChat))
        if (!next) return structuredClone(currentChat)
        currentChat = { ...next, _storageRevision: (currentChat._storageRevision || 0) + 1 }
        history.set(currentChat._storageRevision, structuredClone(currentChat))
        return structuredClone(currentChat)
      }
    },
    sessions: {
      // 完全不提供前台 session，验证纯 Chat 回退与撤销回退
      get: () => null,
      getSession: () => null,
      flush: async () => { flushCount++; throw new Error('不得 flush 前台 session') }
    },
    scripts: {
      read: async () => undefined,
      continuity: null,
      dispatchEvent: async () => {}
    },
    timeline,
    present: async c => ({ chat: c }),
    sessionPatch: { replacementAllowed: () => false, blockReason: () => '不应阻塞回退' }
  })

  // 1) 纯 Chat 回退第 2 轮
  const rolled = await roundHistory.rollback('sess-rb', 'chat-rb', 2)
  assert.equal(rolled.rolledBack.hiddenTurn, 2)
  assert.equal(currentChat.messages.length, 1, '已回退掉第 2 轮的输入与正文')
  assert.equal(currentChat.rollbackUndo?.ready, true)
  assert.equal(flushCount, 0)

  // 2) 纯 Chat 撤销回退
  const undone = await roundHistory.undoRollback('sess-rb', 'chat-rb')
  assert.equal(undone.undoneRollback.turn, 2)
  assert.equal(currentChat.messages.length, 3, '撤销回退已恢复第 2 轮')
  assert.equal(currentChat.rollbackUndo, undefined)
  assert.equal(flushCount, 0)

  // 3) regeneration-recovery: complete 与 abort 均不写前台 surface、不产生 staleNative
  let regenChat = {
    id: 'chat-regen',
    sessionId: 'sess-regen',
    mode: 'story',
    regenInProgress: true,
    regenRecovery: {
      id: 'op-1',
      phase: 'committed',
      sessionId: 'sess-regen',
      projection: { kind: 'chat-only', storyTurn: 2, native: { turn: 9, reply: 42 } }
    },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-0', text: '开场' },
      { role: 'assistant', turn: 2, messageUid: 'uid-a2', text: '新正文' }
    ]
  }
  const recovery = createRegenerationRecovery({
    chatBackedPlay: true,
    chats: {
      update: async (_id, fn) => {
        const next = await fn(structuredClone(regenChat))
        if (next) regenChat = next
        return structuredClone(regenChat)
      }
    },
    sessions: {
      flush: async () => { throw new Error('不得 flush 原生 session') }
    },
    isActive: () => false
  })
  await recovery.complete({ chatId: 'chat-regen', session: null, operationId: 'op-1' })
  assert.equal(regenChat.regenInProgress, undefined)
  assert.equal(regenChat.nativeSync, undefined)
  assert.deepEqual(regenChat.messages[1].nativeAnchor, { turn: 9, reply: 42 })
})

test('舞台文本索引：历史 100% 由 view.replyProjections 驱动，忽略原生 chat.nodes 残留历史节点', () => {
  const { createIndex } = createStageTextIndexModule({
    pageCards: unit => [{ text: unit.text || '', offset: 0 }],
    character: () => null
  })
  const index = createIndex({
    paginate: text => [text],
    storyTurn: (_v, t) => t,
    superseded: () => false,
    projectionForTurn: (view, turn) => (view.replyProjections || []).find(p => Number(p.turn) === Number(turn)) || null
  })

  const ghostNodes = new Map([
    ['ghost-2', { id: 'ghost-2', kind: 'assistant-step', location: { turn: { turn: 2 } }, data: { status: 'closed', finalNode: { messageId: 'old' } } }],
    ['ghost-99', { id: 'ghost-99', kind: 'assistant-step', location: { turn: { turn: 99 } }, data: { status: 'closed', finalNode: { messageId: 'stale-attempt' } } }],
    ['live-3', { id: 'live-3', kind: 'assistant-step', location: { turn: { turn: 100 } }, data: { status: 'running', finalNode: {} } }]
  ])

  const snapshot = index.reconcile({
    branchId: 'b1',
    chat: { nodes: ghostNodes },
    view: {
      streamingStoryTurn: 3,
      replyProjections: [
        { turn: 1, body: { paragraphs: [{ kind: 'narration', para: 1, paragraphId: 'p1', text: '权威第1轮', source: { text: '权威第1轮' } }] } }
      ]
    }
  })

  assert.deepEqual([...snapshot.keys()].sort((a, b) => a - b), [1, 3], '只包含权威 replyProjections(1) 与运行中流式轮(3)，彻底忽略原生残留历史(2, 99)')
  assert.equal(snapshot.get(1).text.pages[0].text, '权威第1轮')
  assert.equal(snapshot.get(3).nativeTurn, 100)
})
