import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_LWB_EXTENSION_SETTINGS,
  ensureLwbExtensionSettings,
  installLwbCompatStubs,
  isOccupiedByExternalPlugin,
} from '../tavern-plugin/src/client/st-compat/lwb-compat-stubs.js'

function createMockEventSource() {
  const map = new Map()
  return {
    on(event, fn) {
      if (!map.has(event)) map.set(event, new Set())
      map.get(event).add(fn)
    },
    removeListener(event, fn) {
      map.get(event)?.delete(fn)
    },
    emit(event, ...args) {
      for (const fn of map.get(event) || []) {
        fn(...args)
      }
    },
    listenerCount(event) {
      return map.get(event)?.size || 0
    },
  }
}

function createMockWindow(overrides = {}) {
  const eventSource = overrides.eventSource || createMockEventSource()
  const dispatchedEvents = []
  const ctx = {
    name1: '旅人',
    name2: '顾绒绒',
    chatId: 'chat-42',
    characterId: 3,
    userPersona: '爱逛旧书店的旅人',
    user_avatar: '/avatars/user.png',
    mainPrompt: '保持温柔细腻的叙事风格。',
    chat: [
      { name: '旅人', is_user: true, mes: '你好，这里是旧书店吗？' },
      {
        name: '顾绒绒',
        is_user: false,
        mes: '是的，欢迎光临。',
        swipe_id: 1,
        swipes: ['欢迎。', '是的，欢迎光临。'],
      },
    ],
    eventSource,
    event_types: {
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      CHAT_CHANGED: 'CHAT_CHANGED',
    },
    extensionSettings: {},
    ...(overrides.context || {}),
  }

  const win = {
    SillyTavern: {
      getContext: () => ctx,
    },
    __dshStCompat: {
      events: {
        MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
        CHAT_CHANGED: 'CHAT_CHANGED',
        CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
      },
    },
    CustomEvent: class MockCustomEvent {
      constructor(type, init = {}) {
        this.type = type
        this.detail = init.detail
      }
    },
    dispatchEvent(evt) {
      dispatchedEvents.push(evt)
      return true
    },
    ...(overrides.winProps || {}),
  }

  return { win, ctx, eventSource, dispatchedEvents }
}

test('isXiaobaixEnabled defaults to true, respects options, and dispatches change event', () => {
  const { win, ctx, dispatchedEvents } = createMockWindow()
  const handle = installLwbCompatStubs(win)

  assert.equal(handle.installed, true)
  assert.equal(handle.yielded, false)
  assert.equal(win.isXiaobaixEnabled.__dshLwbMock, true)
  assert.equal(win.isXiaobaixEnabled(), true)

  handle.setEnabled(false)
  assert.equal(win.isXiaobaixEnabled(), false)
  assert.equal(ctx.extensionSettings.LittleWhiteBox.enabled, false)
  assert.equal(dispatchedEvents.length, 1)
  assert.equal(dispatchedEvents[0].type, 'xiaobaixEnabledChanged')
  assert.deepEqual(dispatchedEvents[0].detail, { enabled: false })

  handle.dispose()

  const { win: win2 } = createMockWindow()
  installLwbCompatStubs(win2, { enabled: false })
  assert.equal(win2.isXiaobaixEnabled(), false)

  let dynamicFlag = false
  const { win: win3 } = createMockWindow()
  installLwbCompatStubs(win3, { isEnabled: () => dynamicFlag })
  assert.equal(win3.isXiaobaixEnabled(), false)
  dynamicFlag = true
  assert.equal(win3.isXiaobaixEnabled(), true)
})

test('extensionSettings.LittleWhiteBox fills defaults without overwriting existing fields', () => {
  const { win, ctx } = createMockWindow({
    context: {
      extensionSettings: {
        LittleWhiteBox: {
          renderEnabled: false,
          customFlag: 'keep-me',
          tasks: {
            globalTasks: [{ name: 'daily-check' }],
          },
        },
      },
    },
  })

  installLwbCompatStubs(win)

  const lwb = ctx.extensionSettings.LittleWhiteBox
  assert.equal(lwb.enabled, true)
  assert.equal(lwb.renderEnabled, false)
  assert.equal(lwb.customFlag, 'keep-me')
  assert.equal(lwb.variablesMode, DEFAULT_LWB_EXTENSION_SETTINGS.variablesMode)
  assert.equal(lwb.tasks.enabled, true)
  assert.deepEqual(lwb.tasks.globalTasks, [{ name: 'daily-check' }])
  assert.equal(lwb.variablesCore.enabled, true)
  assert.equal(lwb.templateEditor.enabled, true)
  assert.equal(lwb.audio.enabled, true)
  assert.equal(lwb.drawProvider, '')
  assert.equal(lwb.ttsProvider, '')

  // Mutating returned array does not pollute DEFAULT_LWB_EXTENSION_SETTINGS
  lwb.tasks.globalTasks.push({ name: 'extra' })
  assert.deepEqual(DEFAULT_LWB_EXTENSION_SETTINGS.tasks.globalTasks, [])

  // ensureLwbExtensionSettings handles missing SillyTavern safely
  assert.equal(ensureLwbExtensionSettings({}), null)
})

test('window.LittleWhiteBox provides contextBridge snapshot and assemblePrompt', async () => {
  const { win } = createMockWindow()
  installLwbCompatStubs(win)

  assert.equal(win.LittleWhiteBox.__dshLwbMock, true)
  assert.equal(win.LittleWhiteBox.contextBridge.__dshLwbMock, true)
  assert.equal(win.LittleWhiteBox.contextBridge.isReady(), true)

  const snapshot = win.LittleWhiteBox.contextBridge.getSnapshot()
  assert.equal(snapshot.chatId, 'chat-42')
  assert.equal(snapshot.characterId, 3)
  assert.equal(snapshot.characterName, '顾绒绒')
  assert.equal(snapshot.userName, '旅人')
  assert.equal(snapshot.msgIndex, 1)
  assert.equal(snapshot.swipeId, 1)
  assert.equal(snapshot.totalSwipes, 2)
  assert.equal(snapshot.totalMessages, 2)
  assert.equal(snapshot.isGroupChat, false)

  const assembled = await win.LittleWhiteBox.assemblePrompt({ prompt: '继续描写书店。' })
  assert.equal(assembled.ok, true)
  assert.equal(assembled.messages.length, 4)
  assert.equal(assembled.messages[0].role, 'system')
  assert.equal(assembled.messages[3].content, '继续描写书店。')
  assert.ok(assembled.prompt.includes('继续描写书店。'))

  // Custom assemblePrompt override
  const { win: win2 } = createMockWindow()
  installLwbCompatStubs(win2, {
    assemblePrompt: async (req) => ({ ok: true, custom: true, echoed: req.tag }),
  })
  const customRes = await win2.LittleWhiteBox.assemblePrompt({ tag: 'v1' })
  assert.deepEqual(customRes, { ok: true, custom: true, echoed: 'v1' })
})

test('window.xiaobaixDraw returns not_configured/disabled fallback and bridges DSH native draw', async () => {
  // 1. Unconfigured fallback
  const { win } = createMockWindow()
  installLwbCompatStubs(win)
  assert.equal(win.xiaobaixDraw.__dshLwbMock, true)
  assert.deepEqual(win.xiaobaixDraw.getStatus(), { ok: false, ready: false, status: 'not_configured' })
  assert.deepEqual(await win.xiaobaixDraw.generate({ prompt: 'bookstore' }), {
    ok: false,
    ready: false,
    status: 'not_configured',
  })
  assert.deepEqual(await win.xiaobaixDraw.getPresets(), {
    ok: false,
    ready: false,
    status: 'not_configured',
    presets: [],
  })
  assert.deepEqual(await win.xiaobaixDraw.mountMessageImages({ element: null, messageId: 7 }), {
    ok: false,
    ready: false,
    status: 'not_configured',
    mounted: 0,
    messageId: 7,
  })

  // 2. Explicitly disabled
  const { win: winDisabled } = createMockWindow()
  installLwbCompatStubs(winDisabled, { draw: false })
  assert.equal(winDisabled.xiaobaixDraw.getStatus().status, 'disabled')
  assert.equal((await winDisabled.xiaobaixDraw.generate({ prompt: 'a' })).status, 'disabled')

  // 3. Bridged to DSH native draw callbacks
  const calls = []
  const { win: winBridged } = createMockWindow()
  installLwbCompatStubs(winBridged, {
    draw: {
      provider: 'dsh-tavern-image-bundled',
      async generate(req) {
        calls.push(['generate', req])
        return { ok: true, ready: true, url: 'https://example.local/img.png' }
      },
      async getPresets(opts) {
        calls.push(['getPresets', opts])
        return { ok: true, presets: [{ id: 'anime', name: 'Anime' }] }
      },
      async mountMessageImages({ element, messageId }) {
        calls.push(['mount', element, messageId])
        return { ok: true, mounted: 2, messageId }
      },
    },
  })

  assert.deepEqual(winBridged.xiaobaixDraw.getStatus(), {
    ok: true,
    ready: true,
    status: 'ready',
    provider: 'dsh-tavern-image-bundled',
  })
  const genRes = await winBridged.xiaobaixDraw.generate({ prompt: 'rainy station' })
  assert.equal(genRes.ok, true)
  assert.equal(genRes.url, 'https://example.local/img.png')
  const presetsRes = await winBridged.xiaobaixDraw.getPresets({ scope: 'all' })
  assert.equal(presetsRes.presets.length, 1)
  const mountRes = await winBridged.xiaobaixDraw.mountMessageImages({ element: { id: 'el' }, messageId: 9 })
  assert.equal(mountRes.mounted, 2)
  assert.equal(calls.length, 3)

  // 4. Host window.__dshTavernDraw discovery
  const { win: winHost } = createMockWindow({
    winProps: {
      __dshTavernDraw: async (req) => ({ ok: true, fromHost: req.prompt }),
    },
  })
  installLwbCompatStubs(winHost)
  assert.equal(winHost.xiaobaixDraw.getStatus().ready, true)
  assert.deepEqual(await winHost.xiaobaixDraw.generate({ prompt: 'tea' }), { ok: true, fromHost: 'tea' })
})

test('window.xiaobaixTts returns not_configured/disabled fallback and bridges DSH native TTS', async () => {
  // 1. Unconfigured fallback
  const { win } = createMockWindow()
  installLwbCompatStubs(win)
  assert.equal(win.xiaobaixTts.__dshLwbMock, true)
  assert.equal(win.xiaobaixTts.isEnabled(), false)
  assert.deepEqual(await win.xiaobaixTts.getVoices(), {
    ok: false,
    enabled: false,
    status: 'not_configured',
    voices: [],
  })
  assert.deepEqual(await win.xiaobaixTts.synthesize('你好'), {
    ok: false,
    enabled: false,
    status: 'not_configured',
  })
  assert.deepEqual(await win.xiaobaixTts.speak('你好'), {
    ok: false,
    enabled: false,
    status: 'not_configured',
  })
  assert.deepEqual(await win.xiaobaixTts.playTransient('你好'), {
    ok: false,
    enabled: false,
    status: 'not_configured',
  })
  assert.deepEqual(await win.xiaobaixTts.acquirePlayback(), {
    ok: false,
    enabled: false,
    status: 'not_configured',
  })
  const stubPlayer = win.xiaobaixTts.createPlayer()
  assert.equal(stubPlayer.ok, false)
  assert.equal(stubPlayer.status, 'not_configured')
  assert.equal(stubPlayer.isPlaying(), false)
  assert.equal((await stubPlayer.play('你好')).status, 'not_configured')
  stubPlayer.pause()
  stubPlayer.stop()
  stubPlayer.dispose()

  // 2. Disabled
  const { win: winDisabled } = createMockWindow()
  installLwbCompatStubs(winDisabled, { tts: false })
  assert.equal(winDisabled.xiaobaixTts.isEnabled(), false)
  assert.equal((await winDisabled.xiaobaixTts.speak('hi')).status, 'disabled')

  // 3. Bridged to DSH native TTS
  const spoken = []
  const { win: winBridged } = createMockWindow()
  installLwbCompatStubs(winBridged, {
    tts: {
      isEnabled: () => true,
      async getVoices() {
        return { ok: true, enabled: true, voices: [{ id: 'v1', name: '顾绒绒' }] }
      },
      async synthesize(text, opts) {
        return { ok: true, enabled: true, audioUrl: `blob:${text}`, voice: opts?.voice }
      },
      async speak(text, opts) {
        spoken.push({ text, opts })
        return { ok: true, enabled: true, played: true }
      },
      async acquirePlayback(tag) {
        return { ok: true, enabled: true, tag, release: () => {} }
      },
    },
  })

  assert.equal(winBridged.xiaobaixTts.isEnabled(), true)
  assert.equal((await winBridged.xiaobaixTts.getVoices()).voices[0].id, 'v1')
  assert.equal((await winBridged.xiaobaixTts.synthesize('你好', { voice: 'v1' })).audioUrl, 'blob:你好')
  assert.equal((await winBridged.xiaobaixTts.speak('欢迎', { voice: 'v1' })).played, true)
  assert.equal((await winBridged.xiaobaixTts.playTransient('叮咚')).played, true)
  assert.equal((await winBridged.xiaobaixTts.acquirePlayback('turn-1')).tag, 'turn-1')
  const player = winBridged.xiaobaixTts.createPlayer()
  assert.equal(player.ok, true)
  assert.equal((await player.play('书店')).played, true)
  assert.equal(spoken.length, 3)
})

test('xbEventCenter, xbLog, xbCacheRegistry, and registerModuleCleanup work and clean up cleanly', async () => {
  const logged = []
  const fakeLogger = {
    debug: (...args) => logged.push(['debug', ...args]),
    info: (...args) => logged.push(['info', ...args]),
    warn: (...args) => logged.push(['warn', ...args]),
    error: (...args) => logged.push(['error', ...args]),
  }

  const { win, eventSource } = createMockWindow()
  const handle = installLwbCompatStubs(win, { logger: fakeLogger, logLevel: 'info' })

  // xbEventCenter + ST_TAVERN_EVENTS forwarding
  const received = []
  const offMsg = win.xbEventCenter.on('MESSAGE_RECEIVED', (payload) => received.push(['on', payload]))
  win.xbEventCenter.once('CHARACTER_MESSAGE_RENDERED', (id) => received.push(['once', id]))
  win.xbEventCenter.on('MESSAGE_RECEIVED', () => { throw new Error('boom') })

  assert.equal(eventSource.listenerCount('MESSAGE_RECEIVED'), 1)
  eventSource.emit('MESSAGE_RECEIVED', { id: 1 })
  eventSource.emit('character_message_rendered', 1)
  eventSource.emit('character_message_rendered', 2)
  assert.deepEqual(received, [
    ['on', { id: 1 }],
    ['once', 1],
  ])

  offMsg()
  win.xbEventCenter.clear('MESSAGE_RECEIVED')
  assert.equal(eventSource.listenerCount('MESSAGE_RECEIVED'), 0)

  // xbLog
  win.xbLog.debug('ignored-at-info')
  win.xbLog.info('hello')
  win.xbLog.warn('careful')
  win.xbLog.error('oops')
  assert.equal(logged.length, 3)
  win.xbLog.setLevel('debug')
  win.xbLog.debug('visible-now')
  assert.equal(logged.length, 4)
  assert.equal(win.xbLog.getLevel(), 'debug')

  // xbCacheRegistry
  win.xbCacheRegistry.set('k1', { a: 1 })
  win.xbCacheRegistry.set('k2', 'temp', 15)
  assert.deepEqual(win.xbCacheRegistry.get('k1'), { a: 1 })
  assert.equal(win.xbCacheRegistry.has('k1'), true)
  assert.deepEqual(win.xbCacheRegistry.keys().sort(), ['k1', 'k2'])
  await new Promise((r) => setTimeout(r, 25))
  assert.equal(win.xbCacheRegistry.get('k2', 'fallback'), 'fallback')
  assert.equal(win.xbCacheRegistry.delete('k1'), true)
  assert.equal(win.xbCacheRegistry.size, 0)

  // registerModuleCleanup + runModuleCleanups (LIFO + error isolation)
  const order = []
  win.registerModuleCleanup('first', () => order.push('first'))
  win.registerModuleCleanup('second', () => {
    order.push('second-throws')
    throw new Error('cleanup fail')
  })
  const unregThird = win.registerModuleCleanup('third', () => order.push('third'))
  unregThird()
  win.registerModuleCleanup('fourth', () => order.push('fourth'))

  const summary = handle.runModuleCleanups()
  assert.equal(summary.total, 3)
  assert.equal(summary.succeeded, 2)
  assert.equal(summary.failed, 1)
  assert.deepEqual(order, ['fourth', 'second-throws', 'first'])

  // Register another cleanup and verify dispose() runs it
  let disposedFlag = false
  win.registerModuleCleanup('on-dispose', () => { disposedFlag = true })
  handle.dispose()
  assert.equal(disposedFlag, true)
})

test('rendering, draw backend, sub-app, and UI no-op stubs are mounted and safe to call', async () => {
  const { win } = createMockWindow()
  installLwbCompatStubs(win)

  // Rendering & interceptor stubs
  assert.equal(win.renderHtmlInIframe.__dshLwbMock, true)
  assert.equal(win.renderHtmlInIframe().ok, true)
  assert.equal(win.processExistingMessages().ok, true)
  assert.equal(win.xiaobaixGenerateInterceptor([], 0, () => {}, 'normal'), undefined)

  // Draw backend stubs
  for (const name of ['xiaobaixNovelDraw', 'xiaobaixSdDraw', 'xiaobaixComfyDraw']) {
    const stub = win[name]
    assert.ok(stub, `${name} should be mounted`)
    assert.equal(stub.__dshLwbMock, true)
    assert.equal(stub.isEnabled(), false)
    assert.deepEqual(await stub.generate({}), { ok: false, status: 'not_configured' })
    assert.deepEqual(stub.getStatus(), { ok: false, ready: false, status: 'not_configured' })
  }

  // Sub-app stubs
  for (const name of ['xiaobaixAgent', 'xiaobaixAssistant', 'xiaobaixTavern', 'xiaobaixEbook', 'xiaobaixEnaPlanner']) {
    const stub = win[name]
    assert.ok(stub, `${name} should be mounted`)
    assert.equal(stub.__dshLwbMock, true)
    assert.equal(stub.isEnabled(), false)
    assert.doesNotThrow(() => stub.open())
    assert.doesNotThrow(() => stub.close())
  }

  // UI/editor safe no-ops
  for (const fnName of [
    'xbDebugPanelToggle',
    'xbDebugPanelClose',
    'messagePreviewCleanup',
    'openVarEditor',
    'openActionBuilder',
    'openBumpAliasBuilder',
  ]) {
    assert.equal(typeof win[fnName], 'function', `${fnName} should be a function`)
    assert.equal(win[fnName].__dshLwbMock, true)
    assert.doesNotThrow(() => win[fnName]())
  }
})

test('external plugin yielding sentinel never overwrites external globals and dispose preserves late takeovers', () => {
  const externalEnabled = () => 'external-true'
  const externalDraw = { generate: async () => ({ ok: true, external: true }) }
  const externalAgent = { isEnabled: () => true, open: () => 'opened-external' }

  const { win } = createMockWindow({
    winProps: {
      isXiaobaixEnabled: externalEnabled,
      xiaobaixDraw: externalDraw,
      xiaobaixAgent: externalAgent,
    },
  })

  assert.equal(isOccupiedByExternalPlugin(win, 'isXiaobaixEnabled'), true)
  assert.equal(isOccupiedByExternalPlugin(win, 'xiaobaixTts'), false)

  const handle = installLwbCompatStubs(win)

  // External properties preserved verbatim
  assert.equal(win.isXiaobaixEnabled, externalEnabled)
  assert.equal(win.xiaobaixDraw, externalDraw)
  assert.equal(win.xiaobaixAgent, externalAgent)
  assert.ok(handle.skipped.includes('isXiaobaixEnabled'))
  assert.ok(handle.skipped.includes('xiaobaixDraw'))
  assert.ok(handle.skipped.includes('xiaobaixAgent'))

  // Unoccupied properties mounted with __dshLwbMock: true
  assert.equal(win.xiaobaixTts.__dshLwbMock, true)
  assert.equal(win.xbEventCenter.__dshLwbMock, true)
  assert.ok(handle.mounted.includes('xiaobaixTts'))

  // Re-installing over our own mock succeeds (not treated as external)
  assert.equal(isOccupiedByExternalPlugin(win, 'xiaobaixTts'), false)

  // Simulate an external plugin taking over xiaobaixTts after install
  const lateExternalTts = { isEnabled: () => true }
  win.xiaobaixTts = lateExternalTts

  handle.dispose()

  // External globals (pre-existing and late takeover) remain untouched
  assert.equal(win.isXiaobaixEnabled, externalEnabled)
  assert.equal(win.xiaobaixDraw, externalDraw)
  assert.equal(win.xiaobaixAgent, externalAgent)
  assert.equal(win.xiaobaixTts, lateExternalTts)
  // Mock-owned globals removed
  assert.equal(win.xbEventCenter, undefined)
  assert.equal(win.xbCacheRegistry, undefined)
})

test('P1-4: resetSessionState clears xbCacheRegistry and xbEventCenter while keeping stubs mounted', () => {
  const { win, eventSource } = createMockWindow()
  const handle = installLwbCompatStubs(win)

  win.xbCacheRegistry.set('cardA:key', 'valueA')
  let called = 0
  win.xbEventCenter.on('MESSAGE_RECEIVED', () => { called += 1 })
  assert.equal(win.xbCacheRegistry.size, 1)
  assert.equal(eventSource.listenerCount('MESSAGE_RECEIVED'), 1)

  handle.resetSessionState()
  assert.equal(win.xbCacheRegistry.size, 0)
  assert.equal(eventSource.listenerCount('MESSAGE_RECEIVED'), 0)
  eventSource.emit('MESSAGE_RECEIVED', {})
  assert.equal(called, 0)

  // Stubs remain mounted and usable for the next session
  win.xbCacheRegistry.set('cardB:key', 'valueB')
  assert.equal(win.xbCacheRegistry.get('cardB:key'), 'valueB')
  handle.dispose()
})

