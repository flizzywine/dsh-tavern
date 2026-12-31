import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

const portalSource = await readFile(new URL('../tavern-plugin/src/client/ui/header-menu-portal.js', import.meta.url), 'utf8')
const source = await readFile(new URL('../tavern-plugin/src/client/features/conversation-header.js', import.meta.url), 'utf8')
const phonePlaySource = await readFile(new URL('../tavern-plugin/src/client/phone-play.js', import.meta.url), 'utf8')
const sidebarStartSource = await readFile(new URL('../tavern-plugin/src/client/modules/sidebar-start.js', import.meta.url), 'utf8')
test('header owns popup dismissal, saves configured display and releases listeners on unmount', async t => {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })
  const saved = [], removed = []
  const remove = dom.window.document.removeEventListener.bind(dom.window.document)
  dom.window.document.removeEventListener = (name, ...args) => { removed.push(name); return remove(name, ...args) }
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document,
    useTavernHeaderCatalog: () => [], useTavernHeaderItems: () => ({ display: 'icon-text', items: ['dsh-tavern:status', 'header:export'] }),
    useTavernMobileHeader: () => true, TAVERN_HEADER_MOBILE_LIMIT: 3,
    tavernHeaderMobileFold: () => [], tavernHeaderMobileCapacity: () => 3,
    displayPreferences: { save: async value => saved.push(value) }, tavernErrorHub: { report: assert.fail },
  })
  vm.runInContext(portalSource, context)
  vm.runInContext(source, context)
  const { HeaderItems } = context.createTavernHeaderFeature({ StatusAction: () => React.createElement('button', null, '状态'), ExportAction: () => null })
  const root = createRoot(dom.window.document.querySelector('main'))
  await act(async () => root.render(React.createElement(HeaderItems, { sessionId: 'a', sessions: { subagentAddress() {} }, ctx: {} })))
  const item = dom.window.document.querySelector('[data-header-item]')
  await act(async () => item.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 30, clientY: 30 })))
  assert.ok(dom.window.document.querySelector('[role=menu]'))
  const removeButton = [...dom.window.document.querySelectorAll('[role=menuitem]')].find(node => node.textContent === '移除')
  await act(async () => removeButton.click())
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{ headerItems: { display: 'icon-text', items: ['header:export'] } }])
  await act(async () => item.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true })))
  await act(async () => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(dom.window.document.querySelector('[role=menu]'), null)
  await act(async () => root.unmount())
  assert.ok(removed.includes('pointerdown'))
  assert.ok(removed.includes('keydown'))
})

test('header more dropdown and context menu portal to document.body outside header container', async t => {
  const dom = new JSDOM('<main id="header-slot"></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })
  const context = vm.createContext({
    React, ReactDOM, window: dom.window, document: dom.window.document,
    useTavernHeaderCatalog: () => [{ id: 'dsh-tavern:worldbooks', label: '世界书' }],
    useTavernHeaderItems: () => ({ display: 'icon-text', items: ['dsh-tavern:status', 'dsh-tavern:worldbooks', 'header:export'] }),
    useTavernMobileHeader: () => true, TAVERN_HEADER_MOBILE_LIMIT: 1,
    tavernHeaderMobileFold: () => ['dsh-tavern:worldbooks'], tavernHeaderMobileCapacity: () => 1,
    tavernStartIcon: () => null,
    displayPreferences: { save: async () => {} }, tavernErrorHub: { report: assert.fail },
  })
  vm.runInContext(portalSource, context)
  vm.runInContext(source, context)
  const { HeaderItems } = context.createTavernHeaderFeature({ StatusAction: () => React.createElement('button', null, '状态'), ExportAction: () => null })
  const slot = dom.window.document.querySelector('#header-slot')
  const root = createRoot(slot)
  await act(async () => root.render(React.createElement(HeaderItems, { sessionId: 'a', sessions: { subagentAddress() {} }, ctx: {} })))

  // Click folded "more" trigger -> menu must be portaled to document.body (outside #header-slot)
  const moreBtn = slot.querySelector('[data-tavern-header-trigger="more"]')
  assert.ok(moreBtn)
  moreBtn.getBoundingClientRect = () => ({ left: 820, right: 856, top: 8, bottom: 40, width: 36, height: 32 })
  await act(async () => moreBtn.click())
  const moreMenu = dom.window.document.body.querySelector('.dsh-tavern-header-popup[role="menu"]')
  assert.ok(moreMenu, 'more menu should render in document.body')
  assert.equal(moreMenu.parentElement, dom.window.document.body, 'more menu must portal to document.body')
  assert.equal(slot.querySelector('.dsh-tavern-header-popup'), null, 'more menu must not render inside header slot')
  assert.equal(moreMenu.style.position, 'fixed')

  // Right-click item -> context menu must also portal to document.body
  const item = slot.querySelector('[data-header-item]')
  await act(async () => item.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 50 })))
  const ctxMenu = dom.window.document.body.querySelector('.dsh-tavern-header-context[role="menu"]')
  assert.ok(ctxMenu, 'context menu should render in document.body')
  assert.equal(ctxMenu.parentElement, dom.window.document.body, 'context menu must portal to document.body')
  assert.equal(slot.querySelector('.dsh-tavern-header-context'), null)

  await act(async () => root.unmount())
})

test('mobile header merges folded shortcuts and settings into single ⋯ export menu without rendering ⋮', async t => {
  const dom = new JSDOM('<main id="header-slot"></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const openedPages = []
  let capturedExportProps = null
  function MockExportAction(props) {
    capturedExportProps = props
    return React.createElement('button', { type: 'button', 'data-fork-more': '' }, '⋯')
  }
  MockExportAction.supportsMobileHeaderMerge = true

  const capacityCalls = []
  const context = vm.createContext({
    React, ReactDOM, require: name => (name === 'react-dom' ? ReactDOM : null),
    window: dom.window, document: dom.window.document,
    useTavernHeaderCatalog: () => [
      { id: 'dsh-tavern:conversation-settings', label: '本局设置' },
      { id: 'dsh-tavern:worldbooks', label: '世界书' },
      { id: 'dsh-tavern:presets', label: '预设' },
      { id: 'tavern-plugin:runninghub', label: 'RunningHub' },
    ],
    useTavernHeaderItems: () => ({
      display: 'icon-text',
      items: ['header:export', 'dsh-tavern:conversation-settings', 'dsh-tavern:worldbooks', 'dsh-tavern:status', 'dsh-tavern:presets', 'tavern-plugin:runninghub'],
    }),
    useTavernMobileHeader: () => true, TAVERN_HEADER_MOBILE_LIMIT: 3,
    tavernHeaderMobileFold: () => ['dsh-tavern:status', 'dsh-tavern:presets', 'tavern-plugin:runninghub'],
    tavernHeaderMobileCapacity: (count, width, options) => { capacityCalls.push(options); return 3 },
    tavernStartIcon: () => null,
    HeaderItemsSettings: () => React.createElement('div', { 'data-mock-settings': '1' }, 'settings'),
    displayPreferences: { save: async () => {} }, tavernErrorHub: { report: assert.fail },
  })
  vm.runInContext(portalSource, context)
  vm.runInContext(source, context)
  const { HeaderItems } = context.createTavernHeaderFeature({
    StatusAction: () => React.createElement('button', null, '状态'),
    ExportAction: MockExportAction,
    openPage: (_ctx, id) => openedPages.push(id),
    openWorldbooks: () => {},
  })

  const slot = dom.window.document.querySelector('#header-slot')
  const root = createRoot(slot)
  await act(async () => root.render(React.createElement(HeaderItems, { sessionId: 's1', sessions: { subagentAddress() {} }, ctx: {} })))
  await act(async () => { await new Promise(resolve => dom.window.requestAnimationFrame(resolve)) })

  // 不得出现第二个“更多”按钮 ⋮
  assert.equal(slot.querySelector('[data-tavern-header-trigger="more"]'), null)
  const itemsWrap = slot.querySelector('.dsh-tavern-header-items')
  assert.equal(itemsWrap.getAttribute('data-tavern-header-merged'), 'export')
  // 合并模式下 ⋯ 排在自定义快捷入口最右侧
  const itemIds = [...slot.querySelectorAll('[data-header-item]')].map(node => node.getAttribute('data-header-item'))
  assert.equal(itemIds[itemIds.length - 1], 'header:export')
  // 槽位预算不再为独立 ⋮ 预留格位
  assert.ok(capacityCalls.some(opts => opts && opts.reserveMore === false))
  // 折叠入口和顶栏设置回调正确传递给 ExportAction
  assert.deepEqual(capturedExportProps.mergedShortcuts.map(entry => entry.id), ['dsh-tavern:status', 'dsh-tavern:presets', 'tavern-plugin:runninghub'])
  assert.deepEqual(capturedExportProps.visibleHeaderIds, ['header:export', 'dsh-tavern:conversation-settings', 'dsh-tavern:worldbooks'])
  assert.equal(typeof capturedExportProps.onActivateShortcut, 'function')
  assert.equal(typeof capturedExportProps.onOpenHeaderSettings, 'function')

  // 从合并菜单触发快捷入口与顶栏设置弹窗
  await act(async () => { capturedExportProps.onActivateShortcut('dsh-tavern:presets') })
  assert.deepEqual(openedPages, ['dsh-tavern:presets'])
  await act(async () => { capturedExportProps.onOpenHeaderSettings() })
  assert.ok(dom.window.document.body.querySelector('[role="dialog"]'))

  await act(async () => root.unmount())
})

test('mobile header falls back to ⋮ when header:export is removed from header items', async t => {
  const dom = new JSDOM('<main id="header-slot"></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  function MockExportAction() { return React.createElement('button', null, '⋯') }
  MockExportAction.supportsMobileHeaderMerge = true

  const context = vm.createContext({
    React, ReactDOM, window: dom.window, document: dom.window.document,
    useTavernHeaderCatalog: () => [
      { id: 'dsh-tavern:conversation-settings', label: '本局设置' },
      { id: 'dsh-tavern:worldbooks', label: '世界书' },
      { id: 'dsh-tavern:presets', label: '预设' },
    ],
    useTavernHeaderItems: () => ({
      display: 'icon-text',
      items: ['dsh-tavern:conversation-settings', 'dsh-tavern:worldbooks', 'dsh-tavern:presets'],
    }),
    useTavernMobileHeader: () => true, TAVERN_HEADER_MOBILE_LIMIT: 2,
    tavernHeaderMobileFold: () => ['dsh-tavern:presets'],
    tavernHeaderMobileCapacity: () => 2,
    tavernStartIcon: () => null,
    displayPreferences: { save: async () => {} }, tavernErrorHub: { report: assert.fail },
  })
  vm.runInContext(portalSource, context)
  vm.runInContext(source, context)
  const { HeaderItems } = context.createTavernHeaderFeature({
    StatusAction: () => React.createElement('button', null, '状态'),
    ExportAction: MockExportAction,
    openPage: () => {}, openWorldbooks: () => {},
  })

  const slot = dom.window.document.querySelector('#header-slot')
  const root = createRoot(slot)
  await act(async () => root.render(React.createElement(HeaderItems, { sessionId: 's1', sessions: { subagentAddress() {} }, ctx: {} })))

  assert.ok(slot.querySelector('[data-tavern-header-trigger="more"]'), '移除 header:export 后应回退显示 ⋮')
  await act(async () => root.unmount())
})

test('PhonePlayMoreItems dynamically deduplicates visible top-bar controls and merges folded shortcuts', async t => {
  const dom = new JSDOM(`
    <header id="hdr">
      <div data-slot="conversation.session.header.actions">
        <button type="button" class="dsh-tavern-play-fullscreen" id="btn-fs">[ ]</button>
      </div>
      <div data-slot="conversation.session.header.utilities">
        <div data-slot-item="dsh-fork-plugin-header-tools" style="display:none">
          <button type="button">场景地图</button>
        </div>
        <button type="button" class="fork-gal-toggle" id="btn-gal">舞台</button>
        <button type="button" class="fork-bgm-chip" id="btn-bgm">BGM</button>
        <div id="export-root"></div>
      </div>
      <div data-conversation-header-corner="" id="corner">
        <button type="button" id="btn-corner">[|]</button>
      </div>
    </header>`, { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const context = vm.createContext({
    React, window: dom.window, document: dom.window.document,
    TAVERN_PHONE_PANEL_QUERY: '(max-width: 767px)',
    isPlayMode: () => true, useTavernSessionMode: () => 'story',
    displayPreferences: { subscribe: () => () => {}, snapshot: () => ({ debugViewEnabled: false }) },
    useLiveTavernView: () => ({ view: { stage: { stage: true } } }),
    tavernStageBoundary: (_label, node) => node,
    GalStageToggle: () => React.createElement('button', { type: 'button', 'data-mock-gal': '1' }, '舞台'),
    CardStageToggle: () => null,
    BgmChat: () => React.createElement('button', { type: 'button', 'data-mock-bgm': '1' }, 'BGM'),
    TavernPluginHeaderTools: () => React.createElement('button', { type: 'button', 'data-mock-plugin-tool': '1' }, '场景地图'),
    tavernStartIcon: () => null,
  })
  vm.runInContext(phonePlaySource, context)

  const exportRoot = dom.window.document.getElementById('export-root')
  const inspected = context.phoneModInspectHeader(exportRoot)
  assert.deepEqual({ ...inspected }, {
    status: true,
    fullscreen: true,
    galStage: true,
    cardStage: false,
    bgm: true,
    pluginTools: false,
  })

  const activated = []
  let settingsOpened = 0
  const root = createRoot(exportRoot)
  await act(async () => root.render(React.createElement(context.PhonePlayMoreItems, {
    open: true,
    sessionId: 's1',
    headerVisible: inspected,
    visibleHeaderIds: ['header:export', 'dsh-tavern:conversation-settings', 'dsh-tavern:worldbooks'],
    mergedShortcuts: [
      { id: 'dsh-tavern:status', label: '酒馆状态' },
      { id: 'dsh-tavern:worldbooks', label: '世界书' },
      { id: 'dsh-tavern:presets', label: '预设' },
      { id: 'dsh-tavern:presets', label: '预设' },
      { id: 'tavern-plugin:runninghub', label: 'RunningHub' },
    ],
    exportItems: [React.createElement('button', { key: 'save', type: 'button' }, '存档')],
    openStatus: () => {},
    onActivateShortcut: id => activated.push(id),
    onOpenHeaderSettings: () => { settingsOpened += 1 },
  })))

  // 顶栏已可见的 [|]、[ ]、舞台、BGM 不得在 ⋯ 里重复出现
  assert.equal(exportRoot.querySelector('[data-fork-phone-item="status"]'), null)
  assert.equal(exportRoot.querySelector('[data-fork-phone-item="fullscreen"]'), null)
  assert.equal(exportRoot.querySelector('[data-mock-gal]'), null)
  assert.equal(exportRoot.querySelector('[data-mock-bgm]'), null)
  // 顶栏隐藏的插件工具（场景地图）保留在 ⋯ 里
  assert.ok(exportRoot.querySelector('[data-mock-plugin-tool]'))
  assert.ok(exportRoot.querySelector('[data-fork-phone-item="export"]'))
  // 折叠快捷入口按 id 去重，且不含已可见的世界书和被 [|] 覆盖的酒馆状态
  const shortcutIds = [...exportRoot.querySelectorAll('[data-fork-phone-shortcut]')].map(node => node.getAttribute('data-fork-phone-shortcut'))
  assert.deepEqual(shortcutIds, ['dsh-tavern:presets', 'tavern-plugin:runninghub'])
  // 点击快捷入口与顶栏设置
  await act(async () => { exportRoot.querySelector('[data-fork-phone-shortcut="dsh-tavern:presets"]').click() })
  assert.deepEqual(activated, ['dsh-tavern:presets'])
  await act(async () => { exportRoot.querySelector('[data-fork-phone-item="header-settings"]').click() })
  assert.equal(settingsOpened, 1)

  // 当顶栏 [|] 和 [ ] 都被隐藏时，⋯ 自动补回唯一一个酒馆状态与全屏（即使酒馆状态也在折叠列表里也不重复）
  dom.window.document.getElementById('corner').style.display = 'none'
  dom.window.document.getElementById('btn-fs').style.display = 'none'
  const hiddenInspected = context.phoneModInspectHeader(exportRoot)
  assert.equal(hiddenInspected.status, false)
  assert.equal(hiddenInspected.fullscreen, false)

  await act(async () => root.render(React.createElement(context.PhonePlayMoreItems, {
    open: true,
    sessionId: 's1',
    headerVisible: hiddenInspected,
    visibleHeaderIds: ['header:export'],
    mergedShortcuts: [
      { id: 'dsh-tavern:status', label: '酒馆状态' },
      { id: 'dsh-tavern:presets', label: '预设' },
    ],
    exportItems: [React.createElement('button', { key: 'save', type: 'button' }, '存档')],
    openStatus: () => {},
    onActivateShortcut: () => {},
    onOpenHeaderSettings: () => {},
  })))

  const statusButtons = [...exportRoot.querySelectorAll('button')].filter(node => node.textContent.includes('酒馆状态'))
  assert.equal(statusButtons.length, 1, '顶栏无 [|] 时 ⋯ 中酒馆状态只能出现一次')
  assert.ok(exportRoot.querySelector('[data-fork-phone-item="fullscreen"]'), '顶栏无全屏按钮时 ⋯ 中应补回全屏')

  await act(async () => root.unmount())
})

test('tavernHeaderMobileCapacity reclaims ⋮ slot when merged into ⋯ (reserveMore: false)', () => {
  const start = sidebarStartSource.indexOf('function tavernHeaderMobileCapacity(')
  assert.notEqual(start, -1)
  let depth = 0
  let end = -1
  for (let i = sidebarStartSource.indexOf('{', start); i < sidebarStartSource.length; i += 1) {
    if (sidebarStartSource[i] === '{') depth += 1
    else if (sidebarStartSource[i] === '}') {
      depth -= 1
      if (depth === 0) { end = i + 1; break }
    }
  }
  assert.notEqual(end, -1)
  const capacity = vm.runInNewContext('(' + sidebarStartSource.slice(start, end) + ')', {
    TAVERN_HEADER_MOBILE_SLOT: 42,
    TAVERN_HEADER_MOBILE_LIMIT: 3,
  })
  // 可用宽 100px => 2 格：独立 ⋮ 模式留 1 格给 ⋮，只保留 1 个快捷入口
  assert.equal(capacity(5, 100, { limit: 3 }), 1)
  // 合并进 ⋯（reserveMore: false）=> 不再出现 ⋮，2 格全部给快捷入口（含 ⋯）
  assert.equal(capacity(5, 100, { limit: 3, reserveMore: false }), 2)
  // 极窄 60px => 1 格：仅留 ⋯ 本身
  assert.equal(capacity(5, 60, { limit: 3, reserveMore: false }), 1)
  // 宽屏 200px => 4 格，受上限 3 约束
  assert.equal(capacity(5, 200, { limit: 3, reserveMore: false }), 3)
})

// Exercise the registered utility slots together: rendering only HeaderItems would
// miss the old fixed stage button and duplicate controls in the host corner.
test('桌面顶栏：舞台和打开右侧栏独立选用，原入口不重复', async t => {
  const { chromium } = await import('playwright')
  const { browserReactScript } = await import('./fixtures/browser-react.mjs')
  const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')
  const settings = await read('src/client/features/settings.js')
  const controls = await read('src/client/features/play-controls.js')
  const player = await read('src/client/bgm-player.js')
  const browser = await chromium.launch({ headless: true, channel: process.env.TAVERN_BROWSER_CHANNEL })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<body class="dsh-tavern-shell-active"><main></main></body>')
  await page.addStyleTag({ content: await read('lib/client-assets/tavern.css') })
  await page.addStyleTag({ content: await read('lib/client-assets/theme.css') })
  await page.addScriptTag({ content: `(() => {
    ${await browserReactScript()}
    const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement
    const noop = () => {}, empty = () => ({}), listeners = new Set()
    const DSH_PHONE_MEDIA_QUERY = '(max-width: 767px)'
    ${(await read('src/client/tab-icons.js')).split('function registerTab(')[0]}
    ${sidebarStartSource.slice(0, sidebarStartSource.indexOf('function TavernStartCards('))}
    ${portalSource}
    ${source}
    ${settings.slice(settings.indexOf('function HeaderItemsSettings('), settings.indexOf('function useCandidatePreferences('))}
    ${await read('packages/dsh-tavern-stage/src/client/views.cjs')}
    let prefs = { headerItems: { display: 'icon-text', items: ['header:export'] }, viewTabs: { items: ['chat'] } }
    let music = { sessionId: 'sample', available: false, enabled: true }, generation = 0
    const bgmListeners = new Set()
    const bgmPlayer = { get: () => music, subscribe(fn) { bgmListeners.add(fn); return () => bgmListeners.delete(fn) } }
    ${player.slice(player.indexOf('function useBgm()'), player.indexOf('// the track label with the BGM chip'))}
    window.setMusic = (name, available = true) => {
      music = { ...music, available, current: name ? { name } : null }
      ReactDOM.flushSync(() => bgmListeners.forEach(fn => fn()))
    }
    window.reopen = (name, available = true) => {
      music = { ...music, available, current: name ? { name } : null }
      generation++
      window.show(available)
    }
    const displayPreferences = {
      snapshot: () => prefs, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      async save(patch) { prefs = { ...prefs, ...patch }; listeners.forEach(fn => fn()) }
    }
    window.savedHeader = () => prefs.headerItems
    window.setHeader = next => displayPreferences.save({ headerItems: next })
    window.attachWorldbooks = () => tavernHeaderCatalog.attach({ guide: () => [{ kind: 'dsh-tavern:worldbooks', title: () => '世界书' }], subscribe: () => noop })
    const trace = window.trace = [], sessionId = 'sample'
    const store = value => ({ subscribe: () => noop, get: () => value })
    const Icon = () => h('svg', { width: 16, height: 16 })
    const { Toggle: GalStageToggle } = createStageViews({ React, ReactDOM, window, document, Icon,
      navigation: { galActive: store(null), galStageAvailable: store(true), galEnter: id => trace.push('stage:' + id) },
      useBubbles: () => ({ cardPath: 'sample', config: { stage: { enabled: window.available } } }) })
    const tavernStageBoundary = (_, child) => child, tavernViewTabItems = tabs => tabs.items, TavernViewTabsSettings = () => null
    const phoneModIcon = noop, TavernImmersiveAction = noop, tavernNativeReader = { subscribe: () => noop, available: () => false, theater: () => false }
    const usePhoneWidth = () => false, usePhonePlay = usePhoneWidth, tavernBottomPanel = { tabs: usePhoneWidth }
    const tavernUiExtensions = { startGroups: () => [], attachCandidateRunner: noop }, tavernPanelRegistry = { onPin: noop }
    const createTurnHistoryProjection = empty, createConversationSettingsModule = empty, createPlayInteractionPanels = empty
    const createPlayInteractionFlow = () => ({ candidates: {}, guide: {}, regeneration: {} })
    const createBackgroundSuppressionPoller = noop, createTavernFrameSlashExecutor = noop, installTavernAssetLaunchers = noop
    const useTavernSessionMode = () => 'play', isPlayMode = () => true, registerTab = noop, rpc = noop, liveTavernView = {}
    const coordinationView = noop, tavernCoordination = {}, useLiveTavernView = noop, notifyTavernDataChanged = noop
    const openSidebarTab = noop, packUi = {}, backgroundModelLabel = noop, compactionRuns = {}, useCompactionState = noop
    const compactionProgressTitle = noop, TurnReceiptButton = noop, LatestReplyActions = noop, TurnMenu = noop
    ${controls.slice(0, controls.indexOf('const assistantRendererFeature ='))}
    const utilities = new Map(), slots = {
      inject: (name, run) => name === 'conversation.session.header.utilities' && run(),
      register: ({ id }, component) => utilities.set(id, component)
    }
    const ctx = { sessions: { subagentAddress: noop }, get: noop, effect: run => run(), slots }
    playControlsFeature.register({ ctx, slots })
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const render = window.show = (available = true, collapsed = true) => {
      window.available = available
      ReactDOM.flushSync(() => root.render(h(React.Fragment, { key: generation },
        h('header', null, h('div', { className: 'host_titleRow' },
          h('div', { className: 'host_headerUtilities' }, h('div', { 'data-slot': 'conversation.session.header.utilities' },
            ['dsh-tavern-header-items', 'dsh-fork-bgm-player', 'dsh-fork-gal-stage-toggle'].map(id => utilities.has(id) &&
              h('div', { key: id, 'data-slot-item': id }, h(utilities.get(id), { sessionId }))))),
          h('div', { 'data-conversation-header-corner': '' }, collapsed && h('button', {
            'data-sidebar-right-expand': true, onClick: () => trace.push('side:' + sessionId)
          }, '打开右侧栏')))),
        h(HeaderItemsSettings, { collapsible: false }))))
    }
    render()
  })()` })
  assert.deepEqual(errors, [])
  const header = page.locator('header'), custom = header.locator('.dsh-tavern-header-items')
  const visible = scope => scope.locator('button:visible')
  const chip = label => page.locator('.dsh-tavern-header-chip').filter({ hasText: label })
  const stage = chip('进入舞台'), side = chip('打开右侧栏')
  const expectButtons = async (hasStage, hasSide, fixedSide) => {
    const count = 1 + Number(hasStage) + Number(hasSide)
    assert.equal(await custom.locator('.dsh-tavern-export-action:visible').count(), 1)
    assert.equal(await visible(custom).count(), count, '自定义区只显示 ⋯ 和已选且可用的入口')
    assert.equal(await header.locator('[data-conversation-header-corner] button:visible').count(), Number(fixedSide))
    assert.equal(await visible(header).count(), count + Number(fixedSide), '固定区与自定义区合计没有多余入口')
  }
  await t.test('默认仅 ⋯ 与原右栏键，不显示舞台', async () => {
    await expectButtons(false, false, true)
    await header.locator('[data-sidebar-right-expand]').click()
    assert.deepEqual(await page.evaluate(() => trace.splice(0)), ['side:sample'])
  })
  assert.deepEqual(await Promise.all([stage.count(), side.count()]), [1, 1], '进入舞台、打开右侧栏应各有一个可选项')
  for (const option of [stage, side]) assert.equal(await option.getAttribute('aria-pressed'), 'false')
  await page.getByRole('radio', { name: /只显示图标/ }).click()
  const press = async (index, action) => {
    await visible(custom).nth(index).click()
    assert.deepEqual(await page.evaluate(() => trace.splice(0)), [action + ':sample'])
  }
  await stage.click()
  await expectButtons(true, false, true)
  await press(1, 'stage')
  await side.click()
  await expectButtons(true, true, false)
  assert.deepEqual(await visible(custom).allInnerTexts(), ['⋯', '', ''], '纯图标不显示按钮文字')
  for (const option of [stage, side]) assert.equal(await option.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await page.evaluate(() => trace), [], '勾选不自动打开')
  await press(1, 'stage')
  await press(2, 'side')
  await page.evaluate(() => window.show(false, true))
  await expectButtons(false, true, false)
  await press(1, 'side')
  await page.evaluate(() => window.show(true, false))
  await expectButtons(true, false, false)
  await page.evaluate(() => window.show())
  await stage.click()
  await expectButtons(false, true, false)
  await press(1, 'side')
  await side.click()
  await expectButtons(false, false, true)
  await t.test('旧配置默认显示 BGM，取消后重开仍隐藏，重新勾选显示当前曲名', async () => {
    const option = chip('BGM'), music = header.locator('.fork-bgm-chip')
    await page.evaluate(() => reopen('第一首'))
    assert.deepEqual(await music.allInnerTexts(), ['第一首'])
    assert.equal(await option.count(), 1, '顶栏设置应有一个 BGM 选项')
    assert.equal(await option.getAttribute('aria-pressed'), 'true')
    await option.click()
    await expectButtons(false, false, true)
    await page.evaluate(() => reopen('第二首'))
    assert.equal(await option.getAttribute('aria-pressed'), 'false')
    await expectButtons(false, false, true)
    await option.press('Space')
    assert.deepEqual(await music.allInnerTexts(), ['第二首'])
    await page.evaluate(() => reopen(null))
    assert.equal(await music.getAttribute('aria-label'), 'BGM')
    await page.evaluate(() => reopen(null, false))
    await expectButtons(false, false, true)
  })
  await t.test('已选 BGM 属于顶栏工具', async () => {
    const row = page.locator('.dsh-tavern-header-list-row').filter({ hasText: 'BGM' })
    assert.equal(await row.locator('small').innerText(), '顶栏工具')
  })
  const menu = direction => page.getByRole('menuitem', { name: direction })
  const context = id => custom.locator(`[data-header-item="header:${id}"]`).click({ button: 'right' })
  await t.test('右栏展开时一次右移跨过隐藏入口，保留其位置', async () => {
    await page.evaluate(() => reopen('第一首'))
    await side.click()
    await stage.click()
    await page.evaluate(() => show(true, false))
    await context('bgm')
    await menu('右移').click()
    assert.deepEqual((await page.evaluate(() => savedHeader())).items,
      ['header:export', 'header:stage', 'header:sidebar', 'header:bgm'])
  })
  for (const enabled of [true, false]) {
    await t.test(`曲名${enabled ? '开启' : '关闭'}时恢复默认，重开后仍显示当前曲名`, async () => {
      if (await chip('BGM').getAttribute('aria-pressed') !== String(enabled)) await chip('BGM').click()
      await page.getByRole('button', { name: '恢复默认', exact: true }).click()
      await page.evaluate(() => reopen('第二首'))
      assert.deepEqual(await header.locator('.fork-bgm-chip').allInnerTexts(), ['第二首'])
      assert.deepEqual(await custom.locator('[data-header-item]').evaluateAll(nodes => nodes.map(n => n.dataset.headerItem)), ['header:export', 'header:bgm'])
    })
  }
  await t.test('桌面无 BGM 时右键导出禁用右移', async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => setHeader({ display: 'icon-text', items: ['header:export', 'header:bgm'] }))
    await page.evaluate(() => reopen(null, false))
    assert.equal(await custom.locator('[data-header-item="header:bgm"]').evaluate(node => node.childElementCount), 0)
    await context('export')
    assert.equal(await menu('左移').isDisabled(), true)
    assert.equal(await menu('右移').isDisabled(), true)
    await page.keyboard.press('Escape')
  })
  await t.test('桌面左右移跨过空舞台与空 BGM 槽位，保留其配置顺序', async () => {
    await page.evaluate(() => setHeader({ display: 'icon-text', items: ['header:export', 'header:stage', 'header:bgm', 'header:sidebar'] }))
    await page.evaluate(() => { reopen(null, false); show(false, true) })
    await context('export')
    assert.equal(await menu('左移').isDisabled(), true)
    assert.equal(await menu('右移').isDisabled(), false)
    await menu('右移').click()
    assert.deepEqual((await page.evaluate(() => savedHeader())).items,
      ['header:sidebar', 'header:stage', 'header:bgm', 'header:export'])
    await context('export')
    assert.equal(await menu('右移').isDisabled(), true)
    assert.equal(await menu('左移').isDisabled(), false)
    await menu('左移').click()
    assert.deepEqual((await page.evaluate(() => savedHeader())).items,
      ['header:export', 'header:stage', 'header:bgm', 'header:sidebar'])
  })
  await t.test('桌面窄宽下空舞台与空 BGM 槽位不额外扣除间距导致提前折叠', async () => {
    await page.evaluate(() => { window._detachWorldbooks = attachWorldbooks() })
    try {
      await page.evaluate(() => setHeader({ display: 'icon-text', items: ['header:export', 'header:stage', 'header:bgm', 'dsh-tavern:worldbooks'] }))
      await page.evaluate(() => { reopen(null, false); show(false, false) })
      await page.evaluate(() => {
        const row = document.querySelector('.host_titleRow')
        row.style.display = 'flex'
        row.style.width = ''
      })
      await page.waitForFunction(() => {
        const wb = document.querySelector('[data-header-item="dsh-tavern:worldbooks"]')
        return Boolean(wb && wb.offsetWidth > 0 && !wb.classList.contains('is-folded'))
      })
      const fitWidth = await page.evaluate(() => {
        const row = document.querySelector('.host_titleRow')
        const items = document.querySelector('.dsh-tavern-header-items')
        const exp = items.querySelector('[data-header-item="header:export"]')
        const wb = items.querySelector('[data-header-item="dsh-tavern:worldbooks"]')
        const gap = parseFloat(window.getComputedStyle(items).columnGap || window.getComputedStyle(items).gap) || 0
        const needed = exp.offsetWidth + wb.offsetWidth + gap
        row.style.width = needed + 'px'
        return { needed, gap, expWidth: exp.offsetWidth, wbWidth: wb.offsetWidth }
      })
      assert.ok(fitWidth.gap > 0 && fitWidth.wbWidth > 0, '预期顶栏条目宽度与间距非零以验证空槽位不扣 gap')
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await custom.locator('[data-header-item="dsh-tavern:worldbooks"]').evaluate(node => node.classList.contains('is-folded')), false)
      assert.equal(await custom.locator('.dsh-tavern-header-more-button').count(), 0)
      // 动态出现 BGM 按钮后，不重挂载顶栏、无需 items 变化即可原位重算并触发折叠；清空后自动展开
      await page.evaluate(() => setMusic('第一首', true))
      await page.waitForFunction(() => document.querySelector('[data-header-item="dsh-tavern:worldbooks"]')?.classList.contains('is-folded') === true)
      await page.evaluate(() => setMusic(null, false))
      await page.waitForFunction(() => document.querySelector('[data-header-item="dsh-tavern:worldbooks"]')?.classList.contains('is-folded') === false)
    } finally {
      await page.evaluate(() => {
        window._detachWorldbooks?.()
        window._detachWorldbooks = null
        const row = document.querySelector('.host_titleRow')
        if (row) { row.style.width = ''; row.style.display = '' }
      })
      await page.evaluate(() => setHeader({ display: 'icon-text', items: ['header:export', 'header:bgm'] }))
    }
  })
  await t.test('手机仅有导出时不能与隐藏的曲名交换', async () => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.evaluate(() => reopen('第二首'))
    if (await chip('BGM').getAttribute('aria-pressed') === 'false') await chip('BGM').click()
    assert.equal(await custom.locator('[data-header-item]').count(), 1)
    await context('export')
    assert.equal(await menu('右移').isDisabled(), true)
  })
  assert.deepEqual(await page.evaluate(() => trace), [])
  assert.deepEqual(errors, [])
})
