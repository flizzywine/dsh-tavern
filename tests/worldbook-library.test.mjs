import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { createResourceBindings } from '../tavern-plugin/lib/domain/resource-bindings.js'
import { migrateChatBubbleTitles } from '../tavern-plugin/lib/domain/worldbook-entry-title.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'

function clone(value) { return JSON.parse(JSON.stringify(value)) }

function harness(extra = {}) {
  const cards = new Map([
    ['cards/命运.json', {
      name: '命运',
      character_book: {
        name: '命运世界书',
        entries: [{ id: 0, comment: '钟楼', content: '钟楼只在午夜开放。', enabled: true, keys: ['钟楼'] }]
      }
    }],
    ['cards/空白.json', { name: '空白' }]
  ])
  const files = new Map([
    ['worldbooks/王都.json', JSON.stringify({
      name: '王都',
      entries: { 7: { uid: 7, comment: '城门', content: '城门日落关闭。', disable: false, key: ['城门'] } }
    })]
  ])
  let bookRevision = 200, cardRevision = 400
  const bindings = new Map()
  const globals = new Set()
  const removed = []
  function normalize(path, kind) {
    const value = String(path || '')
    if (!value.startsWith(kind === 'card' ? 'cards/' : 'worldbooks/')) throw new Error('路径类型错误: ' + value)
    return value
  }
  const library = createWorldBookLibrary({
    ...extra,
    normalizePath: normalize,
    resources: {
      async globalSources() { return [...globals].map(path => ({ kind: 'standalone', path })) },
      async setGlobal(path, enabled) { if (enabled) globals.add(path); else globals.delete(path) },
      async list() { return Array.from(files.keys()) },
      async readText(path) { return files.get(path) },
      async metadata() { return { importedAt: 100, updatedAt: bookRevision } },
      async import(prepared, working) {
        const path = 'worldbooks/' + prepared.name
        files.set(path, JSON.stringify(working))
        return path
      },
      async write(path, text) { files.set(path, text); bookRevision++ },
      async bindingForCard(cardPath) {
        if (!bindings.has(cardPath)) return { kind: 'default' }
        const value = bindings.get(cardPath)
        if (value === null) return { kind: 'none' }
        if (Array.isArray(value)) return { kind: 'multiple', sources: value.map(source => ({ ...source, available: source.kind === 'embedded' ? cards.has(source.cardPath) : files.has(source.path) })) }
        if (value && value.kind === 'embedded') return { kind: 'embedded', cardPath: value.cardPath, available: cards.has(value.cardPath) }
        const path = value && value.kind === 'standalone' ? value.path : value
        return { kind: 'standalone', path, available: files.has(path) }
      },
      async bind(cardPath, locator) {
        if (locator === null) bindings.delete(cardPath)
        else bindings.set(cardPath, locator)
      },
      async bindMany(cardPath, sources) {
        const next = typeof sources === 'function' ? await sources() : sources
        if (next !== undefined) bindings.set(cardPath, clone(next))
      },
      async unbind(cardPath) { bindings.set(cardPath, null) },
      ...extra.resources
    },
    cards: {
      async listPaths() { return Array.from(cards.keys()) },
      async read(path) { return cards.has(path) ? clone(cards.get(path)) : undefined },
      async metadata() { return { importedAt: 300, updatedAt: cardRevision } },
      async update(path, patch) { cards.set(path, Object.assign({}, cards.get(path), clone(patch))); cardRevision++ }
    },
    async removeStandalone(path) { files.delete(path); removed.push(path); return { removed: path } }
  })
  return { library, cards, files, bindings, removed }
}

test('普通绑定 RPC 的并发加绑、解绑保留其余来源及顺序', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'tavern-book-bindings-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const absolute = relative => path.join(dataRoot, relative)
  const store = createResourceBindings({ dataRoot, absolute, normalizeResourcePath: value => value,
    durableFiles: { read: readFile, write: writeFile } })
  const { library, cards, files } = harness({ resources: {
    bindingForCard: store.worldBookBindingForCard, bindMany: store.bindWorldBooks, unbind: store.unbindWorldBook
  } })
  const cardPath = 'cards/命运.json'
  const own = { kind: 'card', cardPath }
  const first = { kind: 'standalone', path: 'worldbooks/王都.json' }
  const second = { kind: 'standalone', path: 'worldbooks/海港.json' }
  const third = { kind: 'standalone', path: 'worldbooks/森林.json' }
  files.set(second.path, '{"name":"海港","entries":{}}')
  files.set(third.path, '{"name":"森林","entries":{}}')
  await Promise.all(['cards', 'worldbooks'].map(folder => mkdir(absolute(folder))))
  await Promise.all([...cards, ...files].map(([file]) => writeFile(absolute(file), '')))
  const rpc = createResourceHandlers({ worldBooks: library })
  const add = source => rpc.bindWorldBook({ cardPath, source })
  const remove = source => rpc.unbindWorldBook({ cardPath, source })
  const sources = async () => (await rpc.getWorldBookBinding({ cardPath })).binding.books.map(book => book.source.path ?? book.source.cardPath)
  await Promise.all([add(first), add(second)])
  assert.deepEqual(await sources(), [own.cardPath, first.path, second.path])
  await Promise.all([add(third), remove(first)])
  assert.deepEqual(await sources(), [own.cardPath, second.path, third.path])
})

for (const { scenario, emptyOwnBook, sharedBookName } of [
  { scenario: '书名不同' },
  { scenario: '本卡内嵌书没有条目', emptyOwnBook: true },
  { scenario: '书名相同', sharedBookName: true }
]) {
  test('跨卡内嵌世界书绑定返回各自的书名和卡名：' + scenario, async () => {
    const { library, cards } = harness()
    const cardPath = 'cards/命运.json'
    const otherPath = 'cards/空白.json'
    const ownCard = cards.get(cardPath)
    const otherCard = cards.get(otherPath)
    const otherBookName = sharedBookName ? ownCard.character_book.name : '旅途世界书'
    otherCard.character_book = { ...clone(ownCard.character_book), name: otherBookName }
    if (emptyOwnBook) ownCard.character_book.entries = []

    const handlers = createResourceHandlers({ worldBooks: library })
    const sources = [{ kind: 'card', cardPath }, { kind: 'card', cardPath: otherPath }]
    await handlers.setWorldBookBindings({ cardPath, sources })
    const { binding } = await handlers.getWorldBookBinding({ cardPath })

    assert.equal(binding.kind, 'multiple')
    assert.deepEqual(binding.books, [
      { kind: 'embedded', source: { ...sources[0], cardName: ownCard.name }, name: ownCard.character_book.name, available: true },
      { kind: 'embedded', source: { ...sources[1], cardName: otherCard.name }, name: otherBookName, available: true }
    ])
  })
}

test('同条目并发保存：内嵌书和独立书均拒绝过期版本，不覆盖后台改动', async () => {
  const { library } = harness()
  for (const source of [{ kind: 'card', cardPath: 'cards/命运.json' }, { kind: 'standalone', path: 'worldbooks/王都.json' }]) {
    const { revision, view } = await library.get(source)
    const update = content => ({ operations: [{ op: 'update', ref: view.entries[0].ref, patch: { content } }] })
    await library.update(source, update('后台'), revision)
    await assert.rejects(library.update(source, update('编辑器'), revision), { code: 'REVISION_CONFLICT' })
    assert.equal((await library.get(source)).view.entries[0].content, '后台')
  }
})

test('加载旧世界书只迁移托管格式标题，落盘且重复加载不再备份', async () => {
  const backups = []
  const {library, files} = harness({backupBubbleTitle:async (_source, doc) => backups.push(doc)})
  const path = 'worldbooks/王都.json'
  const comment = '格式要求（由「对话气泡」设置维护）'
  const managed = {uid:7, comment, content:'原规则', extensions:{dsh_tavern_helper_extra:{forkDialogueBubbles:{version:1,cardKey:'card'}}}}
  const unrelated = {uid:8, comment, content:'玩家规则'}
  files.set(path, JSON.stringify({entries:{7:managed,8:unrelated}}))
  await library.get({kind:'standalone',path})
  await library.get({kind:'standalone',path})
  assert.equal(backups.length, 1)
  assert.deepEqual(backups[0].entries[7], managed)
  assert.deepEqual(JSON.parse(files.get(path)).entries, {7:{...managed,comment:'对话格式要求'},8:unrelated})
  const format = {ref:'foreground-capabilities:format',comment,capabilityPart:{key:'format',name:comment},content:'原规则'}
  const chat = {openingWorldbookSnapshot:{version:1,document:backups[0]},foregroundCapabilities:{entries:[format]}}
  const next = migrateChatBubbleTitles(chat)
  assert.equal(next.openingWorldbookSnapshot.document.entries[7].comment, '对话格式要求')
  assert.deepEqual(next.foregroundCapabilities.entries[0], {...format,comment:'对话格式要求',capabilityPart:{key:'format',name:'对话格式要求'}})
  assert.equal(migrateChatBubbleTitles(next), undefined)
})

test('旧世界书备份失败时不写入迁移结果', async () => {
  const failure = new Error('backup failed')
  const {library, files} = harness({backupBubbleTitle: async () => { throw failure }})
  const path = 'worldbooks/王都.json'
  const original = JSON.stringify({entries:{7:{uid:7,comment:'格式要求（由「对话气泡」设置维护）',content:'原规则',
    extensions:{dsh_tavern_helper_extra:{forkDialogueBubbles:{version:1,cardKey:'card'}}}}}})
  files.set(path, original)
  await assert.rejects(library.get({kind:'standalone',path}), error => error === failure)
  assert.equal(files.get(path), original)
})

test('单本世界书或人物卡损坏时目录保留正常项目并返回诊断', async () => {
  const library = createWorldBookLibrary({
    normalizePath(path) { return path },
    resources: {
      async list() { return ['worldbooks/正常.json', 'worldbooks/损坏.json'] },
      async readText(path) { return path.endsWith('正常.json') ? JSON.stringify({ name: '正常', entries: {} }) : 'not-json' },
      async bindingForCard() { return { kind: 'none' } }
    },
    cards: {
      async listPaths() { return ['cards/正常.json', 'cards/损坏.json'] },
      async read(path) {
        if (path.endsWith('损坏.json')) throw new Error('人物卡 JSON 损坏')
        return { name: '正常人物', character_book: { name: '正常内置书', entries: [] } }
      }
    },
    async removeStandalone() {}
  })

  const catalog = await library.catalog()

  assert.deepEqual(catalog.standalone.map(function (book) { return book.name }), ['正常'])
  assert.deepEqual(catalog.embedded.map(function (book) { return book.name }), ['正常内置书'])
  assert.deepEqual(catalog.diagnostics.map(function (item) { return item.path }), ['worldbooks/损坏.json', 'cards/损坏.json'])
})

test('World Book Library 通过来源 adapter 原子编辑、导入、导出和删除', async () => {
  const run = harness()

  await run.library.update({ kind: 'card', cardPath: 'cards/命运.json' }, {
    operations: { op: 'update', ref: 'entry:0', patch: { content: '钟楼永不开放。' } }
  })
  assert.equal(run.cards.get('cards/命运.json').character_book.entries[0].content, '钟楼永不开放。')

  await run.library.update({ kind: 'standalone', path: 'worldbooks/王都.json' }, {
    operations: { op: 'update', ref: 'entry:7', patch: { content: '城门永不关闭。' } }
  })
  assert.equal(JSON.parse(run.files.get('worldbooks/王都.json')).entries['7'].content, '城门永不关闭。')

  const imported = await run.library.import({
    name: '海港.json',
    text: JSON.stringify({ name: '海港', entries: { 1: { uid: 1, comment: '码头', content: '潮汐决定船期。' } } })
  })
  assert.equal(imported.path, 'worldbooks/海港.json')
  assert.equal((await run.library.export({ kind: 'standalone', path: imported.path })).name, '海港')
  assert.deepEqual(await run.library.remove(imported.path), { removed: 'worldbooks/海港.json' })
  assert.deepEqual(run.removed, ['worldbooks/海港.json'])
})

// Character design must be visible through the same library used by the editor.
import { applyCharacterDesignWorldbook, createCharacterDesignPublisher } from '../tavern-plugin/lib/domain/character-design-worldbook.js'
import { worldbookContentDigest } from '../tavern-plugin/lib/domain/worldbook-version.js'
import { cardContentDigest } from '../tavern-plugin/lib/domain/play-card-snapshots.js'
const designedCharacter = { name: '季闻笙', aliases: ['听潮人'], design: { identity: '成年修船师', personality: '爽朗', appearance: '灰色工装', speechStyle: '简短', narrativeRole: '可能修好渡船' } }
async function publishFixture(run, cardPath) {
  const card = clone(run.cards.get(cardPath)), record = await run.library.bound(cardPath, card)
  const chat = { cardPath, cardDefinitionSnapshot: card, cardContentDigest: cardContentDigest(card), worldbookLibraryDigest: worldbookContentDigest(record), characterDesignTask: {}, openingWorldbookSnapshot: { version: 1, source: record?.source ?? null, libraryDigest: worldbookContentDigest(record), document: clone(record?.document ?? null) } }
  applyCharacterDesignWorldbook(chat, designedCharacter)
  return { chat, publish: createCharacterDesignPublisher({ worldBooks: run.library, readCard: async path => clone(run.cards.get(path)) }) }
}
// 导出人物卡的「世界书」勾选：只合并勾上的绑定书，一本不勾就没有书；不是本卡绑定的书拒绝。
test('characterBookForCard 按导出勾选只合并选中的绑定书', async () => {
  const run = harness(), path = 'cards/命运.json', standalone = { kind: 'standalone', path: 'worldbooks/王都.json' }, own = { kind: 'card', cardPath: path }
  await run.library.setBindings(path, [standalone, own])
  const all = await run.library.characterBookForCard(path)
  const one = await run.library.characterBookForCard(path, [standalone])
  assert.deepEqual(await run.library.characterBookForCard(path, [standalone, own]), all, '全勾等于默认')
  assert.equal(await run.library.characterBookForCard(path, []), null)
  await assert.rejects(run.library.characterBookForCard(path, [{ kind: 'standalone', path: 'worldbooks/别的.json' }]), /只能选择这张卡绑定的世界书/)
  await run.library.setBindings(path, [standalone])
  assert.deepEqual(one, await run.library.characterBookForCard(path), '只勾一本就是只绑那一本时的书')
  assert.notDeepEqual(one, all)
})

for (const kind of ['embedded', 'standalone', 'none', 'multiple', 'global-only']) test('人物设计写入库并自动同步：' + kind, async () => {
  const run = harness(), path = ['none', 'global-only'].includes(kind) ? 'cards/空白.json' : 'cards/命运.json'
  if (kind === 'global-only') await run.library.setGlobal({ kind: 'standalone', path: 'worldbooks/王都.json' }, true)
  if (kind === 'standalone') await run.library.setBindings(path, [{ kind: 'standalone', path: 'worldbooks/王都.json' }])
  if (kind === 'multiple') await run.library.setBindings(path, [{ kind: 'standalone', path: 'worldbooks/王都.json' }, { kind: 'card', cardPath: path }])
  const { chat, publish } = await publishFixture(run, path)
  const original = clone(chat.openingWorldbookSnapshot.document)
  await publish(chat, [designedCharacter])
  const source = (await run.library.binding(path)).source
  const entry = (await run.library.get(source)).view.entries.find(e => e.primaryKeys.includes('季闻笙'))
  assert.ok(entry, '世界书编辑器能读取新增人物')
  assert.equal(entry.constant, false)
  assert.deepEqual(chat.openingWorldbookSnapshot.document, original, '不整本替换本局世界书')
  assert.equal(chat.worldbookLibraryDigest, worldbookContentDigest(await run.library.bound(path)))
  assert.equal(chat.cardContentDigest, cardContentDigest(run.cards.get(path)))
  await publish(chat, [designedCharacter])
  assert.equal((await run.library.get(source)).view.entries.filter(e => e.primaryKeys.includes('季闻笙')).length, 1)
})

for (const source of [{ kind: 'standalone', path: 'worldbooks/王都.json' }, { kind: 'card', cardPath: 'cards/命运.json' }]) {
  test('同一世界书并发新增保留双方条目，失败后仍可更新：' + source.kind, async () => {
    const { library } = harness()
    await Promise.all(['甲', '乙'].map(name => library.update(source, { operations: [{ op: 'add', entry: { comment: name, content: name, primaryKeys: [name] } }] })))
    const entries = (await library.get(source)).view.entries
    assert.ok(entries.some(entry => entry.content === '甲'))
    assert.ok(entries.some(entry => entry.content === '乙'))
    await assert.rejects(library.update(source, { operations: [{ op: 'delete', ref: 'entry:9999' }] }))
    await library.update(source, { operations: [{ op: 'add', entry: { content: '丙' } }] })
    assert.ok((await library.get(source)).view.entries.some(entry => entry.content === '丙'))
  })
}

test('目录给单独文件的书带上关联的人物卡，来源与详情页「人物卡」一节同一份绑定', async () => {
  const run = harness()
  run.cards.set('cards/海港.json', { name: '海港' })
  run.bindings.set('cards/空白.json', 'worldbooks/王都.json')
  run.bindings.set('cards/海港.json', [{ kind: 'embedded', cardPath: 'cards/命运.json' }, { kind: 'standalone', path: 'worldbooks/王都.json' }])
  const catalog = await run.library.catalog()
  const book = catalog.standalone.find(row => row.path === 'worldbooks/王都.json')
  assert.deepEqual(book.boundCards, [{ path: 'cards/空白.json', name: '空白' }, { path: 'cards/海港.json', name: '海港' }])
  const relations = await run.library.associations({ kind: 'standalone', path: 'worldbooks/王都.json' })
  assert.deepEqual(book.boundCards, relations.boundCards)
  run.bindings.clear()
  assert.deepEqual((await run.library.catalog()).standalone[0].boundCards, [])
})
