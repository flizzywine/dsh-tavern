import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

async function loadFactory() {
  const source = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  let descriptor
  const sandbox = { window: { __ModuleLoader__: { load(value) { descriptor = value } }, setInterval, clearInterval }, console, AbortController }
  vm.runInNewContext(source, sandbox)
  return descriptor.factory(function () { return {} }).createLiveTavernViewModule
}

function fakeTimers() {
  const pending = []
  let now = 0
  return {
    now: () => now,
    schedule(run, delay) {
      const timer = { run, delay, at: now + delay, cancelled: false }
      pending.push(timer)
      return timer
    },
    cancel(timer) { timer.cancelled = true },
    async runNext() {
      const timer = pending.find(function (item) { return !item.cancelled })
      assert.ok(timer, 'expected a scheduled refresh')
      timer.cancelled = true
      now = timer.at
      timer.run()
      await new Promise(function (resolve) { setImmediate(resolve) })
      return timer.delay
    },
    dropAll() { pending.forEach(function (item) { item.cancelled = true }) },
    activeDelays() { return pending.filter(function (item) { return !item.cancelled }).map(function (item) { return item.delay }) }
  }
}

function fakeIntervals() {
  const active = []
  return {
    start(run, delay) {
      const interval = { run, delay, cancelled: false }
      active.push(interval)
      return interval
    },
    stop(interval) { interval.cancelled = true },
    async tick() {
      const interval = active.find(function (item) { return !item.cancelled })
      assert.ok(interval, 'expected an active watchdog')
      interval.run()
      await new Promise(function (resolve) { setImmediate(resolve) })
      return interval.delay
    }
  }
}

const createLiveTavernViewModule = await loadFactory()

test('后台已空闲但主轮询定时器丢失时，watchdog 会恢复权威查询并解除 busy', async function () {
  const timers = fakeTimers()
  const watchdog = fakeIntervals()
  const statuses = [true, false]
  const module = createLiveTavernViewModule({
    load: async function () { return { view: { busy: statuses.shift() || false } } },
    shouldPoll(view) { return view && view.busy === true },
    now: timers.now, schedule: timers.schedule,
    cancel: timers.cancel,
    startWatchdog: watchdog.start,
    stopWatchdog: watchdog.stop,
    watchdogIntervalMs: 1000
  })
  const stop = module.subscribe('session-watchdog', function () {})

  await timers.runNext()
  assert.equal(module.getSnapshot('session-watchdog').view.busy, true)
  timers.dropAll()

  assert.equal(await watchdog.tick(), 1000)
  assert.equal(module.getSnapshot('session-watchdog').view.busy, false)
  stop()
})

test('新建对话复用 startChat 首份视图，后续失效刷新才请求服务端', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; return { view: { source: 'getSession' } } },
    shouldPoll() { return false },
    now: timers.now, schedule: timers.schedule,
    cancel: timers.cancel
  })
  module.seed('new-session', { source: 'startChat' })
  assert.equal(module.getSnapshot('new-session').phase, 'ready', '种子应立即可供首屏订阅读取')
  assert.equal(module.getSnapshot('new-session').view.source, 'startChat')
  const stop = module.subscribe('new-session', function () {})
  await timers.runNext()
  assert.equal(loads, 0)
  assert.equal(module.getSnapshot('new-session').phase, 'ready')
  assert.equal(module.getSnapshot('new-session').view.source, 'startChat')

  module.invalidate('new-session')
  await timers.runNext()
  assert.equal(loads, 1)
  assert.equal(module.getSnapshot('new-session').view.source, 'getSession')
  stop()
})

test('较旧的故事种子不能覆盖已发布的新 revision', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; return { view: { historyWindow: { revision: 10 } } } },
    shouldPoll() { return false }, now: timers.now, schedule: timers.schedule, cancel: timers.cancel
  })
  module.seed('session-revision', { historyWindow: { revision: 9 }, marker: 'new' })
  module.seed('session-revision', { historyWindow: { revision: 8 }, marker: 'stale' })
  assert.equal(module.getSnapshot('session-revision').view.marker, 'new')
  const stop = module.subscribe('session-revision', function () {})
  await timers.runNext()
  assert.equal(loads, 0)
  assert.equal(module.getSnapshot('session-revision').view.historyWindow.revision, 9)
  module.invalidate('session-revision')
  await timers.runNext()
  assert.equal(loads, 1)
  assert.equal(module.getSnapshot('session-revision').view.historyWindow.revision, 10)
  stop()
})

test('插件被动订阅不读取不可见会话，首个真实读者接管加载', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; return { view: { activity: { busy: false } } } },
    shouldPoll() { return false }, pollWhileBusy: false,
    now: timers.now, schedule: timers.schedule, cancel: timers.cancel
  })
  const states = []
  const stopPassive = module.subscribe('background-session', function (state) { states.push(state); }, [['activity']], { deferLoad: true })
  module.invalidate('background-session')
  assert.equal(loads, 0)
  assert.deepEqual(timers.activeDelays(), [])

  const stopVisible = module.subscribe('background-session', function () {}, [['activity']])
  await timers.runNext()
  assert.equal(loads, 1)
  assert.equal(states.at(-1).view.activity.busy, false)

  stopVisible()
  module.invalidate('background-session')
  assert.equal(loads, 1)
  assert.deepEqual(timers.activeDelays(), [])
  stopPassive()
})

test('人物卡删除后的状态错误进入不可用终态，不再自动重试并重复弹错', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; throw new Error('人物卡不存在: cards/Erin.json') },
    shouldPoll() { return false },
    isTerminalError(error) { return /人物卡不存在:/.test(String(error && error.message || error || '')) },
    now: timers.now, schedule: timers.schedule,
    cancel: timers.cancel
  })
  const stop = module.subscribe('deleted-card-session', function () {})

  await timers.runNext()
  const snapshot = module.getSnapshot('deleted-card-session')
  const delays = timers.activeDelays()
  stop()

  assert.equal(loads, 1)
  assert.equal(snapshot.phase, 'unavailable')
  assert.match(snapshot.error, /人物卡不存在: cards\/Erin\.json/)
  assert.deepEqual(delays, [])
})

test('状态读取持续失败时只在退避耗尽后报一次错，手动刷新可以恢复', async () => {
  const timers = fakeTimers()
  const watchdog = fakeIntervals()
  let loads = 0, fail = true
  const states = []
  const module = createLiveTavernViewModule({
    load: async () => {
      loads++
      if (fail) throw new Error('projection refused')
      return { view: { recovered: true } }
    },
    deduplicateViews: true, idlePollIntervalMs: 1000,
    now: timers.now, schedule: timers.schedule, cancel: timers.cancel,
    startWatchdog: watchdog.start, stopWatchdog: watchdog.stop
  })
  const stop = module.subscribe('s', state => states.push(state))
  assert.equal(await timers.runNext(), 0)
  for (const delay of [500, 1500, 3000]) {
    assert.equal(states.at(-1).error, '')
    await watchdog.tick()
    assert.equal(await timers.runNext(), delay)
  }
  assert.equal(module.getSnapshot('s').phase, 'unavailable')
  assert.deepEqual(states.filter(state => state.error).map(state => state.error), ['projection refused'])
  assert.deepEqual(timers.activeDelays(), [])
  await watchdog.tick()
  assert.equal(loads, 4)

  fail = false
  module.invalidate('s')
  await timers.runNext()
  assert.equal(module.getSnapshot('s').view.recovered, true)
  assert.equal(module.getSnapshot('s').error, '')
  stop()
})

test('setView 收到没有 view 的结果时不写进 store，只重读一次', async () => {
  const create = await loadFactory()
  const timer = fakeTimers()
  let loads = 0
  const live = create({
    deduplicateViews: true, pollWhileBusy: false,
    now: timer.now, schedule: timer.schedule, cancel: timer.cancel,
    load: async () => { loads += 1; return { view: { canRegenerate: true, latestAssistantTurn: 7 } } }
  })
  live.setView('s', { canRegenerate: true, latestAssistantTurn: 7 })
  assert.equal(live.getSnapshot('s').view.latestAssistantTurn, 7, '先有一份真视图')
  live.subscribe('s', function () {})
  // 失败 / 被取消的 RPC 会把 undefined 交回来。
  live.setView('s', undefined)
  assert.equal(live.getSnapshot('s').view.latestAssistantTurn, 7, '空结果不许把视图清成空')
  live.setView('s', null)
  assert.equal(live.getSnapshot('s').view.latestAssistantTurn, 7, 'null 同样不写')
  assert.deepEqual(timer.activeDelays().length > 0, true, '空结果要补读一次')
})

test('seed 空视图不落到 store', async () => {
  const create = await loadFactory()
  const timer = fakeTimers()
  const live = create({ deduplicateViews: true, pollWhileBusy: false, now: timer.now, schedule: timer.schedule, cancel: timer.cancel, load: async () => ({ view: null }) })
  live.seed('s', { canRegenerate: true, latestAssistantTurn: 3 })
  live.seed('s', null)
  live.seed('s', undefined)
  assert.equal(live.getSnapshot('s').view.latestAssistantTurn, 3, '空种子不能覆盖已有视图')
})

test('读到没有视图的结果不算读完：标成重试并自己再读，别停在 ready 上', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; return loads === 1 ? { view: null } : { view: { canRegenerate: true, latestAssistantTurn: 9 } } },
    shouldPoll() { return false }, now: timers.now, schedule: timers.schedule, cancel: timers.cancel,
    timeoutRetryDelayMs: 1500
  })
  const stop = module.subscribe('empty-view', function () {})
  await timers.runNext()
  assert.equal(module.getSnapshot('empty-view').phase, 'retrying', '空视图不能算 ready')
  assert.equal(module.getSnapshot('empty-view').view, null)
  await timers.runNext()
  assert.equal(loads, 2, '要再读一次')
  assert.equal(module.getSnapshot('empty-view').view.latestAssistantTurn, 9)
  assert.equal(module.getSnapshot('empty-view').phase, 'ready')
  stop()
})

test('没有会话 id 的读取只允许一轮，之后停在 idle 不再重试', async function () {
  const timers = fakeTimers()
  let loads = 0
  const module = createLiveTavernViewModule({
    load: async function () { loads += 1; return { view: null, emptyReason: 'no-session' } },
    shouldPoll() { return false }, now: timers.now, schedule: timers.schedule, cancel: timers.cancel,
    timeoutRetryDelayMs: 1500
  })
  const stop = module.subscribe('', function () {})
  await timers.runNext()
  assert.equal(loads, 1)
  assert.equal(module.getSnapshot('').phase, 'idle')
  assert.equal(module.getSnapshot('').view, null)
  timers.dropAll()
  stop()
})

test('读不到视图时把原因留在 state 上，界面才说得清「这一局还没有开始」', async function () {
  const timers = fakeTimers()
  const module = createLiveTavernViewModule({
    load: async function () { return { view: null, emptyReason: 'no-session' } },
    shouldPoll() { return false }, now: timers.now, schedule: timers.schedule, cancel: timers.cancel,
    timeoutRetryDelayMs: 1500
  })
  const stop = module.subscribe('ghost', function () {})
  for (let i = 0; i < 5; i += 1) { await timers.runNext() }
  assert.equal(module.getSnapshot('ghost').phase, 'unavailable')
  assert.equal(module.getSnapshot('ghost').error, 'no-session')
  stop()
})

test('只读 getSnapshot 不创建幽灵记录，空闲会话超过 maxIdleRecords 时按 LRU 淘汰', async function () {
  const timers = fakeTimers()
  const loaded = []
  const module = createLiveTavernViewModule({
    load: async function (sessionId) { loaded.push(sessionId); return { view: { marker: sessionId } } },
    shouldPoll() { return false },
    maxIdleRecords: 2,
    now: timers.now, schedule: timers.schedule, cancel: timers.cancel
  })

  assert.equal(module.getSnapshot('never-visited').phase, 'idle')
  assert.equal(module.getSnapshot('never-visited').view, null)
  module.invalidate()
  assert.deepEqual(loaded, [], '未订阅/未加载过的会话不应因 getSnapshot 被记入 records')

  const stopActive = module.subscribe('active', function () {})
  await timers.runNext()
  const stop1 = module.subscribe('s1', function () {})
  await timers.runNext()
  const stop2 = module.subscribe('s2', function () {})
  await timers.runNext()
  const stop3 = module.subscribe('s3', function () {})
  await timers.runNext()

  stop1()
  stop2()
  stop3()

  assert.equal(module.getSnapshot('active').view.marker, 'active', '有订阅者的活跃会话不会被淘汰')
  assert.equal(module.getSnapshot('s1').view, null, '最早变为空闲的 s1 应已被淘汰')
  assert.equal(module.getSnapshot('s2').view.marker, 's2', '最近空闲的 s2 保留')
  assert.equal(module.getSnapshot('s3').view.marker, 's3', '最近空闲的 s3 保留')
  stopActive()
})
