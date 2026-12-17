import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import * as stLwbCompatStubsClient from '../tavern-plugin/src/client/st-compat/lwb-compat-stubs.js'
import * as stLwbIframeBridgesClient from '../tavern-plugin/src/client/st-compat/lwb-iframe-bridges.js'
import * as stLwbStateMacrosClient from '../tavern-plugin/src/client/st-compat/lwb-state-macros.js'
import * as stLwbStreamingClient from '../tavern-plugin/src/client/st-compat/lwb-streaming.js'
import * as stLwbTasksClient from '../tavern-plugin/src/client/st-compat/lwb-tasks-runtime.js'
import * as stVirtualDomClient from '../tavern-plugin/src/client/st-compat/virtual-dom-host.js'
import { helperClient } from './fixtures/helper-host-harness.mjs'

async function loadStCompatIndexInWindow(win) {
  const [eventsSrc, httpSrc, esmSrc, indexRaw] = await Promise.all([
    readFile(new URL('../tavern-plugin/src/client/st-compat/tavern-events.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/http-interceptor.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/index.js', import.meta.url), 'utf8'),
  ])
  const strippedIndex = indexRaw.replace(/^\s*\/\/\s*@include[^\n]*$/gm, '')
  const factory = new Function(
    'window',
    'stLwbStreamingClient',
    'stLwbTasksClient',
    'stLwbIframeBridgesClient',
    'stLwbStateMacrosClient',
    'stLwbCompatStubsClient',
    'stVirtualDomClient',
    `${eventsSrc}\n${httpSrc}\n${esmSrc}\n${strippedIndex}\nreturn { ST_TAVERN_EVENTS, registerStCompatHostBridge, createStCompatLwbBridge, installStEsmShim, rewriteStEsmImports };`
  )
  return factory(
    win,
    stLwbStreamingClient,
    stLwbTasksClient,
    stLwbIframeBridgesClient,
    stLwbStateMacrosClient,
    stLwbCompatStubsClient,
    stVirtualDomClient
  )
}

async function loadSlashCommandsInstaller() {
  const src = await readFile(new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url), 'utf8')
  return new Function(`${src}\nreturn installStSlashCommands;`)()
}

async function loadContextRegistryCreator() {
  const src = await readFile(new URL('../tavern-plugin/src/client/st-compat/context-registry.js', import.meta.url), 'utf8')
  return new Function(`${src}\nreturn installStVirtualContext;`)()
}

function createHostHarness(options = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
  const win = dom.window
  const eventSource = new EventEmitter()
  const chatMessages = options.messages || [
    { name: 'Player', is_user: true, mes: '你好', swipes: ['你好'], swipe_id: 0 },
    { name: 'Alice', is_user: false, mes: '欢迎来到书店。', swipes: ['欢迎来到书店。'], swipe_id: 0 },
  ]
  const state = {
    chatId: 'chat-wave2-e2e',
    characterName: 'Alice',
    playerName: 'Player',
    userAvatar: '/avatars/player.png',
    character: { name: 'Alice', avatar: 'alice.png', path: 'cards/alice.json', data: { name: 'Alice', extensions: {} } },
    messages: chatMessages,
    chatVariables: {},
    chatMetadata: { variables: {} },
    worldbook: {
      name: 'LorebookMain',
      entries: [
        { uid: 1, name: 'Bookshop', content: 'A quiet corner bookshop.', enabled: true, strategy: { type: 'selective', keys: ['bookshop'] }, position: { type: 'before_character_definition', order: 100 }, probability: 100, recursion: {}, effect: {} },
      ],
    },
    extensionSettings: {},
  }
  const facade = {
    eventSource,
    event_types: {
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      CHAT_CHANGED: 'CHAT_CHANGED',
    },
    getRequestHeaders: () => ({}),
    chatMetadata: state.chatMetadata,
    chat: chatMessages,
    name1: 'Player',
    name2: 'Alice',
    user_avatar: '/avatars/player.png',
    characters: [state.character],
    characterId: 0,
    extensionSettings: state.extensionSettings,
  }

  return { dom, win, eventSource, state, facade }
}

function createMockFrameWindow(hostWin, onHostMessage) {
  const frameDom = new JSDOM('<!doctype html><html><head></head><body><div data-xiaobaix-var="hero.hp">0</div><div id="mount"></div></body></html>', {
    url: 'http://localhost:3000/',
  })
  const frameWin = frameDom.window
  Object.defineProperty(frameWin, 'parent', {
    configurable: true,
    value: {
      postMessage(data) {
        const evt = new hostWin.MessageEvent('message', { data, source: frameWin, origin: 'http://localhost:3000' })
        hostWin.dispatchEvent(evt)
      },
    },
  })
  const origPost = frameWin.postMessage.bind(frameWin)
  frameWin.postMessage = (data) => {
    if (typeof onHostMessage === 'function') onHostMessage(data)
    const evt = new frameWin.MessageEvent('message', { data, source: frameWin.parent, origin: 'http://localhost:3000' })
    frameWin.dispatchEvent(evt)
    return origPost
  }
  return { frameDom, frameWin }
}

test('Wave 2 E2E: State2 <state> + LWB_Guard -> {{xbgetvar::}} macro + M1 /xbgetvar interop -> M4 iframe bridges -> M6 compat stubs', async () => {
  const { dom, win, state, facade } = createHostHarness()
  const [stCompat, installSlash, installVirtualContext] = await Promise.all([
    loadStCompatIndexInWindow(win),
    loadSlashCommandsInstaller(),
    loadContextRegistryCreator(),
  ])

  // Wire ST context, slash commands, worldbook helper, and generation helper
  installVirtualContext({
    window: win,
    facade,
    context: () => state,
    readCharacter: () => state.character,
    copy: v => JSON.parse(JSON.stringify(v)),
    request: async () => ({}),
  })
  facade.getContext = () => facade
  win.SillyTavern = facade
  const worldbookEntries = state.worldbook.entries.map(e => JSON.parse(JSON.stringify(e)))
  win.TavernHelper = {
    getWorldbookNames: () => ['LorebookMain'],
    getCharWorldbookNames: () => ({ primary: 'LorebookMain', additional: [] }),
    getWorldbook: async () => worldbookEntries.map(e => JSON.parse(JSON.stringify(e))),
    updateWorldbookWith: async (_name, updater) => {
      const next = await updater(worldbookEntries.map(e => JSON.parse(JSON.stringify(e))))
      if (Array.isArray(next)) {
        worldbookEntries.length = 0
        worldbookEntries.push(...next)
      }
      return worldbookEntries
    },
    generateRaw: async ({ user_input, on_chunk }) => {
      if (typeof on_chunk === 'function') {
        on_chunk('part1-', 'part1-')
        on_chunk('part2', 'part1-part2')
      }
      return `gen:${String(user_input || '')}`
    },
  }
  installSlash({ window: win })

  // Register unified st-compat bridge and install full Wave 1+2 LWB stack
  const hostBridge = stCompat.registerStCompatHostBridge({
    window: win,
    virtualDom: stVirtualDomClient,
  })
  const lwb = hostBridge.lwb.install({
    window: win,
    tasksOptions: { runInitOnInstall: false },
  })
  assert.equal(lwb.installed, true)
  assert.equal(lwb.yielded, false)
  assert.ok(win.LWB_Guard && win.LWB_StateV2 && win.LWB_StateV3 && win.LWBVE)
  assert.ok(win.__XB_IFRAME_HOST_BRIDGE__)
  assert.equal(typeof win.isXiaobaixEnabled, 'function')
  assert.equal(win.isXiaobaixEnabled(), true)

  // 1) State2 <state> write + LWB_Guard constraints ($range, $step, $ro, $enum)
  win.LWB_StateV2.apply([
    { op: 'set', path: 'hero.hp', value: 60 },
    { op: 'set', path: 'hero.name', value: 'Aria' },
    { op: 'set', path: 'hero.stance', value: 'calm' },
  ])
  win.LWB_Guard.loadRules({
    'hero.hp': { $range: [0, 100], $step: 20 },
    'hero.name': { $ro: true },
    'hero.stance': { $enum: ['calm', 'alert', 'combat'] },
  })
  const stateRes = win.LWB_StateV2.applyText(`
    正文段落。
    <state>
    hero.hp += 50
    hero.name = "Tampered"
    hero.stance = "invalid"
    hero.gold = 42
    </state>
  `)
  assert.ok(stateRes && Array.isArray(stateRes.applied) && stateRes.applied.length >= 2)
  assert.ok(Array.isArray(stateRes.blocked) && stateRes.blocked.length === 2)

  // Verify Guard clamped hp (60 + 50 -> clamped by $range:[0,100] to 100), kept $ro name, rejected invalid $enum, wrote gold
  const ctx = win.SillyTavern.getContext()
  assert.equal(ctx.substituteParams('{{xbgetvar::hero.hp}}'), '100')
  assert.equal(ctx.substituteParams('{{xbgetvar::hero.name}}'), 'Aria')
  assert.equal(ctx.substituteParams('{{xbgetvar::hero.stance}}'), 'calm')
  assert.equal(ctx.substituteParams('{{xbgetvar::hero.gold}}'), '42')

  // 2) Interop with M1 /xbgetvar and /xbsetvar through window.__dshStCompat.lwb.state
  const getRes = await win.triggerSlash('/xbgetvar hero.hp')
  assert.equal(getRes, '100')
  await win.triggerSlash('/xbsetvar key=hero.gold 99')
  assert.equal(ctx.substituteParams('{{xbgetvar::hero.gold}}'), '99')

  // 3) M4 iframe postMessage round-trip: runCommand, request-context, worldbookRequest, generateRequest, getAvatars
  const hostReplies = []
  const { frameDom, frameWin } = createMockFrameWindow(win, (msg) => hostReplies.push(msg))
  const clientApi = stLwbIframeBridgesClient.installLwbIframeClientApi(frameWin)
  assert.equal(typeof frameWin.STscript, 'function')
  assert.equal(typeof frameWin.callGenerate, 'function')
  assert.equal(typeof frameWin.updateTemplateVariables, 'function')
  assert.equal(typeof frameWin.loadExternalPage, 'function')

  // runCommand -> /xbgetvar hero.gold (M4 auto-unwraps numeric/JSON command results)
  const cmdOut = await frameWin.STscript('/xbgetvar hero.gold')
  assert.equal(cmdOut, 99)

  // request-context -> st-context
  const contextPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('request-context timed out')), 2000)
    const handler = (ev) => {
      if (ev.data && ev.data.type === 'st-context') {
        clearTimeout(timer)
        frameWin.removeEventListener('message', handler)
        resolve(ev.data)
      }
    }
    frameWin.addEventListener('message', handler)
  })
  frameWin.parent.postMessage({ type: 'request-context', id: 'ctx-1' })
  const ctxReply = await contextPromise
  assert.equal(ctxReply.source, 'xiaobaix-host')
  assert.equal(ctxReply.characterName, 'Alice')
  assert.equal(ctxReply.userName, 'Player')

  // worldbookRequest (listWorldbooks) -> worldbookResult
  const wbListPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('worldbookRequest timed out')), 2000)
    const handler = (ev) => {
      if (ev.data && (ev.data.type === 'worldbookResult' || ev.data.type === 'worldbookError') && ev.data.id === 'wb-1') {
        clearTimeout(timer)
        frameWin.removeEventListener('message', handler)
        resolve(ev.data)
      }
    }
    frameWin.addEventListener('message', handler)
  })
  frameWin.parent.postMessage({ type: 'worldbookRequest', id: 'wb-1', action: 'listWorldbooks' })
  const wbListReply = await wbListPromise
  assert.equal(wbListReply.type, 'worldbookResult')
  assert.ok(Array.isArray(wbListReply.result) && wbListReply.result.includes('LorebookMain'))

  // generateRequest via callGenerate
  const genOut = await frameWin.callGenerate({ prompt: 'describe rain' })
  assert.equal(genOut, 'gen:describe rain')

  // Avatar CSS variables received from host
  assert.ok(frameWin.document.documentElement.style.getPropertyValue('--xb-user-avatar').includes('/avatars/player.png'))

  // 4) M6 compat stubs + merged LittleWhiteBox facade (M6 + M4)
  assert.equal(typeof win.LittleWhiteBox.contextBridge.getContext, 'function')
  assert.equal(typeof win.LittleWhiteBox.contextBridge.broadcastContext, 'function')
  assert.equal(typeof win.LittleWhiteBox.assemblePrompt, 'function')
  const drawFallback = await win.xiaobaixDraw.generate({ prompt: 'starry sky' })
  assert.equal(drawFallback.ok, false)
  assert.equal(drawFallback.status, 'not_configured')
  const ttsPlayer = win.xiaobaixTts.createPlayer()
  assert.equal(win.xiaobaixTts.isEnabled(), false)
  const ttsFallback = await ttsPlayer.play('hello')
  assert.equal(ttsFallback.ok, false)
  assert.equal(ttsFallback.status, 'not_configured')

  // Cleanup
  clientApi.dispose()
  lwb.dispose()
  frameDom.window.close()
  dom.window.close()
})

test('Wave 2 E2E: buildTavernFrameDocument injects LWB iframe client API and message-frame adds xiaobaix-iframe alias', async () => {
  const html = helperClient.buildTavernFrameDocument({
    token: 'wave2-frame-token',
    content: '<div class="xb-avatar xb-char-avatar" data-xiaobaix-var="hero.hp"></div><script>window.__seen = typeof window.STscript;</script>',
    helperContext: { messages: [] },
    turn: 1,
  })
  assert.ok(html.includes('data-dsh-tavern-lwb-iframe-api'), 'frame document should inject LWB iframe client API script')
  assert.ok(html.includes('window.STscript = STscript'), 'snippet should expose STscript')
  assert.ok(html.includes('window.callGenerate = callGenerate'), 'snippet should expose callGenerate')
  assert.ok(html.includes('window.updateTemplateVariables = updateTemplateVariables'), 'snippet should expose updateTemplateVariables')
  assert.ok(html.includes('window.loadExternalPage = loadExternalPage'), 'snippet should expose loadExternalPage')
  assert.ok(html.includes('--xb-user-avatar'), 'snippet should support avatar CSS variables')

  const [messageFrameSrc, retainedFrameSrc] = await Promise.all([
    readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/modules/retained-message-frames.js', import.meta.url), 'utf8'),
  ])
  assert.ok(messageFrameSrc.includes('dsh-tavern-message-frame xiaobaix-iframe'), 'message-frame should preserve dsh-tavern-message-frame and add xiaobaix-iframe alias')
  assert.ok(retainedFrameSrc.includes('dsh-tavern-message-frame xiaobaix-iframe'), 'retained-message-frames should preserve dsh-tavern-message-frame and add xiaobaix-iframe alias')
})

test('Wave 2 E2E: external LittleWhiteBox plugin causes automatic yielding without clobbering globals', async () => {
  const { dom, win } = createHostHarness()
  const stCompat = await loadStCompatIndexInWindow(win)

  // Simulate an already-installed external full LittleWhiteBox plugin (no __dshLwbMock sentinel)
  const extLittleWhiteBox = {
    version: 'external-9.9.9',
    contextBridge: { custom: true },
    assemblePrompt: async () => 'external-prompt',
  }
  const extIsEnabled = () => 'external-enabled'
  const extStateV2 = { applyText: () => 'external-state2' }
  const extGuard = { register: () => 'external-guard' }
  const extDraw = { draw: async () => ({ ok: true, external: true }) }
  const extTts = { speak: async () => ({ ok: true, external: true }) }
  const extTasks = { exec: async () => 'external-task' }

  win.LittleWhiteBox = extLittleWhiteBox
  win.isXiaobaixEnabled = extIsEnabled
  win.LWB_StateV2 = extStateV2
  win.LWB_Guard = extGuard
  win.xiaobaixDraw = extDraw
  win.xiaobaixTts = extTts
  win.XBTasks = extTasks
  win.__XB_TASKS_FACADE__ = extTasks

  const hostBridge = stCompat.registerStCompatHostBridge({
    window: win,
    virtualDom: stVirtualDomClient,
  })
  const lwb = hostBridge.lwb.install({
    window: win,
    tasksOptions: { runInitOnInstall: false },
  })

  assert.equal(win.LittleWhiteBox, extLittleWhiteBox, 'external LittleWhiteBox must not be overwritten')
  assert.equal(win.LittleWhiteBox.contextBridge, extLittleWhiteBox.contextBridge, 'external contextBridge must not be mutated')
  assert.equal(win.isXiaobaixEnabled, extIsEnabled, 'external isXiaobaixEnabled must not be overwritten')
  assert.equal(win.LWB_StateV2, extStateV2, 'external LWB_StateV2 must not be overwritten')
  assert.equal(win.LWB_Guard, extGuard, 'external LWB_Guard must not be overwritten')
  assert.equal(win.xiaobaixDraw, extDraw, 'external xiaobaixDraw must not be overwritten')
  assert.equal(win.xiaobaixTts, extTts, 'external xiaobaixTts must not be overwritten')
  assert.equal(lwb.iframeBridge.yielded, true, 'M4 iframeBridge should yield to external LittleWhiteBox')
  assert.equal(lwb.stateMacros.yielded, true, 'M5 stateMacros should yield to external LittleWhiteBox')
  assert.ok(lwb.compatStubs.skipped.includes('LittleWhiteBox'), 'M6 should skip external LittleWhiteBox')
  assert.ok(lwb.compatStubs.skipped.includes('isXiaobaixEnabled'), 'M6 should skip external isXiaobaixEnabled')
  assert.ok(lwb.compatStubs.skipped.includes('xiaobaixDraw'), 'M6 should skip external xiaobaixDraw')
  assert.ok(lwb.compatStubs.skipped.includes('xiaobaixTts'), 'M6 should skip external xiaobaixTts')

  lwb.dispose()
  // Dispose must also leave external globals intact
  assert.equal(win.LittleWhiteBox, extLittleWhiteBox)
  assert.equal(win.isXiaobaixEnabled, extIsEnabled)
  assert.equal(win.LWB_StateV2, extStateV2)
  dom.window.close()
})

test('P1-2 + P0-2 + P1-1 integration: static floor skips 17.5KB LWB/ESM scripts, facade triggers ensureEventSubscriptions, lifecycle unregisters iframe', async () => {
  const { assembleClientSource } = await import('../bin/build-tavern-client.mjs')
  const vm = (await import('./fixtures/client-vm.mjs')).default
  const assembled = await assembleClientSource()
  let descriptor
  vm.runInNewContext(assembled, {
    window: {
      forkForeground: { now: Date.now, setInterval, clearInterval },
      __ModuleLoader__: { load(value) { descriptor = value } },
    },
    console,
    TextEncoder,
    TextDecoder,
    structuredClone,
  })
  const client = descriptor.factory(() => ({}))

  // P1-2: Pure static HTML floor with helperContext must NOT inline stEsmShimBootstrap or lwbIframeClientSnippet
  const staticHtml = client.buildTavernFrameDocument({
    token: 'static-floor-token',
    content: '<div class="status-card"><p>HP: 100 / 100</p></div>',
    helperContext: { messages: [] },
    turn: 1,
  })
  assert.equal(staticHtml.includes('data-dsh-tavern-st-esm-shim'), false, 'static floor must not inline ST ESM shim')
  assert.equal(staticHtml.includes('data-dsh-tavern-lwb-iframe-api'), false, 'static floor must not inline LWB iframe client snippet')

  // P1-2: Floor with LWB API keyword / avatar class / data-xiaobaix-var / script DOES inline LWB iframe client snippet
  const lwbKeywordHtml = client.buildTavernFrameDocument({
    token: 'lwb-keyword-token',
    content: '<button onclick="STscript(\'/echo hi\')">Run</button>',
    helperContext: { messages: [] },
    turn: 1,
  })
  assert.equal(lwbKeywordHtml.includes('data-dsh-tavern-lwb-iframe-api'), true, 'floor with inline handler/STscript must inline LWB iframe client snippet')
  assert.equal(lwbKeywordHtml.includes('data-dsh-tavern-st-esm-shim'), false, 'floor without ESM import must not inline ST ESM shim')

  const avatarHtml = client.buildTavernFrameDocument({
    token: 'lwb-avatar-token',
    content: '<div class="xb-char-avatar"></div>',
    helperContext: { messages: [] },
    turn: 1,
  })
  assert.equal(avatarHtml.includes('data-dsh-tavern-lwb-iframe-api'), true, 'floor with xb-char-avatar must inline LWB iframe client snippet')

  const esmHtml = client.buildTavernFrameDocument({
    token: 'esm-floor-token',
    content: '<script type="module">import { eventSource } from "/script.js";</script>',
    helperContext: { messages: [] },
    turn: 1,
  })
  assert.equal(esmHtml.includes('data-dsh-tavern-st-esm-shim'), true, 'floor with ST ESM import must inline ST ESM shim')
  assert.equal(esmHtml.includes('data-dsh-tavern-lwb-iframe-api'), true, 'floor with <script> must inline LWB iframe client snippet')

  // P0-2: installTavernTrustedHostFacade calls host.__dshStCompat.lwb.iframeBridge.ensureEventSubscriptions()
  const helperHostSrc = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-host.js', import.meta.url), 'utf8')
  assert.ok(
    helperHostSrc.includes('ensureEventSubscriptions'),
    'helper-host.js installTavernTrustedHostFacade should trigger ensureEventSubscriptions'
  )

  // P1-1: message-frame-lifecycle.js calls unregisterIframe on frame detach/cleanup
  const lifecycleSrc = await readFile(new URL('../tavern-plugin/src/client/runtime/message-frame-lifecycle.js', import.meta.url), 'utf8')
  assert.ok(
    lifecycleSrc.includes('unregisterIframe'),
    'message-frame-lifecycle.js should call unregisterIframe when destroying/detaching message iframes'
  )
})

test('DSH native cards stay off host LWB bridge, LWB iframe snippet, getAvatars handshake, and host Virtual DOM', async () => {
  const { assembleClientSource } = await import('../bin/build-tavern-client.mjs')
  const vm = (await import('./fixtures/client-vm.mjs')).default
  const assembled = await assembleClientSource()
  let descriptor
  const hostWin = {
    forkForeground: { now: Date.now, setInterval, clearInterval },
    __ModuleLoader__: { load(value) { descriptor = value } },
  }
  vm.runInNewContext(assembled, {
    window: hostWin,
    console,
    TextEncoder,
    TextDecoder,
    structuredClone,
  })
  const client = descriptor.factory(() => ({}))

  // 1. 客户端启动时不再无条件在宿主挂载 LWB 全局桥
  assert.equal(hostWin.__dshStCompat.lwb.isHostInstalled(hostWin), false, 'host LWB bridge should stay lazy on boot')
  assert.equal(hostWin.LittleWhiteBox, undefined, 'LittleWhiteBox should not be mounted until ST/LWB compat is needed')

  // 2. 纯 DSH 原生卡（stCompat: false）含普通交互 <script> 时：不注入 LWB 桥、不挂载 ST Virtual DOM、不唤醒宿主 LWB
  const nativeScriptHtml = client.buildTavernFrameDocument({
    token: 'native-card-script',
    content: '<button id="go">继续</button><script>document.getElementById("go").onclick = () => {};</script>',
    helperContext: { messages: [], stCompat: false },
    turn: 1,
  })
  assert.equal(nativeScriptHtml.includes('data-dsh-tavern-lwb-iframe-api'), false, 'native DSH card script floor must skip LWB iframe snippet')
  assert.ok(nativeScriptHtml.includes('{virtualDom:false}'), 'ordinary message frame without host DOM probes must skip ST Virtual DOM')
  assert.equal(hostWin.__dshStCompat.lwb.isHostInstalled(hostWin), false, 'native DSH card floor must not wake host LWB bridge')

  // 3. 普通脚本楼层不含 xb-avatar 时，即使在 ST 卡里注入 LWB 桥也不发多余 getAvatars 握手
  const stScriptNoAvatarHtml = client.buildTavernFrameDocument({
    token: 'st-script-no-avatar',
    content: '<script>window.__stCard = true;</script>',
    helperContext: { messages: [], stCompat: true },
    turn: 1,
  })
  assert.equal(stScriptNoAvatarHtml.includes('data-dsh-tavern-lwb-iframe-api'), true, 'ST card script floor should inject LWB iframe API')
  assert.equal(stScriptNoAvatarHtml.includes('type: "getAvatars"'), false, 'floor without xb-avatar should omit getAvatars handshake')
  assert.equal(hostWin.__dshStCompat.lwb.isHostInstalled(hostWin), true, 'injecting LWB iframe API should lazily install host LWB bridge')

  // 4. DSH 原生卡中显式混用 ST/LWB 能力（xb-char-avatar / parent.document）仍自动按需开启
  const mixedHtml = client.buildTavernFrameDocument({
    token: 'native-card-explicit-st',
    content: '<div class="xb-char-avatar"></div><script>parent.document.getElementById("extensionsMenu");</script>',
    helperContext: { messages: [], stCompat: false },
    turn: 1,
  })
  assert.equal(mixedHtml.includes('data-dsh-tavern-lwb-iframe-api'), true, 'explicit xb-char-avatar should inject LWB iframe API')
  assert.equal(mixedHtml.includes('type: "getAvatars"'), true, 'floor with xb-char-avatar should include getAvatars handshake')
  assert.ok(mixedHtml.includes('{virtualDom:true}'), 'frame probing parent.document/#extensionsMenu should enable ST Virtual DOM')
})
