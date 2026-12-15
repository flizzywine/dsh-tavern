import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import {
  LWB_WORLDBOOK_ACTIONS,
  XIAOBAIX_HOST_SOURCE,
  buildLwbIframeInlineSnippet,
  installLwbIframeClientApi,
  installLwbIframeHostBridge,
} from '../tavern-plugin/src/client/st-compat/lwb-iframe-bridges.js'

function createEventEmitter() {
  const listeners = new Map()
  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(fn)
    },
    off(name, fn) {
      listeners.get(name)?.delete(fn)
    },
    removeListener(name, fn) {
      listeners.get(name)?.delete(fn)
    },
    emit(name, ...args) {
      for (const fn of [...(listeners.get(name) || [])]) {
        fn(...args)
      }
    },
    listenerCount(name) {
      return listeners.get(name)?.size || 0
    },
    totalListeners() {
      let total = 0
      for (const set of listeners.values()) total += set.size
      return total
    },
  }
}

function createFakeElement(tagName = 'div', attrs = {}) {
  const attributes = new Map(Object.entries(attrs))
  const children = []
  const styleProps = new Map()
  const el = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    className: attrs.class || '',
    textContent: attrs.textContent || '',
    innerHTML: '',
    srcdoc: '',
    dataset: { ...(attrs.dataset || {}) },
    parentNode: null,
    children,
    style: {
      height: '',
      setProperty(k, v) { styleProps.set(k, v) },
      getPropertyValue(k) { return styleProps.get(k) || '' },
    },
    classList: {
      add(cls) {
        const list = el.className ? el.className.split(/\s+/) : []
        if (!list.includes(cls)) list.push(cls)
        el.className = list.join(' ')
      },
      contains(cls) {
        return (el.className ? el.className.split(/\s+/) : []).includes(cls)
      },
    },
    getAttribute(k) {
      if (k === 'id') return el.id || null
      return attributes.has(k) ? attributes.get(k) : null
    },
    setAttribute(k, v) {
      if (k === 'id') el.id = String(v)
      attributes.set(k, String(v))
    },
    appendChild(child) {
      child.parentNode = el
      children.push(child)
      return child
    },
    removeChild(child) {
      const idx = children.indexOf(child)
      if (idx >= 0) {
        children.splice(idx, 1)
        child.parentNode = null
      }
      return child
    },
  }
  return el
}

function createFakeDocument({ varNodes = [], mountTargets = {}, scrollHeight = 420 } = {}) {
  const head = createFakeElement('head')
  const body = createFakeElement('body')
  body.scrollHeight = scrollHeight
  body.offsetHeight = scrollHeight
  const documentElement = createFakeElement('html')
  documentElement.scrollHeight = scrollHeight
  documentElement.offsetHeight = scrollHeight

  const elementsById = new Map()
  for (const [id, node] of Object.entries(mountTargets)) {
    node.id = id
    elementsById.set(id, node)
  }

  const origHeadAppend = head.appendChild.bind(head)
  head.appendChild = (child) => {
    if (child.id) elementsById.set(child.id, child)
    return origHeadAppend(child)
  }
  const origHeadRemove = head.removeChild.bind(head)
  head.removeChild = (child) => {
    if (child.id && elementsById.get(child.id) === child) elementsById.delete(child.id)
    return origHeadRemove(child)
  }

  return {
    head,
    body,
    documentElement,
    createElement(tag) {
      return createFakeElement(tag)
    },
    getElementById(id) {
      return elementsById.get(id) || null
    },
    querySelectorAll(selector) {
      if (selector === '[data-xiaobaix-var]') return varNodes
      return []
    },
  }
}

function createMockWorldbookHarness() {
  const books = new Map([
    [
      'MainBook',
      [
        {
          uid: 0,
          name: '书店设定',
          enabled: true,
          content: '旧书店位于老街拐角。',
          probability: 100,
          strategy: { type: 'selective', keys: ['旧书店', 'bookstore'], keys_secondary: { logic: 'and_any', keys: ['老街'] }, scan_depth: 'same_as_global' },
          position: { type: 'after_character_definition', role: 'system', depth: 0, order: 100 },
          recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null },
          effect: { sticky: 2, cooldown: null, delay: null },
        },
        {
          uid: 1,
          name: '顾绒绒档案',
          enabled: true,
          content: '顾绒绒喜欢收集星图。',
          probability: 100,
          strategy: { type: 'constant', keys: ['顾绒绒'], keys_secondary: { logic: 'and_any', keys: [] }, scan_depth: 'same_as_global' },
          position: { type: 'at_depth', role: 'system', depth: 2, order: 200 },
          recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null },
          effect: { sticky: null, cooldown: 3, delay: null },
        },
      ],
    ],
    [
      'SecondaryBook',
      [
        {
          uid: 10,
          name: '星象志',
          enabled: true,
          content: '冬季可见猎户座。',
          probability: 100,
          strategy: { type: 'selective', keys: ['星空'], keys_secondary: { logic: 'and_any', keys: [] }, scan_depth: 'same_as_global' },
          position: { type: 'after_character_definition', role: 'system', depth: 0, order: 50 },
          recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null },
          effect: { sticky: null, cooldown: null, delay: null },
        },
      ],
    ],
  ])

  const bindings = {
    global: ['SecondaryBook'],
    chat: 'MainBook',
    char: { primary: 'MainBook', additional: ['SecondaryBook'] },
  }

  const clone = (v) => structuredClone(v)

  const helper = {
    getWorldbookNames: () => [...books.keys()],
    getWorldbook: async (name) => clone(books.get(name) || []),
    replaceWorldbook: async (name, entries) => {
      books.set(name, clone(entries))
    },
    updateWorldbookWith: async (name, updater) => {
      const current = clone(books.get(name) || [])
      const next = await updater(current)
      books.set(name, clone(next))
      return clone(next)
    },
    createWorldbook: async (name, entries = []) => {
      if (books.has(name)) return false
      books.set(name, clone(entries))
      return true
    },
    createOrReplaceWorldbook: async (name, entries = []) => {
      books.set(name, clone(entries))
      return true
    },
    deleteWorldbook: async (name) => books.delete(name),
    createWorldbookEntries: async (name, additions) => {
      const current = clone(books.get(name) || [])
      let max = current.reduce((m, e) => Math.max(m, Number(e.uid) || 0), -1)
      const added = additions.map((e) => ({ ...clone(e), uid: ++max }))
      const worldbook = current.concat(added)
      books.set(name, worldbook)
      return { worldbook: clone(worldbook), new_entries: clone(added) }
    },
    deleteWorldbookEntries: async (name, predicate) => {
      const current = clone(books.get(name) || [])
      const deleted = current.filter((e) => predicate(clone(e)))
      const worldbook = current.filter((e) => !deleted.includes(e))
      books.set(name, worldbook)
      return { worldbook: clone(worldbook), deleted_entries: clone(deleted) }
    },
    getGlobalWorldbookNames: () => clone(bindings.global),
    rebindGlobalWorldbooks: async (names) => { bindings.global = clone(names) },
    getChatWorldbookName: () => bindings.chat,
    rebindChatWorldbook: async (_chat, name) => { bindings.chat = name },
    getCharWorldbookNames: () => clone(bindings.char),
    rebindCharWorldbooks: async (_char, next) => {
      bindings.char = clone(next)
      return clone(next)
    },
  }

  return { books, bindings, helper }
}

function createHostAndFrameHarness(overrides = {}) {
  const hostListeners = createEventEmitter()
  const eventSource = createEventEmitter()
  const streamBus = createEventEmitter()
  const wb = createMockWorldbookHarness()
  let metadataSavedCount = 0

  const chat = overrides.chat || [
    { name: '旅人', is_user: true, mes: '你好，书店还开着吗？' },
    {
      name: '顾绒绒',
      is_user: false,
      mes: '还开着，请进。',
      swipe_id: 1,
      swipes: ['欢迎光临。', '还开着，请进。', '外面起风了，快进来吧。'],
    },
  ]

  const ctx = {
    chatId: 'chat_2026_bookstore',
    characterId: 0,
    name1: '旅人',
    name2: '顾绒绒',
    userPersona: '喜欢在雨夜逛旧书店的旅人',
    userAvatar: '/avatars/user-traveler.png',
    characterAvatar: '/avatars/char-rongrong.png',
    groupId: null,
    mainPrompt: '保持温柔细腻的叙事风格。',
    characters: [
      {
        name: '顾绒绒',
        avatar: '/avatars/char-rongrong.png',
        description: '经营旧书店的店长。',
        personality: '温柔、博学',
        scenario: '雨夜的旧书店',
      },
    ],
    chat,
    chatMetadata: { timedWorldInfo: {} },
    powerUserSettings: {
      persona_description: '喜欢在雨夜逛旧书店的旅人',
      persona_avatar: '/avatars/user-traveler.png',
      persona_description_lorebook: 'PersonaBook',
    },
    eventSource,
    saveMetadata: async () => { metadataSavedCount++ },
    ...(overrides.context || {}),
  }

  const iframes = []

  const hostWin = {
    SillyTavern: { getContext: () => ctx },
    __dshStCompat: {
      events: {
        MESSAGE_SENT: 'MESSAGE_SENT',
        MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
        MESSAGE_EDITED: 'MESSAGE_EDITED',
        MESSAGE_DELETED: 'MESSAGE_DELETED',
        MESSAGE_SWIPED: 'MESSAGE_SWIPED',
        CHAT_CHANGED: 'CHAT_CHANGED',
        CHAT_CREATED: 'CHAT_CREATED',
        CHAT_DELETED: 'chat_deleted',
        GROUP_CHAT_DELETED: 'group_chat_deleted',
      },
    },
    iframe_events: {
      STREAM_TOKEN_RECEIVED_INCREMENTALLY: 'js_stream_token_received_incrementally',
      STREAM_TOKEN_RECEIVED_FULLY: 'js_stream_token_received_fully',
    },
    eventOn: (name, fn) => {
      streamBus.on(name, fn)
      return () => streamBus.off(name, fn)
    },
    eventRemoveListener: (name, fn) => streamBus.off(name, fn),
    TavernHelper: {
      ...wb.helper,
      generateRaw: overrides.generateRaw || (async (cfg) => `raw:${cfg.user_input || cfg.ordered_prompts?.map((m) => m.content).join('|')}`),
      generate: overrides.generate || (async (cfg) => `chat:${cfg.user_input || ''}`),
    },
    STscript: overrides.STscript || (async (cmd) => `ran:${cmd}`),
    document: {
      querySelectorAll(sel) {
        if (sel === 'iframe') return iframes
        return []
      },
    },
    addEventListener(type, fn) { hostListeners.on(type, fn) },
    removeEventListener(type, fn) { hostListeners.off(type, fn) },
    postMessage(data, _origin, source) {
      hostListeners.emit('message', { data, source })
    },
    ...(overrides.hostWinProps || {}),
  }

  function createFrame({ msgIndex, varNodes = [], mountTargets = {}, scrollHeight = 420 } = {}) {
    const frameListeners = createEventEmitter()
    const received = []
    const frameDoc = createFakeDocument({ varNodes, mountTargets, scrollHeight })
    const frameWin = {
      Event: class FakeEvent {
        constructor(type) { this.type = type }
      },
      document: frameDoc,
      parent: {
        postMessage(data) {
          hostListeners.emit('message', { data, source: frameWin })
        },
      },
      addEventListener(type, fn) { frameListeners.on(type, fn) },
      removeEventListener(type, fn) { frameListeners.off(type, fn) },
      dispatchEvent(ev) { frameListeners.emit(ev.type, ev) },
      postMessage(data) {
        received.push(data)
        frameListeners.emit('message', { data, source: hostWin })
      },
    }
    const iframeEl = createFakeElement('iframe', {
      class: 'xiaobaix-iframe',
      dataset: msgIndex !== undefined ? { msgIndex: String(msgIndex) } : {},
    })
    iframeEl.contentWindow = frameWin
    iframes.push(iframeEl)
    return { frameWin, iframeEl, frameDoc, frameListeners, received }
  }

  return {
    hostWin,
    hostListeners,
    eventSource,
    streamBus,
    ctx,
    wb,
    createFrame,
    getMetadataSavedCount: () => metadataSavedCount,
  }
}

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

// ============================================================================
// Tests
// ============================================================================

test('external plugin yield guard: yields when non-mock LittleWhiteBox or __XB_TASKS_FACADE__ is present', () => {
  const { hostWin, hostListeners } = createHostAndFrameHarness({
    hostWinProps: {
      LittleWhiteBox: {
        contextBridge: { external: true },
        assemblePrompt: async () => ({}),
      },
    },
  })

  const res = installLwbIframeHostBridge(hostWin)
  assert.equal(res.installed, false)
  assert.equal(res.yielded, true)
  assert.equal(hostListeners.listenerCount('message'), 0)

  // Also yields when external __XB_TASKS_FACADE__ is present without __dshLwbTasksMock
  const h2 = createHostAndFrameHarness({
    hostWinProps: { __XB_TASKS_FACADE__: true },
  })
  const res2 = installLwbIframeHostBridge(h2.hostWin)
  assert.equal(res2.installed, false)
  assert.equal(res2.yielded, true)
})

test('Slash command bridge: runCommand returns commandResult and commandError with xiaobaix-host source', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness({
    STscript: async (cmd) => {
      if (cmd === '/fail') throw new Error('boom slash')
      return { ok: true, echo: cmd }
    },
  })

  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, received } = createFrame()
  const client = installLwbIframeClientApi(frameWin, { requestAvatars: false })

  const result = await frameWin.STscript('/echo hello')
  assert.deepEqual(result, { ok: true, echo: '/echo hello' })
  assert.equal(frameWin.stscript, frameWin.STscript)

  const cmdReply = received.find((m) => m.type === 'commandResult')
  assert.equal(cmdReply.source, XIAOBAIX_HOST_SOURCE)

  await assert.rejects(() => frameWin.stscript('/fail'), /boom slash/)
  const errReply = received.find((m) => m.type === 'commandError')
  assert.equal(errReply.source, XIAOBAIX_HOST_SOURCE)

  client.uninstall()
  host.uninstall()
})

test('Avatar bridge & CSS injection: getAvatars returns user/char URLs and injects --xb-*-avatar & #xb-avatar-style', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, frameDoc, received } = createFrame()

  const client = installLwbIframeClientApi(frameWin, { requestAvatars: true })
  await flushMicrotasks()

  const avatarMsg = received.find((m) => m.type === 'avatars')
  assert.ok(avatarMsg)
  assert.equal(avatarMsg.source, XIAOBAIX_HOST_SOURCE)
  assert.deepEqual(avatarMsg.urls, {
    user: '/avatars/user-traveler.png',
    char: '/avatars/char-rongrong.png',
  })

  assert.equal(
    frameDoc.documentElement.style.getPropertyValue('--xb-user-avatar'),
    'url("/avatars/user-traveler.png")'
  )
  assert.equal(
    frameDoc.documentElement.style.getPropertyValue('--xb-char-avatar'),
    'url("/avatars/char-rongrong.png")'
  )
  const styleEl = frameDoc.getElementById('xb-avatar-style')
  assert.ok(styleEl)
  assert.match(styleEl.textContent, /\.xb-user-avatar/)
  assert.match(styleEl.textContent, /\.xb-char-avatar/)

  client.uninstall()
  assert.equal(frameDoc.getElementById('xb-avatar-style'), null)
  host.uninstall()
})

test('Auto-height bridge: handles { height, force } and bidirectional { type: "probe" }', async () => {
  const heightEvents = []
  const probeEvents = []
  const { hostWin, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin, {
    onHeight: (info) => heightEvents.push(info),
    onProbe: (info) => probeEvents.push(info),
  })

  const { frameWin, iframeEl, received } = createFrame({ scrollHeight: 512 })
  const client = installLwbIframeClientApi(frameWin, { requestAvatars: false })

  // 1. iframe -> host height report
  frameWin.parent.postMessage({ height: 345.4, force: true })
  assert.equal(iframeEl.style.height, '346px')
  assert.equal(heightEvents.length, 1)
  assert.equal(heightEvents[0].height, 346)
  assert.equal(heightEvents[0].force, true)

  // 2. host -> iframe probe -> iframe responds with measured scrollHeight
  host.registerIframe(iframeEl, { ready: true })
  assert.equal(host.probeIframe(iframeEl), 1)
  assert.equal(iframeEl.style.height, '512px')
  assert.equal(heightEvents.length, 2)
  assert.equal(heightEvents[1].height, 512)
  assert.equal(heightEvents[1].force, true)

  // 3. iframe -> host probe callback & echo reply
  frameWin.parent.postMessage({ type: 'probe', id: 'p1' })
  assert.equal(probeEvents.length, 1)
  const probeReply = received.find((m) => m.type === 'probe' && m.id === 'p1')
  assert.equal(probeReply.source, XIAOBAIX_HOST_SOURCE)

  client.uninstall()
  host.uninstall()
})

test('Context Bridge: iframe-ready & request-context return full st-context payload', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, received } = createFrame({ msgIndex: 1 })

  frameWin.parent.postMessage({ type: 'request-context' })
  const ctxMsg = received.find((m) => m.type === 'st-context')
  assert.ok(ctxMsg)
  assert.equal(ctxMsg.source, XIAOBAIX_HOST_SOURCE)
  assert.equal(ctxMsg.chatId, 'chat_2026_bookstore')
  assert.equal(ctxMsg.characterId, 0)
  assert.equal(ctxMsg.characterName, '顾绒绒')
  assert.equal(ctxMsg.userName, '旅人')
  assert.equal(ctxMsg.userPersona, '喜欢在雨夜逛旧书店的旅人')
  assert.equal(ctxMsg.userAvatar, '/avatars/user-traveler.png')
  assert.equal(ctxMsg.msgIndex, 1)
  assert.equal(ctxMsg.swipeId, 1)
  assert.equal(ctxMsg.totalSwipes, 3)
  assert.equal(ctxMsg.totalMessages, 2)
  assert.equal(ctxMsg.isGroupChat, false)
  assert.equal(ctxMsg.groupId, null)

  // LittleWhiteBox global facade exposed
  assert.equal(hostWin.LittleWhiteBox.__dshLwbMock, true)
  assert.equal(typeof hostWin.LittleWhiteBox.contextBridge.getContextSnapshot, 'function')

  host.uninstall()
})

test('Event Forwarding Bridge: forwards all 9 ST_TAVERN_EVENTS and flushes delayed queue on iframe-ready', async () => {
  const { hostWin, eventSource, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)

  // Emit before any iframe is ready -> buffered in pre-ready queue
  eventSource.emit('MESSAGE_SENT', { id: 0, text: 'early' })

  // Register an iframe that is NOT ready yet, emit another event -> buffered in per-iframe queue
  const { frameWin, iframeEl, received } = createFrame({ msgIndex: 0 })
  host.registerIframe(iframeEl, { ready: false })
  eventSource.emit('MESSAGE_RECEIVED', { id: 1, text: 'queued-while-unready' })

  assert.equal(received.filter((m) => m.type === 'st-event').length, 0)

  // Now iframe sends iframe-ready -> receives st-context AND queued events in order
  frameWin.parent.postMessage({ type: 'iframe-ready' })

  const afterReadyEvents = received.filter((m) => m.type === 'st-event')
  assert.deepEqual(
    afterReadyEvents.map((m) => m.event),
    ['message_sent', 'message_received']
  )
  assert.equal(afterReadyEvents[0].source, XIAOBAIX_HOST_SOURCE)
  assert.deepEqual(afterReadyEvents[0].payload, { id: 0, text: 'early' })
  assert.deepEqual(afterReadyEvents[1].payload, { id: 1, text: 'queued-while-unready' })

  // Emit remaining 7 events live
  eventSource.emit('MESSAGE_EDITED', { id: 1 })
  eventSource.emit('MESSAGE_DELETED', { id: 1 })
  eventSource.emit('MESSAGE_SWIPED', { id: 1, swipe: 2 })
  eventSource.emit('CHAT_CHANGED', 'chat_2')
  eventSource.emit('CHAT_CREATED', 'chat_3')
  eventSource.emit('chat_deleted', 'chat_old')
  eventSource.emit('group_chat_deleted', 'grp_old')

  const allEvents = received.filter((m) => m.type === 'st-event').map((m) => m.event)
  assert.deepEqual(allEvents, [
    'message_sent',
    'message_received',
    'message_edited',
    'message_deleted',
    'message_swiped',
    'chat_id_changed',
    'chat_created',
    'chat_deleted',
    'group_chat_deleted',
  ])

  host.uninstall()
  assert.equal(eventSource.totalListeners(), 0)
})

test('CallGenerate Bridge: non-streaming, streaming (Start/Chunk/Complete/Error), and assemblePrompt', async () => {
  const { hostWin, streamBus, createFrame } = createHostAndFrameHarness({
    generateRaw: async (cfg) => {
      if (cfg.prompt === 'FAIL_NOW') throw new Error('upstream 500')
      if (cfg.should_stream) {
        streamBus.emit('js_stream_token_received_incrementally', '星光', cfg.generation_id)
        streamBus.emit('js_stream_token_received_incrementally', '洒落书架', cfg.generation_id)
        return '星光洒落书架'
      }
      return '非流式结果:' + (cfg.user_input || '')
    },
    generate: async (cfg) => '剧情上下文生成:' + cfg.user_input,
  })

  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, received } = createFrame()
  const client = installLwbIframeClientApi(frameWin, { requestAvatars: false })

  assert.equal(frameWin.__xb_callGenerate_loaded, true)
  assert.equal(frameWin.CallGenerate, frameWin.callGenerate)

  // 1. Non-streaming raw
  const res1 = await frameWin.callGenerate({ raw: true, prompt: '写一句旁白' })
  assert.equal(res1, '非流式结果:写一句旁白')
  assert.equal(received.find((m) => m.type === 'generateResult').source, XIAOBAIX_HOST_SOURCE)

  // 2. Non-streaming chat mode
  const resChat = await frameWin.callGenerate({ mode: 'chat', user_input: '继续故事' })
  assert.equal(resChat, '剧情上下文生成:继续故事')

  // 3. Streaming with onStart / onChunk / onComplete
  let started = false
  const chunks = []
  let completed = null
  const resStream = await frameWin.callGenerate({
    raw: true,
    prompt: '流式旁白',
    streaming: {
      onStart: () => { started = true },
      onChunk: (chunk, acc) => { chunks.push({ chunk, acc }) },
      onComplete: (final) => { completed = final },
    },
  })
  assert.equal(started, true)
  assert.equal(resStream, '星光洒落书架')
  assert.equal(completed, '星光洒落书架')
  assert.deepEqual(chunks, [
    { chunk: '星光', acc: '星光' },
    { chunk: '洒落书架', acc: '星光洒落书架' },
  ])

  // 4. Streaming error propagation
  let streamErr = null
  await assert.rejects(
    () => frameWin.callGenerate({
      raw: true,
      prompt: 'FAIL_NOW',
      streaming: { onError: (err) => { streamErr = err } },
    }),
    /upstream 500/
  )
  assert.ok(streamErr && /upstream 500/.test(streamErr.message))

  // 5. assemblePrompt via postMessage & hostWin.LittleWhiteBox.assemblePrompt
  frameWin.parent.postMessage({
    type: 'assemblePrompt',
    id: 'ap_1',
    options: { prompt: '请总结刚才的对话', historyDepth: 2 },
  })
  await flushMicrotasks()
  const apReply = received.find((m) => m.type === 'assemblePromptResult' && m.id === 'ap_1')
  assert.ok(apReply)
  assert.equal(apReply.source, XIAOBAIX_HOST_SOURCE)
  assert.ok(Array.isArray(apReply.result.messages))
  assert.ok(apReply.result.messages.some((m) => m.content.includes('顾绒绒')))
  assert.ok(apReply.result.messages.some((m) => m.content.includes('请总结刚才的对话')))

  const directPrompt = await hostWin.LittleWhiteBox.assemblePrompt({ userInput: '直调测试' })
  assert.ok(directPrompt.prompt.includes('直调测试'))

  client.uninstall()
  host.uninstall()
})

test('Worldbook Bridge: covers all 27 actions end-to-end via worldbookRequest postMessage', async () => {
  const { hostWin, createFrame, getMetadataSavedCount } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, received } = createFrame()

  let reqSeq = 0
  async function wbRequest(action, params = {}) {
    const id = 'wb_' + (++reqSeq)
    const beforeLen = received.length
    frameWin.parent.postMessage({ type: 'worldbookRequest', id, action, params })
    await flushMicrotasks(8)
    const reply = received.slice(beforeLen).find((m) => m.id === id)
    assert.ok(reply, `Expected reply for worldbook action ${action}`)
    assert.equal(reply.source, XIAOBAIX_HOST_SOURCE)
    if (reply.type === 'worldbookError') {
      throw new Error(reply.error)
    }
    assert.equal(reply.type, 'worldbookResult')
    return reply.result
  }

  // Verify constant lists all 27 actions
  assert.equal(LWB_WORLDBOOK_ACTIONS.length, 27)

  // 1-5: Book discovery
  assert.equal(await wbRequest('getChatBook'), 'MainBook')
  assert.deepEqual(await wbRequest('getGlobalBooks'), ['SecondaryBook'])
  assert.deepEqual(await wbRequest('listWorldbooks'), ['MainBook', 'SecondaryBook'])
  assert.equal(await wbRequest('getPersonaBook'), 'PersonaBook')
  assert.equal(await wbRequest('getCharBook'), 'MainBook')
  assert.deepEqual(await wbRequest('getCharBook', { type: 'additional' }), ['SecondaryBook'])
  assert.deepEqual(await wbRequest('getCharBook', { type: 'all' }), ['MainBook', 'SecondaryBook'])

  // 6: world toggle/on/off
  assert.deepEqual(await wbRequest('world', { name: 'MainBook', state: 'on' }), ['SecondaryBook', 'MainBook'])
  assert.deepEqual(await wbRequest('world', { name: 'MainBook', state: 'off' }), ['SecondaryBook'])

  // 7-13: Entry CRUD & lookup
  assert.equal(await wbRequest('findEntry', { file: 'MainBook', field: 'key', query: '旧书店' }), 0)
  assert.equal(await wbRequest('getEntryField', { file: 'MainBook', uid: 0, field: 'content' }), '旧书店位于老街拐角。')
  const setRes = await wbRequest('setEntryField', { file: 'MainBook', uid: 0, field: 'content', value: '旧书店翻新了橱窗。' })
  assert.equal(setRes.updated, true)
  assert.equal(await wbRequest('getEntryField', { file: 'MainBook', uid: 0, field: 'content' }), '旧书店翻新了橱窗。')

  const created = await wbRequest('createEntry', {
    file: 'MainBook',
    comment: '雨夜猫',
    key: ['黑猫', '书店猫'],
    content: '一只蜷缩在柜台上的黑猫。',
    order: 150,
  })
  assert.equal(created.uid, 2)
  const listed = await wbRequest('listEntries', { file: 'MainBook' })
  assert.equal(listed.length, 3)

  const fullEntry = await wbRequest('getEntryAll', { file: 'MainBook', uid: 2 })
  assert.equal(fullEntry.comment, '雨夜猫')
  assert.deepEqual(fullEntry.key, ['黑猫', '书店猫'])

  // 14: batchSetEntryFields
  const batchRes = await wbRequest('batchSetEntryFields', {
    file: 'MainBook',
    updates: [
      { uid: 2, fields: { content: '黑猫正在打盹。', disable: true, order: 99 } },
      { uid: 1, field: 'probability', value: 80 },
    ],
  })
  assert.equal(batchRes.updatedCount, 2)
  assert.equal(await wbRequest('getEntryField', { file: 'MainBook', uid: 2, field: 'disable' }), true)
  assert.equal(await wbRequest('getEntryField', { file: 'MainBook', uid: 1, field: 'probability' }), 80)

  // 15: cloneEntry
  const cloned = await wbRequest('cloneEntry', {
    file: 'MainBook',
    uid: 2,
    overrides: { comment: '雨夜猫-副本', disable: false },
  })
  assert.equal(cloned.uid, 3)
  assert.equal(cloned.entry.comment, '雨夜猫-副本')

  // 16: reorderEntry
  const reordered = await wbRequest('reorderEntry', { file: 'MainBook', uid: 3, toIndex: 0, order: 10 })
  assert.equal(reordered.index, 0)
  assert.equal(reordered.order, 10)
  const afterReorder = await wbRequest('listEntries', { file: 'MainBook' })
  assert.equal(afterReorder[0].uid, 3)

  // 17: moveEntry
  const moved = await wbRequest('moveEntry', { sourceBook: 'MainBook', targetBook: 'SecondaryBook', uid: 3 })
  assert.equal(moved.targetBook, 'SecondaryBook')
  assert.equal(await wbRequest('getEntryAll', { file: 'MainBook', uid: 3 }), null)
  assert.ok(await wbRequest('getEntryAll', { file: 'SecondaryBook', uid: moved.uid }))

  // 12: deleteEntry
  const deleted = await wbRequest('deleteEntry', { file: 'MainBook', uid: 2 })
  assert.equal(deleted.deleted, true)
  assert.equal(await wbRequest('getEntryAll', { file: 'MainBook', uid: 2 }), null)

  // 20-21: exportWorldbook & importWorldbook
  const exported = await wbRequest('exportWorldbook', { name: 'MainBook' })
  assert.equal(exported.name, 'MainBook')
  assert.equal(exported.entryList.length, 2)
  const imported = await wbRequest('importWorldbook', { name: 'ImportedBook', data: exported })
  assert.equal(imported.imported, true)
  assert.equal(imported.count, 2)

  // 18-19: renameWorldbook & deleteWorldbook
  const renamed = await wbRequest('renameWorldbook', { oldName: 'ImportedBook', newName: 'RenamedBook' })
  assert.equal(renamed.renamed, true)
  assert.ok((await wbRequest('listWorldbooks')).includes('RenamedBook'))
  assert.ok(!(await wbRequest('listWorldbooks')).includes('ImportedBook'))

  const deletedBook = await wbRequest('deleteWorldbook', { name: 'RenamedBook' })
  assert.equal(deletedBook.deleted, true)
  assert.ok(!(await wbRequest('listWorldbooks')).includes('RenamedBook'))

  // 22-23: wiGetTimedEffect & wiSetTimedEffect
  assert.equal(await wbRequest('wiGetTimedEffect', { file: 'MainBook', uid: 0, effect: 'sticky' }), 2)
  await wbRequest('wiSetTimedEffect', { file: 'MainBook', uid: 0, effect: 'sticky', value: 5 })
  assert.equal(await wbRequest('wiGetTimedEffect', { file: 'MainBook', uid: 0, effect: 'sticky' }), 5)
  assert.equal(await wbRequest('wiGetTimedEffect', { file: 'MainBook', uid: 0, effect: 'sticky', format: 'boolean' }), true)
  assert.ok(getMetadataSavedCount() >= 1)

  // 24-27: bind/unbind Chat & Character
  await wbRequest('bindWorldbookToChat', { name: 'SecondaryBook' })
  assert.equal(await wbRequest('getChatBook'), 'SecondaryBook')
  await wbRequest('unbindWorldbookFromChat')
  assert.equal(await wbRequest('getChatBook'), '')

  await wbRequest('bindWorldbookToCharacter', { name: 'SecondaryBook', type: 'primary' })
  assert.equal(await wbRequest('getCharBook', { type: 'primary' }), 'SecondaryBook')
  await wbRequest('unbindWorldbookFromCharacter', { name: 'SecondaryBook', type: 'primary' })
  assert.equal(await wbRequest('getCharBook', { type: 'primary' }), '')

  // Unknown action -> worldbookError
  await assert.rejects(() => wbRequest('nonExistentAction'), /Unsupported worldbook action/)

  host.uninstall()
})

test('Template variables (VARIABLE_UPDATE + updateTemplateVariables) and loadExternalPage', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)

  const hpNode = createFakeElement('span', { 'data-xiaobaix-var': 'hp', textContent: '100' })
  const locNode = createFakeElement('span', { 'data-xiaobaix-var': 'location', textContent: '大厅' })
  const mountBox = createFakeElement('div', { id: 'ext-mount' })

  const { frameWin, iframeEl, frameListeners } = createFrame({
    varNodes: [hpNode, locNode],
    mountTargets: { 'ext-mount': mountBox },
  })

  let contentUpdatedCount = 0
  frameListeners.on('contentUpdated', () => { contentUpdatedCount++ })

  const client = installLwbIframeClientApi(frameWin, {
    requestAvatars: false,
    fetch: async (url) => ({
      ok: true,
      status: 200,
      text: async () => `<!doctype html><html><head><title>${url}</title></head><body><p>External</p></body></html>`,
    }),
  })

  // Direct updateTemplateVariables
  const updated = frameWin.updateTemplateVariables({ hp: 85, location: '旧书店二楼' })
  assert.equal(updated, 2)
  assert.equal(hpNode.textContent, '85')
  assert.equal(locNode.textContent, '旧书店二楼')
  assert.equal(contentUpdatedCount, 1)

  // Host broadcast VARIABLE_UPDATE -> triggers updateTemplateVariables in iframe
  host.registerIframe(iframeEl, { ready: true })
  const sentCount = host.broadcastVariableUpdate({ hp: 99 })
  assert.equal(sentCount, 1)
  assert.equal(hpNode.textContent, '99')
  assert.equal(contentUpdatedCount, 2)

  // loadExternalPage mounts .xiaobaix-iframe with injected bridge snippet
  const mountedFrame = await frameWin.loadExternalPage('https://example.test/panel.html', 'ext-mount')
  assert.equal(mountedFrame.tagName, 'IFRAME')
  assert.equal(mountedFrame.classList.contains('xiaobaix-iframe'), true)
  assert.match(mountedFrame.srcdoc, /__xb_callGenerate_loaded/)
  assert.match(mountedFrame.srcdoc, /<p>External<\/p>/)
  assert.equal(mountBox.children.length, 1)

  client.uninstall()
  host.uninstall()
})

test('buildLwbIframeInlineSnippet executes cleanly in an isolated VM context and wires globals', async () => {
  const snippetJs = buildLwbIframeInlineSnippet({ wrapScriptTag: false, requestAvatars: true, sendReady: true })
  const wrapped = buildLwbIframeInlineSnippet()
  assert.ok(wrapped.startsWith('<script>'))
  assert.ok(wrapped.endsWith('</script>'))

  const sentToParent = []
  const listeners = createEventEmitter()
  const doc = createFakeDocument({
    varNodes: [createFakeElement('span', { 'data-xiaobaix-var': 'mood', textContent: 'calm' })],
  })

  const sandbox = {
    Event: class FakeEvent { constructor(type) { this.type = type } },
    document: doc,
    setTimeout,
    clearTimeout,
    fetch: async () => ({ ok: true, status: 200, text: async () => '<div>ok</div>' }),
    parent: {
      postMessage(msg) { sentToParent.push(msg) },
    },
    addEventListener(type, fn) { listeners.on(type, fn) },
    dispatchEvent(ev) { listeners.emit(ev.type, ev) },
  }
  sandbox.window = sandbox

  vm.runInNewContext(snippetJs, sandbox)

  assert.equal(typeof sandbox.STscript, 'function')
  assert.equal(sandbox.stscript, sandbox.STscript)
  assert.equal(typeof sandbox.callGenerate, 'function')
  assert.equal(sandbox.CallGenerate, sandbox.callGenerate)
  assert.equal(sandbox.__xb_callGenerate_loaded, true)
  assert.equal(typeof sandbox.updateTemplateVariables, 'function')
  assert.equal(typeof sandbox.loadExternalPage, 'function')

  assert.ok(sentToParent.some((m) => m.type === 'getAvatars'))
  assert.ok(sentToParent.some((m) => m.type === 'iframe-ready'))

  // Simulate host replying to STscript
  const cmdPromise = sandbox.STscript('/echo vm-ok')
  const cmdReq = sentToParent.find((m) => m.type === 'runCommand')
  assert.ok(cmdReq)
  listeners.emit('message', {
    data: { source: XIAOBAIX_HOST_SOURCE, type: 'commandResult', id: cmdReq.id, result: 'vm-ok' },
  })
  assert.equal(await cmdPromise, 'vm-ok')
})

test('uninstall cleanup removes message listeners, globals, and ignores subsequent messages', async () => {
  const { hostWin, hostListeners, eventSource, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)
  const { frameWin, received } = createFrame()
  const client = installLwbIframeClientApi(frameWin, { requestAvatars: false })

  assert.equal(hostListeners.listenerCount('message'), 1)
  assert.ok(eventSource.totalListeners() > 0)
  assert.ok(hostWin.LittleWhiteBox)
  assert.ok(frameWin.STscript)

  client.uninstall()
  host.uninstall()

  assert.equal(hostListeners.listenerCount('message'), 0)
  assert.equal(eventSource.totalListeners(), 0)
  assert.equal(hostWin.LittleWhiteBox, undefined)
  assert.equal(hostWin.__XB_IFRAME_HOST_BRIDGE__, undefined)
  assert.equal(frameWin.STscript, undefined)
  assert.equal(frameWin.callGenerate, undefined)
  assert.equal(frameWin.__xb_callGenerate_loaded, undefined)
  assert.equal(frameWin.updateTemplateVariables, undefined)
  assert.equal(frameWin.loadExternalPage, undefined)

  // Sending messages after uninstall produces no replies
  const beforeCount = received.length
  frameWin.parent.postMessage({ type: 'getAvatars' })
  frameWin.parent.postMessage({ type: 'request-context' })
  await flushMicrotasks()
  assert.equal(received.length, beforeCount)
})

test('forwardEvents: false keeps the LittleWhiteBox facade without listening to chat events', async () => {
  const { hostWin, eventSource } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin, { forwardEvents: false })
  try {
    assert.equal(eventSource.totalListeners(), 0)
    assert.equal(typeof hostWin.LittleWhiteBox.assemblePrompt, 'function')
    assert.equal(typeof hostWin.LittleWhiteBox.contextBridge.getContextSnapshot, 'function')
  } finally {
    host.uninstall()
  }
})

test('P0-2: ensureEventSubscriptions lazily binds after delayed SillyTavern mount and rebinds on eventSource switch', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness()
  // Simulate host page boot before any chat/SillyTavern facade is mounted
  delete hostWin.SillyTavern
  delete hostWin.eventOn
  delete hostWin.TavernHelper

  const host = installLwbIframeHostBridge(hostWin)
  try {
    assert.equal(host.ensureEventSubscriptions(), false)

    const { frameWin, received } = createFrame()
    // Mount first SillyTavern facade AFTER host bridge installation
    const emitterA = createEventEmitter()
    hostWin.SillyTavern = {
      getContext: () => ({
        eventSource: emitterA,
        event_types: { MESSAGE_RECEIVED: 'MESSAGE_RECEIVED', CHAT_CHANGED: 'CHAT_CHANGED' },
        chat: [],
      }),
    }

    // iframe-ready triggers lazy ensureEventSubscriptions()
    frameWin.parent.postMessage({ type: 'iframe-ready' })
    await flushMicrotasks()
    assert.ok(emitterA.totalListeners() > 0, 'emitterA should be subscribed on iframe-ready')

    emitterA.emit('MESSAGE_RECEIVED', 7)
    const msgEvA = received.find((m) => m.type === 'st-event' && m.event === 'message_received')
    assert.ok(msgEvA, 'iframe should receive st-event after delayed SillyTavern mount')
    assert.equal(msgEvA.payload, 7)

    // Switch to a new eventSource (e.g., new card / facade takeover)
    const emitterB = createEventEmitter()
    hostWin.SillyTavern = {
      getContext: () => ({
        eventSource: emitterB,
        event_types: { MESSAGE_RECEIVED: 'MESSAGE_RECEIVED', CHAT_CHANGED: 'CHAT_CHANGED' },
        chat: [],
      }),
    }
    assert.equal(host.ensureEventSubscriptions(), true)
    assert.equal(emitterA.totalListeners(), 0, 'old emitterA listeners must be unbound before switching')
    assert.ok(emitterB.totalListeners() > 0, 'new emitterB must be subscribed')

    const beforeCount = received.length
    emitterA.emit('CHAT_CHANGED', 'stale-chat')
    assert.equal(received.length, beforeCount, 'stale emitterA must not forward events')

    emitterB.emit('CHAT_CHANGED', 'new-chat')
    const chatEvB = received.slice(beforeCount).find((m) => m.type === 'st-event' && m.event === 'chat_id_changed')
    assert.ok(chatEvB)
    assert.equal(chatEvB.payload, 'new-chat')
  } finally {
    host.uninstall()
  }
})

test('P1-1: unregisterIframe, detached/closed iframe lazy cleanup, and resetSessionState', async () => {
  const { hostWin, createFrame } = createHostAndFrameHarness()
  const host = installLwbIframeHostBridge(hostWin)
  try {
    const f1 = createFrame()
    const f2 = createFrame()
    const f3 = createFrame()
    f1.iframeEl.isConnected = true
    f2.iframeEl.isConnected = true
    f3.iframeEl.isConnected = true

    f1.frameWin.parent.postMessage({ type: 'iframe-ready' })
    f2.frameWin.parent.postMessage({ type: 'iframe-ready' })
    f3.frameWin.parent.postMessage({ type: 'iframe-ready' })
    await flushMicrotasks()
    assert.equal(host.broadcastContext(), 3)

    // 1. Explicit unregisterIframe works even after detached iframe loses contentWindow
    f1.iframeEl.contentWindow = null
    assert.equal(host.unregisterIframe(f1.iframeEl), true)
    assert.equal(host.broadcastContext(), 2)

    // 2. Lazy cleanup prunes detached (isConnected === false) and closed (closed === true) frames
    f2.iframeEl.isConnected = false
    f3.frameWin.closed = true
    const f4 = createFrame()
    f4.iframeEl.isConnected = true
    f4.frameWin.parent.postMessage({ type: 'iframe-ready' })
    await flushMicrotasks()
    assert.equal(host.broadcastContext(), 1, 'only live frame f4 should remain registered')

    // 3. resetSessionState clears globalPreReadyQueue and fallbackTimedEffects
    host.unregisterIframe(f4.iframeEl)
    delete hostWin.SillyTavern
    host.forwardEvent('chat_id_changed', 'old-session')
    await host.dispatchWorldbookAction('wiSetTimedEffect', { book: 'B1', uid: '1', effect: 'sticky', value: 3 })
    assert.equal(await host.dispatchWorldbookAction('wiGetTimedEffect', { book: 'B1', uid: '1', effect: 'sticky' }), 3)

    host.resetSessionState()
    assert.equal(await host.dispatchWorldbookAction('wiGetTimedEffect', { book: 'B1', uid: '1', effect: 'sticky' }), 0)

    const f5 = createFrame()
    f5.iframeEl.isConnected = true
    f5.frameWin.parent.postMessage({ type: 'iframe-ready' })
    await flushMicrotasks()
    assert.equal(
      f5.received.some((m) => m.type === 'st-event' && m.payload === 'old-session'),
      false,
      'cleared globalPreReadyQueue must not replay stale session events'
    )
  } finally {
    host.uninstall()
  }
})
