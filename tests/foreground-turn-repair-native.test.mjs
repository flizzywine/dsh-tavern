import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { createBoundedHistory } from '../tavern-plugin/lib/domain/bounded-history.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createForegroundTurnRepair, createTurnRepairScheduler, repairChatTurnOrder } from '../tavern-plugin/lib/domain/foreground-turn-repair.js'
import { createTurnRepairInputs } from '../tavern-plugin/lib/domain/turn-repair-inputs.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { canFinishReservationTurn, reserveStoryTurns, sessionEvents, sessionScanState } from '../tavern-plugin/lib/domain/session-events.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }

test('原生轨和磁盘 Chat 回退错位尾楼时保留冲突的提交记录', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const opening = await h.open().start(h.input)
  await h.continueInPlace()
  const { agent, session } = h.target
  const timeline = createStoryTimeline()
  await h.persistence.update(opening.id, chat => {
    chat.messages.push({ role: 'user', turn: 2, text: '较早的输入' }, { role: 'assistant', turn: 2, text: '较早的正文' },
      { role: 'user', turn: 2, text: '继续。' }, { role: 'assistant', turn: 2, text: '继续故事。' })
    chat.nativeCommits = {
      2: { turn: 2, messageIndex: 4, userText: '继续。', before: { posture: '本轮之前' } },
      3: { turn: 3, messageIndex: 2, userText: '较早的输入', before: { posture: '另一轮之前' } }
    }
    repairChatTurnOrder(chat)
    return chat
  }, { source: 'test.seed' })
  const history = createRoundHistory({
    chatBackedPlay: true,
    chats: {
      read: h.persistence.read, update: h.persistence.update,
      readCard: async () => ({ name: '角色' })
    },
    sessions: { get: () => agent },
    scripts: { dispatchEvent: async () => {} },
    timeline,
    present: async chat => chat
  })
  await history.rollback(session.id, opening.id, 3)
  const saved = await h.persistence.read(opening.id)
  assert.deepEqual(Object.keys(saved.nativeCommits), ['3'])
  assert.equal(saved.nativeCommits[3].before.posture, '另一轮之前')
  assert.equal(saved.posture, '本轮之前')
  assert.equal(saved.messages.at(-1).text, '较早的正文')
})

for (const maxTurn of [14, 17]) {
  test('半条原生轮收尾后继续生成，目标边界 ' + maxTurn, native, async t => {
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
    t.after(() => h.dispose())
    await h.open().start(h.input)
    let { session, agent } = h.target
    reserveStoryTurns(session, 13, agent)
    session.append('turn/start', { turn: 14 })
    await h.checkpoint()

    if (maxTurn > 14) {
      await h.restoreDetached()
      session = h.target.session
      agent = h.target.agent
    }
    assert.equal(sessionScanState(session).openTurn, 14)
    reserveStoryTurns(session, maxTurn, agent)
    assert.equal(sessionScanState(session).openTurn, null)
    assert.equal(sessionScanState(session).lastTurnEnd, maxTurn)
    if (agent) {
      assert.equal(agent.phase.lastTurn, maxTurn)
      await h.continueInPlace()
    } else {
      await h.checkpoint()
      await h.continueWithAgent()
    }
    const starts = sessionEvents(h.target.session).filter(event => event.type === 'turn/start').map(event => event.data.turn)
    assert.deepEqual(starts, Array.from({ length: maxTurn + 1 }, (_, index) => index + 1))
    assert.equal(h.requests.length, 1)
  })
}

test('有界历史的生成守卫仍计入窗口以前的可见轮次', async t => {
  const root = await mkdtemp(join(tmpdir(), 'turn-alignment-'))
  const store = createChatJournalStore({ dataRoot: root, newConversations: true })
  t.after(async () => { await store.closeAll(); await rm(root, { recursive: true, force: true }) })
  const persistence = createChatPersistence({ store })
  const messages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }]
  for (let index = 0; index < 30; index++) {
    const turn = index === 0 ? 70 : index + 1
    messages.push({ role: 'user', turn, text: '输入' }, { role: 'assistant', turn, text: '正文' })
  }
  await persistence.write({ id: 'chat', sessionId: 'session', mode: 'story', backgroundConfigVersion: 1,
    conversationFeaturesVersion: 1, messages }, { source: 'create' })
  const bounded = createBoundedHistory({ readWindow: persistence.readWindow })
  const { chat, from } = await bounded.read('chat', 'session', { lastAssistant: true })
  assert.ok(from > 2)
  let completeReads = 0
  const repair = createForegroundTurnRepair({
    readTurnSummaries: id => persistence.readRecentSummaries(id, Infinity),
    readChat: id => { completeReads++; return persistence.read(id) },
    updateChat: persistence.update,
    logger: { warn() {} }
  })
  await assert.rejects(repair.assertTurnAlignment({ sessionId: 'session', chat, turn: 31 }),
    error => error.code === 'TAVERN_TURN_OUT_OF_ORDER' && error.details.maxTurn === 99)
  const healed = await bounded.read('chat', 'session', { lastAssistant: true })
  const beforeHealthyRead = completeReads
  const allowed = await repair.assertTurnAlignment({ sessionId: 'session', chat: healed.chat, turn: 100 })
  assert.equal(allowed.chat, healed.chat)
  assert.equal(completeReads, beforeHealthyRead)
})

test('忙转空闲后即使没有待补发输入，暂时 EIO 仍在原轨重试', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const opening = await h.open().start(h.input)
  const { session, agent } = h.target
  const nativeSync = { status: 'stale', reason: 'test' }
  const rollbackUndo = { id: 'test-undo' }
  await h.persistence.update(opening.id, chat => {
    chat.messages.push({ role: 'assistant', turn: 7, text: '旧正文' })
    chat.nativeSync = nativeSync
    chat.rollbackUndo = rollbackUndo
    return chat
  }, { source: 'test.seed' })
  let scheduled, reads = 0, rotations = 0
  const repair = createForegroundTurnRepair({
    readChat: h.persistence.read,
    updateChat: h.persistence.update,
    readNativeEvents() {
      if (++reads === 1) throw Object.assign(new Error('temporary read failure'), { code: 'EIO' })
      return sessionEvents(session)
    },
    reserveSessionTurns: async (_sessionId, maxTurn) => {
      reserveStoryTurns(session, maxTurn, agent)
      await h.checkpoint()
    },
    rotateSession: () => { rotations++ },
    isSessionBusy: () => agent.phase.kind !== 'idle',
    requestSessionRepair: (sessionId, chatId) => { scheduled = schedule(sessionId, chatId) },
    logger: { warn() {} }
  })
  const schedule = createTurnRepairScheduler({
    getAgent: () => agent,
    repair: id => repair.repairChatById(id, { deferIfBusy: false }),
    logger: { warn() {} }
  })
  const gate = Promise.withResolvers()
  const maintenance = agent.runMaintenance(() => gate.promise)
  try {
    const report = await repair.repairChatById(opening.id)
    assert.equal(report.skippedBusy, true)
    assert.equal(reads, 0)
  } finally {
    gate.resolve()
    await maintenance
  }
  assert.equal((await scheduled).session.reserved, true)
  const stored = await h.persistence.read(opening.id)
  assert.equal(reads, 2)
  assert.equal(rotations, 0)
  assert.equal(stored.sessionId, session.id)
  assert.deepEqual(stored.nativeSync, nativeSync)
  assert.deepEqual(stored.rollbackUndo, rollbackUndo)
  assert.equal(sessionScanState(session).lastTurnEnd, 7)
  assert.equal(h.requests.length, 0)
})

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

for (const hostOutcome of ['retained', 'discarded', 'canceled', 'executed', 'flush-retry', 'interrupted-transfer']) {
  test('只移交被拦输入，原生队列结果 ' + hostOutcome, native, async t => {
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
    t.after(() => h.dispose())
    const chat = await h.open().start(h.input)
    const { agent, session } = h.target
    const makeInput = id => ({ id, role: 'user', content: [{ type: 'text', text: '相同文字' }], source: { kind: 'user' } })
    const blocked = makeInput('blocked')
    const following = makeInput('following')
    const steer = makeInput('steer')
    const fault = ['flush-retry', 'interrupted-transfer'].includes(hostOutcome)
    let failFlush = fault
    const deps = {
      updateHeader: (id, _fields, mutate) => h.persistence.update(id, async current => Object.assign(current, await mutate(current))),
      readHeader: () => h.persistence.read(chat.id),
      withAgent: (_id, operation) => operation({ phase: agent.phase, session, inbox: agent.inbox }),
      flush: () => {
        if (failFlush) { failFlush = false; throw Object.assign(new Error('flush failed'), { code: 'EIO' }) }
        return h.checkpoint()
      },
      publish() {}
    }
    let drafts = createTurnRepairInputs(deps)
    const off = h.ctx.on('agent/pre-step', async (payload, next) => {
      await drafts.capture(chat.id, session.id, payload.turn, payload.messages)
      if (hostOutcome === 'discarded') return { kind: 'reject' }
      if (hostOutcome === 'executed') return next()
      throw new Error('turn rollback guard')
    })
    agent.followup(blocked)
    await agent.whenIdle()
    off()
    const retained = agent.inbox.nextTurn.some(message => message.id === blocked.id)
    if (hostOutcome === 'discarded') assert.equal(retained, false)
    if (fault && !retained) agent.inbox.append('next-turn', blocked)
    if (hostOutcome === 'canceled') {
      if (retained) assert.equal(agent.inbox.remove(blocked.id), true)
      else {
        session.append('turn/start', { turn: 3 })
        await drafts.capture(chat.id, session.id, 3, [makeInput('canceled-while-claimed')])
        session.append('turn/end', { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } })
      }
    }
    agent.inbox.append('next-turn', following)
    agent.inbox.append('next-step', steer)
    // Discard process-local state before reading the saved capture.
    drafts = createTurnRepairInputs(deps)
    const repair = { session: { reserved: true } }
    if (fault) {
      await assert.rejects(drafts.settle(await h.persistence.read(chat.id), repair), { code: 'EIO' })
      assert.equal((await h.persistence.read(chat.id)).turnRepairInputs[0].state, 'detaching')
      if (hostOutcome === 'interrupted-transfer') drafts = createTurnRepairInputs(deps)
    }
    await drafts.settle(await h.persistence.read(chat.id), repair)
    assert.deepEqual(agent.inbox.nextTurn.map(message => message.id), [following.id])
    assert.deepEqual(agent.inbox.nextStep.map(message => message.id), [steer.id])
    assert.equal(h.requests.length, hostOutcome === 'executed' ? 1 : 0)
    const client = '10000000-0000-4000-8000-000000000000'
    if (hostOutcome === 'interrupted-transfer') {
      const [entry] = (await h.persistence.read(chat.id)).turnRepairInputs
      assert.equal(entry.state, 'uncertain')
      assert.equal(entry.text, '相同文字')
      assert.deepEqual((await drafts.draft(session.id, { action: 'list', client })).rows, [])
      return
    }
    if (hostOutcome === 'executed' || (hostOutcome === 'canceled' && retained)) {
      assert.deepEqual((await drafts.draft(session.id, { action: 'list', client })).rows, [])
      return
    }
    const lease = await drafts.draft(session.id, { action: 'claim', id: blocked.id, client })
    assert.equal(lease.text, '相同文字')
    assert.equal((await drafts.draft(session.id, { action: 'claim', id: blocked.id, client: '20000000-0000-4000-8000-000000000000' })).text, undefined)
    await drafts.draft(session.id, { action: 'received', id: blocked.id, client })
    assert.deepEqual((await drafts.draft(session.id, { action: 'list', client })).rows, [])
  })
}
