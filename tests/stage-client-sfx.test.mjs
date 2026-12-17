import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createFakeClock} from './helpers/stage-runtime-harness.mjs'
import {createStageSfxHarness} from './helpers/stage-sfx-harness.mjs'
const {createStageSfx} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/sfx.cjs')
const setup = options => createStageSfxHarness(createStageSfx, {clock: createFakeClock(), ...options})

test('token cancellation releases only its sound and concurrency remains capped at six', async () => {
  const h = setup()
  const first = h.player.play('/first', null, null, 'first')
  const second = h.player.play('/second', null, null, 'second')
  await h.flush()
  h.player.stopToken('first'); await first
  assert.equal(h.routes[0].released, 'stop')
  assert.equal(h.routes[1].released, null)
  const pending = Array.from({length: 7}, () => h.player.play('/next'))
  await h.flush()
  assert.equal(h.sources.filter(h.sounding).length, 6, 'six at once: two of the seven are dropped')
  assert.equal(h.sources.length, 7)
  h.player.dispose()
  await Promise.all([second, ...pending])
  assert.ok(h.routes.every(route => route.released))
})

// bug:ww-shuffle-sfx-lag-1216: a media element started 150-200 ms after the call on the host; a decoded buffer starts in
// the call itself, on the audio clock's current time.
test('a preloaded sound starts in the same call, at the audio clock\'s now; each file is fetched and decoded once', async () => {
  const h = setup({durations: {'/shuffle.ogg': 1.38}})
  assert.deepEqual(await h.player.preload(['/shuffle.ogg', '/shuffle.ogg', '', '/spread.ogg']), [true, true])
  assert.deepEqual(h.reads, ['/shuffle.ogg', '/spread.ogg'])
  h.advance(1234)
  void h.player.play('/shuffle.ogg', undefined, undefined, undefined, 1, {layer: 'sfx', loudness: {v: 1, lufs: -19.9, peak: -2}, trace: {reason: 'lease'}})
  assert.equal(h.sources.length, 1, 'started without waiting for anything')
  assert.equal(h.sources[0].startedAt, 1.234)
  assert.equal(h.sources[0].buffer.duration, 1.38)
  assert.deepEqual(h.routes[0].options, {loudness: {v: 1, lufs: -19.9, peak: -2}, gainDb: 0, volume: undefined,
    trace: {reason: 'lease', ref: undefined, label: undefined}, url: '/shuffle.ogg', identity: undefined, duration: 1.38})
  void h.player.play('/shuffle.ogg')
  assert.equal(h.sources.length, 2)
  assert.deepEqual(h.decodes, ['/shuffle.ogg', '/spread.ogg'], 'played again from the one decoded buffer')
})

test('a sound not decoded yet sounds once it is; a failed file is dropped and fetched again on its next play', async () => {
  const h = setup({failing: new Set(['/missing.ogg'])})
  const done = h.player.play('/late.ogg', 'identity-late', null, 't', 0.5, {layer: 'ui'})
  assert.equal(h.sources.length, 0)
  await h.flush()
  assert.equal(h.sources.length, 1)
  assert.equal(h.routes[0].layer, 'ui')
  assert.equal(h.routes[0].options.identity, 'identity-late')
  assert.equal(h.sources[0].to.gain.value, 0.5, 'the shot\'s own gain')
  h.advance(3000); await done
  assert.equal(h.routes[0].released, 'end', 'its natural end releases its mixer input')
  await h.player.play('/missing.ogg')
  await h.player.play('/missing.ogg')
  assert.deepEqual(h.reads.filter(url => url === '/missing.ogg').length, 2)
  assert.equal(h.sources.length, 1)
})

test('a sound decoded only after DSH Tavern went to the background is dropped; one in the background is not started', async () => {
  const h = setup()
  const done = h.player.play('/door.ogg')
  h.policy.audible = false
  await h.flush(); await done
  assert.equal(h.sources.length, 0)
  await h.player.play('/door.ogg')
  assert.equal(h.sources.length, 0)
})
