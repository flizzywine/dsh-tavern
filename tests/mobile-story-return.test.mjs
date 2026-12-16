import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
const sidebarStartSrc = readFileSync(new URL('../tavern-plugin/src/client/modules/sidebar-start.js', import.meta.url), 'utf8')
const mainActivitySrc = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url), 'utf8')

function loadPhonePanelHelpers() {
  const start = sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY =')
  const end = sidebarStartSrc.indexOf('function registerTavernPhonePanel(')
  assert.ok(start >= 0 && end > start, '应能定位 sidebar-start.js 中的移动端右栏辅助函数')
  const snippet = sidebarStartSrc.slice(start, end)
  const sandbox = { Date, Math, Number, String, Boolean }
  vm.createContext(sandbox)
  vm.runInContext(snippet + '\nthis.__exports = { tavernFullscreenRightPanelEl, tavernSidebarCollapsed, tavernMobileLeftDrawerFrame, tavernMobileLeftDrawerOpen, tavernHasModalAboveLeftDrawer, tavernCollapseMobileLeftDrawer, tavernPhonePanelSwipeBlocked, createTavernPhonePanelBackGuard, installTavernPhonePanelSwipe };', sandbox)
  return sandbox.__exports
}

function createMockEventTarget() {
  const map = new Map()
  return {
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set())
      map.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn)
    },
    dispatch(type, event = {}) {
      let stopped = false
      const payload = {
        type,
        stopImmediatePropagation() { stopped = true },
        ...event,
      }
      for (const fn of [...(map.get(type) || [])]) {
        if (stopped) break
        fn(payload)
      }
    },
  }
}

test('移动端全屏右栏的返回按钮并入顶栏胶囊，不遮挡底部内容且兼容纸感皮肤', async t => {
  assert.doesNotMatch(sidebarStartSrc, /dsh-tavern-story-return/, 'sidebar-start.js 不应再往 body 挂载底部悬浮按钮')
  assert.doesNotMatch(css, /\.dsh-tavern-story-return\b/, 'tavern.css 不应再保留底部悬浮按钮规则')

  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const html = `<!doctype html>
<html class="dsh-tavern-viewport-pinned" style="--dsh-vv-top: 0px; --dsh-vv-height: 844px;">
<head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body class="dsh-tavern-shell-active" data-dream-skin="paper">
  <div data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true" style="display:flex;flex-direction:column;height:100vh;">
    <div data-dockkit-strip style="display:flex;align-items:center;">
      <div data-dockkit-strip-tabs style="display:flex;flex:1 1 auto;min-width:0;overflow-x:auto;">
        <div role="tab" data-dockkit-tab aria-selected="true"><span data-dockkit-tab-title>酒馆状态</span></div>
      </div>
      <div class="host_stripChrome" style="display:flex;align-items:center;">
        <button type="button" data-dockkit-add-tab aria-label="新建标签">+</button>
        <button type="button" data-sidebar-right-toggle class="P3OORG_iconButton" aria-label="收起右侧栏">
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 2h12v12H2z"/></svg>
        </button>
      </div>
    </div>
    <div style="flex:1 1 auto;display:flex;flex-direction:column;justify-content:flex-end;padding:12px;">
      <button id="bottom-action" type="button" style="width:100%;height:44px;">底部保存操作</button>
    </div>
  </div>
</body></html>`

  // 1) 标准手机宽度 390px（含纸感皮肤）
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const mobile = await mobileCtx.newPage()
  await mobile.setContent(html)
  await mobile.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  const m = await mobile.evaluate(() => {
    const toggle = document.querySelector('[data-sidebar-right-toggle]')
    const svg = toggle.querySelector('svg')
    const bottom = document.getElementById('bottom-action')
    const br = bottom.getBoundingClientRect()
    const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2)
    return {
      beforeContent: getComputedStyle(toggle, '::before').content,
      svgDisplay: getComputedStyle(svg).display,
      rect: toggle.getBoundingClientRect(),
      bottomHit: hit === bottom || bottom.contains(hit),
    }
  })
  assert.equal(m.beforeContent, '"‹ 回到故事"')
  assert.equal(m.svgDisplay, 'none')
  assert.ok(m.rect.width >= 60, `顶栏返回胶囊宽度应自适应文字而非被压成 24px，实际 ${m.rect.width}`)
  assert.ok(m.rect.height >= 32, `顶栏返回胶囊高度应易于点击，实际 ${m.rect.height}`)
  assert.equal(m.bottomHit, true, '页面底部居中主按钮不应被任何悬浮控件遮挡')
  await mobileCtx.close()

  // 2) 极窄屏 340px 收短为「‹ 返回」
  const tinyCtx = await browser.newContext({ viewport: { width: 340, height: 740 }, hasTouch: true, isMobile: true })
  const tiny = await tinyCtx.newPage()
  await tiny.setContent(html)
  await tiny.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  const tinyContent = await tiny.evaluate(() => getComputedStyle(document.querySelector('[data-sidebar-right-toggle]'), '::before').content)
  assert.equal(tinyContent, '"‹ 返回"')
  await tinyCtx.close()

  // 3) 桌面端 1280px 保持原本图标按钮，不渲染文字胶囊
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const desktop = await desktopCtx.newPage()
  await desktop.setContent(html)
  await desktop.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  const d = await desktop.evaluate(() => {
    const toggle = document.querySelector('[data-sidebar-right-toggle]')
    return {
      beforeContent: getComputedStyle(toggle, '::before').content,
      svgDisplay: getComputedStyle(toggle.querySelector('svg')).display,
    }
  })
  assert.equal(d.beforeContent, 'none')
  assert.notEqual(d.svgDisplay, 'none')
  await desktopCtx.close()
})

test('系统返回键（popstate）守卫：打开武装、按返回键收起、主动关闭回收哨兵', () => {
  const { createTavernPhonePanelBackGuard } = loadPhonePanelHelpers()
  const target = createMockEventTarget()
  const pushed = []
  let backCalls = 0, collapsed = 0, open = false, pickerOpen = false, skipArm = false
  const view = {
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
    setTimeout: () => 1,
    clearTimeout: () => {},
    history: {
      pushState(state) { pushed.push(state) },
      back() {
        backCalls += 1
        // 模拟浏览器异步或同步回声 popstate
        target.dispatch('popstate')
      },
    },
  }
  const doc = {
    body: { classList: { contains: name => name === 'dsh-tavern-picker-open' && pickerOpen } },
  }
  const guard = createTavernPhonePanelBackGuard({
    view, doc,
    isOpen: () => open,
    collapse: () => { collapsed += 1; open = false },
    shouldSkipArm: () => skipArm,
  })

  // 静默自动收起保护期内不武装
  open = true
  skipArm = true
  guard.sync()
  assert.equal(guard.isArmed(), false)
  assert.equal(pushed.length, 0)

  // 用户手动打开后武装一次
  skipArm = false
  guard.sync()
  assert.equal(guard.isArmed(), true)
  assert.equal(pushed.length, 1)

  // 按系统返回键：触发收起，不重复 back
  target.dispatch('popstate')
  assert.equal(collapsed, 1)
  assert.equal(open, false)
  assert.equal(guard.isArmed(), false)
  assert.equal(backCalls, 0)

  // 再次打开后通过点顶栏按钮主动关闭：应自动 history.back() 回收哨兵且吞掉回声
  open = true
  guard.sync()
  assert.equal(guard.isArmed(), true)
  open = false
  guard.sync()
  assert.equal(guard.isArmed(), false)
  assert.equal(backCalls, 1)
  assert.equal(collapsed, 1)

  // 顶层 picker 打开时，不误收起底层右栏
  open = true
  guard.sync()
  assert.equal(guard.isArmed(), true)
  pickerOpen = true
  target.dispatch('popstate')
  assert.equal(collapsed, 1, 'picker 打开时按返回键不应收起底层右栏')

  guard.dispose()
})

test('无 dsh-web-mobile 时的兜底右滑手势：右滑关闭、避让标签条与垂直滚动、有 mobile-nav 时让位', () => {
  const { installTavernPhonePanelSwipe } = loadPhonePanelHelpers()
  const docTarget = createMockEventTarget()
  let collapsed = 0, hasMobileNav = false, open = true
  const panelEl = {
    style: { transform: '', transition: '' },
    contains: () => true,
  }
  const plainTarget = { nodeType: 1, tagName: 'DIV', parentElement: panelEl, getAttribute: () => null, hasAttribute: () => false }
  const tabStripTarget = { nodeType: 1, tagName: 'BUTTON', parentElement: { nodeType: 1, tagName: 'DIV', parentElement: panelEl, getAttribute: () => null, hasAttribute: name => name === 'data-dockkit-strip-tabs' }, getAttribute: () => null, hasAttribute: () => false }
  const view = { innerWidth: 390, matchMedia: () => ({ matches: false }), getSelection: () => null }
  const doc = {
    body: { classList: { contains: () => false } },
    addEventListener: docTarget.addEventListener,
    removeEventListener: docTarget.removeEventListener,
    querySelector(selector) {
      if (selector === '[data-mobile-nav="frame"]') return hasMobileNav ? {} : null
      if (selector === '[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]') return open ? panelEl : null
      return null
    },
  }
  const stop = installTavernPhonePanelSwipe({
    view, doc,
    narrow: { matches: true },
    isOpen: () => open,
    collapse: () => { collapsed += 1 },
  })

  // 1) 在内容区向右滑动超过阈值 → 收起
  docTarget.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 40, clientY: 200, timeStamp: 1000, target: plainTarget })
  docTarget.dispatch('pointermove', { pointerId: 1, clientX: 60, clientY: 202, timeStamp: 1020 })
  docTarget.dispatch('pointermove', { pointerId: 1, clientX: 130, clientY: 205, timeStamp: 1060 })
  docTarget.dispatch('pointerup', { pointerId: 1, clientX: 130, clientY: 205, timeStamp: 1060 })
  assert.equal(collapsed, 1, '右滑超过阈值应关闭全屏右栏')
  assert.equal(panelEl.style.transform, '', '抬手后应清除跟手位移样式')

  // 2) 在顶栏横向标签条内右滑 → 不触发收起
  docTarget.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 2, clientX: 40, clientY: 20, timeStamp: 2000, target: tabStripTarget })
  docTarget.dispatch('pointermove', { pointerId: 2, clientX: 140, clientY: 22, timeStamp: 2050 })
  docTarget.dispatch('pointerup', { pointerId: 2, clientX: 140, clientY: 22, timeStamp: 2050 })
  assert.equal(collapsed, 1, '在标签条内横向滑动不应误关右栏')

  // 3) 垂直滚动 → 不触发收起
  docTarget.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: 100, clientY: 300, timeStamp: 3000, target: plainTarget })
  docTarget.dispatch('pointermove', { pointerId: 3, clientX: 108, clientY: 340, timeStamp: 3020 })
  docTarget.dispatch('pointermove', { pointerId: 3, clientX: 200, clientY: 360, timeStamp: 3060 })
  docTarget.dispatch('pointerup', { pointerId: 3, clientX: 200, clientY: 360, timeStamp: 3060 })
  assert.equal(collapsed, 1, '垂直滚动锁轴后不应误关右栏')

  // 4) 存在 dsh-web-mobile 外壳时自动让位
  hasMobileNav = true
  docTarget.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 4, clientX: 40, clientY: 200, timeStamp: 4000, target: plainTarget })
  docTarget.dispatch('pointermove', { pointerId: 4, clientX: 160, clientY: 202, timeStamp: 4040 })
  docTarget.dispatch('pointerup', { pointerId: 4, clientX: 160, clientY: 202, timeStamp: 4040 })
  assert.equal(collapsed, 1, 'dsh-web-mobile 存在时兜底手势应让位')

  stop()
})

test('移动端左侧栏抽屉判定、关闭动画协同与弹窗排除', () => {
  const {
    tavernMobileLeftDrawerOpen,
    tavernHasModalAboveLeftDrawer,
    tavernCollapseMobileLeftDrawer,
  } = loadPhonePanelHelpers()

  const attrs = new Map()
  const frame = {
    hasAttribute: name => attrs.has(name),
    getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
  }
  let hasMobileNav = true
  let hasBackdrop = true
  let backdropClicks = 0
  let toggleCalls = 0
  let narrowMatches = false
  const backdrop = {
    style: { pointerEvents: '' },
    click() {
      backdropClicks += 1
      // 模拟 dsh-web-mobile closeDrawerAnimated 同步启动淡出动画
      backdrop.style.pointerEvents = 'none'
    },
  }
  const doc = {
    body: { classList: { contains: () => false } },
    querySelector(sel) {
      if (sel === '[data-mobile-nav="frame"]') return hasMobileNav ? frame : null
      if (sel === '[data-mobile-nav="backdrop"]') return hasBackdrop ? backdrop : null
      if (sel === '[data-slot="root"] > [class*="_frame"]') return frame
      return null
    },
    querySelectorAll() { return [] },
  }
  const view = { matchMedia: () => ({ matches: narrowMatches }) }

  // 1) 未折叠且存在 mobile-nav frame → 判定为打开
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), true)
  // 2) data-sidebar-collapsed="false" 仍视为打开；空串或 "true" 视为折叠
  attrs.set('data-sidebar-collapsed', 'false')
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), true)
  attrs.set('data-sidebar-collapsed', '')
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), false)
  attrs.set('data-sidebar-collapsed', 'true')
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), false)
  attrs.delete('data-sidebar-collapsed')

  // 3) 关闭时优先点击 backdrop 走平滑动画，不重复调用 toggleSidebar
  assert.equal(tavernCollapseMobileLeftDrawer(doc, view, () => { toggleCalls += 1 }), true)
  assert.equal(backdropClicks, 1)
  assert.equal(toggleCalls, 0)
  // 淡出关闭动画期间视为非打开态，避免重复触发关闭或反向打开
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), false)
  assert.equal(tavernCollapseMobileLeftDrawer(doc, view, () => { toggleCalls += 1 }), false)

  // 4) 无 backdrop 时回退调用 toggleSidebar
  backdrop.style.pointerEvents = ''
  hasBackdrop = false
  assert.equal(tavernCollapseMobileLeftDrawer(doc, view, () => { toggleCalls += 1; attrs.set('data-sidebar-collapsed', '') }), true)
  assert.equal(toggleCalls, 1)
  attrs.delete('data-sidebar-collapsed')

  // 5) 桌面端（无 mobile-nav、无 sidebar-drawer、非窄屏）不误判为抽屉
  hasMobileNav = false
  narrowMatches = false
  assert.equal(tavernMobileLeftDrawerOpen(doc, view), false)

  // 6) DSH 0.2.2 侧栏自身的 aria-modal="true"[data-shortcut-modal="sidebar"] 不算上层弹窗
  const sidebarSelfModal = { getAttribute: k => (k === 'data-shortcut-modal' ? 'sidebar' : null), style: {} }
  const settingsModal = { getAttribute: k => (k === 'data-shortcut-modal' ? 'settings' : null), style: {} }
  let activeModals = [sidebarSelfModal]
  doc.querySelectorAll = () => activeModals
  assert.equal(tavernHasModalAboveLeftDrawer(doc), false, '侧栏自身 aria-modal 不应阻止返回键关闭左侧栏')
  activeModals = [sidebarSelfModal, settingsModal]
  assert.equal(tavernHasModalAboveLeftDrawer(doc), true, '设置弹窗覆盖在侧栏之上时应被识别')
})

test('左右侧栏返回键守卫共享 LIFO 返回栈且不互相串扰，APK 兜底钩子可无历史关闭左侧栏', () => {
  const { createTavernPhonePanelBackGuard } = loadPhonePanelHelpers()
  const target = createMockEventTarget()
  const pushed = []
  let backCalls = 0
  let rightOpen = false, leftOpen = false
  let rightClosed = 0, leftClosed = 0
  let externalPopCount = 0

  const view = {
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
    setTimeout: () => 1,
    clearTimeout: () => {},
    history: {
      pushState(state) { pushed.push(state) },
      back() {
        backCalls += 1
        target.dispatch('popstate')
      },
    },
  }
  const doc = { body: { classList: { contains: () => false } } }

  const rightGuard = createTavernPhonePanelBackGuard({
    view, doc,
    stateKey: 'dshTavernRightPanel',
    isOpen: () => rightOpen,
    collapse: () => { rightClosed += 1; rightOpen = false },
  })
  const leftGuard = createTavernPhonePanelBackGuard({
    view, doc,
    stateKey: 'dshTavernLeftDrawer',
    isOpen: () => leftOpen,
    collapse: () => { leftClosed += 1; leftOpen = false },
    shouldBlockArm: () => false,
    shouldIgnorePop: () => false,
  })
  // 模拟确认对话框后注册的 popstate 监听：不应被内部 selfBack 回声误触发
  target.addEventListener('popstate', () => { externalPopCount += 1 })

  // 1) 先开右栏，再开左栏 → 按返回键先关左栏、右栏保持打开；再按一次再关右栏
  rightOpen = true; rightGuard.sync()
  leftOpen = true; leftGuard.sync()
  assert.deepEqual(pushed.map(item => ({ ...item })), [{ dshTavernRightPanel: true }, { dshTavernLeftDrawer: true }])
  target.dispatch('popstate')
  assert.equal(leftClosed, 1, '首次返回应关闭栈顶的左侧栏')
  assert.equal(rightClosed, 0, '首次返回不应误关底层的右侧栏')
  assert.equal(rightOpen, true)
  target.dispatch('popstate')
  assert.equal(rightClosed, 1, '再次返回应关闭右侧栏')
  assert.equal(rightOpen, false)

  // 2) 先开右栏，再开左栏 → 主动点遮罩关闭左栏触发 selfBack，不应误关右栏或外部监听
  externalPopCount = 0
  rightOpen = true; rightGuard.sync()
  leftOpen = true; leftGuard.sync()
  leftOpen = false; leftGuard.sync()
  assert.equal(backCalls, 1)
  assert.equal(rightClosed, 1, '左栏主动关闭的 selfBack 回声不应误关右栏')
  assert.equal(externalPopCount, 0, '内部 selfBack 回声应在 capture 阶段截断，不误取消确认框')
  assert.equal(rightGuard.isArmed(), true)
  // 再关闭右栏
  rightOpen = false; rightGuard.sync()
  assert.equal(backCalls, 2)

  // 3) 先开左栏，再开右栏 → 代码先关底层左栏时不提前 history.back() 误伤右栏；随后返回关右栏自动回收左栏哨兵
  leftOpen = true; leftGuard.sync()
  rightOpen = true; rightGuard.sync()
  leftOpen = false; leftGuard.sync()
  assert.equal(backCalls, 2, '非栈顶层关闭时不应提前触发 history.back()')
  assert.equal(rightGuard.isArmed(), true)
  target.dispatch('popstate')
  assert.equal(rightClosed, 2, '按返回键应关闭栈顶右栏')
  assert.equal(backCalls, 3, '栈顶弹出后应顺手回收底层已失效的左栏哨兵')

  // 4) APK 兜底钩子：即使 WebView 历史被清空导致 canGoBack() 为 false，仍能直接关闭打开的左侧栏
  leftOpen = true; leftGuard.sync()
  assert.equal(typeof view.__dshTavernHandleBack, 'function')
  assert.equal(view.__dshTavernHandleBack(), true, '兜底钩子应关闭左侧栏并返回 true')
  assert.equal(leftClosed, 2)
  assert.equal(leftGuard.isArmed(), false)
  assert.equal(backCalls, 3, '兜底路径历史已为空，不应额外调用 history.back()')
  assert.equal(view.__dshTavernHandleBack(), false, '侧栏均已关闭时应返回 false 交还给退出提示')

  leftGuard.dispose()
  rightGuard.dispose()
  assert.equal(view.__dshTavernHandleBack, undefined, '全部守卫卸载后应清理兜底钩子')
})

test('Android APK MainActivity 在历史为空时通过兜底脚本关闭展开的移动端侧栏', () => {
  assert.match(mainActivitySrc, /BACK_FALLBACK_JS/, 'MainActivity 应定义移动端侧栏返回兜底脚本')
  assert.match(mainActivitySrc, /__dshTavernHandleBack/, 'MainActivity 兜底脚本应优先调用前端返回钩子')
  assert.match(mainActivitySrc, /data-mobile-nav=\\"backdrop\\"/, 'MainActivity 兜底脚本应在旧前端下回退点击遮罩关闭抽屉')
  assert.match(mainActivitySrc, /evaluateJavascript\(BACK_FALLBACK_JS/, 'canGoBack() 为 false 时应先询问页面是否消费返回键')
})

test('dsh-web-mobile 3.4+ 下手机全屏右侧栏不被 hit 遮罩拦截且激活标签关闭按钮完整可见', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  // 复现 DSH 0.3 dockkit + sidebar-right + dsh-web-mobile 3.4.0-alpha.1 的真实样式组合：
  // dsh-web-mobile 3.4+ 把右侧全屏面板压成 80vw（z-index: auto !important）并启用 z-index: 10 的全屏 hit 层；
  // 配合 Tavern 的 position: fixed !important 会在 Chromium 建立 z=0 层叠上下文，未修复时整栏被 hit 盖住、点 + 直接关闭右栏，
  // 且 80vw 窄抽屉 + min-width: 40px/margin: 0 冲突会把激活标签的 × 关闭按钮挤出 stripTabs 裁切区。
  const hostAndMobile34Css = `
    body { margin: 0; font-family: sans-serif; }
    .host_frame { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 0 0; height: 100%; overflow: hidden; }
    .host_centerCol { grid-area: 1 / 1; min-width: 0; display: flex; flex-direction: column; }
    .host_rightbarCol { grid-area: 1 / 3; min-width: 0; position: relative; overflow: visible; }
    .host_panel { position: absolute; top: 0; bottom: 0; right: 0; width: 100vw; display: flex; flex-direction: column; pointer-events: none; overflow: clip; --dsh-dockkit-dock-layer: 40; }
    .host_panelBody, .host_surface { display: flex; flex: auto; min-width: 0; min-height: 0; }
    .host_tabLayout { display: grid; flex: auto; min-width: 0; min-height: 0; grid-template-columns: minmax(0, 1fr); }
    .host_tabCell { display: flex; min-width: 0; min-height: 0; z-index: var(--dsh-dockkit-dock-layer, 10); }
    .host_tabHost { display: flex; flex: auto; min-width: 0; min-height: 0; pointer-events: auto; background: #fff; }
    .host_pane { display: flex; flex: auto; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
    .host_tabStrip { display: flex; flex: none; align-items: center; gap: 4px; height: 28px; padding: 10px 6px 0 10px; }
    .host_stripTabs { display: flex; flex: 0 1 auto; align-items: center; min-width: 0; overflow-x: auto; overflow-y: hidden; }
    .host_stripFill { flex: 1 1 0; min-width: 0; }
    .host_stripChrome { display: flex; flex: none; align-items: center; gap: 4px; height: 28px; }
    .host_slot { flex: none; width: 10px; height: 28px; }
    .host_tab { position: relative; display: flex; flex: 0 1 auto; align-items: center; min-width: 80px; max-width: 170px; height: 28px; padding: 0 10px; white-space: nowrap; }
    .host_tabTitle { display: flex; flex: 1 1 auto; gap: 5px; align-items: center; min-width: 0; overflow: hidden; }
    .host_tabClose { position: absolute; top: 4px; right: 4px; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: 0; background: transparent; opacity: 0; pointer-events: none; }
    .host_tabActive .host_tabClose { opacity: 1; pointer-events: auto; }
    .host_addTab { display: flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; background: transparent; }
    [data-mobile-nav="hit"] { position: absolute; inset: 0; z-index: 1250; background: transparent; }
    @media (width < 768px) and (pointer: coarse) {
      [data-mobile-nav="frame"] { --mobile-drawer-width: 80vw; --mobile-drawer-side: 1; }
      [data-mobile-nav="frame"][data-sidebar-collapsed][data-mobile-nav-right-open]:not([data-mobile-drawer-closing]) > [class*="_centerCol"] {
        transform: translateX(calc(-1 * var(--mobile-drawer-side) * var(--mobile-drawer-width))) scaleY(.96);
        border-radius: 20px;
      }
      [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"] {
        width: var(--mobile-drawer-width) !important;
        inset-inline: auto 0 !important;
        z-index: auto !important;
        background-color: transparent !important;
        --dsh-dockkit-dock-layer: 11;
      }
      [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"] :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
        transform: translateX(calc(var(--mobile-drawer-width) * var(--mobile-drawer-side))) !important;
      }
      [data-mobile-nav="frame"]:where([data-sidebar-collapsed]:not([data-mobile-drawer-closing])) [data-sidebar-right-panel="fullscreen"]:where([data-sidebar-right-open]:not([hidden], [hidden] *)) :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
        transform: translateX(0px) !important;
      }
      [data-mobile-nav="frame"][data-sidebar-collapsed][data-mobile-nav-right-open] > [data-mobile-nav="hit"] {
        z-index: 10;
        pointer-events: auto !important;
      }
    }
  `

  const cases = [
    { vw: 360, skin: 'default', tabs: ['本局对话设置', '酒馆状态'] },
    { vw: 390, skin: 'default', tabs: ['本局对话设置', '酒馆状态'] },
    { vw: 360, skin: 'default', tabs: ['非常非常长的自定义面板标签名称测试'] },
    { vw: 390, skin: 'paper', tabs: ['本局对话设置', '酒馆状态'] },
    { vw: 360, skin: 'paper', tabs: ['非常非常长的自定义面板标签名称测试'] },
  ]

  for (const cfg of cases) {
    const ctx = await browser.newContext({ viewport: { width: cfg.vw, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    const tabsHtml = cfg.tabs.map((title, idx) => {
      const active = idx === cfg.tabs.length - 1
      return `<div role="tab" aria-selected="${active}" class="host_tab ${active ? 'host_tabActive' : ''}" data-dockkit-tab="tab${idx}">
        <span class="host_tabTitle" data-dockkit-tab-title="true">
          <span aria-hidden="true" style="display:inline-flex;width:14px;height:14px;">★</span>
          <span>${title}</span>
        </span>
        <button type="button" class="host_tabClose" data-dockkit-tab-close="tab${idx}" aria-label="关闭">
          <svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 2L12 12"/></svg>
        </button>
      </div>${idx < cfg.tabs.length - 1 ? '<div class="host_slot"></div>' : ''}`
    }).join('')

    await page.setContent(`<!doctype html>
<html class="dsh-tavern-viewport-pinned" style="--dsh-vv-top: 0px; --dsh-vv-height: 844px; --dsh-shell-height: 844px;">
<head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body class="dsh-tavern-shell-active"${cfg.skin === 'paper' ? ' data-dream-skin="paper"' : ''}>
  <div data-slot="root" style="height:100vh;">
    <div class="host_frame" data-mobile-nav="frame" data-sidebar-drawer="true" data-sidebar-collapsed="true" data-rightbar-fullscreen="true" data-mobile-nav-right-open="">
      <div class="host_centerCol">chat</div>
      <div class="host_rightbarCol" data-rightbar-col="true">
        <div class="host_panel" data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true">
          <div class="host_panelBody"><div class="host_surface"><div class="host_tabLayout">
            <div class="host_tabCell" data-dockkit-host="dock" data-dockkit-column="0">
              <div class="host_tabHost"><div class="host_pane" data-dockkit-pane="pane1">
                <div class="host_tabStrip" role="tablist" data-dockkit-strip="pane1">
                  <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="pane1">${tabsHtml}</div>
                  <button type="button" class="host_addTab" data-dockkit-add-tab="pane1" aria-label="新建标签">+</button>
                  <div class="host_stripFill" data-dockkit-strip-fill="true"></div>
                  <div class="host_stripChrome" data-dockkit-strip-chrome="true">
                    <button type="button" data-sidebar-right-toggle="true" aria-label="收起"><svg width="15" height="15"><path d="M2 2h12v12H2z"/></svg></button>
                  </div>
                </div>
              </div></div>
            </div>
          </div></div></div>
        </div>
      </div>
      <div data-mobile-nav="hit" aria-hidden="true" style="pointer-events: none;"></div>
    </div>
  </div>
</body></html>`)
    // 故意将 dsh-web-mobile 3.4 样式放在 tavern.css 之后，确保靠选择器权重而非加载顺序胜出
    await page.addStyleTag({ content: css })
    await page.addStyleTag({ content: themeCss })
    if (cfg.skin === 'paper') await page.addStyleTag({ content: paperCss })
    await page.addStyleTag({ content: hostAndMobile34Css })

    const res = await page.evaluate(() => {
      let hitClicks = 0, addClicks = 0, closeClicks = 0
      document.querySelector('[data-mobile-nav="hit"]').addEventListener('click', () => { hitClicks += 1 })
      document.querySelector('[data-dockkit-add-tab]').addEventListener('click', () => { addClicks += 1 })
      document.querySelector('[role="tab"][aria-selected="true"] [data-dockkit-tab-close]').addEventListener('click', () => { closeClicks += 1 })
      // 模拟 dockkit TabPanel 的 alignChip：激活标签滚入 stripTabs 视野
      document.querySelector('[role="tab"][aria-selected="true"]').scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })

      const panel = document.querySelector('[data-sidebar-right-panel]').getBoundingClientRect()
      const stripTabs = document.querySelector('[data-dockkit-strip-tabs]').getBoundingClientRect()
      const activeTab = document.querySelector('[role="tab"][aria-selected="true"]')
      const title = activeTab.querySelector('[data-dockkit-tab-title]').getBoundingClientRect()
      const closeBtn = activeTab.querySelector('[data-dockkit-tab-close]')
      const closeRect = closeBtn.getBoundingClientRect()
      const addBtn = document.querySelector('[data-dockkit-add-tab]')
      const addRect = addBtn.getBoundingClientRect()
      const closeCs = getComputedStyle(closeBtn)

      const hitOf = r => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const addHitEl = hitOf(addRect)
      const closeHitEl = hitOf(closeRect)
      addHitEl?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      closeHitEl?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

      return {
        panelX: Math.round(panel.left),
        panelW: Math.round(panel.width),
        centerTransform: getComputedStyle(document.querySelector('.host_centerCol')).transform,
        closeOpacity: Number(closeCs.opacity),
        closeDisplay: closeCs.display,
        closeInStrip: closeRect.left >= stripTabs.left - 1 && closeRect.right <= stripTabs.right + 1,
        closeAligned: Math.abs((closeRect.top + closeRect.height / 2) - (title.top + title.height / 2)) <= 2,
        addHitsAdd: addHitEl === addBtn || addBtn.contains(addHitEl),
        closeHitsClose: closeHitEl === closeBtn || closeBtn.contains(closeHitEl),
        hitClicks, addClicks, closeClicks,
      }
    })
    const label = `${cfg.vw}px/${cfg.skin}/${cfg.tabs.join('+')}`
    assert.equal(res.panelX, 0, `${label}: 右侧全屏面板应从左缘 0 开始，实际 ${res.panelX}`)
    assert.equal(res.panelW, cfg.vw, `${label}: 右侧全屏面板应占满 ${cfg.vw}px，实际 ${res.panelW}`)
    assert.equal(res.centerTransform, 'none', `${label}: 右侧全屏展开时正文列不应偏移缩放`)
    assert.ok(res.closeDisplay !== 'none' && res.closeOpacity >= 0.7, `${label}: 激活标签关闭按钮应可见`)
    assert.equal(res.closeInStrip, true, `${label}: 激活标签关闭按钮不应被 stripTabs 裁切`)
    assert.equal(res.closeAligned, true, `${label}: 关闭按钮应与标题垂直居中对齐`)
    assert.equal(res.addHitsAdd, true, `${label}: 点 + 应命中新增标签按钮而非 hit 遮罩`)
    assert.equal(res.closeHitsClose, true, `${label}: 点 × 应命中关闭按钮而非 hit 遮罩`)
    assert.equal(res.hitClicks, 0, `${label}: 点击 + 和 × 不应触发 hit 遮罩退出右侧栏`)
    assert.equal(res.addClicks, 1, `${label}: 点击 + 应触发新建标签`)
    assert.equal(res.closeClicks, 1, `${label}: 点击 × 应触发关闭标签`)
    await ctx.close()
  }
})
