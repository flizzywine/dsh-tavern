import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {createStageStatusPanel} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/status-panel.cjs')

const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)) }
const HTML = '<div id="hp">体力</div><script>DshCardPage.onData(d=>document.getElementById("hp").textContent=d.ledger.hp)</script>'
const PAGE = {id: 'status', label: '小夜的状态', size: 'window', html: HTML, figures: [{name: '小夜', emotion: '开心'}], card: {name: '小夜大小姐'}, preload: [], data: {ledger: {hp: 3}}}

function harness({page = PAGE, pages = {pages: [], fresh: false}, failRead = false, options = {}, windowExtra = {}, place = null} = {}) {
  const calls = [], frames = [], lifecycles = [], fills = []
  const messageListeners = new Set()
  let notify = null
  const document = {createElement: () => {
    const attributes = new Map(), listeners = {}
    const contentWindow = {posted: [], postMessage(message) { contentWindow.posted.push(message) }, addEventListener() {}}
    const frame = {isConnected: false, attributes, listeners, contentWindow, style: {},
      setAttribute: (name, value) => attributes.set(name, String(value)), getAttribute: name => attributes.has(name) ? attributes.get(name) : null,
      removeAttribute: name => attributes.delete(name), addEventListener: (name, fn) => { listeners[name] = fn }, remove() { frame.isConnected = false }}
    frames.push(frame)
    return frame
  }}
  const host = {appendChild: frame => { frame.isConnected = true }}
  const window = {console, getComputedStyle: () => ({getPropertyValue: () => ''}),
    addEventListener: (type, fn) => { if (type === 'message') messageListeners.add(fn) },
    removeEventListener: (type, fn) => { if (type === 'message') messageListeners.delete(fn) }, ...windowExtra}
  const rpc = (method, args, sessionId) => {
    calls.push({method, args, sessionId})
    if (method === 'readCardPage') return failRead ? Promise.reject(new Error('坏了')) : Promise.resolve({ok: true, page: page && (args.withHtml ? page : {...page, html: undefined, data: {ledger: {hp: 2}}})})
    if (method === 'readCardPages') return Promise.resolve({ok: true, ...pages})
    if (method === 'locateCardPageAsset') return Promise.resolve({ok: true, place: [].concat(place || []).find(item => item.id === args.ref.id) || null})
    return Promise.reject(new Error('unexpected ' + method))
  }
  const createCardFrame = props => {
    const lifecycle = {props, updates: [], refs: [], stopped: 0}
    const descriptor = {token: 'doc-' + lifecycles.length, html: '<!doctype html>' + props.content, trustedCardMode: props.trustedCardMode, ref: node => lifecycle.refs.push(node)}
    Object.assign(lifecycle, {update: next => lifecycle.updates.push(next), snapshot: () => ({visibleDocument: descriptor, pendingDocument: null, height: 0}),
      start: () => () => { lifecycle.stopped++ }})
    lifecycles.push(lifecycle)
    return lifecycle
  }
  const panels = createStageStatusPanel({React: {}, window, document, rpc,
    signals: {subscribe: (_, fn) => { notify = fn; return () => { notify = null } }},
    themeTokens: () => ({accent: '#ff0000'}), createCardFrame, packService: () => null,
    fillInput: (sessionId, text) => fills.push([sessionId, text]), ...options})
  const send = (source, method, args = {}) => {
    const token = /var token="([^"]+)"/.exec(lifecycles[0].props.content)[1]
    for (const fn of [...messageListeners]) fn({source, data: {type: 'dsh-card-page-call', token, requestId: 'r-' + method, method, args}})
  }
  return {panels, host, calls, frames, lifecycles, fills, messageListeners, send, signal: () => notify?.()}
}
const openPage = (h, extra = {}) => h.panels.open({sessionId: 's1', page: 'status', trustedCardMode: true, host: () => h.host, onClose() {}, onState() {}, onAction() {}, ...extra})
const responses = frame => frame.contentWindow.posted.filter(message => message.type === 'dsh-card-page-response')

test('a card page shows a toast only in its own game', async t => {
  const shown = []
  const h = harness({options: {toast: (sessionId, args) => {
    shown.push([sessionId, args])
    return {shown: true}
  }}})
  const page = openPage(h)
  t.after(() => page.dispose())
  await settle()
  const frame = h.frames[0]
  h.send(frame.contentWindow, 'toast', {text: 'Saved', type: 'success', tag: 'save', sessionId: 'other'})
  await settle()
  assert.deepEqual(shown, [['s1', {text: 'Saved', type: 'success', tag: 'save'}]])
  assert.deepEqual(responses(frame).at(-1).result, {shown: true})
})

test('a shown card page opens its available plugin panel in the current game', async () => {
  const requests = [], selections = []
  const h = harness({options:{findPluginPanel:async (...ref) => {
    requests.push(ref)
    return ref[1] === 'travel' ? {title:'旅行与牌桌', size:'full'} : null
  }}})
  const page = openPage(h, {onPluginPanel: value => selections.push(value), pluginPanelShowing: () => selections.length > 0})
  await settle()
  const frame = h.frames[0]
  frame.listeners.load()
  h.send(frame.contentWindow, 'openPluginPanel', {plugin:'unrelated', panelId:'table'})
  await settle()
  assert.equal(responses(frame).at(-1).ok,false)
  h.send(frame.contentWindow, 'openPluginPanel', {plugin:'travel', panelId:'table', sessionId:'another-game'})
  await settle()
  assert.deepEqual(requests.at(-1), ['s1', 'travel', 'table'])
  assert.deepEqual(selections, [{plugin:'travel', id:'table', title:'旅行与牌桌', size:'full'}])
  assert.deepEqual(responses(frame).at(-1).result, {opened:true})
  h.send(frame.contentWindow, 'title', {text:'旅行'})
  await settle()
  assert.deepEqual(responses(frame).at(-1).result, {title:'旅行'})
  h.send(frame.contentWindow, 'fillInput', {text:'旅行'})
  await settle()
  assert.equal(responses(frame).at(-1).ok, false)
  assert.deepEqual(h.fills, [])
  page.dispose()
})

// A small React stand-in: effects run during render, their cleanups are kept, refs are plain objects.
function fakeReact(stateOverride, pluginPanel = null) {
  const cleanups = []
  return {cleanups, React: {createElement: (type, props, ...children) => ({type, props: props || {}, children: children.flat()}),
    useRef: value => ({current: value ?? null}), useState: initial => [initial === null ? pluginPanel : stateOverride ?? initial, () => {}],
    useMemo: fn => fn(), useEffect: fn => { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) }}}
}
const find = (node, test) => !node || typeof node !== 'object' ? null : test(node) ? node : node.children.reduce((hit, child) => hit || find(child, test), null)
const text = node => !node ? '' : typeof node === 'string' ? node : node.children.map(text).join('')

test('a shared plugin panel receives the host page ID for each card page', () => {
  const PluginPanel = () => null
  const {React} = fakeReact(null, {plugin: 'travel', id: 'journal', title: '旅程'})
  const h = harness({options: {React, PluginPanel}})
  for (const stagePageId of ['quests', 'inventory']) {
    const tree = h.panels.Overlay({sessionId: 's1', pageId: stagePageId, onClose() {}})
    const {stage, ...props} = find(tree, node => node.type === PluginPanel).props
    assert.deepEqual(props, {sessionId: 's1', plugin: 'travel', id: 'journal', stagePageId})
    // the stage the panel's render gets (stage.borrow, stage.setScene: references/plugin-stage.md)
    assert.deepEqual([Object.isFrozen(stage), typeof stage.borrow, typeof stage.setScene], [true, 'function', 'function'])
  }
  h.panels.dispose()
})

test('stage plugin panels default to a window and can fill the stage with a labeled exit', () => {
  const PluginPanel = () => null
  for (const [size, expected] of [[undefined, 'window'], ['full', 'full']]) {
    const {React, cleanups} = fakeReact(null, {plugin:'travel', id:'table', title:'牌桌', size})
    const h = harness({options: {React, PluginPanel}})
    const tree = h.panels.Overlay({sessionId:'s1', pageId:'inventory', size:'full', label:'道具', onClose() {}})
    assert.equal(tree.props['data-size'], expected)
    assert.equal(find(tree, node => node.props?.role === 'dialog').props['aria-label'], '牌桌')
    assert.equal(find(tree, node => node.props?.className === 'fork-gal-status-close').props['aria-label'], '返回道具')
    cleanups.forEach(cleanup => cleanup())
    h.panels.dispose()
  }
})

test('title(text) sets the sheet title over the declared label, empty gives the label back', async () => {
  const h = harness()
  const states = []
  const page = openPage(h, {onState: next => states.push(next)})
  await settle()
  const source = h.frames[0].contentWindow
  h.send(source, 'title', {text: '  人物档案·小林  '})
  await settle()
  assert.deepEqual([states.at(-1).title, states.at(-1).label, states.at(-1).phase], ['人物档案·小林', PAGE.label, 'ready'])
  assert.deepEqual(responses(h.frames[0]).at(-1).result, {title: '人物档案·小林'})
  h.send(source, 'title', {text: ''})
  await settle()
  assert.equal(states.at(-1).title, '')
  assert.match(h.lifecycles[0].props.content, /title:function\(text,options\)\{var o=options\|\|\{\};return call\("title"/)
  // the sheet shows it
  const {React} = fakeReact({phase: 'ready', label: PAGE.label, title: '人物档案·小林', size: 'window', figures: [], shown: true})
  const panels = createStageStatusPanel({React, window: {console, addEventListener() {}, removeEventListener() {}}, document: {}, rpc: () => new Promise(() => {}), signals: {subscribe: () => () => {}}})
  const tree = panels.Overlay({sessionId: 's1', pageId: 'status', label: PAGE.label, onClose() {}})
  assert.equal(text(find(tree, node => node.props.className === 'fork-gal-status-title')), '人物档案·小林')
  panels.dispose()
  page.dispose()
})

test('title(text, {menu, selected}) makes the title a switch in the same line as the ×; a pick reaches the shown page', async () => {
  const h = harness()
  const states = []
  const page = openPage(h, {onState: next => states.push(next)})
  await settle()
  const frame = h.frames[0], source = frame.contentWindow
  frame.listeners.load()
  h.send(source, 'title', {text: '特工档案·高坂月', menu: ['高坂月', ' 二阶堂希罗 ', '樱羽艾玛'], selected: 0})
  await settle()
  assert.deepEqual([states.at(-1).title, states.at(-1).titleMenu], ['特工档案·高坂月', {items: ['高坂月', '二阶堂希罗', '樱羽艾玛'], selected: 0}])
  page.chooseTitle(2)
  assert.deepEqual(source.posted.filter(m => m.type === 'dsh-card-page-title-menu').map(({index, text}) => [index, text]), [[2, '樱羽艾玛']])
  page.chooseTitle(9)
  assert.equal(source.posted.filter(m => m.type === 'dsh-card-page-title-menu').length, 1, 'no such view, nothing sent')
  // a wrong menu is refused with the way to write it, and the title stays as it was
  for (const args of [{menu: []}, {menu: ['一', ''], selected: 0}, {menu: ['一', '二'], selected: 2}, {menu: ['一', '二']}, {menu: '一'}]) {
    h.send(source, 'title', {text: '特工档案', ...args})
    await settle()
    assert.match(responses(frame).at(-1).error, /menu 要写 1 到 12 项/)
  }
  assert.equal(states.at(-1).title, '特工档案·高坂月')
  // a plain title() drops the menu
  h.send(source, 'title', {text: '特工档案·高坂月'})
  await settle()
  assert.equal(states.at(-1).titleMenu, null)
  assert.match(h.lifecycles[0].props.content, /onTitleMenu:function\(fn\)/)
  page.dispose()
  // the sheet: two or more views → the title is a button with an arrow opening a menu; one view → the plain title
  for (const [items, switches] of [[['高坂月', '二阶堂希罗'], true], [['高坂月'], false]]) {
    const {React} = fakeReact({phase: 'ready', label: PAGE.label, title: '特工档案·高坂月', titleMenu: {items, selected: 0}, size: 'window', figures: [], shown: true})
    const panels = createStageStatusPanel({React, window: {console, addEventListener() {}, removeEventListener() {}}, document: {}, rpc: () => new Promise(() => {}), signals: {subscribe: () => () => {}}})
    const tree = panels.Overlay({sessionId: 's1', pageId: 'status', label: PAGE.label, onClose() {}})
    const head = find(tree, node => node.props?.className === 'fork-gal-status-head')
    const sw = find(head, node => typeof node.type === 'function' && node.type.name === 'TitleMenu')
    assert.equal(Boolean(sw), switches)
    assert.ok(find(head, node => node.props?.className === 'fork-gal-status-close'), 'the × stays in the same head')
    if (sw) {
      assert.deepEqual([sw.props.title, sw.props.menu.items], ['特工档案·高坂月', items])
      // drawn closed (a React stand-in with no state override)
      const closed = createStageStatusPanel({React: fakeReact().React, window: {console, addEventListener() {}, removeEventListener() {}}, document: {addEventListener() {}, removeEventListener() {}}, rpc: () => new Promise(() => {}), signals: {subscribe: () => () => {}}})
      const button = closed.TitleMenu(sw.props)
      closed.dispose()
      const title = find(button, node => node.props?.className === 'fork-gal-status-title')
      assert.deepEqual([title.type, title.props['aria-haspopup'], title.props['aria-expanded']], ['button', 'menu', 'false'])
      assert.ok(find(title, node => node.props?.className === 'fork-gal-status-caret'))
    } else assert.equal(text(find(head, node => node.props?.className === 'fork-gal-status-title')), '特工档案·高坂月')
    panels.dispose()
  }
})

test('an entry page draws no chrome (data-bare) until its document is shown, or its read comes back empty or failed', () => {
  for (const [entry, phase, shown, bare] of [[true, 'loading', false, true], [true, 'ready', false, true], [true, 'ready', true, false],
    [true, 'empty', false, false], [true, 'error', false, false], [false, 'loading', false, false], [false, 'ready', false, false]]) {
    const {React} = fakeReact({phase, label: '标题', size: 'full', figures: [], shown})
    const panels = createStageStatusPanel({React, window: {console, addEventListener() {}, removeEventListener() {}}, document: {}, rpc: () => new Promise(() => {}), signals: {subscribe: () => () => {}}})
    const tree = panels.Overlay({sessionId: 's1', pageId: 'title', label: '标题', size: 'full', entry, onClose() {}})
    assert.equal(tree.props['data-bare'], bare ? '' : undefined, JSON.stringify({entry, phase, shown}))
    panels.dispose()
  }
})

test('store keeps a page\'s small values per game (save) and per card (card), checked where the request enters', async () => {
  const items = new Map()
  const storage = {getItem: name => items.has(name) ? items.get(name) : null, setItem: (name, value) => items.set(name, String(value)), removeItem: name => items.delete(name)}
  const h = harness({page: {...PAGE, card: {name: '跑团卡', key: 'cards/trpg'}}, options: {storage: () => storage}})
  const page = openPage(h)
  await settle()
  const source = h.frames[0].contentWindow
  const ask = async (method, args) => { h.send(source, method, args); await settle(); return responses(h.frames[0]).at(-1) }
  assert.match(h.lifecycles[0].props.content, /store:Object\.freeze\(\{get:function\(scope,key\)/)
  assert.deepEqual((await ask('storeGet', {scope: 'save', key: 'agentId'})).result, null)
  assert.deepEqual((await ask('storeSet', {scope: 'save', key: 'agentId', value: '3330333'})).result, {saved: true})
  assert.deepEqual((await ask('storeSet', {scope: 'card', key: 'agentId', value: {typed: '1234567'}})).result, {saved: true})
  assert.equal((await ask('storeGet', {scope: 'save', key: 'agentId'})).result, '3330333')
  assert.deepEqual((await ask('storeGet', {scope: 'card', key: 'agentId'})).result, {typed: '1234567'})
  assert.deepEqual(JSON.parse(items.get('dsh-tavern:card-page-store:save:s1')), {agentId: '3330333'})
  assert.deepEqual(JSON.parse(items.get('dsh-tavern:card-page-store:card:cards/trpg')), {agentId: {typed: '1234567'}})
  // null forgets the key; an empty scope leaves nothing behind
  await ask('storeSet', {scope: 'save', key: 'agentId', value: null})
  assert.equal(items.has('dsh-tavern:card-page-store:save:s1'), false)
  // the page is told what to fix
  assert.match((await ask('storeSet', {scope: 'chat', key: 'a', value: 1})).error, /save（这一局）或 card（这张卡）/)
  assert.match((await ask('storeSet', {scope: 'save', key: 'bad key', value: 1})).error, /字母、数字/)
  assert.match((await ask('storeSet', {scope: 'save', key: 'big', value: 'x'.repeat(5000)})).error, /4 KiB/)
  for (let i = 0; i < 32; i++) await ask('storeSet', {scope: 'card', key: 'k' + i, value: i})
  assert.match((await ask('storeSet', {scope: 'card', key: 'one-more', value: 1})).error, /最多 32 个键/)
  page.dispose()
})

test('sound({kind:"sfx", id}) plays one of the card\'s own SE through the stage SE player', async () => {
  const played = [], leases = []
  const h = harness({place: {id: 'stamp-rubber', packId: 'pack-1', hash: 'h1'},
    windowExtra: {fetch: async url => ({ok: true, blob: async () => ({url})}), URL: {createObjectURL: blob => 'blob:' + blob.url, revokeObjectURL() {}}},
    options: {sfx: {play: (...args) => { played.push(args); return Promise.resolve() }},
      packService: () => ({leaseMedia: async ref => { leases.push(ref); return {url: '/lease/t/media', ticket: 't'} }, releaseLease() {}})}})
  const page = openPage(h)
  await settle()
  const source = h.frames[0].contentWindow
  const ask = async args => { h.send(source, 'sound', args); await settle(); return responses(h.frames[0]).at(-1) }
  assert.match(h.lifecycles[0].props.content, /typeof name==="object"\?\{ref:\{kind:name\.kind,id:name\.id/)
  assert.deepEqual((await ask({ref: {kind: 'sfx', id: 'stamp-rubber'}})).result, {played: true})
  assert.deepEqual((await ask({ref: {kind: 'sfx', id: 'stamp-rubber'}})).result, {played: true})
  assert.deepEqual(leases, [{packId: 'pack-1', hash: 'h1'}]) // fetched once, the URL is kept for the page
  assert.deepEqual(played.map(args => args.slice(0, 3)), [['blob:/lease/t/media', 'card-page:sfx:stamp-rubber', {kind: 'sfx', id: 'stamp-rubber'}], ['blob:/lease/t/media', 'card-page:sfx:stamp-rubber', {kind: 'sfx', id: 'stamp-rubber'}]])
  assert.match((await ask({ref: {kind: 'music', id: 'x'}})).error, /\{kind: "sfx", id\}/)
  assert.match((await ask({ref: {kind: 'sfx', id: 'missing'}})).error, /本卡的素材包里没有 sfx \/ missing/)
  page.dispose()
})
test('a skin\'s performance page sounds its skin\'s own assets (sound({skin})), never the card\'s SE', async () => {
  const played = [], fetched = []
  const h = harness({windowExtra: {fetch: async url => { fetched.push(url); return {ok: true, blob: async () => ({url})} }, URL: {createObjectURL: blob => 'blob:' + blob.url, revokeObjectURL() {}}},
    options: {sfx: {play: (...args) => { played.push(args); return Promise.resolve() }}}})
  const page = openPage(h, {page: '任务报告', trustedCardMode: false, skinPage: {html: '<p>报告</p>', media: {'report-grade': 'data:audio/ogg;base64,AA'}}, perform: {cue: {action: 'settle', steps: []}, calm: false}})
  await settle()
  const source = h.frames[0].contentWindow
  const ask = async args => { h.send(source, 'sound', args); await settle(); return responses(h.frames[0]).at(-1) }
  assert.match(h.lifecycles[0].props.content, /skin:name\.skin/)
  assert.deepEqual((await ask({ref: {skin: 'report-grade'}})).result, {played: true})
  assert.deepEqual((await ask({ref: {skin: 'report-grade'}})).result, {played: true})
  assert.deepEqual(fetched, ['data:audio/ogg;base64,AA']) // read once, the URL is kept for the page
  assert.deepEqual(played.map(args => args.slice(0, 3)), [['blob:data:audio/ogg;base64,AA', 'card-page:sfx:report-grade', {skin: 'report-grade'}], ['blob:data:audio/ogg;base64,AA', 'card-page:sfx:report-grade', {skin: 'report-grade'}]])
  assert.match((await ask({ref: {skin: 'missing'}})).error, /皮肤没有素材「missing」/)
  assert.match((await ask({ref: {kind: 'sfx', id: 'stamp-rubber'}})).error, /\{skin: "素材键"\}/)
  assert.deepEqual(h.calls.filter(call => call.method !== 'readCardPages'), [], 'a skin page asks the host for nothing of the card')
  page.dispose()
})
// Two card pages a card may author: a full title page entered from text mode and a window menu page from a menu row.
const TITLE_PAGE = {...PAGE, id: 'title', label: '标题', size: 'full', html: '<button data-dsh-sound id="new">新游戏</button>', figures: []}
const MENU_PAGE = {...PAGE, id: 'menu', label: '菜单', size: 'window', html: '<button data-dsh-sound id="back">返回</button>', figures: []}

test('a page knows whether it stands in for the stage entry (data().entry)', async () => {
  for (const entry of [true, undefined]) {
    const h = harness()
    const page = openPage(h, {entry})
    await settle()
    const frame = h.frames[0]
    frame.listeners.load()
    const data = frame.contentWindow.posted.filter(message => message.type === 'dsh-card-page-data').at(-1).data
    assert.equal(data.entry, entry === true)
    assert.match(h.lifecycles[0].props.content, entry ? /"entry":true/ : /"entry":false/)
    page.dispose()
  }
})

test('page asset blobs are held under a byte budget: the oldest read is dropped and fetched again', async () => {
  const leases = [], MiB = 1024 * 1024
  const h = harness({place: [{id: 'a', packId: 'p', bundleKey: 'ka', file: 'a.bin'}, {id: 'b', packId: 'p', bundleKey: 'kb', file: 'b.bin'}],
    windowExtra: {fetch: async url => ({ok: true, blob: async () => ({url, size: 40 * MiB})})},
    options: {packService: () => ({leaseBundle: async ref => { leases.push(ref.bundleKey); return {url: '/x/lease/t/', ticket: 't'} }, releaseLease() {}})}})
  const page = openPage(h)
  await settle()
  const source = h.frames[0].contentWindow
  const read = async id => { h.send(source, 'asset', {kind: 'videos', id}); await settle() }
  await read('a'); await read('a')
  assert.deepEqual(leases, ['ka'], 'a second read of the same asset is served from the cache')
  await read('b')
  await read('a')
  assert.deepEqual(leases, ['ka', 'kb', 'ka'], '80 MiB passes the 64 MiB budget: the oldest (a) was dropped')
  page.dispose()
})