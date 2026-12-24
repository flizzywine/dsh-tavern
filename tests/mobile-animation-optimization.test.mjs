import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import vm from './fixtures/client-vm.mjs'

const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const paperCss = await readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
const stageThemesCss = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css', import.meta.url), 'utf8')
const mobileLayoutSource = await readFile(new URL('../tavern-plugin/src/client/modules/mobile-layout.js', import.meta.url), 'utf8')
const frameTouchSource = await readFile(new URL('../tavern-plugin/src/client/modules/frame-touch-scroll.js', import.meta.url), 'utf8')
const webMobileUrl = new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url)

test('移动端左侧栏抽屉在收起与展开态保持恒定 100vw 宽度且列表项启用视口外跳过', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await context.newPage()

  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${tavernCss}</style>
    <style>${paperCss}</style>
  </head><body class="dsh-tavern-shell-active">
    <div data-slot="root">
      <div class="VFpnAa_frame" data-mobile-nav="frame" data-sidebar-drawer="true" data-sidebar-collapsed="true">
        <div class="VFpnAa_drawerMask" data-sidebar-mask="true"></div>
        <div class="VFpnAa_sidebarCol">
          <div class="dsh-tavern-sidebar collapsed"></div>
          <div class="dsh-tavern-side-list">
            <section class="dsh-tavern-history-group" id="g1"></section>
            ${Array.from({ length: 14 }, (_, i) => `<div class="dsh-tavern-side-row" id="r-head-${i}"></div>`).join('')}
            <section class="dsh-tavern-history-group" id="g16"></section>
            <div class="dsh-tavern-side-row" id="r17"></div>
            <div class="dsh-tavern-side-row" id="r18"><button class="dsh-tavern-side-row-more" aria-expanded="true"></button></div>
          </div>
        </div>
      </div>
    </div>
  </body></html>`)

  const collapsedMetrics = await page.evaluate(() => {
    const col = document.querySelector('.VFpnAa_sidebarCol')
    const box = col.getBoundingClientRect()
    const g1 = getComputedStyle(document.getElementById('g1'))
    const g16 = getComputedStyle(document.getElementById('g16'))
    const r17 = getComputedStyle(document.getElementById('r17'))
    const r18 = getComputedStyle(document.getElementById('r18'))
    return {
      width: Math.round(box.width),
      right: Math.round(box.right),
      willChange: getComputedStyle(col).willChange,
      g1Cv: g1.contentVisibility,
      g16Cv: g16.contentVisibility,
      r17Cv: r17.contentVisibility,
      r18Cv: r18.contentVisibility,
      r17Backdrop: r17.backdropFilter || r17.webkitBackdropFilter || 'none',
    }
  })
  assert.equal(collapsedMetrics.width, 390, '收起态抽屉列已保持 100vw，避免展开第 0 帧从 280px 突变重排')
  assert.ok(collapsedMetrics.right <= 0, '收起态抽屉完全位于屏幕左侧之外：' + JSON.stringify(collapsedMetrics))
  assert.equal(collapsedMetrics.willChange, 'transform', '收起态预先提升 GPU 合成层')
  assert.equal(collapsedMetrics.g1Cv, 'visible', '首屏前 15 项在屏外成帧时直接排版绘制，避免滑入视口首帧才同步解冻')
  assert.equal(collapsedMetrics.g16Cv, 'auto', '第 16 项起的长列表历史分组在视口外跳过布局绘制')
  assert.equal(collapsedMetrics.r17Cv, 'auto', '第 16 项起的普通会话行启用 content-visibility: auto')
  assert.notEqual(collapsedMetrics.r18Cv, 'auto', '打开操作菜单的行保留锚点位置')
  assert.equal(collapsedMetrics.r17Backdrop, 'none', '移动端窄屏下侧栏行不启用逐行 backdrop-filter 毛玻璃')

  await page.evaluate(() => {
    document.querySelector('.VFpnAa_frame').removeAttribute('data-sidebar-collapsed')
  })
  const expandedWidth = await page.evaluate(() => Math.round(document.querySelector('.VFpnAa_sidebarCol').getBoundingClientRect().width))
  assert.equal(expandedWidth, 390, '展开态保持相同 100vw 宽度，无宽度重排')
})

test('dsh-web-mobile 点击展开抽屉改为两拍：先在屏外成帧，再放行位移', { skip: !existsSync(webMobileUrl) }, async () => {
  const source = await readFile(webMobileUrl, 'utf8')
  assert.match(source, /function openDrawerAnimated\(ctx\)/, '定义 openDrawerAnimated')
  assert.match(source, /if \(openDrawerAnimated\(ctx\)\)\s*return;/, 'toggleDrawer 点击展开走分帧揭示路径')
  assert.match(source, /id:\s*["']mobile-nav-toggle["'][\s\S]*?toggleSidebar:\s*\(\)\s*=>\s*toggleDrawer\(ctx\)/, '顶栏左上角左侧栏按钮走 toggleDrawer（复用两拍展开动画）')

  const openStart = source.indexOf('function openDrawerAnimated(ctx)')
  const openEnd = source.indexOf('\nfunction abortStroke(', openStart)
  assert.ok(openStart > 0 && openEnd > openStart, '定位 openDrawerAnimated 实现')
  const fnSource = source.slice(openStart, openEnd)

  const events = []
  const rafQueue = []
  const styleMap = new Map()
  const listeners = new Map()
  const timers = new Map()
  let nextTimerId = 1
  const drawer = {
    offsetWidth: 390,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type) },
    style: {
      setProperty: (k, v, p) => { styleMap.set(k, `${v}${p ? '!' + p : ''}`); events.push(`style:${k}=${v}`) },
      removeProperty: k => { styleMap.delete(k); events.push(`remove:${k}`) },
    },
  }
  let isOpen = false
  const sandbox = {
    window: {
      matchMedia: () => ({ matches: false }),
      setTimeout: fn => { const id = nextTimerId++; timers.set(id, fn); return id },
      clearTimeout: id => { timers.delete(id) },
    },
    // 2026-12 起 openDrawerAnimated 走共享的减少动态判定（platform/motion.ts）
    // 而不是自己问媒体查询，沙箱里要给上同一个函数。
    isReducedMotion: () => false,
    getComputedStyle: () => ({ transform: 'matrix(1, 0, 0, 1, -393.9, 0)' }),
    drawerOpen: () => isOpen,
    findDrawer: () => drawer,
    modalOpen: () => false,
    takeoverActive: () => false,
    armRevealRaf: 0,
    followDrawer: null,
    cvDeferred: false,
    requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length },
    cancelAnimationFrame: () => {},
    revealDrawerContent() {
      if (!sandbox.cvDeferred) return
      sandbox.cvDeferred = false
      sandbox.followDrawer.style.removeProperty('content-visibility')
    },
  }
  const openDrawerAnimated = vm.runInNewContext(`(${fnSource})`, sandbox)
  const handled = openDrawerAnimated({ layout: { toggleSidebar() { isOpen = true; events.push('toggleSidebar') } } })
  assert.equal(handled, true)
  // 位移先钉在收起槽里并退出过渡，再翻状态、再挂 content-visibility：
  // 点击那一帧只挂载子树，不排版也不绘制抽屉内容。
  assert.deepEqual(events, [
    'style:transform=matrix(1, 0, 0, 1, -393.9, 0)',
    'style:transition=none',
    'style:will-change=transform',
    'style:content-visibility=hidden',
    'toggleSidebar',
  ], '先钉住收起位、保持合成层与 transition:none，再翻侧栏状态')
  assert.equal(styleMap.get('transform'), 'matrix(1, 0, 0, 1, -393.9, 0)!important', '收起位用行内 !important 钉住，压过展开态的 transform:none')
  assert.equal(styleMap.get('transition'), 'none!important')
  assert.equal(styleMap.get('will-change'), 'transform')
  assert.equal(styleMap.get('content-visibility'), 'hidden!important')

  // 第二拍：在屏外把子树排版成帧，此时位移仍未动。
  assert.equal(rafQueue.length, 1)
  rafQueue.shift()()
  assert.equal(styleMap.has('content-visibility'), false, '屏外成帧后才恢复抽屉子树可见性')
  assert.equal(styleMap.get('transform'), 'matrix(1, 0, 0, 1, -393.9, 0)!important', '成帧这一拍位移仍钉在收起位，排版耗时不计入动画')
  assert.equal(styleMap.get('transition'), 'none!important', '成帧这一拍还没有过渡')
  assert.equal(styleMap.get('will-change'), 'transform', '屏外成帧拍继续保持合成层')

  // 第三拍：交还样式表里的 transition，抽屉从收起槽滑到展开位，并在 transitionend 后释放 will-change。
  assert.equal(rafQueue.length, 1)
  rafQueue.shift()()
  assert.equal(styleMap.has('transform'), false, '放行位移后交还原生规则')
  assert.equal(styleMap.has('transition'), false, '放行位移后交还原生过渡')
  assert.equal(styleMap.get('will-change'), 'transform', '滑入过渡期间保持 will-change: transform 避免合成层重建')
  assert.equal(rafQueue.length, 0, '展开链到此结束')
  listeners.get('transitionend')?.({ target: drawer, propertyName: 'transform' })
  assert.equal(styleMap.has('will-change'), false, '滑入结束后释放 will-change，避免固定定位弹窗被困在抽屉包含块内')
})

test('移动端抽屉展开时内容先成帧再动：真实浏览器里揭示帧不推进位移', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${tavernCss}</style>
    <style>${paperCss}</style>
  </head><body class="dsh-tavern-shell-active">
    <div data-slot="root">
      <div class="VFpnAa_frame" data-mobile-nav="frame" data-sidebar-drawer="true" data-sidebar-collapsed="true">
        <div class="VFpnAa_drawerMask" data-sidebar-mask="true"></div>
        <div class="VFpnAa_sidebarCol" id="col">
          <div class="dsh-tavern-sidebar collapsed"></div>
        </div>
      </div>
    </div>
  </body></html>`)

  const trace = await page.evaluate(async () => {
    const col = document.getElementById('col')
    const frame = document.querySelector('.VFpnAa_frame')
    // 与 openDrawerAnimated 相同的三拍：钉住 → 成帧 → 放行。
    const pinned = getComputedStyle(col).transform
    col.style.setProperty('transform', pinned, 'important')
    col.style.setProperty('transition', 'none', 'important')
    col.style.setProperty('content-visibility', 'hidden', 'important')
    const samples = []
    const sample = label => samples.push({ label, x: Math.round(Math.abs(new DOMMatrix(getComputedStyle(col).transform).m41)) })
    sample('pinned')
    frame.removeAttribute('data-sidebar-collapsed')
    sample('after-flip')
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    col.style.removeProperty('content-visibility')
    void col.offsetWidth
    sample('revealed')
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    col.style.removeProperty('transition')
    col.style.removeProperty('transform')
    sample('released')
    await new Promise(r => setTimeout(r, 320))
    sample('settled')
    return { samples, width: Math.round(col.getBoundingClientRect().width) }
  })

  const byLabel = Object.fromEntries(trace.samples.map(s => [s.label, s.x]))
  assert.ok(byLabel.pinned > 0, '收起时抽屉在屏外：' + JSON.stringify(trace.samples))
  assert.equal(byLabel['after-flip'], byLabel.pinned, '翻开状态后位移仍被钉住，不提前滑动')
  assert.equal(byLabel.revealed, byLabel.pinned, '成帧这一拍位移不动，排版与首帧绘制不占用动画帧')
  assert.equal(byLabel.released, byLabel.pinned, '放行后的第一帧从收起位起步')
  assert.equal(byLabel.settled, 0, '动画结束后抽屉在展开位')
  assert.equal(trace.width, 390)
})

test('mobile-layout 点击普通按钮不触发 450ms 逐帧同步布局，且空转帧零 DOM 测量', () => {
  let rectReads = 0
  const listeners = new Map()
  const frames = new Map()
  let nextId = 1
  const styleValues = new Map()
  const classes = new Set()
  const seat = {
    getBoundingClientRect: () => { rectReads++; return { top: 700, left: 0, width: 390 } },
    scrollHeight: 60, clientHeight: 60, isConnected: true, children: [],
  }
  const header = { getBoundingClientRect: () => { rectReads++; return { bottom: 44 } }, isConnected: true }
  const doc = {
    documentElement: {
      style: {
        getPropertyValue: k => styleValues.get(k) || '',
        getPropertyPriority: () => '',
        setProperty: (k, v) => styleValues.set(k, String(v)),
        removeProperty: k => styleValues.delete(k),
      },
      classList: {
        add: (...ns) => ns.forEach(n => classes.add(n)),
        remove: (...ns) => ns.forEach(n => classes.delete(n)),
        contains: n => classes.has(n),
        toggle: (n, on) => { if (on) classes.add(n); else classes.delete(n) },
      },
    },
    body: {},
    querySelector: sel => sel === '[data-composer-seat]' ? seat : sel.includes('header') ? header : null,
    addEventListener: (k, fn) => listeners.set(k, [...(listeners.get(k) || []), fn]),
    removeEventListener: (k, fn) => listeners.set(k, (listeners.get(k) || []).filter(x => x !== fn)),
  }
  const vv = { height: 800, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {} }
  const view = {
    innerHeight: 800, innerWidth: 390, visualViewport: vv,
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: fn => { const id = nextId++; frames.set(id, fn); return id },
    cancelAnimationFrame: id => frames.delete(id),
    addEventListener() {}, removeEventListener() {},
  }
  doc.defaultView = view
  let now = 1000
  const { installVisualViewportPin } = vm.runInNewContext(
    `${mobileLayoutSource}\n;({ installVisualViewportPin })`,
    { DSH_TABLET_MEDIA_QUERY: '(max-width: 1023px)', Date: { now: () => now }, composerOffsetPx: () => 0, sheetMaxPx: () => 0 }
  )
  const release = installVisualViewportPin(doc)
  rectReads = 0

  // 点击侧栏展开/收起等普通 button 产生 focusin：不应重测布局，也不应启动 chase rAF 循环
  for (const fn of listeners.get('focusin') || []) fn({ target: { nodeType: 1, tagName: 'BUTTON' } })
  assert.equal(rectReads, 0, '点击普通按钮不触发同步布局测量')
  assert.equal(frames.size, 0, '点击普通按钮不启动 450ms rAF 轮询')

  // 聚焦真实文本输入框：立即测量 1 次（header + seat 共 2 次 rect 批量读），后续几何未变的空转帧 0 次测量
  for (const fn of listeners.get('focusin') || []) fn({ target: { nodeType: 1, tagName: 'TEXTAREA' } })
  assert.equal(rectReads, 2, '单帧内合并读取 header 与 composer 几何，无重复重排')
  assert.ok(frames.size > 0, '输入框聚焦启动键盘跟随窗口')

  rectReads = 0
  now += 16
  const queued = [...frames.values()]
  frames.clear()
  queued.forEach(fn => fn())
  assert.equal(rectReads, 0, '视口与键盘几何未变化的跟随帧零 getBoundingClientRect 调用')
  release()
})

test('frame-touch-scroll 缓存可滚动祖先链，惯性滚动期间不重复调用 getComputedStyle', () => {
  let styleCalls = 0
  const root = {
    nodeType: 1, parentElement: null, isConnected: true,
    scrollHeight: 1000, clientHeight: 400, scrollTop: 0,
    scrollTo({ top }) { this.scrollTop = top },
  }
  const wrapper = { nodeType: 1, parentElement: root, isConnected: true }
  const leaf = { nodeType: 1, parentElement: wrapper, isConnected: true }
  const view = {
    document: { scrollingElement: root },
    getComputedStyle: node => {
      styleCalls++
      return node === root ? { overflowY: 'auto', overscrollBehaviorY: 'auto' } : { overflowY: 'visible', overscrollBehaviorY: 'auto' }
    },
  }
  const { buildTavernTouchChain, scrollTavernTouchChain } = vm.runInNewContext(
    `${frameTouchSource}\n;({ buildTavernTouchChain, scrollTavernTouchChain })`,
    {}
  )
  const chain = buildTavernTouchChain(leaf, view)
  const initialCalls = styleCalls
  assert.equal(initialCalls, 3, '手势锁定阶段一次性扫描祖先链样式')

  for (let i = 0; i < 30; i++) scrollTavernTouchChain(leaf, 10, view, chain)
  assert.equal(styleCalls, initialCalls, '后续 30 帧滑动与惯性滚动 0 次 getComputedStyle 调用')
  assert.equal(root.scrollTop, 300, '滚动距离正常累加传递')
})

test('常驻状态点与舞台扫光/宝石动画全部使用合成层属性，不再逐帧触发 left 或 box-shadow/filter 重绘', () => {
  const pulseMatch = paperCss.match(/@keyframes\s+tv-live-pulse\s*\{[\s\S]*?\n\}/)
  assert.ok(pulseMatch, '存在 tv-live-pulse 关键帧')
  assert.doesNotMatch(pulseMatch[0], /box-shadow/, 'tv-live-pulse 不再逐帧重绘 box-shadow')

  const sweepMatch = stageThemesCss.match(/@keyframes\s+fork-gal-sweep\s*\{[^\n]*\}/)
  assert.ok(sweepMatch, '存在 fork-gal-sweep 关键帧')
  assert.doesNotMatch(sweepMatch[0], /\bleft\s*:/, 'fork-gal-sweep 不再逐帧触发 left 布局')
  assert.match(sweepMatch[0], /translate3d/, 'fork-gal-sweep 使用 translate3d 合成层位移')

  const gemMatch = stageThemesCss.match(/@keyframes\s+fork-gal-gem\s*\{[^\n]*\}/)
  assert.ok(gemMatch, '存在 fork-gal-gem 关键帧')
  assert.doesNotMatch(gemMatch[0], /filter\s*:/, 'fork-gal-gem 不再逐帧执行 filter 滤镜')
})

test('侧栏在 content-visibility:hidden 屏外挂载帧里不击穿历史分屏窗口，也不误清底栏让位缓存', async () => {
  const sidebarSource = await readFile(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
  assert.match(
    sidebarSource,
    /if\s*\(\s*el\.clientHeight\s*<=\s*0\s*\|\|\s*el\.scrollHeight\s*>\s*el\.clientHeight\s*\+\s*4\s*\)\s*return;/,
    'el.clientHeight 为 0 时跳过 growHistoryWindow，避免屏外隐藏帧把全部历史灌进 DOM'
  )
  assert.match(
    sidebarSource,
    /if\s*\(\s*ownBox\.height\s*<=\s*0\s*\|\|\s*areaBox\.height\s*<=\s*0\s*\)\s*\{[\s\S]*?return;\s*\}/,
    '抽屉尚无几何尺寸时保留缓存的 --dsh-tavern-host-foot-inset，避免误删根变量触发整页重排'
  )
})

test('foreground 仅在切入后台时挂载根级 MutationObserver，前台零观察开销', async () => {
  const foregroundSource = await readFile(new URL('../tavern-plugin/src/client/foreground.js', import.meta.url), 'utf8')
  let observeCalls = 0, disconnectCalls = 0, mutationCb = null
  const listeners = new Map()
  let visibility = 'visible'
  const paused = []
  const anim = {
    playState: 'running',
    effect: { target: { closest: sel => sel.includes('.fork-gal-stage') ? {} : null } },
    pause() { this.playState = 'paused'; paused.push('pause') },
    play() { this.playState = 'running'; paused.push('play') },
  }
  const doc = {
    documentElement: {},
    get visibilityState() { return visibility },
    hasFocus: () => true,
    addEventListener: (k, fn) => listeners.set(k, fn),
    getAnimations: () => [anim],
  }
  const host = {
    performance: { now: () => 100 },
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    MutationObserver: class {
      constructor(cb) { mutationCb = cb }
      observe() { observeCalls++ }
      disconnect() { disconnectCalls++ }
    },
  }
  const createForeground = vm.runInNewContext(
    `${foregroundSource.replace(/const forkForeground =[\s\S]*$/, '')}\ncreateForeground`,
    { window: host, document: doc, Promise }
  )
  createForeground(host, doc)
  assert.equal(observeCalls, 0, '前台初始化不挂载根级 MutationObserver')

  visibility = 'hidden'
  listeners.get('visibilitychange')()
  assert.equal(observeCalls, 1, '切入后台时按需挂载观察器')
  assert.equal(anim.playState, 'paused', '切入后台立即暂停舞台动画')

  // 后台高频 DOM 变更通过微任务合并，不重复全量扫描
  mutationCb()
  mutationCb()
  await Promise.resolve()

  visibility = 'visible'
  listeners.get('visibilitychange')()
  assert.equal(disconnectCalls, 1, '回到前台立即断开根级观察器')
  assert.equal(anim.playState, 'running', '回到前台恢复舞台动画')
})

test('skin-overlay-player 对重复材质启用 CanvasPattern 缓存且 idle 态降频至 24fps', async () => {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const { createSkinOverlayPlayer } = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-overlay-player.cjs')
  let arcCalls = 0, fillRectCalls = 0, patternCreated = 0
  const makeTileCtx = () => ({
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() { arcCalls++ }, fill() {},
  })
  const makeCtx = () => ({
    canvas: { ownerDocument: { createElement: () => ({ width: 0, height: 0, getContext: () => makeTileCtx() }) } },
    save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {},
    clearRect() {}, drawImage() {},
    createPattern() { patternCreated++; return { __pattern: true } },
    fillRect() { fillRectCalls++ },
    arc() { arcCalls += 1000 },
    fill() {},
  })
  const view = new EventTarget()
  const under = { ownerDocument: { defaultView: view }, width: 0, height: 0, getContext: () => makeCtx() }
  const over = { width: 0, height: 0, getContext: () => makeCtx() }
  let now = 0
  const rafs = []
  const foreground = {
    now: () => now,
    requestAnimationFrame: fn => { rafs.push(fn); return rafs.length },
    cancelAnimationFrame: () => {},
  }
  const definition = {
    id: 'test-pat',
    pieces: [],
    paper: { fps: 7, bands: [{ side: 'top', size: 120, fill: 'dots:#111:#eee', halftone: true }] },
  }
  const rects = {
    getSnapshot: () => ({ revision: 1, screen: { w: 1600, h: 900 } }),
    subscribe: () => () => {},
  }
  const player = createSkinOverlayPlayer({
    definition, textures: {}, rects, foreground,
    owner: { reserveBytes: () => ({ release() {} }) },
    under, over,
  })
  // 首帧渲染：应使用 pattern 缓存，而不是逐点绘制上万次 arc
  rafs.shift()()
  assert.equal(patternCreated, 2, 'dots 与 halftone 各创建 1 次 CanvasPattern')
  assert.ok(arcCalls <= 5, '仅在生成离屏小 tile 时绘制少量圆点：' + arcCalls)
  assert.ok(fillRectCalls >= 2, '主画布直接用 pattern 执行 fillRect')

  // 切入 idle 态后，16ms 间隔（60fps）不触发二次采样，需满 24fps 周期
  player.setPhase({ phase: 'idle' })
  rafs.shift()()
  const afterFirstIdle = fillRectCalls
  now = 16
  rafs.shift()()
  assert.equal(fillRectCalls, afterFirstIdle, 'idle 态 16ms 内跳过冗余采样')
  view.__dshNativePageCovered = true
  now = 120
  rafs.shift()()
  assert.equal(rafs.length, 0, '全屏原生页面遮挡后不再空转')
  view.__dshNativePageCovered = false
  view.dispatchEvent(new Event('dsh-native-page-visibility'))
  assert.equal(rafs.length, 1, '返回时恢复绘制')
  player.dispose()
})

test('高频舞台、主界面与命运之骰动效全部使用合成层属性，无非合成重绘热点', async () => {
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const fateDiceStyles = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-fate-dice/src/client/styles.js', import.meta.url), 'utf8')

  const checkKf = (css, name, forbidden, expected) => {
    const start = css.search(new RegExp(`@keyframes\\s+${name}\\b`))
    assert.ok(start >= 0, `存在 @keyframes ${name}`)
    const open = css.indexOf('{', start)
    let depth = 0, end = open
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++
      else if (css[end] === '}' && --depth === 0) break
    }
    const block = css.slice(start, end + 1)
    for (const rx of forbidden) assert.doesNotMatch(block, rx, `${name} 不应包含 ${rx}`)
    if (expected) assert.match(block, expected, `${name} 应使用合成属性 ${expected}`)
  }

  checkKf(stageThemesCss, 'fork-gal-look-grain', [/background-position/], /translate3d/)
  checkKf(stageThemesCss, 'fork-gal-cl-next', [/filter\s*:/], /opacity/)
  checkKf(stageThemesCss, 'fork-gal-progress', [/\bleft\s*:/], /translateX/)
  checkKf(stageThemesCss, 'fork-gal-chip-ripple', [/border-width/], /opacity/)
  checkKf(tavernCss, 'dsh-tavern-image-shimmer', [/background-position/], /translateX/)
  checkKf(tavernCss, 'dsh-ctx-tile-enter', [/filter\s*:/], /scale/)
  checkKf(themeCss, 'fork-modal-fade', [/background-color/], /opacity/)
  checkKf(themeCss, 'fork-item-glint', [/background-position/], /translateX/)
  checkKf(themeCss, 'fork-item-name', [/letter-spacing/], /transform/)
  checkKf(fateDiceStyles, 'fd-theater-open', [/filter\s*:/], /clip-path/)
  checkKf(fateDiceStyles, 'fd-theater-close', [/filter\s*:/], /clip-path/)
  checkKf(fateDiceStyles, 'fd-theater-kicker-in', [/letter-spacing/], /scale/)
  checkKf(fateDiceStyles, 'fd-theater-readout-in', [/filter\s*:/], /transform/)
})

test('减少动态策略收敛为唯一 data-dsh-motion 事实源：无 update:none 死代码且 stageReading 实时同步至 html', async t => {
  const galStageSource = await readFile(new URL('../tavern-plugin/src/client/gal-stage.js', import.meta.url), 'utf8')
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const fateDiceStyles = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-fate-dice/src/client/styles.js', import.meta.url), 'utf8')
  const plotCompassStyles = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/src/client/styles.js', import.meta.url), 'utf8')
  const damperStyles = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-narrative-damper/src/client/styles.js', import.meta.url), 'utf8')
  const fontPickerCss = await readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/src/font-picker.css', import.meta.url), 'utf8')
  const ttsCss = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-tts/src/client.css', import.meta.url), 'utf8')

  const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [name, css] of [
    ['tavern.css', tavernCss],
    ['themes.css', stageThemesCss],
    ['paper.css', paperCss],
    ['font-picker.css', fontPickerCss],
    ['tts/client.css', ttsCss],
    ['fate-dice/styles.js', fateDiceStyles],
    ['plot-compass/styles.js', plotCompassStyles],
    ['narrative-damper/styles.js', damperStyles],
  ]) {
    const clean = stripComments(css)
    assert.doesNotMatch(clean, /update\s*:\s*none/, `${name} 不再保留 update:none 死代码`)
    assert.doesNotMatch(clean, /@media[^{]*prefers-reduced-motion/, `${name} 不再直接使用 prefers-reduced-motion 媒体查询`)
    assert.match(clean, /:root\[data-dsh-motion="reduced"\]/, `${name} 接入统一 data-dsh-motion="reduced"`)
  }
  const cleanTheme = stripComments(themeCss)
  assert.doesNotMatch(cleanTheme, /update\s*:\s*none/, 'theme.css 不再保留 update:none 死代码')
  const themeReducedBlocks = cleanTheme.match(/@media[^{]*prefers-reduced-motion[^{]*\{[^}]*\}/g) || []
  assert.equal(themeReducedBlocks.length, 1, 'theme.css 仅保留宿主 _turnStatus 反向补偿一条系统查询')
  assert.match(themeReducedBlocks[0], /:root:not\(\[data-dsh-motion="reduced"\]\).*_turnStatus/, '宿主思考微光补偿受 data-dsh-motion 守卫')

  // 验证 stageReading 与 document.documentElement[data-dsh-motion] 实时联动
  const attrs = new Map(), storage = new Map(), storageListeners = []
  const doc = {
    documentElement: {
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: k => attrs.delete(k),
      getAttribute: k => attrs.has(k) ? attrs.get(k) : null,
    },
  }
  const win = { addEventListener: (k, fn) => { if (k === 'storage') storageListeners.push(fn) } }
  const blockStart = galStageSource.indexOf('const STAGE_READING_DEFAULTS')
  const blockEnd = galStageSource.indexOf('function useStageReading')
  const ctx = {
    window: win, document: doc,
    STAGE_AUTO: { wait: 700, speed: 1.3 },
    stageAutoDelay: () => 0,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
  }
  const { stageReading, dshReducedMotion } = vm.runInNewContext(
    `${galStageSource.slice(blockStart, blockEnd)}\n;({ stageReading, dshReducedMotion })`,
    ctx
  )
  assert.equal(attrs.get('data-dsh-motion'), undefined, '默认不开启减少动态')
  assert.equal(dshReducedMotion(), false)
  let notified = null
  const off = win.__dshTavernMotion.subscribe(v => { notified = v })
  win.__dshTavernMotion.setReduced(true)
  assert.equal(attrs.get('data-dsh-motion'), 'reduced', '开启减少动态后立即同步至 html 属性')
  assert.equal(dshReducedMotion(), true)
  assert.equal(notified, true)

  // 模拟另一标签页关闭减少动态
  storage.set('fork-stage-reading', JSON.stringify({ reducedMotion: false, v: 2 }))
  for (const fn of storageListeners) fn({ key: 'fork-stage-reading' })
  assert.equal(attrs.get('data-dsh-motion'), undefined, '跨标签页 storage 变更后同步撤销属性')
  assert.equal(stageReading.get().reducedMotion, false)
  assert.equal(notified, false)
  off()

  // 真实浏览器：系统 prefers-reduced-motion: reduce 不会隐藏投骰剧场，仅应用内 data-dsh-motion="reduced" 生效
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await context.newPage()
  const cssTextMatch = fateDiceStyles.match(/const CSS_TEXT = `([\s\S]*?)`\s*\n/)
  assert.ok(cssTextMatch)
  await page.setContent(`<!doctype html><html><head><style>${cssTextMatch[1]}</style></head><body><div class="fd-floor-roll-overlay"></div></body></html>`)
  const underOsReduce = await page.evaluate(() => getComputedStyle(document.querySelector('.fd-floor-roll-overlay')).display)
  assert.notEqual(underOsReduce, 'none', '仅系统开启减弱动效时投骰剧场保持正常显示')
  await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion', 'reduced'))
  const underAppReduce = await page.evaluate(() => getComputedStyle(document.querySelector('.fd-floor-roll-overlay')).display)
  assert.equal(underAppReduce, 'none', '开启应用内 data-dsh-motion="reduced" 后投骰剧场按预期隐藏')
})

test('全局 Motion Token 完整收敛且主界面弹窗具备纯合成轻退场', async () => {
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const modalSource = await readFile(new URL('../tavern-plugin/src/client/modal.js', import.meta.url), 'utf8')
  const confirmSource = await readFile(new URL('../tavern-plugin/src/client/hidden-confirms.js', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../tavern-plugin/src/client/modules/confirm-dialog.js', import.meta.url), 'utf8')

  for (const token of [
    '--dsh-motion-dur-instant', '--dsh-motion-dur-fast', '--dsh-motion-dur-normal', '--dsh-motion-dur-slow',
    '--dsh-motion-ease-out', '--dsh-motion-ease-in', '--dsh-motion-ease-inout', '--dsh-motion-ease-spring',
  ]) {
    assert.match(tavernCss, new RegExp(`${token}\\s*:`), `tavern.css 声明全局 Token ${token}`)
  }
  assert.match(themeCss, /--fork-ease:\s*var\(--dsh-motion-ease-out/, 'theme.css --fork-ease 绑定全局缓动 Token')
  assert.match(tavernCss, /--dsh-ctx-ease:\s*var\(--dsh-motion-ease-inout\)/, 'tavern.css --dsh-ctx-ease 绑定全局缓动 Token')
  assert.match(themeCss, /@keyframes\s+fork-modal-out\s*\{[^}]*opacity:\s*0[^}]*transform:/, 'fork-modal-out 使用纯合成 opacity+transform')
  assert.match(themeCss, /@keyframes\s+fork-modal-fade-out\s*\{[^}]*opacity:\s*0/, 'fork-modal-fade-out 使用纯合成 opacity')
  assert.match(tavernCss, /@keyframes\s+dsh-tavern-dialog-out\s*\{[^}]*opacity:\s*0[^}]*transform:/, 'dsh-tavern-dialog-out 使用纯合成 opacity+transform')

  // 验证 LargeModal：正常关闭保留 140ms data-leaving 退场，且立即释放 overlay；减少动态下 0ms 卸载
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<div id="root"></div>')
  const oldW = globalThis.window, oldD = globalThis.document, oldAct = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const overlayStates = []
  let leaveTimer = null
  const { LargeModal } = vm.runInNewContext(
    `${modalSource}\n;({ LargeModal })`,
    {
      React,
      ReactDOM: { createPortal: node => node },
      document: dom.window.document,
      window: dom.window,
      setTimeout: fn => { leaveTimer = fn; return 1 },
      clearTimeout: () => { leaveTimer = null },
      useOverlay: active => overlayStates.push(active),
      useWindowFullscreen: () => {},
      Icon: () => null,
      HelpTip: () => null,
      useFold: () => [true, {}, null],
    }
  )
  const root = createRoot(dom.window.document.getElementById('root'))
  try {
    await act(async () => root.render(React.createElement(LargeModal, { open: true, title: '设置', onClose() {} }, 'body')))
    assert.ok(dom.window.document.querySelector('.fork-modal-backdrop:not([data-leaving])'), '打开态正常渲染')
    assert.equal(overlayStates.at(-1), true)

    await act(async () => root.render(React.createElement(LargeModal, { open: false, title: '设置', onClose() {} }, 'body')))
    const leaving = dom.window.document.querySelector('.fork-modal-backdrop[data-leaving="true"]')
    assert.ok(leaving, '关闭时进入 data-leaving 轻量退场窗口')
    assert.equal(leaving.getAttribute('aria-hidden'), 'true')
    assert.equal(overlayStates.at(-1), false, '退场期间立即释放弹窗栈持有')
    assert.ok(leaveTimer, '已注册 140ms 退场收尾定时器')

    await act(async () => { leaveTimer() })
    assert.equal(dom.window.document.querySelector('.fork-modal-backdrop'), null, '退场结束后干净卸载')

    // 开启减少动态后关闭应 0ms 直接卸载
    dom.window.document.documentElement.setAttribute('data-dsh-motion', 'reduced')
    await act(async () => root.render(React.createElement(LargeModal, { open: true, title: '设置', onClose() {} }, 'body')))
    await act(async () => root.render(React.createElement(LargeModal, { open: false, title: '设置', onClose() {} }, 'body')))
    assert.equal(dom.window.document.querySelector('.fork-modal-backdrop'), null, '减少动态开启时关闭瞬间卸载')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    globalThis.window = oldW; globalThis.document = oldD; globalThis.IS_REACT_ACT_ENVIRONMENT = oldAct
  }

  // 验证 askTavernConfirm：在具备 animate() 的真实浏览器中播放 120ms 退场并在 resolve 前移除 dialog
  let confirmTimer = null
  const dom2 = new JSDOM('<!doctype html><html><body></body></html>')
  const doc2 = dom2.window.document
  const origCreate = doc2.createElement.bind(doc2)
  doc2.createElement = tag => {
    const el = origCreate(tag)
    if (tag === 'dialog') {
      el.showModal = () => { el.open = true }
      el.close = () => { el.open = false }
      el.animate = () => ({})
    }
    return el
  }
  const win2 = Object.assign(new EventTarget(), {
    setTimeout: fn => { confirmTimer = fn; return 1 },
    clearTimeout: () => { confirmTimer = null },
  })
  const { askTavernConfirm } = vm.runInNewContext(`${confirmSource};({ askTavernConfirm })`, { document: doc2, window: win2, AbortController })
  let resolved = null
  const pending = askTavernConfirm('确认？').then(v => { resolved = v })
  const dialog = doc2.querySelector('dialog.dsh-tavern-prompt')
  assert.ok(dialog)
  dialog.querySelectorAll('button')[1].click()
  assert.equal(dialog.getAttribute('data-leaving'), 'true', '点击确认后进入轻量退场')
  assert.equal(resolved, null, '退场期间尚未 resolve，确保 resolve 时无残留 dialog')
  confirmTimer()
  await pending
  assert.equal(resolved, true)
  assert.equal(doc2.querySelector('dialog'), null, 'resolve 时 dialog 已彻底移除')
  dom2.window.close()
})

test('P0/P1 移动端高频浮层退场、窄屏底部 Sheet、残余非合成属性清洗与温控降载', async () => {
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const primitives = await readFile(new URL('../tavern-plugin/src/client/ui/primitives.js', import.meta.url), 'utf8')
  const sidebar = await readFile(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
  const playControls = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const turnRail = await readFile(new URL('../tavern-plugin/src/client/modules/turn-rail.js', import.meta.url), 'utf8')
  const replyReveal = await readFile(new URL('../tavern-plugin/src/client/modules/reply-reveal.js', import.meta.url), 'utf8')
  const modal = await readFile(new URL('../tavern-plugin/src/client/modal.js', import.meta.url), 'utf8')
  const pluginExt = await readFile(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')

  assert.match(primitives, /function useLeavingPresence\(open, durationMs\)/)
  assert.match(sidebar, /useLeavingPresence\(workbenchOpen, 120\)/)
  assert.match(sidebar, /useLeavingPresence\(playPickerVisible, 120\)/)
  assert.match(playControls, /useLeavingPresence\(open, 100\)/)
  assert.match(turnRail, /function leavePill\(node, immediate\)/)
  assert.match(replyReveal, /data-dsh-reveal-anchor/)
  assert.match(modal, /data-fold-entering/)
  assert.match(pluginExt, /data-dsh-stagger/)

  assert.match(tavernCss, /\.dsh-tavern-picker-overlay\[data-leaving="true"\]/)
  assert.match(tavernCss, /@keyframes dsh-tavern-sheet-up-in/)
  assert.match(tavernCss, /@keyframes dsh-tavern-sheet-down-out/)
  assert.match(tavernCss, /\.dsh-tavern-more-menu\[data-leaving="true"\]/)
  assert.match(tavernCss, /@keyframes dsh-tavern-menu-out/)
  assert.match(tavernCss, /\.dsh-tavern-turn-rail-undo\[data-leaving="true"\]/)
  assert.match(tavernCss, /html\[data-dsh-thermal="light"\] \.dsh-tavern-image-pending-frame::after/)
  assert.match(tavernCss, /\.dsh-sliding-indicator\.is-pill\s*\{[^}]*contain:\s*layout style/)
  assert.match(tavernCss, /\.dsh-tavern-transfer-meter-fill\s*\{[^}]*transition:\s*transform/)
  assert.match(tavernCss, /\.dsh-script-nav-progress > span\s*\{[^}]*transition:\s*transform/)
  assert.doesNotMatch(tavernCss, /\.dsh-tavern-story-hidden > \.dsh-tavern-story-body\s*\{[^}]*transition:[^;]*filter/)
  assert.doesNotMatch(themeCss, /\.dsh-tavern-illustration\[data-running\] img\s*\{[^}]*transition:[^;]*filter/)
  assert.match(themeCss, /\.fork-modal-section\[data-fold-entering="true"\]/)
})

test('P2 触感语义联动与世界书首屏错开入场（拖拽/减动效/温控守卫）', async () => {
  const sendLongPress = await readFile(new URL('../tavern-plugin/src/client/features/send-long-press.js', import.meta.url), 'utf8')
  const turnRail = await readFile(new URL('../tavern-plugin/src/client/modules/turn-rail.js', import.meta.url), 'utf8')
  const cardLibrary = await readFile(new URL('../tavern-plugin/src/client/features/card-library.js', import.meta.url), 'utf8')

  assert.match(sendLongPress, /DshTavernNative\?\.haptic\?\.\("threshold"\)/)
  assert.match(turnRail, /function triggerRailHaptic\(kind\)/)
  assert.match(turnRail, /triggerRailHaptic\("tick"\)/)
  assert.match(turnRail, /if \(armedFloor === floor\) \{ triggerRailHaptic\("tap"\); jump\(floor\); return; \}/)
  assert.match(cardLibrary, /wbStaggerActive && !worldBookReorder\.dragging && index < 8/)
  assert.match(tavernCss, /\.dsh-tavern-worldbook-row\[data-dsh-stagger="true"\]/)
  assert.match(tavernCss, /\.dsh-tavern-worldbook-list\[data-dragging\] \.dsh-tavern-worldbook-row\s*\{\s*animation:\s*none;\s*\}/)
  assert.match(tavernCss, /:root\[data-dsh-motion="reduced"\][\s\S]*\.dsh-tavern-worldbook-row\[data-dsh-stagger="true"\]/)
  assert.match(tavernCss, /html\[data-dsh-thermal="light"\][\s\S]*\.dsh-tavern-worldbook-row\[data-dsh-stagger="true"\]/)
})
