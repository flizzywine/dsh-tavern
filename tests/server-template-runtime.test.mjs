import test from 'node:test'
import assert from 'node:assert/strict'
import { createServerTemplateRuntime } from '../tavern-plugin/lib/domain/server-template-runtime.js'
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

test('readOnlyBatch renderMany refreshes host state once and matches per-entry semantics', async t => {
  const { engine, state, calls } = fixture(t)
  const settings = state('s').environment.extension_settings
  settings.variables.global = { route: 'start' }
  const entries = [
    { uid: 0, disable: false, comment: 'Entry 0', order: 1, key: [], keysecondary: [], content: 't0' },
    { uid: 1, disable: true, comment: 'Entry 1', order: 2, key: [], keysecondary: [], content: 't1' }
  ]
  state('s').environment.worldbooks.book.entries = Object.fromEntries(entries.map(e => [e.uid, e]))

  const items = [
    { randomRef: 'e0', template: '<% setvar("route", "step1", { scope: "global" }); await activewi("book", 1, true); %>A:<%= getvar("route", { scope: "global" }) %>' },
    { randomRef: 'e1', template: '<% setvar("route", "broken", { scope: "global" }); throw new Error("boom"); %>' },
    { randomRef: 'e2', template: 'B:<%= getvar("route", { scope: "global" }) %>:<%= Math.floor(Math.random() * 10000) %>' },
    { randomRef: 'e3', template: 'C:<%= getvar("route", { scope: "global" }) %>' }
  ]
  const baseContext = {
    scopes: { global: { route: 'start' }, local: {}, initial: {}, message: {} },
    randomSeed: 'seed-readonly-batch',
    captureScopeChanges: true,
    worldBookEntries: entries.map(e => ({ uid: e.uid, id: String(e.uid), ref: `entry:${e.uid}`, world: 'book' }))
  }

  // Warm the worker so initialization RPCs are excluded from both counts.
  await engine.render('warm')

  const baselineStart = calls.length
  const baseline = await engine.renderProjections(items, { ...baseContext, readOnlyBatch: false })
  const baselineCalls = calls.slice(baselineStart)
  const baselineStateReads = baselineCalls.filter(c => c.method === 'getFullPromptTemplateState').length
  assert.equal(baselineStateReads, items.length)

  const fastStart = calls.length
  const fast = await engine.renderProjections(items, { ...baseContext, readOnlyBatch: true })
  const fastCalls = calls.slice(fastStart)
  const fastStateReads = fastCalls.filter(c => c.method === 'getFullPromptTemplateState').length
  assert.equal(fastStateReads, 1)
  assert.equal(fastCalls.filter(c => c.method.startsWith('saveFullPromptTemplate')).length, 0)

  // Every entry's output, scopeChanges, activationRequests, randomCalls, and error isolation match identically.
  assert.deepEqual(fast, baseline)
  assert.equal(fast[0].ok, true)
  assert.equal(fast[0].text, 'A:step1')
  assert.equal(fast[1].ok, false)
  assert.equal(fast[2].ok, true)
  assert.match(fast[2].text, /^B:step1:\d+$/)
  assert.equal(fast[3].text, 'C:step1')
})
