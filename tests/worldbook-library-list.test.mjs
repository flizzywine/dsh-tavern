import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

// 世界书库的列表：全局 → 本卡 → 关闭（其他），每本书一行、带本卡视角下的状态。
const source = await readFile(new URL('../tavern-plugin/src/client/features/worldbook-library.js', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('const WORLD_BOOK_SORT_STORAGE_KEY'), source.indexOf('const WORLD_BOOK_RECALL_STEPS'))
const raw = vm.runInNewContext(helpers + ';({ worldBookLibraryRows, orderWorldBookLibraryRows, worldBookRowMatches, readWorldBookSort, WORLD_BOOK_SORTS })')
// the VM's arrays are another realm's: compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value))
const lib = {
  worldBookLibraryRows: catalog => plain(raw.worldBookLibraryRows(catalog)),
  orderWorldBookLibraryRows: (rows, sort, reversed, rank) => plain(raw.orderWorldBookLibraryRows(rows, sort, reversed, rank)),
  worldBookRowMatches: raw.worldBookRowMatches,
  readWorldBookSort: raw.readWorldBookSort,
  WORLD_BOOK_SORTS: raw.WORLD_BOOK_SORTS
}

const catalog = {
  standalone: [
    { kind: 'standalone', path: 'worldbooks/old.json', name: '旧书', entryCount: 3, enabledCount: 3, importedAt: 1 },
    { kind: 'standalone', path: 'worldbooks/global.json', name: '全局书', globalEnabled: true, entryCount: 10, enabledCount: 10, importedAt: 2 },
    { kind: 'standalone', path: 'worldbooks/bound.json', name: '绑定书', entryCount: 5, enabledCount: 2, importedAt: 3 },
    { kind: 'standalone', path: 'worldbooks/new.json', name: '新书', entryCount: 1, enabledCount: 1, importedAt: 4 }
  ],
  embedded: [
    { kind: 'card', cardPath: 'cards/other.json', cardName: '别的卡', name: '别的卡的书', entryCount: 2, enabledCount: 2, importedAt: 9 },
    { kind: 'card', cardPath: 'cards/mine.json', cardName: '本卡', name: '本卡的书', entryCount: 4, enabledCount: 4, importedAt: 5 }
  ]
}
const names = rows => rows.map(row => row.name)

test('没有本局人物卡：全局在前，其余按导入时间（正序新的在前，倒序旧的在前），独立书在人物卡内置书之前；内置书没有可切的状态', () => {
  const rows = lib.worldBookLibraryRows(catalog)
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'imported', false)), ['全局书', '新书', '绑定书', '旧书', '别的卡的书', '本卡的书'])
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'imported', true)), ['全局书', '旧书', '绑定书', '新书', '本卡的书', '别的卡的书'])
  assert.deepEqual(rows.find(row => row.name === '新书').options, ['global', 'off'])
  assert.deepEqual(rows.find(row => row.name === '本卡的书').options, [])
})

test('本卡按绑定顺序排在全局之后，第一本是主书；没绑定的本卡自带书落到关闭', () => {
  const sessionBinding = { kind: 'multiple', books: [
    { kind: 'standalone', source: { kind: 'standalone', path: 'worldbooks/bound.json' }, name: '绑定书', available: true },
    { kind: 'embedded', source: { kind: 'card', cardPath: 'cards/other.json' }, name: '别的卡的书', available: true }
  ] }
  const rows = lib.worldBookLibraryRows({ ...catalog, sessionCardPath: 'cards/mine.json', sessionCardName: '本卡', sessionBinding })
  const ordered = lib.orderWorldBookLibraryRows(rows, 'imported', false)
  assert.deepEqual(names(ordered), ['全局书', '绑定书', '别的卡的书', '新书', '旧书', '本卡的书'])
  assert.deepEqual(ordered.map(row => row.state), ['global', 'card', 'card', 'off', 'off', 'off'])
  assert.equal(ordered[1].primary, true)
  assert.equal(ordered[2].primary, false)
  assert.equal(ordered.at(-1).own, true)
  assert.deepEqual(ordered[0].options, ['global', 'card', 'off'])
  assert.deepEqual(ordered.at(-1).options, ['card', 'off'])
})

test('全局书同时绑在本卡上时留在全局里并标主书；找不到的绑定书仍列出、可以关掉', () => {
  const sessionBinding = { kind: 'multiple', books: [
    { kind: 'standalone', source: { kind: 'standalone', path: 'worldbooks/global.json' }, name: '全局书', available: true },
    { kind: 'standalone', source: { kind: 'standalone', path: 'worldbooks/gone.json' }, name: '', available: false }
  ] }
  const rows = lib.worldBookLibraryRows({ ...catalog, sessionCardPath: 'cards/mine.json', sessionBinding })
  const ordered = lib.orderWorldBookLibraryRows(rows, 'imported', false)
  assert.equal(ordered[0].name, '全局书')
  assert.equal(ordered[0].state, 'global')
  assert.equal(ordered[0].primary, true)
  assert.equal(ordered[1].available, false)
  assert.equal(ordered[1].state, 'card')
  assert.deepEqual(ordered[1].options, ['card', 'off'])
})

test('人物卡只带自己的书、没有另外绑定时，那本书就是本卡的主书', () => {
  const sessionBinding = { kind: 'embedded', source: { kind: 'card', cardPath: 'cards/mine.json', cardName: '本卡' }, name: '本卡的书', available: true }
  const rows = lib.worldBookLibraryRows({ ...catalog, sessionCardPath: 'cards/mine.json', sessionBinding })
  const mine = rows.find(row => row.name === '本卡的书')
  assert.equal(mine.state, 'card')
  assert.equal(mine.primary, true)
  assert.equal(mine.own, true)
})

// 排序：和人物卡库、条目排序共用一个菜单，
// 三个排序键加正序/倒序；分段（全局 / 本卡 / 关闭）和本卡的绑定顺序不受排序影响，排序只在段内生效。
test('排序菜单有导入时间、名称、条目数三个键', () => {
  assert.deepEqual(plain(lib.WORLD_BOOK_SORTS).map(item => item[0]), ['imported', 'name', 'entries'])
  assert.deepEqual(plain(lib.WORLD_BOOK_SORTS).map(item => item[1]), ['导入时间', '名称', '条目数'])
})

test('按名称：正序按中文排序、数字按大小，倒序反过来；分段不变', () => {
  const books = ['第10卷', '第2卷', '阿尔法', 'Beta'].map((name, index) => ({ kind: 'standalone', path: `worldbooks/${index}.json`, name, entryCount: 1, enabledCount: 1, importedAt: index }))
  const rows = lib.worldBookLibraryRows({ standalone: [...books, { kind: 'standalone', path: 'worldbooks/g.json', name: '最后', globalEnabled: true, entryCount: 1, enabledCount: 1, importedAt: 0 }], embedded: [] })
  const expected = books.map(book => book.name).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }))
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'name', false)), ['最后', ...expected])
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'name', true)), ['最后', ...expected.slice().reverse()])
  assert.ok(expected.indexOf('第2卷') < expected.indexOf('第10卷'))
})

test('按条目数：正序多的在前，倒序少的在前；关闭段里独立书仍在人物卡内置书之前', () => {
  const rows = lib.worldBookLibraryRows(catalog)
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'entries', false)), ['全局书', '绑定书', '旧书', '新书', '本卡的书', '别的卡的书'])
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(rows, 'entries', true)), ['全局书', '新书', '旧书', '绑定书', '别的卡的书', '本卡的书'])
})

test('倒序不打乱本卡的绑定顺序，主书仍在本卡段第一个', () => {
  const sessionBinding = { kind: 'multiple', books: [
    { kind: 'standalone', source: { kind: 'standalone', path: 'worldbooks/bound.json' }, name: '绑定书', available: true },
    { kind: 'embedded', source: { kind: 'card', cardPath: 'cards/other.json' }, name: '别的卡的书', available: true }
  ] }
  const rows = lib.worldBookLibraryRows({ ...catalog, sessionCardPath: 'cards/mine.json', sessionBinding })
  for (const sort of ['imported', 'name', 'entries']) {
    for (const reversed of [false, true]) {
      const ordered = lib.orderWorldBookLibraryRows(rows, sort, reversed)
      assert.deepEqual(names(ordered.filter(row => row.state === 'card')), ['绑定书', '别的卡的书'], sort + (reversed ? ' 倒序' : ' 正序'))
      assert.equal(ordered[0].name, '全局书')
    }
  }
})

test('读取保存的排序：旧的「最新导入 / 最早导入」变成导入时间的正序 / 倒序，不认识的值回到默认', () => {
  const read = (sort, reverse) => plain(lib.readWorldBookSort(sort, reverse))
  assert.deepEqual(read('newest', null), { sort: 'imported', reversed: false })
  assert.deepEqual(read('oldest', null), { sort: 'imported', reversed: true })
  assert.deepEqual(read(null, null), { sort: 'imported', reversed: false })
  assert.deepEqual(read('a-z', '1'), { sort: 'imported', reversed: false })
  assert.deepEqual(read('name', '1'), { sort: 'name', reversed: true })
  assert.deepEqual(read('entries', '0'), { sort: 'entries', reversed: false })
})
// 换键重置方向是书库的行为，不是共用菜单的默认行为。
test('世界书库的排序按钮带正倒序切换，换排序键回到正序', () => {
  const call = source.match(/h\(packUi\.SortMenu, \{[^}]*\}\)/)
  assert.ok(call, '世界书库没有用共用的排序菜单')
  assert.match(call[0], /sorts: WORLD_BOOK_SORTS/)
  assert.match(call[0], /reversed: /)
  assert.match(call[0], /onReverse: /)
  const change = source.slice(source.indexOf('function changeSortMode('), source.indexOf('\n\t\t\t}', source.indexOf('function changeSortMode(')))
  assert.match(change, /\(false\)/, '换排序键没有回到正序')
})

test('状态改了以后行留在读取时的位置，直到列表重新读取', () => {
  const rows = lib.worldBookLibraryRows(catalog)
  const rank = new Map(rows.map(row => [row.id, row.rank]))
  const switched = rows.map(row => row.name === '新书' ? { ...row, state: 'global', rank: 0 } : row)
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(switched, 'imported', false, rank)).slice(0, 2), ['全局书', '新书'])
  assert.deepEqual(names(lib.orderWorldBookLibraryRows(switched, 'imported', true, rank)).slice(0, 3), ['全局书', '旧书', '绑定书'])
})

test('搜索书名或人物卡名', () => {
  const rows = lib.worldBookLibraryRows(catalog)
  assert.deepEqual(names(rows.filter(row => lib.worldBookRowMatches(row, '别的'))), ['别的卡的书'])
  assert.equal(rows.filter(row => lib.worldBookRowMatches(row, '  ')).length, rows.length)
})
// 来源一栏（侧边栏资源选择、人物卡库选书、世界书库列表共用）：卡内置的书写在哪张卡里，单独文件的书写被哪些卡关联，
// 不再对玩家说「独立世界书」（主人 12-19：读起来像不属于任何卡）。
const clientDir = new URL('../tavern-plugin/src/client/', import.meta.url)
const mainSource = await readFile(new URL('main.js', clientDir), 'utf8')
const labelStart = mainSource.indexOf('function worldBookSourceLabel(')
const label = labelStart < 0 ? null : vm.runInNewContext(mainSource.slice(labelStart, mainSource.indexOf('\n\t\tfunction ', labelStart)) + ';worldBookSourceLabel')

test('来源说法：内置写卡名，单独文件写关联的卡，没有关联就不写', () => {
  assert.ok(label, 'main.js 缺少共用的 worldBookSourceLabel')
  assert.equal(label({ kind: 'card', cardPath: 'cards/ll.json', cardName: 'LoveLive!' }), '内置于 LoveLive!')
  assert.equal(label({ kind: 'card', cardPath: 'cards/ll.json', cardName: 'LoveLive!' }, 'cards/ll.json'), '本卡自带')
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json', boundCards: [{ path: 'cards/ll.json', name: 'LoveLive!' }] }), '关联：LoveLive!')
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json', boundCards: [{ path: 'cards/a.json', name: '卡A' }, { path: 'cards/b.json', name: '卡B' }, { path: 'cards/c.json', name: '卡C' }] }), '关联：卡A 等 3 张')
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json', boundCards: [] }), '')
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json' }), '')
  // 在某张卡的页面里，这张卡自己不算进「关联」。
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json', boundCards: [{ path: 'cards/ll.json', name: 'LoveLive!' }] }, 'cards/ll.json'), '')
  assert.equal(label({ kind: 'standalone', path: 'worldbooks/a.json', boundCards: [{ path: 'cards/ll.json', name: 'LoveLive!' }, { path: 'cards/b.json', name: '卡B' }] }, 'cards/ll.json'), '关联：卡B')
})

test('侧边栏、人物卡库、世界书库都走这一个函数，界面文案里不再有「独立世界书」', async () => {
  for (const file of ['features/sidebar.js', 'features/card-library.js', 'features/worldbook-library.js']) {
    const text = await readFile(new URL(file, clientDir), 'utf8')
    assert.match(text, /worldBookSourceLabel\(/, file + ' 没有用共用的来源说法')
    assert.ok(!text.includes('独立世界书"'), file + ' 仍写着「独立世界书」')
  }
  // 不再用的文案键一并清掉（en 与 zh 键集相同由 client-i18n 测试保证）。
  const zh = JSON.parse(await readFile(new URL('../tavern-plugin/locales/zh.json', import.meta.url), 'utf8'))
  for (const word of ['独立世界书', '人物卡内置 · {p0}', '人物卡：{p0}']) assert.ok(!Object.values(zh).includes(word), 'zh.json 仍留着不用的「' + word + '」')
})

test('世界书库的行带上目录给的关联人物卡', () => {
  const rows = lib.worldBookLibraryRows({ standalone: [{ kind: 'standalone', path: 'worldbooks/a.json', name: '甲', boundCards: [{ path: 'cards/ll.json', name: 'LoveLive!' }] }], embedded: [] })
  assert.deepEqual(rows[0].boundCards, [{ path: 'cards/ll.json', name: 'LoveLive!' }])
})