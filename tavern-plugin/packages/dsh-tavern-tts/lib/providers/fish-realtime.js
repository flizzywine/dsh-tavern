// 云端通话 (Fish Realtime, realtime-1-mini; https://docs.fish.audio/api-reference/endpoint/websocket/realtime): one
// full-duplex voice session over a server WebSocket. The caller's audio goes in; the gateway decides when she speaks and
// when she is cut, and sends her speech and transcripts back. Billed per session second from `session.created` to close:
// the spend guard (spend.js) reserves it in chunks while the session runs and is settled with the seconds at the end.
// The key goes only into this connection's upgrade request.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { TtsError } from '../core.js'
import { createStreamLoudness } from '../loudness.js'

export const FISH_REALTIME_URL = 'wss://api.fish.audio/v1/realtime?model=realtime-1-mini'
export const FISH_REALTIME_USD_PER_SECOND = 1.2 / 3600
// Every event either side sends is at most 240 KiB, and the server echoes a session.update or an item back with its own
// fields: what we send keeps this much room.
export const FISH_REALTIME_EVENT_BYTES = 240 * 1024 - 8 * 1024
// Reserved ahead with the spend guard, a chunk at a time.
const RESERVE_SECONDS = 600
const usd = seconds => Math.ceil(seconds * FISH_REALTIME_USD_PER_SECOND * 1e6) / 1e6
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8')
// Closing the gateway sends: 4002 the key's spend limit was reached mid-session.
const CLOSE_CODES = {4002:'FISH_BILLING_REQUIRED'}
// `error` events that end a session before it starts.
const START_ERRORS = {no_free_session:'FISH_RATE_LIMITED', atd_unavailable:'SERVICE_OFFLINE'}

/**
 * Opens a session and resolves once the session has taken `session` (with `voice` as its speaking voice) and `items`
 * have been sent. `onEvent` gets every server event, and before an audio delta that moves her level, our own
 * {type:'dsh.loudness', loudness} (loudness.js: the gain that holds her to the voice target; 16-bit PCM output only). The
 * handle's `closed` resolves with {code, seconds, usd} however the session ends (close(), the server, the network).
 */
export async function openFishRealtime({key, voice, session, items = [], onEvent = () => {}, spend = null, Socket = globalThis.WebSocket,
  url = FISH_REALTIME_URL, now = Date.now, readyMs = 20000, purpose = 'Fish 云端通话', timers = {setInterval, clearInterval, setTimeout, clearTimeout}}) {
  const update = {type:'session.update', session:{...session, audio:{...session.audio, output:{...session.audio?.output, ...(voice ? {voice} : {})}}}}
  if (bytes(update) > FISH_REALTIME_EVENT_BYTES) throw new TtsError('REALTIME_SESSION_TOO_LARGE')
  const creates = items.map(item => ({type:'conversation.item.create', item}))
  if (creates.some(event => bytes(event) > FISH_REALTIME_EVENT_BYTES)) throw new TtsError('REALTIME_SESSION_TOO_LARGE')
  // 16-bit PCM at the session's rate (24000 Hz when the format names none, as the gateway does).
  const format = update.session.audio.output.format
  const meter = format?.type === 'audio/pcm' ? createStreamLoudness(format.rate ?? 24000) : null
  const reservations = []
  const reserve = async () => { if (spend) reservations.push((await spend.check({category:'other', purpose, estimatedUsd:usd(RESERVE_SECONDS)})).id) }
  await reserve()
  let createdAt = null, closedAt = null, updated = false, renew = null, timeout = null, settle
  const closed = new Promise(resolve => { settle = resolve })
  const socket = new Socket(url, {headers:{Authorization:'Bearer ' + key}})
  const send = event => { if (socket.readyState === 1) socket.send(JSON.stringify(event)) }
  const handle = {
    send,
    close() { if (socket.readyState < 2) socket.close(1000) },
    closed,
    seconds: () => createdAt === null ? 0 : Math.ceil(((closedAt ?? now()) - createdAt) / 1000),
  }
  const ready = new Promise((resolve, reject) => {
    const refuse = error => { reject(error); handle.close() }
    timeout = timers.setTimeout(() => refuse(new TtsError('TIMEOUT')), readyMs)
    socket.onopen = () => send(update)
    socket.onmessage = message => {
      let event
      try { event = JSON.parse(String(message.data)) } catch { return }
      if (event.type === 'session.created' && createdAt === null) {
        createdAt = now()
        renew = timers.setInterval(() => void reserve().catch(error => { onEvent({type:'dsh.spend_refused', code:error?.code || 'API_SPEND_REFUSED'}); handle.close() }), RESERVE_SECONDS * 1000)
      }
      if (event.type === 'error' && !updated) refuse(new TtsError(START_ERRORS[event.error?.code] || 'FISH_REQUEST_FAILED'))
      if (event.type === 'session.updated' && !updated) {
        updated = true
        for (const create of creates) send(create)
        timers.clearTimeout(timeout)
        resolve(handle)
      }
      if (meter && event.type === 'response.output_audio.delta' && event.delta) {
        const loudness = meter.add(Buffer.from(event.delta, 'base64'))
        if (loudness) onEvent({type:'dsh.loudness', loudness})
      }
      onEvent(event)
    }
    socket.onerror = () => refuse(new TtsError('SERVICE_OFFLINE'))
    socket.onclose = event => {
      closedAt = now()
      timers.clearInterval(renew); timers.clearTimeout(timeout)
      const code = CLOSE_CODES[event.code]
      if (!updated) reject(new TtsError(code || 'SERVICE_OFFLINE'))
      const seconds = handle.seconds()
      void account(spend, reservations, seconds).finally(() => settle({code:code || null, closeCode:event.code, seconds, usd:usd(seconds)}))
    }
  })
  return ready
}

// The seconds the session ran, settled against its reservations in order (later ones come back as 0). A guard without
// settle keeps its estimates, except that a session that never started releases them.
async function account(spend, reservations, seconds) {
  if (!spend) return
  let left = usd(seconds)
  for (const id of reservations) {
    const amount = Math.min(left, usd(RESERVE_SECONDS))
    left = Math.max(0, left - amount)
    try {
      if (spend.settle) await spend.settle(id, amount)
      else if (!amount) await spend.release(id)
    } catch { /* the ledger keeps its estimate */ }
  }
}

// The temporary voices this installation has asked the cloud for and not yet deleted, by title (journal file under the
// plugin's data directory): a crash between creating and deleting one leaves its title here, and the next start removes
// every voice with that title. Titles carry an installation tag, so another installation's voices are never touched.
export function createRealtimeVoiceJournal(file) {
  let chain = Promise.resolve()
  const read = async () => { try { const value = JSON.parse(await readFile(file, 'utf8')); return Array.isArray(value.titles) ? value.titles : [] } catch { return [] } }
  const write = async titles => { await mkdir(dirname(file), {recursive:true}); await writeFile(file + '.tmp', JSON.stringify({titles}) + '\n'); await rename(file + '.tmp', file) }
  const serial = work => { const next = chain.then(work); chain = next.catch(() => {}); return next }
  return {
    pending: read,
    add: title => serial(async () => write([...new Set([...await read(), title])])),
    remove: titles => serial(async () => { const left = (await read()).filter(title => !titles.includes(title)); await write(left) }),
  }
}
