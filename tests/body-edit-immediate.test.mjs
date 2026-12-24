import assert from 'node:assert/strict'
import test from 'node:test'
import { createBodyEditor } from '../tavern-plugin/lib/domain/body-editor.js'
import {
  createRegenerationRecovery, collectStoryEditsDuringRegeneration, applyStoryEditsDuringRegeneration
} from '../tavern-plugin/lib/domain/regeneration-recovery.js'
import { legacyMessageUid } from '../tavern-plugin/lib/domain/message-uid.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

function playFixture({ running = true } = {}) {
  const timeline = createStoryTimeline()
  let chat = {
    id: 'chat', sessionId: 'sess', mode: 'story', _storageRevision: 1,
    timeline: { branchId: 'branch', revision: 0 },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'greeting', text: '开场', sourceText: '开场' },
      { role: 'user', turn: 2, messageUid: 'u2', text: '行动', sourceText: '行动' },
      { role: 'assistant', turn: 2, messageUid: 'a2', text: '原正文', sourceText: '原正文', swipes: ['原正文'], swipeId: 0 }
    ]
  }
  chat = timeline.apply({ chat, intent: { kind: 'body.begin', turn: 3, userText: '再来' } }).chat
  const operation = Object.values(chat.timeline.operations).find(entry => entry.kind === 'body')
  chat.messages.push({ role: 'user', turn: 3, placeholder: true, text: '再来', sourceText: '再来' })
  chat.messages.push({ role: 'assistant', turn: 3, placeholder: true, text: '', sourceText: '' })
  const agent = { phase: { kind: running ? 'running' : 'idle' }, session: null }
  const editor = createBodyEditor({
    chatBackedPlay: true,
    chats: {
      forSession: async () => structuredClone(chat),
      update: async (_id, fn) => {
        const next = fn(structuredClone(chat))
        chat = { ...next, _storageRevision: chat._storageRevision + 1 }
        return structuredClone(chat)
      }
    },
    sessions: { get: () => agent, flush: async () => { throw new Error('不得 flush 原生 session') } },
    timeline,
    activity: () => ({ busy: false }),
    project: async text => ({ sessionText: text, displayText: text, displayMode: 'markdown' }),
    present: async value => value
  })
  return { editor, agent, timeline, operation, get chat() { return chat } }
}

test('生成中编辑旧正文与玩家输入立刻写进权威 Chat，不排队也不作废本轮', async () => {
  const h = playFixture()
  const body = await h.editor.read('sess', { messageIndex: 2, revision: h.chat._storageRevision, messageUid: 'a2', role: 'assistant' })
  const saved = await h.editor.save('sess', {
    messageIndex: 2, revision: h.chat._storageRevision, messageUid: 'a2', role: 'assistant', token: body.token, texts: ['立刻改的正文']
  })
  assert.equal(saved.queued, undefined)
  assert.equal(h.chat.messages[2].text, '立刻改的正文')
  assert.equal(h.chat.timeline.revision, 0, '在飞的本轮绑定的是原剧情版本')

  const input = await h.editor.readUser('sess', { messageIndex: 1, revision: h.chat._storageRevision, messageUid: 'u2', role: 'user' })
  await h.editor.saveUser('sess', {
    messageIndex: 1, revision: h.chat._storageRevision, messageUid: 'u2', role: 'user', token: input.token, texts: ['立刻改的输入']
  })
  assert.equal(h.chat.messages[1].text, '立刻改的输入')
  assert.equal(h.chat.timeline.revision, 0)

  const completed = h.timeline.complete({
    chat: h.chat, operationId: h.operation.id, basedOn: h.operation.basedOn, outcome: { status: 'success' }, apply() {}
  })
  assert.equal(completed.value.status, 'committed', '玩家改旧楼层不会让正在生成的这一轮变成过期结果')
})

test('重新生成期间保存的历史编辑会合并回候选提交', async () => {
  let chat = {
    id: 'chat', mode: 'story', _storageRevision: 3,
    timeline: { branchId: 'branch', revision: 4 },
    messages: [
      { role: 'user', turn: 2, text: '原输入', sourceText: '原输入' },
      { role: 'assistant', turn: 2, text: '替换前的正文', sourceText: '替换前的正文', swipes: ['替换前的正文'], swipeId: 0 }
    ],
    regenInProgress: true,
    regenRecovery: { id: 'op', phase: 'prepared' }
  }
  const originalChat = structuredClone(chat)
  const candidate = structuredClone(originalChat)
  candidate.messages[1] = { role: 'assistant', turn: 2, text: '重新生成的正文', sourceText: '重新生成的正文', swipes: ['重新生成的正文'], swipeId: 0 }
  // The player saved an old input while the candidate was running.
  chat.messages[0].text = '中途改的输入'
  chat.messages[0].sourceText = '中途改的输入'

  const recovery = createRegenerationRecovery({
    chats: {
      update: async (_id, fn) => {
        chat = await fn(structuredClone(chat))
        return structuredClone(chat)
      }
    },
    timeline: createStoryTimeline(),
    isActive: () => false,
    chatBackedPlay: true
  })
  const attempt = recovery.attempt({
    originalChat, session: {}, sessionId: 'chat', operationId: 'op', eventStart: 0,
    replacingTurn: null, assistantIndex: 1, inputIndex: 0, provider: true
  })
  await attempt.commit({
    projection: { kind: 'chat-only' },
    apply(current) { current.messages = structuredClone(candidate.messages) }
  })
  assert.equal(chat.messages[0].text, '中途改的输入', '提交候选不能把玩家刚保存的输入写回旧文字')
  assert.equal(chat.messages[1].text, '重新生成的正文')
})

test('不经过故事行索引的正文与输入编辑在 Chat-backed 下也立即生效', async () => {
  const h = playFixture()
  const body = await h.editor.read('sess')
  assert.equal(body.parts.filter(part => part.kind === 'text')[0].text, '原正文')
  await h.editor.save('sess', { token: body.token, texts: ['改过的最近正文'] })
  assert.equal(h.chat.messages[2].text, '改过的最近正文')
  assert.equal(h.chat.timeline.revision, 0)

  const input = await h.editor.readUser('sess', { turn: 2 })
  await h.editor.saveUser('sess', { token: input.token, turn: 2, texts: ['改过的输入'] })
  assert.equal(h.chat.messages[1].text, '改过的输入')
  assert.equal(h.chat.timeline.revision, 0)
})

test('重生成期间旧行补上的 legacy UID 仍能识别玩家改过的正文', () => {
  const original = { messages: [{ role: 'user', turn: 2, text: '原输入' }] }
  const acquired = legacyMessageUid(original.messages[0], 0)
  const edited = { messages: [{ role: 'user', turn: 2, text: '改过的输入', messageUid: acquired }] }
  const edits = collectStoryEditsDuringRegeneration(original, edited)
  assert.equal(edits.length, 1)
  const committed = { messages: [{ role: 'user', turn: 2, text: '原输入' }] }
  applyStoryEditsDuringRegeneration(edits, committed)
  assert.equal(committed.messages[0].text, '改过的输入')
})
