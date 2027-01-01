import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { loadBootSessionClass } from './fixtures/dsh-session-boot.mjs'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { holdHostSessionTurns } from '../tavern-plugin/lib/host/sessions.js'
import {
  createDetachedSessionPreview,
  openTurnStep,
  compactionOpen,
  completedCompactionEpoch,
  sessionEventAt,
  sessionEvents,
  sessionScanState,
  sessionSurfaceEvents,
  ensureSessionSystemHead,
  releaseOpeningTurn
} from '../tavern-plugin/lib/domain/session-events.js'
import { replaceSessionSurface } from '../tavern-plugin/lib/domain/session-surface-mutations.js'
import { visibleContextMessages } from '../tavern-plugin/lib/domain/worldbook-context-delta.js'
import { liveContextUpdate } from '../tavern-plugin/lib/domain/card-system-prompt.js'
import {
  extractBackgroundCarryover,
  seedRotatedBackgroundSession,
  shouldRotateBackgroundSession
} from '../tavern-plugin/lib/domain/background-session-rotation.js'
import { createBackgroundAgentSessions } from '../tavern-plugin/lib/background-agent-sessions.js'
import { resolveHistoryCompactionBoundary } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { readSessionStablePrefix } from '../tavern-plugin/lib/domain/session-stable-prefix.js'
import { upgradeReferences } from '../tavern-plugin/lib/domain/session-upgrade-references.js'
import { turnStartIndex } from '../tavern-plugin/lib/domain/session-turn-input.js'
import { activeStoryTurn } from '../tavern-plugin/lib/domain/story-tool-submission.js'
import { uncommittedRounds } from '../tavern-plugin/lib/domain/uncommitted-rounds.js'
import { createStoryReconciliation } from '../tavern-plugin/lib/domain/story-reconciliation.js'
import { createGameFootprint } from '../tavern-plugin/lib/domain/game-footprint.js'
import { createBackgroundSessionRetirement } from '../tavern-plugin/lib/domain/background-session-retirement.js'
import { createForegroundSessionReaper } from '../tavern-plugin/lib/domain/foreground-session-reaper.js'
import { createForegroundSessionRotation } from '../tavern-plugin/lib/domain/foreground-session-rotation.js'
import { createForegroundTurnRepair } from '../tavern-plugin/lib/domain/foreground-turn-repair.js'
import { blockedTurnRepairIds, createTurnRepairInputs, turnRepairAttachment } from '../tavern-plugin/lib/domain/turn-repair-inputs.js'
import { forkConversationChat } from '../tavern-plugin/lib/domain/conversation-fork.js'
import { createChatReads } from '../tavern-plugin/lib/domain/chat-reads.js'
import { createTavernConversationRegistry } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

async function loadNativeDshSession() {
  if (!process.env.DSH_BOOT_MODULE) return null
  const req = createRequire(process.env.DSH_BOOT_MODULE)
  const [Session, { validateStoredEvents }] = await Promise.all([
    loadBootSessionClass(pathToFileURL(process.env.DSH_BOOT_MODULE)),
    import(pathToFileURL(req.resolve('@deepseek-ai/dsh-session-persistence')).href)
  ])
  return { Session, validateStoredEvents }
}

test('sessionEventAt 与 sessionSurfaceEvents 只按可见节点 O(S) 访问，不遍历历史旧事件', () => {
  let historicalReads = 0
  const events = []
  for (let i = 0; i < 4000; i++) {
    events.push({
      seq: i,
      get type() { historicalReads++; return 'user/message' },
      data: { id: 'old-' + i, role: 'user', content: [{ type: 'text', text: 'old' }] }
    })
  }
  const activeSeq = events.length
  events.push({
    seq: activeSeq,
    type: 'user/message',
    data: {
      id: 'live-1',
      role: 'user',
      content: [{ type: 'text', text: 'current' }],
      source: { kind: 'plugin:dsh-tavern', trace: { cardSystemPromptSnapshot: { schemaVersion: 1, text: 'sys', rendered: 'current' } } }
    }
  })
  const session = {
    events,
    eventAt: seq => events[seq],
    surface: { nodes: [activeSeq] }
  }
  assert.equal(sessionEventAt(session, activeSeq)?.data?.id, 'live-1')
  assert.equal(sessionSurfaceEvents(session).length, 1)
  assert.equal(visibleContextMessages(session).length, 1)
  assert.equal(liveContextUpdate(session, 'cardSystemPromptSnapshot')?.text, 'sys')
  assert.equal(historicalReads, 0, '历史非可见事件不应被读取')
})

test('sessionScanState 增量折叠跨轮只扫描新增事件，且在前缀变化时自动重建', () => {
  let prefixAccess = 0
  const events = []
  for (let i = 0; i < 500; i++) {
    events.push({
      seq: i,
      get type() { prefixAccess++; return i % 2 === 0 ? 'turn/start' : 'turn/end' },
      data: { turn: Math.floor(i / 2) + 1 }
    })
  }
  const session = { snapshotEvents: () => events.slice() }
  const first = sessionScanState(session)
  assert.equal(first.lastTurn, 250)
  assert.equal(first.openTurn, null)
  assert.equal(prefixAccess, 500)

  // 追加 1 条新事件，snapshotEvents 返回全新数组引用，增量扫描只读新增的 1 条。
  events.push({ seq: 500, type: 'turn/start', data: { turn: 251 } })
  const second = sessionScanState(session)
  assert.equal(second.openTurn, 251)
  assert.equal(second.lastTurn, 251)
  assert.equal(prefixAccess, 500, '追加后不应重扫前 500 条历史事件')

  // compaction 状态与 openTurnStep 同样走增量状态。
  events.push({ seq: 501, type: 'compaction/start', data: { compactionId: 'c1' } })
  assert.equal(compactionOpen(sessionEvents(session)), true)
  events.push({ seq: 502, type: 'compaction/summary', data: { compactionId: 'c1' } })
  events.push({ seq: 503, type: 'user/message', data: { id: 'cp1', source: { compactionId: 'c1' } }, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 1 } })
  events.push({ seq: 504, type: 'compaction/end', data: { compactionId: 'c1' } })
  assert.equal(compactionOpen(sessionEvents(session)), false)
  assert.equal(completedCompactionEpoch(session), 'c1')
  assert.deepEqual(openTurnStep(sessionEvents(session)), { turn: 251, step: null })

  // 如果测试手工截断/替换前缀，缓存自动检测失效并重算。
  events.splice(0, events.length, { seq: 0, type: 'turn/start', data: { turn: 9 } })
  const reset = sessionScanState(session)
  assert.equal(reset.lastTurn, 9)
  assert.equal(reset.openTurn, 9)
})

test('createDetachedSessionPreview 在真实 DSH Session 上零全量重放且完全隔离原会话', async t => {
  const native = await loadNativeDshSession()
  if (!native) return t.skip('需要原生 DSH Session 运行时')
  const { Session } = native
  const s = Session.create('preview-perf', undefined, { id: 'preview-perf', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0 })
  ensureSessionSystemHead(s)
  releaseOpeningTurn(s)
  // 写入 250 轮对话（约 1500+ 事件）模拟长轨迹
  for (let turn = 2; turn <= 251; turn++) {
    s.append('turn/start', { turn })
    s.append('step/start', { turn, step: 1 })
    s.append('user/message', { id: `u-${turn}`, role: 'user', content: [{ type: 'text', text: `第 ${turn} 轮玩家输入` }], source: { kind: 'user' } }, { surfaceOp: 'append' })
    s.append('assistant/message', {
      turn,
      step: 1,
      stream: [],
      message: { id: `a-${turn}`, role: 'assistant', content: [{ type: 'text', text: `第 ${turn} 轮正文内容` }], source: { kind: 'model', provider: 'test', model: 'm' } }
    }, { surfaceOp: 'append' })
    s.append('step/end', { turn, step: 1 })
    s.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  const beforeLen = s.snapshotEvents().length
  const beforeNodes = [...s.surface.nodes]
  const lastUserSeq = beforeNodes[beforeNodes.length - 2]

  const preview = createDetachedSessionPreview(s)
  assert.ok(preview && preview !== s)
  assert.notEqual(preview.log, s.log)
  assert.notEqual(preview.surface, s.surface)
  assert.equal(preview.log[0], s.log[0], '已冻结的历史事件应直接共享引用，不做全量深拷贝')

  replaceSessionSurface(preview, 'user/message', {
    id: 'preview-edit-1',
    role: 'user',
    content: [{ type: 'text', text: '预演修改后的输入' }],
    source: { kind: 'user' }
  }, { start: lastUserSeq, end: lastUserSeq, sourceEventSeqs: [lastUserSeq] })

  assert.equal(preview.deriveMessages().at(-2)?.content?.[0]?.text, '预演修改后的输入')
  assert.equal(s.snapshotEvents().length, beforeLen, '预演不得向原 Session 追加事件')
  assert.deepEqual([...s.surface.nodes], beforeNodes, '预演不得改动原 Session surface.nodes')
  assert.equal(s.deriveMessages().at(-2)?.content?.[0]?.text, '第 251 轮玩家输入')
})

test('后台换轨提取有效 Surface、支持 boundary 截断与摘要裁剪，并产出通过 V4 校验的精简新轨迹', async t => {
  const native = await loadNativeDshSession()
  if (!native) return t.skip('需要原生 DSH Session 运行时')
  const { Session, validateStoredEvents } = native
  const oldSession = Session.create('bg-old', undefined, { id: 'bg-old', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 1 })
  ensureSessionSystemHead(oldSession)
  oldSession.append('user/message', {
    id: 'tavern-session-prefix:bg-old',
    role: 'user',
    content: [],
    source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:character-card', text: '角色设定' }] }
  }, { surfaceOp: 'append' })
  releaseOpeningTurn(oldSession)

  // 写入 5 轮任务并包含压缩摘要、空占位与新轮次
  let seqBeforeLateTurn = 0
  for (let turn = 2; turn <= 6; turn++) {
    oldSession.append('turn/start', { turn })
    oldSession.append('step/start', { turn, step: 1 })
    const userEvent = oldSession.append('user/message', {
      id: `bg-u-${turn}`,
      role: 'user',
      content: [{ type: 'text', text: turn === 4 ? '【压缩摘要】前情提要' : `后台任务 ${turn}` }],
      source: turn === 4 ? { kind: 'plugin:dsh-compaction-basic', compactionId: 'cmp-1' } : { kind: 'plugin:dsh-tavern' }
    }, { surfaceOp: 'append' })
    const asstEvent = oldSession.append('assistant/message', {
      turn,
      step: 1,
      stream: [],
      message: {
        id: `bg-a-${turn}`,
        role: 'assistant',
        content: turn === 5 ? [] : [{ type: 'text', text: `后台回复 ${turn}` }],
        source: { kind: 'model', provider: 'test', model: 'm' }
      }
    }, { surfaceOp: 'append' })
    oldSession.append('step/end', { turn, step: 1 })
    oldSession.append('turn/end', { turn, reason: { kind: 'completed' } })
    if (turn === 5) seqBeforeLateTurn = asstEvent.seq
    void userEvent
  }
  oldSession.append('compaction/summary', { compactionId: 'cmp-1' })

  assert.equal(shouldRotateBackgroundSession(oldSession, { maxEvents: 100, compactThreshold: 10 }), true)
  assert.equal(shouldRotateBackgroundSession(oldSession, { maxEvents: 100, compactThreshold: 1000 }), false)
  assert.equal(shouldRotateBackgroundSession(oldSession, { maxEvents: 10 }), true)

  // 全量提取：应从压缩摘要 turn=4 开始，跳过 turn=2/3 和空占位 turn=5 的助手回复
  const full = extractBackgroundCarryover(oldSession)
  assert.equal(full.prefixEvent?.data?.id, 'tavern-session-prefix:bg-old')
  assert.deepEqual(full.messages.map(m => `${m.role}:${m.text}`), [
    'user:【压缩摘要】前情提要',
    'assistant:后台回复 4',
    'user:后台任务 5',
    'user:后台任务 6',
    'assistant:后台回复 6'
  ])

  // 按 boundary 截断（不含 turn=6）
  const rewound = extractBackgroundCarryover(oldSession, { boundary: seqBeforeLateTurn })
  assert.deepEqual(rewound.messages.map(m => `${m.role}:${m.text}`), [
    'user:【压缩摘要】前情提要',
    'assistant:后台回复 4',
    'user:后台任务 5'
  ])

  // 写入新 Session 并通过 DSH 原生 V4 存储校验
  const nextSession = Session.create('bg-new', undefined, { id: 'bg-new', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 1 })
  const agentStub = { phase: { kind: 'idle', lastTurn: 0 } }
  seedRotatedBackgroundSession(nextSession, agentStub, full)
  validateStoredEvents(nextSession.header, structuredClone(nextSession.snapshotEvents()))
  assert.equal(agentStub.phase.lastTurn, 1)
  assert.ok(nextSession.snapshotEvents().length < oldSession.snapshotEvents().length)
  assert.equal(nextSession.deriveMessages().filter(m => m.role === 'user' && m.content.length > 0).length, 3)
  assert.equal(nextSession.deriveMessages().filter(m => m.role === 'assistant').length, 2)
})

test('createBackgroundAgentSessions 在常驻后台事件数超阈值时自动换轨、迁移上下文并退休旧会话', async t => {
  const native = await loadNativeDshSession()
  if (!native) return t.skip('需要原生 DSH Session 运行时')
  const { Session } = native

  const parentSession = Session.create('fg-1', undefined, { id: 'fg-1', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0 })
  const createdSessions = new Map()
  const disposed = []
  const retired = []
  const persistedIds = []
  let seqId = 0

  function makeHandle(session) {
    const agent = {
      id: session.id,
      session,
      phase: { kind: 'idle', lastTurn: 0 },
      whenIdle: async () => {}
    }
    return {
      agent,
      async dispose() { disposed.push(session.id) }
    }
  }

  const agents = {
    get: id => id === 'fg-1' ? { id: 'fg-1', session: parentSession } : undefined,
    async create({ sessionId, meta }) {
      const s = Session.create(sessionId, undefined, { id: sessionId, version: 4, createdAt: 0, isSeeded: false, delegationDepth: meta?.delegationDepth ?? 1, parentSession: meta?.parentSession, origin: meta?.origin })
      const handle = makeHandle(s)
      createdSessions.set(sessionId, handle)
      return handle
    },
    async resume({ resumeSessionId }) {
      const existing = createdSessions.get(resumeSessionId)
      if (!existing) throw Object.assign(new Error('session not found'), { code: 'SESSION_NOT_FOUND' })
      return existing
    }
  }

  const task = {
    setup: () => async () => {},
    async execute({ agent, traceSessionId }, input) {
      await input.onPersistentSessionReady?.(traceSessionId)
      const nextTurn = (agent.phase.lastTurn || 1) + 1
      agent.session.append('turn/start', { turn: nextTurn })
      agent.session.append('step/start', { turn: nextTurn, step: 1 })
      agent.session.append('user/message', { id: `u-${traceSessionId}-${nextTurn}`, role: 'user', content: [{ type: 'text', text: input.prompt }], source: { kind: 'plugin:dsh-tavern' } }, { surfaceOp: 'append' })
      agent.session.append('assistant/message', {
        turn: nextTurn,
        step: 1,
        stream: [],
        message: { id: `a-${traceSessionId}-${nextTurn}`, role: 'assistant', content: [{ type: 'text', text: `done:${input.prompt}` }], source: { kind: 'model', provider: 'p', model: 'm' } }
      }, { surfaceOp: 'append' })
      agent.session.append('step/end', { turn: nextTurn, step: 1 })
      agent.session.append('turn/end', { turn: nextTurn, reason: { kind: 'completed' } })
      agent.phase.lastTurn = nextTurn
      return { traceSessionId, text: `done:${input.prompt}`, rewindToReceived: input.rewindTo }
    }
  }

  const sessions = createBackgroundAgentSessions({
    agents,
    id: () => `background-rot-${++seqId}`,
    maxBackgroundSessionEvents: 8,
    retirement: {
      isRetired: async id => retired.includes(id),
      retire: async id => { retired.push(id) }
    },
    flushSession: async () => {},
    onRetired: () => {}
  }, task)

  // 第 1 次任务：创建 background-rot-1，运行后事件数约 7 条（含 descriptor + 6 条回合事件）
  const r1 = await sessions.run({
    sessionId: 'fg-1',
    task: 'settlement',
    persistent: true,
    selection: { provider: 'p', model: 'm' },
    prompt: 'first',
    onPersistentSessionReady: id => { persistedIds.push(id) }
  })
  assert.equal(r1.traceSessionId, 'background-rot-1')

  // 第 2 次任务：未达阈值（7 < 8），继续复用 background-rot-1，运行后事件数涨到 13 条（>= 8）
  const r2 = await sessions.run({
    sessionId: 'fg-1',
    task: 'settlement',
    persistent: true,
    persistentSessionId: r1.traceSessionId,
    selection: { provider: 'p', model: 'm' },
    prompt: 'second',
    onPersistentSessionReady: id => { persistedIds.push(id) }
  })
  assert.equal(r2.traceSessionId, 'background-rot-1')

  // 第 3 次任务：background-rot-1 已 >= 8 事件，应自动换轨到 background-rot-2，携带前两轮有效上下文并退休旧会话
  const r3 = await sessions.run({
    sessionId: 'fg-1',
    task: 'settlement',
    persistent: true,
    persistentSessionId: r2.traceSessionId,
    selection: { provider: 'p', model: 'm' },
    prompt: 'third',
    rewindTo: 100,
    onPersistentSessionReady: id => { persistedIds.push(id) }
  })
  assert.equal(r3.traceSessionId, 'background-rot-2')
  assert.equal(r3.rewindToReceived, undefined, '换轨已按 rewindTo 迁移有效上下文，不得再向新轨传递旧 seq')
  assert.deepEqual(retired, ['background-rot-1'])
  assert.equal(persistedIds.at(-1), 'background-rot-2')

  // 等待异步释放旧句柄完成
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(disposed.includes('background-rot-1'), '旧后台句柄应已释放')

  // 新 Session 完整保留了前两轮与第 3 轮的文本上下文
  const rotatedSession = createdSessions.get('background-rot-2').agent.session
  const texts = rotatedSession.deriveMessages().map(m => m.content.map(c => c.text).join(''))
  assert.ok(texts.includes('first'))
  assert.ok(texts.includes('done:first'))
  assert.ok(texts.includes('second'))
  assert.ok(texts.includes('done:second'))
  assert.ok(texts.includes('third'))
  assert.ok(texts.includes('done:third'))

  await sessions.dispose()
})

test('前台每轮热路径（压缩边界/固定前缀/升级映射/轮次索引/未提交轮次）增量 O(1) 不重扫旧事件', () => {
  let oldEventReads = 0
  const events = [
    {
      seq: 0,
      type: 'user/message',
      data: {
        id: 'tavern-session-prefix:fg-hot',
        role: 'user',
        content: [],
        source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:character-card', text: '卡设定' }] }
      }
    }
  ]
  // 写入 500 轮历史（1500 条旧事件），给每条历史事件加访问计数探针
  for (let turn = 2; turn <= 501; turn++) {
    const base = events.length
    events.push(
      { seq: base, get type() { oldEventReads++; return 'turn/start' }, data: { turn } },
      { seq: base + 1, get type() { oldEventReads++; return 'assistant/message' }, data: { turn, step: 1, message: { id: 'a-' + turn, role: 'assistant', content: [{ type: 'text', text: '旧正文' }], source: { kind: 'model', provider: 'p', model: 'm' } } } },
      { seq: base + 2, get type() { oldEventReads++; return 'turn/end' }, data: { turn, reason: { kind: 'completed' } } }
    )
  }
  const session = {
    id: 'fg-hot',
    snapshotEvents: () => events.slice(),
    eventAt: seq => events[seq],
    surface: { nodes: [0, events.length - 2] }
  }

  // 首次热身建立增量扫描基线
  assert.equal(readSessionStablePrefix(session)?.text, '卡设定')
  const baselineReads = oldEventReads
  assert.equal(baselineReads, 1500)

  // 追加第 502 轮（最新活跃轮），snapshotEvents 返回全新数组
  const seq502 = events.length
  events.push(
    { seq: seq502, type: 'turn/start', data: { turn: 502 } },
    { seq: seq502 + 1, type: 'user/message', data: { id: 'u-502', role: 'user', content: [{ type: 'text', text: '新行动' }], source: { kind: 'user', rpcId: 'rpc-502' } } },
    { seq: seq502 + 2, type: 'assistant/message', data: { turn: 502, step: 1, message: { id: 'a-502', role: 'assistant', content: [{ type: 'text', text: '新回复' }], source: { kind: 'model', provider: 'p', model: 'm' } } } }
  )
  session.surface.nodes.push(seq502 + 1, seq502 + 2)

  assert.equal(activeStoryTurn(session), 502)
  events.push({ seq: seq502 + 3, type: 'turn/end', data: { turn: 502, reason: { kind: 'completed' } } })
  assert.equal(activeStoryTurn(session), null)

  // 验证所有前台热路径都不重扫前 1500 条历史事件
  assert.equal(readSessionStablePrefix(session)?.text, '卡设定')
  assert.equal(resolveHistoryCompactionBoundary({ chat: { messages: [] }, session }).source, 'none')
  assert.equal(upgradeReferences(sessionEvents(session)).sequence(42, 3), 42)
  assert.equal(turnStartIndex(sessionEvents(session), 502), seq502)
  const adopted = uncommittedRounds(session, { nativeCommits: { 501: true } })
  assert.equal(adopted.length, 1)
  assert.equal(adopted[0].turn, 502)
  assert.equal(adopted[0].assistantText, '新回复')
  assert.equal(oldEventReads, baselineReads, '追加后前台热路径不得重扫前 1500 条旧事件')
})

test('createStoryReconciliation 在 chatBackedPlay 下跳过历史窗口与原生 Surface 修复，仅补记尾部未落盘轮次', async () => {
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 2 } },
    { seq: 1, type: 'user/message', data: { id: 'u-2', role: 'user', content: [{ type: 'text', text: '玩家行动' }], source: { kind: 'user', rpcId: 'r2' } } },
    { seq: 2, type: 'assistant/message', data: { turn: 2, step: 1, message: { id: 'a-2', role: 'assistant', content: [{ type: 'text', text: '模型正文' }], source: { kind: 'model', provider: 'p', model: 'm' } } } },
    { seq: 3, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }
  ]
  const session = {
    id: 'fg-chat-backed',
    snapshotEvents: () => events,
    eventAt: seq => events[seq],
    surface: { nodes: [1, 2] },
    append() { assert.fail('chatBackedPlay 模式下不得往旧原生 Surface 写 reshadow') }
  }
  let windowReads = 0
  let fullReads = 0
  const adoptedTurns = []
  const service = createStoryReconciliation({
    agentRegistry: new Map(),
    sessionStore: new Map([['fg-chat-backed', session]]),
    chatBackedPlay: true,
    chatForSession: async () => { fullReads++; return null },
    chatSliceForSession: async (_id, indices) => {
      assert.deepEqual(indices, [], '只需读取头部元数据')
      return {
        chat: { id: 'c1', mode: 'story', _storageRevision: 5, nativeCommits: { 1: true }, suppressedDshTurns: [1] },
        messageCount: 2000
      }
    },
    readWindow: async () => { windowReads++; return null },
    updateChat: async () => {},
    turns: {
      async finalize(payload) {
        adoptedTurns.push(payload)
        return { saved: true, duplicate: false }
      }
    }
  })

  const report = await service.reconcileStory('fg-chat-backed')
  assert.equal(report.aligned, true)
  assert.equal(windowReads, 0, '不得读取历史楼层窗口')
  assert.equal(fullReads, 0, '不得回退读取整份存档')
  assert.equal(adoptedTurns.length, 1)
  assert.equal(adoptedTurns[0].turn, 2)
  assert.equal(adoptedTurns[0].assistantText, '模型正文')
})

test('已退休后台会话磁盘回收：每局保留最新 N 条，其余未加载目录直接删除、已加载走延迟队列', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'retired-purge-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'tavern-data')
  const sessionsRoot = path.join(root, 'sessions')
  const projDir = path.join(sessionsRoot, 'proj-a')
  await mkdir(path.join(dataRoot, 'session-prefixes'), { recursive: true })
  for (const id of ['bg-1', 'bg-2', 'bg-3', 'bg-4']) {
    await mkdir(path.join(projDir, id), { recursive: true })
    await writeFile(path.join(projDir, id, 'v4.jsonl'), '{"seq":0}\n')
    await writeFile(path.join(dataRoot, 'session-prefixes', id + '.json'), '{}')
  }
  const footprint = createGameFootprint({ dataRoot, sessionsRoot })
  let savedDoc = {}
  const store = {
    readJson: async () => structuredClone(savedDoc),
    updateJson: async (_p, fn) => {
      const next = fn(structuredClone(savedDoc))
      if (next !== undefined) savedDoc = next
      return savedDoc
    }
  }
  const loadedIds = new Set(['bg-2'])
  const retirement = createBackgroundSessionRetirement(store, {
    retainPerParent: 2,
    purgeSessions: ids => footprint.purgeRetiredSessions(ids, { isLoaded: id => loadedIds.has(id) })
  })
  // 按时间先后退休 4 个后台会话：bg-1(最老)、bg-2(次老但仍加载)、bg-3、bg-4(最新)
  savedDoc = {
    'bg-1': { parentId: 'fg-1', retiredAt: 100 },
    'bg-2': { parentId: 'fg-1', retiredAt: 200 },
    'bg-3': { parentId: 'fg-1', retiredAt: 300 },
    'bg-4': { parentId: 'fg-1', retiredAt: 400 }
  }
  await retirement.load()
  const res = await retirement.prune('fg-1')
  assert.deepEqual(res.removed, ['bg-1'])
  assert.deepEqual(res.deferred, ['bg-2'])
  // bg-1 目录和附属 prefix 已被直接删除
  await assert.rejects(() => access(path.join(projDir, 'bg-1')))
  await assert.rejects(() => access(path.join(dataRoot, 'session-prefixes', 'bg-1.json')))
  // bg-3 / bg-4 保留在磁盘上
  await access(path.join(projDir, 'bg-3'))
  await access(path.join(projDir, 'bg-4'))
  // bg-2 仍在磁盘上，但下次启动 processDeferredDeletions 会将其清理
  await access(path.join(projDir, 'bg-2'))
  const deferredRemoved = await footprint.processDeferredDeletions()
  assert.equal(deferredRemoved, 1)
  await assert.rejects(() => access(path.join(projDir, 'bg-2')))
  // 二次 prune 跳过已标记 purgedAt 的条目，不重复工作
  const second = await retirement.prune('fg-1')
  assert.deepEqual(second, { removed: [], deferred: [], missing: [] })
  // 所有已退休 ID 依然在 known 集合中，不会被旧 subagent/catalog 复活展示
  assert.equal(retirement.ids().has('bg-1'), true)
  assert.equal(retirement.ids().has('bg-2'), true)
})

test('createForegroundSessionReaper 自动卸载非活跃前台长会话，并保护忙碌/活跃/子代理会话', async () => {
  let clock = 10_000
  const live = new Map()
  const flushed = []
  const disposed = []
  const busyIds = new Set(['fg-busy'])

  function makeSession(id, count, { origin = 'user', open = false } = {}) {
    const evs = []
    for (let i = 0; i < count; i++) evs.push({ seq: i, type: 'turn/end', data: { turn: i + 1 } })
    if (open) evs.push({ seq: evs.length, type: 'turn/start', data: { turn: count + 1 } })
    return { id, header: { id, origin }, snapshotEvents: () => evs }
  }

  const agents = {
    get: id => live.get(id),
    async create({ sessionId, count = 10, origin = 'user', open = false, phase = 'idle' }) {
      const session = makeSession(sessionId, count, { origin, open })
      const agent = { id: sessionId, session, phase: { kind: phase }, status: phase === 'running' ? 'running' : 'idle' }
      live.set(sessionId, agent)
      return {
        agent,
        async dispose() {
          disposed.push(sessionId)
          live.delete(sessionId)
        }
      }
    },
    async resume(opts) { return this.create(opts) }
  }
  const sessions = {
    async flush(session) { flushed.push(session.id) }
  }

  const reaper = createForegroundSessionReaper({
    agents,
    sessions,
    isBusy: async id => busyIds.has(id),
    idleMs: 60_000,
    maxLive: 2,
    minEvents: 50,
    overCapacityGraceMs: 5_000,
    sweepIntervalMs: 0,
    now: () => clock
  })
  const uninstall = reaper.install()

  await agents.create({ sessionId: 'fg-old-long', count: 80 })
  clock += 1_000
  await agents.create({ sessionId: 'fg-busy', count: 80 })
  clock += 1_000
  await agents.create({ sessionId: 'fg-open-turn', count: 80, open: true })
  clock += 1_000
  await agents.create({ sessionId: 'fg-recent', count: 10 })
  await agents.create({ sessionId: 'bg-sub', count: 100, origin: 'subagent' })

  // 推进 10 秒：总前台 4 > maxLive(2)，仅最老且彻底空闲的 fg-old-long 被卸载
  clock += 10_000
  const first = await reaper.reap()
  assert.deepEqual(first, ['fg-old-long'])
  assert.deepEqual(flushed, ['fg-old-long'])
  assert.deepEqual(disposed, ['fg-old-long'])
  assert.equal(live.has('fg-old-long'), false)
  assert.equal(live.has('fg-busy'), true)
  assert.equal(live.has('fg-open-turn'), true)
  assert.equal(live.has('fg-recent'), true)
  assert.equal(live.has('bg-sub'), true, '子代理不应进入前台卸载器')

  // 解除 fg-busy 忙碌并推进超过 idleMs：fg-busy（事件数 80 >= 50）被空闲回收，而短会话 fg-recent（10 < 50）与未闭合回合保留
  busyIds.delete('fg-busy')
  reaper.touch('fg-recent')
  clock += 70_000
  const second = await reaper.reap()
  assert.deepEqual(second, ['fg-busy'])
  assert.equal(live.has('fg-busy'), false)
  assert.equal(live.has('fg-recent'), true)

  uninstall()
})

for (const failAt of [null, 'repair missing log', 'no reaper', 'index', 'links', 'concurrent edit', 'write notification', 'notification with edit', 'rollback notification',
  'late turn', 'late native turn', 'late saved turn', 'late commit guard', 'two link publication errors',
  'after files guard', 'after SQLite guard', 'after compatible guard', 'after journal guard']) test(`foreground rotation preserves story and leases (${failAt ?? 'success'})`, async t => {
  const native = await loadNativeDshSession()
  if (!native) return t.skip('需要原生 DSH Session 运行时')
  const { Session, validateStoredEvents } = native

  const root = await mkdtemp(path.join(tmpdir(), 'fg-rotate-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'tavern-data')
  const sessionsRoot = path.join(root, 'sessions')
  await mkdir(path.join(sessionsRoot, 'proj-1', 'fg-old'), { recursive: true })
  await writeFile(path.join(sessionsRoot, 'proj-1', 'fg-old', 'v4.jsonl'), '{"seq":0}\n')

  // 构造 20 轮带固定前缀的旧前台 Session
  const oldSession = Session.create('fg-old', undefined, { id: 'fg-old', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0, cwd: '/tmp/w', agentPreset: 'tavern' })
  ensureSessionSystemHead(oldSession)
  oldSession.append('user/message', {
    id: 'tavern-session-prefix:fg-old',
    role: 'user',
    content: [],
    source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:character-card', text: '人物设定正文' }] }
  }, { surfaceOp: 'append' })
  releaseOpeningTurn(oldSession)
  function appendOldTurn(turn) {
    oldSession.append('turn/start', { turn })
    oldSession.append('step/start', { turn, step: 1 })
    oldSession.append('user/message', { id: `u-${turn}`, role: 'user', content: [{ type: 'text', text: `行动 ${turn}` }], source: { kind: 'user' } }, { surfaceOp: 'append' })
    oldSession.append('assistant/message', {
      turn, step: 1, stream: [],
      message: { id: `a-${turn}`, role: 'assistant', content: [{ type: 'text', text: `超长正文 ${turn}`.repeat(20) }], source: { kind: 'model', provider: 'p', model: 'm' } }
    }, { surfaceOp: 'append' })
    oldSession.append('step/end', { turn, step: 1 })
    oldSession.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  for (let turn = 2; turn <= 21; turn++) appendOldTurn(turn)

  const legacy = failAt === 'after journal guard' || failAt === 'after compatible guard'
  const journal = createChatJournalStore({ dataRoot, newConversations: !legacy, conversationFormat: failAt === 'after files guard' ? 2 : 3 })
  const persistence = createChatPersistence({ store: journal, now: () => 1 })
  t.after(() => journal.closeAll())
  const checkDrafts = [null, 'repair missing log', 'index', 'after journal guard'].includes(failAt)
  const client = '10000000-0000-4000-8000-000000000001'
  const file = { attachmentId: 'file-id', name: 'note.txt', bytes: 5 }
  const image = { attachmentId: 'image-id', mediaType: 'image/png' }
  const input = (id, state, extra) => ({ sessionId: 'fg-old', id, turn: 21, text: id, state, ...extra })
  await persistence.write({
    id: 'chat-1',
    sessionId: 'fg-old',
    mode: 'story',
    title: '冒险物语',
    cardName: '勇者',
    cardContextRevision: 2,
    ...(checkDrafts ? { retiredForegroundSessionIds: ['fg-older'], turnRepairInputs: [
      input('legacy', 'ready'),
      input('previous-rotation', 'ready', { sessionId: 'fg-older' }),
      input('with-file', 'ready', { content: [{ type: 'file', attachment: file }] }),
      input('image-only', 'ready', { text: '', content: [{ type: 'image', attachment: image }] }),
      input('restored', 'restored', { text: '', content: [{ type: 'file', attachment: { ...file, attachmentId: 'restored-id' } }] }),
      input('old-claim', 'claimed', { client }),
      input('interrupted', 'detaching', { content: [{ type: 'file', attachment: { ...file, attachmentId: 'uncertain-id' } }] }),
      input('pending', 'pending'),
      input('closed', 'closed')
    ] } : {}),
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场', variables: [{ stat_data: { hp: 100 } }] },
      { role: 'user', turn: 21, text: '行动 21' },
      { role: 'assistant', turn: 21, text: '正文 21' }
    ],
    nativeCommits: { 21: { turn: 21 } },
    compaction: { version: 1, throughTurn: 10, volumes: [{ id: 'v1', text: '前十轮摘要' }] },
    timeline: {
      schemaVersion: 1,
      branchId: 'b1',
      revision: 30,
      participants: { background: { sessionId: 'bg-old-1', status: 'ready' } },
      operations: {},
      checkpoints: []
    },
    rollbackUndo: { version: 1, ready: true }
  })
  if (failAt === 'after compatible guard') assert.equal((await journal.migrateCompatibility('chat-1', { force: true })).status, 'compatible')
  let linksDoc = { 'fg-old': 'chat-1' }
  let indexDoc = { chats: [{ id: 'chat-1', sessionId: 'fg-old', title: '冒险物语', mode: 'story', createdAt: 1000 }] }
  let fault = failAt
  async function checkBindingWrite(part) {
    if (part === 'links' && fault === 'two link publication errors') {
      fault = 'second link failure'
      throw new Error('first link failure')
    }
    if (part === 'links' && fault === 'second link failure') {
      fault = null
      throw new Error('second link failure')
    }
    if (fault === 'concurrent edit' && part === 'index') {
      await persistence.update('chat-1', current => ({ ...current, title: '并发修改的标题' }))
      fault = 'index'
    }
    if (fault === 'rollback notification' && part === 'index') {
      fault = 'notify rollback'
      throw new Error('binding write failed')
    }
    if (fault === part) { fault = null; throw new Error('binding write failed') }
  }

  const registry = createTavernConversationRegistry({
    store: {
      readLinks: async () => structuredClone(linksDoc),
      updateLinks: async fn => { await checkBindingWrite('links'); const n = await fn(structuredClone(linksDoc)); if (n !== undefined) linksDoc = n; return linksDoc },
      readIndex: async () => structuredClone(indexDoc),
      updateIndex: async fn => { await checkBindingWrite('index'); const n = await fn(structuredClone(indexDoc)); if (n !== undefined) indexDoc = n; return indexDoc },
      readChat: persistence.read,
      writeChat: persistence.write,
      removeChat: async () => {}
    }
  })
  const liveSessions = new Map([['fg-old', oldSession]])
  const liveAgents = new Map([['fg-old', { id: 'fg-old', session: oldSession, phase: { kind: 'idle', lastTurn: 21 } }]])
  const evicted = []
  const releasedBg = []
  const retiredBg = []
  const renamed = []
  const signals = []
  let disposedNew = 0

  const reaper = createForegroundSessionReaper({
    agents: { get: id => liveAgents.get(id) },
    sessions: { flush: async () => {} },
    sweepIntervalMs: 0
  })
  reaper.trackHandle({
    agent: liveAgents.get('fg-old'),
    async dispose() {
      evicted.push('fg-old')
      liveAgents.delete('fg-old')
      liveSessions.delete('fg-old')
    }
  })

  const nativeDirectory = id => path.join(sessionsRoot, 'proj-1', id)
  const footprint = createGameFootprint({ dataRoot, sessionsRoot, getSessionPersistence: () => ({
    stat: async id => ({ header: { id }, location: { kind: 'jsonl', path: path.join(nativeDirectory(id), 'v4.jsonl') } }),
    reserveDeletion: async id => ({ delete: () => rm(nativeDirectory(id), { recursive: true, force: true }), release() {} })
  }) })
  const afterGuard = failAt?.startsWith('after ')
  let lateAdmission
  const writes = createChatWrites({
    persistence: { ...persistence, update(id, mutation, metadata) {
      if (afterGuard && metadata.assertCurrent) {
        let checks = 0
        return persistence.update(id, mutation, { ...metadata, assertCurrent() {
          metadata.assertCurrent()
          if (++checks !== (legacy ? 1 : 2)) return
          // Enter after the storage adapter's last check has returned.
          lateAdmission = Promise.resolve().then(() => {
            assert.throws(() => oldSession.append('agent/inbox/spliced', { target: 'next-turn', start: 0,
              inserted: [{ id: 'late-user-input', role: 'user', content: [{ type: 'text', text: '迟到的输入' }], source: { kind: 'user' } }] }), /正在换轨/)
            const unrelated = Session.create('parallel-session')
            ensureSessionSystemHead(unrelated)
            releaseOpeningTurn(unrelated)
            unrelated.append('turn/start', { turn: 2 })
            assert.equal(sessionScanState(unrelated).openTurn, 2)
            try { appendOldTurn(22); return null }
            catch (error) { return error }
          })
        } })
      }
      if (fault !== 'late commit guard' || !metadata.assertCurrent) return persistence.update(id, mutation, metadata)
      let checks = 0
      return persistence.update(id, mutation, { ...metadata, assertCurrent() {
        if (++checks === 2) {
          fault = null
          appendOldTurn(22)
        }
        metadata.assertCurrent()
      } })
    } }, isDeleted: () => false,
    candidatesChanged(_chat, { source }) {
      if ((fault === 'write notification' && source === 'foreground.rotate') || (fault === 'notify rollback' && source === 'foreground.rotate.recover')) {
        fault = null
        throw new Error('subscriber failed after durable write')
      }
    },
    async syncSummary(chat) {
      if (fault === 'two link publication errors' && chat?.sessionId === 'fg-new') {
        await persistence.update('chat-1', current => ({ ...current, title: '并发提交' }))
      }
      if (fault !== 'notification with edit' || chat?.sessionId !== 'fg-new') return
      await persistence.update('chat-1', current => {
        current.title = '并发修改的标题'
        current.timeline.participants.background = { sessionId: 'new-background', status: 'ready' }
        return current
      })
      fault = 'index'
      throw new Error('summary failed after durable write and concurrent edit')
    },
    publish() {}, syncTemplates() {}, queueCompaction() {}
  })
  const reads = createChatReads({ links: async () => linksDoc, persistence, whole: registry.resolve })
  const drafts = createTurnRepairInputs({
    readHeader: reads.header, updateHeader: writes.updateHeader, publish() {}
  })
  const draft = (sessionId, action, id) => drafts.draft(sessionId, { action, id, client })

  const creationStarted = Promise.withResolvers(), finishCreation = Promise.withResolvers()
  const lateDuringCreate = ['late turn', 'late native turn', 'late saved turn'].includes(failAt)
  const rotation = createForegroundSessionRotation({
    holdHostSessionTurns,
    chats: {
      forSession: registry.resolve,
      read: persistence.readReadOnly,
      update: writes.update
    },
    conversationRegistry: registry,
    sessions: { get: id => liveSessions.get(id), flush: async () => {} },
    agents: {
      get: id => liveAgents.get(id),
      async create({ meta }) {
        if (fault && lateDuringCreate) {
          creationStarted.resolve()
          await finishCreation.promise
        }
        const s = Session.create('fg-new', undefined, { id: 'fg-new', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0, ...meta })
        const agent = { id: 'fg-new', session: s, phase: { kind: 'idle', lastTurn: 0 } }
        liveSessions.set('fg-new', s)
        liveAgents.set('fg-new', agent)
        return { agent, async dispose() { disposedNew++; liveAgents.delete('fg-new'); liveSessions.delete('fg-new') } }
      }
    },
    getSessionController: () => ({
      async rename(args) { renamed.push(args) }
    }),
    foregroundSessionReaper: failAt === 'no reaper' ? null : reaper,
    backgroundAgentRunner: { async releaseFor(id) { releasedBg.push(id) } },
    backgroundRetirement: { async retire(id, parent) { retiredBg.push([id, parent]) }, async prune() {} },
    gameFootprint: footprint,
    sessionSignals: { publish(id, payload) { signals.push([id, payload.kind, payload.sessionId]) } }
  })

  if (failAt === 'two link publication errors') {
    await assert.rejects(rotation.rotate('fg-old'), /first link failure/)
    assert.equal(fault, null)
    assert.equal((await registry.resolve('fg-new'))?.title, '并发提交')
    assert.deepEqual(linksDoc, { 'fg-new': 'chat-1' })
    assert.equal(await registry.resolve('fg-old'), undefined)
    assert.ok(liveSessions.has('fg-new') && liveSessions.has('fg-old'))
    await access(path.join(sessionsRoot, 'proj-1', 'fg-old'))
    return
  }

  const rolledBack = ['index', 'links', 'rollback notification'].includes(failAt)
  if (rolledBack) {
    const before = await persistence.read('chat-1')
    await assert.rejects(rotation.rotate('fg-old'), /binding write failed/)
    assert.deepEqual(await persistence.read('chat-1'), { ...before, _storageRevision: before._storageRevision + 2 })
    if (checkDrafts) assert.equal((await draft('fg-old', 'list')).rows.find(row => row.id === 'legacy')?.canRestore, true)
    assert.deepEqual(linksDoc, { 'fg-old': 'chat-1' })
    assert.equal(indexDoc.chats[0].sessionId, 'fg-old')
    assert.equal(disposedNew, 1)
    assert.equal(liveSessions.has('fg-old'), true)
    assert.deepEqual(retiredBg, [])
    releasedBg.length = 0
  }
  const lateTurn = lateDuringCreate || failAt === 'late commit guard'
  if (lateTurn) {
    const rejected = assert.rejects(rotation.rotate('fg-old'), /换轨准备期间.*变化|前台会话正在换轨/)
    if (lateDuringCreate) {
      await creationStarted.promise
      try {
        if (failAt !== 'late saved turn') {
          appendOldTurn(22)
          liveAgents.get('fg-old').phase.lastTurn = 22
        }
        if (failAt !== 'late native turn') await persistence.update('chat-1', current => {
          current.messages.push({ role: 'user', turn: 22, text: '新行动' }, { role: 'assistant', turn: 22, text: '晚交的正文' })
          current.nativeCommits[22] = { turn: 22 }
          return current
        })
      } finally { fault = null; finishCreation.resolve() }
    }
    await rejected
    if (failAt === 'late commit guard') appendOldTurn(22)
    assert.equal((await registry.resolve('fg-old')).sessionId, 'fg-old')
    assert.equal(await registry.resolve('fg-new'), undefined)
    assert.equal(indexDoc.chats[0].sessionId, 'fg-old')
    assert.ok(liveSessions.has('fg-old'))
    await access(path.join(sessionsRoot, 'proj-1', 'fg-old'))
    assert.equal(disposedNew, 1)
    assert.deepEqual(evicted, [])
    releasedBg.length = 0
  }
  let result
  if (failAt === 'repair missing log') {
    liveSessions.delete('fg-old')
    liveAgents.delete('fg-old')
    const repair = createForegroundTurnRepair({
      readChat: persistence.read, updateChat: persistence.update,
      readNativeEvents: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) },
      confirmMissingSession: (_id, error) => error.code === 'ENOENT',
      rotateSession: async (...args) => (result = await rotation.rotate(...args))
    })
    assert.equal((await repair.repairChatById('chat-1')).session.rotated, true)
  } else {
    result = await rotation.rotate('fg-old', { purgeOld: failAt !== 'no reaper' })
  }
  if (afterGuard) {
    assert.match((await lateAdmission)?.message ?? '', /正在换轨/)
    assert.equal(sessionScanState(oldSession).lastTurnEnd, 21)
    appendOldTurn(22) // A released lease does not change the native Session class.
  }
  assert.equal(result.rotated, true)
  assert.equal(result.previousSessionId, 'fg-old')
  assert.equal(result.sessionId, 'fg-new')
  assert.equal(result.reservedTurns, lateTurn ? 22 : 21)
  if (failAt !== 'repair missing log') assert.ok(result.newEventCount < result.previousEventCount)

  if (checkDrafts) {
    const current = await persistence.read('chat-1')
    assert.deepEqual((await draft('fg-new', 'list')).rows.map(row => [row.id, row.canRestore]), [
      ['legacy', true], ['previous-rotation', true], ['with-file', true], ['image-only', false], ['restored', false]
    ])
    assert.deepEqual([...blockedTurnRepairIds(current, 'fg-new', [{ id: 'legacy' }])], [])
    assert.deepEqual(turnRepairAttachment(current, 'fg-new', 'file-id', { inputId: 'with-file', name: 'note.txt' }), file)
    assert.deepEqual(turnRepairAttachment(current, 'fg-new', 'image-id'), image)
    assert.equal(turnRepairAttachment(current, 'fg-new', 'restored-id')?.name, 'note.txt')
    assert.equal(turnRepairAttachment(current, 'fg-new', 'uncertain-id'), undefined)
    assert.equal(turnRepairAttachment(current, 'fg-old', 'file-id'), undefined)
    const fork = forkConversationChat(current, { chatId: 'fork', sessionId: 'fork-session' })
    assert.equal(turnRepairAttachment(fork, 'fork-session', 'file-id'), undefined)
    await draft('fg-new', 'received', 'old-claim')
    await draft('fg-new', 'release', 'old-claim')
    assert.deepEqual(await draft('fg-new', 'claim', 'old-claim'), { text: undefined })
    assert.deepEqual(await draft('fg-new', 'claim', 'with-file'), { text: 'with-file' })
    assert.deepEqual(await draft('fg-old', 'received', 'with-file'), {})
    assert.deepEqual(await draft('fg-new', 'claim', 'with-file'), { text: 'with-file' })
    await draft('fg-new', 'release', 'with-file')
    assert.deepEqual(await draft('fg-new', 'claim', 'with-file'), { text: 'with-file' })
    await draft('fg-new', 'received', 'with-file')
    await draft('fg-new', 'claim', 'legacy')
    await draft('fg-new', 'received', 'legacy')
    assert.deepEqual((await draft('fg-new', 'list')).rows.map(row => [row.id, row.text, row.canRestore]), [
      ['previous-rotation', 'previous-rotation', true], ['with-file', '', false], ['image-only', '', false], ['restored', '', false]
    ])
    if (failAt === 'repair missing log') return
  }

  if (failAt === 'no reaper') {
    assert.equal((await registry.resolve('fg-new')).sessionId, 'fg-new')
    assert.equal(disposedNew, 0)
    assert.ok(liveSessions.has('fg-new'))
    return
  }

  // 新轨合法通过 V4 存储校验，保留固定前缀与变量目录，且 surfaceNodes 精简到极少
  const newSession = liveSessions.get('fg-new')
  validateStoredEvents(newSession.header, structuredClone(newSession.snapshotEvents()))
  assert.equal(readSessionStablePrefix(newSession)?.text, '人物设定正文')
  assert.equal(liveAgents.get('fg-new').phase.lastTurn, lateTurn ? 22 : 21)
  assert.equal(sessionScanState(newSession).lastTurnEnd + 1, lateTurn ? 23 : 22)
  assert.ok(newSession.surface.nodes.length <= 3)

  // 权威存档、压缩分卷与映射全部无缝切转
  const savedChat = await persistence.read('chat-1')
  assert.deepEqual(await registry.resolve('fg-new'), savedChat)
  assert.equal(await registry.resolve('fg-old'), undefined)
  assert.equal(savedChat.sessionId, 'fg-new')
  if (failAt === 'late turn' || failAt === 'late saved turn') assert.equal(savedChat.messages.at(-1).text, '晚交的正文')
  if (failAt === 'concurrent edit' || failAt === 'notification with edit') assert.equal(savedChat.title, '并发修改的标题')
  assert.deepEqual(savedChat.retiredForegroundSessionIds, checkDrafts ? ['fg-older', 'fg-old'] : ['fg-old'])
  assert.equal(savedChat.compaction.throughTurn, 10)
  assert.equal(savedChat.rollbackUndo, undefined)
  assert.equal(savedChat.timeline.participants.background.status, failAt === 'notification with edit' ? 'ready' : 'needs-session')
  assert.equal(savedChat.timeline.participants.background.sessionId, failAt === 'notification with edit' ? 'new-background' : '')
  assert.equal(linksDoc['fg-old'], undefined)
  assert.equal(linksDoc['fg-new'], 'chat-1')
  assert.equal(indexDoc.chats[0].sessionId, 'fg-new')
  assert.deepEqual(evicted, ['fg-old'])
  assert.deepEqual(releasedBg, ['fg-old'])
  assert.deepEqual(retiredBg, [['bg-old-1', 'fg-old']])
  assert.deepEqual(renamed, [{ sessionId: 'fg-new', title: savedChat.title }])
  assert.ok(signals.some(([id, kind, next]) => id === 'fg-old' && kind === 'session-rotated' && next === 'fg-new'))
  assert.deepEqual(reaper.trackedIds(), ['fg-new'])
  assert.equal(await reaper.evictNow('fg-new'), true)
  assert.equal(disposedNew, rolledBack || lateTurn ? 2 : 1)

  // 等待异步磁盘清理完成：旧前台目录应已被移除
  await new Promise(resolve => setTimeout(resolve, 30))
  await assert.rejects(() => access(path.join(sessionsRoot, 'proj-1', 'fg-old')))
})

test('createForegroundSessionReaper 默认不启动后台定时卸载，避免触发宿主 api-session/removed 导致会话不可用', async () => {
  const timers = []
  const origSetInterval = globalThis.setInterval
  globalThis.setInterval = (...args) => {
    timers.push(args)
    return origSetInterval(...args)
  }
  try {
    const live = new Map()
    const disposed = []
    const agents = {
      get: id => live.get(id),
      async create({ sessionId }) {
        const session = { id: sessionId, header: { id: sessionId, origin: 'user' }, snapshotEvents: () => [] }
        const agent = { id: sessionId, session, phase: { kind: 'idle' }, status: 'idle' }
        live.set(sessionId, agent)
        return { agent, async dispose() { disposed.push(sessionId); live.delete(sessionId) } }
      },
      async resume(opts) { return this.create(opts) }
    }
    const reaper = createForegroundSessionReaper({
      agents,
      sessions: { async flush() {} }
    })
    const uninstall = reaper.install()
    try {
      await agents.create({ sessionId: 'card-workbench-1' })
      assert.equal(timers.length, 0, '默认不应注册定时后台回收器')
      assert.equal(live.has('card-workbench-1'), true)
      // 显式退役（如换轨后的 evictNow）仍然生效
      assert.equal(await reaper.evictNow('card-workbench-1'), true)
      assert.deepEqual(disposed, ['card-workbench-1'])
    } finally {
      uninstall()
    }
  } finally {
    globalThis.setInterval = origSetInterval
  }
})

test('宿主释放前台 Agent 后，回收器移除该句柄并继续追踪仍打开的会话', { skip: !process.env.DSH_BOOT_MODULE }, async () => {
  const host = await createInitializationNative(process.env.DSH_BOOT_MODULE, { nativeTools: false })
  const reaper = createForegroundSessionReaper({ agents: host.ctx.agents, sessions: host.ctx.sessions })
  const uninstall = reaper.install(host.ctx)
  const handles = []
  try {
    for (const sessionId of ['closed-game', 'open-game']) {
      handles.push(await host.ctx.agents.create({ sessionId, agentOptions: { provider: 'initialization-fixture', model: 'text' } }))
    }
    assert.deepEqual(reaper.trackedIds(), ['closed-game', 'open-game'])
    await handles[0].dispose()
    assert.equal(host.ctx.agents.get('closed-game'), undefined)
    assert.deepEqual(reaper.trackedIds(), ['open-game'])
  } finally {
    uninstall()
    for (const handle of handles) await handle.dispose()
    await host.dispose()
  }
})
