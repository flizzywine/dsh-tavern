import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServerScriptExecutor, isServerScriptSessionBusy} from '../tavern-plugin/lib/domain/server-script-executor.js'
import {createTavernScriptDispatch} from '../tavern-plugin/lib/domain/tavern-script-dispatch.js'
import {registerTavernHttpRoutes} from '../tavern-plugin/lib/http/routes.js'
import {createTemplateHandlers} from '../tavern-plugin/lib/rpc/template.js'
import {createHelperHistoryAccess} from '../tavern-plugin/lib/domain/helper-history-access.js'
import {createSessionResourceAccess} from '../tavern-plugin/lib/domain/session-resource-access.js'
import {createSessionViewSync} from '../tavern-plugin/lib/domain/session-view-sync.js'
import {createTavernScriptHostAdapter} from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import {HELPER_MESSAGE_FIELDS, projectTavernHelperContext, projectTavernHelperWindow, STORY_OPENING_WINDOW} from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import {createChatJournalStore} from '../tavern-plugin/lib/domain/chat-journal-store.js'
import {createChatPersistence} from '../tavern-plugin/lib/domain/chat-persistence.js'
import {readRowsAt} from '../tavern-plugin/lib/domain/bounded-history.js'

class FakeChild extends EventEmitter {
  constructor(){ super(); this.connected = true; this.sent = []; this.killed = false; this.stderr = { setEncoding(){}, on(){} } }
  send(message, callback){ this.sent.push(message); if (callback) callback(); return true }
  kill(){ this.killed = true; this.connected = false; return true }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function harness({lingerMs = 50, reapIntervalMs = 5, busy = () => false, handle, maxSessions} = {}){
  const children = []
  let clock = 0
  const executor = createServerScriptExecutor({
    handle: handle || (async (req, res) => { res.end('{"ok":true}') }),
    subscribeSignals: () => () => {},
    busy,
    lingerMs,
    reapIntervalMs,
    maxSessions,
    spawn: () => { const child = new FakeChild(); children.push(child); return child },
    logger: { log(){}, warn(){}, error(){} },
    now: () => clock
  })
  return {executor, children, advance: ms => { clock += ms }}
}

// The child boots jsdom and the whole client bundle, so a player who pauses to
// read must not lose it: thirty seconds reaped it mid-play and every later
// card-script event paid a cold boot first.
test('an idle runtime outlives short pauses and only the configured window reaps it', async () => {
  const h = harness({lingerMs: 60 * 1000, reapIntervalMs: 5})
  h.executor.demand('s1')
  assert.equal(h.children.length, 1)
  assert.equal(h.executor.has('s1'), true)

  h.advance(55 * 1000)
  await delay(25)
  assert.equal(h.executor.has('s1'), true, 'a pause past the old 30s window keeps the runtime')

  h.executor.demand('s1')
  assert.equal(h.children.length, 1, 'demanding again reuses the live runtime')

  h.advance(61 * 1000)
  await delay(25)
  assert.equal(h.executor.has('s1'), false, 'the configured idle window still reaps it')
  assert.equal(h.children[0].killed, true)

  h.executor.demand('s1')
  assert.equal(h.children.length, 2, 'a later demand starts a fresh runtime')
  h.executor.dispose()
})

test('a busy session is never reaped under a running settlement', async () => {
  let busy = true
  const h = harness({lingerMs: 1000, reapIntervalMs: 5, busy: () => busy})
  h.executor.demand('s1')
  h.advance(5000)
  await delay(25)
  assert.equal(h.executor.has('s1'), true)
  busy = false
  await delay(25)
  assert.equal(h.executor.has('s1'), false)
  h.executor.dispose()
})

// The sandbox exposes only what a card page needs. Reads and writes outside that
// set are refused before they reach the host handler.
test('the sandbox may reach its own allow-list and nothing else', async () => {
  const calls = []
  const h = harness({handle: async (req, res) => { calls.push(req.url); res.end('{"ok":true}') }})
  h.executor.demand('s1')
  const child = h.children[0]

  child.emit('message', {type: 'fetch', id: 1, path: '/api/dsh-tavern/getSession', method: 'POST', body: '{}'})
  await delay(5)
  const allowed = child.sent.find(message => message.type === 'fetch-result' && message.id === 1)
  assert.equal(allowed.status, 200)
  assert.equal('error' in allowed, false)
  assert.deepEqual(calls, ['/api/dsh-tavern/getSession'])

  child.emit('message', {type: 'fetch', id: 2, path: '/api/dsh-tavern/updateTavernSettings', method: 'POST', body: '{}'})
  await delay(5)
  const refused = child.sent.find(message => message.type === 'fetch-result' && message.id === 2)
  assert.equal(refused.status, 403)
  assert.equal(calls.length, 1, 'the refused route never reached the host handler')

  child.emit('message', {type: 'fetch', id: 3, path: '/api/dsh-tavern/vendor/polyfill.js', method: 'GET'})
  await delay(5)
  assert.equal(child.sent.find(message => message.type === 'fetch-result' && message.id === 3).status, 200)
  h.executor.dispose()
})

test('a worker reads the pinned session and streamed vendor assets without browser credentials', async t => {
  let internal, external, seen
  const webServer = { register(route) { if (route.path === '/api/dsh-tavern') external = route.handler; return () => {} } }
  const connection = { requestRejection: () => 403 }
  registerTavernHttpRoutes({
    ctx: { get: name => ({ webServer, connection })[name], effect: fn => fn() }, str: String,
    runtimeReadiness: { ok: true }, exposeHandler: fn => { internal = fn },
    dispatch: async (method, args, authority) => { seen = { method, args, authority }; return { view: {} } },
  })
  const h = harness({ handle: internal })
  t.after(() => h.executor.dispose())
  h.executor.demand('s1')
  const child = h.children[0]
  async function request(id, path, method = 'GET', body) {
    child.emit('message', { type: 'fetch', id, path, method, body })
    for (let tries = 0; tries < 100; tries++) {
      const reply = child.sent.find(row => row.type === 'fetch-result' && row.id === id)
      if (reply) return reply
      await delay(5)
    }
    throw new Error('No reply from service')
  }

  const publicStatus = await new Promise(resolve => external({
    url: '/api/dsh-tavern/getSession', method: 'POST', headers: { host: 'tavern.invalid' },
  }, { writeHead(code) { this.status = code }, end() { resolve(this.status) } }))
  assert.equal(publicStatus, 403)
  assert.equal(seen, undefined)
  assert.equal((await request(1, '/api/dsh-tavern/getSession', 'POST', '{"sessionId":"different"}')).status, 200)
  assert.deepEqual(seen, { method: 'getSession', args: { sessionId: 's1' }, authority: { origin: undefined } })
  const asset = await request(2, '/api/dsh-tavern/vendor/runtime-assets/zod/index.mjs')
  assert.equal(asset.status, 200)
  assert.ok(Buffer.isBuffer(asset.body))
  assert.equal(Number(asset.headers['content-length']), asset.body.length)
  assert.ok(asset.body.length > 0)
  assert.equal((await request(3, '/api/dsh-tavern/getSessionOther', 'POST')).status, 403)
})

test('an unhandled card promise rejection is reported and leaves the worker responsive', { timeout: 15_000 }, async t => {
  let handle, worker, ready = false, reported = false, written = false
  registerTavernHttpRoutes({
    ctx: { get: () => undefined }, str: String, runtimeReadiness: { ok: true }, exposeHandler: fn => { handle = fn },
    async dispatch(method, args) {
      if (method === 'getSession') return { view: { chatId: 'fixture',
        tavernHelper: { chatId: 'fixture', messages: [] }, tavernHelperScripts: [{ id: 'fixture', content: `
          void replaceVariables({fixture:'rejected'}, {type:'chat'});
          setTimeout(() => { void replaceVariables({fixture:'after'}, {type:'chat'}); }, 200);
        ` }] } }
      if (method === 'updateTavernHelperVariables') {
        if (JSON.stringify(args).includes('"rejected"')) throw new Error('fixture rejected write')
        written = true
      }
      if (method === 'recordMvuRuntimeDiagnostic' && args.diagnostic?.message === 'fixture rejected write') reported = true
      if (method === 'claimTavernScriptWork') {
        ready ||= args.ready === true
        return { active: true, ready: args.ready, event: null }
      }
      return {}
    },
  })
  const executor = createServerScriptExecutor({ handle, subscribeSignals: () => () => {}, logger: { log(){}, warn(){}, error(){} },
    spawn(file, args, options) {
      // Resolve dependencies from the test checkout even when its package store is symlinked.
      worker = fork(file, args, { ...options, execArgv: ['--experimental-vm-modules'], env: { ...options.env, NODE_OPTIONS: process.env.NODE_OPTIONS } })
      return worker
    },
  })
  t.after(() => executor.dispose())
  executor.demand('fixture-session')
  for (let attempt = 0; attempt < 100 && worker.exitCode === null && !(ready && reported && written); attempt++) await delay(100)
  assert.equal(worker.exitCode, null, 'the card error must not exit the worker')
  assert.deepEqual({ ready, reported, written }, { ready: true, reported: true, written: true })
})

test('the card-script worker preserves response bytes, headers and empty status bodies', { timeout: 15_000 }, async t => {
  const binary = Buffer.from([0x00, 0xff, 0xc3, 0x28, 0x80])
  const text = '幻想乡 ✨'
  const report = Promise.withResolvers()
  let route
  registerTavernHttpRoutes({
    ctx: { get: () => undefined }, str: String, runtimeReadiness: { ok: true }, exposeHandler: fn => { route = fn },
    async dispatch(method, args) {
      if (method === 'getSession') return { view: { chatId: 'fixture',
        tavernHelper: { chatId: 'fixture', messages: [] }, tavernHelperScripts: [{ id: 'fixture', content: `
          (async () => {
            try {
              const version = await (await fetch('/version')).json();
              const refused = await fetch('/api/dsh-tavern/not-an-allowed-route');
              const refusal = await refused.json();
              const asset = await fetch('/api/dsh-tavern/vendor/ipc-test/binary');
              const unicode = await (await fetch('/api/dsh-tavern/vendor/ipc-test/json')).json();
              const empty = await fetch('/api/dsh-tavern/vendor/ipc-test/empty');
              await replaceVariables({ result: { version, refusal: [refused.status, refusal.ok],
                bytes: Array.from(new Uint8Array(await asset.arrayBuffer())), type: asset.headers.get('content-type'),
                unicode, empty: [empty.status, empty.body === null, (await empty.arrayBuffer()).byteLength] } }, { type: 'chat' });
            } catch (error) {
              await replaceVariables({ error: String(error) }, { type: 'chat' });
            }
          })();
        ` }] } }
      if (method === 'updateTavernHelperVariables') report.resolve(args)
      if (method === 'claimTavernScriptWork') return { active: true, ready: args.ready, event: null }
      return {}
    },
  })
  const executor = createServerScriptExecutor({
    async handle(req, res) {
      if (req.url === '/api/dsh-tavern/vendor/ipc-test/binary') {
        res.writeHead(206, { 'content-type': 'text/plain; charset=iso-8859-1' })
        res.write(binary.subarray(0, 2))
        res.end(binary.subarray(2))
      } else if (req.url === '/api/dsh-tavern/vendor/ipc-test/json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ text }))
      } else if (req.url === '/api/dsh-tavern/vendor/ipc-test/empty') {
        res.writeHead(204)
        res.end()
      } else await route(req, res)
    },
    subscribeSignals: () => () => {},
    logger: { log(){}, warn(){}, error(){} },
    spawn(file, args, options) {
      return fork(file, args, { ...options, execArgv: ['--experimental-vm-modules'], env: { ...options.env, NODE_OPTIONS: process.env.NODE_OPTIONS } })
    },
  })
  t.after(() => executor.dispose())
  executor.demand('fixture-session')

  const { variables } = await report.promise
  assert.equal(variables.error, undefined)
  assert.deepEqual(variables.result, {
    version: { pkgVersion: '1.12.14' }, refusal: [403, false],
    bytes: [...binary], type: 'text/plain; charset=iso-8859-1',
    unicode: { text }, empty: [204, true, 0]
  })
})

test('the card-script worker applies view deltas and reads deferred worldbooks on demand', { timeout: 15_000 }, async t => {
  const sessionId = 'fixture-session'
  const requests = []
  const worldbookReads = []
  const reports = []
  const synchronize = createSessionViewSync()
  const resources = createSessionResourceAccess({ async read({ kind, revision }) {
    worldbookReads.push(revision)
    assert.equal(kind, 'worldbook')
    return { name: 'Fixture book', entries: [{ uid: revision }] }
  } })
  let route, publish, revision = 1, sentDelta = false
  registerTavernHttpRoutes({
    ctx: { get: () => undefined }, str: String, runtimeReadiness: { ok: true },
    exposeHandler: fn => { route = fn }, sessionResources: resources,
    async dispatch(method, args) {
      if (method === 'getSession') {
        requests.push(args)
        const view = {
          chatId: 'fixture',
          tavernHelper: {
            chatId: 'fixture', messages: [], lifecycleRevision: 1, stateRevision: revision,
            worldbook: { name: 'Fixture book', resourceAccess: resources.issue('fixture', revision, 'worldbook') }
          },
          tavernHelperScripts: [{ id: 'fixture', content: `
            async function recordBook() {
              const names = getWorldbookNames();
              const book = await getWorldbook(names[0]);
              await replaceVariables({uid: book[0].uid}, {type: 'chat'});
            }
            eventOn(tavern_events.GENERATION_ENDED, recordBook);
            void replaceVariables({loaded: getWorldbookNames()}, {type: 'chat'});
          ` }]
        }
        if (revision > 1) view.tavernHelper.messages = [{ message_id: 0, role: 'assistant', message: 'Generated' }]
        const result = synchronize(sessionId, view, args.viewCursor, { revision })
        sentDelta ||= result.viewDelta !== undefined
        return result
      }
      if (method === 'claimTavernScriptWork') return { active: true, ready: args.ready, event: null }
      if (method === 'updateTavernHelperVariables') reports.push(args.variables)
      return {}
    },
  })
  const executor = createServerScriptExecutor({
    handle: route,
    subscribeSignals: (_id, listener) => { publish = listener; return () => {} },
    logger: { log(){}, warn(){}, error(){} },
    spawn(file, args, options) {
      return fork(file, args, { ...options, execArgv: ['--experimental-vm-modules'], env: { ...options.env, NODE_OPTIONS: process.env.NODE_OPTIONS } })
    },
  })
  t.after(() => executor.dispose())
  executor.demand(sessionId)
  for (let attempt = 0; attempt < 100 && !reports.some(value => value.loaded); attempt++) await delay(50)
  assert.deepEqual(reports.find(value => value.loaded)?.loaded, ['Fixture book'])
  assert.deepEqual(worldbookReads, [], 'loading or listing names does not fetch entries')
  assert.ok(requests.every(args => args.resourceSync === 1 && args.helperWorldbookSync === 1))

  revision = 2
  publish({ sessionId, kind: 'tavern-state', version: 2 })
  for (let attempt = 0; attempt < 100 && !reports.some(value => value.uid); attempt++) await delay(50)
  assert.ok(requests.some(args => typeof args.viewCursor === 'string'))
  assert.equal(sentDelta, true)
  assert.deepEqual(worldbookReads, [2])
  assert.equal(reports.find(value => value.uid)?.uid, 2)
})

test('restricted card scripts synchronize a long save with bounded receipts and synchronous history reads', { timeout: 45_000 }, async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'script-history-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot, newConversations: true }) })
  const count = 3000
  const initial = await persistence.write({
    id: 'audit', sessionId: 'audit', cardPath: 'card.json', mode: 'story', tavernHelperLifecycleRevision: 2,
    messages: Array.from({ length: count }, (_, turn) => ({
      role: 'assistant', turn: turn + 1, text: 'm' + turn, variables: [{ marker: turn }],
      ...(turn === 14 ? { projectionText: 'projected' } : {})
    }))
  })
  const historyReads = [], receipts = [], baselines = []
  const saves = []
  const readSlice = (id, indices, fields) => persistence.readSlice(id, indices, fields)
  const readWindow = (id, limit, fields) => persistence.readWindow(id, { limit, fields, messageFields: HELPER_MESSAGE_FIELDS })
  const access = createHelperHistoryAccess({
    currentChat: async id => (await readSlice(id, [], ['id', 'sessionId', '_storageRevision']))?.chat,
    read(id, range) {
      historyReads.push({ id, ...range })
      return persistence.readHelperContext(id, range)
    }
  })
  const other = await persistence.write({ id: 'other', sessionId: 'other', mode: 'story', messages: [{ role: 'user', text: 'other' }] })
  const foreign = access.issue({ chatId: 'other', revision: other._storageRevision, messageCount: 1 })
  const initialAccess = access.issue({ chatId: 'audit', revision: initial._storageRevision, messageCount: count })
  const adapter = createTavernScriptHostAdapter({
    resolveChat() { assert.fail('a windowed variable write must not materialize the whole chat') },
    resolveChatSlice: readSlice, resolveVariableWindow: readWindow, issueHelperHistoryAccess: access.issue,
    resolveChatSliceAt: (id, revision, indices, fields) => readRowsAt(persistence.readWindow, id, revision, indices, fields),
    patchChat: persistence.patch, writeChat() { assert.fail('a windowed write must use a patch') },
    hasScripts: async () => true, readCard: async () => ({}), worldBooks: {}, scriptDispatch: {}
  })
  const handlers = createTemplateHandlers({ tavernScriptHostAdapter: adapter })
  const report = Promise.withResolvers()
  let handle
  async function dispatch(method, args) {
    if (method === 'getSession') {
      const window = await readWindow('audit', STORY_OPENING_WINDOW)
      return { view: { chatId: 'audit', historyWindow: {
        onDemand: true, from: window.from, to: window.to, revision: window.revision, messageCount: count
      }, tavernHelper: projectTavernHelperWindow(projectTavernHelperContext(window.chat), window, access.issue),
      tavernHelperScripts: [{ id: 'bounded-variables', content: `
        const save = variables => replaceVariables(variables, {type:'chat'});
        const reject = (token, id) => {
          try { window.__dshTavernReadHelperHistory(token, id); return false; }
          catch (error) { return error instanceof Error && /History unavailable/.test(error.message); }
        };
        try {
          const tail = getChatMessages(-1)[0].message;
          await save({step:1});
          const old = reject(${JSON.stringify(initialAccess.token)}, 0);
          const other = reject(${JSON.stringify(foreign.token)}, 0);
          const invalid = reject('invalid', 0);
          const latest = getChatMessages(14)[0].message;
          await save({step:2});
          const duringMismatch = getChatMessages(15)[0].message;
          await save({step:3});
          const recovered = getChatMessages(15)[0].message;
          const marker = getVariables({type:'message',message_id:15}).marker;
          const api = SillyTavern.getContext(), chat = api.chat;
          const row = chat[15];
          const reflection = Array.isArray(chat) && Object.keys(chat).length === ${count}
            && chat.at(15) === row && chat.slice(15, 16)[0] === row;
          row.writer = {value: 1};
          await api.saveChat();
          const held = chat[15] === row && row.writer.value === 1;
          await save({step:4, tail, latest, duringMismatch, recovered, marker, old, other, invalid, reflection, held,
            isolated: typeof process === 'undefined' && typeof require === 'undefined'});
        } catch (error) {
          await save({error:String(error)});
        }
      ` }] } }
    }
    if (method === 'saveTavernChatData') {
      assert.equal(args.historyWindowVersion, 1)
      // Advance the head after the script read floor 15 and before it saves.
      // The write must merge against its pinned floor and recover a missed revision.
      await persistence.patch('audit', initial._storageRevision + 4, [
        {op: 'set', path: ['messages', 15, 'tavernPluginData'], value: {otherWriter: 9}}
      ])
      const result = await handlers.saveTavernChatData(args)
      saves.push(result)
      return result
    }
    if (method === 'getTavernHelperContext') {
      assert.equal(args.openingWindow, 1)
      const window = await readWindow('audit', STORY_OPENING_WINDOW)
      return {contextWindow: {
        historyWindow: {onDemand: true, from: window.from, to: window.to, revision: window.revision, messageCount: count},
        tavernHelper: projectTavernHelperWindow(projectTavernHelperContext(window.chat), window, access.issue)
      }}
    }
    if (method === 'updateTavernHelperVariables') {
      if (args.variables.error) {
        report.reject(new Error(args.variables.error))
        return {}
      }
      assert.equal(args.sessionId, 'audit')
      if (args.variables.step === 1) assert.equal(historyReads.length, 0)
      if (args.variables.step === 3) {
        const head = (await readSlice('audit', [], ['_storageRevision'])).chat
        await persistence.patch('audit', head._storageRevision, [
          { op: 'set', path: ['messages', 15, 'text'], value: 'changed' },
          { op: 'set', path: ['messages', 15, 'variables', 0], value: { marker: 150 } }
        ])
      }
      const result = await handlers.updateTavernHelperVariables(args)
      receipts.push(result)
      baselines.push(args.contextBaseline)
      if (args.variables.step === 4) report.resolve(args.variables)
      return result
    }
    if (method === 'claimTavernScriptWork') return { active: true, ready: args.ready, event: null }
    return {}
  }
  registerTavernHttpRoutes({
    ctx: { get: () => undefined }, str: String, runtimeReadiness: { ok: true }, exposeHandler: fn => { handle = fn },
    async dispatch(method, args) {
      try { return await dispatch(method, args) }
      catch (error) { report.reject(error); throw error }
    }
  })
  let worker
  const executor = createServerScriptExecutor({
    handle, readHistory: access.readForSession, subscribeSignals: () => () => {},
    logger: { log() {}, warn() {}, error(...messages) { report.reject(new Error(messages.join(' '))) } },
    spawn(file, args, options) {
      assert.ok(options.execArgv.includes('--permission') || options.execArgv.includes('--experimental-permission'))
      assert.ok(options.execArgv.every(flag => !/^--allow-(child-process|fs-write|worker|net)/.test(flag)))
      worker = fork(file, args, { ...options,
        env: { ...options.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
      })
      let stderr = ''
      worker.stderr.on('data', chunk => { stderr += chunk })
      worker.once('exit', (code, signal) => report.reject(new Error(`Worker exited (${code ?? signal}): ${stderr}`)))
      return worker
    }
  })
  t.after(() => executor.dispose())
  executor.demand('audit')
  assert.deepEqual(await report.promise, { step: 4, tail: 'm2999', latest: 'projected', duringMismatch: 'm15',
    recovered: 'changed', marker: 150, old: true, other: true, invalid: true, reflection: true, held: true, isolated: true })
  assert.equal(saves.length, 1)
  assert.equal(saves[0].context, undefined)
  assert.deepEqual(saves[0].contextDelta.message.pluginData, {otherWriter: 9, writer: {value: 1}})
  assert.ok(Buffer.byteLength(JSON.stringify(saves[0])) < 1024)
  assert.equal(worker.exitCode, null)
  assert.deepEqual(receipts.map(result => Boolean(result.contextDelta)), [true, true, false, true])
  assert.equal(receipts.every(result => !result.context), true)
  const { contextWindow } = receipts[2]
  assert.deepEqual(contextWindow.tavernHelper.messages.map(row => row.message_id),
    Array.from({ length: STORY_OPENING_WINDOW }, (_, i) => count - STORY_OPENING_WINDOW + i))
  assert.equal(contextWindow.historyWindow.messageCount, count)
  assert.ok(Buffer.byteLength(JSON.stringify(receipts[2])) < 4096)
  assert.deepEqual(receipts.map(result => result.contextDelta?.historyAccess.revision ?? result.contextWindow.historyWindow.revision),
    [initial._storageRevision + 1, initial._storageRevision + 2, initial._storageRevision + 4, initial._storageRevision + 7])
  assert.deepEqual(baselines.map(baseline => baseline.stateRevision),
    [initial._storageRevision, initial._storageRevision + 1, initial._storageRevision + 2, initial._storageRevision + 6])
  assert.deepEqual(historyReads, [14, 15, 15].map((id, index) => ({
    id: 'audit', from: id, to: id, revision: initial._storageRevision + [1, 2, 4][index]
  })))
  const current = await access.readForSession('audit', receipts[3].contextDelta.historyAccess.token, 15, 15)
  assert.equal(current.messages[0].message, 'changed')
  await assert.rejects(access.readForSession('audit', receipts[3].contextDelta.historyAccess.token, 0, 48), /range/)
  await assert.rejects(access.readForSession('audit', foreign.token, 0, 0), /session/)
  await assert.rejects(access.readForSession('audit', initialAccess.token, 0, 0), /revision/)
  assert.equal((await access.read(initialAccess.token, 0, 0)).messages[0].message, 'm0',
    'the existing browser endpoint can finish reading its displayed revision')
  await persistence.patch('audit', current.revision, [
    { op: 'set', path: ['tavernHelperLifecycleRevision'], value: 3 }
  ])
  const stale = await adapter.updateVariables('audit', { type: 'chat' }, { step: 5 }, 2, '', {
    chatId: 'audit', stateRevision: current.revision, lifecycleRevision: 2, historyWindowVersion: 1
  })
  assert.equal(stale.updated, false)
  assert.equal(stale.stale, true)
  assert.equal(stale.contextWindow.tavernHelper.lifecycleRevision, 3)
  assert.equal(stale.contextWindow.tavernHelper.chatVariables.step, 4)
  t.diagnostic('3,000 floors: bounded receipt ' + Buffer.byteLength(JSON.stringify(receipts[2])) + ' bytes, 10 floors')
})

test('冷启动默认串行排队，高优先级会话先启动，取消或失败后顺延下一项', async t => {
  const children = []
  let clock = 0
  const executor = createServerScriptExecutor({
    handle: async (_req, res) => { res.end('{"ok":true}') },
    subscribeSignals: () => () => {},
    lingerMs: 60_000,
    reapIntervalMs: 1000,
    maxSessions: 4,
    startTimeoutMs: 5000,
    spawn: () => { const child = new FakeChild(); children.push(child); return child },
    logger: { log(){}, warn(){}, error(){} },
    now: () => clock
  })
  t.after(() => executor.dispose())

  executor.demand('s1')
  executor.demand('s2')
  executor.demand('s3', { priority: 1 })
  executor.demand('s4')
  assert.equal(children.length, 1, '一次只冷启动一个子进程')
  assert.equal(children[0].sent[0].sessionId, 's1')
  assert.equal(executor.has('s2'), true)
  assert.equal(executor.has('s3'), true)

  // 取消排队中的 s4，后续不应启动
  executor.stop('s4')
  assert.equal(executor.has('s4'), false)

  // s1 启动完成后，优先启动高优先级的 s3，而非先入队的 s2
  children[0].emit('message', { type: 'started', sessionId: 's1' })
  assert.equal(children.length, 2)
  assert.equal(children[1].sent[0].sessionId, 's3')

  // s3 异常退出后，仍会顺延启动 s2
  children[1].emit('exit', 1, null)
  assert.equal(children.length, 3)
  assert.equal(children[2].sent[0].sessionId, 's2')
  children[2].emit('message', { type: 'started', sessionId: 's2' })
  assert.equal(children.length, 3, '已取消的 s4 不会被启动')
})

test('环境变量可配置 maxSessions、lingerMs 与冷启动并发并校验范围', t => {
  const saved = {
    DSH_TAVERN_SCRIPT_MAX_SESSIONS: process.env.DSH_TAVERN_SCRIPT_MAX_SESSIONS,
    DSH_TAVERN_SCRIPT_LINGER_MS: process.env.DSH_TAVERN_SCRIPT_LINGER_MS,
    DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS: process.env.DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS,
  }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  process.env.DSH_TAVERN_SCRIPT_MAX_SESSIONS = '3'
  process.env.DSH_TAVERN_SCRIPT_LINGER_MS = '15000'
  process.env.DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS = '2'
  const children = []
  const executor = createServerScriptExecutor({
    handle: async (_req, res) => { res.end('{"ok":true}') },
    subscribeSignals: () => () => {},
    spawn: () => { const child = new FakeChild(); children.push(child); return child },
    logger: { log(){}, warn(){}, error(){} }
  })
  t.after(() => executor.dispose())
  executor.demand('a')
  executor.demand('b')
  executor.demand('c')
  assert.equal(children.length, 2, '冷启动并发上限生效')
  children[0].emit('message', { type: 'started', sessionId: 'a' })
  assert.equal(children.length, 3)
  executor.demand('d')
  children[1].emit('message', { type: 'started', sessionId: 'b' })
  children[2].emit('message', { type: 'started', sessionId: 'c' })
  assert.equal(children.length, 3, 'maxSessions 上限生效')

  process.env.DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS = '0'
  assert.throws(() => createServerScriptExecutor({ handle: async () => {}, subscribeSignals: () => () => {}, logger: { log(){}, warn(){}, error(){} } }), RangeError)
  process.env.DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS = '1'
  process.env.DSH_TAVERN_SCRIPT_MAX_SESSIONS = '99'
  assert.throws(() => createServerScriptExecutor({ handle: async () => {}, subscribeSignals: () => () => {}, logger: { log(){}, warn(){}, error(){} } }), RangeError)
})

test('桌面隐藏标签页冷启动与空闲轮询不拉起也不续命服务端运行时；有待办或可见手机页按需拉起', async t => {
  let clock = 100_000
  const children = []
  const pagesInFront = new Map()
  const pageInFront = id => clock - (pagesInFront.get(String(id || '')) || 0) < 25_000
  let busySessions = new Set()
  let lookupWork = id => busySessions.has(id)
  const serverScripts = createServerScriptExecutor({
    handle: async (_req, res) => { res.end('{"ok":true}') },
    subscribeSignals: () => () => {},
    busy: id => busySessions.has(id),
    lingerMs: 60_000,
    reapIntervalMs: 5,
    maxSessions: 4,
    spawn: () => { const child = new FakeChild(); children.push(child); return child },
    logger: { log(){}, warn(){}, error(){} },
    now: () => clock
  })
  t.after(() => serverScripts.dispose())

  const dispatch = createTavernScriptDispatch({
    now: () => clock,
    priority: (runtimeId, sessionId) => String(runtimeId).startsWith('server-')
      ? (pageInFront(sessionId) ? 0 : 1) : (pageInFront(sessionId) ? 1 : 0)
  })
  const handlers = createTemplateHandlers({
    now: () => clock,
    pagesInFront,
    pageInFront,
    tavernScriptDispatch: dispatch,
    serverScriptsNeeded: id => lookupWork(id),
    get serverScripts() { return serverScripts },
    tavernScriptHostAdapter: {
      claimWork: (sessionId, runtimeId, ready, err, baseline) => dispatch.claimWithContext(sessionId, runtimeId, ready, err, baseline),
      releaseRuntime: (sessionId, runtimeId) => dispatch.dispose(sessionId, runtimeId)
    }
  })

  // 1) 冷启动时两个隐藏桌面标签页均空闲：不 fork 服务端运行时，且返回 active=false
  const hiddenA = await handlers.claimTavernScriptWork({ sessionId: 'tab-a', runtimeId: 'page-a', ready: false, foreground: true, pageActive: false, pageVisible: false })
  const hiddenB = await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'page-b', ready: false, foreground: true, pageActive: false, pageVisible: false })
  assert.equal(hiddenA.active, false)
  assert.equal(hiddenB.active, false)
  assert.equal(children.length, 0, '空闲隐藏桌面标签页不应启动服务端运行时')

  // 2) 活动桌面标签页切入后立即获得运行权，不启动服务端运行时
  const visibleA = await handlers.claimTavernScriptWork({ sessionId: 'tab-a', runtimeId: 'page-a', ready: true, foreground: true, pageActive: true, pageVisible: true })
  assert.equal(visibleA.active, true)
  assert.equal(children.length, 0)

  // 切到后台 10s 内保留宽限期，不中断也不 fork；超过 25s 且空闲时释放租约且不 fork
  clock += 10_000
  const graceA = await handlers.claimTavernScriptWork({ sessionId: 'tab-a', runtimeId: 'page-a', ready: true, foreground: true, pageActive: false, pageVisible: false })
  assert.equal(graceA.active, true)
  assert.equal(children.length, 0)

  clock += 20_000
  const expiredA = await handlers.claimTavernScriptWork({ sessionId: 'tab-a', runtimeId: 'page-a', ready: true, foreground: true, pageActive: false, pageVisible: false })
  assert.equal(expiredA.active, false)
  assert.equal(dispatch.status('tab-a').ready, false)
  assert.equal(children.length, 0, '宽限期过后仍空闲不应启动服务端运行时')

  // 3) 隐藏标签页出现待结算/运行中任务时按需拉起，任务结束后空闲轮询不续命，到期回收
  busySessions.add('tab-b')
  await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'page-b', ready: false, foreground: true, pageActive: false, pageVisible: false })
  assert.equal(children.length, 1, '隐藏标签页存在待办任务时应按需启动服务端运行时')
  assert.equal(children[0].sent[0].sessionId, 'tab-b')
  children[0].emit('message', { type: 'started', sessionId: 'tab-b' })

  // 服务端领取到真实事件后刷新活跃时间，随后任务结束
  await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'server-b', ready: true })
  const pendingEvent = dispatch.dispatch('tab-b', 'MESSAGE_RECEIVED', [1])
  clock += 30_000
  const claimedEvent = await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'server-b', ready: true })
  assert.equal(claimedEvent.event.name, 'MESSAGE_RECEIVED')
  dispatch.start('tab-b', claimedEvent.event.id, claimedEvent.leaseToken, 'server-b')
  dispatch.complete('tab-b', claimedEvent.event.id, [1], 'server-b', claimedEvent.leaseToken)
  await pendingEvent
  busySessions.delete('tab-b')

  // 隐藏标签页与服务端空轮询均不得续命
  clock += 40_000
  await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'page-b', ready: false, foreground: true, pageActive: false, pageVisible: false })
  await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'server-b', ready: true })
  await delay(20)
  assert.equal(serverScripts.has('tab-b'), true, '真实事件后的闲置窗口尚未到期')

  clock += 25_000
  await handlers.claimTavernScriptWork({ sessionId: 'tab-b', runtimeId: 'page-b', ready: false, foreground: true, pageActive: false, pageVisible: false })
  await delay(25)
  assert.equal(serverScripts.has('tab-b'), false, '空闲隐藏页轮询不能阻止 reaper 回收服务端运行时')

  // 4) 手机可见页（pageActive=false, pageVisible=true）纯浏览空闲时不冷启动服务端运行时，仅在有待办时按需拉起
  const idleMobile = await handlers.claimTavernScriptWork({ sessionId: 'mobile-s', runtimeId: 'phone-1', ready: false, foreground: true, pageActive: false, pageVisible: true })
  assert.equal(idleMobile.active, false)
  assert.equal(idleMobile.serverManaged, true)
  assert.equal(children.length, 1, '空闲移动端浏览历史不应冷启动服务端运行时')

  busySessions.add('mobile-s')
  const busyMobile = await handlers.claimTavernScriptWork({ sessionId: 'mobile-s', runtimeId: 'phone-1', ready: false, foreground: true, pageActive: false, pageVisible: true })
  assert.equal(busyMobile.active, false)
  assert.equal(busyMobile.serverManaged, true)
  assert.equal(children.length, 2, '移动端存在待办任务时按需拉起服务端运行时')
  assert.equal(children[1].sent[0].sessionId, 'mobile-s')
  children[1].emit('message', { type: 'started', sessionId: 'mobile-s' })

  // 移动端任务结束后，空闲轮询不能永续刷新 demandedAt，到期按 lingerMs 回收
  busySessions.delete('mobile-s')
  clock += 65_000
  await handlers.claimTavernScriptWork({ sessionId: 'mobile-s', runtimeId: 'phone-1', ready: false, foreground: true, pageActive: false, pageVisible: true })
  await delay(25)
  assert.equal(serverScripts.has('mobile-s'), false, '移动端空闲轮询不应阻止 reaper 回收服务端运行时')

  // A new event can arrive while a hidden page's claim is checking whether to yield.
  const page = { sessionId: 'tab-a', runtimeId: 'page-a', ready: true, foreground: true }
  await handlers.claimTavernScriptWork({ ...page, pageActive: true, pageVisible: true })
  clock += 26_000
  let finishLookup
  lookupWork = () => new Promise(resolve => { finishLookup = resolve })
  const hiddenClaim = handlers.claimTavernScriptWork({ ...page, pageActive: false, pageVisible: false })
  const lateEvent = dispatch.dispatch('tab-a', 'MESSAGE_RECEIVED', [3])
  finishLookup(false)
  const lateOffer = await hiddenClaim
  assert.equal(lateOffer.event.name, 'MESSAGE_RECEIVED')
  assert.equal(dispatch.start('tab-a', lateOffer.event.id, lateOffer.leaseToken, 'page-a').started, true)
  assert.equal(dispatch.complete('tab-a', lateOffer.event.id, [3], 'page-a', lateOffer.leaseToken), true)
  assert.equal((await lateEvent).handled, true)
  assert.equal(children.length, 2)
})

for (const unavailable of ['cooldown', 'capacity', 'circuit breaker']) {
  for (const pageVisible of [true, false]) {
    test(`page retains script ownership at ${unavailable} (visible: ${pageVisible})`, async t => {
      const { executor, children, advance } = harness({ maxSessions: 1, lingerMs: 600_000 })
      t.after(() => executor.dispose())
      let clock = 100_000
      let needed = false
      const pagesInFront = new Map()
      const sessionId = 'game', runtimeId = 'page'
      const pageInFront = id => clock - (pagesInFront.get(id) || 0) < 25_000
      const dispatch = createTavernScriptDispatch({
        now: () => clock,
        priority: (id, session) => Number(id.startsWith('server-') !== pageInFront(session))
      })
      const adapter = createTavernScriptHostAdapter({ resolveChat: async () => null, writeChat: async () => {},
        readCard: async () => ({}), worldBooks: {}, scriptDispatch: dispatch })
      const handlers = createTemplateHandlers({ now: () => clock, pagesInFront, pageInFront,
        tavernScriptDispatch: dispatch, tavernScriptHostAdapter: adapter, serverScripts: executor,
        serverScriptsNeeded: () => needed })
      const claim = (id = runtimeId, pageActive = false) => handlers.claimTavernScriptWork({
        sessionId, runtimeId: id, ready: true, foreground: true, pageVisible, pageActive
      })
      if (!pageVisible) {
        assert.equal((await claim(runtimeId, true)).active, true)
        clock += 26_000
      }
      assert.equal((await claim()).active, false)
      assert.equal(children.length, 0)

      if (unavailable === 'capacity') executor.demand('occupant')
      else {
        const failures = unavailable === 'cooldown' ? [sessionId] : ['a', 'b', 'c']
        for (const id of failures) {
          executor.demand(id)
          children.at(-1).emit('message', { type: 'failed', error: 'simulated boot failure' })
        }
      }
      const before = children.length
      needed = true
      const fallback = await claim()
      assert.equal(fallback.active, true)
      assert.equal(fallback.serverManaged, undefined)
      assert.equal(children.length, before)

      const event = dispatch.dispatch(sessionId, 'MESSAGE_RECEIVED', [1])
      const offer = await claim()
      assert.equal(offer.event.name, 'MESSAGE_RECEIVED')
      const lease = { sessionId, runtimeId, eventId: offer.event.id, leaseToken: offer.leaseToken }
      assert.equal((await handlers.startTavernScriptWork(lease)).started, true)

      if (unavailable === 'capacity') executor.stop('occupant')
      if (unavailable === 'cooldown') advance(300_000)
      // Even if headless capacity returns now, the in-flight page event stays on its lease.
      assert.equal((await claim()).active, true)
      assert.equal((await claim('server-game')).event, null)
      assert.equal((await handlers.completeTavernHelperEvent({ ...lease, args: [1] })).completed, true)
      assert.equal((await event).handled, true)
      assert.equal((await handlers.completeTavernHelperEvent(lease)).completed, true)
      assert.equal((await handlers.startTavernScriptWork(lease)).started, false)

      if (unavailable === 'circuit breaker') {
        assert.equal((await claim()).active, true)
        assert.equal(children.length, before)
        return
      }
      const delegated = await claim()
      assert.equal(delegated.active, false)
      assert.equal(delegated.serverManaged, pageVisible ? true : undefined)
      assert.equal(children.length, before + 1)
      assert.equal((await claim('server-game')).active, true)
      const next = dispatch.dispatch(sessionId, 'MESSAGE_RECEIVED', [2])
      assert.equal((await claim()).event, null)
      const serverOffer = await claim('server-game')
      const serverLease = { sessionId, runtimeId: 'server-game', eventId: serverOffer.event.id, leaseToken: serverOffer.leaseToken }
      assert.equal((await handlers.startTavernScriptWork(serverLease)).started, true)
      assert.equal((await handlers.completeTavernHelperEvent(serverLease)).completed, true)
      assert.equal((await next).handled, true)
    })
  }
}

test('isServerScriptSessionBusy 仅对脚本/MVU 相关工作返回 true，忽略标题/润色/候选等无关后台任务', async () => {
  const base = {
    dispatchStatus: () => ({ busy: false }),
    readState: async () => ({ id: 'c1', cardPath: 'cards/a.json' }),
    pendingMvuSettlement: () => null,
    backgroundActivity: () => ({ phase: 'idle', busy: false, role: '' }),
    foregroundRunning: () => false,
    hasCardScripts: async () => false
  }
  assert.equal(await isServerScriptSessionBusy('s1', base), false)
  for (const role of ['candidate', 'polish', 'game-title', 'plugin-task', 'character-design']) {
    assert.equal(await isServerScriptSessionBusy('s1', {
      ...base,
      backgroundActivity: () => ({ phase: 'running', busy: true, role })
    }), false, `后台任务 ${role} 不应触发或保活卡脚本运行时`)
  }
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, foregroundRunning: () => true }), false, '无脚本普通卡的前台回合不应拉起卡脚本运行时')
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, foregroundRunning: () => true, hasCardScripts: async () => true }), true)
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, backgroundActivity: () => ({ phase: 'pending', busy: false, role: 'settlement' }) }), true)
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, readState: async () => ({ mvu: { enabled: true, owner: 'official', openingInitialization: { status: 'pending' } } }) }), true)
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, pendingMvuSettlement: () => ({ hasSubmission: true, prepared: false }) }), true)
  assert.equal(await isServerScriptSessionBusy('s1', { ...base, dispatchStatus: () => ({ busy: true }) }), true)
})

test('tavernScriptDispatch 在无就绪运行时派发事件时触发 onUnavailableDispatch 按需唤醒', async () => {
  const demanded = []
  const dispatch = createTavernScriptDispatch({
    onUnavailableDispatch: sessionId => demanded.push(sessionId)
  })
  const result = await dispatch.dispatch('mobile-1', 'MESSAGE_RECEIVED', [1])
  assert.equal(result.unavailable, true)
  assert.deepEqual(demanded, ['mobile-1'])
})
