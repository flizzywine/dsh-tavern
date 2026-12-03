// 复制到… / 移动到…: every stored pack is in the image-pool schema (image-schema-upgrade.js), so a figure with image pools
// goes into any other pack, through the real browser port, and keeps its pools there (bug:asset-copy-figure-precheck:
// 樱羽艾玛 into 「三角机构 · 自动素材」 was refused while that pack was still in the one-picture schema).
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createAssetPackTransport} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/transport.js'
import {writeZip} from '../tavern-plugin/packages/dsh-asset-library/src/zip.js'
import {jsonBytes, sealPack} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/validation.js'
import {syntheticPack, PACK_ID, FIGURE_ID} from './fixtures/asset-packs/pack.mjs'

const source = await readFile(new URL('../tavern-plugin/src/client/pack-transport.js', import.meta.url), 'utf8')
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'copy-schema-')), routes = new Map()
  const host = createAssetPackTransport({assetRoot:join(root, 'assets')}), stop = host.attach({fetch:{register(route) { routes.set(route.path, route); return () => routes.delete(route.path) }}})
  const ctx = {AbortController, setTimeout, clearTimeout, URL, Blob, Uint8Array}
  vm.runInNewContext(source, ctx)
  const client = ctx.createPackTransport({interval:10, fetch:async (path, options) => {
    const route = routes.get(path.split('?')[0])
    return route.fetch(new Request('http://dsh.internal' + path, {...options, headers:{...options.headers, host:'localhost:123', origin:'http://localhost:123', 'sec-fetch-site':'same-origin'}}))
  }})
  t.after(async () => { client.dispose(); stop(); await host.service.dispose(); await rm(root, {recursive:true, force:true}) })
  // as tests/fixtures/pack-install-fixture.mjs: 'joy' has no image of its own (it falls back to calm)
  const pack = await syntheticPack(), zip = join(root, 'pack.zip'), outfit = pack.figures[FIGURE_ID].outfits[0]
  outfit.fallbackEmotions = ['joy']; outfit.fallbackTo = {joy:'calm'}; delete outfit.avatars.joy
  pack.files.set('figures/' + FIGURE_ID + '.json', jsonBytes(pack.figures[FIGURE_ID]))
  await sealPack(pack.manifest, pack.files)
  await writeZip(zip, [{path:'manifest.json', data:jsonBytes(pack.manifest)}, ...[...pack.files].map(([path, data]) => ({path, data}))])
  const preview = await host.service.inspectImport({bytes:await readFile(zip)})
  const pooled = (await host.service.applyImport({inspectionId:preview.inspectionId, expectedRevision:null, decision:'install'})).snapshot
  const plain = (await host.service.createPack({name:'三角机构 · 自动素材', expectedRevision:null})).snapshot
  return {service:client.service, host:host.service, pooled, plain}
}

test('a figure with image pools copies into another pack and keeps its pools there', async t => {
  const f = await fixture(t)
  assert.equal(f.pooled.manifest.schemaVersion, 2, 'an imported one-picture pack is stored with image pools')
  const result = await f.service.copyItems({sourcePackId:PACK_ID, itemRefs:[{kind:'figures', id:FIGURE_ID}], target:{packId:f.plain.manifest.id, expectedRevision:f.plain.revision}})
  const copy = await f.host.getPackSnapshot({packId:f.plain.manifest.id}), [figureId] = copy.manifest.figures
  assert.equal(result.packId, f.plain.manifest.id)
  assert.deepEqual(copy.figures[figureId].outfits[0].sprite.imagePools, f.pooled.figures[FIGURE_ID].outfits[0].sprite.imagePools)
  // 复制到 新建素材包 makes an image-pool pack too
  const fresh = await f.service.copyItems({sourcePackId:PACK_ID, itemRefs:[{kind:'figures', id:FIGURE_ID}], target:{newPackName:'艾玛 副本'}})
  assert.equal((await f.host.getPackSnapshot({packId:fresh.packId})).manifest.schemaVersion, 2)
})

test('移动到…: a figure with image pools moves into another pack', async t => {
  const f = await fixture(t)
  await f.service.moveItems({sourcePackId:PACK_ID, sourceExpectedRevision:f.pooled.revision, itemRefs:[{kind:'figures', id:FIGURE_ID}], target:{packId:f.plain.manifest.id, expectedRevision:f.plain.revision}})
  const into = await f.host.getPackSnapshot({packId:f.plain.manifest.id})
  assert.deepEqual(into.manifest.figures, [FIGURE_ID])
  assert.ok(into.figures[FIGURE_ID].outfits[0].sprite.imagePools.calm)
})
