import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
const tavernModernUi = loadWorkbenchUi()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

import {
  createMessageVisibility,
  isMessageHidden,
  parseMessageVisibilityCommand
} from '../tavern-plugin/lib/domain/message-visibility.js'
import { legacyMessageUid } from '../tavern-plugin/lib/domain/message-uid.js'
import { projectChatHistoryMessages } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { worldbookScanMessages } from '../tavern-plugin/lib/domain/worldbook-activation.js'
import { createHistoryRecall, renderHistoryRecall } from '../tavern-plugin/lib/domain/history-recall.js'
import { createCandidateContextReader } from '../tavern-plugin/lib/domain/candidate-context-reader.js'
import { createStoryTranscriptReader } from '../tavern-plugin/lib/domain/story-transcript-reader.js'
import { projectStoryTranscript } from '../tavern-plugin/lib/domain/story-transcript.js'
import { createPlayHandlers } from '../tavern-plugin/lib/rpc/play.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'
import { withStyleReferenceProtocol } from './helpers/style-reference-source.mjs'
import clientVm from './fixtures/client-vm.mjs'

const dataSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8').then(withStyleReferenceProtocol)
const refreshSource = await readFile(new URL('../tavern-plugin/src/client/modules/session-refresh-controller.js', import.meta.url), 'utf8')
const listSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const slashCommandsSource = await readFile(new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url), 'utf8')

function createStore(initialChat) {
  let chat = structuredClone(initialChat)
  let patchCalls = 0
  let updateCalls = 0
  return {
    get chat() { return chat },
    get patchCalls() { return patchCalls },
    get updateCalls() { return updateCalls },
    chats: {
      async forSession(sessionId) {
        return chat.sessionId === sessionId ? structuredClone(chat) : undefined
      },
      async headerForSession(sessionId) {
        if (chat.sessionId !== sessionId) return undefined
        const { messages: _messages, ...head } = chat
        return structuredClone(head)
      },
      async readSlice(chatId, indices = [], fields = []) {
        if (chat.id !== chatId) return null
        if (indices.some(i => i < 0 || i >= chat.messages.length)) return undefined
        const head = {}
        for (const field of fields) {
          if (Object.hasOwn(chat, field)) head[field] = structuredClone(chat[field])
        }
        return {
          chat: { ...head, messages: indices.map(i => structuredClone(chat.messages[i])) },
          messageCount: chat.messages.length,
          denseMessages: true
        }
      },
      async patch(chatId, revision, changes) {
        if (chat.id !== chatId || chat._storageRevision !== revision) return undefined
        patchCalls += 1
        for (const change of changes) {
          if (change.path[0] === 'messages') {
            const [, idx, key] = change.path
            if (change.op === 'set') chat.messages[idx][key] = change.value
            else if (change.op === 'delete') delete chat.messages[idx][key]
          } else if (change.op === 'set') {
            chat[change.path[0]] = change.value
          }
        }
        chat._storageRevision += 1
        return { id: chat.id, _storageRevision: chat._storageRevision }
      },
      async update(chatId, mutation) {
        if (chat.id !== chatId) return undefined
        updateCalls += 1
        const next = await mutation(structuredClone(chat))
        if (next === undefined) return undefined
        next._storageRevision = (chat._storageRevision || 0) + 1
        chat = next
        return structuredClone(chat)
      }
    }
  }
}

test('createMessageVisibility：支持快速路径隐藏/取消隐藏、幂等跳过、UID 回退与运行态拦截', async () => {
  const store = createStore({
    id: 'chat-1',
    sessionId: 'sess-1',
    mode: 'story',
    _storageRevision: 3,
    tavernHelperLifecycleRevision: 1,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白', messageUid: 'uid-0' },
      { role: 'user', turn: 2, text: '玩家输入', messageUid: 'uid-1' },
      { role: 'assistant', turn: 2, text: '抱歉，我无法创作该内容。', messageUid: 'uid-2', is_hidden: false },
      { role: 'assistant', turn: 3, text: '', placeholder: true, messageUid: 'uid-3' }
    ]
  })
  let phase = 'idle'
  const visibility = createMessageVisibility({
    chats: store.chats,
    sessions: { get: () => ({ phase: { kind: phase } }) },
    view: async () => ({ storageRevision: store.chat._storageRevision })
  })

  // 1. 快速路径隐藏 AI 回复
  const hiddenRes = await visibility.setHidden({
    sessionId: 'sess-1', role: 'assistant', messageIndex: 2, revision: 3, messageUid: 'uid-2', hidden: true
  })
  assert.equal(hiddenRes.hidden, true)
  assert.equal(hiddenRes.changed, true)
  assert.equal(store.patchCalls, 1)
  assert.equal(store.updateCalls, 0)
  assert.equal(store.chat.messages[2].tavernHidden, true)
  assert.equal(store.chat.tavernHelperLifecycleRevision, 2)

  // 2. 幂等调用不重复写入
  const noopRes = await visibility.setHidden({
    sessionId: 'sess-1', role: 'assistant', messageIndex: 2, revision: 4, messageUid: 'uid-2', hidden: true
  })
  assert.equal(noopRes.changed, false)
  assert.equal(store.patchCalls, 1)

  // 3. 索引偏移后凭 messageUid 自动回退 update 精准取消隐藏
  const unhideRes = await visibility.setHidden({
    sessionId: 'sess-1', role: 'assistant', messageIndex: 0, revision: 4, messageUid: 'uid-2', hidden: false
  })
  assert.equal(unhideRes.hidden, false)
  assert.equal(unhideRes.changed, true)
  assert.equal(unhideRes.messageIndex, 2)
  assert.equal(store.updateCalls, 1)
  assert.equal(isMessageHidden(store.chat.messages[2]), false)
  assert.equal(Object.hasOwn(store.chat.messages[2], 'tavernHidden'), false)
  assert.equal(Object.hasOwn(store.chat.messages[2], 'is_hidden'), false)

  // 4. 用户消息与开场消息均可隐藏
  const hideUser = await visibility.setHidden({
    sessionId: 'sess-1', role: 'user', messageIndex: 1, revision: store.chat._storageRevision, messageUid: 'uid-1', hidden: true
  })
  assert.equal(hideUser.hidden, true)
  assert.equal(store.chat.messages[1].tavernHidden, true)

  const hideGreeting = await visibility.setHidden({
    sessionId: 'sess-1', role: 'assistant', messageIndex: 0, revision: store.chat._storageRevision, messageUid: 'uid-0', hidden: true
  })
  assert.equal(hideGreeting.hidden, true)
  assert.equal(store.chat.messages[0].tavernHidden, true)

  // 5. 占位消息不允许隐藏
  await assert.rejects(
    visibility.setHidden({ sessionId: 'sess-1', role: 'assistant', messageIndex: 3, revision: store.chat._storageRevision, messageUid: 'uid-3', hidden: true }),
    /这条消息已变化/
  )

  // 6. 生成中不允许修改隐藏状态
  phase = 'running'
  await assert.rejects(
    visibility.setHidden({ sessionId: 'sess-1', role: 'user', messageIndex: 1, revision: store.chat._storageRevision, messageUid: 'uid-1', hidden: false }),
    /请等待当前生成完成后/
  )
})

test('LLM 请求投影、世界书扫描、历史召回与候选生成均跳过隐藏消息', async () => {
  const chat = {
    id: 'chat-filter',
    sessionId: 'sess-filter',
    mode: 'story',
    cardName: '小艾',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场设定', messageUid: 'u0' },
      { role: 'user', turn: 2, text: '正常推进', messageUid: 'u1' },
      { role: 'assistant', turn: 2, text: '正常剧情，提到青铜钥匙。', messageUid: 'u2' },
      { role: 'user', turn: 3, text: '触发禁忌词龙炎的隐藏输入', tavernHidden: true, messageUid: 'u3' },
      { role: 'assistant', turn: 3, text: '抱歉，我无法创作该内容。提到秘银盾。', tavernHidden: true, messageUid: 'u4' },
      { role: 'user', turn: 4, text: '继续', messageUid: 'u5' },
      { role: 'assistant', turn: 4, text: '被隐藏的拒绝回复', tavernHidden: true, messageUid: 'u6' }
    ]
  }

  // 1. 前台历史投影跳过所有隐藏消息，且不会因末尾隐藏回复误删上一轮 user 消息
  const projected = projectChatHistoryMessages({
    chat,
    currentTurn: 5,
    currentInputMessage: { role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'user', rpcId: 'rpc-5' } },
    rawUserText: '继续'
  })
  const projectedTexts = projected.map(m => m.content.map(b => b.text).join(''))
  assert.deepEqual(projectedTexts, ['开场设定', '正常推进', '正常剧情，提到青铜钥匙。', '继续'])

  // 2. 世界书扫描不读取隐藏消息
  const scanned = worldbookScanMessages({ chat, userText: '新输入' })
  const scannedTexts = scanned.map(m => m.text)
  assert.ok(!scannedTexts.some(t => t.includes('龙炎') || t.includes('秘银盾') || t.includes('被隐藏的拒绝回复')))
  assert.ok(scannedTexts.some(t => t.includes('青铜钥匙')))

  // 3. 历史召回工具不召回隐藏消息
  const historyRecall = createHistoryRecall()
  const recallHidden = renderHistoryRecall(historyRecall.recall({ chat, query: '秘银盾' }))
  assert.ok(!recallHidden.includes('秘银盾'))
  const recallVisible = renderHistoryRecall(historyRecall.recall({ chat, query: '青铜钥匙' }))
  assert.ok(recallVisible.includes('青铜钥匙'))

  // 4. 候选上下文读取器计算有效正向楼层数时跳过隐藏消息
  let pagedReads = 0
  const contextReader = createCandidateContextReader({
    headerForSession: async () => ({ id: 'chat-filter' }),
    readWindow: async (_id, opts) => {
      pagedReads += 1
      if (opts.before === undefined) {
        return {
          from: 3,
          revision: 1,
          chat: {
            id: 'chat-filter',
            cardDefinitionSnapshot: { name: '小艾' },
            openingWorldbookSnapshot: { version: 1 },
            messages: chat.messages.slice(3)
          }
        }
      }
      return {
        from: 0,
        revision: 1,
        chat: {
          id: 'chat-filter',
          messages: chat.messages.slice(0, 3)
        }
      }
    },
    readChat: async () => chat
  })
  const candidateChat = await contextReader.forSession('sess-filter')
  assert.equal(pagedReads, 2)
  assert.equal(candidateChat.messages.length, chat.messages.length)
})

test('story-transcript-reader 透出并归一化隐藏状态，列表按钮位置与隐藏视觉状态正确', async t => {
  const messages = [
    { role: 'assistant', greeting: true, turn: 1, text: '开场正文' },
    { role: 'user', turn: 2, text: '玩家输入一', is_hidden: true },
    { role: 'assistant', turn: 2, text: '回复正文二', tavernHidden: true }
  ]
  const readTranscript = createStoryTranscriptReader({
    readSessionMap: async () => ({ 'sess-ui': 'chat-ui' }),
    readWindow: async () => null,
    readRecentSummaries: async () => null,
    readChat: async () => ({ id: 'chat-ui', sessionId: 'sess-ui', mode: 'story', _storageRevision: 9, messages })
  })
  const result = await readTranscript('sess-ui')
  assert.equal(result.storyTranscript.messages[0].message.tavernHidden, undefined)
  assert.equal(result.storyTranscript.messages[1].message.tavernHidden, true)
  assert.equal(result.storyTranscript.messages[2].message.tavernHidden, true)

  // 挂载故事列表验证 UI 按钮顺序、标签与点击 RPC
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const roots = []
  t.after(async () => {
    for (const root of roots) await act(async () => root.unmount())
    Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act })
    dom.window.close()
  })

  const rpcCalls = []
  let mutatedCount = 0
  dom.window.addEventListener('dsh-tavern-story-mutated', () => { mutatedCount += 1 })
  const icon = name => () => React.createElement('svg', { 'data-icon': name })
  const context = vm.createContext({
    React, tavernModernUi, AbortController, console,
    window: dom.window, document: dom.window.document, CustomEvent: dom.window.CustomEvent,
    isPlayMode: mode => mode === 'story',
    useLiveTavernView: () => ({ view: { mode: 'story' } }),
    tavernMvuReceiptForTurn: () => ({ status: 'updated', changes: [1] }),
    DshUi: {
      MarkdownText: props => React.createElement('span', { className: 'md-text' }, props.text),
      Tooltip: props => props.children,
      IconEditOutlineRegular: icon('edit'), IconBranchOutlineRegular: icon('branch'),
      IconCopyOutlineRegular: icon('copy'), IconCheckOutlineRegular: icon('check'),
      writeClipboard: async () => true
    },
    rpc: async (method, args, sessionId) => {
      rpcCalls.push({ method, args, sessionId })
      return { hidden: args.hidden, changed: true, view: null }
    },
    liveTavernView: { setView: () => {} }
  })
  vm.runInContext(refreshSource, context)
  vm.runInContext(dataSource, context)
  vm.runInContext(listSource, context)

  const transcript = projectStoryTranscript({
    chat: {
      messages: [
        { role: 'user', turn: 2, text: '用户可见消息' },
        { role: 'assistant', turn: 2, text: 'AI 隐藏回复', tavernHidden: true }
      ]
    },
    from: 0,
    to: 1,
    messageCount: 2,
    revision: 5
  })
  const feature = context.createTavernStoryTranscriptFeature({
    replyActions: {
      Receipt: () => React.createElement('button', { className: 'mock-receipt' }, '24'),
      Latest: () => React.createElement('span', { className: 'mock-latest' }),
      Menu: () => React.createElement('span', { className: 'mock-menu' }),
      RollbackTo: () => null,
      Illustrate: () => null,
      IllustrationDraft: () => null,
      PluginActions: () => null
    }
  })

  const root = createRoot(dom.window.document.querySelector('main'))
  roots.push(root)
  await act(async () => {
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-ui',
      transcript,
      view: { mode: 'story' },
      helperView: { mode: 'story' },
      host: {}
    }))
  })

  const userRow = dom.window.document.querySelector('[data-role="user"]')
  const assistantRow = dom.window.document.querySelector('[data-role="assistant"]')
  assert.ok(userRow)
  assert.ok(assistantRow)

  // 用户消息操作栏顺序：隐藏 -> 编辑 -> 复制
  const userButtons = [...userRow.querySelectorAll('.dsh-tavern-story-row-actions button')].map(el => el.className)
  assert.match(userButtons[0], /dsh-tavern-story-row-hide/)
  assert.match(userButtons[1], /dsh-tavern-story-row-edit/)
  assert.match(userButtons[2], /dsh-tavern-story-row-copy/)

  // AI 消息操作栏顺序：复制 -> 编辑 -> 隐藏 -> dsh-fork-turn-actions(含变量回执)
  const assistantActionChildren = [...assistantRow.querySelectorAll('.dsh-tavern-story-row-actions :is(button, .dsh-fork-turn-actions)')].map(el => el.className)
  assert.match(assistantActionChildren[0], /dsh-tavern-story-row-copy/)
  assert.match(assistantActionChildren[1], /dsh-tavern-story-row-edit/)
  assert.match(assistantActionChildren[2], /dsh-tavern-story-row-hide/)
  assert.match(assistantActionChildren[3], /dsh-fork-turn-actions/)

  // 已隐藏 AI 行具有视觉状态与标签
  assert.equal(assistantRow.getAttribute('data-hidden'), 'true')
  assert.ok(assistantRow.classList.contains('dsh-tavern-story-hidden'))
  assert.equal(assistantRow.querySelector('.dsh-tavern-story-hidden-tag')?.textContent, '已隐藏')
  const assistantHideBtn = assistantRow.querySelector('.dsh-tavern-story-row-hide')
  assert.equal(assistantHideBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(assistantHideBtn.getAttribute('data-hidden'), 'true')
  assert.equal(assistantHideBtn.textContent, '已隐藏')

  // 点击用户消息的隐藏按钮：应调用 setMessageHidden(hidden: true) 并广播 dsh-tavern-story-mutated
  const userHideBtn = userRow.querySelector('.dsh-tavern-story-row-hide')
  assert.equal(userHideBtn.getAttribute('aria-pressed'), 'false')
  assert.doesNotMatch(userHideBtn.textContent, /已隐藏/)
  assert.match(userHideBtn.getAttribute('aria-label'), /#0/)
  assert.match(assistantHideBtn.getAttribute('aria-label'), /#1/)
  await act(async () => { userHideBtn.click() })
  assert.equal(rpcCalls.length, 1)
  assert.equal(rpcCalls[0].method, 'setMessageHidden')
  assert.equal(rpcCalls[0].sessionId, 'sess-ui')
  assert.equal(rpcCalls[0].args.role, 'user')
  assert.equal(rpcCalls[0].args.messageIndex, 0)
  assert.equal(rpcCalls[0].args.hidden, true)
  assert.equal(rpcCalls[0].args.messageUid, legacyMessageUid({ role: 'user', turn: 2, text: '用户可见消息' }, 0))
  assert.equal(mutatedCount, 1)
})

test('酒馆 /hide 与 /unhide 斜杠命令解析：单编号、区间、负索引、宏、name 与 unhide 参数', () => {
  const messages = [
    { role: 'assistant', greeting: true, turn: 1, text: '开场' },
    { role: 'user', turn: 2, text: '玩家一' },
    { role: 'assistant', turn: 2, text: '回复一' },
    { role: 'user', turn: 3, text: '玩家二' },
    { role: 'assistant', turn: 3, text: '回复二' }
  ]

  // 单编号与负索引
  assert.deepEqual(parseMessageVisibilityCommand('2', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 2, end: 2 })
  assert.deepEqual(parseMessageVisibilityCommand('-1', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 4, end: 4 })

  // 范围（正向、反序、开放、负端点、超界 clamp）
  assert.deepEqual(parseMessageVisibilityCommand('1-3', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 1, end: 3 })
  assert.deepEqual(parseMessageVisibilityCommand('3 - 1', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 1, end: 3 })
  assert.deepEqual(parseMessageVisibilityCommand('2-', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 2, end: 4 })
  assert.deepEqual(parseMessageVisibilityCommand('0--2', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 0, end: 3 })
  assert.deepEqual(parseMessageVisibilityCommand('1-99', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 1, end: 4 })

  // 宏替换
  assert.deepEqual(parseMessageVisibilityCommand('0-{{lastMessageId}}', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 0, end: 4 })
  assert.deepEqual(parseMessageVisibilityCommand('{{lastUserMessageId}}', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 3, end: 3 })
  assert.deepEqual(parseMessageVisibilityCommand('{{lastCharMessageId}}', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: false, start: 4, end: 4 })

  // 命名参数 name 与 unhide
  assert.deepEqual(parseMessageVisibilityCommand('name="小 艾" 0-3', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '小 艾', all: false, start: 0, end: 3 })
  assert.deepEqual(parseMessageVisibilityCommand('unhide=true 1-2', { defaultHidden: true, messages }),
    { hidden: false, nameFilter: '', all: false, start: 1, end: 2 })

  // 无参与 all
  assert.deepEqual(parseMessageVisibilityCommand('', { defaultHidden: false, messages }),
    { hidden: false, nameFilter: '', all: true, start: 0, end: 4 })
  assert.deepEqual(parseMessageVisibilityCommand('all', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: '', all: true, start: 0, end: 4 })
  assert.deepEqual(parseMessageVisibilityCommand('name=user', { defaultHidden: true, messages }),
    { hidden: true, nameFilter: 'user', all: true, start: 0, end: 4 })

  // 错误用法
  assert.throws(() => parseMessageVisibilityCommand('', { defaultHidden: true, messages }), /用法：\/hide/)
  assert.throws(() => parseMessageVisibilityCommand('10', { defaultHidden: true, messages }), /超出范围/)
  assert.throws(() => parseMessageVisibilityCommand('name="未闭合', { defaultHidden: true, messages }), /引号未闭合/)
  assert.throws(() => parseMessageVisibilityCommand('foo=bar 1', { defaultHidden: true, messages }), /不支持的参数/)
})

test('createMessageVisibility.setHiddenRange：批量隐藏/取消隐藏并联动 LLM 上下文投影', async () => {
  const store = createStore({
    id: 'chat-cmd',
    sessionId: 'sess-cmd',
    mode: 'story',
    cardName: '爱丽丝',
    macroState: { userName: '旅行者' },
    _storageRevision: 1,
    tavernHelperLifecycleRevision: 0,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白', messageUid: 'c0' },
      { role: 'user', turn: 2, text: '第一句输入', messageUid: 'c1' },
      { role: 'assistant', turn: 2, text: '第一段回复', messageUid: 'c2' },
      { role: 'user', turn: 3, text: '第二句输入', messageUid: 'c3' },
      { role: 'assistant', turn: 3, text: '第二段回复', messageUid: 'c4' }
    ]
  })
  const visibility = createMessageVisibility({
    chats: store.chats,
    sessions: { get: () => ({ phase: { kind: 'idle' } }) },
    view: async () => ({ storageRevision: store.chat._storageRevision })
  })

  // /hide 1-3
  const r1 = await visibility.setHiddenRange({ sessionId: 'sess-cmd', rawInput: '1-3', hidden: true })
  assert.equal(r1.changedCount, 3)
  assert.deepEqual(r1.indices, [1, 2, 3])
  assert.match(r1.text, /已隐藏 3 条消息（#1–#3）/)
  assert.equal(store.chat.tavernHelperLifecycleRevision, 1)

  // 验证发给 LLM 的历史只剩 #0 与 #4
  const afterHide = projectChatHistoryMessages({ chat: store.chat, currentTurn: 4 })
  assert.deepEqual(afterHide.map(m => m.content.map(b => b.text).join('')), ['开场白', '第二段回复'])

  // /unhide name=旅行者（仅恢复玩家消息 #1 与 #3）
  const r2 = await visibility.setHiddenRange({ sessionId: 'sess-cmd', rawInput: 'name=旅行者', hidden: false })
  assert.equal(r2.matchedCount, 2)
  assert.equal(r2.changedCount, 2)
  assert.deepEqual(r2.indices, [1, 3])
  assert.equal(isMessageHidden(store.chat.messages[1]), false)
  assert.equal(isMessageHidden(store.chat.messages[2]), true)
  assert.equal(isMessageHidden(store.chat.messages[3]), false)

  // /unhide（无参恢复全部剩余隐藏消息 #2）
  const r3 = await visibility.setHiddenRange({ sessionId: 'sess-cmd', rawInput: '', hidden: false })
  assert.equal(r3.changedCount, 1)
  assert.equal(isMessageHidden(store.chat.messages[2]), false)

  // 再次 /unhide 幂等，不触发新的 update 写入
  const prevUpdates = store.updateCalls
  const r4 = await visibility.setHiddenRange({ sessionId: 'sess-cmd', rawInput: '', hidden: false })
  assert.equal(r4.changedCount, 0)
  assert.match(r4.text, /已全部处于可见状态/)
  assert.equal(store.chat._storageRevision, r3.revision)
  assert.equal(store.updateCalls, prevUpdates + 1)

  // 全部恢复后发给 LLM 的历史完整包含 5 条消息
  const afterUnhide = projectChatHistoryMessages({ chat: store.chat, currentTurn: 4 })
  assert.deepEqual(afterUnhide.map(m => m.content.map(b => b.text).join('')), ['开场白', '第一句输入', '第一段回复', '第二句输入', '第二段回复'])
})

test('脚本触发 /hide 与 /unhide 走静默 RPC（setMessagesHiddenRange），不经宿主 commands.execute 写入回显节点', async () => {
  const rpcRequests = []
  const fakeFetch = async (url, init) => {
    const method = String(url).replace(/^\/api\/dsh-tavern\//, '')
    const args = JSON.parse(String(init?.body || '{}'))
    rpcRequests.push({ url, method, args })
    if (method === 'setMessagesHiddenRange') {
      const action = args.hidden ? '隐藏' : '取消隐藏'
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({
          ok: true,
          hidden: args.hidden,
          matchedCount: 1,
          changedCount: 1,
          indices: [4],
          text: `已${action}第 #4 条消息`,
          view: { storageRevision: rpcRequests.length }
        })
      }
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ ok: true })
    }
  }

  let descriptor
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { descriptor = value } }, setTimeout, clearTimeout },
    console,
    fetch: fakeFetch,
    performance,
    setTimeout,
    clearTimeout
  }
  clientVm.runInNewContext(clientSource, sandbox)
  const client = descriptor.factory(() => ({}))

  const hostCommandCalls = []
  const mutatedEvents = []
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  dom.window.addEventListener('dsh-tavern-story-mutated', event => mutatedEvents.push(event.detail?.sessionId))

  const ctx = {
    sessions: { scope: () => null, binding: () => null },
    get: () => null,
    remote: {
      commands: {
        execute: async (...args) => {
          hostCommandCalls.push(args)
          return { result: { kind: 'success', text: 'host-command' } }
        }
      }
    }
  }
  const executeSlash = client.createTavernFrameSlashExecutor(ctx, dom.window)

  // 通过 ST 兼容层执行单条、多段管道、命名参数与 pipe 透传
  const stWin = {}
  vm.runInNewContext(`${slashCommandsSource}\nthis.installStSlashCommands = installStSlashCommands`, stWin)
  stWin.installStSlashCommands({
    window: stWin,
    fallbackTriggerSlash: line => executeSlash(line, 'sess-silent')
  })

  const resPipe = await stWin.triggerSlash('/hide 4 | /unhide 4')
  assert.equal(resPipe, '已取消隐藏第 #4 条消息')

  await stWin.triggerSlash('/hide name=旅行者 1-3')
  await stWin.triggerSlash('/pass 4 | /hide')

  assert.equal(hostCommandCalls.length, 0, '脚本触发 /hide 与 /unhide 不应调用宿主 commands.execute')
  assert.deepEqual(
    rpcRequests
      .filter(item => item.method === 'setMessagesHiddenRange')
      .map(item => ({ method: item.method, rawInput: item.args.rawInput, hidden: item.args.hidden })),
    [
      { method: 'setMessagesHiddenRange', rawInput: '4', hidden: true },
      { method: 'setMessagesHiddenRange', rawInput: '4', hidden: false },
      { method: 'setMessagesHiddenRange', rawInput: 'name=旅行者 1-3', hidden: true },
      { method: 'setMessagesHiddenRange', rawInput: '4', hidden: true }
    ]
  )
  assert.deepEqual(mutatedEvents, ['sess-silent', 'sess-silent', 'sess-silent', 'sess-silent'])
})

test('Play RPC setMessagesHiddenRange 与模板命令 executeTemplateHostCommand 静默更新可见性', async () => {
  const store = createStore({
    id: 'chat-rpc-vis',
    sessionId: 'sess-rpc-vis',
    mode: 'story',
    _storageRevision: 1,
    tavernHelperLifecycleRevision: 0,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白', messageUid: 'm0' },
      { role: 'user', turn: 2, text: '输入一', messageUid: 'm1' },
      { role: 'assistant', turn: 2, text: '回复一', messageUid: 'm2' }
    ]
  })
  const visibility = createMessageVisibility({
    chats: store.chats,
    sessions: { get: () => ({ phase: { kind: 'idle' } }) },
    view: async () => ({ storageRevision: store.chat._storageRevision })
  })
  const cancelled = []
  const timelineEvents = []
  const hostCommandCalls = []
  const str = value => (typeof value === 'string' ? value : (value == null ? '' : String(value)))

  const playHandlers = createPlayHandlers({
    autoChoices: { cancel: id => cancelled.push(id) },
    messageVisibility: visibility,
    notifyPluginTimeline: (id, kind, opts) => timelineEvents.push({ id, kind, opts }),
    str
  })
  const r1 = await playHandlers.setMessagesHiddenRange({ sessionId: 'sess-rpc-vis', rawInput: '2', hidden: true })
  assert.equal(r1.changedCount, 1)
  assert.equal(isMessageHidden(store.chat.messages[2]), true)
  assert.equal(timelineEvents.length, 1)

  // 重复隐藏幂等：不再触发 timeline 通知
  const r2 = await playHandlers.setMessagesHiddenRange({ sessionId: 'sess-rpc-vis', rawInput: '2', hidden: true })
  assert.equal(r2.changedCount, 0)
  assert.equal(timelineEvents.length, 1)

  const templateHandlers = createTemplateHandlers({
    agentRegistry: { get: () => ({ id: 'sess-rpc-vis' }) },
    autoChoices: { cancel: id => cancelled.push(id) },
    commands: { execute: async (...args) => { hostCommandCalls.push(args); return { result: { kind: 'success', text: 'host' } } } },
    messageVisibility: visibility,
    notifyPluginTimeline: (id, kind, opts) => timelineEvents.push({ id, kind, opts }),
    str
  })
  const t1 = await templateHandlers.executeTemplateHostCommand({ sessionId: 'sess-rpc-vis', text: '/unhide 2' }, 'executeTemplateHostCommand', true)
  assert.match(t1.pipe, /已取消隐藏第 #2 条消息/)
  assert.equal(isMessageHidden(store.chat.messages[2]), false)
  assert.equal(hostCommandCalls.length, 0, '服务端模板执行 /hide 与 /unhide 不应调用宿主 commands.execute')
  assert.equal(timelineEvents.length, 2)
  assert.deepEqual(cancelled, ['sess-rpc-vis', 'sess-rpc-vis', 'sess-rpc-vis'])
})
