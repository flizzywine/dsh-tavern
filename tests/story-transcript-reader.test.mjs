import test from 'node:test'
import assert from 'node:assert/strict'
import { createStoryTranscriptReader, storyTranscriptMessageFields } from '../tavern-plugin/lib/domain/story-transcript-reader.js'

const header = { id: 'chat', sessionId: 'session', mode: 'story', backgroundConfigVersion: 1 }

// 分页读取只回被点名的字段（`source.rpcId` 是点路径，投影成 { source: { rpcId } }）。
function projectFields(message, fields) {
  const result = {}
  for (const field of fields) {
    const parts = field.split('.')
    let source = message, target = result, missing = false
    for (const part of parts) {
      if (source === null || typeof source !== 'object' || !Object.hasOwn(source, part)) { missing = true; break }
      source = source[part]
      target = target[part] === undefined ? (target[part] = {}) : target[part]
    }
    if (missing) continue
    let assign = result
    for (const part of parts.slice(0, -1)) assign = assign[part]
    assign[parts.at(-1)] = source
  }
  return result
}
const summary = message => ({ role: message.role, turn: message.turn, greeting: message.greeting })

function fixture(messages, { paged = true, revision = 7, regeneratedDshTurns, readToolEvents, readVariableVisibility, maxCacheBytes } = {}) {
  const state = { messages: messages.map(message => ({ ...message })), revision, summariesCalled: 0, fullReads: 0 }
  const window = (before, limit, messageFields) => {
    const end = before ?? state.messages.length
    const from = Math.max(0, end - limit)
    return {
      chat: { ...header, regeneratedDshTurns, _storageRevision: state.revision,
        messages: state.messages.slice(from, end).map(message => messageFields
          ? projectFields(message, messageFields) : { ...message }) },
      from, to: end - 1, messageCount: state.messages.length, revision: state.revision, stamp: state.stamp
    }
  }
  const reader = createStoryTranscriptReader({
    readSessionMap: async () => ({ session: 'chat' }),
    readWindow: async (_chatId, options = {}) => {
      if (!paged) return null
      if (options.revision !== undefined && options.revision !== state.revision) return null
      return window(options.before, options.limit, options.messageFields)
    },
    readRecentSummaries: async (_chatId, count, options = {}) => {
      state.summariesCalled++
      if (options.revision !== state.revision) return null
      return { from: 0, messageCount: state.messages.length, messages: state.messages.map(summary), revision: state.revision, stamp: state.stamp }
    },
    readChat: async () => {
      state.fullReads++
      return { ...header, regeneratedDshTurns, _storageRevision: state.revision, messages: state.messages.map(message => ({ ...message })) }
    },
    readToolEvents,
    readVariableVisibility,
    maxCacheBytes,
    messageFields: storyTranscriptMessageFields,
    limit: 3
  })
  return { reader, state }
}

test('展开的长历史仍完整返回，正文缓存只保留字节预算内的版本', async () => {
  const { reader, state } = fixture(Array.from({ length: 5 }, (_, index) => ({
    role: 'assistant', turn: index + 1, text: '正文'.repeat(3000) + index
  })), { maxCacheBytes: 50_000 })

  const first = await reader('session')
  assert.equal((await reader('session')).storyTranscript, first.storyTranscript)
  const expanded = await reader('session', 0)
  assert.deepEqual(expanded.storyTranscript.messages.map(row => row.message.text), state.messages.map(row => row.text))
  assert.ok((await reader('session', 0)).storyTranscript !== expanded.storyTranscript, '超过预算的窗口不应驻留')
  assert.equal((await reader('session')).storyTranscript, first.storyTranscript)

  state.revision++
  const second = await reader('session')
  assert.equal((await reader('session')).storyTranscript, second.storyTranscript)
  state.revision--
  assert.ok((await reader('session')).storyTranscript !== first.storyTranscript, '总预算不足时应淘汰旧版本')
})

test('变量工具的新旧轨迹都先按路径遮罩，再显示简短文本', async () => {
  const report = { available: true, action: 'read', path: '/人物', found: true, type: 'object', entries: [
    { path: '/人物/暗号', type: 'string', value: '隐藏'.repeat(1500) },
    { path: '/人物/地点', type: 'string', value: '旅店' },
    { path: '/人物/秘密字段', type: 'number', value: 73128 }
  ] }
  const events = ['native', 'legacy'].flatMap(callId => [
    { type: 'tool/call', data: { turn: 3, callId, name: 'tavern_read_variables', arguments: {} } },
    { type: 'tool/result', data: { turn: 3,
      ...(callId === 'native' ? { meta: { variableRead: report } } : {}),
      message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: callId === 'native' ? '模型看见原始内容' : JSON.stringify(report) }] }
    } }
  ])
  let visibilityReads = 0
  const { reader } = fixture([{ role: 'assistant', turn: 3, text: '正文' }], {
    readToolEvents: async () => events,
    readVariableVisibility: async () => {
      visibilityReads++
      return { '/人物/暗号': { mode: 'masked' }, '/人物/秘密字段': { mode: 'unlisted' } }
    }
  })
  const { storyTranscript } = await reader('session', undefined, { includeToolCalls: true })
  assert.equal(visibilityReads, 1)
  for (const call of storyTranscript.messages[0].toolCalls) {
    assert.match(call.result, /\/人物\/暗号 为「？？？」。\n\/人物\/地点 为「旅店」。/)
    assert.doesNotMatch(call.result, /隐藏|73128|秘密字段|模型看见原始内容/)
  }
})

test('工具记录只按需读取，分页和旧存储都使用正文实际对应的原生轮次', async () => {
  const messages = [
    { role: 'assistant', turn: 1, greeting: true, text: '开场' },
    { role: 'assistant', turn: 2, nativeAnchor: { turn: 6 }, text: '旧楼层' },
    { role: 'assistant', turn: 3, text: '较近楼层' },
    { role: 'user', turn: 4, text: '输入' },
    { role: 'assistant', turn: 4, text: '重生成后的正文' }
  ]
  const call = (turn, callId, name, args = '{}') => ({ type: 'tool/call', data: { turn, callId, name, arguments: args } })
  const result = (turn, message) => ({ type: 'tool/result', data: { turn, message } })
  const output = text => [{ type: 'text', text }]
  const events = [call(1, 'greeting', '不属于开场的工具'), call(6, 'old', '旧楼层的工具'),
    call(3, 'shared-id', '查询'), result(3, { role: 'tool', toolCallId: 'shared-id', content: output('查询结果') }),
    result(3, { role: 'tool', toolCallId: 'shared-id', content: output('被压缩的替代结果') }),
    call(4, 'original', '被替换正文的工具'), call(15, 'shared-id', '重新查询', { query: '新参数' }),
    call(15, 'shared-id', '重复事件'), result(15, { role: 'user', content: [{ type: 'tool-result', toolCallId: 'shared-id', isError: true, content: output('错'.repeat(3000)) }] }),
    call(15, 'pending', '中断的调用'), result(16, { role: 'tool', toolCallId: 'pending', content: output('别的回合') }),
    call(15, 'roll', 'tavern_roll', '{"hidden":true,"reason":"暗骰原因"}'),
    result(15, { role: 'tool', toolCallId: 'roll', content: output('{"roll":43,"hidden":true}') })]
  for (const paged of [true, false]) {
    let reads = 0
    const { reader } = fixture(messages, { paged, regeneratedDshTurns: { 4: 15 }, readToolEvents: async id => {
      assert.equal(id, 'session')
      reads++
      return events
    } })
    const off = await reader('session')
    assert.equal(reads, 0)
    assert.ok(off.storyTranscript.messages.every(row => row.toolCalls === undefined))
    assert.equal(off.storyTranscript.messages.at(-1).nativeTurn, 15)
    assert.equal(off.storyTranscript.messages.at(-2).nativeTurn, undefined)
    const recent = (await reader('session', undefined, { includeToolCalls: true })).storyTranscript.messages
    assert.equal(reads, 1)
    assert.deepEqual(recent.find(row => row.legacyTurn === 3).toolCalls, [
      { id: 'shared-id', name: '查询', arguments: '{}', status: 'success', result: '查询结果' }
    ])
    const calls = recent.find(row => row.message.role === 'assistant' && row.legacyTurn === 4).toolCalls
    assert.deepEqual(calls.map(({ name, status }) => [name, status]), [['重新查询', 'error'], ['中断的调用', 'unresolved'], ['tavern_roll', 'success']])
    assert.equal(calls[0].arguments, '{"query":"新参数"}')
    assert.match(calls[0].result, /^错{2400}…$/)
    assert.deepEqual(calls[2], { id: 'roll', name: 'tavern_roll', status: 'success' })
    assert.ok(recent.every(row => row.message.role === 'assistant' || row.toolCalls === undefined))
    if (paged) assert.ok(recent.every(row => row.legacyTurn !== 2))
    const older = (await reader('session', 0, { includeToolCalls: true })).storyTranscript.messages
    assert.equal(older.find(row => row.legacyTurn === 2).toolCalls[0].name, '旧楼层的工具')
    assert.equal(older.find(row => row.legacyTurn === 2).nativeTurn, 6)
    assert.equal(older.find(row => row.legacyTurn === 1).toolCalls, undefined)
  }
})

test('空结果保留并区分 5 种 emptyReason 而不折叠为 null', async () => {
  const makeReader = ({ sessionMap = { s1: 'c1' }, windowResult = null, chatResult = null }) => createStoryTranscriptReader({
    readSessionMap: async () => sessionMap,
    readWindow: async () => windowResult,
    readRecentSummaries: async () => null,
    readChat: async () => chatResult,
    messageFields: storyTranscriptMessageFields,
    limit: 3
  })

  assert.deepEqual(await makeReader({ sessionMap: {} })('s1'), { emptyReason: 'no-session' })
  assert.deepEqual(await makeReader({ chatResult: null })('s1'), { emptyReason: 'no-chat' })
  assert.deepEqual(await makeReader({ chatResult: { id: 'c1', sessionId: 'other', mode: 'story', messages: [] } })('s1'), { emptyReason: 'session-mismatch' })
  assert.deepEqual(await makeReader({ chatResult: { id: 'c1', sessionId: 's1', mode: 'card', messages: [] } })('s1'), { emptyReason: 'unsupported-mode' })
  assert.deepEqual(await makeReader({ chatResult: { id: 'c1', sessionId: 's1', mode: 'story', messages: null } })('s1'), { emptyReason: 'invalid-messages' })
  assert.deepEqual(await makeReader({ windowResult: { chat: { id: 'c1', sessionId: 'other', mode: 'story', messages: [] }, from: 0, to: -1, messageCount: 0, revision: 1 } })('s1'), { emptyReason: 'session-mismatch' })
  assert.deepEqual(await makeReader({ windowResult: { chat: { id: 'c1', sessionId: 's1', mode: 'card', messages: [] }, from: 0, to: -1, messageCount: 0, revision: 1 } })('s1'), { emptyReason: 'unsupported-mode' })
})

test('完整与分页故事只传递有效数字时间戳', async () => {
  for (const paged of [true, false]) {
    const { reader } = fixture([
      { role: 'assistant', turn: 1, text: '正文', ts: 1700000000000 },
      { role: 'assistant', turn: 2, text: '次章', ts: 'invalid' },
    ], { paged })
    assert.deepEqual((await reader('session')).storyTranscript.messages.map(row => row.message.ts), [1700000000000, undefined])
  }
})
