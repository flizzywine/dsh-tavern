import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildEmbeddedCardContents, cardImportFromCard, pngWithCard } from '../tavern-plugin/lib/domain/card-assets.js'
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
