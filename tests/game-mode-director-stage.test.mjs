// A game node (plugin-game-mode.js, a game declaring director: true) is directed by the story's own stage director: the node's new
// lines are the round's prose, the record is the same format with the same checks, and the next node continues from it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture, answer} from './helpers/stage-director-harness.mjs'
import {validateAssetPackRecord} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-asset-pack-director.js'
import {gameNodeProse, gameNodeStage} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-director.js'
import {leaseDirector} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'

const lines = [{text:'走廊尽头的门开着（synthetic）。'}, {speaker:'水原焰', emotion:'calm', text:'走吧。\n别回头。'}]

test('a node\'s lines are the round\'s prose in the stage\'s bubble format', () => {
  assert.equal(gameNodeProse(lines), '走廊尽头的门开着（synthetic）。\n\n@bubble:水原焰|水原焰|calm|[走吧。 别回头。]')
  assert.equal(gameNodeProse([{speaker:'a|b', text:'x'}]), '@bubble:a b|a b||[x]')
})

test('a game node is directed by the same director; its record continues the last one and passes the record checks', async t => {
  let reply = answer
  const f = await fixture(async request => { await request.onToolCall({name:'stage_update', arguments:reply}) })
  t.after(() => f.dispose())
  const signal = new AbortController().signal
  const first = await f.director.directGameNode(f.read(), {key:'card:game', frameId:'f1', lines, previous:null, signal})
  assert.ok(first)
  validateAssetPackRecord(first)
  assert.equal(f.calls.length, 1)
  assert.match(JSON.stringify(f.calls[0].messages), /走廊尽头的门开着/)
  assert.deepEqual(first.binding.target.game, {key:'card:game', frameId:'f1'})
  assert.equal(first.end.scene.background.assetId, 'classroom')
  assert.equal(first.end.scene.timeOfDay, 'dusk')
  // the chat's own rounds are untouched: the game keeps the record
  assert.equal(f.read().messages.some(message => message.stageDirectionAssetPacks), false)
  reply = {...answer, beats:[{at:1, ops:[{op:'scene.set', background:answer.beats[0].ops[0].background, time:'night'}]}]}
  const second = await f.director.directGameNode(f.read(), {key:'card:game', frameId:'f2', lines, previous:first, signal})
  validateAssetPackRecord(second)
  assert.equal(second.binding.target.predecessorDigest, first.digest)
  assert.equal(second.baseline.scene.timeOfDay, 'dusk')
  assert.equal(second.end.scene.timeOfDay, 'night')
  assert.deepEqual(gameNodeStage(second), {digest:second.digest, music:null, weather:'none', screen:null})
  const reading = leaseDirector(second, true)
  assert.equal(reading.scene.background.assetId, 'classroom')
  assert.deepEqual(reading.cast, second.end.cast)
  assert.equal(leaseDirector(second, false).cast, null)
})

test('a stopped or failing director gives no record and the game goes on', async t => {
  const f = await fixture(async () => { throw new Error('模型失败') })
  t.after(() => f.dispose())
  const stopped = new AbortController()
  stopped.abort()
  assert.equal(await f.director.directGameNode(f.read(), {key:'card:game', frameId:'f1', lines, previous:null, signal:stopped.signal}), null)
  assert.equal(f.calls.length, 0)
  assert.equal(await f.director.directGameNode(f.read(), {key:'card:game', frameId:'f1', lines, previous:null, signal:new AbortController().signal}), null)
  assert.equal(f.calls.length, 1)
})
