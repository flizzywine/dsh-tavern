import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'
import { readFileSync } from 'node:fs'

const sidebar = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
const cardList = readFileSync(new URL('../tavern-plugin/src/client/features/card-list.js', import.meta.url), 'utf8')
function fixture() {
  const draft = { card: { path: 'fixture.json' }, preparationId: 'draft', index: 2, userName: '玩家', requestMode: 'dsh' }
  const state = { openingPicker: draft, picking: true, uiMode: 'play', requestMode: 'dsh' }
  const ctx = vm.createContext({ ...state, busy: false, compatibilityAvailable: true,
    autoOpenedCardSessionRef: { current: '' }, workbenchHome: { current: null },
    playPrewarmRef: { current: { cancel() {} } }, cardBatch: { reset() {} },
    tavernErrorHub: { clear() {}, report() {}, resolve() {} }, setCards() {}, setMenuSession() {}, setCardEntry() {}, setError() {}, setChatImport() {}, setBusy() {},
    setOpeningPicker(value) { ctx.openingPicker = state.openingPicker = value },
    setPicking(value) { ctx.picking = state.picking = value },
    setUiMode(value) { ctx.uiMode = state.uiMode = value },
    setRequestMode(value) { ctx.requestMode = state.requestMode = value },
    call: async () => ({}), unarchivedHistory: [], groupOfMode: v => v, isPlayMode: v => v !== 'card',
    props: { sessions: { clear() {} } }, window: { localStorage: { setItem() {} } },
    openSessionWhenReady: async () => {}, askConfirm: async () => false,
  })
  for (const name of ['openPicker', 'switchMode']) vm.runInContext(sourceFunction(sidebar, name), ctx)
  return { ctx, state, draft }
}

for (const targetMode of ['card', 'story']) test(`完成 ${targetMode} 创建时只释放已经开局的准备页`, async () => {
  const { ctx, state, draft } = fixture()
  const calls = []
  const dismissed = []
  Object.assign(ctx, { nativeDismiss: { current: (...args) => dismissed.push(args) }, setPendingOpen() {}, publishSessionMode() {}, CustomEvent: class {},
    call: async (method, args) => calls.push([method, args.id]) })
  ctx.window.dispatchEvent = () => {}
  vm.runInContext(sourceFunction(sidebar, 'finishPendingOpen'), ctx)
  await ctx.finishPendingOpen({ sessionId: 'created', targetMode })
  assert.deepEqual(dismissed, [['picker', false]])
  assert.equal(state.openingPicker, targetMode === 'card' ? draft : null)
  assert.deepEqual(calls, targetMode === 'card' ? [] : [['releaseOpeningPreparation', 'draft']])
})

function startupFixture(initial = 'loading') {
  const timers = new Map()
  const listeners = new Set()
  const ctx = vm.createContext({
    sidebarStartupHandled: false,
    window: {
      setTimeout(fn, delay) { timers.set(fn, delay); return fn },
      clearTimeout(fn) { timers.delete(fn) },
    },
  })
  vm.runInContext(sourceFunction(sidebar, 'afterInitialSessionOpen'), ctx)
  let openState = initial
  const session = {
    getSnapshot: () => ({ openState }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const sessions = { current: 'blank', binding: () => ({ session }) }
  const calls = []
  const cancel = ctx.afterInitialSessionOpen(sessions, 'blank', () => calls.push('open'))
  return {
    ctx, sessions, calls, timers, listeners, cancel,
    change(state) { openState = state; for (const notify of listeners) notify() },
    flush() { for (const fn of [...timers.keys()]) fn() },
  }
}

test('首屏自动恢复等宿主的右栏就绪，已打开或旧版宿主无须等候', () => {
  for (const state of ['open', 'error', null]) {
    const f = startupFixture(state)
    assert.deepEqual(f.calls, ['open'])
    assert.equal(f.timers.size, 0)
  }
  for (const state of ['open', 'error', 'loading']) {
    const f = startupFixture()
    f.change(state)
    assert.deepEqual(f.calls, [])
    const [delay] = f.timers.values()
    if (state === 'loading') assert.ok(delay > 0 && delay < 2000)
    else assert.equal(delay, 0)
    f.flush()
    assert.deepEqual(f.calls, ['open'])
    assert.equal(f.listeners.size + f.timers.size, 0)
  }
})

test('手动打开、切换或卸载后，初始会话就绪不能再抢走当前页面', () => {
  for (const interrupt of [f => { f.ctx.sidebarStartupHandled = true }, f => { f.sessions.current = 'other' }, f => f.cancel()]) {
    const f = startupFixture()
    f.change('open')
    interrupt(f)
    f.flush()
    assert.deepEqual(f.calls, [])
    assert.equal(f.listeners.size + f.timers.size, 0)
  }
})

function sessionFixture() {
  const calls = []
  const timers = []
  const ctx = vm.createContext({
    window: { setTimeout(fn) { timers.push(fn) } },
    prefetchStoryOnSwitch() {},
    sessionListRecoveryRef: { current: { open: async id => { calls.push(['open', id]) } } },
    liveTavernView: { invalidate: id => calls.push(['view', id]) },
    tavernCoordination: { invalidate: id => calls.push(['coordination', id]) },
    call: async (method, args) => { calls.push([method, args.sessionId]) },
    refresh: async groups => { calls.push(['refresh', ...groups]) },
    setError(message) { if (message) calls.push(['error', message]) },
  })
  vm.runInContext(sourceFunction(sidebar, 'openSessionWhenReady'), ctx)
  return { ctx, calls, runTimers() { for (const run of timers.splice(0)) run() } }
}

test('会话打开后立即挂载，最近打开排序在后台写入并刷新', async () => {
  const { ctx, calls, runTimers } = sessionFixture()
  await ctx.openSessionWhenReady('session-fast')
  assert.deepEqual(calls, [['open', 'session-fast']])
  runTimers()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(1), [
    ['view', 'session-fast'], ['coordination', 'session-fast'],
    ['markConversationOpened', 'session-fast'], ['refresh', 'sessions'],
  ])
})

test('取消切换后不再刷新目标视图或更新最近打开时间', async () => {
  const { ctx, calls, runTimers } = sessionFixture()
  const controller = new AbortController()
  await ctx.openSessionWhenReady('cancelled', controller.signal)
  controller.abort()
  runTimers()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [['open', 'cancelled']])
})

test('最近打开请求发出后取消切换，迟到的结果不再刷新列表或报告错误', async () => {
  for (const failed of [false, true]) {
    const { ctx, calls, runTimers } = sessionFixture()
    const controller = new AbortController()
    let finish
    ctx.call = () => new Promise((resolve, reject) => { finish = failed ? reject : resolve })
    await ctx.openSessionWhenReady('pending', controller.signal)
    runTimers()
    controller.abort()
    finish(new Error('cancelled'))
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, [['open', 'pending'], ['view', 'pending'], ['coordination', 'pending']])
  }
})

test('切换游玩 / 卡片时回到该模式下最近用过的对话，而不是最新创建的（#220）', async () => {
  const { ctx } = fixture()
  const opened = []
  vm.runInContext(sourceFunction(cardList, 'tavernHistoryActivity'), ctx)
  vm.runInContext(sourceFunction(sidebar, 'tavernSessionUiMode'), ctx)
  const pluginTask = 'fixture/reading'
  Object.assign(ctx, {
    pluginModeByTask: new Map([[pluginTask, { task: pluginTask }]]),
    summaries: { 'card-old': { updatedAt: 500 } }, groupOfMode: mode => mode === 'card' ? 'card' : 'play',
    openSavedConversation: async item => { opened.push(item.sessionId) },
    unarchivedHistory: [
      { sessionId: 'card-new', mode: 'card', createdAt: 300, updatedAt: 300, lastOpenedAt: 300 },
      { sessionId: 'card-old', mode: 'card', createdAt: 100, updatedAt: 100, lastOpenedAt: 100 },
      { sessionId: 'reading', mode: 'card', task: pluginTask, createdAt: 600, updatedAt: 600, lastOpenedAt: 600 },
      { sessionId: 'play-new', mode: 'story', requestMode: 'dsh', createdAt: 300, updatedAt: 300, lastOpenedAt: 300 },
      { sessionId: 'play-old', mode: 'story', requestMode: 'dsh', createdAt: 100, updatedAt: 100, lastOpenedAt: 900 },
    ],
  })
  await ctx.switchMode('card')
  await ctx.switchMode('play')
  await ctx.switchMode('task:' + pluginTask)
  assert.deepEqual(opened, ['card-old', 'play-old', 'reading'])
})
