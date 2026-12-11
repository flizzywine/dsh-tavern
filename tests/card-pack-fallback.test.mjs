// An external card without packs: its loose material becomes one library pack the card binds (本卡开启), its voice
// fields the figure's voice; the card's export carries that pack. A .dshcard keeps its own packs.
import assert from 'node:assert/strict'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { syntheticFixture } from './helpers/synthetic-link-fixture.mjs'
import { join } from 'node:path'
import test from 'node:test'
import { createAssetPacks } from '../tavern-plugin/lib/domain/asset-packs.js'
import { createCardFiles } from '../tavern-plugin/lib/domain/card-files.js'
import { createCardPlugins } from '../tavern-plugin/lib/domain/card-plugins.js'
import { createCardPreparation, projectCardSummary, rawData } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createCardSummaryCache } from '../tavern-plugin/lib/domain/card-summary-cache.js'
import { createCastAssets } from '../tavern-plugin/lib/domain/cast-assets.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { buildGameSave, readGameSave } from '../tavern-plugin/lib/domain/game-save.js'
import { createGameSaveExporter } from '../tavern-plugin/lib/domain/game-save-export.js'
import { createGameSaveResources } from '../tavern-plugin/lib/domain/game-save-resources.js'
import { createTransferCatalog } from '../tavern-plugin/lib/domain/transfer-catalog.js'
import { createTransferImport } from '../tavern-plugin/lib/domain/transfer-import.js'
import { buildTransferManifest, packTransferBundle, readTransferBundle } from '../tavern-plugin/lib/domain/transfer-bundle.js'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createMediaStore } from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/media-store.js'
import { createAssetPackService } from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/service.js'
import { createCardBundleAdapter } from '../tavern-plugin/packages/dsh-tavern-stage/lib/card-bundle.js'
import { png } from './fixtures/asset-packs/pack.mjs'

function wav(seed) {
  const bytes = Buffer.alloc(60)
  bytes.write('RIFF'); bytes.writeUInt32LE(52, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(16, 40)
  bytes.writeUInt32LE(seed, 44)
  return bytes
}

async function setup(t, channels = []) {
  let service
  t.after(() => service?.dispose())
  const root = syntheticFixture(t, 'card-pack-fallback-')
  const profileData = createProfileDataStore({ dataRoot: root })
  const store = createFileResourceStore({ dataRoot: root }), failWrites = { on: false }
  const fileResources = ({ ...store, importCard: (...args) => failWrites.on ? Promise.reject(new Error('disk full')) : store.importCard(...args) })
  let serial = 0
  const cardPreparation = createCardPreparation({ id: () => 'card-' + ++serial, now: Date.now })
  const readCardWorkspace = async cardPath => {
    const existing = await fileResources.readCard(cardPath)
    if (existing === undefined || cardPreparation.isWorkspace(existing)) return existing
    return await fileResources.ensureCardWorkspace(cardPath, (working, payload) => cardPreparation.migrate({ working, payload }))
  }
  // the card owner the library's card export reads through (the stage's card-bundle.js adapter); an export writes no card.
  const cards = createCardBundleAdapter({ cardPreparation, authorizeTarget: async path => ({ cardId: path }), readWorkspace: path => readCardWorkspace(path),
    writeWorkspace: async () => assert.fail('an export writes no card'), withCardLock: async (_, task) => task() })
  service = createAssetPackService({ assetRoot: join(root, 'library'), voiceChannels: async () => channels, cardTransactions: cards })
  const castAssets = createCastAssets({ store: profileData })
  const files = createCardFiles({
    exportRoot: join(root, 'exports'), cardPreparation, fileResources, castAssets, readCardWorkspace,
    assetPacks: createAssetPacks({ store: profileData, mediaStore: createMediaStore({ root: join(root, 'asset-packs') }) }),
    cardSummaries: createCardSummaryCache({ absolute: cardPath => fileResources.absolute(cardPath), read: async cardPath => projectCardSummary(await readCardWorkspace(cardPath)) }),
    worldBooks: { characterBookForCard: async () => undefined }, cardPlugins: createCardPlugins({ dataRoot: root, pluginsDir: join(root, 'plugins') }),
    presetLibrary: {}, importPreset: () => assert.fail('no start defaults'), pluginApi: () => ({ convertCard: () => assert.fail('not a plugin format') }), assetLibrary: () => service
  })
  const bindings = async cardPath => rawData((await readCardWorkspace(cardPath)).raw).extensions.dsh_tavern
  return { root, files, service, bindings, failWrites, castAssets, readCardWorkspace, fileResources, cardPreparation }
}

// The figure is 彩叶 (alias Iroha); the card is named by the alias. Expressions carry the card's own Chinese names.
const images = { joy: png([250, 200, 80]), sadness: png([60, 90, 200]), neutral: png([120, 180, 120]), avatar: png([240, 160, 180]), cover: png([10, 20, 30]) }
const clips = [wav(1), wav(2), wav(3)]
function charx({ description = '日语声音的彩叶', characters } = {}) {
  const uri = name => 'embeded://assets/x/' + name
  const card = { spec: 'chara_card_v3', spec_version: '3.0', data: { name: 'Iroha', description,
    assets: [{ type: 'icon', name: 'main', ext: 'png', uri: uri('cover.png') }, ...(characters ? [] : [{ type: 'emotion', name: '微笑', ext: 'png', uri: uri('joy.png') },
      { type: 'expression', name: '哭泣', ext: 'png', uri: uri('sadness.png') }, { type: 'emotion', name: '默认', ext: 'png', uri: uri('neutral.png') }])],
    extensions: { dsh_tavern: { cast: { version: 1, characters: characters || [{ name: '彩叶', aliases: ['Iroha'], avatar: uri('avatar.png'),
      sprites: { joy: uri('joy.png'), sadness: uri('sadness.png'), neutral: uri('neutral.png') }, voices: {},
      voiceReferences: clips.map((_, index) => ({ audio: uri('voice-' + index + '.wav'), text: '参考の台詞 ' + (index + 1) })),
      voiceSource: { provider: 'fish', clone: true }, voiceLanguage: 'ja' }] } } } } }
  return writeZipEntries([{ path: 'card.json', content: JSON.stringify(card) }, ...Object.entries(images).map(([name, content]) => ({ path: 'assets/x/' + name + '.png', content })),
    ...clips.map((content, index) => ({ path: 'assets/x/voice-' + index + '.wav', content }))])
}

test('a CHARX without packs becomes one bound library pack with its voice; the same material never makes a second pack', async t => {
  const { root, files, service, bindings } = await setup(t)
  const source = join(root, 'iroha.charx')
  await writeFile(source, charx())
  const first = await files.importCardArchiveFile(source, 'iroha.charx')
  assert.equal(first.libraryPack.status, 'installed')
  assert.deepEqual(first.libraryNotices, ['彩叶的声音来源 fish 没有对应渠道，已忽略'])
  const own = await bindings(first.path)
  assert.deepEqual(own.assetBindings.boundPackIds, [first.libraryPack.id], 'the card binds its pack (本卡开启)')
  assert.equal(own.cast, undefined, 'the cast lives in the pack now')
  assert.deepEqual(own.stage, { enabled: true }, 'the card\'s stage switch is 本卡开启')

  const pack = await service.getPackSnapshot({ packId: first.libraryPack.id })
  assert.equal(pack.manifest.name, 'Iroha')
  const [figure] = Object.values(pack.figures)
  assert.notEqual(figure.id, figure.name)
  assert.equal(figure.name, '彩叶')
  assert.deepEqual(figure.aliases, ['Iroha'])
  assert.deepEqual(figure.emotions.map(row => [row.id, row.label]), [['neutral', '默认'], ['joy', '微笑'], ['sadness', '哭泣']])
  const [outfit] = figure.outfits
  assert.equal(Object.keys(outfit.avatars).length, 1)
  const voice = pack.manifest.voiceLibrary.voices[figure.voice.voice]
  assert.equal(figure.voice.source, null, 'the dropped source chooses nothing; the clips stay')
  assert.equal(voice.language, 'ja')
  assert.deepEqual(voice.sources[voice.defaultSource].references.map(clip => [clip.text, clip.language]), [['参考の台詞 1', 'ja'], ['参考の台詞 2', 'ja'], ['参考の台詞 3', 'ja']])

  assert.equal((await files.importCardArchiveFile(source, 'iroha.charx')).duplicate, true)
  const other = join(root, 'iroha-2.charx')
  await writeFile(other, charx({ description: '同じ素材、別の説明' }))
  const second = await files.importCardArchiveFile(other, 'iroha-2.charx')
  assert.notEqual(second.path, first.path)
  assert.deepEqual([second.libraryPack.id, second.libraryPack.status], [first.libraryPack.id, 'noop'])
  assert.equal((await service.listPacks()).length, 1)

  // the export carries the card's library pack whole (figure, expressions, voice); importing it again opens no new pack
  const exported = await files.exportCardFile(first.path)
  t.after(() => exported.dispose())
  assert.equal(exported.extension, 'dshcard')
  const entries = readZipEntries(await readFile(exported.file))
  assert.deepEqual(JSON.parse(entries.get('dsh.json')).packs.map(row => row.id), [first.libraryPack.id])
  assert.equal(JSON.parse(entries.get('assets/' + first.libraryPack.id + '/manifest.json')).contentHash, pack.manifest.contentHash)
  const migrated = readZipEntries(await files.cardArchives.packBytes(first.path, { purpose: 'migration' }))
  assert.deepEqual(JSON.parse(migrated.get('dsh.json')).packs.map(row => row.id), [first.libraryPack.id])
  await files.importCardArchiveFile(exported.file, 'back.dshcard')
  assert.equal((await service.listPacks()).length, 1)
})

test('a CHARX reimport restores illustrations past the old asset limit on the same card', async t => {
  const { root, files, castAssets, readCardWorkspace } = await setup(t)
  const source = join(root, 'illustrated.charx')
  const art = Array.from({ length: 302 }, (_, index) => ({
    path: 'assets/x_art/images/scene-' + index + '.png',
    content: png([index % 256, Math.floor(index / 256), 90]),
  }))
  const filename = 'scene-301.png', legacy = '/user/images/%E5%9B%BE/' + filename
  const uri = 'embeded://' + art.at(-1).path
  const external = 'https://example.org' + legacy
  const assets = art.map(({ path }, index) => ({ type: 'x_art', uri: 'embeded://' + path, name: 'scene-' + index, ext: 'png' }))
  const extensions = { art: { legacy, uri, external, missing: '/user/images/图/unknown.png' } }
  const card = { spec: 'chara_card_v3', data: { name: '图', assets, extensions } }
  await writeFile(source, writeZipEntries([...art, { path: 'card.json', content: JSON.stringify(card) }]))
  const first = await files.importCardArchiveFile(source, 'illustrated.charx')
  const before = await readCardWorkspace(first.path)
  const manifest = await castAssets.read(first.path)
  assert.equal(manifest.extras.length, 302)
  const image = manifest.extras.at(-1)

  // Model an old import that recorded the card identity but kept only the first 300 entries.
  await unlink(join(root, 'cast-assets', castAssets.keyOf(first.path), 'files', image.file))
  await castAssets.replaceManifest(first.path, { ...manifest, extras: manifest.extras.slice(0, 300).map(({ uri, ...item }) => item) })
  assert.equal((await files.importCardArchiveFile(source, 'illustrated.charx')).path, first.path)
  assert.deepEqual(await readCardWorkspace(first.path), before)
  assert.equal((await castAssets.read(first.path)).extras.length, 302)
  const projectImages = await castAssets.cardImageProjection(first.path)
  const view = projectImages(structuredClone(extensions))
  assert.equal(view.art.legacy, view.art.uri)
  assert.equal(view.art.external, external)
  assert.equal(view.art.missing, extensions.art.missing)
  const params = new URL(view.art.legacy, 'http://localhost').searchParams
  assert.ok(castAssets.hasImageAccess(params.get('card'), params.get('file'), params.get('access')))
  assert.deepEqual((await castAssets.readImage(params.get('card'), params.get('file'), { embedded: true })).bytes, art.at(-1).content)
  assert.equal(castAssets.hasImageAccess(params.get('card'), manifest.extras[0].file, params.get('access')), false)

  const exported = await files.exportCardFile(first.path)
  t.after(() => exported.dispose())
  const clean = await setup(t)
  const imported = await clean.files.importCardArchiveFile(exported.file, 'illustrated.dshcard')
  const restored = await clean.castAssets.read(imported.path)
  assert.equal(restored.extras.length, art.length)
  const restoredImage = restored.extras.find(extra => extra.uri === uri)
  assert.deepEqual(await clean.castAssets.readFile(imported.path, restoredImage.file), art.at(-1).content)
  const portable = (await clean.castAssets.cardImageProjection(imported.path))(extensions)
  assert.equal(portable.art.legacy, portable.art.uri)
})

test('transfer bundles migrate a CHARX card using the native card archive; individual saves omit cards while legacy saves still restore', async t => {
  const source = await setup(t), target = await setup(t)
  const path = 'assets/x_art/images/scene.png', art = png([21, 34, 55])
  const card = { spec: 'chara_card_v3', data: { name: 'Illustrated', first_mes: 'An opening.',
    assets: [{ type: 'x_art', name: 'scene', ext: 'png', uri: 'embeded://' + path }] } }
  const input = join(source.root, 'illustrated.charx')
  await writeFile(input, writeZipEntries([{ path: 'card.json', content: JSON.stringify(card) }, { path, content: art }]))
  const { path: cardPath } = await source.files.importCardArchiveFile(input, 'illustrated.charx')
  const catalog = createTransferCatalog({ fileResources: source.fileResources, cardPreparation: source.cardPreparation,
    readCardWorkspace: source.readCardWorkspace, cardArchives: source.files.cardArchives })
  const collected = await catalog.collect({ cards: [cardPath] })
  const manifest = buildTransferManifest({ name: 'Migration', parts: collected.parts })
  const bundle = readTransferBundle(packTransferBundle({ manifest, files: collected.files }))
  const [item] = bundle.manifest.parts[0].items
  assert.match(item.entry, /\.dshcard$/)
  const transfer = createTransferImport({ fileResources: target.fileResources, cardArchives: target.files.cardArchives,
    worldBooks: { catalog: async () => ({ standalone: [] }) }, presetLibrary: { catalog: async () => ({ presets: [] }) },
    userPreferenceProfile: { read: async () => ({ profiles: [] }) }, regexManager: { read: async () => ({ global: [] }) },
    readTavernSettings: async () => ({}) })
  assert.equal((await transfer.preview(bundle.manifest, bundle.files)).canApply, true)
  const request = { manifest: bundle.manifest, files: bundle.files }
  const [applied] = (await transfer.apply(request)).results
  assert.deepEqual(applied.failed, [])
  const [{ path: targetPath }] = applied.created
  const [again] = (await transfer.apply(request)).results
  assert.equal(again.skipped, 1)
  const [extra] = (await target.castAssets.read(targetPath)).extras
  assert.equal(extra.uri, 'embeded://' + path)
  assert.deepEqual(await target.castAssets.readFile(targetPath, extra.file), art)

  const chat = { id: 'chat', sessionId: 'session', cardPath, messages: [] }
  const session = { header: { id: 'session' }, events: [] }
  const exportSave = createGameSaveExporter({ chatForSession: async () => chat,
    gameSaveSnapshot: async (_chatId, _sessionId, task) => task({ chat, session }),
    fileResources: source.fileResources,
    exportPluginData: async () => null, tavernVersion: '3.5.0' })
  const { base64 } = await exportSave('session', { images: false })
  const save = readGameSave(Buffer.from(base64, 'base64'))
  assert.equal(save.card, null, 'game saves must not embed character cards')
  assert.equal(save.manifest.contents.card, false)
  assert.deepEqual(await readdir(join(source.root, 'exports')), [])

  const legacyArchive = await source.files.cardArchives.packBytes(cardPath, { purpose: 'migration' })
  const legacySave = readGameSave(buildGameSave({ chat, revisions: [], session,
    card: { path: cardPath, archive: legacyArchive }, tavernVersion: '3.5.0', exportedAt: 1 }))
  assert.deepEqual(readZipEntries(legacySave.card.archive).get(path), art)

  const clean = await setup(t)
  const prepare = createGameSaveResources({ resources: clean.fileResources, cardPreparation: clean.cardPreparation,
    cardArchives: clean.files.cardArchives })
  const restored = await prepare(legacySave)
  const [savedImage] = (await clean.castAssets.read(restored.cardPath)).extras
  assert.equal(savedImage.uri, extra.uri)
  assert.deepEqual(await clean.castAssets.readFile(restored.cardPath, savedImage.file), art)
  await assert.rejects(clean.files.cardArchives.restore(await readFile(input), 'wrong.dshcard', { purpose: 'migration' }), /应为 \.dshcard/)
  assert.deepEqual(await readdir(join(clean.root, 'exports')), [])
})
