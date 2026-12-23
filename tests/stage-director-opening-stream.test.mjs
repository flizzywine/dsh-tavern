import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture, GREETINGS} from './helpers/stage-director-harness.mjs'
import {stageEnabledExtension} from './helpers/stage-enabled-settings.mjs'
import {cardExtension, PACK_ID} from './fixtures/asset-packs/pack.mjs'
import {directorPromptData} from './fixtures/asset-packs/prompt.mjs'
import {greetingKey} from '../tavern-plugin/lib/domain/card-opening-scenes.js'

const background = {kind:'backgrounds', packId:PACK_ID, assetId:'classroom'}
const primary = {greeting:greetingKey(GREETINGS[0]), background, timeOfDay:'day', music:null, cast:[]}
const card = () => stageEnabledExtension({...cardExtension(), openings:{scenes:{primary}}})
const reply = 'Synthetic fixture.\n\nSynthetic dusk.'
const longReply = Array.from({length:7}, (_, i) => `Synthetic paragraph ${i + 1}.`).join('\n\n')

async function setup(t, options, changeScene = false) {
  const results = []
  const f = await fixture(async request => {
    const tail = directorPromptData(request), first = tail.first ?? 1
    const beats = changeScene && !results.length ? [{at:first, ops:[{op:'scene.set', background, time:'dusk'}]}] : []
    const args = {sequence:1, through:first + tail.reply.length - 1, done:true, beats}
    results.push(JSON.parse(await request.onToolCall({name:'stage_update', arguments:args})))
  }, options)
  t.after(() => f.dispose())
  return {...f, results}
}

async function settle(f, turn) {
  await f.director.get(f.read(), turn)
  await f.director.drain()
  const result = await f.director.get(f.read(), turn, null, {readOnly:true})
  assert.equal(result.phase, 'done', result.error)
  assert.ok(f.results.length && f.results.every(r => r.ok && r.sealed), JSON.stringify(f.results))
  return result.record
}

async function stream(f, turn = 2) {
  const operation = f.beginReply(turn)
  const observer = await f.director.beginStream(f.read(), turn)
  observer.update(reply)
  f.commitReply(operation, turn, reply)
  return settle(f, turn)
}

test('the first streamed reply inherits the same static greeting scene as a completed reply', async t => {
  const plain = await setup(t, {greeting:true, extension:card()})
  plain.appendReply(2)
  const expected = await settle(plain, 2)
  assert.deepEqual(expected.baseline.scene.background, background)
  assert.equal(expected.baseline.scene.timeOfDay, 'day')

  const f = await setup(t, {greeting:true, extension:card()})
  const record = await stream(f)
  assert.deepEqual(record.baseline.scene, expected.baseline.scene)
  assert.deepEqual(record.end.scene, expected.end.scene)
  assert.equal(f.calls.length, 1)
  assert.equal(directorPromptData(f.calls[0]).carried.scene.time, 'day')
})

test('a greeting without a configured scene still admits the first stream', async t => {
  const f = await setup(t, {greeting:true})
  const record = await stream(f)
  assert.equal(record.baseline.scene?.background ?? null, null)
  assert.equal(f.calls.length, 1)
})

test('without a greeting or a directed predecessor the stream does not borrow the card opening', async t => {
  const f = await setup(t, {extension:card()})
  const record = await stream(f)
  assert.equal(record.baseline.scene?.background ?? null, null)
  assert.equal(f.calls.length, 1)
})

test('later windows and the next round carry the changed scene rather than restarting the greeting', async t => {
  const f = await setup(t, {greeting:true, extension:card()}, true)
  const operation = f.beginReply(2)
  const observer = await f.director.beginStream(f.read(), 2)
  observer.update(longReply)
  await f.director.drain()
  const prefix = await f.director.get(f.read(), 2, null, {readOnly:true})
  assert.equal(prefix.preview.entries[0].state.scene.timeOfDay, 'dusk')
  assert.equal(f.calls.length, 1)
  f.commitReply(operation, 2, longReply)
  const first = await settle(f, 2)
  assert.equal(first.baseline.scene.timeOfDay, 'day')
  assert.equal(first.end.scene.timeOfDay, 'dusk')
  const next = await stream(f, 3)
  assert.deepEqual(next.baseline.scene, first.end.scene)
  assert.equal(next.end.scene.timeOfDay, 'dusk')
  assert.deepEqual(f.calls.map(call => directorPromptData(call).carried.scene.time), ['day', 'dusk', 'dusk'])
})

test('reattaching to the same body operation supersedes the old greeting stream observer', async t => {
  const f = await setup(t, {greeting:true, extension:card()})
  const operation = f.beginReply(2)
  const old = await f.director.beginStream(f.read(), 2)
  const active = await f.director.beginStream(f.read(), 2)
  old.update(longReply)
  await f.director.drain()
  assert.equal(f.calls.length, 0)
  old.cancel()
  old.update(longReply)
  await f.director.drain()
  assert.equal(f.calls.length, 0)
  active.update(reply)
  f.commitReply(operation, 2, reply)
  const record = await settle(f, 2)
  assert.equal(record.baseline.scene.timeOfDay, 'day')
  assert.equal(f.calls.length, 1)
})

test('stream preparation errors reach the caller unchanged before any model call', async t => {
  const failure = new Error('synthetic preparation failure')
  const f = await setup(t, {greeting:true, mods:{observe() {}, async prepare() { throw failure }}})
  f.beginReply(2)
  await assert.rejects(f.director.beginStream(f.read(), 2), error => error === failure)
  assert.equal(f.calls.length, 0)
})
