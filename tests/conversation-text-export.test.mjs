import assert from 'node:assert/strict'
import test from 'node:test'

import { createConversationMarkdownExport } from '../tavern-plugin/lib/domain/conversation-text-export.js'
import { createConversationStJsonlExport } from '../tavern-plugin/lib/domain/conversation-st-export.js'
import { parseChatHistory } from '../tavern-plugin/lib/domain/chat-history-import.js'
import { projectOpeningGreeting } from '../tavern-plugin/lib/domain/opening-greeting.js'
import { buildImportedConversation } from '../tavern-plugin/lib/domain/chat-history-session.js'

test('整轮 HTML 安全转换为可见正文，不执行或导出前端代码', () => {
  const result = createConversationMarkdownExport({
    title: '故事',
    messages: [{
      role: 'assistant', turn: 1,
      text: '<!doctype html><html><head><title>内部标题</title><style>.secret{display:none}</style><script>window.bad = true</script></head><body><maintext><p>第一段 &amp; 正文</p><p>第二段<br>继续</p></maintext><!-- 内部注释 --></body></html>'
    }]
  })

  assert.equal(result.text, '# 故事\n\n第一段 & 正文\n\n第二段\n继续\n')
  assert.doesNotMatch(result.text, /doctype|html|head|style|script|window\.bad|内部标题|内部注释|maintext|<|>/i)
})

test('故事正文省略每楼开头的人物卡标题，保留文档标题和正文', () => {
  const result = createConversationMarkdownExport({
    title: '雨夜酒馆',
    cardName: '阿芙拉',
    messages: [
      { role: 'assistant', greeting: true, text: '<h1>阿芙拉</h1><maintext>雨水敲着窗。</maintext>' },
      { role: 'user', text: '阿芙拉' },
      { role: 'assistant', text: '## 阿芙拉\n\n## 门后的脚步\n\n阿芙拉抬起头。' },
      { role: 'assistant', text: '<title>人物卡模板标题</title><p>门开了。</p>' },
      { role: 'assistant', text: '阿芙拉\n\n她向门口望去。' }
    ]
  })

  assert.equal(result.filename, '雨夜酒馆.md')
  assert.equal(result.messageCount, 5)
  assert.equal(result.text, '# 雨夜酒馆\n\n雨水敲着窗。\n\n---\n\n> 阿芙拉\n\n---\n\n## 门后的脚步\n\n阿芙拉抬起头。\n\n---\n\n门开了。\n\n---\n\n她向门口望去。\n')
})

test('ST 导出保留各角色的隐藏标记，重导时不把隐藏文本和变量带入正文', () => {
  const messages = [
    { role: 'user', text: '隐藏玩家', tavernHidden: true },
    { role: 'assistant', text: '隐藏回复', tavernHidden: true, variables: [{ stat_data: { hp: 8 } }] },
    { role: 'user', text: '旧隐藏玩家', hidden: true },
    { role: 'assistant', text: '旧隐藏回复', is_hidden: true },
    { role: 'tavern-helper', tavernRole: 'user', text: '辅助输入', hidden: true },
    { role: 'tavern-helper', tavernRole: 'system', text: '系统' },
    { role: 'assistant', text: '可见' }
  ]
  const { text } = createConversationStJsonlExport({ messages })
  const rows = text.trim().split('\n').map(JSON.parse).slice(1)
  assert.deepEqual(rows.map(r => r.is_system), [true, true, true, true, true, true, false])
  assert.deepEqual(rows.map(r => r.is_user), [true, false, true, false, true, false, false])
  const parsed = parseChatHistory(text)
  assert.deepEqual(parsed.messages.map(m => m.text), ['可见'])
  assert.equal(parsed.hasMvu, false)
})

test('开场宏使用已冻结正文，重导的原生事件不恢复宏，未选候选与原会话不变', async () => {
  const choices = [{ id: 'a', text: '其他开场 {{user}}' }, { id: 'b', text: 'Hi {{user}}, rolled {{roll:1d1}}' }]
  const { row } = projectOpeningGreeting({ choices, card: { name: 'NPC' }, openingId: 'b', macroState: { userName: 'Jack' }, usesMvu: true })
  const original = structuredClone(row)
  const { text } = createConversationStJsonlExport({ messages: [row] })
  const [, exported] = text.trim().split('\n').map(JSON.parse)
  assert.equal(exported.mes, 'Hi Jack, rolled 1')
  assert.deepEqual(exported.swipes, [choices[0].text, exported.mes])
  assert.deepEqual(row, original)
  const plan = await buildImportedConversation({ messages: [], timeline: { checkpoints: [] } }, parseChatHistory(text), {
    operationId: 'roundtrip', framePlan: { text: 'story' }
  })
  assert.equal(plan.chat.messages[0].text, exported.mes)
  assert.equal(plan.events[0].data.message.content[0].text, exported.mes)
})

test('已清空的宏投影不回退到源文或旧候选，用户编辑优先且旧回复仍可读', () => {
  const { text } = createConversationStJsonlExport({ messages: [
    { role: 'assistant', sourceText: '{{setvar::a::1}}', projectionText: '', swipes: ['旧候选'] },
    { role: 'user', text: '新输入', sourceText: '旧输入', projectionText: '旧投影', swipes: ['旧输入'] },
    { role: 'assistant', sourceText: '旧版源文' },
    { role: 'assistant', sourceText: '{{roll:1d1}}', swipes: ['未选', '1'], swipeId: 1 }
  ] })
  const [, empty, edited] = text.trim().split('\n').map(JSON.parse)
  assert.equal(empty.mes, '')
  assert.deepEqual(empty.swipes, [''])
  assert.deepEqual(edited.swipes, ['新输入'])
  assert.deepEqual(parseChatHistory(text).messages.map(m => m.text), ['新输入', '旧版源文', '1'])
})

test('ST .jsonl 导出准确对齐 DSH 字段、过滤占位消息、保留变量与时间戳并可重新导入', () => {
  const ts1 = Date.UTC(2026, 10, 9, 8, 0, 0)
  const ts2 = Date.UTC(2026, 10, 9, 8, 1, 0)
  const exported = createConversationStJsonlExport({
    id: 'chat-exp',
    sessionId: 'sess-exp',
    title: '图书馆/夜谈',
    cardName: '阿芙拉',
    createdAt: ts1,
    macroState: { userName: '小陈' },
    tavernPluginMetadata: { custom_flag: true },
    variables: { theme: 'noir' },
    messages: [
      { role: 'assistant', greeting: true, ts: ts1, sourceText: '开场正文', swipeId: 0, swipes: ['开场正文'], variables: [{ stat_data: { mood: 1 } }] },
      { role: 'user', ts: ts2 - 5000, text: '编辑后的输入', sourceText: '旧输入不应复活' },
      { role: 'assistant', placeholder: true, text: '生成中占位符' },
      { role: 'assistant', regenerationDiscarded: true, text: '已丢弃版本' },
      { role: 'tavern-helper', tavernRole: 'system', tavernHidden: true, ts: ts2 - 1000, text: '辅助系统注释' },
      { role: 'assistant', ts: ts2, sourceText: '第二轮回复', swipeId: 1, variables: [{ stat_data: { mood: 2 } }, { stat_data: { mood: 5 } }] },
    ],
  })
  assert.equal(exported.filename, '图书馆 夜谈.jsonl')
  assert.equal(exported.messageCount, 4)
  const lines = exported.text.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines[0].user_name, '小陈')
  assert.equal(lines[0].chat_metadata.custom_flag, true)
  assert.deepEqual(lines[0].chat_metadata.variables, { theme: 'noir' })
  assert.equal(lines[2].mes, '编辑后的输入')
  assert.equal(lines[3].is_system, true)
  assert.equal(lines[4].swipe_id, 0)
  assert.equal(lines[4].variables[0].stat_data.mood, 5)
  const reparsed = parseChatHistory(exported.text)
  assert.equal(reparsed.userName, '小陈')
  assert.equal(reparsed.messages.length, 3)
  assert.equal(reparsed.messages[2].variables.stat_data.mood, 5)
})
