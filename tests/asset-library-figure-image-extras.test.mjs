import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm, readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createAssetPackService} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/service.js'
import {withFigureImageExtras, FIGURE_IMAGE_EXTENSION} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/figure-image-extras.js'
import {validateFigure} from '../tavern-plugin/packages/dsh-asset-library/src/asset-packs/figure.js'
import {FIGURE_RECORD_UNAVAILABLE} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/figure-records.js'
import {jsonBytes} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/validation.js'
import {writeZip, openZip} from '../tavern-plugin/packages/dsh-asset-library/src/zip.js'
import {createCardBundleAdapter} from '../tavern-plugin/packages/dsh-tavern-stage/lib/card-bundle.js'
import {createCardPreparation} from '../tavern-plugin/lib/domain/card-preparation.js'
import {syntheticPack, png, digest, FIGURE_ID, PACK_ID} from './fixtures/asset-packs/pack.mjs'

// 方案甲 阶段 5: a figure's 外貌 lives in the host's 配图 人物库. A pack leaving the library takes it along as the figure
// extension dsh.image-character (the host answers figureImageExtras); the stored pack never holds it.
const look = {traits:{face:'红色马尾', bodySFW:'高挑'}, outfits:[{id:'core', name:'常服', upper:'灰大衣'}]}

async function installed(t, extras, media = () => assert.fail('the pack holds every picture'), options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'figure-image-extras-')), asked = []
  const service = createAssetPackService({...options, assetRoot:path.join(root, 'library'), measureAudio:async () => ({v:1, lufs:-20, peak:-3}),
    figureImageExtras:async input => { asked.push(input); return extras(input) }, figureImageMedia:async input => media(input)})
  t.after(async () => { await service.dispose(); await rm(root, {recursive:true, force:true}) })
  const pack = await syntheticPack(), input = path.join(root, 'input.zip')
  await writeZip(input, [{path:'manifest.json', data:jsonBytes(pack.manifest)}, ...[...pack.files].map(([name, data]) => ({path:name, data}))])
  const preview = await service.inspectImportFile({file:input})
  const {snapshot} = await service.applyImport({inspectionId:preview.inspectionId, expectedRevision:null, decision:'install', acceptScriptRisk:true})
  return {service, snapshot, asked}
}

const largeLook = {
  traits:{face:'发'.repeat(8000), bodySFWBack:'back view'},
  outfits:Array.from({length:129}, (_, i) => ({id:`extra-${i}`, name:`Look ${i}`, upper:`coat ${i}`})),
}

test('only the projected appearance is outside the combined figure extension budget', async () => {
  const {figures, manifest} = await syntheticPack()
  const validate = (appearance, other = {}) => validateFigure({...figures[FIGURE_ID],
    extensions:{[FIGURE_IMAGE_EXTENSION]:appearance, ...other}}, '$', manifest.voiceLibrary)
  const other = {first:'a'.repeat(8000), second:''}
  other.second = 'b'.repeat(16384 - Buffer.byteLength(JSON.stringify(other)))
  validate(largeLook, other)
  assert.throws(() => validate(largeLook, {...other, second:other.second + 'x'}), {code:'LIMIT_EXCEEDED'})
  const nested = Array.from({length:8}).reduce(value => ({nested:value}), 1)
  assert.throws(() => validate(largeLook, {other:nested}), {code:'LIMIT_EXCEEDED'})
  assert.throws(() => validate(largeLook, {'dsh.image-character.extra':largeLook}), {code:'LIMIT_EXCEEDED'})
  const referenceImage = {media:'a'.repeat(64), name:'portrait'}
  validate({...largeLook, referenceImage, outfits:[{id:'x'.repeat(64), characterOutfitImage:referenceImage}]})
  for (const invalid of [null, [], {}, {traits:{}}, {outfits:[]}]) assert.throws(() => validate(invalid), {code:'INVALID_ASSET_PACK'})
  for (const invalid of [{data:largeLook}, {traits:{other:'x'}}, {traits:{face:{text:'x'}}},
    {traits:{face:'\u{1f600}'.repeat(4001)}}, {outfits:{}}, {outfits:[null]}, {outfits:[{upper:'x'}]},
    {outfits:[{id:'', upper:'x'}]}, {outfits:[{id:'x'.repeat(65), upper:'x'}]},
    {outfits:[{id:'a', upper:'x'}, {id:'a', lower:'y'}]}, {outfits:[{id:'a', upper:'x'.repeat(8001)}]},
    {outfits:[{id:'a', name:'only'}]}, {outfits:[{id:'a', upper:'x', data:largeLook}]},
    {outfits:[{id:'a', characterOutfitImage:{media:'invalid'}}]}, {referenceImage:{...referenceImage, url:'x'}},
    {referenceImage:{...referenceImage, name:'x'.repeat(161)}}, {referenceImage:{media:'BAD'}}]) {
    assert.throws(() => validate({...largeLook, ...invalid}),
      error => error.path.startsWith('$.extensions.' + FIGURE_IMAGE_EXTENSION))
  }
})

test('an appearance cannot export audio or other bytes as a reference image', async () => {
  const pack = await syntheticPack()
  const carry = media => withFigureImageExtras(pack, {
    figureImageExtras:async () => ({[FIGURE_ID]:{...largeLook, referenceImage:{media}}}),
    figureImageMedia:async () => ({bytes:Buffer.from('not an image')}),
  })
  await assert.rejects(carry(pack.manifest.assets.find(asset => asset.kind === 'music').media), {code:'MISSING_DEPENDENCY'})
  await assert.rejects(carry('a'.repeat(64)), {code:'INVALID_ASSET_PACK'})
})

test('large appearances survive cross-pack copy and ZIP import without bypassing export validation', async t => {
  const upload = png([43, 62, 17]), appearance = {...largeLook, referenceImage:{media:digest(upload), name:'portrait'}}
  const {service} = await installed(t, ({packId}) => packId === PACK_ID ? {[FIGURE_ID]:appearance} : {}, () => ({bytes:upload}))
  const {packId, copied, revision} = await service.copyItems({sourcePackId:PACK_ID, itemRefs:[{kind:'figures', id:FIGURE_ID}], target:{newPackName:'Copy'}})
  const id = copied[0].toId
  const snapshot = await service.getPackSnapshot({packId})
  assert.deepEqual(snapshot.figures[id].extensions[FIGURE_IMAGE_EXTENSION], appearance)
  const archive = await service.exportPack({packId, expectedRevision:revision})
  t.after(() => archive.dispose())
  const other = await installed(t, () => ({}))
  const preview = await other.service.inspectImportFile({file:archive.file})
  const result = await other.service.applyImport({inspectionId:preview.inspectionId, expectedRevision:null, decision:'install'})
  assert.deepEqual(result.snapshot.figures[id].extensions[FIGURE_IMAGE_EXTENSION], appearance)
  appearance.traits = {face:'x'.repeat(8001)}
  const source = await service.getPackSnapshot({packId:PACK_ID})
  await assert.rejects(service.exportPack({packId:PACK_ID, expectedRevision:source.revision}), {code:'LIMIT_EXCEEDED'})
})

test('a figure shown without its record cannot leave the library', async () => {
  const pack = await syntheticPack()
  const file = `figures/${FIGURE_ID}.json`
  const figure = JSON.parse(pack.files.get(file).toString('utf8'))
  pack.files.set(file, jsonBytes({...figure, extensions:{...figure.extensions, [FIGURE_RECORD_UNAVAILABLE]:true}}))
  await assert.rejects(withFigureImageExtras(pack, {}), {code:'ASSET_UNAVAILABLE'})
})

for (const route of ['withCardExport', 'exportCardBundle']) {
  test(`${route} carries a reference image held only by the figure library`, async t => {
    const upload = png([23, 45, 67]), uploaded = digest(upload), media = []
    const prep = createCardPreparation()
    const workspace = prep.create({kind:'import', payload:{name:'Reference card', extensions:{dsh_tavern:{schemaVersion:1, assetBindings:{boundPackIds:[PACK_ID]}}}}})
    const cardTransactions = createCardBundleAdapter({cardPreparation:prep, authorizeTarget:async () => ({cardId:'fixture'}),
      readWorkspace:async () => structuredClone(workspace), withCardLock:async (_, task) => task()})
    const {service} = await installed(t, () => ({[FIGURE_ID]:{...look, referenceImage:{media:uploaded}}}),
      input => { media.push(input); return {bytes:new Uint8Array(upload)} }, {cardTransactions})
    const input = {path:'cards/fixture.json', expectedRevision:(await cardTransactions.snapshot({path:'cards/fixture.json'})).revision, packIds:[PACK_ID]}
    if (route === 'withCardExport') {
      await service.withCardExport(input, async ({packs}) => {
        assert.equal(packs[0].manifest.blobs[uploaded].size, upload.length)
        assert.deepEqual(packs[0].files.get(`media/${uploaded}.png`), upload)
        const figure = JSON.parse(packs[0].files.get(`figures/${FIGURE_ID}.json`).toString('utf8'))
        assert.equal(figure.extensions['dsh.image-character'].referenceImage.media, uploaded)
      })
    } else {
      const archive = await service.exportCardBundle(input)
      t.after(() => archive.dispose())
      const zip = await openZip(archive.file)
      assert.deepEqual(await zip.read(zip.entries.find(entry => entry.path === `packs/${PACK_ID}/media/${uploaded}.png`)), upload)
      const preview = await service.inspectCardBundle({path:input.path, bytes:new Uint8Array(await readFile(archive.file))})
      assert.equal(preview.packs[0].incoming.figures[FIGURE_ID].extensions['dsh.image-character'].referenceImage.media, uploaded)
    }
    assert.deepEqual(media, [{packId:PACK_ID, figureId:FIGURE_ID, media:uploaded}])
    assert.equal((await service.getPackSnapshot({packId:PACK_ID})).manifest.blobs[uploaded], undefined)
  })
}

test('a copied figure carries its source\'s 配图 外貌 for the host to give it a record of its own', async t => {
  const {service} = await installed(t, ({figureIds}) => Object.fromEntries(figureIds.map(id => [id, look])))
  const target = await service.createPack({name:'副本', description:'', expectedRevision:null})
  const copied = await service.copyFigure({source:{packId:PACK_ID, figureId:FIGURE_ID}, target:{packId:target.snapshot.manifest.id, expectedRevision:target.snapshot.revision}})
  const figure = Object.values((await service.getPackSnapshot({packId:target.snapshot.manifest.id})).figures)[0]
  assert.ok(copied)
  assert.deepEqual(figure.extensions['dsh.image-character'], look)
})
