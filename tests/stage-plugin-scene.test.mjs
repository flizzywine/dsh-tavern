// 插件换场景 (stage-plugin-scene.js): a card plugin's change of background, music and cast is stage state of the latest
// round, folded by the director's own checks into its record, and the next round's director continues from it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture, answer} from './helpers/stage-director-harness.mjs'
import {validateAssetPackRecord, assetPackStateAt} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-asset-pack-director.js'
import {readPluginScene} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-plugin-scene.js'

// A background and a track the round's text never names: only the plugin's request can offer them. (Media of their own:
// entries with the same media are one entry to the library.)
const travelPack = pack => {
  const classroom = pack.manifest.assets.find(asset => asset.kind === 'backgrounds' && asset.id === 'classroom')
  const music = pack.manifest.assets.find(asset => asset.kind === 'music' && asset.id === 'classroom')
  const image = 'a'.repeat(64), audio = 'b'.repeat(64)
  pack.manifest.blobs[image] = {...pack.manifest.blobs[classroom.variants.entries[0].content.media]}
  pack.manifest.blobs[audio] = {...pack.manifest.blobs[music.media]}
  pack.manifest.assets.push({...structuredClone(classroom), id:'forest', name:'Forest', recall:{mode:'keyword', keywords:['woods']},
    variants:{default:'day', entries:[{id:'day', name:'Day', content:{media:image}}]}},
    {...structuredClone(music), id:'travel', name:'Travel', media:audio, recall:{mode:'keyword', keywords:['journey']}})
}
async function directed(t) {
  let reply = answer
  const f = await fixture(async request => { await request.onToolCall({name:'stage_update', arguments:reply}) }, {configurePack:travelPack})
  t.after(() => f.dispose())
  await f.director.get(f.read())
  await f.director.drain()
  return {f, answer:value => { reply = value }}
}
const sceneOf = state => ({background:state.scene?.background.assetId ?? null, time:state.scene?.timeOfDay ?? null, music:state.music?.assetId ?? null, cast:state.cast})

test('a plugin moves the latest round to another background, track and cast; the record stays valid and the next round continues from it', async t => {
  const {f} = await directed(t)
  const before = f.read().messages.at(-1).stageDirectionAssetPacks
  assert.equal(sceneOf(before.end).background, 'classroom')
  const actor = Object.keys(before.end.actors)[0] || null
  const result = await f.director.placePluginScene(f.read(), {background:'forest', time:'night', music:'travel', cast:['Synthetic figure']})
  assert.deepEqual(result, {applied:true, changed:true})
  const record = f.read().messages.at(-1).stageDirectionAssetPacks
  assert.notEqual(record.digest, before.digest)
  validateAssetPackRecord(record)
  const end = sceneOf(record.end)
  assert.deepEqual([end.background, end.time, end.music, end.cast.length], ['forest', 'night', 'travel', 1])
  if (actor) assert.deepEqual(end.cast, [actor])
  assert.deepEqual(record.entries.slice(0, before.entries.length), before.entries, 'the director\'s own entries are kept as they were')
  assert.equal(sceneOf(assetPackStateAt(record, 1)).background, 'classroom', 'earlier pages show what the director staged')
  const read = await f.director.get(f.read(), 1, null, {readOnly:true})
  assert.equal(read.phase, 'done')
  assert.equal(read.token.digest, record.digest)
  // the next round starts where the plugin left the stage
  f.appendReply(2)
  await f.director.get(f.read(), 2)
  await f.director.drain()
  const next = f.read().messages.at(-1).stageDirectionAssetPacks
  assert.equal(next.binding.target.predecessorDigest, record.digest)
  assert.deepEqual([sceneOf(next.baseline).music, sceneOf(next.baseline).cast.length], ['travel', 1])
})

test('a plugin scene names the card\'s own entries and people; a busy or undirected round waits', async t => {
  const {f} = await directed(t)
  await assert.rejects(f.director.placePluginScene(f.read(), {background:'nowhere'}), /本卡的素材包里没有背景「nowhere」/)
  await assert.rejects(f.director.placePluginScene(f.read(), {music:'silence'}), /本卡的素材包里没有音乐「silence」/)
  await assert.rejects(f.director.placePluginScene(f.read(), {cast:['Nobody']}), /本卡的素材包里没有人物「Nobody」/)
  const operation = f.beginReply(2)
  await assert.rejects(f.director.placePluginScene(f.read(), {background:'forest'}), /这一轮还在生成，等读完再换/)
  f.commitReply(operation, 2, 'Synthetic fixture.\n\nSynthetic dusk.')
  await assert.rejects(f.director.placePluginScene(f.read(), {background:'forest'}), /这一轮的舞台还没排好|这一轮还在生成/)
  // music: null stops the track; the same request twice changes nothing the second time
  await f.director.get(f.read(), 2); await f.director.drain()
  assert.deepEqual(await f.director.placePluginScene(f.read(), {music:null}), {applied:true, changed:true})
  assert.equal(f.read().messages.at(-1).stageDirectionAssetPacks.end.music, null)
  assert.deepEqual(await f.director.placePluginScene(f.read(), {music:null}), {applied:true, changed:false})
  // a complete cast: the named people stand, [] leaves the stage empty
  await f.director.placePluginScene(f.read(), {cast:['Synthetic figure']})
  assert.equal(f.read().messages.at(-1).stageDirectionAssetPacks.end.cast.length, 1)
  await f.director.placePluginScene(f.read(), {cast:[]})
  assert.deepEqual(f.read().messages.at(-1).stageDirectionAssetPacks.end.cast, [])
})

test('the request is checked where it enters', () => {
  for (const [input, message] of [
    [null, /setScene 需要/], [{}, /至少要给/], [{place:'x'}, /不认识 place/], [{time:'night'}, /time 要和 background 一起给/],
    [{background:'a', time:'noon'}, /time 只能是/], [{cast:['a', 'a']}, /重复/], [{cast:['a', 'b', 'c', 'd', 'e']}, /最多 4 个/]
  ]) assert.throws(() => readPluginScene(input), message)
  assert.deepEqual(readPluginScene({background:' forest ', music:null, cast:['可莉']}), {background:'forest', music:null, cast:['可莉']})
})
