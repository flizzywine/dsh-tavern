import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import { helperClient } from './fixtures/helper-host-harness.mjs'
import { initializationFixture } from './fixtures/conversation-initialization.mjs'
import { createTavernScriptDispatch } from '../tavern-plugin/lib/domain/tavern-script-dispatch.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { installLwbTasksRuntime } from '../tavern-plugin/src/client/st-compat/lwb-tasks-runtime.js'

const EVENTS = Object.freeze({
  MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHAT_CHANGED: 'CHAT_CHANGED',
  CHAT_CREATED: 'CHAT_CREATED',
})

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

async function waitFor(predicate, label, timeout = 2500) {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + label)
    await sleep(5)
  }
}

function asyncEventSource() {
  const listeners = new Map()
  return {
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(listener)
      return { stop: () => listeners.get(name)?.delete(listener) }
    },
    off(name, listener) { listeners.get(name)?.delete(listener) },
    removeListener(name, listener) { listeners.get(name)?.delete(listener) },
    async emit(name, ...args) {
      for (const listener of [...(listeners.get(name) || [])]) await listener(...args)
    },
    counts() { return Object.fromEntries([...listeners].map(([name, set]) => [name, set.size])) },
  }
}

function taskSet(counterKey) {
  return ['initialization', 'chat_created', 'chat_changed', 'after_ai'].map(timing => ({
    id: 'lifecycle-' + timing,
    name: 'Lifecycle-' + timing,
    triggerTiming: timing,
    interval: 1,
    commands: `<<taskjs>>globalThis[${JSON.stringify(counterKey)}][${JSON.stringify(timing)}] += 1;<</taskjs>>`,
  }))
}

function taskEnvironment(chatId, tasks, counterKey) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  const window = dom.window
  const eventSource = asyncEventSource()
  const ctx = {
    chatId,
    characterId: 0,
    this_chid: 0,
    characters: [{ name: 'Ruby', data: { extensions: { 'xiaobaix-tasks': { tasks } } } }],
    eventSource,
    eventTypes: EVENTS,
    substituteParams: value => String(value ?? ''),
    saveSettingsDebounced() {},
    writeExtensionField() { return Promise.resolve() },
  }
  window.SillyTavern = { getContext: () => ctx }
  const runtime = installLwbTasksRuntime(window, { eventSource, runInitOnInstall: false })
  return {
    window, eventSource, runtime, ctx,
    dispose() {
      runtime.dispose()
      window.close()
    },
  }
}

function executionHarness(host, sessionId, view, tasks, counterKey, events, options = {}) {
  let runtimeSettings = null
  let timer = 0
  const timers = new Set()
  const window = {
    crypto: { randomUUID: () => 'runtime-' + (++timer) },
    navigator: { userAgent: 'node-test' },
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    setTimeout(fn, delay) { const id = setTimeout(fn, delay); timers.add(id); return id },
    clearTimeout(id) { timers.delete(id); clearTimeout(id) },
    setInterval(fn, delay) { const id = setInterval(fn, delay); timers.add(id); return id },
    clearInterval(id) { timers.delete(id); clearInterval(id) },
    addEventListener() {}, removeEventListener() {},
  }
  const call = async (method, args = {}, id = sessionId) => {
    if (method === 'claimTavernScriptWork') return host.claimWork(id, args.runtimeId, args.ready, args.initializationError, args.contextBaseline)
    if (method === 'startTavernScriptWork') return host.startWork(id, args.eventId, args.leaseToken, args.runtimeId)
    if (method === 'getTavernScriptWorkState') return host.workState(id, args.eventId, args.leaseToken, args.runtimeId, args.keepAlive)
    if (method === 'completeTavernHelperEvent') {
      return { completed: host.completeEvent(id, args.eventId, args.args, args.runtimeId, args.leaseToken, args.error, args.diagnostics) }
    }
    if (method === 'heartbeatTavernScriptRuntime') return host.heartbeatRuntime(id, args.runtimeId, args.ready, args.initializationError)
    if (method === 'releaseTavernHelperRuntime') return { released: host.releaseRuntime(id, args.runtimeId) }
    return {}
  }
  const execution = helperClient.createTavernScriptExecutionModule({
    window,
    rpc: call,
    createRuntime(settings) {
      runtimeSettings = settings
      let disposed = false
      let failedChatChanged = false
      return {
        disposed: false,
        sync() {},
        inspect() {
          return {
            documentToken: 'document-1',
            scripts: [{ id: '__dsh_lwb_tasks_host__', subscriptionsReady: true }],
            mvuLoadState: null,
            initializationError: '',
            contextBaseline: { workContextVersion: 1, full: true },
          }
        },
        async emit(name, args) {
          events.push(name)
          if (options.failFirstChatChanged && name === 'CHAT_CHANGED' && !failedChatChanged) {
            failedChatChanged = true
            throw new Error('first CHAT_CHANGED failed')
          }
          await settings.window.__taskEventSource.emit(name, ...(Array.isArray(args) ? args : []))
          return args
        },
        setForeground() {},
        retryMvuLoad() { return false },
        dispose() { disposed = true; this.disposed = true; settings.window.__taskEventsDisposed = true },
      }
    },
  })
  return {
    execution,
    window,
    get runtime() { return runtimeSettings },
    async dispose() {
      execution.dispose()
      for (const id of timers) { clearTimeout(id); clearInterval(id) }
    },
  }
}

function hostAdapter(dispatch, chatForSession) {
  return createTavernScriptHostAdapter({
    hasScripts: async () => true,
    resolveChat: async sessionId => chatForSession(sessionId),
    writeChat: async chat => chat,
    readChat: async sessionId => chatForSession(sessionId),
    readCard: async () => ({ name: 'Ruby' }),
    readLibraryCard: async () => ({ name: 'Ruby' }),
    worldBooks: { bound: async () => null },
    scriptDispatch: dispatch,
  })
}

test('only a newly published play chat registers the host creation signal', async t => {
  const dispatch = createTavernScriptDispatch({ claimTimeoutMs: 1500, executionTimeoutMs: 1500 })
  const chats = new Map()
  const adapter = hostAdapter(dispatch, sessionId => chats.get(sessionId) || { id: 'unused', mode: 'story', messages: [] })
  const created = []
  const fixture = initializationFixture({
    onChatCreated(info) {
      created.push(info)
      chats.set(info.sessionId, { id: info.chatId, mode: 'story', messages: [], cardPath: fixture.card.path })
      adapter.registerChatCreated(info.sessionId, info.chatId)
    },
  })
  t.after(async () => {
    for (const info of created) {
      await dispatch.dispose(info.sessionId)
    }
  })

  const first = await fixture.make().start(fixture.input)
  assert.equal(created.length, 1)
  assert.deepEqual(created[0], { sessionId: fixture.input.sessionId, chatId: first.id })
  assert.equal(adapter.chatCreatedState(fixture.input.sessionId).chatId, first.id)

  await fixture.make().start(fixture.input)
  assert.equal(created.length, 1, 'opening the existing chat must not create a new signal')

  await fixture.make().prepareImport({ ...fixture.input, sessionId: 'imported' })
  assert.equal(created.length, 1, 'import draft must not create a playable-chat signal')

  await fixture.make().start({ ...fixture.input, sessionId: 'workbench', mode: 'card', cardPath: '' })
  assert.equal(created.length, 1, 'character workbench is not a playable-chat creation')

  const second = await fixture.make().start({ ...fixture.input, sessionId: 'second-session' })
  assert.equal(created.length, 2)
  assert.equal(created[1].chatId, second.id)
})

test("published chat retains its creation signal when the first projection throws", async t => {
  const dispatch = createTavernScriptDispatch()
  let fixture
  const adapter = hostAdapter(dispatch, sessionId => fixture.registry.resolve(sessionId))
  fixture = initializationFixture({ onChatCreated: info => adapter.registerChatCreated(info.sessionId, info.chatId) })
  t.after(() => dispatch.dispose(fixture.input.sessionId))
  fixture.state.failures.present = () => { throw new Error("first projection failed") }
  await assert.rejects(fixture.make().start(fixture.input), /first projection failed/)
  const existing = await fixture.registry.resolve(fixture.input.sessionId)
  assert.equal(adapter.chatCreatedState(fixture.input.sessionId).chatId, existing.id)
  delete fixture.state.failures.present
  const reopened = await fixture.make().start(fixture.input)
  assert.equal(reopened.id, existing.id)
  assert.equal(adapter.chatCreatedState(fixture.input.sessionId).chatId, existing.id)
})

test('host-created CHAT_CREATED survives projection failure and runs after CHAT_CHANGED once', async t => {
  const counterKey = '__stCompatChatCreationCounts'
  const counts = { initialization: 0, chat_created: 0, chat_changed: 0, after_ai: 0 }
  globalThis[counterKey] = counts
  t.after(() => { delete globalThis[counterKey] })

  const dispatch = createTavernScriptDispatch({ claimTimeoutMs: 5000, executionTimeoutMs: 5000 })
  const chats = new Map()
  const created = []
  const adapter = hostAdapter(dispatch, sessionId => chats.get(sessionId))
  const fixture = initializationFixture({
    onChatCreated(info) {
      created.push(info)
      chats.set(info.sessionId, { id: info.chatId, mode: 'story', messages: [], cardPath: fixture.card.path })
      adapter.registerChatCreated(info.sessionId, info.chatId)
    },
  })
  t.after(async () => { await dispatch.dispose(fixture.input.sessionId) })

  fixture.state.failures.present = () => { throw new Error("first projection failed") }
  await assert.rejects(fixture.make().start(fixture.input), /first projection failed/)
  delete fixture.state.failures.present
  const started = await fixture.make().start(fixture.input)
  const tasks = taskSet(counterKey)
  const view = {
    chatId: started.id,
    tavernHelper: { chatId: started.id, xiaobaixTasks: { tasks }, messages: [], stateRevision: 1 },
    tavernHelperScripts: [],
    tavernMvuRuntime: null,
    tavernRuntimePolicy: { stCompat: true },
  }

  let env = taskEnvironment(started.id, tasks, counterKey)
  const events = []
  const first = executionHarness(adapter, fixture.input.sessionId, view, tasks, counterKey, events)
  t.after(() => { first.execution.dispose(); env.dispose() })
  first.window.__taskEventSource = env.eventSource
  first.execution.sync(fixture.input.sessionId, view)

  await waitFor(() => adapter.chatCreatedState(fixture.input.sessionId)?.state === 'offered', 'creation event offered')
  assert.equal(counts.chat_changed, 0)
  assert.equal(counts.chat_created, 0)
  assert.equal(counts.initialization, 0)

  await first.runtime.onReady(fixture.input.sessionId)
  await waitFor(() => counts.chat_created === 1 && counts.initialization === 1, 'creation tasks after CHAT_CHANGED')
  await waitFor(() => adapter.chatCreatedState(fixture.input.sessionId)?.state === 'completed', 'creation receipt')
  assert.deepEqual(events.slice(0, 2), ['CHAT_CHANGED', 'CHAT_CREATED'])
  assert.deepEqual(counts, { initialization: 1, chat_created: 1, chat_changed: 1, after_ai: 0 })

  // A duplicate ready signal for the same sandbox must not replay either event.
  await first.runtime.onReady(fixture.input.sessionId)
  await sleep(30)
  assert.deepEqual(counts, { initialization: 1, chat_created: 1, chat_changed: 1, after_ai: 0 })

  // Refresh creates a new helper runtime/executor. CHAT_CHANGED still restores
  // switch tasks and listener registration, while the host does not reissue
  // the consumed CHAT_CREATED event.
  first.execution.dispose()
  await waitFor(() => !dispatch.status(fixture.input.sessionId).present, 'old executor release')
  env.dispose()
  env = taskEnvironment(started.id, tasks, counterKey)
  const afterRefresh = []
  const second = executionHarness(adapter, fixture.input.sessionId, view, tasks, counterKey, afterRefresh)
  t.after(() => { second.execution.dispose(); env.dispose() })
  second.window.__taskEventSource = env.eventSource
  second.execution.sync(fixture.input.sessionId, view)
  await waitFor(() => Boolean(second.runtime) && dispatch.status(fixture.input.sessionId).ready, 'refresh executor claimed')
  await second.runtime.onReady(fixture.input.sessionId)
  await waitFor(() => counts.chat_changed === 2, 'switch task after refresh')
  await sleep(40)
  assert.deepEqual(counts, { initialization: 1, chat_created: 1, chat_changed: 2, after_ai: 0 })
  assert.deepEqual(afterRefresh, ['CHAT_CHANGED'])
  assert.equal(adapter.chatCreatedState(fixture.input.sessionId)?.state, 'completed')
})

test('an offered but unstarted creation event can be claimed again without rerunning a started event', async t => {
  const dispatch = createTavernScriptDispatch({ claimTimeoutMs: 120, executionTimeoutMs: 1000 })
  const adapter = hostAdapter(dispatch, () => ({ id: 'chat-retry', mode: 'story', messages: [] }))
  t.after(async () => { await dispatch.dispose('retry-session') })

  const eventId = adapter.registerChatCreated('retry-session', 'chat-retry')
  const first = await adapter.claimWork('retry-session', 'runtime-a', true)
  assert.equal(first.event.name, 'CHAT_CREATED')
  assert.equal(first.event.id, eventId)
  assert.equal(adapter.chatCreatedState('retry-session').state, 'offered')

  // The runtime loses ownership before start. The queued offer expires and the
  // same creation identity is offered to a replacement executor.
  await sleep(320)
  await dispatch.dispose('retry-session', 'runtime-a')
  await waitFor(() => adapter.chatCreatedState('retry-session').state === 'pending', 'offered signal reset')
  const second = await adapter.claimWork('retry-session', 'runtime-b', true)
  assert.equal(second.event.id, eventId)
  assert.equal(adapter.chatCreatedState('retry-session').state, 'offered')
  assert.equal((await adapter.startWork('retry-session', eventId, second.leaseToken, 'runtime-b')).started, true)
  assert.equal(adapter.chatCreatedState('retry-session').state, 'executing')
  assert.equal(adapter.completeEvent('retry-session', eventId, [], 'runtime-b', second.leaseToken, ''), true)
  assert.equal(adapter.chatCreatedState('retry-session').state, 'completed')
  assert.equal((await adapter.claimWork('retry-session', 'runtime-b', true)).event, null)
})

test('a failed first CHAT_CHANGED keeps the creation event eligible for the successful retry', async t => {
  const counterKey = '__stCompatChatCreationRetryCounts'
  const counts = { initialization: 0, chat_created: 0, chat_changed: 0, after_ai: 0 }
  globalThis[counterKey] = counts
  t.after(() => { delete globalThis[counterKey] })

  const dispatch = createTavernScriptDispatch({ claimTimeoutMs: 5000, executionTimeoutMs: 5000 })
  const chats = new Map()
  const fixture = initializationFixture({
    onChatCreated(info) {
      chats.set(info.sessionId, { id: info.chatId, mode: 'story', messages: [], cardPath: fixture.card.path })
      adapter.registerChatCreated(info.sessionId, info.chatId)
    },
  })
  const adapter = hostAdapter(dispatch, sessionId => chats.get(sessionId))
  t.after(async () => { await dispatch.dispose(fixture.input.sessionId) })
  const started = await fixture.make().start(fixture.input)
  const tasks = taskSet(counterKey)
  const view = {
    chatId: started.id,
    tavernHelper: { chatId: started.id, xiaobaixTasks: { tasks }, messages: [], stateRevision: 1 },
    tavernHelperScripts: [],
    tavernMvuRuntime: null,
    tavernRuntimePolicy: { stCompat: true },
  }
  const env = taskEnvironment(started.id, tasks, counterKey)
  const events = []
  const execution = executionHarness(adapter, fixture.input.sessionId, view, tasks, counterKey, events, { failFirstChatChanged: true })
  t.after(() => { execution.execution.dispose(); env.dispose() })
  execution.window.__taskEventSource = env.eventSource
  execution.execution.sync(fixture.input.sessionId, view)
  await waitFor(() => adapter.chatCreatedState(fixture.input.sessionId)?.state === 'offered', 'creation offer before failed CHAT_CHANGED')

  await assert.rejects(execution.runtime.onReady(fixture.input.sessionId), /first CHAT_CHANGED failed/)
  assert.deepEqual(counts, { initialization: 0, chat_created: 0, chat_changed: 0, after_ai: 0 })
  assert.equal(adapter.chatCreatedState(fixture.input.sessionId).state, 'offered', 'failed first event must not consume the creation signal')

  await waitFor(() => counts.chat_changed === 1, 'CHAT_CHANGED retry', 4000)
  await waitFor(() => counts.initialization === 1 && counts.chat_created === 1, 'creation tasks after retry')
  await waitFor(() => adapter.chatCreatedState(fixture.input.sessionId)?.state === 'completed', 'creation receipt after retry')
  assert.deepEqual(counts, { initialization: 1, chat_created: 1, chat_changed: 1, after_ai: 0 })
})

test('replacing or deleting a chat cancels stale creation offers', async t => {
  const dispatch = createTavernScriptDispatch({ claimTimeoutMs: 1000, executionTimeoutMs: 1000 })
  const chat = { id: 'old-chat', mode: 'story', messages: [] }
  const adapter = hostAdapter(dispatch, () => chat)
  t.after(async () => { await dispatch.dispose('replace-session') })

  const oldEvent = adapter.registerChatCreated('replace-session', 'old-chat')
  const oldOffer = await adapter.claimWork('replace-session', 'runtime-a', true)
  assert.equal(oldOffer.event.id, oldEvent)

  chat.id = 'new-chat'
  const newEvent = adapter.registerChatCreated('replace-session', 'new-chat')
  assert.notEqual(newEvent, oldEvent)
  const newOffer = await adapter.claimWork('replace-session', 'runtime-a', true)
  assert.equal(newOffer.event.id, newEvent)
  assert.equal((await adapter.startWork('replace-session', newEvent, newOffer.leaseToken, 'runtime-a')).started, true)
  assert.equal(adapter.completeEvent('replace-session', newEvent, [], 'runtime-a', newOffer.leaseToken, ''), true)

  chat.id = 'deleted-chat'
  assert.equal((await adapter.claimWork('replace-session', 'runtime-a', true)).event, null)
  assert.equal(adapter.chatCreatedState('replace-session'), null)
})
