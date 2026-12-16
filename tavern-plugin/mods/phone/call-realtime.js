// 云端通话 (the 语音后端's Fish service set to 手机通话 = Fish 云端通话): one call's line to a full-duplex voice session (the voice plugin's Tts.realtime,
// Fish Realtime). The session hears the player, decides when she speaks and when she is cut (backchannels included), and
// speaks with her voice; the page streams the microphone in and plays her audio as it arrives. This file turns the
// session's events into the page's - a numbered queue the page long-polls - and into the call's record: the player's
// words as the session transcribes them, hers as far as the page's audio clock says she was heard.

// The page sends 16 kHz PCM (its microphone frames); she comes back as 24 kHz PCM.
export const REALTIME_INPUT_RATE = 16000, REALTIME_OUTPUT_RATE = 24000
// Room for one instructions text or one history item in a session event (the server echoes each, 240 KiB at most).
const EVENT_TEXT_BYTES = 200 * 1024
// Events kept for a page that stopped asking (her audio is about 12 events a second).
const QUEUE_LIMIT = 3000
const utf8 = value => Buffer.byteLength(String(value || ''), 'utf8')

// Text cut at line ends into pieces of at most `max` UTF-8 bytes (a line longer than that is cut by characters).
export function textChunks(text, max = EVENT_TEXT_BYTES) {
  const out = []
  let current = null, size = 0
  for (const line of String(text).split('\n')) {
    for (let rest = line; ;) {
      let piece = rest
      while (utf8(piece) > max) piece = piece.slice(0, Math.floor(piece.length * 0.9))
      const bytes = utf8(piece)
      if (current !== null && size + 1 + bytes > max) { out.push(current); current = null }
      if (current === null) { current = piece; size = bytes } else { current += '\n' + piece; size += 1 + bytes }
      rest = rest.slice(piece.length)
      if (!rest) break
    }
  }
  if (current) out.push(current)
  return out
}

// The call's sections that are history rather than instructions: the story's phone records (earlier calls and messages).
const HISTORY_SECTIONS = new Set(['phone-records'])

/** The session's setup from the call's request (callRequest with `speech`): its sections, in order, as instructions
 * while they fit one session event; the earlier calls and messages, and whatever does not fit (the latest story grows
 * with the story), follow as system conversation items. `language`: her voice language, the language she speaks in. */
export function realtimeSession({sections}, language, hearing = 'zh') {
  const kept = [], rest = []
  for (const {name, text} of sections) {
    if (!rest.length && !HISTORY_SECTIONS.has(name) && utf8([...kept, text].join('\n\n')) <= EVENT_TEXT_BYTES) kept.push(text)
    else rest.push(text)
  }
  return {
    session:{type:'realtime', instructions:kept.join('\n\n'),
      audio:{input:{format:{type:'audio/pcm', rate:REALTIME_INPUT_RATE}, turn_detection:{type:'semantic_vad', eagerness:'auto'}, transcription:{language:hearing}},
        output:{format:{type:'audio/pcm', rate:REALTIME_OUTPUT_RATE}}},
      fish:{language, thinking:true}},
    items:rest.flatMap(text => textChunks(text)).map(text => ({type:'message', role:'system', content:[{type:'input_text', text}]})),
  }
}

/**
 * One call's realtime line. `open(spec)` opens the session (spec: {session, items, onEvent}); `call` is the call record
 * being kept (its `lines`), `persist` stores it. Everything the page needs comes through `events`.
 */
export function createRealtimeLine({open, call, persist, mood = 'default', now = Date.now, clock = () => performance.now(), compact = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max)}) {
  const queue = [], waiters = new Set(), replies = new Map(), players = new Map()
  let seq = 0, handle = null, closed = false, ended = null, current = null, stoppedAt = null, billed = null
  const record = {model:'realtime-1-mini', seconds:null, usd:null, replies:{}}
  function push(event) {
    queue.push({seq:++seq, ...event})
    if (queue.length > QUEUE_LIMIT) queue.splice(0, queue.length - QUEUE_LIMIT)
    for (const wake of waiters) wake()
    waiters.clear()
  }
  function end(code) {
    if (ended) return
    ended = code
    push({type:'end', code})
  }
  // Her reply stands in the record where it began; what of it was heard comes with the page's receipt.
  function reply(id) {
    if (!replies.has(id)) {
      const line = {role:'contact', segments:[], at:now()}
      replies.set(id, {id, phrases:[], status:null, line})
      call.lines.push(line)
    }
    return replies.get(id)
  }
  function onEvent(event) {
    switch (event.type) {
      case 'input_audio_buffer.speech_started': push({type:'speech', item:event.item_id}); break
      case 'input_audio_buffer.speech_stopped': stoppedAt = clock(); push({type:'stopped', item:event.item_id}); break
      // The player's turn stands in the record from its commit; its words come when the session has transcribed them.
      case 'input_audio_buffer.committed': {
        const line = {role:'player', text:'', at:now()}
        players.set(event.item_id, line); call.lines.push(line)
        break
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const line = players.get(event.item_id), text = compact(event.transcript, 1200)
        if (!line) break
        line.text = text
        if (text) { push({type:'player', item:event.item_id, text}); void persist() }
        break
      }
      case 'response.created': current = reply(event.response?.id || 'r' + seq).id; record.replies[current] = {}; push({type:'reply', id:current}); break
      case 'response.output_audio_transcript.delta': {
        const id = event.response_id || current
        if (!id || !event.delta) break
        reply(id).phrases.push(event.delta)
        push({type:'text', id, text:event.delta})
        break
      }
      case 'response.output_audio.delta': {
        const id = event.response_id || current
        if (!id || !event.delta) break
        const timing = record.replies[id] ||= {}
        if (timing.stopToAudioMs === undefined && stoppedAt !== null) timing.stopToAudioMs = Math.round(clock() - stoppedAt)
        push({type:'audio', id, audio:event.delta})
        break
      }
      case 'response.done': {
        const id = event.response?.id || current, status = event.response?.status || 'completed'
        if (id) { reply(id).status = status; (record.replies[id] ||= {}).status = status }
        stoppedAt = null
        push({type:'done', id, status, reason:event.response?.status_details?.reason || null})
        break
      }
      // Her level, held to the voice target like every synthesized line (the page sets the gain her audio plays at).
      case 'dsh.loudness': {
        const {lufs, truePeak, gainDb, gain} = event.loudness
        record.loudness = {lufs:Math.round(lufs * 10) / 10, truePeak:Math.round(truePeak * 10) / 10, gainDb:Math.round(gainDb * 10) / 10}
        push({type:'loudness', gain})
        break
      }
      case 'dsh.spend_refused': end(event.code); break
      case 'error': push({type:'notice', code:String(event.error?.code || 'error')}); break
    }
  }
  return {
    record: () => structuredClone(record),
    /** Opens the session (while she rings); the page is told `ready`, or `end` with why it could not. */
    async connect(spec) {
      try {
        handle = await open({...spec, onEvent})
        if (closed) { handle.close(); return }
        push({type:'ready'})
        void handle.closed.then(result => { billed = result; record.seconds = result.seconds; record.usd = result.usd; if (!closed) end(result.code || 'CLOSED') })
      } catch (error) { end(String(error?.code || 'FAILED')) }
    },
    /** She picked up: she speaks first, as one answering the phone. */
    answer(cue) {
      if (!handle || closed || call.lines.some(line => line.cue)) return false
      call.lines.push({role:'player', text:cue, at:now(), cue:true})
      handle.send({type:'conversation.item.create', item:{type:'message', role:'system', content:[{type:'input_text', text:cue}]}})
      handle.send({type:'response.create'})
      return true
    },
    /** The player's microphone: base64 16-bit PCM at REALTIME_INPUT_RATE, in order. */
    audio(audio) { if (handle && !closed) handle.send({type:'input_audio_buffer.append', audio}) },
    /** The page's receipt for one reply: the first `count` phrases were heard (the page reveals a phrase only as her
     * audio plays); `interrupted` when the player cut her. `timing` - the page's measures, numbers only. */
    heard({id, count, interrupted = false, timing = {}}) {
      const row = replies.get(id)
      if (!row || !Number.isSafeInteger(count) || count < 0 || count > row.phrases.length) throw Object.assign(new Error('Invalid playback receipt'), {code:'INVALID_INPUT'})
      Object.assign(record.replies[id] ||= {}, Object.fromEntries(Object.entries(timing).filter(([key, value]) => ['stopToAudibleMs', 'outputLatencyMs'].includes(key) && Number.isFinite(value)).map(([key, value]) => [key, Math.round(value)])))
      const say = row.phrases.slice(0, count).join('')
      // Her caption is her words as she said them (the session gives no subtitle of its own).
      row.line.segments = say ? [{say, sub:say, mood}] : []
      if (interrupted || count < row.phrases.length) row.line.interrupted = true
      else delete row.line.interrupted
      return {accepted:true}
    },
    /** Events after `after`, waiting up to `waitMs` for one. `ended`: the session is over (why). */
    async events({after = 0, waitMs = 0}) {
      while (queue.length && queue[0].seq <= after) queue.shift()
      if (!queue.length && !ended && waitMs > 0) await new Promise(resolve => { const timer = setTimeout(resolve, Math.min(waitMs, 15000)); waiters.add(() => { clearTimeout(timer); resolve() }) })
      return {events:queue.filter(row => row.seq > after), ended}
    },
    async close() {
      closed = true
      for (const wake of waiters) wake()
      waiters.clear()
      if (!handle) return
      handle.close()
      const result = billed || await handle.closed
      record.seconds = result.seconds; record.usd = result.usd
    },
  }
}
