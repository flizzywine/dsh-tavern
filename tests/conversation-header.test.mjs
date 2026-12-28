import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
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
const startCatalogSource = await readFile(new URL('../tavern-plugin/src/client/modules/start-catalog.js', import.meta.url), 'utf8')
test('header owns popup dismissal, saves configured display and releases listeners on unmount', async t => {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, getComputedStyle: globalThis.getComputedStyle, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, getComputedStyle: previous.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })
  const saved = [], removed = []
  const remove = dom.window.document.removeEventListener.bind(dom.window.document)
  dom.window.document.removeEventListener = (name, ...args) => { removed.push(name); return remove(name, ...args) }
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document,
    useTavernHeaderCatalog: () => [], useTavernHeaderItems: () => ({ display: 'icon-text', items: ['dsh-tavern:status', 'header:export'] }),
    useTavernMobileHeader: () => true, TAVERN_HEADER_MOBILE_LIMIT: 3,
    tavernHeaderMobileFold: () => [], tavernHeaderMobileCapacity: () => 3,
    displayPreferences: { save: async value => saved.push(value) }, tavernErrorHub: { report: assert.fail },
  })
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
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, getComputedStyle: globalThis.getComputedStyle, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, getComputedStyle: previous.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })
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
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, getComputedStyle: globalThis.getComputedStyle, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, getComputedStyle: previous.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const openedPages = []
  let capturedExportProps = null
  function MockExportAction(props) {
    capturedExportProps = props
    return React.createElement('button', { type: 'button', 'data-fork-more': '' }, '⋯')
  }
  MockExportAction.supportsMobileHeaderMerge = true

  const capacityCalls = []
  const context = vm.createContext({
    React, ReactDOM, tavernModernUi: loadWorkbenchUi(), require: name => (name === 'react-dom' ? ReactDOM : null),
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
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, getComputedStyle: globalThis.getComputedStyle, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, getComputedStyle: previous.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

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
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, getComputedStyle: globalThis.getComputedStyle, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, getComputedStyle: previous.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const context = vm.createContext({
    React, window: dom.window, document: dom.window.document,
    tavernModernUi: loadWorkbenchUi(),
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
  const start = startCatalogSource.indexOf('function tavernHeaderMobileCapacity(')
  assert.notEqual(start, -1)
  let depth = 0
  let end = -1
  for (let i = startCatalogSource.indexOf('{', start); i < startCatalogSource.length; i += 1) {
    if (startCatalogSource[i] === '{') depth += 1
    else if (startCatalogSource[i] === '}') {
      depth -= 1
      if (depth === 0) { end = i + 1; break }
    }
  }
  assert.notEqual(end, -1)
  const capacity = vm.runInNewContext('(' + startCatalogSource.slice(start, end) + ')', {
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
