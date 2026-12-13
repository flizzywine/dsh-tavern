import { effectiveNarrator } from './card-stage-settings.js'
import { figureRefTtsVoice } from './figure-voice.js'
import { stripHtmlMarkup } from './html-strip.js'
import { createHash } from 'node:crypto'
import { canonicalJson } from '../../packages/dsh-presentation-protocol/src/asset-pack-json.js'

// 台词朗读 (plugins' speak and synthesizeSpeech) and 有声书's reading voice: every line is spoken by the voice service (tts). Tavern keeps
// no speech channels or audio cache of its own; plugin speech providers join the voice service as its providers.

const MAX_TEXT = 1000
const PRINCIPAL = 'dsh-browser', SCOPE = 'dsh-browser'
// Events after which a registered reading voice may name a provider that changed or is gone.
const RESET_EVENTS = ['disposed', 'providerChanged', 'providerRemoved', 'cacheInvalidated', 'voiceRoutingChanged']
const failure = code => Object.assign(new Error(code), { code })
// The card speech's narrator key and voice digest (asset-pack-speech.js NARRATOR_VOICE / assetPackDigest), restated because the core
// loads without the stage package; a reading voice registers the same source as the stage's narrator.
export const NARRATOR_ALIAS = '\u0000narrator'
const voiceDigest = value => createHash('sha256').update(canonicalJson(value)).digest('hex')

/** Text worth saying: markup and decoration out, at most MAX_TEXT characters. */
export function speechText(value) {
  const text = stripHtmlMarkup(value || '').replace(/[*_~`#>|]/g, '').replace(/\s+/g, ' ').trim()
  return [...text].slice(0, MAX_TEXT).join('')
}

/** No voice service: the line stays silent and the caller shows it as a diagnostic. */
export const TTS_UNAVAILABLE = Object.freeze({ skip: true, reason: 'TTS_UNAVAILABLE' })

/**
 * One line in its voice. A speaker with a figure voice on this card speaks through the card's asset-pack speech (`figures`,
 * from the stage); other dialogue uses 通用声音 (the library's reading voice `general`). Narration speaks only when the narrator
 * is enabled (effectiveNarrator: the card layer over tts.reading().narrator), with the figure tts.reading().narrator points at.
 * Answers { url, mediaType, loudness } (a voice-service audio ticket), { browser: true, voice, text } for the browser's own
 * voices, or { skip: true, reason }.
 * @param {object} input
 * @param {() => object|undefined} input.getTts the voice service (ctx 'tts')
 */
export function createLineSpeech({ getTts, getLibrary }) {
  const voices = new Map()
  let bound, offTts, active = 0
  function serviceOf() {
    const tts = getTts()
    if (tts !== bound) { reset(); bound = tts; offTts = tts?.apiVersion === 1 ? tts.subscribe(event => { if (RESET_EVENTS.includes(event.type)) reset() }) : undefined }
    return tts?.apiVersion === 1 ? tts : null
  }
  function reset() {
    offTts?.(); offTts = undefined
    for (const entry of voices.values()) entry.then(value => { value.grant.dispose(); value.source?.dispose() }, () => {})
    voices.clear()
  }
  const url = (tts, ticket, loudness) => ({ url: tts.audioUrl(ticket), mediaType: 'audio/wav', ...(loudness ? { loudness } : {}) })
  const mood = emotion => !emotion || emotion === 'neutral' ? 'default' : emotion

  // A library figure's voice as a registered reading source: {sourceId, grant, language, warmed}, {browser, language}, or null
  // (「不配音」). One registration per voice revision, shared by 通用声音 / 旁白 lines and 有声书's reading voice.
  async function openFigureRef(tts, figure) {
    const selected = await figureRefTtsVoice(getLibrary(), tts, figure)
    if (!selected) return null
    if (selected.browser !== undefined) return {browser:selected.browser, ...(selected.rate === undefined ? {} : {rate:selected.rate}), language:selected.language || 'zh'}
    const revision = voiceDigest({voice:selected.voice, binding:selected.binding, revision:selected.revision})
    const sourceId = 'reading:' + revision
    if (!voices.has(sourceId)) {
      const source = tts.registerVoiceSource({owner:'dsh-tavern', sourceId, revision, voices:[selected.voice], bindings:{voice:selected.binding.serviceId}, readReference:selected.readReference})
      try { voices.set(sourceId, Promise.resolve({source, grant:tts.grantConsumer({principal:PRINCIPAL, source:sourceId, scope:SCOPE}), warmed:false})) }
      catch (error) { source.dispose(); throw error }
    }
    const entry = await voices.get(sourceId)
    return {sourceId, grant:entry.grant, language:selected.voice.languages[0], entry}
  }
  // 通用声音 / 旁白: the figure tts.reading() points at, in its own 配音语言 (null figure = the browser's default voice).
  async function figureRefLine(tts, figure, text, emotion) {
    const opened = await openFigureRef(tts, figure)
    if (!opened) return {skip:true, reason:'silent'}
    if (opened.browser !== undefined) return {browser:true, voice:opened.browser, ...(opened.rate === undefined ? {} : {rate:opened.rate}), text}
    const {sourceId, grant, language} = opened
    const result = await tts.synthesize({voice:{source:sourceId, id:'voice'}, text, mood:mood(emotion), language}, {grant:grant.grant, scope:SCOPE})
    return url(tts, await tts.createAudioTicket({key:result.key, grant:grant.grant}), result.loudness)
  }
  // A figure's (or the card's narrator's) voice through the card's asset-pack speech; null when she has none here.
  async function figureLine(tts, figures, alias, text, emotion) {
    let opened = await figures.open(alias)
    // A fresh runtime's first open can race its own revision check; it asks to be opened again.
    if (opened.diagnostics?.[0] === 'TTS_STALE') opened = await figures.open(alias)
    if (!opened.available) return null
    if (opened.browser) return { browser: true, voice: opened.browser.voice || '', ...(opened.browser.rate === undefined ? {} : {rate:opened.browser.rate}), text }
    const { requestId } = tts.jobs.submit({ voice: opened.voice, text, mood: mood(emotion), language: opened.language }, { principal: PRINCIPAL, scope: opened.scope })
    for (;;) {
      const status = await tts.jobs.wait(requestId, PRINCIPAL)
      if (status.state === 'ready') return url(tts, status.result.ticket, status.result.loudness)
      if (status.state !== 'running') throw failure(status.error || 'SERVICE_OFFLINE')
    }
  }

  /**
   * @param {object} line
   * @param {object|null} [line.voice] explicit voice override: { figure: { packId, figureId } } or { browser: string }
   * @param {object|null} [line.figures] the card's asset-pack speech (createAssetPackSpeech), when the stage has it
   * @param {object} [line.extension] the card's asset extension (its stage.narrator layer)
   */
  async function speak({ text: raw, speaker = '', emotion = 'neutral', narration = false, voice = null, figures = null, extension } = {}) {
    const tts = serviceOf()
    if (!tts) return TTS_UNAVAILABLE
    const text = speechText(raw)
    if (!text) return { skip: true, reason: 'empty' }
    if (voice && typeof voice === 'object') {
      if (typeof voice.browser === 'string') return { browser: true, voice: voice.browser, text }
      const figure = voice.figure
      if (figure && typeof figure === 'object' && typeof figure.packId === 'string' && figure.packId.trim() && typeof figure.figureId === 'string' && figure.figureId.trim()) {
        return figureRefLine(tts, { packId: figure.packId.trim(), figureId: figure.figureId.trim() }, text, emotion)
      }
      throw failure('VOICE_NOT_FOUND')
    }
    if (narration) {
      if (figures) return await figureLine(tts, figures, NARRATOR_ALIAS, text, emotion) || { skip: true, reason: 'narration' }
      if (!effectiveNarrator(extension, tts.reading().narrator).enabled) return { skip: true, reason: 'narration' }
      return figureRefLine(tts, tts.reading().narrator.figure, text, emotion)
    }
    const name = String(speaker || '').trim()
    if (figures && name && await figures.voiced(name)) {
      const spoken = await figureLine(tts, figures, name, text, emotion)
      if (spoken) return spoken
    }
    return figureRefLine(tts, tts.reading().general.figure, text, emotion)
  }
  return Object.freeze({
    async speak(line) { active++; try { return await speak(line) } finally { active-- } },
    // 有声书's reading voice: a library figure ({packId, figureId}; undefined = the one 旁白声音 points at, null = the browser's
    // default voice) as the browser plays it (pack-playback's descriptor: the scoped voice ref, or a system voice). The first open
    // of a voice warms it, so the first sentence does not wait for its reference to encode.
    async openReading(figure) {
      const tts = serviceOf()
      if (!tts) return {available:false, diagnostics:['TTS_UNAVAILABLE']}
      let opened
      try { opened = await openFigureRef(tts, figure === undefined ? tts.reading().narrator.figure : figure) }
      catch (error) { return {available:false, diagnostics:[error.code || 'VOICE_NOT_FOUND']} }
      if (!opened) return {available:false, diagnostics:['silent']}
      if (opened.browser !== undefined) return {available:true, browser:{voice:opened.browser, ...(opened.rate === undefined ? {} : {rate:opened.rate})}, language:opened.language, scope:SCOPE, diagnostics:[]}
      if (!opened.entry.warmed) {
        opened.entry.warmed = true
        tts.prewarm({voice:{source:opened.sourceId, id:'voice'}, language:opened.language}, {scope:SCOPE, grant:opened.grant.grant}).catch(() => {})
      }
      return {available:true, voice:{source:opened.sourceId, id:'voice'}, language:opened.language, scope:SCOPE, diagnostics:[]}
    },
    pendingCount: () => active,
    dispose: reset
  })
}

/**
 * Plugin speech providers (tavern.speechProvider with synthesize) as voice-service providers 'tavern-plugin:<owner>:<id>':
 * kind 'service' with their own engine, the plugin's voices as its catalogue, the plugin's version as its revision.
 * Recognition-only providers are not voice-service providers.
 * @param {object} input
 * @param {() => Array} input.providers synthesize-capable plugin speech providers ({ id: 'owner/id', owner, label, voices, version, synthesize })
 * @param {(bytes: Uint8Array, mediaType: string) => Promise<Uint8Array>} input.toWav the audio as WAV
 * @param {(error: Error) => void} [input.warn]
 */
export function createSpeechProviderBridge({ providers, toWav, warn = () => {} }) {
  const registered = new Map()
  let tts
  const serviceIdOf = entry => 'tavern-plugin:' + entry.id.replace('/', ':')
  function adapter(entry) {
    const serviceId = serviceIdOf(entry), revision = entry.version || '0'
    const catalogue = entry.voices.filter(voice => /^[a-z0-9][a-z0-9_-]{0,39}$/.test(voice))
      .map(voice => ({ id: voice, label: voice, engine: serviceId, languages: ['zh', 'ja', 'en'], state: 'ready', revision }))
    return { id: serviceId, kind: 'service', revision, capabilities: { serviceVoiceEngines: [serviceId] },
      health: async () => ({ state: 'ready' }),
      catalog: async () => structuredClone(catalogue),
      async synthesize(input, { signal }) {
        const result = await entry.synthesize({ text: input.text, voice: input.voiceId, emotion: !input.mood || input.mood === 'default' ? 'neutral' : input.mood, signal })
        if (!result?.data?.length) throw failure('SERVICE_OFFLINE')
        return toWav(result.data, String(result.mediaType || ''))
      } }
  }
  function sync() {
    const wanted = new Map(tts ? providers().map(entry => [serviceIdOf(entry), entry]) : [])
    for (const [serviceId, row] of registered) if (wanted.get(serviceId) !== row.entry) { row.off(); registered.delete(serviceId) }
    for (const [serviceId, entry] of wanted) {
      if (registered.has(serviceId)) continue
      try { registered.set(serviceId, { entry, off: tts.registerProvider(entry.owner, adapter(entry)) }) }
      catch (error) { warn(error) }
    }
  }
  return Object.freeze({
    sync,
    /** The voice service the bridge registers into; returns the detach. */
    attach(service) {
      tts = service?.apiVersion === 1 ? service : undefined
      sync()
      return () => { if (tts === service) { tts = undefined; sync() } }
    }
  })
}
