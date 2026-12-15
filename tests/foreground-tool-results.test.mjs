import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractTurnForegroundToolResults,
  formatForegroundToolResultsBlock,
  formatForegroundToolResultsForCompaction,
  isRetainedForegroundTool,
  MAX_TOOL_RESULT_ITEM_CHARS,
  MAX_TOOL_RESULT_TURN_CHARS,
  normalizeForegroundToolResults
} from '../tavern-plugin/lib/domain/foreground-tool-results.js'
import {
  checkCleanPlayRequestInvariants,
  projectChatBackedPlayMessages,
  projectChatHistoryMessages
} from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { projectEnvelopeRequest } from '../tavern-plugin/lib/domain/history-tool-call.js'
import { compactChatHistory } from '../tavern-plugin/lib/domain/chat-compaction.js'

function makeSessionWithTurnTools(turn, pairs = []) {
  const events = []
  let seq = 0
  for (const item of pairs) {
    events.push({
      seq: seq++,
      type: 'tool/call',
      data: { turn, callId: item.callId, name: item.name, arguments: item.arguments }
    })
    events.push({
      seq: seq++,
      type: 'tool/result',
      data: {
        turn,
        error: item.error || undefined,
        message: {
          role: 'tool',
          toolCallId: item.callId,
          isError: Boolean(item.isError),
          content: [{ type: 'text', text: item.text ?? '' }]
        }
      }
    })
  }
  return {
    id: 'session-tool-test',
    events,
    snapshotEvents: () => events
  }
}

test('工具准入：仅保留 web_search、web_fetch 与声明 network 能力的插件工具，排除变量/骰子/控制类工具', () => {
  const capabilityFor = name => (name === 'research' ? 'search' : undefined)
  assert.equal(isRetainedForegroundTool('web_search', { capabilityFor }), true)
  assert.equal(isRetainedForegroundTool('web_fetch', { capabilityFor }), true)
  assert.equal(isRetainedForegroundTool('research', { capabilityFor }), true)

  for (const excluded of [
    'tavern_read_variables',
    'submit_story',
    'read_story_context',
    'tavern_generate_body',
    'tavern_roll',
    'tavern_check',
    'fate_dice_roll',
    'query_lorebook',
    'tavern_recall_history',
    'tavern_use_skill',
    'tavern_read_script',
    'unknown_plugin_tool'
  ]) {
    assert.equal(isRetainedForegroundTool(excluded, { capabilityFor }), false, `${excluded} 不应被沉淀`)
  }
})

test('extractTurnForegroundToolResults：提取成功联网结果并执行单条 ≤2500 / 单轮 ≤6000 有界截断，跳过报错与排除工具', () => {
  const longText = '搜索正文片段。'.repeat(600) // 4200 字
  const session = makeSessionWithTurnTools(2, [
    { callId: 'c1', name: 'tavern_read_variables', arguments: '{"action":"list"}', text: '{"hp":100}' },
    { callId: 'c2', name: 'web_search', arguments: JSON.stringify({ query: '东京站 历史建筑' }), text: longText },
    { callId: 'c3', name: 'web_fetch', arguments: JSON.stringify({ url: 'https://example.com/error' }), text: '404', isError: true },
    { callId: 'c4', name: 'web_fetch', arguments: JSON.stringify({ url: 'https://example.com/station' }), text: '网页正文：红砖外墙建于1914年。'.repeat(180) },
    { callId: 'c5', name: 'research', arguments: JSON.stringify({ topic: '丸之内复原工程' }), text: '调研结论：2012年完成复原。'.repeat(200) },
    { callId: 'c6', name: 'web_search', arguments: JSON.stringify({ query: '超出单轮预算的第四次搜索' }), text: '第四条结果。'.repeat(300) }
  ])

  const extracted = extractTurnForegroundToolResults(session, 2, {
    capabilityFor: name => (name === 'research' ? 'search' : undefined)
  })
  assert.ok(extracted.length >= 2 && extracted.length <= 3)
  assert.equal(extracted[0].tool, 'web_search')
  assert.match(extracted[0].query, /query=东京站 历史建筑/)
  assert.equal(extracted[0].truncated, true)
  assert.ok(extracted[0].text.length <= MAX_TOOL_RESULT_ITEM_CHARS)
  assert.match(extracted[0].text, /已截断/)

  assert.equal(extracted[1].tool, 'web_fetch')
  assert.match(extracted[1].query, /url=https:\/\/example\.com\/station/)

  const totalChars = extracted.reduce((sum, item) => sum + item.text.length, 0)
  assert.ok(totalChars <= MAX_TOOL_RESULT_TURN_CHARS, '单轮总字符数不得超过预算')
  assert.ok(!extracted.some(item => item.tool === 'tavern_read_variables'))
  assert.ok(!extracted.some(item => item.query?.includes('example.com/error')))
})

test('历史投影、KV Cache 不可变性、envelope 兼容与删楼/隐藏/回退/重生成一致性', () => {
  const toolResults = normalizeForegroundToolResults([
    { tool: 'web_search', query: 'query=青铜罗盘 材质', text: '结论：常见为锡青铜与黄铜合金。' }
  ])
  const chat = {
    id: 'chat-tool-proj',
    mode: 'story',
    messages: [
      { role: 'user', turn: 2, messageUid: 'u2', text: '查一下青铜罗盘材质。' },
      { role: 'assistant', turn: 2, messageUid: 'a2', text: '她合上笔记，目光落回桌面。', foregroundToolResults: toolResults },
      { role: 'user', turn: 3, messageUid: 'u3', text: '继续分析。' },
      { role: 'assistant', turn: 3, messageUid: 'a3', text: '她指了指罗盘边缘的锈迹。' }
    ]
  }

  const inputT4 = { id: 'in-4', role: 'user', content: [{ type: 'text', text: '下一步怎么办？' }], source: { kind: 'user', turnInput: true } }
  const projectedT4 = projectChatBackedPlayMessages({
    messages: [inputT4],
    chat,
    session: null,
    frame: null,
    staged: {},
    turn: 4,
    rawUserText: '下一步怎么办？'
  })
  assert.equal(checkCleanPlayRequestInvariants(projectedT4).ok, true)

  const toolMsgIdx = projectedT4.findIndex(m => m.source?.form === 'turn-tool-results')
  const a2Idx = projectedT4.findIndex(m => m.id === 'a2')
  assert.ok(toolMsgIdx >= 0 && toolMsgIdx === a2Idx - 1, '工具检索记录应位于该轮正文之前')
  assert.equal(projectedT4[toolMsgIdx].role, 'user')
  assert.match(projectedT4[toolMsgIdx].content[0].text, /<turn_tool_results>/)
  assert.match(projectedT4[toolMsgIdx].content[0].text, /锡青铜与黄铜合金/)

  // KV Cache 前缀不可变性：推进到 T5 后，T4 之前的所有历史消息逐字节一致
  const chatT5 = {
    ...chat,
    messages: [
      ...chat.messages,
      { role: 'user', turn: 4, messageUid: 'u4', text: '下一步怎么办？' },
      { role: 'assistant', turn: 4, messageUid: 'a4', text: '先去实验室。' }
    ]
  }
  const histT4 = projectChatHistoryMessages({ chat, session: null })
  const histT5 = projectChatHistoryMessages({ chat: chatT5, session: null })
  assert.deepEqual(histT5.slice(0, histT4.length), histT4, '历史前缀应逐字节不可变以持续命中 KV Cache')

  // envelope 兼容性：turn-tool-results 进入 context_updates，不产生裸 tool-call 冲突
  const enveloped = projectEnvelopeRequest({
    system: '系统提示',
    messages: projectedT4,
    toolName: 'submit_story',
    contextToolName: 'read_story_context',
    turn: 4,
    inputIndex: projectedT4.length - 1
  })
  const envelopeJson = JSON.stringify(enveloped.messages)
  assert.match(envelopeJson, /锡青铜与黄铜合金/)

  // 隐藏楼层或重生成废弃该行后，工具检索记录自动消失
  const hiddenChat = {
    ...chat,
    messages: chat.messages.map(row => (row.messageUid === 'a2' ? { ...row, tavernHidden: true } : row))
  }
  assert.equal(projectChatHistoryMessages({ chat: hiddenChat, session: null }).some(m => m.source?.form === 'turn-tool-results'), false)

  const regenChat = {
    ...chat,
    regenInProgress: true,
    regenRecovery: { targetMessageUid: 'a2', unansweredTail: false }
  }
  assert.equal(projectChatHistoryMessages({ chat: regenChat, session: null }).some(m => m.source?.form === 'turn-tool-results'), false)
})

test('compactChatHistory：折叠轮次时附带工具检索记录送入摘要模型，压缩后原文退役', async () => {
  const toolResults = normalizeForegroundToolResults([
    { tool: 'web_search', query: 'query=星图坐标', text: '星图指向北纬35度古天文台。' }
  ])
  const chat = {
    id: 'chat-tool-compact',
    mode: 'story',
    messages: [
      { role: 'user', turn: 2, messageUid: 'u2', text: '搜索星图坐标。' },
      { role: 'assistant', turn: 2, messageUid: 'a2', text: '她记下了位置。', foregroundToolResults: toolResults },
      { role: 'user', turn: 3, messageUid: 'u3', text: '出发。' },
      { role: 'assistant', turn: 3, messageUid: 'a3', text: '一行人启程。' }
    ]
  }

  let capturedSummaryInput = null
  const compacted = await compactChatHistory({
    chat,
    retainRounds: 1,
    baseInstruction: '请总结关键事实。',
    streamSummary: async messages => {
      capturedSummaryInput = messages
      return '【第 1–2 轮剧情摘要】确认星图指向北纬35度古天文台。'
    }
  })
  assert.equal(compacted.changed, true)
  assert.ok(capturedSummaryInput.some(m => m.source?.form === 'turn-tool-results' && m.content[0].text.includes('北纬35度古天文台')))

  // 压缩后投影：原文与原始工具检索记录退役，仅保留压缩摘要与未压缩轮次
  const afterChat = { ...chat, compaction: compacted.compaction }
  const projectedAfter = projectChatHistoryMessages({ chat: afterChat, session: null })
  assert.equal(projectedAfter.some(m => m.source?.form === 'turn-tool-results'), false)
  assert.ok(projectedAfter.some(m => m.content.some(b => b.type === 'text' && b.text.includes('北纬35度古天文台'))))

  assert.match(formatForegroundToolResultsBlock(toolResults), /<turn_tool_results>/)
  assert.match(formatForegroundToolResultsForCompaction(toolResults), /\[资料检索记录\]/)
})
