import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

test('移动端产物仅交接手机左侧栏，手势与点击不重复打开，关闭实验后走网页路径', () => {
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
  delete host.__dshOpenNativeDrawer
  api.toggleDrawer({})
  assert.deepEqual(calls, ['tap', 'drag', 'web'])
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
    const state = { collapsed: true, current: 'A', history: [{sessionId:'A'}], title: () => '开局',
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
