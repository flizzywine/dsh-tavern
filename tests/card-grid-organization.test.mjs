import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const source = await readFile(new URL('../tavern-plugin/src/client/card-organization.js', import.meta.url), 'utf8')

function nodes(tree) {
  return !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(nodes)]
}
const text = node => nodes(node).flatMap(item => item.children || []).filter(child => typeof child === 'string').join('')

// useLibraryOrganization rendered with stub hooks: every popup is open, so its rows are in the tree.
function harness(cards, { batch = {}, stored = new Map() } = {}) {
  const state = [], effects = [], calls = []
  let cursor = 0, first = true
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() })
  const useState = initial => {
    const index = cursor++
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
  }
  const popup = () => ({ open: true, setOpen() {}, close() {}, root: {}, trigger: {}, keys() {}, layer: (props, ...children) => h('pop', props, ...children) })
  const context = {
    React: {
      createElement: h, Fragment: 'Fragment', useState, useDeferredValue: value => value,
      useCallback: fn => fn, useMemo: fn => fn(),
      useRef: value => useState({ current: value })[0],
      useEffect: effect => { if (first) effects.push(effect) }
    },
    window: { localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } },
    useTavernConfirm: () => async () => true,
    useTavernCardGridColumns: () => [4, () => {}],
    useInlinePopup: popup, inlineMenuKeys() {},
    askTavernText: async () => null,
    EmptyState: 'EmptyState', Segmented: 'Segmented', packUi: { Glyph: 'Glyph', PackSearchBox: 'PackSearchBox' },
    notifyTavernDataChanged() {},
    rpc: async (method, input) => { calls.push({ method, input }); return { tags: ['同人', '待玩'] } }
  }
  const { useLibraryOrganization, TavernCardTagChecklist } = vm.runInNewContext(source + '; ({ useLibraryOrganization, TavernCardTagChecklist })', context)
  const render = () => { cursor = 0; const result = useLibraryOrganization(cards, false, async () => {}, error => { throw Error(error) }, batch, 'library'); first = false; return result }
  return { render, calls, stored, effects, TavernCardTagChecklist, flush: async () => { if (first) render(); effects.forEach(effect => effect()); await new Promise(resolve => setImmediate(resolve)) } }
}

const cards = [
  { path: 'a.json', name: '甲', tags: ['同人'], starred: true, importedAt: 1, lastPlayedAt: 30 },
  { path: 'b.png', name: '乙', tags: ['同人', '待玩'], importedAt: 3, lastPlayedAt: 10 },
  { path: 'c.json', name: '丙', tags: [], importedAt: 2 }
]
const pick = (ui, label) => nodes(ui.toolbar()).find(node => node.type === 'button' && node.props.role && text(node).endsWith(label))

const matchRow = (ui, value) => nodes(ui.toolbar()).find(node => node.props?.role === 'menuitemradio' && text(node).endsWith(value === 'all' ? '（且）' : '（或）'))
const match = ui => ({ props: { disabled: matchRow(ui, 'any').props.disabled, onChange: value => matchRow(ui, value).props.onClick() } })
const label = ui => text(nodes(ui.toolbar()).find(node => node.props?.className === 'dsh-tavern-card-filter-label'))

test('筛选可勾多项，或/且把所有勾上的条件组合起来；未打标签和标签互斥，全部清空', async () => {
  const { render, flush } = harness(cards)
  await flush()
  let ui = render()
  assert.equal(match(ui).props.disabled, true, '只勾一项前或/且是灰的')
  pick(ui, '同人').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png'])
  pick(ui, '待玩').props.onClick(); ui = render()
  assert.equal(match(ui).props.disabled, false)
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png'], '或：有任一标签')
  assert.equal(label(ui), '同人 或 待玩')
  match(ui).props.onChange('all'); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['b.png'], '且：两个标签都有')
  pick(ui, '同人').props.onClick(); pick(ui, '待玩').props.onClick(); ui = render()
  pick(ui, '收藏').props.onClick(); match(ui).props.onChange('any'); ui = render()
  pick(ui, '待玩').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png'], '收藏和标签一样是一个条件：收藏 或 待玩')
  pick(ui, '未打标签').props.onClick(); ui = render()
  assert.deepEqual(nodes(ui.toolbar()).filter(node => node.props?.role === 'menuitemcheckbox' && node.props['aria-checked']).map(text), ['✓收藏', '✓未打标签'], '勾未打标签去掉了已勾的标签')
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'c.json'])
  pick(ui, '同人').props.onClick(); ui = render()
  assert.equal(label(ui), '收藏 或 同人', '勾标签去掉了未打标签')
  pick(ui, '全部').props.onClick(); ui = render()
  assert.equal(ui.visible.length, 3)
  // Nothing picked: the filter is only its icon, named 「全部」.
  assert.equal(nodes(ui.toolbar()).find(node => node.props?.className === 'dsh-tavern-card-filter-label'), undefined)
  assert.ok(nodes(ui.toolbar()).some(node => node.props?.['aria-label'] === '按标签筛选：全部'))
})
test('排序：自动保持宿主顺序，最近游玩、名字、导入时间各自排，并记住选择', async () => {
  const { render, stored, flush } = harness(cards)
  await flush()
  let ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png', 'c.json'])
  pick(ui, '导入时间').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['b.png', 'c.json', 'a.json'])
  pick(ui, '最近游玩').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png', 'c.json'])
  pick(ui, '名字').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.name), ['丙', '甲', '乙'].sort((x, y) => x.localeCompare(y, 'zh-CN')))
  assert.equal(stored.get('dsh-tavern-card-sort-library'), 'name')
})

test('非：只留下一个所选条件都不满足的卡；收藏 非 即未收藏，未打标签 非 即已打标签；三种方式乘单选、多选，并记住', async () => {
  const stored = new Map()
  const { render, flush } = harness(cards, { stored })
  await flush()
  let ui = render()
  const modeRow = (tree, mode) => nodes(tree.toolbar()).find(node => node.props?.role === 'menuitemradio' && text(node).endsWith({ any: '（或）', all: '（且）', none: '（非）' }[mode]))
  const paths = tree => tree.visible.map(card => card.path)
  assert.equal(modeRow(ui, 'none').props.disabled, true, '没勾条件时非是灰的')
  pick(ui, '同人').props.onClick(); ui = render()
  assert.equal(modeRow(ui, 'none').props.disabled, false, '勾一个就能非')
  assert.equal(modeRow(ui, 'all').props.disabled, true)
  // one tag: 或 and 且 keep the cards that have it, 非 the ones without it
  const single = { any: ['a.json', 'b.png'], all: ['a.json', 'b.png'], none: ['c.json'] }
  // two tags: 或 either, 且 both, 非 neither
  const multi = { any: ['a.json', 'b.png'], all: ['b.png'], none: ['c.json'] }
  for (const mode of ['any', 'all', 'none']) {
    ui = render(); modeRow(ui, mode).props.onClick(); ui = render()
    assert.deepEqual(paths(ui), single[mode], '单选 同人 ' + mode)
  }
  assert.equal(label(ui), '非 同人')
  const pills = tree => nodes(tree.toolbar()).filter(node => typeof node.props?.className === 'string' && node.props.className.includes('dsh-card-ui-pill'))
  assert.deepEqual(pills(ui).filter(node => node.props.className.includes('is-excluded')).map(text), ['同人'], '非时已选胶囊有排除样式')
  pick(ui, '待玩').props.onClick(); ui = render()
  for (const mode of ['any', 'all', 'none']) {
    ui = render(); modeRow(ui, mode).props.onClick(); ui = render()
    assert.deepEqual(paths(ui), multi[mode], '多选 同人、待玩 ' + mode)
  }
  assert.equal(label(ui), '非 同人、待玩')
  const reopened = harness(cards, { stored })
  await reopened.flush()
  assert.deepEqual(paths(reopened.render()), ['c.json'], '重开后仍是 非 同人、待玩')
  pick(ui, '同人').props.onClick(); pick(ui, '待玩').props.onClick()
  pick(ui, '收藏').props.onClick(); ui = render()
  assert.deepEqual(paths(ui), ['a.json'], '清空后重新勾选收藏默认包含')
  modeRow(ui, 'none').props.onClick(); ui = render()
  assert.deepEqual(paths(ui), ['b.png', 'c.json'], '收藏 非：没收藏的卡')
  pick(ui, '收藏').props.onClick(); pick(ui, '未打标签').props.onClick(); ui = render()
  assert.deepEqual(paths(ui), ['c.json'], '清空后重新勾选未打标签默认包含')
  modeRow(ui, 'none').props.onClick(); ui = render()
  assert.deepEqual(paths(ui), ['a.json', 'b.png'], '未打标签 非：打了标签的卡')
})

// A sort row by its name: the current one ends with its direction.
const pickSort = (ui, name) => nodes(ui.toolbar()).find(node => node.props?.role === 'menuitemradio' && node.children.some(child => child?.children?.[0] === name))

test('排序的正序和倒序：再点一次当前排序就倒过来，换一种从正序开始；四种排序两个方向都记住', async () => {
  const names = ['丙', '甲', '乙'].sort((x, y) => x.localeCompare(y, 'zh-CN'))
  const forward = { '自动': ['a.json', 'b.png', 'c.json'], '最近游玩': ['a.json', 'b.png', 'c.json'], '名字': names.map(name => cards.find(card => card.name === name).path), '导入时间': ['b.png', 'c.json', 'a.json'] }
  const values = { '自动': 'auto', '最近游玩': 'played', '名字': 'name', '导入时间': 'imported' }
  const stored = new Map()
  for (const [labelText, order] of Object.entries(forward)) {
    const { render, flush } = harness(cards, { stored })
    await flush()
    let ui = render()
    // Another order starts forward (自动 is already the current one when nothing is remembered: set it forward first).
    if (labelText === '自动') { stored.set('dsh-tavern-card-sort-reverse-library', '0') }
    else { pickSort(ui, labelText).props.onClick(); ui = render() }
    assert.deepEqual(ui.visible.map(card => card.path), order, labelText + ' 正序')
    assert.equal(stored.get('dsh-tavern-card-sort-reverse-library') ?? '0', '0')
    pickSort(ui, labelText).props.onClick(); ui = render()
    assert.deepEqual(ui.visible.map(card => card.path), order.slice().reverse(), labelText + ' 倒序')
    assert.equal(stored.get('dsh-tavern-card-sort-library'), values[labelText])
    assert.equal(stored.get('dsh-tavern-card-sort-reverse-library'), '1')
    // Reopened: the same order and direction.
    const reopened = harness(cards, { stored })
    await reopened.flush()
    assert.deepEqual(reopened.render().visible.map(card => card.path), order.slice().reverse(), labelText + ' 倒序重开后仍在')
    pickSort(reopened.render(), labelText).props.onClick()
    assert.deepEqual(reopened.render().visible.map(card => card.path), order, labelText + ' 再点回到正序')
  }
})

test('筛选按位置记住：重开卡库仍是上次的勾选和或/且，记住的标签被删了就去掉', async () => {
  const stored = new Map()
  const first = harness(cards, { stored })
  await first.flush()
  pick(first.render(), '同人').props.onClick()
  pick(first.render(), '待玩').props.onClick()
  match(first.render()).props.onChange('all')
  const reopened = harness(cards, { stored })
  await reopened.flush()
  assert.deepEqual(reopened.render().visible.map(card => card.path), ['b.png'], '重开后仍是 同人 且 待玩')
  assert.equal(label(reopened.render()), '同人 且 待玩')
  stored.set('dsh-tavern-card-filter-library', JSON.stringify({ tags: ['同人', '已删除'], match: 'all' }))
  const gone = harness(cards, { stored })
  await gone.flush()
  assert.equal(label(gone.render()), '同人')
  assert.deepEqual(JSON.parse(stored.get('dsh-tavern-card-filter-library')).tags, ['同人'])
  stored.set('dsh-tavern-card-filter-library', '{broken')
  const broken = harness(cards, { stored })
  await broken.flush()
  assert.equal(broken.render().visible.length, 3, '读不懂的记录当作全部')
})
test('多选的标签按所选卡显示全有、部分或没有，点一下给所选卡加上或去掉；收藏一起切换', async () => {
  const batch = { managing: true, paths: ['a.json', 'b.png'], toolbar: (visible, extra) => ({ type: 'bar', props: {}, children: [extra] }), begin() {}, reset() {} }
  const { render, calls, flush, TavernCardTagChecklist } = harness(cards, { batch })
  await flush()
  const ui = render()
  const checklist = nodes(ui.batchBar()).find(node => node.type === TavernCardTagChecklist)
  assert.equal(checklist.props.state('同人'), true)
  assert.equal(checklist.props.state('待玩'), 'mixed')
  checklist.props.onToggle('待玩', true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), { method: 'organizeCards', input: { action: 'cards', paths: ['a.json', 'b.png'], addTags: ['待玩'] } })
  const star = nodes(ui.batchBar()).find(node => node.type === 'button' && text(node) === '收藏')
  star.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).input)), { action: 'cards', paths: ['a.json', 'b.png'], starred: true })
})

test('卡片的标签清单：勾选去掉标签，新建的标签建好后直接打到这张卡上', async () => {
  const { render, calls, flush } = harness(cards)
  await flush()
  const ui = render()
  const list = ui.tagChecklist(cards[1])
  assert.equal(list.props.state('待玩'), true)
  list.props.onToggle('待玩', false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).input)), { action: 'cards', paths: ['b.png'], removeTags: ['待玩'] })
  list.props.onCreate('长篇')
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(-2).map(call => call.input))), [
    { action: 'create', name: '长篇' }, { action: 'cards', paths: ['b.png'], addTags: ['长篇'] }
  ])
})

test('当前列表里每张都有的标签不在卡上显示：只筛一个、且都隐藏，或照常显示，搜索同样算，只剩一张不隐藏；顺序按标签列表', async () => {
  const library = [
    { path: 'a.json', name: '甲', tags: ['待玩', '同人'] },
    { path: 'b.json', name: '乙', tags: ['同人', '待玩'] },
    { path: 'c.json', name: '丙', tags: ['同人'] },
    { path: 'd.json', name: '丁', tags: ['待玩'] }
  ]
  const { render, flush } = harness(library)
  await flush()
  const shown = ui => Object.fromEntries(ui.visible.map(card => [card.name, ui.cardTags(card).shown.join(' ')]))
  let ui = render()
  assert.deepEqual(shown(ui), { 甲: '同人 待玩', 乙: '同人 待玩', 丙: '同人', 丁: '待玩' }, '全部：没有共有的标签，顺序按标签列表')
  assert.deepEqual(ui.cardTags(library[0]).all, ['同人', '待玩'])
  pick(ui, '同人').props.onClick(); ui = render()
  assert.deepEqual(shown(ui), { 甲: '待玩', 乙: '待玩', 丙: '' }, '只筛同人：同人不显示')
  pick(ui, '待玩').props.onClick(); ui = render()
  assert.deepEqual(shown(ui), { 甲: '同人 待玩', 乙: '同人 待玩', 丙: '同人', 丁: '待玩' }, '同人 或 待玩：都显示')
  match(ui).props.onChange('all'); ui = render()
  assert.deepEqual(shown(ui), { 甲: '', 乙: '' }, '同人 且 待玩：两个都不显示')
  assert.equal(label(ui), '同人 且 待玩', '筛选按钮写出被隐藏的条件')
  pick(ui, '全部').props.onClick(); ui = render()
  const searchBox = tree => nodes(tree).find(node => node.props?.role === 'searchbox')
  searchBox(ui.toolbar()).props.onChange({ target: { value: '丁' } }); ui = render()
  assert.deepEqual(shown(ui), { 丁: '待玩' }, '只剩一张：标签照常显示')
  searchBox(ui.toolbar()).props.onChange({ target: { value: '.json' } }); ui = render()
  pick(ui, '待玩').props.onClick(); ui = render()
  assert.deepEqual(shown(ui), { 甲: '同人', 乙: '同人', 丁: '' }, '搜索加筛选后的这批卡里待玩人人都有')
})

test('快捷筛选胶囊条支持一键切换收藏、标签与全部', async () => {
  const { render, flush } = harness(cards)
  await flush()
  let ui = render()
  const pill = (tree, name) => nodes(tree).find(node => typeof node.props?.className === 'string' && node.props.className.includes('dsh-card-ui-pill') && text(node).endsWith(name))
  pill(ui.toolbar(), '收藏').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json'])
  pill(ui.toolbar(), '待玩').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png'])
  pill(ui.toolbar(), '全部').props.onClick(); ui = render()
  assert.deepEqual(ui.visible.map(card => card.path), ['a.json', 'b.png', 'c.json'])
})

test('支持 React.forwardRef 形态的 DshUi 组件，且 Tooltip 启用 portal 并避免原生 title 重复', () => {
  const forwardRef = name => ({ $$typeof: Symbol.for('react.forward_ref'), render: () => name })
  const FakeButton = forwardRef('Button')
  const FakeInput = forwardRef('Input')
  const FakeTooltip = forwardRef('Tooltip')
  const FakeModal = forwardRef('Modal')
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() })
  const context = {
    React: { createElement: h, Fragment: 'Fragment' },
    DshUi: { Button: FakeButton, Input: FakeInput, Tooltip: FakeTooltip, Modal: FakeModal }
  }
  const { dshCardIsComponent, dshCardButton, dshCardIconButton, dshCardInput } = vm.runInNewContext(
    source + '; ({ dshCardIsComponent, dshCardButton, dshCardIconButton, dshCardInput })', context
  )
  assert.equal(dshCardIsComponent(FakeButton), true)
  assert.equal(dshCardIsComponent(FakeModal), true)
  assert.equal(dshCardIsComponent({}), false)
  assert.equal(dshCardButton({ variant: 'primary' }, '保存').type, FakeButton)
  const inputNode = dshCardInput({ className: 'dsh-tavern-card-search-input', type: 'search' })
  assert.equal(inputNode.type, FakeInput)
  assert.ok(inputNode.props.className.includes('dsh-card-ui-input-host'))
  const tipNode = dshCardIconButton({ icon: 'x', label: '排序', onClick() {} })
  assert.equal(tipNode.type, FakeTooltip)
  assert.equal(tipNode.props.portal, true)
  assert.equal(tipNode.children[0].type, FakeButton)
  assert.equal(tipNode.children[0].props.title, undefined)
})