// A skin's sound cue may carry its file's measured loudness (sfx.<cue>.loudness {lufs, peak?}): the importer takes it, the stage hands
// it with the cue (stageSkinSfx), and the interface sound player brings the file to the UI bus's level by it, as it does a card's
// measured sound - without it the file is taken as hot (-10 LUFS) and a quiet cue is pushed further down.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import vm from 'node:vm'
const require = createRequire(import.meta.url)
const contract = require('../tavern-plugin/packages/dsh-presentation-protocol/src/stage-skin.cjs')
const admitted = require('../tavern-plugin/packages/dsh-asset-library/lib/shared/stage-skin.cjs')
const {createStageSkinAdapter} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-adapter.cjs')
const {createStageSkinMotion} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-motion.cjs')
const {createStageSkinBacklog} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-backlog.cjs')

const base = JSON.parse(readFileSync(new URL('./fixtures/stage-skins/backlog-plates.json', import.meta.url), 'utf8'))
const skin = loudness => ({...structuredClone(base), sfx: {move: {file: 'sfx/move.ogg', gain: 0.8, ...(loudness ? {loudness} : {})}, confirm: 'sfx/confirm.ogg'}})

test('the protocol and the pack importer take a cue\'s measured loudness and refuse one out of range', () => {
  for (const validate of [contract.validateStageSkin, admitted.validateStageSkin]) {
    assert.deepEqual(validate(skin({lufs: -22.4, peak: -5.5})).sfx.move.loudness, {lufs: -22.4, peak: -5.5})
    assert.deepEqual(validate(skin({lufs: -25.7})).sfx.move.loudness, {lufs: -25.7})
    assert.throws(() => validate(skin({lufs: 3})), {code: 'INVALID_SKIN'})
    assert.throws(() => validate(skin({peak: -1})), {code: 'INVALID_SKIN'})
  }
})

test('the stage hands the loudness with the cue and the interface player levels the file by it', async () => {
  const adapter = createStageSkinAdapter({contract, motion: createStageSkinMotion(), backlog: createStageSkinBacklog()})
  const files = {'sfx/move.ogg': {url: '/s/move.ogg'}, 'sfx/confirm.ogg': {url: '/s/confirm.ogg'}}
  const cues = adapter.stageSkinSfx(skin({lufs: -22.4, peak: -5.5}), files, 'skin.json')
  assert.deepEqual(cues.move, {url: '/s/move.ogg', gain: 0.8, every: 1, pitch: 0, loudness: {v: 1, lufs: -22.4, peak: -5.5}})
  assert.equal(cues.confirm.loudness, undefined, 'an unmeasured cue keeps the player\'s default')

  const source = readFileSync(new URL('../tavern-plugin/src/client/ui-sfx.js', import.meta.url), 'utf8')
  const {createUiSfx} = vm.runInNewContext(source + ';({createUiSfx})', {setTimeout, performance, Math, Object, Promise, Map, Set})
  const routed = []
  const context = {createBufferSource: () => ({buffer: null, playbackRate: {value: 1}, connect() {}, disconnect() {}, start() {}})}
  const sfx = createUiSfx({foreground: {isAudible: () => true},
    mixer: {musicContext: () => context, bufferInput: (bus, options) => { routed.push(options.loudness); return {input: {}, release() {}} }},
    OfflineAudioContext: class { decodeAudioData() { return Promise.resolve({duration: 0.2}) } },
    fetch: () => Promise.resolve({ok: true, arrayBuffer: () => Promise.resolve({})}),
    prefs: () => ({master: 1, ui: 1, muted: {}}), now: (() => { let clock = 1000; return () => (clock += 500) })(), random: () => 0.5})
  sfx.useSkin(cues)
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(sfx.play('move'), true)
  assert.equal(sfx.play('confirm'), true)
  // (the player's default is an object of the vm's realm: compared by value)
  assert.deepEqual(JSON.parse(JSON.stringify(routed)), [{v: 1, lufs: -22.4, peak: -5.5}, {v: 1, lufs: -10, peak: 0}])
})
