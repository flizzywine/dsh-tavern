// 舞台借用的四个通用可选字段：look（滤镜）、sfx（一次性音效）、actors[].unfiltered（人物不受滤镜）、background.blur（背景虚化）。
// 这里是服务端的检查与投影，以及借用场景的归一；真实舞台上的效果在 stage-lease-extras-browser.test.mjs。
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {projectStageLease, leaseExtras} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'
import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'
const require = createRequire(import.meta.url)
const {leaseScene} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-scene.cjs')

const BOUND = '66666666-6666-4666-8666-666666666666', OTHER = '77777777-7777-4777-8777-777777777777'
const asset = (kind, id, extra = {}) => ({kind, id, enabled:true, ...extra})
const assets = {boundPackIds:[BOUND], snapshots:[
  {manifest:{id:BOUND, assets:[asset('looks', 'timestop', {layer:'mood'}), asset('looks', 'dusk', {layer:'time', timeOfDay:'dusk'}), asset('looks', 'off', {layer:'mood', enabled:false}),
    asset('sfx', 'chime'), asset('backgrounds', 'hall')]}},
  {manifest:{id:OTHER, assets:[asset('looks', 'timestop', {layer:'mood'}), asset('sfx', 'chime')]}}]}
const look = {packId:BOUND, assetId:'timestop'}, sfx = {packId:BOUND, assetId:'chime', key:'stop-1'}
const background = {background:{packId:BOUND, kind:'backgrounds', assetId:'hall'}, timeOfDay:null}

test('a lease without the new fields reads exactly as before', () => {
  assert.deepEqual(leaseExtras(assets, {scene:background}), {scene:background, blur:0, look:null, sfx:null, area:null})
  assert.deepEqual(leaseExtras(assets, {scene:undefined, look:null, sfx:null}), {scene:undefined, blur:0, look:null, sfx:null, area:null})
})

test('look: a mood look of the card\'s own packs, written like a background reference; null or absent is none', () => {
  assert.deepEqual(leaseExtras(assets, {look}).look, {packId:BOUND, kind:'looks', assetId:'timestop'})
  assert.deepEqual(leaseExtras(assets, {look:{...look, kind:'looks'}}).look, {packId:BOUND, kind:'looks', assetId:'timestop'}, 'the kind may be written when it is right')
  assert.equal(leaseExtras(assets, {look:null}).look, null)
})

test('look: a pack the card does not bind, a missing, disabled, wrong-kind or non-mood look, and stray fields are refused', () => {
  const refused = value => assert.throws(() => leaseExtras(assets, {look:value}), error => error instanceof Error, JSON.stringify(value))
  refused({packId:OTHER, assetId:'timestop'})              // a pack the card does not bind
  refused({packId:BOUND, assetId:'nothing'})               // no such look
  refused({packId:BOUND, assetId:'off'})                   // disabled
  refused({packId:BOUND, assetId:'chime'})                 // a sound effect, not a look
  refused({packId:BOUND, assetId:'dusk'})                  // a time-layer look: a lease only puts on the mood layer
  refused({packId:BOUND, assetId:'timestop', kind:'sfx'})  // the wrong kind written
  refused({packId:BOUND, assetId:'timestop', extra:1})
  refused({packId:'not-a-uuid', assetId:'timestop'})
  refused('timestop')
  assert.throws(() => leaseExtras(assets, {look:{packId:BOUND, assetId:'chime'}}), {code:'STAGE_BORROW_INVALID'}, 'the code a borrow\'s missing background has')
})

test('sfx: a sound effect of the card\'s own packs with a key; refused without a key or with another kind', () => {
  assert.deepEqual(leaseExtras(assets, {sfx}).sfx, {ref:{packId:BOUND, kind:'sfx', assetId:'chime'}, key:'stop-1'})
  for (const value of [{...sfx, key:''}, {...sfx, key:'  '}, {...sfx, key:7}, {...sfx, key:'k'.repeat(121)}, {packId:BOUND, assetId:'chime'}, {...sfx, packId:OTHER, assetId:'gone'},
    {...sfx, assetId:'timestop'}, {...sfx, kind:'looks'}, {...sfx, extra:true}]) assert.throws(() => leaseExtras(assets, {sfx:value}), JSON.stringify(value))
})

test('blur: 0..1 on the background selection, split off before the selection is checked', () => {
  const soft = leaseExtras(assets, {scene:{...background, blur:0.6}})
  assert.deepEqual(soft, {scene:background, blur:0.6, look:null, sfx:null, area:null})
  assert.equal(leaseExtras(assets, {scene:{...background, blur:0}}).blur, 0)
  for (const blur of [-0.1, 1.01, '0.5', null, NaN]) assert.throws(() => leaseExtras(assets, {scene:{...background, blur}}), /blur/, String(blur))
})

// presentation fake: scene() echoes the state it was given, audio() the tracks of the sfx ops
function consumer() {
  const calls = {scene:[], audio:[]}
  return {calls, allowedPackIds:[BOUND], presentation:{
    async figureRows() { return [] },
    async materialize(value) { return value },
    async scene(state) { calls.scene.push(state); return {background:state.scene?.background || null, mood:state.lighting?.mood ? {ref:state.lighting.mood, params:{}} : null} },
    async audio(state, ops, options) {
      calls.audio.push({state, ops, options})
      return {sfx:ops.filter(op => op.op === 'sfx').map(op => ({ref:op.value, identity:'id-' + op.value.assetId, name:'叮', gainDb:0, url:{resource:true, kind:'media'}}))}
    }}}
}

test('the projection puts the look on as the scene\'s mood layer, rings the sound as a track, and carries the blur', async () => {
  const own = consumer(), extras = leaseExtras(assets, {scene:{...background, blur:0.5}, look, sfx})
  const result = await projectStageLease({consumer:own, scene:extras.scene, blur:extras.blur, look:extras.look, sfx:extras.sfx})
  assert.deepEqual(own.calls.scene[0].lighting, {mood:{packId:BOUND, kind:'looks', assetId:'timestop'}})
  assert.equal(own.calls.scene[0].scene.background.assetId, 'hall')
  assert.equal(result.scene.blur, 0.5)
  assert.equal(result.scene.mood.ref.assetId, 'timestop')
  assert.equal(result.sfx.key, 'stop-1')
  assert.deepEqual(result.sfx.ref, {packId:BOUND, kind:'sfx', assetId:'chime'})
  assert.deepEqual(own.calls.audio[0].ops, [{op:'sfx', value:{packId:BOUND, kind:'sfx', assetId:'chime'}}])
  assert.equal(own.calls.audio[0].options.descriptors, true)
})

test('a lease without the fields asks for no look, no sound and carries no blur', async () => {
  const own = consumer()
  const result = await projectStageLease({consumer:own, scene:background})
  assert.equal(Object.hasOwn(own.calls.scene[0], 'lighting'), false)
  assert.equal(own.calls.audio.length, 0)
  assert.equal(result.sfx, null)
  assert.equal(Object.hasOwn(result.scene, 'blur'), false)
})

test('getStageLeasePresentation checks the fields where they enter and projects them', async () => {
  const own = consumer()
  own.presentation.available = () => true
  const handlers = createStageHandlers({ctx:{}, readRoundView:async () => ({cardPath:'card', messages:[]}), figureRuntimes:{available:async () => true},
    assetRuntime:{revision:1, hasBindings:async () => true, consumer:async () => own, snapshot:async () => assets, leaseLibraryRowsNow:async () => []}})
  const lease = args => handlers.getStageLeasePresentation({sessionId:'s', actors:[], scene:background, ...args}, 'getStageLeasePresentation', false, {origin:'http://localhost'})
  const ready = await lease({scene:{...background, blur:0.25}, look, sfx})
  assert.equal(ready.status, 'ready')
  assert.equal(ready.value.scene.blur, 0.25)
  assert.equal(ready.value.sfx.key, 'stop-1')
  assert.equal(own.calls.scene.at(-1).lighting.mood.assetId, 'timestop')
  await assert.rejects(lease({look:{packId:BOUND, assetId:'nothing'}}), {code:'STAGE_BORROW_INVALID'})
  await assert.rejects(lease({sfx:{...sfx, packId:OTHER}}), {code:'STAGE_BORROW_INVALID'})
  await assert.rejects(lease({scene:{...background, blur:2}}), /blur/)
})

test('an actor marked unfiltered is carried through the scene; others carry no flag', () => {
  const rows = [{actorKey:'a-1', name:'焰', aliases:[], alias:'a-1', ref:{packId:'p', figureId:'f1'}, enabled:true}, {actorKey:'a-2', name:'圆', aliases:[], alias:'a-2', ref:{packId:'p', figureId:'f2'}, enabled:true}]
  const scene = leaseScene({actors:[{name:'焰', unfiltered:true}, {name:'圆'}, {name:'圆', unfiltered:true}], lines:[]}, {rows, normalizeEmotion:() => undefined, effects:require('../tavern-plugin/src/client/stage-effects.cjs')})
  assert.deepEqual(scene.actors.map(actor => [actor.alias, actor.unfiltered === true]), [['a-1', true], ['a-2', false]])
  assert.equal(Object.hasOwn(scene.actors[1], 'unfiltered'), false)
})

test('actorsArea: a stretch of the stage width, optional top and scale for a narrow stage; anything else is refused', () => {
  assert.equal(leaseExtras(assets, {}).area, null)
  assert.deepEqual(leaseExtras(assets, {actorsArea:{from:0, to:0.5}}).area, {from:0, to:0.5})
  assert.deepEqual(leaseExtras(assets, {actorsArea:{from:0.1, to:1, top:0.5, scale:1.6}}).area, {from:0.1, to:1, top:0.5, scale:1.6})
  assert.deepEqual(leaseExtras(assets, {actorsArea:{from:0.5, to:1, wideScale:0.5}}).area, {from:0.5, to:1, wideScale:0.5})
  assert.deepEqual(leaseExtras(assets, {actorsArea:{narrow:'hidden', wideScale:0.3}}).area, {narrow:'hidden', wideScale:0.3}, 'no stretch is needed for the two switches')
  for (const value of [{from:0.5, to:0.5}, {from:0.5, to:0.55}, {from:-0.1, to:0.5}, {from:0, to:1.2}, {from:0}, {to:1}, {from:0, to:1, top:0.95}, {from:0, to:1, scale:0.5}, {from:0, to:1, scale:4},
    {from:'0', to:1}, {from:0, to:1, extra:1}, [0, 1], {wideScale:0.2}, {wideScale:1.1}, {wideScale:'0.5'}, {narrow:true}, {narrow:'shown'}, {narrow:'hidden', from:0.2}]) assert.throws(() => leaseExtras(assets, {actorsArea:value}), {code:'STAGE_BORROW_INVALID'}, JSON.stringify(value))
})

test('the projection hands the checked area back, and none without one', async () => {
  const area = {from:0, to:0.5, top:0.5, scale:1.5}
  assert.deepEqual((await projectStageLease({consumer:consumer(), area})).area, area)
  assert.equal(Object.hasOwn(await projectStageLease({consumer:consumer()}), 'area'), false)
})