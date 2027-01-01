import { createMvuSettlementEngine } from '../tavern-plugin/lib/domain/mvu-settlement-engine.js'
import { createSettlementRun } from '../tavern-plugin/lib/domain/settlement-run.js'
import { createSettlementParticipants } from '../tavern-plugin/lib/domain/settlement-participants.js'
import { createSettlementControls, installSettlementSubagentStop } from '../tavern-plugin/lib/domain/settlement-controls.js'
import { deferred, flush } from './fixtures/sync-clock.mjs'
import { registerBackgroundTasks } from '../tavern-plugin/lib/domain/background-tasks.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { createAutoCast } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-cast.js'
import { createCastingSettlement } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-cast-assistant.js'
import { registerSettlementPart } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-asset-settlement.js'
import { registerAutoFigureObserver } from '../tavern-plugin/packages/dsh-tavern-stage/lib/story-observer.js'
import { installTavernBridge } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/tavern-bridge.js'
import { createMvuSettlementResume } from '../tavern-plugin/lib/domain/mvu-settlement-resume.js'
import { createSettlementProgressGuard } from '../tavern-plugin/lib/domain/settlement-progress-guard.js'
import { createPlayHandlers } from '../tavern-plugin/lib/rpc/play.js'
import {applyJsonChanges} from '../tavern-plugin/lib/domain/json-mutation.js'
import { createSettlementJobs } from '../tavern-plugin/lib/domain/settlement-jobs.js'
import { createStoryEvents } from '../tavern-plugin/lib/domain/story-events.js'
import { createSessionStateView, projectChatSessionState } from '../tavern-plugin/lib/domain/chat-session-state.js'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTavernScriptDispatch } from '../tavern-plugin/lib/domain/tavern-script-dispatch.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { createMvuSettlementEffect } from '../tavern-plugin/lib/domain/mvu-settlement-effect.js'
import { createSettlementItems, runPipelineStages, settlementToolContext } from '../tavern-plugin/lib/domain/background-pipeline.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'

async function harness({ beginRunning = true, mvu = true, beforeUpdate } = {}) {
  let current = { backgroundTasks: { posture: true, characterDesign: true, variables: true }, id: 'chat', sessionId: 'session', mode: 'story', messages: [], mvu: { enabled: mvu, owner: mvu ? 'official' : null } }
  let sequence = 0
  const timeline = createStoryTimeline({ id: prefix => prefix + ++sequence, now: () => 1000 + sequence })
  const store = {
    readChat: async () => structuredClone(current),
    writeChat: async chat => { current = structuredClone(chat) },
    async updateChat(_id, update, metadata) {
      const next = await update(structuredClone(current))
      await beforeUpdate?.(metadata)
      metadata?.assertCurrent?.()
      current = next
      return structuredClone(current)
    }
  }
  const tasks = createBackgroundTaskCoordinator({ timeline, store })
  const body = timeline.apply({ chat: current, intent: { kind: 'body.begin', turn: 2, userText: '开门' } })
  current = timeline.complete({ chat: body.chat, operationId: body.value.operationId, basedOn: body.value.basedOn,
    outcome: { status: 'success' }, apply(chat) {
      chat.messages.push({ role: 'user', text: '开门', turn: 2 },
        { role: 'assistant', text: '门开了', turn: 2, variables: [{ stat_data: { hp: 10 } }], mvu: { pending: true } })
    }
  }).chat
  const running = beginRunning ? await tasks.begin(current, 'settlement') : null
  // The settlement's dependencies. The factories read them on every call, so tests swap services here.
  const sandbox = {
    storyEvents: createStoryEvents(), chatPersistence: { readWindow: async () => null }, readOpeningWindow: async () => null, serverScripts: null,
    taskStateReader: { forSession: async () => projectChatSessionState(await store.readChat()) },
    backgroundTasks: tasks, storyTimeline: timeline,
    readChat: store.readChat, chatForSession: store.readChat, writeChat: store.writeChat,
    patchChat: async (_id,revision,changes)=>{
      if(current._storageRevision!==revision)return undefined
      current=applyJsonChanges(current,changes)
      current._storageRevision=(current._storageRevision||0)+1
      current.updatedAt=Date.now()
      return {...structuredClone(current),messages:[]}
    },
    sessionStateForSession: async () => projectChatSessionState(await store.readChat()),
    prepareNextWorldBookContext: async () => assert.fail('retired recall preparation'), worldBookScanDepth: async () => 2, readChatCard: async () => ({}),
    view: async chat => chat,
    mvuUpdateRules: async () => [],
    backgroundModelSelection: () => ({}), runtimePrompt: () => '',
    backgroundAgentRunner: { async run() { throw new Error('backgroundAgentRunner not configured') } },
    agentRegistry: { get: () => undefined }, sessionStore: { get: () => undefined },
    conversationRegistry: { list: async () => [] },
    mvuSettlement: { settleVariables: async () => ({ receipt: { version: 1, status: 'unchanged', changes: [] } }) },
    pluginApi: { replaceSettlement: async () => null, checkVersions: async () => {} }
  }
  sandbox.runPipelineStages = runPipelineStages
  sandbox.mvuReceiptsOf = createSessionStateView({activity:chat=>tasks.activity(chat),evidence:()=>({})}).receipts
  // Read through the sandbox on every call, so the tests below can swap MVU services.
  sandbox.mvuSettlementEngine = createMvuSettlementEngine(sandbox)
  const settlementRun = createSettlementRun(sandbox)
  Object.assign(sandbox, {
    settlementRun,
    runSettlement: (...args) => settlementRun.runSettlement(...args),
    runSettlementCycle: (...args) => settlementRun.runCycle(...args),
    onSettlementSettled: (...args) => settlementRun.onSettled(...args),
    startPluginTask: (...args) => settlementRun.startPluginTask(...args),
    queueSettlement: chatId => sandbox.settlementJobs.start(chatId),
    cancelSettlement: (chatId, options) => sandbox.settlementJobs.cancel(chatId, options)
  })
  sandbox.settlementJobs = createSettlementJobs({run:(...args)=>sandbox.runSettlement(...args),onSettled:(...args)=>sandbox.onSettlementSettled(...args)})
  Object.assign(sandbox, createSettlementControls(sandbox))
  let onReady
  sandbox.tavernScriptDispatch = { subscribeSettled(fn) { onReady = fn; return () => {} }, status() { return { ready: true } } }
  const reconciler = createMvuSettlementResume(sandbox)
  const history = createRoundHistory({ chats: { read: store.readChat, forSession: store.readChat, readCard: async () => ({}) },
    sessions: { get: () => undefined }, scripts: {}, timeline, queueSettlement: async () => {}, present() {} })
  return { tasks, timeline, store, running, body, sandbox, history, onReady, reconciler, get: () => structuredClone(current) }
}

// Exercise the actual cycle, including the image bridge's pending-turn read and the next turn's waiter.
async function castingCycle(t, { mvu = false, bundled = true, enabled = true, who = 'Bob', model, write, plan, note, afterOnly = false, observeSettlement, skipNote = false, stageRead } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 })
  const h = await harness({ beginRunning: false, mvu }), deps = h.sandbox, events = deps.storyEvents
  const files = new Map(), figures = [], trace = [], warnings = [], path = 'cards/test.json'
  const log = event => trace.push(`${Date.now() - 1000000}:${event}`)
  const read = h.store.readChat, chat = h.get(), message = chat.messages.at(-1)
  chat.cardPath = path
  if (!mvu) delete message.mvu
  Object.assign(message, { id: 'm2', text: `${who}: Test.` })
  await h.store.writeChat(chat)
  if (afterOnly) await (await h.tasks.begin(chat, 'settlement')).commit({
    status: afterOnly === 'failed' ? 'failed' : 'success', apply: draft => {
      draft.settleStatus = afterOnly === 'failed' ? 'failed' : 'done'
      if (afterOnly === 'failed') draft.settleError = 'previous failure'
    }
  })
  const turns = createPluginTurnReader({ sessionState: read, sceneState: read, header: read, slice: async () => null, fullChat: read })
  const api = createTavernPluginApi({ ...turns, storyEvents: events, logger: { warn: text => warnings.push(text) },
    runningUserPlugins: new Map(['image', 'stage'].map(runtimeName => [runtimeName, { runtimeName, origin: 'global' }])),
    data: { turnsUpTo: async () => [] }, media: { issue: async () => {}, list: async () => [] } })
  const plugin = name => Object.assign(Object.create(api.service), { ctx: { fiber: { name }, effect: setup => setup() } })
  const library = {
    writable: () => true,
    readCast: async () => ({ cardId: 'id', packId: 'pack', raw: {}, figures,
      rows: [{ actorKey: 'known', ref: { packId: 'other', figureId: 'a' }, name: 'Alice', aliases: [], enabled: true },
        ...figures.map(row => ({ ...row, actorKey: row.name }))] }),
    async write(input) {
      const name = input.changes[0].value.name
      log(`writing:${name}`)
      await write?.(input)
      if (!await input.isCurrent()) return { cancelled: true }
      const ref = { packId: 'pack', figureId: name }
      figures.push({ ref, name, aliases: [], enabled: true, sprites: [], emotions: [] })
      log(`wrote:${name}`)
      return { refs: [ref] }
    }
  }
  const store = { readJson: async k => files.get(k), writeJson: async (k, v) => files.set(k, structuredClone(v)),
    updateJson: async (k, fn) => files.set(k, fn(files.get(k))) }
  const body = name => ({ paragraphs: [{ paragraphId: 'p', kind: 'line', segment: { name, text: 'Test.' } }] })
  const make = () => createAutoCast({ store, library, readCurrent: stageRead ? async () => stageRead(await read()) : read,
    onError: error => warnings.push(error.message),
    bodyOf: async chat => body(chat.messages.at(-1).text.split(':')[0]),
    settings: async () => ({ enabled, level: 'saving', sprites: false, voices: false }) })
  let cast = make()
  t.after(() => cast.dispose())
  const observe = registerAutoFigureObserver({ storyEvents: events, chatHeaderForSession: read, readStageChat: read,
    dialogueBubbles: { read: async () => ({ enabled }) }, deferred: c => cast.handles(c.cardPath),
    async afterRound(c) { await note?.(); await cast.round(path, body(who), c); log('noted') } })
  t.after(observe)
  deps.settlementParticipants = createSettlementParticipants({ warn: ({ error }) => warnings.push(error.message) })
  deps.settlementParticipants.register('stage', {
    toolsFinished: (snapshot, signal, options) => cast.settled(path, snapshot, snapshot.messages.at(-1).turn, signal, options)
  })
  if (observeSettlement) deps.settlementParticipants.register('observer', observeSettlement)
  const jobs = deps.settlementJobs = createSettlementJobs({ run: deps.runSettlementCycle, onSettled: deps.onSettlementSettled })
  t.after(() => jobs.dispose())
  const part = createCastingSettlement({ on: async () => enabled && { voices: false },
    async context(_id, turn) {
      const run = settlementToolContext()
      if (!run || run.signal.aborted) return null
      const { snapshot, signal } = run, pending = await cast.waiting(path, snapshot, turn, signal)
      return pending && { chat: pending.chat, signal, speakers: pending.speakers, rows: pending.cast.rows, voices: false }
    },
    decide: (_id, _turn, name, decision, { chat, signal }) => cast.decide(path, chat, name, decision, signal) })
  registerSettlementPart(plugin('stage'), { name: 'auto-cast', ...part })
  deps.settlementItems = createSettlementItems({ plugins: () => api.settlement })
  const decisions = () => {
    const call = deps.settlementItems.calls({ gameId: 'session', turn: 2 })
    return async () => {
      const answer = await call('cast_figure', { figure: who, body: 'average', face: 'oval', heightCm: 170, importance: 'extra' })
      log(`tool:${JSON.parse(answer).ok}`)
      return JSON.parse(answer).ok
    }
  }
  deps.backgroundAgentRunner.run = async () => { log('model'); await model?.(decisions()); return { text: '' } }
  deps.backgroundAgentRunner.cancel = () => {}
  deps.mvuSettlement.resumeVariables = async () => { log('resume'); return { receipt: { version: 1, status: 'unchanged', changes: [] } } }
  deps.mvuSettlement.settleVariables = async ({ onSubmission }) => {
    const result = await model?.(decisions())
    const submission = { operations: [] }
    if (result === 'pending') await onSubmission(submission)
    return { receipt: { version: 1, status: result || 'unchanged', changes: [] }, submission }
  }
  api.imageGates({ async beforePlan({ gameId, turn, signal }) {
    log('gate'); await cast.awaitCast(path, gameId, turn, signal); log(signal.aborted ? 'aborted' : 'open')
  } })
  const bridge = installTavernBridge({ tavern: plugin('image'), logger: { warn: text => warnings.push(text) },
    getConfig: () => ({ storyImageInBackground: bundled, imageEnabled: true, plannerEnabled: true, characterAutoUpdate: false }),
    engine: { imageReady: () => true, async planMessage({ signal }) {
      log(`plan:${figures.length}`); await plan?.(signal); return { plans: [], skipped: true }
    } } })
  t.after(() => bridge.dispose())
  deps.pluginApi = api
  deps.taskStateReader.read = read
  deps.pluginSettlementProgress = { begin: () => () => log('joined') }
  deps.chatPersistence.readSlice = async (_id, indices) => {
    const c = await read()
    return { messageCount: c.messages.length, chat: { ...c, messages: indices.map(i => c.messages[i]) } }
  }
  let wait
  events.on('turn-settled', 'test', () => log('event'))
  events.on('settlement-committed', 'test', () => log('committed'))
  registerBackgroundTasks({ job(entry) {
    if (entry.id === 'plugin-turn') events.on('turn-settled', 'notify', () => entry.run({ gameId: 'session' }))
  }, waiter(key, fn) { if (key === 'settlement') wait = fn } }, deps)
  const advance = async ms => { t.mock.timers.tick(ms); await flush() }
  if (!skipNote) events.emit('reply-committed', { sessionId: 'session' })
  const job = jobs.start('chat', { afterOnly: Boolean(afterOnly) })
  void wait(h.get()).then(() => log('next'))
  await flush()
  return { ...h, decisions, api, jobs, job, trace, warnings, figures, advance, path, body, get cast() { return cast },
    restart() { cast.dispose(); cast = make() } }
}

for (const [mode, options, count] of [
  ['工具即时写入', { model: decide => decide() }, 1], ['漏选待补外貌', {}, 0], ['只有并行任务', { afterOnly: true }, 0],
  ['MVU 提交', { mvu: true }, 0], ['MVU 暂缓投递', { mvu: true, model: () => 'pending' }, 0],
  ['已有说话人', { who: 'Alice' }, 0], ['关闭自动选角', { enabled: false }, 0], ['独立配图', { bundled: false }, 0]
]) test(`选角与配图：${mode}无需推进时钟`, async t => {
  const { trace, warnings, get, cast, path } = await castingCycle(t, options)
  assert.deepEqual(warnings, [])
  assert.equal(get().settleStatus, 'done')
  if (mode === 'MVU 暂缓投递') assert.ok(trace.includes('0:resume'))
  assert.ok(trace.includes(`0:plan:${count}`), trace.join(' '))
  assert.equal(trace.filter(row => row.startsWith('0:wrote:')).length, count)
  if (count) assert.ok(trace.indexOf('0:wrote:Bob') < trace.indexOf('0:plan:1'))
  else if (options.who || options.enabled === false) assert.ok(!trace.includes('0:model'))
  else assert.deepEqual((await cast.waiting(path, get(), 2)).speakers.map(row => row.name), ['Bob'])
  if (mode === '工具即时写入') assert.ok(trace.includes('0:tool:true'))
  if (options.bundled === false) assert.ok(trace.indexOf('0:event') < trace.indexOf('0:gate'))
  else assert.ok(trace.indexOf('0:joined') < trace.indexOf('0:event'))
  assert.ok(trace.includes('0:next'), trace.join(' '))
})

for (const [mode, options, expected] of [
  ['无变量', {}, ['capture']],
  ['无主任务', { afterOnly: true }, []],
  ['判断失败', { model: () => { throw Error('model failed') } }, []],
  ['变量失败', { mvu: true, model: () => 'error' }, ['closed']],
  ['变量成功', { mvu: true }, ['capture', 'settled:unchanged']],
  ['变量暂缓再投递', { mvu: true, model: () => 'pending' }, ['capture', 'settled:unchanged']]
]) test(`旁观者只收到原有 MVU 成功通知：${mode}`, async t => {
  const heard = [], plan = deferred()
  const h = await castingCycle(t, { ...options, plan: () => plan.promise, observeSettlement: {
    capture() { heard.push('capture') }, closed() { heard.push('closed') },
    settled(...args) { heard.push(`settled:${args[3]?.receipt.status}`); assert.equal(args.length, 4) }
  } })
  if (mode === '变量暂缓再投递') {
    assert.deepEqual(heard, [])
    assert.equal(h.get().settleStatus, 'pending')
  }
  assert.ok(h.trace.includes('0:plan:0') && !h.trace.includes('0:event'))
  plan.resolve()
  await flush()
  assert.deepEqual(heard, expected)
  assert.deepEqual(h.warnings, [])
  assert.deepEqual(h.figures, [])
  assert.deepEqual((await h.cast.waiting(h.path, h.get(), 2)).speakers.map(row => row.name), ['Bob'])
  assert.equal(h.trace.filter(row => row.includes('writing')).length, 0)
})

test('仅后置保留已保存的失败；重复启动不重报主提交、不重复补人', async t => {
  const heard = []
  const h = await castingCycle(t, { afterOnly: 'failed', observeSettlement: { settled: () => heard.push('success') } })
  await h.jobs.start('chat', { afterOnly: true })
  await flush()
  assert.deepEqual(heard, [])
  assert.equal(h.get().settleStatus, 'failed')
  assert.equal(h.get().settleError, 'previous failure')
  assert.ok(!h.trace.some(row => /committed|model/.test(row)))
  assert.equal(h.trace.filter(row => /writing/.test(row)).length, 0)
  assert.equal(h.trace.filter(row => /plan/.test(row)).length, 1)
})

test('待补外貌不单独触发后续五轮结算，新人或待选人再开口各请求一次', async t => {
  const h = await castingCycle(t)
  const requests = () => h.trace.filter(row => row.endsWith(':model')).length
  assert.equal(requests(), 1)
  async function speak(turn, name) {
    const next = h.get()
    next.messages.push({ role: 'assistant', id: `m${turn}`, turn, text: `${name}: Test.` })
    await h.store.writeChat(next)
    await h.cast.round(h.path, h.body(name), next)
    await h.jobs.start('chat', { afterOnly: false })
    await flush()
  }
  for (let turn = 3; turn <= 7; turn++) await speak(turn, 'Alice')
  assert.equal(requests(), 1)
  await speak(8, 'Carl')
  assert.equal(requests(), 2)
  await speak(9, 'Bob')
  assert.equal(requests(), 3)
})

test('仅后置不会顺手重试上轮库拒写的待选人', async t => {
  const h = await castingCycle(t, { model: decide => decide(), write: () => { throw Error('write failed') } })
  const next = h.get()
  next.messages.push({ role: 'assistant', id: 'm3', turn: 3, text: 'Alice: Known.' })
  await h.store.writeChat(next)
  await h.cast.round(h.path, h.body('Alice'), next)
  await h.jobs.start('chat', { afterOnly: true })
  await flush()
  assert.equal(h.trace.filter(row => /writing/.test(row)).length, 1)
  assert.deepEqual(h.warnings, ['write failed'])
  assert.deepEqual((await h.cast.waiting(h.path, next, 3)).speakers.map(row => row.name), ['Bob'])
})

test('模型写人后才失败：不回滚、不重复补人，也不发 MVU 成功', async t => {
  const heard = []
  const h = await castingCycle(t, { mvu: true, model: async decide => { await decide(); return 'error' },
    observeSettlement: { settled: () => heard.push('success'), closed: () => heard.push('closed') } })
  assert.deepEqual(heard, ['closed'])
  assert.equal(h.get().settleStatus, 'failed')
  assert.equal(h.trace.filter(row => /writing/.test(row)).length, 1)
  assert.ok(h.trace.includes('0:tool:true') && h.trace.includes('0:plan:1'))
})

for (const [mode, options] of [
  ['无主任务', { afterOnly: true }], ['变量失败', { mvu: true, model: () => 'error' }],
  ['暂缓投递', { mvu: true, model: () => 'pending' }]
]) test(`没有登记的正文不能因${mode}被补建`, async t => {
  const plan = deferred(), h = await castingCycle(t, { ...options, skipNote: true, plan: () => plan.promise })
  await h.advance(10000)
  assert.ok(h.trace.includes('10000:plan:0'), h.trace.join(' '))
  assert.deepEqual(h.figures, [])
  assert.ok(!h.trace.some(row => /writing|event/.test(row)))
  plan.resolve()
  await flush()
  assert.deepEqual(h.figures, [])
})

for (const rewrite of [false, true]) test(`旧模型未退场就${rewrite ? '同轮改写' : '原地重试'}：从新模型调用旧工具仍不能借用新信号`, async t => {
  const old = deferred(), next = deferred()
  let late, fresh
  const h = await castingCycle(t, { model: decide => { late = decide; return old.promise } })
  const operation = h.tasks.activity(h.get()).operationId
  await h.sandbox.stopBackground('session', operation)
  if (rewrite) {
    const chat = h.get()
    chat.messages.at(-1).text = 'Bob: Same name, new reply.'
    await h.store.writeChat(chat)
    await h.cast.round(h.path, h.body('Bob'), chat)
  }
  h.sandbox.backgroundAgentRunner.run = async () => {
    fresh = settlementToolContext().signal
    assert.equal(await late(), false)
    await next.promise
    await h.decisions()()
    return { text: '' }
  }
  await h.sandbox.retrySettlement('session', 2)
  await flush()
  assert.equal(fresh.aborted, false)
  assert.ok(h.trace.includes('0:tool:false'), h.trace.join(' '))
  assert.deepEqual(h.figures, [])
  let opened = false
  void h.cast.awaitCast(h.path, 'session', 2).then(() => { opened = true })
  old.resolve()
  await flush()
  assert.ok(h.jobs.pending('chat'))
  assert.equal(opened, false)
  assert.ok(!h.trace.some(row => /writing|plan|event/.test(row)))
  next.resolve()
  await flush()
  assert.deepEqual(h.figures.map(row => row.name), ['Bob'])
  assert.equal(opened, true)
  // Plugin phases run once per text version: same-version retry must not restart a stopped picture.
  assert.equal(h.trace.filter(row => /:plan:1$/.test(row)).length, Number(rewrite))
  assert.equal(h.trace.filter(row => /:event$/.test(row)).length, 1)
})

// Simulate a tool call still writing at settlement close, or an explicit decision for a replacement reply.
async function startWrite(decide) { void decide(); await flush() }
async function decideNew(h, chat, name) {
  assert.equal(await h.cast.decide(h.path, chat, name, {same:{}, copy:{}, appearance:{[name]:{face:'oval', bodySFW:'average'}}, voice:{}}), null)
}

test('旧收尾读到快照后挂起，新版已登记并在等写入，旧读返回不能替换新版或开门', async t => {
  const read = deferred(), release = deferred()
  let hold = false
  const h = await castingCycle(t, { model: decide => decide(), stageRead: async chat => {
    if (hold) { hold = false; read.resolve(); await release.promise }
    return chat
  } })
  hold = true
  const stale = h.cast.settled(h.path, h.get(), 2)
  await read.promise
  const next = h.get()
  next.messages.at(-1).text = 'Carl: Changed.'
  await h.store.writeChat(next)
  await h.cast.round(h.path, h.body('Carl'), next)
  let planned = false
  const gate = h.cast.awaitCast(h.path, 'session', 2).then(() => { planned = true })
  await flush()
  release.resolve()
  await flush()
  assert.equal(planned, false)
  await stale
  await decideNew(h, next, 'Carl')
  await h.cast.settled(h.path, next, 2)
  await gate
  assert.deepEqual(h.figures.map(row => row.name), ['Bob', 'Carl'])
})

test('先进入配图门，再登记新人；等工具写完才规划，规划完成才通知本轮和下一轮', async t => {
  const write = deferred(), plan = deferred()
  const h = await castingCycle(t, { model: startWrite, note: () => new Promise(resolve => setTimeout(resolve, 1500)),
    write: () => write.promise, plan: () => plan.promise })
  assert.deepEqual(h.trace, ['0:gate'])
  await h.advance(1500)
  await flush()
  assert.ok(h.trace.includes('1500:writing:Bob'))
  assert.equal(h.get().settleStatus, 'done')
  assert.ok(!h.trace.some(row => /open|plan|event|next/.test(row)))
  await h.advance(500)
  write.resolve()
  await flush()
  assert.deepEqual(h.trace.slice(-4), ['2000:wrote:Bob', '2000:open', '2000:tool:true', '2000:plan:1'])
  plan.resolve()
  await h.job
  await flush()
  assert.deepEqual(h.trace.slice(-3), ['2000:joined', '2000:event', '2000:next'])
})

test('登记中断，结算按已提交的正文恢复待选；迟到的原通知不会重复建人', async t => {
  const note = deferred()
  const h = await castingCycle(t, { note: () => note.promise })
  await h.advance(9999)
  assert.deepEqual(h.trace, ['0:gate'])
  await h.advance(1)
  assert.ok(h.trace.includes('10000:plan:0'), h.trace.join(' '))
  note.resolve()
  await flush()
  assert.deepEqual(h.figures, [])
  assert.deepEqual((await h.cast.waiting(h.path, h.get(), 2)).speakers.map(row => row.name), ['Bob'])
})

test('工具已开始写入但调用方先返回：收尾等同一笔，不重复建人', async t => {
  const release = deferred()
  const h = await castingCycle(t, { model: async decide => { void decide(); await flush() }, write: () => release.promise })
  await flush()
  assert.equal(h.get().settleStatus, 'done')
  assert.ok(!h.trace.includes('0:open'))
  release.resolve()
  await flush()
  assert.equal(h.trace.filter(row => row.includes('writing')).length, 1)
  assert.ok(h.trace.includes('0:plan:1'))
})

for (const rejected of [false, true]) test(`选角失败不困住本轮：${rejected ? '素材库拒写' : '后台判断失败'}`, async t => {
  const h = await castingCycle(t, { model: async decide => {
    if (rejected) await decide()
    else throw new Error('model failed')
  }, write: () => { if (rejected) throw new Error('write failed') } })
  assert.equal(h.get().settleStatus, rejected ? 'done' : 'failed')
  assert.deepEqual(h.warnings, rejected ? ['write failed'] : [])
  assert.equal(h.trace.filter(row => row.includes('writing')).length, Number(rejected))
  assert.ok(h.trace.includes('0:plan:0'))
  assert.ok(h.trace.includes('0:next'))
  assert.equal((await h.cast.waiting(h.path, h.get(), 2)).speakers.length, 1)
})

for (const restart of [false, true]) test(`玩家停止主操作：旧工具不得落库，${restart ? '重启后' : '原地'}恢复同版只补一次`, async t => {
  const release = deferred()
  const h = await castingCycle(t, { model: decide => decide(), write: () => release.promise })
  const op = h.tasks.activity(h.get()).operationId
  assert.ok(h.trace.includes('0:writing:Bob'))
  await h.sandbox.stopBackground('session', op)
  release.resolve()
  await flush()
  assert.equal(h.tasks.activity(h.get()).reason, 'interrupted')
  assert.ok(h.trace.includes('0:aborted'))
  assert.ok(!h.trace.some(row => /event|plan|wrote/.test(row)))
  if (restart) h.restart()
  await h.sandbox.retrySettlement('session', 2)
  await flush()
  assert.equal(h.get().settleStatus, 'done')
  assert.deepEqual(h.figures.map(row => row.name), ['Bob'])
  await h.cast.settled(h.path, h.get(), 2)
  assert.equal(h.figures.length, 1)
})

test('主操作中止不回滚已写入的新人，也不重复写入或规划', async t => {
  const release = deferred()
  const h = await castingCycle(t, { model: async decide => { await decide(); await release.promise } })
  assert.ok(h.trace.includes('0:tool:true'))
  await h.jobs.cancel('chat', { wait: false })
  release.resolve()
  await flush()
  assert.deepEqual(h.figures.map(row => row.name), ['Bob'])
  assert.ok(!h.trace.some(row => /plan|event/.test(row)))
  assert.ok(h.trace.includes('0:aborted') && h.trace.includes('0:next'))
})

test('停止插件只取消配图；已完成的主操作号不能取消本次选角写入', async t => {
  const release = deferred(), h = await castingCycle(t, { model: startWrite, write: () => release.promise })
  await flush()
  const activity = h.tasks.activity(h.get())
  assert.equal(activity.busy, false)
  await h.sandbox.stopBackground('session', activity.operationId)
  assert.ok(h.api.stopTasks('session'))
  await h.job
  release.resolve()
  await flush()
  assert.ok(h.trace.includes('0:event') && h.trace.includes('0:aborted'))
  assert.ok(!h.trace.some(row => row.includes('plan')))
  assert.equal(h.figures.length, 1)
})

for (const change of ['改写', '换分支', '换消息']) test(`取消选角写入并${change}：旧结果不写回，同轮新版只等自己的写入`, async t => {
  const release = deferred(), h = await castingCycle(t, { model: startWrite, write: () => release.promise })
  const old = h.get(), next = h.get()
  assert.ok(h.trace.includes('0:writing:Bob'))
  assert.ok(await h.jobs.cancel('chat'))
  if (change === '改写') next.messages.at(-1).text = 'Another line.'
  if (change === '换分支') next.timeline.branchId = 'other'
  if (change === '换消息') next.messages.at(-1).id = 'new'
  await h.store.writeChat(next)
  let open = false
  const gate = h.cast.awaitCast(h.path, 'session', 2).then(() => { open = true })
  await h.cast.round(h.path, h.body('Carl'), next)
  release.resolve()
  await h.cast.settled(h.path, old, 2)
  await flush()
  assert.equal(open, false)
  assert.equal(h.figures.length, 0)
  assert.ok(!h.trace.some(row => /plan|event/.test(row)))
  assert.deepEqual((await h.cast.waiting(h.path, next, 2)).speakers.map(row => row.name), ['Carl'])
  await decideNew(h, next, 'Carl')
  await h.cast.settled(h.path, next, 2)
  await gate
  assert.deepEqual(h.figures.map(row => row.name), ['Carl'])
})

test('改写触发插件版本作废，迟到的同名选角写入不占新版名额', async t => {
  const release = deferred(), h = await castingCycle(t, { model: startWrite, write: () => release.promise })
  const next = h.get()
  next.messages.at(-1).text = 'Bob: New line.'
  await h.store.writeChat(next)
  await h.api.checkVersions('session')
  await h.cast.round(h.path, h.body('Bob'), next)
  release.resolve()
  await flush()
  assert.ok(h.trace.includes('0:aborted'))
  assert.ok(!h.trace.some(row => /plan|wrote/.test(row)))
  assert.deepEqual((await h.cast.waiting(h.path, next, 2)).speakers.map(row => row.name), ['Bob'])
  await decideNew(h, next, 'Bob')
  await h.cast.settled(h.path, next, 2)
  assert.deepEqual(h.figures.map(row => row.name), ['Bob'])
})

test('上一版已经放行，恢复同轮另一版仍等选角；预先取消的等待立即退出', async t => {
  const h = await castingCycle(t, { model: decide => decide() })
  const next = h.get()
  next.messages.at(-1).swipeId = 1
  await h.store.writeChat(next)
  await h.cast.awaitCast(h.path, 'session', 2, AbortSignal.abort())
  let open = false
  void h.cast.awaitCast(h.path, 'session', 2).then(() => { open = true })
  await h.cast.round(h.path, h.body('Carl'), next)
  await flush()
  assert.equal(open, false)
  await decideNew(h, next, 'Carl')
  await h.cast.settled(h.path, next, 2)
  await flush()
  assert.equal(open, true)
  assert.deepEqual(h.figures.map(row => row.name), ['Bob', 'Carl'])
})

test('真实慢判断仍等满 90 秒，配图阶段总限仍为 300 秒', async t => {
  const model = deferred(), stopped = deferred()
  const h = await castingCycle(t, { model: async decide => { await model.promise; await decide() },
    plan: signal => new Promise(resolve => signal.addEventListener('abort', () => { stopped.resolve(); resolve() }, { once: true })) })
  await h.advance(89999)
  assert.ok(!h.trace.some(row => row.includes('plan')))
  await h.advance(1)
  assert.ok(h.trace.includes('90000:plan:0'))
  model.resolve()
  await flush()
  assert.equal(h.figures.length, 1)
  await h.advance(209999)
  assert.ok(!h.trace.some(row => /next|event/.test(row)))
  await h.advance(1)
  await stopped.promise
  assert.ok(h.trace.includes('300000:next'))
  assert.match(h.warnings[0], /300 秒/)
})

test('模组回执捕获失败不改变正式结算结果或追加正文 checkpoint', async () => {
  for (const phase of ['capture', 'apply', 'notify']) {
    const run = await harness({ beginRunning: false })
    const warning = deferred()
    const participants = createSettlementParticipants({ warn: warning.resolve })
    const unavailable = () => { throw Object.assign(new Error('Mod service unavailable'), {code:'MOD_RESOURCE_UNAVAILABLE'}) }
    participants.register('mod', phase === 'notify' ? { settled: unavailable }
      : { capture: phase === 'capture' ? unavailable : () => unavailable })
    run.sandbox.settlementParticipants = participants
    await run.sandbox.queueSettlement('chat')
    assert.equal((await warning.promise).error.code, 'MOD_RESOURCE_UNAVAILABLE', phase)
    const saved = run.get()
    assert.equal(saved.settleStatus, 'done', phase)
    assert.equal(saved.messages[1].mvu.receipt.status, 'unchanged', phase)
    assert.equal(saved.messages[1].variables[0].stat_data.hp, 10, phase)
    assert.equal(saved.timeline.revision, 1, phase)
    assert.equal(saved.timeline.checkpoints.length, 1, phase)
  }
})

for (const mvu of [false, true]) test(`移除姿势总结后忽略旧开关，MVU=${mvu}`, async () => {
  const run = await harness({ beginRunning: false, mvu })
  await run.store.writeChat({ ...run.get(), posture: '此前的姿势' })
  let variableRuns = 0
  run.sandbox.pluginApi.replaceSettlement = () => assert.fail('不应调用姿势结算插件')
  run.sandbox.mvuSettlement.settleVariables = async input => {
    variableRuns++
    assert.equal(Object.hasOwn(input.backgroundTasks, 'posture'), false)
    assert.equal(input.system, undefined)
    return { receipt: { version: 1, status: 'unchanged', changes: [] }, posture: '副作用' }
  }
  await run.sandbox.runSettlement('chat')
  const saved = run.get()
  assert.equal(variableRuns, mvu ? 1 : 0)
  assert.equal(saved.settleStatus, 'done')
  assert.equal(saved.posture, '此前的姿势')
  assert.equal(saved.backgroundTasks.posture, true)
})

for (const interruption of ['player stop', 'stale commit limit', 'legacy save', 'late queued delivery']) {
  test(`interrupted deferred MVU waits for an explicit retry after ${interruption}`, async t => {
    const h = await harness({ beginRunning: false })
    const { sandbox, store, timeline, tasks } = h
    t.after(() => { h.reconciler.dispose(); sandbox.settlementJobs.dispose() })
    sandbox.backgroundAgentRunner.cancel = () => {}
    sandbox.pluginApi.stopTasks = () => {}
    const play = createPlayHandlers(sandbox)
    const oldSubmission = { operations: [{ op: 'replace', path: '/stat_data/hp', value: 1 }] }
    const deferredReceipt = { version: 1, status: 'pending', deferredReason: 'runtime-not-ready',
      summary: 'MVU 执行器尚未就绪', changes: [] }
    let modelRuns = 0
    sandbox.mvuSettlement.settleVariables = async input => {
      modelRuns++
      if (modelRuns === 1) {
        await input.onSubmission(oldSubmission)
        if (interruption === 'late queued delivery') {
          const before = h.get(), after = structuredClone(before)
          after.messages[1].variables[0].stat_data.hp = 1
          await input.onPrepared({ submission: oldSubmission, receipt: { status: 'updated', changes: [] },
            effect: createMvuSettlementEffect({ ...input, before, after }) })
        }
        return { submission: oldSubmission, receipt: deferredReceipt }
      }
      assert.equal(input.currentVariables.stat_data.hp, 10)
      const before = h.get(), after = structuredClone(before)
      const variables = after.messages[1].variables[0] = { stat_data: { hp: 9 } }
      return { receipt: { status: 'updated', changes: [] }, variables, effect: createMvuSettlementEffect({ ...input, before, after }) }
    }
    sandbox.mvuSettlement.resumeVariables = () => assert.fail('cancelled proposal must never be replayed')
    await sandbox.queueSettlement('chat')
    const waiting = h.get()
    const { operationId } = tasks.activity(waiting)
    const oldDelivery = waiting.messages[1].mvu.delivery
    assert.equal(tasks.operation(waiting, oldDelivery.operationId).status, 'deferred')
    assert.equal(waiting.messages[1].mvu.receipt.status, 'pending')

    if (interruption === 'stale commit limit') {
      const retryStale = createSettlementProgressGuard({ backgroundTasks: tasks })
      assert.equal(await retryStale(waiting), true)
      assert.equal(await retryStale(waiting), true)
      assert.equal(await retryStale(waiting), false)
    } else {
      await play.stopBackground({ sessionId: 'session', operationId })
    }
    const stopped = h.get()
    assert.equal(tasks.activity(stopped).phase, 'failed')
    assert.equal(tasks.operation(stopped, oldDelivery.operationId).status, 'interrupted')
    assert.equal(await h.reconciler.wake('session'), false)
    assert.equal(modelRuns, 1)
    assert.equal(sandbox.mvuReceiptsOf(stopped).find(row => row.turn === 2).receipt.status, 'interrupted')

    if (interruption === 'legacy save') {
      // Old hosts wrote a failed timeline while leaving the wait receipt and an
      // ambiguous processed checkpoint. Reload after the Helper lifecycle moves on.
      stopped.messages[1].mvu = waiting.messages[1].mvu
      delete stopped.messages[1].mvu.delivery.proposalStage
      stopped.tavernHelperLifecycleRevision = 1
      const directory = await mkdtemp(join(tmpdir(), 'legacy-mvu-'))
      t.after(() => rm(directory, { recursive: true, force: true }))
      const savePath = join(directory, 'chat.json')
      await writeFile(savePath, JSON.stringify(stopped))
      await store.writeChat(JSON.parse(await readFile(savePath, 'utf8')))
    }
    const reloadedTasks = sandbox.backgroundTasks = createBackgroundTaskCoordinator({ timeline, store })
    await reloadedTasks.recover(h.get())
    assert.equal(await h.reconciler.wake('session'), false)
    const stale = timeline.complete({ chat: h.get(), operationId: oldDelivery.operationId,
      basedOn: tasks.operation(waiting, oldDelivery.operationId).basedOn, outcome: { status: 'success' },
      apply: () => assert.fail('interrupted operation cannot commit') })
    assert.equal(stale.value.status, 'stale')

    if (interruption === 'late queued delivery') {
      assert.ok(oldDelivery.prepared)
      await sandbox.queueSettlement('chat')
      assert.equal(h.get().messages[1].variables[0].stat_data.hp, 10)
      assert.match(h.get().settleError, /任务已中断/)
    }
    await play.retrySettlement({ sessionId: 'session', turn: 2 })
    await sandbox.settlementJobs.pending('chat')
    const saved = h.get()
    assert.equal(modelRuns, 2)
    assert.equal(saved.messages[1].mvu.receipt.status, 'updated')
    assert.equal(saved.messages[1].variables[0].stat_data.hp, 9)
    assert.equal(saved.messages[1].text, waiting.messages[1].text)
    assert.equal(await h.reconciler.wake('session'), false)
  })
}

test('旧版安全挂起任务离线时保留提交，不丢弃为失败', async () => {
  const run = await harness()
  await run.running.defer({ apply(chat) { chat.messages[1].mvu.pendingSubmission = { operations: [] } } })
  run.sandbox.tavernScriptDispatch.status = () => ({ ready: false })
  let resumed = 0
  run.sandbox.mvuSettlement.resumeVariables = async () => { resumed++; return { receipt: { status: 'pending', changes: [] } } }
  await run.reconciler.wake('session')
  assert.equal(resumed, 0)
  assert.equal(run.get().messages[1].mvu.pending, true)
  assert.deepEqual(run.get().messages[1].mvu.pendingSubmission, { operations: [] })
  run.reconciler.dispose()
})

for (const variant of ['旧原始提案', '旧处理后检查点', '旧补交暂缓', '早期等待回执', '旧 provider 首次暂缓', '旧 provider 检查点', '新记录连续暂缓']) {
  test(`${variant}按提案来源恢复，且最多写入一次`, async t => {
    const run = await harness({ beginRunning: false })
    t.after(() => { run.reconciler.dispose(); run.sandbox.settlementJobs.dispose() })
    const baseline = { stat_data: { trust: 50 } }
    const chat = run.get()
    chat.messages[1].variables[0] = structuredClone(baseline)
    chat.variables = { priorCommit: 7 }
    await run.store.writeChat(chat)

    const raw = Array.from({ length: 3 }, () => ({ op: 'delta', path: '/stat_data/trust', value: 1 }))
    // Before #2354 the fast path wrote this processed checkpoint before dispatch,
    // then replaced it with the raw proposal if the defer completed normally.
    const checkpoint = variant.endsWith('检查点')
    const early = variant === '早期等待回执'
    const provider = variant.startsWith('旧 provider')
    const modern = variant === '新记录连续暂缓'
    const segmented = variant === '旧补交暂缓'
    const ambiguous = segmented || checkpoint
    if (!modern) {
      const task = await run.tasks.begin(run.get(), 'settlement')
      const submission = { operations: checkpoint ? [...raw.slice(0, 2), { op: 'replace', path: '/stat_data/trust', value: 52 }] : raw }
      const delivery = {
        version: 1, taskId: task.operationId, operationId: task.operationId,
        branchId: task.basedOn.branchId, revision: task.basedOn.revision, swipeId: 0, lifecycleRevision: 0,
        ...(provider ? { provider: { owner: 'provider' } } : {})
      }
      await task.checkpointMessage(1, (_, message) => {
        message.mvuBaseline = { swipeId: 0, variables: baseline }
        message.mvu.pendingSubmission = submission
        if (!early) message.mvu.delivery = delivery
      })
      if (checkpoint) await run.tasks.recover(run.get())
      else await task.defer({ apply(draft) {
        draft.messages[1].mvu.receipt = { version: 1, status: 'pending', summary: early ? '等待本地 MVU 执行器恢复' : '变量操作已保存',
          diagnosticId: `mvb:chat:2:1:${provider ? 'resume' : segmented ? 'attempt-2' : 'attempt-1'}` }
      } })
    }

    const commands = [], guidance = [], owners = []
    let variableCommits = 0
    run.sandbox.narrativeDamper = { activeRuling: () => ({ ruling: { deltaBudget: 'frozen' } }) }
    run.sandbox.extraVariableLimits = () => validateMvuLimits({ trust: 50, $meta: { limits: { trust: { max: 52, clamp: true } } } }).normalized
    run.sandbox.pluginApi.mvuProviderActive = async ({ owner }) => { owners.push(owner); return true }
    run.sandbox.pluginApi.mvuProviderRegistered = owner => owner === 'provider'
    run.sandbox.settlementParticipants = {
      closed() {}, retrying() {}, toolsFinished() {}, async capture() { return () => {} },
      settled() { variableCommits++ }
    }
    const mvu = createMvuSettlementModule({
      model: { async run({ onToolCall }) {
        await onToolCall({ name: 'mvu_submit_update', arguments: { operations: raw } })
        return {}
      } },
      runtime: { async settleMvuUpdate(input) {
        commands.push(input.command)
        if (modern && commands.length <= 2) return { deferred: true, deferredReason: 'runtime-busy' }
        const ops = JSON.parse(input.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])
        const trust = ops.reduce((value, op) => op.op === 'delta' ? value + op.value : op.value, input.baselineVariables.stat_data.trust)
        const before = run.get(), after = structuredClone(before)
        const variables = after.messages[1].variables[0] = { stat_data: { trust } }
        return { updated: true, variables, effect: createMvuSettlementEffect({ ...input, before, after }) }
      } }
    })
    run.sandbox.mvuSettlement = { ...mvu, settleVariables(input) { guidance.push(input.guidance); return mvu.settleVariables(input) } }

    if (modern) {
      await run.sandbox.queueSettlement('chat')
      for (let attempt = 0; attempt < 2; attempt++) {
        const pending = run.get().messages[1]
        assert.equal(pending.mvu.delivery.proposalStage, 'raw')
        assert.deepEqual(pending.mvu.pendingSubmission.operations, raw)
        assert.deepEqual(pending.variables[0], baseline)
        await run.reconciler.wake('session')
      }
      assert.equal(commands.length, 3)
      assert.deepEqual(commands, [commands[0], commands[0], commands[0]])
      assert.deepEqual(guidance, [''])
    } else {
      // Both an automatic wake and the existing wait-state redelivery go through the same guard.
      if (segmented) {
        await run.sandbox.retrySettlement('session', 2)
        await run.sandbox.queueSettlement('chat')
      } else assert.equal(await run.reconciler.wake('session'), true)
      if (ambiguous) {
        const failed = run.get()
        assert.equal(failed.settleStatus, 'failed')
        assert.equal(failed.messages[1].mvu.receipt.status, 'interrupted')
        assert.match(failed.messages[1].mvu.receipt.summary, /请重试本轮变量结算/)
        assert.deepEqual(failed.messages[1].variables[0], baseline)
        assert.equal(await run.reconciler.wake('session'), false)
        assert.deepEqual(commands, [])
        assert.deepEqual(guidance, [])
        assert.equal(variableCommits, 0)
        await run.sandbox.retrySettlement('session', 2, '按本轮正文更新好感')
        await run.sandbox.queueSettlement('chat')
        assert.deepEqual(guidance, ['按本轮正文更新好感'])
      } else assert.deepEqual(guidance, [])
      assert.equal(commands.length, 1)
      assert.deepEqual(owners, provider && !ambiguous ? ['provider', 'provider'] : [])
    }

    const saved = run.get()
    assert.equal(saved.settleStatus, 'done')
    assert.equal(saved.messages[1].mvu.pending, false)
    assert.equal(saved.messages[1].variables[0].stat_data.trust, 52)
    assert.equal(saved.messages[1].text, chat.messages[1].text)
    assert.deepEqual(saved.messages[0], chat.messages[0])
    assert.deepEqual(saved.variables, { priorCommit: 7 })
    assert.equal(await run.reconciler.wake('session'), false)
    assert.equal(variableCommits, 1)
  })
}

for (const prepared of [false, true]) test(`进程在${prepared ? '结果保存后' : '任务保存后'}退出，重启自动完成同一变量提交`, async () => {
  const run = await harness({ beginRunning: false })
  let release, saved
  const wait = new Promise(resolve => { release = resolve })
  const checkpoint = new Promise(resolve => { saved = resolve })
  let generated = 0, executions = 0
  const resultFor = input => {
    const before = run.get(), after = structuredClone(before)
    after.messages[1].variables[0].stat_data.hp = 9
    return { submission: { operations: [{ op: 'delta', path: '/hp', value: -1 }] },
      effect: createMvuSettlementEffect({ ...input, before, after }),
      receipt: { status: 'updated', changes: [] } }
  }
  run.sandbox.mvuSettlement.settleVariables = async input => {
    generated++
    const result = resultFor(input)
    await input.onSubmission(result.submission)
    if (prepared) { executions++; await input.onPrepared(result) }
    saved(); await wait
    return result
  }
  const abandoned = run.sandbox.queueSettlement('chat')
  await checkpoint
  const persisted = run.get()
  assert.equal(persisted.messages[1].variables[0].stat_data.hp, 10)
  assert.equal(persisted.messages[1].mvu.delivery.version, 1)
  assert.equal(persisted.messages[1].mvu.delivery.proposalStage, prepared ? 'prepared' : 'raw')
  if (prepared) {
    // A v1 prepared effect is sufficient even without a replayable proposal or a ready runtime.
    delete persisted.messages[1].mvu.delivery.proposalStage
    delete persisted.messages[1].mvu.pendingSubmission
    await run.store.writeChat(persisted)
    run.sandbox.tavernScriptDispatch.status = () => assert.fail('prepared effects do not need a runtime')
  }
  await run.tasks.recover(persisted)
  assert.equal(run.tasks.activity(run.get()).phase, 'pending')
  run.sandbox.settlementJobs.dispose()
  run.sandbox.settlementJobs = createSettlementJobs({run:(...args)=>run.sandbox.runSettlement(...args),onSettled:(...args)=>run.sandbox.onSettlementSettled(...args)})
  run.sandbox.mvuSettlement.resumeVariables = async input => { executions++; return resultFor(input) }
  assert.equal(await run.reconciler.wake('session'), true)
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 9)
  assert.equal(run.get().messages[1].mvu.pending, false)
  assert.equal(generated, 1)
  assert.equal(executions, 1)
  release(); await abandoned
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 9, 'abandoned worker cannot commit twice')
  assert.equal(await run.reconciler.wake('session'), false)
  run.reconciler.dispose()
})

for (const recovery of ['自动恢复', '手动重新投递']) test('正式模型工具、调度器、草稿与剧情提交链路：漏领后' + recovery + '完成 delta 一次', async () => {
  const run = await harness({ beginRunning: false })
  const gate = createTavernScriptDispatch({ claimTimeoutMs: 100 })
  const adapter = createTavernScriptHostAdapter({ resolveChat: run.store.readChat, writeChat: run.store.writeChat,
    readCard: async () => ({}), worldBooks: { bound: async () => null }, scriptDispatch: gate })
  let models = 0
  run.sandbox.tavernScriptDispatch.status = gate.status
  run.sandbox.mvuSettlement = createMvuSettlementModule({ runtime: adapter, model: { async run(input) {
    models++
    await input.onToolCall({ name: 'mvu_submit_update', arguments: { operations: [{ op: 'delta', path: '/hp', value: -1 }] } })
    return {}
  } } })
  gate.claim('session', 'browser', true)
  // Deliberately deliver no notification and no claim for the first attempt.
  await run.sandbox.queueSettlement('chat')
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 10)
  assert.equal(run.get().messages[1].mvu.pendingSubmission.operations[0].value, -1)
  assert.equal(run.tasks.activity(run.get()).phase, 'pending')
  assert.equal(run.get().messages[1].mvu.receipt.deferredReason, 'claim-timeout')
  // onSettled starts its own reconciliation check after the model job resolves.
  await new Promise(resolve => setImmediate(resolve))
  gate.claim('session', 'browser', true)
  if (recovery === '手动重新投递') await run.sandbox.retrySettlement('session', 2)
  const resumed = recovery === '自动恢复'
    ? run.reconciler.wake('session')
    : run.sandbox.queueSettlement('chat') // Coalesce a concurrent delivery request.
  let offer
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setImmediate(resolve))
    offer = gate.claim('session', 'browser', true)
    if (offer.event) break
  }
  assert.ok(offer.event)
  assert.equal(gate.start('session', offer.event.id, offer.leaseToken, 'browser').started, true)
  await adapter.updateMessages('session', [{ message_id: 1, data: { stat_data: { hp: 9 } } }], 0, offer.event.id)
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 10, 'script writes remain isolated')
  // An await or timer drops the event identity; like SillyTavern, the write joins the running settlement.
  await adapter.updateMessages('session', [{ message_id: 1, data: { stat_data: { hp: 9 } } }], 0, '')
  assert.equal(gate.complete('session', offer.event.id, [1], 'browser', offer.leaseToken), true)
  await resumed
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 9)
  assert.equal(run.get().settleStatus, 'done')
  assert.equal(models, 1)
  assert.equal(gate.complete('session', offer.event.id, [1], 'browser', offer.leaseToken), true, 'duplicate receipt acknowledges the original execution without committing twice')
  await assert.rejects(adapter.updateMessages('session', [{ message_id: 1, data: { stat_data: { hp: 8 } } }], 0, offer.event.id), { code: 'MVU_SETTLEMENT_EVENT_MISMATCH' })
  assert.equal(run.get().messages[1].variables[0].stat_data.hp, 9)
  run.reconciler.dispose()
})

for (const stage of ['read']) test(`销毁期间结束的 ${stage} 不能再启动后台结算`, async () => {
  const run = await harness({ beginRunning: false })
  let release, entered
  const held = new Promise(resolve => { release = resolve })
  const reading = new Promise(resolve => { entered = resolve })
  run.sandbox[stage === 'read' ? 'readChat' : 'prepareNextWorldBookContext'] = async () => {
    const snapshot = await run.store.readChat()
    entered(); await held; return snapshot
  }
  let begins = 0
  const begin = run.tasks.begin
  run.sandbox.backgroundTasks = { ...run.tasks, begin: (...args) => { begins++; return begin(...args) } }
  const pending = run.sandbox.queueSettlement('chat')
  await reading
  run.sandbox.settlementJobs.dispose()
  release()
  await pending.catch(error => { assert.equal(error.name, 'AbortError') })
  assert.equal(begins, 0)
  run.reconciler.dispose()
})

for(const storyChanged of [false,true])test(`retry CAS revalidates concurrent ${storyChanged?'body change':'display backfill'}`,async()=>{
 const run=await harness({beginRunning:false})
 const chat=run.get()
 chat._storageRevision=1
 await run.store.writeChat(chat)
 let attempts=0,queued=0
 const patch=run.sandbox.patchChat
 run.sandbox.patchChat=async(...args)=>{
  if(++attempts===1){
   await run.store.updateChat('chat',current=>{
    current._storageRevision++
    current.messages[0].tavernPluginData={template_rendered:true}
    if(storyChanged)current.messages[1].turn=3
    return current
   })
  }
  return patch(...args)
 }
 run.sandbox.queueSettlement=async()=>{queued++}
 if(storyChanged){
  await assert.rejects(run.sandbox.retrySettlement('session',2),/只能重试当前最新正文/)
  assert.equal(queued,0)
 }else{
  await run.sandbox.retrySettlement('session',2)
  assert.equal(attempts,2);assert.equal(queued,1)
  assert.equal(run.get().messages[0].tavernPluginData.template_rendered,true)
  assert.equal(run.get().messages[1].mvu.variableRetry,true)
 }
})

test('插件结算任务：结算前的在结算待办时运行，结算后的在提交之后运行，期间本局显示后台忙', async () => {
  const h = await harness({ beginRunning: false, mvu: false })
  const seen = []
  h.sandbox.taskStateReader.read = async () => h.store.readChat()
  h.sandbox.pluginSettlementProgress = { begin: () => () => {} }
  h.sandbox.pluginApi.runSettlementTasks = async ({ gameId, phase, around, replyOnly }) => {
    const activity = h.tasks.activity(h.get())
    seen.push((replyOnly ? 'reply' : phase) + ':' + gameId + ':' + activity.role + ':' + activity.phase)
    if (around) await around(async operationId => { const inside = h.tasks.activity(h.get()); assert.equal(operationId, inside.operationId); seen.push('inside:' + inside.role + ':' + inside.busy) })
  }
  const jobs = createSettlementJobs({ run: (...args) => h.sandbox.runSettlementCycle(...args), onSettled: () => {} })
  await jobs.start('chat')
  // Parallel tasks start together with Tavern's own settlement (they run alongside it).
  assert.deepEqual(seen, ['before:session:settlement:pending', 'parallel:session:settlement:pending', 'after:session:settlement:idle', 'inside:plugin-task:true'])
  assert.equal(h.get().settleStatus, 'done')
  assert.equal(h.tasks.activity(h.get()).busy, false, 'the plugin-task operation is closed afterwards')
  seen.length = 0
  await jobs.start('chat', { afterOnly: true })
  assert.deepEqual(seen, ['reply:session:plugin-task:idle', 'after:session:plugin-task:idle', 'inside:plugin-task:true'])
  jobs.dispose()
})

for (const method of ['interruptByParent', 'interruptByUser']) {
  test(`${method} aborts a settlement before the save read and rejects a commit already in progress`, async () => {
    const committing = deferred()
    const finishCommit = deferred()
    const finishRead = deferred()
    const started = deferred()
    const returnModel = deferred()
    const h = await harness({ beginRunning: false, beforeUpdate: async metadata => {
      if (metadata?.source !== 'background.settlement.commit') return
      committing.resolve()
      await finishCommit.promise
    } })
    let context
    h.sandbox.backgroundAgentRunner.activeRequestContext = id => id === 'worker' ? context : undefined
    h.sandbox.mvuSettlement.settleVariables = async input => {
      context = { task: 'settlement', operationId: input.operationId, parentSessionId: input.sessionId }
      started.resolve(input)
      await returnModel.promise
      return { receipt: { version: 1, status: 'unchanged', changes: [] } }
    }
    const controls = createSettlementControls({ ...h.sandbox,
      cancelSettlementOperation: h.sandbox.settlementJobs.cancelOperation,
      async readChat(id) { assert.equal(id, 'chat'); await finishRead.promise; return h.store.readChat() }
    })
    const nativeCalls = []
    const prototype = { [method](...args) { nativeCalls.push({ service: this, args }); return { accepted: true } } }
    const service = Object.create(prototype)
    const dispose = installSettlementSubagentStop(service, controls.stopSettlementAgent)
    const done = h.sandbox.queueSettlement('chat')
    const { signal, operationId } = await started.promise
    if (method === 'interruptByParent') {
      service[method]('worker', 'other-parent', 'continuable')
      service[method]('worker', 'session', 'other-mode')
      assert.deepEqual(nativeCalls.splice(0), [
        { service, args: ['worker', 'other-parent', 'continuable'] },
        { service, args: ['worker', 'session', 'other-mode'] }
      ])
      assert.equal(signal.aborted, false)
    }
    service[method]('host-agent', 'session', 'continuable')
    assert.deepEqual(nativeCalls.splice(0), [{ service, args: ['host-agent', 'session', 'continuable'] }])

    // The model may be finishing when the stop reaches the host. Keep its context
    // for this call, then clear it while the native handler awaits the Chat read.
    returnModel.resolve()
    await committing.promise
    const stopped = service[method]('worker', 'session', 'continuable')
    context = undefined
    assert.equal(signal.aborted, true)
    finishCommit.resolve()
    await done
    assert.equal(h.get().timeline.operations[operationId].status, 'running')
    finishRead.resolve()
    assert.deepEqual(await stopped, { accepted: true })
    assert.equal(h.get().timeline.operations[operationId].status, 'interrupted')
    assert.equal(h.get().messages.at(-1).text, '门开了')
    assert.deepEqual(nativeCalls, [])
    dispose()
    assert.equal(Object.hasOwn(service, method), false)
    assert.equal(service[method], prototype[method])
  })
}

test('a stale native cancellation cannot abort a replacement settlement', async () => {
  const started = deferred()
  const finish = deferred()
  const jobs = createSettlementJobs({
    async run(_chatId, signal, setOperation) {
      setOperation('replacement')
      started.resolve(signal)
      await finish.promise
    },
    onSettled() {}
  })
  const done = jobs.start('chat')
  const signal = await started.promise
  assert.equal(await jobs.cancelOperation('old-operation'), undefined)
  assert.equal(signal.aborted, false)
  finish.resolve()
  await done
})

test('手动插件任务：登记为独占的后台任务，跑完后关闭；结算待办时不能启动', async () => {
  const pending = await harness({ beginRunning: false, mvu: false })
  pending.sandbox.pluginApi.manualTaskFor = async () => ({})
  await assert.rejects(pending.sandbox.startPluginTask('session', 'alpha:summary'), /正在执行 settlement/)

  const h = await harness({ beginRunning: false, mvu: false })
  await h.sandbox.queueSettlement('chat')
  let release
  const calls = []
  h.sandbox.pluginSettlementProgress = { begin: () => () => {} }
  h.sandbox.pluginApi.manualTaskFor = async (gameId, key, input) => { calls.push([gameId, key, input]) }
  h.sandbox.pluginApi.runManualTask = async ({ operationId }) => { assert.equal(operationId, h.tasks.activity(h.get()).operationId); await new Promise(resolve => { release = resolve }); return true }
  assert.deepEqual(JSON.parse(JSON.stringify(await h.sandbox.startPluginTask('session', 'alpha:summary', '人物'))), { started: true })
  assert.deepEqual(calls, [['session', 'alpha:summary', '人物']])
  const busy = h.tasks.activity(h.get())
  assert.equal(busy.role, 'plugin-task')
  assert.equal(busy.busy, true)
  await assert.rejects(h.sandbox.startPluginTask('session', 'alpha:summary'), /已有插件任务/)
  const job = h.sandbox.settlementRun.pluginTaskJob('chat')
  release()
  await job
  assert.equal(h.tasks.activity(h.get()).busy, false)
  assert.equal(h.sandbox.settlementRun.pluginTaskJob('chat'), undefined)
})

// Guards for the background task pipeline refactor (docs/design/background-task-pipeline.md):
// what Tavern's own settlement asks of the model must stay byte-identical.
function settlementRequest(input) {
  return JSON.parse(JSON.stringify({ task: input.task, persistent: input.persistent, system: input.system, tools: (input.tools || []).map(tool => tool.name),
    messages: (input.messages || []).map(message => message.content.map(block => block.text).join('')), maxToolCalls: input.maxToolCalls, temperature: input.temperature,
    turn: input.turn, backgroundTasks: input.backgroundTasks }))
}

for (const [wanted, enabled] of [[false, true], [true, false], [true, true]]) test(`无 MVU 时只为需要本轮的插件调用后台模型，wanted=${wanted}, enabled=${enabled}`, async () => {
  const run = await harness({ beginRunning: false, mvu: false })
  const requests = [], queries = []
  const api = createTavernPluginApi({ resolveGame: async sessionId => ({ sessionId, chatId: 'chat' }) })
  const tavern = Object.assign(Object.create(api.service), { ctx: { fiber: { name: 'turn-plugin' }, effect: setup => setup() } })
  tavern.settlementTool({ name: 'turn_note', description: '记录本轮', parameters: { type: 'object' },
    wanted: async context => { queries.push(context); return wanted }, enabledFor: () => enabled, execute: async () => ({ ok: true }) })
  run.sandbox.settlementItems = createSettlementItems({ plugins: () => api.settlement })
  run.sandbox.pluginApi.guideSections = async () => [{ text: '把下一幕留给访客' }]
  run.sandbox.backgroundAgentRunner.run = async input => { requests.push(input); return { text: '' } }
  await run.sandbox.queueSettlement('chat')
  assert.deepEqual(queries, [{ gameId: 'session', turn: 2 }])
  assert.equal(requests.length, wanted && enabled ? 1 : 0)
  assert.equal(run.get().settleStatus, 'done')
  if (wanted && enabled) {
    const [request] = requests
    assert.equal(request.task, 'settlement')
    assert.equal(request.persistent, true)
    assert.deepEqual(request.tools, [])
    assert.equal(request.acceptWithoutText(), true)
    const snapshot = settlementRequest(request)
    assert.equal(snapshot.turn, 2)
    assert.deepEqual(snapshot.messages, [request.messages[0].content[0].text])
    assert.match(request.messages[0].content[0].text, /门开了[\s\S]*<user_guide>[\s\S]*把下一幕留给访客/)
  }
})
