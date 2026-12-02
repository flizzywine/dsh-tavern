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
