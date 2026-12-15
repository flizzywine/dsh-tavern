import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServerTemplateRuntime, resolveTemplateWorkerReadAllowList } from '../tavern-plugin/lib/domain/server-template-runtime.js'
import { createServerScriptExecutor } from '../tavern-plugin/lib/domain/server-script-executor.js'
import { buildSandboxedWorkerSpawnOptions } from '../tavern-plugin/lib/domain/sandbox-worker-exec.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'

function fixture(t, options = {}) {
  const snapshots = new Map(), calls = [], journals = new Map()
  function state(id) {
    if (!snapshots.has(id)) snapshots.set(id, {
      state: { sessionId: id, chatId: id, stateRevision: 0, lifecycleRevision: 0, chat: [], chat_metadata: { variables: {} } },
      environment: { name1: '你', name2: 'Test', this_chid: '0', characters: [{name:'Test',mes_example:'',description:'',personality:'',scenario:'',data:{name:'Test',extensions:{world:'book'}}}],
        extension_settings: { regex: [], variables: { global: {} }, EjsTemplate: { enabled: true } },
        world_names: ['book'], selected_world_info: [], worldbooks: { book: { entries: {} } }, dsh: { model: 'first', regexScripts: [] } }
    })
    return snapshots.get(id)
  }
  const runtime = createServerTemplateRuntime({ ...options, store: { readJson: async path => journals.get(path), writeJson: async (path, value) => journals.set(path, structuredClone(value)) }, rpc: async (method, args) => {
    calls.push({method,args:structuredClone(args)})
    await options.beforeRpc?.(method,args)
    const current = state(args.sessionId)
    if (method === 'getFullPromptTemplateState') return structuredClone(current)
    if (method === 'getPromptTemplateHistory' && options.readHistory) return options.readHistory(args)
    if (method === 'saveFullPromptTemplateSettings') { current.environment.extension_settings.EjsTemplate = structuredClone(args.settings); return {updated:true,settings:args.settings} }
    if (method === 'saveFullPromptTemplateGlobals') { current.environment.extension_settings.variables.global = structuredClone(args.variables); return {updated:true,variables:args.variables} }
    if (method === 'saveFullPromptTemplateState') { current.state=structuredClone(args.state); return {updated:true,state:args.state} }
    if (method === 'countFullTemplateTokens') return {tokens:args.text.length}
    // Read-only bound worldbook for TavernHelper probes in card EJS.
    if (method === 'getFullTemplateWorldbook') return {worldbook:{name:'主线',entries:[{name:'配角',enabled:true},{name:'可选剧情',enabled:true}]}}
    throw Error(method)
  } })
  t.after(() => runtime.dispose())
  return { runtime, state, calls, journals, engine: runtime.forSession('s') }
}

test('cancellation rejects running and queued work without replay', async t => {
  const {engine,runtime} = fixture(t)
  await engine.render('warm')
  const pending=Promise.allSettled([engine.render('<% await new Promise(r => setTimeout(r,30000)) %>'),engine.render('<% window.mustNotRun=true %>')])
  setTimeout(()=>runtime.cancel('s'),50)
  assert.deepEqual((await pending).map(r=>r.status),['rejected','rejected'])
  assert.equal((await engine.render('<%= typeof window.mustNotRun %>')).text,'undefined')
})

test('no agent turn end cancels the shared template process another task is rendering in', async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  let armed = false
  const {engine} = fixture(t,{beforeRpc:async method=>{
    if (armed && method === 'getFullPromptTemplateState') { entered.resolve(); await release.promise }
  }})
  await engine.render('warm')
  armed = true
  const pending = engine.render('settled')
  await entered.promise
  const hooks = new Map()
  registerTurnLifecycleHooks({ctx:{on:(name,fn)=>hooks.set(name,fn)},
    backgroundAgentRunner:{owns:id=>id==='director',requestContext:()=>({parentSessionId:'s',task:'stage-director'})},
    clearRuntimePresetRequestState:()=>{},userMessageForTurn:()=>null,contentText:()=>''})
  // The background director and the game's own foreground turn both end while settlement still renders.
  await hooks.get('agent/turn-stopping')({agent:{session:{id:'director'}},turn:1})
  await hooks.get('agent/turn-stopping')({agent:{session:{id:'s'}},turn:1})
  release.resolve()
  assert.equal((await pending).text,'settled')
  assert.equal((await engine.render('still-alive')).text,'still-alive')
})

test('child cannot inherit host secret env or write arbitrary files', async t => {
  const {engine} = fixture(t)
  process.env.TAVERN_TEST_SECRET='do-not-inherit'
  t.after(()=>delete process.env.TAVERN_TEST_SECRET)
  // Host functions are deliberately probed: jsdom is not a security sandbox.
  const result=await engine.render('<%= structuredClone.constructor("return process")().env.TAVERN_TEST_SECRET || "absent" %>')
  assert.equal(result.text,'absent')
  const denied=await engine.render('<% const p=structuredClone.constructor("return process")(); const fs=p.getBuiltinModule("fs"); fs.writeFileSync("/tmp/template-escape-test","bad") %>')
  assert.equal(denied.ok,false)
  assert.match(denied.error,/Access to this API has been restricted|access denied/i)
})

test('bounded process pool queues concurrent chats instead of failing the fifth chat', async t => {
  const {runtime}=fixture(t,{maxSessions:1})
  const results=await Promise.all(['a','b','c'].map(id=>runtime.forSession(id).render('<% await new Promise(r=>setTimeout(r,20)) %>'+id)))
  assert.deepEqual(results.map(r=>r.text),['a','b','c'])
})

test('foreground replays batched template changes for entries activated on a later pass', async t => {
  const { engine, state } = fixture(t)
  const settings = state('s').environment.extension_settings
  settings.variables.global = { route: 'initial' }
  const entries = [
    { constant: true, position: 0, content: '<% setvar("route", "updated", { scope: "global" }); await activewi("book", 1, true); %>controller' },
    { enabled: false, position: 4, depth: 0, content: 'Later <%= getvar("route", { scope: "global" }) %>' },
    { constant: true, position: 1, content: 'First <%= getvar("route", { scope: "global" }) %>' },
    { constant: true, position: 1, content: 'Static lore' }
  ].map((entry, uid) => ({ enabled: true, order: 100, ...entry, sourceUid: uid, ref: `entry:${uid}`, title: `Lore ${uid}` }))
  state('s').environment.worldbooks.book.entries = Object.fromEntries(entries.map(entry => [entry.sourceUid, {
    uid: entry.sourceUid, disable: !entry.enabled, comment: entry.title, order: entry.order, key: [], keysecondary: [], content: entry.content
  }]))
  let batches = 0
  const project = createForegroundWorldbook({
    bound: async () => ({ view: { entries, displayName: 'book' } }),
    runtime: async () => ({ ...engine, renderProjections: (...args) => { batches++; return engine.renderProjections(...args) } }),
    globalVariables: async () => ({ route: 'initial' }), templateSettings: async () => settings.EjsTemplate
  })
  const request = { requestKey: 'batch', chat: { id: 's', sessionId: 's', messages: [] }, card: { name: 'Test' } }
  const result = await project(request)
  assert.equal(result.error, null)
  assert.equal(batches, 1)
  assert.deepEqual(result.renderedEntries.map(entry => entry.text).sort(), ['First updated', 'Later updated', 'controller'])
  settings.EjsTemplate.generate_enabled = false
  const disabled = await project({ ...request, chat: { ...request.chat, worldBookVirtualState: result.virtualState } })
  assert.equal(disabled.error, null)
  assert.equal(disabled.staticPrefix, 'Static lore')
  assert.deepEqual(disabled.renderedEntries, [])
  assert.deepEqual(disabled.virtualState.entries, {})
  assert.equal(batches, 1)
})

test('display worker failures preserve bounded redacted stderr without replay or false OOM claims', async t => {
  const diagnostics = []
  const { engine, runtime, journals } = fixture(t, { onDiagnostic: value => diagnostics.push(value) })
  await assert.rejects(engine.renderProjection('<% const p=structuredClone.constructor("return process")();await new Promise(resolve=>p.stderr.write("x".repeat(20000)+"\\nfixture crash\\nAuthorization: Bearer fake-worker-secret\\n",resolve));p.exit(42) %>'), error => {
    assert.equal(error.code, 'FULL_TEMPLATE_WORKER_EXIT')
    return true
  })
  assert.equal(diagnostics.length, 1)
  assert.equal(diagnostics[0].outOfMemory, false)
  assert.equal(diagnostics[0].exitCode, 42)
  assert.match(diagnostics[0].stderr, /fixture crash/)
  assert.ok(diagnostics[0].stderr.length <= 8192, 'stderr remains bounded even when the worker floods it')
  assert.doesNotMatch(diagnostics[0].stderr, /fake-worker-secret/)
  assert.match(diagnostics[0].stderr, /REDACTED/)
  const journal = [...journals.values()].at(-1)
  assert.equal(journal.transient, true)
  assert.equal(journal.phase, 'interrupted')
  assert.equal((await runtime.inspect('s')).task.workerDiagnostic.exitCode, 42)
})

// Card world entries probe their own worldbook via TavernHelper before rendering.
test('worldbook templates can read the bound worldbook through read-only TavernHelper calls', async t => {
  const {engine,calls} = fixture(t)
  const template = '<%_ var active = false; var name = await window.TavernHelper.getCharWorldbookNames(\'current\').primary; var entries = await window.TavernHelper.getWorldbook(name); for (var i = 0; i < entries.length; i++) if (entries[i].name === \'可选剧情\' && entries[i].enabled) active = true; _%>城市<%= active ? \'+剧情\' : \'\' %>|<%= name %>|<%= typeof getWorldbook %>'
  const result = await engine.render(template)
  // Before the first read the primary name is the host alias "current"; afterwards the real name.
  assert.equal(result.text, '城市+剧情|current|function')
  assert.equal((await engine.render('<%= window.TavernHelper.getCharWorldbookNames().primary %>')).text, '主线')
  assert.ok(calls.some(call => call.method === 'getFullTemplateWorldbook' && call.args.name === 'current'))
})

test('renderMany refreshes once for a successful batch without host writes', async t => {
  const { engine, calls } = fixture(t)
  const items = [
    { randomRef: 'controller', template: '<% setvar("route", "updated", { scope: "global" }); %>controller' },
    { randomRef: 'reader', template: '<%= getvar("route", { scope: "global" }) %>:<%= Math.floor(Math.random() * 10000) %>' },
    { randomRef: 'last', template: '<%= getvar("route", { scope: "global" }) %>' }
  ]
  const context = {
    scopes: { global: { route: 'initial' }, local: {}, initial: {}, message: {} },
    randomSeed: 'render-many-regression',
    captureScopeChanges: true
  }

  await engine.render('warm')
  const start = calls.length
  const results = await engine.renderProjections(items, context)
  const batchCalls = calls.slice(start)

  assert.equal(batchCalls.filter(call => call.method === 'getFullPromptTemplateState').length, 1)
  assert.equal(batchCalls.some(call => call.method.startsWith('saveFullPromptTemplate')), false)
  assert.deepEqual(results.map(result => result.ok), [true, true, true])
  assert.deepEqual(results[0].scopeChanges, [{ op: 'set', path: ['global', 'route'], value: 'updated' }])
  assert.match(results[1].text, /^updated:\d+$/)
  assert.equal(results[1].randomCalls, 1)
  assert.equal(results[2].text, 'updated')
  assert.deepEqual(await engine.renderProjections(items, context), results)
})

test('renderMany refreshes before the next entry after a host write', async t => {
  const { engine, state, calls } = fixture(t)
  const items = [
    { template: '<% setvar("route", "saved", { scope: "global" }); await window.SillyTavern.getContext().saveSettingsDebounced(); %>writer' },
    { template: '<%= getvar("route", { scope: "global" }) %>' },
    { template: 'last' }
  ]

  await engine.render('warm')
  const start = calls.length
  const results = await engine.renderProjections(items)

  assert.deepEqual(results.map(result => result.text), ['writer', 'saved', 'last'])
  assert.equal(state('s').environment.extension_settings.variables.global.route, 'saved')
  assert.deepEqual(calls.slice(start).map(call => call.method).filter(method =>
    method === 'getFullPromptTemplateState' || method.startsWith('saveFullPromptTemplate')), [
    'getFullPromptTemplateState', 'saveFullPromptTemplateGlobals', 'saveFullPromptTemplateSettings', 'getFullPromptTemplateState'
  ])
})

test('renderMany refreshes after a failed entry and preserves the preceding successful scopes', async t => {
  const { engine, state, calls } = fixture(t)
  state('s').state.chat_metadata.marker = 'from-host'
  const items = [
    { template: '<% setvar("route", "updated", { scope: "global" }); %>controller' },
    { template: '<% setvar("route", "broken", { scope: "global" }); window.SillyTavern.getContext().chat_metadata.marker = "leaked"; throw new Error("broken entry"); %>' },
    { template: '<%= getvar("route", { scope: "global" }) %>:<%= window.SillyTavern.getContext().chat_metadata.marker %>' },
    { template: 'last' }
  ]
  const context = { scopes: { global: { route: 'initial' }, local: {}, initial: {}, message: {} } }

  await engine.render('warm')
  const start = calls.length
  const results = await engine.renderProjections(items, context)
  const batchCalls = calls.slice(start)

  assert.equal(batchCalls.filter(call => call.method === 'getFullPromptTemplateState').length, 2)
  assert.equal(batchCalls.some(call => call.method.startsWith('saveFullPromptTemplate')), false)
  assert.deepEqual(results.map(result => result.ok), [true, false, true, true])
  assert.match(results[1].error, /broken entry/)
  assert.equal(results[2].text, 'updated:from-host')
})

test('模板运行时冷启动默认串行排队，前台渲染优先于后台同步，取消立即释放等待', async t => {
  const spawned = []
  class FakeTemplateChild extends EventEmitter {
    constructor() {
      super()
      this.stderr = { setEncoding() {}, on() {} }
      this.stdio = [null, null, null, null, null]
      this.sent = []
      this.killed = false
    }
    send(message, cb) {
      this.sent.push(message)
      if (cb) cb()
      if (message.type !== 'initialize') {
        queueMicrotask(() => this.emit('message', { type: 'result', id: message.id, result: { ok: true, op: message.operation || message.type } }))
      }
      return true
    }
    finishInit() {
      const init = this.sent.find(m => m.type === 'initialize')
      this.emit('message', { type: 'result', id: init.id, result: true })
    }
    kill() { this.killed = true; return true }
  }
  const runtime = createServerTemplateRuntime({
    rpc: async () => ({}),
    maxSessions: 4,
    spawn: () => { const c = new FakeTemplateChild(); spawned.push(c); return c }
  })
  t.after(() => runtime.dispose())

  const p1 = runtime.synchronize('s1')
  const p2 = runtime.synchronize('s2')
  const p3 = runtime.forSession('s3').render('hello')
  const p4 = runtime.synchronize('s4')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(spawned.length, 1, '一次只冷启动一个模板子进程')
  assert.equal(spawned[0].sent[0].sessionId, 's1')

  // 取消排队中的 s4 应立即报错，不会等冷启动
  runtime.cancel('s4')
  await assert.rejects(p4, /已取消/)

  // s1 初始化完成后，前台 render(s3) 优先于后台 synchronize(s2) 启动
  spawned[0].finishInit()
  await p1
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(spawned.length, 2)
  assert.equal(spawned[1].sent[0].sessionId, 's3')

  spawned[1].finishInit()
  assert.equal((await p3).ok, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(spawned.length, 3)
  assert.equal(spawned[2].sent[0].sessionId, 's2')
  spawned[2].finishInit()
  assert.equal((await p2).ok, true)
})

test('模板运行时环境变量可配置 maxSessions、idleMs 与冷启动并发并校验范围', async t => {
  const keys = ['DSH_TAVERN_TEMPLATE_MAX_SESSIONS', 'DSH_TAVERN_TEMPLATE_IDLE_MS', 'DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS']
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  t.after(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  process.env.DSH_TAVERN_TEMPLATE_MAX_SESSIONS = '3'
  process.env.DSH_TAVERN_TEMPLATE_IDLE_MS = '10000'
  process.env.DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS = '2'
  const spawned = []
  class FakeChild extends EventEmitter {
    constructor() { super(); this.stderr = { setEncoding() {}, on() {} }; this.stdio = [null, null, null, null, null]; this.sent = [] }
    send(message, cb) { this.sent.push(message); if (cb) cb(); return true }
    kill() { return true }
  }
  const runtime = createServerTemplateRuntime({ rpc: async () => ({}), spawn: () => { const c = new FakeChild(); spawned.push(c); return c } })
  t.after(() => runtime.dispose())
  void runtime.synchronize('a').catch(() => {})
  void runtime.synchronize('b').catch(() => {})
  void runtime.synchronize('c').catch(() => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(spawned.length, 2, '冷启动并发上限应按环境变量生效')

  process.env.DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS = '0'
  assert.throws(() => createServerTemplateRuntime({ rpc: async () => ({}) }), RangeError)
  process.env.DSH_TAVERN_TEMPLATE_MAX_SESSIONS = '99'
  process.env.DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS = '1'
  assert.throws(() => createServerTemplateRuntime({ rpc: async () => ({}) }), RangeError)
})

test('resolveTemplateWorkerReadAllowList 解析跨目录软链依赖真实路径、去重、跳过无效链接且不扩大权限范围', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-template-allow-fs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const pluginDir = join(root, 'plugin')
  const realModulesDir = join(root, 'real-node-modules')
  const linkedModulesDir = join(pluginDir, 'node_modules')
  const externalStore = join(root, 'external-runtime', 'node_modules')
  const externalWs = join(externalStore, 'ws')
  const externalScoped = join(externalStore, '@scope', 'pkg')
  const unrelatedSibling = join(externalStore, 'secret-sibling')
  const internalPnpmPkg = join(realModulesDir, '.pnpm', 'foo@1.0.0', 'node_modules', 'foo')

  mkdirSync(pluginDir, { recursive: true })
  mkdirSync(join(realModulesDir, '@scope'), { recursive: true })
  mkdirSync(internalPnpmPkg, { recursive: true })
  mkdirSync(externalWs, { recursive: true })
  mkdirSync(externalScoped, { recursive: true })
  mkdirSync(unrelatedSibling, { recursive: true })

  symlinkSync(realModulesDir, linkedModulesDir, 'dir')
  symlinkSync(externalWs, join(realModulesDir, 'ws'), 'dir')
  symlinkSync(externalWs, join(realModulesDir, 'ws-dup'), 'dir')
  symlinkSync(externalScoped, join(realModulesDir, '@scope', 'pkg'), 'dir')
  symlinkSync(internalPnpmPkg, join(realModulesDir, 'foo'), 'dir')
  symlinkSync(join(root, 'does-not-exist'), join(realModulesDir, 'broken-link'), 'dir')

  const allowed = resolveTemplateWorkerReadAllowList([pluginDir], [linkedModulesDir])
  const realWs = realpathSync(externalWs)
  const realScoped = realpathSync(externalScoped)
  const realModules = realpathSync(realModulesDir)
  const realInternal = realpathSync(internalPnpmPkg)
  const realExternalStore = realpathSync(externalStore)
  const realUnrelated = realpathSync(unrelatedSibling)

  assert.ok(allowed.includes(realpathSync(pluginDir)))
  assert.ok(allowed.includes(realModules))
  assert.ok(allowed.includes(realWs))
  assert.ok(allowed.includes(realScoped))
  assert.equal(allowed.filter(p => p === realWs).length, 1, '重复软链目标应去重')
  assert.ok(!allowed.includes(realInternal), '已在 modules 目录内的内部软链无需冗余追加')
  assert.ok(!allowed.includes(realExternalStore), '不应放宽到整个外部父目录')
  assert.ok(!allowed.includes(realUnrelated), '不应放宽到外部无关同级目录')
})

test('server-script-executor 复用共享沙箱参数并包含软链解析后的 --allow-fs-read', async () => {
  const captured = []
  const fakeSpawn = (scriptPath, args, options) => {
    captured.push({ scriptPath, args, options })
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stderr.setEncoding = () => {}
    child.connected = false
    child.send = () => {}
    child.kill = () => {}
    queueMicrotask(() => child.emit('message', { type: 'started' }))
    return child
  }
  const executor = createServerScriptExecutor({
    spawn: fakeSpawn,
    handle: () => {},
    subscribeSignals: () => () => {},
    logger: { log() {}, warn() {}, error() {} },
  })
  executor.demand('s-script-allow')
  await new Promise(resolve => setTimeout(resolve, 10))
  executor.dispose()
  assert.equal(captured.length, 1)
  const execArgv = captured[0].options.execArgv
  assert.ok(execArgv.includes('--experimental-vm-modules'))
  assert.ok(execArgv.some(arg => arg === '--permission' || arg === '--experimental-permission'))
  const allowArgs = execArgv.filter(arg => arg.startsWith('--allow-fs-read='))
  assert.ok(allowArgs.length >= 2, '应包含插件目录与模块目录的 --allow-fs-read')
  const built = buildSandboxedWorkerSpawnOptions({ baseDirs: [], moduleDirs: [], heapMb: 128, extraExecArgv: ['--no-warnings'] })
  assert.ok(built.execArgv.includes('--no-warnings'))
  assert.ok(built.execArgv.includes('--max-old-space-size=128'))
})
