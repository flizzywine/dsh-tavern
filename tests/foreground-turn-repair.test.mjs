import assert from 'node:assert/strict'
import test from 'node:test'

import {
  chatTurnOrderNeedsRepair,
  createForegroundTurnRepair,
  createTurnRepairScheduler,
  maxVisibleAssistantTurn,
  normalizedMaxAssistantTurn,
  repairChatTurnOrder,
  sessionTurnFloor
} from '../tavern-plugin/lib/domain/foreground-turn-repair.js'
import { compactionSourceDigests, readVerifiedStorySummaries } from '../tavern-plugin/lib/domain/chat-compaction.js'
import { reserveStoryTurns } from '../tavern-plugin/lib/domain/session-events.js'
import { legacyMessageUid } from '../tavern-plugin/lib/domain/message-uid.js'

function message(index, role, turn, extra = {}) {
  return {
    role, turn,
    ...(role === 'assistant' ? { messageUid: 'uid-' + index, text: '正文' + index } : { text: '输入' + index }),
    ...extra
  }
}

test('repairChatTurnOrder 把尾部错位的新回复挪到最大可见轮次之后，并带上同轮玩家行', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 3), message(2, 'assistant', 3),
      message(3, 'user', 4), message(4, 'assistant', 4),
      message(5, 'user', 7), message(6, 'assistant', 7),
      message(7, 'user', 2), message(8, 'assistant', 2)
    ],
    nativeCommits: { 2: { turn: 2, messageIndex: 8, requestId: 'req-new' } },
    regeneratedDshTurns: { 2: 2 }
  }
  const report = repairChatTurnOrder(chat)
  assert.equal(report.changed, true)
  assert.deepEqual(report.moves, [{ messageIndex: 8, fromTurn: 2, toTurn: 8, messageUid: 'uid-8' }])
  assert.equal(report.maxTurn, 8)
  assert.equal(chat.messages[8].turn, 8)
  assert.equal(chat.messages[7].turn, 8)
  assert.deepEqual(chat.messages.slice(0, 7).map(row => row.turn), [1, 3, 3, 4, 4, 7, 7])
  assert.equal(chat.nativeCommits['2'], undefined)
  assert.equal(chat.nativeCommits['8'].turn, 8)
  assert.equal(chat.nativeCommits['8'].requestId, 'req-new')
  assert.equal(chat.regeneratedDshTurns['2'], undefined)
  assert.equal(chat.regeneratedDshTurns['8'], 2)
})

test('repairChatTurnOrder 处理重复轮次且正常顺序不变', () => {
  const chat = { mode: 'story', messages: [
    message(0, 'assistant', 1), message(1, 'user', 2), message(2, 'assistant', 2),
    message(3, 'user', 2), message(4, 'assistant', 2)
  ] }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 4, fromTurn: 2, toTurn: 3, messageUid: 'uid-4' }])
  assert.deepEqual(chat.messages.map(row => row.turn), [1, 2, 2, 3, 3])

  const normal = { mode: 'story', messages: [message(0, 'assistant', 1), message(1, 'user', 2), message(2, 'assistant', 2)] }
  const unchanged = repairChatTurnOrder(normal)
  assert.equal(unchanged.changed, false)
  assert.deepEqual(unchanged.moves, [])
})

test('maxVisibleAssistantTurn 取所有可见助手楼层的最大轮次而不是尾部', () => {
  const chat = { messages: [message(0, 'assistant', 1), message(1, 'assistant', 7), message(2, 'assistant', 2)] }
  assert.equal(maxVisibleAssistantTurn(chat), 7)
  assert.equal(normalizedMaxAssistantTurn(chat), 8)
  assert.equal(chatTurnOrderNeedsRepair(chat), true)
  assert.equal(maxVisibleAssistantTurn({ messages: [] }), 0)
})

test('未提交的助手占位行不参与轮次归一化，也不抬高可见最大轮次', () => {
  const chat = { messages: [
    message(0, 'assistant', 1), message(1, 'assistant', 7),
    message(2, 'user', 2, { placeholder: true }), message(3, 'assistant', 2, { placeholder: true })
  ] }
  assert.equal(maxVisibleAssistantTurn(chat), 7)
  assert.equal(normalizedMaxAssistantTurn(chat), 7)
  assert.equal(chatTurnOrderNeedsRepair(chat), false)
  const report = repairChatTurnOrder(chat)
  assert.equal(report.changed, false)
  assert.deepEqual(report.moves, [])
  assert.equal(chat.messages[2].turn, 2)
  assert.equal(chat.messages[3].turn, 2)
})

test('乱序但最大轮次未变时仍判定需要修复，归一化后的最大值可能等于/超过当前轮', () => {
  const chat = { messages: [message(0, 'assistant', 5), message(1, 'assistant', 4), message(2, 'assistant', 10)] }
  assert.equal(maxVisibleAssistantTurn(chat), 10)
  assert.equal(normalizedMaxAssistantTurn(chat), 10)
  assert.equal(chatTurnOrderNeedsRepair(chat), true)
  repairChatTurnOrder(chat)
  assert.deepEqual(chat.messages.map(row => row.turn), [5, 6, 10])
})

test('重复旧轮次下的映射只归唯一来源，不把旧楼层的重生成映射搬给尾部错位楼层', () => {
  const chat = { messages: [
    message(0, 'assistant', 1), message(1, 'assistant', 2), message(2, 'assistant', 2)
  ], nativeCommits: {
    2: { turn: 2, messageIndex: 2, requestId: 'tail' }
  }, regeneratedDshTurns: { 2: 5 } }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 2, fromTurn: 2, toTurn: 3, messageUid: 'uid-2' }])
  assert.equal(chat.nativeCommits['2'], undefined)
  assert.equal(chat.nativeCommits['3'].requestId, 'tail')
  assert.deepEqual(chat.regeneratedDshTurns, { 2: 5 })
})

test('目标轮次已有 nativeCommit 时保留旧键与目标记录，不覆盖也不丢记录', () => {
  const chat = { messages: [
    message(0, 'assistant', 1), message(1, 'assistant', 2), message(2, 'assistant', 3),
    message(3, 'user', 2), message(4, 'assistant', 2)
  ], nativeCommits: {
    2: { turn: 2, messageIndex: 4, requestId: 'tail' },
    4: { turn: 4, messageIndex: 99, requestId: 'existing' }
  } }
  const report = repairChatTurnOrder(chat)
  assert.equal(report.moves[0].toTurn, 4)
  assert.equal(chat.nativeCommits['2'].requestId, 'tail')
  assert.equal(chat.nativeCommits['4'].requestId, 'existing')
})

test('连续错位把旧映射移向后面的轮次时，先快照再落位，不丢链式提交与重生成映射', () => {
  const chat = { messages: [
    message(0, 'assistant', 5), message(1, 'assistant', 2), message(2, 'assistant', 6)
  ], nativeCommits: {
    2: { turn: 2, messageIndex: 1, requestId: 'bad' },
    6: { turn: 6, messageIndex: 2, requestId: 'later' }
  }, regeneratedDshTurns: { 2: 11, 6: 12 } }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[1, 2, 6], [2, 6, 7]])
  assert.deepEqual(chat.messages.map(row => row.turn), [5, 6, 7])
  assert.equal(chat.nativeCommits['2'], undefined)
  assert.equal(chat.nativeCommits['6'].requestId, 'bad')
  assert.equal(chat.nativeCommits['7'].requestId, 'later')
  assert.deepEqual(chat.regeneratedDshTurns, { 6: 11, 7: 12 })
})

test('sessionTurnFloor 取已开始或结束的最大原生轮号', () => {
  assert.equal(sessionTurnFloor([]), 0)
  assert.equal(sessionTurnFloor([
    { type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
  ]), 1)
})

test('repairChat 先归一化聊天轮次，再把绑定的原生会话预留到最大可见轮次', async () => {
  let stored = {
    id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-old',
    messages: [message(0, 'assistant', 1), message(1, 'assistant', 4), message(2, 'assistant', 2)]
  }
  const reserved = []
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(stored),
    updateChat: async (_id, mutate) => {
      const changed = mutate(stored)
      if (changed) stored = changed
      return changed
    },
    readNativeEvents: async () => [
      { type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
    ],
    reserveSessionTurns: async (sessionId, maxTurn, info) => { reserved.push({ sessionId, maxTurn, info }) },
    logger: { warn() {} }
  })
  const result = await repair.repairChat(stored, { reason: 'startup' })
  assert.equal(result.changed, true)
  assert.equal(stored.messages[2].turn, 5)
  assert.equal(result.maxTurn, 5)
  assert.deepEqual(result.session, { rotated: false, reserved: true, floor: 5, before: 1 })
  assert.deepEqual(reserved, [{ sessionId: 'session-old', maxTurn: 5, info: { reason: 'startup' } }])
})

test('repairChat 在原生会话不可读取时走换轨回退', async () => {
  const rotated = []
  const repair = createForegroundTurnRepair({
    readChat: async () => ({ id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-gone',
      messages: [message(0, 'assistant', 1), message(1, 'assistant', 3), message(2, 'assistant', 2)] }),
    updateChat: async (_id, mutate) => mutate({ id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-gone',
      messages: [message(0, 'assistant', 1), message(1, 'assistant', 3), message(2, 'assistant', 2)] }),
    readNativeEvents: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) },
    reserveSessionTurns: async () => { throw new Error('should not reserve missing session') },
    rotateSession: async (sessionId, options) => { rotated.push({ sessionId, options }); return { sessionId: 'session-new' } },
    logger: { warn() {} }
  })
  const result = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(result.session.rotated, true)
  assert.equal(result.session.sessionId, 'session-new')
  assert.deepEqual(rotated, [{ sessionId: 'session-gone', options: { purgeOld: false, reason: 'startup' } }])
})

test('repairChat 在会话忙碌跳过时安排空闲后重试', async () => {
  const scheduled = []
  const repair = createForegroundTurnRepair({
    readChat: async () => ({ id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-busy',
      messages: [message(0, 'assistant', 1), message(1, 'assistant', 2)] }),
    updateChat: async () => { throw new Error('忙碌时不应写 Chat') },
    readNativeEvents: async () => [],
    reserveSessionTurns: async () => { throw new Error('忙碌时不应预留') },
    isSessionBusy: () => true,
    requestSessionRepair: (sessionId, chatId) => scheduled.push([sessionId, chatId]),
    logger: { warn() {} }
  })
  const result = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(result.skippedBusy, true)
  assert.deepEqual(scheduled, [['session-busy', 'chat-1']])
})

test('reserveSessionTurns 在取得会话后发现忙碌时不记账并返回 busy', async () => {
  const repair = createForegroundTurnRepair({
    readNativeEvents: async () => [{ type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1 } }],
    reserveSessionTurns: async () => false,
    logger: { warn() {} }
  })
  const result = await repair.reserveTurns('session-1', 5, 'startup')
  assert.deepEqual(result, { rotated: false, reserved: false, floor: 1, busy: true })
})

test('assertTurnAlignment 阻止原生轮号不大于可见最大轮次的生成', async () => {
  const chat = { id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-old',
    messages: [message(0, 'assistant', 1), message(1, 'assistant', 7)] }
  const scheduled = []
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(chat),
    updateChat: async () => undefined,
    readNativeEvents: async () => [],
    reserveSessionTurns: async () => { throw new Error('guard 阶段不应在打开的回合里预留轮次') },
    requestSessionRepair: (sessionId, chatId) => scheduled.push([sessionId, chatId]),
    logger: { warn() {} }
  })
  await assert.rejects(() => repair.assertTurnAlignment({ sessionId: 'session-old', turn: 2, chat }),
    error => error.code === 'TAVERN_TURN_OUT_OF_ORDER' && error.details.turn === 2 && error.details.maxTurn === 7)
  assert.deepEqual(scheduled, [['session-old', 'chat-1']])
  await repair.assertTurnAlignment({ sessionId: 'session-old', turn: 8, chat })
})

test('assertTurnAlignment 在原生轮号高于旧最大值但低于修复后最大值时先归一化并拦截', async () => {
  let stored = { id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-old',
    messages: [message(0, 'assistant', 1), message(1, 'assistant', 7), message(2, 'assistant', 2)] }
  const scheduled = []
  let writes = 0
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(stored),
    updateChat: async (_id, mutation) => {
      writes++
      const next = mutation(stored)
      if (next) stored = next
      return next
    },
    readNativeEvents: async () => [],
    reserveSessionTurns: async () => { throw new Error('guard 阶段不应预留轮次') },
    requestSessionRepair: (sessionId, chatId) => scheduled.push([sessionId, chatId]),
    logger: { warn() {} }
  })
  await assert.rejects(() => repair.assertTurnAlignment({ sessionId: 'session-old', turn: 8, chat: structuredClone(stored) }),
    error => error.code === 'TAVERN_TURN_OUT_OF_ORDER' && error.details.turn === 8 && error.details.maxTurn === 8)
  assert.equal(writes, 1)
  assert.deepEqual(stored.messages.map(row => row.turn), [1, 7, 8])
  assert.deepEqual(scheduled, [['session-old', 'chat-1']])
})

test('createTurnRepairScheduler 等待 agent 空闲后执行一次延后修复', async () => {
  let release
  const idle = new Promise(resolve => { release = resolve })
  const repaired = []
  const schedule = createTurnRepairScheduler({
    getAgent: () => ({ whenIdle: () => idle }),
    repair: async (chatId, sessionId) => { repaired.push([chatId, sessionId]) },
    logger: { warn() {} }
  })
  const first = schedule('session-old', 'chat-1')
  const second = schedule('session-old', 'chat-1')
  assert.equal(first, second)
  await Promise.resolve()
  assert.deepEqual(repaired, [])
  release()
  await first
  assert.deepEqual(repaired, [['chat-1', 'session-old']])
  await schedule('session-old', 'chat-1')
  assert.equal(repaired.length, 2)
})

test('旧轮次共享时，操作、检查点和前景帧只迁走属于错位楼层的部分', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 5, { text: '输入5' }), message(4, 'assistant', 5),
      message(5, 'user', 2, { text: '错位输入2' }), message(6, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    timeline: {
      schemaVersion: 1, branchId: 'branch-1',
      operations: {
        'op-old2': { id: 'op-old2', kind: 'body', status: 'completed', turn: 2, userText: '旧输入2', createdAt: 100 },
        'op-new2': { id: 'op-new2', kind: 'body', status: 'completed', turn: 2, userText: '错位输入2', createdAt: 300 },
        'op-old5': { id: 'op-old5', kind: 'body', status: 'completed', turn: 5, userText: '输入5', createdAt: 200 },
        'op-failed2': { id: 'op-failed2', kind: 'body', status: 'failed', turn: 2, userText: '错位输入2', createdAt: 400 }
      },
      checkpoints: [
        { id: 'cp-old2', operationId: 'op-old2', turn: 2, userText: '旧输入2' },
        { id: 'cp-new2', operationId: 'op-new2', turn: 2, userText: '错位输入2' },
        { id: 'cp-legacy-new', turn: 2, userText: '错位输入2' },
        { id: 'cp-legacy-old', turn: 2, userText: '旧输入2' }
      ]
    },
    foregroundFrames: {
      'op-old2': { kind: 'foreground', operationId: 'op-old2', turn: 2, branchId: 'branch-1' },
      'op-new2': { kind: 'foreground', operationId: 'op-new2', turn: 2, branchId: 'branch-1' },
      'op-failed2': { kind: 'foreground', operationId: 'op-failed2', turn: 2, branchId: 'branch-1' },
      'trimmed-same-turn': { kind: 'foreground', operationId: 'op-trimmed', turn: 2, branchId: 'branch-1' }
    }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 6, fromTurn: 2, toTurn: 6, messageUid: 'bad-2' }])
  assert.equal(chat.timeline.operations['op-old2'].turn, 2)
  assert.equal(chat.timeline.operations['op-new2'].turn, 6)
  assert.equal(chat.timeline.operations['op-old5'].turn, 5)
  assert.equal(chat.timeline.operations['op-failed2'].turn, 2)
  assert.deepEqual(chat.timeline.checkpoints.map(item => [item.id, item.turn]), [
    ['cp-old2', 2], ['cp-new2', 6], ['cp-legacy-new', 6], ['cp-legacy-old', 2]
  ])
  assert.deepEqual(Object.fromEntries(Object.entries(chat.foregroundFrames).map(([key, value]) => [key, value.turn])), {
    'op-old2': 2, 'op-new2': 6, 'op-failed2': 2, 'trimmed-same-turn': 2
  })
})

test('独占旧轮的输入编辑、运行输入和剧本准备状态迁到新轮次', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'assistant', 7),
      message(2, 'user', 2, { text: '错位输入2' }), message(3, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    userInputEdits: { '2': { text: '错位输入2', id: 'edit-2' }, '7': { text: '旧输入7', id: 'edit-7' } },
    runtimeInputs: { '2': { source: '错位输入2', text: '展开后的输入2' }, '7': { source: '旧输入7', text: '旧输入7' } },
    scriptState: { cursor: 1, prepared: { nativeTurn: 2, userText: '错位输入2', chunkId: 'chunk-2' } },
    foregroundFrames: {
      'trimmed-op': { kind: 'foreground', operationId: 'trimmed-op', turn: 2, branchId: 'branch-1' }
    },
    timeline: { schemaVersion: 1, branchId: 'branch-1' }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 3, fromTurn: 2, toTurn: 8, messageUid: 'bad-2' }])
  assert.equal(chat.userInputEdits['2'], undefined)
  assert.equal(chat.userInputEdits['8'].id, 'edit-2')
  assert.equal(chat.userInputEdits['7'].id, 'edit-7')
  assert.equal(chat.runtimeInputs['2'], undefined)
  assert.equal(chat.runtimeInputs['8'].text, '展开后的输入2')
  assert.equal(chat.runtimeInputs['7'].text, '旧输入7')
  assert.equal(chat.scriptState.prepared.nativeTurn, 8)
  assert.equal(chat.scriptState.prepared.chunkId, 'chunk-2')
  assert.equal(chat.foregroundFrames['trimmed-op'].turn, 8)
})

test('旧轮共享时，文本指向保留楼层的输入编辑和剧本状态不迁移', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    userInputEdits: { '2': { text: '旧输入2', id: 'edit-old' } },
    runtimeInputs: { '2': { source: '旧输入2', text: '旧展开' } },
    scriptState: { prepared: { nativeTurn: 2, userText: '旧输入2', chunkId: 'chunk-old' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 4, fromTurn: 2, toTurn: 3, messageUid: 'bad-2' }])
  assert.equal(chat.userInputEdits['2'].id, 'edit-old')
  assert.equal(chat.userInputEdits['3'], undefined)
  assert.equal(chat.runtimeInputs['2'].text, '旧展开')
  assert.equal(chat.runtimeInputs['3'], undefined)
  assert.equal(chat.scriptState.prepared.nativeTurn, 2)
})

test('compaction 端点属于错位楼层时更新轮次边界，摘要校验摘要值保持不变', () => {
  const digest = 'a'.repeat(64)
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'assistant', 3),
      message(2, 'user', 2), message(3, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    compaction: {
      version: 1, throughMessageUid: 'bad-2', throughTurn: 2,
      volumes: [{ id: 'v1', fromTurn: 2, throughTurn: 2, throughMessageUid: 'bad-2',
        sourceRange: { kind: 'volume', fromTurn: 2, digest }, text: '【剧情摘要】前情' }]
    }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves, [{ messageIndex: 3, fromTurn: 2, toTurn: 4, messageUid: 'bad-2' }])
  assert.equal(chat.compaction.throughTurn, 4)
  assert.equal(chat.compaction.throughMessageUid, 'bad-2')
  assert.equal(chat.compaction.volumes[0].throughTurn, 4)
  assert.equal(chat.compaction.volumes[0].fromTurn, 4)
  assert.equal(chat.compaction.volumes[0].sourceRange.fromTurn, 4)
  assert.equal(chat.compaction.volumes[0].sourceRange.digest, digest)
})

test('compaction 端点不是错位楼层时保持原覆盖范围不变', () => {
  const digest = 'b'.repeat(64)
  const compaction = {
    version: 1, throughMessageUid: 'uid-2', throughTurn: 7,
    volumes: [{ id: 'v1', fromTurn: 1, throughTurn: 7, throughMessageUid: 'uid-2',
      sourceRange: { kind: 'volume', fromTurn: 1, digest }, text: '【剧情摘要】前情' }]
  }
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 7), message(2, 'assistant', 7),
      message(3, 'user', 2), message(4, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    compaction: structuredClone(compaction)
  }
  repairChatTurnOrder(chat)
  assert.deepEqual(chat.compaction, compaction)
})

test('连续错位时输入编辑、运行输入和剧本状态按原槽快照搬迁，不覆盖后一栋的旧记录', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 5),
      message(1, 'user', 2, { text: 'A' }), message(2, 'assistant', 2),
      message(3, 'user', 6, { text: 'B' }), message(4, 'assistant', 6)
    ],
    userInputEdits: { '2': { text: 'A', id: 'e2' }, '6': { text: 'B', id: 'e6' } },
    runtimeInputs: { '2': { source: 'A', text: 'pA' }, '6': { source: 'B', text: 'pB' } },
    scriptState: { prepared: { nativeTurn: 6, userText: 'B', chunkId: 'chunk-b' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[2, 2, 6], [4, 6, 7]])
  assert.deepEqual(chat.userInputEdits, { '6': { text: 'A', id: 'e2' }, '7': { text: 'B', id: 'e6' } })
  assert.deepEqual(chat.runtimeInputs, { '6': { source: 'A', text: 'pA' }, '7': { source: 'B', text: 'pB' } })
  assert.equal(chat.scriptState.prepared.nativeTurn, 7)
})

test('旧轮共享且保留楼层没有操作记录时，错位楼层自己的操作、检查点和前景帧仍需迁移', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2)
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1',
      operations: { 'op-new': { id: 'op-new', kind: 'body', status: 'completed', turn: 2, userText: '错位输入2', createdAt: 100 } },
      checkpoints: [{ id: 'cp-new', operationId: 'op-new', turn: 2, userText: '错位输入2' }]
    },
    foregroundFrames: { 'op-new': { kind: 'foreground', operationId: 'op-new', turn: 2, branchId: 'b1' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[4, 2, 3]])
  assert.equal(chat.timeline.operations['op-new'].turn, 3)
  assert.equal(chat.timeline.checkpoints[0].turn, 3)
  assert.equal(chat.foregroundFrames['op-new'].turn, 3)
})

test('操作已被裁剪时，检查点和前景帧按用户文本认领错位楼层；别的分支帧不迁', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2)
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b1', operations: {},
      checkpoints: [{ id: 'cp-trimmed', operationId: 'op-gone', turn: 2, userText: '错位输入2' }]
    },
    foregroundFrames: {
      'trimmed-new': { kind: 'foreground', operationId: 'op-gone-new', turn: 2, branchId: 'b1', userInput: { sourceText: '错位输入2', projectedText: '错位输入2' } },
      'trimmed-old': { kind: 'foreground', operationId: 'op-gone-old', turn: 2, branchId: 'b1', userInput: { sourceText: '旧输入2', projectedText: '旧输入2' } },
      'other-branch': { kind: 'foreground', operationId: 'op-gone-other', turn: 2, branchId: 'b0', userInput: { sourceText: '错位输入2', projectedText: '错位输入2' } }
    }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[4, 2, 3]])
  assert.equal(chat.timeline.checkpoints[0].turn, 3)
  assert.equal(chat.foregroundFrames['trimmed-new'].turn, 3)
  assert.equal(chat.foregroundFrames['trimmed-old'].turn, 2)
  assert.equal(chat.foregroundFrames['other-branch'].turn, 2)
})

test('别的分支遗留的正文操作不会被当成本分支错位楼层的操作；运行中的操作不迁移', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'assistant', 5),
      message(2, 'user', 2, { text: '错位输入2' }), message(3, 'assistant', 2)
    ],
    timeline: {
      schemaVersion: 1, branchId: 'b2',
      operations: {
        'op-current': { id: 'op-current', kind: 'body', status: 'completed', turn: 2, userText: '错位输入2', createdAt: 100, basedOn: { branchId: 'b2', revision: 1 } },
        'op-old-branch': { id: 'op-old-branch', kind: 'body', status: 'completed', turn: 2, userText: '旧分支', createdAt: 500, basedOn: { branchId: 'b1', revision: 9 }, committedBranchId: 'b1' },
        'op-running': { id: 'op-running', kind: 'body', status: 'running', turn: 2, userText: '错位输入2', createdAt: 900 }
      }
    },
    foregroundFrames: {
      'same-branch': { kind: 'foreground', operationId: 'op-current', turn: 2, branchId: 'b2' },
      'other-branch': { kind: 'foreground', operationId: 'op-current', turn: 2, branchId: 'b0' }
    }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[3, 2, 6]])
  assert.equal(chat.timeline.operations['op-current'].turn, 6)
  assert.equal(chat.timeline.operations['op-old-branch'].turn, 2)
  assert.equal(chat.timeline.operations['op-running'].turn, 2)
  assert.equal(chat.foregroundFrames['same-branch'].turn, 6)
  assert.equal(chat.foregroundFrames['other-branch'].turn, 2)
})

test('旧轮共享时运行输入按原始 source 文本认领，不拿宏展开后的 text 比较', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2)
    ],
    runtimeInputs: { '2': { source: '错位输入2', text: '展开后的输入' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[4, 2, 3]])
  assert.deepEqual(chat.runtimeInputs, { '3': { source: '错位输入2', text: '展开后的输入' } })
})

test('共享旧轮且原生提交缺少 messageIndex 时保留旧记录，不覆盖目标运行输入', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2)
    ],
    nativeCommits: { 2: { turn: 2 } },
    timeline: {
      schemaVersion: 1, branchId: 'b1',
      operations: { 'op-new': { id: 'op-new', kind: 'body', status: 'completed', turn: 2, userText: '错位输入2', createdAt: 100 } },
      checkpoints: [{ id: 'cp-new', operationId: 'op-new', turn: 2, userText: '错位输入2' }]
    },
    foregroundFrames: { 'op-new': { kind: 'foreground', operationId: 'op-new', turn: 2, branchId: 'b1' } },
    runtimeInputs: { 2: { source: '错位输入2', text: 'p' }, 3: { source: '目标已有', text: 'keep' } },
    userInputEdits: { 2: { text: '错位输入2', id: 'e2' }, 3: { text: '目标已有', id: 'e3' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[4, 2, 3]])
  assert.equal(chat.nativeCommits['2'].turn, 2)
  assert.equal(chat.timeline.operations['op-new'].turn, 2)
  assert.equal(chat.timeline.checkpoints[0].turn, 2)
  assert.equal(chat.foregroundFrames['op-new'].turn, 2)
  assert.deepEqual(chat.runtimeInputs, { 2: { source: '错位输入2', text: 'p' }, 3: { source: '目标已有', text: 'keep' } })
  assert.deepEqual(chat.userInputEdits, { 2: { text: '错位输入2', id: 'e2' }, 3: { text: '目标已有', id: 'e3' } })
})

test('共享旧键的无索引提交可由唯一的原始输入认领', () => {
  const chat = {
    messages: [
      message(0, 'user', 2, { text: '较早输入' }), message(1, 'assistant', 2),
      message(2, 'user', 2, { text: '显示输入', sourceText: '原始输入' }), message(3, 'assistant', 2)
    ],
    nativeCommits: { 2: { turn: 2, userText: '原始输入' } }
  }
  repairChatTurnOrder(chat)
  assert.deepEqual(chat.nativeCommits, { 3: { turn: 3, messageIndex: 3, userText: '原始输入' } })
})

test('目标轮已有运行输入时不覆盖，保留旧键记录', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }), message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }), message(4, 'assistant', 2)
    ],
    nativeCommits: { 2: { turn: 2, messageIndex: 4 } },
    runtimeInputs: { 2: { source: '错位输入2', text: 'p' }, 3: { source: '目标已有', text: 'keep' } },
    userInputEdits: { 2: { text: '错位输入2', id: 'e2' }, 3: { text: '目标已有', id: 'e3' } }
  }
  const report = repairChatTurnOrder(chat)
  assert.deepEqual(report.moves.map(move => [move.messageIndex, move.fromTurn, move.toTurn]), [[4, 2, 3]])
  assert.equal(chat.nativeCommits['3'].messageIndex, 4)
  assert.deepEqual(chat.runtimeInputs, { 2: { source: '错位输入2', text: 'p' }, 3: { source: '目标已有', text: 'keep' } })
  assert.deepEqual(chat.userInputEdits, { 2: { text: '错位输入2', id: 'e2' }, 3: { text: '目标已有', id: 'e3' } })
})

test('改轮号后仍可读取原存档中有效的分卷摘要', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }),
      message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }),
      message(4, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    compaction: {
      version: 1, throughMessageUid: 'bad-2', throughTurn: 2,
      volumes: [{ id: 'v1', fromTurn: 2, throughTurn: 2, throughMessageUid: 'bad-2',
        text: '【剧情摘要】前情',
        sourceRange: { kind: 'volume', fromTurn: 2, digest: '' } }]
    }
  }
  const digest = compactionSourceDigests(chat, new Set([2])).get(2).digest
  chat.compaction.volumes[0].sourceRange.digest = digest
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
  repairChatTurnOrder(chat)
  assert.equal(chat.compaction.volumes[0].throughTurn, 3)
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
})

test('reserveStoryTurns 收尾半条 turn/start 并继续预留', () => {
  const events = [{ seq: 0, type: 'turn/start', data: { turn: 14 } }]
  const session = {
    events,
    append(type, data) {
      const event = { seq: events.length, type, data }
      events.push(event)
      return event
    }
  }
  const agent = { phase: { kind: 'idle', lastTurn: 14 } }
  reserveStoryTurns(session, 17, agent)
  assert.deepEqual(events.map(event => [event.type, event.data.turn]), [
    ['turn/start', 14], ['turn/end', 14],
    ['turn/start', 15], ['turn/end', 15],
    ['turn/start', 16], ['turn/end', 16],
    ['turn/start', 17], ['turn/end', 17]
  ])
  assert.equal(agent.phase.lastTurn, 17)
})

test('repairChat 在部分落盘失败后再次修复可以继续', async () => {
  const events = [{ seq: 0, type: 'turn/start', data: { turn: 14 } }]
  let failOnce = true
  const session = {
    events,
    append(type, data) {
      const event = { seq: events.length, type, data }
      events.push(event)
      if (failOnce && type === 'turn/start' && data.turn === 15) {
        failOnce = false
        throw new Error('half turn/start')
      }
      return event
    }
  }
  const chat = {
    id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-1',
    messages: [message(0, 'assistant', 17)]
  }
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(chat),
    updateChat: async (_id, mutate) => mutate(structuredClone(chat)),
    readNativeEvents: async () => events,
    reserveSessionTurns: async (_sessionId, maxTurn) => { reserveStoryTurns(session, maxTurn, { phase: { kind: 'idle', lastTurn: 14 } }); return true },
    logger: { warn() {} }
  })
  await assert.rejects(() => repair.repairChatById('chat-1', { reason: 'startup' }), /half turn\/start/)
  const result = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(result.session.reserved, true)
  assert.equal(result.session.floor, 17)
  assert.equal(events.at(-1).type, 'turn/end')
  assert.equal(events.at(-1).data.turn, 17)
})

test('原生事件暂时读取失败不换轨，下次修复继续', async () => {
  let attempts = 0
  const rotated = []
  const reserved = []
  const chat = {
    id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-1',
    messages: [message(0, 'assistant', 1), message(1, 'assistant', 3)]
  }
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(chat),
    updateChat: async (_id, mutate) => mutate(structuredClone(chat)),
    readNativeEvents: async () => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('i/o'), { code: 'EIO' })
      return [{ type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }]
    },
    reserveSessionTurns: async () => { reserved.push(1) },
    rotateSession: async () => { rotated.push(1); return { sessionId: 'session-new' } },
    logger: { warn() {} }
  })
  const first = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(first.session.rotated, false)
  assert.equal(first.session.unavailable, true)
  assert.equal(first.session.retry, true)
  assert.deepEqual(rotated, [])
  const second = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(second.session.reserved, true)
  assert.equal(second.session.rotated, false)
  assert.equal(reserved.length, 1)
})

test('assertTurnAlignment 通过时返回修复后的聊天状态', async () => {
  let stored = {
    id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-old',
    messages: [message(0, 'assistant', 1), message(1, 'assistant', 2), message(2, 'assistant', 3), message(3, 'assistant', 2)]
  }
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(stored),
    updateChat: async (_id, mutate) => {
      const next = mutate(stored)
      if (next) stored = next
      return next
    },
    readNativeEvents: async () => [],
    reserveSessionTurns: async () => { throw new Error('guard should not reserve') },
    logger: { warn() {} }
  })
  const result = await repair.assertTurnAlignment({ sessionId: 'session-old', turn: 5, chat: structuredClone(stored) })
  assert.deepEqual(result.chat.messages.map(row => row.turn), [1, 2, 3, 4])
})

test('延后修复在宿主保留输入时只唤醒一次，不新增输入', async () => {
  const calls = []
  const input = { id: 'm1', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: { nextTurn: [input], nextStep: [], remove(id) { calls.push(['remove', id]) } },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    wakeDriver() { calls.push(['wake']) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ session: { reserved: true } }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [['wake']])
  assert.deepEqual(agent.inbox.nextTurn.map(message => message.id), ['m1'])
})

test('宿主保留本轮输入时原位唤醒，不把队列顺序改成后面的无关输入在前', async () => {
  const calls = []
  const input = { id: 'A', role: 'user', content: [{ type: 'text', text: '本轮输入' }], source: { kind: 'human' } }
  const later = { id: 'B', role: 'user', content: [{ type: 'text', text: '后发输入' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: { nextTurn: [input, later], nextStep: [], remove(id) { calls.push(['remove', id]) } },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    wakeDriver() { calls.push(['wake']) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ session: { reserved: true } }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [['wake']])
  assert.deepEqual(agent.inbox.nextTurn.map(message => message.id), ['A', 'B'])
})

test('无原位唤醒能力时保留两个队列的边界和顺序', async () => {
  const calls = []
  const input = { id: 'A', role: 'user', content: [{ type: 'text', text: '本轮输入' }], source: { kind: 'human' } }
  const later = { id: 'B', role: 'user', content: [{ type: 'text', text: '后发输入' }], source: { kind: 'human' } }
  const steer = { id: 'C', role: 'user', content: [{ type: 'text', text: '待插入输入' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: {
      nextTurn: [input, later], nextStep: [steer],
      remove(id) {
        calls.push(['remove', id])
        const index = agent.inbox.nextTurn.findIndex(message => message.id === id)
        if (index >= 0) agent.inbox.nextTurn.splice(index, 1)
      }
    },
    send(message, target, wakeup) {
      calls.push(['send', message.id, target, wakeup])
      if (target === 'next-turn') agent.inbox.nextTurn.push(message)
    },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ session: { reserved: true } }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [])
  assert.deepEqual(agent.inbox.nextTurn.map(message => message.id), ['A', 'B'])
  assert.deepEqual(agent.inbox.nextStep.map(message => message.id), ['C'])
})

test('延后修复在宿主丢弃输入时补发保留的输入一次', async () => {
  const calls = []
  const input = { id: 'm1', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: { nextTurn: [], nextStep: [], remove(id) { calls.push(['remove', id]) } },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ session: { reserved: true } }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [['send', 'm1', 'next-turn', true]])
})

test('守卫输入只重排本轮消息，不动无关的待处理输入', async () => {
  const calls = []
  const input = { id: 'm1', role: 'user', content: [{ type: 'text', text: '本轮输入' }], source: { kind: 'human' } }
  const unrelated = { id: 'ctx', role: 'user', content: [{ type: 'text', text: '其他输入' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: {
      nextTurn: [unrelated], nextStep: [],
      remove(id) { calls.push(['remove', id]) }
    },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ session: { reserved: true } }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [['send', 'm1', 'next-turn', true]])
})

test('修复未完成时不恢复旧输入，后续无输入调用也不会补发', async () => {
  const calls = []
  const input = { id: 'm1', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } }
  let ready = false
  const agent = {
    phase: { kind: 'idle' },
    inbox: { nextTurn: [], nextStep: [], remove(id) { calls.push(['remove', id]) } },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ready ? { session: { reserved: true } } : { session: { unavailable: true, retry: true } },
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [])
  ready = true
  await scheduler('session-1', 'chat-1')
  assert.deepEqual(calls, [])
})

test('改轮号后无 messageUid 的旧楼层分卷摘要仍可读取', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }),
      message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }),
      message(4, 'assistant', 2, { messageUid: undefined })
    ],
    compaction: {
      version: 1, throughTurn: 2,
      volumes: [{ id: 'v1', fromTurn: 2, throughTurn: 2,
        text: '【剧情摘要】前情',
        sourceRange: { kind: 'volume', fromTurn: 2, digest: '' } }]
    }
  }
  const uid = legacyMessageUid(chat.messages[4], 4)
  chat.compaction.throughMessageUid = uid
  chat.compaction.volumes[0].throughMessageUid = uid
  const digest = compactionSourceDigests(chat, new Set([2])).get(2).digest
  chat.compaction.volumes[0].sourceRange.digest = digest
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
  repairChatTurnOrder(chat)
  assert.equal(chat.messages[4].messageUid, uid)
  assert.equal(chat.compaction.volumes[0].throughTurn, 3)
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
})

test('可见最大轮等于开放空轮时仍收尾半条 turn/start', async () => {
  const events = [{ seq: 0, type: 'turn/start', data: { turn: 14 } }]
  const session = {
    events,
    append(type, data) {
      const event = { seq: events.length, type, data }
      events.push(event)
      return event
    }
  }
  const chat = {
    id: 'chat-1', mode: 'story', requestMode: 'dsh', sessionId: 'session-1',
    messages: [message(0, 'assistant', 14)]
  }
  const agent = { phase: { kind: 'idle', lastTurn: 13 } }
  const repair = createForegroundTurnRepair({
    readChat: async () => structuredClone(chat),
    updateChat: async (_id, mutate) => mutate(structuredClone(chat)),
    readNativeEvents: async () => events,
    reserveSessionTurns: async (_sessionId, maxTurn) => {
      reserveStoryTurns(session, maxTurn, agent)
      return true
    },
    logger: { warn() {} }
  })
  const result = await repair.repairChatById('chat-1', { reason: 'startup' })
  assert.equal(result.session.reserved, true)
  assert.equal(events.at(-1).type, 'turn/end')
  assert.equal(events.at(-1).data.turn, 14)
  assert.equal(agent.phase.lastTurn, 14)
})

test('目标轮已有重生成映射时保留旧键与目标映射', () => {
  const chat = {
    messages: [
      message(0, 'assistant', 1), message(1, 'assistant', 3), message(2, 'assistant', 2)
    ],
    regeneratedDshTurns: { 2: 11, 4: 12 }
  }
  const report = repairChatTurnOrder(chat)
  assert.equal(report.moves[0].toTurn, 4)
  assert.deepEqual(chat.regeneratedDshTurns, { 2: 11, 4: 12 })
})

test('改轮号不会把原本无效的分卷摘要变有效', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }),
      message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }),
      message(4, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    compaction: {
      version: 1, throughMessageUid: 'bad-2', throughTurn: 2,
      volumes: [{ id: 'v1', fromTurn: 2, throughTurn: 2, throughMessageUid: 'bad-2',
        text: '【剧情摘要】前情',
        sourceRange: { kind: 'volume', fromTurn: 2, digest: 'a'.repeat(64) } }]
    }
  }
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 0)
  repairChatTurnOrder(chat)
  assert.equal(chat.compaction.volumes[0].throughTurn, 3)
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 0)
})

test('忙碌跳过报告不会恢复旧输入', async () => {
  const calls = []
  const input = { id: 'm1', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } }
  const agent = {
    phase: { kind: 'idle' },
    inbox: { nextTurn: [], nextStep: [], remove(id) { calls.push(['remove', id]) } },
    send(message, target, wakeup) { calls.push(['send', message.id, target, wakeup]) },
    whenIdle: async () => {}
  }
  const scheduler = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: async () => ({ skippedBusy: true, chat: {} }),
    logger: { warn() {} }
  })
  await scheduler('session-1', 'chat-1', [input])
  assert.deepEqual(calls, [])
})

test('分卷 throughTurn 为字符串时改轮号后仍可读取摘要', () => {
  const chat = {
    mode: 'story',
    messages: [
      message(0, 'assistant', 1, { greeting: true }),
      message(1, 'user', 2, { text: '旧输入2' }),
      message(2, 'assistant', 2),
      message(3, 'user', 2, { text: '错位输入2' }),
      message(4, 'assistant', 2, { messageUid: 'bad-2' })
    ],
    compaction: {
      version: 1, throughMessageUid: 'bad-2', throughTurn: '2',
      volumes: [{ id: 'v1', fromTurn: 2, throughTurn: '2', throughMessageUid: 'bad-2',
        text: '【剧情摘要】前情',
        sourceRange: { kind: 'volume', fromTurn: 2, digest: '' } }]
    }
  }
  const digest = compactionSourceDigests(chat, new Set([2])).get(2).digest
  chat.compaction.volumes[0].sourceRange.digest = digest
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
  repairChatTurnOrder(chat)
  assert.equal(Number(chat.compaction.volumes[0].throughTurn), 3)
  assert.equal(readVerifiedStorySummaries(chat, 99).length, 1)
})
