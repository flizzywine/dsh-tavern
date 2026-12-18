import assert from 'node:assert/strict'
import test from 'node:test'

import { generateHelperRaw } from '../tavern-plugin/lib/domain/helper-generation.js'
import {
  decodeBase64UrlUtf8,
  expandInlinePlaceholders,
  installLwbStreaming,
  parseBase64PromptMessages,
  parsePromptMessages,
} from '../tavern-plugin/src/client/st-compat/lwb-streaming.js'

function toBase64Url(text) {
  return Buffer.from(String(text), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function createEventBus() {
  const listeners = new Map()
  return {
    eventOn(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(fn)
      return () => listeners.get(name)?.delete(fn)
    },
    eventRemoveListener(name, fn) {
      listeners.get(name)?.delete(fn)
    },
    emit(name, ...args) {
      for (const fn of listeners.get(name) || []) {
        fn(...args)
      }
    },
  }
}

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createMockWindow(overrides = {}) {
  const bus = createEventBus()
  const domListeners = new Map()
  const chat = overrides.chat || [
    { name: '旅人', is_user: true, mes: '你好，这里是旧书店吗？' },
    { name: '顾绒绒', is_user: false, mes: '是的，欢迎光临旧书店。' },
    { name: '旅人', is_user: true, mes: '我想找一本关于星空的书。' },
    { name: '顾绒绒', is_user: false, mes: '请跟我来二楼靠窗的书架。' },
  ]
  const lockEvents = []
  const ctx = {
    name1: '旅人',
    name2: '顾绒绒',
    chat,
    mainPrompt: '保持温柔细腻的叙事风格。',
    deactivateSendButtons() { lockEvents.push('deactivate') },
    activateSendButtons() { lockEvents.push('activate') },
    ...(overrides.context || {}),
  }

  const win = {
    SillyTavern: {
      getContext: () => ctx,
    },
    iframe_events: {
      STREAM_TOKEN_RECEIVED_FULLY: 'js_stream_token_received_fully',
      STREAM_TOKEN_RECEIVED_INCREMENTALLY: 'js_stream_token_received_incrementally',
    },
    eventOn: bus.eventOn,
    eventRemoveListener: bus.eventRemoveListener,
    addEventListener(type, fn) {
      if (!domListeners.has(type)) domListeners.set(type, new Set())
      domListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      domListeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of domListeners.get(event?.type) || []) fn(event)
      return true
    },
    ...overrides.winProps,
  }

  return { win, ctx, bus, lockEvents }
}

test('decodeBase64UrlUtf8 & parseBase64PromptMessages handle UTF-8 Base64URL without padding', () => {
  const messages = [
    { role: 'system', content: '你是旁白助手🎭，负责记录《旧书店》状态。' },
    { role: 'user', content: '请总结当前场景，包含特殊符号：+/=?&中文！' },
  ]
  const encoded = toBase64Url(JSON.stringify(messages))
  assert.ok(!encoded.includes('='), 'Base64URL input should omit padding')

  const decoded = decodeBase64UrlUtf8(encoded)
  assert.deepEqual(JSON.parse(decoded), messages)

  const parsed = parseBase64PromptMessages(encoded)
  assert.deepEqual(parsed, messages)

  // Base64URL containing sys={...};user={...} syntax
  const encodedTagged = toBase64Url('sys={系统指令：注意细节};assistant={好的，}')
  assert.deepEqual(parseBase64PromptMessages(encodedTagged), [
    { role: 'system', content: '系统指令：注意细节' },
    { role: 'assistant', content: '好的，' },
  ])
})

test('parsePromptMessages parses sys={...};user={...} with nested braces, escapes, and JSON arrays', () => {
  const tagged = 'sys={你是助手，引用 {$worldInfo} 与 {嵌套} 文本}; user={请输出 \\{json\\}}; assistant={开始：}'
  assert.deepEqual(parsePromptMessages(tagged), [
    { role: 'system', content: '你是助手，引用 {$worldInfo} 与 {嵌套} 文本' },
    { role: 'user', content: '请输出 {json}' },
    { role: 'assistant', content: '开始：' },
  ])

  const jsonArray = JSON.stringify([
    { role: 'sys', content: 'System rule' },
    { role: 'usr', content: 'User ask' },
    { role: 'ai', content: 'AI prefill' },
  ])
  assert.deepEqual(parsePromptMessages(jsonArray), [
    { role: 'system', content: 'System rule' },
    { role: 'user', content: 'User ask' },
    { role: 'assistant', content: 'AI prefill' },
  ])

  assert.deepEqual(parsePromptMessages('纯文本回退', 'system'), [
    { role: 'system', content: '纯文本回退' },
  ])
})

test('xbgenrawCommand builds ordered_prompts from top64/top/topsys/addon/prompt/bottom/bottom64 and expands {$historyN} & {$worldInfo}', async () => {
  const receivedCalls = []
  const { win, lockEvents } = createMockWindow({
    winProps: {
      TavernHelper: {
        async generateRaw(config) {
          receivedCalls.push(config)
          return '生成结果：星空书架'
        },
        async getChatWorldbookName() { return 'BookstoreLore' },
        async getWorldbook(name) {
          if (name === 'BookstoreLore') {
            return [
              { content: '旧书店二楼藏有绝版星图。', disable: false },
              { content: '已禁用条目不应出现。', disable: true },
            ]
          }
          return []
        },
      },
    },
  })

  const handle = installLwbStreaming(win)
  assert.equal(handle.installed, true)
  assert.equal(win.xiaobaixStreamingGeneration.__dshLwbMock, true)

  const top64 = toBase64Url(JSON.stringify([{ role: 'system', content: '【顶层64】世界设定：{$worldInfo}' }]))
  const bottom64 = toBase64Url(JSON.stringify([{ role: 'assistant', content: '【底层64预填】' }]))

  const result = await win.xiaobaixStreamingGeneration.xbgenrawCommand(
    {
      as: 'user',
      nonstream: 'true',
      lock: 'on',
      top64,
      top: 'sys={规则A};user={示例B}',
      topsys: '额外系统提示',
      topuser: '额外用户提示',
      topassistant: '额外助手提示',
      addon: 'preset,worldInfo,chatHistory',
      bottom64,
      bottom: 'user={检查：{$history2}}',
      bottomsys: '底层系统',
      bottomuser: '底层用户',
      bottomassistant: '底层助手',
      stop: '["END","---"]',
      temperature: '0.7',
      max_tokens: '256',
      top_p: '0.9',
      top_k: '40',
      presence_penalty: '0.2',
      frequency_penalty: '0.4',
      reasoning_effort: 'high',
      model: 'ruby-model',
    },
    '主提示词，最近对话：\n{$history2}'
  )

  assert.equal(result, '生成结果：星空书架')
  assert.deepEqual(lockEvents, ['deactivate', 'activate'])
  assert.equal(receivedCalls.length, 1)

  const call = receivedCalls[0]
  assert.equal(call.should_stream, false)
  assert.deepEqual(call.custom_api.stop, ['END', '---'])
  assert.equal(call.custom_api.temperature, 0.7)
  assert.equal(call.custom_api.max_tokens, 256)
  assert.equal(call.custom_api.top_p, 0.9)
  assert.equal(call.custom_api.top_k, 40)
  assert.equal(call.custom_api.presence_penalty, 0.2)
  assert.equal(call.custom_api.frequency_penalty, 0.4)
  assert.equal(call.custom_api.reasoning_effort, 'high')
  assert.equal(call.custom_api.model, 'ruby-model')
  assert.equal(call.temperature, undefined, 'DSH generateRaw only accepts sampling fields through custom_api')
  assert.equal(call.model, undefined)

  const expectedHistory2 = '旅人：我想找一本关于星空的书。\n顾绒绒：请跟我来二楼靠窗的书架。'
  assert.deepEqual(call.ordered_prompts, [
    { role: 'system', content: '【顶层64】世界设定：旧书店二楼藏有绝版星图。' },
    { role: 'system', content: '规则A' },
    { role: 'user', content: '示例B' },
    { role: 'system', content: '额外系统提示' },
    { role: 'user', content: '额外用户提示' },
    { role: 'assistant', content: '额外助手提示' },
    { role: 'system', content: '保持温柔细腻的叙事风格。' },
    { role: 'system', content: '旧书店二楼藏有绝版星图。' },
    { role: 'user', content: '你好，这里是旧书店吗？' },
    { role: 'assistant', content: '是的，欢迎光临旧书店。' },
    { role: 'user', content: '我想找一本关于星空的书。' },
    { role: 'assistant', content: '请跟我来二楼靠窗的书架。' },
    { role: 'user', content: `主提示词，最近对话：\n${expectedHistory2}` },
    { role: 'assistant', content: '【底层64预填】' },
    { role: 'user', content: `检查：${expectedHistory2}` },
    { role: 'system', content: '底层系统' },
    { role: 'user', content: '底层用户' },
    { role: 'assistant', content: '底层助手' },
  ])

  const lastId = win.xiaobaixStreamingGeneration.getLastSessionId()
  assert.ok(lastId)
  assert.equal(win.xiaobaixStreamingGeneration.getLastGeneration(), '生成结果：星空书架')
  assert.equal(win.xiaobaixStreamingGeneration.getStatus(lastId).status, 'completed')
})

test('streaming session pool returns sessionId immediately, tracks incremental chunks, and completes', async () => {
  const deferred = createDeferred()
  let capturedGenId = null
  const { win, bus } = createMockWindow({
    winProps: {
      TavernHelper: {
        generateRaw(config) {
          capturedGenId = config.generation_id
          return deferred.promise
        },
      },
    },
  })

  installLwbStreaming(win)
  const api = win.xiaobaixStreamingGeneration

  const sessionId = await api.xbgenrawCommand({ id: 'sess-stream-1' }, '请生成旁白')
  assert.equal(sessionId, 'sess-stream-1')
  assert.equal(api.getLastSessionId(), 'sess-stream-1')

  const running = api.getStatus('sess-stream-1')
  assert.equal(running.status, 'running')
  assert.equal(running.isGenerating, true)
  assert.equal(running.isDone, false)
  assert.equal(running.text, '')

  // Emit incremental chunks including repeated tokens
  bus.emit('js_stream_token_received_incrementally', '夜色', capturedGenId)
  bus.emit('js_stream_token_received_incrementally', '.', capturedGenId)
  bus.emit('js_stream_token_received_incrementally', '.', capturedGenId)
  bus.emit('js_stream_token_received_incrementally', '.', capturedGenId)

  const mid = api.getStatus()
  assert.equal(mid.text, '夜色...')
  assert.equal(mid.content, '夜色...')
  assert.deepEqual(mid.chunks, ['夜色', '.', '.', '.'])

  deferred.resolve('夜色...繁星满天。')
  await new Promise((r) => setTimeout(r, 10))

  const done = api.getStatus('sess-stream-1')
  assert.equal(done.status, 'completed')
  assert.equal(done.isGenerating, false)
  assert.equal(done.isDone, true)
  assert.equal(done.text, '夜色...繁星满天。')
  assert.equal(api.getLastGeneration('sess-stream-1'), '夜色...繁星满天。')
})

test('streaming emits the xiaobaix completion message after listeners for immediate success and error results', async () => {
  let callIndex = 0
  const { win } = createMockWindow({
    winProps: {
      TavernHelper: {
        generateRaw() {
          callIndex += 1
          return callIndex === 1
            ? Promise.resolve('立即完成的正文')
            : Promise.reject(new Error('即时失败'))
        },
      },
    },
  })
  installLwbStreaming(win)
  const api = win.xiaobaixStreamingGeneration
  const messages = []

  const okId = await api.xbgenrawCommand({ id: 'sess-immediate-ok' }, '立即成功')
  win.addEventListener('message', (event) => messages.push(event.data))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(okId, 'sess-immediate-ok')
  assert.deepEqual(messages, [{
    type: 'xiaobaix_streaming_completed',
    payload: {
      sessionId: 'sess-immediate-ok',
      finalText: '立即完成的正文',
      status: 'completed',
    },
  }])

  const errorId = await api.xbgenrawCommand({ id: 'sess-immediate-error' }, '立即失败')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(errorId, 'sess-immediate-error')
  assert.equal(api.getStatus(errorId).status, 'error')
  assert.deepEqual(messages[1], {
    type: 'xiaobaix_streaming_completed',
    payload: {
      sessionId: 'sess-immediate-error',
      finalText: '',
      status: 'error',
      error: '即时失败',
    },
  })
})

test('streaming completion message also reaches the top window used by card task globals', async () => {
  const topEnv = createMockWindow({
    winProps: {
      TavernHelper: {
        async generateRaw() { return '顶层窗口可收到' },
      },
    },
  })
  const { win } = createMockWindow({
    winProps: {
      parent: topEnv.win,
      top: topEnv.win,
      TavernHelper: {
        async generateRaw() { return '顶层窗口可收到' },
      },
    },
  })
  installLwbStreaming(win)
  const topMessages = []
  const frameMessages = []
  topEnv.win.addEventListener('message', (event) => topMessages.push(event.data))
  win.addEventListener('message', (event) => frameMessages.push(event.data))

  const id = await win.xiaobaixStreamingGeneration.xbgenrawCommand({ id: 'sess-top-window' }, '跨窗口通知')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(id, 'sess-top-window')
  assert.equal(topMessages.length, 1)
  assert.equal(frameMessages.length, 1)
  assert.deepEqual(topMessages[0], {
    type: 'xiaobaix_streaming_completed',
    payload: {
      sessionId: 'sess-top-window',
      finalText: '顶层窗口可收到',
      status: 'completed',
    },
  })
})

test('xbgen rejects per-call API connection overrides instead of silently using the host route', async () => {
  const calls = []
  const { win } = createMockWindow({
    winProps: {
      TavernHelper: {
        async generateRaw(config) {
          calls.push(config)
          return '酒馆主 API 完成'
        },
      },
    },
  })
  installLwbStreaming(win)
  const api = win.xiaobaixStreamingGeneration

  await assert.rejects(
    api.xbgenrawCommand({ id: 'override-raw', api: 'openai', apiurl: 'https://example.invalid', temperature: '0.7' }, 'hello'),
    /不支持连接覆盖参数.*api=openai.*apiurl/
  )
  await assert.rejects(
    api.xbgenCommand({ id: 'override-gen', api: 'openai' }, 'hello'),
    /不支持连接覆盖参数.*api=openai/
  )
  await assert.rejects(
    api.xbgenrawCommand({ id: 'override-net', api: 'st', net: 'on' }, 'hello'),
    /不支持连接覆盖参数.*net/
  )
  assert.equal(calls.length, 0)

  const result = await api.xbgenrawCommand(
    { id: 'host-route', api: 'st', net: 'off', nonstream: 'true', temperature: '0.7' },
    'hello'
  )
  assert.equal(result, '酒馆主 API 完成')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].custom_api.temperature, 0.7)
  assert.equal(calls[0].custom_api.api, undefined)
})

test('xbgenraw produces a config accepted by the DSH generateRaw host contract', async () => {
  const requests = []
  const { win } = createMockWindow({
    winProps: {
      TavernHelper: {
        generateRaw(config) {
          return generateHelperRaw(config, {
            callModel: async (options) => {
              requests.push(options)
              return '宿主模型完成'
            },
          })
        },
      },
    },
  })
  installLwbStreaming(win)

  const result = await win.xiaobaixStreamingGeneration.xbgenrawCommand(
    {
      nonstream: 'true',
      temperature: '0.7',
      max_tokens: '256',
      top_p: '0.9',
      top_k: '40',
      presence_penalty: '0.2',
      frequency_penalty: '0.4',
    },
    'hello'
  )
  assert.equal(result, '宿主模型完成')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].temperature, 0.7)
  assert.equal(requests[0].maxTokens, 256)
})

test("uninstall retracts scheduled completion from the iframe and its ancestor", async () => {
  const { win: top } = createMockWindow()
  const timers = new Map()
  let timer = 0
  const { win } = createMockWindow({ winProps: {
    top, parent: top,
    setTimeout(fn) { timers.set(++timer, fn); return timer },
    clearTimeout(id) { timers.delete(id) },
    TavernHelper: { async generateRaw() { return "finished in the closing frame" } },
  } })
  const handle = installLwbStreaming(win)
  const messages = []
  for (const target of [win, top]) target.addEventListener("message", event => messages.push(event.data))
  await win.xiaobaixStreamingGeneration.xbgenrawCommand({}, "fixture")
  await new Promise(resolve => setImmediate(resolve))
  const pending = [...timers.values()]
  assert.equal(pending.length, 1)
  handle.uninstall()
  assert.equal(timers.size, 0)
  pending.forEach(deliver => deliver())
  assert.deepEqual(messages, [])
})

test('streaming session pool handles cancel, error state, startSession, and cleanup cleanly', async () => {
  const deferred1 = createDeferred()
  const deferred2 = createDeferred()
  const stoppedGenIds = []
  let callIndex = 0

  const { win } = createMockWindow({
    winProps: {
      TavernHelper: {
        generateRaw() {
          callIndex += 1
          return callIndex === 1 ? deferred1.promise : deferred2.promise
        },
        async stopGenerationById(genId) {
          stoppedGenIds.push(genId)
          return true
        },
      },
    },
  })

  installLwbStreaming(win)
  const api = win.xiaobaixStreamingGeneration
  const messages = []
  win.addEventListener('message', (event) => messages.push(event.data))

  // 1. Manual startSession
  const manual = api.startSession('manual-1', '手动会话')
  assert.equal(manual.id, 'manual-1')
  assert.equal(manual.status, 'running')
  assert.equal(api.getLastSessionId(), 'manual-1')

  // 2. Cancel an active streaming generation; late resolve must not overwrite cancelled status
  const id1 = await api.xbgenrawCommand({ id: 'sess-cancel' }, '将被取消')
  assert.equal(api.cancel(id1), true)
  assert.equal(api.getStatus(id1).status, 'cancelled')
  assert.equal(stoppedGenIds.length, 1)

  deferred1.resolve('迟到的输出')
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(api.getStatus(id1).status, 'cancelled')
  assert.equal(api.getStatus(id1).text, '')
  assert.equal(messages.filter((message) => message.payload?.sessionId === id1).length, 1)
  assert.equal(messages.find((message) => message.payload?.sessionId === id1)?.payload?.status, 'cancelled')

  // 3. Streaming error transitions to 'error' without unhandled rejection
  const id2 = await api.xbgenrawCommand({ id: 'sess-err' }, '将报错')
  deferred2.reject(new Error('上游模型超时'))
  await new Promise((r) => setTimeout(r, 10))
  const errStatus = api.getStatus(id2)
  assert.equal(errStatus.status, 'error')
  assert.equal(errStatus.error, '上游模型超时')
  assert.equal(messages.find((message) => message.payload?.sessionId === id2)?.payload?.status, 'error')

  // 4. cleanup cancels remaining running sessions and clears pool
  api.cleanup()
  assert.equal(api.getLastSessionId(), null)
  assert.equal(api.getStatus('manual-1'), null)
  assert.equal(api.getStatus(id1), null)
  assert.equal(api.getLastGeneration(), '')
})

test('xbgenCommand uses TavernHelper.generate and falls back to SillyTavern.getContext().generateRaw', async () => {
  const genCalls = []
  const { win } = createMockWindow({
    winProps: {
      TavernHelper: {
        async generate(config) {
          genCalls.push(config)
          return '上下文生成完成'
        },
      },
    },
  })

  installLwbStreaming(win)
  const out = await win.xiaobaixStreamingGeneration.xbgenCommand(
    { as: 'system', nonstream: true, temperature: 0.5, model: 'test-model' },
    '以旁白视角总结：{$history1}'
  )
  assert.equal(out, '上下文生成完成')
  assert.equal(genCalls.length, 1)
  assert.equal(genCalls[0].custom_api.model, 'test-model')
  assert.equal(genCalls[0].custom_api.temperature, 0.5)
  assert.equal(genCalls[0].model, undefined)
  assert.equal(genCalls[0].temperature, undefined)
  assert.equal(genCalls[0].injects[0].role, 'system')
  assert.equal(genCalls[0].injects[0].content, '以旁白视角总结：顾绒绒：请跟我来二楼靠窗的书架。')

  // Fallback to SillyTavern.getContext().generateRaw when TavernHelper is absent
  const ctxRawCalls = []
  const { win: fallbackWin } = createMockWindow({
    context: {
      async generateRaw(config) {
        ctxRawCalls.push(config)
        return 'ctx-fallback-ok'
      },
    },
  })
  installLwbStreaming(fallbackWin)
  const fallbackOut = await fallbackWin.xiaobaixStreamingGeneration.xbgenCommand(
    { position: 'history', nonstream: true },
    '插入历史位置提示'
  )
  assert.equal(fallbackOut, 'ctx-fallback-ok')
  assert.equal(ctxRawCalls.length, 1)
  const roles = ctxRawCalls[0].ordered_prompts.map((m) => m.content)
  assert.equal(roles[roles.length - 2], '插入历史位置提示')
  assert.equal(roles[roles.length - 1], '请跟我来二楼靠窗的书架。')
})

test('yields to external non-mock LittleWhiteBox plugin and registers/unregisters SlashCommandParser commands cleanly', async () => {
  // Case 1: External xiaobaixStreamingGeneration already present
  const externalApi = { getStatus: () => ({ status: 'external' }) }
  const { win: extWin } = createMockWindow({
    winProps: { xiaobaixStreamingGeneration: externalApi },
  })
  const yieldRes1 = installLwbStreaming(extWin)
  assert.equal(yieldRes1.installed, false)
  assert.equal(yieldRes1.yielded, true)
  assert.equal(extWin.xiaobaixStreamingGeneration, externalApi)

  // Case 2: External XBTasks facade already present
  const { win: extWin2 } = createMockWindow({
    winProps: { XBTasks: { list: () => [] } },
  })
  const yieldRes2 = installLwbStreaming(extWin2)
  assert.equal(yieldRes2.installed, false)
  assert.equal(yieldRes2.yielded, true)
  assert.equal(extWin2.xiaobaixStreamingGeneration, undefined)

  // Case 3: Clean install with SlashCommandParser & uninstall
  const commands = Object.create(null)
  const { win: cleanWin } = createMockWindow({
    winProps: {
      TavernHelper: {
        async generateRaw() { return 'slash-ok' },
      },
      SlashCommandParser: {
        commands,
        addCommandObject(cmd) { commands[cmd.name] = cmd },
        removeCommand(name) { delete commands[name] },
      },
    },
  })
  const installed = installLwbStreaming(cleanWin)
  assert.equal(installed.installed, true)
  assert.equal(typeof commands.xbgen?.callback, 'function')
  assert.equal(typeof commands.xbgenraw?.callback, 'function')

  const slashRes = await commands.xbgenraw.callback({ nonstream: 'true' }, 'hello')
  assert.equal(slashRes, 'slash-ok')

  installed.uninstall()
  assert.equal(cleanWin.xiaobaixStreamingGeneration, undefined)
  assert.equal(commands.xbgen, undefined)
  assert.equal(commands.xbgenraw, undefined)
})

test('expandInlinePlaceholders supports direct ctx.worldInfo string and clamps {$historyN}', async () => {
  const { win, ctx } = createMockWindow({
    context: { worldInfo: '直接注入的世界书内容' },
  })
  const expanded = await expandInlinePlaceholders('WI={$worldInfo} | H={$history1} | H0={$history0}', { win, ctx })
  assert.equal(expanded, 'WI=直接注入的世界书内容 | H=顾绒绒：请跟我来二楼靠窗的书架。 | H0=')
})
