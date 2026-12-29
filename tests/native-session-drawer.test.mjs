import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runAndroidInstrumentation } from './fixtures/run-android-instrumentation.mjs'
import { setImmediate } from 'node:timers/promises'
import vm from 'node:vm'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const source = readFileSync(new URL('../tavern-plugin/src/client/modules/native-session-drawer.js', import.meta.url), 'utf8')

function harness(localStorage) {
  let next = 0, visible = '', phase = 'active'
  const sent = [], selected = [], timers = new Map(), frames = new Map()
  const bounds = { left: 0, top: 0, width: 300, height: 600, right: 300, bottom: 600 }
  const body = {
    getAttribute: name => name === "data-content-phase" ? phase : visible, closest: () => null,
    getClientRects: () => [bounds], getBoundingClientRect: () => bounds,
    querySelectorAll: () => [scroll]
  }
  const scroll = { closest: selector => selector === "[data-conversation-session]" ? body : null,
    getClientRects: () => [bounds], getBoundingClientRect: () => bounds }
  const host = {
    localStorage, AbortController, innerWidth: 400, innerHeight: 800,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    document: { querySelectorAll: () => [body] },
    setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(fn) { frames.set(++next, fn); return next },
    cancelAnimationFrame(id) { frames.delete(id) },
  }
  const port = { postMessage(data) { sent.push(JSON.parse(data)) }, close() { this.closed = true } }
  const model = { current: {
    current: 'A', collapsed: true, busy: false,
    history: [{ sessionId: 'B', title: '"B"', cardName: '小明', favorite: true, preview: 'private' },
      { sessionId: 'A', title: 'A' }],
    title: row => row.title,
    create: () => { selected.push("new") },
    select: row => { selected.push(row.sessionId) },
    nativeDismiss: { current: null },
  } }
  const { connect } = vm.runInNewContext(source + '\n;({ connect: connectTavernDrawer })')
  const channel = connect(host, port, model)
  return { port, host, sent, selected, model, channel, timers, frames,
    receive(type, request = 0, id = 'B', value) { port.onmessage({ data: JSON.stringify({ type, request, id, value }) }) },
    show(id, nextPhase = 'active') { visible = id; phase = nextPhase },
    tick(ms) {
      for (const [key, task] of [...timers]) {
        if (task.ms === ms) { timers.delete(key); task.fn() }
      }
    },
    paint() { for (const [key, fn] of [...frames]) { frames.delete(key); fn() } },
  }
}

test('原生侧栏仅传当前模式的有序摘要，握手后接管和热卸载可恢复', () => {
  const t = harness()
  assert.deepEqual(t.sent[0].rows, [
    { id: 'B', title: '"B"', card: '小明', favorite: true },
    { id: 'A', title: 'A', card: '', favorite: false },
  ])
  assert.equal(t.host.__dshOpenNativeDrawer, undefined)
  t.receive('attached')
  assert.equal(t.host.__dshOpenNativeDrawer(true, false), true)
  assert.deepEqual(t.sent.at(-1), { type: 'drag', reduced: false })
  t.model.current.collapsed = false
  assert.equal(t.host.__dshOpenNativeDrawer(false, true), false)
  t.channel.schedule()
  t.channel.schedule()
  t.tick(50)
  assert.equal(t.sent.length, 3)
  t.channel.schedule()
  t.tick(50)
  assert.equal(t.sent.length, 3)
  t.receive('off')
  assert.equal(t.port.closed, true)
  assert.equal(t.host.__dshOpenNativeDrawer, undefined)
  assert.equal(t.timers.size, 0)
})

test('切换只走一次已存在的存档，主会话与可见区域都切到目标后一帧才释放', async () => {
  const t = harness()
  t.receive('attached')
  t.receive('select', 1, 'removed')
  assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 1 })
  t.receive('select', 2)
  t.receive('select', 2)
  t.receive('select', 3, 'A')
  assert.equal(t.host.__dshOpenNativeDrawer(false, false), false)
  await setImmediate()
  assert.deepEqual(t.selected, ['B'])
  assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 3 })
  t.model.current.current = 'B'
  t.show('A')
  t.tick(16)
  assert.equal(t.frames.size, 0)
  t.show('B')
  t.tick(16)
  assert.equal(t.frames.size, 1)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 2 })
  assert.equal(t.timers.size, 0)
  assert.equal(t.host.__dshOpenNativeDrawer(false, true), true)
  assert.deepEqual(t.sent.at(-1), { type: 'show', reduced: true })
})

test('目标 settling、旧帧和过期揭示都不能启动目标场景，首帧确认后与原生退出同步', async () => {
  const t = harness()
  t.receive('attached')
  t.receive('select', 1, 'B', 'scene')
  assert.equal(t.host.__dshNativeStorySceneHold, 'B')
  await setImmediate()
  t.model.current.current = 'B'
  t.show('B', 'settling')
  t.tick(16)
  assert.equal(t.frames.size, 0)
  t.show('B')
  t.tick(16)
  assert.equal(t.frames.size, 1)
  t.show('A')
  t.paint()
  assert.equal(t.sent.some(m => m.type === 'ready'), false)
  t.show('B')
  t.tick(16)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 1 })
  t.receive('revealSession', 2)
  assert.equal(t.host.__dshNativeStorySceneHold, 'B')
  t.receive('checkReveal', 1)
  assert.deepEqual(t.sent.at(-1), { type: 'revealReady', request: 1 })
  t.receive('revealSession', 1)
  assert.equal(t.host.__dshNativeStorySceneHold, null)
  assert.equal(t.timers.size, 0)
})

test('checkReveal 复核未通过时回 revealHold 并只保留一条可见性轮询，恢复可见后重新确认', async () => {
  const t = harness()
  t.receive('attached')
  t.receive('select', 1, 'B', 'scene')
  await setImmediate()
  t.model.current.current = 'B'
  t.show('B')
  t.tick(16)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 1 })

  // 复核前目标短暂离屏：绝不回 revealReady，明确回 revealHold。
  t.show('A')
  t.receive('checkReveal', 1)
  assert.deepEqual(t.sent.at(-1), { type: 'revealHold', request: 1 })
  assert.equal(t.sent.some(m => m.type === 'revealReady'), false)

  // 重复复核不会叠加多条 checkVisible 定时轮询。
  t.receive('checkReveal', 1)
  assert.deepEqual(t.sent.at(-1), { type: 'revealHold', request: 1 })
  const pollTimers = [...t.timers.values()].filter(task => task.ms === 16)
  assert.equal(pollTimers.length, 1, '同一时间最多一条 16ms 可见性轮询定时器')

  // 目标重新可见并连续一帧稳定后再次报告 ready，复核通过回 revealReady。
  t.show('B')
  t.tick(16)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 1 })
  t.receive('checkReveal', 1)
  assert.deepEqual(t.sent.at(-1), { type: 'revealReady', request: 1 })
})

test('原生侧栏在模拟器验收：未经确认绝不收起、超时恢复与旧版兼容', (t) => {
  const serial = process.env.DSH_ANDROID_TEST_SERIAL
  if (!serial) {
    t.diagnostic('未设置 DSH_ANDROID_TEST_SERIAL，跳过模拟器原生交接验收')
    return
  }
  const repo = path.resolve(import.meta.dirname, '..')
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsh-drawer-handoff-'))
  try {
    runAndroidInstrumentation({
      repo,
      tmp,
      serial,
      fixtureJava: path.join(repo, 'tests/fixtures/NativeDrawerHandoffTest.java'),
      fixtureClass: 'io.github.flizzywine.dshtavern.bionic.NativeDrawerHandoffTest',
      okMarker: 'DRAWER_HANDOFF_OK',
    })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('超时、拒绝、卸载和延迟响应均不能覆盖新选择', async () => {
  const t = harness()
  let release
  t.model.current.select = () => new Promise(resolve => { release = resolve })
  t.receive('select', 1)
  await setImmediate()
  t.tick(8000)
  assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 1 })
  t.model.current.select = () => { throw Error('deleted') }
  t.receive('select', 2)
  release()
  await setImmediate()
  assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 2 })
  assert.equal(t.frames.size + t.timers.size, 0)
  t.receive('select', 3)
  t.channel.dispose()
  await setImmediate()
  assert.equal(t.sent.at(-1).type, 'detach')
  assert.equal(t.frames.size + t.timers.size, 0)
})

test('未认证的网页消息和子框架不能注入会话端口', () => {
  const host = { DshTavernNative: {}, addEventListener(name, fn) { this.receive = fn } }
  host.top = host
  const React = { useRef: current => ({current}), useLayoutEffect: fn => fn(), useEffect: fn => fn() }
  const use = vm.runInNewContext(source + '\nuseTavernNativeDrawer', { window: host, React })
  use({ history: [] })
  const data = 'dsh-native-drawer-v1'
  const ports = [{}]
  host.receive({ isTrusted: false, source: null, data, ports })
  host.receive({ isTrusted: true, source: {}, data, ports })
  assert.equal(ports[0].onmessage, undefined)
})

test('目标打开失败后仅在仍停留在失败会话时恢复上一局', async () => {
  for (const next of ['B', 'C']) {
    const t = harness()
    t.model.current.select = row => {
      t.selected.push(row.sessionId)
      if (row.sessionId === 'B') {
        t.model.current = { ...t.model.current, current: next }
        throw Error('opening failed')
      }
    }
    t.receive('select', 1)
    await setImmediate()
    assert.deepEqual(t.selected, next === 'B' ? ['B', 'A'] : ['B'])
    assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 1 })
  }
})

test('移动端产物按能力交接左右侧栏，旧版和关闭实验后仍走网页路径', () => {
  const bundle = readFileSync(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8')
  const body = ['openNativeDrawer', 'toggleDrawer', 'tryLock'].map(name => {
    const start = bundle.indexOf('function ' + name + '(')
    assert.ok(start > 0)
    return bundle.slice(start, bundle.indexOf('\n}', start) + 2)
  }).join('\n')
  const calls = []
  const target = {}
  const host = {
    matchMedia: () => ({ matches: true }),
    __dshOpenNativeDrawer(drag) { calls.push(drag ? 'drag' : 'tap'); return true },
  }
  const api = vm.runInNewContext(body + '\n;({ toggleDrawer, tryLock })', {
    window: host, Element: Object, PHONE_DRAWER_QUERY: '', LOCK_PX: 8,
    startX: 0, startY: 0, strokeMode: 'pending', getFrame: () => ({ hasAttribute: () => true }),
    isReducedMotion: () => false, getComputedStyle: () => ({direction: 'ltr'}),
    closeDrawerAnimated: () => false, openDrawerAfterKeyboard: fn => fn(),
    foreignModalOpen: () => false, getRightDrawer: () => null, drawerOpening: () => {},
    openDrawerAnimated() { calls.push('web'); return true },
    reset() {}, dragMarkYields: () => false, floatingWidgetYields: () => false,
    filesPanelOpen: () => false, drawerOpen: () => false, releaseTextFocus() {},
    closedStateStrokeMode: rightward => rightward ? 'drawer' : 'files',
    markStrokeConsumed() {}, markStrokeLocked() {},
    startFollow() { calls.push('follow') },
  })
  api.toggleDrawer({})
  api.tryLock({ target, clientX: 4, clientY: 50 }, () => false)
  api.tryLock({ target, clientX: 70, clientY: 1 }, () => false)
  api.tryLock({ target, clientX: -70, clientY: 1 }, () => false)
  host.__dshNativeRight = closing => { calls.push(closing ? 'closeRight' : 'openRight'); return true }
  api.tryLock({ target, clientX: -70, clientY: 1 }, () => false)
  delete host.__dshOpenNativeDrawer
  api.toggleDrawer({})
  assert.deepEqual(calls, ['tap', 'drag', 'openRight', 'web'])
})

test('右栏预览不触发开关，快滑不依赖 click，回弹和迟到的交接不改动其他会话', () => {
  const t = harness()
  const attributes = new Map()
  const panel = {
    dataset: { sidebarRightSession: 'A' },
    hasAttribute: key => attributes.has(key),
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: key => attributes.delete(key),
  }
  let changes = 0
  const service = {
    mounted: { getSnapshot: () => panel.dataset.sidebarRightSession },
    isExpanded: () => attributes.has('data-sidebar-right-open'),
    toggleExpanded() {
      changes++
      if (this.isExpanded()) attributes.delete('data-sidebar-right-open')
      else attributes.set('data-sidebar-right-open', 'true')
    },
  }
  Object.assign(t.host, { Event, dispatchEvent() {} })
  Object.assign(t.host.document, { addEventListener() {}, removeEventListener() {}, querySelector: () => panel })
  const { install } = vm.runInNewContext(source + '\n;({install: installNativeRightDrawer})', { tavernNativeRightPanel: service, prepareNativeRightPanel() {} })
  const right = install(t.host, msg => t.sent.push(msg), () => true)
  const start = () => {
    assert.equal(t.host.__dshNativeRight(service.isExpanded(), false), true)
    const { request } = t.sent.at(-1)
    right.receive({ type: 'rightStage', request })
    assert.equal(t.sent.at(-1).type, 'rightStaged')
    return request
  }
  const finish = (request, value) => {
    right.receive({ type: 'rightFinish', request, value })
    t.paint()
  }
  const marker = 'data-dsh-native-right'
  const first = start()
  assert.equal(attributes.get(marker), 'show')
  assert.equal(changes, 0)
  finish(first, false)
  assert.equal(changes, 0)
  assert.equal(attributes.has(marker), false)
  const fast = start()
  finish(first, true)
  assert.equal(changes, 0)
  finish(fast, true)
  assert.equal(changes, 1)
  assert.equal(t.sent.at(-1).type, 'rightDone')
  const cancel = start()
  assert.equal(attributes.get(marker), 'hide')
  finish(cancel, true)
  assert.equal(changes, 1)
  finish(start(), false)
  assert.equal(changes, 2)
  const stale = start()
  panel.dataset.sidebarRightSession = 'B'
  finish(stale, true)
  assert.equal(t.sent.at(-1).type, 'rightFailed')
  assert.equal(changes, 2)
  start()
  t.tick(4000)
  assert.equal(attributes.has(marker), false)
  assert.equal(t.sent.at(-1).type, 'rightFailed')
  start()
  right.dispose()
  assert.equal(attributes.has(marker), false)
  assert.equal(t.host.__dshNativeRight, undefined)
  assert.equal(t.timers.size, 0)
})

test('原生重命名防止覆盖后来改过的标题，收藏设置幂等，列表删除后不能操作', async () => {
  const t = harness(), updated = []
  const state = t.model.current
  state.play = true
  state.rename = async (row, value) => { row.title = value; updated.push(value) }
  state.favorite = async (row, value) => { row.favorite = value; updated.push(value) }
  async function write(type, request, value, before) {
    t.port.onmessage({data: JSON.stringify({type, request, id: 'B', value, before})})
    await setImmediate()
    return t.sent.at(-1).type
  }
  assert.equal(await write('rename', 1, '  新标题  ', '"B"'), 'done')
  assert.equal(await write('rename', 2, '覆盖', '"B"'), 'failed')
  assert.equal(await write('rename', 3, 'x'.repeat(81), '新标题'), 'failed')
  assert.equal(await write('favorite', 4, false), 'done')
  assert.equal(await write('favorite', 5, false), 'done')
  assert.equal(await write('favorite', 6, 'false'), 'failed')
  assert.equal(await write('rename', 7, '', '新标题'), 'done')
  state.history.shift()
  assert.equal(await write('favorite', 8, true), 'failed')
  assert.deepEqual(updated, ['新标题', false, ''])
})

test('原生页面遮挡和热卸载都能正确通知舞台', () => {
  const t = harness(), events = []
  t.host.Event = Event
  t.host.dispatchEvent = event => events.push([event.type, t.host.__dshNativePageCovered])
  t.receive('covered')
  t.receive('covered')
  t.receive('off')
  assert.deepEqual(events, [['dsh-native-page-visibility', true], ['dsh-native-page-visibility', false]])
})

function modelHarness() {
  const t = harness()
  const calls = []
  const state = {
    status: 'ready', current: { provider: 'internal', model: 'm1', reasoningEffort: 'high' },
    groups: [{ id: 'internal', name: '提供商', models: [
      { id: 'm1', name: '当前' }, { id: 'm2', name: '另一个', reasoning: { defaultEffort: 'medium' } },
    ] }], failures: [{ message: 'private' }],
  }
  const directory = {
    load: async () => state, store: { getSnapshot: () => state },
    select: async row => { calls.push(JSON.parse(JSON.stringify(row))); return { ok: true } },
  }
  t.model.current.models = () => directory
  return { ...t, calls, state, directory }
}

test('手机抽屉一直渲染宽版列表时按宿主折叠标记接管，网页侧栏展开后退出接管', () => {
  const markers = new Set(['data-sidebar-drawer', 'data-sidebar-collapsed'])
  const shell = { hasAttribute: name => markers.has(name) }
  const host = { DshTavernNative: {}, document: { querySelector: () => shell },
    addEventListener(name, fn) { this.receive = fn }, setTimeout(fn) { this.tick = fn; return 1 } }
  host.top = host
  const React = { useRef: current => ({ current }), useLayoutEffect: fn => fn(), useEffect: fn => fn() }
  let changed
  class MutationObserver { constructor(fn) { changed = fn } observe(node) { assert.equal(node, shell) } }
  const use = vm.runInNewContext(source + '\nuseTavernNativeDrawer', { window: host, React, MutationObserver })
  use({ history: [], collapsed: false })
  const sent = []
  const port = { postMessage(data) { sent.push(JSON.parse(data)) } }
  host.receive({ isTrusted: true, source: null, data: 'dsh-native-drawer-v1', ports: [port] })
  assert.equal(sent[0].collapsed, true)
  port.onmessage({ data: '{"type":"attached"}' })
  assert.equal(host.__dshOpenNativeDrawer(false, false), true)
  markers.delete('data-sidebar-collapsed')
  changed()
  host.tick()
  assert.equal(sent.at(-1).collapsed, false)
  assert.equal(host.__dshOpenNativeDrawer(false, false), false)
  markers.add('data-sidebar-collapsed')
  changed()
  host.clearTimeout = () => {}
  assert.equal(host.__dshOpenNativeDrawer(true, false), true)
  assert.equal(sent.at(-2).collapsed, true)
  assert.equal(sent.at(-1).type, 'drag')
})
test('新版 APK 读取原版主题、扩展模式、分组与预览，按钮仅操作当前挂载的控件', async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<div class="dsh-tavern-sidebar" style="color:rgb(20,20,19)">
    <div data-slot="sidebar.settings"><div data-slot="settings.launcher"><button aria-haspopup="menu">账户</button></div></div>
    <button class="dsh-tavern-side-collapse">收起</button>
    <div class="dsh-tavern-mode-switch"><button class="active" data-native-mode="play">游玩</button><button data-native-mode="card">卡片</button><button data-native-mode="task:work">创作</button><button disabled data-native-mode="task:disabled">禁用</button></div>
    <button class="dsh-tavern-side-new">选择人物卡 · 新开游玩</button>
    <div class="dsh-tavern-history-heading"><span>游玩历史</span><button>管理</button></div>
    <div class="dsh-tavern-side-list"><section>
      <button class="dsh-tavern-history-group-toggle"><span class="dsh-tavern-history-group-name">书店</span><span class="dsh-tavern-history-group-count">1</span></button>
      <div class="dsh-tavern-history-group-items"><div class="dsh-tavern-side-row" data-native-session="A">
        <span class="dsh-tavern-side-row-title">开局</span><div class="dsh-tavern-side-row-preview">推门</div>
        <button class="dsh-tavern-side-row-expand"></button>
        <button class="dsh-tavern-side-row-more">⋯</button>
      </div></div>
    </section></div>
    <button class="dsh-tavern-update-button" disabled>检查更新</button>
  </div>`)
  await page.addScriptTag({ content: source })
  const result = await page.evaluate(async () => {
    const calls = []
    document.addEventListener('click', e => calls.push(e.target.textContent))
    let snapshot
    const port = { postMessage(value) { snapshot = JSON.parse(value) }, close() {} }
    const unread = new Map(['B', 'C', 'D', 'E'].map(sessionId => [sessionId, { sessionId, unreadCount: sessionId === 'B' ? 3 : 1 }]))
    const state = { collapsed: true, current: 'A', history: [{sessionId:'A'}, ...unread.values()], title: () => '开局',
      unread, unreadLabel: '未读回复', unreadTitle: item => item.sessionId,
      sideList: { current: document.querySelector('.dsh-tavern-side-list') } }
    const channel = connectTavernDrawer(window, port, {current: state})
    const send = data => port.onmessage({data: JSON.stringify(data)})
    send({type:'attached',value:4})
    const layout = snapshot.layout
    if (snapshot.navigation !== undefined || snapshot.models !== undefined || snapshot.library !== undefined) throw Error('旧协议字段应已移除')
    if (layout.modes.some(mode => !mode.mode)) throw Error('模式按钮应带模式键')
    if (layout.entries.some(entry => entry.menu)) throw Error('会话菜单入口应由原生处理')
    const press = button => send({type:'sidebar', id: button.id})
    press(layout.modes[2])
    press(layout.entries[0].group)
    if (layout.updates) throw Error("APK 更新由启动页负责")
    press(layout.modes[3])
    document.querySelector('.dsh-tavern-mode-switch').remove()
    press(layout.modes[2])
    channel.dispose()
    return { layout, calls }
  })
  assert.equal(result.layout.colors.ink, 0xff141413 | 0)
  assert.equal(result.layout.entries[0].expanded, true)
  assert.equal(result.layout.entries[1].session, 'A')
  assert.equal(result.layout.entries[1].preview, '推门')
  assert.deepEqual(result.layout.unread.items.map(item => [item.session, item.unreadCount]),
    [['B', 3], ['C', 1], ['D', 1], ['E', 1]], '原生栏需要完整的未读列表和每个会话的回复数')
  assert.equal(result.layout.modes[2].mode, 'task:work')
  assert.deepEqual(result.calls, ['创作', '书店1'])
})

test('置顶独立于收藏，重连保留顺序，取消后恢复原排序', () => {
  const store = new Map()
  const storage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) }
  const t = harness(storage)
  const pin = (channel, value) => channel.port.onmessage({ data: JSON.stringify({
    type: 'pin', request: 1, id: 'A', value,
  }) })
  pin(t, true)
  assert.equal(t.sent.at(-1).type, 'done')
  assert.deepEqual(t.sent.at(-2).rows.map(row => row.id), ['A', 'B'])
  const reopened = harness(storage)
  assert.equal(reopened.sent[0].rows[0].pinned, true)
  assert.equal(reopened.sent[0].rows[0].favorite, false)
  pin(reopened, false)
  assert.deepEqual(reopened.sent.at(-2).rows.map(row => row.id), ['B', 'A'])
  assert.equal(reopened.sent.at(-2).rows[0].favorite, true)
})
test('原生侧栏设置只反馈一次；宿主的合成点按不重复振，网页真实点按仍有反馈', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ isMobile: true, hasTouch: true })
  const launcher = readFileSync(new URL('../tavern-plugin/src/client/asset-launcher.js', import.meta.url), 'utf8')
  const { build } = await import('esbuild')
  const { fileURLToPath } = await import('node:url')
  const bridge = await build({ entryPoints: [fileURLToPath(new URL('../tavern-plugin/packages/dsh-web-mobile/src/client/effects/native-bridge.ts', import.meta.url))],
    bundle: true, write: false, format: 'iife', globalName: 'mobile' })
  await page.setContent('<div data-slot="settings.launcher"><button aria-haspopup="menu">账户</button></div>')
  await page.addScriptTag({ content: bridge.outputFiles[0].text })
  await page.addScriptTag({ content: launcher.slice(launcher.indexOf('let settingsWatch'), launcher.indexOf('function stageNav')) + '\n' + source })
  await page.evaluate(() => {
    window.pulses = []; window.events = []; window.replies = []
    window.DshTavernNative = { haptic(kind) { pulses.push(kind) } }
    mobile.installNativeBridge({ effect(run) { run() } })
    const launch = document.querySelector('button')
    launch.onclick = event => {
      events.push(event.isTrusted)
      const item = document.createElement('button')
      item.setAttribute('role', 'menuitem'); item.textContent = '设置'
      item.onclick = e => {
        events.push(e.isTrusted); item.remove()
        const panel = document.createElement('section')
        panel.dataset.shortcutModal = 'settings'; panel.textContent = '设置'; document.body.append(panel)
      }
      document.body.append(item)
    }
    const port = { postMessage(data) { replies.push(JSON.parse(data)) }, close() {} }
    const state = { collapsed: true, current: 'A', history: [], manage() {}, nativeDismiss: {} }
    connectTavernDrawer(window, port, { current: state })
    window.requestSettings = request => port.onmessage({ data: JSON.stringify({ type: 'panel', id: 'settings', request }) })
    requestSettings(1); requestSettings(1); requestSettings(2)
  })
  await page.waitForFunction(() => replies.some(r => r.type === 'panelReady' && r.request === 1))
  assert.deepEqual(await page.evaluate(() => events), [false, false], '宿主入口和菜单都由 JS 代点')
  assert.deepEqual(await page.evaluate(() => pulses), ['tap'], '一次原生点击只有一次触感，包括重放/忙碌请求')
  await page.evaluate(() => document.querySelector('section').remove())
  await page.waitForFunction(() => replies.some(r => r.type === 'panelClosed'))
  await page.locator('[aria-haspopup=menu]').tap()
  await page.getByRole('menuitem').tap()
  assert.deepEqual(await page.evaluate(() => events), [false, false, true, true])
  assert.equal(await page.evaluate(() => pulses.length), 3, '网页路径每次真实点按仍只反馈一次')
  await page.evaluate(() => {
    document.querySelector('section').remove()
    DshTavernNative.haptic = () => { throw Error('bridge unavailable') }
    requestSettings(3)
  })
  await page.waitForFunction(() => replies.some(r => r.type === 'panelReady' && r.request === 3))
})

test('网页面板迟到、请求替换或侧栏卸载时不交接旧画面', () => {
  const t = harness()
  let time = 0
  let mounted = false
  const target = {
    closest: () => null,
    getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, right: 100, top: 0, bottom: 100 }),
  }
  Object.assign(t.host, {
    innerWidth: 360, innerHeight: 720, performance: { now: () => time },
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
  })
  t.host.document.querySelector = selector => mounted && selector === '.dsh-tavern-history-manager' ? target : null
  t.model.current.manage = () => {}
  t.model.current.closePanel = () => {}
  t.receive('panel', 1, 'manage')
  t.paint()
  assert.equal(t.sent.at(-1).type, 'list', '目标出现前不应交接')
  mounted = true
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'panelReady', request: 1 })
  t.receive('panel', 2, 'manage')
  assert.deepEqual(t.sent.at(-1), { type: 'panelFailed', request: 2 })
  mounted = false
  t.receive('cancelPanel', 1)
  assert.deepEqual(t.sent.at(-1), { type: 'panelClosed', request: 1, restore: false })
  t.receive('panel', 3, 'manage')
  t.channel.dispose()
  mounted = true
  t.paint()
  assert.equal(t.sent.at(-1).type, 'detach')
  assert.equal(t.frames.size, 0)
})

test('慢速 WebView 在两秒后才绘制面板时仍能完成原生交接', () => {
  const t = harness()
  let time = 0
  let mounted = false
  const target = {
    closest: () => null,
    getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, right: 100, top: 0, bottom: 100 }),
  }
  Object.assign(t.host, {
    innerWidth: 360, innerHeight: 720, performance: { now: () => time },
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
  })
  t.host.document.querySelector = selector => mounted && selector === '.dsh-tavern-history-manager' ? target : null
  t.model.current.manage = () => {}
  t.receive('panel', 1, 'manage')
  t.paint()
  time = 2100
  t.paint()
  assert.equal(t.sent.some(message => message.type === 'panelFailed'), false)
  mounted = true
  time = 2300
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'panelReady', request: 1 })
})

test('取消尚未完成的切换使旧令牌立即失效；恢复原会话，后选目标不被迟到的 select 覆盖', async () => {
  const t = harness()
  t.show('A')
  let late
  t.model.current.select = (row, signal) => {
    if (row.sessionId === 'B') return new Promise(resolve => {
      late = () => { if (!signal.aborted) t.model.current.current = 'B'; resolve() }
    })
    t.model.current.current = row.sessionId
  }
  t.receive('select', 1, 'B', 'scene')
  await setImmediate()
  t.receive('cancelSession', 1)
  await setImmediate()
  assert.equal(t.host.__dshNativeStorySceneHold, null)
  assert.ok(t.sent.some(m => m.type === 'cancelled' && m.request === 1))
  t.model.current.history.push({ sessionId: 'C', title: 'C' })
  t.receive('select', 2, 'C', 'scene')
  late()
  await setImmediate()
  t.show('C')
  t.tick(16)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 2 })
  t.receive('checkReveal', 1)
  t.receive('revealSession', 1)
  assert.equal(t.host.__dshNativeStorySceneHold, 'C')
  t.receive('checkReveal', 2)
  t.receive('revealSession', 2)
  assert.equal(t.host.__dshNativeStorySceneHold, null)
  assert.equal(t.model.current.current, 'C')
})

test('取消已 replaceMain 但尚未揭示的会话时，在真实列表下恢复原会话', async () => {
  const t = harness()
  t.model.current.select = row => {
    t.model.current.current = row.sessionId
    t.show(row.sessionId)
  }
  t.receive('select', 1, 'B', 'scene')
  await setImmediate()
  t.paint()
  assert.equal(t.sent.at(-1).type, 'ready')
  t.receive('cancelSession', 1)
  await setImmediate()
  assert.equal(t.model.current.current, 'A')
  assert.ok(t.sent.some(m => m.type === 'cancelled' && m.id === 'A'))
  t.receive('checkReveal', 1)
  t.receive('revealSession', 1)
  assert.equal(t.host.__dshNativeStorySceneHold, null)
  assert.equal(t.sent.some(m => m.type === 'revealReady'), false)
})

test('Chromium：真实 StoryScene/React portal 与生产 CSS 直到原生揭示才从首帧入场，排除 rc10 嵌入及屏外旧帧', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: {width: 390, height: 840}, hasTouch: true })
  await page.setContent(`<style>body{margin:0}main{position:relative;width:390px;height:800px}.scroll{position:relative;height:100%}</style>
    <main id="old" data-conversation-content data-conversation-session="A" data-content-phase="active"><div class="scroll" data-conversation-scroll>A</div></main>
    <main id="embedded" class="wSkVaW_body wSkVaW_embeddedBody" data-conversation-content data-conversation-session="B" data-content-phase="active" style="position:absolute;inset:0"><div class="scroll" data-conversation-scroll>embedded B</div></main>
    <main id="target" data-conversation-content data-conversation-session="B" data-content-phase="settling" style="position:absolute;left:-5000px;top:0"><div class="scroll" data-conversation-scroll><div id="root"></div><div data-chat-flow>target B</div></div></main>
    <aside id="list" style="position:fixed;inset:0;background:white;z-index:20">真实会话列表</aside>`)
  await page.addStyleTag({content: readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')})
  const list = readFileSync(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
  const scene = list.slice(list.indexOf('function StoryLoading('), list.indexOf('function TavernStoryTranscriptContent('))
  await page.addScriptTag({content: (await browserReactScript()) + '\nconst React = modules.react, ReactDOM = modules["react-dom"], h = React.createElement;'+scene+'\n'+source})
  await page.evaluate(() => {
    window.sent = []
    const port = window.port = { postMessage: x => sent.push(JSON.parse(x)), close() {} }
    const model = { current: { current: 'A', collapsed: true, busy: false, play: true, history: [{sessionId:'A'}, {sessionId:'B'}], title: () => '', select: row => { model.current.current = row.sessionId } } }
    window.model = model
    window.channel = connectTavernDrawer(window, port, model)
    window.receive = (type, request, id='B', value='scene') => port.onmessage({data:JSON.stringify({type,request,id,value})})
    receive('select',1)
    window.reactRoot = modules['react-dom/client'].createRoot(document.getElementById('root'))
    reactRoot.render(h(StoryLoading, {sessionId:'B',ready:true}))
  })
  await page.locator('[data-story-held]').waitFor({state:'attached'})
  await page.waitForTimeout(170)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'ready')), false, 'embedded B must not pass while main A remains')
  await page.evaluate(() => {
    document.querySelector('#embedded').remove()
    document.querySelector('#target').dataset.contentPhase = 'active'
  })
  await page.waitForTimeout(170)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'ready')), false, 'offscreen B must not pass')
  await page.evaluate(() => { document.querySelector('#target').style.left = '0px' })
  await page.waitForTimeout(130)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'ready')), false, 'two visible primary frames must not pass')
  await page.evaluate(() => {
    document.querySelector('#old').remove()
    document.querySelector('[data-story-session]').removeAttribute('data-story-session')
  })
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'ready')), false, 'target shell without confirmed story scene must not pass')
  await page.evaluate(() => document.querySelector('[data-story-held]').setAttribute('data-story-session','B'))
  await page.waitForFunction(() => sent.some(m => m.type === 'ready' && m.request === 1))
  const before = await page.locator('[data-story-held]').evaluate(node => ({
    opacity: getComputedStyle(node).opacity, css: node.getAnimations().map(a=>a.animationName), textHidden: getComputedStyle(document.querySelector('[data-chat-flow]')).opacity
  }))
  assert.deepEqual(before, {opacity:'0', css:[], textHidden:'0'})
  // A renderer change after the first ready must not start native exit.
  await page.evaluate(() => { document.querySelector('#target').style.left = '-5000px'; receive('checkReveal',1) })
  await page.waitForTimeout(95)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'revealReady')), false)
  await page.evaluate(() => document.querySelector('#target').style.left = '0px')
  await page.waitForFunction(() => sent.filter(m => m.type === 'ready').length === 2)
  await page.evaluate(() => receive('checkReveal',1))
  await page.waitForFunction(() => sent.some(m => m.type === 'revealReady' && m.request === 1))
  // Sample browser-computed opacity and the actual CSS playback head at the
  // first revealed frame (no synthetic animationend or mocked RAF).
  const after = await page.evaluate(async () => {
    document.querySelector('#list').remove()
    receive('revealSession',1)
    await new Promise(r => requestAnimationFrame(r))
    const node = document.querySelector('[data-story-phase]')
    return { held: node.hasAttribute('data-story-held'), opacity: Number(getComputedStyle(node).opacity),
      animations: node.getAnimations().map(a=>({name:a.animationName,time:a.currentTime})) }
  })
  assert.equal(after.held, false)
  assert.ok(after.opacity < 1, JSON.stringify(after))
  assert.ok(after.animations.some(a => a.name === 'dsh-story-arrive' && a.time < 160), JSON.stringify(after))
  await page.waitForFunction(() => !document.querySelector('[data-story-phase]'))
  // A warm retained component must mount a fresh scene on a real selection.
  await page.evaluate(() => { model.current.current='A'; receive('select',2); })
  await page.locator('[data-story-held]').waitFor({state:'attached'})
  await page.waitForTimeout(220)
  assert.equal(await page.locator('[data-story-held]').evaluate(n => n.getAnimations().length), 0)
  await page.waitForFunction(() => sent.some(m => m.type==='ready' && m.request===2))
  const reopened = await page.evaluate(async () => {
    receive('checkReveal',2); receive('revealSession',2)
    await new Promise(r => requestAnimationFrame(r))
    return document.querySelector('[data-story-phase]').getAnimations().map(a=>a.animationName)
  })
  assert.ok(reopened.includes('dsh-story-arrive'))
  await page.waitForFunction(() => !document.querySelector('[data-story-phase]'))
})

for (const signal of ['panelBack', 'cancelPanel']) {
  test('skipping confirmation waits for deletion even after ' + signal, async () => {
    const t = harness(), calls = []
    let finish
    t.host.document.querySelector = () => null
    t.model.current.manage = () => {}
    t.model.current.deleteConversation = row => {
      calls.push(row.sessionId)
      return new Promise(resolve => { finish = resolve })
    }
    t.receive('attached')
    t.receive('panel', 1, 'delete:B')
    await setImmediate()
    assert.deepEqual(t.sent.filter(x => x.request), [])
    t.receive(signal, 1)
    t.receive('panel', 2, 'delete:B')
    assert.deepEqual(calls, ['B'])
    assert.deepEqual(t.sent.filter(x => x.request), [{ type: 'panelFailed', request: 2 }])
    finish(true)
    await setImmediate()
    assert.deepEqual(t.sent.filter(x => x.request === 1), [{ type: 'panelReady', request: 1, terminal: true }])
    assert.equal(t.host.__dshOpenNativeDrawer(false, false), true)
  })
}

test('inViewport 优先使用 checkVisibility 并避免重复校验 scroll', async () => {
  let gcsCalls = 0
  let scrollCheckCalls = 0
  const bounds = { left: 0, top: 0, width: 300, height: 600, right: 300, bottom: 600 }
  const scene = {
    getAttribute: name => name === 'data-story-session' ? 'B' : null,
    hasAttribute: name => name === 'data-story-held',
    closest: selector => selector === '[data-conversation-scroll]' ? scroll : null,
    getClientRects: () => [bounds],
  }
  const scroll = {
    closest: selector => selector === '[data-conversation-session]' ? body : null,
    getClientRects: () => [bounds],
    getBoundingClientRect: () => bounds,
    checkVisibility: () => { scrollCheckCalls++; return true },
    querySelectorAll: () => [scene],
  }
  const body = {
    getAttribute: name => name === 'data-content-phase' ? 'active' : 'B',
    closest: () => null,
    getClientRects: () => [bounds],
    getBoundingClientRect: () => bounds,
    checkVisibility: () => true,
    querySelectorAll: () => [scroll],
  }
  const sent = [], timers = new Map(), frames = new Map()
  let next = 0
  const host = {
    AbortController, innerWidth: 400, innerHeight: 800,
    getComputedStyle: () => { gcsCalls++; return { display: 'block', visibility: 'visible', opacity: '1' } },
    document: { querySelectorAll: () => [body] },
    setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(fn) { frames.set(++next, fn); return next },
    cancelAnimationFrame(id) { frames.delete(id) },
  }
  const port = { postMessage(data) { sent.push(JSON.parse(data)) }, close() {} }
  const model = { current: {
    current: 'A', collapsed: true, busy: false, play: true,
    history: [{ sessionId: 'A', title: 'A' }, { sessionId: 'B', title: 'B' }],
    title: row => row.title,
    select: row => { model.current.current = row.sessionId },
    nativeDismiss: { current: null },
  } }
  const { connect } = vm.runInNewContext(source + '\n;({ connect: connectTavernDrawer })')
  connect(host, port, model)
  port.onmessage({ data: JSON.stringify({ type: 'select', request: 1, id: 'B', value: 'scene' }) })
  await setImmediate()
  assert.equal(gcsCalls, 0, 'checkVisibility 可用时不应遍历祖先调用 getComputedStyle')
  assert.equal(scrollCheckCalls, 1, '单次 targetVisible 不应对同一 scroll 重复调用 inViewport')
  for (const [key, fn] of [...frames]) { frames.delete(key); fn() }
  assert.equal(gcsCalls, 0)
  assert.equal(scrollCheckCalls, 2)
  assert.deepEqual(sent.at(-1), { type: 'ready', request: 1 })
})

test('Chromium：顶层即时遮罩无需等待宿主 settling 即交接揭示、起播原版动画，并避免 StoryLoading 叠播', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, hasTouch: true })
  const pageErrors = []
  page.on('pageerror', err => pageErrors.push(err))
  await page.setContent(`<style>body{margin:0}main{position:relative;width:390px;height:800px}.scroll{position:relative;height:100%}</style>
    <main id="old" data-conversation-content data-conversation-session="A" data-content-phase="active"><div class="scroll" data-conversation-scroll>A</div></main>
    <aside id="list" style="position:fixed;inset:0;background:white;z-index:1300">真实会话列表</aside>`)
  await page.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8') })
  const coverSrc = readFileSync(new URL('../tavern-plugin/src/client/modules/story-transition-cover.js', import.meta.url), 'utf8')
  const listSrc = readFileSync(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
  const sceneSrc = listSrc.slice(listSrc.indexOf('function StoryLoading('), listSrc.indexOf('function TavernStoryTranscriptContent('))
  await page.addScriptTag({ content: 'window.DshTavernNative = {};\n' + (await browserReactScript()) + '\nconst React = modules.react, ReactDOM = modules["react-dom"], h = React.createElement;\n' + coverSrc + '\n' + sceneSrc + '\n' + source })

  await page.evaluate(() => {
    window.sent = []
    window.prefetched = []
    window.selectedCalls = []
    window.errors = []
    const port = { postMessage: x => sent.push(JSON.parse(x)), close() {} }
    const model = {
      current: {
        current: 'A', collapsed: true, busy: false, play: true,
        history: [
          { sessionId: 'A', title: '甲' },
          { sessionId: 'B', title: '乙' },
          { sessionId: 'C', title: '丙' },
        ],
        title: row => row.title,
        prefetch: id => prefetched.push(id),
        onError: err => errors.push(String(err && err.message || err)),
        select: (row, signal) => {
          selectedCalls.push(row.sessionId)
          if (window.__selectImpl) return window.__selectImpl(row, signal)
          model.current.current = row.sessionId
        },
        nativeDismiss: { current: null },
      },
    }
    window.model = model
    window.channel = connectTavernDrawer(window, port, model)
    window.receive = (type, request, id = 'B', value = 'scene') => port.onmessage({ data: JSON.stringify({ type, request, id, value }) })
    receive('attached', 0)
  })

  // 1. 收到 select 后：0ms 抢跑 prefetch + 挂载顶层遮罩，不等待 state.select 或离开 settling 即发 ready。
  const heldState = await page.evaluate(async () => {
    receive('select', 1, 'B', 'scene')
    const cover = document.querySelector('[data-story-switch-cover]')
    if (!cover) throw Error('top-level cover must mount synchronously')
    const child = cover.firstElementChild
    return {
      prefetched: [...prefetched],
      selectedCalls: [...selectedCalls],
      held: cover.hasAttribute('data-story-held'),
      coverOpacity: getComputedStyle(cover).opacity,
      childOpacity: child ? getComputedStyle(child).opacity : null,
      childAnims: child ? child.getAnimations().length : -1,
    }
  })
  assert.deepEqual(heldState.prefetched, ['B'])
  assert.deepEqual(heldState.selectedCalls, [], '握手阶段不应阻塞在 state.select 上')
  assert.equal(heldState.held, true)
  assert.equal(heldState.coverOpacity, '1', '外层遮罩必须立即不透明以遮住旧会话 A')
  assert.equal(heldState.childOpacity, '0', '揭示前内部剧场元素保持静止隐藏')
  assert.equal(heldState.childAnims, 0, '揭示前内部剧场元素不得偷跑动画')

  await page.waitForFunction(() => sent.some(m => m.type === 'ready' && m.request === 1))
  assert.deepEqual(await page.evaluate(() => selectedCalls), [], '旧会话 A 仍在场且未完成 select，ready 已秒回')

  // 2. checkReveal 秒回 revealReady；revealSession 后立刻解冻播动画、解锁抽屉并在后台发起 select。
  await page.evaluate(() => receive('checkReveal', 1, 'B', 'scene'))
  await page.waitForFunction(() => sent.some(m => m.type === 'revealReady' && m.request === 1))

  const revealed = await page.evaluate(async () => {
    document.querySelector('#list').remove()
    receive('revealSession', 1, 'B', 'scene')
    const canReopenImmediately = window.__dshOpenNativeDrawer(false, false)
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const cover = document.querySelector('[data-story-switch-cover]')
    const child = cover?.firstElementChild
    return {
      canReopenImmediately,
      held: cover?.hasAttribute('data-story-held'),
      selectedCalls: [...selectedCalls],
      anims: child ? child.getAnimations().map(a => a.animationName) : [],
    }
  })
  assert.equal(revealed.canReopenImmediately, true, 'revealSession 后抽屉立刻解锁可再次打开')
  assert.equal(revealed.held, false)
  assert.deepEqual(revealed.selectedCalls, ['B'])
  assert.ok(revealed.anims.includes('dsh-story-arrive'), JSON.stringify(revealed))

  // 3. 目标 B 挂载 StoryLoading 与正文时因顶层遮罩接管而返回 null，不崩溃、不叠播两层动画。
  const storyLoadingCount = await page.evaluate(async () => {
    const old = document.querySelector('#old')
    old.setAttribute('data-conversation-session', 'B')
    old.setAttribute('data-content-phase', 'settling')
    const scroll = old.querySelector('[data-conversation-scroll]')
    const root = document.createElement('div')
    scroll.appendChild(root)
    window.__testRoot = modules['react-dom/client'].createRoot(root)
    window.__testRoot.render(h(React.Fragment, null,
      h(StoryLoading, { sessionId: 'B', ready: true }),
      h('div', { className: 'dsh-tavern-story-body' }, '正文 B')))
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    return {
      loadingCount: document.querySelectorAll('.dsh-tavern-story-loading').length,
      bodyText: document.querySelector('.dsh-tavern-story-body')?.textContent || '',
    }
  })
  assert.equal(storyLoadingCount.loadingCount, 1, '只允许顶层遮罩一层 .dsh-tavern-story-loading')
  assert.equal(storyLoadingCount.bodyText, '正文 B', '移动端挂载 StoryLoading 不得抛出异常卸载正文')

  // 4. 目标 B 离开 settling 且 markReady('B') 后（满 360ms），播 dsh-story-depart 并自动移除，且内层 StoryLoading 不二次弹出。
  await page.evaluate(() => {
    window.__dshStoryTransitionCover.markReady('B')
    document.querySelector('#old').setAttribute('data-content-phase', 'active')
  })
  await page.waitForFunction(() => document.querySelector('[data-story-switch-cover]')?.getAttribute('data-story-phase') === 'leave')
  await page.waitForFunction(() => !document.querySelector('[data-story-switch-cover]'))
  const afterDepart = await page.evaluate(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    return {
      loadingCount: document.querySelectorAll('.dsh-tavern-story-loading').length,
      bodyText: document.querySelector('.dsh-tavern-story-body')?.textContent || '',
    }
  })
  assert.equal(afterDepart.loadingCount, 0, '顶层遮罩撤出后内层 StoryLoading 不得二次弹出')
  assert.equal(afterDepart.bodyText, '正文 B', '遮罩撤出后正文仍完整保留')
  assert.deepEqual(pageErrors, [], '整个切换过程不应产生任何未捕获页面错误')

  // 5. 揭示前 cancelSession 零脏状态撤回。
  await page.evaluate(() => {
    selectedCalls.length = 0
    receive('select', 2, 'C', 'scene')
  })
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-story-switch-cover]'))), true)
  await page.evaluate(() => receive('cancelSession', 2, 'C', 'scene'))
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-story-switch-cover]'))), false)
  assert.equal(await page.evaluate(() => sent.some(m => m.type === 'cancelled' && m.request === 2)), true)
  assert.deepEqual(await page.evaluate(() => selectedCalls), [])

  // 6. 后台 select 失败自动撤遮罩、恢复原会话并调用 onError。
  await page.evaluate(() => {
    model.current.current = 'A'
    selectedCalls.length = 0
    errors.length = 0
    window.__selectImpl = row => {
      if (row.sessionId === 'B') {
        model.current.current = 'B'
        return Promise.reject(Error('boom'))
      }
      model.current.current = row.sessionId
    }
    receive('select', 3, 'B', 'scene')
  })
  await page.waitForFunction(() => sent.some(m => m.type === 'ready' && m.request === 3))
  await page.evaluate(() => {
    receive('checkReveal', 3, 'B', 'scene')
    receive('revealSession', 3, 'B', 'scene')
  })
  await page.waitForFunction(() => errors.length === 1)
  assert.equal(await page.evaluate(() => model.current.current), 'A')
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-story-switch-cover]'))), false)
  assert.deepEqual(await page.evaluate(() => errors), ['boom'])

  // 7. 快速连切 A -> B -> C 时，新遮罩替换旧遮罩且仅打开最终目标 C。
  await page.evaluate(() => {
    window.__selectImpl = row => {
      model.current.current = row.sessionId
      return new Promise(() => {})
    }
    selectedCalls.length = 0
    receive('select', 4, 'B', 'scene')
  })
  await page.waitForFunction(() => sent.some(m => m.type === 'ready' && m.request === 4))
  await page.evaluate(() => {
    receive('checkReveal', 4, 'B', 'scene')
    receive('revealSession', 4, 'B', 'scene')
    receive('select', 5, 'C', 'scene')
  })
  await page.waitForFunction(() => sent.some(m => m.type === 'ready' && m.request === 5))
  const afterRapid = await page.evaluate(() => ({
    coverCount: document.querySelectorAll('[data-story-switch-cover]').length,
    coverSession: document.querySelector('[data-story-switch-cover]')?.getAttribute('data-story-session'),
  }))
  assert.deepEqual(afterRapid, { coverCount: 1, coverSession: 'C' })

  // 8. 非游玩模式 plain 纯底色过渡无 360ms 强制等待。
  const plainElapsed = await page.evaluate(async () => {
    const cover = window.__dshStoryTransitionCover
    const start = performance.now()
    const token = cover.begin('P', { kind: 'plain', held: false })
    const el = document.querySelector('[data-story-switch-cover]')
    const hasVignette = Boolean(el?.querySelector('.dsh-story-vignette'))
    const main = document.querySelector('#old')
    main.setAttribute('data-conversation-session', 'P')
    main.setAttribute('data-content-phase', 'active')
    cover.markReady('P')
    const phase = el?.getAttribute('data-story-phase')
    cover.cancel('P', token)
    return { hasVignette, phase, dt: Math.round(performance.now() - start) }
  })
  assert.equal(plainElapsed.hasVignette, false)
  assert.equal(plainElapsed.phase, 'leave', 'plain 模式 markReady 后立刻进入 leave，无需等 360ms')
  assert.deepEqual(pageErrors, [], '所有切换分支均不得产生未捕获页面错误')
})

test('Chromium：顶层遮罩不被短暂 hero 提前撤出，撤出后防晚挂重弹并缓存 404 封面', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, hasTouch: true })
  const pageErrors = []
  page.on('pageerror', err => pageErrors.push(err))
  const coverRequests = []
  await page.route('**/api/dsh-tavern/card-image**', route => {
    coverRequests.push(route.request().url())
    return route.fulfill({ status: 404, body: 'not found' })
  })
  await page.setContent(`<style>body{margin:0}main{position:relative;width:390px;height:800px}.scroll{position:relative;height:100%}</style>
    <main id="main" data-conversation-content data-conversation-session="B" data-content-phase="hero"><div class="scroll" data-conversation-scroll><div id="root"></div></div></main>`)
  await page.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8') })
  const coverSrc = readFileSync(new URL('../tavern-plugin/src/client/modules/story-transition-cover.js', import.meta.url), 'utf8')
  const listSrc = readFileSync(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
  const sceneSrc = listSrc.slice(listSrc.indexOf('function StoryLoading('), listSrc.indexOf('function TavernStoryTranscriptContent('))
  await page.addScriptTag({
    content: 'window.DshTavernNative = {};\nwindow.tavernCardImageUrl = p => "https://tavern.test/api/dsh-tavern/card-image?path=" + encodeURIComponent(p);\n' +
      (await browserReactScript()) + '\nconst React = modules.react, ReactDOM = modules["react-dom"], h = React.createElement;\n' +
      coverSrc + '\n' + sceneSrc,
  })

  // 1. 短暂 data-content-phase="hero"（450ms）不得提前撤出 story 顶层遮罩。
  await page.evaluate(() => {
    window.__dshStoryTransitionCover.begin('B', { kind: 'story', held: false, title: '乙', cardPath: 'missing.json' })
  })
  await page.waitForTimeout(450)
  const duringHero = await page.evaluate(() => {
    const el = document.querySelector('[data-story-switch-cover]')
    return {
      exists: Boolean(el),
      phase: el?.getAttribute('data-story-phase'),
      covering: window.__dshStoryTransitionCover.isCovering('B'),
      handled: window.__dshStoryTransitionCover.isHandled('B'),
    }
  })
  assert.deepEqual(duringHero, { exists: true, phase: 'show', covering: true, handled: true })

  // 2. 正文就绪并切回 active 后正常淡出并移除，且撤出后 isCovering=false、isHandled=true。
  await page.evaluate(() => {
    document.querySelector('#main').setAttribute('data-content-phase', 'active')
    window.__dshStoryTransitionCover.markReady('B')
  })
  await page.waitForFunction(() => document.querySelector('[data-story-switch-cover]')?.getAttribute('data-story-phase') === 'leave')
  await page.waitForFunction(() => !document.querySelector('[data-story-switch-cover]'))
  assert.deepEqual(await page.evaluate(() => ({
    covering: window.__dshStoryTransitionCover.isCovering('B'),
    handled: window.__dshStoryTransitionCover.isHandled('B'),
  })), { covering: false, handled: true })

  // 3. 遮罩撤出后晚挂载或卸载重挂 StoryLoading(ready=false/true) 不得二次弹出。
  const lateMount = await page.evaluate(async () => {
    const rootEl = document.querySelector('#root')
    const r = modules['react-dom/client'].createRoot(rootEl)
    r.render(h(React.Fragment, null,
      h(StoryLoading, { sessionId: 'B', ready: false }),
      h('div', { className: 'dsh-tavern-story-body' }, '正文 B')))
    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)))
    const countFalse = document.querySelectorAll('.dsh-tavern-story-loading').length
    r.unmount()
    const r2 = modules['react-dom/client'].createRoot(rootEl)
    r2.render(h(React.Fragment, null,
      h(StoryLoading, { sessionId: 'B', ready: true }),
      h('div', { className: 'dsh-tavern-story-body' }, '正文 B')))
    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)))
    return {
      countFalse,
      countTrue: document.querySelectorAll('.dsh-tavern-story-loading').length,
      bodyText: document.querySelector('.dsh-tavern-story-body')?.textContent || '',
    }
  })
  assert.deepEqual(lateMount, { countFalse: 0, countTrue: 0, bodyText: '正文 B' })

  // 4. noteSession('C') 清除 B 的近期接管记录；cancel 不写入近期接管记录。
  const recentLifecycle = await page.evaluate(() => {
    const cover = window.__dshStoryTransitionCover
    cover.noteSession('C')
    const afterSwitch = cover.isHandled('B')
    const tok = cover.begin('D', { kind: 'story', held: false, title: '丁' })
    cover.cancel('D', tok)
    return { afterSwitch, afterCancel: cover.isHandled('D') }
  })
  assert.deepEqual(recentLifecycle, { afterSwitch: false, afterCancel: false })

  // 5. 404 封面在首次失败后被缓存，第二次 begin('B') 直接走 fallback 场景不再发起 404 请求。
  assert.equal(coverRequests.length, 1, '首次 begin 应尝试请求封面')
  const secondBegin = await page.evaluate(() => {
    const cover = window.__dshStoryTransitionCover
    const tok = cover.begin('B', { kind: 'story', held: false, title: '乙', cardPath: 'missing.json' })
    const el = document.querySelector('[data-story-switch-cover]')
    const vignette = el?.querySelector('.dsh-story-vignette')
    const img = vignette?.querySelector('img')
    const res = {
      scene: vignette?.getAttribute('data-scene') || '',
      src: img?.getAttribute('src') || '',
    }
    cover.cancel('B', tok)
    return res
  })
  assert.notEqual(secondBegin.scene, 'cover', '已 404 的封面不应再次使用 data-scene="cover"')
  assert.match(secondBegin.src, /\/api\/dsh-tavern\/client-assets\/story-loading\/(rain|fire|snow|lake)\.webp$/)
  assert.equal(coverRequests.length, 1, '已 404 的封面不应再次发起请求')
  assert.deepEqual(pageErrors, [], '回归用例不应产生未捕获页面错误')
})
