// tavernUi.packAssetUrl (plugin API version 12) and the 其他 (other) kind: a card's own plugin reads a file of a folder (an
// 'other' bundle) of a pack its card binds, by path; the director never sees an other entry (lib/domain/plugin-pack-assets.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import sharp from 'sharp'
import { createAssetPackService } from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/service.js'
import { validateAsset } from '../tavern-plugin/packages/dsh-asset-library/lib/asset-packs/manifest.js'
import { assetRefKey } from '../tavern-plugin/packages/dsh-presentation-protocol/src/asset-packs.js'
import { recallAssetPacks } from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-asset-pack-catalogue.js'
import { createPluginPackAssets, parsePluginPackAssetPath, pluginPackAssetPath, PLUGIN_PACK_ASSET_PREFIX } from '../tavern-plugin/lib/domain/plugin-pack-assets.js'
import vm from './fixtures/client-vm.mjs'

const other = (id, overrides = {}) => ({ kind: 'other', id, name: id, enabled: true, recall: { mode: 'constant', keywords: [] }, directorNote: '', bundleKey: 'other-' + id, entry: 'index.json', ...overrides })
const bundle = { kind: 'other', entry: 'index.json', contentHash: '0'.repeat(64) }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'plugin-pack-assets-'))
  const service = createAssetPackService({ assetRoot: join(root, 'packs') })
  t.after(async () => { await service.dispose?.(); await rm(root, { recursive: true, force: true }) })
  let pack = (await service.createPack({ name: '示例界面', expectedRevision: null })).snapshot
  const unbound = (await service.createPack({ name: '别的包', expectedRevision: null })).snapshot
  const strip = await sharp({ create: { width: 3072, height: 512, channels: 4, background: '#c04080' } }).png().toBuffer()
  const enemies = Buffer.from(JSON.stringify({ gertrud: 'battle/enemy-x.png' }))
  const index = Buffer.from('{}')
  const assets = [other('sample-ui', { category: ['战斗'] }), other('sample-off', { enabled: false }),
    { kind: 'props', id: 'sample-prop', name: '样例道具', enabled: true, recall: { mode: 'keyword', keywords: ['悲叹'] }, directorNote: '', media: sha(strip) }]
  pack = (await service.patchPack({ packId: pack.manifest.id, expectedRevision: pack.revision,
    patch: { assets, bundles: { 'other-sample-ui': bundle, 'other-sample-off': bundle }, blobs: { [sha(strip)]: { ext: 'png', mime: 'image/png', size: strip.length } } },
    fileUpdates: new Map([['media/' + sha(strip) + '.png', strip], ['bundles/other-sample-ui/index.json', index], ['bundles/other-sample-ui/battle/enemy-x.png', strip],
      ['bundles/other-sample-ui/data/enemies.json', enemies], ['bundles/other-sample-off/index.json', index]]) })).snapshot
  const cards = { 'cards/sample.json': [pack.manifest.id], 'cards/other.json': [unbound.manifest.id] }
  const scope = new Map([['sample-card-plugin', { cards: ['cards/sample.json'] }], ['@dsh/sample-plugin', { cards: ['cards/sample.json'] }], ['orphan-card-plugin', { cards: [] }]])
  const assetsApi = createPluginPackAssets({ scope: async () => scope, boundPackIds: async cardPath => cards[cardPath] || [], library: () => service })
  return { service, pack, unbound, strip, enemies, assetsApi }
}

test('其他 is on or off with its folder: no keywords or director note, a bundle key and entry', () => {
  assert.doesNotThrow(() => validateAsset(other('a')))
  assert.doesNotThrow(() => validateAsset(other('b', { enabled: false, entry: 'battle/enemy-x.png' })))
  assert.throws(() => validateAsset(other('c', { recall: { mode: 'keyword', keywords: [] } })), /on or off/)
  assert.throws(() => validateAsset(other('d', { recall: { mode: 'constant', keywords: ['敌人'] } })), /on or off/)
  assert.throws(() => validateAsset(other('e', { directorNote: '战斗时用' })), /on or off/)
  const { bundleKey, ...unbundled } = other('f')
  assert.throws(() => validateAsset(unbundled), /Invalid short ID/)
  assert.throws(() => validateAsset(other('g', { entry: '../x.json' })), /Unsafe relative path/)
})

test('an other folder takes only JSON, pictures and sounds, each checked as it enters', async t => {
  const { service, pack } = await fixture(t)
  await assert.rejects(service.patchPack({ packId: pack.manifest.id, expectedRevision: pack.revision, patch: {}, fileUpdates: new Map([['bundles/other-sample-ui/notes.txt', Buffer.from('x')]]) }), /only JSON, pictures/)
  await assert.rejects(service.patchPack({ packId: pack.manifest.id, expectedRevision: pack.revision, patch: {}, fileUpdates: new Map([['bundles/other-sample-ui/fake.png', Buffer.from('not a png')]]) }), /signature/)
  await assert.rejects(service.patchPack({ packId: pack.manifest.id, expectedRevision: pack.revision, patch: {}, fileUpdates: new Map([['bundles/other-sample-ui/bad.json', Buffer.from('{')]]) }))
})

test('the director catalogue never lists an other entry, whatever its switch', async t => {
  const { pack } = await fixture(t)
  const packId = pack.manifest.id
  const assetStatus = Object.fromEntries(pack.manifest.assets.map(asset => [assetRefKey({ packId, kind: asset.kind, assetId: asset.id }), { available: true }]))
  const catalogue = recallAssetPacks({ snapshots: [pack], boundPackIds: [packId], units: ['样例道具和 sample-ui'], assetStatus })
  assert.equal(Object.hasOwn(catalogue.candidates, 'other'), false)
  assert.deepEqual(catalogue.rows.filter(row => row.ref.kind === 'other'), [])
  assert.deepEqual(catalogue.candidates.props.map(row => row.ref.assetId), ['sample-prop'])
})

test('packAssetUrl resolves a file of a bound pack folder and refuses everything else with a reason', async t => {
  const { pack, unbound, assetsApi } = await fixture(t)
  const ref = { packId: pack.manifest.id, assetId: 'sample-ui', path: 'battle/enemy-x.png' }
  assert.deepEqual(await assetsApi.locate('sample-card-plugin', ref), { url: pluginPackAssetPath('sample-card-plugin', ref) })
  assert.equal((await assetsApi.locate('sample-card-plugin', { ...ref, path: 'data/enemies.json' })).url, PLUGIN_PACK_ASSET_PREFIX + 'sample-card-plugin/' + pack.manifest.id + '/sample-ui/data/enemies.json')
  const miss = async (plugin, value, pattern) => {
    const reply = await assetsApi.locate(plugin, value)
    assert.equal(reply.url, null, JSON.stringify(value))
    assert.match(reply.reason, pattern)
  }
  await miss('sample-card-plugin', { ...ref, packId: unbound.manifest.id }, /没有绑定/)
  await miss('sample-card-plugin', { ...ref, assetId: 'sample-missing' }, /没有「其他」条目「sample-missing」/)
  await miss('sample-card-plugin', { ...ref, assetId: 'sample-prop' }, /没有「其他」条目「sample-prop」/)
  await miss('sample-card-plugin', { ...ref, assetId: 'sample-off', path: 'index.json' }, /已关闭/)
  // only a file the folder really holds: missing files, climbing out and roots are all no file
  for (const path of ['battle/enemy-missing.png', 'battle', '../other-sample-off/index.json', 'battle/../index.json', './index.json', '/battle/enemy-x.png', '//battle/enemy-x.png', win32.join('C:', '/battle/enemy-x.png'), 'battle\\enemy-x.png'])
    await miss('sample-card-plugin', { ...ref, path }, /文件夹里没有/)
  await miss('sample-card-plugin', { ...ref, path: '' }, /引用要写成/)
  await miss('sample-card-plugin', { packId: pack.manifest.id, assetId: 'sample-ui' }, /引用要写成/)
  await miss('sample-card-plugin', { packId: 'not-a-uuid', assetId: 'sample-ui', path: 'index.json' }, /引用要写成/)
  await miss('sample-card-plugin', null, /引用要写成/)
  await miss('orphan-card-plugin', ref, /人物卡自带/)
  await miss('a-user-plugin', ref, /人物卡自带/)
})

test('the card plugin resolves enabled asset refs by kind and id, without knowing any pack id', async t => {
  const { assetsApi, pack } = await fixture(t)
  const refs = [
    { kind:'other', assetId:'sample-ui' }, { kind:'other', assetId:'sample-off' },
    { kind:'backgrounds', assetId:'sample-ui' }, { kind:'props', assetId:'sample-prop' },
  ]
  assert.deepEqual(await assetsApi.resolveRefs('sample-card-plugin', refs), [
    {...refs[0], packId:pack.manifest.id}, null, null, {...refs[3], packId:pack.manifest.id},
  ])
  assert.deepEqual(await assetsApi.resolveRefs('a-user-plugin', refs), refs.map(() => null))
  await assert.rejects(assetsApi.resolveRefs('sample-card-plugin', [{kind:'other', assetId:'../bad'}]), /Invalid short ID/)
})

test('the plugin pack asset URL parses back, nested paths and scoped plugin names included', () => {
  const ref = { packId: '11111111-2222-4333-8444-555555555555', assetId: 'sample-ui', path: 'battle/敌人 1.png' }
  for (const plugin of ['sample-card-plugin', '@dsh/sample-plugin']) {
    const url = pluginPackAssetPath(plugin, ref)
    assert.deepEqual(parsePluginPackAssetPath(decodeURIComponent(url)), { plugin, ref })
  }
  assert.equal(parsePluginPackAssetPath(PLUGIN_PACK_ASSET_PREFIX + 'sample-card-plugin/' + ref.packId + '/sample-ui'), null)
  assert.equal(parsePluginPackAssetPath('/api/dsh-tavern/plugin-assets/sample-card-plugin/a.png'), null)
})

test('the HTTP route serves the file by its type, answers 304 by its hash and 404 once the reference no longer resolves', async t => {
  const { pack, strip, enemies, assetsApi } = await fixture(t)
  const { registerTavernHttpRoutes } = await import('../tavern-plugin/lib/http/routes.js')
  let handler
  const webServer = { register(route) { if (route.path === '/api/dsh-tavern') handler = route.handler; return () => {} } }
  const connection = { requestRejection: () => undefined }
  registerTavernHttpRoutes({ ctx: { get: name => name === 'webServer' ? webServer : name === 'connection' ? connection : undefined, effect: fn => fn() },
    runtimeReadiness: Promise.resolve({ ok: true }), pluginPackAssets: assetsApi, str: value => String(value ?? '') })
  async function request(url, headers = {}) {
    const response = {}
    await handler({ method: 'GET', url, headers: { host: '127.0.0.1:43170', ...headers } }, {
      writeHead(status, values) { response.status = status; response.headers = values },
      end(body) { response.body = body },
      on() {}
    })
    return response
  }
  const url = pluginPackAssetPath('sample-card-plugin', { packId: pack.manifest.id, assetId: 'sample-ui', path: 'battle/enemy-x.png' })
  const served = await request(url)
  assert.equal(served.status, 200, String(served.body))
  assert.equal(served.headers['Content-Type'], 'image/png', String(served.body))
  assert.equal(served.headers.ETag, '"' + sha(strip) + '"')
  assert.ok(Buffer.from(served.body).equals(strip))
  assert.equal((await request(url, { 'if-none-match': '"' + sha(strip) + '"' })).status, 304)
  const json = await request(url.replace('battle/enemy-x.png', 'data/enemies.json'))
  assert.equal(json.headers['Content-Type'], 'application/json')
  assert.ok(Buffer.from(json.body).equals(enemies))
  assert.equal((await request(url.replace('sample-ui/battle/enemy-x.png', 'sample-off/index.json'))).status, 404)
  // dot segments the URL parser leaves alone (encoded slashes) reach the resolver and match no file of the folder
  assert.equal((await request(url.replace('battle/enemy-x.png', 'battle%2F..%2Findex.json'))).status, 404)
  assert.equal((await request(url.replace('battle/enemy-x.png', '..%2Fother-sample-off%2Findex.json'))).status, 404)
  assert.equal((await request(url.replace('battle/enemy-x.png', 'battle/enemy-missing.png'))).status, 404)
  assert.equal((await request(url.replace('sample-card-plugin', 'a-user-plugin'))).status, 404)
})

test('tavernUi.packAssetUrl returns the host URL, or null with one console report per plugin and reference', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')
  const start = source.indexOf('function createTavernUiExtensions()')
  const factory = source.slice(start, source.indexOf('const tavernUiExtensions = createTavernUiExtensions()', start))
  const calls = [], warnings = []
  const context = {
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    document: {}, tavernPluginBoundary: () => 'Boundary', tavernPluginAllowed: () => true, tavernErrorHub: { report() {} },
    console: { warn: (...args) => warnings.push(args) },
    rpc: async (method, args) => {
      calls.push([method, args])
      if (args.ref?.path === 'gone.png') throw new Error('network down')
      return args.ref?.path === 'hit.png' ? { url: '/api/dsh-tavern/plugin-pack-assets/sample-card-plugin/p/ui/hit.png' } : { url: null, reason: '素材包 p 没有绑定到这个插件所在的人物卡' }
    }
  }
  const ui = vm.runInNewContext(factory + '; createTavernUiExtensions()', context)
  const tavernUi = Object.setPrototypeOf({ ctx: { fiber: { name: 'sample-card-plugin' }, effect: fn => fn() } }, ui.service)
  assert.equal(ui.service.apiVersion, 12)
  assert.equal(await tavernUi.packAssetUrl({ packId: 'p', assetId: 'ui', path: 'hit.png' }), '/api/dsh-tavern/plugin-pack-assets/sample-card-plugin/p/ui/hit.png')
  assert.equal(JSON.stringify(calls[0]), JSON.stringify(['pluginPackAsset', { plugin: 'sample-card-plugin', ref: { packId: 'p', assetId: 'ui', path: 'hit.png' } }]))
  assert.equal(await tavernUi.packAssetUrl({ packId: 'p', assetId: 'ui', path: 'miss.png' }), null)
  assert.equal(await tavernUi.packAssetUrl({ packId: 'p', assetId: 'ui', path: 'miss.png' }), null)
  assert.equal(await tavernUi.packAssetUrl({ packId: 'p', assetId: 'ui', path: 'gone.png' }), null)
  assert.equal(warnings.length, 2)
  assert.match(warnings[0][0], /^\[tavernUi\.packAssetUrl\] sample-card-plugin: 素材包 p 没有绑定/)
  assert.match(warnings[1][0], /network down/)
})

// The stage Skill tells card authors how to fill an 其他 entry and read it back (presets/tavern/skills/stage/references/
// asset-backgrounds-cg.md); its fields and its packAssetUrl reference are the ones checked and resolved here.
test('the stage Skill describes the other entry with the fields validated and the reference resolved here', async () => {
  const skill = await readFile(new URL('../presets/tavern/skills/stage/references/asset-backgrounds-cg.md', import.meta.url), 'utf8')
  const line = skill.split('\n').find(row => row.startsWith('- 其他（`other`）'))
  assert.ok(line, 'the Skill has a line for the other kind')
  for (const field of ['bundleKey', 'entry']) {
    assert.ok(line.includes('`' + field), field + ' is named')
    const { [field]: _, ...missing } = other('x')
    assert.throws(() => validateAsset(missing), undefined, field + ' is required')
  }
  const written = /tavernUi\.packAssetUrl\(\{([^}]*)\}\)/.exec(line)?.[1].split(',').map(key => key.trim())
  const ref = { packId: '11111111-2222-4333-8444-555555555555', assetId: 'x', path: 'a.png' }
  assert.deepEqual(written, Object.keys(parsePluginPackAssetPath(pluginPackAssetPath('sample-card-plugin', ref)).ref))
})