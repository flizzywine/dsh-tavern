import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
const storyRules = readFileSync(new URL('../tavern-plugin/prompts/story.md', import.meta.url), 'utf8')
const framePlan = await createContextPlanner({ prompt: () => storyRules }).plan({purpose:'body',card:{},chat:{}})

import assert from 'node:assert/strict'

import { parseChatHistory } from '../tavern-plugin/lib/domain/chat-history-import.js'
import { buildImportedConversation } from '../tavern-plugin/lib/domain/chat-history-session.js'
import { createConversationStJsonlExport } from '../tavern-plugin/lib/domain/conversation-st-export.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

const timeline = createStoryTimeline()
function plan() {
  const text = [{ chat_metadata: {} }, { is_user: false, mes: 'opening', variables: [{stat_data:{hp:10}}] },
    { is_user: true, mes: 'walk' }, { is_user: false, mes: 'arrived', variables: [{stat_data:{hp:9}}] },
    { is_user: true, mes: 'rest' }, { is_user: false, mes: 'rested', variables: [{stat_data:{hp:12}}] }].map(JSON.stringify).join('\n')
  const chat = timeline.apply({ chat: { id:'chat', messages:[], scriptState:null, mvu:{enabled:true,owner:'official',runtime:'magvarupdate'} }, intent:{kind:'ensure'} }).chat
  return buildImportedConversation(chat, parseChatHistory(text), {operationId:'import-test',framePlan})
}

test('successive rollback restores selected MVU states without storage-history snapshots', async () => {
  let chat=(await plan()).chat
  for (const checkpoint of chat.timeline.checkpoints) {
    checkpoint.before = { ...checkpoint.importBefore, messages: structuredClone(chat.messages.slice(0, checkpoint.importMessageCount)) }
    delete checkpoint.importBefore; delete checkpoint.importMessageCount
  }
  chat=timeline.apply({chat,intent:{kind:'turn.rollback',turn:3}}).chat
  assert.equal(chat.messages.at(-1).text,'arrived')
  assert.equal(chat.messages.at(-1).variables[0].stat_data.hp,9)
  chat=timeline.apply({chat,intent:{kind:'turn.rollback',turn:2}}).chat
  assert.equal(chat.messages.length,1)
  assert.equal(chat.messages[0].variables[0].stat_data.hp,10)
  assert.equal(chat.timeline.participants.background.status,'needs-session')
})

test('ST send_date restores real message timestamps and survives DSH -> ST jsonl -> DSH round-trip', async () => {
  const t1 = Date.UTC(2026, 10, 9, 4, 0, 0)
  const t2 = Date.UTC(2026, 10, 9, 4, 5, 30)
  const sourceChat = {
    id: 'chat-rt',
    sessionId: 'session-rt',
    title: '星野对话',
    cardName: '星野',
    createdAt: t1 - 1000,
    macroState: { userName: '阿哲' },
    mvu: { enabled: true, owner: 'official', runtime: 'magvarupdate' },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, ts: t1, sourceText: '开场正文', swipeId: 0, swipes: ['开场正文'], variables: [{ stat_data: { hp: 20 } }] },
      { role: 'user', ts: t2 - 1000, text: '推门进去' },
      { role: 'assistant', turn: 2, ts: t2, sourceText: '修改后的正文', swipeId: 1, swipes: ['旧候选', '原候选'], variables: [{ stat_data: { hp: 19 } }, { stat_data: { hp: 15 } }] },
    ],
  }
  const exported = createConversationStJsonlExport(sourceChat)
  const parsed = parseChatHistory(exported.text)
  assert.equal(parsed.userName, '阿哲')
  const targetChat = timeline.apply({ chat: { id: 'chat-2', messages: [], scriptState: null, mvu: { enabled: true, owner: 'official', runtime: 'magvarupdate' } }, intent: { kind: 'ensure' } }).chat
  const built = await buildImportedConversation(targetChat, parsed, { operationId: 'roundtrip-1', framePlan, now: 123456 })
  assert.equal(built.chat.messages.length, 3)
  assert.equal(built.chat.messages[0].ts, t1)
  assert.equal(built.chat.messages[2].ts, t2)
  assert.equal(built.chat.messages[2].text, '修改后的正文')
  assert.equal(built.chat.messages[2].variables[0].stat_data.hp, 15)
})
