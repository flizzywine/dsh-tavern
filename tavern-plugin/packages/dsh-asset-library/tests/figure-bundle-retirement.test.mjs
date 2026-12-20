import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm, readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createAssetPackService} from '../src/pack-v2/service.js'
import {jsonBytes, sealPack} from '../src/pack-v2/validation.js'
import {writeZip} from '../src/zip.js'
import {syntheticPack, FIGURE_ID, PACK_ID} from '../../../../tests/fixtures/asset-packs/pack.mjs'

// bug:asset-delete-figure-orphans-1219: 复制到包 gives the copy its own Live2D bundle and sprite keys. Whatever way the
// copy then loses them in the library (删除服装, 替换模型, 删除人物), a bundle or sprite manifest no figure or entry names any
// more leaves the pack in the same write — its manifest entry, its files and its folder on disk. What another figure or an
// entry still uses stays, and the pack it was copied from is never touched.

async function library(t, pack) {
  const root = await mkdtemp(path.join(tmpdir(), 'figure-bundle-retirement-')), assetRoot = path.join(root, 'library')
  const service = createAssetPackService({assetRoot, measureAudio:async () => ({v:1, lufs:-20, peak:-3})})
  t.after(async () => { await service.dispose(); await rm(root, {recursive:true, force:true}) })
  pack ||= await syntheticPack()
  const input = path.join(root, 'input.zip')
  await writeZip(input, [{path:'manifest.json', data:jsonBytes(pack.manifest)}, ...[...pack.files].map(([name, data]) => ({path:name, data}))])
  const preview = await service.inspectImportFile({file:input})
  const {snapshot} = await service.applyImport({inspectionId:preview.inspectionId, expectedRevision:null, decision:'install', acceptScriptRisk:true})
  return {service, source:snapshot, packDir:id => path.join(assetRoot, 'packs', id)}
}
// what is on disk under packs/<id>/<folder>: every directory and file, relative
async function onDisk(dir) {
  const entries = await readdir(dir, {recursive:true, withFileTypes:true}).catch(error => { if (error.code === 'ENOENT') return []; throw error })
  return entries.map(entry => path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)).replaceAll('\\', '/')).sort()
}
const modelKeys = figure => figure.outfits.flatMap(outfit => [outfit.live2d?.bundleKey, outfit.spine?.bundleKey]).filter(Boolean)
const spriteKeys = figure => figure.outfits.map(outfit => outfit.sprite?.manifestKey).filter(Boolean)
const listed = (snapshot, prefix) => snapshot.manifest.files.map(file => file.path).filter(name => name.startsWith(prefix))
async function copied(service, target) {
  const result = await service.copyItems({sourcePackId:PACK_ID, itemRefs:[{kind:'figures', id:FIGURE_ID}], target})
  const snapshot = await service.getPackSnapshot({packId:result.packId})
  return {snapshot, figureId:result.copied.find(row => row.kind === 'figures').toId}
}
async function sourceUnchanged(service, source) {
  const now = await service.getPackSnapshot({packId:PACK_ID})
  assert.equal(now.revision, source.revision, 'the pack it was copied from is not written')
  assert.deepEqual(now.manifest.bundles, source.manifest.bundles)
}

test('删除人物 on a copy takes its copied models and sprite manifests out of the manifest and off the disk', async t => {
  const {service, source, packDir} = await library(t)
  const {snapshot, figureId} = await copied(service, {newPackName:'狼人杀'})
  const figure = snapshot.figures[figureId], models = modelKeys(figure)
  assert.ok(models.length > 0 && models.every(key => !Object.hasOwn(source.manifest.bundles, key)), 'the copy has bundle keys of its own')
  const dir = packDir(snapshot.manifest.id)
  assert.ok((await onDisk(path.join(dir, 'bundles'))).length > 0)
  const after = (await service.removeFigure({packId:snapshot.manifest.id, expectedRevision:snapshot.revision, figureId})).snapshot
  assert.deepEqual(after.manifest.figures, [])
  assert.deepEqual(after.manifest.bundles, {}, 'no Live2D bundle the deleted figure owned stays registered')
  assert.deepEqual(after.manifest.sprites, {}, 'no sprite manifest the deleted figure owned stays registered')
  assert.deepEqual([...listed(after, 'bundles/'), ...listed(after, 'sprites/')], [])
  assert.deepEqual(await onDisk(path.join(dir, 'bundles')), [], 'no bundle file or folder is left on disk')
  assert.deepEqual(await onDisk(path.join(dir, 'sprites')), [], 'no sprite file or folder is left on disk')
  await sourceUnchanged(service, source)
})

test('删除服装 on a copy retires the removed outfit\'s model in that write; the kept outfit keeps its own', async t => {
  const {service, source, packDir} = await library(t)
  const {snapshot, figureId} = await copied(service, {newPackName:'狼人杀'})
  const figure = snapshot.figures[figureId], dir = packDir(snapshot.manifest.id)
  const live = figure.outfits.find(outfit => outfit.live2d), kept = figure.outfits.filter(outfit => outfit !== live)
  assert.ok(live && kept.length, 'the fixture figure has a Live2D outfit and another one')
  const gone = live.live2d.bundleKey, goneSprite = live.sprite?.manifestKey
  const after = (await service.patchFigure({packId:snapshot.manifest.id, expectedRevision:snapshot.revision, figureId, patch:{outfits:kept}})).snapshot
  assert.equal(Object.hasOwn(after.manifest.bundles, gone), false, 'the deleted outfit\'s Live2D bundle leaves the manifest')
  assert.deepEqual(listed(after, `bundles/${gone}/`), [])
  assert.deepEqual((await onDisk(path.join(dir, 'bundles'))).filter(name => name === gone || name.startsWith(gone + '/')), [], 'and the disk, folder included')
  if (goneSprite && !kept.some(outfit => outfit.sprite?.manifestKey === goneSprite)) {
    assert.equal(Object.hasOwn(after.manifest.sprites, goneSprite), false)
    assert.deepEqual((await onDisk(path.join(dir, 'sprites'))).filter(name => name === goneSprite || name.startsWith(goneSprite + '/')), [])
  }
  for (const key of spriteKeys(after.figures[figureId])) assert.ok(after.manifest.sprites[key], 'the kept outfit keeps its sprite manifest')
  await sourceUnchanged(service, source)
})

test('替换模型 (a figure edit pointing an outfit at a new bundle) retires the bundle it no longer names', async t => {
  const {service, source} = await library(t)
  const {snapshot, figureId} = await copied(service, {newPackName:'狼人杀'})
  const packId = snapshot.manifest.id, figure = snapshot.figures[figureId], live = figure.outfits.find(outfit => outfit.live2d), old = live.live2d.bundleKey
  // the new rig: the fixture's model files under a fresh key, as the import sheet puts them
  const files = new Map([...(await syntheticPack()).files].filter(([name]) => name.startsWith('bundles/casual/')).map(([name, bytes]) => [name.slice('bundles/casual/'.length), bytes]))
  const put = (await service.putBundle({packId, expectedRevision:snapshot.revision, bundleKey:'replacement', descriptor:{kind:'live2d', entry:'model.model3.json'}, files})).snapshot
  assert.ok(put.manifest.bundles[old] && put.manifest.bundles.replacement, 'a bundle put before the figure names it is kept until then')
  const outfits = figure.outfits.map(outfit => outfit === live ? {...outfit, live2d:{...outfit.live2d, bundleKey:'replacement'}} : outfit)
  const after = (await service.patchFigure({packId, expectedRevision:put.revision, figureId, patch:{outfits}})).snapshot
  assert.equal(Object.hasOwn(after.manifest.bundles, old), false)
  assert.ok(after.manifest.bundles.replacement)
  await sourceUnchanged(service, source)
})

test('a model another figure or an entry still uses stays; it goes with its last user', async t => {
  const pack = await syntheticPack(), otherId = '44444444-4444-4444-8444-444444444444'
  const other = structuredClone(pack.figures[FIGURE_ID])
  other.id = otherId; other.name = 'Other figure'; other.aliases = []; other.outfits = [other.outfits.find(outfit => outfit.live2d)]
  pack.manifest.figures.push(otherId); pack.files.set(`figures/${otherId}.json`, jsonBytes(other))
  await sealPack(pack.manifest, pack.files)
  const {service, source, packDir} = await library(t, pack)
  const shared = modelKeys(source.figures[FIGURE_ID])[0], dir = packDir(PACK_ID)
  assert.ok(shared && modelKeys(source.figures[otherId]).includes(shared))
  const kept = source.figures[FIGURE_ID].outfits.filter(outfit => !outfit.live2d)
  const one = (await service.patchFigure({packId:PACK_ID, expectedRevision:source.revision, figureId:FIGURE_ID, patch:{outfits:kept}})).snapshot
  assert.ok(one.manifest.bundles[shared], 'the other figure still uses it')
  assert.ok((await onDisk(path.join(dir, 'bundles', shared))).length > 0)
  const two = (await service.removeFigure({packId:PACK_ID, expectedRevision:one.revision, figureId:otherId})).snapshot
  assert.equal(Object.hasOwn(two.manifest.bundles, shared), false, 'its last user is gone')
  assert.deepEqual(await onDisk(path.join(dir, 'bundles', shared)), [])
  assert.ok(two.manifest.bundles.widget, 'a bundle an entry uses is never a figure\'s to retire')
  assert.ok((await onDisk(path.join(dir, 'bundles', 'widget'))).length > 0)
})
