import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import vm from 'node:vm'

const source = readFileSync(new URL('../tavern-plugin/src/client/modules/native-session-drawer.js', import.meta.url), 'utf8')

function harness(localStorage) {
  let next = 0, visible = '', full = 0
  const sent = [], selected = [], timers = new Map(), frames = new Map()
  const host = {
    localStorage,
    document: { querySelectorAll: () => [{
      getAttribute: () => visible, closest: () => null, getClientRects: () => [1],
    }] },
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
    full: () => { full++ },
    create: () => { selected.push("new") },
    select: row => { selected.push(row.sessionId) },
  } }
  const { connect, editor } = vm.runInNewContext(source + '\n;({ connect: connectTavernDrawer, editor: () => nativeEdit })')
  const channel = connect(host, port, model)
  return { port, host, sent, selected, model, channel, timers, frames, editor, full: () => full,
    receive(type, request = 0, id = 'B') { port.onmessage({ data: JSON.stringify({ type, request, id }) }) },
    show(id) { visible = id },
    tick(ms) {
      for (const [key, task] of [...timers]) {
        if (task.ms === ms) { timers.delete(key); task.fn() }
      }
    },
    paint() { for (const [key, fn] of [...frames]) { frames.delete(key); fn() } },
  }
}

test('原生侧栏仅传当前模式的有序摘要，握手后接管，完整侧栏和热卸载可恢复', () => {
  const t = harness()
  assert.deepEqual(t.sent[0].rows, [
    { id: 'B', title: '"B"', card: '小明', favorite: true },
    { id: 'A', title: 'A', card: '', favorite: false },
  ])
  assert.equal(t.host.__dshOpenNativeDrawer, undefined)
  t.receive('attached')
  assert.equal(t.host.__dshOpenNativeDrawer(true, false), true)
  assert.deepEqual(t.sent.at(-1), { type: 'drag', reduced: false })
  t.receive('full')
  assert.equal(t.full(), 1)
  t.receive('create')
  assert.deepEqual(t.selected, ['new'])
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
  t.tick(60)
  assert.equal(t.frames.size, 0)
  t.show('B')
  t.tick(60)
  assert.equal(t.frames.size, 1)
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'ready', request: 2 })
  assert.equal(t.timers.size, 0)
  assert.equal(t.host.__dshOpenNativeDrawer(false, true), true)
  assert.deepEqual(t.sent.at(-1), { type: 'show', reduced: true })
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

test('人物卡按需分批，按路径关联已有存档但不跨桥传路径，损坏卡和过期选择被拒绝', async () => {
  const t = harness()
  const starts = []
  const first = { path: 'private/path/a', displayName: '河岸', tags: ['雨', '车站'], starred: true }
  const second = { path: 'private/path/b', name: '旧站', readError: 'secret' }
  const state = t.model.current
  state.history[0].cardPath = first.path
  state.library = async () => [first, second, ...Array.from({length: 100}, (_, i) => ({ path: 'x' + i }))]
  state.startCard = card => starts.push(card)
  t.receive('library', 1)
  await setImmediate()
  const batches = t.sent.filter(v => v.type === 'cards')
  assert.deepEqual(batches.map(v => v.items.length), [100, 2])
  const [a, b] = batches[0].items
  assert.equal(a.title, '河岸')
  assert.equal(a.card, '雨 · 车站')
  assert.equal(a.favorite, true)
  assert.deepEqual(a.saves, ['B'])
  assert.equal(b.broken, true)
  assert.doesNotMatch(JSON.stringify(batches), /private|secret/)
  assert.equal(t.sent.at(-1).type, 'cardsEnd')
  t.receive('startCard', 2, b.id)
  assert.equal(t.sent.at(-1).type, 'failed')
  t.receive('startCard', 3, a.id)
  assert.equal(t.sent.at(-1).type, 'done')
  t.receive('startCard', 4, a.id)
  assert.equal(t.sent.at(-1).type, 'failed')
  assert.deepEqual(starts, [first])
})

test('退出选卡或切到其他模式后，迟到的列表和旧开局请求失效', async () => {
  const t = harness()
  let release
  const state = t.model.current
  state.library = () => new Promise(resolve => { release = resolve })
  t.receive('library', 1)
  t.receive('releaseCards')
  release([{ name: '不会显示' }])
  await setImmediate()
  assert.equal(t.sent.length, 1)
  state.library = async () => [{ name: '新卡', path: 'x' }]
  t.receive('library', 2)
  await setImmediate()
  const id = t.sent.find(m => m.type === 'cards').items[0].id
  state.library = null
  t.receive('startCard', 3, id)
  assert.deepEqual(t.sent.at(-1), { type: 'failed', request: 3 })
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

test('原生模型沿用会话目录，不泄露提供商错误，重选保留推理强度，换模型使用其默认值', async () => {
  const t = modelHarness()
  t.receive('models', 1, 'A')
  await setImmediate()
  const list = t.sent.at(-1)
  assert.equal(list.type, 'models')
  assert.equal(list.items[0].selected, true)
  assert.equal(list.partial, true)
  assert.doesNotMatch(JSON.stringify(list), /private|internal/)
  t.receive('chooseModel', 2, list.items[0].id)
  await setImmediate()
  assert.deepEqual(t.calls, [])
  t.receive('chooseModel', 3, list.items[1].id)
  await setImmediate()
  assert.deepEqual(t.calls, [{ provider: 'internal', model: 'm2', reasoningEffort: 'medium' }])
  assert.equal(t.sent.at(-1).type, 'done')
})

test('模型页退出、会话变化、模型下架、选择冲突和宿主拒绝均不能显示切换成功', async () => {
  for (const change of [
    t => t.receive('releaseModels'),
    t => { t.model.current.current = 'B' },
    t => t.state.groups[0].models.pop(),
    t => { t.state.current.reasoningEffort = 'low' },
    t => { t.directory.select = async () => ({ ok: false }) },
  ]) {
    const t = modelHarness()
    t.receive('models', 1, 'A')
    await setImmediate()
    const id = t.sent.at(-1).items[1].id
    change(t)
    t.receive('chooseModel', 2, id)
    await setImmediate()
    assert.equal(t.sent.at(-1).type, 'failed')
    assert.deepEqual(t.calls, [])
  }
})

function draftHarness() {
  const t = harness()
  t.host.matchMedia = () => ({ matches: true })
  function message(data) { t.port.onmessage({ data: JSON.stringify(data) }) }
  message({ type: 'attached' })
  assert.equal(t.editor(), null, '旧 APK 不挂编辑按钮')
  message({ type: 'attached', value: 3 })
  let clicks = 0
  const button = { getClientRects: () => [1], getAttribute: () => '发送消息', click() { clicks++ } }
  const card = { isConnected: true, contains: () => true, querySelector: () => button }
  const state = { draft: '原文', phase: 'plain', draftRev: 3, occurrences: [], attachmentIds: [] }
  const root = { isContentEditable: true, getClientRects: () => [1], closest: () => null }
  const input = {
    state: { getSnapshot: () => state },
    editor: { isComposing: () => false, getRootElement: () => root },
    draftEditor: { projection: { quotes: [] } },
    setDraft(text) { state.draft = text; state.draftRev++ },
  }
  return { ...t, message, input, button, state, clicks: () => clicks,
    expand: () => t.editor()('A', input, card, () => true) }
}

test('展开编辑保留换行，保存不发送，发送仅触发一次宿主按钮，关闭侧栏实验即卸载', async () => {
  const t = draftHarness()
  assert.ok(t.expand())
  assert.deepEqual(t.sent.at(-1), { type: 'compose', id: '1', text: '原文' })
  t.message({ type: 'saveDraft', request: 1, id: '1', value: '第一行\n第二行' })
  t.paint()
  await setImmediate()
  assert.equal(t.clicks(), 0)
  assert.ok(t.expand())
  assert.equal(t.sent.at(-1).text, '第一行\n第二行')
  const event = { type: 'sendDraft', request: 2, id: '2', value: '继续' }
  t.message(event)
  t.message(event)
  assert.equal(t.clicks(), 0)
  t.paint()
  await setImmediate()
  assert.equal(t.clicks(), 1)
  t.message({ ...event, request: 3 })
  await setImmediate()
  assert.equal(t.clicks(), 1)
  t.receive('off')
  assert.equal(t.editor(), null)
})

test('附件、引用、行动、输入法组词、已切换会话与过期草稿不会被覆盖或发送', async () => {
  for (const alter of [
    t => t.state.attachmentIds.push('file'),
    t => t.input.draftEditor.projection.quotes.push({}),
    t => t.state.occurrences.push({ source: 'tavern-player-action' }),
    t => { t.input.editor.isComposing = () => true },
    t => { t.model.current.current = 'B' },
    t => t.input.setDraft('新版'),
    t => t.message({ type: 'cancelDraft', id: '1' }),
  ]) {
    const t = draftHarness()
    t.expand()
    alter(t)
    const before = t.state.draft
    t.message({ type: 'sendDraft', request: 1, id: '1', value: '旧版' })
    t.paint()
    await setImmediate()
    assert.equal(t.state.draft, before)
    assert.equal(t.sent.at(-1).type, 'failed')
    assert.equal(t.clicks(), 0)
  }
})

test('发送按钮禁用、被停止替代或网页退到后台时只保留草稿', async () => {
  for (const change of [
    t => { t.button.disabled = true },
    t => { t.button.getAttribute = () => '停止' },
    t => { t.host.document.hidden = true },
  ]) {
    const t = draftHarness()
    t.expand()
    t.message({ type: 'sendDraft', request: 1, id: '1', value: '待确认' })
    change(t)
    t.paint()
    await setImmediate()
    assert.equal(t.state.draft, '待确认')
    assert.equal(t.sent.at(-1).type, 'savedOnly')
    assert.equal(t.clicks(), 0)
  }
})

test('手机抽屉一直渲染宽版列表时按宿主折叠标记接管，打开完整侧栏后退出接管', () => {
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
    <div class="dsh-tavern-mode-switch"><button class="active">游玩</button><button>卡片</button><button>创作</button><button disabled>禁用</button></div>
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
  const launcher = readFileSync(new URL('../tavern-plugin/src/client/asset-launcher.js', import.meta.url), 'utf8')
  await page.addScriptTag({ content: launcher.slice(launcher.indexOf('let settingsWatch = null;'), launcher.indexOf('function stageNav(')) })
  await page.addScriptTag({ content: source })
  const result = await page.evaluate(async () => {
    const calls = []
    document.addEventListener('click', e => calls.push(e.target.textContent))
    let snapshot
    const port = { postMessage(value) { snapshot = JSON.parse(value) }, close() {} }
    const state = { collapsed: true, current: 'A', history: [{sessionId:'A'}], title: () => '开局',
      sideList: { current: document.querySelector('.dsh-tavern-side-list') }, full: () => calls.push('full') }
    const channel = connectTavernDrawer(window, port, {current: state})
    const send = data => port.onmessage({data: JSON.stringify(data)})
    send({type:'attached',value:4})
    const layout = snapshot.layout
    Object.defineProperty(window, 'localStorage', { value: { getItem: () => '["A"]' } })
    state.groups = [{ items: state.history }]
    let pinned
    const pinPort = { postMessage(value) { pinned = JSON.parse(value) }, close() {} }
    const pinChannel = connectTavernDrawer(window, pinPort, {current: state})
    pinPort.onmessage({data: JSON.stringify({type:'attached',value:4})})
    if (pinned.layout.entries.length !== 1 || pinned.layout.entries[0].session !== 'A') throw Error('置顶后应移除空组')
    pinChannel.dispose()
    const press = button => send({type:'sidebar', id: button.id})
    press(layout.modes[2])
    press(layout.entries[0].group)
    if (layout.updates) throw Error("APK 更新由启动页负责")
    press(layout.modes[3])
    document.querySelector('.dsh-tavern-mode-switch').remove()
    press(layout.modes[2])
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    async function expectPanel(message, panel, type = 'panelReady') {
      const previous = snapshot
      panel.style.opacity = '0'
      send(message)
      await frame()
      if (snapshot !== previous) throw Error(message.type + ' 目标透明时应保留侧栏')
      panel.style.opacity = '1'
      await frame()
      if (snapshot.type !== type || snapshot.request !== message.request) throw Error(message.type + ' 目标显示后应交接')
      panel.remove()
    }
    // The fallback menu is portalled outside the moving sidebar and measures on click.
    const drawer = document.createElement('div')
    drawer.dataset.sidebarDrawer = ''
    const column = document.createElement('div')
    column.className = 'host_sidebarCol'
    column.style.transform = 'translateX(-100vw)'
    drawer.append(column)
    document.body.append(drawer)
    column.append(document.querySelector('.dsh-tavern-sidebar'))
    const more = column.querySelector('.dsh-tavern-side-row-more')
    const popup = document.createElement('div')
    popup.className = 'dsh-tavern-side-row-menu'
    popup.textContent = '彻底删除'
    more.onclick = () => {
      popup.style.position = 'fixed'
      popup.style.left = more.getBoundingClientRect().left + 'px'
      document.body.append(popup)
    }
    const beforeMenu = snapshot
    send({ type: 'sidebar', id: layout.entries[1].menu.id, request: 9 })
    await frame()
    if (popup.isConnected || beforeMenu !== snapshot) throw Error('侧栏滑入前不应定位或显示会话菜单')
    column.style.transform = 'none'
    await frame()
    await frame()
    if (snapshot.type !== 'panelReady' || snapshot.request !== 9 ||
        popup.getBoundingClientRect().left !== more.getBoundingClientRect().left) throw Error('会话菜单应按最终按钮位置定位')
    popup.remove()
    column.style.transform = 'translateX(-100vw)'
    send({ type: 'sidebar', id: layout.entries[1].menu.id, request: 10 })
    more.remove()
    column.style.transform = 'none'
    await frame()
    if (popup.isConnected) throw Error('滑入期间会话被移除后不能打开旧菜单')
    const manager = document.createElement('div')
    manager.className = 'dsh-tavern-history-manager'
    manager.textContent = '管理存档'
    document.body.append(manager)
    await expectPanel({ type: 'sidebar', id: layout.manage.id, request: 11 }, manager)
    const overlay = document.createElement('div')
    overlay.className = 'dsh-tavern-picker-overlay'
    overlay.innerHTML = '<div class="dsh-tavern-card-picker">选择人物卡</div>'
    state.create = () => document.body.append(overlay)
    await expectPanel({ type: 'create', request: 12 }, overlay.firstChild)
    state.play = true
    const prompt = document.createElement('dialog')
    prompt.className = 'dsh-tavern-prompt'
    prompt.textContent = '确认操作'
    state.rescue = state.deleteConversation = () => {
      document.body.append(prompt)
      prompt.showModal()
    }
    await expectPanel({ type: 'rescue', id: 'A', request: 13 }, prompt, 'done')
    prompt.close()
    await expectPanel({ type: 'delete', id: 'A', request: 14 }, prompt, 'done')
    prompt.close()
    state.deleteConversation = () => {}
    send({ type: 'delete', id: 'A', request: 15 })
    if (snapshot.type !== 'done' || snapshot.request !== 15) throw Error('跳过确认时不应等待弹窗')
    document.querySelector('[data-slot="settings.launcher"] button').onclick = () => {
      const item = document.createElement('button')
      item.setAttribute('role', 'menuitem')
      item.textContent = '设置'
      item.onclick = () => item.remove()
      document.body.append(item)
    }
    const beforeSettings = snapshot
    send({ type: 'sidebar', id: layout.settings.id, request: 17 })
    await frame()
    const panel = document.createElement('div')
    panel.dataset.shortcutModal = 'settings'
    panel.textContent = '设置页'
    panel.hidden = true
    document.body.append(panel)
    await frame()
    if (snapshot !== beforeSettings) throw Error('设置尚未显示时不能撤掉原生侧栏')
    panel.hidden = false
    panel.style.transform = 'translateX(-100vw)'
    await frame()
    if (snapshot !== beforeSettings) throw Error('设置仍在屏幕外时不能撤掉原生侧栏')
    panel.style.transform = ''
    await frame()
    if (snapshot.type !== 'settingsReady' || snapshot.request !== 17) throw Error('设置显示后应通知对应的原生请求')
    channel.dispose()
    return { layout, calls }
  })
  assert.equal(result.layout.colors.ink, 0xff141413 | 0)
  assert.equal(result.layout.entries[0].expanded, true)
  assert.equal(result.layout.entries[1].session, 'A')
  assert.equal(result.layout.entries[1].preview, '推门')
  assert.deepEqual(result.calls, ['创作', '书店1', 'full', '⋯', 'full', 'full', '管理', '账户', '设置'])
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

test('救援和删除只向现有确认入口交接目标会话，拒绝错误模式、过期会话及重复请求', () => {
  const t = harness(), calls = []
  const state = t.model.current
  state.rescue = row => calls.push(['rescue', row.sessionId])
  state.deleteConversation = (row, title) => calls.push(['delete', row.sessionId, title])
  t.receive('rescue', 1)
  assert.equal(t.sent.at(-1).type, 'failed')
  state.play = true
  t.receive('rescue', 2)
  t.receive('delete', 3)
  t.receive('delete', 3)
  state.history.shift()
  t.receive('delete', 4)
  assert.equal(t.sent.at(-1).type, 'failed')
  assert.deepEqual(calls, [['rescue', 'B'], ['delete', 'B', '"B"']])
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
  t.host.document.querySelector = () => mounted ? target : null
  t.receive('create', 1)
  t.paint()
  assert.equal(t.sent.at(-1).type, 'list')
  t.receive('full', 2)
  mounted = true
  t.paint()
  assert.equal(t.sent.at(-1).type, 'list', '网页侧栏仍折叠时不应交接')
  t.model.current.collapsed = false
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'panelReady', request: 2 })
  t.model.current.collapsed = true
  mounted = false
  t.receive('create', 3)
  time = 2000
  t.paint()
  assert.equal(t.frames.size, 0)
  assert.equal(t.sent.at(-1).request, 2)
  t.receive('create', 4)
  t.channel.dispose()
  mounted = true
  t.paint()
  assert.equal(t.sent.at(-1).type, 'detach')
  assert.equal(t.frames.size, 0)
})

test('网页侧栏滑入到位前不交接，避免露出正文', () => {
  const t = harness()
  let left = -400
  const panel = { closest: () => null,
    getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, right: 100, top: 0, bottom: 100 }) }
  const column = { getBoundingClientRect: () => ({ left }) }
  const drawer = { hasAttribute: () => false,
    querySelector: selector => selector === '[class*="_sidebarCol"]' ? column : null }
  Object.assign(t.host, { innerWidth: 360, innerHeight: 720, performance: { now: () => 0 },
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }) })
  t.host.document.querySelector = selector => selector === '[data-sidebar-drawer]' ? drawer : panel
  t.receive('full', 1)
  t.model.current.collapsed = false
  t.paint()
  assert.notEqual(t.sent.at(-1).type, 'panelReady')
  left = 0
  t.paint()
  assert.deepEqual(t.sent.at(-1), { type: 'panelReady', request: 1 })
})
