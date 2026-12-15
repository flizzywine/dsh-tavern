import { announceHelperDocument } from './fixtures/helper-document-handshake.mjs'
import { helperHostHarness } from './fixtures/helper-host-harness.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const source = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

const copy = value => JSON.parse(JSON.stringify(value))
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const tick = () => new Promise(resolve => setImmediate(resolve))
function host() {
  const timers = new Map(), listeners = new Set(), saved = new Map()
  let id = 0, descriptor
  const window = {
    crypto: { randomUUID: () => 'token-' + ++id },
    sessionStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    setTimeout(run, delay) { timers.set(++id, { run, delay }); return id },
    clearTimeout(id) { timers.delete(id) },
    addEventListener(type, run) { if (type === 'message') listeners.add(run) },
    removeEventListener(type, run) { if (type === 'message') listeners.delete(run) },
    __ModuleLoader__: { load(value) { descriptor = value } }
  }
  vm.runInNewContext(source, { window, console: { warn() {} } })
  const client = descriptor.factory(() => ({}))
  return { window, client, timers, listeners, saved,
    runTimer() { const [key, timer] = timers.entries().next().value; timers.delete(key); return timer.run() },
    deliver(node, data, sender = node.contentWindow) { for (const run of listeners) run({ source: sender, data }) }
  }
}
const context = (revision = 1) => ({ version: 1, stateRevision: revision, lifecycleRevision: 1, messages: [{ role: 'assistant', variables: { hp: revision } }], turnMessageIds: { 1: 0 }, chatVariables: {}, scriptVariables: {} })
const view = (revision = 1) => ({ chatId: 'tavern-chat', tavernHelper: context(revision), tavernHelperScripts: [{ id: 'script', name: 'script', content: 'void 0' }] })
const mvuView = () => {
  const input = { ...view(), tavernMvuRuntime: { owner: 'official', assetUrl: '/bundle.js' } }
  input.tavernHelper.messages[0].variables = { stat_data: { hp: 10 }, schema: {} }
  return input
}

function execution(options = {}) {
  const h = host(), calls = [], runtimes = [], signalListeners = new Map(), connectionListeners = new Map()
  let handle = () => Promise.resolve({ active: true })
  const module = h.client.createTavernScriptExecutionModule({ window: h.window,
    signals: { subscribe(sessionId, kind, listener, _onError, onConnect) {
      signalListeners.set(sessionId + ':' + kind, listener)
      connectionListeners.set(sessionId + ':' + kind, onConnect)
      return () => { signalListeners.delete(sessionId + ':' + kind); connectionListeners.delete(sessionId + ':' + kind) }
    } },
    rpc(method, args, sessionId, requestOptions) {
      calls.push({ method, args: copy(args), sessionId, requestOptions })
      return Promise.resolve(handle(method, args, sessionId)).then(function (result) {
        if (method === 'completeTavernHelperEvent' && result?.completed === undefined) return { completed: true }
        return method === 'startTavernScriptWork' && (!result || result.started === undefined) ? { started: true } : result
      })
    },
    createRuntime(options) {
      const runtime = { options, syncs: [], emissions: [], disposed: 0, documentToken: 'document-1',
        sync(sessionId, view) { this.syncs.push({ sessionId, view }) },
        inspect() { return { documentToken: this.documentToken, scripts: [{ subscriptionsReady: true }] } },
        emit(...args) { this.emissions.push(args); return Promise.resolve(args[1]) },
        triggerButton: () => Promise.resolve('clicked'),
        dispose() { this.disposed++ }
      }
      runtimes.push(runtime); return runtime
    },
    ...options
  })
  return Object.assign(h, { module, calls, runtimes,
    respond(fn) { handle = fn },
    wake(sessionId = 'A') { signalListeners.get(sessionId + ':runtime-work')?.({ sessionId, kind: 'runtime-work', version: String(Date.now()) }) },
    reconnect(sessionId = 'A') { connectionListeners.get(sessionId + ':runtime-work')?.() },
    async settle() { await tick(); await tick() }
  })
}

const announcementDelays = [1500, 4000, 9000]
const announcementTimers = h => [...h.timers.entries()].filter(([, timer]) => announcementDelays.includes(timer.delay))

test('切入正在自动更新人物卡的存档，脚本等新版本再初始化', async () => {
  const h = execution()
  h.module.sync('A', { ...view(), cardUpdate: { autoReloading: true } })
  await h.settle()
  assert.equal(h.calls.length, 0)
  assert.equal(h.runtimes.length, 0)

  const updated = view(2)
  updated.tavernHelper.lifecycleRevision = 2
  h.module.sync('A', { ...updated, cardUpdate: { autoReloading: false } })
  await h.settle()
  await h.runtimes[0].options.onReady('A')
  assert.equal(h.runtimes[0].emissions[0][0], 'CHAT_CHANGED')
  assert.equal(h.runtimes[0].emissions[0][2].lifecycleRevision, 2)
  h.module.dispose()
})

function runAnnouncement(h, delay) {
  const entry = announcementTimers(h).find(([, timer]) => timer.delay === delay)
  assert.ok(entry, `no pending chat announcement timer for ${delay}ms`)
  h.timers.delete(entry[0])
  return entry[1].run()
}

test('coordination subscription performs an authoritative initial refresh when a restart signal was lost', async () => {
  const h = host()
  const states = []
  let refreshes = 0
  const coordination = h.client.createTavernCoordinationEventModule({
    connect(_sessionId, handlers) {
      return {
        close() {},
        refresh() {
          refreshes++
          handlers.message({ task: { kind: 'candidate', status: 'succeeded', busy: false, terminal: true } })
        }
      }
    }
  })

  const stop = coordination.subscribe('A', state => states.push(copy(state)))
  await tick()
  assert.equal(refreshes, 1)
  assert.equal(states.at(-1).view.task.status, 'succeeded')
  stop()
})

test('script owner acquires one lease, reuses sandbox on variable changes, initializes and releases on empty view', async () => {
  const h = execution()
  h.module.sync('A', view())
  h.module.sync('A', view(2))
  assert.equal(h.runtimes.length, 1)
  assert.equal(h.timers.size, 1)
  assert.equal(h.runtimes[0].syncs.at(-1).view.tavernHelperScripts.length, 0, 'no script execution before lease acquisition')
  await h.settle()
  assert.equal(h.module.inspect().active, true)
  assert.equal(h.runtimes[0].syncs.at(-1).view.tavernHelper.stateRevision, 2)
  await h.runtimes[0].options.onReady('A')
  assert.equal(h.runtimes[0].emissions[0][0], 'CHAT_CHANGED')
  assert.deepEqual(copy(h.runtimes[0].emissions[0][1]), ['tavern-chat'], 'MVU transition requires the Tavern chat ID, not the DSH session ID or undefined')
  assert.equal(h.runtimes[0].emissions[0][2].stateRevision, 2)
  h.module.sync('A', view(3))
  assert.equal(await h.module.triggerButton('script', 'button'), 'clicked')
  h.module.sync('A', {})
  assert.equal(h.runtimes[0].disposed, 1)
  assert.equal(h.timers.size, 0)
  assert.equal(h.calls.at(-1).method, 'releaseTavernHelperRuntime')
  assert.equal(h.calls.at(-1).requestOptions.keepalive, true, 'navigation must not abort the ownership release')
  h.module.dispose()
  assert.equal(h.calls.filter(x => x.method === 'releaseTavernHelperRuntime').length, 1)
})

test('the official MVU owner waits for the chat announcement before accepting settlement work', async t => {
  const h = execution(), ready = deferred()
  t.after(() => h.module.dispose())
  h.module.sync('A', mvuView())
  await h.settle()
  const runtime = h.runtimes[0]
  runtime.emit = () => ready.promise
  const announcement = runtime.options.onReady('A')
  runtime.options.onMvuLoadState({ phase: 'ready' })
  h.wake()
  await h.settle()
  const claims = () => h.calls.filter(row => row.method === 'claimTavernScriptWork')
  assert.ok(claims().length > 1)
  assert.ok(claims().every(row => row.args.ready === false))
  ready.resolve([])
  await announcement
  await h.settle()
  assert.equal(claims().at(-1).args.ready, true)
})

test('CHAT_CHANGED 失败后继续报告未就绪，成功重试后才申领 MVU 结算', async t => {
  const h = execution()
  t.after(() => h.module.dispose())
  h.module.sync('A', mvuView())
  await h.settle()
  const runtime = h.runtimes[0]
  runtime.emit = async () => { throw new Error('CHAT_CHANGED 失败') }
  await assert.rejects(runtime.options.onReady('A'), /CHAT_CHANGED 失败/)
  runtime.options.onMvuLoadState({ phase: 'ready' })
  await h.settle()
  const claims = () => h.calls.filter(row => row.method === 'claimTavernScriptWork')
  assert.ok(claims().every(row => row.args.ready === false))
  runtime.emit = async (...args) => { runtime.emissions.push(args); return [] }
  runAnnouncement(h, 1500)
  await h.settle()
  assert.deepEqual(runtime.emissions.map(args => [...args[1]]), [[''], ['tavern-chat']])
  assert.equal(claims().at(-1).args.ready, true)
})

test('旧沙箱迟到的 CHAT_CHANGED 回执不会让新沙箱提前就绪', async t => {
  const h = execution(), oldReply = deferred(), newReply = deferred()
  t.after(() => h.module.dispose())
  h.module.sync('A', mvuView())
  await h.settle()
  const runtime = h.runtimes[0]
  runtime.emit = () => oldReply.promise
  const oldInitialization = runtime.options.onReady('A')
  await h.settle()
  runtime.documentToken = 'document-2'
  runtime.emit = () => newReply.promise
  const newInitialization = runtime.options.onReady('A')
  oldReply.resolve([])
  await oldInitialization
  h.wake()
  await h.settle()
  const claims = () => h.calls.filter(row => row.method === 'claimTavernScriptWork')
  assert.ok(claims().every(row => row.args.ready === false))
  newReply.resolve([])
  await newInitialization
  await h.settle()
  assert.equal(claims().at(-1).args.ready, true)
})

test('初始变量尚未保存时重发 CHAT_CHANGED，让卡脚本重跑聊天级初始化且重发有界', async () => {
  const h = execution(), input = view()
  h.module.sync('A', input)
  await h.settle()
  await h.runtimes[0].options.onReady('A')
  assert.equal(h.runtimes[0].emissions.length, 1, 'readiness announces the chat once')

  h.runtimes[0].options.onMvuLoadState({ phase: 'evaluating' })
  for (const [index, delay] of [1500, 4000, 9000].entries()) {
    runAnnouncement(h, delay)
    await h.settle()
    const emitted = h.runtimes[0].emissions.slice(-2)
    assert.equal(emitted.length, 2, `retry ${index + 1} announces twice`)
    assert.deepEqual(copy(emitted[0][1]), [''], 'the forced retry first announces an identity MVU cannot adopt')
    assert.deepEqual(copy(emitted[1][1]), ['tavern-chat'], 'the forced retry then announces the Tavern chat')
    assert.equal(h.runtimes[0].emissions.length, index * 2 + 3, `retry ${index + 1} re-initializes the chat once`)
  }
  assert.equal(announcementTimers(h).length, 0, 'retries stop after the bounded schedule')
  h.module.dispose()
})

function frames(extra = {}) {
  const h = host(), calls = [], invalidations = [], posts = []
  let props = { sessionId: 'A', content: '<p>status</p>', turn: 1, partIndex: 0, eager: true, persistent: true, helperContext: context(), ...extra }
  let handler = () => Promise.resolve({ updated: true })
  const lifecycle = h.client.createTavernMessageFrameLifecycle(props, { window: h.window,
    rpc(method, args, sessionId) { calls.push({ method, args: copy(args), sessionId }); return handler(method, args, sessionId) },
    invalidate(sessionId) { invalidations.push(sessionId) }
  })
  const stop = lifecycle.start(() => {})
  function attach(document = lifecycle.snapshot().visibleDocument) {
    const node = { contentWindow: { postMessage(data) { posts.push(copy(data)) } } }
    document.ref(node)
    return { document, node, message(type, data = {}, sender = node.contentWindow) { h.deliver(node, { type, token: document.token, ...data }, sender) } }
  }
  return Object.assign(h, { lifecycle, stop, attach, calls, posts, invalidations,
    update(patch) { props = { ...props, ...patch }; lifecycle.update(props) },
    respond(fn) { handler = fn }
  })
}

test('document transport coalesces loading updates, recovers snapshots, and rejects forged or detached sources', () => {
  const h = frames(), frame = h.attach()
  h.update({ helperContext: context(2) }); h.update({ helperContext: context(3) })
  frame.message('dsh-tavern-frame-ready', {}, {})
  assert.equal(h.posts.length, 0)
  frame.message('dsh-tavern-frame-ready')
  assert.equal(h.posts[0].update.baseRevision, 1)
  assert.equal(h.posts[0].update.stateRevision, 3)
  frame.message('dsh-tavern-frame-ready')
  assert.equal(h.posts.length, 1)
  frame.message('dsh-tavern-helper-context-request')
  assert.equal(h.posts[1].update.kind, 'snapshot')
  h.update({ helperContext: context(1) })
  assert.equal(h.posts[2].update.kind, 'snapshot', 'rollback replaces mirror without changing authoritative history')
  frame.document.ref(null)
  frame.message('dsh-tavern-helper-context-request')
  assert.equal(h.posts.length, 3)
  h.stop()
})

function sandbox(options = {}) {
  const h = host(), frames = [], calls = [], mutations = [], errors = []
  let respond = () => Promise.resolve({ updated: true })
  const document = { body: { appendChild() {} }, createElement(tag) {
    if (tag === 'div') return { isConnected: true, appendChild() {}, remove() {}, style: {} }
    if (tag !== 'iframe') return { appendChild() {}, remove() {} }
    const frame = { contentWindow: { messages: [], postMessage(data) { this.messages.push(copy(data)) } }, style: {},
      addEventListener(type, run) { if (type === 'load') this.load = run }, remove() { this.removed = true }
    }
    frames.push(frame); return frame
  } }
  const runtime = h.client.createTavernHelperScriptRuntime({ window: h.window, document,
    rpc(method, args, sessionId) { calls.push({ method, args, sessionId }); return respond(method, args, sessionId) },
    onMutation(...args) { mutations.push(args) }, reportError(_source, error) { errors.push(error.message) }, resolveError() {}, ...options
  })
  function message(frame, type, data = {}) {
    const token = frame.contentWindow.messages.findLast(item => item.type === 'dsh-tavern-helper-context').token
    h.deliver(frame, { token, type, ...data })
  }
  let documents = 0
  function load(frame = frames.at(-1)) {
    frame.load()
    return announceHelperDocument(frame, event => h.deliver(frame, event.data), 'document-' + ++documents)
  }
  function ready(frame = frames.at(-1)) {
    load(frame)
    message(frame, 'dsh-tavern-helper-subscriptions', { ready: true, names: ['UPDATE'] })
    return frame
  }
  return Object.assign(h, { runtime, frames, calls, mutations, errors, load, ready, message, respond(fn) { respond = fn } })
}

for (const refreshFirst of [false, true]) test(`换开场后重建 MVU，${refreshFirst ? '先收到新视图' : '先收到旧写入拒绝'}`, async t => {
  const h = sandbox(), oldWrite = deferred()
  t.after(() => h.runtime.dispose())
  const opening = mvuView(), switched = mvuView()
  opening.tavernHelper.openingHost = { version: 'first' }
  switched.tavernHelper.openingHost = { version: 'second' }
  switched.tavernHelper.lifecycleRevision = 2
  switched.tavernHelper.messages[0].variables = {}
  h.runtime.sync('A', opening)
  const first = h.frames[0]
  h.load(first)
  h.message(first, 'dsh-tavern-helper-subscriptions', { ready: true, names: [], scripts: [
    { id: '__dsh_official_mvu__', ready: true }, { id: 'script', ready: true }
  ] })
  assert.equal(h.runtime.inspect().mvuDataReady, true)
  h.respond(method => method === 'updateTavernHelperVariables' ? oldWrite.promise : Promise.resolve({}))
  h.message(first, 'dsh-tavern-helper-call', {
    requestId: 'old-init', method: 'updateTavernHelperVariables', lifecycleRevision: 1,
    scriptId: '__dsh_official_mvu__', args: { option: { type: 'chat' }, variables: { stat_data: { hp: 10 } } }
  })
  await tick()
  assert.equal(h.calls.at(-1).args.expectedLifecycleRevision, 1)

  if (refreshFirst) h.runtime.sync('A', switched)
  oldWrite.resolve({ updated: false, stale: true, context: { chatId: opening.chatId, lifecycleRevision: 2 } })
  await tick()
  assert.equal(first.removed, true)
  assert.equal(first.contentWindow.messages.some(message => message.requestId === 'old-init'), false)
  if (!refreshFirst) {
    assert.equal(h.mutations.length, 1, 'request the committed view after rejecting the old write')
    h.runtime.sync('A', opening)
    assert.equal(h.frames.length, 1, 'a cached view must not restart the old opening')
    h.runtime.sync('A', switched)
  }
  assert.equal(h.frames.length, 2)
  const next = h.frames[1]
  h.load(next)
  const nextContext = next.contentWindow.messages.find(message => message.type === 'dsh-tavern-helper-context').context
  assert.equal(nextContext.lifecycleRevision, 2)
  assert.deepEqual(nextContext.messages[0].variables, {})
  assert.deepEqual(h.errors, [])
})

test('同一个开场中的变量写入冲突仍返回给脚本', async t => {
  const h = sandbox(), opening = mvuView()
  t.after(() => h.runtime.dispose())
  opening.tavernHelper.openingHost = { version: 'first' }
  h.runtime.sync('A', opening)
  const frame = h.frames[0]
  h.load(frame)
  h.respond(async () => ({ updated: false, stale: true, context: { chatId: opening.chatId, lifecycleRevision: 1 } }))
  h.message(frame, 'dsh-tavern-helper-call', {
    requestId: 'conflict', method: 'updateTavernHelperVariables', lifecycleRevision: 1,
    scriptId: '__dsh_official_mvu__', args: { option: { type: 'chat' }, variables: {} }
  })
  await tick()
  assert.equal(frame.contentWindow.messages.find(message => message.requestId === 'conflict').result.stale, true)
  assert.equal(h.runtime.inspect().frameCount, 1)
})

test('helper sandbox accepts nested worldbooks and legacy aliases without overwriting explicit null', () => {
  for (const nested of [undefined, null, { entries: [{ content: 'nested' }] }]) {
    const h = sandbox(), input = view()
    input.tavernHelperWorldbook = { entries: [{ content: 'legacy' }] }
    if (nested !== undefined) input.tavernHelper.worldbook = nested
    h.runtime.sync('A', input)
    h.load()
    const delivered = h.frames[0].contentWindow.messages.find(item => item.type === 'dsh-tavern-helper-context')
    assert.deepEqual(delivered.context.worldbook, nested === undefined ? input.tavernHelperWorldbook : nested)
    h.runtime.dispose()
  }
})

test('finishing a different event does not replace an active settlement draft with a refreshed save', async t => {
  const h = sandbox()
  t.after(() => h.runtime.dispose())
  h.runtime.sync('A', view())
  const frame = h.ready()
  const initialization = h.runtime.emit('UPDATE', [], null, [], 'initialization')
  const draft = { ...context(), chatId: 'tavern-chat', transaction: { eventId: 'settlement', sequence: 0 } }
  const settlement = h.runtime.emit('UPDATE', [], draft, [], 'settlement')
  const delivered = () => frame.contentWindow.messages.filter(row => row.type === 'dsh-tavern-helper-context').length
  const initial = delivered()
  h.runtime.sync('A', view(2))
  assert.equal(delivered(), initial)
  h.message(frame, 'dsh-tavern-helper-event-complete', { eventId: 'initialization', args: [] })
  await initialization
  assert.equal(delivered(), initial)
  h.message(frame, 'dsh-tavern-helper-event-complete', { eventId: 'settlement', args: [] })
  await settlement
  assert.equal(delivered(), initial + 1)
})

test('下载等待暂停初始化超时，同一沙箱可手动恢复且拒绝重复、伪造和旧窗口重试', () => {
  const states = [], h = sandbox({ onMvuLoadState: state => states.push(copy(state)) })
  const input = mvuView()
  h.runtime.sync('A', input)
  const frame = h.frames[0]; h.load(frame)
  const report = state => h.message(frame, 'dsh-tavern-mvu-load-state', { state })
  assert.equal(h.timers.size, 1)
  report({ phase: 'loading', attempt: 1 })
  assert.equal(h.timers.size, 0)
  frame.load()
  assert.equal(h.timers.size, 0, '迟到 load 事件不能恢复下载阶段的初始化超时')
  const token = frame.contentWindow.messages[0].token
  h.deliver(frame, { token, type: 'dsh-tavern-mvu-load-state', state: { phase: 'failed' } }, {})
  assert.equal(h.runtime.retryMvuLoad(), false)
  report({ phase: 'failed', error: 'HTTP 503', attempt: 3 })
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), false)
  assert.equal(h.runtime.inspect().initializationError, undefined, '可恢复下载失败保持 pending，不终止已保存结算')
  assert.equal(h.runtime.retryMvuLoad(), true)
  assert.equal(h.runtime.retryMvuLoad(), false)
  assert.equal(frame.contentWindow.messages.filter(m => m.type === 'dsh-tavern-mvu-reload').length, 1)
  assert.equal(h.frames.length, 1)
  report({ phase: 'evaluating' })
  assert.equal(h.timers.size, 1)
  report({ phase: 'failed' })
  assert.equal(h.runtime.retryMvuLoad(), false, '执行后不能退回可重试状态')
  h.message(frame, 'dsh-tavern-helper-subscriptions', { ready: true, names: [], scripts: [
    { id: '__dsh_official_mvu__', ready: true }, { id: 'script', ready: true }
  ] })
  assert.equal(h.timers.size, 0)
  assert.equal(states.at(-1).phase, 'ready')
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), true)
  h.runtime.sync('B', input)
  report({ phase: 'failed' })
  assert.equal(h.runtime.retryMvuLoad(), false)
  h.runtime.dispose()
  assert.equal(states.at(-1), null)
})

test('MVU 配套脚本各自有初始化期限，超时后可重建沙箱并继续结算', () => {
  const states = [], h = sandbox({ companionTimeoutMs: 1234, onMvuLoadState: state => states.push(copy(state)) })
  const input = mvuView()
  input.tavernHelperScripts.push({ id: 'slow', name: '慢脚本', content: 'void 0' })
  h.runtime.sync('A', input)
  const first = h.frames[0]
  h.load(first)
  const report = (frame, ...statuses) => h.message(frame, 'dsh-tavern-helper-subscriptions', {
    ready: statuses.length === 3, names: [], scripts: statuses.map(id => ({ id, ready: true }))
  })
  report(first, '__dsh_official_mvu__')
  const initialDeadline = [...h.timers.keys()][0]
  report(first, '__dsh_official_mvu__')
  assert.deepEqual([...h.timers.keys()], [initialDeadline])
  report(first, '__dsh_official_mvu__', 'script')
  assert.equal(h.timers.has(initialDeadline), false)
  assert.deepEqual([...h.timers.values()].map(timer => timer.delay), [1234])
  h.runTimer()
  assert.equal(first.removed, true)
  assert.equal(h.runtime.inspect().frameCount, 0)
  assert.equal(states.at(-1).phase, 'companion-timeout')
  assert.match(states.at(-1).error, /「慢脚本」/)
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), false)
  assert.equal(h.runtime.inspect().initializationError, undefined, '保留暂停等待的结算任务')
  h.runtime.sync('A', input)
  assert.equal(h.frames.length, 1, '普通视图刷新不会自动重跑配套脚本')
  assert.equal(h.runtime.retryMvuLoad(), true)
  assert.equal(h.runtime.retryMvuLoad(), false)
  const next = h.frames[1]
  h.load(next)
  report(next, '__dsh_official_mvu__', 'script', 'slow')
  assert.equal(states.at(-1).phase, 'ready')
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), true)
  assert.equal(h.timers.size, 0)
  h.runtime.dispose()
})

test('神豪终端启动完成前暂停 MVU，加载失败后可重试', () => {
  const states = [], h = sandbox({ onMvuLoadState: state => states.push(copy(state)) })
  const input = mvuView()
  input.tavernHelperScripts.push({ id: 'terminal', name: '神豪终端', content: [
    '// CJ_SHENGHAO_STABLE_LOADER',
    ';(async()=>{',
    'const config={projectId:"cj-shenghao-terminal-v2",mark:"CJ_SHENGHAO_TERMINAL_CORE"};',
    'const loaded=await startTerminal(config),k=false;',
    '!loaded&&!k&&F("error","下载失败")',
    '})().catch(e=>{console.log("[神豪终端 加载器] "+e.message);try{toastr.error("终端加载器未能启动，请检查配置与网络。","神豪终端");}catch{}});'
  ].join('\n') })
  h.runtime.sync('A', input)
  const first = h.frames[0]
  assert.match(first.srcdoc, /;await \(async\(\)=>\{/)
  assert.match(first.srcdoc, /if\(!loaded&&!k\)throw Error/)
  h.load(first)
  const coreReady = ['__dsh_official_mvu__', 'script'].map(id => ({ id, ready: true }))
  function report(frame, terminal = null) {
    h.message(frame, 'dsh-tavern-helper-subscriptions', {
      ready: Boolean(terminal), scripts: terminal ? [...coreReady, { id: 'terminal', ...terminal }] : coreReady
    })
  }
  report(first)
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), false)
  h.message(first, 'dsh-tavern-helper-script-runtime', { scriptId: 'terminal', message: '下载失败' })
  report(first, { failed: true })
  assert.equal(states.at(-1).phase, 'companion-failed')
  assert.match(states.at(-1).error, /神豪终端.*下载失败/)
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), false)
  assert.equal(h.runtime.inspect().initializationError, undefined)
  assert.equal(h.runtime.retryMvuLoad(), true)
  const next = h.frames[1]
  h.load(next)
  report(next, { ready: true })
  assert.equal(states.at(-1).phase, 'ready')
  assert.equal(h.client.tavernScriptRuntimeReady(h.runtime.inspect()), true)
  h.runtime.dispose()
})

for (const fail of [false, true]) test(`事件收尾等待已接收的排队写入，保存${fail ? '失败不能报成功' : '成功不误判迟到'}`, async () => {
  const h = sandbox(), blocked = deferred()
  h.runtime.sync('A', view())
  const frame = h.ready()
  h.respond((method) => method === 'getTavernHelperWorldbook' ? blocked.promise : fail ? Promise.reject(new Error('保存失败')) : Promise.resolve({ updated: true }))
  h.message(frame, 'dsh-tavern-helper-call', { requestId: 'read', method: 'getTavernHelperWorldbook', args: {} })
  await tick()
  const event = h.runtime.emit('UPDATE', [1], context(), [], 'queued-event')
  let result
  const done = event.then(() => { result = 'success' }, error => { result = error.message })
  h.message(frame, 'dsh-tavern-helper-call', { eventId: 'queued-event', scriptId: 'script', requestId: 'write', method: 'updateTavernHelperPrompts', args: { operation: { kind: 'remove', ids: ['phone'] } } })
  h.message(frame, 'dsh-tavern-helper-event-complete', { eventId: 'queued-event', args: [1] })
  await tick()
  assert.equal(result, undefined, '宿主不能在已接收写入还排队时宣布事件完成')
  h.message(frame, 'dsh-tavern-helper-call', { eventId: 'queued-event', requestId: 'late', method: 'updateTavernHelperPrompts', args: {} })
  assert.match(frame.contentWindow.messages.find(x => x.requestId === 'late').error, /迟到写入/)
  blocked.resolve({})
  await done
  assert.equal(h.calls.filter(x => x.method === 'updateTavernHelperPrompts').length, 1)
  assert.equal(result, fail ? '保存失败' : 'success')
  h.runtime.dispose()
})

for (const accepted of [false, true]) test(`完成回执丢失后${accepted ? '查询已完成' : '重发原回执'}，不重跑或改报失败`, async t => {
  const h = execution()
  t.after(() => h.module.dispose())
  let claims = 0, receipts = 0
  h.respond(method => {
    if (method === 'claimTavernScriptWork') return { active: true, ...(claims++ === 0 ? { event: { id: 'work', name: 'MESSAGE_RECEIVED', args: [1] }, leaseToken: 'lease' } : {}) }
    if (method === 'completeTavernHelperEvent') return ++receipts === 1 ? new Promise(() => {}) : { completed: true }
    if (method === 'getTavernScriptWorkState') return { phase: accepted ? 'completed' : 'executing' }
    return { started: true }
  })
  h.module.sync('A', view()); await h.settle()
  assert.equal(h.runtimes[0].emissions.length, 1)
  for (let i = 0; i < 4 && h.timers.size; i++) { h.runTimer(); await h.settle() }
  h.wake(); await h.settle()
  assert.ok(claims >= 2)
  assert.equal(receipts, accepted ? 1 : 2)
  assert.equal(h.runtimes[0].emissions.length, 1)
  assert.ok(h.calls.filter(x => x.method === 'completeTavernHelperEvent').every(x => !x.args.error))
})

for (const completes of [false, true]) test(`写入拒绝的错误码到达脚本并保留至事件${completes ? '失败回执' : '超时'}`, async () => {
  let now = 0
  const h = sandbox({ now: () => now, eventTimeoutMs: 10 })
  h.runtime.sync('A', view())
  const frame = h.ready(), diagnostics = []
  h.respond(() => Promise.reject(Object.assign(new Error('脚本写入不属于当前 MVU 结算事件'), { code: 'MVU_SETTLEMENT_EVENT_MISMATCH' })))
  const event = h.runtime.emit('UPDATE', [1], context(), diagnostics, 'rejected-event')
  let failure
  const done = event.catch(error => { failure = error })
  h.message(frame, 'dsh-tavern-helper-call', { eventId: 'rejected-event', scriptId: 'script', requestId: 'write', method: 'updateTavernHelperVariables', args: {} })
  await tick()
  const reply = frame.contentWindow.messages.find(x => x.requestId === 'write')
  if (completes) h.message(frame, 'dsh-tavern-helper-event-complete', { eventId: 'rejected-event', scriptId: 'script', error: reply.error, errorCode: reply.errorCode })
  else {
    // 看门狗按时运行，沙箱一直不回应才算失联。
    for (let step = 0; step < 10 && !failure; step++) {
      now += 3
      for (const [key, timer] of [...h.timers]) if (timer.delay < 10) { h.timers.delete(key); timer.run() }
      await tick()
    }
  }
  await done
  h.runtime.dispose()
  assert.equal(reply.errorCode, 'MVU_SETTLEMENT_EVENT_MISMATCH')
  assert.match(failure.message, /不属于当前 MVU 结算事件/)
  assert.equal(completes ? failure.code : failure.cause?.code, 'MVU_SETTLEMENT_EVENT_MISMATCH')
  if (!completes) assert.equal(diagnostics.at(-1).causeCode, 'MVU_SETTLEMENT_EVENT_MISMATCH')
})

test('真实父页和 Helper 沙箱互联：首个事件及完成回执都丢失时仍只执行一次', async () => {
  let now = 0, droppedEvent = false, droppedReceipt = false, executions = 0
  const h = sandbox({ now: () => now, eventTimeoutMs: 30 })
  h.runtime.sync('A', view())
  const frame = h.ready()
  const helper = helperHostHarness(context(), { onCall(message) {
    if (message.type === 'dsh-tavern-helper-event-complete' && !droppedReceipt) { droppedReceipt = true; return }
    queueMicrotask(() => h.message(frame, message.type, { ...message, token: frame.contentWindow.messages[0].token }))
  } })
  helper.window.eventOn('UPDATE', () => { executions++ })
  frame.contentWindow.postMessage = message => {
    frame.contentWindow.messages.push(copy(message))
    if (message.type === 'dsh-tavern-helper-event' && !droppedEvent) { droppedEvent = true; return }
    queueMicrotask(() => helper.receive({ ...message, token: 'host-test' }))
  }
  const pending = h.runtime.emit('UPDATE', [1], context(), [], 'wire-fault')
  await tick()
  for (let i = 0; i < 3 && h.timers.size; i++) { now += 10; h.runTimer(); await tick() }
  assert.deepEqual(copy(await pending), [1])
  assert.equal(droppedEvent, true)
  assert.equal(droppedReceipt, true)
  assert.equal(executions, 1)
  assert.equal(h.errors.length, 0)
  h.runtime.dispose()
})

test('隐藏标签页上报 pageVisible=false 且未获权时不触发高频退避重试，切回可见时立即重领', async () => {
  let visibilityState = 'hidden'
  const visibilityListeners = new Set()
  const h = execution()
  h.window.document = {
    get visibilityState() { return visibilityState },
    addEventListener(type, fn) { if (type === 'visibilitychange') visibilityListeners.add(fn) },
    removeEventListener(type, fn) { if (type === 'visibilitychange') visibilityListeners.delete(fn) }
  }
  h.respond((method, args) => method === 'claimTavernScriptWork' ? { active: args.pageActive === true, ready: false, event: null } : {})

  h.module.sync('A', view())
  await h.settle()
  const firstClaim = h.calls.find(c => c.method === 'claimTavernScriptWork')
  assert.equal(firstClaim.args.pageActive, false)
  assert.equal(firstClaim.args.pageVisible, false)
  const retryTimersWhileHidden = [...h.timers.values()].filter(timer => timer.delay <= 2000)
  assert.equal(retryTimersWhileHidden.length, 0, '隐藏标签页不应启动 250ms..2000ms 高频重试')

  visibilityState = 'visible'
  for (const fn of visibilityListeners) fn()
  await h.settle()
  const claims = h.calls.filter(c => c.method === 'claimTavernScriptWork')
  assert.equal(claims.length, 2)
  assert.equal(claims[1].args.pageActive, true)
  assert.equal(claims[1].args.pageVisible, true)
  assert.equal(h.module.inspect().active, true)
  h.module.dispose()
})

test('移动端可见页由服务端托管时不启动 2 秒高频退避轮询', async () => {
  const h = host()
  const calls = []
  h.window.navigator = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148' }
  h.window.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
  const mobileExec = h.client.createTavernScriptExecutionModule({
    window: h.window,
    rpc: (method, args, sessionId) => {
      calls.push({ method, args, sessionId })
      if (method === 'claimTavernScriptWork') return Promise.resolve({ active: false, ready: false, event: null, serverManaged: true })
      return Promise.resolve({})
    },
    signals: { subscribe: () => () => {} },
    invalidate() {},
    startHeartbeat: null,
    createRuntime: () => ({
      sync() {},
      inspect: () => ({ scripts: [] }),
      deliver: () => Promise.resolve(),
      dispose() {}
    })
  })
  mobileExec.sync('M', view())
  for (let i = 0; i < 6; i++) await tick()
  const claim = calls.find(c => c.method === 'claimTavernScriptWork')
  assert.equal(claim.args.pageActive, false)
  assert.equal(claim.args.pageVisible, true)
  const retryTimers = [...h.timers.values()].filter(timer => timer.delay <= 2000)
  assert.equal(retryTimers.length, 0, '移动端 viewer 模式不应触发 250ms..2000ms 高频重试')
  mobileExec.dispose()
})
