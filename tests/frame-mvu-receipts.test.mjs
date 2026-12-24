import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readRowsAt } from '../tavern-plugin/lib/domain/bounded-history.js'
import vm from './fixtures/client-vm.mjs'
import { stubFrameDependencyImports } from './fixtures/frame-dependency-imports.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createHelperHistoryAccess } from '../tavern-plugin/lib/domain/helper-history-access.js'
import { projectTavernHelperContext } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'

const source = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const english = JSON.parse(await readFile(new URL('../tavern-plugin/locales/en.json', import.meta.url), 'utf8'))
const tick = () => new Promise(resolve => setImmediate(resolve))

async function panel(t, { floors = 3, visibility, history = false, translated = false, swipe = 0, native = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'display-mvu-receipt-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const open = () => createChatPersistence({ store: createChatJournalStore({ dataRoot: dir, newConversations: native }) })
  const storage = open()
  const id = 'chat'
  const values = { stat_data: { pad: 'x'.repeat(4096), bag: { apple: 1 }, ...(visibility ? { private: 'fixture-secret' } : {}) } }
  const original = {
    id, sessionId: 'session', cardPath: 'fixture.json', mode: 'story', mvu: { enabled: true },
    messages: Array.from({ length: floors }, (_, index) => ({
      id: 'floor-' + index, role: 'assistant', text: 'x', swipes: swipe ? ['other', 'x'] : ['x'],
      swipeId: swipe, variables: swipe ? [{ stat_data: { isolated: true } }, values] : [values]
    }))
  }
  await storage.write(original)
  let activeChat = id
  const fullReads = [], calls = [], replies = [], wire = []
  const access = createHelperHistoryAccess({
    read: (chat, args) => storage.readHelperContext(chat, args),
    currentChat: () => storage.read(activeChat)
  })
  const resolveChat = async () => {
    fullReads.push(activeChat)
    return storage.read(activeChat)
  }
  const hooks = {}
  const adapter = createTavernScriptHostAdapter({
    resolveChat, resolveChatSlice: (_, indices, fields) => storage.readSlice(activeChat, indices, fields),
    resolveChatSliceAt: (_, revision, indices, fields) => readRowsAt(storage.readWindow, activeChat, revision, indices, fields),
    readChatRevision: storage.readRevision,
    resolveVariableWindow: (_, limit, fields) => storage.readWindow(activeChat, { limit, fields }),
    writeChat: (...args) => storage.write(...args),
    async patchChat(chat, revision, changes, metadata) {
      await hooks.beforePatch?.()
      return storage.patch(chat, revision, changes, metadata)
    },
    issueHelperHistoryAccess: access.issue, readCard: async () => ({}), worldBooks: {}, scriptDispatch: {}
  })
  const routes = createTemplateHandlers({
    tavernScriptHostAdapter: adapter, chatForSession: resolveChat,
    chatHeaderForSession: async () => ({ cardPath: original.cardPath }),
    readCardExtensions: async () => ({ mvuVisibility: visibility })
  })

  async function context() {
    const helper = projectTavernHelperContext(await storage.read(activeChat))
    if (history) helper.historyAccess = access.issue({ chatId: helper.chatId, revision: helper.stateRevision, messageCount: floors })
    return { ...helper, mvuVisibility: visibility }
  }
  let descriptor
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value) { descriptor = value } } },
    ...(translated ? { __dshTavernT: key => english[key] } : {})
  })
  const client = descriptor.factory(() => ({}))
  const hostListeners = new Map()
  const host = { document: null, setTimeout, clearTimeout,
    addEventListener(name, cb) { hostListeners.set(name, cb) },
    removeEventListener(name) { hostListeners.delete(name) }
  }
  const props = { sessionId: original.sessionId, content: '<button>Remove apple</button>',
    panelId: 'inventory', persistent: true, eager: true, turn: 1, helperContext: await context() }
  const invalidations = []
  const lifecycle = client.createTavernMessageFrameLifecycle(props, {
    window: host, invalidate: sessionId => invalidations.push(sessionId),
    async rpc(method, args, sessionId) {
      assert.equal(method, 'updateTavernHelperVariables')
      assert.equal(sessionId, args.sessionId)
      args = JSON.parse(JSON.stringify(args))
      calls.push(args)
      await hooks.beforeRpc?.()
      const body = JSON.stringify({ ok: true, ...await routes[method](args), runtimeGeneration: 'fixture' })
      const result = JSON.parse(body)
      wire.push({ bytes: Buffer.byteLength(body), result })
      await hooks.beforeReply?.(result)
      return result
    }
  })
  t.after(lifecycle.start(() => {}))
  const frame = lifecycle.snapshot().visibleDocument
  const frameListeners = []
  const parent = { postMessage(data) {
    queueMicrotask(() => hostListeners.get('message')?.({ source: child, data: structuredClone(data) }))
  } }
  const child = { structuredClone, parent,
    console: { info() {}, warn() {}, error() {} },
    addEventListener(name, cb) { if (name === 'message') frameListeners.push(cb) },
    postMessage(data) {
      if (data.type === 'dsh-tavern-helper-response') replies.push(structuredClone(data))
      queueMicrotask(() => frameListeners.forEach(fn => fn({ source: parent, data: structuredClone(data) })))
    }
  }
  child.window = child
  frame.ref({ contentWindow: child })
  const shim = frame.html.match(/<script data-dsh-tavern-helper>([\s\S]*?)<\/script>/)[1]
  vm.runInNewContext(stubFrameDependencyImports(shim), child)
  parent.postMessage({ type: 'dsh-tavern-frame-ready', token: frame.token })
  const option = { type: 'message', message_id: 'latest' }
  const read = () => child.Mvu.getMvuData(option).stat_data
  const savedCandidates = async () => (await open().read(activeChat)).messages.at(-1).variables.map(value => value.stat_data)
  const saved = async () => (await savedCandidates())[swipe]
  const write = change => {
    const data = child.Mvu.getMvuData(option)
    change(data.stat_data)
    return child.Mvu.replaceMvuData(data, option)
  }
  return { child, read, saved, savedCandidates, write, calls, replies, wire, hooks, access, fullReads, lifecycle, props, invalidations,
    writeLegacy: stat_data => routes.updateTavernHelperVariables({
      sessionId: props.sessionId, option: { type: 'message', message_id: floors - 1 }, variables: { stat_data }
    }),
    changeStorage: change => storage.update(id, chat => { change(chat); return chat }),
    refresh: async () => lifecycle.update({ ...props, helperContext: await context() }),
    async replaceChat() {
      activeChat = 'other'
      await storage.write({ ...original, id: activeChat, _storageRevision: 0 })
    }
  }
}

test('display panel uses a bounded RPC receipt and keeps its next baseline current', async t => {
  const sizes = []
  for (const floors of [10, 1000, 3000]) {
    const run = await panel(t, { floors })
    const input = await run.write(data => { delete data.bag.apple })
    assert.equal(input.stat_data.bag.apple, undefined)
    assert.equal(run.read().bag.apple, undefined)
    assert.equal((await run.saved()).bag.apple, undefined)
    const { bytes, result } = run.wire[0]
    assert.equal(result.contextDelta?.messageId, floors - 1)
    assert.equal(result.context, undefined)
    assert.deepEqual(run.fullReads, [])
    sizes.push(bytes)
    t.diagnostic(`${floors} floors: ${bytes} RPC bytes, ${Buffer.byteLength(JSON.stringify(run.replies[0]))} iframe response bytes`)
    await run.write(data => { data.bag.pear = 2 })
    assert.equal(run.calls[1].contextBaseline.stateRevision, result.contextDelta.stateRevision)
    assert.equal(run.wire[1].result.contextDelta?.messageId, floors - 1)
    assert.equal((await run.saved()).bag.pear, 2)
  }
  assert.ok(Math.max(...sizes) - Math.min(...sizes) < 100)
})

test('display receipt masks private values, renews history access and accepts later live updates', async t => {
  const run = await panel(t, { floors: 64, history: true, visibility: { '/private': 'unlisted' }, translated: true })
  let updates = 0
  run.child.eventOn('mag_variable_update_ended', () => { updates++ })
  assert.equal(run.read().private, undefined)
  await run.write(data => { delete data.bag.apple })
  assert.equal(updates, 1)
  assert.equal((await run.saved()).private, 'fixture-secret')
  assert.equal(run.read().private, undefined)
  assert.ok(!JSON.stringify(run.replies[0]).includes('fixture-secret'))
  const state = run.child.__dshTavernReadHelperContext()
  assert.equal(state.historyAccess.revision, state.stateRevision)
  assert.equal((await run.access.read(state.historyAccess.token, 0, 0, 'session')).messages[0].message_id, 0)
  await run.changeStorage(chat => { chat.messages.at(-1).variables[0].stat_data.bag.pear = 3 })
  await run.refresh()
  await tick()
  assert.equal(run.read().bag.pear, 3)
  assert.equal(updates, 2)
  const refreshed = run.child.__dshTavernReadHelperContext()
  assert.equal(refreshed.historyAccess.revision, refreshed.stateRevision)
})

test('a stale storage baseline preserves replacement semantics and reconciles concurrent data', async t => {
  const run = await panel(t, { history: true })
  await run.changeStorage(chat => { chat.messages[0].variables[0].stat_data.earlier = 'retained' })
  await run.write(data => { delete data.bag.apple })
  assert.equal(run.wire[0].result.context.messages[0].variables.stat_data.earlier, 'retained')
  assert.equal(run.child.Mvu.getMvuData({ type: 'message', message_id: 0 }).stat_data.earlier, 'retained')
  assert.equal((await run.saved()).bag.apple, undefined)

  run.hooks.beforePatch = async () => {
    delete run.hooks.beforePatch
    await run.changeStorage(chat => { chat.messages.at(-1).variables[0].stat_data.bag.orange = 4 })
  }
  await run.write(data => { data.bag.pear = 2 })
  assert.deepEqual({ ...run.read().bag }, { orange: 4, pear: 2 })
  assert.deepEqual((await run.saved()).bag, { orange: 4, pear: 2 })

  run.hooks.beforePatch = async () => {
    delete run.hooks.beforePatch
    await run.changeStorage(chat => { chat.messages.at(-1).variables[0].stat_data.bag.pear = 9 })
  }
  await assert.rejects(run.write(data => { data.bag.pear = 3 }), /变量写入目标或字段已变化/)
  assert.equal(run.read().bag.pear, 2)
  assert.equal((await run.saved()).bag.pear, 9)
})

for (const history of [false, true]) test(`a queued display write cannot overwrite a newer value (history access: ${history})`, async t => {
  const run = await panel(t, { history, swipe: 1, floors: 64, native: history })
  let release, reached
  const waiting = new Promise(resolve => { release = resolve })
  const dispatched = new Promise(resolve => { reached = resolve })
  t.after(release)
  run.hooks.beforeRpc = () => { reached(); return waiting }
  const rejected = assert.rejects(run.write(data => { data.bag.pear = 2 }), /变量未保存/)
  await dispatched
  await run.changeStorage(chat => { chat.messages.at(-1).variables[1].stat_data.bag.apple = 4 })
  await run.refresh()
  release()
  await rejected
  assert.deepEqual(run.wire[0].result, { ok: true, updated: false, stale: true, runtimeGeneration: 'fixture' })
  assert.deepEqual(run.invalidations, ['session'])
  assert.deepEqual({ ...run.read().bag }, { apple: 4 })
  const [other, selected] = await run.savedCandidates()
  assert.deepEqual(other, { isolated: true })
  assert.deepEqual(selected.bag, { apple: 4 })
  delete run.hooks.beforeRpc
  await run.write(data => { data.bag.pear = 2 })
  assert.equal(run.wire[1].result.contextDelta?.messageId, 63)
  assert.deepEqual((await run.saved()).bag, { apple: 4, pear: 2 })
})

test('the legacy message replacement protocol still writes without a display baseline', async t => {
  const run = await panel(t, { swipe: 1 })
  const result = await run.writeLegacy({ legacy: true })
  assert.equal(result.updated, true)
  assert.deepEqual(await run.savedCandidates(), [{ isolated: true }, { legacy: true }])
})

test('old display baselines cannot write into a replaced chat or new lifecycle', async t => {
  for (const switchChat of [false, true]) {
    const run = await panel(t)
    if (switchChat) await run.replaceChat()
    else await run.changeStorage(chat => { chat.tavernHelperLifecycleRevision = 1 })
    await assert.rejects(run.write(data => { delete data.bag.apple }), /变量未保存/)
    assert.equal(run.wire[0].result.stale, true)
    assert.equal(run.wire[0].result.context, undefined)
    assert.equal(run.read().bag.apple, 1)
    assert.equal((await run.saved()).bag.apple, 1)
    if (switchChat) {
      const token = run.lifecycle.snapshot().visibleDocument.token
      await run.refresh()
      assert.notEqual(run.lifecycle.snapshot().visibleDocument.token, token)
      assert.equal(run.lifecycle.snapshot().visibleDocument.helperContext.chatId, 'other')
    }
  }
})

test('a delayed response cannot roll back a newer view or cross a session switch', async t => {
  for (const switchSession of [false, true]) {
    const run = await panel(t)
    let release
    const waiting = new Promise(resolve => { release = resolve })
    let reached
    const dispatched = new Promise(resolve => { reached = resolve })
    run.hooks.beforeReply = () => { reached(); return waiting }
    const pending = run.write(data => { data.bag.apple = 2 })
    await dispatched
    if (switchSession) run.lifecycle.update({ ...run.props, sessionId: 'other-session' })
    else {
      await run.changeStorage(chat => { chat.messages.at(-1).variables[0].stat_data.bag.apple = 3 })
      await run.refresh()
    }
    release()
    await tick()
    if (switchSession) assert.equal(run.replies.length, 0)
    else {
      await pending
      assert.equal(run.read().bag.apple, 3)
    }
  }
})
