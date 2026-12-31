import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { KNOWN_SESSION_EVENT_TYPES } from './fixtures/dsh-session-host.mjs'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'
import { createForegroundFrameBuilder } from '../tavern-plugin/lib/domain/agent-input-frame.js'
import { createForegroundFrameSessionAdapter } from '../tavern-plugin/lib/domain/foreground-frame-session-adapter.js'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { installPlayContextPolicy } from '../tavern-plugin/lib/domain/play-request-policy.js'
import { sessionStablePrefixSections } from '../tavern-plugin/lib/domain/session-stable-prefix.js'
import systemPromptSections from '../tavern-plugin/lib/domain/system-prompt-sections.cjs'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { projectVirtualWorldbookPrefix } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { createBoundScriptActivation } from '../tavern-plugin/lib/domain/bound-script-activation.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'
import { holdHostSessionTurns } from '../tavern-plugin/lib/host/sessions.js'

const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }

test('a fenced native Agent rejects followup before the inbox accepts it and can retry after release', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const chat = await h.open().start(h.input)
  const { agent, session } = h.target
  const before = sessionEvents(session).length
  const input = { id: 'rotation-retry', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] }
  const release = holdHostSessionTurns(session, chat.sessionId)
  try {
    assert.throws(() => agent.followup(input), /正在换轨/)
    await agent.whenIdle()
    assert.equal(sessionEvents(session).length, before)
    assert.equal(h.requests.length, 0)
  } finally { release() }
  agent.followup(input)
  await agent.whenIdle()
  assert.equal(h.requests.length, 1)
  assert.ok(h.requests[0].messages.some(message => message.id === input.id))
})

for (const recover of [false, true]) test(recover ? 'an old empty save recovers its opening chooser before selecting a scene' : 'a display-only greeting starts with an opening chooser and can select a scene', native, async t => {
  const marker = '<ScenePicker/>'
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    cardOverrides: { first_mes: marker, alternate_greetings: ['SCENE_SOURCE'] }
  })
  t.after(() => h.dispose())
  const promptRule = { findRegex: marker, replaceString: '', placement: [2], promptOnly: true }
  const globalRule = { findRegex: marker, replaceString: 'PICKER_SOURCE', placement: [2], markdownOnly: true }
  h.state.openingPreset = { regexScripts: [
    { regexKey: 'picker', findRegex: 'PICKER_SOURCE', replaceString: 'PICKER_PRESET', placement: [2], markdownOnly: true },
    { findRegex: 'SCENE_SOURCE', replaceString: 'SCENE_PRESET', placement: [2] }
  ] }
  const displayRule = { findRegex: 'PICKER_PRESET', replaceString: '<button>Choose a scene</button>', placement: [2], markdownOnly: true }
  const sceneRule = { findRegex: 'SCENE_PRESET', replaceString: 'The story begins.', placement: [2] }
  const rules = [globalRule, promptRule, displayRule, sceneRule]
  h.state.extensions = { globalRegexScripts: [globalRule], regexScripts: recover ? [globalRule, promptRule] : rules }
  let initialization = h.open()
  const before = await initialization.start(h.input)
  if (recover) assert.equal(before.messages.length, 0)
  else assert.match(before.messages[0].displayText, /Choose a scene/)
  h.state.extensions.regexScripts = rules
  await h.restoreDetached()
  initialization = h.open()
  if (recover) {
    const togglePicker = enabled => h.persistence.update(before.id, chat => ({
      ...chat, regexOverrides: { preset: { picker: enabled } }
    }), { source: 'test.preset-override' })
    await togglePicker(false)
    assert.equal((await initialization.ensureOpening(before.sessionId)).messages.length, 0)
    await togglePicker(true)
  }
  const restored = await initialization.ensureOpening(before.sessionId)
  assert.equal(restored.id, before.id)
  assert.equal(restored.messages.length, 1)
  assert.equal(restored.messages[0].sourceText, marker)
  assert.equal(restored.messages[0].text, '')
  assert.match(restored.messages[0].displayText, /Choose a scene/)
  await initialization.ensureOpening(before.sessionId)
  const anchors = sessionEvents(h.target.session).filter(e => e.type === 'assistant/message' && e.data?.message?.source?.model === 'character-card')
  assert.equal(anchors.length, 1)
  assert.equal(anchors[0].data.message.content[0].text.trim(), '')
  await h.persistence.update(before.id, chat => ({ ...chat, variables: { chosenMode: 'quiet' } }), { source: 'test.chooser-settings' })
  await initialization.switchOpening(before.sessionId, { swipeId: 1, expectedLifecycleRevision: 0 })
  await h.restoreDetached()
  const selected = await h.open().ensureOpening(before.sessionId)
  assert.equal(selected.messages[0].text, 'The story begins.')
  assert.equal(selected.messages[0].openingChoiceId, 'alternate:0')
  assert.equal(selected.messages[0].openingId, 'alternate:0')
  assert.deepEqual(selected.variables, { chosenMode: 'quiet' })
})

test('the native clock cannot append a timestamp during play', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const clock = await import(new URL('../../dsh-time-context/lib/index.js', bootUrl))
  await h.ctx.plugin(clock, { refreshIntervalMs: 0 }).await()
  const chat = await h.open().start(h.input)
  let mode = chat.mode
  registerRequestHooks({
    ctx: h.ctx, chatForSession: async () => ({ ...chat, mode }),
    foregroundStrategies: { prepareStep: ({ decision }) => decision },
    backgroundAgentRunner: { owns: () => false }, sessionStore: h.ctx.sessions,
    cardMemory: { appendRecall: ({ decision }) => decision }, requestCoordinates: new Map(),
    requestIdForMessages: () => '', tavernRetryLimiter: { handle() {} }
  })

  const hasClockMessage = request => request.messages.some(message => message.source?.kind === 'time-context')
  for (const playMode of ['story', 'script']) {
    mode = playMode
    const input = { id: `${mode}-clock-input`, role: 'user', source: { kind: 'user' },
      content: [{ type: 'text', text: '<tp>5 月 3 日</tp>' }] }
    h.target.agent.followup(input)
    await h.target.agent.whenIdle()
    const request = h.requests.at(-1)
    assert.ok(request.messages.some(message => message.id === input.id && message.content[0].text === input.content[0].text))
    assert.equal(hasClockMessage(request), false)
  }
  assert.equal(h.requests.length, 2)
  assert.ok(!sessionEvents(h.target.session).some(event => event.type === 'user/message' && event.data.source?.kind === 'time-context'))

  mode = 'card'
  await h.continueInPlace()
  assert.equal(h.requests.length, 3)
  assert.equal(hasClockMessage(h.requests[2]), true)
})

test('a script bound after opening reaches the next native request and preserves earlier floors', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false })
  t.after(() => h.dispose())
  const original = await h.open().start(h.input)
  const readChat = () => h.persistence.read(original.id)
  const { updateHeader } = createChatWrites({ persistence: h.persistence, isDeleted: () => false,
    candidatesChanged() {}, syncSummary() {}, publish() {}, syncTemplates() {}, queueCompaction() {} })
  let script
  const activation = createBoundScriptActivation({ readHeader: readChat, updateHeader,
    readScript: async () => script, readCard: async () => ({ script_start: 1 }), readSettings: async () => ({ scriptChunkSize: 750 }),
    scripts: createScriptContinuity(), isBusy: () => false })
  const ctx = { on(name, listener, options) {
    if (name === 'system-prompt/assemble') return h.ctx.on(name, listener, options)
  } }
  registerTurnLifecycleHooks({ ctx, backgroundAgentRunner: { owns: () => false }, hookChatForSession: readChat,
    followScriptBinding: activation.follow, foregroundHandoff: { awaitOpening: async () => {} },
    foregroundStrategies: { assembleSystemPrompt: async (assembly, { chat }) => ({ ...assembly,
      sections: [...assembly.sections, { owner: 'dsh-tavern', name: 'tavern:test-mode', text: 'Mode: ' + chat.mode }] }) },
    readChatCard: async () => ({}), turnOrchestrator: { modeFor: async () => (await readChat()).mode },
    ensureNativeSystemPrefix: async () => {}, publishResourceWorkspace: async () => null, runtimePrompt: () => '', sessionStore: h.ctx.sessions,
    nativeWorldBookTemplateContext: async () => null })

  await h.continueInPlace()
  assert.match(h.requests[0].system, /Mode: story/)
  script = { title: '路线', chunks: [{ id: 'first', text: '第一幕', order: 0 }, { id: 'second', text: '第二幕', order: 1 }] }
  await h.continueInPlace()
  assert.match(h.requests[1].system, /Mode: script/)
  const attached = await readChat()
  assert.deepEqual(attached.messages, original.messages)
  assert.equal(attached.scriptState.sourceOffset, script.chunks[0].text.length)
  assert.equal(attached.scriptState.chunkSize, 750)
})

test('原地切换开场可从保存中恢复，第一条模型请求只看到最终选择', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    cardOverrides: { first_mes: '旧路线', alternate_greetings: ['{{user}}，新路线', ''] }
  })
  t.after(() => h.dispose())
  const initialization = h.open()
  const original = await initialization.start(h.input)
  await initialization.switchOpening(original.sessionId, { swipeId: 2, expectedLifecycleRevision: 0 })
  assert.equal((await h.persistence.read(original.id)).messages[0].openingChoiceId, 'alternate:1')
  h.state.failFlush = true
  await assert.rejects(initialization.switchOpening(original.sessionId, {
    swipeId: 1, message: '{{user}}，新路线', expectedLifecycleRevision: 1
  }), /native flush failure/)
  h.state.failFlush = false
  assert.ok((await h.persistence.read(original.id)).nativeOpeningSwitch)
  await h.restoreDetached()
  const reopened = h.open()
  registerRequestHooks({
    ctx: h.ctx,
    openingRequest: reopened.openingRequest,
    chatForSession: () => h.persistence.read(original.id),
    backgroundAgentRunner: { owns: () => false },
    sessionStore: h.ctx.sessions,
    foregroundStrategies: { prepareStep: ({ decision }) => decision },
    cardMemory: { appendRecall: ({ decision }) => decision },
    requestCoordinates: new Map(),
    requestIdForMessages: () => '',
    tavernRetryLimiter: { handle() {} }
  })
  // Enter the host directly without a view read that would repair the opening first.
  await h.continueWithAgent()
  const recovered = await h.persistence.read(original.id)
  assert.equal(recovered.id, original.id)
  assert.equal(recovered.sessionId, original.sessionId)
  assert.equal(recovered.nativeOpeningSwitch, undefined)
  assert.equal(recovered.messages.length, 1)
  assert.equal(recovered.messages[0].text, '玩家，新路线')
  const replies = h.requests[0].messages.filter(message => message.role === 'assistant')
    .flatMap(message => message.content.map(part => part.text || ''))
  assert.equal(replies.filter(text => text === '玩家，新路线').length, 1)
  assert.ok(!replies.includes('旧路线'))
  await assert.rejects(initialization.switchOpening(original.sessionId, { swipeId: 0, expectedLifecycleRevision: 2 }), /首轮已开始/)
})

test('修改玩家称呼同步更新开场和固定前缀里的 {{user}}，不注入额外 player-identity 消息，保留骰点与存档变量', native, async t => {
  const source = '{{setvar::gold::30}}玩家站在门外。{{user}}，你好。骰点 {{roll::1d6}}。'
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    cardOverrides: { first_mes: source, description: '{{user}} 是主角。' }
  })
  t.after(() => h.dispose())
  const initialization = h.open()
  const original = await initialization.start(h.input)
  const firstText = original.messages[0].text
  assert.match(firstText, /^玩家站在门外。玩家，你好。骰点 [1-6]。$/)
  const frames = createForegroundFrameBuilder()
  const adapter = createForegroundFrameSessionAdapter()
  const chatForSession = () => h.persistence.read(original.id)
  const legacyIdentity = { id: 'old-player-identity', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'player-identity' },
    content: [{ type: 'text', text: '<player_identity>\nThe current player is "玩家".\n</player_identity>' }] }
  h.target.session.append('user/message', legacyIdentity, { surfaceOp: 'append' })
  await h.checkpoint()
  installPlayContextPolicy(h.ctx, { stateFor: chatForSession,
    systemSectionsFor: (_id, text) => systemPromptSections.buildSystemSectionSpans(text, sessionStablePrefixSections(h.target.session)) })
  const foregroundStrategies = createForegroundOrchestrationStrategies({ nativePlay: {
    modeFor: async () => 'story', filterMessages: messages => messages, resolvePreset: async () => null,
    visibleTools: async () => [], controlledToolNames: new Set(),
    async prepareTurn({ turn, userText }) {
      const chat = await chatForSession()
      return { frame: frames.build({
        chatId: chat.id, branchId: 'native', operationId: 'turn-' + turn, turn, basedOnRevision: 0,
        inputs: [{ kind: 'foreground.user-input', sourceText: userText, projectedText: userText }]
      }) }
    },
    appendFrame: adapter.append, recordFrame() {}
  } })
  registerRequestHooks({
    ctx: h.ctx, openingRequest: initialization.openingRequest, chatForSession, foregroundStrategies,
    backgroundAgentRunner: { owns: () => false }, sessionStore: h.ctx.sessions,
    cardMemory: { appendRecall: ({ decision }) => decision }, requestCoordinates: new Map(),
    requestIdForMessages: () => '', tavernRetryLimiter: { handle() {} }
  })
  await h.continueWithAgent()
  assert.match(h.requests[0].system, /玩家 是主角。/)
  await h.persistence.update(original.id, chat => {
    chat.macroState.local.gold = '50'
    return chat
  })
  assert.equal(await initialization.setPlayerName(original.sessionId, '  旅人  '), '旅人')
  await h.restoreDetached()
  const saved = await h.open().ensureOpening(original.sessionId)
  const renamed = firstText.replace('玩家，你好。', '旅人，你好。')
  assert.equal(saved.macroState.userName, '旅人')
  assert.equal(saved.macroState.local.gold, '50')
  assert.equal(saved.messages[0].sourceText, source)
  assert.equal(saved.messages[0].projectionText, renamed)
  assert.equal(saved.messages[0].displayText, renamed)
  assert.equal(saved.openingText, renamed)
  assert.equal(saved.tavernHelperLifecycleRevision, original.tavernHelperLifecycleRevision)
  await h.continueWithAgent()
  const replies = h.requests[1].messages.filter(message => message.role === 'assistant')
    .map(message => message.content.map(part => part.text || '').join(''))
  assert.equal(replies.filter(text => text === renamed).length, 1)
  assert.ok(!replies.includes(firstText))
  assert.match(h.requests[1].system, /旅人 是主角。/)
  assert.doesNotMatch(h.requests[1].system, /玩家 是主角。/)
  await h.continueInPlace()
  assert.equal(h.requests.length, 3)
  assert.equal(h.requests[2].system, h.requests[1].system, '不改名时系统前缀字节保持稳定')
  assert.doesNotMatch(JSON.stringify(h.requests), /player-identity|player_identity/)
  assert.ok(h.target.session.deriveMessages().some(message => message.id === legacyIdentity.id))
})

test('a rich opening starts and renames safely in a native session', native, async t => {
  const source = '<div>{{ panelLabel }}</div><script>globalThis.player = "{{user}}";</script>'
  const description = '示例 {{ example }} 与 if (true) {{ let x = 1; }}'
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { cardOverrides: { first_mes: source, description } })
  t.after(() => h.dispose())
  const initialization = h.open()
  const original = await initialization.start(h.input)
  const playerName = 'Alex "Ace"'
  await initialization.setPlayerName(original.sessionId, playerName)
  await h.continueWithAgent()
  const saved = (await h.persistence.read(original.id)).messages[0]
  const nativeReply = h.requests[0].messages.find(message => message.role === 'assistant' && message.content.some(part => part.text === saved.text))
  assert.equal(saved.sourceText, source)
  assert.ok(nativeReply, 'the host request uses the saved opening')
  assert.ok(h.requests[0].system.includes(description), 'the host receives literal braces in prompt sections')
  assert.match(saved.displayText, /\{\{ panelLabel \}\}/)
  const sandbox = {}
  vm.runInNewContext(saved.displayText.match(/<script>([\s\S]*?)<\/script>/)[1], sandbox)
  assert.equal(sandbox.player, playerName)
})

test('player persona is sent once, and switching or clearing it replaces the native request context', native, async t => {
  const medic = { id: 'medic', name: '药师', description: '{{user}} 曾救过 {{char}}。' }
  const courier = { id: 'courier', name: '药师', description: '{{user}} 带着绝密信件。' }
  const settings = { playerPersonas: { items: [medic, courier], defaultId: medic.id } }
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { settings })
  t.after(() => h.dispose())
  const initialization = h.open()
  const chat = await initialization.start({ ...h.input, userName: '' })
  assert.equal(chat.macroState.userName, medic.name)
  assert.ok(chat.openingText.includes(medic.name))
  await h.continueWithAgent()
  assert.equal(h.requests[0].system.split(`药师 曾救过 ${chat.cardName}。`).length - 1, 1)
  await initialization.setPlayerPersona(chat.sessionId, courier)
  await h.restoreDetached()
  const reopened = await h.open().ensureOpening(chat.sessionId)
  assert.deepEqual(reopened.playerPersona, courier)
  await h.continueWithAgent()
  assert.match(h.requests[1].system, /药师 带着绝密信件。/)
  assert.doesNotMatch(h.requests[1].system, /曾救过/)
  await h.open().setPlayerName(chat.sessionId, '旅人')
  await h.continueInPlace()
  assert.match(h.requests[2].system, /旅人 带着绝密信件。/)
  assert.deepEqual((await h.persistence.read(chat.id)).playerPersona, courier)
  await h.open().setPlayerPersona(chat.sessionId, null)
  await h.continueInPlace()
  assert.doesNotMatch(h.requests[3].system, /player_persona|绝密信件/)
  const saved = await h.persistence.read(chat.id)
  assert.equal(saved.playerPersona, undefined)
  assert.equal(saved.macroState.userName, '旅人')
})

test('已有对局应用全局或人物卡绑定的人设，并保留后来手改的称呼', native, async t => {
  const host = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => host.dispose())
  const game = host.open()
  const chat = await game.start({ ...host.input, userName: '' })
  assert.equal(chat.macroState.userName, '你')
  const global = { id: 'poet', name: '诗人', description: '四处写诗。' }
  const bound = { id: 'medic', name: '药师', description: '{{user}} 熟悉药草。' }
  const library = { items: [global, bound], defaultId: global.id, cardDefaults: {} }
  const sync = () => game.syncPlayerPersona(chat.sessionId, () => library)
  assert.equal(await sync(), global.name)
  library.cardDefaults[chat.cardPath] = bound.id
  const results = await Promise.all([sync(), sync()])
  assert.deepEqual(results, [bound.name, undefined])
  assert.deepEqual((await host.persistence.read(chat.id)).playerPersona, bound)
  await game.setPlayerName(chat.sessionId, '旅人')
  assert.equal(await sync(), undefined)
  const saved = await host.persistence.read(chat.id)
  assert.equal(saved.macroState.userName, '旅人')
  assert.equal(saved.openingText, '旅人，你好。')
  await host.continueWithAgent()
  assert.match(host.requests[0].system, /旅人 熟悉药草。/)
  await game.setPlayerPersona(chat.sessionId, null)
  assert.equal(await sync(), undefined)
  assert.equal((await host.persistence.read(chat.id)).playerPersona, undefined)
})

test('first native reply uses the prepared static worldbook in the actual system prompt', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false })
  t.after(() => h.dispose())
  let chat = { ...await h.open().start(h.input), worldbookStrategy: 'native-skills' }
  let preparations = 0
  const worldBook = { view: { entries: [
    { ref: 'visible', constant: true, content: '已准备的常驻规则' },
    { ref: 'hidden', constant: true, content: '预处理隐藏的规则' },
    { ref: 'disabled', constant: true, enabled: false, content: '已禁用的常驻规则' },
    { ref: 'controller', constant: true, content: '@@preprocessing\n<% controller %>' }
  ] } }
  const project = createForegroundWorldbook({
    bound: async () => worldBook,
    runtime: async () => ({
      async prepareWorldbook(entries) {
        preparations++
        return { entries: entries.filter(entry => entry.uid !== 'hidden'), scopes: {} }
      },
      async render() { return { ok: true, text: '控制器输出', scopes: {} } }
    }),
    globalVariables: async () => ({})
  })
  t.after(() => project.dispose())
  const foregroundStrategies = createForegroundOrchestrationStrategies({ nativePlay: {
    modeFor: async () => 'story', filterMessages: messages => messages, resolvePreset: async () => null,
    visibleTools: async () => [], controlledToolNames: new Set(),
    async prepareTurn({ turn, userText }) {
      const prepared = await project({ requestKey: String(turn), chat, card: { name: '角色' }, userText })
      assert.equal(prepared.error, null)
      chat = { ...chat, worldBookVirtualState: prepared.virtualState }
      return { frame: { userInput: { projectedText: userText }, source: {
        worldBook: { virtualWorldbook: { scope: prepared.virtualState.scope } },
        regenerationMaterials: { worldbookPrefix: prepared.prefixContext }
      } } }
    },
    appendFrame: ({ messages }) => ({ messages }), recordFrame() {}
  } })
  // The fixture owns turn finalization. Mount the two production hooks that
  // deliver prepared content through the real host assembler and step loop.
  const ctx = { on(name, listener, options) {
    if (name === 'system-prompt/assemble' || name === 'agent/pre-step') return h.ctx.on(name, listener, options)
  } }
  const backgroundAgentRunner = { owns: () => false }, readChat = async () => chat
  registerTurnLifecycleHooks({ ctx, foregroundStrategies, backgroundAgentRunner, hookChatForSession: readChat, foregroundHandoff: { awaitOpening: async () => {} },
    readChatCard: async () => ({}), turnOrchestrator: { modeFor: async () => 'story' }, ensureNativeSystemPrefix: async () => {},
    publishResourceWorkspace: async () => null, runtimePrompt: () => '', sessionStore: h.ctx.sessions,
    nativeWorldBookTemplateContext: async (current, _card, options) => projectVirtualWorldbookPrefix(worldBook, current, options) })
  registerRequestHooks({ ctx, foregroundStrategies, backgroundAgentRunner, chatForSession: readChat, sessionStore: h.ctx.sessions,
    cardMemory: { appendRecall: ({ decision }) => decision }, requestIdForMessages: () => '', tavernRetryLimiter: { handle() {} } })

  const pending = projectVirtualWorldbookPrefix(worldBook, chat, { restore: false })
  assert.equal(pending.prefixContext, '')
  assert.equal(pending.visibilityPending, true)
  await h.continueInPlace()
  assert.equal(h.requests.length, 1)
  assert.equal(preparations, 1, 'assembly and first pre-step share one preparation')
  const first = h.requests[0].system
  assert.match(first, /<lorebook_constant>\n已准备的常驻规则/)
  assert.equal(first.split('已准备的常驻规则').length - 1, 1)
  assert.doesNotMatch(first, /预处理隐藏的规则|已禁用的常驻规则|控制器输出|Fixture constant worldbook/)
  await h.continueInPlace()
  assert.equal(preparations, 2)
  assert.equal(h.requests[1].system, first)

  worldBook.view.entries[0].enabled = false
  await h.continueInPlace()
  assert.equal(preparations, 3)
  assert.doesNotMatch(h.requests[2].system, /<lorebook_constant>|已准备的常驻规则|预处理隐藏的规则/)
})

for (const initialAppend of ['', '第一版']) test(`native play puts the live system append before the preset (initially ${initialAppend ? 'set' : 'empty'})`, native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false })
  t.after(() => h.dispose())
  const chat = await h.open().start(h.input)
  assert.equal(chat.requestMode, 'dsh')
  let append = initialAppend
  const resolveAppend = () => append
  const foregroundStrategies = createForegroundOrchestrationStrategies({ nativePlay: {
    modeFor: async () => 'story', filterMessages: messages => messages, systemAppend: resolveAppend,
    resolvePreset: async () => ({ front: { entries: [{ role: 'system', content: '酒馆预设前段' }] } }),
    visibleTools: async () => [], controlledToolNames: new Set(),
    prepareTurn: async ({ userText }) => ({ frame: { userInput: { projectedText: userText }, source: {} } }),
    appendFrame: ({ messages }) => ({ messages }), recordFrame() {}, keepTransientFramesOffSurface: true
  } })
  const ctx = { on(name, listener, options) {
    if (name === 'system-prompt/assemble' || name === 'agent/pre-step') return h.ctx.on(name, listener, options)
  } }
  const backgroundAgentRunner = { owns: () => false }, readChat = async () => chat
  registerTurnLifecycleHooks({ ctx, foregroundStrategies, backgroundAgentRunner, hookChatForSession: readChat,
    foregroundHandoff: { awaitOpening: async () => {} }, readChatCard: async () => ({}),
    turnOrchestrator: { modeFor: async () => 'story' }, ensureNativeSystemPrefix: async () => {},
    publishResourceWorkspace: async () => null, runtimePrompt: () => '', systemAppend: resolveAppend, sessionStore: h.ctx.sessions,
    nativeWorldBookTemplateContext: async () => null,
    pluginPromptSections: async () => [{ name: 'tavern-plugin:fixture:format', text: '插件格式' }] })
  registerRequestHooks({ ctx, foregroundStrategies, backgroundAgentRunner, chatForSession: readChat, sessionStore: h.ctx.sessions,
    cardMemory: { appendRecall: ({ decision }) => decision }, requestIdForMessages: () => '', tavernRetryLimiter: { handle() {} } })
  h.ctx.on('llm/stream', (request, next) => {
    const projected = foregroundStrategies.projectRequest(request)
    return projected ? h.ctx.llm.stream(projected) : next()
  })

  const turns = [initialAppend, '第一版', '第一版', '第二版', '  ', '恢复版', '恢复版']
  const committed = []
  for (const [index, value] of turns.entries()) {
    append = value
    if (index === turns.length - 1) {
      await h.checkpoint()
      await h.continueWithAgent({ kind: 'user' })
    } else {
      await h.continueInPlace({ kind: 'user' })
    }
    committed.push(sessionEvents(h.target.session).filter(event =>
      event.type === 'system/message' && event.data.message.source?.sections?.some(section => section.name === 'tavern:system-append')
    ).length)
  }
  assert.equal(h.requests.length, turns.length)
  const systems = h.requests.map(request => request.messages.filter(message => message.role === 'system'))
  const initialText = systems[0][0].content.map(block => block.text).join('\n\n')
  const untouched = initialText.replace(/^<system_append>\n[\s\S]*?\n<\/system_append>\n\n/, '')
  assert.ok(untouched.startsWith('酒馆预设前段\n\n'))
  assert.match(untouched, /插件格式$/)
  const indexed = systems[0][0].source.sections.some(section => Number.isInteger(section.contentIndex))
  for (const [index, messages] of systems.entries()) {
    const value = turns[index].trim()
    assert.equal(messages.length, 1)
    const [{ content, source }] = messages
    const instruction = value ? '<system_append>\n' + value + '\n</system_append>' : ''
    assert.equal(content.map(block => block.text).join('\n\n'), [instruction, untouched].filter(Boolean).join('\n\n'))
    if (indexed) {
      const preset = source.sections.find(section => section.name === 'tavern:runtime-preset-front')
      assert.equal(preset.contentIndex, value ? 1 : 0)
      assert.equal(content[preset.contentIndex].text, '酒馆预设前段')
      assert.equal(source.sections.find(section => section.name === 'tavern:system-append')?.contentIndex, value ? 0 : undefined)
    }
  }
  if (indexed) assert.deepEqual(committed, [initialAppend ? 1 : 0, 1, 1, 2, 3, 4, 4])
  assert.equal(committed[1], committed[2], 'stable settings commit no further append section')
  assert.equal(committed[5], committed[6], 'restoring the session commits no further append section')
})

// Released V4 rejects a surface event written before a turn opened. Every
// Tavern-written archive must satisfy that contract, or the play history stops
// loading with "system/message does not match an open turn and step".
for (const scenario of ['opening', 'import']) test(`native ${scenario} archive satisfies the released V4 relationship contract`, native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  if (scenario === 'import') {
    const text = [{ chat_metadata: {} }, { is_user: false, mes: '导入开场' }, { is_user: true, mes: '走到花店' },
      { is_user: false, mes: '抵达花店' }].map(JSON.stringify).join('\n')
    await h.importHistory({ ...h.input, text, operationId: `v4-contract-${scenario}` })
  } else {
    await h.open().start(h.input)
  }
  await h.continueWithAgent()
  const { assertReleasedV4Relationships } = await import(
    new URL('../../dsh-session-format-v3-to-v4/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  const session = h.target.session
  assertReleasedV4Relationships(
    { header: session.header, events: sessionEvents(session), inheritedEventCount: 0 }, KNOWN_SESSION_EVENT_TYPES)
})

for (const phase of ['front', 'back']) test(`native Agent preserves fixed system background with ${phase} preset`, native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { preset: { [phase]: { entries: [{ role: 'system', content: '预设验证要求' }] } } })
  t.after(() => h.dispose())
  await h.open().start(h.input)
  await h.continueWithAgent()
  assert.equal(h.requests.length, 1)
  const request = h.requests[0]
  const systems = request.system
  assert.match(systems, /不可丢失的固定背景/)
  assert.equal(request.messages.filter(m => m.role !== 'system').some(m => JSON.stringify(m.content).includes('不可丢失的固定背景')), false)
  assert.equal(systems.split('不可丢失的固定背景').length - 1, 1)
  assert.ok(request.messages.some(m => JSON.stringify(m.content).includes('预设验证要求')))
})
// Exclude the assistant acknowledgement when reading legacy opening events.
const openingEvents = session => sessionEvents(session).filter(e => e.type === 'assistant/message' && e.data.turn === 1
  && !String(e.data.message?.id || '').startsWith('tavern-seed-trajectory:'))

test('native card workbench starts with no scripted exchange or greeting, and restores idempotently', native, async t => {
  for (const cardPath of ['', 'cards/test.json']) {
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
    t.after(() => h.dispose())
    const chat = await h.open().start({ ...h.input, cardPath, mode: 'card' })
    assert.equal(chat.mode, 'card')
    assert.equal(chat.nativeOpeningAppended, true)
    assert.equal(openingEvents(h.target.session).length, 0)
    const initialMessages = h.target.session.deriveMessages()
    // A card-bound workbench also stores the empty-content fixed-system snapshot (card + constant worldbook).
    const prefix = initialMessages.filter(message => String(message.id).startsWith('tavern-session-prefix:'))
    assert.equal(prefix.length, cardPath ? 1 : 0)
    if (cardPath) assert.deepEqual(prefix[0].content, [])
    // Role and boundaries come from the system prompt, not a fake user/assistant exchange.
    assert.deepEqual(initialMessages.filter(message => !prefix.includes(message)), [])
    await h.restoreDetached()
    const restored = await h.open().ensureOpening(h.input.sessionId)
    assert.equal(restored.id, chat.id)
    assert.equal(h.requests.length, 0)
    assert.deepEqual(h.target.session.deriveMessages(), initialMessages)
  }
})

test('native Session and disk Chat journal recover a failed marker once, then actual Agent starts at turn two', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  h.state.failMarker = true
  await assert.rejects(h.open().start(h.input), /marker failure/)
  assert.equal(openingEvents(h.target.session).length, 1)
  assert.equal(h.requests.length, 0, 'opening never calls a model')
  await h.restoreDetached()
  h.state.failMarker = false
  const recovered = await h.open().ensureOpening(h.input.sessionId)
  assert.equal(recovered.nativeOpeningAppended, true)
  assert.equal(openingEvents(h.target.session).length, 1)
  assert.equal(h.target.session.deriveMessages().length, 2)
  assert.equal(h.target.session.deriveMessages()[0].source.form, 'snapshot')
  assert.equal((await h.persistence.read(recovered.id)).nativeOpeningAppended, true)
  await h.continueWithAgent()
  assert.equal(h.requests.length, 1)
  const messages = h.requests[0].messages
  const nativeSystem = messages.filter(m => m.role === 'system')
  const systemText = h.requests[0].system ?? nativeSystem.map(m => m.content.map(b => b.text || '').join('')).join('\n')
  assert.match(systemText, /不可丢失的固定背景/)
  assert.ok(messages.filter(m => m.role !== 'system').every(message => !JSON.stringify(message.content).includes('不可丢失的固定背景')))
  if (h.target.session.header.version < 3) assert.equal(h.target.session.requestHeader().system, systemText)
  else assert.equal(nativeSystem.length, 1)
  assert.equal(messages.filter(m => m.role === 'assistant' && JSON.stringify(m.content).includes('玩家，你好。')).length, 1)
  assert.ok(messages.every(m => m.source?.form !== 'synthetic-trajectory'))
  assert.deepEqual(sessionEvents(h.target.session).filter(e => e.type === 'turn/start').map(e => e.data.turn), [1, 2])
  assert.equal(sessionEvents(h.target.session).at(-1).type, 'turn/end')
})

test('native restore repairs a saved opening marker after the DSH session log lost its opening event', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  await h.open().start(h.input)
  assert.equal(openingEvents(h.target.session).length, 1)
  await h.restoreDetachedWithoutNativeEvents()
  assert.equal(openingEvents(h.target.session).length, 0)
  assert.equal((await h.open().ensureOpening(h.input.sessionId)).nativeOpeningAppended, true)
  assert.equal(openingEvents(h.target.session).length, 1, '恢复时补写开场，即使存档头已标记 nativeOpeningAppended')
  await h.open().ensureOpening(h.input.sessionId)
  assert.equal(openingEvents(h.target.session).length, 1, '再次打开不重复补写')
})

test('native restore repairs an opening after a prefix-only interruption, then reopening does not duplicate', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  await h.open().start(h.input)
  await h.restoreDetachedWithoutOpeningEvents()
  assert.equal(openingEvents(h.target.session).length, 0)
  assert.ok(sessionEvents(h.target.session).some(event => event.type === 'user/message'
    && String(event.data?.id || '').startsWith('tavern-session-prefix:')))
  const recovered = await h.open().ensureOpening(h.input.sessionId)
  assert.equal(recovered.nativeOpeningAppended, true)
  assert.equal(openingEvents(h.target.session).length, 1)
  await h.open().ensureOpening(h.input.sessionId)
  assert.equal(openingEvents(h.target.session).length, 1)
})

test('failed native flush restores only durable events and finishes the published Chat without another Chat', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  h.state.failFlush = true
  await assert.rejects(h.open().start(h.input), /native flush failure/)
  assert.equal(openingEvents(h.target.session).length, 1, 'the greeting flush is the one that failed')
  await h.restoreDetached()
  assert.equal(openingEvents(h.target.session).length, 0, 'failed flush did not persist the greeting')
  h.state.failFlush = false
  const recovered = await h.open().start(h.input)
  assert.equal(recovered.nativeOpeningAppended, true)
  assert.equal(openingEvents(h.target.session).length, 1)
  assert.equal((await h.open().ensureOpening(h.input.sessionId)).id, recovered.id)
  assert.equal(h.requests.length, 0)
})

 test('imported native history survives disk restore and reaches the next real Agent request exactly once', native, async t => {
 const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
 t.after(() => h.dispose())
 const text = [{chat_metadata:{}},{is_user:false,mes:'导入开场'}, {is_user:true,mes:'走到花店'}, {is_user:false,mes:'抵达花店'}, {is_user:true,mes:'返回邮局'}, {is_user:false,mes:'已回邮局'}].map(JSON.stringify).join('\n')
 await h.importHistory({...h.input,text,operationId:'native-import-test'})
 assert.equal(h.requests.length,0)
 await h.restoreDetached()
 await h.continueWithAgent()
 assert.equal(h.requests.length,1)
 assert.equal(h.requests[0].messages.filter(m=>m.source?.form==='foreground-frame').length,2)
 // Fixed writing rules are sent once and stay in force until they change (foreground-frame-session-adapter.js).
 assert.equal(h.requests[0].messages.filter(m=>m.content.some(b=>b.type==='text' && b.text.includes('Native fixture writing rules'))).length,1)
 const actual=h.requests[0].messages.map(m=>m.content.filter(b=>b.type==='text').map(b=>b.text).join('\n'))
 assert.doesNotMatch(JSON.stringify(actual),/以下规则持续有效|直到另行更新/)
 for(const phrase of ['导入开场','走到花店','抵达花店','返回邮局','已回邮局','继续。']) assert.equal(actual.filter(t=>t===phrase).length,1)
 assert.doesNotMatch(JSON.stringify(actual),/玩家，你好。/)
 for (const phrase of ['不可丢失的固定背景', 'Fixture constant worldbook', 'Fixture recalled worldbook',
   'Fixture card special instruction', 'Fixture card writing constraint']) {
   assert.ok([h.requests[0].system, ...actual].some(text => text?.includes(phrase)), phrase + ' must reach the model adapter')
 }
 assert.equal(sessionEvents(h.target.session).filter(e=>e.type==='turn\/start').at(-1).data.turn,4)
 })
