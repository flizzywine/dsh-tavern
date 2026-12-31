import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { browserReactScript } from './fixtures/browser-react.mjs'

const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
const sidebarStartSrc = readFileSync(new URL('../tavern-plugin/src/client/modules/sidebar-start.js', import.meta.url), 'utf8')
const primitives = readFileSync(new URL('../tavern-plugin/src/client/ui/primitives.js', import.meta.url), 'utf8')
const mainActivitySrc = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url), 'utf8')

function loadPhonePanelHelpers() {
  const start = sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY =')
  const end = sidebarStartSrc.indexOf('function registerTavernPhonePanel(')
  assert.ok(start >= 0 && end > start, '应能定位 sidebar-start.js 中的移动端右栏辅助函数')
  const snippet = primitives + '\n' + sidebarStartSrc.slice(start, end)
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

const stripScript = primitives + '\n' + sidebarStartSrc.slice(sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY ='), sidebarStartSrc.indexOf('function registerTavernPhonePanel('))
async function mountDock(page) {
  await page.addScriptTag({ content: stripScript + '\nwindow.stopDock = installTavernPhoneTabStrip({view:window,doc:document,narrow:matchMedia("(max-width: 767px)")});' })
}

test('开始页按面板宽度排列入口，搜索支持简称、空结果和清空后打开插件', async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const controls = readFileSync(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')
  const icons = readFileSync(new URL('../tavern-plugin/src/client/tab-icons.js', import.meta.url), 'utf8')
  await page.setContent('<!doctype html><body class="dsh-tavern-shell-active" style="margin:0"><main data-sidebar-right-panel></main>')
  await page.addStyleTag({ content: css + '\n' + themeCss })
  await page.addScriptTag({ content: await browserReactScript() + '\nconst React = modules.react;\n' + primitives + '\n' + icons + '\n' + controls + '\n' + sidebarStartSrc })
  await page.evaluate(() => {
    const options = [
      ['status', '酒馆状态'], ['conversation-settings', '本局设置'], ['worldbooks', '世界书库'],
      ['guide-library', 'Guide 库'], ['card-memory', '改卡记忆'], ['regex-library', '正则库'],
      ['resources', '剧本库'], ['skills', 'Skill 库'], ['transfer', '导出与导入'],
    ].map(([key, label]) => ({ id: 'dsh-tavern:' + key, label }))
    options.push({ id: 'tavern-plugin:sample:editor', label: 'VeryLongPluginNameWithoutSpaces' })
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(TavernStartCards, {
      newTabOptions: options, onNewTab: id => { window.openedTab = id },
    }))
  })
  const search = page.getByRole('searchbox', { name: '搜索' })
  await search.waitFor({ timeout: 3000 })
  for (const width of [320, 384, 430]) {
    await page.setViewportSize({ width, height: 740 })
    for (const [name, count] of [['本局', 2], ['其他资料', 5]]) {
      const tops = await page.getByRole('region', { name }).getByRole('button').evaluateAll(nodes => nodes.map(n => n.offsetTop))
      assert.equal(tops.length, count)
      assert.equal(new Set(tops).size, 1, width + 'px ' + name + ' 应排成一行')
    }
    assert.ok(await page.locator('.dsh-tavern-start').evaluate(e => e.scrollWidth <= e.clientWidth))
  }
  await search.fill('无此入口')
  assert.equal(await page.getByRole('status').textContent(), '没有匹配项')
  assert.equal(await page.getByRole('button').count(), 0)
  await page.setViewportSize({ width: 1200, height: 800 })
  await search.fill('导入导出')
  assert.deepEqual(await page.getByRole('button').allTextContents(), ['导出与导入'])
  await search.fill('')
  await page.getByRole('button', { name: 'VeryLongPluginNameWithoutSpaces' }).click()
  assert.equal(await page.evaluate(() => window.openedTab), 'tavern-plugin:sample:editor')
})

test('移动端全屏右栏使用单行底栏，不遮挡保存按钮，桌面保留原布局', async t => {
  assert.doesNotMatch(sidebarStartSrc, /dsh-tavern-story-return/, 'sidebar-start.js 不应再往 body 挂载底部悬浮按钮')
  assert.doesNotMatch(css, /\.dsh-tavern-story-return\b/, 'tavern.css 不应再保留底部悬浮按钮规则')

  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const html = `<!doctype html>
<html class="dsh-tavern-viewport-pinned" style="--dsh-vv-top: 0px; --dsh-vv-height: 844px;">
<head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body class="dsh-tavern-shell-active" data-dream-skin="paper">
  <div id="desktop-pet-stage" style="position:fixed;right:0;bottom:0;width:90px;height:80px;z-index:1200"></div>
  <div data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true" style="position:fixed;inset:0;display:flex;flex-direction:column;height:100vh;">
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

  const mobile = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
  await mobile.setContent(html)
  await mobile.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  await mountDock(mobile)
  for (const width of [320, 360, 390, 430]) {
    await mobile.setViewportSize({ width, height: 640 })
    const m = await mobile.evaluate(() => {
      const rect = sel => document.querySelector(sel).getBoundingClientRect()
      return {
        strip: rect('[data-dockkit-strip]'), back: rect('[data-sidebar-right-toggle]'),
        tab: rect('[role="tab"]'), add: rect('[data-dsh-dock-action]'),
        save: rect('#bottom-action'), pet: getComputedStyle(document.querySelector('#desktop-pet-stage')).zIndex,
      }
    })
    assert.equal(m.strip.bottom, 640)
    assert.equal(m.strip.height, 56)
    assert.ok(m.save.bottom <= m.strip.top)
    assert.ok(m.tab.right <= m.add.left + 1 && m.add.right <= m.back.left + 1 && m.back.right >= width - 6)
    assert.equal(m.pet, '0')
    await mobile.locator('#bottom-action').tap({ timeout: 2000 })
    assert.equal(await mobile.locator('[data-dsh-dock-action]').innerText(), '新建')
    assert.equal(await mobile.locator('[data-dsh-mobile-tab-switcher]').count(), 0)
  }
  await mobile.setViewportSize({ width: 1100, height: 800 })
  await mobile.waitForSelector('[data-dsh-phone-dock]', { state: 'detached' })
  assert.equal(await mobile.locator('[data-dsh-tab-label]').count(), 0)
  await mobile.close()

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

test('Pocket 的遮罩只负责变暗，返回时不应同时触发外部点击和宿主开关', async () => {
  const { tavernCollapseMobileLeftDrawer } = loadPhonePanelHelpers()
  let collapsed = false
  let clicks = 0
  const frame = { hasAttribute: name => name === 'data-sidebar-collapsed' && collapsed }
  // 宿主在事件处理结束后更新 DOM，同一轮里切换两次会让抽屉保持打开。
  const toggle = () => queueMicrotask(() => { collapsed = !collapsed })
  const backdrop = {
    style: { pointerEvents: '' },
    click() { clicks += 1; toggle() },
  }
  const doc = {
    querySelector(selector) {
      if (selector === '[data-mobile-nav="frame"]') return frame
      if (selector === '[data-mobile-nav="backdrop"]') return backdrop
      return null
    },
  }
  const view = { getComputedStyle: el => ({ pointerEvents: el === backdrop ? 'none' : 'auto' }) }
  assert.equal(tavernCollapseMobileLeftDrawer(doc, view, toggle), true)
  await Promise.resolve()
  assert.equal(collapsed, true)
  assert.equal(clicks, 0)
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

  // canGoBack() can also be false while the page still owns its entry.
  view.history.length = 2
  view.history.state = { dshTavernRightPanel: true }
  rightOpen = true; rightGuard.sync()
  assert.equal(view.__dshTavernHandleBack(), true)
  assert.equal(backCalls, 4, '原生手势被 WebView 跳过时回收右栏自己的记录')
  assert.equal(rightGuard.isArmed(), false)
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

test('手机底栏可直接关闭当前标签，默认和纸感皮肤下关闭、新建和返回均可点击', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  // 使用 DSH 0.3 dockkit + sidebar-right 宿主样式与本地内置 dsh-web-mobile 真实 BASE_CSS + LAYOUT_CSS：
  // 确认本地 dsh-web-mobile 直接保留全屏右侧栏（width: 100%, z-index: 40, 无 hit 遮罩拦截），
  // 当前标签直接用宿主关闭按钮，常驻新建和返回入口。
  const mobileClient = readFileSync(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8')
  const mobileBaseCss = mobileClient.match(/(?:var|const|exports\.)\s*BASE_CSS\s*=\s*`([\s\S]*?)`;/)?.[1] || ''
  const mobileLayoutCss = mobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)?.[1] || ''
  assert.ok(mobileBaseCss.length > 0 && mobileLayoutCss.length > 0, '应能从本地 dsh-web-mobile 提取 BASE_CSS 与 LAYOUT_CSS')
  const hostCss = `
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
  `
  const hostAndMobile34Css = `${hostCss}\n${mobileBaseCss}\n${mobileLayoutCss}`

  const cases = [
    { vw: 320, skin: 'default', tabs: ['世界书库', '导出与导入', '本局设置', '预设'] },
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
      <div class="host_sidebarCol"></div>
      <div class="host_centerCol">chat</div>
      <div class="host_rightbarCol" data-rightbar-col="true">
        <div class="host_panel" data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true">
          <div class="host_panelBody"><div class="host_surface"><div class="host_tabLayout">
            <div class="host_tabCell" data-dockkit-host="dock" data-dockkit-column="0">
              <div class="host_tabHost"><div class="host_pane" data-dockkit-pane="pane1">
                <div class="host_tabHostHeader"><div class="host_tabStrip" role="tablist" data-dockkit-strip="pane1">
                  <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="pane1">${tabsHtml}</div>
                  <button type="button" class="host_addTab" data-dockkit-add-tab="pane1" aria-label="新建标签">+</button>
                  <div class="host_stripFill" data-dockkit-strip-fill="true"></div>
                  <div class="host_stripChrome" data-dockkit-strip-chrome="true">
                    <button type="button" data-sidebar-right-toggle="true" aria-label="收起"><svg width="15" height="15"><path d="M2 2h12v12H2z"/></svg></button>
                  </div>
                </div></div>
                <div style="flex:1"></div>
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
    await mountDock(page)

    const res = await page.evaluate(() => {
      let hitClicks = 0, addClicks = 0, closeClicks = 0
      document.querySelector('[data-mobile-nav="hit"]').addEventListener('click', () => { hitClicks += 1 })
      document.querySelector('[data-dockkit-add-tab]').addEventListener('click', () => { addClicks += 1 })
      document.querySelector('[role="tab"][aria-selected="true"] [data-dockkit-tab-close]').addEventListener('click', () => { closeClicks += 1 })
      const panel = document.querySelector('[data-sidebar-right-panel]').getBoundingClientRect()
      const hit = el => {
        const r = el.getBoundingClientRect()
        const node = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (!node || !el.contains(node)) throw new Error('点击被拦截 ' + el.className)
        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        return r
      }
      document.documentElement.setAttribute('data-dsh-motion','reduced')
      const active = document.querySelector('[role="tab"][aria-selected="true"]')
      const direct = hit(active.querySelector('[data-dockkit-tab-close]'))
      const tabBox = active.getBoundingClientRect()
      const titleBox = active.querySelector('[data-dockkit-tab-title]').getBoundingClientRect()
      const visibleCloseCount = [...document.querySelectorAll('[data-dockkit-tab-close]')].filter(el => el.getClientRects().length).length
      const add = hit(document.querySelector('[data-dsh-dock-action="add"]'))
      const back = hit(document.querySelector('[data-sidebar-right-toggle]'))
      const rail = document.querySelector('[data-dockkit-strip-tabs]')
      const overflow = rail.scrollWidth - rail.clientWidth
      return {
        panelX: Math.round(panel.left),
        panelW: Math.round(panel.width),
        centerTransform: getComputedStyle(document.querySelector('.host_centerCol')).transform,
        back, overflow, add, hitClicks, addClicks, closeClicks, direct, tabBox, titleBox, visibleCloseCount,
      }
    })
    const label = `${cfg.vw}px/${cfg.skin}/${cfg.tabs.join('+')}`
    assert.equal(res.panelX, 0, `${label}: 右侧全屏面板应从左缘 0 开始，实际 ${res.panelX}`)
    assert.equal(res.panelW, cfg.vw, `${label}: 右侧全屏面板应占满 ${cfg.vw}px，实际 ${res.panelW}`)
    assert.equal(res.centerTransform, 'none', `${label}: 右侧全屏展开时正文列不应偏移缩放`)
    assert.ok(Math.abs(res.back.bottom - 840) <= 1, label)
    assert.ok(res.overflow <= 1, label)
    assert.equal(res.visibleCloseCount, 1, label)
    assert.ok(res.direct.width >= 40 && res.direct.height >= 40, label)
    assert.ok(res.titleBox.right <= res.direct.left && res.direct.right <= res.add.left + 1, label)
    assert.ok(res.tabBox.left + res.tabBox.width / 2 < res.direct.left, label + ' 标签中心不应落入关闭区')
    assert.ok(res.add.right <= res.back.left + 1 && res.back.right >= cfg.vw - 6, label)
    assert.equal(res.hitClicks, 0, `${label}: 点击 + 和 × 不应触发 hit 遮罩退出右侧栏`)
    assert.equal(res.addClicks, 1, `${label}: 点击 + 应触发新建标签`)
    assert.equal(res.closeClicks, 1, `${label}: × 应触发一次宿主关闭`)
    await ctx.close()
  }
})

test('移动端保留已恢复的桌面标签和状态图标，常驻新建替代总览', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const helperScript = stripScript
  const hostCss = `
    body { margin: 0; font-family: sans-serif; font-size: 16px; }
    .host_panel { position: fixed; inset: 0; display: flex; flex-direction: column; background: #fff; }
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
  `

  for (const skin of ['default', 'paper']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    await page.setContent(`<!doctype html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body class="dsh-tavern-shell-active"${skin === 'paper' ? ' data-dream-skin="paper"' : ''}>
  <div class="host_panel" data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true">
    <div class="host_tabStrip" role="tablist" data-dockkit-strip="pane1">
      <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="pane1">
        <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t0">
          <span class="host_tabTitle" data-dockkit-tab-title="true">
            <span data-sidebar-right-tab="t0" style="display:contents">
              <span aria-hidden="true"><span class="fork-status-tab-icon" data-state="error">!</span></span>
              <span>酒馆状态</span>
            </span>
          </span>
          <button type="button" class="host_tabClose" data-dockkit-tab-close="t0">×</button>
        </div>
        <div class="host_slot"></div>
        <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t1">
          <span class="host_tabTitle" data-dockkit-tab-title="true">
            <span data-sidebar-right-tab="t1" style="display:contents">
              <svg aria-hidden="true" width="14" height="14"></svg>
              <span>世界书库</span>
            </span>
          </span>
          <button type="button" class="host_tabClose" data-dockkit-tab-close="t1">×</button>
        </div>
        <div class="host_slot"></div>
        <div role="tab" aria-selected="true" class="host_tab host_tabActive" data-dockkit-tab="t2">
          <span class="host_tabTitle" data-dockkit-tab-title="true">
            <span aria-hidden="true">✦</span>
            <span>RunningHub</span>
          </span>
          <button type="button" class="host_tabClose" data-dockkit-tab-close="t2">×</button>
        </div>
        <div class="host_slot"></div>
        <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t3">
          <span class="host_tabTitle" data-dockkit-tab-title="true">
            <span aria-hidden="true">⚙</span>
            <span>本局对话设置</span>
          </span>
          <button type="button" class="host_tabClose" data-dockkit-tab-close="t3">×</button>
        </div>
        <div class="host_slot"></div>
        <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t4">
          <span class="host_tabTitle" data-dockkit-tab-title="true">
            <span aria-hidden="true">◆</span>
            <span>预设管理器</span>
          </span>
          <button type="button" class="host_tabClose" data-dockkit-tab-close="t4">×</button>
        </div>
      </div>
      <button type="button" class="host_addTab" data-dockkit-add-tab="pane1">+</button>
      <div class="host_stripFill" data-dockkit-strip-fill="true"></div>
      <div class="host_stripChrome" data-dockkit-strip-chrome="true">
        <button type="button" data-sidebar-right-toggle="true"><svg width="14" height="14"></svg></button>
      </div>
    </div>
  </div>
</body></html>`)
    await page.addStyleTag({ content: hostCss })
    await page.addStyleTag({ content: css })
    await page.addStyleTag({ content: themeCss })
    if (skin === 'paper') await page.addStyleTag({ content: paperCss })
    await page.addScriptTag({ content: `${helperScript}\nwindow.__installTabStrip = installTavernPhoneTabStrip;` })

    const res = await page.evaluate(async () => {
      let addCount = 0
      const closedIds = []
      const stripTabs = document.querySelector('[data-dockkit-strip-tabs]')
      const addBtn = document.querySelector('[data-dockkit-add-tab]')
      addBtn.addEventListener('click', () => { addCount += 1 })
      // 模拟宿主切换与关闭标签行为
      stripTabs.addEventListener('click', event => {
        const closeBtn = event.target.closest('[data-dockkit-tab-close]')
        if (closeBtn) {
          event.stopPropagation()
          const tab = closeBtn.closest('[role="tab"]')
          closedIds.push(tab.getAttribute('data-dockkit-tab'))
          const nextSlot = tab.nextElementSibling
          if (nextSlot && nextSlot.classList.contains('host_slot')) nextSlot.remove()
          tab.remove()
          return
        }
        const tab = event.target.closest('[role="tab"]')
        if (!tab) return
        for (const el of stripTabs.querySelectorAll('[role="tab"]')) {
          el.setAttribute('aria-selected', el === tab ? 'true' : 'false')
          el.classList.toggle('host_tabActive', el === tab)
        }
      })

      const narrow = window.matchMedia('(max-width: 767px)')
      const stop = window.__installTabStrip({ view: window, doc: document, narrow })
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))

      const tabs = Array.from(stripTabs.querySelectorAll('[role=tab]'))
      const activeCs = getComputedStyle(tabs[2])
      const activeFontSize = activeCs.fontSize
      const activeHeight = Math.round(tabs[2].getBoundingClientRect().height)
      const errorIconDisplay = getComputedStyle(tabs[0].querySelector('[data-sidebar-right-tab] > [aria-hidden="true"]')).display
      const decorativeIconDisplay = getComputedStyle(tabs[1].querySelector('[data-sidebar-right-tab] > [aria-hidden="true"]')).display
      const labels = tabs.map(tab => tab.dataset.dshTabLabel)

      const add = document.querySelector('[data-dsh-dock-action]')
      add.click()
      tabs[3].click()
      const picked = tabs[3].getAttribute('aria-selected')
      stop()
      return {
        fontSize: activeFontSize, height: activeHeight, errorIconDisplay, decorativeIconDisplay,
        labels, closedIds, picked, addCount, cleaned: !add.isConnected,
      }
    })
    assert.equal(res.fontSize, '12px')
    assert.equal(res.height, 48)
    assert.notEqual(res.errorIconDisplay, 'none', skin)
    assert.notEqual(res.decorativeIconDisplay, 'none', skin)
    assert.deepEqual(res.labels, ['状态', '书库', 'Runni', '设置', '预设管'])
    assert.deepEqual(res.closedIds, [])
    assert.equal(res.picked, 'true')
    assert.equal(res.addCount, 1)
    assert.equal(res.cleaned, true)
    await ctx.close()
  }
})

test('手机右栏重挂标签条时，开始页可取消，新开第五页才关闭最早一页，最后一页替换为开始', async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(3000)
  await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
    <body class="dsh-tavern-shell-active">
      <div data-sidebar-right-panel="fullscreen" data-sidebar-right-open data-sidebar-right-session="a">
        <div data-dockkit-pane="p" style="position:fixed;inset:auto 0 0"></div>
      </div>`)
  await page.addStyleTag({ content: css + '\n' + themeCss })
  await page.addScriptTag({ content: stripScript + '\nwindow.install = installTavernPhoneTabStrip' })
  await page.evaluate(() => {
    const root = document.querySelector('[data-sidebar-right-panel]')
    const pane = root.firstElementChild
    const tabs = new Map()
    // The host inventories tabs in creation order, independently of strip slots.
    const slots = []
    let active, sequence = 0
    const panel = {
      mounted: { getSnapshot: () => 'a' },
      tabsIn: () => Array.from(tabs.values()),
      actionsFor: () => ({
        placeTab(session, id, paneId, slot) {
          if (session !== 'a' || paneId !== 'p') throw new Error('wrong pane')
          slots.splice(slots.indexOf(id), 1)
          slots.splice(slot, 0, id)
          render()
        },
      }),
      active: () => tabs.get(active),
      focus(id) { active = id; render() },
      close(id) {
        tabs.delete(id)
        slots.splice(slots.indexOf(id), 1)
        if (!tabs.size) root.removeAttribute('data-sidebar-right-open')
        if (active === id) active = Array.from(tabs.keys()).at(-1)
        render()
      },
      openTab(kind, { replaceTab } = {}) {
        const existing = panel.tabsIn().find(t => t.kind === kind)
        if (existing) return panel.focus(existing.id)
        if (replaceTab) tabs.delete(replaceTab)
        const id = 't' + ++sequence
        tabs.set(id, { id, kind, contentId: 'sidebar://' + kind })
        if (replaceTab) slots.splice(slots.indexOf(replaceTab), 1, id)
        else slots.push(id)
        panel.focus(id)
      },
    }
    // DockKit renders the selected tab's own strip, replacing all previous nodes.
    function render() {
      pane.innerHTML = `<div data-dockkit-strip="p" style="display:flex">
        <div data-dockkit-strip-tabs style="display:flex">${slots.map(id => tabs.get(id)).map(({ id, kind }) =>
          `<div role="tab" data-dockkit-tab="${id}" aria-selected="${id === active}">
            <span data-dockkit-tab-title>${kind}</span><button data-dockkit-tab-close>×</button>
          </div>`).join('')}</div>
        <button data-dockkit-add-tab>+</button><button data-sidebar-right-toggle></button>
      </div>`
      pane.querySelector('[data-dockkit-add-tab]').onclick = () => panel.openTab('guide')
      for (const el of pane.querySelectorAll('[role=tab]')) el.onclick = () => panel.focus(el.dataset.dockkitTab)
    }
    for (const title of ['酒馆状态', '世界书库', '预设', '人设管理']) panel.openTab(title)
    panel.focus('t2')
    window.pickPage = kind => panel.openTab(kind, { replaceTab: active })
    window.members = () => slots.map(id => tabs.get(id).kind)
    window.install({ view: window, doc: document, narrow: matchMedia('(max-width: 767px)'), panel })
  })
  const members = () => page.evaluate(() => window.members())
  const initial = await members()
  const add = page.locator('[data-dsh-dock-action=add]')
  const cancel = page.locator('[data-dsh-dock-action=cancel]')
  const close = page.locator('[aria-selected=true] [data-dockkit-tab-close]')
  const undo = page.locator('.dsh-dock-notice button')
  const selected = page.locator('[aria-selected=true] [data-dockkit-tab-title]')
  await add.tap()
  await cancel.waitFor()
  assert.equal(await page.locator('[role=tab]:visible').count(), 4)
  assert.match(await page.locator('.dsh-dock-notice').innerText(), /酒馆状态/)
  await cancel.tap()
  await add.waitFor()
  assert.deepEqual(await members(), initial)
  assert.equal(await selected.innerText(), '世界书库')
  await add.tap()
  await cancel.waitFor()
  await page.evaluate(() => window.pickPage('酒馆状态'))
  await add.waitFor()
  assert.deepEqual(await members(), initial)
  await add.tap()
  await cancel.waitFor()
  await page.evaluate(() => window.pickPage('剧情罗盘'))
  await undo.waitFor()
  assert.deepEqual(await members(), [...initial.slice(1), '剧情罗盘'])
  await undo.tap()
  await page.waitForFunction(() => window.members().includes('酒馆状态'))
  assert.deepEqual(await members(), initial)
  assert.equal(await selected.innerText(), '酒馆状态')
  // Undo of a manual close must put a middle tab back in its slot, too.
  await page.locator('[role=tab]').nth(1).tap()
  await close.tap()
  await undo.waitFor()
  assert.deepEqual(await members(), ['酒馆状态', '预设', '人设管理'])
  await undo.tap()
  await add.waitFor()
  assert.deepEqual(await members(), initial)
  assert.equal(await selected.innerText(), '世界书库')
  // The oldest reopened tab has a fresh id but is still the next to go.
  await add.tap()
  await cancel.waitFor()
  assert.match(await page.locator('.dsh-dock-notice').innerText(), /酒馆状态/)
  await page.evaluate(() => window.pickPage('剧情罗盘'))
  await undo.waitFor()
  assert.deepEqual(await members(), [...initial.slice(1), '剧情罗盘'])
  await undo.tap()
  await add.waitFor()
  assert.deepEqual(await members(), initial)
  assert.equal(await selected.innerText(), '世界书库')
  for (let left = 3; left >= 0; left--) {
    await close.tap()
    await page.waitForFunction(n => window.members().filter(t => t !== 'guide').length === n, left)
  }
  await page.locator('[data-sidebar-right-open] [data-dsh-dock-action=search]').waitFor()
  assert.deepEqual(await members(), ['guide'])
  await undo.tap()
  await add.waitFor()
  assert.equal((await members()).length, 1)
  assert.notEqual((await members())[0], 'guide')
})
