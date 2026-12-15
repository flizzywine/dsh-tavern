import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { helperHostHarness, helperClient } from './fixtures/helper-host-harness.mjs'
import { TAVERN_COMPATIBILITY_CAPABILITIES } from '../tavern-plugin/lib/domain/tavern-compatibility-diagnostics.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'

const plain = value => JSON.parse(JSON.stringify(value))

function memoryLocalStorage() {
  const map = new Map()
  return {
    get length() { return map.size },
    key(index) { return Array.from(map.keys())[index] ?? null },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null },
    setItem(k, v) { map.set(String(k), String(v)) },
    removeItem(k) { map.delete(String(k)) },
    clear() { map.clear() }
  }
}

test('SillyTavern.getContext() exposes complete ST Virtual Context APIs and lazy json_data', async () => {
  const ls = memoryLocalStorage()
  const fetchCalls = []
  const run = helperHostHarness({
    chatId: 'chat-st-1',
    playerName: '旅人',
    characterName: '顾绒绒',
    chatCompletionModel: 'claude-3-7-sonnet',
    character: {
      name: '顾绒绒',
      path: 'cards/gu-rongrong.json',
      avatar: 'gu-rongrong.png',
      description: 'desc',
      alternate_greetings: ['开场1']
    },
    messages: [{ message_id: 0, role: 'assistant', message: 'hello' }]
  }, {
    localStorage: ls,
    fetch: async (url, init) => {
      fetchCalls.push({ url, init })
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
  })

  const w = run.window
  const ctx = w.SillyTavern.getContext()

  // Account, groups, settings, tokenizers, utils
  assert.equal(ctx.user.handle, 'default-user')
  assert.equal(ctx.userHandle, 'default-user')
  assert.equal(ctx.groupId, null)
  assert.deepEqual(plain(ctx.groups), [])
  assert.equal(ctx.getTokenizerModel(), 'claude-3-7-sonnet')
  assert.equal(ctx.chatCompletionSettings.chat_completion_source, 'custom')
  assert.equal(ctx.chatCompletionSettings.openai_model, 'claude-3-7-sonnet')
  assert.equal(ctx.powerUserSettings.auto_fix_generated_markdown, false)
  assert.equal(ctx.getThumbnailUrl('avatar', 'gu-rongrong.png'), '/thumbnail?type=avatar&file=gu-rongrong.png')
  assert.equal(await ctx.renderExtensionTemplateAsync('ext', 'tpl', { html: '<b>ok</b>' }), '<b>ok</b>')
  assert.equal(typeof ctx.event_types.CHARACTER_EDITED, 'string')
  assert.equal(typeof ctx.event_types.WORLD_INFO_ACTIVATED, 'string')
  assert.equal(typeof ctx.eventSource.on, 'function')
  assert.equal(typeof ctx.callGenericPopup, 'function')
  assert.equal(typeof ctx.Popup, 'function')
  assert.equal(ctx.POPUP_RESULT.AFFIRMATIVE, 1)

  // Token count estimation (CJK + Latin)
  const tokens = await ctx.getTokenCountAsync('你好世界 hello world')
  assert.ok(Number.isInteger(tokens) && tokens >= 6)
  assert.equal(await ctx.getTokenCountAsync(''), 0)

  // accountStorage namespaced over localStorage
  ctx.accountStorage.setItem('theme_pref', 'dark')
  assert.equal(ctx.accountStorage.getItem('theme_pref'), 'dark')
  assert.equal(ls.getItem('dsh-st-account:theme_pref'), 'dark')
  assert.equal(ctx.accountStorage.length, 1)
  ctx.accountStorage.removeItem('theme_pref')
  assert.equal(ctx.accountStorage.getItem('theme_pref'), null)

  // Lazy json_data getter on characters[0]
  const char0 = ctx.characters[0]
  const desc = Object.getOwnPropertyDescriptor(char0, 'json_data')
  assert.equal(typeof desc.get, 'function')
  assert.equal(JSON.parse(char0.json_data).name, '顾绒绒')

  // In-place mutation reflected in lazy json_data & saveCharacter
  char0.data.alternate_greetings.push('开场2')
  assert.deepEqual(JSON.parse(ctx.characters[0].json_data).alternate_greetings, ['开场1', '开场2'])
  assert.equal(await ctx.saveCharacter(), true)
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].url, '/api/characters/merge-attributes')
  const savedBody = JSON.parse(fetchCalls[0].init.body)
  assert.deepEqual(savedBody.alternate_greetings, ['开场1', '开场2'])
  assert.equal(typeof w.saveCharacterDebounced, 'function')

  // Send buttons state & updateMessageBlock bridge
  ctx.deactivateSendButtons()
  assert.equal(ctx.isSendButtonsDeactivated(), true)
  ctx.activateSendButtons()
  assert.equal(ctx.isSendButtonsDeactivated(), false)
  let refreshedId = null
  w.refreshOneMessage = async id => { refreshedId = id }
  await ctx.updateMessageBlock(0)
  assert.equal(refreshedId, 0)

  // saveChatConditional alias
  assert.equal(ctx.saveChatConditional, ctx.saveChat)

  // Compatibility diagnostics no longer mark implemented ST APIs as missing/reject
  const capIds = TAVERN_COMPATIBILITY_CAPABILITIES.map(c => c.id)
  for (const implemented of ['SillyTavern.registerMacro', 'SillyTavern.generateRaw', 'SillyTavern.stopGeneration', 'SillyTavern.clearChat', 'SillyTavern.executeSlashCommandsWithOptions']) {
    assert.ok(!capIds.includes(implemented), `${implemented} should not be in missing/reject capabilities`)
  }
})

test('SillyTavern.generateRaw, generateQuietPrompt, and stopGeneration bridge to DSH helper generation RPCs', async () => {
  const run = helperHostHarness({
    chatId: 'chat-gen',
    characterName: '角色',
    playerName: '玩家',
    messages: [{ message_id: 0, role: 'assistant', message: 'hi' }]
  })
  const ctx = run.window.SillyTavern.getContext()

  const genPromise = ctx.generateRaw({ prompt: '写一句台词', systemPrompt: '你是旁白', prefill: '好的：' })
  const genCall = run.calls().find(c => c.method === 'generateTavernHelperRaw')
  assert.ok(genCall)
  assert.deepEqual(plain(genCall.args.config.ordered_prompts), [
    { role: 'system', content: '你是旁白' },
    { role: 'user', content: '写一句台词' },
    { role: 'assistant', content: '好的：' }
  ])
  run.reply(genCall, { text: '好的：风起了。' })
  assert.equal(await genPromise, '好的：风起了。')

  const quietPromise = ctx.generateQuietPrompt('静默总结')
  const quietCall = run.calls().filter(c => c.method === 'generateTavernHelperRaw').at(-1)
  assert.deepEqual(plain(quietCall.args.config.ordered_prompts), [{ role: 'user', content: '静默总结' }])
  run.reply(quietCall, { text: '总结完成' })
  assert.equal(await quietPromise, '总结完成')

  const stopPromise = ctx.stopGeneration()
  const stopCall = run.calls().find(c => c.method === 'stopAllTavernHelperGeneration')
  assert.ok(stopCall)
  run.reply(stopCall, { stopped: true })
  assert.equal(await stopPromise, true)
})

test('SillyTavern.registerMacro & unregisterMacro integrate with substituteParams, substituteParamsExtended and substitudeMacros', () => {
  const run = helperHostHarness({
    chatId: 'chat-macro',
    playerName: '小明',
    characterName: '小红',
    messages: []
  })
  const w = run.window
  const ctx = w.SillyTavern.getContext()

  let counter = 0
  ctx.registerMacro('realm', '灵界', '当前境界')
  ctx.registerMacro('tick', () => 'T' + (++counter), '动态计数')
  ctx.macros.register('guild', { handler: () => '青云宗', description: '宗门' })

  assert.equal(ctx.substituteParams('{{user}}在{{realm}}({{guild}})-{{tick}}'), '小明在灵界(青云宗)-T1')
  assert.equal(w.substitudeMacros('{{char}}位于{{realm}}-{{tick}}'), '小红位于灵界-T2')
  assert.equal(ctx.substituteParamsExtended('{{realm}}/{{extra}}', { extra: '秘境' }), '灵界/秘境')

  assert.ok(ctx.macros.registry.listMacros().includes('realm'))
  ctx.unregisterMacro('realm')
  assert.equal(ctx.substituteParams('{{realm}}'), '{{realm}}')
})

test('SlashCommandParser registers custom commands and dispatches through triggerSlash & executeSlashCommandsWithOptions', async () => {
  const run = helperHostHarness({ chatId: 'chat-cmd', messages: [] })
  const w = run.window
  const ctx = w.SillyTavern.getContext()

  const received = []
  ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
    name: 'greetings',
    aliases: ['gr'],
    namedArgumentList: [
      ctx.SlashCommandNamedArgument.fromProps({ name: 'mode', typeList: [ctx.ARGUMENT_TYPE.STRING] })
    ],
    unnamedArgumentList: [
      ctx.SlashCommandArgument.fromProps({ description: 'target', typeList: [ctx.ARGUMENT_TYPE.STRING] })
    ],
    callback: (named, unnamed) => {
      received.push({ named, unnamed })
      return `greetings:${named.mode || 'default'}:${unnamed}`
    }
  }))

  const res1 = await w.triggerSlash('/greetings mode=open 第一幕')
  assert.equal(res1, 'greetings:open:第一幕')

  const res2 = await ctx.executeSlashCommandsWithOptions('/gr mode=list 全部')
  assert.equal(res2.isError, false)
  assert.equal(res2.pipe, 'greetings:list:全部')

  const parser = new ctx.SlashCommandParser()
  const closure = parser.parse('/greetings mode=pipe {{pipe}}')
  const res3 = await closure.execute({}, '传入值')
  assert.equal(res3.pipe, 'greetings:pipe:传入值')
})

test('triggerSlash supports built-in ST commands (/echo, /setvar, /getvar, /addvar, /flushvar, /genraw, /newchat, pipes)', async () => {
  const run = helperHostHarness({
    chatId: 'chat-slash',
    chatVariables: { score: 10 },
    globalVariables: { theme: 'starlight' },
    messages: [{ message_id: 0, role: 'assistant', message: 'start' }]
  })
  const w = run.window
  const toasts = []
  w.toastr = {
    success: (m, t) => toasts.push({ level: 'success', m, t }),
    warning: (m, t) => toasts.push({ level: 'warning', m, t }),
    error: (m, t) => toasts.push({ level: 'error', m, t }),
    info: (m, t) => toasts.push({ level: 'info', m, t })
  }

  // /echo with severity and title
  const echoOut = await w.triggerSlash('/echo severity=success title="保存" 已完成')
  assert.equal(echoOut, '已完成')
  assert.deepEqual(toasts[0], { level: 'success', m: '已完成', t: '保存' })

  // /setvar dotted key -> bridges to insertOrAssignVariables -> updateTavernHelperVariables RPC
  const setVarPromise = w.triggerSlash('/setvar key=制作人.姓名 凉宫')
  const setVarCall = run.calls().find(c => c.method === 'updateTavernHelperVariables')
  assert.ok(setVarCall)
  assert.deepEqual(plain(setVarCall.args.option), { type: 'chat' })
  assert.deepEqual(plain(setVarCall.args.variables.制作人), { 姓名: '凉宫' })
  run.reply(setVarCall, { updated: true })
  assert.equal(await setVarPromise, '凉宫')

  // /getvar reads back dotted key
  assert.equal(await w.triggerSlash('/getvar 制作人.姓名'), '凉宫')
  assert.equal(await w.triggerSlash('/getglobalvar theme'), 'starlight')

  // /addvar numeric addition
  const addVarPromise = w.triggerSlash('/addvar key=score 5')
  const addVarCall = run.calls().filter(c => c.method === 'updateTavernHelperVariables').at(-1)
  assert.equal(addVarCall.args.variables.score, 15)
  run.reply(addVarCall, { updated: true })
  assert.equal(await addVarPromise, '15')

  // /genraw with lock=on & system=...
  const genRawPromise = w.triggerSlash('/genraw lock=on system="系统提示" 生成开场白')
  assert.equal(w.SillyTavern.getContext().isSendButtonsDeactivated(), true)
  const genCall = run.calls().find(c => c.method === 'generateTavernHelperRaw')
  assert.deepEqual(plain(genCall.args.config.ordered_prompts), [
    { role: 'system', content: '系统提示' },
    { role: 'user', content: '生成开场白' }
  ])
  run.reply(genCall, { text: '新的开场白' })
  assert.equal(await genRawPromise, '新的开场白')
  assert.equal(w.SillyTavern.getContext().isSendButtonsDeactivated(), false)

  // Pipe chaining: /pass | /let | /echo & /return early halt
  const pipeOut = await w.triggerSlash('/pass 星海 | /let world {{pipe}} | /echo severity=info 进入{{var::world}}')
  assert.equal(pipeOut, '进入星海')
  assert.equal(toasts.at(-1).m, '进入星海')

  const halted = await w.triggerSlash('/return 提前结束 | /echo severity=error 不应执行')
  assert.equal(halted, '提前结束')
  assert.notEqual(toasts.at(-1).m, '不应执行')

  // /newchat forwards to host triggerTavernSlash
  const newChatPromise = w.triggerSlash('/newchat')
  const newChatCall = run.calls().find(c => c.method === 'triggerTavernSlash' && c.args.line === '/newchat')
  assert.ok(newChatCall)
  run.reply(newChatCall, { pipe: 'created' })
  assert.equal(await newChatPromise, 'created')

  // Native /send ... | /trigger still passes through atomically to host
  const sendTriggerPromise = w.triggerSlash('/send 你好 | /trigger')
  const sendCall = run.calls().filter(c => c.method === 'triggerTavernSlash').at(-1)
  assert.equal(sendCall.args.line, '/send 你好 | /trigger')
  run.reply(sendCall, { pipe: '' })
  await sendTriggerPromise
})

test('esm-shim rewrites dynamic and static ST ESM imports (/script.js, /scripts/*) to live virtual exports', async () => {
  const run = helperHostHarness({
    chatId: 'chat-esm',
    playerName: '旅人',
    characterName: '蒹葭',
    character: { name: '蒹葭', path: 'cards/jianjia.json', avatar: 'jianjia.png' },
    messages: [{ message_id: 0, role: 'assistant', message: 'hi' }]
  })
  const w = run.window
  const shimSource = await readFile(new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url), 'utf8')
  vm.runInContext(shimSource, w)
  w.installStEsmShim(w)

  // Dynamic import rewrite (like 蒹葭苍苍V2.0's `await import('/script.js')`)
  const rewrittenDynamic = w.rewriteStEsmImports(`const { saveSettingsDebounced, characters, getOneCharacter } = await import('/script.js');`, w)
  assert.match(rewrittenDynamic, /Promise\.resolve\(globalThis\.__DSH_ST_ESM_SHIM__\("\/script\.js"\)\)/)

  // Verify live namespace exports
  const scriptNs = w.__DSH_ST_ESM_SHIM__('/script.js')
  assert.equal(typeof scriptNs.saveSettingsDebounced, 'function')
  assert.equal(typeof scriptNs.getOneCharacter, 'function')
  assert.equal(typeof scriptNs.reloadCurrentChat, 'function')
  assert.equal(scriptNs.characters[0].name, '蒹葭')
  assert.equal(scriptNs.chat.length, 1)
  assert.equal(typeof scriptNs.eventSource.on, 'function')
  assert.equal(typeof scriptNs.callGenericPopup, 'function')

  const userNs = w.__DSH_ST_ESM_SHIM__('/scripts/user.js')
  assert.equal(userNs.user_avatar, '旅人.png')
  assert.equal(userNs.user.handle, 'default-user')

  const extNs = w.__DSH_ST_ESM_SHIM__('/scripts/extensions.js')
  assert.equal(typeof extNs.extension_settings, 'object')

  const slashNs = w.__DSH_ST_ESM_SHIM__('/scripts/slash-commands.js')
  assert.equal(typeof slashNs.SlashCommandParser.addCommandObject, 'function')

  // Static import rewrite -> virtual module URL (data: in Node without Blob.createObjectURL, blob: in browser)
  const rewrittenStatic = w.rewriteStEsmImports(`import { saveSettingsDebounced, characters } from "../script.js";\nimport { foo } from "https://example.com/lib.js";`, w)
  assert.match(rewrittenStatic, /from "(?:blob:|data:text\/javascript)/)
  assert.match(rewrittenStatic, /from "https:\/\/example\.com\/lib\.js"/)
})

test('getTavernHelperContext returns fresh character, null characterResourceAccess, and regexScripts for getOneCharacter read-after-write', async () => {
  let latestCard = {
    name: '道渊',
    path: 'cards/daoyuan.json',
    description: 'v1',
    extensions: { regex_scripts: [{ id: 'r1', scriptName: 'rule1', findRegex: '/a/g', replaceString: 'b', placement: [2] }] }
  }
  const chat = {
    id: 'chat-sync-1',
    sessionId: 'sess-sync-1',
    cardPath: 'cards/daoyuan.json',
    cardName: '道渊',
    mode: 'story',
    messages: [],
    _storageRevision: 3
  }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async () => {},
    readCard: async () => latestCard,
    worldBooks: { bound: async () => null },
    scriptDispatch: { dispatch: async () => ({ handled: true }) },
    presetRegexScripts: async () => [{ id: 'p1', scriptName: 'preset1', findRegex: '/p/g', replaceString: 'q', placement: [2] }]
  })

  const handlers = createTemplateHandlers({
    tavernScriptHostAdapter: adapter,
    chatHeaderForSession: async () => chat,
    readCardExtensions: async () => ({
      globalRegexScripts: [{ id: 'g1', scriptName: 'global1' }],
      characterRegexScripts: latestCard.extensions.regex_scripts
    }),
    str: v => String(v ?? '')
  })

  const first = await handlers.getTavernHelperContext({ sessionId: 'sess-sync-1' })
  assert.equal(first.context.character.description, 'v1')
  assert.equal(first.context.characterResourceAccess, null)
  assert.equal(first.context.regexScripts.global[0].id, 'g1')
  assert.equal(first.context.regexScripts.preset[0].id, 'p1')
  assert.equal(first.context.regexScripts.character[0].id, 'r1')

  // Simulate card write
  latestCard = { ...latestCard, description: 'v2-updated' }
  const second = await handlers.getTavernHelperContext({ sessionId: 'sess-sync-1' })
  assert.equal(second.context.character.description, 'v2-updated')
  assert.equal(second.context.characterResourceAccess, null)
})

test('canonical ST_TAVERN_EVENTS is frozen and shared consistently across helper runtime', () => {
  assert.equal(Object.isFrozen(helperClient.ST_TAVERN_EVENTS), true)
  assert.equal(helperClient.ST_TAVERN_EVENTS.MESSAGE_SENT, 'MESSAGE_SENT')
  assert.equal(helperClient.ST_TAVERN_EVENTS.GENERATION_STARTED, 'GENERATION_STARTED')
  assert.equal(helperClient.ST_TAVERN_EVENTS.CHARACTER_PAGE_LOADED, 'CHARACTER_PAGE_LOADED')
  assert.equal(helperClient.ST_TAVERN_EVENTS.GENERATE_BEFORE_COMBINE_PROMPTS, 'GENERATE_BEFORE_COMBINE_PROMPTS')
  assert.equal(helperClient.ST_TAVERN_EVENTS.WORLDINFO_UPDATED, 'worldinfo_updated')
  assert.equal(helperClient.ST_TAVERN_EVENTS.CHARACTER_DELETED, 'characterDeleted')
  assert.equal(helperClient.ST_TAVERN_EVENTS.CHARACTER_MANAGEMENT_DROPDOWN, 'charManagementDropdown')

  const h = helperHostHarness({
    chatId: 'chat-events-1',
    playerName: 'Player',
    characterName: 'Card',
    character: { name: 'Card', avatar: 'card.png' },
    messages: [{ message_id: 0, role: 'assistant', message: 'hello' }]
  })
  assert.deepEqual(plain(h.window.tavern_events), plain(helperClient.ST_TAVERN_EVENTS))
  assert.equal(h.window.SillyTavern.event_types, h.window.tavern_events)
})

test('P0-3: registerMacro/unregisterMacro respects { syncToServer: false } and skips RPC during pagehide/unload', async () => {
  const listeners = new Map()
  const syncCalls = []
  const h = helperHostHarness({
    chatId: 'chat-macro-sync-1',
    playerName: 'Player',
    characterName: 'Card',
    messages: [],
    request: async (method, payload) => {
      if (method === 'syncTavernCustomMacros') syncCalls.push(payload)
      return { ok: true }
    },
  })
  // Re-install context-registry on a window with addEventListener to test pagehide/unload gating
  const ctxRegSource = await readFile(new URL('../tavern-plugin/src/client/st-compat/context-registry.js', import.meta.url), 'utf8')
  const installStVirtualContext = new Function(`${ctxRegSource}\nreturn installStVirtualContext;`)()
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
  }
  const rpcCalls = []
  const facade = { chat: [], chatMetadata: {}, extensionSettings: {}, characters: [] }
  installStVirtualContext({
    window: win,
    facade,
    context: () => ({}),
    copy: v => structuredClone(v),
    request: async (method, payload) => {
      rpcCalls.push({ method, payload })
      return { ok: true }
    },
    tavernEvents: helperClient.ST_TAVERN_EVENTS,
  })

  // 1. syncToServer: false registers locally without scheduling syncTavernCustomMacros
  facade.registerMacro('xbgetvar', (arg) => `val:${arg || ''}`, 'LWB dynamic macro', { syncToServer: false })
  await Promise.resolve()
  assert.equal(rpcCalls.length, 0, 'syncToServer: false must not trigger syncTavernCustomMacros')
  assert.equal(facade.substituteParams('{{xbgetvar::hp}}'), 'val:hp')

  // 2. Registering a normal macro syncs ONLY synced macros, excluding syncToServer: false macros
  facade.registerMacro('custom_title', '旅人', 'synced macro')
  await Promise.resolve()
  assert.equal(rpcCalls.length, 1)
  assert.equal(rpcCalls[0].method, 'syncTavernCustomMacros')
  assert.deepEqual(rpcCalls[0].payload.macros, { custom_title: '旅人' })

  // 3. Unregistering a syncToServer: false macro does not trigger RPC
  facade.unregisterMacro('xbgetvar', { syncToServer: false })
  await Promise.resolve()
  assert.equal(rpcCalls.length, 1)

  // 4. After pagehide, unregisterMacro on a synced macro must NOT trigger syncTavernCustomMacros
  for (const fn of listeners.get('pagehide') || []) fn()
  facade.unregisterMacro('custom_title')
  await Promise.resolve()
  assert.equal(rpcCalls.length, 1, 'pagehide unloading must suppress syncTavernCustomMacros RPC')
  assert.ok(h.window.SillyTavern)
})

test('P2-1: esm-shim getters read live getCtx() dynamically and dispose revokes cached Blob URLs', async () => {
  const shimSource = await readFile(new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url), 'utf8')
  const loadShim = new Function(`${shimSource}\nreturn { installStEsmShim, getStEsmVirtualModuleUrl, revokeStEsmVirtualModuleUrls };`)
  const { installStEsmShim, getStEsmVirtualModuleUrl, revokeStEsmVirtualModuleUrls } = loadShim()

  let liveCtx = {
    characterId: 0,
    name1: 'Alice',
    chatMetadata: { turn: 1 },
    variables: { local: { get: k => `v1:${k}` } },
  }
  const revokedUrls = []
  let blobSeq = 0
  const win = {
    SillyTavern: { getContext: () => liveCtx },
    Blob: class FakeBlob { constructor(parts) { this.parts = parts } },
    URL: {
      createObjectURL: () => `blob:test-esm-${++blobSeq}`,
      revokeObjectURL: (url) => { revokedUrls.push(url) },
    },
  }

  installStEsmShim(win)
  const scriptNs = win.__DSH_ST_ESM_SHIM__('/script.js')
  const userNs = win.__DSH_ST_ESM_SHIM__('/scripts/user.js')
  const varsNs = win.__DSH_ST_ESM_SHIM__('/scripts/variables.js')

  assert.equal(scriptNs.this_chid, 0)
  assert.deepEqual(scriptNs.chat_metadata, { turn: 1 })
  assert.equal(userNs.user_avatar, 'Alice.png')
  assert.equal(varsNs.getLocalVariable('hp'), 'v1:hp')

  // Replace the object returned by getContext() -> existing namespace getters must see the new context
  liveCtx = {
    characterId: 7,
    name1: 'Bob',
    chatMetadata: { turn: 9 },
    variables: { local: { get: k => `v2:${k}` } },
  }
  assert.equal(scriptNs.this_chid, 7)
  assert.deepEqual(scriptNs.chat_metadata, { turn: 9 })
  assert.equal(userNs.user_avatar, 'Bob.png')
  assert.equal(varsNs.getLocalVariable('hp'), 'v2:hp')

  // Blob URL caching + revoke cleanup
  const u1 = getStEsmVirtualModuleUrl('/script.js', win)
  const u2 = getStEsmVirtualModuleUrl('/scripts/user.js', win)
  assert.equal(u1, 'blob:test-esm-1')
  assert.equal(u2, 'blob:test-esm-2')
  assert.equal(Object.keys(win.__dshStEsmBlobUrls).length, 2)

  const revokedCount = revokeStEsmVirtualModuleUrls(win)
  assert.equal(revokedCount, 2)
  assert.deepEqual(revokedUrls.sort(), ['blob:test-esm-1', 'blob:test-esm-2'])
  assert.equal(Object.keys(win.__dshStEsmBlobUrls).length, 0)
})

