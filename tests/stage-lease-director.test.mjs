// A game following its own stage director (a game declaring director: true): the lease takes what the card leaves out from the
// record the game shows now - background, look, outfits and (with no actors from the card) the cast - and the card wins where it gives one.
import test from 'node:test'
import assert from 'node:assert/strict'
import {projectStageLease} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'
import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'
import {resolution} from '../tavern-plugin/lib/domain/figure-catalogue.js'

const PACK = '11111111-1111-4111-8111-111111111111'
const rows = [
  {actorKey:'actor-one', name:'星野', aliases:[], ref:{packId:PACK, figureId:'figure-one'}},
  {actorKey:'actor-two', name:'艾玛', aliases:[], ref:{packId:PACK, figureId:'figure-two'}},
]
const bg = assetId => ({background:{packId:PACK, kind:'backgrounds', assetId}, timeOfDay:'night'})
const state = {scene:bg('director-room'), lighting:{time:{mode:'auto', ref:null}, mood:{packId:PACK, kind:'looks', assetId:'rain-mood'}},
  actors:{'actor-one':{figure:rows[0].ref, outfitKey:'coat'}, 'actor-two':{figure:rows[1].ref, outfitKey:'uniform'}}, cast:['actor-two', 'actor-one'],
  music:{packId:PACK, kind:'music', assetId:'night-theme'}, weather:'rain', screen:'memory'}
const record = {format:'dsh.asset-pack-director.v1', complete:true, binding:{}, baseline:state, entries:[], end:state, diagnostics:[], digest:'d'.repeat(64)}

function consumer() {
  const calls = [], scenes = []
  return {calls, scenes, allowedPackIds:[PACK], presentation:{
    available:() => true,
    async figureRows() {return rows},
    async character(alias, options) {calls.push({alias, options}); return {alias, ref:rows.find(row => row.actorKey === alias)?.ref || null, form:'sprite', outfitKey:options.actor?.outfitKey || 'default'}},
    async materialize(character) {return character},
    async scene(input) {scenes.push(input); return {background:input.scene?.background || null, mood:input.lighting?.mood || null}},
  }}
}
function handlers(own, stageRecord) {
  return createStageHandlers({ctx:{}, readRoundView:async () => ({cardPath:'card', messages:[]}), figureRuntimes:{available:async () => true},
    pluginApi:{gameModes:{stageRecord:async () => stageRecord}},
    assetRuntime:{revision:1, hasBindings:async () => true, consumer:async () => own, leaseLibraryRowsNow:async () => [],
      snapshot:async () => ({boundPackIds:[PACK], snapshots:[{manifest:{id:PACK, assets:[{kind:'looks', id:'card-look', layer:'mood', enabled:true}]}}], raw:{}})}})
}
const lease = (own, stageRecord, args) => handlers(own, stageRecord).getStageLeasePresentation({sessionId:'s', actors:[], names:[], ...args}, 'getStageLeasePresentation', false, {origin:'http://localhost'})

test('with nothing from the card the lease shows the director\'s background, look, cast and outfits', async () => {
  const own = consumer()
  const result = await lease(own, record, {director:{cast:true}})
  assert.equal(result.status, 'ready')
  assert.equal(result.value.scene.background.assetId, 'director-room')
  assert.equal(result.value.scene.mood.assetId, 'rain-mood')
  assert.deepEqual(result.value.cast, ['actor-two', 'actor-one'], 'the director\'s cast in its order')
  assert.deepEqual(result.value.characters.map(row => [row.alias, row.outfitKey]), [['actor-two', 'uniform'], ['actor-one', 'coat']])
})

test('what the card gives wins: its background, look and actors; the director\'s outfits still dress the card\'s own figures', async () => {
  const own = consumer()
  const result = await lease(own, record, {director:{cast:false}, scene:bg('card-room'), look:{packId:PACK, assetId:'card-look'}, actors:[{name:'星野', emotion:'joy'}]})
  assert.equal(result.value.scene.background.assetId, 'card-room')
  assert.equal(result.value.scene.mood.assetId, 'card-look')
  assert.equal(result.value.cast, undefined)
  assert.deepEqual(result.value.characters.map(row => [row.alias, row.outfitKey]), [['actor-one', 'coat']])
  assert.equal(own.calls[0].options.emotion, 'joy')
  // an explicit null background is the card's too
  assert.equal((await lease(consumer(), record, {director:{cast:false}, scene:null})).value.scene.background, null)
})

test('no record yet, or a game not following its director, leases as before', async () => {
  for (const [stageRecord, args] of [[null, {director:{cast:true}, scene:null}], [record, {scene:null}]]) {
    const own = consumer()
    const result = await lease(own, stageRecord, args)
    assert.equal(result.value.cast, undefined)
    assert.equal(result.value.characters.length, 0)
    assert.equal(own.scenes[0].lighting, undefined)
  }
  const own = consumer()
  const direct = await projectStageLease({consumer:own, actors:[{name:'星野'}]})
  assert.equal(own.calls[0].options.actor, undefined, 'without a director a card figure wears its default')
  assert.equal(direct.characters[0].outfitKey, 'default')
})
