import test from 'node:test'
import assert from 'node:assert/strict'
import {voiceFixture, tick} from './fixtures/native-voice-player.mjs'
import {createStageSpeech} from '../tavern-plugin/packages/dsh-tavern-stage/src/client/speech.cjs'
import {createStageBacklogVoice} from '../tavern-plugin/packages/dsh-tavern-stage/src/client/backlog-voice.cjs'
import {voiceLoudnessGain} from '../tavern-plugin/packages/dsh-tavern-tts/lib/loudness.js'

const quiet = voiceLoudnessGain(-41, -22), normal = voiceLoudnessGain(-15, -1)

function streamFixture(t, estimate) {
  const updates = [], measured = Promise.withResolvers(), blob = Promise.withResolvers()
  const f = voiceFixture({setVoiceLevel:(audio, level) => updates.push({audio, level}), audio:() => blob.promise})
  t.after(() => f.player.dispose())
  f.client.synthesize = async ({text}, {onStream}) => {
    onStream({url:'/live/' + text, loudness:estimate})
    return {key:text, ticket:text, loudness:await measured.promise}
  }
  return {...f, updates, async measure(level) { measured.resolve(level); await tick() },
    async complete() { blob.resolve({size:1000}); await tick() }}
}

for (const first of ['automatic', 'backlog']) {
  test(`${first} first play takes the measured peak-limited gain in place before replay audio arrives`, async t => {
    const f = streamFixture(t)
    const speech = createStageSpeech({player:f.player, available:() => true, open:() => f.descriptor,
      speechInput:line => ({text:line.text}), character:() => ({alias:'actor', voiceKey:'key'}), language:() => 'en'})
    const backlog = createStageBacklogVoice({player:f.player})
    t.after(() => { backlog.dispose(); speech.dispose() })
    const handle = speech.handle('session', {alias:'actor', text:'line'}, {}, 1)
    const play = {automatic:() => handle.click({automatic:true, handoff:true}), backlog:() => backlog.voice(handle).click()}
    await play[first]()
    const live = f.player.get().audio
    assert.equal(live.paused, false)
    assert.equal(f.reads.length, 0)
    await f.measure(quiet)
    assert.deepEqual(f.updates, [{audio:live, level:quiet}])
    assert.equal(quiet.truePeak + quiet.gainDb, quiet.peakCeiling)
    assert.equal(f.player.get().audio, live)
    await f.complete()
    assert.equal(live.paused, false)
    live.onended()
    await play[first === 'automatic' ? 'backlog' : 'automatic']()
    assert.equal(f.player.get().audio.loudness, quiet)
    assert.equal(f.updates.length, 1)
    assert.equal(f.reads.length, 1)
  })
}

test('a late measurement does not retune a stopped stream, a fading tail or the new speaker', async t => {
  for (const handoff of [false, true]) {
    const f = streamFixture(t)
    await f.play('first')
    if (handoff) await f.player.play({available:true, url:'/next', loudness:normal}, {...f.input('next'), handoff:true})
    else f.player.stopPlayback()
    await f.measure(quiet)
    await f.complete()
    assert.deepEqual(f.updates, [])
    if (handoff) assert.equal(f.player.get().audio.loudness, normal)
    else assert.equal(f.player.get(), null)
  }
})

test('prefetched speech uses the line level even when started during the replay download', async t => {
  for (const complete of [false, true]) {
    const f = streamFixture(t, quiet)
    await f.prefetch('line')
    await f.measure(normal)
    if (complete) await f.complete()
    assert.deepEqual(f.updates, [])
    await f.play('line')
    const audio = f.player.get().audio
    if (complete) {
      assert.equal(audio.loudness, normal)
      assert.deepEqual(f.updates, [])
    } else {
      assert.deepEqual(f.updates, [{audio, level:normal}])
      await f.complete()
    }
  }
})

test('unmeasured completion does not replace a known stream estimate with unity', async t => {
  for (const level of [undefined, voiceLoudnessGain(null, null)]) {
    const f = streamFixture(t, normal)
    await f.play('line')
    await f.measure(level)
    await f.complete()
    assert.deepEqual(f.updates, [])
    assert.equal(f.player.get().audio.loudness, normal)
  }
})
