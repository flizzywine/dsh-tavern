import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const primitives = await readFile(new URL('../tavern-plugin/src/client/ui/primitives.js', import.meta.url), 'utf8')
const layoutSource = primitives + '\n' + await readFile(new URL('../tavern-plugin/src/client/modules/mobile-layout.js', import.meta.url), 'utf8')
const entrySource = await readFile(new URL('../android/dsh-tavern-entry/client.js', import.meta.url), 'utf8')
const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

// 取出一个具名函数（含函数体），宿主客户端是 IIFE 拼装出来的，只能按平衡括号切片。
function sliceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `缺少 ${name}`)
  let depth = 0
  for (let index = source.indexOf('{', start); index < source.length; index++) {
    if (source[index] === '{') depth++
    else if (source[index] === '}') {
      depth--
      if (!depth) return source.slice(start, index + 1)
    }
  }
  throw new Error(`${name} 括号不闭合`)
}

function makeClassList() {
  const names = new Set()
  return {
    add: (...values) => values.forEach(value => names.add(value)),
    remove: (...values) => values.forEach(value => names.delete(value)),
    contains: value => names.has(value),
    toggle: (value, on) => { if (on === undefined ? !names.has(value) : on) names.add(value); else names.delete(value) },
    values: () => [...names]
  }
}

function makeStyle() {
  const values = new Map()
  return {
    getPropertyValue: name => values.get(name) || '',
    getPropertyPriority: () => '',
    setProperty: (name, value) => values.set(name, String(value)),
    removeProperty: name => values.delete(name)
  }
}

function makeDocument({ width = 390 } = {}) {
  const listeners = new Map()
  const doc = {
    documentElement: { style: makeStyle(), classList: makeClassList() },
    body: {},
    querySelector: selector => selector === '[data-composer-seat]' ? doc.seat : selector === '[data-composer-card]' ? doc.card : null,
    addEventListener: (name, handler) => listeners.set(name, [...(listeners.get(name) || []), handler]),
    removeEventListener: (name, handler) => listeners.set(name, (listeners.get(name) || []).filter(item => item !== handler)),
    dispatch: (name, event = {}) => (listeners.get(name) || []).forEach(handler => handler(event))
  }
  doc.seat = { getBoundingClientRect: () => ({ top: 700 - (800 - doc.view.innerHeight), left: 0, width }), scrollHeight: 0, clientHeight: 0, isConnected: true, children: [] }
  doc.card = { getBoundingClientRect: () => ({ top: 700, left: 0, width }) }
  return doc
}

function makeView(doc, { height = 800, visual, keyboardRect } = {}) {
  const frames = new Map()
  let nextFrame = 1
  const listeners = new Map()
  const vvListeners = new Map()
  const keyboardListeners = new Map()
  const keyboard = keyboardRect === undefined ? null : {
    boundingRect: { ...keyboardRect },
    addEventListener: (name, handler) => keyboardListeners.set(name, [...(keyboardListeners.get(name) || []), handler]),
    removeEventListener: (name, handler) => keyboardListeners.set(name, (keyboardListeners.get(name) || []).filter(item => item !== handler)),
    dispatch: name => (keyboardListeners.get(name) || []).forEach(handler => handler())
  }
  const vv = {
    height: visual ?? height,
    offsetTop: 0,
    scale: 1,
    addEventListener: (name, handler) => vvListeners.set(name, [...(vvListeners.get(name) || []), handler]),
    removeEventListener: (name, handler) => vvListeners.set(name, (vvListeners.get(name) || []).filter(item => item !== handler)),
    dispatch: name => (vvListeners.get(name) || []).forEach(handler => handler())
  }
  const view = {
    innerHeight: height,
    visualViewport: vv,
    navigator: keyboard ? { virtualKeyboard: keyboard } : undefined,
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: handler => { const id = nextFrame++; frames.set(id, handler); return id },
    cancelAnimationFrame: id => frames.delete(id),
    addEventListener: (name, handler) => listeners.set(name, [...(listeners.get(name) || []), handler]),
    removeEventListener: (name, handler) => listeners.set(name, (listeners.get(name) || []).filter(item => item !== handler)),
    dispatch: name => (listeners.get(name) || []).forEach(handler => handler())
  }
  return {
    view,
    vv,
    keyboard,
    // 一帧一帧地跑排队的 rAF 回调。
    flush: () => { const queued = [...frames.values()]; frames.clear(); queued.forEach(handler => handler()) },
    pending: () => frames.size
  }
}

const header = { getBoundingClientRect: () => ({ bottom: 44 }) }

function installPin(options, ResizeObserver) {
  const doc = makeDocument()
  const harness = makeView(doc, options)
  if (options?.media) harness.view.matchMedia = () => options.media
  if (options?.bridge) harness.view.DshTavernNative = options.bridge
  if (ResizeObserver) harness.view.ResizeObserver = ResizeObserver
  doc.view = harness.view
  doc.defaultView = harness.view
  doc.querySelector = selector => selector === '[data-composer-seat]' ? doc.seat : selector === '[data-composer-card]' ? doc.card : selector.includes('header') ? header : null
  const clock = { now: 1000 }
  const sandbox = {
    Date: { now: () => clock.now },
    composerOffsetPx: () => 0,
    sheetMaxPx: () => 0
  }
  const factory = vm.runInNewContext(`${layoutSource}\n;({ tavernShellHeight, keyboardPadPx, installVisualViewportPin, TAVERN_KEYBOARD_INSET_MIN, TAVERN_KEYBOARD_SETTLE_MS })`, sandbox)
  const release = factory.installVisualViewportPin(doc)
  return { doc, harness, factory, release, clock, style: doc.documentElement.style }
}

test('键盘顶起页面时外壳跟随布局视口，而不是可视区像素', () => {
  const { style, factory } = installPin()
  // 没有键盘：布局视口就是可视区。
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  // Chrome resizes-visual：布局视口不动，可视区缩了 → 必须按像素锁高，否则输入条被键盘盖住。
  assert.equal(factory.tavernShellHeight(800, 460), '460px')
  // 原生窗口或父级 iframe 跟着键盘缩了：布局视口自己就变短了 → 100% 就是同帧跟随。
  assert.equal(factory.tavernShellHeight(470, 470), '100%')
  assert.equal(factory.tavernShellHeight(0, 0), null)
  assert.equal(factory.tavernShellHeight(800, 795), '100%', '取整误差不能当成键盘')
  assert.equal(factory.tavernShellHeight(800, 780), '780px', '明显的遮挡仍要按可视区缩')
})

test('输入法压住多少就直接给输入条垫多少', () => {
  const { factory } = installPin()
  // 布局视口和可视化视口都停在 800，键盘其实从 786 起 —— 底下 14px 的输入框被盖住。
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: 786, height: 663 } }, 800), 14)
  // 键盘收齐时矩形是零，不能拿它当遮挡。
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: 0, height: 0 } }, 800), 0)
  assert.equal(factory.keyboardPadPx(null, 800), 0)
  // 键盘整个在下面（布局视口已经缩到键盘上方）就没有要垫的。
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: 800, height: 663 } }, 800), 0)
  // 坐标系对不上的值（上沿跑到可视区上半段）一律不认，垫多了会把输入条顶到屏幕中间。
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: 51, height: 663 } }, 800), 0)
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: Number.NaN, height: 663 } }, 800), 0)
  // 垫高不超过输入法自身高度。
  assert.equal(factory.keyboardPadPx({ boundingRect: { top: 480, height: 200 } }, 800), 200)
})

test('输入法几何一变就当场垫底，不等可视化视口事件', () => {
  const { harness, style, release } = installPin({ keyboardRect: { top: 786, height: 663 } })
  assert.equal(style.getPropertyValue('--dsh-keyboard-inset'), '14px', '进页面就按输入法压住的那一截垫底')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%', '外壳不必再缩')
  assert.equal(style.getPropertyValue('--dsh-vv-height'), '786px', '可视高度扣掉垫底那一段')
  harness.keyboard.boundingRect.top = 800
  harness.keyboard.boundingRect.height = 0
  harness.keyboard.dispatch('geometrychange')
  assert.equal(style.getPropertyValue('--dsh-keyboard-inset'), '0px', '键盘收起立刻回落到 0')
  harness.keyboard.boundingRect.top = 786
  harness.keyboard.boundingRect.height = 663
  harness.keyboard.dispatch('geometrychange')
  assert.equal(style.getPropertyValue('--dsh-keyboard-inset'), '14px')
  release()
})

test('visualViewport 缩小时当场改高度，不等下一帧', () => {
  const { harness, style } = installPin()
  harness.view.innerHeight = 800
  harness.vv.height = 420
  harness.vv.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '420px')
  harness.vv.height = 800
  harness.vv.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
})

test('布局视口被原生顶上去时切换成 100%，关闭后回落', () => {
  const { harness, style } = installPin()
  harness.view.innerHeight = 470
  harness.vv.height = 470
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  harness.view.innerHeight = 800
  harness.vv.height = 800
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
})

test('漏掉一次 resize 事件也能在后续帧里自己纠正（不顶上去/不回落）', () => {
  const { harness, style, clock } = installPin()
  // 键盘弹出：事件照常来，进入跟随模式。
  harness.vv.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  // 键盘真的弹出来，但这次系统一个事件都没发。
  harness.view.innerHeight = 800
  harness.vv.height = 430
  clock.now += 16
  harness.flush()
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '430px', '自行刷帧要把页面拉回键盘上方')
  // 键盘收起同样不发事件。
  harness.vv.height = 800
  clock.now += 16
  harness.flush()
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
})

test('地址栏收起后根高度未变，可视高度跟随展开的外壳', () => {
  const { doc, harness, style, release } = installPin({ height: 720 })
  doc.documentElement.clientHeight = 720
  harness.view.innerHeight = harness.vv.height = 800
  harness.vv.dispatch('scroll')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  assert.equal(style.getPropertyValue('--dsh-vv-height'), '800px')
  release()
})

for (const exit of [false, true]) {
  test(`${exit ? '退出手机布局' : '键盘滚动'}写入样式后不再读取根高度`, () => {
    const media = { matches: true, addEventListener(_, fn) { this.change = fn }, removeEventListener() {} }
    const { doc, harness, style, release } = installPin({ media })
    const ops = []
    Object.defineProperty(doc.documentElement, 'clientHeight', { get() { ops.push('read'); return 800 } })
    for (const key of ['setProperty', 'removeProperty']) {
      const write = style[key]
      style[key] = (...args) => { ops.push('write'); return write(...args) }
    }
    if (exit) {
      media.matches = false
      media.change()
      harness.flush()
    } else {
      Object.assign(harness.vv, { height: 400, offsetTop: 80 })
      harness.vv.dispatch('scroll')
    }
    assert.ok(ops.includes('write'))
    assert.ok(ops.lastIndexOf('read') < ops.indexOf('write'), ops.join(' → '))
    release()
  })
}

for (const offsetTop of [0, 120]) {
  test(`双指放大两倍后平移不测量根高度或追踪键盘（偏移 ${offsetTop}）`, () => {
    const { doc, harness, style, clock, release } = installPin()
    let reads = 0
    Object.defineProperty(doc.documentElement, 'clientHeight', { get() { reads++; return 800 } })
    harness.view.innerHeight = 400
    Object.assign(harness.vv, { scale: 2, height: 400, offsetTop })
    harness.vv.dispatch('scroll')
    let frames = 0
    while (harness.pending() && frames < 100) {
      clock.now += 16
      harness.flush()
      frames++
    }
    assert.deepEqual({ frames, reads }, { frames: 0, reads: 0 })
    assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
    assert.equal(style.getPropertyValue('--dsh-vv-top'), '0px')
    release()
  })
}

test('原倍滚动不轮询，WebKit 键盘只发滚动事件也能避让并跟随收起', () => {
  const { doc, harness, style, clock, release } = installPin()
  doc.documentElement.clientHeight = 800
  harness.view.scrollY = harness.vv.pageTop = 120
  harness.view.dispatch('scroll')
  assert.equal(harness.pending(), 0)
  assert.equal(style.getPropertyValue('--dsh-vv-top'), '0px')
  harness.view.innerHeight = harness.vv.height = 400
  harness.vv.dispatch('scroll')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '400px')
  harness.view.innerHeight = harness.vv.height = 800
  clock.now += 16
  harness.flush()
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  release()
})

test('刷新窗口只在输入法动画期间持续', () => {
  const { harness, clock, factory } = installPin()
  harness.vv.dispatch('resize')
  let frames = 0
  while (harness.pending()) {
    clock.now += 16
    harness.flush()
    assert.ok(++frames < 100, '刷新必须自己停下来')
  }
  assert.ok(clock.now - 1000 >= factory.TAVERN_KEYBOARD_SETTLE_MS, '至少覆盖一次输入法动画')
})

test('内嵌酒馆的 iframe 外壳同样跟随布局视口', () => {
  const source = sliceFunction(entrySource, 'installEmbeddedViewport')
  const constants = entrySource.slice(entrySource.indexOf('const EMBED_KEYBOARD_INSET_MIN'), entrySource.indexOf('function installEmbeddedViewport('))
  assert.match(constants, /EMBED_KEYBOARD_INSET_MIN/)
  const clock = { now: 1000 }
  const sandbox = { Date: { now: () => clock.now } }
  const factory = vm.runInNewContext(`${constants}\n${source}\n;({ installEmbeddedViewport })`, sandbox)
  const doc = makeDocument()
  const harness = makeView(doc)
  // 内嵌外壳直接写 DOM style 属性，不是 setProperty。
  const root = { style: { removeProperty(name) { delete this[name] } }, ownerDocument: { defaultView: harness.view } }
  const release = factory.installEmbeddedViewport(root)
  assert.equal(root.style.height, '100%', '没键盘时铺满顶层布局视口')
  // 浏览器 resizes-visual：顶层布局视口不动，只有可视区缩了 → 外壳按像素缩，否则输入条被键盘盖住。
  harness.view.innerHeight = 800
  harness.vv.height = 380
  harness.vv.dispatch('resize')
  assert.equal(root.style.height, '380px')
  // 原生把窗口顶上去之后交回布局视口，内部酒馆就跟着原生重排，不再等事件。
  harness.view.innerHeight = 380
  harness.vv.height = 380
  harness.view.dispatch('resize')
  assert.equal(root.style.height, '100%')
  release()
})

test('phone layout holds minimum-scale=1 so stray overflow cannot zoom the page out; dispose restores the viewport meta', () => {
  const doc = makeDocument()
  const harness = makeView(doc)
  doc.view = harness.view
  doc.defaultView = harness.view
  let content = 'width=device-width, initial-scale=1'
  const meta = { getAttribute: () => content, setAttribute: (_name, value) => { content = value } }
  doc.querySelector = selector => selector === 'meta[name="viewport"]' ? meta : selector === '[data-composer-seat]' ? doc.seat : selector === '[data-composer-card]' ? doc.card : selector.includes('header') ? header : null
  const factory = vm.runInNewContext(`${layoutSource}\n;({ installVisualViewportPin })`, { Date, composerOffsetPx: () => 0, sheetMaxPx: () => 0 })
  const release = factory.installVisualViewportPin(doc)
  harness.flush()
  assert.equal(content, 'width=device-width, initial-scale=1, minimum-scale=1')
  release()
  assert.equal(content, 'width=device-width, initial-scale=1')
})

test('sync 严格先批量读取几何再写入 CSS 变量，且同帧重复 resize 不二次测量', () => {
  const ops = []
  let rectReads = 0
  const doc = makeDocument()
  const harness = makeView(doc, { height: 800 })
  doc.view = harness.view
  doc.defaultView = harness.view
  const baseStyle = doc.documentElement.style
  doc.documentElement.style = {
    getPropertyValue: name => baseStyle.getPropertyValue(name),
    getPropertyPriority: () => '',
    setProperty: (name, value) => { ops.push('write:' + name); baseStyle.setProperty(name, value) },
    removeProperty: name => { ops.push('remove:' + name); baseStyle.removeProperty(name) },
  }
  doc.seat = {
    getBoundingClientRect: () => { ops.push('read:seat'); rectReads++; return { top: 700, left: 0, width: 390 } },
    scrollHeight: 60, clientHeight: 60, isConnected: true, children: [],
  }
  doc.card = null
  const trackedHeader = {
    getBoundingClientRect: () => { ops.push('read:header'); rectReads++; return { bottom: 44 } },
    isConnected: true,
  }
  doc.querySelector = selector => selector === '[data-composer-seat]' ? doc.seat : selector.includes('header') ? trackedHeader : null
  const clock = { now: 1000 }
  const { installVisualViewportPin } = vm.runInNewContext(
    `${layoutSource}\n;({ installVisualViewportPin })`,
    { Date: { now: () => clock.now }, composerOffsetPx: () => 0, sheetMaxPx: () => 0 }
  )
  const release = installVisualViewportPin(doc)
  ops.length = 0
  rectReads = 0

  harness.view.innerHeight = 480
  harness.vv.height = 480
  harness.view.dispatch('resize')
  const firstWrite = ops.findIndex(item => item.startsWith('write:') || item.startsWith('remove:'))
  const lastRead = ops.findLastIndex(item => item.startsWith('read:'))
  assert.ok(lastRead >= 0 && firstWrite > lastRead, '所有几何读取必须在首次 CSS 写入之前完成：' + JSON.stringify(ops))
  assert.equal(rectReads, 2, '单次 resize 只读 header 与 seat 各一次')

  // 紧接着同一帧内 visualViewport.resize 带着相同尺寸到达：不应再次测量
  harness.vv.dispatch('resize')
  assert.equal(rectReads, 2, '几何未变时同帧第二次 resize 跳过重复 sync')
  release()
})

test('多栏与宽单栏触屏场景正确写入并清理 --dsh-sheet-left / --dsh-sheet-right', () => {
  const doc = makeDocument()
  const harness = makeView(doc, { height: 900 })
  doc.view = harness.view
  doc.defaultView = harness.view
  doc.documentElement.clientWidth = 1280
  let narrowMatches = false
  let touchMatches = true
  const listeners = new Map()
  harness.view.innerWidth = 1280
  harness.view.matchMedia = query => ({
    get matches() { return query === '(pointer: coarse)' ? touchMatches : narrowMatches },
    addEventListener: (name, fn) => listeners.set(query + ':' + name, fn),
    removeEventListener: () => {}
  })
  doc.seat = { getBoundingClientRect: () => ({ top: 800, left: 280, right: 1000, width: 720 }), scrollHeight: 90, clientHeight: 90, isConnected: true, children: [] }
  doc.card = { getBoundingClientRect: () => ({ top: 804, left: 296, right: 984, width: 688 }) }
  doc.querySelector = selector => selector === '[data-composer-seat]' ? doc.seat : selector === '[data-composer-card]' ? doc.card : selector.includes('header') ? header : null

  const { installVisualViewportPin } = vm.runInNewContext(
    `${layoutSource}\n;({ installVisualViewportPin })`,
    { Date, composerOffsetPx: (vh, _top, rt) => Math.max(0, Math.round(vh - rt)), sheetMaxPx: () => 400 }
  )
  const release = installVisualViewportPin(doc)
  const style = doc.documentElement.style

  // 平板多栏：贴聊天列（seat 280..1000，留 8px 边距）
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '288px')
  assert.equal(style.getPropertyValue('--dsh-sheet-right'), '288px')

  // 宽单栏：左栏收起到 56px、无右栏，输入卡居中在 358..1138（1384 - 780 > 96）
  doc.documentElement.clientWidth = 1440
  harness.view.innerWidth = 1440
  doc.seat.getBoundingClientRect = () => ({ top: 800, left: 56, right: 1440, width: 1384 })
  doc.card.getBoundingClientRect = () => ({ top: 804, left: 358, right: 1138, width: 780 })
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '366px')
  assert.equal(style.getPropertyValue('--dsh-sheet-right'), '310px')

  // 手机窄屏：390px
  doc.documentElement.clientWidth = 390
  harness.view.innerWidth = 390
  narrowMatches = true
  doc.seat.getBoundingClientRect = () => ({ top: 744, left: 0, right: 390, width: 390 })
  doc.card.getBoundingClientRect = () => ({ top: 748, left: 16, right: 374, width: 358 })
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '8px')
  assert.equal(style.getPropertyValue('--dsh-sheet-right'), '8px')

  // 缺少输入框锚点时清理抽屉水平定位变量
  const savedSeat = doc.seat
  const savedCard = doc.card
  doc.seat = null
  doc.card = null
  harness.view.innerHeight = 844
  harness.vv.height = 844
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '')
  assert.equal(style.getPropertyValue('--dsh-sheet-right'), '')

  // 锚点恢复后再切回非触屏宽屏，验证 restore() 清理抽屉水平定位变量
  doc.seat = savedSeat
  doc.card = savedCard
  harness.view.innerHeight = 800
  harness.vv.height = 800
  harness.view.dispatch('resize')
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '8px')
  narrowMatches = false
  touchMatches = false
  listeners.get('(pointer: coarse):change')?.()
  harness.flush()
  assert.equal(style.getPropertyValue('--dsh-sheet-left'), '')
  assert.equal(style.getPropertyValue('--dsh-sheet-right'), '')
  release()
})

test('旧 APK 提供键盘桥时仍只跟随视口，收起无需失焦或等待下一帧', () => {
  const calls = []
  const bridge = {
    setImeSyncEnabled: value => calls.push(value),
    getImeState: () => JSON.stringify({ height: 320, target: 0, animating: true }),
  }
  const { doc, harness, style, release } = installPin({ bridge, keyboardRect: { top: 480, height: 320 } })
  doc.activeElement = { tagName: 'TEXTAREA' }
  assert.equal(harness.view.__dshNativeImeFrame, undefined)
  const pending = harness.pending()
  for (const height of [480, 800, 480, 610, 480, 800]) {
    harness.vv.height = height
    harness.vv.dispatch('resize')
    assert.equal(style.getPropertyValue('--dsh-shell-height'), height === 800 ? '100%' : height + 'px')
    assert.equal(style.getPropertyValue('--dsh-vv-height'), height + 'px')
    assert.equal(style.getPropertyValue('--dsh-keyboard-inset'), '0px')
  }
  assert.equal(harness.pending(), pending, 'APK 不应启动逐帧轮询')
  release()
  assert.deepEqual(calls, [])
})

test('设置内容区缩短后仅滚动到露出当前输入框，失焦后停止跟随', () => {
  let resize
  const options = {
    scrollTop: 100,
    contains: node => node === doc.activeElement,
    getBoundingClientRect: () => ({ top: 100, bottom: 450, height: 350 })
  }
  const { doc, release } = installPin({}, class {
    constructor(callback) { this.callback = callback }
    observe(node) { if (node === options) { this.watching = true; resize = () => this.callback([{ target: node }]) } }
    disconnect() { if (this.watching) resize = null }
  })
  const target = doc.activeElement = {
    nodeType: 1, tagName: 'INPUT',
    closest: selector => selector.includes('settings') ? options : null,
    getBoundingClientRect: () => ({ top: 540 - options.scrollTop, bottom: 580 - options.scrollTop, height: 40 })
  }
  doc.dispatch('focusin', { type: 'focusin', target })
  resize()
  assert.equal(options.scrollTop, 142)
  resize()
  assert.equal(options.scrollTop, 142)
  doc.dispatch('focusout', { type: 'focusout', target })
  assert.equal(resize, null)
  release()
})
