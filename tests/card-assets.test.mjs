import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync, crc32 as zlibCrc32 } from 'node:zlib'
import vm from 'node:vm'
import { buildEmbeddedCardContents, cardAssetSource, cardImport, cardImportFromCard, pngCardPayload, pngWithCard, pngWithTextChunks, readPngTextChunks } from '../tavern-plugin/lib/domain/card-assets.js'
import { readCardArchive } from '../tavern-plugin/lib/domain/card-archive.js'
import { createCastAssets } from '../tavern-plugin/lib/domain/cast-assets.js'
import { writeDshCard } from '../tavern-plugin/lib/domain/dsh-card-export.js'
import { openZipFile } from '../tavern-plugin/lib/domain/zip-file.js'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { syntheticFixture } from './helpers/synthetic-link-fixture.mjs'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000049454e44ae426082', 'hex')
const textChunk = (key, value) => {
  const body = Buffer.concat([Buffer.from('tEXt'), Buffer.from(key + '\0' + value, 'latin1')])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4, 0); body.copy(chunk, 4)
  return chunk
}
// A distinct, well-formed PNG per tag.
const png = tag => Buffer.concat([PNG.subarray(0, 33), textChunk('tag', tag), PNG.subarray(33)])
function store() {
  const files = new Map()
  return {
    files,
    async readJson(path) { return files.has(path) ? JSON.parse(files.get(path)) : undefined },
    async updateJson(path, change) { const next = change(files.has(path) ? JSON.parse(files.get(path)) : undefined); files.set(path, JSON.stringify(next)); return next },
    async writeBytes(path, data) { files.set(path, Buffer.from(data)) },
    async readBytes(path) { return files.get(path) }
  }
}

test('导入角色素材再导出 DSHCARD：主角立绘、其他人物和未知素材能重新导入', async t => {
  const cast = createCastAssets({ store: store() })
  const collected = {
    emotions: [{ name: 'happy', ext: 'png', bytes: png('joy') }, { name: '开心', ext: 'png', bytes: png('joy2') }, { name: 'thinking', ext: 'png', bytes: png('think') }],
    backgrounds: [{ name: 'main', ext: 'png', bytes: png('bg') }],
    cover: null, extras: [{ type: 'x-risu-asset', name: 'bgm', ext: 'mp3', bytes: Buffer.from('ID3bgm') }],
    cast: [{ name: '老周', aliases: ['周叔'], avatar: png('zhou'), sprites: { anger: png('zhou-angry') }, voices: { openai: 'onyx' } }], skipped: 0
  }
  const summary = await cast.importCardAssets({ cardPath: 'cards/a.json', name: '林曦', collected })
  assert.deepEqual(summary, { sprites: 2, backgrounds: 1, avatars: 1, kept: 3, unmatched: ['thinking'] })
  const manifest = await cast.read('cards/a.json')
  assert.deepEqual(manifest.characters.map(item => [item.name, Object.keys(item.sprites)]), [['林曦', ['joy']], ['老周', ['anger']]])
  assert.equal(manifest.backgrounds.length, 1)
  assert.deepEqual(manifest.extras.map(item => [item.type, item.name]), [['emotion', 'happy'], ['emotion', 'thinking'], ['x-risu-asset', 'bgm']])

  const files = new Map()
  for (const file of [...manifest.characters.flatMap(item => [item.avatar, ...Object.values(item.sprites)]), ...manifest.backgrounds.map(item => item.file), ...manifest.extras.map(item => item.file)].filter(Boolean)) files.set(file, await cast.readFile('cards/a.json', file))
  const contents = buildEmbeddedCardContents({ document: { spec: 'chara_card_v2', data: { name: '林曦', description: 'd', extensions: { other: 1 } } }, manifest, characterName: '林曦', readFile: file => files.get(file) })
  const file = join(syntheticFixture(t, 'card-assets-'), 'card.dshcard')
  await writeDshCard({ file, card: contents.card, cover: png('cover'), entries: contents.files.map(({ path, content }) => ({ path, data: content })) })
  const entries = readZipEntries(await readFile(file))
  const exported = JSON.parse(entries.get('card.json').toString('utf8'))
  assert.equal(exported.spec, 'chara_card_v3')
  assert.deepEqual(exported.data.group_only_greetings, [])
  assert.equal(exported.data.extensions.other, 1, '已有扩展保留')
  assert.deepEqual(exported.data.assets.map(item => [item.type, item.name]), [['icon', 'main'], ['emotion', 'joy'], ['background', 'main'], ['emotion', 'happy'], ['emotion', 'thinking'], ['x-risu-asset', 'bgm']])
  for (const asset of exported.data.assets) assert.ok(entries.has(asset.uri.replace('embeded://', '')), asset.uri)
  assert.deepEqual(exported.data.extensions.dsh_tavern.cast.characters.map(item => [item.name, Object.keys(item.sprites), item.voices]), [['林曦', ['joy'], {}], ['老周', ['anger'], { openai: 'onyx' }]])

  const zip = await openZipFile(file)
  t.after(() => zip.close())
  const { card, resolve } = await readCardArchive(zip)
  const again = cardImportFromCard({ card, resolve, name: '林曦.dshcard' })
  const copy = createCastAssets({ store: store() })
  await copy.importCardAssets({ cardPath: 'cards/b.json', name: '林曦', collected: again.collected })
  const restored = await copy.read('cards/b.json')
  assert.deepEqual(restored.characters.map(item => [item.name, item.aliases, Object.keys(item.sprites), Boolean(item.avatar), item.voices || {}]),
    [['林曦', [], ['joy'], false, {}], ['老周', ['周叔'], ['anger'], true, { openai: 'onyx' }]])
  assert.equal(restored.backgrounds.length, 1)
  assert.deepEqual(restored.extras.map(item => [item.type, item.name]), manifest.extras.map(item => [item.type, item.name]))
  assert.ok(pngWithCard(png('c'), '{}').includes(Buffer.from('IEND')))
})

function buildChunk(type, body) {
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), body])
  const out = Buffer.alloc(payload.length + 8)
  out.writeUInt32BE(body.length, 0)
  payload.copy(out, 4)
  out.writeUInt32BE(zlibCrc32(payload), payload.length + 4)
  return out
}

function pngWithRawChunks(chunks) {
  return Buffer.concat([PNG.subarray(0, 33), ...chunks, PNG.subarray(33)])
}

function ztxtChunk(keyword, value) {
  return buildChunk('zTXt', Buffer.concat([Buffer.from(keyword + '\0', 'latin1'), Buffer.from([0]), deflateSync(Buffer.from(value, 'latin1'))]))
}

function itxtChunk(keyword, text, { compressed = false } = {}) {
  const raw = Buffer.from(text, 'utf8')
  const payload = compressed ? deflateSync(raw) : raw
  return buildChunk('iTXt', Buffer.concat([
    Buffer.from(keyword + '\0', 'latin1'),
    Buffer.from([compressed ? 1 : 0, 0]),
    Buffer.from('en\0\0', 'utf8'),
    payload,
  ]))
}

async function browserCardParser() {
  const mainSource = await readFile(new URL('../tavern-plugin/src/client/main.js', import.meta.url), 'utf8')
  const sliceFn = (startMarker, endMarker) => {
    const start = mainSource.indexOf(startMarker)
    const end = mainSource.indexOf(endMarker, start)
    assert.ok(start >= 0 && end > start, startMarker)
    return mainSource.slice(start, end)
  }
  const snippet = [
    sliceFn('function ascii(', '\n\t\t// A card\'s cover.'),
    sliceFn('function bytesToBase64(', '\n\t\t// @include interaction-diagnostics.js'),
    sliceFn('async function inflatePngDeflate(', '\n\t\tconst MOBILE_IMPORT_SORTS'),
  ].join('\n')
  return vm.runInNewContext(snippet + ';parseCardFile', {
    Uint8Array, Blob, DecompressionStream, TextDecoder, TextEncoder, atob, btoa, Promise, Error,
  })
}

const asBrowserFile = (bytes, name) => Object.assign(new Blob([bytes]), { name })
const b64 = obj => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')

test('PNG 解析优先选择 ccv3、支持 zTXt/iTXt、跳过无关损坏块并补全 cardImport b64', async () => {
  const v2 = { spec: 'chara_card_v2', data: { name: 'V2旧名', description: 'old' } }
  const v3 = { spec: 'chara_card_v3', data: { name: 'V3新名', description: 'new', character_version: '3.2.0' } }

  // 1. 双块 PNG 且 chara(V2) 在 ccv3(V3) 之前 -> 必须选 ccv3
  const dualPng = pngWithRawChunks([
    textChunk('chara', b64(v2)),
    textChunk('ccv3', b64(v3)),
  ])
  const dualPayload = pngCardPayload(dualPng, 'dual.png', {}, { rawBytes: true })
  assert.equal(JSON.parse(Buffer.from(dualPayload.b64, 'base64').toString('utf8')).data.name, 'V3新名')
  assert.equal(cardAssetSource(dualPayload).card.data.name, 'V3新名')

  // 2. zTXt (含大写关键词、空白换行与无关损坏 Exif 块)
  const ztxtPng = pngWithRawChunks([
    buildChunk('zTXt', Buffer.concat([Buffer.from('RawProfileTypeExif\0\0', 'latin1'), Buffer.from('not-valid-zlib')])),
    ztxtChunk('Chara', b64(v2)),
    ztxtChunk('CCV3', b64(v3).replace(/(.{16})/g, '$1\n')),
  ])
  const ztxtPayload = pngCardPayload(ztxtPng, 'ztxt.png', {}, { rawBytes: true })
  assert.equal(JSON.parse(Buffer.from(ztxtPayload.b64, 'base64').toString('utf8')).data.character_version, '3.2.0')
  assert.equal(cardAssetSource(ztxtPayload).card.data.name, 'V3新名')

  // 3. iTXt 未压缩原始 UTF-8 JSON + 压缩 iTXt base64
  const itxtRawJsonPng = pngWithRawChunks([
    textChunk('chara', b64(v2)),
    itxtChunk('ccv3', JSON.stringify(v3), { compressed: false }),
  ])
  const itxtRawPayload = pngCardPayload(itxtRawJsonPng, 'itxt-raw.png', {}, { rawBytes: true })
  assert.equal(JSON.parse(Buffer.from(itxtRawPayload.b64, 'base64').toString('utf8')).data.name, 'V3新名')
  assert.equal(cardAssetSource(itxtRawPayload).card.data.name, 'V3新名')

  const itxtCompressedPng = pngWithRawChunks([
    itxtChunk('ccv3', b64(v3), { compressed: true }),
  ])
  const itxtCompressedPayload = pngCardPayload(itxtCompressedPng, 'itxt-z.png', {}, { rawBytes: true })
  assert.equal(JSON.parse(Buffer.from(itxtCompressedPayload.b64, 'base64').toString('utf8')).data.name, 'V3新名')

  // 4. cardImport 收到缺 b64 的 png payload 时自动提取 b64（修复 /api/characters/import PNG 崩溃）
  const autoImported = cardImport({ kind: 'png', name: 'auto.png', fileB64: itxtCompressedPng.toString('base64') })
  assert.equal(JSON.parse(Buffer.from(autoImported.payload.b64, 'base64').toString('utf8')).data.name, 'V3新名')

  // 5. 客户端 parseCardFile VM 验证：同样支持 ccv3 优先与 zTXt/iTXt
  const parseCardFile = await browserCardParser()
  const browserDual = await parseCardFile(asBrowserFile(dualPng, 'dual.png'))
  assert.equal(JSON.parse(Buffer.from(browserDual.b64, 'base64').toString('utf8')).data.name, 'V3新名')
  const browserZtxt = await parseCardFile(asBrowserFile(ztxtPng, 'ztxt.png'))
  assert.equal(JSON.parse(Buffer.from(browserZtxt.b64, 'base64').toString('utf8')).data.name, 'V3新名')
  const browserItxt = await parseCardFile(asBrowserFile(itxtCompressedPng, 'itxt.png'))
  assert.equal(JSON.parse(Buffer.from(browserItxt.b64, 'base64').toString('utf8')).data.name, 'V3新名')
  const browserItxtRaw = await parseCardFile(asBrowserFile(itxtRawJsonPng, 'itxt-raw.png'))
  assert.equal(JSON.parse(Buffer.from(browserItxtRaw.b64, 'base64').toString('utf8')).data.name, 'V3新名')
})

test('PNG 文本块跨块累计解压字节受总预算限制', () => {
  const bytes = pngWithRawChunks([
    ztxtChunk('chara', JSON.stringify({ name: '第一章' })),
    itxtChunk('ccv3', JSON.stringify({ name: '第二章' }), { compressed: true })
  ])
  const chunks = [...readPngTextChunks(bytes, { maxInflatedBytes: 1024, maxTotalInflatedBytes: 1024 })]
  assert.deepEqual(chunks.map(chunk => chunk.keyword), ['chara', 'ccv3'])
  const total = chunks.reduce((sum, chunk) => sum + chunk.bytes.length, 0)
  assert.ok(total > 0)
  assert.throws(() => [...readPngTextChunks(bytes, { maxInflatedBytes: 1024, maxTotalInflatedBytes: total - 1 })], /PNG 文本块解压数据超过上限/)
  assert.deepEqual([...readPngTextChunks(bytes, { maxInflatedBytes: 2, maxTotalInflatedBytes: 1024 })], [], '单块上限未触及总预算时仍跳过超限块')
  assert.throws(() => [...readPngTextChunks(pngWithRawChunks([ztxtChunk('chara', JSON.stringify({ name: '超长块' }))]),
    { maxInflatedBytes: 4, maxTotalInflatedBytes: 4 })], /PNG 文本块解压数据超过上限/)

  const plain = pngWithRawChunks([textChunk('chara', JSON.stringify({ name: '明文块' }))])
  assert.throws(() => [...readPngTextChunks(plain, { maxTotalInflatedBytes: 4 })], /PNG 文本块解压数据超过上限/)
})

test('损坏的 CCV3 不遮蔽有效 chara，正文和素材都读取最后一个有效的旧版块', async () => {
  const parseCardFile = await browserCardParser()
  const legacy = { name: '旧版角色', extensions: { risuai: { emotions: [['微笑', '__asset:1']] } } }
  const asset = png('smile')
  const bytes = pngWithRawChunks([
    textChunk('chara', b64({ name: '最早的版本' })),
    ztxtChunk('ChArA', b64(legacy)),
    textChunk('CCV3', Buffer.from('broken JSON').toString('base64')),
    itxtChunk('ccv3', '{', { compressed: true }),
    textChunk('chara', b64([])),
    ztxtChunk('chara-ext-asset_:1', asset.toString('base64')),
  ])
  const payload = pngCardPayload(bytes, 'fallback.png', {}, { rawBytes: true })
  assert.equal(payload.b64, b64(legacy))
  assert.equal((await parseCardFile(asBrowserFile(bytes, payload.name))).b64, payload.b64)
  assert.deepEqual(cardAssetSource({ kind: 'png', fileBytes: bytes }).card, legacy)
  for (const input of [payload, { kind: 'png', fileB64: bytes.toString('base64') }]) {
    const imported = cardImport(input)
    assert.equal(imported.payload.b64, payload.b64)
    assert.deepEqual(imported.collected.emotions, [{ name: '微笑', ext: 'png', bytes: asset }])
  }
})

test('同类块以后一个有效块为准，后续的坏块和低优先级块不覆盖它', async () => {
  const parseCardFile = await browserCardParser()
  const latest = { spec: 'chara_card_v3', data: { name: '最终稿' } }
  const bytes = pngWithRawChunks([
    textChunk('ccv3', b64({ name: '首稿' })),
    itxtChunk('Ccv3', JSON.stringify(latest), { compressed: true }),
    ztxtChunk('CCV3', b64(null)),
    textChunk('chara', b64({ name: '旧版' })),
  ])
  const payload = pngCardPayload(bytes, 'latest.png')
  assert.equal(payload.b64, b64(latest))
  assert.equal((await parseCardFile(asBrowserFile(bytes, payload.name))).b64, payload.b64)
  assert.deepEqual(cardAssetSource(payload).card, latest)
  assert.deepEqual(cardAssetSource({ kind: 'png', b64: payload.b64, fileBytes: PNG }).card, latest)
  assert.equal(cardImport({ ...payload, b64: 'broken' }).payload.b64, payload.b64)
})

test('脚本更新单独提供新卡正文时，旧封面的卡数据不覆盖新正文，素材仍可读取', () => {
  const card = { name: '更新的正文', extensions: { risuai: { emotions: [['笑', '__asset:2']] } } }
  const fileBytes = pngWithRawChunks([
    textChunk('ccv3', b64({ name: '原封面' })),
    textChunk('chara-ext-asset_2', PNG.toString('base64')),
  ])
  const payload = { kind: 'png', b64: b64(card), fileBytes }
  assert.deepEqual(cardAssetSource(payload).card, card)
  const imported = cardImport(payload)
  assert.equal(imported.payload.b64, payload.b64)
  assert.deepEqual(imported.collected.emotions[0].bytes, PNG)
})

test('宿主与浏览器都跳过破损的 Base64，去掉卡片 JSON 的 BOM 但保留换行', async () => {
  const parseCardFile = await browserCardParser()
  const text = '{"name":"新角色"}\n'
  const bytes = pngWithRawChunks([
    itxtChunk('chara', Buffer.from('\uFEFF' + text).toString('base64url')),
    textChunk('ccv3', '!' + b64({ name: '坏块' })),
  ])
  const payload = pngCardPayload(bytes, 'bom.png')
  assert.equal(Buffer.from(payload.b64, 'base64').toString(), text)
  assert.equal((await parseCardFile(asBrowserFile(bytes, payload.name))).b64, payload.b64)
  assert.deepEqual(cardAssetSource(payload).card, JSON.parse(text))
})

const invalidPngCard = pngWithRawChunks([
  textChunk('chara', 'not a card'), ztxtChunk('CCV3', b64([])), itxtChunk('cHaRa', '{broken'),
])

test('宿主拒绝全部候选无效的 PNG，保留调用方指定的报错', () => {
  assert.throws(() => pngCardPayload(invalidPngCard, 'bad.png', { missing: '缺少可读取的卡' }), /缺少可读取的卡/)
  assert.throws(() => cardImport({ kind: 'png', fileBytes: invalidPngCard }), /chara\/ccv3/)
  assert.throws(() => cardAssetSource({ kind: 'png', fileBytes: invalidPngCard }), /chara\/ccv3/)
})

test('浏览器拒绝全部候选无效的 PNG', async () => {
  const parseCardFile = await browserCardParser()
  await assert.rejects(parseCardFile(asBrowserFile(invalidPngCard, 'bad.png')), /chara\/ccv3/)
})
