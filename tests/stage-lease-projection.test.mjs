import test from 'node:test'
import assert from 'node:assert/strict'
import {projectStageLease, leaseLibraryRows, searchLeaseFigures} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'
import {createAssetRuntime} from '../tavern-plugin/packages/dsh-tavern-stage/lib/asset-runtime.js'
import {standInKey} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-stand-in.js'
import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'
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
  pack(LIB, [figure('lib-mami', '林美月', {aliases:['美月'], imageColor:'#ECC665', emotions:[{id:'calm', label:'平和', generationGuidance:'not for the client'}, {id:'smug', label:'得意', words:'自信 骄傲'}]}), figure('lib-mika', '三木'), figure('lib-twin-a', '双生')]),
  // a card's own pack holding a copy of 三木 (sourceRefs name the source) and a second 双生 of its own
  pack(COPY, [figure('copy-mika', '三木', {extensions:{dsh_tavern:{copiedFrom:{packId:LIB, figureId:'lib-mika'}}}}), figure('copy-twin', '双生')]),
  pack(AUTO, [figure('auto-hachiman', '比企谷八幡')], {automatic:true}),
]

test('a roster reads the selected ref, even for a card namesake; missing and restored packs never change the pick', async () => {
  const figures = {'星野': {packId:COPY, figureId:'copy-twin'}}, actors = [{name:'星野'}, {name:'路人'}]
  const project = packs => projectStageLease({consumer:consumer(), figures, actors, libraryRows:async () => leaseLibraryRows(packs)})
  for (const [packs, expected] of [[library, [figures['星野']]], [[library[0]], []], [library, [figures['星野']]]]) {
    const snapshot = await project(packs)
    assert.deepEqual(snapshot.lent.map(row => row.ref), expected)
    assert.equal(snapshot.characters.length, expected.length)
    assert.equal(snapshot.avatars.length, expected.length)
  }
})

test('the figure search ranks the whole text, then its start, then anywhere, names or aliases alike; preferred figures lead each tier', () => {
  const row = (figureId, name, aliases = []) => ({ref:{packId:LIB, figureId}, name, aliases, packName:'p'})
  const rows = [row('sakura', '岩田杏子', ['Sakura Kyoko']), row('sakuya', '十六夜咲夜', ['Sakuya']), row('saki', '骊驹早鬼', ['Saki']),
    row('sakiko', '丰川祥子', ['Sakiko']), row('misaki', '岸岛美咲', ['Misaki']), row('sakiko-2', '小祥', ['Sakiko Togawa'])]
  const ids = (query, prefer) => searchLeaseFigures(rows, query, {prefer}).map(item => item.figure.figureId)
  assert.deepEqual(ids('saki'), ['saki', 'sakiko', 'sakiko-2', 'misaki'], 'whole alias, then the start of one, then anywhere')
  assert.deepEqual(ids('saki', [{packId:LIB, figureId:'sakiko-2'}]), ['saki', 'sakiko-2', 'sakiko', 'misaki'], 'a preferred figure leads its own tier only')
  assert.deepEqual(ids('sak', [{packId:LIB, figureId:'sakuya'}, {packId:LIB, figureId:'saki'}]).slice(0, 2), ['sakuya', 'saki'], 'in the order preferred')
  assert.deepEqual(searchLeaseFigures(rows, 's', {limit:2}).length, 2)
})

test('the figure search finds names and aliases containing the text, best first, with the pack name; no automatic pack', () => {
  const libraryRows = leaseLibraryRows(library)
  const names = query => searchLeaseFigures(libraryRows, query).map(item => item.name + (item.alias ? '/' + item.alias : ''))
  assert.deepEqual(searchLeaseFigures(libraryRows, '三木').map(({pack, figure}) => [pack, figure]), [
    [LIB, {packId:LIB, figureId:'lib-mika'}], [COPY, {packId:COPY, figureId:'copy-mika'}]
  ], 'the picker distinguishes a source and its copy')
  assert.deepEqual(names('美月'), ['林美月'], 'the name matches: no alias shown')
  assert.deepEqual(searchLeaseFigures([{ref:{packId:LIB, figureId:'x'}, name:'哈哈', aliases:['哈'], packName:'p'}, {ref:{packId:LIB, figureId:'y'}, name:'小哈子', aliases:[], packName:'p'}], '哈')
    .map(item => item.name + (item.alias ? '/' + item.alias : '')), ['哈哈', '小哈子'], 'a whole alias leads; the name shows whenever it matches, an alias only when the name does not')
  assert.deepEqual(names('双生').length, 2, 'two figures of one name are both offered')
  assert.deepEqual(names('八幡'), [], 'another card\'s automatic pack is never offered')
  assert.deepEqual(names('  '), [])
  const [mami] = searchLeaseFigures(libraryRows, '林')
  assert.deepEqual(mami.figure, {packId:LIB, figureId:'lib-mami'})
  assert.equal(mami.pack, LIB)
  assert.equal(mami.face, null, 'no outfit, no face')
})

test('card-local borrowing: prompts, stage, faces and voices agree across picks, bindings and removal', async t => {
  const packs = structuredClone(library.slice(0, 2))
  const names = ['三木', '双生']
  const bindings = {original:[LIB], copy:[COPY], both:[LIB, COPY], neither:[]}
  const refs = packs.map((p, i) => {
    p.manifest.voiceLibrary = {voices:{v:{language:i ? 'ja' : 'en'}}}
    return names.map(name => {
      const person = Object.values(p.figures).find(f => f.name === name)
      person.voice = {voice:'v'}
      return {packId:p.manifest.id, figureId:person.id}
    })
  })
  const service = {apiVersion:2, listPacks:async () => packs}
  const extension = path => ({schemaVersion:1, assetBindings:{boundPackIds:bindings[path]}})
  const runtime = createAssetRuntime({ctx:{get:key => key === 'assetLibrary' && service, inject() {}},
    engineSettings:{subscribe:() => () => {}}, readWorkspace:async path => ({raw:{extensions:{dsh_tavern:extension(path)}}})})
  t.after(() => runtime.dispose())
  async function check(path, expected, picks = {}) {
    const own = consumer()
    own.allowedPackIds = [LIB, COPY] // global availability is not a binding
    own.presentation.extension = extension(path)
    const result = await projectStageLease({consumer:own, names, actors:names.map(name => ({name})), figures:picks, libraryRows:runtime.leaseLibraryRowsNow})
    if (!Object.keys(picks).length) assert.deepEqual(await runtime.resolveLeaseFigures(names, path), expected)
    assert.deepEqual(result.lent.map(row => row.ref), expected.filter(Boolean))
    assert.deepEqual(own.calls.map(call => call.options.actor.figure), [...expected, ...expected].filter(Boolean))
    for (const row of result.lent) {
      const language = row.ref.packId === LIB ? 'en' : 'ja'
      assert.equal(row.voice.language, language)
      assert.equal(await runtime.leaseVoiceLanguage(path, {figure:row.ref}), language)
    }
  }
  await Promise.all([check('original', refs[0]), check('copy', refs[1]), check('both', [null, null]), check('neither', [refs[0][0], null])])
  const picks = i => Object.fromEntries(names.map((name, j) => [name, refs[i][j]]))
  await check('original', refs[1], picks(1))
  await check('copy', refs[0], picks(0))
  bindings.copy = []
  await check('copy', [refs[0][0], null])
  packs.pop()
  runtime.invalidate()
  await check('copy', refs[0])
  await check('copy', [null, null], picks(1))
  assert.equal(await runtime.leaseVoiceLanguage('copy', {figure:refs[1][0]}), null)
})

test('a lent name stands in with its library figure and face, keyed by the name', async () => {
  const own = consumer(), roster = []
  own.presentation.figureRows = async extra => { if (extra) roster.push(extra); return rows }
  const result = await projectStageLease({consumer:own, actors:[{name:'林美月', emotion:'开心'}, {name:'路人'}], names:['林美月', '路人', '星野'], figures:{'林美月':{packId:LIB,figureId:'lib-mami'}}, libraryRows:async () => leaseLibraryRows(library)})
  const alias = standInKey('林美月')
  assert.deepEqual(result.lent, [{name:'林美月', alias, pack:LIB, color:'#ecc665', ref:{packId:LIB, figureId:'lib-mami'}, voice:null,
    emotions:[{id:'calm', label:'平和'}, {id:'smug', label:'得意', words:'自信 骄傲'}]}], 'the lent figure carries its image colour, its ref and its own 差分 vocabulary; no voice binding, no voice')
  assert.deepEqual(roster[0], {[alias]:{figure:{packId:LIB, figureId:'lib-mami'}, standIn:'林美月'}})
  assert.deepEqual(result.characters.map(row => row.alias), [alias], 'an unknown name with no library figure stands nowhere')
  assert.deepEqual(own.calls[0].options.actor, {figure:{packId:LIB, figureId:'lib-mami'}, standIn:'林美月'})
  assert.deepEqual(result.avatars.map(row => row.alias), [alias], 'a face for the lent name; the card\'s own faces come with the story')
})

// a name neither picked nor in the card's cast is the one library figure of exactly that name or alias (an unnamed
// player sits as the host's player name, found like any name)
test('a name with no pick is looked up in the library: a unique name or alias lends that figure; several of the name or none stand nowhere', async () => {
  const project = (names, figures) => projectStageLease({consumer:consumer(), actors:names.map(name => ({name})), names, figures, libraryRows:async () => leaseLibraryRows(library)})
  for (const figures of [undefined, {}]) {
    const result = await project(['林美月', '美月', '双生', '路人', '比企谷八幡'], figures)
    assert.deepEqual(result.lent.map(row => [row.name, row.byName, row.ref.figureId]), [['林美月', true, 'lib-mami'], ['美月', true, 'lib-mami']],
      'the name and the alias find the one figure; 双生 (two figures), 路人 (none) and an automatic pack\'s figure do not')
    assert.deepEqual(result.characters.map(row => row.alias), [standInKey('林美月'), standInKey('美月')], 'each name stands in under its own key')
    assert.equal(result.avatars.length, 2)
  }
  const picked = await project(['林美月', '三木'], {'林美月':{packId:LIB, figureId:'lib-mami'}})
  assert.deepEqual(picked.lent.map(row => [row.name, row.byName]), [['林美月', undefined], ['三木', true]], 'a pick stays a pick; the rest are looked up')
  const cast = await projectStageLease({consumer:consumer(), actors:[{name:'星野'}], names:['星野'], libraryRows:async () => leaseLibraryRows(library)})
  assert.deepEqual(cast.lent, [], 'without a figures map a name the card\'s cast knows is the card\'s own')
  assert.deepEqual(cast.characters.map(row => row.alias), ['actor-one'])
})

// bug 12-08: the player's own figure lives in a globally enabled pack, so the card's cast knows the name too; a game's seat of
// that name (a figures map, no pick) stood with no face at all. A game's seats look every unpicked name up in the library.
test('with a figures map a name the card\'s cast also knows (a globally enabled pack) is looked up in the library like any name', async () => {
  const global = pack('11111111-1111-4111-8111-111111111111', [figure('figure-one', '星野', {aliases:['Hoshino']})])
  const project = (names, figures) => projectStageLease({consumer:consumer(), actors:[], names, figures, libraryRows:async () => leaseLibraryRows([...library, global])})
  for (const figures of [{}, {'林美月':{packId:LIB, figureId:'lib-mami'}}]) {
    const result = await project(['林美月', '星野'], figures)
    assert.deepEqual(result.lent.filter(row => row.name === '星野').map(row => [row.byName, row.ref.figureId]), [[true, 'figure-one']], 'the seat lends the one figure of that name')
    assert.ok(result.avatars.some(row => row.alias === standInKey('星野')), 'and it has a face for the seat')
  }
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
  const result = await projectStageLease({consumer:consumer(), names, figures:Object.fromEntries(names.map((name,i) => [name,{packId:LIB,figureId:bound.manifest.figures[i]}])), libraryRows:async () => leaseLibraryRows([bound])})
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

test('a picked outfit (figures[name].outfitKey) is the one the lent figure wears, stage and face alike; none keeps the default', async () => {
  const own = consumer(), roster = []
  own.presentation.figureRows = async extra => { if (extra) roster.push(extra); return rows }
  const ref = {packId:LIB, figureId:'lib-mami'}, alias = standInKey('林美月')
  await projectStageLease({consumer:own, actors:[{name:'林美月'}], names:['林美月'], figures:{'林美月':{...ref, outfitKey:'hospital'}}, libraryRows:async () => leaseLibraryRows(library)})
  assert.deepEqual(roster[0], {[alias]:{figure:ref, standIn:'林美月', outfitKey:'hospital'}})
  assert.deepEqual(own.calls.map(call => call.options.actor.outfitKey), ['hospital', 'hospital'], 'the standing figure and its face')
  const plain = consumer()
  await projectStageLease({consumer:plain, actors:[{name:'林美月'}], figures:{'林美月':ref}, libraryRows:async () => leaseLibraryRows(library)})
  assert.equal(Object.hasOwn(plain.calls[0].options.actor, 'outfitKey'), false, 'no outfit named: the figure default')
})

// getStageLeasePresentation (rpc.js) over a fake asset runtime; character() is the presentation read a publication can race.
function leaseHandlers(character, casts = []) {
  const runtime = {revision:1}, own = consumer()
  own.presentation.figureRows = async () => rows
  own.presentation.available = () => true
  own.presentation.character = character(runtime)
  const handlers = createStageHandlers({ctx:{}, readRoundView:async () => ({cardPath:'card', messages:[]}), figureRuntimes:{available:async () => true},
    assetRuntime:{get revision() { return runtime.revision }, hasBindings:async () => true, consumer:async () => own, leaseLibraryRowsNow:async () => leaseLibraryRows(library),
      castLease:(entry, figures) => casts.push([entry, figures])}})
  return (args = {}) => handlers.getStageLeasePresentation({sessionId:'s', actors:[{name:'林美月'}], figures:{'林美月':{packId:LIB, figureId:'lib-mami'}}, scene:null, ...args}, 'getStageLeasePresentation', false, {origin:'http://localhost'})
}
const stale = () => Object.assign(new Error('ASSET_STALE'), {code:'ASSET_STALE'})

test('a publication landing during the first lease read is read again in the same request, never an empty stage', async () => {
  let reads = 0
  const lease = leaseHandlers(runtime => async alias => { reads += 1; if (reads === 1) { runtime.revision += 1; throw stale() } return {alias, form:'sprite'} })
  const result = await lease()
  assert.equal(result.status, 'ready')
  assert.deepEqual(result.value.characters.map(row => row.alias), [standInKey('林美月')])
  assert.equal(reads, 3, 'the raced read, then the figure and its face against the new publication')
  let moved = 0
  const late = leaseHandlers(runtime => async alias => { if (!moved++) runtime.revision += 1; return {alias, form:'sprite'} })
  assert.equal((await late()).status, 'ready', 'a read the library moved under after it finished is read again too')
  assert.equal(moved, 4)
})

test('a stale answer the library did not move under, and any other failure, stay the lease read\'s own error', async () => {
  await assert.rejects(leaseHandlers(() => async () => { throw stale() })(), {code:'ASSET_STALE'})
  await assert.rejects(leaseHandlers(runtime => async () => { runtime.revision += 1; throw Object.assign(new Error('gone'), {code:'ASSET_UNAVAILABLE'}) })(), {code:'ASSET_UNAVAILABLE'})
})

test('a lease scene names a figure\'s outfit by its short outfit key; anything else is refused where it enters', async () => {
  const worn = []
  const lease = leaseHandlers(() => async (alias, options) => { worn.push(options.actor.outfitKey); return {alias, form:'sprite'} })
  await lease({figures:{'林美月':{packId:LIB, figureId:'lib-mami', outfitKey:'uniform-230103'}}})
  assert.deepEqual(worn, ['uniform-230103', 'uniform-230103'])
  for (const outfitKey of ['', 'Bad Key', 7, null]) await assert.rejects(lease({figures:{'林美月':{packId:LIB, figureId:'lib-mami', outfitKey}}}), {code:'INVALID_REF'}, String(outfitKey))
})

test('a lease read hands its checked seat picks to the session as this game\'s cast (warmed before they speak); no picks, none', async () => {
  const casts = [], lease = leaseHandlers(() => async alias => ({alias, form:'sprite'}), casts)
  await lease({figures:{'林美月':{packId:LIB, figureId:'lib-mami', outfitKey:'hospital'}}})
  assert.equal(casts.length, 1)
  assert.deepEqual(casts[0][1], {'林美月':{packId:LIB, figureId:'lib-mami', outfitKey:'hospital'}})
  assert.equal(typeof casts[0][0].presentation, 'object', 'the session\'s own consumer')
  await lease({figures:undefined, actors:[{name:'星野'}]})
  assert.equal(casts.length, 1, 'a lease without picks keeps the cast it had')
  await assert.rejects(lease({figures:{'林美月':{packId:7}}}), /Invalid stage lease figures/)
  assert.equal(casts.length, 1, 'refused picks never reach the cast')
})