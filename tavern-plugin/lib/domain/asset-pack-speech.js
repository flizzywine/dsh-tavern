// each figure registers its own immutable, pack-scoped portable preset.
import { effectiveCardStage, effectiveNarrator } from './card-stage-settings.js'
import { assetPackDigest } from '../../packages/dsh-presentation-protocol/src/asset-pack-digest.js'
import { activeSourceId } from '../../packages/dsh-presentation-protocol/src/voice-schema.js'
import { figureTtsVoice, assetVoiceBinding, browserSpeechSource, browserSpeechRate } from './figure-voice.js'
const failure = code => Object.assign(new Error(code), {code})
// The key the narrator's voice opens under (旁白配音); never a figure name, so it cannot resolve to a cast member.
export const NARRATOR_VOICE = '\u0000narrator'
// The key the 通用声音 (tts.reading().general.figure) opens under: one shared entry for every temporary NPC and
// every enabled figure without a voice binding, and the reader of 全文朗读.
export const GENERAL_VOICE = '\u0000general'

// The key a figure lent by a game lease (stage-lease-projection.js) opens under: its own pack's voice, whether or not the card uses that pack.
export const lentVoiceAlias = ref => '\u0000lent:' + JSON.stringify([ref.packId, ref.figureId])
const lentVoiceRef = alias => alias.startsWith('\u0000lent:') ? (([packId, figureId]) => ({packId, figureId}))(JSON.parse(alias.slice(6))) : null

// The order a card's figures are likely to speak in: the later a figure's name (or alias) last appears in the recent
// story text, the sooner; figures never named keep the catalogue's order (the card's packs in binding order) after them.
export function likelyCastOrder(rows, text = '') {
  const lastNamed = row => Math.max(-1, ...[row.name, ...(row.aliases || [])].filter(name => typeof name === 'string' && name.trim()).map(name => text.lastIndexOf(name)))
  return rows.map((row, index) => ({row, index, at:lastNamed(row)})).sort((a, b) => b.at - a.at || a.index - b.index).map(item => item.row)
}

// Only a reference pool can be warmed, so a cast's warm probes no other service.
const referenceVoice = (spec, binding) => spec?.sources[activeSourceId(spec, binding)]?.kind === 'reference-list'

// leaseCast: the figures this session's game seats ({packId, figureId}, a lease's picks in seat order), warmed with the cast.
export function createAssetPackSpeech({presentation, getEngine, getTts, getBinding, getLibrary, scope, principal = 'dsh-browser', readOnly: onlyCached = false, recentText = () => '', leaseCast = () => []}) {
  if (!presentation) return null
  // warmed: the voice sources (one per figure and voice, whichever alias opened it) a warm was sent for.
  const entries = new Map(), pending = new Map(), listeners = new Set(), warmed = new Set()
  // Prewarms go out one at a time (each reads a voice's reference audio); the local worker queues them behind lines.
  let current, offTts, disposed = false, epoch = 0, warming = Promise.resolve(), casting = Promise.resolve()
  const emit = event => { for (const listener of listeners) listener(event) }
  function clear() {
    epoch++; pending.clear(); warmed.clear()
    for (const entry of entries.values()) { entry.grant.dispose(); entry.source.dispose() }
    entries.clear(); emit({type:'invalidated'})
  }
  // Recheck author data on open; visual-only publications must not abort playing speech.
  const offPresentation = presentation.subscribe(event => {
    if (!event || event.scope?.authority || event.reason === 'bindings-changed' || event.kind === 'revoked' && presentation.extension.assetBindings.boundPackIds.includes(event.scope?.packId)) clear()
    else {
      epoch++; pending.clear(); emit({type:'invalidated'})
      // Revalidate existing grants after author edits, even before the next browser request.
      for (const alias of entries.keys()) queueMicrotask(() => { if (!disposed) void api.open(alias) })
    }
  })
  function tts() {
    if (disposed) throw failure('TTS_UNAVAILABLE')
    const next = getTts()
    if (next !== current) {
      offTts?.(); clear(); current = next
      offTts = current?.apiVersion === 1 ? current.subscribe(event => {
        if (['disposed','providerChanged','providerRemoved','cacheInvalidated','readingChanged','voiceRoutingChanged'].includes(event.type)) clear()
      }) : undefined
    }
    if (current?.apiVersion !== 1) throw failure('TTS_UNAVAILABLE')
    return current
  }
  // The figure's declared voice, or null when she has none here (voice off on this card, unknown name, figure off, no voice).
  async function declared(alias) {
    const engine = getEngine?.(), stage = effectiveCardStage(presentation.extension, engine)
    // 通用声音 / 旁白 speak with the figure tts.reading() points at (any installed pack, enabled or not), exactly as that
    // figure speaks on a card; none chosen = the browser's default voice. 旁白's switch: the card layer over tts.reading().narrator.
    if (alias === GENERAL_VOICE || alias === NARRATOR_VOICE) {
      if (!stage.voice) return null
      const tts = getTts(), reading = tts?.apiVersion === 1 ? tts.reading() : null
      if (alias === NARRATOR_VOICE && !effectiveNarrator(presentation.extension, reading?.narrator).enabled) return null
      return pointed(alias === GENERAL_VOICE ? reading?.general.figure : reading?.narrator.figure)
    }
    if (!stage.voice) return null
    const lent = typeof alias === 'string' && lentVoiceRef(alias)
    if (lent) {
      const found = await pointed(lent), figure = found?.resolved.value
      return found && figure.enabled !== false && figure.voice.source !== null ? found : null
    }
    const resolvedName = await presentation.resolveName(alias), ref = resolvedName.ref
    if (resolvedName.status !== 'resolved' || !ref) return null
    const resolved = await presentation.resolveFigure(ref)
    return resolved.value?.enabled && resolved.value.voice && resolved.value.voice.source !== null ? {ref, resolved} : null
  }
  async function pointed(ref) {
    if (!ref) return {browserDefault:true}
    const pack = await getLibrary().getPackSnapshot({packId:ref.packId}), figure = pack?.figures[ref.figureId]
    const voiceSpec = figure?.voice && figure.voice.source !== null && pack.manifest.voiceLibrary?.voices[figure.voice.voice]
    return voiceSpec ? {ref, resolved:{value:figure, voiceSpec}, pack} : null
  }
  async function prepare(alias, service, generation) {
    const drop = () => {
      const old = entries.get(alias)
      if (old) { old.grant.dispose(); old.source.dispose(); entries.delete(alias) }
    }
    const found = await declared(alias)
    if (!found) { drop(); return {available:false,diagnostics:['voice-unbound']} }
    if (disposed || epoch !== generation || getTts() !== service) throw failure('TTS_STALE')
    if (found.browserDefault) { drop(); return {available:true,browser:{voice:''},voiceId:'browser',language:'zh',scope,diagnostics:[]} }
    const {ref, resolved} = found, figure = resolved.value
    const voice = figureTtsVoice(figure.voice, resolved.voiceSpec, `${ref.packId}:${ref.figureId}`, figure.emotions)
    // Browser speech: the browser speaks with the named system voice (none named = the system default); nothing is bound or registered.
    const spoken = browserSpeechSource(resolved.voiceSpec, figure.voice)
    if (spoken) {
      drop()
      return {available:true,browser:{voice:spoken.voiceName ?? '',...browserSpeechRate(resolved.voiceSpec, figure.voice)},voiceId:figure.voice.voice,language:voice.languages[0],scope,diagnostics:[]}
    }
    const declaration = {voice:resolved.voiceSpec,binding:figure.voice}
    // Opening a voice names its service without asking it: a cached line plays with the service stopped, and a new line
    // reports the service's own answer (SERVICE_OFFLINE, credentials, model) when it is synthesized.
    const binding = getBinding ? await getBinding(ref, declaration, {readOnly:true}) : await assetVoiceBinding(service, declaration, {readOnly:true})
    if (!binding) throw failure('SERVICE_REQUIRED')
    // readings are the global active preset, applied (and part of the line
    // identity) inside dsh-tts. The empty `readings` keeps every figure's source id — and so its cached audio — unchanged.
    const revision = assetPackDigest({voice,readings:[],binding,id:figure.voice.voice,language:voice.languages[0]})
    return register(alias, service, generation, {voice, binding, revision, sourceId:`figure:${ref.packId}:${ref.figureId}:${revision}`, voiceId:figure.voice.voice,
      // a pointed figure (通用声音 / 旁白) may be in a pack this card does not use: its clips come from the library.
      readReference:found.pack ? async hash => (await getLibrary().readMedia({packId:ref.packId, expectedRevision:found.pack.revision, hash})).bytes :
        async hash => presentation.readReference(ref, (await presentation.resolveFigure(ref)).revision, hash)})
  }
  // Registers the voice as this alias's source and grant (kept while its source id is unchanged).
  function register(alias, service, generation, {voice, binding, revision, sourceId, voiceId, readReference}) {
    if (disposed || epoch !== generation || getTts() !== service) throw failure('TTS_STALE')
    const previous = entries.get(alias)
    if (previous?.voice.source === sourceId) return previous.public
    if (previous) { previous.grant.dispose(); previous.source.dispose(); entries.delete(alias) }
    const source = service.registerVoiceSource({owner:'dsh-tavern', sourceId, revision, voices:[voice],
      bindings:{voice:binding.serviceId}, readReference})
    let grant
    try {
      grant = service.grantConsumer({principal, source:sourceId, scope})
      if (disposed || epoch !== generation || getTts() !== service) throw failure('TTS_STALE')
      const entry = {source, grant, voice:{source:sourceId,id:'voice'}, public:{available:true,voice:{source:sourceId,id:'voice'},voiceId,language:voice.languages[0],scope,diagnostics:[]}}
      entries.set(alias,entry)
      return entry.public
    } catch (error) { grant?.dispose(); source.dispose(); throw error }
  }
  const api = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    // Whether she has a voice to open here (the 'voice-unbound' answer of open, without binding or registering anything).
    async voiced(alias) { return Boolean(await declared(alias)) },
    async open(alias, {readOnly = onlyCached} = {}) {
      try {
        const service = tts(), generation = epoch, pendingKey = alias
        if (!pending.has(pendingKey)) {
          const promise = prepare(alias,service,generation).catch(error => {
            // an unavailable replacement must revoke the browser's old scoped ref.
            // A superseded request cannot revoke a newer generation's successful registration.
            if (epoch === generation) {
              const old = entries.get(alias)
              if (old) { old.grant.dispose(); old.source.dispose(); entries.delete(alias) }
            }
            throw error
          })
          pending.set(pendingKey,promise)
          promise.finally(() => { if (pending.get(pendingKey) === promise) pending.delete(pendingKey) }).catch(() => {})
        }
        const descriptor = await pending.get(pendingKey), entry = entries.get(alias)
        // The first live open of a voice (prewarmCast at session start, or the stage prefetching a line) warms it on a
        // local worker in the background; never awaited by a line. A figure opened under another alias is not sent again.
        const source = entry?.voice.source
        if (!readOnly && descriptor.available && entry && !warmed.has(source) && service.prewarm) {
          warmed.add(source)
          // A warm the service could not take (stopped, starting) is sent again with her next open.
          warming = warming.then(() => service.prewarm({voice:entry.voice,language:descriptor.language}, {scope,grant:entry.grant.grant})).catch(() => { warmed.delete(source) })
        }
        return structuredClone(descriptor)
      } catch (error) { return {available:false,diagnostics:[error.code || 'TTS_UNAVAILABLE']} }
    },
    // Opens (and so warms) the session's cast when its speech starts, so a changed or new voice is encoded before its
    // first line rather than while that line waits: the figures its game seats (leaseCast), every enabled figure of the
    // card's bound packs, then 旁白 and 通用声音 - each once, however many aliases name the same figure. `again` sends them
    // once more (the player is back after a pause: the worker also takes it as the stage opening). Only reference voices
    // can be warmed, so no other service is probed. Resolves when every prewarm has been sent.
    prewarmCast({again = false} = {}) {
      casting = casting.then(async () => {
        if (disposed || !presentation.figureRows) return
        const bound = new Set(presentation.extension.assetBindings?.boundPackIds || [])
        // likeliest first
        const aliases = []
        // a figure a seat or tts.reading() points at, in whichever pack (not only the card's)
        const pointedAt = async alias => {
          const found = await declared(alias)
          if (found?.resolved && referenceVoice(found.resolved.voiceSpec, found.resolved.value.voice)) aliases.push(alias)
        }
        for (const ref of leaseCast()) await pointedAt(lentVoiceAlias(ref))
        for (const row of likelyCastOrder(await presentation.figureRows(), recentText())) {
          if (disposed) return
          if (!bound.has(row.ref.packId) || row.enabled === false || !row.figure?.voice) continue
          if (referenceVoice((await presentation.resolveFigure(row.ref)).voiceSpec, row.figure.voice)) aliases.push(row.actorKey)
        }
        await pointedAt(NARRATOR_VOICE)
        await pointedAt(GENERAL_VOICE)
        const cast = [], sources = new Set()
        for (const alias of aliases) {
          if (disposed) return
          const opened = await api.open(alias, {readOnly:true}), entry = entries.get(alias)
          if (!opened.available || !entry || sources.has(entry.voice.source)) continue
          sources.add(entry.voice.source)
          cast.push({alias, language:opened.language})
        }
        // A local worker warms the newest request first, so the likeliest voice goes last. Every pool is read before
        // any request goes out, so the requests arrive together and the worker does not start encoding an unlikely voice
        // while the likely ones are still being read.
        const service = tts()
        for (const {alias, language} of cast) {
          const entry = entries.get(alias)
          if (entry && service.prewarm) await service.prewarm({voice:entry.voice,language}, {scope,grant:entry.grant.grant,prepareOnly:true}).catch(() => {})
        }
        for (const {alias} of cast.reverse()) {
          if (disposed) return
          if (again && entries.get(alias)) warmed.delete(entries.get(alias).voice.source)
          await api.open(alias)
        }
      }).catch(() => {})
      return casting.then(() => warming)
    },
    async serviceState(alias) {
      const selected = await api.open(alias, {readOnly:true})
      const entry = entries.get(alias)
      if (!selected.available || !entry) return {state:'unavailable'}
      return tts().serviceState({voice:entry.voice,language:selected.language}, {scope,grant:entry.grant.grant})
    },
    // An open call's residency lease on her voice's provider (released on hang-up); null when she has no voice here.
    async hold(alias) {
      const selected = await api.open(alias, {readOnly:true})
      const entry = entries.get(alias)
      if (!selected.available || !entry) return null
      return tts().hold({voice:entry.voice,language:selected.language}, {scope,grant:entry.grant.grant})
    },
    // 云端通话: whether her calls are a realtime voice session (Tts.realtimeCall: a Fish service set to 手机通话 = Fish 云端通话
    // and a voice that can come along); false when she has no voice a session could take.
    async realtimeCall(alias) {
      const selected = await api.open(alias, {readOnly:true})
      const entry = entries.get(alias)
      if (!selected.available || !entry) return false
      return tts().realtimeCall({voice:entry.voice, language:selected.language}, {scope, grant:entry.grant.grant})
    },
    // Whether any service runs realtime sessions (Tts.realtimeOffered); none without a voice plugin.
    realtimeOffered() { const service = getTts(); return !disposed && service?.apiVersion === 1 && service.realtimeOffered() },
    // A realtime voice session speaking with her voice (Tts.realtime); rejects with her voice's diagnostic when
    // she has none here.
    async realtime(alias, spec) {
      const selected = await api.open(alias, {readOnly:true})
      const entry = entries.get(alias)
      if (!selected.available || !entry) throw failure(selected.browser ? 'REFERENCE_UNSUPPORTED' : selected.diagnostics?.[0] || 'voice-unbound')
      return tts().realtime({voice:entry.voice, language:selected.language, ...spec}, {scope, grant:entry.grant.grant})
    },
    async cacheIdentity(alias, {text,mood = 'default',selectionKey}) {
      const selected = await api.open(alias,{readOnly:true})
      if (!selected.available) throw failure(selected.diagnostics[0])
      const entry = entries.get(alias)
      if (!entry) throw failure('TTS_STALE')
      return tts().cacheIdentity({voice:entry.voice,text,mood,selectionKey,language:selected.language}, {scope,grant:entry.grant.grant})
    },
    async readCached(alias, {text,mood = 'default',selectionKey}, {signal,onLookup} = {}) {
      const selected = await api.open(alias,{readOnly:true})
      if (!selected.available) throw failure(selected.diagnostics[0])
      // Browser speech leaves no audio behind (a clip export has no voice for her).
      if (selected.browser) return null
      const entry = entries.get(alias)
      if (!entry) throw failure('TTS_STALE')
      return tts().readCached({voice:entry.voice,text,mood,selectionKey,language:selected.language}, {scope,grant:entry.grant.grant,signal,onLookup})
    },
    async synthesize(alias, {text,mood = 'default',selectionKey}, {signal} = {}) {
      const selected = await api.open(alias)
      if (!selected.available) throw failure(selected.diagnostics[0])
      const entry = entries.get(alias)
      if (!entry) throw failure('TTS_STALE')
      return tts().synthesize({voice:entry.voice,text,mood,selectionKey,language:selected.language}, {scope,grant:entry.grant.grant,signal})
    },
    refresh:clear,
    dispose() { if (disposed) return; disposed = true; offPresentation(); offTts?.(); clear(); listeners.clear() }
  }
  // A session's speech is created when the session starts (and again after a TTS change): its cast is known then.
  if (!onlyCached) queueMicrotask(() => void api.prewarmCast())
  return api
}
