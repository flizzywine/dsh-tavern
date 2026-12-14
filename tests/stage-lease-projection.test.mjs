import test from 'node:test'
import assert from 'node:assert/strict'
import {projectStageLease, leaseLibraryRows, leaseLentFigures, searchLeaseFigures} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'
import {standInKey} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-stand-in.js'
import {resolution} from '../tavern-plugin/lib/domain/figure-catalogue.js'
import {createAssetPackSpeech, lentVoiceAlias} from '../tavern-plugin/lib/domain/asset-pack-speech.js'
import {createTts} from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import {pcmWav} from '../tavern-plugin/packages/dsh-tavern-tts/src/providers/audio.js'

const rows = [
  {actorKey:'actor-one', name:'星野', aliases:['Hoshino'], ref:{packId:'11111111-1111-4111-8111-111111111111',figureId:'figure-one'}},
  {actorKey:'actor-two', name:'艾玛', aliases:['Emma'], ref:{packId:'11111111-1111-4111-8111-111111111111',figureId:'figure-two'}},
  {actorKey:'actor-three', name:'同名', aliases:[], ref:{packId:'11111111-1111-4111-8111-111111111111',figureId:'figure-three'}},
  {actorKey:'actor-four', name:'同名', aliases:[], ref:{packId:'11111111-1111-4111-8111-111111111111',figureId:'figure-four'}},
]
function consumer() {
  const calls = []
  return {calls, allowedPackIds:['11111111-1111-4111-8111-111111111111'], presentation:{
    async figureRows() {return rows},
    async resolveName(name) {return resolution.resolveFigureName(rows, name)},
    async character(alias, options) {calls.push({alias,options}); return {alias,form:'sprite',outfitKey:'default'}},
    async materialize(character, options) {assert.equal(options.descriptors,true);return character},
    async scene(state, options) {assert.equal(options.descriptors,true);return {background:state.scene?.background || null}},
  }}
}
for (const [name,alias,emotion] of [['Hoshino','actor-one','生气'],['艾玛','actor-two','平静']]) {
  test('lease projects declared figure independently of story cast: '+name, async () => {
    const own = consumer()
    const result = await projectStageLease({consumer:own,actors:[{name,emotion}]})
    assert.equal(result.characters[0].alias,alias)
    assert.equal(own.calls[0].options.emotion,emotion)
    assert.equal(own.calls[0].options.actor,undefined,'use the figure default, not story actor state')
    assert.equal(own.calls[0].options.historical,undefined)
  })
}
const LIB = '33333333-3333-4333-8333-333333333333', COPY = '44444444-4444-4444-8444-444444444444', AUTO = '55555555-5555-4555-8555-555555555555'
const figure = (id, name, extra = {}) => ({id, name, aliases:[], enabled:true, outfits:[], ...extra})
const pack = (id, figures, extra = {}) => ({manifest:{id, name:id, assets:[], figures:figures.map(row => row.id)}, figures:Object.fromEntries(figures.map(row => [row.id, row])), ...extra})
const library = [
  pack(LIB, [figure('lib-mami', '林美月', {aliases:['美月'], imageColor:'#ECC665'}), figure('lib-mika', '三木'), figure('lib-twin-a', '双生')]),
  // a card's own pack holding a copy of 三木 (sourceRefs name the source) and a second 双生 of its own
  pack(COPY, [figure('copy-mika', '三木', {extensions:{dsh_tavern:{copiedFrom:{packId:LIB, figureId:'lib-mika'}}}}), figure('copy-twin', '双生')]),
  pack(AUTO, [figure('auto-hachiman', '比企谷八幡')], {automatic:true}),
]

test('names the card does not know are lent from the library by the shared resolver: one figure only, copies are their source, no automatic pack', () => {
  const libraryRows = leaseLibraryRows(library)
  assert.equal(libraryRows.some(row => row.ref.packId === AUTO), false, 'another card\'s automatic pack is never lent from')
  const lent = Object.fromEntries(leaseLentFigures(rows, libraryRows, ['美月', '三木', '双生', '比企谷八幡', '星野', '同名']))
  assert.deepEqual(lent['美月'], {packId:LIB, figureId:'lib-mami'}, 'an alias resolves')
  assert.deepEqual(lent['三木'], {packId:LIB, figureId:'lib-mika'}, 'a copy and its source are one person: the source')
  assert.equal(lent['双生'], undefined, 'two different figures of one name: none')
  assert.equal(lent['比企谷八幡'], undefined)
  assert.equal(lent['星野'], undefined, 'the card\'s own figure is not lent')
  assert.equal(lent['同名'], undefined, 'a name the card\'s cast finds ambiguous stays unresolved')
})

// An explicit pick is an identity. Resolve each name independently, even with a partial selection.
function pickedSeats() {
  const libraryRows = leaseLibraryRows(library)
  return Object.fromEntries(leaseLentFigures(rows, libraryRows, ['双生', '三木', '星野'], {
    '双生': {packId:COPY, figureId:'copy-twin'}, '三木': {packId:LIB, figureId:'gone'}, '星野': {packId:LIB, figureId:'lib-mami'}}))
}

test('a pick disambiguates a name even while a neighbour is missing', () => {
  const lent = pickedSeats()
  assert.deepEqual(lent['双生'], {packId:COPY, figureId:'copy-twin'}, 'an ambiguous name is the picked figure')
})

test('a missing pick cannot borrow a namesake; without that pick the name still resolves', () => {
  const lent = pickedSeats()
  assert.equal(Object.hasOwn(lent, '三木'), false, 'neither the source nor its copy may replace the missing pick')
  const byName = Object.fromEntries(leaseLentFigures(rows, leaseLibraryRows(library), ['三木']))
  assert.deepEqual(byName['三木'], {packId:LIB, figureId:'lib-mika'}, 'without a pick the source wins over its copy')
})

test('an explicit identity wins over a card namesake; without a pick the card still wins', () => {
  const lent = pickedSeats()
  assert.deepEqual(lent['星野'], {packId:LIB, figureId:'lib-mami'}, 'use the selection, not the card actor')
  const byName = Object.fromEntries(leaseLentFigures(rows, leaseLibraryRows(library), ['星野']))
  assert.equal(byName['星野'], undefined, 'the card actor needs no loan')
})

test('a partial table keeps automatic loans and card actors, and reports only missing picks', async () => {
  const own = consumer(), names = ['星野', '艾玛', '三木', '双生', '同名', '美月']
  const chosen = {packId:COPY, figureId:'copy-twin'}, missing = {packId:LIB, figureId:'gone'}
  const result = await projectStageLease({consumer:own, names, actors:names.slice(0,4).map(name => ({name})),
    figures:{'星野':missing, '双生':chosen}, libraryRows:async () => leaseLibraryRows(library)})
  // The missing seat has a card namesake. Neither its card alias nor an unrelated ambiguous name may appear.
  assert.deepEqual(result.characters.map(row => row.alias), ['actor-two', standInKey('三木'), standInKey('双生')])
  assert.deepEqual(result.lent.map(({name, ref}) => [name, ref]), [
    ['三木', {packId:LIB, figureId:'lib-mika'}], ['双生', chosen], ['美月', {packId:LIB, figureId:'lib-mami'}],
  ])
  assert.deepEqual(result.avatars.map(row => row.alias), ['三木', '双生', '美月'].map(name => standInKey(name)))
  assert.deepEqual(result.issues, [{name:'星野', kind:'figure'}])
  assert.equal(own.calls.some(call => call.alias === 'actor-one'), false, 'no card actor materialized for the missing pick')
})

test('the figure search finds names and aliases containing the text, best first, with the pack name; no automatic pack', () => {
  const libraryRows = leaseLibraryRows(library)
  const names = query => searchLeaseFigures(libraryRows, query).map(item => item.name + (item.alias ? '/' + item.alias : ''))
  assert.deepEqual(names('三木'), ['三木'], 'a copy is its source')
  assert.deepEqual(names('美月'), ['林美月'], 'the name matches: no alias shown')
  assert.deepEqual(searchLeaseFigures([{ref:{packId:LIB, figureId:'x'}, name:'哈哈', aliases:['哈'], packName:'p'}, {ref:{packId:LIB, figureId:'y'}, name:'小哈子', aliases:[], packName:'p'}], '哈')
    .map(item => item.name + (item.alias ? '/' + item.alias : '')), ['哈哈', '小哈子'], 'names first (start before anywhere), an alias only when the name has no match')
  assert.deepEqual(names('双生').length, 2, 'two figures of one name are both offered')
  assert.deepEqual(names('八幡'), [], 'another card\'s automatic pack is never offered')
  assert.deepEqual(names('  '), [])
  const [mami] = searchLeaseFigures(libraryRows, '林')
  assert.deepEqual(mami.figure, {packId:LIB, figureId:'lib-mami'})
  assert.equal(mami.pack, LIB)
  assert.equal(mami.face, null, 'no outfit, no face')
})

test('a lent name stands in with its library figure and face, keyed by the name', async () => {
  const own = consumer(), roster = []
  own.presentation.figureRows = async extra => { if (extra) roster.push(extra); return rows }
  const result = await projectStageLease({consumer:own, actors:[{name:'林美月', emotion:'开心'}, {name:'路人'}], names:['林美月', '路人', '星野'], libraryRows:async () => leaseLibraryRows(library)})
  const alias = standInKey('林美月')
  assert.deepEqual(result.lent, [{name:'林美月', alias, color:'#ecc665', ref:{packId:LIB, figureId:'lib-mami'}, voice:null}], 'the lent figure carries its image colour and its ref; no voice binding, no voice')
  assert.deepEqual(roster[0], {[alias]:{figure:{packId:LIB, figureId:'lib-mami'}, standIn:'林美月'}})
  assert.deepEqual(result.characters.map(row => row.alias), [alias], 'an unknown name with no library figure stands nowhere')
  assert.deepEqual(own.calls[0].options.actor, {figure:{packId:LIB, figureId:'lib-mami'}, standIn:'林美月'})
  assert.deepEqual(result.avatars.map(row => row.alias), [alias], 'a face for the lent name; the card\'s own faces come with the story')
})

for (const assetId of ['hall','garden']) {
  test('opening background and plugin mapping share projection: '+assetId, async () => {
    const own = consumer(), openingScene = {background:{packId:'11111111-1111-4111-8111-111111111111',kind:'backgrounds',assetId},timeOfDay:'night'}
    assert.deepEqual((await projectStageLease({consumer:own,openingScene})).scene.background,openingScene.background)
    const scene = {...openingScene, timeOfDay:'day'}
    assert.deepEqual((await projectStageLease({consumer:own,scene})).scene.background,scene.background)
    assert.equal((await projectStageLease({consumer:own,openingScene,scene:null})).scene.background,null)
    assert.equal((await projectStageLease({consumer:own,scene:{...scene,background:{...scene.background,packId:'22222222-2222-4222-8222-222222222222'}}})).scene.background,null)
  })
}

test('a lent figure carries the voice its own pack binds it to, none without a binding or with 「不配音」', async () => {
  const bound = pack(LIB, [
    figure('v-bound', '有声', {voice:{voice:'v1'}}), figure('v-none', '无声'), figure('v-off', '关声', {voice:{voice:'v1', source:null}}),
    figure('v-gone', '丢声', {voice:{voice:'missing'}}), figure('v-disabled', '停用', {enabled:false, voice:{voice:'v1'}})], {manifest:{id:LIB, name:LIB, assets:[], figures:['v-bound', 'v-none', 'v-off', 'v-gone', 'v-disabled'], voiceLibrary:{voices:{v1:{language:'ja'}}}}})
  const names = ['有声', '无声', '关声', '丢声']
  const result = await projectStageLease({consumer:consumer(), names, libraryRows:async () => leaseLibraryRows([bound])})
  const voiceOf = name => result.lent.find(row => row.name === name)?.voice
  assert.deepEqual({...voiceOf('有声'), voiceKey:typeof voiceOf('有声').voiceKey}, {voiceKey:'string', language:'ja', voiceId:'v1'})
  for (const name of ['无声', '关声', '丢声']) assert.equal(voiceOf(name), null, name)
})

// A figure a game lease lent from a pack the card does not use opens its own pack's voice, by its ref (not by the card's names).
test('a lent figure opens the voice its own pack binds it to, unbound or 「不配音」 opens none',async t => {
  const ref={packId:'11111111-1111-4111-8111-111111111111',figureId:'22222222-2222-4222-8222-222222222222'}
  const voiceSpec={name:'Kiyotaka',language:'ja',defaultSource:'qwen',sources:{qwen:{kind:'preset',provider:'qwen',voiceName:'Bella'}}}
  const figures={[ref.figureId]:{enabled:true,voice:{voice:'kiyotaka'}},mute:{enabled:true,voice:{voice:'kiyotaka',source:null}},plain:{enabled:true}}
  const pack={manifest:{id:ref.packId,voiceLibrary:{voices:{kiyotaka:voiceSpec}}},figures,revision:'r1'}
  const presentation={extension:{schemaVersion:1,assetBindings:{boundPackIds:[]}},subscribe:() => () => {},
    resolveName:async() => assert.fail('a lent figure is not resolved by the card\'s names')}
  const tts=createTts({}), speech=createAssetPackSpeech({presentation,getTts:() => tts,getLibrary:() => ({getPackSnapshot:async({packId}) => packId===ref.packId ? pack : null}),scope:'card'})
  t.after(async () => {speech.dispose(); await tts.dispose()})
  tts.registerProvider('local',{id:'local',kind:'qwen',revision:'provider',capabilities:{serviceVoiceEngines:['service-engine']},discover:async () => {},health:async () => ({state:'ready'}),
    catalog:async () => [],synthesize:async () => pcmWav(Buffer.alloc(100,1))})
  const opened=await speech.open(lentVoiceAlias(ref))
  assert.equal(opened.available,true); assert.equal(opened.voiceId,'kiyotaka'); assert.equal(opened.language,'ja')
  for (const figureId of ['mute','plain','absent']) assert.equal((await speech.open(lentVoiceAlias({packId:ref.packId,figureId}))).available,false,figureId)
})
