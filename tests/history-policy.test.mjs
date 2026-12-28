import test from 'node:test'
import assert from 'node:assert/strict'
import { selectRecentHistoryRounds } from '../tavern-plugin/lib/domain/history-window.js'
import { createPluginHistoryPolicies } from '../tavern-plugin/lib/domain/plugin-history-policy.js'
import { createForegroundOrchestrationStrategies, createNativePlayOrchestrationStrategy } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { projectChatHistoryMessages, projectFallbackHistoryPolicy } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { collectUncompactedStoryRounds } from '../tavern-plugin/lib/domain/chat-compaction.js'
import { STORY_SUMMARY_NOTE } from '../tavern-plugin/lib/domain/story-compaction.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'

function rows() {
  return [
    { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场白' },
    { role: 'user', turn: 2, messageUid: 'u2', text: '玩家二' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '正文二',
      worldbookEntries: [{ ref: 'wb:2', text: '二轮资料' }],
      foregroundToolResults: [{ tool: 'query_lorebook', query: '二', text: '二轮工具结果' }] },
    { role: 'user', turn: 3, messageUid: 'u3', text: '玩家三' },
    { role: 'assistant', turn: 3, messageUid: 'a3', text: '正文三',
      worldbookEntries: [{ ref: 'wb:3', text: '三轮资料' }] },
    { role: 'user', turn: 4, messageUid: 'u4', text: '玩家四' },
    { role: 'assistant', turn: 4, messageUid: 'a4', text: '正文四' },
    { role: 'user', turn: 5, messageUid: 'u5', text: '当前占位输入', placeholder: true },
    { role: 'assistant', turn: 5, messageUid: 'a5', text: '', placeholder: true },
  ]
}

function textsOf(messages) {
  return messages.map(message => (message.content || []).map(block => block.text || '').join('\n'))
}

function legacySession(events) {
  const list = events.map((event, seq) => ({ seq, ...event }))
  const nodes = []
  for (const event of list) {
    if (event.surfaceOp === 'append') nodes.push(event.seq)
    else if (event.surfaceOp?.op === 'replace') nodes.splice(nodes.indexOf(event.surfaceOp.startSeq), nodes.indexOf(event.surfaceOp.endSeq) - nodes.indexOf(event.surfaceOp.startSeq) + 1, event.seq)
  }
  return { id: 'session-legacy-window', events: list, surface: { nodes }, eventAt: seq => list.find(event => event.seq === Number(seq)) || null }
}

function compactedChat() {
  return {
    id: 'chat-history-policy', mode: 'story',
    messages: rows().filter(row => !row.placeholder),
    compaction: {
      version: 1, throughMessageUid: 'a2', throughTurn: 2,
      volumes: [{ id: 'v1', kind: 'volume', text: '【旧摘要】\n摘要卷二', throughTurn: 2 }],
    },
  }
}

test('历史窗口按完整轮次保留：开场白成轮、未配对输入忽略、0 不带往轮原文', () => {
  const entries = [
    { role: 'assistant', text: '开场白' },
    { role: 'user', text: '玩家一' },
    { role: 'assistant', text: '正文一' },
    { role: 'user', text: '玩家二' },
    { role: 'assistant', text: '正文二' },
    { role: 'user', text: '未完成玩家输入' },
  ]
  assert.deepEqual(selectRecentHistoryRounds(entries, 2).map(e => e.text), ['玩家一', '正文一', '玩家二', '正文二'])
  assert.deepEqual(selectRecentHistoryRounds(entries, 1).map(e => e.text), ['玩家二', '正文二'])
  assert.deepEqual(selectRecentHistoryRounds(entries, 0), [])
  assert.equal(selectRecentHistoryRounds(entries, null), entries)
  assert.equal(selectRecentHistoryRounds(entries, undefined), entries)
  assert.equal(selectRecentHistoryRounds(entries, Infinity), entries)
  assert.deepEqual(selectRecentHistoryRounds([{ role: 'assistant', text: '开场白' }], 1).map(e => e.text), ['开场白'])
  assert.deepEqual(selectRecentHistoryRounds([{ role: 'assistant', text: '开场白' }], 0), [])
})

test('历史窗口与宿主压缩的轮次口径一致：辅助脚本消息、空正文和连续正文不误占或另起一轮', () => {
  const withHelper = [
    { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场白' },
    { role: 'user', turn: 2, messageUid: 'u2', text: '玩家二' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '正文二' },
    { role: 'user', turn: 3, messageUid: 'u3', text: '玩家三' },
    { role: 'assistant', turn: 3, messageUid: 'a3', text: '正文三' },
    { role: 'tavern-helper', tavernRole: 'assistant', turn: 3, messageUid: 'h3', text: '辅助脚本消息' },
    { role: 'assistant', turn: 3, messageUid: 'a3b', text: '<initvar>{"x":1}</initvar>' },
  ]
  const helperChat = { id: 'chat-rounds-helper', mode: 'story', messages: withHelper }
  assert.deepEqual(collectUncompactedStoryRounds(helperChat, 0).map(round => round.entries.map(entry => entry.row.messageUid)),
    [['g0'], ['u2', 'a2'], ['u3', 'a3', 'h3']])
  const lastRound = textsOf(projectChatHistoryMessages({ chat: helperChat, historyPolicy: { rounds: 1, includeSummary: true } }))
  assert.equal(lastRound.some(text => text.includes('玩家三')), true)
  assert.equal(lastRound.some(text => text.includes('正文三')), true)
  assert.equal(lastRound.some(text => text.includes('辅助脚本消息')), true)
  assert.equal(lastRound.some(text => text.includes('玩家二') || text.includes('正文二') || text.includes('开场白')), false)
  const lastTwo = textsOf(projectChatHistoryMessages({ chat: helperChat, historyPolicy: { rounds: 2, includeSummary: true } }))
  const lastTwoText = lastTwo.join('\n')
  assert.equal(lastTwoText.includes('玩家二') && lastTwoText.includes('正文二'), true)
  assert.equal(lastTwoText.includes('开场白'), false)

  const consecutive = [
    { role: 'user', turn: 1, messageUid: 'u1', text: '玩家一' },
    { role: 'assistant', turn: 1, messageUid: 'a1', text: '正文一' },
    { role: 'assistant', turn: 1, messageUid: 'a1b', text: '补充正文' },
    { role: 'user', turn: 2, messageUid: 'u2', text: '玩家二' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '正文二' },
  ]
  const consecutiveChat = { id: 'chat-rounds-consecutive', mode: 'story', messages: consecutive }
  assert.deepEqual(collectUncompactedStoryRounds(consecutiveChat, 0).map(round => round.entries.map(entry => entry.row.messageUid)),
    [['u1', 'a1', 'a1b'], ['u2', 'a2']])
  const newest = textsOf(projectChatHistoryMessages({ chat: consecutiveChat, historyPolicy: { rounds: 1, includeSummary: true } }))
  assert.equal(newest.some(text => text.includes('正文二')), true)
  assert.equal(newest.some(text => text.includes('玩家一') || text.includes('正文一') || text.includes('补充正文')), false)
  const both = textsOf(projectChatHistoryMessages({ chat: consecutiveChat, historyPolicy: { rounds: 2, includeSummary: true } }))
  const bothText = both.join('\n')
  assert.equal(bothText.includes('玩家一') && bothText.includes('正文一') && bothText.includes('补充正文'), true)
  assert.equal(bothText.includes('正文二'), true)
})

test('历史窗口：附件用户行计入轮次，连续玩家输入同轮，空正文助手行不占轮', () => {
  const messages = [
    { role: 'user', turn: 1, messageUid: 'u1', text: '玩家一' },
    { role: 'assistant', turn: 1, messageUid: 'a1', text: '正文一' },
    { role: 'user', turn: 2, messageUid: 'u2a', text: '玩家二甲' },
    { role: 'user', turn: 2, messageUid: 'u2b', text: '玩家二乙' },
    { role: 'assistant', turn: 2, messageUid: 'a2empty', text: '<initvar>{"x":1}</initvar>' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '正文二' },
    { role: 'user', turn: 3, messageUid: 'u3', text: '', inputAttachments: [{ type: 'file', name: 'note.txt' }] },
    { role: 'assistant', turn: 3, messageUid: 'a3', text: '正文三' },
    { role: 'user', turn: 4, messageUid: 'u4', text: '   ' },
    { role: 'assistant', turn: 4, messageUid: 'a4', text: '   ' },
  ]
  const chat = { id: 'chat-rounds-attach', mode: 'story', messages }
  assert.deepEqual(collectUncompactedStoryRounds(chat, 0).map(round => round.entries.map(entry => entry.row.messageUid)),
    [['u1', 'a1'], ['u2a', 'u2b', 'a2'], ['u3', 'a3']])
  const oneMessages = projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1, includeSummary: true } })
  const one = textsOf(oneMessages)
  assert.equal(one.some(text => text.includes('正文三')), true)
  assert.equal(one.some(text => text.includes('玩家二甲') || text.includes('正文二') || text.includes('正文一')), false)
  assert.equal(oneMessages.some(message => message.role === 'user' && message.content.some(block => block.type === 'file' && block.name === 'note.txt')), true)
  const two = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 2, includeSummary: true } })).join('\n')
  assert.equal(two.includes('玩家二甲') && two.includes('玩家二乙') && two.includes('正文二'), true)
  assert.equal(two.includes('正文一'), false)
})

test('历史窗口：旧会话压缩检查点隐藏摘要卷时仍按截断点计算轮次，不把已压缩旧轮放回原文', () => {
  const chat = {
    id: 'chat-legacy-window', mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场' },
      { role: 'user', turn: 2, messageUid: 'u2', text: '第2轮输入' },
      { role: 'assistant', turn: 2, messageUid: 'a2', text: '第2轮正文' },
      { role: 'user', turn: 3, messageUid: 'u3', text: '第3轮输入' },
      { role: 'assistant', turn: 3, messageUid: 'a3', text: '第3轮正文' },
      { role: 'user', turn: 4, messageUid: 'u4', text: '第4轮输入' },
      { role: 'assistant', turn: 4, messageUid: 'a4', text: '第4轮正文' },
      { role: 'user', turn: 5, messageUid: 'u5', text: '第5轮输入' },
      { role: 'assistant', turn: 5, messageUid: 'a5', text: '第5轮正文' },
    ],
  }
  const events = [
    { type: 'user/message', surfaceOp: 'append', data: { id: 'su2', role: 'user', content: [{ type: 'text', text: '第2轮输入' }], source: { kind: 'user' } } },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 2, message: { id: 'sa2', role: 'assistant', content: [{ type: 'text', text: '第2轮正文' }], source: { kind: 'model' } } } },
    { type: 'user/message', surfaceOp: 'append', data: { id: 'su3', role: 'user', content: [{ type: 'text', text: '第3轮输入' }], source: { kind: 'user' } } },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 3, message: { id: 'sa3', role: 'assistant', content: [{ type: 'text', text: '第3轮正文' }], source: { kind: 'model' } } } },
    { type: 'user/message', surfaceOp: 'append', data: { id: 'su4', role: 'user', content: [{ type: 'text', text: '第4轮输入' }], source: { kind: 'user' } } },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 4, message: { id: 'sa4', role: 'assistant', content: [{ type: 'text', text: '第4轮正文' }], source: { kind: 'model' } } } },
    { type: 'compaction/summary', data: { compactionId: 'cmp-legacy-window', shadowedSeqs: [0, 1, 2, 3, 4, 5] } },
    {
      type: 'user/message', surfaceOp: { op: 'replace', startSeq: 0, endSeq: 5 }, sourceEventSeqs: [0, 1, 2, 3, 4, 5],
      data: {
        id: 'cp-legacy-window', role: 'user', source: { kind: 'compact-checkpoint', compactionId: 'cmp-legacy-window' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          { type: 'text', text: '【前情总览】\n第2轮发生的事。' },
          { type: 'text', text: '<recent_transcript>\n最近 2 轮原文（未压缩，按时间顺序）\n\n[玩家]\n第3轮输入\n\n[正文]\n第3轮正文\n\n[玩家]\n第4轮输入\n\n[正文]\n第4轮正文\n</recent_transcript>' },
          { type: 'text', text: '</compacted-summary>' },
        ],
      },
    },
  ]
  const session = legacySession(events)
  const hiddenOnly = textsOf(projectChatHistoryMessages({ chat, session, historyPolicy: { rounds: null, includeSummary: false } }))
  assert.equal(hiddenOnly.some(text => text.includes('前情总览')), false)
  assert.equal(hiddenOnly.some(text => text === '第2轮正文'), false, '摘要覆盖的旧轮不因隐藏摘要回到原文')
  assert.equal(hiddenOnly.some(text => text === '第3轮正文'), true)
  assert.equal(hiddenOnly.some(text => text === '第5轮正文'), true)
  const lastOne = textsOf(projectChatHistoryMessages({ chat, session, historyPolicy: { rounds: 1, includeSummary: false } }))
  assert.deepEqual(lastOne, ['第5轮输入', '第5轮正文'])
  const withSummary = textsOf(projectChatHistoryMessages({ chat, session, historyPolicy: { rounds: 1, includeSummary: true } }))
  assert.equal(withSummary[0].includes('前情总览'), true)
  assert.equal(withSummary.length, 3)
})

test('上下文历史策略只接受按局的 rounds 与 includeSummary，缺省回退宿主', async t => {
  const errors = []
  const policies = createPluginHistoryPolicies({ allowed: async () => true, report: (_gameId, _owner, stage, error) => errors.push({ stage, error }) })
  let response
  const revoke = policies.register('memory', { resolve: async ({ gameId }) => {
    assert.equal(gameId, 'game-1')
    return response()
  } })
  t.after(revoke)
  response = () => null
  assert.equal(await policies.forGame('game-1'), null)
  response = () => ({ rounds: 0, includeSummary: false })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: 0, includeSummary: false })
  response = () => ({ rounds: 3 })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: 3, includeSummary: true })
  response = () => ({ includeSummary: false })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: null, includeSummary: false })
  response = () => ({ rounds: null, includeSummary: false })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: null, includeSummary: false })
  response = () => ({ rounds: undefined, includeSummary: false })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: null, includeSummary: false })
  response = () => ({ includeSummary: true })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: null, includeSummary: true })
  response = () => ({ rounds: 0, includeSummary: undefined })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: 0, includeSummary: true })
  response = () => ({})
  assert.equal(await policies.forGame('game-1'), null)
  response = () => Object.create({ rounds: 0, includeSummary: false })
  assert.equal(await policies.forGame('game-1'), null, '继承属性不是自有可枚举字段，按空对象回退宿主')
  response = () => { const hidden = {}; Object.defineProperty(hidden, 'rounds', { value: 0 }); return hidden }
  assert.equal(await policies.forGame('game-1'), null, '没有自有可枚举字段的对象按空对象回退宿主')
  response = () => Object.assign(Object.create(null), { rounds: 1 })
  assert.deepEqual(await policies.forGame('game-1'), { rounds: 1, includeSummary: true })
  for (const value of [
    { rounds: -1 }, { rounds: 1.5 }, { rounds: '2' }, { rounds: true }, { rounds: false }, { rounds: NaN },
    { rounds: Infinity }, { rounds: Number.MAX_SAFE_INTEGER + 1 }, { rounds: 0n }, { rounds: 1, includeSummary: 'no' },
    { rounds: 1, includeSummary: null }, { rounds: 1, includeSummary: 0 }, { rounds: 1, extra: true },
    { rounds: 1, [Symbol('extra')]: true }, [], new Map(), new Date(), new Set(), 'off', () => {}
  ]) {
    response = () => value
    assert.equal(await policies.forGame('game-1'), null)
    assert.equal(errors.at(-1).stage, '上下文历史策略')
  }
  class InstancePolicy { constructor() { this.rounds = 1; this.includeSummary = false } }
  const disguisedMap = Object.assign(new Map(), { rounds: 1 })
  Object.defineProperty(disguisedMap, Symbol.toStringTag, { value: 'Object' })
  for (const value of [
    new InstancePolicy(),
    Object.assign(Object.create({}), { rounds: 1 }),
    Object.assign(Object.create(Array.prototype), { rounds: 1 }),
    disguisedMap,
    new Proxy({ rounds: 1 }, {}),
    Object.assign(new Proxy(new Date(), {}), { rounds: 1 }),
  ]) {
    response = () => value
    assert.equal(await policies.forGame('game-1'), null)
    assert.equal(errors.at(-1).stage, '上下文历史策略')
  }
  const benign = errors.length
  response = () => { const hidden = { includeSummary: false }; Object.defineProperty(hidden, 'rounds', { value: 0 }); return hidden }
  assert.deepEqual(await policies.forGame('game-1'), { rounds: null, includeSummary: false })
  response = () => { const hidden = { rounds: 2 }; Object.defineProperty(hidden, 'includeSummary', { value: false }); return hidden }
  assert.deepEqual(await policies.forGame('game-1'), { rounds: 2, includeSummary: true })
  assert.equal(errors.length, benign, '非枚举字段不参与归一化')
  response = () => { throw new Error('fixture') }
  assert.equal(await policies.forGame('game-1'), null)
  assert.match(errors.at(-1).error.message, /fixture/)
  assert.equal(await policies.forGame(''), null)
})

test('正文投影：窗口只裁旧轮原文及该轮附带资料，保留本轮占位之外的全部可见轮次边界', () => {
  const chat = { id: 'chat-window', mode: 'story', messages: rows() }
  const projected = projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1, includeSummary: true } })
  const texts = textsOf(projected)
  assert.equal(texts.some(t => t.includes('玩家四')), true)
  assert.equal(texts.some(t => t.includes('正文四')), true)
  assert.equal(texts.some(t => t.includes('正文三')), false)
  assert.equal(texts.some(t => t.includes('三轮资料')), false)
  assert.equal(texts.some(t => t.includes('正文二') || t.includes('二轮资料') || t.includes('二轮工具结果')), false)
  assert.equal(texts.some(t => t.includes('开场白')), false)
  assert.equal(texts.some(t => t.includes('当前占位输入')), false)

  const two = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 2, includeSummary: true } }))
  assert.equal(two.some(t => t.includes('正文三')), true)
  assert.equal(two.some(t => t.includes('三轮资料')), true)
  assert.equal(two.some(t => t.includes('二轮资料') || t.includes('二轮工具结果')), false)
  assert.deepEqual(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 0, includeSummary: true } }), [])
})

test('正文投影：窗口只数摘要截断点之后的原文轮次，includeSummary 可单独隐藏旧摘要卷', () => {
  const chat = compactedChat()
  const snapshot = structuredClone(chat)
  const withSummary = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1, includeSummary: true } }))
  assert.equal(withSummary.some(t => t.includes('摘要卷二')), true)
  assert.equal(withSummary.some(t => t.includes('正文四')), true)
  assert.equal(withSummary.some(t => t.includes('正文三')), false)
  const withoutSummary = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1, includeSummary: false } }))
  assert.equal(withoutSummary.some(t => t.includes('摘要卷二')), false)
  assert.equal(withoutSummary.some(t => t.includes('正文四')), true)
  const zeroWithSummary = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 0, includeSummary: true } }))
  assert.equal(zeroWithSummary.length, 1)
  assert.equal(zeroWithSummary[0].includes('摘要卷二'), true)
  assert.deepEqual(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 0, includeSummary: false } }), [])
  const hiddenOnly = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: null, includeSummary: false } }))
  assert.equal(hiddenOnly.some(t => t.includes('摘要卷二')), false)
  assert.equal(hiddenOnly.some(t => t.includes('正文三')), true)
  assert.equal(hiddenOnly.some(t => t.includes('正文四')), true)
  const hostDefault = textsOf(projectChatHistoryMessages({ chat }))
  assert.equal(hostDefault.some(t => t.includes('摘要卷二')), true)
  assert.equal(hostDefault.some(t => t.includes('正文三')), true)
  assert.equal(hostDefault.some(t => t.includes('正文四')), true)
  assert.equal(chat.compaction.volumes[0].text.includes('摘要卷二'), true, '投影不改写摘要存档')
  assert.deepEqual(projectChatHistoryMessages({ chat }), projectChatHistoryMessages({ chat, historyPolicy: null }))
  assert.deepEqual(projectChatHistoryMessages({ chat, historyPolicy: null }), projectChatHistoryMessages({ chat, historyPolicy: { rounds: null, includeSummary: true } }))
  assert.deepEqual(chat, snapshot, '投影不改写对话、压缩记录或存档')
})

test('正文投影：重生成先排除目标旧正文和配对输入，再数最近 R 轮', () => {
  const chat = {
    id: 'chat-window-regen', mode: 'story',
    regenInProgress: true,
    regenRecovery: { id: 'regen-4', targetMessageUid: 'a4', unansweredTail: false },
    messages: rows().filter(row => !row.placeholder),
  }
  const texts = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1, includeSummary: true } }))
  assert.equal(texts.some(t => t.includes('正文三')), true)
  assert.equal(texts.some(t => t.includes('玩家三')), true)
  assert.equal(texts.some(t => t.includes('正文四') || t.includes('玩家四')), false)
  assert.equal(texts.some(t => t.includes('正文二')), false)
})

test('读取不到历史页时，零轮仍可单独保留或关闭摘要', () => {
  const chat = compactedChat()
  delete chat.messages[5]
  assert.equal(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 1 } }), null)
  assert.deepEqual(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 0, includeSummary: false } }), [])
  const summary = textsOf(projectChatHistoryMessages({ chat, historyPolicy: { rounds: 0 } }))
  assert.equal(summary.length, 1)
  assert.match(summary[0], /摘要卷二/)
})

test('原生回退保留本轮上下文，摘要开关与旧检查点附带的原文分开应用', () => {
  const message = (role, text, source) => ({ role, content: [{ type: 'text', text }], source })
  const system = message('system', '系统')
  const summary = message('user', '旧摘要', { kind: 'compact-checkpoint' })
  const transcript = { type: 'text', text: '<recent_transcript>\n最近 1 轮原文（未压缩，按时间顺序）\n\n原文\n</recent_transcript>' }
  const checkpoint = { ...summary, content: [...summary.content, transcript] }
  const history = message('assistant', '往轮正文')
  const input = message('user', '本轮输入', { kind: 'user' })
  const context = message('user', '本轮材料', { kind: 'plugin:dsh-tavern', form: 'foreground-frame' })
  const tool = message('tool', '本轮工具结果')
  const messages = [system, checkpoint, history, input, context, tool]
  assert.equal(projectFallbackHistoryPolicy(messages, null), messages)
  assert.deepEqual(projectFallbackHistoryPolicy(messages, { rounds: 0 }), [system, summary, input, context, tool])
  assert.deepEqual(projectFallbackHistoryPolicy(messages, { rounds: 0, includeSummary: false }), [system, input, context, tool])
  assert.deepEqual(projectFallbackHistoryPolicy(messages, { rounds: 1, includeSummary: false }),
    [system, { ...checkpoint, content: [transcript] }, history, input, context, tool])
  assert.deepEqual(checkpoint.content, [...summary.content, transcript])
})

test('后续解析期间撤回对局授权的声明不会阻止仍有权限的插件生效', async () => {
  const authorized = new Set(['first', 'second'])
  const policies = createPluginHistoryPolicies({ allowed: owner => authorized.has(owner), report: assert.fail })
  policies.register('first', { resolve: () => ({ rounds: 1 }) })
  let resolveSecond, started
  const entered = new Promise(resolve => { started = resolve })
  policies.register('second', { resolve: () => { started(); return new Promise(resolve => { resolveSecond = resolve }) } })
  const pending = policies.forGame('game')
  await entered
  authorized.delete('first')
  resolveSecond({ rounds: 0 })
  assert.deepEqual(await pending, { rounds: 0, includeSummary: true })
})

test('单轮多步冻结历史策略，下一回合重新取值；每回合实际发给模型的历史不超过 R 轮', async () => {
  const calls = []
  let chat = { id: 'chat-policy-strategy', mode: 'story', messages: rows() }
  const frameFor = (turn, text) => ({
    kind: 'foreground', frameId: 'frame-' + turn, operationId: 'op-' + turn, turn,
    userInput: { sourceText: text, projectedText: text },
    contributions: [{ slot: 'writingRules', text: '窗口测试规则', source: { stage: 'context-plan', sectionKind: 'base' } }],
  })
  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async ({ turn, userText }) => ({ frame: frameFor(turn, userText) }),
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: true } }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook']),
      resolveHistoryPolicy: async input => {
        calls.push(input)
        return { rounds: calls.length === 1 ? 1 : 2, includeSummary: true }
      },
    },
  })
  const session = { id: 'session-policy', events: [], surface: { nodes: [] } }
  const run = async (turn, step, inputText, extraMessages = []) => {
    const input = { role: 'user', content: [{ type: 'text', text: inputText }], id: 'in-' + turn, source: { kind: 'user', rpcId: 'rpc-' + turn } }
    await strategies.prepareStep({
      sessionId: 'session-policy', chat,
      payload: { turn, step, messages: [input], agent: { session } },
      decision: { kind: 'enter', messages: [input] },
      requestId: 'rpc-' + turn,
    })
    const request = strategies.projectRequest({
      sessionId: 'session-policy', provider: 'anthropic', model: 'claude-sonnet-4-5',
      messages: [
        { role: 'system', content: [{ type: 'text', text: '系统提示' }], id: 'sys-' + turn, source: { kind: 'system-prompt' } },
        input,
        ...extraMessages,
      ],
    })
    assert.ok(request)
    return request
  }

  const req1 = await run(5, 1, '玩家五')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { gameId: 'session-policy', turn: 5, mode: 'story', trigger: 'normal' })
  const text1 = textsOf(req1.messages).join('\n')
  assert.equal(text1.includes('正文四') && text1.includes('玩家四'), true)
  assert.equal(text1.includes('玩家五'), true)
  assert.equal(text1.includes('正文三') || text1.includes('正文二') || text1.includes('开场白'), false)

  strategies.completeRequest(req1, true)
  const toolCall = { id: 'call-5', role: 'assistant', content: [{ type: 'tool-call', id: 'call-5', name: 'query_lorebook', arguments: '{}' }] }
  const toolResult = { id: 'result-5', role: 'tool', toolCallId: 'call-5', content: [{ type: 'text', text: '资料结果' }] }
  const req2 = await run(5, 2, '玩家五', [toolCall, toolResult])
  assert.equal(calls.length, 1, '同一回合的工具步骤不得再次解析历史策略')
  assert.deepEqual(req2.messages.slice(0, req1.messages.length), req1.messages)

  chat = {
    id: 'chat-policy-strategy', mode: 'story',
    messages: [
      ...rows().filter(row => !row.placeholder),
      { role: 'user', turn: 5, messageUid: 'u5-committed', text: '玩家五' },
      { role: 'assistant', turn: 5, messageUid: 'a5-committed', text: '正文五' },
      { role: 'user', turn: 6, messageUid: 'u6', text: '玩家六', placeholder: true },
      { role: 'assistant', turn: 6, messageUid: 'a6', text: '', placeholder: true },
    ],
  }
  const req3 = await run(6, 1, '玩家六')
  assert.equal(calls.length, 2)
  const text3 = textsOf(req3.messages).join('\n')
  assert.equal(text3.includes('正文四') && text3.includes('正文五') && text3.includes('玩家六'), true)
  assert.equal(text3.includes('正文三') || text3.includes('正文二') || text3.includes('开场白'), false)

  // 重新生成同一回合（步号重置为 1）必须重新读取策略，而不是沿用上一回合冻结的值
  const regenInput = { role: 'user', content: [{ type: 'text', text: '玩家六' }], id: 'regen-6', source: { kind: 'plugin:dsh-tavern-regen', regenerationId: 'regen-6' } }
  chat = {
    id: 'chat-policy-strategy', mode: 'story',
    regenInProgress: true,
    regenRecovery: { id: 'regen-6', targetMessageUid: 'a6-committed', unansweredTail: false },
    messages: [
      ...rows().filter(row => !row.placeholder),
      { role: 'user', turn: 5, messageUid: 'u5-committed', text: '玩家五' },
      { role: 'assistant', turn: 5, messageUid: 'a5-committed', text: '正文五' },
      { role: 'user', turn: 6, messageUid: 'u6-committed', text: '玩家六' },
      { role: 'assistant', turn: 6, messageUid: 'a6-committed', text: '正文六' },
    ],
  }
  await strategies.prepareStep({
    sessionId: 'session-policy', chat,
    payload: { turn: 6, step: 1, messages: [regenInput], agent: { session } },
    decision: { kind: 'enter', messages: [regenInput] },
    requestId: 'rpc-6',
  })
  assert.equal(calls.length, 3, '重新生成同一回合时重新读取策略')
  assert.deepEqual(calls.at(-1), { gameId: 'session-policy', turn: 6, mode: 'story', trigger: 'regenerate' })
  const regenRequest = strategies.projectRequest({
    sessionId: 'session-policy', provider: 'anthropic', model: 'claude-sonnet-4-5',
    messages: [
      { role: 'system', content: [{ type: 'text', text: '系统提示' }], id: 'sys-6', source: { kind: 'system-prompt' } },
      regenInput,
    ],
  })
  assert.ok(regenRequest)
  const regenText = textsOf(regenRequest.messages).join('\n')
  assert.equal(regenText.includes('正文四') && regenText.includes('玩家四'), true)
  assert.equal(regenText.includes('正文五') && regenText.includes('玩家五'), true)
  assert.equal(regenText.includes('玩家六') && regenText.includes('系统提示'), true)
  assert.equal(regenText.includes('正文三') || regenText.includes('正文二') || regenText.includes('开场白'), false)
  assert.equal(regenText.includes('正文六'), false, '重新生成的目标旧正文不得进入请求')
})

test('纯净写作正文请求同样按历史策略裁剪并隐藏摘要，保留本轮输入、固定段与插件注入', async () => {
  for (const policy of [{ rounds: 1, includeSummary: false, keepsLastRound: true }, { rounds: 0, includeSummary: false, keepsLastRound: false }]) {
    const calls = []
    const chat = {
      ...compactedChat(),
      id: 'chat-policy-pure-' + policy.rounds, mode: 'story', requestMode: 'dsh',
    }
    const snapshot = structuredClone(chat)
    const session = { id: 'session-policy-pure', events: [], append() {} }
    const strategy = createNativePlayOrchestrationStrategy({
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async ({ userText }) => ({
        frame: {
          frameId: 'frame-pure', turn: 5,
          userInput: { sourceText: userText, projectedText: userText },
          contributions: [{ text: '插件注入的固定段', source: { stage: 'plugin', plugin: 'memory' } }], source: {},
        },
      }),
      recordFrame() {},
      resolveHistoryPolicy: async input => {
        calls.push(input)
        return { rounds: policy.rounds, includeSummary: policy.includeSummary }
      },
      writingPreparation: {
        forGame: async () => ({ keepSubmitStory: false }),
        prepare: async () => ({ material: '', skills: [] }),
      },
    })
    const player = { role: 'user', content: [{ type: 'text', text: '玩家五' }], id: 'pure-input-5', source: { kind: 'user' } }
    const decision = await strategy.prepareStep({
      sessionId: 'session-policy-pure', chat,
      payload: { agent: { session }, turn: 5, step: 1, messages: [player] },
      decision: { kind: 'enter', messages: [player] },
      requestId: 'pure-rpc-5',
    })
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0], { gameId: 'session-policy-pure', turn: 5, mode: 'story', trigger: 'normal' })
    const request = await strategy.prepareWritingRequest({
      sessionId: 'session-policy-pure', provider: 'test', model: 'test-model',
      system: '', messages: decision.messages, tools: [],
    })
    const texts = textsOf(request.messages)
    assert.equal(request.system.includes('插件注入的固定段'), true)
    assert.equal(texts.some(text => text.includes('玩家五')), true)
    assert.equal(texts.some(text => text.includes('摘要卷二')), false, '纯净写作同样隐藏已有摘要卷')
    assert.equal(texts.some(text => text.includes('正文三') || text.includes('正文二') || text.includes('三轮资料') || text.includes('开场白')), false)
    assert.equal(texts.some(text => text.includes('正文四')), policy.keepsLastRound)
    assert.deepEqual(chat, snapshot, '纯净写作投影不改写对话与压缩记录')
  }
})

test('非剧情/剧本模式不读取历史策略，既有请求组装路径不受影响', async () => {
  let resolved = 0
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'card',
    filterMessages: messages => messages,
    prepareTurn: async () => ({ text: '' }),
    recordFrame() {},
    resolveHistoryPolicy: async () => { resolved += 1; return { rounds: 0, includeSummary: false } },
  })
  const input = { role: 'user', content: [{ type: 'text', text: '整理一下' }], id: 'card-in', source: { kind: 'user' } }
  const session = { id: 'session-card', events: [], surface: { nodes: [] } }
  const entered = await strategy.prepareStep({
    sessionId: 'session-card', chat: { id: 'chat-card', mode: 'card', messages: [] },
    payload: { turn: 1, step: 1, messages: [input], agent: { session } },
    decision: { kind: 'enter', messages: [input] },
    requestId: 'rpc-card',
  })
  assert.equal(resolved, 0)
  assert.equal(entered.kind, 'enter')
  assert.equal(strategy.projectRequest({ sessionId: 'session-card', messages: [input] }), null)
})

test('历史策略读取失败时只告警并按宿主默认继续，正文历史保持完整', async () => {
  const originalWarn = console.warn
  const warnings = []
  console.warn = (...args) => { warnings.push(args.join(' ')) }
  try {
    const session = { id: 'session-policy-throw', events: [], surface: { nodes: [] } }
    const frame = {
      kind: 'foreground', frameId: 'frame-throw', turn: 5,
      userInput: { sourceText: '玩家五', projectedText: '玩家五' }, contributions: [], source: {},
    }
    const strategy = createNativePlayOrchestrationStrategy({
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({ frame }),
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: true } }),
      recordFrame() {},
      visibleTools: async () => [],
      resolveHistoryPolicy: async () => { throw new Error('policy down') },
    })
    const input = { role: 'user', content: [{ type: 'text', text: '玩家五' }], id: 'throw-input-5', source: { kind: 'user' } }
    await strategy.prepareStep({
      sessionId: 'session-policy-throw', chat: { id: 'chat-policy-throw', mode: 'story', messages: rows() },
      payload: { turn: 5, step: 1, messages: [input], agent: { session } },
      decision: { kind: 'enter', messages: [input] },
      requestId: 'throw-rpc-5',
    })
    const request = strategy.projectRequest({
      sessionId: 'session-policy-throw', provider: 'anthropic', model: 'claude-sonnet-4-5',
      messages: [
        { role: 'system', content: [{ type: 'text', text: '系统提示' }], id: 'sys-throw', source: { kind: 'system-prompt' } },
        input,
      ],
    })
    assert.ok(request)
    const text = textsOf(request.messages).join('\n')
    assert.equal(text.includes('开场白'), true)
    assert.equal(text.includes('正文二'), true)
    assert.equal(text.includes('正文三'), true)
    assert.equal(text.includes('正文四'), true)
    assert.equal(text.includes('玩家五'), true)
    assert.equal(warnings.some(line => line.includes('读取上下文历史策略失败') && line.includes('policy down')), true)
  } finally {
    console.warn = originalWarn
  }
})

test('真实 DSH Agent 的剧情、剧本与纯净写作请求按授权策略裁剪', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const requests = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { async *modelStream(request) {
    requests.push(structuredClone({ system: request.system, messages: request.messages }))
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '继续故事。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  t.after(() => h.dispose())
  const initialization = h.open()
  const saved = await initialization.start(h.input)
  const gameId = saved.sessionId
  let mode = 'story', pureWriting = false, rounds = 0
  const compacted = compactedChat()
  const sparse = compacted.messages.slice()
  delete sparse[5]
  const readChat = async () => ({ ...saved, mode, compaction: compacted.compaction, messages: sparse })
  let active = true
  const policies = createPluginHistoryPolicies({ allowed: (_owner, id) => active && id === gameId, report: assert.fail })
  const contexts = []
  policies.register('memory', { resolve(context) { contexts.push(context); return { rounds, includeSummary: false } } })
  const strategies = createForegroundOrchestrationStrategies({ nativePlay: {
    modeFor: async () => mode, filterMessages: messages => messages, resolvePreset: async () => null,
    readRequestHistoryChat: async () => { throw new Error('fixture: 历史页暂不可用') },
    prepareTurn: async ({ turn, userText }) => ({ frame: {
      kind: 'foreground', frameId: `history-policy-${turn}`, turn, userInput: { sourceText: userText, projectedText: userText },
      contributions: [{ slot: 'writingRules', text: '本轮记忆注入', source: { stage: 'plugin', plugin: 'memory' } }], source: {},
    } }),
    keepTransientFramesOffSurface: true,
    appendFrame: ({ messages }) => ({ messages: [...messages, {
      id: 'off-surface-memory', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' },
      content: [{ type: 'text', text: '本轮记忆注入' }],
    }] }), recordFrame() {},
    writingPreparation: {
      forGame: async () => pureWriting ? { keepSubmitStory: false } : null,
      prepare: async () => ({ material: '', skills: [] }),
    },
    resolveHistoryPolicy: ({ gameId: id, ...context }) => policies.forGame(id, context),
  } })
  registerRequestHooks({
    ctx: h.ctx, openingRequest: initialization.openingRequest, chatForSession: readChat, foregroundStrategies: strategies,
    backgroundAgentRunner: { owns: () => false }, sessionStore: h.ctx.sessions,
    cardMemory: { appendRecall: ({ decision }) => decision }, requestCoordinates: new Map(),
    requestIdForMessages: messages => messages.at(-1)?.id, tavernRetryLimiter: { handle() {} },
  })
  const checked = new WeakSet()
  h.ctx.on('llm/stream', async function * (request, next) {
    if (checked.has(request)) { yield * next(); return }
    const projected = strategies.pureWritingTurn(gameId)
      ? await strategies.prepareWritingRequest(request) : strategies.projectRequest(request)
    if (!projected) { yield * next(); return }
    checked.add(projected)
    yield * h.ctx.llm.stream(projected)
  })
  for (const scenario of ['story', 'script', 'pure']) {
    mode = scenario === 'script' ? 'script' : 'story'
    pureWriting = scenario === 'pure'
    await h.continueInPlace({ kind: 'user' })
    const request = requests.at(-1)
    assert.equal(contexts.at(-1).mode, mode)
    assert.equal(contexts.at(-1).trigger, 'normal')
    const text = [request.system, ...textsOf(request.messages)].join('\n')
    assert.match(text, /继续。/)
    assert.doesNotMatch(text, /玩家，你好|摘要卷二|正文四/)
    assert.match(text, /本轮记忆注入/)
  }
  assert.equal(requests.length, 3)
  assert.equal(contexts.length, 3)
  pureWriting = false
  rounds = 1
  await h.continueInPlace({ kind: 'user' })
  const fallback = textsOf(requests.at(-1).messages).join('\n')
  assert.match(fallback, /玩家，你好/)
  assert.match(fallback, /本轮记忆注入/)
  active = false
  await h.continueInPlace({ kind: 'user' })
  assert.equal(contexts.length, 4)
  assert.match(textsOf(requests.at(-1).messages).join('\n'), /玩家，你好/)
  assert.deepEqual((await h.persistence.read(saved.id)).messages, saved.messages)
})
