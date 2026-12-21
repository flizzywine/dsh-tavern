import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createCardStorage } from '../tavern-plugin/lib/card-storage.js'
import { createCardDeletion } from '../tavern-plugin/lib/domain/card-deletion.js'
import { createFileResourceStore, isBinaryMediaResourcePath, stripPngTextChunks } from '../tavern-plugin/lib/domain/file-resources.js'
import { createScriptReader } from '../tavern-plugin/lib/domain/script-reader.js'
import { createScriptLibrary } from '../tavern-plugin/lib/domain/script-library.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'

function pngCardBuffer(card) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const payload = Buffer.from('chara\0' + Buffer.from(JSON.stringify(card), 'utf8').toString('base64'), 'latin1')
  const chunk = Buffer.alloc(12 + payload.length)
  chunk.writeUInt32BE(payload.length, 0)
  chunk.write('tEXt', 4, 4, 'ascii')
  payload.copy(chunk, 8)
  chunk.writeUInt32BE(0, 8 + payload.length)
  const end = Buffer.alloc(12)
  end.writeUInt32BE(0, 0)
  end.write('IEND', 4, 4, 'ascii')
  return Buffer.concat([signature, chunk, end])
}

test('人物卡或世界书重命名与删除会同步绑定关系', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-worldbook-binding-moves-'))
  try {
    const store = createFileResourceStore({ dataRoot: root })
    const cardPath = await store.importCard({ name: '角色.json', text: '{}' }, { name: '角色' })
    const worldBookPath = await store.importWorldBook({ name: '旧世界书.json', originalText: '{"entries":{}}' }, { name: '旧世界书', entries: {} })
    await store.bindWorldBook(cardPath, worldBookPath)

    const renamedCard = (await store.rename(cardPath, '新角色')).path
    const renamedWorldBook = (await store.rename(worldBookPath, '新世界书')).path
    assert.deepEqual(await store.worldBookBindingForCard(renamedCard), { kind: 'standalone', path: renamedWorldBook, available: true })

    await store.remove(renamedWorldBook)
    assert.deepEqual(await store.worldBookBindingForCard(renamedCard), { kind: 'none' })
    await store.bindWorldBook(renamedCard, null)
    await store.remove(renamedCard)
    assert.deepEqual(JSON.parse(await readFile(path.join(root, '.worldbook-bindings.json'), 'utf8')), {})
  } finally { await rm(root, { recursive: true, force: true }) }
})

for (const interrupted of [false, true]) {
  test(`new card publication ${interrupted ? 'recovers after interruption' : 'rolls back on write failure'}`, async t => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-card-publication-'))
    t.after(() => rm(dataRoot, { recursive: true, force: true }))
    const resources = createFileResourceStore({ dataRoot, mutationFault({ side, index }) {
      if (side === 'after' && index === 1) throw Object.assign(new Error('write stopped'), { code: interrupted ? 'DSH_TAVERN_SIMULATED_CRASH' : 'ENOSPC' })
    } })
    const cardPath = 'cards/test.json', text = '{"name":"test"}', card = JSON.parse(text)
    const pngBytes = pngCardBuffer(card)
    await assert.rejects(resources.importCard({ name: 'test.png', kind: 'png', fileBytes: pngBytes, text }, card), /write stopped/)
    assert.deepEqual(await resources.list('card'), [])
    const restarted = createFileResourceStore({ dataRoot })
    await restarted.ensure()
    assert.deepEqual(await restarted.list('card'), interrupted ? [cardPath] : [])
    assert.deepEqual(await restarted.readCard(cardPath), interrupted ? card : undefined)
    assert.deepEqual(await restarted.readCardImage(cardPath), interrupted ? stripPngTextChunks(pngBytes) : undefined)
  })
}

test('人物卡删除可重试，也支持缺少 ID 的旧卡', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-card-deletion-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const resources = createFileResourceStore({ dataRoot })
  const profileData = createProfileDataStore({ dataRoot })
  const cardStorage = createCardStorage({ dataRoot, profileData })
  const deletion = createCardDeletion({ resources, cardStorage })
  const material = await resources.importText('source', { name: '剧本.txt', text: '剧本正文' })

  for (const card of [{ name: '新版', meta: { id: 'new-card' } }, { name: '旧版' }]) {
    const cardPath = await resources.importCard({ name: card.name + '.json' }, card)
    await resources.bindMaterial(cardPath, material)

    const deleted = { deleted: true, cardPath }
    assert.deepEqual(await deletion.remove(cardPath), deleted)
    assert.deepEqual(await deletion.remove(cardPath), deleted)
    assert.equal(await resources.readCard(cardPath), undefined)
    assert.equal(await profileData.readText('originals/' + cardPath), undefined)
    assert.deepEqual(await resources.cardsForMaterial(material), [])
    await assert.rejects(cardStorage.resolve(cardPath), /Card has no identity/)
  }
})

test('标准酒馆预设从资料库迁移到预设库并同步对话引用', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-files-'))
  try {
    const store = createFileResourceStore({ dataRoot: root })
    const presetText = JSON.stringify({ prompts: [{ identifier: 'main', name: '主提示词', role: 'system', content: '正文' }], prompt_order: [{ order: [{ identifier: 'main', enabled: true }] }] })
    const oldPath = await store.importText('source', { name: '旧预设.json', text: presetText })
    await store.importText('source', { name: '普通数据.json', text: '{"items":[1,2]}' })
    await writeFile(path.join(root, '.file-resources-v1.json'), JSON.stringify({ schemaVersion: 3 }))
    const chat = { id: 'chat-1', workspace: { sourcePaths: [oldPath], mountedResources: [{ kind: 'source', path: oldPath, label: '旧预设' }] } }

    const marker = await store.migrateLegacy({ chats: [{ id: chat.id }] }, async function () {}, async function () {}, async function () { return chat }, async function (next) { Object.assign(chat, next) })

    assert.equal(marker.schemaVersion, 4)
    assert.equal(await store.readText('presets/旧预设.json'), presetText)
    assert.equal(await store.readText('materials/旧预设.json'), undefined)
    assert.equal(await store.readText('materials/普通数据.json'), '{"items":[1,2]}')
    assert.deepEqual(chat.workspace.sourcePaths, [])
    assert.deepEqual(chat.workspace.mountedResources, [{ kind: 'preset', path: 'presets/旧预设.json', label: '旧预设' }])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('旧 scripts 副本迁移为资料引用，同名资料优先且旧副本可恢复', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-files-'))
  try {
    const store = createFileResourceStore({ dataRoot: root })
    const cardPath = await store.importCard({ name: '角色.json', text: '{"name":"角色"}' }, { name: '角色' })
    const materialPath = await store.importText('source', { name: '故事.txt', text: '资料正文' })
    const legacyPath = await store.importText('script', { name: '故事.txt', text: '旧副本正文' }, cardPath)
    await writeFile(path.join(root, '.file-resources-v1.json'), JSON.stringify({ schemaVersion: 2 }))

    const marker = await store.migrateLegacy({ chats: [] }, async function () {}, async function () {}, async function () {}, async function () {})
    assert.equal(marker.schemaVersion, 4)
    assert.equal(await store.scriptForCard(cardPath), materialPath)
    assert.equal(await store.readText(materialPath), '资料正文')
    await assert.rejects(readFile(path.join(root, 'resources', legacyPath)), /ENOENT/)
    assert.equal(await readFile(path.join(root, 'legacy-id-storage/script-copies/角色/故事.txt'), 'utf8'), '旧副本正文')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('人物卡副本保留当前工作数据和大写 PNG，独立 ID 且重名不覆盖', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'card-copy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createFileResourceStore({ dataRoot: root })
  await store.ensure()
  const card = { kind: 'tavern-card-workspace', version: 1, meta: { id: 'source-id' }, raw: { name: 'source', data: { name: 'source', description: 'current edits', extensions: { preserved: true } } } }
  await store.writeWorking('cards/source.json', JSON.stringify(card))
  const image = pngCardBuffer({ name: 'old original' })
  await mkdir(path.join(root, 'originals/cards'), { recursive: true })
  await writeFile(path.join(root, 'originals/cards/source.PNG'), image)
  const copied = await store.copyCard('cards/source.json', 'copy')
  assert.equal(copied.imageCopied, true)
  assert.deepEqual(await store.readCardImage(copied.path), stripPngTextChunks(image))
  const preview = await store.cardImagePreview(copied.path)
  assert.match(preview.revision, /^"[0-9a-z]+-[0-9a-z]+"$/)
  const thumbnail = await preview.read()
  assert.deepEqual(thumbnail, stripPngTextChunks(image))
  assert.ok(thumbnail.length < image.length)
  assert.equal(thumbnail.includes(Buffer.from('chara')), false)
  assert.equal(thumbnail.subarray(-8, -4).toString('ascii'), 'IEND')
  const saved = await store.readCard(copied.path)
  assert.notEqual(saved.meta.id, card.meta.id)
  assert.equal(saved.raw.data.name, 'copy')
  assert.equal(saved.raw.data.description, 'current edits')
  assert.deepEqual(await store.readCard('cards/source.json'), card)
  await assert.rejects(store.copyCard('cards/source.json', 'copy'), /已存在/)
  assert.deepEqual(await store.readCard(copied.path), saved)
  const results = await Promise.allSettled([store.copyCard('cards/source.json', 'race'), store.copyCard('cards/source.json', 'race')])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
})

for (const kind of ['worldbook', 'json', 'png']) {
  test('重命名保留导入和更新时间：' + kind, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tavern-rename-time-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const store = createFileResourceStore({ dataRoot: root })
    const resource = kind === 'worldbook'
      ? await store.importWorldBook({ name: 'old.json' }, { entries: {} })
      : await store.importCard({ name: 'old.' + kind, kind, fileB64: pngCardBuffer({ name: 'old' }).toString('base64') }, { name: 'old', character_book: { entries: [] } })
    if (kind === 'worldbook') await utimes(path.join(root, 'originals', resource), 1600000000, 1600000000)
    await utimes(path.join(root, 'resources', resource), 1600000100, 1600000100)
    const before = await store.metadata(resource)
    const renamed = await store.rename(resource, 'new')
    assert.deepEqual(await store.metadata(renamed.path), before)
    if (kind === 'png') assert.equal(await store.hasCardImage(renamed.path), true)
    if (kind === 'worldbook') await rm(path.join(root, 'originals', renamed.path))
    const fallback = await store.metadata(renamed.path)
    const again = await store.rename(renamed.path, 'again')
    assert.deepEqual(await store.metadata(again.path), fallback)
  })
}

test('全局世界书选择持久化，重命名跟随、删除清理并保留人物卡绑定', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tavern-global-books-'))
  try {
    let store = createFileResourceStore({ dataRoot: root })
    const book = await store.importWorldBook({ name: '通用.json', originalText: '{"entries":{}}' }, { name: '通用', entries: {} })
    const card = await store.importCard({ name: '人物.json', text: '{}' }, { name: '人物' })
    await Promise.all([store.bindWorldBook(card, book), store.setGlobalWorldBook(book, true)])
    assert.equal((await store.worldBookBindingForCard(card)).path, book)
    await store.setGlobalWorldBook(book, true)
    store = createFileResourceStore({ dataRoot: root })
    assert.deepEqual(await store.globalWorldBookSources(), [{ kind: 'standalone', path: book }])
    const renamed = (await store.rename(book, '新通用')).path
    assert.deepEqual(await store.globalWorldBookSources(), [{ kind: 'standalone', path: renamed }])
    await store.setGlobalWorldBook(renamed, false)
    assert.equal((await store.worldBookBindingForCard(card)).path, renamed)
    await store.setGlobalWorldBook(renamed, true)
    await store.remove(renamed)
    assert.deepEqual(await store.globalWorldBookSources(), [])
    await assert.rejects(store.setGlobalWorldBook(renamed, true), /世界书不存在/)
    await assert.rejects(store.setGlobalWorldBook('../bad', true), /路径/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('并发剧本绑定和解绑不覆盖其他卡，独占约束在提交时检查', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'material-bindings-'))
  try {
    const store = createFileResourceStore({ dataRoot: root })
    const a = await store.importCard({ name: 'a.json', text: '{}' }, {})
    const b = await store.importCard({ name: 'b.json', text: '{}' }, {})
    const x = await store.importText('source', { name: 'x.txt', text: 'X' })
    const y = await store.importText('source', { name: 'y.txt', text: 'Y' })
    await Promise.all([store.bindMaterial(a, x), store.bindMaterial(b, y)])
    assert.equal(await store.scriptForCard(a), x)
    assert.equal(await store.scriptForCard(b), y)
    await Promise.all([store.unbindMaterial(a), store.bindMaterial(b, y)])
    assert.equal(await store.scriptForCard(a), undefined)
    assert.equal(await store.scriptForCard(b), y)
    await store.unbindMaterial(b)
    const attempts = await Promise.allSettled([store.bindMaterial(a, x), store.bindMaterial(b, x)])
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal((await store.cardsForMaterial(x)).length, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('同名剧本按内容导入，相同内容跨卡也保持独立绑定', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'script-import-'))
  try {
    const store = createFileResourceStore({ dataRoot: root })
    const a = await store.importCard({ name: 'a.json', text: '{}' }, {})
    const b = await store.importCard({ name: 'b.json', text: '{}' }, {})
    const old = await store.importText('source', { name: 'story.txt', text: 'OLD' })
    const current = await store.importBoundScript(a, { name: 'story.txt', text: 'NEW' })
    assert.notEqual(current, old)
    assert.equal(await store.readText(current), 'NEW')
    assert.equal(await store.readText(old), 'OLD')
    assert.equal(await store.importBoundScript(a, { name: 'story.txt', text: 'OLD' }), old)
    const copy = await store.importBoundScript(b, { name: 'story.txt', text: 'OLD' })
    assert.notEqual(copy, old)
    assert.equal(await store.scriptForCard(a), old)
    assert.equal(await store.scriptForCard(b), copy)
    await assert.rejects(store.importBoundScript('cards/missing.json', { name: 'lost.txt', text: 'lost' }))
    assert.equal((await store.list('source')).some(path => path.includes('lost')), false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('直接放入 materials/ 和 scripts/ 的 GBK/UTF-16 文本自动探测编码、按 revision 缓存，坏文件拒绝且不阻断其他操作', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-text-encoding-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createFileResourceStore({ dataRoot: root })
  await store.ensure()

  // Issue #1780 样本字节：无 BOM GBK/GB18030（「★☆★☆★☆轻小」+ 正文换行）
  const gbkBytes = Buffer.from([
    0xa1, 0xef, 0xa1, 0xee, 0xa1, 0xef, 0xa1, 0xee, 0xa1, 0xef, 0xa1, 0xee,
    0xc7, 0xe1, 0xd0, 0xa1, 0x0d, 0x0a, 0xc9, 0xfa, 0xc3, 0xfc
  ])
  const subDir = path.join(root, 'resources', 'materials', '普通')
  await mkdir(subDir, { recursive: true })
  const gbkFile = path.join(subDir, '命运.txt')
  await writeFile(gbkFile, gbkBytes)

  // scripts/ 旧目录同样支持编码探测
  const legacyScriptDir = path.join(root, 'resources', 'scripts', '角色')
  await mkdir(legacyScriptDir, { recursive: true })
  await writeFile(path.join(legacyScriptDir, '旧剧本.txt'), gbkBytes)

  // 带 BOM 的 UTF-16LE 与 UTF-8 文件都能正确解码且剥离 BOM
  await writeFile(
    path.join(root, 'resources', 'materials', 'utf16.txt'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('雨夜灯火', 'utf16le')])
  )
  await writeFile(
    path.join(root, 'resources', 'materials', 'utf8-bom.txt'),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一章 启程', 'utf8')])
  )

  // 无法解码的二进制/含 NUL 文件应明确拒绝
  await writeFile(path.join(root, 'resources', 'materials', '损坏.txt'), Buffer.from([0x41, 0x00, 0x42, 0x00]))

  // 额外中文编码：Big5 繁体、无 BOM UTF-16LE、UTF-32LE（带 BOM）、HZ-GB-2312
  const big5Sample = Buffer.from([
    0xb2, 0xc4, 0xa4, 0x40, 0xb3, 0xb9, 0x20, 0xc1, 0x63, 0xc5, 0xe9, 0xa4, 0xa4, 0xa4, 0xe5,
    0xa4, 0x70, 0xbb, 0xa1, 0xa1, 0x41, 0xb3, 0x6f, 0xac, 0x4f, 0xb4, 0xfa, 0xb8, 0xd5, 0xa1, 0x43
  ])
  await writeFile(path.join(root, 'resources', 'materials', '繁體.txt'), big5Sample)
  await writeFile(
    path.join(root, 'resources', 'materials', '无bom-utf16.txt'),
    Buffer.from('第一章 夜雨重逢\r\n这是无 BOM 的 UTF-16LE 剧本正文。', 'utf16le')
  )
  const utf32Text = '第一章 UTF-32 剧本'
  const utf32Buf = Buffer.alloc(4 + Array.from(utf32Text).length * 4)
  utf32Buf[0] = 0xff; utf32Buf[1] = 0xfe; utf32Buf[2] = 0x00; utf32Buf[3] = 0x00
  Array.from(utf32Text).forEach((ch, idx) => utf32Buf.writeUInt32LE(ch.codePointAt(0), 4 + idx * 4))
  await writeFile(path.join(root, 'resources', 'materials', 'utf32.txt'), utf32Buf)
  await writeFile(path.join(root, 'resources', 'materials', 'hz.txt'), Buffer.from('~{5ZR;UB~} ~{VPND>g1>~}', 'ascii'))

  // 角色卡 JSON 中的 U+FFFD 装饰字符不受影响
  await writeFile(path.join(root, 'resources', 'cards', 'glitch.json'), JSON.stringify({ name: '信号\uFFFD中断' }))

  assert.equal(await store.readText('materials/普通/命运.txt'), '★☆★☆★☆轻小\r\n生命')
  assert.equal(await store.readText('scripts/角色/旧剧本.txt'), '★☆★☆★☆轻小\r\n生命')
  assert.equal(await store.readText('materials/utf16.txt'), '雨夜灯火')
  assert.equal(await store.readText('materials/utf8-bom.txt'), '第一章 启程')
  assert.equal(await store.readText('materials/繁體.txt'), '第一章 繁體中文小說，這是測試。')
  assert.equal(await store.readText('materials/无bom-utf16.txt'), '第一章 夜雨重逢\r\n这是无 BOM 的 UTF-16LE 剧本正文。')
  assert.equal(await store.readText('materials/utf32.txt'), utf32Text)
  assert.equal(await store.readText('materials/hz.txt'), '第一章 中文剧本')
  await assert.rejects(store.readText('materials/损坏.txt'), err => err?.code === 'DSH_TAVERN_TEXT_ENCODING' && /UTF-8/.test(err.message))
  assert.deepEqual(await store.readCard('cards/glitch.json'), { name: '信号\uFFFD中断' })

  // 命中同一 revision 的缓存后不再重复走 UTF-8 探测失败路径
  const attemptedEncodings = []
  const OriginalTextDecoder = globalThis.TextDecoder
  globalThis.TextDecoder = class TrackingTextDecoder extends OriginalTextDecoder {
    constructor(label, options) {
      attemptedEncodings.push(String(label).toLowerCase())
      super(label, options)
    }
  }
  try {
    assert.equal(await store.readText('materials/普通/命运.txt'), '★☆★☆★☆轻小\r\n生命')
    assert.deepEqual(attemptedEncodings, ['gb18030'])

    // 外部覆盖为 UTF-8 后 revision 变化，自动失效重判为 utf-8
    attemptedEncodings.length = 0
    await writeFile(gbkFile, Buffer.from('已另存为 UTF-8 的全新正文', 'utf8'))
    assert.equal(await store.readText('materials/普通/命运.txt'), '已另存为 UTF-8 的全新正文')
    assert.deepEqual(attemptedEncodings, ['utf-8'])
  } finally {
    globalThis.TextDecoder = OriginalTextDecoder
  }

  // 目录中存在同名无法解码文件时，importBoundScript 不崩溃，安全生成新编号文件
  const card = await store.importCard({ name: 'hero.json', text: '{}' }, { name: 'hero' })
  const bound = await store.importBoundScript(card, { name: '损坏.txt', text: '正常新剧本' })
  assert.equal(bound, 'materials/损坏 (1).txt')
  assert.equal(await store.readText(bound), '正常新剧本')
})

test('materials/ 允许挂载大量图片，剧本列举与读取按类型过滤、探测前 4KB 二进制头、限制单文件大小与并发并缓存摘要', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-materials-filter-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createFileResourceStore({ dataRoot: root, maxTextBytes: 1024 })
  await store.ensure()

  const materialsDir = path.join(root, 'resources', 'materials')
  await mkdir(path.join(materialsDir, 'gallery'), { recursive: true })
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
  for (let i = 0; i < 20; i++) {
    await writeFile(path.join(materialsDir, 'gallery', `cg-${i}.png`), pngHeader)
    await writeFile(path.join(materialsDir, 'gallery', `bg-${i}.webp`), Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 '))
  }
  await writeFile(path.join(materialsDir, 'plain-no-ext'), Buffer.from('第一章 旅途\n无扩展名纯文本剧本。', 'utf8'))
  await writeFile(path.join(materialsDir, 'binary-no-ext'), Buffer.concat([pngHeader, Buffer.alloc(64, 1)]))
  await writeFile(path.join(materialsDir, 'oversized.txt'), Buffer.from('甲'.repeat(600), 'utf8'))
  for (let i = 0; i < 8; i++) {
    await writeFile(path.join(materialsDir, `story-${i}.txt`), Buffer.from(`第${i + 1}章 序幕\n这是第 ${i + 1} 份正常剧本文本。`, 'utf8'))
  }

  assert.equal(isBinaryMediaResourcePath('materials/gallery/cg-0.png'), true)
  assert.equal(isBinaryMediaResourcePath('materials/plain-no-ext'), false)

  // list('source') 自动跳过媒体扩展名，但保留无扩展名文本（图片本体仍完整存在于磁盘上）
  const listed = await store.list('source')
  assert.equal(listed.some(p => p.endsWith('.png') || p.endsWith('.webp')), false)
  assert.equal(listed.includes('materials/plain-no-ext'), true)
  assert.equal((await store.list('source', { includeBinary: true })).filter(p => p.endsWith('.png')).length, 20)

  // readText 对媒体扩展名、无扩展名二进制头、超限文件均提前拒绝
  await assert.rejects(store.readText('materials/gallery/cg-0.png'), err => err?.code === 'DSH_TAVERN_NON_TEXT_RESOURCE')
  await assert.rejects(store.readText('materials/binary-no-ext'), err => err?.code === 'DSH_TAVERN_NON_TEXT_RESOURCE')
  await assert.rejects(store.readText('materials/oversized.txt'), err => err?.code === 'DSH_TAVERN_TEXT_TOO_LARGE')
  assert.match(await store.readText('materials/plain-no-ext'), /无扩展名纯文本剧本/)

  // script-library 并发池上限 + 按 version 缓存摘要 + 过滤非文本
  const versions = new Map()
  let activeReads = 0, maxActiveReads = 0, readCalls = 0
  const baseReader = createScriptReader({
    resources: store,
    version: async p => versions.get(p) || 'v1'
  })
  const trackingReadScript = async p => {
    readCalls++
    activeReads++
    maxActiveReads = Math.max(maxActiveReads, activeReads)
    try {
      await new Promise(resolve => setTimeout(resolve, 5))
      return await baseReader(p)
    } finally {
      activeReads--
    }
  }
  const library = createScriptLibrary({
    fileResources: store,
    readScript: trackingReadScript,
    version: async p => versions.get(p) || 'v1',
    listConcurrency: 3
  })

  const first = await library.listSources()
  assert.ok(maxActiveReads <= 3, `并发度不应超过 3，实际为 ${maxActiveReads}`)
  assert.equal(first.some(item => item.path.endsWith('.png') || item.path === 'materials/binary-no-ext'), false)
  assert.equal(first.some(item => item.path === 'materials/plain-no-ext' && item.sourceChars > 0), true)
  assert.equal(first.some(item => item.path === 'materials/oversized.txt' && Boolean(item.readError)), true)
  assert.equal(first.filter(item => item.path.startsWith('materials/story-')).length, 8)

  // 同版本二次列出命中摘要缓存，不再重读已缓存文本
  const readsAfterFirst = readCalls
  const second = await library.listSources()
  assert.equal(second.length, first.length)
  // 只有未缓存的 binary-no-ext / oversized.txt 会再探查，已缓存的 9 份正常剧本全部命中缓存
  assert.equal(readCalls - readsAfterFirst, 2)

  // 修改单份剧本版本后仅重读该份
  versions.set('materials/story-0.txt', 'v2')
  const readsBeforeBump = readCalls
  await library.listSources()
  assert.equal(readCalls - readsBeforeBump, 3)
})
