import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createStoryTimeline, latestCommittedAssistant, latestCommittedAssistantIndex } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createAutoCompaction } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { settlementTurn } from '../tavern-plugin/lib/domain/chat-session-state.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { createMvuSettlementEngine } from '../tavern-plugin/lib/domain/mvu-settlement-engine.js'
import { createMvuSettlementEffect } from '../tavern-plugin/lib/domain/mvu-settlement-effect.js'
import { createSettlementRun } from '../tavern-plugin/lib/domain/settlement-run.js'
import { createSettlementControls } from '../tavern-plugin/lib/domain/settlement-controls.js'
import { createTurnOrchestrator } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { createForegroundFrameBuilder } from '../tavern-plugin/lib/domain/agent-input-frame.js'
import { hasRollbackMessages, rollbackAvailability } from '../tavern-plugin/lib/domain/rollback-surface.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { assertConversationForkable } from '../tavern-plugin/lib/domain/conversation-fork.js'
import { conversationStateAtMessage, conversationStateAtTurn } from '../tavern-plugin/lib/domain/conversation-fork-point.js'
import { sessionViewMessageFields } from '../tavern-plugin/lib/domain/session-view-projection.js'
import { Session } from './fixtures/dsh-session-host.mjs'
import { appendSessionEvent } from '../tavern-plugin/lib/domain/session-events.js'

test('启动恢复收束孤儿 running body operation 与占位楼层，保留已提交正文和启动后新回合', async t => {
  const root = await mkdtemp(join(tmpdir(), 'body-op-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  const timeline = createStoryTimeline({ now: () => 5000 })

  const chat = {
    id: 'chat-zombie', sessionId: 'session-zombie', mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白' },
      { role: 'user', turn: 699, text: '进入酒馆', native: true },
      { role: 'assistant', turn: 699, text: '酒保抬头看了你一眼。', native: true },
      { role: 'user', text: '点一杯麦酒', sourceText: '点一杯麦酒', native: true, placeholder: true, source: { kind: 'user', rpcId: 'rpc-700' } },
      { role: 'assistant', turn: 700, text: '', placeholder: true, native: true },
      { role: 'assistant', turn: 701, text: '', placeholder: true, native: true }
    ],
    timeline: {
      schemaVersion: 1, branchId: 'branch-1', revision: 563, checkpoints: [], participants: {}, updatedAt: 1000,
      operations: {
        'op-700': {
          id: 'op-700', kind: 'body', role: 'body', status: 'running', turn: 700, userText: '点一杯麦酒',
          basedOn: { branchId: 'branch-1', revision: 563 }, createdAt: 1000,
          placeholder: { userIndex: 3, assistantIndex: 4 },
          bodyGeneration: { status: 'failed', error: '模型返回为空' }
        },
        'op-701': {
          id: 'op-701', kind: 'body', role: 'body', status: 'running', turn: 701, userText: '点一杯麦酒',
          basedOn: { branchId: 'branch-1', revision: 563 }, createdAt: 1500,
          placeholder: { userIndex: 3, assistantIndex: 5 },
          bodyGeneration: { status: 'running' }
        }
      }
    }
  }
  await persistence.write(chat)
  const store = {
    readChat: id => persistence.read(id),
    writeChat: (...args) => persistence.write(...args),
    readState: id => persistence.readSessionState(id),
    updateChat: (...args) => persistence.update(...args)
  }
  const tasks = createBackgroundTaskCoordinator({ timeline, store })

  // A live turn started after boot must not be disturbed by startup recovery.
  const liveChat = {
    ...structuredClone(chat),
    id: 'chat-live',
    timeline: {
      ...structuredClone(chat.timeline),
      operations: {
        'op-live': {
          id: 'op-live', kind: 'body', role: 'body', status: 'running', turn: 702, userText: '新回合',
          basedOn: { branchId: 'branch-1', revision: 563 }, createdAt: 3000,
          placeholder: { userIndex: 3, assistantIndex: 4 }
        }
      }
    }
  }
  delete liveChat._storageRevision
  await persistence.write(liveChat)
  const liveRecovered = await tasks.recover({ id: 'chat-live' }, { startedBefore: 2000 })
  assert.equal(liveRecovered.status, 'unchanged')
  assert.equal((await persistence.read('chat-live')).timeline.operations['op-live'].status, 'running')

  // Orphaned body operations created before boot are finalized and their placeholders retired.
  const recovered = await tasks.recover({ id: 'chat-zombie' }, { startedBefore: 2000 })
  assert.equal(recovered.status, 'recovered')
  const saved = await persistence.read('chat-zombie')
  assert.equal(saved.timeline.operations['op-700'].status, 'failed')
  assert.equal(saved.timeline.operations['op-701'].status, 'cancelled')
  assert.equal(saved.timeline.operations['op-701'].bodyGeneration.status, 'failed')
  assert.deepEqual(saved.messages.map(m => [m.role, m.text, m.placeholder === true]), [
    ['assistant', '开场白', false],
    ['user', '进入酒馆', false],
    ['assistant', '酒保抬头看了你一眼。', false],
    ['user', '点一杯麦酒', false]
  ])
})

test('beginBody 在开启新回合前关闭旧轮残留 running body operation，同时保留同轮幂等', () => {
  const timeline = createStoryTimeline({ now: () => 2000 })
  const first = timeline.apply({
    chat: { id: 'c', mode: 'story', messages: [] },
    intent: { kind: 'body.begin', turn: 700, userText: '继续' }
  })
  const op700Id = first.value.operationId
  first.chat.timeline.operations[op700Id].bodyGeneration = { status: 'failed', error: 'timeout' }

  const idempotent = timeline.apply({
    chat: first.chat,
    intent: { kind: 'body.begin', turn: 700, userText: '继续' }
  })
  assert.equal(idempotent.value.operationId, op700Id)
  assert.equal(idempotent.chat.timeline.operations[op700Id].status, 'running')

  const next = timeline.apply({
    chat: idempotent.chat,
    intent: { kind: 'body.begin', turn: 701, userText: '继续' }
  })
  assert.notEqual(next.value.operationId, op700Id)
  assert.equal(next.chat.timeline.operations[op700Id].status, 'failed')
  assert.equal(next.chat.timeline.operations[next.value.operationId].status, 'running')
})

test('recordFailure 立即收束 running body operation 并移除占位助手行，discard 同步清理更早僵尸 operation', async () => {
  const timeline = createStoryTimeline({ now: () => 3000 })
  let state = {
    id: 'c', sessionId: 's', mode: 'story', cardPath: 'cards/a.json', cardName: '角色', _storageRevision: 1,
    messages: [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }]
  }
  const store = {
    chatForSession: async () => structuredClone(state),
    readChat: async () => structuredClone(state),
    writeChat: async next => { state = structuredClone(next); return state },
    updateChat: async (_id, mutate) => {
      const next = await mutate(structuredClone(state))
      if (next) state = structuredClone(next)
      return structuredClone(state)
    },
    readCard: async () => ({ name: '角色' })
  }
  const orchestrator = createTurnOrchestrator({
    store, timeline, frameBuilder: createForegroundFrameBuilder(),
    planner: { plan: async () => ({ systemPromptText: 'sys', messages: [] }) },
    scripts: {}, cards: {}, workspace: {}
  })

  await orchestrator.prepare({ sessionId: 's', turn: 2, userText: '推门', requestId: 'req-2' })
  const op2 = Object.values(state.timeline.operations).find(op => op.turn === 2)
  assert.equal(op2.status, 'running')
  assert.equal(state.messages.at(-1).placeholder, true)
  assert.equal(state.messages.at(-1).role, 'assistant')

  await orchestrator.recordFailure({ sessionId: 's', turn: 2, requestId: 'req-2', code: 'plugin-generation', message: '生成失败' })
  assert.equal(state.timeline.operations[op2.id].status, 'failed')
  assert.equal(state.messages.length, 2)
  assert.equal(state.messages[1].role, 'user')
  assert.equal(state.messages[1].placeholder, undefined)
  assert.equal(state.foregroundError.turn, 2)

  // Inject an older zombie running op (turn 3) plus a newer live op (turn 5) and discard turn 4.
  state.timeline.operations['op-zombie-3'] = {
    id: 'op-zombie-3', kind: 'body', role: 'body', status: 'running', turn: 3, userText: '旧',
    basedOn: { branchId: state.timeline.branchId, revision: state.timeline.revision }, createdAt: 1000
  }
  state.messages.push({ role: 'assistant', turn: 3, text: '', placeholder: true })
  state.timeline.operations['op-live-5'] = {
    id: 'op-live-5', kind: 'body', role: 'body', status: 'running', turn: 5, userText: '新',
    basedOn: { branchId: state.timeline.branchId, revision: state.timeline.revision }, createdAt: 2000
  }
  await orchestrator.discard({ sessionId: 's', turn: 4 })
  assert.equal(state.timeline.operations['op-zombie-3'].status, 'cancelled')
  assert.equal(state.timeline.operations['op-live-5'].status, 'running', '不误伤比当前 turn 更新的活跃 operation')
  assert.equal(state.messages.some(row => row.role === 'assistant' && row.placeholder === true), false)
})

test('后台结算重试自动修复残留失败 body operation，不被僵尸 running 状态误报正文正在生成', async t => {
  const root = await mkdtemp(join(tmpdir(), 'settlement-zombie-body-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  const timeline = createStoryTimeline()
  const variables = { stat_data: { hp: 10 }, schema: {} }
  const body = timeline.apply({
    chat: {
      id: 'c', sessionId: 's', mode: 'story', backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
      backgroundTasks: { variables: true, posture: false, characterDesign: false },
      mvu: { enabled: true, owner: 'official' },
      messages: [{ role: 'assistant', turn: 1, text: '开场', variables: [variables] }]
    },
    intent: { kind: 'body.begin', turn: 2, userText: '开门' }
  })
  const committed = timeline.complete({
    chat: body.chat, operationId: body.value.operationId, basedOn: body.value.basedOn,
    outcome: { status: 'success' },
    apply(chat) {
      chat.messages.push(
        { role: 'user', turn: 2, text: '开门' },
        { role: 'assistant', turn: 2, text: '门开了', swipeId: 0, swipes: ['门开了'], variables: [structuredClone(variables)], mvu: { pending: true } }
      )
    }
  }).chat
  await persistence.write(committed)
  const store = {
    readChat: id => persistence.read(id),
    writeChat: (...args) => persistence.write(...args),
    readState: id => persistence.readSessionState(id),
    readSlice: (...args) => persistence.readSlice(...args),
    readSettlementCheckpoint: (...args) => persistence.readSettlementCheckpoint(...args),
    updateChat: (...args) => persistence.update(...args),
    patchChat: (...args) => persistence.patch(...args)
  }
  const tasks = createBackgroundTaskCoordinator({ timeline, store })
  let running = false
  let queued = 0
  const deps = {
    backgroundTasks: tasks, storyTimeline: timeline, foregroundRunning: () => running,
    chatPersistence: { readWindow: (...args) => persistence.readWindow(...args) },
    readChat: store.readChat, chatForSession: store.readChat, readSlice: store.readSlice, patchChat: store.patchChat,
    readChatCard: async () => ({}), worldBookScanDepth: async () => 2,
    backgroundModelSelection: () => ({}), mvuUpdateRules: async () => [],
    readOpeningWindow: () => persistence.readWindow('c', { limit: 4, messageFields: sessionViewMessageFields }),
    projectOpeningWindow: async window => window,
    queueSettlement: async () => { queued++ },
    mvuSettlement: {
      async settleVariables(input) {
        const selected = await persistence.readSlice('c', [input.messageId])
        const before = { ...selected.chat, messages: new Array(selected.messageCount) }
        before.messages[input.messageId] = selected.chat.messages[0]
        const after = structuredClone(before)
        after.messages[input.messageId].variables[input.swipeId] = structuredClone(input.currentVariables)
        after.messages[input.messageId].variables[input.swipeId].stat_data.hp -= 1
        return {
          receipt: { version: 1, status: 'updated', changes: [] },
          effect: createMvuSettlementEffect({ ...input, before, after, messageIndices: [input.messageId] })
        }
      }
    }
  }
  deps.mvuSettlementEngine = createMvuSettlementEngine(deps)
  const run = createSettlementRun(deps)
  const controls = createSettlementControls(deps)
  await run.runSettlement('c')

  // Inject zombie turn 3 operation (running + bodyGeneration failed) and orphan placeholder row.
  await persistence.update('c', current => {
    current.timeline.operations['op-zombie'] = {
      id: 'op-zombie', kind: 'body', role: 'body', status: 'running', turn: 3, userText: '继续',
      basedOn: { branchId: current.timeline.branchId, revision: current.timeline.revision },
      createdAt: Date.now() - 1000,
      placeholder: { userIndex: null, assistantIndex: current.messages.length },
      bodyGeneration: { status: 'failed', error: 'provider failed' }
    }
    current.messages.push({ role: 'assistant', turn: 3, text: '', placeholder: true, native: true })
    return current
  })

  // Live foreground generation still blocks settlement retry.
  running = true
  await assert.rejects(controls.retrySettlement('s', 2), /正文正在生成/)

  // Once idle, settlement retry repairs the zombie body operation and succeeds on turn 2.
  running = false
  await controls.retrySettlement('s', 2)
  assert.equal(queued, 1)
  const repaired = await persistence.read('c')
  assert.equal(repaired.timeline.operations['op-zombie'].status, 'failed')
  assert.equal(repaired.messages.some(m => m.placeholder === true), false)
})

test('残留失败占位楼层不触发「当前没有可回退的已提交轮次」，回退只清理未提交残留并保留已提交历史', async () => {
  const session = Session.create('session-rb')
  appendSessionEvent(session, 'turn/start', { turn: 1 })
  appendSessionEvent(session, 'assistant/message', { turn: 1, step: 1, message: { id: 'g', role: 'assistant', content: [{ type: 'text', text: '开场' }], source: { kind: 'model', provider: 'fixture', model: 'm' } } }, { surfaceOp: 'append' })
  appendSessionEvent(session, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  appendSessionEvent(session, 'turn/start', { turn: 2 })
  appendSessionEvent(session, 'user/message', { id: 'u2', role: 'user', content: [{ type: 'text', text: '推门' }], source: { kind: 'user' } }, { surfaceOp: 'append' })
  appendSessionEvent(session, 'assistant/message', { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '门开了' }], source: { kind: 'model', provider: 'fixture', model: 'm' } } }, { surfaceOp: 'append' })
  appendSessionEvent(session, 'turn/end', { turn: 2, reason: { kind: 'completed' } })

  let chat = {
    id: 'chat-rb', sessionId: 'session-rb', mode: 'story', cardPath: 'cards/a.json', cardName: '角色', _storageRevision: 2,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场' },
      { role: 'user', turn: 2, text: '推门', native: true },
      { role: 'assistant', turn: 2, text: '门开了', native: true },
      // Missing user row before orphan assistant placeholder (e.g. after superseded user pruning)
      { role: 'assistant', turn: 3, text: '', placeholder: true, native: true }
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 2, checkpoints: [{ id: 'cp-2', turn: 2, beforeRevision: 1 }], participants: {},
      operations: {
        'op-3': {
          id: 'op-3', kind: 'body', role: 'body', status: 'running', turn: 3, userText: '失败输入',
          basedOn: { branchId: 'b1', revision: 2 }, createdAt: 1000,
          bodyGeneration: { status: 'failed', error: 'empty' }
        }
      }
    }
  }

  assert.equal(hasRollbackMessages(chat.messages), true)
  const availability = rollbackAvailability(chat, { events: session.events, nodes: session.surface.nodes })
  assert.equal(availability.canRollback, true)
  assert.equal(availability.canClearIncompleteReply, true)
  assert.equal(availability.clearIncompleteReplyTarget?.turn, 3)

  const timeline = createStoryTimeline()
  const history = createRoundHistory({
    timeline,
    scripts: { read: async () => null, continuity: null, dispatchEvent: async () => {} },
    sessions: { get: () => ({ session, phase: { kind: 'idle' } }), getSession: () => session, flush: async () => {} },
    chats: {
      forSession: async () => structuredClone(chat),
      read: async () => structuredClone(chat),
      readState: async () => structuredClone(chat),
      stateForSession: async () => structuredClone(chat),
      readCard: async () => ({ name: '角色' }),
      update: async (_id, mutate) => {
        const next = await mutate(structuredClone(chat))
        if (next) chat = structuredClone(next)
        return structuredClone(chat)
      }
    },
    present: async current => ({ messages: current.messages })
  })

  const result = await history.rollback('session-rb', 'chat-rb')
  assert.deepEqual(result.messages.map(m => m.text), ['开场', '推门', '门开了'])
  assert.equal(chat.timeline.operations['op-3'].status, 'failed')
  assert.deepEqual(result.clearedIncompleteTurns, [3])
})

test('失败正文占位不阻塞从最后已提交轮次创建分支，且拒绝直接以占位行为分叉点', async () => {
  const source = {
    id: 'chat-fork', sessionId: 'session-fork', mode: 'story', _storageRevision: 10, settleStatus: 'done',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场' },
      { role: 'user', turn: 2, text: '进门', native: true },
      { role: 'assistant', turn: 2, text: '她抬头看你。', native: true },
      { role: 'user', text: '未完成输入', native: true, source: { kind: 'user', rpcId: 'r3' } },
      { role: 'assistant', turn: 3, text: '', placeholder: true, native: true }
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 2, checkpoints: [], participants: {},
      operations: {
        'op-3': {
          id: 'op-3', kind: 'body', role: 'body', status: 'running', turn: 3,
          basedOn: { branchId: 'b1', revision: 2 },
          bodyGeneration: { status: 'failed', error: 'timeout' }
        }
      }
    }
  }

  // Head fork still refuses an unanswered placeholder tail.
  assert.throws(() => assertConversationForkable(source, { agentRunning: false }), /尚未产生正文/)
  // Explicit historical fork from committed turn 2 succeeds despite zombie op & tail placeholder.
  assert.equal(assertConversationForkable(source, { agentRunning: false, allowUnansweredTail: true }), true)
  await assert.rejects(conversationStateAtMessage(source, 4, async () => null), /分叉点必须是正文消息/)
  const resolved = await conversationStateAtTurn(source, 2, async () => null)
  assert.equal(resolved.messageIndex, 2)
  assert.equal(resolved.turn, 2)
  assert.deepEqual(resolved.state.messages.map(m => m.text), ['开场', '进门', '她抬头看你。'])
})

test('启动恢复同步收束残留 settleStatus 与孤儿 ledgerTask，恢复后允许分叉', async t => {
  const root = await mkdtemp(join(tmpdir(), 'settle-ledger-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  const timeline = createStoryTimeline({ now: () => 5000 })

  const chat = {
    id: 'chat-settle', sessionId: 'session-settle', mode: 'story', updatedAt: 1000,
    settleStatus: 'running', settleError: null,
    ledgerTask: { status: 'running', from: 1, through: 2, error: '' },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场' },
      { role: 'user', turn: 2, text: '推门' },
      { role: 'assistant', turn: 2, text: '门开了' }
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 2, checkpoints: [], participants: {}, updatedAt: 1000,
      operations: {
        'body-2': {
          id: 'body-2', kind: 'body', role: 'body', status: 'completed', turn: 2,
          committedBranchId: 'b1', committedRevision: 2, completedAt: 1000,
          background: { phase: 'running', role: 'settlement', updatedAt: 1000 }
        },
        'agent-2': {
          id: 'agent-2', kind: 'agent', role: 'settlement', status: 'running',
          roundOperationId: 'body-2', basedOn: { branchId: 'b1', revision: 2 }, createdAt: 1000
        }
      }
    }
  }
  await persistence.write(chat)
  const store = {
    readChat: id => persistence.read(id),
    writeChat: (...args) => persistence.write(...args),
    readState: id => persistence.readSessionState(id),
    updateChat: (...args) => persistence.update(...args)
  }
  const tasks = createBackgroundTaskCoordinator({ timeline, store })

  // Before recovery, fork is blocked by running settlement & settleStatus.
  assert.throws(() => assertConversationForkable(chat), /状态结算/)

  const recovered = await tasks.recover({ id: 'chat-settle' }, { startedBefore: 2000 })
  assert.equal(recovered.status, 'recovered')
  const saved = await persistence.read('chat-settle')
  assert.equal(saved.timeline.operations['body-2'].background.phase, 'failed')
  assert.equal(saved.settleStatus, 'failed')
  assert.equal(saved.ledgerTask.status, 'failed')
  // After recovery, fork is no longer deadlocked by stale settleStatus.
  assert.equal(assertConversationForkable(saved), true)
})

test('启动恢复收束孤儿 running contextCompaction，保留启动后活跃压缩并确认原生证据', async () => {
  const chats = new Map([
    ['orphan', {
      id: 'orphan', sessionId: 'front-1', mode: 'story',
      contextCompaction: {
        operation: {
          id: 'cmp-old', status: 'running', startedAt: 1000, rounds: ['1', '2'],
          foregroundSessionId: 'front-1', backgroundSessionId: 'bg-1',
          foreground: { status: 'dispatching', before: 10 },
          background: { status: 'pending' }
        }
      }
    }],
    ['live', {
      id: 'live', sessionId: 'front-2', mode: 'story',
      contextCompaction: {
        operation: {
          id: 'cmp-live', status: 'running', startedAt: 3000, rounds: ['1'],
          foregroundSessionId: 'front-2',
          foreground: { status: 'dispatching', before: 5 }
        }
      }
    }],
    ['healthy', { id: 'healthy', sessionId: 'front-3', mode: 'story' }]
  ])
  const updates = []
  const service = createAutoCompaction({
    readMetadataById: async id => structuredClone(chats.get(id)),
    updateChat: async (id, mutate) => {
      updates.push(id)
      const next = mutate(structuredClone(chats.get(id)))
      chats.set(id, next)
      return structuredClone(next)
    },
    checkpoint: async () => 42,
    recover: async (target, before) => target === 'front-1' && before === 10 ? 'succeeded' : 'unknown'
  })

  assert.equal(service.blocked(chats.get('orphan')), true)
  const count = await service.recoverOrphaned(['orphan', 'live', 'healthy'], { startedBefore: 2000 })
  assert.equal(count, 1)
  assert.deepEqual(updates, ['orphan'])
  assert.equal(chats.get('orphan').contextCompaction.operation.status, 'partial')
  assert.equal(chats.get('orphan').contextCompaction.operation.foreground.status, 'succeeded')
  assert.equal(chats.get('orphan').contextCompaction.operation.background.status, 'failed')
  assert.equal(service.blocked(chats.get('orphan')), false)
  assert.equal(chats.get('live').contextCompaction.operation.status, 'running')
})

test('已提交正文辅助函数与 body.edit / body.polish 均跳过未提交占位助手行', () => {
  const messages = [
    { role: 'assistant', greeting: true, turn: 1, text: '开场' },
    { role: 'user', turn: 2, text: '推门' },
    { role: 'assistant', turn: 2, text: '门开了' },
    { role: 'assistant', turn: 3, text: '', placeholder: true }
  ]
  assert.equal(latestCommittedAssistantIndex(messages), 2)
  assert.equal(latestCommittedAssistant(messages).turn, 2)
  assert.equal(settlementTurn({ messages }), 2)

  const timeline = createStoryTimeline()
  const chat = { id: 'c', mode: 'story', messages }
  assert.throws(() => timeline.apply({ chat, intent: { kind: 'body.edit', turn: 3, patch: { text: '改' } } }), /只能编辑最后一轮正文/)
  assert.throws(() => timeline.apply({ chat, intent: { kind: 'body.polish', turn: 3, patch: { text: '精修' } } }), /只能精修最后一轮正文/)
})

test('MVU openingInitialization 仅在开场阶段保持 pending；已进入正式轮次时在提交与启动恢复自动收束并放行分叉', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mvu-opening-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  const timeline = createStoryTimeline({ now: () => 5000 })

  // 1) Untouched opening keeps pending across restart recovery.
  await persistence.write({
    id: 'chat-opening', sessionId: 's-opening', mode: 'story', settleStatus: 'idle',
    mvu: { enabled: true, owner: 'official', openingInitialization: { version: 2, status: 'pending' } },
    messages: [{ role: 'assistant', greeting: true, turn: 1, text: '开场白' }],
    timeline: { schemaVersion: 1, branchId: 'b1', revision: 0, checkpoints: [], participants: {}, operations: {}, updatedAt: 1000 }
  })
  // 2) Save already past opening with stuck pending openingInitialization is healed on startup recovery.
  await persistence.write({
    id: 'chat-stuck-mvu', sessionId: 's-stuck', mode: 'story', settleStatus: 'done',
    mvu: { enabled: true, owner: 'official', openingInitialization: { version: 2, status: 'pending' } },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白' },
      { role: 'user', turn: 2, text: '前进' },
      { role: 'assistant', turn: 2, text: '你踏入走廊。' }
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 1, checkpoints: [], participants: {}, updatedAt: 1000,
      operations: {
        'body-2': {
          id: 'body-2', kind: 'body', role: 'body', status: 'completed', turn: 2,
          committedBranchId: 'b1', committedRevision: 1, completedAt: 1000,
          background: { phase: 'completed', role: 'settlement', updatedAt: 1000 }
        }
      }
    }
  })

  const store = {
    readChat: id => persistence.read(id),
    writeChat: (...args) => persistence.write(...args),
    readState: id => persistence.readSessionState(id),
    updateChat: (...args) => persistence.update(...args)
  }
  const tasks = createBackgroundTaskCoordinator({ timeline, store })

  const openingResult = await tasks.recover({ id: 'chat-opening' }, { startedBefore: 2000 })
  assert.equal(openingResult.status, 'unchanged')
  assert.equal((await persistence.read('chat-opening')).mvu.openingInitialization.status, 'pending')

  const stuckBefore = await persistence.read('chat-stuck-mvu')
  assert.equal(assertConversationForkable(stuckBefore, { historical: true }), true)
  const stuckResult = await tasks.recover({ id: 'chat-stuck-mvu' }, { startedBefore: 2000 })
  assert.equal(stuckResult.status, 'recovered')
  const stuckAfter = await persistence.read('chat-stuck-mvu')
  assert.equal(stuckAfter.mvu.openingInitialization.status, 'complete')
  assert.equal(assertConversationForkable(stuckAfter), true)

  // 3) Committing a formal story round also closes pending openingInitialization.
  const openingChat = await persistence.read('chat-opening')
  const begun = timeline.apply({ chat: openingChat, intent: { kind: 'body.begin', turn: 2, userText: '继续' } })
  const committed = timeline.complete({
    chat: begun.chat, operationId: begun.value.operationId, basedOn: begun.value.basedOn,
    outcome: { status: 'success' },
    apply(draft) {
      draft.messages.push({ role: 'user', turn: 2, text: '继续' }, { role: 'assistant', turn: 2, text: '故事开始。' })
    }
  }).chat
  assert.equal(committed.mvu.openingInitialization.status, 'complete')
})
