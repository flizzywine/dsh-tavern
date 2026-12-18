import {createPresentationObservers} from '../tavern-plugin/lib/domain/presentation-observers.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createModelRequestLog } from '../tavern-plugin/lib/domain/model-request-log.js'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { legacySeedMessages } from './fixtures/legacy-seed-messages.mjs'
import { createServerTemplateFixture } from './fixtures/server-template-runtime.mjs'
import { createForegroundFrameSessionAdapter } from '../tavern-plugin/lib/domain/foreground-frame-session-adapter.js'
import { foregroundFrameInputs } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { createForegroundFrameBuilder } from '../tavern-plugin/lib/domain/agent-input-frame.js'

function memoryLog() {
  const files = new Map()
  let stamp = 1000
  return createModelRequestLog({
    readJson: async path => { const value = files.get(path); return typeof value === 'string' ? JSON.parse(value) : structuredClone(value) },
    writeJson: async (path, value) => { files.set(path, structuredClone(value)) },
    updateJson: async (path, updater) => { files.set(path, structuredClone(await updater(structuredClone(files.get(path))))) },
    writeText: async (path, text) => { files.set(path, text) },
    remove: async path => { files.delete(path) },
    now: () => ++stamp, id: () => 'r' + stamp
  })
}

test('普通模式和白手套模式都把渲染后的预设按前中后顺序交给正文模型', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const received = []
  const host = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    modelStream: async function * (input) {
      received.push(input)
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  const templates = createServerTemplateFixture()
  t.after(async () => { await host.dispose(); await templates.dispose() })
  const sessionId = host.target.agent.session.id
  const entry = phase => ({ role: 'system', content: phase + '·<%= 2 + 3 %>' })
  const preset = { front: { entries: [entry('预设前段')] }, middle: { entries: [entry('预设中段')] }, back: { entries: [entry('预设后段')] } }
  const chat = { id: 'preset-parity', mode: 'story', requestMode: 'dsh', runtimePresetSnapshot: preset }
  const user = { id: 'fixture-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '玩家输入' }] }
  const session = { id: sessionId, append() {} }
  const frameBuilder = createForegroundFrameBuilder()
  let whiteGlove = false
  let preparationCount = 0
  const strategies = createForegroundOrchestrationStrategies({ nativePlay: {
    async modeFor() { return 'story' }, async visibleTools() { return [] }, controlledToolNames: new Set(),
    filterMessages: messages => messages,
    resolvePreset: async () => preset,
    prepareTurn: async ({ turn, runtimePresetSnapshot }) => ({ frame: frameBuilder.build({
      chatId: chat.id, branchId: 'branch', basedOnRevision: turn, operationId: 'turn-' + turn, turn,
      inputs: foregroundFrameInputs({ sections: [{ kind: 'base', text: '固定正文规则' }] }, '玩家输入', '玩家输入', runtimePresetSnapshot, chat)
    }) }),
    recordFrame() {},
    appendFrame: createForegroundFrameSessionAdapter().append,
    writingPreparation: { forGame: async () => whiteGlove ? {} : null, prepare: async () => {
      preparationCount++
      return { material: '白手套资料', skills: [{ name: 'test-prose', path: 'SKILL.md', text: '写作 Skill 原文 <%= 2 + 3 %>' }] }
    } }
  } })
  registerModelStreamHooks({
    ctx: host.ctx, sessionStore: host.ctx.sessions, agentRegistry: host.ctx.agents,
    backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
    chatHeaderForSession: async () => chat, chatForSession: async () => chat, foregroundStrategies: strategies,
    fullTemplateRuntime: { forSession: () => ({ projectRequestProjection: templates.projectRequest }) },
    modelRequestLog: memoryLog(), worldbookRecallLog: { requested: async () => {} }, requestCoordinates: new Map(),
    str: value => typeof value === 'string' ? value : ''
  })
  for (const turn of [1, 2]) {
    whiteGlove = turn === 2
    const assembly = await strategies.assembleSystemPrompt({ sections: [], tools: [] }, { sessionId, chat, pureWriter: whiteGlove, fixedSystemSections: [] })
    strategies.recordSystemSections(sessionId, assembly.sections)
    const decision = await strategies.prepareStep({ sessionId, chat, payload: { agent: { session }, turn, step: 1, messages: [user] },
      decision: { kind: 'enter', messages: [user] } })
    const system = assembly.sections.map(section => section.text).join('\n\n')
    const request = { sessionId, provider: 'initialization-fixture', model: 'text', system, messages: decision.messages }
    // Two projections of the same turn share the verified handoff.
    if (whiteGlove) {
      const [first, retry] = await Promise.all([strategies.prepareWritingRequest(request), strategies.prepareWritingRequest(request)])
      assert.equal(first.system, retry.system)
      assert.deepEqual(first.messages.find(message => message.source?.trace?.writingSkills),
        retry.messages.find(message => message.source?.trace?.writingSkills))
    }
    const result = await Array.fromAsync(host.ctx.llm.stream(request))
    assert.equal(result.at(-1)?.reason?.kind, 'stop', JSON.stringify(result.at(-1)))
  }
  assert.equal(received.length, 2)
  for (const input of received) {
    const system = input.system ?? ''
    const prompt = input.messages.flatMap(message => message.content.map(block => block.text)).join('\n')
    assert.match(system, /预设前段·5/)
    assert.doesNotMatch(system, /预设中段|预设后段/)
    assert.match(prompt, /玩家输入[\s\S]*预设中段·5[\s\S]*预设后段·5$/)
    assert.doesNotMatch((system + prompt).replace('写作 Skill 原文 <%= 2 + 3 %>', ''), /<%=/)
    for (const phase of ['预设前段', '预设中段', '预设后段']) assert.equal((system + prompt).split(phase).length, 2)
  }
  const whiteGloveInput = received[1].messages.flatMap(message => message.content.map(block => block.text)).join('\n')
  assert.match(whiteGloveInput, /白手套资料[\s\S]*写作 Skill 原文 <%= 2 \+ 3 %>[\s\S]*预设后段·5$/)
  assert.equal(whiteGloveInput.split('写作 Skill 原文').length, 2)
  assert.deepEqual(received[1].messages.find(message => message.source?.trace?.writingSkills)?.source.trace.writingSkills,
    [{ name: 'test-prose', path: 'SKILL.md' }])
  assert.equal(preparationCount, 1)
  assert.ok(received[1].messages.some(message => message.source?.form === 'inject'))
})

test('Tavern sends and logs the same request after a template renders blank prompts', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const log = memoryLog()
  const received = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    modelStream: async function * (input) {
      if (input.messages.some(message => message.content.every(block => block.type === 'text' && !block.text.trim()))) {
        throw Error('400: message content cannot be empty')
      }
      received.push(input)
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  t.after(() => h.dispose())
  const sessionId = h.target.agent.session.id
  const chat = { id: 'template-game', mode: 'story', requestMode: 'dsh' }
  let renders = 0
  registerModelStreamHooks({
    ctx: h.ctx, sessionStore: h.ctx.sessions, agentRegistry: h.ctx.agents,
    backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
    chatForSession: async () => chat, chatHeaderForSession: async id => id === sessionId ? chat : undefined,
    foregroundStrategies: createForegroundOrchestrationStrategies({ nativePlay: {} }),
    fullTemplateRuntime: { forSession: () => ({ async projectRequestProjection({ messages }) {
      renders++
      return { system: ' \n', messages: [{ ...messages[0], content: [{ type: 'text', text: '' }] }, messages[1]] }
    } }) },
    modelRequestLog: log, worldbookRecallLog: { requested: async () => {} }, requestCoordinates: new Map(),
    str: value => typeof value === 'string' ? value : ''
  })
  const hidden = { role: 'user', content: [{ type: 'text', text: '<% if (false) { %>旧提示<% } %>' }] }
  const visible = { role: 'user', content: [{ type: 'text', text: '继续故事' }] }
  const oldSeeds = legacySeedMessages(sessionId)
  oldSeeds[0].source = { kind: 'plugin', plugin: 'dsh-tavern', form: 'synthetic-trajectory', version: 1 }
  const tools = [{ name: 'submit_story', description: 'Save story', parameters: { type: 'object' } }]
  const toolHistory = { tools: [{ name: 'bash', description: 'Old tool', parameters: { type: 'object' } }], updates: [] }
  const original = Object.freeze({ sessionId, provider: 'initialization-fixture', model: 'text', system: '模板规则', messages: Object.freeze([...oldSeeds, hidden, visible]),
    tools, toolHistory })
  const before = structuredClone(original)
  const events = await Array.fromAsync(h.ctx.llm.stream(original))

  assert.equal(events.at(-1)?.reason.kind, 'stop', JSON.stringify(events.at(-1)))
  assert.equal(renders, 1)
  assert.deepEqual(received.map(input => input.messages.flatMap(message => message.content.map(block => block.text))), [['继续故事']])
  assert.equal(received[0].toolHistory, undefined)
  assert.deepEqual(received[0].tools, tools)
  const { requests } = await log.evidence(chat.id)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].request.messages, [visible])
  assert.equal(requests[0].request.system, undefined)
  assert.equal(requests[0].request.toolHistory, undefined)
  assert.deepEqual(requests[0].request.tools, tools)
  assert.deepEqual(original, before)
})

function install(log, headers, pluginSettlementProgress, beginReplyObserver, emitted, agentRegistry = { get: () => undefined }, worldbookRecallLog = { requested: async () => {} }) {
  let stream
  const game = { id: 'chat-game', mode: 'story', requestMode: 'sillytavern' }
  const ctx = { on(name, fn) { if (name === 'llm/stream') stream = fn }, llm: {}, get() {}, logger: () => ({ warn() {} }) }
  const observers = createPresentationObservers()
  if (beginReplyObserver) observers.register("test", {beginReply:beginReplyObserver})
  registerModelStreamHooks({
    ctx, agentRegistry,
    sessionStore: { get: id => headers[id] && { id, header: headers[id] }, flush() {} },
    backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
    chatForSession: async () => undefined,
    chatHeaderForSession: async id => id === 'session-game' ? game : undefined,
    foregroundStrategies: { projectRequest: () => null, completeRequest() {} },
    fullTemplateRuntime: {}, modelRequestLog: log, pluginSettlementProgress, openReplyObservers:observers.openReply, requestCoordinates: new Map([['session-game', { turn: 2, step: 1 }]]), str: value => typeof value === 'string' ? value : '',
    sessionStateForSession: async () => null, updateChat: async () => {}, worldbookRecallLog, runtimePrompt: () => '', storyRetention: async () => ({})
  })
  return async (sessionId, signal) => {
    const chunks = []
    for await (const chunk of stream({ sessionId, signal, messages: [{ role: 'user', content: [{ type: 'text', text: '结算' }] }] }, async function * () { if (emitted) yield * emitted(); else { yield { type: 'text-delta', text: '好' }; yield { type: 'finish', reason: { kind: 'stop' } } } })) chunks.push(chunk)
    return chunks
  }
}

test('世界书请求日志关联不抢在模型流启动前拼接提示词', async () => {
  const events = []
  const send = install(memoryLog(), {}, null, null, async function * () {
    events.push('provider-started')
    yield { type: 'text-delta', text: '正文' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, undefined, { requested: async () => { events.push('recall-log') } })
  await send('session-game')
  assert.deepEqual(events, ['provider-started', 'recall-log'])
})

test('正文等待首字及流中停顿超过 90 秒仍可继续，不被当作用户停止', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const cancellations = []
  let resume, ready
  const paused = new Promise(resolve => { ready = resolve })
  const gate = new Promise(resolve => { resume = resolve })
  let resumeAgain, readyAgain
  const pausedAgain = new Promise(resolve => { readyAgain = resolve })
  const gateAgain = new Promise(resolve => { resumeAgain = resolve })
  const log = memoryLog()
  const send = install(log, {}, null, null, async function * () {
    ready(); await gate
    yield { type: 'text-delta', text: '开头' }
    readyAgain(); await gateAgain
    yield { type: 'text-delta', text: '结尾' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, { get: () => ({ cancel: reason => cancellations.push(reason) }) })
  const result = send('session-game')
  // Attach immediately so the old watchdog's rejection is observed by the test.
  result.catch(() => {})
  await paused
  t.mock.timers.tick(120000)
  resume()
  // If the stream failed, propagate that failure rather than waiting for its next pause.
  await Promise.race([pausedAgain, result])
  t.mock.timers.tick(120000)
  resumeAgain()
  assert.equal((await result).map(chunk => chunk.text || '').join(''), '开头结尾')
  assert.deepEqual(cancellations, [])
  assert.equal((await log.evidence('chat-game')).requests[0].response.error, null)
})

test('用户主动停止仍能结束不响应的模型流，不必等待接口返回', async () => {
  const controller = new AbortController()
  let resume, ready
  const paused = new Promise(resolve => { ready = resolve })
  const gate = new Promise(resolve => { resume = resolve })
  const send = install(memoryLog(), {}, null, null, async function * () {
    ready(); await gate
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const result = send('session-game', controller.signal)
  result.catch(() => {})
  await paused
  controller.abort()
  try { await assert.rejects(result, /模型请求已停止/) }
  finally { resume() }
})

test('传输截断已有正文时按输出上限收尾，不把已显示的文字丢掉', async () => {
  const cancellations = []
  const send = install(memoryLog(), {}, null, null, async function * () {
    yield { type: 'text-delta', text: '未完成正文' }
  }, { get: () => ({ cancel: reason => cancellations.push(reason) }) })
  const chunks = await send('session-game')
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.kind, 'max-tokens')
  assert.equal(chunks.at(-1).reason.recoveredFrom, 'interrupted')
  assert.deepEqual(cancellations, [])
})

test('一个字都没写就缺少结束标记时仍按流中断报错', async () => {
  const send = install(memoryLog(), {}, null, null, async function * () {
    yield { type: 'reasoning-delta', text: '只有思考，没有正文' }
  })
  await assert.rejects(send('session-game'), /未收到完整结束标记/)
})

test('a plugin agent created under a game is logged as that game\'s background request', async () => {
  const log = memoryLog()
  await log.record({ chat: { id: 'chat-game' }, coordinates: { turn: 7 }, options: { sessionId: 'session-game', messages: [] } })
  const events = []
  const send = install(log, { 'na-session-game': { parentSession: 'session-game' }, 'stray': { parentSession: 'elsewhere' } }, { model: (game, event) => events.push(game + ':' + event) })
  assert.equal((await send('na-session-game')).length, 2, 'the response still streams through')
  assert.deepEqual(events, ['session-game:start', 'session-game:output', 'session-game:end'], 'the game\'s plugin settlement progress follows its agent')
  await send('stray')
  const found = await log.latestForSession('na-session-game')
  assert.equal(found.scope, 'background')
  assert.equal(found.task, 'subagent')
  assert.equal(found.turn, 7, 'filed under the game\'s latest turn')
  assert.equal(found.request.messages[0].content[0].text, '结算')
  assert.equal(await log.latestForSession('stray'), null, 'agents outside a game are not logged')
})

test('the real model-stream hook keeps foreground story text when a provider ends with an error', async () => {
  const beginnings = []; let shown = '', cancelled = 0
  const begin = (...args) => { beginnings.push(args.slice(0,2)); return { update: text => { shown = text }, cancel: () => cancelled++, discard() {} } }
  const send = install(memoryLog(), {}, null, begin, async function * () {
    yield { type: 'reasoning-delta', text: 'Reasoning is not story.' }
    yield { type: 'text-delta', text: 'Story.\n' }
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Provider finish_reason: error', code: 'PI_AI_ERROR' } } }
  })
  const chunks = await send('session-game')
  assert.equal(chunks.length, 3, 'text and reasoning deltas still stream through unchanged')
  assert.equal(chunks.at(-1).reason.kind, 'max-tokens')
  assert.equal(chunks.at(-1).reason.recoveredFrom, 'error')
  assert.deepEqual(beginnings, [['session-game', 2]])
  assert.equal(shown, 'Story.\n')
  assert.equal(cancelled, 0)
  await send('unrelated')
  assert.equal(beginnings.length, 1)
})

test('内容审核或安全策略提前结束时保留已流式输出的正文，仅空正文才走失败清理', async () => {
  for (const message of ['Provider finish_reason: content_filter', 'Provider stopped with: SAFETY']) {
    let shown = '', cancelled = 0
    const begin = () => ({ update: text => { shown = text }, cancel: () => cancelled++, discard() {} })
    const send = install(memoryLog(), {}, null, begin, async function * () {
      yield { type: 'text-delta', text: '已经流式输出的半截正文' }
      yield { type: 'finish', reason: { kind: 'error', failure: { message, code: 'PI_AI_ERROR' } } }
    })
    const chunks = await send('session-game')
    assert.equal(chunks.at(-1).reason.kind, 'max-tokens', message)
    assert.equal(chunks.at(-1).reason.recoveredFrom, 'error', message)
    assert.equal(shown, '已经流式输出的半截正文')
    assert.equal(cancelled, 0)
  }

  // 仅输出思考而没有正文时，仍走失败清理
  let cancelledEmpty = 0
  const beginEmpty = () => ({ update() {}, cancel: () => cancelledEmpty++, discard() {} })
  const sendEmpty = install(memoryLog(), {}, null, beginEmpty, async function * () {
    yield { type: 'reasoning-delta', text: '只有思考，没有正文' }
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Provider stopped with: SAFETY', code: 'PI_AI_ERROR' } } }
  })
  const emptyChunks = await sendEmpty('session-game')
  assert.equal(emptyChunks.at(-1).reason.kind, 'error')
  assert.equal(cancelledEmpty, 1)

  // submit_story 工具流已输出正文后遇到 SAFETY 也应转为 max-tokens 保留
  let cancelledTool = 0
  const beginTool = () => ({ update() {}, cancel: () => cancelledTool++, discard() {} })
  const sendTool = install(memoryLog(), {}, null, beginTool, async function * () {
    yield { type: 'tool-call-delta', id: 'c1', name: 'submit_story', argumentsDelta: '{"content":"工具流已写出的正文片段' }
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Provider stopped with: SAFETY', code: 'PI_AI_ERROR' } } }
  })
  const toolChunks = await sendTool('session-game')
  assert.equal(toolChunks.at(-1).reason.kind, 'max-tokens')
  assert.equal(toolChunks.at(-1).reason.recoveredFrom, 'error')
  assert.equal(cancelledTool, 0)
})

test('a plugin settlement reports which plugin is settling and whether its agent is producing output', async () => {
  const { createPluginSettlementProgress } = await import('../tavern-plugin/lib/domain/plugin-settlement-progress.js')
  let clock = 1000
  const progress = createPluginSettlementProgress({ now: () => clock })
  const finish = progress.begin('session-game', 'anchor')
  assert.deepEqual(progress.snapshot('session-game'), { phase: 'preparing', startedAt: 1000, lastProgressAt: 1000, plugin: 'anchor' })
  clock = 2000; progress.model('session-game', 'start')
  clock = 3000; progress.model('session-game', 'output')
  assert.equal(progress.snapshot('session-game').phase, 'model')
  assert.equal(progress.snapshot('session-game').lastProgressAt, 3000)
  progress.model('session-game', 'end')
  assert.equal(progress.snapshot('session-game').phase, 'tool')
  finish()
  assert.equal(progress.snapshot('session-game'), null)
})

test('a hung presentation initializer cannot hold up the real foreground stream', async () => {
  let resolve, cancelled = 0
  const pending = new Promise(done => { resolve = done })
  const send = install(memoryLog(), {}, null, () => pending)
  const chunks = await send('session-game')
  assert.equal(chunks.map(chunk => chunk.text || '').join(''), '好')
  resolve({update() { assert.fail('finished request must not be revived') }, cancel() { cancelled++ }})
  await new Promise(done => setImmediate(done))
  assert.equal(cancelled, 1)
})
