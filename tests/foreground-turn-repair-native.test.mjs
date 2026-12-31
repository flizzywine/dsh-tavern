import assert from 'node:assert/strict'
import test from 'node:test'

import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { createForegroundTurnRepair, createTurnRepairScheduler } from '../tavern-plugin/lib/domain/foreground-turn-repair.js'
import { canFinishReservationTurn, reserveStoryTurns, sessionEvents, sessionScanState } from '../tavern-plugin/lib/domain/session-events.js'

const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }

test('原生修复把绑定会话的空轮号边界推到可见最大轮次，下一轮从其后续号开始', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const opening = await h.open().start(h.input)
  await h.continueInPlace()
  const session = h.target.session
  const agent = h.target.agent
  assert.deepEqual(sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn), [1, 2])
  let chat = await h.persistence.read(opening.id)
  assert.deepEqual(chat.messages.filter(message => message.role === 'assistant').map(message => message.turn), [1])
  chat = await h.persistence.update(chat.id, current => {
    current.messages = [
      ...current.messages,
      { role: 'user', turn: 3, text: '旧输入3', ts: 1 },
      { role: 'assistant', turn: 3, text: '旧回复3', messageUid: 'old-3', ts: 2 },
      { role: 'user', turn: 7, text: '旧输入7', ts: 3 },
      { role: 'assistant', turn: 7, text: '旧回复7', messageUid: 'old-7', ts: 4 },
      { role: 'user', turn: 2, text: '新输入2', ts: 5 },
      { role: 'assistant', turn: 2, text: '新回复2', messageUid: 'new-2', ts: 6 }
    ]
    return current
  }, { source: 'test.seed' })
  const repair = createForegroundTurnRepair({
    readChat: id => h.persistence.read(id),
    updateChat: (id, mutation, metadata) => h.persistence.update(id, mutation, metadata),
    readNativeEvents: () => sessionEvents(session),
    reserveSessionTurns: async (_sessionId, maxTurn) => {
      if (agent.phase.kind !== 'idle') return false
      const scan = sessionScanState(agent.session)
      if (scan.openTurn !== null || scan.lastTurnStartIndex > scan.lastTurnEndIndex || scan.compactionOpen) return false
      reserveStoryTurns(agent.session, maxTurn, agent)
      await h.ctx.sessions.flush(agent.session)
      return true
    },
    isSessionBusy: () => agent.phase.kind !== 'idle',
    logger: { warn() {} }
  })
  const report = await repair.repairChatById(chat.id, { reason: 'startup' })
  assert.equal(report.changed, true)
  assert.deepEqual(report.moves.map(move => [move.fromTurn, move.toTurn]), [[2, 8]])
  assert.equal(report.session.reserved, true)
  chat = await h.persistence.read(chat.id)
  assert.deepEqual(chat.messages.map(message => message.turn), [1, 3, 3, 7, 7, 8, 8])
  assert.equal(agent.phase.lastTurn, 8)
  assert.equal(sessionScanState(session).lastTurnEnd, 8)
  await h.continueInPlace()
  assert.deepEqual(sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.equal(sessionScanState(session).lastTurnEnd, 9)
})

test('生成前守卫拒绝后，空闲延后修复完成，后续输入从新轮号继续', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const opening = await h.open().start(h.input)
  const session = h.target.session
  const agent = h.target.agent
  const chat = await h.persistence.update(opening.id, current => {
    current.messages = [
      ...current.messages,
      { role: 'user', turn: 7, text: '旧输入7', ts: 1 },
      { role: 'assistant', turn: 7, text: '旧回复7', messageUid: 'old-7', ts: 2 }
    ]
    return current
  }, { source: 'test.seed' })
  let blocked = true
  const off = h.ctx.on('agent/pre-step', async (_payload, next) => {
    if (blocked) throw Object.assign(new Error('会话轮次错位，本轮已取消'), { code: 'TAVERN_TURN_OUT_OF_ORDER' })
    return next()
  })
  t.after(() => off())
  agent.followup({ id: 'blocked-input', role: 'user', content: [{ type: 'text', text: '继续。' }], source: { kind: 'human' } })
  await agent.whenIdle()
  assert.equal(agent.phase.kind, 'idle')
  // DSH 0.3.0-rc.1 returns the rejected input to the inbox; older hosts drop it.
  const retained = agent.inbox.hasPending
  assert.deepEqual(sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn), [1, 2])
  const repair = createForegroundTurnRepair({
    readChat: id => h.persistence.read(id),
    updateChat: (id, mutation, metadata) => h.persistence.update(id, mutation, metadata),
    readNativeEvents: () => sessionEvents(session),
    reserveSessionTurns: async (_sessionId, maxTurn) => {
      if (agent.phase.kind !== 'idle') return false
      const scan = sessionScanState(agent.session)
      if (scan.openTurn !== null || scan.lastTurnStartIndex > scan.lastTurnEndIndex || scan.compactionOpen) return false
      reserveStoryTurns(agent.session, maxTurn, agent)
      await h.ctx.sessions.flush(agent.session)
      return true
    },
    isSessionBusy: () => agent.phase.kind !== 'idle',
    logger: { warn() {} }
  })
  const report = await repair.repairChatById(chat.id, { reason: 'guard-retry', deferIfBusy: false })
  assert.equal(report.session.reserved, true)
  assert.equal(agent.phase.lastTurn, 7)
  if (retained) assert.equal(agent.inbox.hasPending, true, '宿主保留待处理输入时，修复不应丢掉它')
  blocked = false
  await h.continueInPlace()
  const starts = sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn)
  assert.deepEqual(starts.slice(0, 7), [1, 2, 3, 4, 5, 6, 7])
  assert.ok(starts.slice(7).length >= 1)
  assert.ok(starts.slice(7).every(turn => turn > 7))
  assert.equal(agent.inbox.hasPending, false)
})

test('守卫拒绝后延后修复只执行同一条输入一次', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const opening = await h.open().start(h.input)
  const session = h.target.session
  const agent = h.target.agent
  const chat = await h.persistence.update(opening.id, current => {
    current.messages = [
      ...current.messages,
      { role: 'user', turn: 7, text: '旧输入7', ts: 1 },
      { role: 'assistant', turn: 7, text: '旧回复7', messageUid: 'old-7', ts: 2 }
    ]
    return current
  }, { source: 'test.seed' })
  let blocked = true
  const off = h.ctx.on('agent/pre-step', async (_payload, next) => {
    if (blocked) throw Object.assign(new Error('会话轮次错位，本轮已取消'), { code: 'TAVERN_TURN_OUT_OF_ORDER' })
    return next()
  })
  t.after(() => off())
  const input = { id: 'blocked-input', role: 'user', content: [{ type: 'text', text: '继续。' }], source: { kind: 'human' } }
  agent.followup(input)
  await agent.whenIdle()
  blocked = false
  let scheduler
  const repair = createForegroundTurnRepair({
    readChat: id => h.persistence.read(id),
    updateChat: (id, mutation, metadata) => h.persistence.update(id, mutation, metadata),
    readNativeEvents: () => sessionEvents(session),
    reserveSessionTurns: async (_sessionId, maxTurn) => {
      if (agent.phase.kind !== 'idle') return false
      const scan = sessionScanState(agent.session)
      if (scan.compactionOpen || !canFinishReservationTurn(sessionEvents(agent.session))) return false
      reserveStoryTurns(agent.session, maxTurn, agent)
      await h.ctx.sessions.flush(agent.session)
      return true
    },
    requestSessionRepair: (sessionId, chatId, messages) => scheduler(sessionId, chatId, messages),
    logger: { warn() {} }
  })
  scheduler = createTurnRepairScheduler({
    getAgent: id => id === h.input.sessionId ? agent : undefined,
    repair: chatId => repair.repairChatById(chatId, { reason: 'guard-retry', deferIfBusy: false }),
    logger: { warn() {} }
  })
  await scheduler(h.input.sessionId, chat.id, [input])
  await agent.whenIdle()
  assert.equal(h.requests.length, 1, '同一条输入只触发一次模型请求')
  assert.equal(sessionEvents(session).filter(event => event.type === 'turn/start').at(-1).data.turn, 8)
  assert.equal(agent.inbox.hasPending, false)
})
