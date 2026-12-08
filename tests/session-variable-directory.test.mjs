import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ensureSessionVariableDirectory,
  projectVariableDirectorySection,
  sessionVariableDirectorySection,
  variableDirectoryOpen
} from '../tavern-plugin/lib/domain/session-variable-directory.js'
import { sessionStablePrefixSections } from '../tavern-plugin/lib/domain/session-stable-prefix.js'

function nativeSession(id = 's') {
  const events = []
  return { id, events, append(type, data) { const event = { seq: events.length, type, data }; events.push(event); return event } }
}
const mvuChat = statData => ({ mode: 'story', messages: [
  { role: 'assistant', greeting: true, swipeId: 0, variables: [{}] },
  { role: 'user', swipeId: 0, variables: [statData ? { stat_data: statData } : {}] }
] })

test('the variable directory freezes only before the first request: later stat_data never changes the system prompt', () => {
  const late = nativeSession()
  assert.equal(ensureSessionVariableDirectory(late, mvuChat(null)), null)
  late.append('request/header', { header: {} })
  // The opening variables arrive after the first reply was generated under a prompt without them.
  assert.equal(variableDirectoryOpen(late), false)
  assert.equal(ensureSessionVariableDirectory(late, mvuChat({ 特工: { 姓名: '' } })), null)
  assert.equal(sessionVariableDirectorySection(late), null)

  const early = nativeSession()
  assert.ok(ensureSessionVariableDirectory(early, mvuChat({ 特工: { 姓名: '' } })))
  assert.match(sessionVariableDirectorySection(early).text, /"\/特工\/姓名"/)
  assert.equal(variableDirectoryOpen(early), false)
})

test('删楼或重生成后投影变量目录：正常推进保持原对象不变，幽灵路径被剔除且无前置变量时省略目录', () => {
  const session = nativeSession('s-ghost')
  const dirtyChat = {
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, swipeId: 0, variables: [{}] },
      { role: 'user', swipeId: 0, text: '原著长文' },
      {
        role: 'assistant',
        swipeId: 0,
        messageUid: 'msg-a1',
        variables: [{ stat_data: { 人物: { 兰婶: { 状态: '在家' }, 阿成: { 身份: '小工' }, 二勇: { 身份: '表弟' } } } }]
      }
    ]
  }
  assert.ok(ensureSessionVariableDirectory(session, dirtyChat))
  const frozen = sessionVariableDirectorySection(session)
  assert.match(frozen.text, /\/人物\/阿成/)
  assert.match(frozen.text, /\/人物\/二勇/)

  // 1. 正常向前游玩（原冻结路径均存在，还新增了新角色）：返回完全同一个 section 对象，不破坏 Prompt Cache
  const forwardChat = {
    mode: 'story',
    messages: [
      ...dirtyChat.messages,
      {
        role: 'assistant',
        swipeId: 0,
        variables: [{ stat_data: { 人物: { 兰婶: { 状态: '出门' }, 阿成: { 身份: '小工' }, 二勇: { 身份: '表弟' }, 新角色: { 身份: '路人' } } } }]
      }
    ]
  }
  assert.strictEqual(projectVariableDirectorySection(frozen, forwardChat), frozen)

  // 2. 重生成目标楼层（msg-a1）且前序楼层保留了兰婶但没有阿成、二勇：剔除幽灵角色，保留兰婶
  const partialRewindChat = {
    mode: 'story',
    regenInProgress: true,
    regenRecovery: { targetMessageUid: 'msg-a1', unansweredTail: false },
    messages: [
      { role: 'assistant', greeting: true, swipeId: 0, variables: [{ stat_data: { 人物: { 兰婶: { 状态: '初始' } } } }] },
      { role: 'user', swipeId: 0, text: '原著长文' },
      { role: 'assistant', swipeId: 0, messageUid: 'msg-a1', placeholder: true, regenerationDiscarded: true, variables: [{ stat_data: { 人物: { 阿成: { 身份: '小工' } } } }] }
    ]
  }
  const filtered = projectVariableDirectorySection(frozen, partialRewindChat)
  assert.ok(filtered)
  assert.match(filtered.text, /\/人物\/兰婶/)
  assert.doesNotMatch(filtered.text, /阿成|二勇/)

  // 3. 重生成目标楼层之前完全没有任何 stat_data：整个幽灵目录被省略
  const emptyBeforeRegenChat = {
    mode: 'story',
    regenInProgress: true,
    regenRecovery: { targetMessageUid: 'msg-a1', unansweredTail: false },
    messages: [
      { role: 'assistant', greeting: true, swipeId: 0, variables: [{}] },
      { role: 'user', swipeId: 0, text: '原著长文' },
      { role: 'user', swipeId: 0, text: '生成五个if线' },
      { role: 'assistant', swipeId: 0, messageUid: 'msg-a1', placeholder: true, regenerationDiscarded: true }
    ]
  }
  assert.equal(projectVariableDirectorySection(frozen, emptyBeforeRegenChat), null)
  const prefixSections = sessionStablePrefixSections(session, '', emptyBeforeRegenChat)
  assert.equal(prefixSections.some(item => item.name === 'tavern:variable-directory'), false)

  // 4. 首次冻结目录时若正处于重生成状态，不得抓取重生成目标楼层或隐藏楼层上的 stat_data
  const freshSession = nativeSession('s-fresh')
  const regenWithHidden = {
    mode: 'story',
    regenInProgress: true,
    regenRecovery: { targetMessageUid: 'msg-target', unansweredTail: false },
    messages: [
      { role: 'assistant', greeting: true, swipeId: 0, variables: [{}] },
      { role: 'assistant', swipeId: 0, tavernHidden: true, variables: [{ stat_data: { 人物: { 隐藏幽灵: { 状态: '无' } } } }] },
      { role: 'assistant', swipeId: 0, messageUid: 'msg-target', variables: [{ stat_data: { 人物: { 阿成: { 身份: '旧回复' } } } }] }
    ]
  }
  assert.equal(ensureSessionVariableDirectory(freshSession, regenWithHidden), null)
})
