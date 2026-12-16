import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createFishAudioAdapter } from '../src/providers/fish-audio.js'
import { createRealtimeVoiceJournal, FISH_REALTIME_URL } from '../src/providers/fish-realtime.js'
import { createTts } from '../src/service.js'
import { createServiceSettings } from '../src/settings.js'
import { hash } from '../src/core.js'
import { pcmWav } from '../src/providers/audio.js'
import { VOICE_TARGET_LUFS, VOICE_TRUE_PEAK_DBTP } from '../src/loudness.js'
import { providerConfig } from '../src/providers/params.js'

const cloud = {kind:'fish-audio', config:{url:'https://api.fish.audio'}}
const VOICE = 'a'.repeat(32)
const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers:{'Content-Type':'application/json'}})

// The Fish Realtime gateway as a client sees it: session.created on connect, session.updated for each update.
function gateway() {
  const sockets = []
  class Socket {
    constructor(url, options) {
      this.url = url; this.options = options; this.readyState = 0; this.sent = []; sockets.push(this)
      setTimeout(() => { this.readyState = 1; this.onopen?.(); this.emit({type:'session.created'}) })
    }
    emit(event) { this.onmessage?.({data:JSON.stringify(event)}) }
    send(data) {
      const event = JSON.parse(data); this.sent.push(event)
      if (event.type === 'session.update') setTimeout(() => this.emit({type:'session.updated', session:event.session}))
    }
    close(code = 1000) { if (this.readyState > 1) return; this.readyState = 3; setTimeout(() => this.onclose?.({code})) }
  }
  return {Socket, sockets}
}
function cloudFetch({credit = '2.43'} = {}) {
  const requests = []
  const fetch = async (url, init = {}) => {
    const {pathname, searchParams} = new URL(url)
    requests.push({method:init.method || 'GET', pathname, search:searchParams, body:init.body, auth:init.headers?.Authorization})
    if (pathname === '/wallet/self/api-credit') return json({credit})
    if (pathname === '/model' && init.method === 'POST') return json({_id:VOICE, state:'trained'}, 201)
    if (pathname === '/model') return json({items:[{_id:'b'.repeat(32), title:'dsh-call-tag-1'}, {_id:'c'.repeat(32), title:'someone else'}], has_more:false})
    if (init.method === 'DELETE') return new Response(null, {status:204})
    return json({}, 404)
  }
  return {fetch, requests}
}
function ledger() {
  const rows = []
  return {rows, spend:{async check(request) { rows.push(['check', request]); return {id:'r' + rows.length} }, async settle(id, usd) { rows.push(['settle', id, usd]) }, async release(id) { rows.push(['release', id]) }}}
}
const references = [{bytes:Buffer.from('one'), promptText:'うん。'}, {bytes:Buffer.from('two'), promptText:'どうしたの？'}]

test('a realtime session clones her references into a temporary private voice, speaks with it and deletes it when it ends', async () => {
  const {fetch, requests} = cloudFetch(), {Socket, sockets} = gateway(), {rows, spend} = ledger()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fish-realtime-')), file = createRealtimeVoiceJournal(path.join(dir, 'voices.json'))
  // The session closes before its asynchronous cloud deletion and journal write finish.
  const removed = Promise.withResolvers()
  const journal = {...file, remove: titles => file.remove(titles).then(removed.resolve, removed.reject)}
  const events = []
  const adapter = createFishAudioAdapter({fetch, Socket, loadSpend:async () => spend})
  const handle = await adapter.realtime(cloud, {key:'secret'}, {voice:{references}, title:'dsh-call-tag-1', journal,
    session:{type:'realtime', instructions:'你是青岚。', audio:{output:{format:{type:'audio/pcm', rate:24000}}}, fish:{language:'ja'}},
    items:[{type:'message', role:'system', content:[{type:'input_text', text:'手机记录'}]}], onEvent:event => events.push(event.type)})
  const created = requests.find(row => row.method === 'POST')
  assert.equal(created.pathname, '/model')
  assert.equal(created.body.get('visibility'), 'private')
  assert.equal(created.body.get('train_mode'), 'fast')
  assert.equal(created.body.get('title'), 'dsh-call-tag-1')
  assert.deepEqual(created.body.getAll('texts'), ['うん。', 'どうしたの？'])
  assert.equal(created.body.getAll('voices').length, 2)
  assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'voices.json'), 'utf8')).titles, ['dsh-call-tag-1'])
  const [socket] = sockets
  assert.equal(socket.url, FISH_REALTIME_URL)
  assert.equal(socket.options.headers.Authorization, 'Bearer secret')
  const [update, item] = socket.sent
  assert.equal(update.type, 'session.update')
  assert.equal(update.session.audio.output.voice, VOICE)
  assert.deepEqual(update.session.audio.output.format, {type:'audio/pcm', rate:24000})
  assert.equal(item.type, 'conversation.item.create')
  assert.deepEqual(events, ['session.created', 'session.updated'])
  assert.equal(rows[0][0], 'check')
  assert.equal(rows[0][1].category, 'other')
  handle.close()
  const closed = await handle.closed
  assert.equal(closed.code, null)
  await removed.promise
  assert.ok(requests.some(row => row.method === 'DELETE' && row.pathname === '/model/' + VOICE), 'the voice is deleted')
  assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'voices.json'), 'utf8')).titles, [])
  // A session second is billed at $1.20 an hour; the reservation is settled with what the session ran.
  assert.deepEqual(rows.at(-1), ['settle', 'r1', Math.ceil(closed.seconds * 1.2 / 3600 * 1e6) / 1e6])
  assert.ok(requests.every(row => row.auth === 'Bearer secret'))
})

test('a Fish voice ID speaks as it is, without a temporary voice', async () => {
  const {fetch, requests} = cloudFetch(), {Socket, sockets} = gateway()
  const handle = await createFishAudioAdapter({fetch, Socket, loadSpend:async () => null}).realtime(cloud, {key:'secret'}, {voice:{id:'d'.repeat(32)}, title:'t', session:{type:'realtime'}})
  assert.equal(sockets[0].sent[0].session.audio.output.voice, 'd'.repeat(32))
  handle.close(); await handle.closed
  assert.ok(!requests.some(row => row.method === 'POST' || row.method === 'DELETE'))
})

test('no credit left refuses the call before a session is billed, and the voice made for it goes', async () => {
  const {fetch, requests} = cloudFetch({credit:'0'}), {Socket, sockets} = gateway()
  await assert.rejects(createFishAudioAdapter({fetch, Socket, loadSpend:async () => null}).realtime(cloud, {key:'secret'}, {voice:{references}, title:'t', session:{type:'realtime'}}), {code:'FISH_BILLING_REQUIRED'})
  assert.equal(sockets.length, 0)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(requests.some(row => row.method === 'DELETE' && row.pathname === '/model/' + VOICE))
})

test('the spend limit closing the session mid-call says so; a refused reservation opens nothing', async () => {
  const {fetch} = cloudFetch(), {Socket, sockets} = gateway()
  const handle = await createFishAudioAdapter({fetch, Socket, loadSpend:async () => null}).realtime(cloud, {key:'secret'}, {voice:{id:VOICE}, title:'t', session:{type:'realtime'}})
  sockets[0].close(4002)
  assert.equal((await handle.closed).code, 'FISH_BILLING_REQUIRED')
  const refusing = {async check() { throw Object.assign(new Error('limit'), {code:'API_SPEND_DAILY_LIMIT'}) }}
  await assert.rejects(createFishAudioAdapter({fetch, Socket, loadSpend:async () => refusing}).realtime(cloud, {key:'secret'}, {voice:{id:VOICE}, title:'t', session:{type:'realtime'}}), {code:'API_SPEND_DAILY_LIMIT'})
  assert.equal(sockets.length, 1)
})

test('her streamed voice is measured as it comes and held to the voice target, as every synthesized line is', async () => {
  const {fetch} = cloudFetch(), {Socket, sockets} = gateway(), seen = []
  const handle = await createFishAudioAdapter({fetch, Socket, loadSpend:async () => null}).realtime(cloud, {key:'secret'}, {voice:{id:VOICE}, title:'t',
    session:{type:'realtime', audio:{output:{format:{type:'audio/pcm', rate:24000}}}}, onEvent:event => seen.push(event)})
  // A steady, hot tone (peaks at 0.9) sent as Fish sends speech: 0.1 s deltas of 16-bit PCM, 3 s in all.
  const delta = start => { const pcm = Buffer.alloc(4800); for (let i = 0; i < 2400; i++) pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * (start + i) / 24000) * 0.9 * 32767), i * 2); return pcm.toString('base64') }
  for (let k = 0; k < 30; k++) sockets[0].emit({type:'response.output_audio.delta', response_id:'r1', delta:delta(k * 2400)})
  const types = seen.map(event => event.type), measured = seen.filter(event => event.type === 'dsh.loudness')
  // First measured at half a second of her speech, before the delta that completes it; a steady level is not re-sent.
  assert.equal(measured.length, 1)
  assert.equal(types.indexOf('dsh.loudness'), types.indexOf('response.output_audio.delta') + 4)
  const {loudness} = measured[0]
  assert.equal(loudness.targetLufs, VOICE_TARGET_LUFS)
  assert.ok(loudness.gainDb < 0 && loudness.truePeak > -1.5, 'a voice over the peak ceiling is turned down')
  assert.equal(loudness.gainDb, Math.min(VOICE_TARGET_LUFS - loudness.lufs, VOICE_TRUE_PEAK_DBTP - loudness.truePeak))
  handle.close()
})

test('an instructions text too large for one session event is refused before connecting', async () => {
  const {fetch} = cloudFetch(), {Socket, sockets} = gateway()
  await assert.rejects(createFishAudioAdapter({fetch, Socket, loadSpend:async () => null}).realtime(cloud, {key:'secret'}, {voice:{id:VOICE}, title:'t', session:{type:'realtime', instructions:'字'.repeat(90000)}}), {code:'REALTIME_SESSION_TOO_LARGE'})
  assert.equal(sockets.length, 0)
})

test('a voice session runs on the service that offers sessions, with the voice its figure speaks with on the stage', async () => {
  const tts = createTts({profileId:'test'}), audio = pcmWav(Buffer.alloc(100, 1)), asked = []
  const voices = [
    {schemaVersion:1, id:'ref', label:'Ref', enabled:true, kind:'reference', languages:['ja'], params:{}, references:[{sha256:hash(audio), transcript:'うん。', language:'ja'}]},
    {schemaVersion:1, id:'lib', label:'Lib', enabled:true, kind:'fish-audio', languages:['ja'], params:{referenceId:VOICE}},
    {schemaVersion:1, id:'az', label:'Azure', enabled:true, kind:'azure', languages:['ja'], params:{voiceName:'ja-JP-NanamiNeural'}},
  ]
  const open = async source => {
    const {grant} = tts.grantConsumer({source, principal:'user', scope:'card'})
    return tts.realtime({voice:{source, id:source}, language:'ja', session:{type:'realtime'}}, {grant, scope:'card'})
  }
  // Her stage voice is a local Fish-protocol worker; the cloud service only runs sessions.
  tts.registerProvider('test', {id:'local', kind:'fish-audio', revision:'one', capabilities:{voiceKinds:['fish-audio', 'reference'], referenceInput:['bytes-v1', 'bytes-list-v1']}, synthesize:async () => Buffer.alloc(0)})
  tts.registerProvider('test', {id:'az', kind:'azure', revision:'one', capabilities:{}, synthesize:async () => Buffer.alloc(0)})
  for (const voice of voices) tts.registerVoiceSource({owner:'consumer', sourceId:voice.id, revision:'one', voices:[voice], bindings:{[voice.id]:voice.kind === 'azure' ? 'az' : 'local'}, readReference:async () => audio})
  const call = async source => { const {grant} = tts.grantConsumer({source, principal:'user', scope:'card'}); return tts.realtimeCall({voice:{source, id:source}, language:'ja'}, {grant, scope:'card'}) }
  await assert.rejects(open('ref'), {code:'SERVICE_REQUIRED'})
  assert.equal(tts.realtimeOffered(), false)
  assert.equal(await call('ref'), false, 'no service runs sessions: her calls are the phone\'s own')
  tts.registerProvider('test', {id:'cloud', kind:'fish-audio', revision:'one', capabilities:{}, synthesize:async () => Buffer.alloc(0), realtime:async spec => { asked.push(spec); return {} }})
  assert.equal(tts.realtimeOffered(), true)
  // A voice a session can take calls through it; one it cannot (a preset of another service) calls as before.
  assert.deepEqual([await call('ref'), await call('lib'), await call('az')], [true, true, false])
  await open('ref'); await open('lib')
  assert.deepEqual(asked[0].voice.references.map(row => [Buffer.from(row.bytes).equals(audio), row.promptText]), [[true, 'うん。']])
  assert.deepEqual(asked[1].voice, {id:VOICE})
  assert.deepEqual(asked[0].session, {type:'realtime'})
  await assert.rejects(open('az'), {code:'REFERENCE_UNSUPPORTED'})
  await tts.dispose()
})

test('a Fish service switched to a local Drama 3 worker runs its sessions on the cloud with the cloud pair it last used', async t => {
  const refs = new Map([['DSH_TAVERN_TTS_FISH_KEY', 'local-token'], ['DSH_TAVERN_TTS_FISH_RECENT', JSON.stringify([
    {id:'l', url:'http://127.0.0.1:9884', key:'local-token', usedAt:2}, {id:'c', url:'https://api.fish.audio', key:'cloud-key-1234', usedAt:1}])]])
  const credentials = {resolve:async ref => refs.has(ref) ? {value:refs.get(ref)} : undefined, set:async (ref, value) => refs.set(ref, value), unset:async ref => refs.delete(ref), describe:async ref => ({configured:refs.has(ref), writable:true})}
  const {fetch, requests} = cloudFetch({credit:'0'}), ports = []
  let settings = {enabled:true, providers:[{id:'fish', kind:'fish-audio', label:'Fish', config:{url:'http://127.0.0.1:9884', calls:'realtime'}}], voices:[], cacheMaxGB:1, cacheMaxAgeDays:30}
  const services = createServiceSettings({get:() => settings, replace:async value => { settings = value }, credentials:() => credentials, fetch: async (url, init) => String(url).startsWith('http://127.0.0.1') ? json({models:[], capabilities:{}}) : fetch(url, init),
    tts:{registerVoiceSource:() => ({dispose() {}}), registerProvider:(owner, port) => { ports.push(port); return () => {} }, providerVoiceSources:() => [], listServiceVoices:() => [], exportVoicePresets:() => []}})
  t.after(() => services.dispose())
  await services.sync?.()
  const port = ports.find(row => row.id === 'fish')
  assert.ok(port?.realtime, 'the service offers sessions')
  await assert.rejects(port.realtime({voice:{references}, session:{type:'realtime'}}), {code:'FISH_BILLING_REQUIRED'})
  const cloud = requests.filter(row => row.pathname !== '/v1/info')
  assert.ok(cloud.length >= 2)
  assert.ok(cloud.every(row => row.auth === 'Bearer cloud-key-1234'), 'the cloud pair, never the local token')
})

test('a Fish service runs sessions only when its 手机通话 is Fish 云端通话, and the switch leaves its lines\' identity alone', async t => {
  const refs = new Map([['DSH_TAVERN_TTS_FISH_KEY', 'cloud-key']])
  const credentials = {resolve:async ref => refs.has(ref) ? {value:refs.get(ref)} : undefined, set:async (ref, value) => refs.set(ref, value), unset:async ref => refs.delete(ref), describe:async ref => ({configured:refs.has(ref), writable:true})}
  const {fetch} = cloudFetch(), ports = []
  const fish = calls => ({id:'fish', kind:'fish-audio', label:'Fish', config:{url:'https://api.fish.audio', defaultModel:'s2-pro', ...(calls ? {calls} : {})}})
  let settings = {enabled:true, providers:[fish()], voices:[], cacheMaxGB:1, cacheMaxAgeDays:30}
  const services = createServiceSettings({get:() => settings, replace:async value => { settings = value }, credentials:() => credentials, fetch,
    tts:{registerVoiceSource:() => ({dispose() {}}), registerProvider:(owner, port) => { ports.push(port); return () => {} }, providerVoiceSources:() => [], listServiceVoices:() => [], exportVoicePresets:() => []}})
  t.after(() => services.dispose())
  await services.sync?.()
  const before = ports.at(-1)
  assert.equal(before.realtime, undefined, 'unset: the phone hears and speaks on its own')
  settings = {...settings, providers:[fish('realtime')]}
  await services.sync?.()
  const after = ports.at(-1)
  assert.notEqual(after, before)
  assert.equal(typeof after.realtime, 'function')
  assert.equal(after.revision, before.revision, 'cached lines stay cached')
  assert.throws(() => providerConfig('fish-audio', {calls:'always'}), /手机通话/)
})

test('leftover temporary voices are found by their title prefix and only those are deleted', async () => {
  const {fetch, requests} = cloudFetch()
  assert.equal(await createFishAudioAdapter({fetch}).sweepVoices(cloud, {key:'secret'}, 'dsh-call-tag-'), 1)
  assert.deepEqual(requests.filter(row => row.method === 'DELETE').map(row => row.pathname), ['/model/' + 'b'.repeat(32)])
  assert.equal(requests[0].search.get('self'), 'true')
})
