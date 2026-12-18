import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

import { createTavernScriptDispatch } from '../tavern-plugin/lib/domain/tavern-script-dispatch.js'

const source = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
function store(value) {
  const listeners = new Set()
  return { getSnapshot: () => value, listeners,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const fn of listeners) fn() } }
}
const view = revision => ({ chatId: 'chat-a', tavernHelperScripts: [{ id: 'companion', content: 'void 0' }], tavernHelper: { stateRevision: revision } })
function harness({ holdReleases = false, dropSignals = false, claimTimeoutMs, receiptBarrier, onEmit, retentionMs = 0, snapshotShape } = {}) {
  const timers = new Map(), events = new Map(), runtimes = [], calls = []
  const heartbeats = new Map()
  let sequence = 0, descriptor, clock = 0
  let allowRelease
  const releaseBarrier = holdReleases ? new Promise(resolve => { allowRelease = resolve }) : Promise.resolve()
  const window = { crypto: { randomUUID: () => 'lease-' + ++sequence },
    setTimeout(fn, delay = 0) {
      const id = ++sequence; timers.set(id, { fn, at: clock + delay });
      if (delay === 0) queueMicrotask(() => { if (timers.delete(id)) fn() });
      return id
    }, clearTimeout(id) { timers.delete(id) },
    setInterval(fn, delay) { heartbeats.set(++sequence, { fn, delay }); return sequence }, clearInterval(id) { heartbeats.delete(id) },
    addEventListener(type, fn) { events.set(type, fn) }, removeEventListener(type) { events.delete(type) },
    __ModuleLoader__: { load(d) { descriptor = d } } }
  vm.runInNewContext(source, { window, console, AbortController })
  const react = { createElement: (type, props) => ({ type, props }),
    useSyncExternalStore: (subscribe, snapshot) => { uiStops.push(subscribe(() => {})); return snapshot() } }
  const uiStops = []
  const client = descriptor.factory(name => name === 'react' ? react : {})
  const list = store(snapshotShape === 'flat'
    ? { phase: 'ready', ids: ['A'], byId: { A: { id: 'A', retainedBy: { mainView: 1 } } }, projectionsBySession: {} }
    : { current: 'A' }), transition = store(false), views = new Map(), subscriptions = []
  const parents = { child: 'A', nested: 'child', otherChild: 'B' }
  const sessions = { list, subagentAddress: id => parents[id] ? { parentSessionId: parents[id], childSessionId: id } : undefined }
  const liveView = {
    subscribe(id, fn) { const sub = { id, fn, active: true }; subscriptions.push(sub); fn({ phase: 'ready', view: views.get(id) || view(1) }); return () => { sub.active = false } },
    invalidate(id) { queueMicrotask(() => liveView.update(id, views.get(id) || view(1))) },
    update(id, value) { views.set(id, value); for (const sub of subscriptions) if (sub.active && sub.id === id) sub.fn({ phase: 'ready', view: value }) }
  }
  const runtimeWorkListeners = new Map()
  const gate = createTavernScriptDispatch({ claimTimeoutMs, publishSignal(sessionId, signal) { if (!dropSignals && signal.kind === 'runtime-work') runtimeWorkListeners.get(sessionId)?.(signal) } })
  const options = { window, sessions, liveView, transition, retentionMs, now: () => clock,
    signals: { subscribe(sessionId, kind, listener) { if (kind === 'runtime-work') runtimeWorkListeners.set(sessionId, listener); return () => { if (runtimeWorkListeners.get(sessionId) === listener) runtimeWorkListeners.delete(sessionId) } } },
    createExecution: settings => client.createTavernScriptExecutionModule({ ...settings, window,
      rpc: async (method, args, id) => {
        calls.push({ method, args, id })
        if (method === 'claimTavernScriptWork') return gate.claimWithContext(id, args.runtimeId, args.ready, args.initializationError, args.contextBaseline)
        if (method === 'startTavernScriptWork') return gate.start(id, args.eventId, args.leaseToken, args.runtimeId)
        if (method === 'heartbeatTavernScriptRuntime') return { active: gate.touch(id, args.runtimeId, args.ready) }
        if (method === 'releaseTavernHelperRuntime') {
          if (holdReleases) await releaseBarrier
          return gate.dispose(id, args.runtimeId)
        }
        if (method === 'completeTavernHelperEvent') {
          const completed = gate.complete(id, args.eventId, args.args, args.runtimeId, args.leaseToken, args.error)
          if (receiptBarrier) await receiptBarrier
          return { completed }
        }
        return {}
      }, createRuntime(settings) {
        const runtime = { disposed: 0, syncs: [], emissions: [], emissionDetails: [], foreground:settings.foreground,
          setForeground(value) { this.foreground=value },
          sync(id, next) { this.syncs.push({ id, view: next }) },
          inspect: () => ({ scripts: [{ subscriptionsReady: true }] }),
          async emit(name, args, _context, _diagnostics, _eventId, chatActivation) {
            this.emissions.push(name)
            this.emissionDetails.push({ name, args, chatActivation })
            await onEmit?.(name, chatActivation)
            return args
          },
          retryMvuLoad() { return true }, dispose() { this.disposed++ }, settings }
        runtimes.push(runtime); return runtime
      } }) }
  return { client, options, list, transition, liveView, subscriptions, gate, runtimes, calls, events, uiStops, heartbeats, views,
    heartbeat() { for (const { fn } of heartbeats.values()) fn() },
    allowReleases() { allowRelease?.() },
    async advance(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.fn() }; await new Promise(resolve => setImmediate(resolve)) },
    async poll() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)) } }
}

test('永久删除当前对话后释放执行器，过期的主会话快照无法重开', async t => {
  const h = harness()
  const retention = h.client.createTavernSessionRetention({ window: h.options.window })
  const owner = h.client.createTavernScriptSessionOwner({ ...h.options, retention })
  t.after(() => owner.dispose())
  owner.start()
  await h.poll()
  assert.equal(owner.getSnapshot().sessionId, 'A')
  retention.discard('A')
  assert.equal(h.runtimes[0].disposed, 1)
  assert.equal(owner.getSnapshot().sessionId, '')
  h.list.set({ current: 'A' })
  await h.poll()
  assert.equal(h.runtimes.length, 1)
  h.list.set({ current: 'B' })
  await h.poll()
  assert.equal(owner.getSnapshot().sessionId, 'B')
  assert.equal(h.runtimes.length, 2)
})

test('丢失全部工作通知时，存活页面通过心跳领取同一任务，执行一次且不需要刷新', async t => {
  const h = harness({ dropSignals: true, claimTimeoutMs: 100 })
  const owner = h.client.createTavernScriptSessionOwner(h.options)
  t.after(() => owner.dispose())
  owner.start(); await h.poll()
  const pending = h.gate.dispatch('A', 'MESSAGE_RECEIVED', [1])
  await h.poll()
  assert.equal(h.runtimes[0].emissions.length, 0, 'notification was deliberately lost')
  h.heartbeat()
  await h.poll()
  assert.equal((await pending).handled, true, 'a live heartbeat must recover queued work before it expires')
  h.heartbeat(); h.heartbeat(); await h.poll()
  assert.deepEqual(h.runtimes[0].emissions, ['MESSAGE_RECEIVED'])
  assert.equal(h.runtimes.length, 1)
  owner.dispose()
  assert.equal(h.heartbeats.size, 0)
})

test('冷启动即为隐藏状态的标签页延迟订阅与首拉 getSession，首次切回可见后立即加载', async t => {
  const h = harness()
  let visibilityState = 'hidden'
  const visibilityListeners = new Set()
  const doc = {
    get visibilityState() { return visibilityState },
    addEventListener(type, fn) { if (type === 'visibilitychange') visibilityListeners.add(fn) },
    removeEventListener(type, fn) { if (type === 'visibilitychange') visibilityListeners.delete(fn) }
  }
  h.options.window.document = doc
  let loadCount = 0
  const liveView = h.client.createLiveTavernViewModule({
    deferUntilVisible: true,
    document: doc,
    load: async () => { loadCount++; return { view: { chatId: 'chat-a', tavernHelper: { messages: [] }, tavernHelperScripts: [{ id: 's', content: '' }] } } }
  })
  const unsubDirect = liveView.subscribe('A', () => {})
  t.after(() => unsubDirect())
  const owner = h.client.createTavernScriptSessionOwner({ ...h.options, liveView })
  t.after(() => owner.dispose())

  owner.start()
  liveView.invalidate('A')
  await h.poll()
  assert.equal(loadCount, 0, '初始隐藏标签页不应发起 getSession')
  assert.equal(h.runtimes.length, 0, '初始隐藏标签页不应启动脚本执行器')

  visibilityState = 'visible'
  for (const fn of [...visibilityListeners]) fn()
  await h.poll()
  assert.equal(loadCount, 1, '首次切回可见后应立即加载视图')
  assert.equal(h.runtimes.length, 1, '首次切回可见后应启动脚本执行器')
})

test('切回仍在保留期内的会话时重新宣布 CHAT_CHANGED，且同会话重复选择不重复宣布', async t => {
  const h = harness({ retentionMs: 100000 })
  const owner = h.client.createTavernScriptSessionOwner(h.options)
  t.after(() => owner.dispose())

  owner.start()
  await h.poll()
  await h.poll()
  assert.equal(h.runtimes.length, 1)
  h.runtimes[0].settings.onReady('A')
  await h.poll()
  await h.poll()
  assert.deepEqual(h.runtimes[0].emissions, ['CHAT_CHANGED'])

  h.list.set({ current: 'B' })
  await h.poll()
  await h.poll()
  assert.equal(h.runtimes.length, 2)
  h.runtimes[1].settings.onReady('B')
  await h.poll()
  await h.poll()
  assert.deepEqual(h.runtimes[1].emissions, ['CHAT_CHANGED'])

  h.list.set({ current: 'A' })
  await h.poll()
  await h.poll()
  assert.equal(h.runtimes.length, 2, '保留期内的执行器应被复用，而不是重建')
  assert.deepEqual(h.runtimes[0].emissions, ['CHAT_CHANGED', 'CHAT_CHANGED'])
  assert.deepEqual(h.runtimes[1].emissions, ['CHAT_CHANGED'])
  assert.deepEqual(Array.from(h.runtimes[0].emissionDetails.at(-1).args), ["chat-a"])
  assert.equal(h.runtimes[0].emissionDetails.at(-1).chatActivation, 1)

  const before = h.runtimes[0].emissions.length
  h.list.set({ current: 'A' })
  await h.poll()
  await h.poll()
  assert.equal(h.runtimes[0].emissions.length, before, '同会话重复选择不应重复宣布')
})

test("retained session queues one activation behind work and retries with the same identity", async t => {
  let release
  const barrier = new Promise(resolve => { release = resolve })
  let fail = true
  const h = harness({ retentionMs: 100000, async onEmit(name, activation) {
    if (name === "MESSAGE_RECEIVED") await barrier
    if (activation && fail) { fail = false; throw new Error("activation fixture failure") }
  } })
  const owner = h.client.createTavernScriptSessionOwner(h.options)
  t.after(() => owner.dispose())
  owner.start()
  await h.poll()
  await h.runtimes[0].settings.onReady("A")
  const pending = h.gate.dispatch("A", "MESSAGE_RECEIVED", [1])
  await h.poll()
  assert.equal(h.runtimes[0].emissions.at(-1), "MESSAGE_RECEIVED")
  h.list.set({ current: "B" })
  await h.poll()
  h.list.set({ current: "A" })
  await h.poll()
  assert.equal(h.runtimes[0].emissions.filter(name => name === "CHAT_CHANGED").length, 1)
  release()
  await pending
  await h.poll()
  await h.advance(1000)
  await h.poll()
  await h.advance(1500)
  await h.poll()
  await h.advance(1500)
  const attempts = h.runtimes[0].emissionDetails.filter(event => event.chatActivation)
  assert.deepEqual(attempts.map(event => event.chatActivation), [1, 1])
  assert.deepEqual(attempts.map(event => Array.from(event.args)), [["chat-a"], ["chat-a"]])
  await h.advance(10000)
  assert.equal(h.runtimes[0].emissionDetails.filter(event => event.chatActivation).length, 2)
})
