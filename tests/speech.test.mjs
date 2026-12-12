import assert from 'node:assert/strict'
import test from 'node:test'
import { createMediaHandlers } from '../tavern-plugin/lib/rpc/media.js'
import { createCastRuntime } from '../tavern-plugin/lib/domain/cast-runtime.js'
import { createLineSpeech, createSpeechProviderBridge, speechText, TTS_UNAVAILABLE } from '../tavern-plugin/lib/domain/speech.js'
import { createTts } from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import { pcmWav } from '../tavern-plugin/packages/dsh-tavern-tts/src/providers/audio.js'

const audio = pcmWav(Buffer.alloc(4800))
const VOICES = '44444444-4444-4444-8444-444444444444'
// 通用声音 / 旁白 point at a figure of the library (tts.reading general / narrator .figure): figures of one voice-only pack here.
const at = figureId => figureId ? { packId: VOICES, figureId } : null
const readingOf = ({ narrator = false, general = null, narratorFigure = null } = {}) =>
  ({ general: { figure: at(general) }, narrator: { enabled: narrator, figure: at(narratorFigure) } })
const OFF = readingOf(), ON = readingOf({ narrator: true })
const browserVoice = voiceName => ({ name: '朗读', language: 'zh', defaultSource: 'b', sources: { b: { kind: 'preset', provider: 'browser', ...(voiceName ? { voiceName } : {}) } } })
const minimaxVoice = (language = 'zh') => ({ name: '旁白', language, defaultSource: 'm', sources: { m: { kind: 'preset', provider: 'minimax', serviceId: 'mm', voiceName: 'female-shaonv' } } })
// figures: { id: [voiceSpec, binding extra] }
function voiceLibrary(figures = {}, reads = []) {
  const pack = { revision: 'vp-1', manifest: { id: VOICES, voiceLibrary: { version: 1, voices: Object.fromEntries(Object.entries(figures).map(([id, [spec]]) => [id, spec])) } },
    figures: Object.fromEntries(Object.entries(figures).map(([id, [, binding]]) => [id, { id, name: id, voice: { voice: id, ...binding } }])) }
  return { getPackSnapshot: async ({ packId }) => packId === VOICES ? pack : null, readMedia: async input => { reads.push(input); return { bytes: audio } } }
}

// The real voice service, with the plugin's audio address (the plugin index adds it).
function voiceService(reading = OFF) {
  const tts = createTts({ profileId: 'speech-test', reading: () => typeof reading === 'function' ? reading() : reading })
  tts.audioUrl = ticket => 'audio:' + ticket
  return tts
}
// A plugin speech provider entry as pluginApi.speechProviders() lists it.
function pluginProvider(calls, overrides = {}) {
  return { id: 'dsh-edge/edge', owner: 'dsh-edge', label: 'Edge 朗读', voices: ['xiaoxiao', 'Bad Voice'], version: 'v2',
    synthesize: async input => { calls.push(input); return { data: Buffer.from('mp3-bytes'), mediaType: 'audio/mpeg' } }, ...overrides }
}

test('旁白朗读默认关闭：整段旁白不合成；开启后按旁白指向的人物的声音念，本卡层覆盖全局', async () => {
  const calls = []
  let reading = readingOf({ narratorFigure: 'yunxi' })
  const tts = voiceService(() => reading)
  const bridge = createSpeechProviderBridge({ providers: () => [pluginProvider(calls)], toWav: async () => audio })
  bridge.attach(tts)
  const speech = createLineSpeech({ getTts: () => tts, getLibrary: () => voiceLibrary({ yunxi: [browserVoice('Yunxi')], tingting: [browserVoice('Tingting')] }) })
  for (const text of ['夜深了。', '雨还在下。', '她没有回头。']) assert.deepEqual(await speech.speak({ text, narration: true }), { skip: true, reason: 'narration' })
  assert.deepEqual(calls, [], '旁白关闭时不请求合成')

  const extension = { stage: { narrator: { enabled: true } } }
  assert.deepEqual(await speech.speak({ text: '夜深了。', narration: true, extension }), { browser: true, voice: 'Yunxi', text: '夜深了。' }, '本卡开启')
  reading = readingOf({ narrator: true, narratorFigure: 'tingting' })
  assert.deepEqual(await speech.speak({ text: '夜深了。', narration: true }), { browser: true, voice: 'Tingting', text: '夜深了。' }, '全局开启，换了指向的人物')
  assert.deepEqual(await speech.speak({ text: '夜深了。', narration: true, extension: { stage: { narrator: { enabled: false } } } }), { skip: true, reason: 'narration' }, '本卡关闭')
  assert.deepEqual(calls, [])
})

test('无舞台的旁白读取本卡朗读设置；舞台负责朗读时不重复读取卡片', async () => {
  const cardPath = 'cards/narration.json', reads = []
  const extension = { schemaVersion: 1, assetBindings: { boundPackIds: [] }, stage: { narrator: { enabled: true } } }
  let raw = { extensions: { dsh_tavern: extension } }
  const tts = voiceService(readingOf({ narratorFigure: 'yunxi' }))
  const speech = createLineSpeech({ getTts: () => tts, getLibrary: () => voiceLibrary({ yunxi: [browserVoice('Yunxi')] }) })
  const { speakLine } = createCastRuntime({ speech, chatHeaderForSession: async () => ({ mode: 'story', cardPath }),
    readCardWorkspace: async path => { reads.push(path); return { raw } },
    cardSpeech: async () => ({ open: async () => ({ available: true, browser: { voice: 'StageVoice' } }) }) })
  const line = { text: '夜深了。', narration: true }
  assert.deepEqual(await speakLine('session', line), { browser: true, voice: 'Yunxi', text: '夜深了。' })
  assert.deepEqual(await speakLine('session', line, 'http://renderer.test'), { browser: true, voice: 'StageVoice', text: '夜深了。' })
  assert.deepEqual(reads, [cardPath])
  raw = {}
  assert.deepEqual(await speakLine('session', line), { skip: true, reason: 'narration' })
})

test('插件配音渠道接入语音服务：注册为 tavern-plugin:<owner>:<id>，版本即 revision，经插件合成并转成 WAV 音频票据', async () => {
  const calls = [], converted = [], tts = voiceService()
  let entries = [pluginProvider(calls)]
  const bridge = createSpeechProviderBridge({ providers: () => entries, toWav: async (data, mediaType) => { converted.push(mediaType); return audio } })
  const detach = bridge.attach(tts)
  const [service] = await tts.listServices()
  assert.equal(service.id, 'tavern-plugin:dsh-edge:edge')
  assert.equal(service.kind, 'service')
  assert.equal(service.revision, 'v2')
  // Only voices the voice service can address join its catalogue.
  assert.deepEqual((await tts.listServiceVoices()).filter(voice => voice.serviceId === service.id).map(voice => voice.id), ['xiaoxiao'])

  const grant = tts.grantServiceConsumer({ principal: 'dsh-browser', scope: 'dsh-browser' })
  const result = await tts.synthesize({ voiceId: 'xiaoxiao', text: '别过来！', language: 'zh' }, { grant: grant.grant, scope: 'dsh-browser' })
  const ticket = await tts.createAudioTicket({ key: result.key, grant: grant.grant })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].voice, 'xiaoxiao')
  assert.equal(calls[0].text, '别过来！')
  assert.deepEqual(converted, ['audio/mpeg'])
  assert.deepEqual(Buffer.from(await tts.redeemAudioTicket(ticket)), audio)

  // A plugin that unloads leaves the voice service; another one joins on sync.
  entries = []
  bridge.sync()
  assert.deepEqual(await tts.listServices(), [])
  entries = [pluginProvider(calls, { id: 'dsh-edge/edge2', version: '' })]
  bridge.sync()
  assert.deepEqual((await tts.listServices()).map(row => [row.id, row.revision]), [['tavern-plugin:dsh-edge:edge2', '0']])
  detach()
  assert.deepEqual(await tts.listServices(), [])
})

test('通用声音与旁白的参考音色经本地服务合成：路人、未绑定人物和旁白；参考音频按哈希从所指人物的素材包读取', async t => {
  const hash = 'a'.repeat(64), calls = [], reads = []
  const spec = { name: '小圆', language: 'zh', defaultSource: 'clone', sources: { clone: { kind: 'reference-list', provider: 'fish-audio', serviceId: 'local', references: [{ media: hash, text: '你好。', language: 'zh' }] } } }
  const tts = voiceService(readingOf({ narrator: true, general: 'xiaoyuan', narratorFigure: 'xiaoyuan' }))
  tts.registerProvider('test', { id: 'local', kind: 'fish-audio', revision: 'one', capabilities: { voiceKinds: ['reference'], referenceInput: ['bytes-list-v1'] }, health: async () => ({ state: 'ready' }),
    synthesize: async input => { calls.push(input); return audio } })
  const speech = createLineSpeech({ getTts: () => tts, getLibrary: () => voiceLibrary({ xiaoyuan: [spec] }, reads) })
  t.after(() => { speech.dispose(); tts.dispose() })
  const figures = { voiced: async () => false }
  for (const line of [{ speaker: '路人', text: '欢迎。' }, { speaker: '未绑定人物', text: '你好。', figures }, { narration: true, text: '夜深了。', extension: { stage: {} } }]) {
    const result = await speech.speak(line)
    assert.match(result.url, /^audio:/)
    assert.deepEqual(Buffer.from(await tts.redeemAudioTicket(result.url.slice(6))), audio)
  }
  assert.equal(calls.length, 3)
  assert.ok(calls.every(input => input.voice.kind === 'reference'))
  assert.ok(reads.length > 0 && reads.every(input => input.packId === VOICES && input.hash === hash))
})

// 有声书's reading voice (openReadingVoice): the figure 旁白声音 points at unless one is chosen, as the browser plays it -
// the scoped voice ref the browser synthesizes through (warmed once), a system voice, or the reason it is silent.
test('有声书的朗读声音：默认旁白声音，可换人物；服务声音只预热一次，浏览器声音原样给浏览器；不配音或人物不在了说原因', async t => {
  const prewarmed = []
  const tts = voiceService(readingOf({ narratorFigure: 'mm-zh' }))
  tts.registerProvider('test', { id: 'mm', kind: 'minimax', revision: 'r1', capabilities: {}, health: async () => ({ state: 'ready' }), catalog: async () => [], synthesize: async () => audio })
  const prewarm = tts.prewarm.bind(tts)
  tts.prewarm = (input, options) => { prewarmed.push(input); return prewarm(input, options) }
  const speech = createLineSpeech({ getTts: () => tts, getLibrary: () => voiceLibrary({ 'mm-zh': [minimaxVoice('zh')], tingting: [browserVoice('Tingting')], mute: [browserVoice(), { source: null }] }) })
  t.after(() => { speech.dispose(); tts.dispose() })
  const opened = await speech.openReading(undefined)
  assert.equal(opened.available, true)
  assert.equal(opened.scope, 'dsh-browser')
  assert.equal(opened.language, 'zh')
  assert.match(opened.voice.source, /^reading:/)
  assert.deepEqual(await speech.openReading(undefined), opened, '同一个声音只注册一次')
  assert.equal(prewarmed.length, 1, '只预热一次')
  // the browser synthesizes through the scope's grant
  const grant = tts.grantConsumer({ principal: 'dsh-browser', source: opened.voice.source, scope: 'dsh-browser' })
  assert.ok((await tts.synthesize({ voice: opened.voice, text: '夜深了。', language: 'zh' }, { grant: grant.grant, scope: 'dsh-browser' })).key)
  assert.deepEqual(await speech.openReading(at('tingting')), { available: true, browser: { voice: 'Tingting' }, language: 'zh', scope: 'dsh-browser', diagnostics: [] })
  assert.deepEqual(await speech.openReading(at('mute')), { available: false, diagnostics: ['silent'] })
  assert.deepEqual(await speech.openReading(at('gone')), { available: false, diagnostics: ['VOICE_NOT_FOUND'] })
  assert.deepEqual(await createLineSpeech({ getTts: () => null, getLibrary: () => voiceLibrary() }).openReading(undefined), { available: false, diagnostics: ['TTS_UNAVAILABLE'] })
})

test('speak 指定 voice.figure：不依赖舞台或卡片，走 tts.synthesize 朗读任意文本；支持 voice.browser 与结构化错误', async t => {
  const hash = 'b'.repeat(64), calls = [], reads = [], cardReads = [], stageOpens = []
  const spec = { name: '林月', language: 'zh', defaultSource: 'clone', sources: { clone: { kind: 'reference-list', provider: 'fish-audio', serviceId: 'local', references: [{ media: hash, text: '你好。', language: 'zh' }] } } }
  const tts = voiceService(readingOf({ narrator: false, general: 'fallback' }))
  tts.registerProvider('test', { id: 'local', kind: 'fish-audio', revision: 'r1', capabilities: { voiceKinds: ['reference'], referenceInput: ['bytes-list-v1'] }, health: async () => ({ state: 'ready' }),
    synthesize: async input => { calls.push(input); return audio } })
  const library = voiceLibrary({
    linyue: [spec],
    fallback: [browserVoice('FallbackVoice')],
    unconfigured: [minimaxVoice('zh')],
    mute: [browserVoice(), { source: null }]
  }, reads)
  const speech = createLineSpeech({ getTts: () => tts, getLibrary: () => library })
  t.after(() => { speech.dispose(); tts.dispose() })

  const { speakLine } = createCastRuntime({
    speech,
    chatHeaderForSession: async () => { cardReads.push(1); return null },
    cardSpeech: async () => { stageOpens.push(1); return null }
  })
  const media = createMediaHandlers({ speakLine })

  // Explicit voice.figure works without stage/card and even when narration: true & narrator is off.
  const spoken = await media.speechForLine({ sessionId: 'no-stage-session', text: '今天天气真好。', emotion: 'happy', narration: true, voice: { figure: at('linyue') } }, 'speechForLine', null, null)
  assert.match(spoken.url, /^audio:/)
  assert.equal(spoken.mediaType, 'audio/wav')
  assert.deepEqual(Buffer.from(await tts.redeemAudioTicket(spoken.url.slice(6))), audio)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].text, '今天天气真好。')
  assert.equal(calls[0].mood, 'happy')
  assert.equal(cardReads.length, 0, '指定 voice 时不查询卡片或舞台')
  assert.equal(stageOpens.length, 0, '指定 voice 时不打开舞台 cardSpeech')

  // Explicit voice.browser works without stage.
  assert.deepEqual(await media.speechForLine({ sessionId: 'no-stage-session', text: '系统声音测试。', voice: { browser: 'Tingting' } }), { browser: true, voice: 'Tingting', text: '系统声音测试。' })

  // Omitting voice keeps full backward compatibility (falls back to 通用声音).
  assert.deepEqual(await media.speechForLine({ sessionId: 'no-stage-session', speaker: '路人', text: '默认声音。' }), { browser: true, voice: 'FallbackVoice', text: '默认声音。' })
  assert.equal(cardReads.length, 1)

  // Missing figure -> VOICE_NOT_FOUND; unconfigured service -> SERVICE_REQUIRED; muted figure -> silent; no TTS -> TTS_UNAVAILABLE.
  await assert.rejects(() => speech.speak({ text: '不存在的人物', voice: { figure: at('missing') } }), err => err.code === 'VOICE_NOT_FOUND')
  await assert.rejects(() => speech.speak({ text: '无效音色', voice: { figure: { packId: '', figureId: '' } } }), err => err.code === 'VOICE_NOT_FOUND')
  await assert.rejects(() => speech.speak({ text: '服务未配置', voice: { figure: at('unconfigured') } }), err => err.code === 'SERVICE_REQUIRED')
  assert.deepEqual(await speech.speak({ text: '不配音的人物', voice: { figure: at('mute') } }), { skip: true, reason: 'silent' })
  assert.deepEqual(await createLineSpeech({ getTts: () => null, getLibrary: () => library }).speak({ text: '无服务', voice: { figure: at('linyue') } }), TTS_UNAVAILABLE)
})
