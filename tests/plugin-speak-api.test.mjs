// tavernUi apiVersion 13: speak({ voice, throwOnError }) — figure/browser voice override without stage + opt-in structured errors.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createRequire } from 'node:module'
import vm from './fixtures/client-vm.mjs'

const require = createRequire(import.meta.url)
const { createPackVoicePlayer } = require('../tavern-plugin/src/client/pack-playback.cjs')

const extSource = await readFile(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')
const extStart = extSource.indexOf('function createTavernUiExtensions()')
const extFactory = extSource.slice(extStart, extSource.indexOf('const tavernUiExtensions = createTavernUiExtensions()', extStart))
const speechSource = await readFile(new URL('../tavern-plugin/src/client/features/speech.js', import.meta.url), 'utf8')

function createFakeAudio(behavior = {}) {
  const audio = {
    src: '',
    preload: 'auto',
    paused: true,
    volume: 1,
    playbackRate: 1,
    preservesPitch: true,
    currentTime: 0,
    onplay: null,
    onpause: null,
    onended: null,
    load() {},
    pause() { this.paused = true; this.onpause?.() },
    play() {
      if (behavior.playError) return Promise.reject(behavior.playError)
      this.paused = false
      this.onplay?.()
      if (behavior.autoEnd !== false) {
        setTimeout(() => {
          if (!this.paused) {
            this.paused = true
            this.onended?.()
          }
        }, 0)
      }
      return Promise.resolve()
    }
  }
  return audio
}

function loadSpeakEnv({ rpcHandler, audioBehavior = {}, ttsAvailable = true } = {}) {
  const rpcCalls = [], reportedErrors = [], audios = []
  const ttsClient = { apiVersion: 1, available: () => ttsAvailable, subscribe: () => () => {} }
  const voicePlayer = createPackVoicePlayer({
    getClient: () => ttsClient,
    createAudio: url => {
      const audio = createFakeAudio(typeof audioBehavior === 'function' ? audioBehavior(url) : audioBehavior)
      audio.src = url
      audios.push(audio)
      return audio
    },
    createSpeech: line => {
      const audio = createFakeAudio(typeof audioBehavior === 'function' ? audioBehavior(line) : audioBehavior)
      audio.browserSpeech = true
      audios.push(audio)
      return audio
    }
  })
  voicePlayer.setEnabled(ttsAvailable)

  const context = {
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    tavernPluginBoundary: () => 'Boundary',
    tavernPluginAllowed: () => true,
    tavernErrorHub: { report: (source, error) => reportedErrors.push({ source, error }) },
    forkStageAudio: { diagnostics: () => ({ speaking: false, prefs: { voice: 1, master: 1 }, tracks: [], ducking: {} }) },
    voicePlayer,
    ttsClientAvailable: () => ttsAvailable,
    rpc: async (method, args, sessionId) => {
      rpcCalls.push({ method, args, sessionId })
      return rpcHandler(method, args, sessionId)
    }
  }
  const tavernSpeech = vm.runInNewContext(speechSource + '; tavernSpeech', context)
  context.tavernSpeech = tavernSpeech
  const ui = vm.runInNewContext(extFactory + '; createTavernUiExtensions()', context)
  const instance = { ctx: { fiber: { name: 'dsh-bubble-lite' }, effect(fn) { return fn() } } }
  Object.setPrototypeOf(instance, ui.service)
  return { tavernUi: instance, tavernSpeech, voicePlayer, rpcCalls, reportedErrors, audios }
}

test('apiVersion 13：speak 支持 voice.figure 与 voice.browser（兼容 readingVoices 返回值），校验非法 voice', async () => {
  const env = loadSpeakEnv({
    rpcHandler: async (_method, args) => args.voice?.browser !== undefined
      ? { browser: true, voice: args.voice.browser, text: args.text }
      : { url: '/api/audio/1', mediaType: 'audio/wav' }
  })
  assert.equal(env.tavernUi.apiVersion, 13)

  // Figure voice (including extra `name` field as returned by readingVoices()).
  const ok1 = await env.tavernUi.speak({
    gameId: 'g1',
    text: '你好。',
    emotion: 'happy',
    voice: { figure: { packId: 'pack-1', figureId: 'fig-1' }, name: '林月' }
  })
  assert.equal(ok1, true)
  assert.deepEqual(JSON.parse(JSON.stringify(env.rpcCalls[0])), {
    method: 'speechForLine',
    sessionId: 'g1',
    args: { speaker: '', text: '你好。', emotion: 'happy', narration: false, voice: { figure: { packId: 'pack-1', figureId: 'fig-1' } } }
  })

  // Browser voice.
  const ok2 = await env.tavernUi.speak({ gameId: 'g1', text: '系统语音。', voice: { browser: 'Yunxi', name: 'Yunxi' } })
  assert.equal(ok2, true)
  assert.deepEqual(JSON.parse(JSON.stringify(env.rpcCalls[1].args.voice)), { browser: 'Yunxi' })

  // Omitted / null voice keeps exact legacy RPC args (no `voice` property).
  const ok3 = await env.tavernUi.speak({ gameId: 'g1', speaker: '小圆', text: '旧调用。' })
  assert.equal(ok3, true)
  assert.equal(Object.hasOwn(env.rpcCalls[2].args, 'voice'), false)

  // Invalid voice shapes reject with TypeError (cross-realm check via error name).
  await assert.rejects(() => env.tavernUi.speak({ gameId: 'g1', text: 'hi', voice: 'bad' }), err => err && err.name === 'TypeError')
  await assert.rejects(() => env.tavernUi.speak({ gameId: 'g1', text: 'hi', voice: {} }), err => err && err.name === 'TypeError')
  await assert.rejects(() => env.tavernUi.speak({ gameId: 'g1', text: 'hi', voice: { figure: { packId: 'p', figureId: '' } } }), err => err && err.name === 'TypeError')
})

test('speak 默认保持布尔返回向后兼容；throwOnError: true 抛出带 code 的结构化错误且不误报打断', async () => {
  // 1. Default (throwOnError omitted): returns false and reports to tavernErrorHub.
  const legacyEnv = loadSpeakEnv({
    rpcHandler: async () => { throw Object.assign(new Error('VOICE_NOT_FOUND'), { code: 'VOICE_NOT_FOUND' }) }
  })
  assert.equal(await legacyEnv.tavernUi.speak({ gameId: 'g1', text: '测试', voice: { figure: { packId: 'p', figureId: 'missing' } } }), false)
  assert.equal(legacyEnv.reportedErrors.length, 1)

  // 2. throwOnError: true surfaces host error codes (VOICE_NOT_FOUND, SERVICE_REQUIRED) without duplicating errorHub reports.
  for (const code of ['VOICE_NOT_FOUND', 'SERVICE_REQUIRED', 'SERVICE_OFFLINE']) {
    const env = loadSpeakEnv({
      rpcHandler: async () => { throw Object.assign(new Error(code), { code }) }
    })
    await assert.rejects(
      () => env.tavernUi.speak({ gameId: 'g1', text: '测试', voice: { figure: { packId: 'p', figureId: 'f' } }, throwOnError: true }),
      err => err && err.code === code
    )
    assert.equal(env.reportedErrors.length, 0)
  }

  // 3. throwOnError: true surfaces host skip reasons (TTS_UNAVAILABLE, silent), while narration/empty remain false.
  for (const reason of ['TTS_UNAVAILABLE', 'silent']) {
    const env = loadSpeakEnv({ rpcHandler: async () => ({ skip: true, reason }) })
    await assert.rejects(
      () => env.tavernUi.speak({ gameId: 'g1', text: '测试', throwOnError: true }),
      err => err && err.code === reason
    )
  }
  const narrationEnv = loadSpeakEnv({ rpcHandler: async () => ({ skip: true, reason: 'narration' }) })
  assert.equal(await narrationEnv.tavernUi.speak({ gameId: 'g1', text: '旁白', narration: true, throwOnError: true }), false)

  // 4. throwOnError: true surfaces PLAY_BLOCKED when browser autoplay policy rejects audio.play() with NotAllowedError.
  const blockedError = Object.assign(new Error('play() failed because the user did not interact'), { name: 'NotAllowedError' })
  const blockedEnv = loadSpeakEnv({
    rpcHandler: async () => ({ url: '/api/audio/blocked', mediaType: 'audio/wav' }),
    audioBehavior: { playError: blockedError }
  })
  await assert.rejects(
    () => blockedEnv.tavernUi.speak({ gameId: 'g1', text: '自动播放被拦', voice: { figure: { packId: 'p', figureId: 'f' } }, throwOnError: true }),
    err => err && err.code === 'PLAY_BLOCKED'
  )

  // 5. throwOnError: true surfaces TTS_UNAVAILABLE when page TTS client is unavailable.
  const noClientEnv = loadSpeakEnv({
    rpcHandler: async () => ({ url: '/api/audio/1', mediaType: 'audio/wav' }),
    ttsAvailable: false
  })
  await assert.rejects(
    () => noClientEnv.tavernUi.speak({ gameId: 'g1', text: '客户端未启用', throwOnError: true }),
    err => err && err.code === 'TTS_UNAVAILABLE'
  )

  // 6. Interruption via stopSpeech() resolves false even when throwOnError: true (not an error).
  const interruptEnv = loadSpeakEnv({
    rpcHandler: async () => ({ url: '/api/audio/long', mediaType: 'audio/wav' }),
    audioBehavior: { autoEnd: false }
  })
  const pending = interruptEnv.tavernUi.speak({ gameId: 'g1', text: '很长的一句话', voice: { figure: { packId: 'p', figureId: 'f' } }, throwOnError: true })
  await new Promise(resolve => setTimeout(resolve, 10))
  interruptEnv.tavernUi.stopSpeech()
  assert.equal(await pending, false)
})
