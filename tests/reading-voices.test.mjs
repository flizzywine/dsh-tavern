// 通用声音 / 旁白 only point at a figure of the asset library (tts.reading general / narrator .figure).
// The voices kept in the library's retired reading-voice store move once onto figures they then point at; speech opens a
// pointed figure exactly like a cast member, in that figure's 配音语言. Synthetic pack, fake TTS; no provider is called.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createAssetPackService} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/service.js'
import {writeZip} from '../tavern-plugin/packages/dsh-asset-library/src/zip.js'
import {sealPack,jsonBytes} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/validation.js'
import {syntheticPack,PACK_ID,FIGURE_ID} from './fixtures/asset-packs/pack.mjs'
import {migrateReadingVoices} from '../tavern-plugin/packages/dsh-tavern-stage/lib/reading-voice-migration.js'
import {validateCardStage} from '../tavern-plugin/lib/domain/card-stage-settings.js'

const PACK_NAME = '系统设置（请勿删除）'

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(),'reading-voices-')), pack = await syntheticPack()
  await sealPack(pack.manifest,pack.files)
  const zip = path.join(root,'fixture.zip'); await writeZip(zip,[{path:'manifest.json',data:jsonBytes(pack.manifest)},...[...pack.files].map(([name,data]) => ({path:name,data}))])
  const assetRoot = path.join(root,'assets'), library = createAssetPackService({assetRoot,authorizeLease:async () => true}); t.after(() => library.dispose())
  const inspection = await library.inspectImport({bytes:await readFile(zip)})
  const {snapshot} = await library.applyImport({inspectionId:inspection.inspectionId,expectedRevision:null,decision:'install',acceptScriptRisk:true})
  return {library, snapshot, assetRoot, voiceId:snapshot.figures[FIGURE_ID].voice.voice}
}
// The retired store as live has it: `readings` in voice-templates/index.json, an own voice keeping its clips like a template.
async function legacyStore({library, snapshot, assetRoot, voiceId}, readings) {
  const template = await library.saveVoiceTemplate({expectedRevision:null,packId:PACK_ID,packRevision:snapshot.revision,voiceId,binding:{voice:voiceId,language:'zh'}})
  const file = path.join(assetRoot,'voice-templates','index.json'), data = JSON.parse(await readFile(file,'utf8')), item = data.templates[template.templateId]
  data.readings = Object.fromEntries(Object.entries(readings).map(([id,row]) => [id, row === 'own' ? {id,revision:'r-' + id,voiceSpec:item.voiceSpec,binding:{voice:'voice',language:'zh'},blobs:item.blobs} : {id,revision:'r-' + id,...row}]))
  await writeFile(file,JSON.stringify(data))
}
function fakeTts(reading = {general:{figure:null}, narrator:{enabled:true, figure:null}}) {
  const writes = []
  return {writes, reading:() => structuredClone(reading),
    async setReading(patch) { writes.push(structuredClone(patch)); reading = {...reading, ...Object.fromEntries(Object.entries(patch).map(([k,v]) => [k, {...reading[k], ...v}]))}; return structuredClone(reading) }}
}

const roleFigure = async (library, tts, role) => { const ref = tts.reading()[role].figure, pack = await library.getPackSnapshot({packId:ref.packId}); return {pack, figure:pack.figures[ref.figureId]} }

test('the default figures carry legacy voices and a custom narrator keeps its link', async t => {
  const f = await fixture(t), tts = fakeTts()
  await legacyStore(f, {general:'own', narrator:{link:{packId:PACK_ID, figureId:FIGURE_ID}, language:'ja'}})
  await migrateReadingVoices({library:f.library, tts})
  const {pack, figure} = await roleFigure(f.library, tts, 'general')
  assert.equal(pack.manifest.name, PACK_NAME)
  assert.equal(figure.name, '默认人物')
  assert.equal(figure.voice.language, 'zh', 'spoken as before')
  const spec = pack.manifest.voiceLibrary.voices[figure.voice.voice], clips = Object.values(spec.sources).flatMap(s => s.references || [])
  assert.equal(spec.name, '默认人物')
  assert.ok(clips.length > 0)
  for (const ref of clips) assert.ok(pack.manifest.blobs[ref.media], 'its clips are copied into the pack')
  assert.deepEqual(tts.reading().narrator.figure, {packId:PACK_ID, figureId:FIGURE_ID})
  assert.ok(Object.values(pack.figures).some(item => item.name === '默认旁白'))
  assert.deepEqual(await f.library.legacyReadingVoices(), [])
  const index = JSON.parse(await readFile(path.join(f.assetRoot,'voice-templates','index.json'),'utf8'))
  assert.equal('readings' in index || 'readingMedia' in index, false)
  assert.equal(await migrateReadingVoices({library:f.library, tts}), null, 'nothing left: nothing written')
  assert.deepEqual(validateCardStage({narrator:{enabled:true, voice:{packId:PACK_ID, figureId:FIGURE_ID}}}).narrator, {enabled:true})
})

test('the two existing system figures keep their IDs and voices as the named defaults', async t => {
  const {library} = await fixture(t)
  let pack = (await library.createPack({name:PACK_NAME, description:'通用声音和旁白声音用的是这个包里的人物。', expectedRevision:null})).snapshot
  const refs = {}, bindings = {}
  for (const [role, name] of [['general', '女声'], ['narrator', '旁白声音']]) {
    const packId = pack.manifest.id
    const created = await library.createFigure({packId, expectedRevision:pack.revision, figure:{schemaVersion:1, name, outfits:[]}})
    const figureId = created.figureId
    const voiceSpec = {name, language:'ja', defaultSource:'browser', sources:{browser:{kind:'preset', provider:'browser'}}}
    pack = (await library.createAndAssignPackVoice({packId, figureId, expectedRevision:created.snapshot.revision, voiceSpec})).snapshot
    refs[role] = {packId, figureId}
    bindings[role] = pack.figures[figureId].voice
  }
  const tts = fakeTts({general:{figure:refs.general}, narrator:{enabled:false, figure:refs.narrator}})
  await Promise.all([migrateReadingVoices({library, tts}), migrateReadingVoices({library, tts})])
  const current = await library.getPackSnapshot({packId:pack.manifest.id})
  assert.deepEqual(current.manifest.figures, pack.manifest.figures)
  assert.deepEqual(current.manifest.voiceLibrary, pack.manifest.voiceLibrary)
  assert.equal(current.figures[refs.general.figureId].name, '默认人物')
  assert.equal(current.figures[refs.narrator.figureId].name, '默认旁白')
  assert.deepEqual(current.figures[refs.general.figureId].voice, bindings.general)
  assert.deepEqual(current.figures[refs.narrator.figureId].voice, bindings.narrator)
  assert.deepEqual(tts.writes, [])
  assert.equal(await migrateReadingVoices({library, tts}), null)

  await tts.setReading({narrator:{figure:null}})
  await migrateReadingVoices({library, tts})
  assert.deepEqual(tts.reading().narrator, {enabled:false, figure:refs.narrator})
  assert.equal((await library.getPackSnapshot({packId:pack.manifest.id})).revision, current.revision)
})
