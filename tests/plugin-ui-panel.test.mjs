import * as UI from '@dsh-tavern/ui'
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPluginHandlers } from '../tavern-plugin/lib/rpc/plugins.js'
import { createPluginDataStore } from '../tavern-plugin/lib/domain/plugin-data-store.js'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const source = await readClientSource()
const extensions = await readFile(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')
const start = extensions.indexOf('function createTavernUiExtensions()')
const factory = extensions.slice(start, extensions.indexOf('const tavernUiExtensions = createTavernUiExtensions()', start))

function load(extra = {}) {
  const context = {
    React: { useMemo: fn => fn(), createElement: (type, props, ...children) => ({ type, props, children }) },
    tavernPluginBoundary: () => 'Boundary', tavernPluginAllowed: () => true, DshUi: { IconPuzzleOutlineRegular: 'PluginIcon' }, ...extra
  }
  return vm.runInNewContext(factory + '; createTavernUiExtensions()', context)
}

test('only a live action reference supplies a payload and the surrounding text keeps its order', async () => {
  const file = await readFile(new URL('../tavern-plugin/src/client/features/player-action-draft.js', import.meta.url), 'utf8')
  const build = vm.runInNewContext(file.slice(0, file.indexOf('const tavernPlayerActionDrafts')) + ';createPlayerActionDrafts', { crypto })
  const sent = [], notices = []
  let fail = true, normal = 0, composing = false, permitted = true, editable = true
  let quotes = [], removed
  const drafts = build(async (gameId, args) => {
    sent.push({ gameId, args })
    if (fail) throw Error('报价已变化')
    return { ok: true }
  }, () => true)
  let state = { draft: '先走过去。怎么煮面？', occurrences: [], draftRev: 1, phase: 'plain', attachmentIds: [] }
  const editor = { isComposing: () => composing, getRootElement: () => ({ isContentEditable: editable }) }
  const input = {
    editor, canInsertReferences: () => permitted, caretSpan: () => ({ end: 5 }), focus() {},
    notify: (_, text) => notices.push(text),
    state: { getSnapshot: () => state },
    setDraft: draft => {
      const draftRev = state.draftRev + 1
      const occurrences = typeof draft === 'string' ? [] : draft.references.map(ref => ({ ...ref, occurrenceId: draftRev }))
      state = { ...state, draft: typeof draft === 'string' ? draft : draft.text, occurrences, draftRev }
    },
    submit: () => normal++,
    draftEditor: {
      editor, get projection() { return { occurrences: state.occurrences, quotes } },
      insertReference({ start }, ref) {
        state = { ...state, draft: state.draft.slice(0, start) + ref.label + state.draft.slice(start),
          occurrences: [{ ...ref, offset: start, length: ref.label.length, occurrenceId: state.draftRev }],
          draftRev: state.draftRev + 1 }
        return true
      },
      replaceText(span, text) { removed = [span.start, span.end, text]; return true },
      clearHistory() {},
    },
  }
  const stage = (shell = input) => drafts.stage('own-game', shell, 'plugin', { name: 'trade', payload: { price: 3 }, requestId: 'r', label: '买入' })
  const detach = drafts.bind('own-game', input)
  permitted = false
  assert.throws(stage, /请先完成当前输入/)
  permitted = true
  editable = false
  assert.throws(stage, /请先完成当前输入/)
  editable = true
  state.phase = 'claimed'
  assert.throws(stage, /请先完成当前输入/)
  state.phase = 'plain'
  stage()
  assert.equal(state.draft, '先走过去。买入怎么煮面？')
  assert.equal(sent.length, 0)
  permitted = false
  drafts.remove(input, state.occurrences[0].occurrenceId)
  assert.equal(removed, undefined)
  input.submit('queue', 'click')
  permitted = true
  quotes = [{ offset: 0, length: 3 }]
  input.submit('queue', 'click')
  assert.match(notices.pop(), /引文/)
  drafts.remove(input, state.occurrences[0].occurrenceId)
  assert.deepEqual(removed, [3, 4, ''])
  quotes = []
  state.occurrences[0].invalid = true
  input.submit('queue', 'enter')
  assert.match(notices.pop(), /失效/)
  await Promise.resolve()
  assert.equal(sent.length, 0)
  // Pasting the same visible text makes an ordinary draft.
  input.setDraft(state.draft)
  input.submit('queue', 'click')
  assert.equal(normal, 1)
  stage()
  composing = true
  input.submit('queue', 'enter')
  assert.equal(sent.length, 0)
  composing = false
  input.submit('queue', 'click')
  input.submit('queue', 'enter')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].args.message, '先走过去。买入怎么煮面？')
  assert.equal(sent[0].args.actionOffset, 5)
  assert.deepEqual(notices, ['报价已变化'])
  fail = false
  input.submit('queue', 'enter')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sent[1].args.requestId, 'r')
  assert.equal(state.draft, '')
  detach()
  input.submit()
  assert.equal(normal, 2)

  // Missing the capability alone does not establish the desktop contract.
  const unknown = { ...input }
  delete unknown.canInsertReferences
  assert.throws(() => stage(unknown), /请先完成当前输入/)
})

test('插件面板：注册为当前游戏的侧栏页，卸载时移除；没有打开游戏时给出提示', () => {
  const ui = load()
  const tabs = new Map()
  ui.attachHost({ betterSidebar: { registerTab(tab) { tabs.set(tab.id, tab); return () => tabs.delete(tab.id) } } })
  const plugin = { ctx: { fiber: { name: 'memory-plugin' } } }
  Object.setPrototypeOf(plugin, ui.service)
  const seen = []
  const dispose = plugin.registerPanel({ id: 'state', title: '记忆', render: ({ gameId }) => { seen.push(gameId); return 'panel:' + gameId } })
  const tab = tabs.get('tavern-plugin:memory-plugin:state')
  assert.equal(tab.title, '记忆')
  assert.equal(tab.keepMounted, false, '插件面板默认不跨对话常驻挂载')
  const disposeKeep = plugin.registerPanel({ id: 'sticky', title: '常驻', keepMounted: true, render: () => 'sticky' })
  assert.equal(tabs.get('tavern-plugin:memory-plugin:sticky').keepMounted, true, '显式声明 keepMounted: true 时透传保留')
  disposeKeep()
  assert.equal(ui.service.apiVersion, 15)
  const rendered = tab.component({ scope: { sessionId: 'game-1' } })
  assert.equal(rendered.type, 'Boundary')
  assert.equal(seen.length, 0, '渲染回调由边界内的子组件执行')
  assert.equal(rendered.children[0].type(rendered.children[0].props), 'panel:game-1')
  assert.deepEqual(seen, ['game-1'])
  assert.match(tab.component({ scope: {} }).children[0].children[0], /请先打开一局游戏/)
  assert.throws(() => plugin.registerPanel({ id: 'state', title: '重复', render() {} }), /已注册/)
  assert.throws(() => plugin.registerPanel({ id: 'Bad Id', title: 'x', render() {} }), /id/)
  dispose()
  assert.equal(tabs.size, 0)
})

test('插件面板：订阅卡插件作用域与当前卡路径，作用域未加载时不误报另一张人物卡', () => {
  let scopes = null
  let currentCardPath = ''
  const subscribed = []
  const ui = load({
    React: {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useMemo: fn => fn(), useCallback: fn => fn,
      useSyncExternalStore: (subscribe, getSnapshot) => {
        const stop = subscribe(() => {})
        subscribed.push({ stop, value: getSnapshot() })
        return getSnapshot()
      }
    },
    useTavernCardPluginScopes: () => scopes,
    tavernPluginAllowed: (owner, gameId) => {
      if (!scopes) return false
      const cards = scopes[owner]
      if (!Array.isArray(cards)) return true
      return Boolean(gameId && currentCardPath && cards.includes(currentCardPath))
    },
    liveTavernView: {
      subscribe(sessionId, _listener, paths, options) {
        subscribed.push({ sessionId, paths, options })
        return () => {}
      },
      getSnapshot() {
        return { view: currentCardPath ? { card: { path: currentCardPath } } : null }
      }
    }
  })
  const tabs = new Map()
  ui.attachHost({ betterSidebar: { registerTab(tab) { tabs.set(tab.id, tab); return () => tabs.delete(tab.id) } } })
  const plugin = Object.assign(Object.create(ui.service), { ctx: { fiber: { name: 'story-compass' } } })
  plugin.registerPanel({ id: 'compass', title: '剧情罗盘', render: ({ gameId }) => 'compass:' + gameId })
  const tab = tabs.get('tavern-plugin:story-compass:compass')

  assert.equal(tab.component({ scope: { sessionId: 'game-1' } }), null, '作用域未加载完时不应误报另一张人物卡')
  assert.deepEqual(JSON.parse(JSON.stringify(subscribed[0])), { sessionId: 'game-1', paths: [['card']], options: { deferLoad: true } })

  scopes = {}
  const globalRendered = tab.component({ scope: { sessionId: 'game-1' } })
  assert.equal(globalRendered.type, 'Boundary', '作用域加载完成后全局插件应正常渲染')

  scopes = { 'story-compass': ['cards/hero.json'] }
  const wrongCard = tab.component({ scope: { sessionId: 'game-1' } })
  assert.match(wrongCard.children[0], /这是另一张人物卡的插件面板/)

  currentCardPath = 'cards/hero.json'
  const rightCard = tab.component({ scope: { sessionId: 'game-1' } })
  assert.equal(rightCard.type, 'Boundary', '当前卡路径匹配后卡内插件应正常渲染')
})

test('舞台专用面板无需侧栏，保留全屏尺寸并在卸载时移除', () => {
  const ui = load({tavernCardPluginScopes:{get:()=>({'table-plugin':['card-1']})}})
  const plugin = Object.assign(Object.create(ui.service), {ctx:{fiber:{name:'table-plugin'}}})
  const render = () => null
  for (const host of [{betterSidebar:{registerTab() { assert.fail('舞台专用面板不应注册侧栏') }}}, {}]) {
    ui.attachHost(host)
    const dispose = plugin.registerPanel({id:'table', title:'牌桌', render, stage:true, stageOnly:true, stageSize:'full'})
    const panel = ui.stagePanel('game-1', 'table-plugin', 'table')
    assert.equal(panel.title, '牌桌')
    assert.equal(panel.stageSize, 'full')
    assert.equal(panel.render, render)
    dispose()
    assert.equal(ui.stagePanel('game-1', 'table-plugin', 'table'), null)
  }
})

test('plugin assets on a panel and a game view use the registering plugin, with the original sync and async results', async () => {
  const ui = load({tavernPluginAssetUrl: (owner, file) => owner + '/' + file,
    tavernCardPluginScopes: {get: () => ({travel: ['card']})},
    rpc: async (method, args) => { assert.equal(method, 'pluginPackAsset'); return {url: args.plugin + '/' + args.ref.path} }})
  let tab
  ui.attachHost({betterSidebar: {registerTab(value) { tab = value; return () => {} }}})
  const plugin = Object.assign(Object.create(ui.service), {ctx: {fiber: {name: 'travel'}}})
  plugin.registerPanel({id: 'map', title: '地图', stage: true, render() {}})
  plugin.registerGameModeView({name: 'walk', render() {}})
  const sidebar = tab.component({scope: {sessionId: 'g'}}).children[0].props.capabilities
  assert.equal(sidebar.toast, undefined)
  const ref = {packId: 'p', assetId: 'other', path: 'map/file.png'}
  for (const {assets} of [sidebar, ui.stagePanel('g', 'travel', 'map').capabilities, ui.gameModeView('travel:walk').capabilities]) {
    assert.equal(assets.pluginUrl('map.png'), plugin.assetUrl('map.png'))
    assert.equal(await assets.packUrl(ref), await plugin.packAssetUrl(ref))
    assert.equal(assets.get, undefined, 'not the document blob resolver')
  }
})

test('HUD 与面板的小设置跟注册插件走：跨局共享，与旧插件数据及宿主读写互通', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-panel-data-'))
  t.after(() => rm(root, {recursive: true, force: true}))
  const backend = createPluginDataStore({dataRoot: root})
  const handlers = createPluginHandlers({pluginDataStore: backend, str: String})
  const ui = load({tavernCardPluginScopes: {get: () => ({travel: ['card']})}, rpc: (method, args) => handlers[method](args)})
  let tab
  ui.attachHost({betterSidebar: {registerTab(value) { tab = value }}})
  const plugin = name => Object.assign(Object.create(ui.service), {ctx: {fiber: {name}}})
  const travel = plugin('travel'), neighbor = plugin('neighbor')
  travel.registerPanel({id: 'map', title: '地图', stage: true, render() {}})
  travel.registerGameModeView({name: 'walk', render() {}})
  const sidebar = tab.component({scope: {sessionId: 'one'}}).children[0].props.capabilities.store
  const panel = ui.stagePanel('two', 'travel', 'map').capabilities.store
  const hud = ui.gameModeView('travel:walk').capabilities.store
  assert.equal(sidebar.get, undefined, '不是卡页按局存储')
  await neighbor.savePluginData({scale: 2})
  assert.equal(await hud.readPlugin(), null)
  assert.equal(await travel.savePluginData({scale: 1}), undefined)
  assert.deepEqual(await panel.readPlugin(), {scale: 1})
  assert.equal(await sidebar.savePlugin({scale: 3}), undefined)
  assert.deepEqual(await backend.read('travel'), {scale: 3})
  assert.deepEqual(await hud.readPlugin(), await travel.readPluginData())
  await assert.rejects(hud.savePlugin(), /savePluginData 需要 data/)
  await assert.rejects(travel.savePluginData(), /savePluginData 需要 data/)
  await panel.savePlugin(null)
  assert.equal(await travel.readPluginData(), null)
  assert.deepEqual(await neighbor.readPluginData(), {scale: 2})
})

test('侧栏导航沿用旧 openPanel 的插件归属、返回值和错误，只用当前局', async () => {
  const ui = load(), opened = []
  let tab
  ui.attachHost({betterSidebar: {registerTab(value) { tab = value }}})
  ui.attachPanelOpener((id, gameId, meta) => { opened.push([id, gameId, meta.page]); return true })
  const plugin = Object.assign(Object.create(ui.service), {ctx: {fiber: {name: 'travel'}}})
  plugin.registerPanel({id: 'map', title: '地图', render() {}})
  for (const gameId of ['one', 'two']) {
    const {navigation} = tab.component({scope: {sessionId: gameId}}).children[0].props.capabilities
    assert.equal(navigation.openStagePanel, undefined)
    assert.equal(await navigation.openSidebarPanel('map', {page: 2}), await plugin.openPanel('map', gameId, {page: 2}))
    assert.deepEqual(opened.splice(0), Array(2).fill(['tavern-plugin:travel:map', gameId, 2]))
    await assert.rejects(navigation.openSidebarPanel('map', 'bad'), /meta/)
  }
})

test('插件面板拒绝拼错尺寸和未开放舞台的选项', () => {
  const ui = load({TypeError})
  const plugin = Object.assign(Object.create(ui.service), {ctx:{fiber:{name:'table-plugin'}}})
  const panel = {id:'table', title:'牌桌', render() {}}
  for (const options of [{stage:true, stageSize:'fullscreen'}, {stage:true, stageOnly:'yes'}, {stageSize:'window'}, {stage:false, stageOnly:false}, {stage:true, roundAction:'go'}, {roundAction() {}}]) {
    assert.throws(() => plugin.registerPanel({...panel, ...options}), TypeError)
  }
})

test('舞台面板的轮末按钮：只列出这局卡自带的插件面板，卸载后不再出现', () => {
  const ui = load({tavernCardPluginScopes:{get:()=>({'journey':['card-1']})}})
  const plugin = name => Object.assign(Object.create(ui.service), {ctx:{fiber:{name}}})
  ui.attachHost({})
  const roundAction = () => null
  const dispose = plugin('journey').registerPanel({id:'map', title:'地图', render() {}, stage:true, stageOnly:true, roundAction})
  plugin('other').registerPanel({id:'map', title:'地图', render() {}, stage:true, stageOnly:true, roundAction})
  plugin('journey').registerPanel({id:'plain', title:'普通', render() {}, stage:true, stageOnly:true})
  assert.deepEqual(JSON.parse(JSON.stringify(ui.stageRoundActions('game-1').map(row => [row.owner, row.id]))), [['journey', 'map']])
  assert.equal(ui.stageRoundActions('game-1')[0].roundAction, roundAction)
  dispose()
  assert.equal(ui.stageRoundActions('game-1').length, 0)
})

function loadWith(extra) {
  const context = {
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    tavernPluginBoundary: () => 'Boundary', tavernPluginAllowed: () => true, tavernErrorHub: { report() {} }, ...extra
  }
  return vm.runInNewContext(factory + '; createTavernUiExtensions()', context)
}

test('人物卡旧视图注册 API 保持兼容，但不再接管统一宫格', () => {
  const ui = load()
  const plugin = { ctx: { fiber: { name: 'dsh-tavern-grid' } } }
  Object.setPrototypeOf(plugin, ui.service)
  const dispose = plugin.registerCardListView({ id: 'grid', label: '瀑布', render: () => { throw new Error('旧视图不应执行') } })
  assert.equal(typeof dispose, 'function')
  assert.throws(() => plugin.registerCardListView({ id: 'grid', label: '重复', render() {} }), /已注册/)
  assert.throws(() => plugin.registerCardListView({ id: 'Bad', label: 'x', render() {} }), /id/)
  assert.throws(() => plugin.registerCardListView({ id: 'x', label: '', render() {} }), /label/)
  dispose()
})

function loadCardGrid() {
  const start = source.indexOf('function tavernCardListViewCard(')
  const end = source.indexOf('\n\t\t}\n', source.indexOf('function TavernCardList(props)', start)) + 4
  assert.ok(start >= 0 && end > start)
  const stored = new Map()
  const h = (type, props, ...children) => ({ type, props, children: children.flat() })
  const shown = []
  const loaded = vm.runInNewContext(source.slice(start, end) + '; ({ TavernCardList, useTavernCardGridColumns })', {
    React: { createElement: h, Fragment: 'Fragment', useState: init => [typeof init === 'function' ? init() : init, () => {}], useRef: current => ({ current }), useLayoutEffect() {}, useEffect() {}, useCallback: fn => fn },
    Switch: 'Switch', EmptyState: 'EmptyState',
    // card-organization.js: the native tag, icon and icon button the gallery tiles use
    dshCardTag: (props, ...children) => h('span', props, ...children), dshCardIcon: name => 'icon:' + name,
    dshCardIconButton: props => h('button', props),
    // main.js: the cover address (a cover changed on this page adds its revision; none here)
    tavernCardImageUrl: path => '/api/dsh-tavern/card-image?path=' + encodeURIComponent(path),
    packUi: { Glyph: 'Glyph', useContextMenu: ({ content }) => ({ target: content ? { 'data-hold-menu': true } : {}, trigger: {}, layer: content ? 'layer' : null, show: el => shown.push(el) }) },
    window: { localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } }
  })
  return { List: loaded.TavernCardList, useColumns: loaded.useTavernCardGridColumns, stored, shown }
}

test('人物卡库、游玩和工作台始终使用同一宫格，旧列表偏好和插件偏好均不恢复列表', () => {
  const { List, stored } = loadCardGrid()
  const cards = [{ path: 'cards/甲.png', name: '甲', hasImage: true, script: { title: '剧本一' }, group: '常玩', starred: true }, { path: 'cards\\乙.json', name: '乙', readError: '坏了' }]
  const opened = [], toggled = []
  let managing = false
  const batch = { get managing() { return managing }, isSelected: path => path === cards[0].path, toggle: path => toggled.push(path) }
  const props = place => ({ place, cards, batch, open: card => opened.push(card.path), menu: card => 'menu:' + card.name, mention: card => '@' + card.name, builtin: () => { throw new Error('列表已移除') } })
  let gridType
  for (const preference of ['', 'dsh-tavern:grid', 'dsh-tavern-grid:grid']) {
    stored.set('dsh-tavern-card-list-view', preference)
    for (const place of ['library', 'play', 'workbench']) {
      const element = List(props(place))
      gridType ??= element.type
      assert.equal(element.type, gridType)
      assert.equal(element.type.name, 'TavernCardGrid')
      const input = element.props.input
      assert.equal(input.cards.length, 2)
      assert.equal(input.cards[0].fileName, '甲.png')
      assert.equal(input.cards[1].fileName, '乙.json')
      assert.equal(input.cards[0].imageUrl, '/api/dsh-tavern/card-image?path=' + encodeURIComponent(cards[0].path))
      assert.equal(input.cards[1].imageUrl, '')
      assert.equal(input.selecting, false)
      assert.equal(input.isSelected(cards[0].path), false)
      assert.equal(input.menu(cards[0].path), 'menu:甲')
      assert.equal(input.mention(cards[0].path), '@甲')
    }
  }
  let input = List(props('library')).props.input
  input.open(cards[0].path); input.open('missing')
  assert.deepEqual(opened, [cards[0].path])
  managing = true
  input = List(props('library')).props.input
  assert.equal(input.selecting, true)
  assert.equal(input.isSelected(cards[0].path), true)
  assert.equal(input.menu(cards[0].path), null)
  assert.equal(input.mention(cards[0].path), null)
  input.open(cards[0].path); input.toggle(cards[1].path); input.toggle('missing')
  assert.deepEqual(opened, [cards[0].path])
  assert.deepEqual(toggled, cards.map(card => card.path))
  input = List({ ...props('library'), busy: true }).props.input
  input.open(cards[0].path); input.toggle(cards[0].path)
  assert.equal(toggled.length, 2)
  managing = false
  input = List({ ...props('workbench'), batch: undefined }).props.input
  assert.equal(input.selecting, false)
  input.open(cards[1].path)
  assert.deepEqual(opened, cards.map(card => card.path))
  // Ctrl / Shift + click starts selecting with that card instead of opening it.
  const begun = []
  input = List({ ...props('library'), batch: { managing: false, begin: paths => begun.push(paths) } }).props.input
  input.open(cards[0].path, { ctrlKey: true }); input.open(cards[1].path, { shiftKey: true })
  assert.deepEqual(JSON.parse(JSON.stringify(begun)), [[cards[0].path], [cards[1].path]])
  assert.equal(opened.length, 2)
})

test('人物卡宫格保留列数、封面、名称、标签、收藏、菜单、坏卡禁用及空结果', () => {
  const { List, useColumns, stored, shown } = loadCardGrid()
  const cards = [{ path: '甲.png', name: '甲', hasImage: true, script: { title: '剧本一' }, tags: ['同人', '待玩'], starred: true }, { path: '乙.json', name: '乙', readError: '坏了' }]
  const props = place => ({ place, cards, columns: 4, open() {}, menu: card => close => 'menu:' + card.name, mention: card => '@' + card.name })
  const viewOf = (place, extra) => { const element = List({ ...props(place), ...extra }); return element.type(element.props) }
  // masonry: the grid holds columns, each column its tiles
  const tiles = view => view.children[0].children.flatMap(column => column.children).map(item => item.type(item.props))
  const grid = viewOf('library').children[0]
  assert.equal(grid.props.className, 'dsh-tavern-card-grid dsh-tavern-card-masonry')
  assert.equal(grid.props.style['--dsh-tavern-card-grid-cols'], '4')
  assert.equal(grid.children.length, 4)
  const [first, second] = tiles(viewOf('library'))
  assert.equal(first.props.className, 'dsh-tavern-card-grid-item has-corner starred')
  assert.equal(first.props['data-hold-menu'], true, '右键和长按在整张卡上打开菜单')
  assert.equal(first.children[0].props.title, '甲\n文件：甲.png\n剧本：剧本一\n标签：同人、待玩\n已收藏')
  assert.equal(second.children[0].props.title, '坏了')
  // the foot of the cover: the whole name, then the script; no tags under the name
  const overlay = first.children[0].children[1]
  assert.equal(overlay.children[0].children[0], '甲')
  assert.equal(second.children[0].children[1].children[0].children[0], '乙', '没有封面的卡也显示整个卡名')
  assert.equal(overlay.children[1].children[1].children[0], '剧本一')
  assert.equal(overlay.children.length, 2, '标签不在卡名下面')
  // the band over the cover's top-left edge: the star, then the tags in one line
  const band = first.children[1]
  assert.equal(band.props.className, 'dsh-tavern-card-grid-band')
  assert.equal(band.children[0].props.className, 'dsh-tavern-card-star-badge', '收藏的卡在左上角有星标')
  const line = band.children[1].type(band.children[1].props)
  assert.deepEqual(line.children.map(tag => [tag.children[0], tag.props.className]), [['同人', 'dsh-tavern-card-grid-tag'], ['待玩', 'dsh-tavern-card-grid-tag'],
    ['+1', 'dsh-tavern-card-grid-tag dsh-tavern-card-grid-tag-more is-folded']], '一行放得下时 +N 收起')
  assert.equal(second.children[1], null, '没有星标和标签时左上角不放那一条')
  // The library passes the tags its list order puts first and leaves out the ones every visible card has; the tooltip keeps them all.
  const ordered = tiles(viewOf('library', { cardTags: () => ({ all: ['待玩', '同人'], shown: ['同人'] }) }))[0]
  assert.equal(ordered.children[0].props.title, '甲\n文件：甲.png\n剧本：剧本一\n标签：待玩、同人\n已收藏')
  assert.deepEqual(ordered.children[1].children[1].props.tags, ['同人'])
  // star, @ and ⋯: the top-right corner shown on hover
  assert.equal(first.children[2], null, '不在多选时没有勾')
  const corner = first.children[3]
  assert.equal(corner.children[0], null, '没有收藏操作时角上不放星')
  assert.equal(corner.children[1], '@甲')
  corner.children[2].props.onClick({ stopPropagation() {}, currentTarget: 'more-button' })
  assert.deepEqual(shown, ['more-button'])
  assert.equal(first.children[4], 'layer')
  const starred = []
  const star = tiles(viewOf('library', { toggleStar: card => starred.push(card.path) }))[0].children[3].children[0]
  assert.equal(star.props.label, '取消收藏')
  star.props.onClick({ stopPropagation() {} })
  assert.deepEqual(starred, ['甲.png'])
  assert.equal(viewOf('play', { columns: 5 }).children[0].props.className, 'dsh-tavern-card-grid dsh-tavern-card-masonry dense')
  assert.equal(tiles(viewOf('play'))[1].children[0].props.disabled, true)
  assert.equal(tiles(viewOf('workbench'))[1].children[0].props.disabled, false, '坏卡仍可进入工作台修复')
  assert.ok(tiles(viewOf('library', { busy: true })).every(card => card.children[0].props.disabled))
  assert.equal(viewOf('library', { cards: [] }).props.text, '没有匹配的人物卡')
  // the toolbar's − n ＋: remembered per place, kept within 2–6, the plugin's old key still read
  stored.set('tavern-card-grid-cols-play', '5')
  assert.equal(useColumns('play')[0], 5)
  for (const [saved, expected] of [['2.6', 3], ['99', 6], ['-1', 2], ['invalid', 6]]) {
    stored.set('dsh-tavern-card-grid-cols-play', saved)
    assert.equal(useColumns('play')[0], expected)
  }
  useColumns('library')[1](9)
  assert.equal(stored.get('dsh-tavern-card-grid-cols-library'), '6')
})

test('人物卡库的重名显示后缀不改变打开、菜单和提及操作的原始卡片', () => {
  const { List } = loadCardGrid()
  const card = { path: 'cards/a.json', name: '同名角色' }
  const seen = []
  const input = List({ place: 'library', cards: [card], displayName: item => item.name + ' · a.json',
    open: item => seen.push(item), menu: item => seen.push(item), mention: item => seen.push(item)
  }).props.input
  assert.equal(input.cards[0].name, '同名角色 · a.json')
  input.open(card.path); input.menu(card.path); input.mention(card.path)
  assert.equal(seen.length, 3)
  assert.ok(seen.every(item => item === card))
  assert.equal(card.name, '同名角色')
})

test('工作台修改和 MVU 转换使用筛选后的共享宫格并保留各自操作', async () => {
  const sidebar = await readFile(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
  const library = await readFile(new URL('../tavern-plugin/src/client/features/card-library.js', import.meta.url), 'utf8')
  assert.doesNotMatch(sidebar + library, /TavernCardListContent|builtin: function|organization\.renderCards/)
  assert.match(library, /displayName: cardLibraryDisplayName/)
  const start = sidebar.indexOf('const workbenchCards =')
  const end = sidebar.indexOf('const chosenInitialResources', start)
  const selected = { path: 'selected.json', name: '选择的卡片' }
  const cards = [selected, { path: 'filtered-out.json' }]
  for (const [cardEntry, title] of [['edit', '修改人物卡'], ['mvu', '把人物卡转成 MVU 版']]) {
    const calls = []
    const result = vm.runInNewContext(sidebar.slice(start, end) + '; workbenchCards', {
      h: (type, props, ...children) => ({ type, props, children }), React: { Fragment: 'Fragment' },
      cards, cardEntry, busy: false, TavernCardList: 'SharedGrid', EmptyState: 'EmptyState',
      workbenchOrganization: { toolbar: () => 'search-and-filter', visible: [selected] },
      newCardConversation: (...args) => calls.push(args)
    })
    assert.equal(result.children[0], 'search-and-filter')
    const grid = result.children[1].children[0]
    assert.equal(grid.type, 'SharedGrid')
    assert.equal(grid.props.place, 'workbench')
    assert.deepEqual(grid.props.cards, [selected])
    grid.props.open(selected)
    assert.deepEqual(calls, [[selected, cardEntry, title]])
  }
})

test('人物卡封面加载失败时保持宫格尺寸并显示整个卡名，缺封面和未命名卡也可用', () => {
  const start = source.indexOf('function TavernCardGridCover(props)')
  const end = source.indexOf('function TavernCardGrid(props)', start)
  let failed = false
  const Cover = vm.runInNewContext(source.slice(start, end) + '; TavernCardGridCover', {
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    tavernCardAspectCache: { get: () => 0, set: () => false }
  })
  const card = { name: '✨甲', imageUrl: '/missing-cover.png' }
  const onFailed = () => { failed = true }
  let tree = Cover({ card, failed, onFailed })
  assert.equal(tree.props.className, 'dsh-tavern-card-media')
  const img = tree.children[0]
  assert.equal(img.type, 'img')
  assert.equal(img.props.src, card.imageUrl)
  img.props.onError()
  tree = Cover({ card, failed, onFailed })
  // the placeholder keeps the media box; the tile's overlay shows the whole name (tested above)
  assert.equal(tree.props.className, 'dsh-tavern-card-media is-placeholder')
  const glyph = cover => cover.children[0].children[0].children[0]
  assert.equal(tree.children[0].props.className, 'dsh-tavern-card-grid-cover placeholder')
  assert.equal(glyph(tree), '✨')
  assert.equal(glyph(Cover({ card: { name: '乙：卷土重来', imageUrl: '' } })), '乙')
  assert.equal(glyph(Cover({ card: { name: '', imageUrl: '' } })), '?')
})

 test('回合订阅忽略迟到的旧响应，卸载后不再通知', async () => {
  const requests = [], seen = []
  let signal, subscriptionOptions
  const ui = loadWith({
    rpc: () => new Promise(resolve => requests.push(resolve)),
    liveTavernView: { subscribe(_id, listener, _paths, options) { subscriptionOptions = options; signal = listener; listener(); return () => {} } }
  })
  const stop = ui.service.watchTurnState('g', state => seen.push(state))
  assert.equal(subscriptionOptions.deferLoad, true)
  const flush = () => new Promise(resolve => setImmediate(resolve))
  await flush()
  signal()
  await flush()
  requests[1]({ state: { gameId: 'g', turn: 2, busy: false } })
  await flush()
  requests[0]({ state: { gameId: 'g', turn: 1, busy: true } })
  await flush()
  assert.deepEqual(seen, [{ gameId: 'g', turn: 2, busy: false }])
  signal()
  await flush()
  stop()
  requests[2]({ state: { gameId: 'g', turn: 3, busy: true } })
  await flush()
  assert.equal(seen.length, 1)
})

test('舞台插件保留公开投影；舞台视图接口已停用，退休的内置舞台不接管插件音乐', async () => {
  const code = await readFile(new URL('../tavern-plugin/src/client/features/cast-stage.js', import.meta.url), 'utf8')
  const project = vm.runInNewContext(code + '; tavernStagePublicData')
  const data = { enabled: true, player: '你', card: { name: 'A' }, cast: [{ name: '林曦' }], turns: [{ turn: 2, text: 't', lines: [] }], musicOwned: true, music: 'old.mp3' }
  const reported = [], warned = []
  const ui = loadWith({ rpc: async () => data, tavernStagePublicData: project, tavernErrorHub: { report: (_label, error) => reported.push(error.message) }, console: { warn: message => warned.push(message) } })
  const plugin = { ctx: { fiber: { name: 'dsh-tavern-galgame' } } }
  Object.setPrototypeOf(plugin, ui.service)
  const projected = JSON.parse(JSON.stringify(await plugin.getStage('game-1')))
  assert.deepEqual(projected, { enabled: true, player: '你', card: { name: 'A' }, background: '', characters: [{ name: '林曦' }], turns: [{ turn: 2, text: 't', lines: [] }] })
  assert.equal(Object.hasOwn(projected, 'music'), false)
  // The old stage's plugin views are retired: registering one is warned to the developer console once per
  // plugin, never thrown (a throw while a plugin applies fails the whole page's boot), raises no player
  // error, and nothing is registered.
  const dispose = plugin.registerStageView({ id: 'vn', label: '视觉小说', render: value => value })
  plugin.registerStageView({ id: 'vn2', label: '视觉小说', render: value => value })
  assert.equal(typeof dispose, 'function')
  assert.equal(warned.length, 1)
  assert.match(warned[0], /已停用的 registerStageView/)
  assert.deepEqual(reported, [])
  assert.equal(Object.hasOwn(ui, 'stageViews'), false)
})
test('背景音乐：同一首接着放、换曲淡入；玩家的开关记在浏览器里，关掉时不出声；插件经 playMusic 交给 Tavern', async () => {
  const code = await readFile(new URL('../tavern-plugin/src/client/features/music.js', import.meta.url), 'utf8')
  const stored = new Map(), created = []
  class Audio { constructor(url) { this.url = url; this.volume = 1; this.paused = true; created.push(this) } play() { this.paused = false; return Promise.resolve() } pause() { this.paused = true } }
  const music = vm.runInNewContext(code + '; tavernMusic', { Audio, forkStageAudio: { bind() {}, release() {}, level(element, value) { if (value !== undefined) element.volume = value; return element.volume } }, setTimeout: fn => fn(), window: { localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } } })
  const flush = () => new Promise(resolve => setImmediate(resolve))
  music.play('a.mp3', { title: '主题' })
  music.play('a.mp3', { title: '主题' })
  await flush()
  assert.equal(created.length, 1, '同一首不重新开始')
  assert.equal(created[0].volume, 0.45)
  assert.equal(music.get().track.title, '主题')
  music.setEnabled(false)
  assert.equal(created[0].paused, true)
  assert.equal(stored.get('dsh-tavern-music-enabled'), 'off')
  music.play('b.mp3')
  assert.equal(created.length, 1, '关着时换曲也不出声')
  music.setEnabled(true)
  await flush()
  assert.equal(created[1].url, 'b.mp3')
  music.stop()
  assert.equal(created[1].paused, true)
  assert.equal(music.get().track, null)

  const calls = []
  const ui = loadWith({ tavernMusic: { play: (url, options) => calls.push([url, options]), stop: () => calls.push(['stop']) } })
  ui.service.playMusic({ url: 'c.mp3', title: '夜' })
  ui.service.playMusic('')
  ui.service.stopMusic()
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['c.mp3', { title: '夜' }], ['', null], ['stop']])
})

test('watchState：订阅本插件发布的状态，发布后重新读取，内容没变不重复回调，卸载后停止', async () => {
  let wake = null, stopped = false, state = { scene: '酒馆' }
  const calls = []
  const ui = loadWith({
    rpc: async (name, args, gameId) => { calls.push([name, args, gameId]); return { data: state } },
    tavernSessionSignals: { subscribe(gameId, kind, listener) { calls.push(['subscribe', kind, gameId]); wake = listener; return () => { stopped = true } } }
  })
  const plugin = { ctx: { fiber: { name: 'director' } } }
  Object.setPrototypeOf(plugin, ui.service)
  const seen = []
  const stop = plugin.watchState('game-1', 'stage', value => seen.push(value))
  assert.throws(() => plugin.watchState('game-1', 'Bad Name', () => {}), /name/)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(calls[0], ['subscribe', 'plugin-state:director:stage', 'game-1'])
  assert.equal(JSON.stringify(calls[1]), JSON.stringify(['pluginState', { plugin: 'director', name: 'stage' }, 'game-1']))
  wake()
  await new Promise(resolve => setTimeout(resolve, 0))
  state = { scene: '街道' }
  wake()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(JSON.stringify(seen), JSON.stringify([{ scene: '酒馆' }, { scene: '街道' }]))
  stop()
  assert.equal(stopped, true)
})

test('状态分节与正文视图：注册校验；正文视图拿到 Tavern 自己的渲染作 children，返回 null 时用内置；状态页列出插件分节和正文样式选择', () => {
  const ui = loadWith({})
  const plugin = { ctx: { fiber: { name: 'bubbles' } } }
  Object.setPrototypeOf(plugin, ui.service)
  let input = null
  plugin.registerTurnView({ id: 'bubble', label: '气泡', render: value => { input = value; return value.settled ? ['wrapped', value.children] : null } })
  plugin.registerStatusSection({ id: 'scene', title: '当前场景', render: ({ gameId }) => 'scene:' + gameId })
  const disposeLeading = plugin.registerStatusSection({ id: 'leading', title: '总览', placement: 'beforeGuide', render: ({ gameId }) => 'overview:' + gameId })
  plugin.registerStatusSection({ id: 'hidden', title: '隐藏标题', placement: 'afterGuide', render: () => null })
  assert.equal(plugin.capabilities.statusSectionPlacement, 1)
  for (const placement of ['beforeMvu', '', null, 1]) {
    assert.throws(() => plugin.registerStatusSection({ id: 'invalid', title: '总览', placement, render() {} }), { name: 'TypeError', message: /placement/ })
  }
  assert.throws(() => plugin.registerStatusSection({ id: 'scene', title: '重复', placement: 'beforeGuide', render() {} }), /已注册/)
  assert.throws(() => plugin.registerTurnView({ id: 'bubble', label: '重复', render() {} }), /已注册/)
  assert.throws(() => plugin.registerStatusSection({ id: 'Bad', title: 'x', render() {} }), /id/)
  assert.throws(() => plugin.registerStatusSection({ id: 'x', title: '', render() {} }), /title/)

  const start = source.indexOf('const TAVERN_VIEW_BUILTIN')
  const code = source.slice(start, source.indexOf('function useTavernUiExtensions()', start))
  const h = (type, props, ...children) => ({ type, props, children: children.flat() })
  const stored = new Map()
  const view = vm.runInNewContext(code + '; ({ useTavernTurnView, tavernTurnViewElement, TavernPluginTurnViewSwitch, TavernPluginStatusSections })', {
    React: { createElement: h, Fragment: 'Fragment', useState: init => [typeof init === 'function' ? init() : init, () => {}], useRef: current => ({ current }), useLayoutEffect() {} },
    useTavernUiExtensions() {}, useTavernCardPluginScopes() { return {} }, tavernPluginAllowed: (_owner, gameId) => gameId === 'game-1', tavernUiExtensions: ui, tavernPluginBoundary: () => 'Boundary',
    window: { localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } }
  })
  const choice = view.useTavernTurnView('game-1')
  assert.equal(choice.view.label, '气泡')
  const tree = view.tavernTurnViewElement(choice, { gameId: 'game-1', turn: 3, settled: true, streaming: false, text: 't', lines: [] }, 'tavern-body')
  assert.equal(tree.type, 'Boundary')
  const inner = tree.children[0]
  const result = inner.type(inner.props)
  assert.equal(result[0], 'wrapped')
  assert.equal(input.children.children[0], 'tavern-body', 'children 是 Tavern 自己的渲染')
  const streaming = view.tavernTurnViewElement(choice, { settled: false }, 'tavern-body')
  assert.equal(streaming.children[0].type(streaming.children[0].props).children[0], 'tavern-body', '返回 null 时用内置')
  assert.equal(view.tavernTurnViewElement(null, {}, 'tavern-body'), 'tavern-body')

  const turnSwitch = view.TavernPluginTurnViewSwitch({ sessionId: 'game-1' })
  assert.equal(turnSwitch.children[0].children[0], '正文样式')
  const leading = () => view.TavernPluginStatusSections({ sessionId: 'game-1', placement: 'beforeGuide' }).children
  assert.equal(leading().length, 1)
  const [overview] = leading()[0].children
  assert.equal(overview.type(overview.props).children[1], 'overview:game-1')
  assert.equal(view.TavernPluginStatusSections({ sessionId: 'game-2', placement: 'beforeGuide' }).children.length, 0)
  disposeLeading()
  assert.equal(leading().length, 0)
  const trailing = view.TavernPluginStatusSections({ sessionId: 'game-1', placement: 'afterGuide' }).children
  assert.equal(trailing.length, 2)
  const [sectionBoundary, hiddenBoundary] = trailing
  const content = sectionBoundary.children[0]
  const section = content.type(content.props)
  assert.equal(section.children[0].children[0], '当前场景')
  assert.equal(section.children[1], 'scene:game-1')
  assert.equal(hiddenBoundary.children[0].type(hiddenBoundary.children[0].props), null)

  plugin.registerTurnView({ id: 'after', label: '附加内容', placement: 'after', render: value => {
    assert.equal(value.children, null)
    return '附加正文'
  } })
  choice.choose('dsh-tavern:builtin')
  const builtin = view.useTavernTurnView('game-1')
  assert.equal(builtin.view, null)
  assert.deepEqual(Array.from(builtin.views, entry => entry.label), ['气泡'])
  const appended = view.tavernTurnViewElement(builtin, { gameId: 'game-1', turn: 3, settled: true }, 'tavern-body')
  const [body, after] = appended.children
  assert.equal(body, 'tavern-body')
  assert.equal(after.type, 'Boundary')
  assert.equal(after.children[0].type(after.children[0].props), '附加正文')
})

test('舞台设置页 registerStageSettings：注册校验；只列出这局可用插件的页，按注册顺序；页在插件自己的边界里拿到 gameId、compact 和 Items；卸载后移除', () => {
  const ui = loadWith({})
  const owner = name => { const plugin = { ctx: { fiber: { name } } }; Object.setPrototypeOf(plugin, ui.service); return plugin }
  const card = owner('dsh-card-werewolf'), other = owner('dsh-card-other')
  const render = props => 'page:' + props.gameId + ':' + props.compact + ':' + props.Items
  const stop = card.registerStageSettings({ id: 'game', title: ' 狼人杀 ', render })
  other.registerStageSettings({ id: 'game', title: '别的卡', render() {} })
  assert.throws(() => card.registerStageSettings({ id: 'game', title: '重复', render() {} }), /已注册/)
  assert.throws(() => card.registerStageSettings({ id: 'Bad', title: 'x', render() {} }), /id/)
  assert.throws(() => card.registerStageSettings({ id: 'x', title: '一二三四五六七八九十一二三', render() {} }), /title/)
  assert.throws(() => card.registerStageSettings({ id: 'x', title: 'x' }), /render/)

  const start = source.indexOf('function useTavernStagePluginSettings')
  const code = source.slice(start, source.indexOf('async function findTavernStagePluginPanel', start))
  const h = (type, props, ...children) => ({ type, props, children: children.flat() })
  const view = vm.runInNewContext(code + '; ({ useTavernStagePluginSettings, TavernStagePluginSettings })', {
    React: { createElement: h }, useTavernUiExtensions() {}, tavernUiExtensions: ui, tavernPluginBoundary: () => 'Boundary',
    tavernPluginAllowed: (plugin, gameId) => plugin === 'dsh-card-werewolf' && gameId === 'wolf-game'
  })
  assert.deepEqual(JSON.parse(JSON.stringify(view.useTavernStagePluginSettings('wolf-game'))), [{ key: 'dsh-card-werewolf:game', title: '狼人杀' }])
  assert.deepEqual(JSON.parse(JSON.stringify(view.useTavernStagePluginSettings('story-game'))), [], '别的局没有这张卡的页')
  const page = view.TavernStagePluginSettings({ sessionId: 'wolf-game', pageKey: 'dsh-card-werewolf:game', compact: true, Items: 'Items', fallback: 'broke' })
  assert.equal(page.type, 'Boundary')
  assert.equal(page.props.owner, 'dsh-card-werewolf')
  assert.equal(page.props.fallback, 'broke')
  assert.equal(page.children[0].type(page.children[0].props), 'page:wolf-game:true:Items')
  assert.equal(view.TavernStagePluginSettings({ sessionId: 'story-game', pageKey: 'dsh-card-werewolf:game' }), null)
  stop()
  assert.deepEqual(JSON.parse(JSON.stringify(view.useTavernStagePluginSettings('wolf-game'))), [])
})
test('消息按钮：when 拿得到这条消息的正文，可以只在合适的消息下显示', () => {
  const start = source.indexOf('function TavernPluginActionButtons(props)')
  const code = source.slice(start, source.indexOf('function TavernPluginComposerActions(', start))
  const seen = []
  const actions = [{ owner: 'card', id: 'accept', label: '接受剧情对战', when: context => { seen.push(context); return !/【进入本轮战斗】/.test(context.text) }, run() {} }]
  const h = (type, props, ...children) => ({ type, props, children: children.flat() })
  const view = vm.runInNewContext(code + '; ({ TavernPluginActionButtons, TavernPluginMessageActions })', {
    tavernModernUi: { UI: { Inline: 'div', Button: 'button' } },
    React: { createElement: h, useState: init => [init, () => {}] }, useTavernUiExtensions() {}, tavernPluginAllowed: () => true,
    tavernUiExtensions: { messageActions: () => actions }, tavernErrorHub: { report() {} }
  })
  const render = text => { const outer = view.TavernPluginMessageActions({ sessionId: 'game-1', turn: 2, settled: true, text }); return outer && outer.type(outer.props) }
  assert.equal(render('小茂向你发起挑战。\n【进入本轮战斗】'), null)
  assert.equal(render('小茂说：来比一场吧。').children[0].children[0], '接受剧情对战')
  assert.deepEqual(JSON.parse(JSON.stringify(seen.at(-1))), { gameId: 'game-1', turn: 2, settled: true, text: '小茂说：来比一场吧。' })
})

test('replyStates 仅保留有界数量的无订阅空闲会话，不随切换对话无限累积', () => {
  const ui = loadWith({ tavernSessionSignals: { subscribe() { return () => {} } } })
  const plugin = { ctx: { fiber: { name: 'reply-watcher' } } }
  Object.setPrototypeOf(plugin, ui.service)
  const seen = []
  const stop = plugin.watchReply('watched-session', state => seen.push(state))
  ui.publishReply({ sessionId: 'watched-session', mode: 'play', turn: 1, text: '首轮正文', streaming: false, busy: false })
  for (let i = 1; i <= 25; i += 1) {
    ui.publishReply({ sessionId: 'idle-' + i, mode: 'play', turn: i, text: '正文-' + i, streaming: false, busy: false })
  }
  const probe = []
  const stopWatchedAgain = plugin.watchReply('watched-session', state => probe.push(state))
  assert.equal(probe.at(-1)?.text, '首轮正文', '有订阅者的会话状态不得被逐出')
  const evictedProbe = []
  const stopOldIdle = plugin.watchReply('idle-1', state => evictedProbe.push(state))
  assert.equal(evictedProbe.at(-1)?.text, '', '超出上限的最老空闲会话回复缓存应已被淘汰')
  const recentProbe = []
  const stopRecentIdle = plugin.watchReply('idle-25', state => recentProbe.push(state))
  assert.equal(recentProbe.at(-1)?.text, '正文-25', '最近切过的空闲会话仍保留在有界缓存内')
  stop()
  stopWatchedAgain()
  stopOldIdle()
  stopRecentIdle()
})

test('内置插件专属图标表与 registerPanel({ icon })：9 个内置插件各具独立图标并支持自定义 icon', () => {
  const iconsStart = source.indexOf('const TAB_ICONS = {')
  const iconsEnd = source.indexOf('const SETTINGS_NAV_ICONS = {', iconsStart)
  assert.ok(iconsStart >= 0 && iconsEnd > iconsStart)
  const h = (type, props, ...children) => ({ type, props, children })
  const icons = vm.runInNewContext(
    source.slice(iconsStart, iconsEnd) + '; ({ builtinPluginIconPath, pluginTabIconPath, tabPathIcon, renderPluginGlyph })',
    { React: { createElement: h }, DshUi: {}, tavernModernUi: { UI } }
  )

  const expectedBuiltins = [
    'dsh-tavern-plot-compass',
    'dsh-tavern-narrative-damper',
    'dsh-tavern-fate-dice',
    'dsh-tavern-story-director',
    'dsh-tavern-audiobook',
    'dsh-tavern-achievements',
    'dsh-tavern-STcontext',
    'dsh-tavern-style-recall',
    'dsh-tavern-image',
    'dsh-tavern-memory-book'
  ]
  const paths = expectedBuiltins.map(name => icons.builtinPluginIconPath(name))
  assert.ok(paths.every(p => typeof p === 'string' && p.length > 10), '10 个内置插件都应有非空专属 SVG path')
  assert.equal(new Set(paths).size, expectedBuiltins.length, '10 个内置插件图标 path 必须互不重复')
  assert.equal(icons.builtinPluginIconPath('dsh-tavern-adventure-medal'), icons.builtinPluginIconPath('dsh-tavern-achievements'), '成就旧包名应映射到成就图标')
  assert.equal(icons.builtinPluginIconPath('dsh-tavern-comfy'), icons.builtinPluginIconPath('dsh-tavern-image'), '配图旧包名应映射到配图图标')
  assert.notEqual(
    icons.builtinPluginIconPath('dsh-tavern-image', 'character-history'),
    icons.builtinPluginIconPath('dsh-tavern-image'),
    '角色历史子面板应使用专属肖像画框图标'
  )
  assert.equal(
    icons.pluginTabIconPath('tavern-plugin:dsh-tavern-story-director:director'),
    icons.builtinPluginIconPath('dsh-tavern-story-director'),
    '侧栏 tabId 应反查到对应的内置插件图标'
  )
  const genericGlyph = icons.renderPluginGlyph('third-party-plugin', 19)
  assert.equal(genericGlyph.children[0].props.d, UI.iconPath('puzzle'), '未知第三方插件列表图标回落到通用拼图')

  // 验证 registerPanel 优先级：自定义函数 > 自定义 path > 内置专属图标 > 宿主默认图标
  const ui = load({
    TypeError,
    DshUi: { IconCordisPluginOutline14: 'HostPluginIcon' },
    builtinPluginIconPath: icons.builtinPluginIconPath,
    tabPathIcon: icons.tabPathIcon
  })
  const tabs = new Map()
  ui.attachHost({ betterSidebar: { registerTab(tab) { tabs.set(tab.id, tab); return () => tabs.delete(tab.id) } } })
  const makePlugin = name => Object.assign(Object.create(ui.service), { ctx: { fiber: { name } } })

  makePlugin('dsh-tavern-fate-dice').registerPanel({ id: 'fate-dice', title: '命运之骰', render() {} })
  const diceSvg = tabs.get('tavern-plugin:dsh-tavern-fate-dice:fate-dice').icon(20)
  assert.equal(diceSvg.type, 'svg')
  assert.equal(diceSvg.props.width, 20)
  assert.equal(diceSvg.children[0].props.d, icons.builtinPluginIconPath('dsh-tavern-fate-dice'))

  makePlugin('dsh-tavern-image').registerPanel({ id: 'character-history', title: '角色历史', render() {} })
  const charHistSvg = tabs.get('tavern-plugin:dsh-tavern-image:character-history').icon(18)
  assert.equal(charHistSvg.children[0].props.d, icons.builtinPluginIconPath('dsh-tavern-image', 'character-history'))

  makePlugin('custom-path').registerPanel({ id: 'p1', title: '路径图标', icon: 'M4 4h16v16H4z', render() {} })
  assert.equal(tabs.get('tavern-plugin:custom-path:p1').icon(16).children[0].props.d, 'M4 4h16v16H4z')

  makePlugin('custom-fn').registerPanel({ id: 'p2', title: '函数图标', icon: size => 'fn:' + size, render() {} })
  assert.equal(tabs.get('tavern-plugin:custom-fn:p2').icon(22), 'fn:22')

  makePlugin('plain-third-party').registerPanel({ id: 'p3', title: '默认图标', render() {} })
  assert.equal(tabs.get('tavern-plugin:plain-third-party:p3').icon(16).type, 'HostPluginIcon')

  for (const bad of ['', '   ', 123, {}, null]) {
    assert.throws(() => makePlugin('bad-icon').registerPanel({ id: 'x', title: '错', icon: bad, render() {} }), TypeError)
  }
})

test('registerModeLauncher：按插件与任务 id 注册和注销顶层模式启动器', () => {
  const ui = load()
  const plugin = name => Object.assign(Object.create(ui.service), { ctx: { fiber: { name } } })
  assert.throws(() => plugin('reader').registerModeLauncher({ id: 'Bad', open() {} }), /id/)
  assert.throws(() => plugin('reader').registerModeLauncher({ id: 'reading' }), /open/)
  const open = () => {}
  const dispose = plugin('dsh-tavern-novel-reader').registerModeLauncher({ id: 'reading', open })
  assert.equal(ui.modeLauncher('dsh-tavern-novel-reader/reading')?.open, open)
  assert.throws(() => plugin('dsh-tavern-novel-reader').registerModeLauncher({ id: 'reading', open }), /已注册/)
  dispose()
  assert.equal(ui.modeLauncher('dsh-tavern-novel-reader/reading'), null)
})

test('registerScriptReaderExtension 与 openPanel meta 透传', async () => {
  const ui = load()
  const opened = []
  ui.attachPanelOpener((tabId, sessionId, meta) => { opened.push([tabId, sessionId, meta]); return true })
  const plugin = name => Object.assign(Object.create(ui.service), { ctx: { fiber: { name } } })
  assert.throws(() => plugin('reader').registerScriptReaderExtension({ id: 'Bad', render() {} }), /id/)
  assert.throws(() => plugin('reader').registerScriptReaderExtension({ id: 'bar' }), /render/)
  const render = () => null
  const dispose = plugin('dsh-tavern-novel-reader').registerScriptReaderExtension({ id: 'bar', render })
  assert.equal(ui.scriptReaderExtensions().length, 1)
  assert.equal(ui.scriptReaderExtensions()[0].render, render)
  assert.throws(() => plugin('dsh-tavern-novel-reader').registerScriptReaderExtension({ id: 'bar', render }), /已注册/)
  await plugin('dsh-tavern-novel-reader').openPanel('dsh-tavern:resources', 'sess-1', { scriptPath: 'sources/a.txt', read: true, page: 2 })
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['dsh-tavern:resources', 'sess-1', { scriptPath: 'sources/a.txt', read: true, page: 2 }]])
  await assert.rejects(() => plugin('dsh-tavern-novel-reader').openPanel('dsh-tavern:resources', 'sess-1', 'bad'), /meta/)
  dispose()
  assert.equal(ui.scriptReaderExtensions().length, 0)
})
