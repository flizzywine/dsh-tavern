import { existsSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveAgentCompaction, compactNativePlayIfNeeded, inject as relayInject } from '../tavern-plugin/lib/agent-compaction.js'
import { compactWholeTurnsNow } from '../tavern-plugin/lib/domain/whole-turn-maintenance.js'
import { pathToFileURL } from 'node:url'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { createAutoCompaction, installCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { readHostSessionEvents, withHostAgent, withHostSession } from '../tavern-plugin/lib/host/sessions.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'
const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }

test('registered round strategies dispatch real story and clerk summaries independently', native, async t => {
  const { createTavernPluginApi } = await import('../tavern-plugin/lib/plugin-api.js')
  const { createBackgroundAgentSessions, executeBackgroundCompaction } = await import('../tavern-plugin/lib/background-agent-sessions.js')
  const { installTavernCompaction } = await import('../tavern-plugin/lib/host/compaction.js')
  const { createPlayHandlers } = await import('../tavern-plugin/lib/rpc/play.js')
  const boot = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', boot))
  const { CommandRuntime } = await import(new URL('../../dsh-commands/lib/index.js', boot))
  const command = await import(new URL('../../dsh-command-compact/lib/index.js', boot))
  let ctx, compaction
  const requests = []
  const fixture = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    setupHost(value) {
      ctx = value
      new BasicCompactionEngine(ctx, { auto: false })
      new CommandRuntime(ctx)
      command.apply(ctx)
    },
    beforeModelRequest(input) { if (input.purpose === 'compaction') requests.push(input.sessionId) },
  })
  t.after(() => fixture.dispose())
  const gameId = 'scene-parent', clerk = 'strategy-clerk', owner = 'strategy-fixture'
  const agent = ctx.agents.get(gameId), selection = { provider: 'scene-fixture', model: 'fixture-text' }
  const round = turn => [{ role: 'user', turn, text: '继续' }, { role: 'assistant', turn, text: ('剧情 ' + turn + '。').repeat(150) }]
  let chat = { id: 'game', mode: 'story', sessionId: gameId, messages: [1, 2, 3].flatMap(round),
    timeline: { branchId: 'main', participants: { background: { sessionId: clerk } } } }
  const api = createTavernPluginApi({
    resolveGame: async id => id === gameId ? { sessionId: id, chatId: chat.id } : null,
    runningUserPlugins: new Map([[owner, { runtimeName: owner, origin: 'global' }]]),
  })
  const caller = Object.assign(Object.create(api.service), { ctx: { fiber: { name: owner } } })
  let policy = { foreground: { mode: 'rounds', rounds: 1 }, background: { mode: 'rounds', rounds: 2 } }
  const revoke = caller.compactionPolicy({ resolve: () => policy })
  t.after(revoke)
  const backgroundAgentRunner = createBackgroundAgentSessions({
    agents: ctx.agents, id: () => clerk, resolveModelSelection: async () => selection,
    async compactAgent(agent, signal) {
      await compaction.configureAgentCompaction(agent)
      return executeBackgroundCompaction(agent, signal)
    },
  }, { setup: () => () => {}, async execute({ agent }) {
    for (let turn = 1; turn <= 3; turn++) {
      agent.followup({ id: 'clerk-' + turn, role: 'user', content: [{ type: 'text', text: ('书记事实 ' + turn + '。').repeat(150) }], source: { kind: 'human' } })
      await agent.whenIdle()
    }
  } })
  t.after(() => backgroundAgentRunner.dispose())
  await backgroundAgentRunner.run({ sessionId: gameId, task: 'settlement', persistent: true, selection })
  ctx.on('tavern/resolve-compaction', () => ctx.get('compaction'))
  const read = async id => id === gameId ? structuredClone(chat) : null
  const settings = { contextCompaction: { mode: 'manual', retainRounds: 0 } }
  compaction = installTavernCompaction(ctx, {
    getPluginApi: () => api, modelSelection: () => selection, readTavernSettings: async () => settings,
    agentRegistry: new Map(), backgroundAgentRunner, chatForSession: read,
    chatHeaderForSession: read, sessionStateForSession: read, taskStateReader: { forSession: read },
    foregroundSessionHost: { sessions: ctx.sessions, agents: ctx.agents }, wholeReads: { allow: (_label, run) => run() },
    updateChat: async (_id, update) => { chat = update(structuredClone(chat)) ?? chat; return structuredClone(chat) },
    backgroundTasks: { activity: () => ({}), exclusive: (_id, work) => work() },
    sessionSignals: { publish() {} }, storyEvents: { emit() {} }, runtimePrompt: () => '请总结剧情。', str: String,
  })
  await compaction.autoCompaction.run(gameId, { agent })
  chat.messages.push(...round(4))
  const foreground = await compaction.autoCompaction.run(gameId, { agent })
  assert.equal(foreground.foreground.status, 'succeeded')
  assert.equal(foreground.background.status, 'skipped')
  assert.deepEqual(requests, ['tavern-compaction:' + gameId])
  assert.ok(chat.compaction?.volumes?.length)
  chat.messages.push(...round(5))
  policy = { ...policy, foreground: { mode: 'off' } }
  const background = await compaction.autoCompaction.run(gameId, { agent })
  assert.equal(background.foreground.status, 'skipped')
  assert.equal(background.background.status, 'succeeded', background.background.message)
  assert.deepEqual(requests, ['tavern-compaction:' + gameId, clerk])
  assert.ok(fixture.traceEvents(clerk).some(event => event.type === 'compaction/summary'))
  assert.equal(chat.timeline.participants.background.requiresNewSessionOnRewind, true)

  revoke()
  chat.messages.push(...round(6))
  assert.equal(await compaction.autoCompaction.run(gameId, { agent }), null, 'unload restores manual mode')
  const play = createPlayHandlers({ ...compaction, chatForSession: read, str: String })
  const { result } = await play.runCompaction({ sessionId: gameId })
  assert.equal(result.foreground.status, 'succeeded')
  assert.equal(requests.filter(id => id === 'tavern-compaction:' + gameId).length, 2)
  assert.deepEqual(settings, { contextCompaction: { mode: 'manual', retainRounds: 0 } })
})

test('cold native compaction shares its configured writer and keeps it through compaction', native, async t => {
  let ctx
  const fixture = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { setupHost(value) { ctx = value } })
  t.after(() => fixture.dispose())
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  const engine = new BasicCompactionEngine(ctx, { auto: false })
  const id = 'cold-compaction'
  const agentOptions = { provider: 'scene-fixture', model: 'fixture-text' }
  const initial = await ctx.agents.create({ sessionId: id, meta: { cwd: process.cwd() }, agentOptions })
  try {
    for (let turn = 1; turn <= 3; turn++) {
      initial.agent.followup({ id: 'seed-' + turn, role: 'user', content: [{ type: 'text', text: ('dialogue-' + turn + ' ').repeat(150) }], source: { kind: 'human' } })
      await initial.agent.whenIdle()
    }
    await ctx.sessions.flush(initial.agent.session)
  } finally { await initial.dispose() }
  const setup = Promise.withResolvers(), publish = Promise.withResolvers()
  const borrowed = Promise.withResolvers(), finishBorrow = Promise.withResolvers()
  const compacting = Promise.withResolvers(), finishCompaction = Promise.withResolvers()
  let resumes = 0
  const host = { sessions: ctx.sessions, agents: ctx.agents, persistence: ctx.sessionPersistence, resume(sessionId) {
    resumes++
    return ctx.agents.resume({ resumeSessionId: sessionId, agentOptions: { ...agentOptions, model: 'default-fallback' }, async setup() {
      setup.resolve()
      await publish.promise
    } })
  } }
  const writer = await host.persistence.open(id, 'write')
  try {
    const events = await readHostSessionEvents(host, id)
    assert.equal(events.filter(event => event.type === 'turn/end').length, 3)
    assert.equal(resumes, 0)
  } finally { await writer.close() }

  const first = withHostSession(host, id, () => { borrowed.resolve(); return finishBorrow.promise })
  let compaction
  try {
    await Promise.race([setup.promise, first])
    assert.equal(ctx.agents.get(id), undefined)
    compaction = withHostAgent(host, id, async agent => {
      compacting.resolve()
      await finishCompaction.promise
      assert.equal(ctx.sessions.get(id), agent.session)
      await engine.compactNow(agent, new AbortController().signal)
    })
    publish.resolve()
    await Promise.race([Promise.all([borrowed.promise, compacting.promise]), compaction])
    finishBorrow.resolve()
    await first
    assert.equal(resumes, 1)
    assert.ok(ctx.agents.get(id))
  } finally {
    publish.resolve()
    finishBorrow.resolve()
    finishCompaction.resolve()
    await Promise.all([first, compaction])
  }
  assert.equal(ctx.agents.get(id), undefined)
  assert.ok((await readHostSessionEvents(host, id)).some(event => event.type === 'compaction/summary'))
  assert.equal(fixture.requests.at(-1).model, agentOptions.model)
})


test('two Cordis proxies install one whole-turn adapter and complete manual compaction', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  new BasicCompactionEngine(h.ctx, { auto: false })
  const { agent, session } = h.target
  for (let turn = 1; turn <= 3; turn++) {
    agent.followup({ id: 'manual-' + turn, role: 'user', content: [{ type: 'text', text: ('dialogue-' + turn + ' ').repeat(150) }], source: { kind: 'human' } })
    await agent.whenIdle()
  }
  const first = h.ctx.get('compaction'), second = h.ctx.get('compaction')
  assert.notEqual(first, second)
  let layers = 0
  const disposers = [first, second].map(engine => installCompactionPolicy(engine, (_a, _t, _s, fallback) => fallback(), {
    compactNow: (original, owner, signal, command) => {
      layers++
      return compactWholeTurnsNow(engine, original, owner, signal, command)
    }
  }))
  t.after(() => disposers.reverse().forEach(dispose => dispose?.()))
  assert.ok(await second.compactNow(agent, new AbortController().signal))
  assert.equal(layers, 1)
  assert.equal(disposers.filter(Boolean).length, 1)
  assert.ok(sessionEvents(session).some(event => event.type === 'compaction/summary'))
  assert.match(JSON.stringify(session.deriveMessages()), /dialogue-3/)
})

// root-owned fixtures alone cannot reproduce Cordis's dependency guard.
test('real Cordis: undeclared relay reproduces the tokenMeter stack; declared relay does not', native, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  new BasicCompactionEngine(h.ctx, { auto: false })
  for (const inject of [undefined, relayInject]) {
    let engine
    const mounted = Promise.withResolvers()
    const fork = h.ctx.plugin({ name: 'relay-guard-' + Boolean(inject), ...(inject ? { inject } : {}),
      apply(ctx) { engine = ctx.get('compaction'); mounted.resolve() } })
    t.after(() => fork.dispose())
    await mounted.promise
    const check = () => compactNativePlayIfNeeded(engine, h.target.agent, 'pressure', new AbortController().signal, () => null)
    if (inject) assert.equal(await check(), null)
    else await assert.rejects(check(), error => {
      assert.match(error.message, /cannot get property "tokenMeter" without inject/)
      assert.match(error.stack, /compactNativePlayIfNeeded/)
      return true
    })
  }
})


test('real background loop recovers provider overflow and retains the pending candidate request', native, async t => {
  const { compactBackgroundIfNeeded } = await import('../tavern-plugin/lib/domain/background-compaction.js')
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
  t.after(() => h.dispose())
  const boot = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', boot))
  const engine = new BasicCompactionEngine(h.ctx, { auto: true })
  let protectedRewind = false, rejectNext = false, rejected = 0
  t.after(installCompactionPolicy(engine, (agent, trigger, signal, fallback, forced) => compactBackgroundIfNeeded({
    trigger, forced, native: async () => null, pressure: async () => null
  }), { beforeRegion: async () => { protectedRewind = true } }))
  h.ctx.on('llm/stream', (request, next) => {
    if (request.purpose === 'compaction') assert.equal(protectedRewind, true)
    if (rejectNext && request.purpose !== 'compaction') {
      rejectNext = false; rejected++
      return (async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'maximum context length 1048576; requested 1089015 (705015 messages, 384000 completion)', code: 'CONTEXT_WINDOW_EXCEEDED' } } } })()
    }
    return next()
  })
  const agent = h.target.agent
  agent.followup({ id: 'old-background', role: 'user', content: [{ type: 'text', text: '已有剧情与结算。'.repeat(800) }], source: { kind: 'human' } })
  await agent.whenIdle()
  rejectNext = true
  agent.followup({ id: 'candidate', role: 'user', content: [{ type: 'text', text: '请生成本轮候选项。' }], source: { kind: 'human' } })
  await agent.whenIdle()
  const events = sessionEvents(agent.session)
  assert.equal(rejected, 1)
  assert.ok(events.some(e => e.type === 'compaction/summary'))
  assert.equal(events.filter(e => e.type === 'turn/end').at(-1).data.reason.kind, 'completed')
  const request = h.requests.filter(r => r.purpose !== 'compaction').at(-1)
  assert.match(JSON.stringify(request.messages), /请生成本轮候选项/)
})

for (const policy of [{ mode: 'manual' }, { mode: 'rounds', rounds: 100 }]) {
  test(`real foreground: ${policy.mode} schedule cannot suppress provider overflow recovery`, native, async t => {
    const { compactForegroundIfNeeded } = await import('../tavern-plugin/lib/domain/foreground-compaction.js')
    const h = await createInitializationNative(process.env.DSH_BOOT_MODULE)
    t.after(() => h.dispose())
    const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
    const engine = new BasicCompactionEngine(h.ctx, { auto: true })
    const chat = { id: 'test', mode: 'story', sessionId: h.target.session.id, messages: [] }
    const service = createAutoCompaction({
      readChat: async () => chat, updateChat: async (_id, fn) => fn(chat), policy: async () => policy,
      activity: () => { throw Error('must not wait for background settlement') },
      compact: () => { throw Error('must not enter joint maintenance') }
    })
    let rejectNext = false, rejected = 0, recorded = 0
    t.after(installCompactionPolicy(engine, (agent, trigger, signal, fallback, forced) => compactForegroundIfNeeded({
      trigger, native: () => trigger === 'context-overflow' ? fallback() : null, forced,
      pressure: async () => null, record: async () => { recorded++ },
      scheduled: () => service.run(agent.session.id, { agent, signal, openTurnCompact: forced })
    })))
    h.ctx.on('llm/stream', (request, next) => {
      if (rejectNext && request.purpose !== 'compaction') {
        rejectNext = false; rejected++
        return (async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'context length exceeded', code: 'CONTEXT_WINDOW_EXCEEDED' } } } })()
      }
      return next()
    })
    const agent = h.target.agent
    agent.followup({ id: 'old', role: 'user', content: [{ type: 'text', text: '已有剧情。'.repeat(800) }], source: { kind: 'human' } })
    await agent.whenIdle()
    rejectNext = true
    agent.followup({ id: 'new', role: 'user', content: [{ type: 'text', text: '继续本轮剧情。' }], source: { kind: 'human' } })
    await agent.whenIdle()
    const events = sessionEvents(agent.session)
    assert.equal(rejected, 1); assert.equal(recorded, 1)
    assert.ok(events.some(event => event.type === 'compaction/summary'))
    assert.equal(events.filter(event => event.type === 'turn/end').at(-1).data.reason.kind, 'completed')
    assert.match(JSON.stringify(h.requests.filter(request => request.purpose !== 'compaction').at(-1).messages), /继续本轮剧情/)
  })
}



// the live DeepSeek model's huge output allowance is not input pressure.
test('real host: 258k window / 256k output allowance does not compact a tiny foreground surface', native, async t => {
  const { compactForegroundIfNeeded } = await import('../tavern-plugin/lib/domain/foreground-compaction.js')
  const { measureForegroundPressure } = await import('../tavern-plugin/lib/domain/foreground-context-pressure.js')
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { contextWindow: 258000 })
  t.after(() => h.dispose())
  const { agent, session } = h.target
  for (let i = 0; i < 2; i++) {
    agent.followup({ id: 'tiny-' + i, role: 'user', content: [{ type: 'text', text: 'x'.repeat(6000) }], source: { kind: 'human' } })
    await agent.whenIdle()
  }
  const header = session.requestHeader()
  session.append('request/header', { header: { ...header, config: { ...header.config, maxTokens: 256000 } }, reason: 'change' })
  const { BasicCompactionEngine } = await import(new URL('../../dsh-compaction-basic/lib/index.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  const engine = new BasicCompactionEngine(h.ctx, { auto: true, thresholdRatio: 0.5 })
  const options = { agent, llm: h.ctx.llm, meter: h.ctx.tokenMeter }
  const pressure = await measureForegroundPressure(options)
  assert.ok(pressure.percent < 2 && pressure.budgetPercent > 100)
  t.after(installCompactionPolicy(engine, (owner, trigger, signal, fallback, forced) => compactForegroundIfNeeded({
    trigger, native: () => compactNativePlayIfNeeded(engine, owner, trigger, signal, fallback), forced,
    pressure: () => measureForegroundPressure({ ...options, agent: owner, signal }),
    record: () => assert.fail('no compaction expected'), scheduled: () => null
  })))
  agent.followup({ id: 'next', role: 'user', content: [{ type: 'text', text: 'continue' }], source: { kind: 'human' } })
  await agent.whenIdle()
  assert.equal(sessionEvents(session).filter(e => e.type === 'compaction/start').length, 0)
  assert.equal(h.requests.filter(r => r.purpose === 'compaction').length, 0)
  assert.equal(sessionEvents(session).filter(e => e.type === 'turn/end').at(-1).data.reason.kind, 'completed')
  t.diagnostic(JSON.stringify(pressure))
})

const retired = { provider: 'fixture-old', model: 'retired', reasoningEffort: 'high' }
const story = { provider: 'fixture-api', model: 'story', reasoningEffort: 'low' }
const clerk = { provider: 'fixture-bg', model: 'clerk', reasoningEffort: 'low' }
const dedicated = { provider: 'fixture-api', model: 'summary', reasoningEffort: 'high' }

async function compactOldGame(t, cold, mode) {
  const { createPlayHandlers } = await import('../tavern-plugin/lib/rpc/play.js')
  const { createSettingsHandlers } = await import('../tavern-plugin/lib/rpc/settings.js')
  const { createBackgroundAgentSessions, executeBackgroundCompaction } = await import('../tavern-plugin/lib/background-agent-sessions.js')
  const { installTavernCompaction } = await import('../tavern-plugin/lib/host/compaction.js')
  const { registerModelStreamHooks } = await import('../tavern-plugin/lib/hooks/model-stream.js')
  const { applyTavernSettingsPatch, presentTavernSettings } = await import('../tavern-plugin/lib/domain/tavern-settings.js')
  const { createModelCalls } = await import('../tavern-plugin/lib/domain/model-calls.js')
  const { selectSessionModel } = await import('../tavern-plugin/lib/domain/session-model-selection.js')
  const host = name => import(new URL('../../dsh-' + name + '.js', pathToFileURL(process.env.DSH_BOOT_MODULE)))
  const projection = new URL('../../dsh-api-session-controller/lib/types/model-selection-projection.js', pathToFileURL(process.env.DSH_BOOT_MODULE))
  const { installModelSelectionProjection } = existsSync(projection) ? await import(projection) : {}
  const { ApiSessionAgentController } = await host('api-session-controller/lib/types/agent')
  const { SessionCommandController } = await host('api-session-controller/lib/types/commands')
  const { BasicCompactionEngine } = await host('compaction-basic/lib/index')
  const { CommandRuntime } = await host('commands/lib/index')
  const command = await host('command-compact/lib/index')
  const { LlmAdapter } = await host('llm/lib/index')
  // Keep the host default distinct from the game's pending model and its last request.
  let ctx, defaultModel = { ...dedicated, model: 'host-default' }
  const requests = []
  const fixture = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { setupHost(value) {
    ctx = value
    installModelSelectionProjection?.(ctx)
    new CommandRuntime(ctx)
    new BasicCompactionEngine(ctx, { auto: false })
    command.apply(ctx)
  } })
  t.after(() => fixture.dispose())
  class Offline extends LlmAdapter {
    async listModels(provider) { return [story, clerk, dedicated].filter(m => m.provider === provider).map(m => ({ provider, id: m.model, name: m.model })) }
    async resolveModel(provider, model) {
      return { provider, id: model, name: model, reasoning: { efforts: ['low', 'high'].map(id => ({ id, name: id })) } }
    }
    async *stream({ sessionId, provider, model, reasoningEffort, purpose }) {
      if (purpose === 'compaction') {
        requests.push({ sessionId, provider, model, reasoningEffort })
        if (model === retired.model) throw new Error(`未配置 ${provider}/${model}`)
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter([retired.provider, story.provider, clerk.provider], new Offline())
  const agentDefaultModel = { currentSelection: () => defaultModel, async saveSelection(m) { defaultModel = m } }
  const scope = { agents: ctx.agents, sessions: ctx.sessions, llm: ctx.llm, sessionProjections: ctx.sessionProjections, agentDefaultModel,
    typert: { lookups: { configure() {} }, contexts: { configureHost() {} } } }
  const controller = { agents: new ApiSessionAgentController(scope) }
  const menu = new SessionCommandController(scope, controller.agents, process.cwd())
  async function seed({ agent }) {
    for (let turn = 1; turn <= 3; turn++) {
      agent.followup({ id: 'seed-' + turn, role: 'user', content: [{ type: 'text', text: 'old dialogue '.repeat(150) }], source: { kind: 'human' } })
      await agent.whenIdle()
    }
    await ctx.sessions.flush(agent.session)
  }
  let handle = await ctx.agents.create({ sessionId: 'story', meta: { cwd: process.cwd() }, agentOptions: retired })
  const resume = async sessionId => (handle ??= await ctx.agents.resume({ resumeSessionId: sessionId })).agent
  async function unload() { await handle.dispose(); handle = null }
  await seed(handle)
  let chat = { id: 'game', sessionId: 'story', mode: 'story', modelSetVersion: 1, backgroundModelSelection: retired,
    messages: [1, 2, 3].flatMap(turn => [{ role: 'user', turn, text: '继续。' }, { role: 'assistant', turn, text: '剧情正文'.repeat(100) }]),
    timeline: { branchId: 'main', revision: 1, participants: { background: { sessionId: 'clerk' } } } }
  let doc = applyTavernSettingsPatch({ defaultCompactionModel: dedicated, contextCompaction: { retainRounds: 1 } }, {
    modelPreset: { action: 'save', name: 'SFW', models: { 'core/foreground': story, 'core/background': clerk, 'core/compaction': null } }
  })
  const read = async id => id === chat.sessionId ? chat : undefined
  const readTavernSettings = async () => presentTavernSettings(doc)
  const updateTavernSettings = async patch => { doc = applyTavernSettingsPatch(doc, patch); return readTavernSettings() }
  const modelCalls = createModelCalls({ llm: ctx.llm, agentDefaultModel, agents: () => ctx.agents, sessionProjections: () => ctx.sessionProjections, backgroundConfigForSession: read })
  const backgroundAgentRunner = createBackgroundAgentSessions({ agents: ctx.agents, id: () => 'clerk',
    resolveModelSelection: async input => modelCalls.backgroundModelSelection(await read(input.sessionId)),
    compactAgent: async (agent, signal) => { await compact.configureAgentCompaction(agent); return executeBackgroundCompaction(agent, signal) }
  }, { setup: () => () => {}, execute: seed })
  t.after(async () => { await backgroundAgentRunner.dispose(); await handle?.dispose() })
  await backgroundAgentRunner.run({ sessionId: 'story', task: 'settlement', persistent: true, selection: retired })
  if (cold) { await backgroundAgentRunner.releaseFor('story'); await unload() }
  assert.equal(backgroundAgentRunner.owns('clerk'), !cold)
  // The direct-switch case opens a game with an explicit background choice already saved.
  if (mode === 'direct') chat.backgroundModelSelection = clerk
  const deps = { ...modelCalls, agentRegistry: ctx.agents, sessionStore: ctx.sessions, agentDefaultModel, backgroundAgentRunner, backgroundConfigForSession: read,
    foregroundSessionHost: { sessions: ctx.sessions, agents: ctx.agents }, readTavernSettings, chatForSession: read, chatHeaderForSession: read,
    sessionStateForSession: read, taskStateReader: { forSession: read }, wholeReads: { allow: (_reason, run) => run() },
    updateChat: async (_id, change) => { chat = change(structuredClone(chat)) || chat; return chat },
    backgroundTasks: { activity: () => ({}), exclusive: (_id, run) => run() }, sessionSignals: { publish() {} }, storyEvents: { emit() {} },
    getPluginApi: () => null, runtimePrompt: () => '请总结剧情。', str: value => String(value ?? '') }
  const compact = installTavernCompaction(ctx, deps)
  ctx.on('tavern/resolve-compaction', () => ctx.get('compaction'))
  registerModelStreamHooks({ ...deps, ctx, compactionModel: async () => doc.defaultCompactionModel,
    foregroundStrategies: { projectRequest: () => null, completeRequest() {} }, requestCoordinates: new Map(), modelRequestLog: { list: async () => [], record: async () => null } })
  const play = createPlayHandlers({ ...deps, ...compact })
  const settings = createSettingsHandlers({ ...deps, llm: ctx.llm, updateTavernSettings, slotDeclarations: async () => [],
    groupOfMode: () => 'play', modelSelectionChanged() {}, async selectStoryModel(sessionId, selection) {
      const agent = await resume(sessionId)
      selectSessionModel({ agent, controller, selection })
      await ctx.sessions.flush(agent.session)
    } })
  const id = doc.modelPresets[0].id
  const target = { sessionId: 'story' }
  let previous
  if (mode === 'direct' || mode === 'dedicated') {
    const global = await settings.applyModelPreset({ id })
    assert.equal(global.game, null)
    assert.deepEqual(global.settings.defaultForegroundModel, story)
    assert.deepEqual(global.settings.defaultBackgroundModel, clerk)
    assert.equal(global.settings.defaultCompactionModel, null)
    await resume('story')
    assert.deepEqual(modelCalls.modelSelection('story'), retired)
    if (mode === 'dedicated') {
      assert.deepEqual(chat.backgroundModelSelection, retired)
      previous = (await play.runCompaction(target)).result
      assert.equal(previous.status, 'failed')
      assert.deepEqual(requests.map(r => r.model), [retired.model, retired.model])
      requests.length = 0
    }
  }
  if (mode === 'direct') await menu.selectModel({ ...target, ...story })
  else {
    const result = await settings.applyModelPreset({ ...target, id })
    assert.ok(result.game)
    assert.equal(result.settings.defaultCompactionModel, null)
  }
  assert.deepEqual(chat.backgroundModelSelection, clerk)
  assert.deepEqual(modelCalls.modelSelection('story'), story)
  assert.equal(handle.agent.session.requestHeader().config.model, retired.model)
  if (mode === 'unloaded') await unload()
  if (mode === 'dedicated') await updateTavernSettings({ defaultCompactionModel: dedicated })
  const { result } = await play.runCompaction(target)
  const { state } = await play.compactionStatus(target)
  assert.notEqual(result.id, previous?.id)
  assert.equal(state.operation.id, result.id)
  t.diagnostic(JSON.stringify({ previous: previous?.id, id: result.id, requests, warning: state.warning }))
  assert.deepEqual(requests.sort((a, b) => a.sessionId.localeCompare(b.sessionId)), [
    { sessionId: 'clerk', ...clerk },
    { sessionId: 'tavern-compaction:story', ...(mode === 'dedicated' ? dedicated : story) }
  ])
  assert.equal(result.status, 'completed')
  assert.equal(state.warning, '')
}

for (const cold of [false, true]) {
  for (const mode of ['apply', 'direct', 'dedicated', 'unloaded']) {
    test(`manual compact before another turn: ${cold ? 'cold' : 'hot'} ${mode}`, native, t => compactOldGame(t, cold, mode))
  }
}
