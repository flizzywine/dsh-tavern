import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'
import { createNativePlayOrchestrationStrategy } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { useNativeTools } from '../tavern-plugin/lib/host/tools.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'
import { createTavernConversationRegistry } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'

test('插件工作台从已保存的任务装配真实宿主请求', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const requests = []
  const identities = new Map([
    ['test-image-workbench', { runtimeName: 'test-image-workbench', origin: 'global' }],
    ['bound-card', { runtimeName: 'bound-card', origin: 'card' }]
  ])
  const api = createTavernPluginApi({
    runningUserPlugins: identities,
    cardScope: async () => new Map([['bound-card', { cards: ['cards/test.json'] }]])
  })
  const workbenchTaskForChat = api.workbenchTasks.forChat
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    assembleStablePrefix: false, workbenchTaskForChat,
    async *modelStream(input) {
      requests.push(structuredClone(input))
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '好。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  t.after(() => h.dispose())
  const errors = []
  h.ctx.on('agent/error', payload => errors.push(payload.error?.stack || JSON.stringify(payload)))
  await useNativeTools(h.target.agent.ctx)
  h.ctx.provide('tavern', api.service)
  let instruction = '第一版 {{literal}}'
  let allowed = ['render_picture', 'locked_picture']
  const fiber = h.ctx.plugin({ name: 'test-image-workbench', inject: ['tavern'], apply({ tavern }) {
    assert.equal(tavern.capabilities.workbenchTask, 1)
    tavern.workbenchTask({
      id: 'image', label: '生图模式', description: '整理素材和出图', order: 25,
      intro: ({ card, resources }) => `给${card.name}生图，已关联 ${resources.length} 个素材。`,
      inherit: { cardReference: false, workspace: false, memory: false },
      system: ({ tools }) => instruction + ':' + tools.map(tool => tool.name).join(','),
      tools: () => allowed
    })
  } })
  await fiber.await()
  await h.ctx.plugin({ name: 'bound-card', inject: ['tavern'], apply({ tavern }) {
    tavern.workbenchTask({ id: 'image', label: '卡内入口' })
  } }).await()

  const task = 'test-image-workbench/image'
  const initialization = h.open()
  const start = { ...h.input, mode: 'card' }
  await assert.rejects(initialization.start({ ...start, cardTask: 'bound-card/image' }), /工作台任务不可用/)
  const original = await initialization.start({ ...start, cardTask: task })
  h.open()
  const readChat = () => h.persistence.read(original.id)
  assert.equal((await readChat()).task, task)
  const rpc = createCardHandlers({ pluginApi: api, str: String, cardTaskPrompts: {},
    chatForSession: id => id === original.sessionId ? readChat() : undefined })
  assert.deepEqual(await rpc.listWorkbenchTasks(), { tasks: [{ task, label: '生图模式', description: '整理素材和出图', order: 25 }] })
  assert.deepEqual(await rpc.getCardTaskPrompt({ task, sessionId: original.sessionId }), {
    task, text: '给角色生图，已关联 0 个素材。', workbench: true
  })
  await assert.rejects(rpc.getCardTaskPrompt({ task, sessionId: 'other' }), /未知卡片任务/)

  for (const name of ['render_picture', 'locked_picture', 'tavern_read_card']) h.ctx.tools.register({
    name, description: name, parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: value => value }, execute: async () => 'ok'
  })
  const foregroundStrategies = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'card', filterMessages: messages => messages, prepareTurn: async () => ({}),
    visibleTools: async () => ['tavern_read_card'], controlledToolNames: new Set(['tavern_read_card']),
    pluginToolsUnlocked: (_id, names) => names.filter(name => name !== 'locked_picture'),
    cardPersonaText: () => 'WORKBENCH_PERSONA', workspaceContext: () => 'WORKBENCH_RESOURCES'
  })
  const ctx = { tools: h.ctx.tools, llm: h.ctx.llm, on(name, listener, options) {
    if (['system-prompt/assemble', 'agent/pre-step', 'llm/stream', 'tools/pre-execute'].includes(name)) return h.ctx.on(name, listener, options)
  } }
  const backgroundAgentRunner = { owns: () => false }
  let recalls = 0
  registerTurnLifecycleHooks({ ctx, foregroundStrategies, backgroundAgentRunner, hookChatForSession: readChat,
    turnOrchestrator: { modeFor: async () => 'card' }, ensureNativeSystemPrefix: async () => {},
    foregroundHandoff: { awaitOpening: async () => {} }, publishResourceWorkspace: async () => null,
    runtimePrompt: () => '', sessionStore: h.ctx.sessions, workbenchTaskForChat })
  registerRequestHooks({ ctx, foregroundStrategies, backgroundAgentRunner, chatForSession: readChat, sessionStore: h.ctx.sessions,
    workbenchTaskForChat, requestIdForMessages: () => '', tavernRetryLimiter: { handle() {} },
    cardMemory: { appendRecall({ decision }) { recalls++; return decision } } })

  await h.continueInPlace()
  instruction = '第二版'
  allowed = []
  await h.continueInPlace()
  assert.deepEqual(errors, [])
  assert.equal(recalls, 0)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(request => (request.tools || []).map(tool => tool.name)), [['render_picture'], []])
  const system = requests.map(request => request.messages.filter(message => message.role === 'system')
    .flatMap(message => message.content.map(block => block.text)).join('\n'))
  const latestSystem = requests.map(request => request.messages.filter(message => message.role === 'system').at(-1)?.content.map(block => block.text).join('\n') || '')
  assert.match(system[0], /第一版 \{\{literal\}\}:render_picture/)
  assert.match(latestSystem[1], /第二版:/)
  assert.doesNotMatch(latestSystem[1], /第一版/)
  for (const text of system) {
    assert.match(text, /WORKBENCH_PERSONA/)
    assert.doesNotMatch(text, /WORKBENCH_RESOURCES|不可丢失的固定背景|Fixture card special instruction|Fixture constant worldbook/)
  }

  await fiber.dispose()
  assert.deepEqual(await rpc.listWorkbenchTasks(), { tasks: [] })
  await assert.rejects(workbenchTaskForChat(await readChat()), /工作台任务不可用/)
})

test('插件任务开场按原文预填，留空时保留现有草稿', async () => {
  const source = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  let text = '  生图要求\n'
  let draft = '已有草稿'
  const input = { setDraft: value => { draft = value } }
  const ctx = vm.createContext({
    ctx: { sessions: { scope: id => id }, get: () => ({ input: { for: () => input } }) },
    rpc: async (method, { task }, sessionId) => {
      assert.equal(method, 'getCardTaskPrompt')
      assert.equal(task, 'test-image-workbench/image')
      assert.equal(sessionId, 'game')
      return { workbench: true, text }
    }
  })
  vm.runInContext(sourceFunction(source, 'injectTaskPrompt'), ctx)
  const inject = () => ctx.injectTaskPrompt('game', 'test-image-workbench/image', '生图模式', null, [])
  await inject()
  assert.equal(draft, text)
  text = ''
  await inject()
  assert.equal(draft, '  生图要求\n')
})

test('修改人物卡任务仅插入人物卡缩略图引用芯片并聚焦，不注入额外介绍文案', async () => {
  const source = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  let draft = ''
  let focused = false
  let rpcCalled = false
  const input = {
    draftEditor: {},
    state: { getSnapshot: () => ({ draft: '' }) },
    setDraft: value => { draft = value },
    focus: () => { focused = true }
  }
  const ctx = vm.createContext({
    ctx: { sessions: { scope: id => id }, get: () => ({ input: { for: () => input } }) },
    rpc: async () => { rpcCalled = true; return { text: '<card_edit>ignored</card_edit>' } }
  })
  vm.runInContext(sourceFunction(source, 'injectTaskPrompt'), ctx)
  await ctx.injectTaskPrompt('wb-1', 'edit', '修改人物卡', { path: 'cards/林栖.json', name: '林栖' }, [])
  assert.equal(rpcCalled, false)
  assert.equal(focused, true)
  assert.deepEqual(JSON.parse(JSON.stringify(draft)), {
    text: '@"cards/林栖.json" ',
    references: [{
      source: 'tavern-card-ref',
      ref: 'cards/林栖.json',
      label: '林栖',
      clipboardText: '@"cards/林栖.json"',
      offset: 0,
      length: '@"cards/林栖.json"'.length
    }]
  })
})

test('workbenchTask 支持 modeTab 顶层模式校验、状态发布与会话摘要 task 透传', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const publishedSignals = []
  const identities = new Map([
    ['novel-reader', { runtimeName: 'novel-reader', origin: 'global' }],
    ['bound-card', { runtimeName: 'bound-card', origin: 'card' }]
  ])
  const api = createTavernPluginApi({
    runningUserPlugins: identities,
    cardScope: async () => new Map([['bound-card', { cards: ['cards/test.json'] }]]),
    resolveGame: async () => null,
    resolveGalleryContext: async id => id === 'reading-session' ? { sessionId: id, cardPath: '' } : null,
    publishState: (...args) => publishedSignals.push(args)
  })
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    assembleStablePrefix: false,
    workbenchTaskForChat: api.workbenchTasks.forChat
  })
  t.after(() => h.dispose())
  h.ctx.provide('tavern', api.service)

  let globalTavern, cardTavern
  const fiber = h.ctx.plugin({ name: 'novel-reader', inject: ['tavern'], apply({ tavern }) {
    globalTavern = tavern
    assert.equal(tavern.capabilities.workbenchModeTab, 1)
    assert.throws(() => tavern.workbenchTask({ id: 'bad1', label: '坏', modeTab: '阅读' }), /modeTab 必须是对象/)
    assert.throws(() => tavern.workbenchTask({ id: 'bad2', label: '坏', modeTab: { label: '' } }), /modeTab\.label/)
    assert.throws(() => tavern.workbenchTask({ id: 'bad3', label: '坏', modeTab: { label: '阅读', panelId: 'bad/panel' } }), /modeTab\.panelId/)
    tavern.workbenchTask({
      id: 'reading',
      label: '阅读模式',
      description: '边读小说边和 AI 对话',
      order: 20,
      modeTab: { label: '阅读', panelId: 'reader' },
      inherit: { persona: false, cardReference: false, workspace: false, memory: false }
    })
  } })
  await fiber.await()
  await h.ctx.plugin({ name: 'bound-card', inject: ['tavern'], apply({ tavern }) {
    cardTavern = tavern
  } }).await()

  const rpc = createCardHandlers({ pluginApi: api, str: String, cardTaskPrompts: {}, chatForSession: () => undefined })
  assert.deepEqual(await rpc.listWorkbenchTasks(), {
    tasks: [{
      task: 'novel-reader/reading',
      label: '阅读模式',
      description: '边读小说边和 AI 对话',
      order: 20,
      modeTab: {
        label: '阅读',
        newLabel: '＋ 新建阅读对话',
        historyLabel: '阅读历史',
        emptyNoun: '阅读对话',
        order: 20,
        panelId: 'reader',
        panelTabId: 'tavern-plugin:novel-reader:reader'
      }
    }]
  })

  // 全局插件可在顶层模式 / 工作台会话里通过 publishState 推送给侧栏面板；卡内插件仍被拒绝。
  await globalTavern.publishState({ gameId: 'reading-session', name: 'reader', data: { page: 3 } })
  assert.deepEqual(publishedSignals, [['reading-session', 'novel-reader', 'reader']])
  assert.deepEqual(await api.pluginState('reading-session', 'novel-reader', 'reader'), { page: 3 })
  await assert.rejects(cardTavern.publishState({ gameId: 'reading-session', name: 'reader', data: { page: 1 } }), /卡内插件/)

  // 会话注册表在摘要与列表中保留 task 字段，供左侧栏按插件模式分流历史。
  let links = {}
  let index = { chats: [] }
  const chats = new Map()
  const registry = createTavernConversationRegistry({
    store: {
      async readLinks() { return structuredClone(links) },
      async updateLinks(fn) { const next = await fn(structuredClone(links)); if (next !== undefined) links = next },
      async readIndex() { return structuredClone(index) },
      async updateIndex(fn) { const next = await fn(structuredClone(index)); if (next !== undefined) index = next },
      async readChat(id) { return chats.has(id) ? structuredClone(chats.get(id)) : undefined },
      async writeChat(chat) { chats.set(chat.id, structuredClone(chat)) },
      async removeChat(id) { chats.delete(id) }
    }
  })
  await registry.publish({ id: 'chat-r1', sessionId: 'reading-session', mode: 'card', task: 'novel-reader/reading', cardName: '未命名角色', title: '三体伴读', createdAt: 1000, updatedAt: 1000 })
  await registry.publish({ id: 'chat-c1', sessionId: 'card-session', mode: 'card', cardName: '角色A', title: '调卡', createdAt: 900, updatedAt: 900 })
  const listed = await registry.list()
  assert.equal(listed.find(row => row.sessionId === 'reading-session')?.task, 'novel-reader/reading')
  assert.equal('task' in listed.find(row => row.sessionId === 'card-session'), false)

  await fiber.dispose()
  assert.deepEqual(await rpc.listWorkbenchTasks(), { tasks: [] })
})

test('侧栏插件顶层模式分组与停用回退行为', () => {
  const source = readFileSync(new URL('../tavern-plugin/src/client/modules/directory-modes.js', import.meta.url), 'utf8')
  const ctx = vm.createContext({
    groupOfMode: mode => mode === 'card' ? 'card' : 'play'
  })
  vm.runInContext(sourceFunction(source, 'tavernPluginModeTabs'), ctx)
  vm.runInContext(sourceFunction(source, 'tavernSessionUiMode'), ctx)

  const tabs = ctx.tavernPluginModeTabs([
    { task: 'ordinary/image', label: '生图模式', order: 10 },
    { task: 'b/notes', label: '笔记', order: 50, modeTab: { label: '笔记', order: 30 } },
    { task: 'a/reading', label: '阅读模式', order: 90, modeTab: { label: '阅读', order: 10 } }
  ])
  assert.deepEqual(tabs.map(entry => entry.task), ['a/reading', 'b/notes'])

  const byTask = new Map(tabs.map(entry => [entry.task, entry]))
  assert.equal(ctx.tavernSessionUiMode({ mode: 'story' }, byTask), 'play')
  assert.equal(ctx.tavernSessionUiMode({ mode: 'card' }, byTask), 'card')
  assert.equal(ctx.tavernSessionUiMode({ mode: 'card', task: 'a/reading' }, byTask), 'task:a/reading')
  assert.equal(ctx.tavernSessionUiMode({ mode: 'card', task: 'uninstalled/reading' }, byTask), 'card')
})
