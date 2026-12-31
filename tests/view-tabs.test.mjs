import { readClientSource } from './helpers/runtime-artifacts.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import test from 'node:test'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

import {
  DEFAULT_VIEW_TABS, VIEW_TAB_RESIDENT, applyTavernSettingsPatch, presentTavernSettings, readViewTabs, viewTabs
} from '../tavern-plugin/lib/domain/tavern-settings.js'

const client = await readClientSource()
const moduleSource = (await Promise.all(['ui/primitives', 'modules/view-tabs'].map(file =>
  readFile(new URL('../tavern-plugin/src/client/' + file + '.js', import.meta.url), 'utf8')))).join('\n')

const TAB_ENTRIES = [
  { id: 'chat', label: '对话' },
  { id: 'trajectory', label: '轨迹' },
  { id: 'dsh-tavern:full-context', label: '完整上下文' },
  { id: 'dsh-tavern:gallery', label: '画廊' },
  { id: 'dsh-tavern:polish', label: '精修' }
]

test('顶部标签有固定的默认顺序，保存、读取和恢复时对话始终排首位', () => {
  assert.deepEqual([...DEFAULT_VIEW_TABS.items], ['chat', 'trajectory', 'dsh-tavern:gallery', 'dsh-tavern:polish'])
  assert.equal(VIEW_TAB_RESIDENT, 'chat')
  assert.deepEqual(presentTavernSettings({}, {}).viewTabs, { items: [...DEFAULT_VIEW_TABS.items] })

  // 对话不在清单里时补到首位；排在后面时挪回首位。
  assert.deepEqual(viewTabs({ items: ['dsh-tavern:gallery'] }).items, ['chat', 'dsh-tavern:gallery'])
  assert.deepEqual(viewTabs({ items: ['dsh-tavern:gallery', 'chat', 'trajectory'] }).items, ['chat', 'dsh-tavern:gallery', 'trajectory'])
  // 去重、截断、非法值。
  assert.deepEqual(viewTabs({ items: ['chat', 'chat', 'dsh-tavern:gallery'] }).items, ['chat', 'dsh-tavern:gallery'])
  assert.equal(viewTabs({ items: Array.from({ length: 30 }, (_, index) => 'dsh-tavern:page-' + index) }).items.length, 24)
  for (const bad of [null, [], { items: 'chat' }, { items: ['bad id'] }, { items: [1] }]) assert.throws(() => viewTabs(bad), /无效的顶部标签设置/)
  assert.deepEqual(readViewTabs({ items: ['bad id'] }), { items: [...DEFAULT_VIEW_TABS.items] })

  // 只有对话也被允许：对话不能被移除。
  assert.deepEqual(viewTabs({ items: [] }).items, ['chat'])
  let document = applyTavernSettingsPatch({}, { viewTabs: { items: ['chat', 'dsh-tavern:gallery'] } })
  assert.deepEqual(document.viewTabs, { items: ['chat', 'dsh-tavern:gallery'] })
  assert.deepEqual(presentTavernSettings(document, {}).viewTabs, { items: ['chat', 'dsh-tavern:gallery'] })
  document = applyTavernSettingsPatch(document, { viewTabs: null })
  assert.equal(Object.hasOwn(document, 'viewTabs'), false)
  assert.deepEqual(presentTavernSettings(document, {}).viewTabs, { items: [...DEFAULT_VIEW_TABS.items] })
})

function loadModule(extra = {}) {
  const context = vm.createContext(Object.assign({ React }, extra))
  vm.runInContext(moduleSource + '\nthis.api = { tavernViewTabItems, tavernViewTabEntries, tavernViewTabPlan, applyTavernViewTabRow, installTavernViewTabLayout, installTavernHostSessionHeaderViewTabs, TavernViewTabsSettings, tavernViewTabCatalog };', context)
  return context.api
}

function tabRow(dom, labels = ['对话', '轨迹', '完整上下文', '画廊', '精修'], active = '画廊', parent = dom.window.document.body) {
  const row = dom.window.document.createElement('div')
  row.setAttribute('data-conversation-tabs', '')
  for (const label of labels) {
    const button = dom.window.document.createElement('button')
    button.setAttribute('role', 'tab')
    button.setAttribute('aria-selected', label === active ? 'true' : 'false')
    button.textContent = label
    row.appendChild(button)
  }
  parent.appendChild(row)
  return row
}

const styleOf = row => Array.from(row.querySelectorAll('button[role="tab"]')).map(button => ({
  label: button.textContent,
  id: button.getAttribute('data-tavern-view-tab'),
  display: button.style.display,
  order: button.style.order
}))

test('客户端标签行按设置的清单显示与排序，隐藏当前标签时切回第一个可见标签', () => {
  const api = loadModule()
  const dom = new JSDOM('<body></body>', { pretendToBeVisual: true })
  try {
    // 精修关闭时，即使已选中且在配置里，也隐藏并切回对话。
    const disabledRow = tabRow(dom, undefined, '精修')
    let fallbackClicks = 0
    disabledRow.querySelector('button').addEventListener('click', () => { fallbackClicks += 1 })
    assert.equal(api.applyTavernViewTabRow(disabledRow, TAB_ENTRIES, [...DEFAULT_VIEW_TABS.items]), 3)
    assert.equal(styleOf(disabledRow).find(item => item.id === 'dsh-tavern:polish').display, 'none')
    assert.equal(fallbackClicks, 1)

    // 开启后按保存的顺序显示精修。
    let row = tabRow(dom)
    assert.equal(api.applyTavernViewTabRow(row, TAB_ENTRIES, [...DEFAULT_VIEW_TABS.items], { polishEnabled: true }), 4)
    assert.deepEqual(styleOf(row).map(item => [item.id, item.display, item.order]), [
      ['chat', '', '0'], ['trajectory', '', '1'], ['dsh-tavern:full-context', 'none', ''], ['dsh-tavern:gallery', '', '2'], ['dsh-tavern:polish', '', '3']
    ])

    // 只留对话 + 完整上下文，并把画廊藏起来（它正被选中）。
    let clicked = 0
    row.querySelectorAll('button[role="tab"]')[0].addEventListener('click', () => { clicked += 1 })
    assert.equal(api.applyTavernViewTabRow(row, TAB_ENTRIES, ['chat', 'dsh-tavern:full-context']), 2)
    assert.deepEqual(styleOf(row).map(item => item.display === 'none' ? null : item.id).filter(Boolean), ['chat', 'dsh-tavern:full-context'])
    assert.equal(clicked, 1, '当前「画廊」被隐藏后切回「对话」')

    // 开发者工具关闭时宿主不画「轨迹」：按钮少一个也要对齐正确。
    row = tabRow(dom, ['对话', '完整上下文', '画廊', '精修'])
    api.applyTavernViewTabRow(row, TAB_ENTRIES, [...DEFAULT_VIEW_TABS.items])
    assert.deepEqual(styleOf(row).map(item => item.id), ['chat', 'dsh-tavern:full-context', 'dsh-tavern:gallery', 'dsh-tavern:polish'])
  } finally { dom.window.close() }
})

test('没启用生图也能打开默认画廊，仍可从顶栏设置隐藏', t => {
  const dom = new JSDOM('<body></body>', { pretendToBeVisual: true })
  t.after(() => dom.window.close())
  const row = tabRow(dom, undefined, '对话')
  const chat = row.querySelector('button')
  const gallery = [...row.querySelectorAll('button')].find(button => button.textContent === '画廊')
  let fallbackClicks = 0
  chat.addEventListener('click', () => { fallbackClicks++ })
  let frame, onPreferencesChange, viewTabs = DEFAULT_VIEW_TABS
  dom.window.requestAnimationFrame = callback => { frame = callback; return 1 }
  const api = loadModule({
    displayPreferences: {
      snapshot: () => ({ viewTabs }),
      subscribe(listener) { onPreferencesChange = listener; return () => { onPreferencesChange = undefined } }
    }
  })
  const dispose = api.installTavernViewTabLayout({
    document: dom.window.document,
    slots: { entries: () => TAB_ENTRIES.map(options => ({ options })) }
  })
  try {
    frame()
    assert.equal(gallery.style.display, '')
    chat.setAttribute('aria-selected', 'false')
    gallery.setAttribute('aria-selected', 'true')
    viewTabs = { items: ['chat', 'trajectory'] }
    onPreferencesChange()
    frame()
    assert.equal(gallery.style.display, 'none')
    assert.equal(fallbackClicks, 1)
  } finally { dispose() }
  assert.equal(onPreferencesChange, undefined)
})

test('手机抽屉布局能发现晚挂载的会话顶栏，重挂时释放旧高亮，正文更新不触发布局', async t => {
  const dom = new JSDOM('<div data-sidebar-drawer><header></header><main data-chat-flow></main></div>', { pretendToBeVisual: true })
  t.after(() => dom.window.close())
  const { document, requestAnimationFrame } = dom.window
  const header = document.querySelector('header')
  const flush = async () => {
    await Promise.resolve() // 让 MutationObserver 先排入布局回调
    await new Promise(resolve => requestAnimationFrame(resolve))
  }
  let layouts = 0
  const api = loadModule({ displayPreferences: { snapshot() { layouts++; return {} } } })
  const dispose = api.installTavernViewTabLayout({ document, slots: { entries: () => TAB_ENTRIES.map(options => ({ options })) } })
  const indicator = '[data-dsh-host-tab-indicator]'
  const first = tabRow(dom, undefined, '对话', header)
  await flush()
  assert.equal(styleOf(first)[0].id, 'chat')
  assert.equal(first.querySelectorAll(indicator).length, 1)
  document.querySelector('main').innerHTML = '<span>正文</span>'
  await flush()
  assert.equal(layouts, 1)
  const wrapper = document.createElement('div')
  const second = tabRow(dom, undefined, '画廊', wrapper)
  header.replaceChildren(wrapper)
  await flush()
  assert.equal(first.querySelector(indicator), null)
  assert.equal(second.querySelectorAll(indicator).length, 1)
  dispose()
  assert.equal(second.querySelector(indicator), null)
  tabRow(dom, undefined, '对话', header)
  await flush()
  assert.equal(header.querySelector(indicator), null)
})

test('客户端清单读取时也把对话补到首位，旧配置或手改配置不会把它删掉', () => {
  const api = loadModule()
  const json = value => JSON.parse(JSON.stringify(value))
  assert.deepEqual(json(api.tavernViewTabItems(null)), [...DEFAULT_VIEW_TABS.items])
  assert.deepEqual(json(api.tavernViewTabItems({ items: ['dsh-tavern:gallery', 'chat'] })), ['chat', 'dsh-tavern:gallery'])
  assert.deepEqual(json(api.tavernViewTabItems({ items: [] })), ['chat'])
})

test('客户端默认值与服务端一致，标签名称从槽位读（宿主的名称是函数）', () => {
  const declaration = client.match(/(?:^|[,\s])TAVERN_VIEW_TABS_DEFAULT\s*=\s*(Object\.freeze\(\{\s*items:\s*Object\.freeze\(\[[^\]]*\]\)\s*\}\))/)[1]
  const value = vm.runInNewContext('(' + declaration + ')', { Object })
  assert.deepEqual(JSON.parse(JSON.stringify(value)), JSON.parse(JSON.stringify(DEFAULT_VIEW_TABS)))

  const api = loadModule()
  const entries = api.tavernViewTabEntries({
    entries: () => [
      { options: { id: 'chat', label: () => '对话' } },
      { options: { id: 'trajectory', label: '轨迹' } },
      { options: { id: 'dsh-tavern:gallery' } },
      { options: {} }
    ]
  })
  assert.deepEqual(JSON.parse(JSON.stringify(entries)), [
    { id: 'chat', label: '对话' },
    { id: 'trajectory', label: '轨迹' },
    { id: 'dsh-tavern:gallery', label: 'gallery' }
  ])
})

test('设置里的顶部标签：对话锁定首位不可移除，其余可排序/移除/恢复默认', async t => {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const saved = []
  let value = { headerItems: { display: 'icon-text', items: ['dsh-tavern:status'] }, viewTabs: { items: TAB_ENTRIES.map(entry => entry.id) } }
  const listeners = new Set()
  const displayPreferences = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => value,
    async save(patch) {
      saved.push(JSON.parse(JSON.stringify(patch)))
      value = { ...value, viewTabs: { items: viewTabs(patch.viewTabs).items } }
      listeners.forEach(listener => listener())
      return value
    }
  }
  const api = loadModule({ displayPreferences })
  const root = createRoot(dom.window.document.querySelector('main'))
  await act(async () => root.render(React.createElement(api.TavernViewTabsSettings)))
  const press = node => act(async () => { node.click(); await new Promise(resolve => setTimeout(resolve, 0)) })

  const rows = () => [...dom.window.document.querySelectorAll('.dsh-tavern-view-tab-row')]
  assert.deepEqual(rows().map(row => row.querySelector('.dsh-tavern-view-tab-name strong').textContent), ['对话', '轨迹', '完整上下文', '画廊', '精修'])
  // 对话：固定标记，没有上移/下移/移除。
  assert.equal(rows()[0].querySelector('.dsh-tavern-view-tab-lock').textContent, '固定')
  assert.equal(rows()[0].querySelectorAll('button').length, 0)
  // 第二行不能上移（对话永远第一）。
  assert.equal(rows()[1].querySelector('[aria-label="上移"]').disabled, true)

  // 移除「画廊」。
  const remove = rows()[3].querySelector('[aria-label="移除"]')
  await press(remove)
  assert.deepEqual(saved.at(-1), { viewTabs: { items: ['chat', 'trajectory', 'dsh-tavern:full-context', 'dsh-tavern:polish'] } })
  assert.deepEqual(rows().map(row => row.querySelector('.dsh-tavern-view-tab-name strong').textContent), ['对话', '轨迹', '完整上下文', '精修'])
  const chip = [...dom.window.document.querySelectorAll('.dsh-tavern-view-tab-chip')].find(node => node.textContent.includes('画廊'))
  assert.ok(chip, '移除的标签出现在「可添加的标签」里')

  // 加回「画廊」到末尾。
  await press(chip)
  assert.deepEqual(saved.at(-1), { viewTabs: { items: ['chat', 'trajectory', 'dsh-tavern:full-context', 'dsh-tavern:polish', 'dsh-tavern:gallery'] } })

  // 上移「完整上下文」到「轨迹」前面。
  await press(rows()[2].querySelector('[aria-label="上移"]'))
  assert.deepEqual(saved.at(-1), { viewTabs: { items: ['chat', 'dsh-tavern:full-context', 'trajectory', 'dsh-tavern:polish', 'dsh-tavern:gallery'] } })

  // 恢复默认标签。
  const reset = [...dom.window.document.querySelectorAll('button')].find(node => node.textContent === '恢复默认标签')
  await press(reset)
  assert.deepEqual(saved.at(-1), { viewTabs: { items: [...DEFAULT_VIEW_TABS.items] } })
  await act(async () => root.unmount())
})

test('接管宿主 conversation.session.header：取消窄屏 120px 标签截断并保留 ⋯ 更多菜单', async t => {
  const dom = new JSDOM('<header id="host-header"></header>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const all = { viewTabs: { items: TAB_ENTRIES.map(tab => tab.id) }, polishEnabled: true }
  const api = loadModule({ displayPreferences: { snapshot: () => all, subscribe: () => () => {} } })
  const h = React.createElement

  // 模拟 DSH 0.2.2 宿主：hasEntryActions=true 时按 390px 窄屏截断成 2 个标签。
  function FakeHostSessionHeader(props) {
    const tabs = props.useConversationViews(v => v)
    const unpinned = props.useEntryPins(v => v)
    const hasEntryActions = props.useEntryActions(v => v)
    const selectedId = props.useStore(s => s.view)
    const preferred = [
      ...tabs.filter(tab => tab.id === 'chat'),
      ...tabs.filter(tab => tab.id !== 'chat' && !unpinned.includes(tab.id))
    ]
    const visibleTabs = hasEntryActions ? preferred.slice(0, 2) : preferred
    return h(React.Fragment, null,
      h('div', { className: 'wSkVaW_titleRow' }, '标题'),
      !props.hideChrome && tabs.length > 1
        ? h('div', { className: 'wSkVaW_tabs', id: 'host-tabs-row' },
          h('div', { className: 'wSkVaW_viewTabs', role: 'tablist', 'data-conversation-tabs': '' },
            visibleTabs.map(tab => h('button', {
              key: tab.id, type: 'button', role: 'tab', 'aria-selected': String(tab.id === selectedId),
              onClick: () => props.selectView(tab.id)
            }, tab.label))
          ),
          hasEntryActions ? h('span', { className: 'wSkVaW_viewsMoreAnchor' }, 'host-more') : null
        )
        : null
    )
  }

  const fakeUi = {
    Button: ({ children, ...rest }) => h('button', { type: 'button', ...rest }, children),
    Tooltip: ({ children }) => children,
    IconEllipsisOutlineRegular: () => h('span', null, '⋯'),
    Menu: ({ open, className, anchor, children }) => h('span', { className },
      anchor,
      open ? h('div', { role: 'menu', 'data-test-more-menu': '' }, children) : null
    )
  }

  const entry = {
    component: FakeHostSessionHeader,
    children: { 'conversation.session.header.views.actions': { kind: 'list', scope: 'root' } }
  }
  const slots = {
    inject: (_key, cb) => cb(),
    entries: () => [entry],
    subscribe: () => () => {}
  }

  const dispose = api.installTavernHostSessionHeaderViewTabs({ slots, ui: fakeUi, reactDom: ReactDOM })
  assert.notEqual(entry.component, FakeHostSessionHeader, '应已包装宿主 session header 组件')

  let selectedView = 'chat'
  let unpinnedIds = []
  let hideChrome = false
  let actionsAvailable = true
  let lastActionProps = null
  const opened = []
  const headerProps = () => ({
    sessionId: 's1',
    hideChrome,
    useConversationViews: sel => sel(TAB_ENTRIES),
    useEntryPins: sel => sel(unpinnedIds),
    useEntryActions: sel => sel(actionsAvailable),
    useStore: sel => sel({ view: selectedView }),
    selectView: id => { opened.push(id); selectedView = id },
    setPinned: () => {},
    t: key => (key === 'session.moreViews' ? '更多会话视图' : key),
    renderSlot: (name, ownerProps) => {
      assert.equal(name, 'conversation.session.header.views.actions')
      lastActionProps = ownerProps
      return h('div', null,
        ...ownerProps.entries.map(item => h('button', {
          key: item.id, type: 'button', role: 'menuitem',
          onClick: () => { ownerProps.onDismiss(); ownerProps.onOpen(item.id) }
        }, item.label)),
        h('button', { type: 'button', role: 'menuitem' }, '浏览更多插件')
      )
    }
  })

  const root = createRoot(dom.window.document.getElementById('host-header'))
  const renderHeader = () => act(async () => root.render(h(entry.component, headerProps())))
  await renderHeader()

  // 所有 5 个标签均由宿主完整渲染在 tablist 中，不被截成 2 个。
  const tabLabels = () => [...dom.window.document.querySelectorAll('[data-conversation-tabs] button[role="tab"]')].map(node => node.textContent)
  assert.deepEqual(tabLabels(), ['对话', '轨迹', '完整上下文', '画廊', '精修'])

  // 原「⋯」更多菜单按钮挂在 _tabs 行内、紧跟在 tablist 后面。
  const tabsRow = dom.window.document.getElementById('host-tabs-row')
  const moreAnchor = tabsRow.querySelector('.dsh-tavern_viewsMoreAnchor')
  assert.ok(moreAnchor, '⋯ 锚点应挂入宿主 _tabs 容器内')
  const moreButton = moreAnchor.querySelector('button.dsh-tavern_viewsMore')
  assert.equal(moreButton.getAttribute('aria-label'), '更多会话视图')
  assert.equal(moreButton.getAttribute('aria-expanded'), 'false')
  assert.equal(tabsRow.querySelector('.wSkVaW_viewsMoreAnchor'), null, '宿主原有截断版 ⋯ 不再重复渲染')

  // 点击 ⋯ 展开菜单，可渲染原 views.actions 插槽条目。
  const plain = value => JSON.parse(JSON.stringify(value))
  await act(async () => { moreButton.click() })
  assert.equal(moreButton.getAttribute('aria-expanded'), 'true')
  assert.ok(dom.window.document.querySelector('[data-test-more-menu]'))
  assert.deepEqual(plain(lastActionProps.entries), [])

  // 有宿主 unpinned 标签时，它留在 ⋯ 菜单里且可打开；选中时 ⋯ 高亮。
  unpinnedIds = ['dsh-tavern:full-context']
  selectedView = 'dsh-tavern:full-context'
  await renderHeader()
  assert.deepEqual(tabLabels(), ['对话', '轨迹', '画廊', '精修'])
  assert.ok(moreButton.classList.contains('dsh-tavern_viewsMoreActive'))
  assert.deepEqual(plain(lastActionProps.entries), [{ id: 'dsh-tavern:full-context', label: '完整上下文', pinned: false, active: true }])
  const menuItem = [...dom.window.document.querySelectorAll('[data-test-more-menu] [role="menuitem"]')].find(node => node.textContent === '完整上下文')
  await act(async () => { menuItem.click() })
  assert.deepEqual(opened, ['dsh-tavern:full-context'])
  assert.equal(moreButton.getAttribute('aria-expanded'), 'false')

  // hideChrome 为 true 或无 actions 时不挂载 ⋯。
  hideChrome = true
  await renderHeader()
  assert.equal(dom.window.document.querySelector('.dsh-tavern_viewsMoreAnchor'), null)

  hideChrome = false
  actionsAvailable = false
  await renderHeader()
  assert.equal(dom.window.document.querySelector('.dsh-tavern_viewsMoreAnchor'), null)

  await act(async () => root.unmount())
  dispose()
  assert.equal(entry.component, FakeHostSessionHeader, '卸载后应恢复宿主原组件')
})

test('宿主包装阶段就应用保存的顶部标签清单，移动端首帧不会短暂显示全部标签', async t => {
  const dom = new JSDOM('<header id="host-header"></header>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => { Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act }); dom.window.close() })

  const saved = { viewTabs: { items: ['chat', 'dsh-tavern:gallery'] } }
  let current = saved
  let notify
  let selected = 'dsh-tavern:gallery'
  const api = loadModule({ displayPreferences: {
    snapshot: () => current,
    subscribe(listener) { notify = listener; return () => { notify = null } }
  } })
  const h = React.createElement
  function FakeHost(props) {
    const tabs = props.useConversationViews(v => v)
    return h('div', { 'data-conversation-tabs': '' }, tabs.map(tab => h('button', { key: tab.id, role: 'tab' }, tab.label)))
  }
  const entry = { component: FakeHost, children: { 'conversation.session.header.views.actions': { kind: 'list', scope: 'root' } } }
  const slots = { inject: (_key, cb) => cb(), entries: () => [entry], subscribe: () => () => {} }
  const fakeUi = {
    Button: ({ children, ...rest }) => h('button', { type: 'button', ...rest }, children),
    Tooltip: ({ children }) => children,
    IconEllipsisOutlineRegular: () => h('span', null, '⋯'),
    Menu: ({ anchor }) => h('span', { className: 'dsh-tavern_viewsMoreAnchor' }, anchor)
  }
  const dispose = api.installTavernHostSessionHeaderViewTabs({ slots, ui: fakeUi, reactDom: ReactDOM })
  const root = createRoot(dom.window.document.getElementById('host-header'))
  await act(async () => root.render(h(entry.component, {
    hideChrome: false,
    useConversationViews: selector => selector(TAB_ENTRIES),
    useEntryPins: selector => selector([]),
    useEntryActions: selector => selector(true),
    useStore: selector => selector({ view: selected }),
    renderSlot: () => null,
    selectView: id => { selected = id },
    setPinned: () => {},
    t: () => '更多'
  })))
  const labels = () => [...dom.window.document.querySelectorAll('[data-conversation-tabs] button')].map(node => node.textContent)
  assert.deepEqual(labels(), ['对话', '画廊'])
  assert.equal(selected, 'dsh-tavern:gallery')
  await act(async () => { current = { viewTabs: { items: ['chat'] } }; notify() })
  assert.deepEqual(labels(), ['对话'])
  assert.equal(selected, 'chat')
  await act(async () => { current = { viewTabs: { items: ['chat', 'dsh-tavern:gallery', 'trajectory', 'dsh-tavern:polish'] } }; notify() })
  assert.deepEqual(labels(), ['对话', '画廊', '轨迹'])
  await act(async () => { current = null; notify() })
  await act(async () => { current = saved; notify() })
  assert.deepEqual(labels(), ['对话', '画廊'])
  await act(async () => root.unmount())
  dispose()
})
