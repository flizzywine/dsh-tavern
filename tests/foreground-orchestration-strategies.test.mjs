import assert from 'node:assert/strict'
import test from 'node:test'

import { Session } from './fixtures/dsh-session-host.mjs'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { createTurnOrchestrator, dshFileToolNames } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { WORKBENCH_RUNTIME_TOOLS } from '../tavern-plugin/lib/domain/foreground-tools.js'
import { createForegroundOrchestrationStrategies, createNativePlayOrchestrationStrategy } from "../tavern-plugin/lib/domain/foreground-orchestration-strategies.js"
import { ensureSessionStablePrefix, sessionStablePrefixSections } from '../tavern-plugin/lib/domain/session-stable-prefix.js'
import { pureWritingSystem } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { createSkillGatedTools } from '../tavern-plugin/lib/domain/skill-gated-tools.js'
import { STYLE_REFERENCE_TOOL_NAME } from '../tavern-plugin/lib/domain/style-reference-protocol.cjs'

function userMessage(text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

function pluginMessage(role, text, plugin, form) {
  return { role, content: [{ type: 'text', text }], source: { kind: 'plugin', plugin, ...(form ? { form } : {}) } }
}

function strategies(overrides = {}) {
  const calls = []
  const chats = new Map([['native', { id: 'native', requestMode: 'dsh', mode: 'story' }], ['compat', { id: 'compat', requestMode: 'sillytavern', mode: 'story' }]])
  const options = {
    nativePlay: {
      async modeFor() { return 'story' },
      filterMessages(messages) { return messages },
      async resolvePreset() { return { front: { text: 'preset' } } },
      async synchronizeTail(input) { calls.push(['native.sync', input.sessionId]) },
      async prepareTurn(input) {
        calls.push(['native.prepare', input.userText, input.requestId, input.userContent])
        return { frame: { frameId: 'frame-1', branchId: 'b', basedOnRevision: 1, source: {}, userInput: { projectedText: 'projected' } } }
      },
      appendFrame(input) { return { messages: input.messages.concat([{ role: 'user', content: [{ type: 'text', text: 'frame' }] }]), receipt: { appended: true } } },
      recordFrame(_sessionId, frame) { calls.push(['native.frame', frame.frameId]) },
      async visibleTools() { return [] },
      modePrompt() { return 'play' },
      workspaceContext() { return '' },
      async ensureSessionPrefix() {},
      controlledToolNames: new Set(['bash'])
    },
    ...overrides
  }
  return { value: createForegroundOrchestrationStrategies(options), calls, chats }
}

test('文风插件接手前台工具后，保留本轮调用并清理旧提示和旧调用', async () => {
  const style = { name: STYLE_REFERENCE_TOOL_NAME }
  const other = { name: 'tavern_read_variables' }
  const chat = { mode: 'story', backgroundTasks: { styleReference: true } }
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story', filterMessages: messages => messages, resolvePreset: async () => null,
    visibleTools: async () => [other.name],
    controlledToolNames: new Set([other.name]),
    playPluginToolNames: async () => new Set([style.name]),
    pluginToolInstructions: (_gameId, names) => names.includes(style.name) ? [{ name: 'tavern-plugin:style:instruction', text: '插件范文说明' }] : [],
    prepareTurn: async ({ userText }) => ({ frame: { userInput: { projectedText: userText } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }), recordFrame() {}
  })
  const reminder = '<style_reference_reminder>旧功能要求</style_reference_reminder>'
  const call = (id, name) => ({ type: 'tool-call', id, name, arguments: '{}' })
  const result = (toolCallId, text) => ({ role: 'tool', toolCallId, content: [{ type: 'text', text }] })
  const priorInput = userMessage('上一轮玩家输入')
  const history = [
    priorInput,
    { ...pluginMessage('user', '保留设定\n\n' + reminder, 'dsh-tavern', 'foreground-frame'), id: 'frame',
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame', sections: [
        { text: '保留设定', source: { stage: 'context-plan', sectionKind: 'card' } },
        { text: reminder, source: { stage: 'plugin', plugin: 'dsh-tavern', name: 'style-reference' } }
      ] } },
    { role: 'assistant', id: 'mixed', content: [
      { type: 'reasoning', text: '先用文风工具找范文' },
      call('style', style.name), call('other', other.name)
    ], source: { kind: 'model', replayState: { blocks: [{ type: 'reasoning' }, { type: 'tool-call' }, { type: 'tool-call' }] } } },
    result('style', '旧范文正文'), result('other', '变量结果'),
    { role: 'assistant', content: [
      { type: 'reasoning', text: '读过 <foreground_style_reference> 的要求' },
      { type: 'text', text: '<style_reference_submit">门开了。' }
    ] }
  ]
  const saved = structuredClone(history)
  const current = userMessage('继续')
  const oldSystem = '<foreground_style_reference>旧功能要求</foreground_style_reference>'
  const assembly = () => strategy.assembleSystemPrompt({ tools: [style, other] }, { chat, sessionId: 'game' })
  async function prepare(turn, incoming) {
    const assembled = await assembly()
    const step = await strategy.prepareStep({ sessionId: 'game', chat, payload: { turn, step: 1, messages: [incoming] }, decision: { messages: [incoming] } })
    return { assembled, step }
  }
  const { assembled, step } = await prepare(2, current)
  assert.deepEqual(assembled.tools, [style, other])
  assert.ok(assembled.sections.some(section => section.text === '插件范文说明'))
  assert.equal(step.startsRequestSeries, true)

  const oldRequest = {
    sessionId: 'game', messages: history, system: oldSystem + '\n\n人物卡',
    tools: [style, other], toolHistory: { tools: [style, other], updates: [] }
  }
  const currentCall = { role: 'assistant', content: [call('current', style.name)] }
  const currentResult = result('current', '本轮范文')
  const activeProjection = strategy.projectRequest({ ...oldRequest, messages: [...history, current, currentCall, currentResult] })
  assert.doesNotMatch(JSON.stringify(activeProjection.messages), /旧范文|旧功能要求/)
  assert.deepEqual(activeProjection.messages.slice(-2), [currentCall, currentResult])
  assert.ok(activeProjection.tools.includes(style))
  for (const turn of [3, 4, 5, 6]) {
    chat.disabledForegroundTools = [style.name]
    const reroll = turn > 3
    const incoming = reroll ? pluginMessage('user', '改写这一轮', 'dsh-tavern-regen') : current
    const off = await prepare(turn, incoming)
    assert.deepEqual(off.assembled.tools, [other])
    assert.equal(off.assembled.sections.some(section => section.text === '插件范文说明'), false)
    assert.equal(off.step.startsRequestSeries, turn === 3 ? true : undefined)
    const messages = [...history, current]
    if (reroll) {
      messages.push({ role: 'assistant', content: [{ type: 'text', text: '上一次尝试' }] }, ...off.step.messages,
        { ...pluginMessage('user', reminder, 'dsh-tavern', 'foreground-frame'), id: 'cached-frame' })
    }
    const projected = strategy.projectRequest({ ...oldRequest, tools: off.assembled.tools, messages })
    const wire = JSON.stringify(projected)
    assert.doesNotMatch(wire, /style_reference|旧范文|先用文风工具|上一次尝试/)
    assert.match(wire, /保留设定/)
    assert.match(wire, /门开了/)
    assert.ok(projected.messages.includes(history[4]), '同一批工具调用的其他结果原样保留')
    assert.deepEqual(projected.messages.find(message => message.id === 'mixed').content, [call('other', other.name)])
    assert.ok(!projected.messages.some(message => message.id === 'cached-frame'))
    assert.deepEqual(projected.tools, [other])
    assert.ok(!projected.toolHistory)
  }
  assert.deepEqual(history, saved)
})

test('游玩固定背景来自原生系统装配，预设前后段保持顺序，快照不重复发送', async () => {
  const session = Session.create('native')
  const savedPrefixes = new Map()
  const storage = { async read(id) { return savedPrefixes.get(id) }, async write(id, value) { savedPrefixes.set(id, value) } }
  let cardText = '人物卡固定基本信息\n常驻世界书'
  await ensureSessionStablePrefix(session, cardText, storage)
  const run = strategies({ nativePlay: {
    async modeFor() { return 'story' },
    filterMessages(messages) { return messages },
    async resolvePreset() { return {
      front: { entries: [{ role: 'user', content: '预设前置指令' }] },
      back: { entries: [{ role: 'system', content: '预设后置指令' }] }
    } },
    async ensureSessionPrefix() { return await ensureSessionStablePrefix(session, cardText, storage) },
    async prepareTurn() { return { frame: { userInput: { projectedText: '本轮玩家输入' } } } },
    appendFrame(input) { return { messages: input.messages.concat([pluginMessage('user', '本轮动态指令', 'dsh-tavern', 'foreground-frame')]), receipt: {} } },
    recordFrame() {}, async visibleTools() { return [] },
    modePrompt() { return '正文任务' }, controlledToolNames: new Set()
  } })
  for (const turn of [2, 3]) {
    const incoming = [userMessage('新输入')]
    // DSH assembles the system prompt before the pre-step decision.
    const assembly = await run.value.assembleSystemPrompt({ sections: [], tools: [] }, { sessionId: 'native', chat: run.chats.get('native'), fixedSystemSections: sessionStablePrefixSections(session) })
    const prepared = await run.value.prepareStep({ sessionId: 'native', payload: { turn, step: 1, messages: incoming }, decision: { kind: 'enter', messages: incoming }, chat: run.chats.get('native') })
    const system = assembly.sections.map(section => section.text).join('\n')
    assert.match(system, /人物卡固定基本信息/ )
    assert.deepEqual(prepared.messages.map(message => message.content[0].text), ['本轮玩家输入', '本轮动态指令'])
    assert.equal(prepared.messages.some(message => message.id === 'tavern-session-prefix:native'), false)
    const modelMessages = session.deriveMessages().concat(prepared.messages)
    assert.equal(modelMessages.filter(message => message.id === 'tavern-session-prefix:native').length, 1)
    assert.equal(modelMessages[0].source.form, 'snapshot')
    assert.equal(modelMessages[0].role, 'user', 'Session 权威历史保持原样')
    // The front phase is a native system section, so it is recorded in the trajectory
    // (and replayed by compaction) instead of being projected at the request boundary.
    assert.equal(assembly.sections[0].name, 'tavern:runtime-preset-front')
    assert.match(system, /^预设前置指令\n人物卡固定基本信息/)
    assert.equal(prepared.startsRequestSeries, turn === 2 ? true : undefined, '首次或预设前段变化时才开始新请求序列')
    const request = run.value.projectRequest({ sessionId: 'native', system, messages: modelMessages })
    assert.deepEqual(request.messages.map(message => message.role), ['user'])
    assert.equal(request.system, system, '系统提示原样保留，不再在请求边界拆分')
    assert.equal(request.messages.at(-1).role, 'user', '本轮指令和预设后段保持 user 语义')
    assert.match(request.messages.at(-1).content[0].text, /本轮动态指令\n\n预设后置指令$/)
    assert.notEqual(request.messages[0], modelMessages[0])
    assert.equal(modelMessages[0].role, 'user', '请求投影不得回写 Session 消息')
    assert.equal(modelMessages.at(-1).role, 'user', '本轮 Frame 在 Session 中仍保持原角色')
    assert.equal(run.value.projectRequest(request), null)
    cardText = '后续轮次不重新覆盖最初背景'
  }
  assert.equal(sessionEvents(session).filter(event => event.type === 'user/message' && event.data.id === 'tavern-session-prefix:native').length, 1)
  assert.equal(savedPrefixes.size, 0)
})

test('旧 Session 的 Tavern 开场白在请求边界恢复为合成模型来源，不触发 DeepSeek reasoning 续传校验', async () => {
  const run = strategies()
  const incoming = [userMessage('继续')]
  await run.value.prepareStep({
    sessionId: 'native', payload: { turn: 2, step: 1, messages: incoming },
    decision: { kind: 'enter', messages: incoming }, chat: run.chats.get('native')
  })
  const opening = {
    id: 'tavern-opening:legacy-chat', role: 'assistant',
    content: [{ type: 'text', text: '旧开场白' }],
    source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' }
  }
  const oldPresetBoundary = {
    role: 'system', content: [{ type: 'text', text: '旧预设边界' }],
    source: { kind: 'plugin', plugin: 'dsh-tavern', sections: [{ name: 'tavern:runtime-preset-front', text: '旧预设边界' }] }
  }
  const original = Object.freeze({
    sessionId: 'native', provider: 'deepseek-official', model: 'deepseek-v4-flash', reasoningEffort: 'high',
    messages: Object.freeze([oldPresetBoundary, opening, userMessage('下一轮')])
  })

  const projected = run.value.projectRequest(original)
  const restored = projected.messages.find(message => message.id === opening.id)

  assert.deepEqual(restored.source, { kind: 'model', provider: 'dsh-tavern', model: 'character-card' })
  assert.equal(opening.source.kind, 'model')
})

test('默认卡片工作台提供 DSH 文件和搜索工具，普通游玩继续过滤这些工具', async () => {
  const fileTools = ['read', 'write', 'edit', 'read_image', 'apply_patch']
  const controlled = ['web_search', 'tavern_json', 'tavern_apply_mvu', 'submit_story']
  const visible = createSkillGatedTools()
  async function assembledToolNames(mode) {
    const chat = { mode, requestMode: 'dsh', messages: [] }
    const turns = createTurnOrchestrator({ store: { chatForSession: async () => chat }, frameBuilder: { build() {} } })
    const run = strategies({
      nativePlay: {
        modeFor: turns.modeFor,
        filterMessages(messages) { return messages },
        async resolvePreset() { return null },
        async prepareTurn() { return { text: '' } },
        appendFrame(input) { return { messages: input.messages, receipt: {} } },
        recordFrame() {},
        async visibleTools(sessionId) { return visible(await turns.visibleTools(sessionId)) },
        modePrompt() { return mode },
        workspaceContext() { return '/resources' },
        async ensureSessionPrefix() {},
        controlledToolNames: new Set([...dshFileToolNames, ...controlled])
      }
    })
    const assembly = await run.value.assembleSystemPrompt({
      sections: [],
      contexts: [],
      tools: [...fileTools, ...controlled].map(name => ({ name }))
    }, { sessionId: 'native', chat, cwd: '/workspace' })
    return assembly.tools.map(function (tool) { return tool.name })
  }

  assert.deepEqual(dshFileToolNames, fileTools)
  assert.deepEqual(await assembledToolNames('card'), [...fileTools, 'web_search', 'tavern_json'])
  assert.deepEqual(await assembledToolNames('story'), [])
})

test('工作台诊断工具按 debug-card Skill 解锁，解锁并关联游玩记录后提示先读概览', async () => {
  const names = ['tavern_read_play_chat', 'tavern_read_runtime_health', 'tavern_save_skill']
  const visible = createSkillGatedTools()
  let mode = 'card'
  let session = { id: 'new-session', events: [] }
  const turns = createTurnOrchestrator({ store: { chatForSession: async () => ({ mode }) }, frameBuilder: { build() {} } })
  const run = createNativePlayOrchestrationStrategy({
    modeFor: turns.modeFor,
    resolvePreset: async () => null,
    workspaceContext: () => '',
    controlledToolNames: new Set(['tavern_read_play_chat', ...WORKBENCH_RUNTIME_TOOLS, 'tavern_save_skill']),
    visibleTools: async sessionId => visible(await turns.visibleTools(sessionId), session)
  })
  const assemble = mountedResources => run.assembleSystemPrompt(
    { sections: [], tools: names.map(name => ({ name })) },
    { sessionId: session.id, chat: { mode, workspace: { mountedResources } } }
  )
  assert.deepEqual((await assemble([])).tools, [])
  assert.deepEqual((await assemble([{ kind: 'play-chat' }])).tools, [])
  session = { id: 'debug-session', events: [{ type: 'tool/result', data: { content: '<skill_content name="debug-card">' } }] }
  const empty = await assemble([])
  assert.deepEqual(empty.tools.map(tool => tool.name), ['tavern_read_play_chat', 'tavern_read_runtime_health'])
  assert.ok(!empty.sections.some(section => section.name === 'tavern:play-chat-diagnostics'))
  const linked = await assemble([{ kind: 'play-chat' }])
  assert.match(linked.sections.find(section => section.name === 'tavern:play-chat-diagnostics').text, /tavern_read_play_chat.*overview/)
  for (mode of ['story', 'script']) assert.deepEqual((await assemble([{ kind: 'play-chat' }])).tools, [])
})

for (const sessionId of ['native']) test('regeneration gates ordinary and stale inputs before preparation: '+sessionId,async()=>{
  const run=strategies();const chat=run.chats.get(sessionId)
  chat.regenInProgress=true;chat.regenRecovery={id:'current'}
  const input=message=>({chat,sessionId,payload:{turn:3,step:1,messages:[message]},decision:{kind:'enter',messages:[message]},requestId:'request'})
  await assert.rejects(run.value.prepareStep(input(userMessage('normal'))),/重新生成尚未完成/)
  const message=pluginMessage('user','retry','dsh-tavern-regen')
  message.source.regenerationId='stale'
  await assert.rejects(run.value.prepareStep(input(message)),/重新生成尚未完成/)
  assert.equal(run.calls.length,0)
  message.source.regenerationId='current'
  chat.regenRecovery.phase='committed'
  await assert.rejects(run.value.prepareStep(input(message)),/重新生成尚未完成/)
  delete chat.regenRecovery.phase
  await run.value.prepareStep(input(message))
  assert.ok(run.calls.length>0)
})

for (const text of ['', '请根据图片继续']) test(`前台投影保留图片：${text || '纯图片'}`, async () => {
  const image = { type: 'image', attachment: { id: 'image-test', mimeType: 'image/png' } }
  const messages = [{ ...userMessage(text), content: [...(text ? [{ type: 'text', text }] : []), image] }]
  const original = structuredClone(messages)
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story', filterMessages: value => value, resolvePreset: async () => null,
    prepareTurn: async ({ userText }) => ({ frame: { userInput: { projectedText: userText ? '处理后的文字' : '' } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }), recordFrame() {},
  })
  const result = await strategy.prepareStep({ sessionId: 'native', chat: {}, payload: { turn: 1, step: 1, messages }, decision: { messages } })
  assert.deepEqual(result.messages[0].content.filter(block => block.type === 'image'), [image])
  assert.equal(result.messages[0].content.some(block => block.text === '（玩家已更新酒馆运行状态）'), false)
  const blankSystem = { role: 'system', content: [{ type: 'text', text: ' ' }] }
  const projected = strategy.projectRequest({ sessionId: 'native', messages: [blankSystem, ...result.messages] })
  assert.deepEqual(projected.messages, result.messages)
  assert.deepEqual(messages, original)
})

test('历史正文走工具调用：开关打开时请求里的旧正文变成提交参数，关掉后原样', async () => {
  const body = { id: 'body-1', role: 'assistant', source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' }, content: [{ type: 'text', text: '上一轮正文' }] }
  async function requestWith(historyToolCall, visibleTools = ['submit_story']) {
    const run = strategies({ nativePlay: {
      async modeFor() { return 'story' },
      filterMessages(messages) { return messages },
      async resolvePreset() { return null },
      async prepareTurn() { return { frame: { userInput: { projectedText: '输入' } } } },
      appendFrame(input) { return { messages: input.messages, receipt: {} } },
      recordFrame() {}, async visibleTools() { return visibleTools },
      modePrompt() { return '正文任务' }, controlledToolNames: new Set(),
      ...(historyToolCall === undefined ? {} : { historyToolCall: async () => historyToolCall })
    } })
    const messages = [userMessage('第一次'), body, userMessage('第二次')]
    await run.value.prepareStep({ sessionId: 'native', payload: { turn: 2, step: 1, messages }, decision: { kind: 'enter', messages }, chat: run.chats.get('native') })
    return run.value.projectRequest({ sessionId: 'native', system: 's', messages })
  }

  // Nothing else staged, so an untouched request is handed back to the host as-is.
  const off = await requestWith(undefined)
  assert.equal(off, null, '开关关闭时不改请求')

  // 本轮工具表里没有 submit_story（例如本局把它逐项关了）：不能造出调用未声明工具的假历史。
  assert.equal(await requestWith(true, []), null, '提交工具没下发时不回放')

  const on = await requestWith(true)
  // 玩家消息与模型正文都变成提交调用；本轮输入（最后一条玩家消息）保持原样。
  // 历史以调用开头时先垫一条固定的 user 轮次，严格的 Gemini 渠道才接受（#330）。
  assert.deepEqual(on.messages.map(message => message.role), ['user', 'assistant', 'tool', 'assistant', 'tool', 'user'])
  assert.equal(on.messages[0].id, on.messages[1].content[0].id + ':anchor')
  assert.deepEqual(JSON.parse(on.messages[1].content[0].arguments), { content: '第一次' })
  assert.deepEqual(on.messages[3].content.map(block => block.type), ['tool-call'])
  assert.equal(on.messages[3].content[0].name, 'submit_story')
  assert.deepEqual(JSON.parse(on.messages[3].content[0].arguments), { content: '上一轮正文' })
  assert.equal(on.messages[4].toolCallId, on.messages[3].content[0].id, 'DSH 0.2 的回执是对应这次调用的 tool 消息')
  assert.equal(on.messages[5].content[0].text, '第二次', '本轮玩家输入保持原样')
})

test('工具提交正文时，相邻轮次只在上一轮请求末尾追加新消息', async () => {
  const run = strategies({ nativePlay: {
    async modeFor() { return 'story' },
    filterMessages(messages) { return messages },
    async resolvePreset() { return null },
    async prepareTurn({ userText }) { return { frame: { userInput: { projectedText: userText } } } },
    appendFrame({ messages }) { return { messages, receipt: {} } },
    recordFrame() {},
    async visibleTools() { return ['submit_story'] },
    async storyOutputToolCall() { return true }
  } })
  const chat = run.chats.get('native')
  const tools = [{ name: 'submit_story' }]
  const request = async (turn, messages) => {
    await run.value.prepareStep({ sessionId: 'native', chat, payload: { turn, step: 1, messages }, decision: { messages } })
    return run.value.projectRequest({ sessionId: 'native', provider: 'zen', model: 'gemini-4-carbon', system: '提交正文', tools, messages })
  }
  const firstMessages = [userMessage('开场'), userMessage('走过石桥')]
  const first = await request(2, firstMessages)
  const story = { role: 'assistant', source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' }, content: [{ type: 'text', text: '你走到了桥头。' }] }
  const next = await request(3, [...firstMessages, story, userMessage('举起灯')])

  assert.equal(first.toolChoice, 'any')
  assert.equal(next.toolChoice, 'any')
  assert.deepEqual(next.messages.slice(0, first.messages.length), first.messages)
})

test('提交提示词按最终工具列表选择，插件工具关闭后仍留在目录里', async () => {
  let visibleNames = ['submit_story']
  let recorded = null
  let outputToolCall = true
  const run = strategies({ nativePlay: {
    async modeFor() { return 'story' },
    filterMessages(messages) { return messages },
    async resolvePreset() { return null },
    async prepareTurn() { return { text: '' } },
    appendFrame(input) { return { messages: input.messages, receipt: {} } },
    recordFrame() {},
    async visibleTools() { return visibleNames },
    async playPluginToolNames() { return new Set(['plugin_tool']) },
    recordTools(_sessionId, tools) { recorded = tools },
    async storyOutputToolCall() { return outputToolCall },
    modePrompt() { return 'story' },
    workspaceContext() { return '' },
    async ensureSessionPrefix() {},
    controlledToolNames: new Set(['submit_story'])
  } })
  const chat = run.chats.get('native')
  const assemble = tools => run.value.assembleSystemPrompt({ sections: [], contexts: [], tools }, { sessionId: 'native', chat })

  const strict = await assemble([{ name: 'submit_story' }])
  assert.deepEqual(strict.tools.map(tool => tool.name), ['submit_story'])
  assert.match(strict.sections.find(section => section.name === 'tavern:story-tool-submission').text, /本轮只开放这一个工具/)
  assert.match(strict.sections.find(section => section.name === 'tavern:story-tool-submission').text, /写给玩家的全部内容/)
  assert.match(strict.sections.find(section => section.name === 'tavern:story-tool-submission').text, /content 之外的文字会被丢弃/)

  const normal = await assemble([{ name: 'submit_story' }, { name: 'plugin_tool' }, { name: 'future_dsh_tool' }])
  assert.deepEqual(normal.tools.map(tool => tool.name), ['submit_story', 'plugin_tool'])
  assert.deepEqual(recorded.map(tool => tool.name), ['plugin_tool'])
  assert.match(normal.sections.find(section => section.name === 'tavern:story-tool-submission').text, /可以先调用已开放的其他工具/)
  assert.match(normal.sections.find(section => section.name === 'tavern:story-tool-submission').text, /最后再调用 submit_story/)
  assert.match(normal.sections.find(section => section.name === 'tavern:story-tool-submission').text, /每轮只提交一次/)

  chat.disabledForegroundTools = ['plugin_tool']
  const filtered = await assemble([{ name: 'submit_story' }, { name: 'plugin_tool' }])
  assert.deepEqual(filtered.tools.map(tool => tool.name), ['submit_story'])
  assert.deepEqual(recorded.map(tool => tool.name), ['plugin_tool'], '关闭的工具仍要出现在设置目录里')
  assert.match(filtered.sections.find(section => section.name === 'tavern:story-tool-submission').text, /本轮只开放这一个工具/)
  chat.disabledForegroundTools = []

  // 只开输入回放：submit_story 在工具表里，但不能把本轮也要求成工具输出。
  outputToolCall = false
  const inputOnly = await assemble([{ name: 'submit_story' }])
  const inputOnlySection = inputOnly.sections.find(section => section.name === 'tavern:story-tool-submission')
  assert.match(inputOnlySection.text, /历史里的 submit_story 调用只是过去正文的记录/)
  assert.doesNotMatch(inputOnlySection.text, /本轮最终正文必须/)
  outputToolCall = true

  visibleNames = []
  const none = await assemble([])
  assert.deepEqual(none.tools, [])
  assert.ok(none.sections.some(section => section.name === 'tavern:no-foreground-tools'))
})

test('插件正文生成提示要求按需补齐本轮世界书原文再交接', async () => {
  const names = ['query_lorebook', 'tavern_generate_body']
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story', resolvePreset: async () => null,
    visibleTools: async () => names, controlledToolNames: new Set(names)
  })
  const assembly = await strategy.assembleSystemPrompt({ tools: names.map(name => ({ name })) },
    { chat: { mode: 'story' }, sessionId: 'native' })
  const prompt = assembly.sections.find(section => section.name === 'tavern:plugin-body-generation').text
  assert.match(prompt, /只找到标题或候选时，继续读取原文。等查询结果返回后，再调用生成工具/)
  assert.match(prompt, /前几轮的查询结果只供前台定位。.*本轮要重新查阅/)
  assert.match(prompt, /已有资料足够或本轮无关时，可以直接生成/)
})

test('后台请求投影保留前段与后段预设，不因前台优化而丢弃 front', async () => {
  const { createForegroundOrchestrationStrategies } = await import('../tavern-plugin/lib/domain/foreground-orchestration-strategies.js')
  const stagedRequests = new Map([[
    'bg-session',
    {
      turn: 1,
      step: 1,
      scope: 'background',
      snapshot: {
        front: { entries: [{ role: 'system', content: '预设前段内容' }] },
        middle: { entries: [{ role: 'system', content: '预设中段内容' }] },
        back: { entries: [{ role: 'user', content: '预设后段内容' }] }
      }
    }
  ]])
  const s = createForegroundOrchestrationStrategies({
    modeFor: async () => 'story',
    nativePlay: {
      stagedRequests,
      async modeFor() { return 'story' },
      filterMessages: m => m,
      async resolvePreset() { return null },
      async prepareTurn() { return { text: '' } },
      appendFrame: i => ({ messages: i.messages, receipt: {} }),
      recordFrame() {},
      async visibleTools() { return [] },
      modePrompt: () => ''
    }
  })
  const projected = s.projectRequest({
    sessionId: 'bg-session',
    system: '后台系统提示',
    messages: [{ role: 'user', content: [{ type: 'text', text: '后台任务正文' }], source: { kind: 'plugin:dsh-tavern' } }]
  })
  assert.ok(projected)
  assert.equal(projected.system, undefined)
  assert.equal(projected.messages[0].role, 'system')
  assert.match(projected.messages[0].content[0].text, /预设前段内容[\s\S]*后台系统提示/)
  assert.match(projected.messages.at(-1).content[0].text, /后台任务正文[\s\S]*预设后段内容/)
})

test('ensureSessionStablePrefix：revision 递增但前缀正文未变化时不追加重复消息，避免破坏 Prompt Cache', async () => {
  const session = Session.create('stable-prefix-dedup')
  const first = await ensureSessionStablePrefix(session, '固定世界观背景', null, 0)
  const countAfterFirst = sessionEvents(session).filter(e => e.type === 'user/message' && String(e.data?.id || '').startsWith('tavern-session-prefix:')).length
  assert.equal(countAfterFirst, 1)

  // revision 递增但文本完全一致：应直接复用已有记录，不往轨迹追加新事件
  const same = await ensureSessionStablePrefix(session, '  固定世界观背景  ', null, 1)
  assert.equal(same.event, first.event)
  const countAfterSame = sessionEvents(session).filter(e => e.type === 'user/message' && String(e.data?.id || '').startsWith('tavern-session-prefix:')).length
  assert.equal(countAfterSame, 1)

  // 文本确实变化时才追加新 revision
  const updated = await ensureSessionStablePrefix(session, '固定世界观背景（新增设定）', null, 2)
  assert.notEqual(updated.event, first.event)
  assert.equal(updated.revision, 2)
  const countAfterUpdate = sessionEvents(session).filter(e => e.type === 'user/message' && String(e.data?.id || '').startsWith('tavern-session-prefix:')).length
  assert.equal(countAfterUpdate, 2)
})




test('pure writing protects saved worldbook macros from host interpolation and includes the resolved constants', async () => {
  const strategy = createNativePlayOrchestrationStrategy({})
  const macro = '当前状态：{{get_message_variable::stat_data.game._context}}'
  const assembly = await strategy.assembleSystemPrompt({ sections: [] }, { pureWriter: true,
    fixedSystemSections: [{ name: 'tavern:constant-worldbook', text: macro }] })
  assert.deepEqual(assembly.sections, [{ name: 'tavern:constant-worldbook', text: macro, order: 30, interpolate: false }])

  const frame = { contributions: [], source: {
    worldBook: { messageVariableConstantRefs: ['current-state'] },
    regenerationMaterials: { worldbookEntries: [
      { ref: 'current-state', text: '当前状态：港口已开放' }, { ref: 'optional', text: '支线资料' }
    ] }
  } }
  assert.equal(pureWritingSystem([], frame), '<lorebook_constant>\n当前状态：港口已开放\n</lorebook_constant>')
})

test('预设后段使用 {{lastUserMessage}} 且输入被 promptOnly 正则清空时：正确替换本轮输入且不注入状态占位文本 (#1801)', async () => {
  const preset = {
    front: { entries: [{ id: 'f1', role: 'system', content: '预设前段' }], text: '预设前段' },
    middle: { entries: [{ id: 'm1', role: 'system', content: '中段复述：{{lastUserMessage}}' }], text: '中段复述：{{lastUserMessage}}' },
    back: { entries: [{ id: 'b1', role: 'user', content: '<post_history>\n{{lastUserMessage}}\n</user last input>' }], text: '<post_history>\n{{lastUserMessage}}\n</user last input>' }
  }
  let receivedMiddle = ''
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    filterMessages: value => value,
    resolvePreset: async () => preset,
    prepareTurn: async ({ runtimePresetSnapshot }) => {
      receivedMiddle = runtimePresetSnapshot?.middle?.text || ''
      return { frame: { userInput: { sourceText: '去看看窗外的雨', projectedText: '' } } }
    },
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {}
  })
  const messages = [userMessage('去看看窗外的雨')]
  const entered = await strategy.prepareStep({
    sessionId: 'native-last-user-msg',
    chat: { cardName: '角色', macroState: { userName: '玩家' } },
    payload: { turn: 10, step: 1, messages },
    decision: { kind: 'enter', messages }
  })
  assert.equal(receivedMiddle, '中段复述：去看看窗外的雨')
  const projected = strategy.projectRequest({
    sessionId: 'native-last-user-msg',
    system: '系统提示',
    messages: entered.messages
  })
  assert.ok(projected)
  const lastUser = projected.messages.findLast(m => m.role === 'user')
  assert.ok(lastUser)
  const text = lastUser.content.map(b => b.text).join('')
  assert.equal(text, '<post_history>\n去看看窗外的雨\n</user last input>')
  assert.equal(text.includes('{{lastUserMessage}}'), false)
  assert.equal(text.includes('（玩家已更新酒馆运行状态）'), false)
})

test('无预设后段且输入投影为空时仍保留状态更新占位文本', async () => {
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    filterMessages: value => value,
    resolvePreset: async () => null,
    prepareTurn: async () => ({ frame: { userInput: { sourceText: '{{setvar::mood::calm}}', projectedText: '' } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {}
  })
  const messages = [userMessage('{{setvar::mood::calm}}')]
  const entered = await strategy.prepareStep({
    sessionId: 'native-empty-no-back',
    chat: { cardName: '角色' },
    payload: { turn: 1, step: 1, messages },
    decision: { kind: 'enter', messages }
  })
  assert.equal(entered.messages[0].content[0].text, '（玩家已更新酒馆运行状态）')
})

test('submit_story 默认不携带，由输出走工具调用（单局或全局）控制在纯净写作和普通模式出现', async () => {
  let globalOutput = false
  const resolveOutput = async chat => typeof chat?.storyOutputToolCall === 'boolean' ? chat.storyOutputToolCall : globalOutput
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    filterMessages: value => value,
    resolvePreset: async () => null,
    prepareTurn: async () => ({ frame: { frameId: 'f1', turn: 1, userInput: { sourceText: '继续', projectedText: '继续' }, contributions: [], source: {} } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {},
    visibleTools: async () => ['submit_story'],
    storyOutputToolCall: resolveOutput,
    historyToolCall: async () => false,
    controlledToolNames: new Set(['submit_story'])
  })

  // 纯净写作：默认不携带 submit_story
  const pureDefault = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }, { name: 'tavern_read_variables' }] },
    { sessionId: 's-pure', chat: { mode: 'story' }, pureWriter: { keepSubmitStory: false } }
  )
  assert.deepEqual(pureDefault.tools, [])

  // 纯净写作：单局开启「输出走工具调用」后携带 submit_story
  const purePerGame = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }, { name: 'tavern_read_variables' }] },
    { sessionId: 's-pure', chat: { mode: 'story', storyOutputToolCall: true }, pureWriter: { keepSubmitStory: false } }
  )
  assert.deepEqual(purePerGame.tools.map(t => t.name), ['submit_story'])

  // 纯净写作：全局开启「输出走工具调用」后未覆盖的对局自动携带，单局显式关闭则不携带
  globalOutput = true
  const pureGlobal = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }] },
    { sessionId: 's-pure', chat: { mode: 'story' }, pureWriter: { keepSubmitStory: false } }
  )
  assert.deepEqual(pureGlobal.tools.map(t => t.name), ['submit_story'])

  const pureOverrideOff = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }] },
    { sessionId: 's-pure', chat: { mode: 'story', storyOutputToolCall: false }, pureWriter: { keepSubmitStory: false } }
  )
  assert.deepEqual(pureOverrideOff.tools, [])
})

test('play-card-snapshot 保留易变宏且单轮多步工具循环冻结时钟与骰子种子', async () => {
  const { createContextPlanner } = await import('../tavern-plugin/lib/domain/context-planner.js')
  const planner = createContextPlanner({ prompt: () => 'story-prompt' })
  const planned = await planner.plan({
    purpose: 'play-card-snapshot',
    card: { name: '卡名', description: '简介={{char}}/{{time}}/{{roll::1d6}}', personality: '温和', scenario: '书店', mes_example: '' },
    chat: { mode: 'story', macroState: { userName: '旅人' }, messages: [{ role: 'user', text: ' hi ' }] },
    worldBookContext: '常驻：{{isodate}} {{lastMessage}}'
  })
  assert.match(planned.text, /简介=卡名\/\{\{time\}\}\/\{\{roll::1d6\}\}/)
  assert.match(planned.text, /常驻：\{\{isodate\}\} \{\{lastMessage\}\}/)

  const preset = {
    front: { entries: [{ id: 'f1', role: 'system', content: '前段={{char}} {{time}} {{roll::1d6}}' }], text: '前段={{char}} {{time}} {{roll::1d6}}' },
    middle: { entries: [{ id: 'm1', role: 'system', content: '中段={{datetimeformat::YYYY-MM-DD HH:mm:ss}} {{roll::1d1000000}} {{pick::A,B,C,D}}' }], text: '' },
    back: { entries: [{ id: 'b1', role: 'user', content: '后段={{isotime}} {{roll::1d1000000}}' }], text: '' }
  }
  const stagedRequests = new Map()
  const strategy = createNativePlayOrchestrationStrategy({
    stagedRequests,
    modeFor: async () => 'story',
    filterMessages: value => value,
    resolvePreset: async () => preset,
    prepareTurn: async () => ({ frame: { userInput: { sourceText: '测试', projectedText: '测试' } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {}
  })
  const messages = [userMessage('测试')]
  await strategy.prepareStep({
    sessionId: 'clock-lock',
    chat: { cardName: '角色', macroState: { userName: '玩家' } },
    payload: { turn: 5, step: 1, messages },
    decision: { kind: 'enter', messages }
  })
  const step1Snapshot = structuredClone(stagedRequests.get('clock-lock').snapshot)
  const step1Proj = strategy.projectRequest({ sessionId: 'clock-lock', system: 'sys', messages })
  await new Promise(resolve => setTimeout(resolve, 1100))
  await strategy.prepareStep({
    sessionId: 'clock-lock',
    chat: { cardName: '角色', macroState: { userName: '玩家' } },
    payload: { turn: 5, step: 2, messages },
    decision: { kind: 'enter', messages }
  })
  const step2Snapshot = structuredClone(stagedRequests.get('clock-lock').snapshot)
  const step2Proj = strategy.projectRequest({ sessionId: 'clock-lock', system: 'sys', messages })
  assert.equal(step1Snapshot.front.text, '前段=角色 {{time}} {{roll::1d6}}')
  assert.equal(step1Snapshot.middle.text, step2Snapshot.middle.text, '同轮 step 2 必须与 step 1 的 middle 逐字节一致')
  assert.equal(step1Snapshot.back.text, step2Snapshot.back.text, '同轮 step 2 必须与 step 1 的 back 逐字节一致')
  assert.ok(step1Proj && step2Proj)
  assert.deepEqual(step1Proj.messages, step2Proj.messages, '同轮多步投影后的请求消息须逐字节一致')
  await strategy.prepareStep({
    sessionId: 'clock-lock',
    chat: { cardName: '角色', macroState: { userName: '玩家' } },
    payload: { turn: 6, step: 1, messages },
    decision: { kind: 'enter', messages }
  })
  const nextTurnSnapshot = stagedRequests.get('clock-lock').snapshot
  assert.notEqual(step1Snapshot.middle.text, nextTurnSnapshot.middle.text, '新轮次须重新滚动时钟与随机种子')
})

test('预设从系统装配到请求沿用角色和玩家信息，本轮聊天摘要不受工具步骤影响', async () => {
  const preset = {
    front: { entries: [{ id: 'front', role: 'system', content: '职业={{description}}/{{persona}} {{setvar::tag::abc}}{{time}}' }] },
    middle: { entries: [{ id: 'middle', role: 'system', content: '模型={{model}} 预算={{maxPrompt}} {{getvar::tag}}' }] },
    back: { entries: [{ id: 'back', role: 'user', content: '玩家={{persona}} 最新={{lastMessage}}/{{lastUserMessage}} 楼层={{lastMessageId}}/{{lastUserMessageId}} 角色={{lastCharMessage}}' }] }
  }
  const chat = { id: 'game', mode: 'story', cardName: 'Al', cardDefinitionSnapshot: { name: 'Al', description: 'novelist' },
    macroState: { userName: 'Ann' }, playerPersona: { description: '{{user}}: doctor' },
    messages: [{ stub: true }], timeline: { branchId: 'b' } }
  const stagedRequests = new Map()
  let reads = 0
  const strategy = createNativePlayOrchestrationStrategy({
    stagedRequests, modeFor: async () => 'story', filterMessages: v => v, resolvePreset: async () => preset,
    visibleTools: async () => [], controlledToolNames: new Set(),
    readRequestHistoryChat: async () => { reads++; return { ...chat, messages: [{ role: 'assistant', text: 'B' }] } },
    resolveMacroModel: async () => ({ model: 'model-a', maxPrompt: 16384 }),
    prepareTurn: async ({ userText }) => ({ frame: { userInput: { projectedText: userText } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }), recordFrame() {}
  })
  const sessionId = 'game'
  const assemble = async (pureWriter) => (await strategy.assembleSystemPrompt({ tools: [] }, { sessionId, chat, pureWriter }))
    .sections.find(s => s.name === 'tavern:runtime-preset-front')?.text
  const normal = await assemble(null)
  const pure = await assemble({})
  const prepare = async (step, text) => {
    const messages = text ? [userMessage(text)] : []
    await strategy.prepareStep({ sessionId, chat, requestId: 'req', payload: { turn: 2, step, messages }, decision: { messages } })
    return stagedRequests.get(sessionId).snapshot
  }
  const first = await prepare(1, 'hey')
  assert.equal(first.front.text, '职业=novelist/Ann: doctor {{time}}')
  assert.equal(normal, first.front.text)
  assert.equal(pure, normal)
  assert.equal(first.middle.text, '模型=model-a 预算=16384 abc')
  assert.equal(first.back.text, '玩家=Ann: doctor 最新=hey/hey 楼层=1/1 角色=B')
  chat.messages = [{ role: 'assistant', text: 'late edit' }]
  const again = await prepare(2, '')
  assert.deepEqual(again, first)
  assert.equal(reads, 1)
  assert.deepEqual(chat.macroState, { userName: 'Ann' })
  strategy.clearRequestState(sessionId)
  const fresh = await prepare(1, 'new')
  assert.match(fresh.back.text, /最新=new\/new .*角色=late edit/)
  chat.messages = [{ role: 'assistant', messageUid: 'cut', turn: 1, text: '已压缩' },
    { role: 'user', text: '隐藏', tavernHidden: true }, { role: 'assistant', text: '保留', turn: 2 }]
  chat.compaction = { version: 1, throughMessageUid: 'cut', throughTurn: 1, volumes: [{ throughTurn: 1, summary: '摘要' }] }
  preset.back.entries[0].content = '首条={{firstIncludedMessageId}} 当前={{lastMessageId}}'
  assert.equal((await prepare(1, '再来')).back.text, '首条=2 当前=3')
})

test('游玩首步生成前校验原生轮次不落后于可见楼层', async () => {
  const seen = []
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story', filterMessages: messages => messages, resolvePreset: async () => null,
    visibleTools: async () => [], controlledToolNames: new Set(),
    assertTurnAlignment: async input => {
      seen.push({ sessionId: input.sessionId, turn: input.turn, maxTurn: input.chat?.messages?.reduce((max, row) => Math.max(max, Number(row.turn) || 0), 0) })
      throw Object.assign(new Error('会话轮次错位，本轮已取消'), { code: 'TAVERN_TURN_OUT_OF_ORDER' })
    },
    prepareTurn: async ({ userText }) => ({ frame: { userInput: { projectedText: userText } } }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }), recordFrame() {}
  })
  const chat = { mode: 'story', backgroundTasks: {}, messages: [
    { role: 'assistant', turn: 1, text: '开场' }, { role: 'assistant', turn: 7, text: '旧回复' }
  ] }
  const messages = [userMessage('继续')]
  await assert.rejects(() => strategy.prepareStep({
    sessionId: 'game', chat, payload: { turn: 2, step: 1, messages }, decision: { kind: 'enter', messages }
  }), /会话轮次错位/)
  assert.deepEqual(seen, [{ sessionId: 'game', turn: 2, maxTurn: 7 }])
})
