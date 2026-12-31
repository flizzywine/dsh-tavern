import { acquireHostSession, withHostSession } from '../tavern-plugin/lib/host/sessions.js'
import { readFile, writeFile } from 'node:fs/promises'
import { clearFailedTurnSurface, unansweredTailIndex } from '../tavern-plugin/lib/domain/rollback-surface.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { repairChatTurnOrder } from '../tavern-plugin/lib/domain/foreground-turn-repair.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createPlayHandlers, PLUGIN_REGENERATION_TARGET } from '../tavern-plugin/lib/rpc/play.js'
import { projectPluginReply, projectReplyHistory } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createScopedMessages } from '../tavern-plugin/lib/domain/scoped-messages.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createMvuDiagnosticExport } from '../tavern-plugin/lib/domain/mvu-diagnostics.js'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'

function harness({ checkpoint = false, mode = 'story', journal = false, replyText } = {}) {
  const calls = [], revisions = new Map()
  let counter = 0
  const timeline = createStoryTimeline({ id: prefix => prefix + '-' + (++counter) })
  let chat = { id: 'chat', sessionId: 'session', mode, _storageRevision: 1, messages: [{ role: 'assistant', greeting: true, text: '开场', turn: 1 }], posture: '门外', scriptState: { cursor: 0 }, settleStatus: 'done' }
  const pair = [{ role: 'user', text: '推门' }, { role: 'assistant', turn: 2, text: '旧正文', sourceText: '旧正文', swipes: ['旧正文'], swipeId: 0, variables: [{ hp: 8 }] }]
  if (checkpoint) {
    revisions.set(1, structuredClone(chat))
    const begun = timeline.apply({ chat, intent: { kind: 'body.begin', turn: 2, userText: '推门' } })
    chat = timeline.complete({ chat: begun.chat, operationId: begun.value.operationId, basedOn: begun.value.basedOn, outcome: { status: 'success' }, apply(draft) { draft.messages.push(...pair); draft.posture = '门内' } }).chat
    const settlement = timeline.apply({ chat, intent: { kind: 'agent.begin', role: 'settlement' } })
    chat = timeline.complete({ chat: settlement.chat, operationId: settlement.value.operationId, basedOn: settlement.value.basedOn, outcome: { status: 'success' } }).chat
    if (journal) chat._storageRevision = 2
  } else chat.messages.push(...pair)
  const model = { kind: 'model', provider: 'fixture', model: 'fixture' }
  const events = [
    { seq: 0, type: 'user/message', data: { turn: 2, role: 'user', content: [{ type: 'text', text: '推门' }] } },
    { seq: 1, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', source: model, content: [{ type: 'text', text: '旧正文' }] } } }
  ]
  const session = { id: 'session', events, surface: { nodes: [0, 1] }, append(type, data, options = {}) {
    calls.push('surface:' + type)
    const seq = events.length
    events.push({ seq, type, data, ...options })
    const nodes = session.surface.nodes
    if (options.surfaceOp?.op === 'replace') {
      const start = nodes.indexOf(options.surfaceOp.start), end = nodes.indexOf(options.surfaceOp.end)
      assert.ok(start >= 0 && end >= start)
      nodes.splice(start, end - start + 1, seq)
    } else if (options.surfaceOp === 'append') nodes.push(seq)
    return seq
  } }
  let generation = 'success', settlementOutcome = 'success', beforeGenerate = () => {}
  const agent = { session, phase: { lastTurn: 2 }, followup(message) { calls.push('followup'); agent.input = message }, async whenIdle() {
    await beforeGenerate()
    if (generation === 'throw') throw new Error('fixture generation failed')
    const turn = ++agent.phase.lastTurn
    if (generation === 'missing') return
    const text = generation === 'empty' ? '' : (replyText ?? ('新正文' + turn))
    const begun = timeline.apply({ chat, intent: { kind: 'body.begin', turn, userText: agent.input.content[0].text } })
    const requestId = String(agent.input.source?.rpcId || '')
    const savedUserIndex = requestId ? chat.messages.findLastIndex(message => message?.role === 'user' && message.source?.rpcId === requestId) : -1
    revisions.set(chat._storageRevision, structuredClone(chat))
    chat = timeline.complete({ chat: begun.chat, operationId: begun.value.operationId, basedOn: begun.value.basedOn, outcome: { status: 'success' }, apply(draft) {
      const user = { role: 'user', text: agent.input.content[0].text, native: true, ...(requestId ? { source: { kind: 'user', rpcId: requestId } } : {}) }
      const assistant = { role: 'assistant', turn, text, sourceText: text, variables: [{ hp: 7 }] }
      if (savedUserIndex >= 0) {
        draft.messages[savedUserIndex] = { ...draft.messages[savedUserIndex], ...user }
        delete draft.messages[savedUserIndex].placeholder
        draft.messages.push(assistant)
      } else draft.messages.push(user, assistant)
    } }).chat
    session.append('user/message', { ...agent.input, turn }, { surfaceOp: 'append' })
    session.append('assistant/message', { turn, step: 1, message: { role: 'assistant', source: model, content: [{ type: 'text', text }] } }, { surfaceOp: 'append' })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  } }
  const chats = {
    read: async () => structuredClone(chat), forSession: async () => structuredClone(chat), readCard: async () => ({ name: '角色' }),
    readRevision: async (_id, revision) => { calls.push('readRevision'); return revisions.get(revision) },
    write: async (value, metadata) => { calls.push(metadata.source); chat = structuredClone(value); return structuredClone(chat) },
    update: async (_id, mutate, metadata) => { calls.push(metadata.source); const revision = chat._storageRevision; if (journal) revisions.set(revision, structuredClone(chat)); chat = await mutate(structuredClone(chat)) ?? chat; if (journal) chat._storageRevision = revision + 1; return structuredClone(chat) }
  }
  const options = { chats, sessions: { get: () => agent }, scripts: {
    read: async () => ({ chunks: ['一', '二'] }), continuity: { transition: () => { calls.push('script.restore'); return { state: { cursor: 0 } } } },
    dispatchEvent: async event => { calls.push(event.name) }
  }, prepareRegenerationFrame: async (input) => {
    calls.push('prepare-regeneration')
    const current = structuredClone(chat)
    return {
      userText: input.userText,
      frame: {
        kind: 'foreground', frameId: 'preview', operationId: 'preview', turn: input.turn, branchId: current.timeline?.branchId || null,
        chatId: chat.id, source: { postureAtPrepare: current.posture },
        userInput: { sourceText: input.userText, projectedText: input.userText },
        contributions: [{ slot: 'writingRules', text: '当前状态:' + current.posture, source: { stage: 'context-plan' } }]
      }
    }
  }, timeline, queueSettlement: async () => {
    calls.push('settlement')
    const settlement = timeline.apply({ chat, intent: { kind: 'agent.begin', role: 'settlement' } })
    chat = timeline.complete({
      chat: settlement.chat,
      operationId: settlement.value.operationId,
      basedOn: settlement.value.basedOn,
      outcome: { status: settlementOutcome === 'failure' ? 'failure' : 'success' },
      apply(draft) { draft.settleStatus = 'done' }
    }).chat
    if (settlementOutcome === 'failure') {
      chat.settleStatus = 'failed'
      chat.settleError = '后台结算尚未完成'
    }
  }, present: async value => structuredClone(value) }
  return { create: () => createRoundHistory(options), options, calls, session, agent, timeline, get chat() { return chat },
    setGeneration(value) { generation = value }, setSettlement(value) { settlementOutcome = value }, beforeGenerate(fn) { beforeGenerate = fn }, revisions }
}

for (const stored of [true, false]) test('rollback after foreground Agent release, stored Session=' + stored, async () => {
  const h = harness({checkpoint:true,journal:true})
  h.chat._storageRevision=9
  h.revisions.set(9,structuredClone(h.chat))
  let resumed=0,disposed=0
  h.options.sessions.get=()=>undefined
  h.options.sessions.getSession=()=>stored?h.session:undefined
  h.options.sessions.resume=async()=>{resumed++;return {agent:h.agent,dispose:async()=>{disposed++}}}
  await h.create().rollback('session','chat',2)
  assert.equal(h.chat.messages.length,1)
  assert.equal(resumed,stored?0:1)
  assert.equal(disposed,resumed)
  assert.equal(h.calls.includes('followup'),false)
  await h.create().undoRollback('session','chat')
  assert.equal(h.chat.messages.length,3)
  assert.equal(resumed,stored?0:2)
  assert.equal(disposed,resumed)
})

for (const scenario of ['indexed conflict', 'legacy conflict', 'same text without index']) {
  test('rollback keeps unrelated native commits after turn repair: ' + scenario, async () => {
    const h = harness()
    h.options.chatBackedPlay = true
    const sameText = scenario === 'same text without index'
    h.chat.messages.splice(1, 0, { role: 'user', text: sameText ? '推门' : '先前输入' },
      { role: 'assistant', turn: 2, text: '先前正文' })
    const unrelated = { turn: sameText ? 2 : 3, before: { posture: '另一轮快照' } }
    if (scenario === 'indexed conflict') unrelated.messageIndex = 2
    if (sameText) unrelated.userText = '推门'
    h.chat.nativeCommits = sameText
      ? { 2: unrelated }
      : { 2: { turn: 2, messageIndex: 4, userText: '推门', before: { posture: '这轮之前' } }, 3: unrelated }
    repairChatTurnOrder(h.chat)
    const otherKey = String(unrelated.turn)
    const retained = structuredClone(h.chat.nativeCommits[otherKey])
    const result = await h.create().rollback('session', 'chat', 3)
    assert.deepEqual(result.messages.map(message => message.turn), [1, undefined, 2])
    assert.deepEqual(h.chat.nativeCommits, { [otherKey]: retained })
    assert.notEqual(h.chat.posture, '另一轮快照')
    if (!sameText) assert.equal(h.chat.posture, '这轮之前')
  })
}

test('round repair keeps a multi-input round together during rollback', async () => {
  const h = harness()
  h.options.chatBackedPlay = true
  h.chat.messages.splice(1, 0, { role: 'user', text: '先前输入' }, { role: 'assistant', turn: 2, text: '先前正文' })
  h.chat.messages[3].inputTurn = 2
  h.chat.messages.splice(4, 0, { role: 'user', inputTurn: 2, text: '然后开灯' })
  repairChatTurnOrder(h.chat)
  assert.deepEqual(h.chat.messages.slice(3, 5).map(row => row.inputTurn), [3, 3])
  const restored = await h.create().rollback('session', 'chat', 3)
  assert.deepEqual(restored.messages.map(row => row.text), ['开场', '先前输入', '先前正文'])
})

test('rollback preserves both commits when two keys claim the same floor index', async () => {
  const h = harness()
  h.options.chatBackedPlay = true
  h.chat.messages.splice(1, 0, { role: 'user', text: '推门' }, { role: 'assistant', turn: 2, text: '先前正文' })
  h.chat.nativeCommits = {
    2: { turn: 2, messageIndex: 4, userText: '推门', before: { posture: '甲' } },
    3: { turn: 3, messageIndex: 4, userText: '推门', before: { posture: '乙' } }
  }
  repairChatTurnOrder(h.chat)
  const retained = structuredClone(h.chat.nativeCommits)
  await h.create().rollback('session', 'chat', 3)
  assert.deepEqual(h.chat.nativeCommits, retained)
  assert.ok(!['甲', '乙'].includes(h.chat.posture))
})

test('rollback of a repaired floor refuses a checkpoint owned by an earlier floor', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.options.chatBackedPlay = true
  h.chat.messages.push({ role: 'user', turn: 2, text: '新的输入' }, { role: 'assistant', turn: 2, text: '新的正文' })
  repairChatTurnOrder(h.chat)
  const before = structuredClone(h.chat)
  await assert.rejects(h.create().rollback('session', 'chat', 3), /最近的回退快照属于前一楼/)
  assert.deepEqual(h.chat, before)
})

test('failed foreground resume leaves rollback data intact and permits retry', async () => {
  const h=harness({checkpoint:true})
  const before=structuredClone(h.chat)
  h.options.sessions.get=()=>undefined
  h.options.sessions.resume=async()=>{throw Error('resume unavailable')}
  const history=h.create()
  await assert.rejects(history.rollback('session','chat',2),/resume unavailable/)
  assert.deepEqual(h.chat,before)
  h.options.sessions.getSession=()=>h.session
  await history.rollback('session','chat',2)
  assert.equal(h.chat.messages.length,1)
})

test('regeneration reports a removed Chat on the pre-generation reread and releases its lock', async () => {
  const h = harness({ checkpoint: true })
  const read = h.options.chats.read
  let missing = true, inSource = false
  h.options.chats.read = async () => missing && inSource ? undefined : read()
  h.options.trace = { stage: async (name, run) => {
    inSource = name === 'regen.source'
    try { return await run() } finally { inSource = false }
  } }
  const history = h.create()
  await assert.rejects(history.regenerate('chat', '', 'session'), { message: '聊天不存在: chat' })
  assert.ok(!h.calls.includes('followup'))
  missing = false
  assert.match((await history.regenerate('chat', '', 'session')).messages.at(-1).text, /新正文/)
})

test('a regeneration awaiting its agent excludes failed-tail rollback and undo', async () => {
  const h = harness({ checkpoint: true })
  const entered = Promise.withResolvers(), proceed = Promise.withResolvers()
  h.options.sessions.acquire = async () => {
    entered.resolve()
    await proceed.promise
    return { agent: h.agent, async dispose() {} }
  }
  const history = h.create()
  const regen = history.regenerate('chat', '', 'session')
  await entered.promise
  try {
    await assert.rejects(history.rollback('session', 'chat', 2, { failedTailOnly: true }), /正在重新生成/)
    await assert.rejects(history.undoRollback('session', 'chat'), /正在重新生成/)
  } finally { proceed.resolve(); await regen }
})

test('Chat-backed regeneration uses Chat ownership when native replacement is disabled', async () => {
  const h = harness({ checkpoint: true })
  h.options.chatBackedPlay = true
  h.options.sessionPatch = { replacementAllowed: () => false, blockReason: () => 'native patch disabled' }
  const result = await h.create().regenerate('chat', '', 'session')
  assert.match(result.messages.at(-1).text, /新正文/)
  h.options.chatBackedPlay = false
  await assert.rejects(h.create().regenerate('chat', '', 'session'), /native patch disabled/)
})

for (const projected of [false, true]) test('插件切回原生重生成后，正文随当前显示正则更新，原插件投影=' + projected, async () => {
  const h = harness({ checkpoint: true, replyText: '50G' })
  const rule = { findRegex: '50G', replaceString: '50 金币', placement: [2], markdownOnly: true }
  Object.assign(h.chat.messages.at(-1), { bodyRegenerationProcessed: true,
    ...(projected ? { bodyHostRegexApplied: true, bodyPluginProjection: true } : {}) })
  h.options.prepareRegenerationReply = ({ text, hostRegex }) => projectPluginReply(text, { hostRegex, regexScripts: [rule] })

  await h.create().regenerate('chat', '', 'session')
  const display = script => projectReplyHistory(h.chat.messages, { regexScripts: [script] }).projections.at(-1).text
  assert.equal(display(rule), '50 金币')
  assert.equal(display({ ...rule, replaceString: '50 枚金币' }), '50 枚金币')
  assert.equal(h.chat.messages.at(-1).text, '50G')
})

for (const checkpoint of [false, true]) test('重新生成复用完整快照并拆分模型与本地阶段，checkpoint=' + checkpoint, async () => {
  const h = harness({ checkpoint })
  const read = h.options.chats.read
  const stages = []
  let reads = 0
  h.options.chats.read = async (...args) => { reads++; return read(...args) }
  h.options.chats.readState = async () => ({ _storageRevision: h.chat._storageRevision, regenInProgress: h.chat.regenInProgress })
  h.options.trace = { stage: async (name, task) => { try { return await task() } finally { stages.push(name) } } }
  await h.create().regenerate('chat', '', 'session')
  // load + ready + stored candidate + settled read; recovery, target planning and
  // the immutable source snapshot reuse the first complete Chat.
  assert.equal(reads, 4)
  for (const name of ['regen.load', 'regen.recover', 'regen.begin', 'regen.ready', 'regen.generate', 'regen.read-candidate', 'regen.commit', 'regen.settlement', 'regen.present']) {
    assert.ok(stages.includes(name), name)
  }
  assert.ok(stages.indexOf('regen.generate') < stages.indexOf('regen.read-candidate'))
})

// Between the begin marker and the commit the save is asked two questions only:
// which marker it holds (regen.ready) and what its last floor is
// (regen.read-candidate). A native save answers both from its bounded tail
// window; the legacy complete reader stays as the fallback.
function boundedTail(chats, counters) {
  chats.readRecent = async chatId => {
    counters.recent++
    if (counters.mode === 'empty') return undefined
    const full = chats.current()
    const count = full.messages.length, from = Math.max(0, count - 2)
    const entries = full.messages.map((row, index) => [index, structuredClone(row)]).filter(([index]) => index >= from)
    return { ...structuredClone({ ...full, messages: [] }), messages: createScopedMessages(count, entries),
      messageCount: count, from, revision: full._storageRevision }
  }
}
for (const checkpoint of [false, true]) test('重新生成的 ready 与候选行只读有界尾部窗口，不再整读，checkpoint=' + checkpoint, async () => {
  const h = harness({ checkpoint })
  const counters = { recent: 0, mode: '' }, stages = [], fullReads = []
  let reads = 0, stage = ''
  const read = h.options.chats.read
  h.options.chats.read = async (...args) => { reads++; if (stage !== '') fullReads.push(stage); return read(...args) }
  h.options.chats.current = () => h.chat
  boundedTail(h.options.chats, counters)
  h.options.chats.readState = async () => ({ _storageRevision: h.chat._storageRevision, regenInProgress: h.chat.regenInProgress })
  h.options.trace = { stage: async (name, task) => { const previous = stage; stage = name
    try { return await task() } finally { stage = previous; stages.push(name) } } }
  const result = await h.create().regenerate('chat', '', 'session')
  assert.equal(result.adopted.text, '新正文3')
  // The bounded window carried the candidate row: its variables still reach the new version.
  const latestRow = h.chat.messages.at(-1)
  assert.equal(latestRow.swipeId, 1)
  assert.deepEqual(latestRow.variables[latestRow.swipeId], { hp: 7 })
  assert.ok(counters.recent >= 2)
  // load + settled read remain the only complete reads of one regeneration.
  assert.equal(reads, 2)
  assert.deepEqual(fullReads, ['regen.load', 'regen.settled-read'])
  assert.ok(!stages.includes('regen.load-body'), '带完整快照进入时不再重复整读')
})

for (const [label, mode] of [['旧格式窗口为空', 'empty'], ['有界读抛错', 'throw']])
test('没有有界尾部窗口时两处回退到整读，重新生成照旧完成：' + label, async () => {
  const h = harness({ checkpoint: true })
  const counters = { recent: 0, mode }, stages = []
  let reads = 0
  const read = h.options.chats.read
  h.options.chats.read = async (...args) => { reads++; return read(...args) }
  h.options.chats.current = () => h.chat
  boundedTail(h.options.chats, counters)
  if (mode === 'throw') h.options.chats.readRecent = async () => { counters.recent++; throw new Error('window unavailable') }
  h.options.chats.readState = async () => ({ _storageRevision: h.chat._storageRevision, regenInProgress: h.chat.regenInProgress })
  h.options.trace = { stage: async (name, task) => { try { return await task() } finally { stages.push(name) } } }
  const result = await h.create().regenerate('chat', '', 'session')
  assert.equal(result.adopted.text, '新正文3')
  assert.equal(reads, 4, 'load + ready + stored candidate + settled read')
  assert.ok(counters.recent >= 2)
  for (const name of ['regen.ready', 'regen.read-candidate']) assert.ok(stages.includes(name), name)
  const latestRow = h.chat.messages.at(-1)
  assert.equal(latestRow.swipeId, 1)
  assert.deepEqual(latestRow.variables[latestRow.swipeId], { hp: 7 })
})

test('rc.1 snapshot-only history supports regeneration and rollback without rewriting native events', async () => {
  for (const operation of ['regenerate', 'rollback']) {
    const h = harness({ checkpoint: true })
    const events = h.session.events
    const before = structuredClone(events)
    delete h.session.events
    h.session.snapshotEvents = () => Object.freeze(events.slice())
    const history = h.create()
    const result = operation === 'regenerate'
      ? await history.regenerate('chat', '', 'session')
      : await history.rollback('session', 'chat')
    if (operation === 'regenerate') assert.match(result.messages.at(-1).text, /新正文/)
    else assert.deepEqual(result.messages.map(item => item.text), ['开场'])
    assert.deepEqual(events.slice(0, before.length), before)
    assert.ok(events.length > before.length)
  }
})

test('rollback refuses a checkpoint whose round has left the native Surface instead of removing a different round', async () => {
  const h=harness({checkpoint:true})
  h.session.events[1].data.turn=1
  const before=structuredClone(h.chat)
  await assert.rejects(h.create().rollback('session','chat'),/当前轮次已不在可回退的消息流中/)
  assert.deepEqual(h.chat,before)
  assert.equal(h.calls.length,0)
})

test('原生上下文丢了这一轮时回退被拒绝：不重写模型上下文，存档保持原样', async () => {
  const h=harness({checkpoint:true})
  h.session.events[1].data.turn=1 // The native surface shows another round.
  const before=structuredClone(h.chat)
  await assert.rejects(h.create().rollback('session','chat'), /不在可回退的消息流中|不在当前模型上下文中/)
  assert.equal(h.chat.messages.length,before.messages.length)
  assert.deepEqual(h.chat.messages,before.messages)
})

test('诊断持久化失败不阻止重新生成', async () => {
  const failed = harness()
  failed.options.diagnostics = {record:async()=>{throw new Error('disk failure')}}
  failed.chat.messages.splice(1,1)
  const partial = await failed.create().regenerate('chat','','session')
  assert.ok(partial.messages.at(-1).text.startsWith('新正文'))
  const ok = harness({checkpoint:true})
  ok.options.diagnostics = failed.options.diagnostics
  const result = await ok.create().regenerate('chat','','session')
  assert.ok(result.messages.at(-1).text.startsWith('新正文'))
})

test('模型消息面拒绝回退时恢复原剧情，重试仍能回退', async () => {
  const h = harness({ checkpoint: true }), history = h.create()
  const before = structuredClone(h.chat), surface = [...h.session.surface.nodes]
  const append = h.session.append
  h.session.append = () => { throw new Error('本次回复未完成') }
  await assert.rejects(history.rollback('session', 'chat'), /本次回复未完成/)
  assert.deepEqual(h.chat.messages, before.messages)
  assert.equal(h.chat.posture, before.posture)
  assert.deepEqual(h.chat.suppressedDshTurns, before.suppressedDshTurns)
  assert.deepEqual(h.session.surface.nodes, surface)
  assert.ok(!h.calls.includes('MESSAGE_DELETED'))
  assert.ok(h.chat.timeline.revision > before.timeline.revision)
  h.session.append = append
  assert.deepEqual((await history.rollback('session', 'chat')).messages.map(item => item.text), ['开场'])
})

for (const kind of ['body', 'settlement', 'candidate']) test(kind + ' 未完成任务不阻塞回退，旧结果失效', async () => {
  const h = harness({ checkpoint: true })
  await h.options.chats.update('chat', current => h.timeline.apply({ chat: current, intent: kind === 'body'
    ? { kind: 'body.begin', turn: 3, userText: '继续' } : { kind: 'agent.begin', role: kind } }).chat, { source: 'fixture' })
  const before = structuredClone(h.chat)
  const operation = Object.values(h.timeline.inspect({ chat: before }).operations).find(op => op.status === 'running')
  assert.equal((await h.create().rollback('session', 'chat')).messages.length, 1)
  const late = h.timeline.complete({ chat: h.chat, operationId: operation.id, basedOn: operation.basedOn, outcome: { status: 'success' }, apply() { throw new Error('迟到结果不应执行') } })
  assert.notEqual(late.value?.status, 'applied')
})

test('重复回退请求只执行一次', async () => {
  const h = harness({ checkpoint: true })
  let release, entered
  const blocked = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { entered = resolve })
  h.options.chats.readCard = async () => { entered(); await blocked; return {} }
  const history = h.create(), first = history.rollback('session', 'chat')
  await started
  await assert.rejects(history.rollback('session', 'chat'), /正在回退/)
  release()
  await first
  assert.equal(h.calls.filter(call => call === 'rollback').length, 1)
  assert.equal(h.calls.filter(call => call === 'surface:assistant/message').length, 1)
})

test('补偿期间出现并发修改时拒绝覆盖，并明确报告恢复失败', async () => {
  const h = harness({ checkpoint: true })
  const update = h.options.chats.update
  h.options.chats.update = async (id, mutate, metadata) => {
    // 只有故事行被并发改动才该拒绝；后台写 posture 之类的字段不算。
    if (metadata.source === 'rollback.abort') await update(id, current => ({ ...current, messages: [...current.messages, { role: 'assistant', text: '并发插入' }] }), { source: 'fixture' })
    return update(id, mutate, metadata)
  }
  h.session.append = () => { throw new Error('消息面拒绝') }
  await assert.rejects(h.create().rollback('session', 'chat'), /回退失败且剧情恢复未完成.*消息面拒绝.*其他操作修改/)
  assert.equal(h.chat.messages.some(row => row.text === '并发插入'), true)
  assert.ok(!h.calls.includes('MESSAGE_DELETED'))
})

for (const injected of ['storage', 'body']) test(`清理失败轮时并发写入的判定：${injected}`, async () => {
  const h = harness()
  h.chat.messages.splice(1)
  h.session.events.length = 0
  h.session.surface.nodes.length = 0
  h.session.append('turn/start', { turn: 2 })
  h.session.append('user/message', { role: 'user', content: [{ type: 'text', text: '输入' }] }, { surfaceOp: 'append' })
  h.session.append('turn/end', { turn: 2, reason: { kind: 'error', message: 'HTTP 500' } })
  clearFailedTurnSurface({ session: h.session, turn: 2 })
  const update = h.options.chats.update
  h.options.chats.update = async (id, mutate, metadata) => {
    if (metadata.source === 'rollback.interrupted') {
      await update(id, current => {
        current._storageRevision = Number(current._storageRevision || 0) + 1
        if (current.timeline) current.timeline.revision = Number(current.timeline.revision || 0) + 1
        if (injected === 'body') current.messages.push({ role: 'assistant', text: '并发正文' })
        return current
      }, { source: 'fixture' })
    }
    return update(id, mutate, metadata)
  }
  if (injected === 'body') {
    await assert.rejects(h.create().rollback('session', 'chat'), /其他操作修改/, '正文被并发改动时必须拒绝清理')
    return
  }
  const result = await h.create().rollback('session', 'chat')
  assert.deepEqual(result.clearedIncompleteTurns, [2], '后台推进存储计数与剧情版本不影响清理')
})

test('回退提交时剧情版本前进视为并发修改：拒绝并保留别人的提交', async () => {
  const h = harness({ checkpoint: true })
  const update = h.options.chats.update
  h.options.chats.update = async (id, mutate, metadata) => {
    if (metadata.source === 'rollback') {
      await update(id, current => { current.timeline.revision = Number(current.timeline.revision || 0) + 1; return current }, { source: 'fixture' })
    }
    return update(id, mutate, metadata)
  }
  await assert.rejects(h.create().rollback('session', 'chat'), /其他操作修改/)
  assert.equal(h.chat.rollbackUndo, undefined, '被拒绝的回退不留下撤销点')
})

test('真实 journal 持久化：消息面失败后 checkpoint 可恢复、重建服务后可重试', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tavern-rollback-regression-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  const h = harness({ checkpoint: true })
  await persistence.write({ ...h.revisions.get(1), _storageRevision: 0 }, { source: 'fixture.before' })
  const original = await persistence.write(structuredClone(h.chat), { source: 'fixture.after' })
  Object.assign(h.options.chats, {
    read: persistence.read, forSession: () => persistence.read('chat'), readRevision: persistence.readRevision,
    write: persistence.write, update: persistence.update
  })
  const append = h.session.append
  h.session.append = () => { throw new Error('本次回复未完成') }
  await assert.rejects(h.create().rollback('session', 'chat'), /本次回复未完成/)
  const restored = await persistence.read('chat')
  assert.deepEqual(restored.messages, original.messages)
  assert.deepEqual(restored.timeline.checkpoints, original.timeline.checkpoints)
  assert.ok(restored._storageRevision > original._storageRevision)
  assert.ok(restored.timeline.revision > original.timeline.revision)
  h.session.append = append
  const reopened = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  Object.assign(h.options.chats, { read: reopened.read, readRevision: reopened.readRevision, write: reopened.write, update: reopened.update })
  assert.equal((await h.create().rollback('session', 'chat')).messages.length, 1)
  assert.equal((await reopened.read('chat')).messages.length, 1)
  const undoStore = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  Object.assign(h.options.chats, { read: undoStore.read, readRevision: undoStore.readRevision, write: undoStore.write, update: undoStore.update })
  await h.create().undoRollback('session', 'chat')
  assert.deepEqual((await undoStore.read('chat')).messages, original.messages)
})

for (const thrown of [false, true]) test('重生成保留真实结算错误但不恢复旧正文：throw=' + thrown, async () => {
  const h = harness({ checkpoint: true })
  const cause = new Error('Tavern Chat 已被另一项操作修改，拒绝覆盖冲突字段：messages')
  cause.code = 'DSH_TAVERN_CHAT_CONFLICT'
  h.options.queueSettlement = async () => {
    if (thrown) throw cause
    h.chat.settleStatus = 'failed'
    h.chat.settleError = cause.message
  }
  const result = await h.create().regenerate('chat', '', 'session')
  assert.equal(result.messages.at(-1).text, '新正文3')
  assert.equal(h.chat.messages.at(-1).text, '新正文3')
  assert.equal(h.chat.settleStatus, 'failed')
  assert.match(h.chat.settleError, /冲突字段：messages/)
  assert.ok(!h.calls.includes('foreground.regen-abort'))
})

test('重生成先交回正文后，迟到的结算错误仍写入存档', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const settlement = Promise.withResolvers()
  const commits = []
  h.options.replyCommitted = (sessionId, revision) => commits.push({
    sessionId, revision, savedRevision: h.chat._storageRevision, regenerating: h.chat.regenInProgress, text: h.chat.messages.at(-1).text
  })
  h.options.queueSettlement = () => {
    assert.deepEqual(commits, [{ sessionId: 'session', revision: h.chat._storageRevision,
      savedRevision: h.chat._storageRevision, regenerating: undefined, text: '新正文3' }])
    return settlement.promise
  }
  h.options.trace = { stage: (name, task) => name === 'regen.settlement' ? false : task() }

  const view = await h.create().regenerate('chat', '', 'session')
  assert.equal(view.messages.at(-1).text, '新正文3')
  assert.equal(view.settleStatus, 'pending')

  settlement.reject(new Error('后台连接断开'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.chat.settleStatus, 'failed')
  assert.equal(h.chat.settleError, '后台连接断开')
  assert.equal(h.chat.messages.at(-1).text, '新正文3')
})

for (const coordinate of ['branchId', 'revision']) test(`迟到的重生成结算错误不会写入已经推进的 ${coordinate}`, async () => {
  const h = harness({ checkpoint: true, journal: true })
  const settlement = Promise.withResolvers()
  h.options.queueSettlement = () => settlement.promise
  h.options.trace = { stage: (name, task) => name === 'regen.settlement' ? false : task() }

  await h.create().regenerate('chat', '', 'session')
  await h.options.chats.update('chat', current => {
    if (coordinate === 'branchId') current.timeline.branchId += '-fork'
    else current.timeline.revision++
    current.settleStatus = 'done'
    return current
  }, { source: 'test.advance-story' })

  settlement.reject(new Error('上一轮后台连接断开'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.chat.settleStatus, 'done')
  assert.equal(h.chat.settleError, null)
  assert.equal(h.chat.messages.at(-1).text, '新正文3')
})

for (const mode of ['throw', 'missing', 'empty']) test('重生成 '+mode+' 保持旧正文已删除且不排后台结算', async () => {
  const h = harness()
  const original = structuredClone(h.chat.messages)
  h.setGeneration(mode)
  await assert.rejects(h.create().regenerate('chat', '', 'session'))
  assert.deepEqual(h.chat.messages, original.slice(0, -1))
  assert.equal(h.chat.failedRegenerationTarget.assistant.text, '旧正文')
  assert.equal(h.chat.regenInProgress, undefined)
  assert.ok(h.calls.includes('foreground.regen-abort'))
  assert.ok(!h.calls.includes('settlement'))
})

test('补写只有流式正文时保留正文并清除旧原生位置', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.session.surface.nodes = [0]
  h.chat.messages.at(-1).nativeAnchor = { formatVersion: 4, turn: 2, input: 0, reply: 1 }
  h.chat.regeneratedDshTurns = { 1: 11, 2: 12 }
  h.chat.suppressedDshTurns = [12]
  h.setGeneration('missing')
  h.beforeGenerate(() => h.session.append('assistant/attempt', {
    turn: 3, stream: [{ type: 'text-chunks', index: 0, texts: ['只收到流式正文'] }]
  }))

  await h.create().regenerate('chat', '', 'session')
  assert.equal(h.chat.messages.at(-1).text, '只收到流式正文')
  assert.equal(h.chat.messages.at(-1).nativeAnchor, undefined)
  assert.deepEqual(h.chat.regeneratedDshTurns, { 1: 11 })
  assert.deepEqual(h.chat.suppressedDshTurns, [12])
})

test('未回答尾部重新生成在 submit_story 流中途手动终止时保留正文并补齐原生消息面', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.chat.messages.push({ role: 'user', text: '学习魔法', native: true })
  h.setGeneration('missing')
  h.beforeGenerate(() => {
    const turn = h.agent.phase.lastTurn + 1
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('assistant/attempt', {
      turn,
      step: 1,
      stream: [
        { type: 'tool-call-chunks', index: 0, dt: [], id: 'call_2', name: 'submit_story', args: ['{"content":"指尖微光凝聚成一枚符文'] }
      ]
    })
    h.session.append('turn/end', { turn, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  })

  const view = await h.create().regenerate('chat', '', 'session')
  assert.equal(view.adopted.text, '指尖微光凝聚成一枚符文')
  assert.equal(h.chat.messages.at(-1).text, '指尖微光凝聚成一枚符文')
  assert.equal(h.chat.messages.at(-1).incomplete, true)
  assert.ok(h.chat.messages.at(-1).nativeAnchor?.reply >= 0)
  assert.ok(h.chat.suppressedDshTurns.includes(3))
})

test('重新生成零正文手动终止时静默收尾不抛错；上游错误直接透传真实原因', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const original = structuredClone(h.chat.messages)
  h.setGeneration('missing')
  h.beforeGenerate(() => {
    const turn = h.agent.phase.lastTurn + 1
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('assistant/attempt', {
      turn,
      step: 1,
      stream: [{ type: 'reasoning-chunks', index: 0, dt: [], texts: ['还在思考尚未输出正文'] }]
    })
    h.session.append('turn/end', { turn, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  })

  const abortedView = await h.create().regenerate('chat', '', 'session')
  assert.equal(abortedView.aborted, true)
  assert.deepEqual(h.chat.messages, original.slice(0, -1))
  assert.equal(h.chat.failedRegenerationTarget.assistant.text, '旧正文')
  assert.equal(h.chat.regenInProgress, undefined)

  h.beforeGenerate(() => {
    const turn = h.agent.phase.lastTurn + 1
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn, reason: { kind: 'error', error: { message: '429 Too Many Requests', code: 'RATE_LIMIT' } } })
  })
  await assert.rejects(h.create().regenerate('chat', '', 'session'), /429 Too Many Requests/)
})

test('重新创建流程模块后连续重生成仍替换原轮次；回退恢复 checkpoint 并按顺序通知脚本', async () => {
  // Revision-backed checkpoints require the same monotonic revisions as the real journal.
  const h = harness({ checkpoint: true, journal: true })
  await h.create().regenerate('chat', '', 'session')
  const result = await h.create().regenerate('chat', '', 'session')
  assert.deepEqual(result.messages[2].swipes, ['旧正文', '新正文3', '新正文4'])
  assert.equal(result.messages[2].swipeId, 2)
  assert.deepEqual(result.suppressedDshTurns, [3, 4])
  assert.deepEqual(result.regeneratedDshTurns, { '2': 4 })
  assert.equal(result.adopted.hiddenTurn, 2)
  const rolled = await h.create().rollback('session', 'chat')
  assert.deepEqual(rolled.messages.map(m => m.text), ['开场'])
  assert.equal(rolled.posture, '门外')
  assert.equal(rolled.rolledBack.removedUserText, '推门')
  assert.deepEqual(rolled.suppressedDshTurns, [2, 3, 4])
  assert.deepEqual(rolled.regeneratedDshTurns, {})
  assert.ok(h.calls.lastIndexOf('rollback') < h.calls.lastIndexOf('MESSAGE_DELETED'))
  // The rollback's empty replacement is the last surface edit, and the turn it
  // opened for itself is closed again so the log stays loadable.
  const lastEdit = h.session.events.filter(event => event.surfaceOp?.op === 'replace').at(-1)
  assert.deepEqual(lastEdit.data.message.content, [])
  assert.deepEqual(h.session.events.slice(-2).map(event => event.type), ['step/end', 'turn/end'])
})

test('旧剧本回退保留迁移恢复路径；非游玩模式拒绝回退', async () => {
  const h = harness({ mode: 'script' })
  await h.create().rollback('session', 'chat')
  assert.ok(h.calls.includes('script.restore'))
  assert.equal(h.chat.scriptState.cursor, 0)
  const card = harness({ mode: 'card' })
  await assert.rejects(card.create().rollback('session', 'chat'), /仅游玩模式/)
  assert.deepEqual(card.calls, [])
})

test('重新生成剧本回合不改变剧本进度', async () => {
  const h = harness({ mode: 'script' })
  const script = { title: '银铃', importedAt: 1, chunks: [{ id: 'chunk-1', order: 0, text: '一' }, { id: 'chunk-2', order: 1, text: '二' }] }
  const continuity = createScriptContinuity()
  h.options.scripts.read = async () => script
  h.options.scripts.continuity = continuity
  h.chat.scriptState = continuity.start(script, 1)
  h.chat.nativeCommits = { 2: { turn: 2, scriptReference: { chunkId: 'chunk-1', order: 0, text: '一', userText: '推门',
    nativeTurn: 2, cursorBefore: 0, sourceOffsetBefore: 0, sourceOffsetAfter: 1 } } }
  h.options.prepareRegenerationFrame = async input => {
    assert.equal(input.priorScriptReference?.chunkId, 'chunk-1')
    // 带改写指引时请求文本会加上指引段落，但剧本准备与提交都必须用玩家原文。
    assert.equal(input.scriptUserText, '推门')
    assert.match(input.userText, /写长一点/)
    // 预览按提示把这一块退回未消费，随后重新准备同一块；提交照常推进，净不推进。
    const rewound = continuity.transition({ script, state: h.chat.scriptState,
      event: { kind: 'restore', revision: null, reference: input.priorScriptReference } }).state
    const stateAtPrepare = continuity.transition({ script, state: rewound,
      event: { kind: 'prepare', userText: input.scriptUserText, nativeTurn: 2 } }).state
    return {
      userText: input.userText,
      frame: { kind: 'foreground', frameId: 'preview', operationId: 'preview', turn: input.turn, chatId: h.chat.id,
        source: { postureAtPrepare: h.chat.posture, regenerationState: { version: 1, scriptState: stateAtPrepare } },
        userInput: { sourceText: input.userText, projectedText: input.userText },
        contributions: [{ slot: 'writingRules', text: '当前状态:' + h.chat.posture, source: { stage: 'context-plan' } }] }
    }
  }
  const beginStates = []
  const update = h.options.chats.update
  h.options.chats.update = async (id, mutate, metadata) => {
    const saved = await update(id, mutate, metadata)
    if (metadata?.source === 'foreground.regen-begin') beginStates.push(structuredClone(saved.scriptState))
    return saved
  }
  const result = await h.create().regenerate('chat', '写长一点', 'session')
  assert.equal(result.adopted.text, '新正文3')
  // 生成期间存档应停在上轮末尾（cursor 0、无 prepared），提交后再回到 cursor 1。
  assert.equal(beginStates.length, 1)
  assert.equal(beginStates[0].cursor, 0)
  assert.equal(beginStates[0].prepared, null)
  assert.equal(h.chat.scriptState.cursor, 1)
  assert.equal(h.chat.scriptState.prepared, null)
  assert.equal(h.chat.scriptState.lastReference.chunkId, 'chunk-1')
  assert.deepEqual(h.chat.scriptState.recalledChunkIds, ['chunk-1'])
})

test('回退提交后立即保存模型消息面，早于后台回拨和脚本通知', async () => {
  const h = harness({ checkpoint: true })
  h.options.sessions.flush = async session => h.calls.push(session === h.session ? 'foreground.flush' : 'other.flush')
  await h.create().rollback('session')
  const surface = h.calls.indexOf('surface:assistant/message'), flush = h.calls.indexOf('foreground.flush')
  // A rollback runs between turns, so the replacement opens a turn for itself:
  // the flush still follows the edit immediately, only the closing events sit in
  // between. Nothing else may be persisted before it.
  assert.ok(surface >= 0 && surface < flush, h.calls.join(','))
  assert.ok(h.calls.slice(surface + 1, flush).every(call => call === 'surface:step/end' || call === 'surface:turn/end'), h.calls.join(','))
  assert.ok(flush < h.calls.indexOf('MESSAGE_DELETED'))
})

test('rollback immediately rewinds and flushes background surface, failure only warns', async () => {
  for (const [fail, unloaded] of [[false, false], [true, false], [false, true]]) {
    const h = harness({ checkpoint: true })
    const participant = { role: 'background', lifetime: 'chat', sessionId: 'bg', boundary: 0, status: 'current', branchId: h.chat.timeline.branchId }
    h.chat.timeline.checkpoints[0].participants = { background: participant }
    h.chat.timeline.participants.background = participant
    const source = { kind: 'model', provider: 'fixture', model: 'fixture' }
    const bg = { events: [{ seq: 0, type: 'turn/end' }, { seq: 1, type: 'assistant/message', data: { turn: 2, message: { source, content: [] } } }], surface: { nodes: [1] }, append(type, data, options) {
      if (fail) throw new Error('background unavailable')
      const seq = this.events.length
      this.events.push({ seq, type, data, ...(options || {}) })
      // The rewind opens a turn for its replacement; only the replacement itself
      // is the background history edit this test cares about.
      if (options?.surfaceOp?.op !== 'replace') return seq
      h.calls.push('background.rewind')
      assert.equal(options.surfaceOp.start, 1)
      this.surface.nodes = []
      return seq
    } }
    const worker = { session: bg, cancel() {}, async whenIdle() {} }
    h.options.sessions = { get: id => id === 'bg' ? (unloaded ? undefined : worker) : h.agent,
      resume: async id => { assert.equal(id, 'bg'); h.calls.push('background.resume'); return { agent: worker, dispose: async () => h.calls.push('background.dispose') } },
      flush: async () => h.calls.push('background.flush') }
    const result = await h.create().rollback('session')
    assert.equal(result.messages.length, 1)
    if (fail) assert.match(result.rollbackWarning, /background unavailable/)
    else {
      assert.ok(h.calls.includes('background.rewind'))
      assert.ok(h.calls.includes('background.flush'))
      if (unloaded) {
        assert.ok(h.calls.includes('background.resume'))
        assert.ok(h.calls.indexOf('background.dispose') > h.calls.indexOf('background.flush'))
      }
      assert.ok(h.calls.indexOf('surface:assistant/message') < h.calls.indexOf('background.rewind'))
    }
  }
})

for (const count of [1, 3]) test(`回退先清除 ${count} 次中断，保留已完成剧情和后台状态`, async () => {
  const h = harness({ checkpoint: true })
  const before = structuredClone(h.chat)
  for (let turn = 3; turn < 3 + count; turn++) {
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { role: 'user', content: [{ type: 'text', text: '新的输入' }] }, { surfaceOp: 'append' })
    h.session.append('assistant/message', { turn, step: 1, interrupted: true, message: { role: 'assistant', source: { kind: 'model', provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: '半截正文' }] } }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn, reason: { kind: 'aborted' } })
    clearFailedTurnSurface({ session: h.session, turn })
  }
  const surfaceBefore = [...h.session.surface.nodes]
  await h.create().rollback('session', 'chat')
  assert.deepEqual(h.chat.messages, before.messages)
  assert.deepEqual(h.chat.timeline, before.timeline)
  assert.deepEqual(h.chat.posture, before.posture)
  assert.deepEqual(h.session.surface.nodes, surfaceBefore)
  assert.deepEqual(h.chat.suppressedDshTurns, Array.from({ length: count }, (_, i) => i + 3))
  // A new workflow instance reads persisted suppression and can roll back the
  // previous completed turn on the user's next explicit action.
  await h.create().rollback('session', 'chat')
  assert.equal(h.chat.messages.length, 1)
})

for (const first of [true, false]) test(`请求 HTTP 500 且没有正文时仅清除失败轮次（首次=${first}）`, async () => {
  const h = harness()
  if (first) {
    h.chat.messages.splice(1)
    h.session.events.length = 0
    h.session.surface.nodes.length = 0
  }
  const before = structuredClone(h.chat)
  const turn = first ? 2 : 3
  h.session.append('turn/start', { turn })
  h.session.append('user/message', { role: 'user', content: [{ type: 'text', text: '输入' }] }, { surfaceOp: 'append' })
  h.session.append('turn/end', { turn, reason: { kind: 'error', message: 'HTTP 500' } })
  clearFailedTurnSurface({ session: h.session, turn })
  const result = await h.create().rollback('session', 'chat')
  assert.deepEqual(result.clearedIncompleteTurns, [turn])
  assert.deepEqual(h.chat.messages, before.messages)
  assert.deepEqual(h.chat.timeline, before.timeline)
})

for (const placeholder of [false, true]) for (const nativeFailure of [false, true]) test(`撤回已持久化的末尾输入只删除该输入，不误回退上一轮（placeholder=${placeholder}，原生失败轮=${nativeFailure}）`, async () => {
  const h = harness({ checkpoint: true })
  const previousMessages = structuredClone(h.chat.messages)
  const previousTimeline = structuredClone(h.chat.timeline)
  h.chat.messages.push({ role: 'user', text: '6', sourceText: '6', native: true, placeholder,
    source: { kind: 'user', rpcId: 'rpc-withdraw' } })
  h.chat.foregroundError = nativeFailure
    ? { turn: 3, requestId: 'rpc-withdraw', code: 'content-filter', message: '生成失败' }
    : null
  if (nativeFailure) {
    h.session.append('turn/start', { turn: 3 })
    h.session.append('user/message', { role: 'user', content: [{ type: 'text', text: '6' }],
      source: { kind: 'user', rpcId: 'rpc-withdraw' } }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn: 3, reason: { kind: 'error', message: '生成失败' } })
  }

  const result = await h.create().rollback('session', 'chat')

  assert.equal(result.clearedInput, '6')
  assert.deepEqual(result.clearedIncompleteTurns, nativeFailure ? [3] : [])
  assert.deepEqual(h.chat.messages, previousMessages, '故事列表和刷新读取的存档都不再包含撤回输入')
  assert.deepEqual(h.chat.timeline, previousTimeline, '上一轮剧情与 checkpoint 不变')
  assert.equal(h.chat.foregroundError, null)
  assert.deepEqual(h.chat.suppressedDshTurns, nativeFailure ? [3] : [])
  assert.equal(h.calls.includes('rollback'), false, '没有执行已提交轮次回退')
  assert.equal(h.calls.includes('MESSAGE_DELETED'), false, '没有删除上一轮正文')
})

for (const absent of [false, true]) {
  for (const action of ['rollback', 'regenerate', 'failed-regenerate']) test(`剧情恢复聊天变量与元数据：${action}，历史缺省=${absent}`, async () => {
    const h = harness({ checkpoint: true, journal: true })
    const fields = ['variables', 'tavernPluginMetadata', 'tavernHelperScriptVariables']
    const before = { variables: { gold: 10 }, tavernPluginMetadata: { quest: 'start' }, tavernHelperScriptVariables: { script: { count: 1 } } }
    const future = { variables: { gold: 0 }, tavernPluginMetadata: { quest: 'finished' }, tavernHelperScriptVariables: { script: { count: 2 } } }
    if (!absent) Object.assign(h.revisions.get(1), structuredClone(before))
    Object.assign(h.chat, structuredClone(future), { backgroundModel: 'current-model' })
    // Browser notifications cannot repair authoritative state while offline.
    delete h.options.scripts.dispatchEvent
    const assertRestored = () => {
      for (const field of fields) {
        assert.deepEqual(h.chat[field], absent ? undefined : before[field], field)
        assert.equal(Object.hasOwn(h.chat, field), !absent, field + ' presence')
      }
      assert.equal(h.chat.backgroundModel, 'current-model')
    }
    const history = h.create()
    if (action === 'rollback') {
      await history.rollback('session', 'chat')
      assertRestored()
      await history.undoRollback('session', 'chat')
      for (const field of fields) assert.deepEqual(h.chat[field], future[field])
    } else {
      const generationBefore = structuredClone(h.chat)
      h.beforeGenerate(() => {
        assert.equal(h.chat.messages[2].text, '')
        assert.equal(h.chat.messages[2].regenerationDiscarded, true)
        assert.deepEqual(h.chat.timeline, generationBefore.timeline)
        for (const field of fields) assert.deepEqual(h.chat[field], future[field], field + ' generation')
      })
      if (action === 'failed-regenerate') {
        h.setGeneration('throw')
        await assert.rejects(history.regenerate('chat', '', 'session'), /fixture generation failed/)
        assert.deepEqual(h.chat.messages, generationBefore.messages.slice(0, -1))
        assert.deepEqual(h.chat.timeline, generationBefore.timeline)
        for (const field of fields) assert.deepEqual(h.chat[field], future[field])
      } else {
        await history.regenerate('chat', '', 'session')
        assertRestored()
      }
    }
  })
}

test('误回退后撤销恢复正文、变量和 checkpoint，并保留原生日志', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.chat._storageRevision = 9
  h.revisions.set(9, structuredClone(h.chat))
  const before = structuredClone(h.chat), originalEvents = structuredClone(h.session.events)
  const history = h.create()
  await history.rollback('session', 'chat')
  assert.equal(h.chat.messages.length, 1)
  await history.undoRollback('session', 'chat')
  assert.deepEqual(h.chat.messages, before.messages)
  assert.equal(h.chat.posture, before.posture)
  assert.equal(h.chat.timeline.checkpoints.length, before.timeline.checkpoints.length)
  assert.ok(h.chat.timeline.revision > before.timeline.revision)
  assert.deepEqual(h.session.events.slice(0, originalEvents.length), originalEvents)
  assert.deepEqual(h.session.surface.nodes.map(seq => h.session.events[seq].data.message?.content || h.session.events[seq].data.content),
    originalEvents.map(event => event.data.message?.content || event.data.content))
  await assert.rejects(history.undoRollback('session', 'chat'), /没有|失效/)
})

for (const mutation of ['empty-generation', 'timeline-revision']) test(`新操作使撤销恢复点失效：${mutation}`, async () => {
  const h = harness({ checkpoint: true, journal: true })
  const history = h.create()
  await history.rollback('session', 'chat')
  if (mutation === 'empty-generation') h.session.append('turn/start', { turn: 3 })
  else h.chat.timeline.revision += 1
  const before = structuredClone(h.chat), nodes = [...h.session.surface.nodes]
  await assert.rejects(history.undoRollback('session', 'chat'), /失效/)
  assert.deepEqual(h.chat, before)
  assert.deepEqual(h.session.surface.nodes, nodes)
})

// 结算、显示捕获、世界书同步只推进存档计数，不动剧情。撤销回退不该因此永久失效。
test('只有存档计数被后台推进时，撤销回退仍然可用', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const history = h.create()
  await history.rollback('session', 'chat')
  assert.equal(h.chat.messages.length, 1)
  h.chat._storageRevision += 1
  h.chat.settleStatus = 'done'

  await history.undoRollback('session', 'chat')

  assert.equal(h.chat.messages.length, 3, '撤销后正文回到回退前')
  assert.deepEqual(h.chat.messages.map(message => message.text), ['开场', '推门', '旧正文'])
})

test('撤销保存失败时恢复回退后的模型上下文，不覆盖正文', async () => {
  const h = harness({ checkpoint: true, journal: true })
  await h.create().rollback('session', 'chat')
  const before = structuredClone(h.chat)
  const update = h.options.chats.update
  h.options.chats.update = (...args) => {
    if (args[2].source === 'rollback.undo') throw new Error('撤销保存失败')
    return update(...args)
  }
  await assert.rejects(h.create().undoRollback('session', 'chat'), /撤销保存失败/)
  assert.deepEqual(h.chat, before)
  assert.equal(h.session.surface.nodes.length, 1)
  assert.deepEqual(h.session.events[h.session.surface.nodes[0]].data.message.content, [])
})

for (const reason of ['error', 'aborted']) test(`连续未清理的${reason}尾部仅清理失败轮，存储失败后可以重试`, async () => {
  const h = harness({ checkpoint: true })
  for (const turn of [3, 4]) {
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { role: 'user', content: [{ type: 'text', text: '失败输入' }] }, { surfaceOp: 'append' })
    h.session.append('assistant/message', { turn, step: 1, message: { role: 'assistant', source: { kind: 'model', provider: 'test', model: 'test' }, content: [{ type: 'text', text: '半截正文' }] } }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn, reason: { kind: reason } })
  }
  const before = structuredClone(h.chat)
  const update = h.options.chats.update
  h.options.chats.update = async () => { throw new Error('保存失败') }
  await assert.rejects(h.create().rollback('session', 'chat'), /保存失败/)
  assert.deepEqual(h.chat, before)
  h.options.chats.update = update
  const result = await h.create().rollback('session', 'chat')
  assert.deepEqual(result.clearedIncompleteTurns, [3, 4])
  assert.deepEqual(h.chat.messages, before.messages)
  assert.deepEqual(h.chat.timeline, before.timeline)
  await h.create().rollback('session', 'chat')
  assert.equal(h.chat.messages.length, 1)
})

for (const mutation of ['resume', 'turn/start', 'surface']) test(`撤销回退校验后台恢复后的真实变化：${mutation}`, async () => {
  const h = harness({ checkpoint: true, journal: true })
  const bg = harness().session
  const participant = { role: 'background', lifetime: 'chat', sessionId: 'bg', boundary: 0, status: 'current', branchId: h.chat.timeline.branchId }
  h.chat.timeline.checkpoints[0].participants = { background: participant }
  h.chat.timeline.participants.background = participant
  const worker = { session: bg, phase: { kind: 'idle' }, async whenIdle() {} }
  h.options.sessions = {
    get: id => id === 'bg' ? undefined : h.agent,
    resume: async () => {
      bg.append('session/end-seed', {})
      return { agent: worker, dispose: async () => {} }
    },
    flush: async () => {}
  }
  const before = structuredClone(h.chat.messages)
  const history = h.create()
  await history.rollback('session', 'chat')
  if (mutation === 'turn/start') bg.append('turn/start', { turn: 3 })
  if (mutation === 'surface') bg.append('session/end-seed', {}, { surfaceOp: 'append' })
  if (mutation === 'resume') {
    await history.undoRollback('session', 'chat')
    assert.deepEqual(h.chat.messages, before)
    assert.ok(bg.surface.nodes.some(seq => bg.events[seq].data.message?.content?.[0]?.text === '旧正文'))
  } else {
    const rolledBack = structuredClone(h.chat.messages)
    await assert.rejects(history.undoRollback('session', 'chat'), /后台上下文已有变化/)
    assert.deepEqual(h.chat.messages, rolledBack)
  }
})

for (const saveFails of [false, true]) test(`撤销回退逐个释放会话并保留存档结果：saveFails=${saveFails}`, async t => {
  const h = harness({ checkpoint: true, journal: true })
  const background = harness().session
  background.id = 'bg'
  const worker = { session: background, phase: { kind: 'idle' }, async whenIdle() {} }
  const participant = { role: 'background', lifetime: 'chat', sessionId: 'bg', boundary: 0, status: 'current', branchId: h.chat.timeline.branchId }
  h.chat.timeline.checkpoints[0].participants = { background: participant }
  h.chat.timeline.participants.background = participant
  const live = new Map([['session', h.agent], ['bg', worker]])
  const released = []
  const teardownError = new Error('foreground close reported a failure')
  const writeError = new Error('undo save failed')
  const warnings = t.mock.method(console, 'warn', () => {})
  const host = { sessions: { get: id => live.get(id)?.session }, agents: {
    get: id => live.get(id),
    async resume({ resumeSessionId }) {
      const agent = resumeSessionId === 'bg' ? worker : h.agent
      live.set(resumeSessionId, agent)
      return { agent, async dispose() {
        live.delete(resumeSessionId)
        released.push(resumeSessionId)
        if (resumeSessionId === 'session') throw teardownError
      } }
    }
  } }
  h.options.sessions = {
    get: host.agents.get, getSession: host.sessions.get,
    acquire: (id, options) => acquireHostSession(host, id, options), flush: async () => {}
  }
  const update = h.options.chats.update
  h.options.chats.update = async (id, apply, metadata) => {
    if (saveFails && metadata?.source === 'rollback.undo') throw writeError
    return update(id, apply, metadata)
  }
  const history = h.create()
  await history.rollback('session', 'chat', 2)
  assert.equal(h.chat.rollbackUndo.background.length, 1)
  live.clear()

  if (saveFails) await assert.rejects(history.undoRollback('session', 'chat'), error => error === writeError)
  else assert.equal((await history.undoRollback('session', 'chat')).undoneRollback.turn, 2)
  assert.equal(h.chat.messages.length, saveFails ? 1 : 3)
  assert.deepEqual(released, ['session', 'bg'])
  assert.equal(live.size, 0)
  assert.ok(warnings.mock.calls.some(({ arguments: args }) => args.includes(teardownError.message)))
})

for (const legacy of [false, true]) test('中断重生成后重建模块仍不恢复旧正文：legacy=' + legacy, async () => {
  const h = harness({ checkpoint: true, journal: true })
  const before = structuredClone(h.chat)
  let entered
  const started = new Promise(resolve => { entered = resolve })
  h.beforeGenerate(async () => { entered(); await new Promise(() => {}) })
  void h.create().regenerate('chat', '', 'session')
  await started
  assert.equal(h.chat.regenInProgress, true)
  assert.equal(h.chat.messages[2].text, '', '中断前旧正文已经撤下')
  assert.equal(h.chat.messages[2].regenerationDiscarded, true)
  assert.deepEqual(h.chat.timeline, before.timeline, '中断前没有预回滚 checkpoint')
  assert.equal(h.chat.posture, before.posture)
  if (legacy) delete h.chat.regenRecovery
  h.session.append('user/message', { turn: 3, content: [{ type: 'text', text: '推门' }], source: { kind: 'plugin', plugin: 'dsh-tavern-regen' } }, { surfaceOp: 'append' })
  h.session.append('assistant/message', { turn: 3, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '未完成正文' }] } }, { surfaceOp: 'append' })
  h.session.append('turn/end', { turn: 3, reason: { kind: 'interrupted' } })
  const restarted = h.create()
  await restarted.recover('chat')
  assert.deepEqual(h.chat.messages, before.messages.slice(0, -1))
  assert.equal(h.chat.failedRegenerationTarget.assistant.text, '旧正文')
  assert.equal(h.chat.posture, before.posture)
  assert.ok(!h.chat.regenInProgress)
  assert.equal(h.chat.regenRecovery, undefined)
  assert.deepEqual(h.chat.suppressedDshTurns, [3])
  assert.ok(h.session.surface.nodes.includes(1))
  assert.ok(!h.session.surface.nodes.includes(2))
  const recovered = structuredClone(h.chat)
  await restarted.recover('chat')
  assert.deepEqual(h.chat, recovered)
  h.beforeGenerate(() => {})
  const result = await restarted.regenerate('chat', '', 'session')
  assert.match(result.messages.at(-1).text, /新正文/)
})

async function interruptedRegeneration() {
  const h = harness({ checkpoint: true, journal: true })
  let entered
  const started = new Promise(resolve => { entered = resolve })
  h.beforeGenerate(async () => { entered(); await new Promise(() => {}) })
  const live = h.create()
  void live.regenerate('chat', '', 'session')
  await started
  return { h, live }
}

test('恢复不打断当前进程中的重生成或宿主仍在运行的回合', async () => {
  const { h, live } = await interruptedRegeneration()
  const before = structuredClone(h.chat)
  await live.recover('chat')
  await assert.rejects(live.regenerate('chat', '', 'session'), /正在重新生成/)
  assert.deepEqual(h.chat, before)
  h.agent.phase.kind = 'running'
  await h.create().recover('chat')
  assert.deepEqual(h.chat, before)
})

test('候选恢复不需要历史回滚点，只清原生尝试与标记', async () => {
  const { h } = await interruptedRegeneration()
  const before = structuredClone(h.chat)
  h.options.chats.readRevision = async () => undefined
  await h.create().recover('chat')
  assert.deepEqual(h.chat.messages, before.messages.slice(0, -1))
  assert.deepEqual(h.chat.timeline, before.timeline)
  assert.ok(!h.chat.regenInProgress && !h.chat.regenRecovery)
  assert.equal(h.chat.nativeSync, undefined)
})

test('另一进程留下的重生成标志清理后没有旧正文可供回退', async () => {
  const { h } = await interruptedRegeneration()
  const original = structuredClone(h.revisions.get(h.chat.regenRecovery.beforeRevision).messages)
  await assert.rejects(h.create().rollback('session', 'chat'), /当前没有可回退的已提交轮次/)
  assert.ok(!h.chat.regenInProgress)
  assert.deepEqual(h.chat.messages, original.slice(0, -1))
})

test('rollback shares and retains the cold writer while recovering an interrupted regeneration', async () => {
  const { h } = await interruptedRegeneration()
  const opening = Promise.withResolvers(), publish = Promise.withResolvers(), recovering = Promise.withResolvers()
  let loaded = false, writer = false, resumes = 0, flushes = 0
  const host = { sessions: { get: () => loaded ? h.session : undefined }, agents: {
    get: () => loaded ? h.agent : undefined,
    async resume() {
      assert.equal(writer, false)
      writer = true
      resumes++
      opening.resolve()
      await publish.promise
      loaded = true
      return { agent: h.agent, async dispose() { loaded = false; writer = false } }
    }
  } }
  const reader = withHostSession(host, 'session', () => {})
  await opening.promise
  h.options.sessions = {
    get: host.agents.get,
    getSession: host.sessions.get,
    acquire(id, options) {
      const handle = acquireHostSession(host, id, options)
      recovering.resolve()
      return handle
    },
    resume() { assert.fail('recovery must use the shared acquisition') },
    async flush() {
      await reader
      assert.equal(writer, true)
      flushes++
    }
  }
  const rollback = assert.rejects(h.create().rollback('session', 'chat'), /当前没有可回退的已提交轮次/)
  try {
    await Promise.race([recovering.promise, rollback])
    publish.resolve()
    await rollback
    assert.ok(!h.chat.regenInProgress)
    assert.equal(flushes, 1)
  } finally {
    publish.resolve()
    await reader
  }
  assert.equal(writer, false)
  assert.equal(resumes, 2, 'one shared resume for recovery and one after recovery releases it for rollback')
})

test('rollback cannot cancel and consume an active regeneration',async()=>{
 const {h,live}=await interruptedRegeneration()
 const before=structuredClone(h.chat)
 await assert.rejects(live.rollback('session','chat'),/重新生成/)
 assert.deepEqual(h.chat,before)
})

test('rescued history still refuses rollback without modifying old text', async()=>{
 const h=harness()
 h.chat.importHistory={operationId:'rescue-1234',rescue:{sourceChatId:'broken'}}
 h.chat.messages.at(-1).importSource={operationId:'rescue-1234'}
 const before=structuredClone(h.chat)
 await assert.rejects(h.create().rollback('session','chat'),/救援/)
 assert.deepEqual(h.chat,before)
})

test('舞台打断：正文已提交时不回退该轮', async () => {
  const h = harness({ checkpoint: true })
  const before = structuredClone(h.chat)
  const result = await h.create().interrupt('session', 'chat')
  assert.equal(result.withdrawn, false)
  assert.deepEqual(h.chat.messages, before.messages)
  assert.deepEqual(h.chat.timeline, before.timeline)
  assert.equal(h.chat.rollbackUndo, undefined)
})

test('已有楼层重生成在生成开始即把最新决策裁定写入占位楼层与恢复快照', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const staleOutcome = { mode: 'balanced', judgeMode: 'roleplay', rulingTier: 'strip_delusion', leverageScore: 0.2, clampedCount: 2, clampedKeys: [], evaluatedAt: 100 }
  const freshOutcome = { mode: 'balanced', judgeMode: 'author', rulingTier: 'full_accept', leverageScore: 1.4, clampedCount: 0, clampedKeys: [], evaluatedAt: 200 }
  await h.options.chats.update('chat', current => {
    current.messages[2].narrativeDamper = [staleOutcome]
    return current
  }, { source: 'test.seed-stale-damper' })

  const basePrepare = h.options.prepareRegenerationFrame
  h.options.prepareRegenerationFrame = async input => {
    const built = await basePrepare(input)
    built.frame.source.narrativeDamperOutcome = freshOutcome
    return built
  }

  let livePlaceholderDamper = null
  let liveDiscardedPlaceholderDamper = null
  h.beforeGenerate(async () => {
    const liveChat = await h.options.chats.read('chat')
    assert.equal(liveChat.regenInProgress, true)
    assert.equal(liveChat.messages[2].placeholder, true)
    livePlaceholderDamper = liveChat.messages[2].narrativeDamper
    liveDiscardedPlaceholderDamper = liveChat.regenRecovery?.discarded?.placeholder?.narrativeDamper
  })

  await h.create().regenerate('chat', '', 'session')
  assert.deepEqual(livePlaceholderDamper, [freshOutcome])
  assert.deepEqual(liveDiscardedPlaceholderDamper, [freshOutcome])
})



test('rollback and undo retain the shared writer while a cold-session reader is in flight', async () => {
  const h = harness({ checkpoint: true, journal: true })
  let loaded = false, writer = false, resumes = 0, disposed = 0
  let publish, finish
  const publishing = new Promise(resolve => { publish = resolve })
  const finishing = new Promise(resolve => { finish = resolve })
  const host = { sessions: { get: () => loaded ? h.session : undefined }, agents: {
    get: () => loaded ? h.agent : undefined,
    async resume() {
      if (writer) throw new Error('session "session" is already owned by an active write handle')
      writer = true; resumes++
      await publishing
      loaded = true
      return { agent: h.agent, async dispose() { loaded = false; writer = false; disposed++ } }
    }
  } }
  h.options.sessions.get = host.agents.get
  h.options.sessions.getSession = host.sessions.get
  h.options.sessions.acquire = id => acquireHostSession(host, id)
  h.options.sessions.resume = () => assert.fail('rollback must use the shared acquisition')
  const reader = withHostSession(host, 'session', () => finishing)
  const history = h.create()
  const rollback = history.rollback('session', 'chat', 2)
  publish()
  try {
    await rollback
    assert.equal(h.chat.messages.length, 1)
    assert.equal(disposed, 0)
    await history.undoRollback('session', 'chat')
    assert.equal(h.chat.messages.length, 3)
    assert.equal(disposed, 0)
    assert.equal(resumes, 1)
  } finally { finish(); await reader }
  assert.equal(disposed, 1)
})

function regenerationHandlers(h, { currentKey, provider, onTimelineChanged }) {
  let handlers
  const api = createTavernPluginApi({
    ctx: { fiber: { name: 'probe' } },
    runningUserPlugins: new Map([['probe', { runtimeName: 'probe', origin: 'global' }]]),
    resolveGame: async sessionId => ({ sessionId, chatId: 'chat' }),
    readTurnState: async sessionId => ({ sessionId, turn: 2, key: computeSceneTarget(h.chat, 2).key }),
    currentKey,
    regenerateLatest: async (sessionId, guidance, target) => {
      const { view } = await handlers.regenBody({ sessionId, guidance, [PLUGIN_REGENERATION_TARGET]: target })
      return view.aborted ? view : view.pluginRegeneration
    }
  })
  api.service.onTimelineChanged(onTimelineChanged)
  const notifyPluginTimeline = (sessionId, kind, { turn } = {}) => api.timelineChanged(sessionId, { kind, turn })
  h.options.notifyRegeneration = (sessionId, target) => notifyPluginTimeline(sessionId, 'regenerate', target)
  h.options.readRegenerationMaterials = async ({ turn }) => ({ target: { turn } })
  const history = h.create()
  handlers = createPlayHandlers({
    str: String, ctx: { emit() {} }, autoChoices: { cancel() {} },
    requestPerformance: { stage: (_name, run) => run() }, reconcileStory: async () => {},
    polishPrereview: { cancel() {}, start: async () => {} },
    notifyPluginTimeline,
    regenBody: async (chatId, guidance, sessionId, options) => {
      if (!provider) return history.regenerate(chatId, guidance, sessionId, options)
      const { turn, textVersion } = await history.regenerateWithProvider({
        sessionId, guidance, expectedReply: options.expectedReply, generate: async () => '插件新正文'
      })
      return { pluginRegeneration: { turn, textVersion } }
    }
  })
  return { handlers, plugin: api.service }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

for (const route of ['page', 'plugin', 'provider']) test(`regenBody notifies once before replacement settlement, route=${route}`, { timeout: 3000 }, async t => {
  const h = harness({ checkpoint: true, journal: true })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settlementStarted = Promise.withResolvers(), finishSettlement = Promise.withResolvers()
  const readingVersion = Promise.withResolvers(), releaseVersion = Promise.withResolvers()
  const oldTask = new AbortController(), newTask = new AbortController()
  let activeTask = oldTask
  const order = []
  const events = []
  const oldKey = computeSceneTarget(h.chat, 2).key
  h.options.queueSettlement = async () => {
    order.push('settlement')
    activeTask = newTask
    settlementStarted.resolve()
    await finishSettlement.promise
  }
  const { handlers, plugin } = regenerationHandlers(h, {
    provider: route === 'provider',
    currentKey: async (_sessionId, turn) => {
      readingVersion.resolve()
      await releaseVersion.promise
      return computeSceneTarget(h.chat, turn).key
    },
    onTimelineChanged: event => {
      order.push('regenerate')
      events.push({ event, body: h.chat.messages.at(-1).text })
      activeTask.abort()
      return settlementStarted.promise
    }
  })
  const pending = route === 'page' ? handlers.regenBody({ sessionId: 'session' })
    : plugin.regenerateTurn({ gameId: 'session', turn: 2, textVersion: oldKey })
  try {
    await Promise.race([readingVersion.promise, settlementStarted.promise, pending])
    await tick()
    releaseVersion.resolve()
    await Promise.race([settlementStarted.promise, pending])
    if (route === 'provider') finishSettlement.resolve()
    else t.mock.timers.tick(8000)
    const result = await pending
    await tick()
    const newKey = computeSceneTarget(h.chat, 2).key
    const body = route === 'provider' ? '插件新正文' : '新正文3'
    assert.notEqual(newKey, oldKey)
    assert.deepEqual({
      order, events, oldAborted: oldTask.signal.aborted, newAborted: newTask.signal.aborted
    }, {
      order: ['regenerate', 'settlement'],
      events: [{ event: { gameId: 'session', kind: 'regenerate', turn: 2, textVersion: newKey }, body }],
      oldAborted: true, newAborted: false
    })
    if (route !== 'page') assert.deepEqual(result, { turn: 2, textVersion: newKey })
  } finally {
    releaseVersion.resolve()
    finishSettlement.resolve()
  }
})

for (const outcome of ['failed', 'aborted', 'no background work', 'settlement failed']) test(`regenBody notification follows the committed body, outcome=${outcome}`, async t => {
  const h = harness({ checkpoint: true, journal: true })
  const original = structuredClone(h.chat.messages)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const effects = []
  h.options.queueSettlement = async () => {
    effects.push('settlement checked')
    if (outcome === 'settlement failed') throw new Error('fixture settlement failed')
  }
  if (outcome === 'failed') h.setGeneration('throw')
  if (outcome === 'aborted') {
    h.setGeneration('missing')
    h.beforeGenerate(() => h.session.append('turn/end', { turn: 3, reason: { kind: 'aborted' } }))
  }
  const { handlers } = regenerationHandlers(h, {
    currentKey: async (_sessionId, turn) => computeSceneTarget(h.chat, turn).key,
    onTimelineChanged: () => effects.push(h.chat.messages.at(-1).text)
  })
  const pending = handlers.regenBody({ sessionId: 'session' })
  if (outcome === 'failed') await assert.rejects(pending, /fixture generation failed/)
  else assert.equal((await pending).view.aborted, outcome === 'aborted' ? true : undefined)
  await tick()
  if (outcome === 'failed' || outcome === 'aborted') {
    assert.deepEqual(h.chat.messages, original.slice(0, -1))
    assert.equal(h.chat.failedRegenerationTarget.assistant.text, '旧正文')
    assert.deepEqual(effects, [])
  } else {
    assert.equal(h.chat.messages.at(-1).text, '新正文3')
    assert.deepEqual(effects, ['新正文3', 'settlement checked'])
    if (outcome === 'settlement failed') {
      assert.equal(h.chat.settleStatus, 'failed')
      assert.equal(h.chat.settleError, 'fixture settlement failed')
    }
  }
})

test('插件目标在重生成事务内复查，已编辑正文不被撤下', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const expectedReply = { turn: 2, textVersion: computeSceneTarget(h.chat, 2).key }
  const update = h.options.chats.update
  h.options.chats.update = (id, change, metadata) => {
    if (metadata.source === 'foreground.regen-begin') {
      Object.assign(h.chat.messages.at(-1), { text: '并发编辑', sourceText: '并发编辑', swipes: ['并发编辑'] })
    }
    return update(id, change, metadata)
  }
  await assert.rejects(h.create().regenerate('chat', '', 'session', { expectedReply }), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
  assert.equal(h.chat.messages.at(-1).text, '并发编辑')
  assert.ok(!h.calls.includes('followup'))
})

test('插件重生成返回本次提交的版本，结算期间的编辑不改变回执', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const expectedReply = { turn: 2, textVersion: computeSceneTarget(h.chat, 2).key }
  let committedVersion
  h.options.replyCommitted = () => { committedVersion = computeSceneTarget(h.chat, 2).key }
  h.options.queueSettlement = async () => {
    Object.assign(h.chat.messages.at(-1), { text: '后来编辑', sourceText: '后来编辑', swipes: ['后来编辑'] })
  }
  const view = await h.create().regenerate('chat', '更简短', 'session', { expectedReply })
  assert.notEqual(computeSceneTarget(h.chat, 2).key, committedVersion)
  assert.deepEqual(view.pluginRegeneration, { turn: 2, textVersion: committedVersion })
})

test('插件重生成中途停止会报告取消，仍保留已生成的片段', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const expectedReply = { turn: 2, textVersion: computeSceneTarget(h.chat, 2).key }
  h.setGeneration('missing')
  h.beforeGenerate(() => {
    const turn = h.agent.phase.lastTurn + 1
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('assistant/attempt', { turn, stream: [{ type: 'text-chunks', index: 0, texts: ['已写片段'] }] })
    h.session.append('turn/end', { turn, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  })
  const view = await h.create().regenerate('chat', '', 'session', { expectedReply })
  assert.deepEqual(view.pluginRegeneration, { aborted: true })
  assert.equal(h.chat.messages.at(-1).text, '已写片段')
  assert.equal(h.chat.messages.at(-1).incomplete, true)
})

test('末尾残留 placeholder 玩家气泡时，重新生成正文以该气泡为失败尾构建请求并清除其 placeholder 标记', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const expectedReply = { turn: 2, textVersion: computeSceneTarget(h.chat, 2).key }
  h.chat.messages.push(
    { role: 'user', text: '第一条未回复输入', sourceText: '第一条未回复输入', native: true, source: { kind: 'user', rpcId: 'rpc-tail-1' } },
    { role: 'user', text: '第二条未进入原生轮的输入', sourceText: '第二条未进入原生轮的输入', native: true, placeholder: true, source: { kind: 'user', rpcId: 'rpc-tail-2' } }
  )
  assert.equal(unansweredTailIndex(h.chat), h.chat.messages.length - 1)
  await assert.rejects(
    h.create().regenerate('chat', '', 'session', { expectedReply }),
    { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' }
  )
  await h.create().regenerate('chat', '', 'session')
  const sentText = (h.agent.input?.content || []).map(part => part?.text || '').join('')
  assert.match(sentText, /第二条未进入原生轮的输入/, '重生成请求必须携带第二个气泡的输入内容')
  assert.equal(h.chat.messages.at(-1).role, 'assistant')
  assert.equal(h.chat.messages.at(-2).text, '第二条未进入原生轮的输入')
  assert.equal(h.chat.messages.at(-2).placeholder, undefined, '补写正文提交后应清除该用户气泡的 placeholder 标记')
})

test('无历史 checkpoint 的分支会话连续多次重新生成不会写入悬空 beforeRevision=0，且后续仍可回退', async () => {
  const h = harness({ checkpoint: false, journal: true })
  h.chat.timeline = { schemaVersion: 1, branchId: 'branch-fork', revision: 0, checkpoints: [], participants: {}, operations: {}, updatedAt: 1 }
  h.options.chats.readRevision = async (_id, revision) => {
    h.calls.push('readRevision:' + revision)
    if (!(revision > 0)) throw Object.assign(new Error('Invalid native Chat revision'), { code: 'DSH_TAVERN_REVISION_NOT_FOUND' })
    return h.revisions.get(revision)
  }
  const first = await h.create().regenerate('chat', '', 'session')
  assert.equal(first.messages[2].text, '新正文3')
  assert.ok(h.chat.timeline.checkpoints.at(-1)?.before, '首次无基线重生成应写入内联 before 快照')
  const second = await h.create().regenerate('chat', '', 'session')
  assert.equal(second.messages[2].text, '新正文4')
  assert.ok(h.chat.timeline.checkpoints.at(-1)?.before, '第二次重生成应继续保留内联 before 快照')
  const third = await h.create().regenerate('chat', '', 'session')
  assert.equal(third.messages[2].text, '新正文5')
  assert.equal(h.calls.some(call => call === 'readRevision:0'), false, '不应再去读取不存在的 revision 0')
  const rolled = await h.create().rollback('session', 'chat')
  assert.deepEqual(rolled.messages.map(m => m.text), ['开场'])
})

test('存量坏存档（checkpoint beforeRevision=0 且无内联 before）重新生成可降级自愈，且保留变量与元数据', async () => {
  const h = harness({ checkpoint: false, journal: true })
  h.chat._storageRevision = 21
  h.chat.variables = { hp: 8 }
  h.chat.macroState = { userName: '小王' }
  h.chat.tavernHelperScriptVariables = { script: { flag: true } }
  h.chat.timeline = {
    schemaVersion: 1,
    branchId: 'branch-poisoned',
    revision: 2,
    checkpoints: [{ id: 'checkpoint-bad', operationId: 'op-bad', turn: 2, userText: '推门', beforeRevision: 0, afterRevision: 21, participants: {}, committedAt: 1 }],
    participants: {},
    operations: {},
    updatedAt: 1
  }
  h.options.chats.readRevision = async (_id, revision) => {
    h.calls.push('readRevision:' + revision)
    throw Object.assign(new Error('Native Chat revision not found: ' + revision), { code: 'DSH_TAVERN_REVISION_NOT_FOUND' })
  }
  const first = await h.create().regenerate('chat', '', 'session')
  assert.equal(first.messages[2].text, '新正文3')
  assert.deepEqual(h.chat.variables, { hp: 8 })
  assert.deepEqual(h.chat.macroState, { userName: '小王' })
  assert.deepEqual(h.chat.tavernHelperScriptVariables, { script: { flag: true } })
  const healedCheckpoint = h.chat.timeline.checkpoints.at(-1)
  assert.ok(healedCheckpoint?.before, '降级重生成提交后应补齐内联 before 快照以自愈存档')
  assert.deepEqual(healedCheckpoint.before.messages.map(m => m.text), ['开场'])
  const callsBeforeSecond = h.calls.length
  const second = await h.create().regenerate('chat', '', 'session')
  assert.equal(second.messages[2].text, '新正文4')
  assert.equal(h.calls.slice(callsBeforeSecond).some(call => call.startsWith('readRevision:')), false, '自愈后的再次重生成不再尝试读取缺失 revision')
})

test('读取 checkpoint 历史版本遇到存储损坏等非缺失错误时拒绝降级并原样抛出', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.options.chats.readRevision = async () => {
    throw Object.assign(new Error('Native Chat revision mismatch'), { code: 'CHAT_STORAGE_DAMAGED' })
  }
  await assert.rejects(
    h.create().regenerate('chat', '', 'session'),
    { code: 'CHAT_STORAGE_DAMAGED' }
  )
})

test('重生成沿用已确认行动与付款前变量，回退删除该行动', async () => {
  const h = harness({ checkpoint: true, journal: true })
  h.chat.mvu = { enabled: true, owner: 'official' }
  const action = { owner: 'shop', name: 'buy', requestId: 'receipt', data: { price: 3 }, prompt: '已付三元' }
  Object.assign(h.chat.messages[1], { playerActionId: 'receipt', variables: [{ stat_data: { balance: 10 } }] })
  Object.assign(h.chat.messages[2], { playerAction: action, variables: [{ stat_data: { balance: 7 } }] })
  const prepare = h.options.prepareRegenerationFrame
  h.options.prepareRegenerationFrame = input => {
    assert.deepEqual(input.replayAction, action)
    return prepare(input)
  }
  const result = await h.create().regenerate('chat', '', 'session')
  assert.equal(result.messages.length, 3)
  assert.deepEqual(result.messages.at(-1).playerAction, action)
  const latestReply = result.messages.at(-1)
  assert.equal(latestReply.swipeId, 1)
  assert.equal(latestReply.variables[latestReply.swipeId].stat_data.balance, 10)
  const rolled = await h.create().rollback('session', 'chat')
  assert.equal(rolled.messages.some(row => row.playerAction || row.playerActionId), false)
  await h.create().undoRollback("session", "chat")
  assert.deepEqual(h.chat.messages.at(-1).playerAction, action)
})

test('采用新的重生成时绑定新的工具结果，切回旧 swipe 恢复旧结果', async () => {
  const h = harness({ checkpoint: true, journal: true })
  const original = { id: 'original', owner: 'card', tool: 'battle', data: { hp: 35 }, branchId: h.chat.timeline.branchId }
  h.chat.messages.at(-1).toolSettlementResults = [original]
  h.options.collectPluginResults = (_session, turn, identity) => {
    assert.equal(turn, 3)
    assert.match(identity.requestId, /^regeneration:/)
    assert.ok(Number.isSafeInteger(identity.replySeq))
    const { branchId, ...result } = original
    return [{ ...result, id: 'regenerated', data: { hp: 42 }, scope: { branchId, chatId: 'chat' } }]
  }
  const saved = await h.create().regenerate('chat', '', 'session')
  assert.deepEqual(saved.messages.at(-1).toolSettlementResults, [{ ...original, id: 'regenerated', data: { hp: 42 } }])
  assert.deepEqual(saved.messages.at(-1).replyVersions[0].toolSettlementResults, [original])
  await h.create().switchReplyVersion('session', { chatId: 'chat', turn: 2, swipeId: 0 })
  assert.deepEqual(h.chat.messages.at(-1).toolSettlementResults, [original])
  h.options.collectPluginResults = () => []
  await h.create().regenerate('chat', '', 'session')
  assert.equal(h.chat.messages.at(-1).toolSettlementResults, undefined)
})
