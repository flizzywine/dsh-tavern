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

test('Android 原生逐帧 IME 同步：动画期间 GPU translate3d 紧贴键盘零重排，停稳原子收口，关闭平滑回落', () => {
  const doc = makeDocument()
  const harness = makeView(doc, { height: 800 })
  doc.view = harness.view
  doc.defaultView = harness.view

  const syncCalls = []
  harness.view.DshTavernNative = {
    setImeSyncEnabled: on => syncCalls.push(on),
    getImeState: () => JSON.stringify({ height: 0, target: 0, animating: false, restSafeBottom: 24 }),
  }

  const frameEl = { hasAttribute: name => name === 'data-mobile-nav', padBottom: 24 }
  const lastMsg = { getBoundingClientRect: () => ({ bottom: 700 }) }
  const flow = { style: {}, isConnected: true, lastElementChild: lastMsg }
  const scroller = {
    scrollTop: 1200,
    scrollHeight: 2000,
    clientHeight: 800,
    isConnected: true,
    querySelector: sel => sel === '[data-chat-flow]' ? flow : null,
  }
  doc.seat = {
    style: {},
    padBottom: 24,
    getBoundingClientRect: () => ({ top: 700, left: 0, right: 390, width: 390 }),
    scrollHeight: 60, clientHeight: 60, isConnected: true, children: [],
    querySelector: () => null,
  }
  doc.card = {
    style: {},
    getBoundingClientRect: () => ({ top: 704, left: 16, right: 374, width: 358 }),
    isConnected: true,
  }
  harness.view.getComputedStyle = el => ({ paddingBottom: `${el && el.padBottom || 0}px` })
  doc.querySelector = selector => {
    if (selector === '[data-composer-seat]') return doc.seat
    if (selector === '[data-composer-card]') return doc.card
    if (selector === '[data-conversation-scroll]') return scroller
    if (selector.includes('_frame')) return frameEl
    if (selector.includes('header')) return header
    return null
  }

  const clock = { now: 1000 }
  const { installVisualViewportPin } = vm.runInNewContext(
    `${layoutSource}\n;({ installVisualViewportPin })`,
    {
      Date: { now: () => clock.now },
      composerOffsetPx: (layoutH, _top, rectTop) => Math.max(0, Math.round(layoutH - rectTop)),
      sheetMaxPx: () => 300,
    }
  )
  const release = installVisualViewportPin(doc)
  const style = doc.documentElement.style
  style.setProperty('--dsha-safe-area-inset-bottom', '24px')

  assert.deepEqual(syncCalls, [true], '初始化必须开启原生 IME 逐帧同步')
  assert.equal(typeof harness.view.__dshNativeImeFrame, 'function', '必须挂载逐帧直连回调')

  // 1) 弹起动画：frame(24) + seat(24) = 48px 安全区落差，键盘在 0..48px 内不提前抬升，超过后 1:1 跟随
  harness.view.__dshNativeImeFrame(0, 320, true, 24, true)
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%', '动画期间外壳保持 100% 不重排')
  assert.equal(doc.seat.style.transform, '', '0px 帧无位移')

  harness.view.__dshNativeImeFrame(40, 320, true, 24, true)
  assert.equal(doc.seat.style.transform, '', '键盘尚未触及输入卡底沿前保持静止')

  harness.view.__dshNativeImeFrame(148, 320, true, 24, true)
  assert.equal(doc.seat.style.transform, 'translate3d(0, -100px, 0)', '键盘超过安全区后 1:1 跟随（148 - 48 = 100）')
  assert.equal(flow.style.transform, 'translate3d(0, -100px, 0)', '长对话停在底部时消息流同步平滑上移')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%', '动画中途绝不改外壳高度')

  harness.view.__dshNativeImeFrame(320, 320, true, 24, true)
  assert.equal(doc.seat.style.transform, 'translate3d(0, -272px, 0)', '终点帧精确上移 320 - 48 = 272px')

  // 2) 弹起停稳：同帧原子清除 transform、收敛外壳高度为 480px、清零底部安全区并交接滚动条
  doc.seat.padBottom = 0
  frameEl.padBottom = 0
  doc.seat.getBoundingClientRect = () => ({ top: 410, left: 0, right: 390, width: 390 })
  harness.view.__dshNativeImeFrame(320, 320, false, 24, true)
  assert.equal(doc.seat.style.transform, '', '停稳后清除 GPU 位移')
  assert.equal(flow.style.transform, '', '停稳后清除消息流位移')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '480px', '停稳后外壳精准收敛为 800 - 320')
  assert.equal(style.getPropertyValue('--dsh-vv-height'), '480px')
  assert.equal(style.getPropertyValue('--dsha-safe-area-inset-bottom'), '0px', '停稳开键盘时底部安全区归零')
  assert.equal(style.getPropertyValue('--dsh-composer-offset'), '390px', 'fixed 偏移以满屏布局高度 800 为基准（800 - 410）')
  assert.equal(scroller.scrollTop, 1472, '长对话滚动条精确接力 1200 + 272，零跳动')

  // 3) 收起动画：首帧原子扩回 100% 并恢复安全区，同时用 translate3d 接住原位（零跳动），随后逐帧回落
  // 模拟浏览器因容器从 480 扩回 800 导致的 scrollTop 自动夹紧
  scroller.clientHeight = 528
  let expanded = false
  let readsAfterExpand = 0
  harness.view.getComputedStyle = el => {
    if (expanded) readsAfterExpand++
    return { paddingBottom: el.padBottom + 'px' }
  }
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => {
      if (expanded) readsAfterExpand++
      return expanded ? 1200 : 1472
    },
    set: () => {},
    configurable: true,
  })
  frameEl.style = makeStyle()
  frameEl.style.setProperty('height', '90vh')
  const writeFrame = frameEl.style.setProperty
  frameEl.style.setProperty = (name, value) => {
    writeFrame(name, value)
    if (name === 'height' && value === '100%') expanded = true
  }
  const rootWrites = []
  const writeRoot = style.setProperty
  style.setProperty = (name, value) => {
    rootWrites.push(name)
    writeRoot(name, value)
    if (name === '--dsha-safe-area-inset-bottom') {
      frameEl.padBottom = doc.seat.padBottom = parseFloat(value)
    }
  }
  style.setProperty('--dsha-mobile-visible-vh', '480px')
  rootWrites.length = 0
  harness.view.__dshNativeImeFrame(320, 0, true, 24, true)
  assert.equal(frameEl.style.getPropertyValue('height'), '100%', '首帧只展开会话外壳')
  assert.equal(frameEl.style.getPropertyValue('padding-bottom'), '48px', '临时预留外壳和输入栏的安全区')
  assert.equal(doc.seat.style.transform, 'translate3d(0, -272px, 0)', '收起首帧 GPU 位移无缝接住 530px 处，视觉位移 0px')
  assert.equal(flow.style.transform, 'translate3d(0, -272px, 0)', '收起首帧消息流无缝抵消 scrollTop 夹紧量')

  harness.view.__dshNativeImeFrame(184, 0, true, 24, true)
  assert.deepEqual(rootWrites, [], '键盘回落过程中不写根样式，避免唤醒全页观察器')
  assert.equal(readsAfterExpand, 0, '收起时写入全屏布局后不能同步回读样式或滚动位置')
  assert.equal(doc.seat.style.transform, 'translate3d(0, -136px, 0)', '收起中段 1:1 跟随下降')
  assert.equal(flow.style.transform, 'translate3d(0, -136px, 0)', '消息流按比例平滑下降')

  harness.view.__dshNativeImeFrame(0, 0, false, 24, true)
  assert.equal(doc.seat.style.transform, '', '收起停稳清除位移')
  assert.equal(flow.style.transform, '', '收起停稳清除消息流位移')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')

  assert.equal(style.getPropertyValue('--dsha-mobile-visible-vh'), '800px')
  assert.equal(style.getPropertyValue('--dsha-safe-area-inset-bottom'), '24px')
  assert.equal(frameEl.style.getPropertyValue('height'), '90vh')
  assert.equal(frameEl.style.getPropertyValue('padding-bottom'), '')

  // 设置弹窗依赖全局可视高度，不能只让背后的会话恢复全屏。
  const query = doc.querySelector
  doc.querySelector = selector => selector === '[data-shortcut-modal="settings"]' ? {} : query(selector)
  harness.view.__dshNativeImeFrame(0, 320, true, 24, true)
  harness.view.__dshNativeImeFrame(320, 320, false, 24, true)
  harness.view.__dshNativeImeFrame(184, 0, true, 24, true)
  assert.equal(style.getPropertyValue('--dsh-vv-height'), '800px')
  harness.view.__dshNativeImeFrame(0, 0, false, 24, true)
  doc.querySelector = query

  // 用户在键盘弹起途中立即返回，消息应沿原路回落。
  scroller.clientHeight = 800
  Object.defineProperty(scroller, 'scrollTop', { value: 1200, writable: true })
  doc.seat.getBoundingClientRect = () => ({ top: 700, width: 390, left: 0 })
  harness.view.__dshNativeImeFrame(0, 320, true, 24, true)
  harness.view.__dshNativeImeFrame(180, 320, true, 24, true)
  assert.equal(flow.style.transform, 'translate3d(0, -132px, 0)')
  harness.view.__dshNativeImeFrame(170, 0, true, 24, true)
  assert.equal(flow.style.transform, 'translate3d(0, -122px, 0)')
  harness.view.__dshNativeImeFrame(0, 0, false, 24, true)

  // 阅读旧消息时保持位置，只有超出全屏滚动上限的部分才需要补偿。
  for (const [top, expected] of [[600, ''], [1300, 'translate3d(0, -50px, 0)']]) {
    scroller.clientHeight = 800
    scroller.scrollTop = 600
    harness.view.__dshNativeImeFrame(0, 320, true, 24, true)
    harness.view.__dshNativeImeFrame(320, 320, false, 24, true)
    scroller.clientHeight = 528
    scroller.scrollTop = top
    // 首帧可能被原生桥合并，直接收到收起一半时的高度。
    harness.view.__dshNativeImeFrame(184, 0, true, 24, true)
    assert.equal(flow.style.transform, expected)
    harness.view.__dshNativeImeFrame(0, 0, false, 24, true)
  }

  scroller.clientHeight = 800
  scroller.scrollTop = 1200
  harness.view.__dshNativeImeFrame(0, 320, true, 24, true)
  harness.view.__dshNativeImeFrame(320, 320, false, 24, true)
  scroller.clientHeight = 528
  harness.view.__dshNativeImeFrame(184, 0, true, 24, true)
  scroller.scrollTop = 1200
  harness.view.__dshNativeImeFrame(200, 320, true, 24, true)
  assert.equal(flow.style.transform, 'translate3d(0, -152px, 0)')
  harness.view.__dshNativeImeFrame(320, 320, false, 24, true)
  assert.equal(scroller.scrollTop, 1472)
  assert.equal(frameEl.style.getPropertyValue('height'), '90vh')
  harness.view.__dshNativeImeFrame(184, 0, true, 24, true)
  assert.equal(frameEl.style.getPropertyValue('height'), '100%')
  release()
  assert.equal(frameEl.style.getPropertyValue('height'), '90vh')
  assert.equal(frameEl.style.getPropertyValue('padding-bottom'), '')
  assert.deepEqual(syncCalls, [true, false], '卸载时关闭原生同步')
  assert.equal(harness.view.__dshNativeImeFrame, undefined)
})

test('未触发原生逐帧动画的跳变走 dsh-go 风格 GPU 缓动，且尊重 reduced-motion 与候选抽屉包含块', () => {
  const doc = makeDocument()
  const harness = makeView(doc, { height: 800 })
  doc.view = harness.view
  doc.defaultView = harness.view
  let reduced = false
  harness.view.matchMedia = query => ({
    get matches() { return query.includes('reduced-motion') ? reduced : true },
    addEventListener() {},
    removeEventListener() {},
  })
  harness.view.DshTavernNative = { setImeSyncEnabled() {}, getImeState: () => '' }
  harness.view.getComputedStyle = () => ({ paddingBottom: '0px' })

  const openSheet = { style: { transform: '' }, isConnected: true }
  const shortMsg = { getBoundingClientRect: () => ({ bottom: 180 }) }
  const flow = { style: { transform: '' }, isConnected: true, lastElementChild: shortMsg }
  const scroller = {
    scrollTop: 0, scrollHeight: 800, clientHeight: 800, isConnected: true,
    querySelector: sel => sel === '[data-chat-flow]' ? flow : null,
  }
  doc.seat = {
    style: { transform: '' },
    getBoundingClientRect: () => ({ top: 720, left: 0, right: 390, width: 390 }),
    scrollHeight: 60, clientHeight: 60, isConnected: true, children: [],
    querySelector: sel => sel.includes('dsh-tavern-candidate-question') ? openSheet : null,
  }
  doc.card = {
    style: { transform: '' },
    getBoundingClientRect: () => ({ top: 724, left: 16, right: 374, width: 358 }),
    isConnected: true,
  }
  doc.querySelector = selector => {
    if (selector === '[data-composer-seat]') return doc.seat
    if (selector === '[data-composer-card]') return doc.card
    if (selector === '[data-conversation-scroll]') return scroller
    if (selector.includes('header')) return header
    return null
  }

  const clock = { now: 1000 }
  const { installVisualViewportPin } = vm.runInNewContext(
    `${layoutSource}\n;({ installVisualViewportPin })`,
    { Date: { now: () => clock.now }, composerOffsetPx: () => 0, sheetMaxPx: () => 0 }
  )
  const release = installVisualViewportPin(doc)
  const style = doc.documentElement.style

  // 无原生动画的一次性跳变：启动 220ms easeOutCubic 缓动，且因候选抽屉展开不给 seat 施加 transform，避免破坏 fixed 包含块
  harness.view.__dshNativeImeFrame(300, 300, false, 0, false)
  assert.ok(harness.pending() > 0, '非原生动画跳变应启动 rAF 缓动')
  clock.now += 110
  harness.flush()
  assert.equal(doc.seat.style.transform, '', '候选抽屉展开时不给 seat 施加 transform')
  assert.match(doc.card.style.transform, /translate3d\(0, -262\.5px, 0\)/, 'easeOutCubic 50% 进度为 1 - 0.5^3 = 0.875 → 262.5px')
  assert.equal(openSheet.style.transform, doc.card.style.transform, '候选抽屉与输入卡同步跟随')
  assert.equal(flow.style.transform, '', '短对话顶部消息未被键盘遮挡，不被推到顶栏后方')

  clock.now += 120
  harness.flush()
  assert.equal(doc.card.style.transform, '', '缓动结束清除位移')
  assert.equal(openSheet.style.transform, '', '缓动结束清除抽屉位移')
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '500px', '缓动结束收敛为 800 - 300')

  // 新版 APK 收起首帧直接发停稳状态，不等下一次 rAF。
  harness.view.__dshNativeImeFrame(0, 0, false, 24, true)
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%')
  assert.equal(style.getPropertyValue('--dsha-safe-area-inset-bottom'), '24px')
  assert.equal(doc.card.style.transform, '')
  assert.equal(openSheet.style.transform, '')
  harness.view.__dshNativeImeFrame(300, 300, false, 0, true)
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '500px')

  // prefers-reduced-motion: reduce 时跳过缓动直接落位
  reduced = true
  harness.view.__dshNativeImeFrame(0, 0, false, 0, false)
  assert.equal(style.getPropertyValue('--dsh-shell-height'), '100%', '开启减少动态效果后直接收口不排动画')
  assert.equal(doc.card.style.transform, '')

  release()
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
