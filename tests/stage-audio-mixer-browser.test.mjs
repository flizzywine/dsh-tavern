// phone power: the stage mixer's AudioContext sleeps when nothing sounds and wakes before a source starts.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'

// A short silent WAV served as a blob, so an element can really play.
const wav = seconds => {
  const rate = 8000, samples = Math.round(rate * seconds), data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF', 0); data.writeUInt32LE(36 + samples * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(samples * 2, 40)
  return [...data]
}

test('adding a generated track does not restart BGM; a later accepted cue can play it', async t => {
  const browser = await chromium.launch({headless:true, args:['--autoplay-policy=no-user-gesture-required', '--mute-audio']})
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<!doctype html><title>BGM playback</title>')
  const scripts = await Promise.all([
    'src/client/stage-audio-math.js', 'src/client/stage-audio.js',
    'packages/dsh-tavern-stage/src/client/music.cjs', 'packages/dsh-tavern-stage/src/client/bgm.cjs',
  ].map(file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')))
  await page.addScriptTag({content:scripts.join('\n') + '\nObject.assign(window, {forkStageAudio,createStageMusic,createBgmPlayer});'})
  await page.evaluate(bytes => {
    window.starts = 0
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) { window.starts++; return start.apply(this, args) }
    forkStageAudio.install(window)
    const make = id => ({ref:{packId:'pack',kind:'music',assetId:id}, name:id, identity:id,
      url:URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type:'audio/wav'}))})
    const original = make('original'), generated = make('generated')
    let trackList = [original], changed
    const state = {settings:{config:{stage:{enabled:true}}},cursor:{},source:{},accepted:{music:original}}
    const clock = {setTimeout:window.setTimeout.bind(window), clearTimeout:window.clearTimeout.bind(window)}
    const music = window.stageMusic = createStageMusic({audio:forkStageAudio, fetch, AbortController,
      foreground:{isAudible:() => true, subscribeAudio:() => () => {}, now:() => performance.now(), ...clock}})
    const bgm = window.stageBgm = createBgmPlayer({music, authority:() => 'game', owner:() => null, read:async () => ({tracks:trackList}),
      session:() => ({select:select => ({getSnapshot:() => select(state), subscribe:fn => {changed = fn}, dispose(){}})}),
    })
    window.installTrack = () => {trackList = [...trackList, generated]; bgm.invalidate()}
    window.acceptLaterCue = () => {state.accepted = {music:generated}; changed()}
    bgm.activate('game')
  }, wav(5))
  await page.waitForFunction(() => window.stageMusic.get().error || window.starts === 1 && window.stageMusic.get().position > 0.1, undefined, {timeout:6000}).catch(async error => {
    throw new Error(JSON.stringify({ errors, state:await page.evaluate(() => ({starts:window.starts, music:window.stageMusic.get(), bgm:window.stageBgm.get(), context:window.forkStageAudio.musicContext()?.state})) }), {cause:error})
  })
  assert.equal(await page.evaluate(() => window.stageMusic.get().error), null)
  await page.evaluate(() => window.installTrack())
  await page.waitForFunction(() => window.stageBgm.get().tracks.length === 2)
  assert.deepEqual(await page.evaluate(() => ({track:window.stageMusic.get().identity, starts:window.starts})), {track:'original',starts:1})
  await page.evaluate(() => window.acceptLaterCue())
  await page.waitForFunction(() => window.stageMusic.get().identity === 'generated' && window.starts === 2, undefined, {timeout:6000})
  assert.deepEqual(errors, [])
})

test('touch unlock leaves the idle mixer in auto and sound wakes it in playback mode', async t => {
  const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']})
  t.after(() => browser.close())
  const page = await browser.newPage({hasTouch: true})
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.setContent('<!doctype html><button>Tap</button>')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } })
    const Base = window.AudioContext
    window.resumeCalls = 0
    window.AudioContext = class extends Base {
      constructor(...args) { super(...args); window.testContext = this }
      resume() { window.resumeCalls++; return super.resume() }
    }
  })
  const scripts = await Promise.all(['stage-audio-math.js', 'stage-audio.js'].map(file => readFile(new URL('../tavern-plugin/src/client/' + file, import.meta.url), 'utf8')))
  await page.addScriptTag({content: scripts.join('\n') + '\nwindow.testMixer = forkStageAudio; forkStageAudio.install(window);'})
  const state = () => page.evaluate(() => window.testContext.state)
  const settled = value => page.waitForFunction(value => window.testContext.state === value, value, {timeout: 6000})
  const sessionType = () => page.evaluate(() => navigator.audioSession.type)
  const tap = () => page.getByRole('button').tap()

  await tap()
  await settled('running')
  assert.equal(await sessionType(), 'auto', 'the initial unlock does not claim playback')
  await settled('suspended')
  const resumes = await page.evaluate(() => window.resumeCalls)
  await tap()
  await tap()
  assert.equal(await page.evaluate(() => window.resumeCalls), resumes, 'ordinary touches leave the unlocked idle mixer asleep')
  assert.equal(await sessionType(), 'auto')

  // A buffer source holds the context awake for as long as it is on the mixer.
  await page.evaluate(() => { window.testInput = window.testMixer.bufferInput('ui', {}) })
  await settled('running')
  assert.equal(await sessionType(), 'playback')
  await page.waitForTimeout(3600)
  assert.equal(await state(), 'running', 'an active source keeps it running')
  await page.evaluate(() => window.testInput.release())
  assert.equal(await sessionType(), 'auto')
  await settled('suspended')

  // A bound element's play waits for the wake-up, so it never starts into a sleeping context.
  const startedIn = await page.evaluate(async bytes => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type: 'audio/wav'}))
    const node = new Audio(url)
    window.testMixer.bind(node, 'voice', url)
    const playing = new Promise(resolve => node.addEventListener('playing', () => resolve([window.testContext.state, navigator.audioSession.type]), {once: true}))
    await node.play()
    window.testNode = node
    return playing
  }, wav(0.5))
  assert.deepEqual(startedIn, ['running', 'playback'])
  await page.waitForFunction(() => window.testNode.ended, null, {timeout: 5000})
  assert.equal(await sessionType(), 'auto')
  await settled('suspended')

  // A phone call holds it from dialling to hang-up, even between its own sounds.
  await page.evaluate(() => { window.testMixer.call(true); window.testMixer.wake() })
  await settled('running')
  assert.equal(await sessionType(), 'playback')
  await page.waitForTimeout(3600)
  assert.equal(await state(), 'running')
  await page.evaluate(() => window.testMixer.call(false))
  assert.equal(await sessionType(), 'auto')
  await settled('suspended')
  assert.deepEqual(errors, [])
})

// iOS Safari may not resume a suspended context without a tap; AUTO and a reply streaming with voice start lines from a timer,
// so while either holds the mixer (keepAwake) it never sleeps, even in the silence between lines.
test('mixer AudioContext stays running while a keepAwake owner holds it, and sleeps after a quiet once released', async t => {
  const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']})
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.setContent('<!doctype html><title>mixer</title>')
  await page.evaluate(() => { const Base = window.AudioContext; window.AudioContext = class extends Base { constructor(...args) { super(...args); window.testContext = this } } })
  const scripts = await Promise.all(['stage-audio-math.js', 'stage-audio.js'].map(file => readFile(new URL('../tavern-plugin/src/client/' + file, import.meta.url), 'utf8')))
  await page.addScriptTag({content: scripts.join('\n') + '\nwindow.testMixer = forkStageAudio;'})
  const state = () => page.evaluate(() => window.testContext.state)
  const settled = value => page.waitForFunction(value => window.testContext.state === value, value, {timeout: 6000})

  await page.evaluate(() => window.testMixer.wake())
  await settled('running')
  await settled('suspended')
  // AUTO turns on: the context wakes and stays up through a silence longer than the idle quiet.
  await page.evaluate(() => { window.auto = {}; window.testMixer.keepAwake(window.auto, true) })
  await settled('running')
  await page.waitForTimeout(4000)
  assert.equal(await state(), 'running', 'held awake with nothing sounding')
  // A second holder (a streaming reply) outlasts the first.
  await page.evaluate(() => { window.stream = {}; window.testMixer.keepAwake(window.stream, true); window.testMixer.keepAwake(window.auto, false) })
  await page.waitForTimeout(3600)
  assert.equal(await state(), 'running', 'one holder left')
  await page.evaluate(() => window.testMixer.keepAwake(window.stream, false))
  await settled('suspended')
  assert.deepEqual(errors, [])
})

// A full-screen entrance video with its own soundtrack (stage video.cjs `exclusive`) is the only source heard: every other
// source holds at 0 under the user's levels, a source starting meanwhile starts silent, and they glide back afterwards.
test('an exclusive element silences every other source until it is released', async t => {
  const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']})
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.setContent('<!doctype html><title>mixer</title>')
  const scripts = await Promise.all(['stage-audio-math.js', 'stage-audio.js'].map(file => readFile(new URL('../tavern-plugin/src/client/' + file, import.meta.url), 'utf8')))
  await page.addScriptTag({content: scripts.join('\n') + '\nwindow.testMixer = forkStageAudio;'})
  const gains = () => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)).then(() => Object.fromEntries(Object.entries(window.others).map(([layer, input]) => [layer, input.input.gain.value]))))
  await page.evaluate(bytes => {
    window.others = {}
    for (const layer of ['music', 'ambience', 'voice', 'sfx']) window.others[layer] = window.testMixer.bufferInput(layer, {volume: 1})
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type: 'audio/wav'}))
    window.own = new Audio(url)
    window.testMixer.bind(window.own, 'sfx', url)
  }, wav(0.5))
  const base = await gains(), levels = await page.evaluate(() => window.testMixer.get())
  for (const value of Object.values(base)) assert.ok(value > 0.05)
  await page.evaluate(() => window.testMixer.exclusive(window.own, true))
  assert.equal(await page.evaluate(() => window.testMixer.diagnostics().exclusive), 'sfx')
  for (const [layer, value] of Object.entries(await gains())) assert.ok(value < 0.01, layer + ' ' + value)
  assert.equal(await page.evaluate(() => window.testMixer.bufferInput('voice', {volume: 1}).input.gain.value), 0, 'a source starting meanwhile starts silent')
  assert.deepEqual(await page.evaluate(() => window.testMixer.get()), levels, "the user's levels are untouched")
  await page.evaluate(() => window.testMixer.release(window.own))
  assert.equal(await page.evaluate(() => window.testMixer.diagnostics().exclusive), null, 'releasing the element ends its exclusivity')
  await page.waitForTimeout(1500)
  for (const [layer, value] of Object.entries(await gains())) assert.ok(value > base[layer] * 0.6, layer + ' ' + value)
  assert.deepEqual(errors, [])
})

test('refocus leaves an idle mixer asleep and restores only audio that was playing', async t => {
  const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']})
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<!doctype html><title>mixer focus</title>')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } })
    const Base = window.AudioContext
    window.resumeCalls = 0
    window.AudioContext = class extends Base {
      constructor(...args) { super(...args); window.testContext = this }
      resume() { window.resumeCalls++; return super.resume() }
    }
    window.testFocused = true
    document.hasFocus = () => window.testFocused
  })
  const client = await Promise.all(['foreground.js', 'stage-audio-math.js', 'stage-audio.js'].map(file => readFile(new URL('../tavern-plugin/src/client/' + file, import.meta.url), 'utf8')))
  const music = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/music.cjs', import.meta.url), 'utf8')
  await page.addScriptTag({content: [...client, music, 'window.testMixer = forkStageAudio; window.testMusic = createStageMusic({ audio: forkStageAudio, foreground: forkForeground, fetch, AbortController });'].join('\n')})
  const focus = async on => {
    await page.evaluate(on => {
      window.testFocused = on
      window.dispatchEvent(new Event(on ? 'focus' : 'blur'))
    }, on)
    await page.waitForFunction(on => window.forkForeground.isAudible() === on, on)
  }
  const sessionType = () => page.evaluate(() => navigator.audioSession.type)
  await page.evaluate(async () => {
    window.testMixer.wake()
    await window.testContext.resume()
    await window.testContext.suspend()
  })
  const resumes = await page.evaluate(() => window.resumeCalls)
  await focus(false)
  await focus(true)
  assert.equal(await page.evaluate(() => window.resumeCalls), resumes)

  await page.evaluate(async bytes => {
    window.testUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type: 'audio/wav'}))
    await window.testMusic.play(window.testUrl, true)
  }, wav(2))
  assert.equal(await sessionType(), 'playback')
  await page.evaluate(() => window.testMusic.pause())
  assert.equal(await sessionType(), 'auto')
  await focus(false)
  await focus(true)
  assert.equal(await sessionType(), 'auto', 'user-paused music stays paused on refocus')
  await page.evaluate(() => window.testMusic.resume())
  assert.equal(await sessionType(), 'playback')
  await focus(false)
  assert.equal(await sessionType(), 'auto')
  await focus(true)
  assert.equal(await sessionType(), 'playback', 'music suspended by blur continues on refocus')
  await page.evaluate(() => window.testMusic.dispose())

  await focus(false)
  await page.evaluate(async () => {
    const node = new Audio(window.testUrl)
    window.testMixer.bind(node, 'voice', window.testUrl)
    window.testVoice = node
    await node.play()
  })
  await focus(true)
  await page.waitForFunction(() => window.testContext.state === 'running' && window.testVoice.currentTime > 0)
  assert.equal(await sessionType(), 'playback', 'voice queued while unfocused wakes the mixer')
})
