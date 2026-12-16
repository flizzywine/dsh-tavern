import test from 'node:test'
import assert from 'node:assert/strict'
import {createAssetPackSpeech, likelyCastOrder, lentVoiceAlias, GENERAL_VOICE} from '../tavern-plugin/lib/domain/asset-pack-speech.js'
import {createTts} from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import {createServiceSettings, validateSettings} from '../tavern-plugin/packages/dsh-tavern-tts/src/settings.js'
import {PACK_ID} from './fixtures/asset-packs/pack.mjs'
import {fixture} from './helpers/stage-director-harness.mjs'
import {defaultAssetEngineSettings} from '../tavern-plugin/lib/domain/asset-engine-settings.js'
import {stageEnabledExtension} from './helpers/stage-enabled-settings.mjs'

// tts.reading(): no 通用声音 or 旁白 figure, 旁白配音 off
const noReading = () => ({general:{figure:null}, narrator:{enabled:false, figure:null}})
const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 25))) if (await check()) return
  assert.fail('timed out')
}

test('a session\'s speech warms every reference voice of the card\'s bound packs, one at a time, before any line, likeliest last', async t => {
  const spec = {name:'clone', language:'ja', defaultSource:'fish', sources:{fish:{kind:'reference-list', provider:'fish-audio', references:[{media:'b'.repeat(64), text:'参考', language:'ja'}]}}}
  const cloud = {name:'cloud', language:'ja', defaultSource:'fish', sources:{fish:{kind:'voice-id', provider:'fish-audio', voiceId:'x'}}}
  const row = (actorKey, packId, voiceSpec) => ({actorKey, ref:{packId, figureId:actorKey}, name:actorKey, enabled:true, figure:{voice:{voice:actorKey}}, voiceSpec})
  const rows = [row('f_ema', 'bound', spec), row('f_hiro', 'bound', spec), row('f_cloud', 'bound', cloud), row('f_global', 'global', spec)]
  const byKey = alias => rows.find(item => item.actorKey === alias)
  const opened = []
  const presentation = {
    extension:{...stageEnabledExtension({schemaVersion:1, assetBindings:{boundPackIds:['bound']}})},
    subscribe:() => () => {},
    figureRows:async () => rows,
    resolveName:async alias => { opened.push(alias); return {status:'resolved', ref:byKey(alias).ref} },
    resolveFigure:async ref => ({value:{enabled:true, voice:{voice:ref.figureId}, emotions:[]}, voiceSpec:byKey(ref.figureId).voiceSpec, revision:'r1'}),
  }
  let active = 0, peak = 0
  const warmed = [], prepared = []
  const tts = {apiVersion:1, subscribe:() => () => {}, reading:noReading,
    registerVoiceSource:({sourceId}) => ({source:sourceId, dispose() {}}),
    grantConsumer:() => ({grant:{}, dispose() {}}),
    async prewarm({voice}, options) { if (options.prepareOnly) { assert.equal(warmed.length, 0); prepared.push(voice.source); return } active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 10)); warmed.push(voice.source); active-- }}
  const speech = createAssetPackSpeech({presentation, getEngine:() => defaultAssetEngineSettings(), getTts:() => tts, getBinding:async () => ({serviceId:'local'}), scope:'dsh-browser'})
  t.after(() => speech.dispose())
  // Created at session start, it warms the cast by itself; prewarmCast() resolves after that run.
  await until(() => warmed.length === 2)
  await speech.prewarmCast()
  assert.deepEqual([...new Set(opened)], ['f_ema', 'f_hiro'], 'only reference voices of bound packs are opened; no other service is probed')
  // Every pool is read before any warm goes out; the worker warms the newest first, so the likeliest (here the first in the catalogue) goes last.
  assert.equal(prepared.length, 2)
  assert.equal(warmed.length, 2); assert.match(warmed[0], /f_hiro/); assert.match(warmed[1], /f_ema/)
  assert.equal(peak, 1, 'prewarms go out one at a time')
  // Her first line opens the same voice: it is already warm and is not sent again.
  assert.equal((await speech.open('f_ema')).available, true)
  await speech.prewarmCast()
  assert.equal(warmed.length, 2)
})

test('the cast warms in the order the recent story names its figures; again sends it once more; a warm the service refused is sent again', async t => {
  const spec = {name:'clone', language:'ja', defaultSource:'fish', sources:{fish:{kind:'reference-list', provider:'fish-audio', references:[{media:'b'.repeat(64), text:'参考', language:'ja'}]}}}
  const row = (actorKey, name, aliases = []) => ({actorKey, ref:{packId:'bound', figureId:actorKey}, name, aliases, enabled:true, figure:{voice:{voice:actorKey}}})
  const rows = [row('f_a', '艾玛'), row('f_b', '希罗', ['ヒロ']), row('f_c', '诺亚')]
  assert.deepEqual(likelyCastOrder(rows, '艾玛说了话。之后ヒロ来了。').map(r => r.actorKey), ['f_b', 'f_a', 'f_c'])
  assert.deepEqual(likelyCastOrder(rows, '').map(r => r.actorKey), ['f_a', 'f_b', 'f_c'])
  const presentation = {
    extension:{...stageEnabledExtension({schemaVersion:1, assetBindings:{boundPackIds:['bound']}})},
    subscribe:() => () => {},
    figureRows:async () => rows,
    resolveName:async alias => ({status:'resolved', ref:rows.find(r => r.actorKey === alias).ref}),
    resolveFigure:async ref => ({value:{enabled:true, voice:{voice:ref.figureId}, emotions:[]}, voiceSpec:spec, revision:'r1'}),
  }
  const warmed = []
  let refuse = true
  const tts = {apiVersion:1, subscribe:() => () => {}, reading:noReading,
    registerVoiceSource:({sourceId}) => ({source:sourceId, dispose() {}}),
    grantConsumer:() => ({grant:{}, dispose() {}}),
    async prewarm({voice}, options) {
      if (options.prepareOnly) return
      if (refuse) throw Object.assign(new Error('SERVICE_OFFLINE'), {code:'SERVICE_OFFLINE'})
      warmed.push(voice.source.split(':')[2])
    }}
  let text = '诺亚开口了。'
  const speech = createAssetPackSpeech({presentation, getEngine:() => defaultAssetEngineSettings(), getTts:() => tts, getBinding:async () => ({serviceId:'local'}), scope:'dsh-browser', recentText:() => text})
  t.after(() => speech.dispose())
  await speech.prewarmCast()
  assert.deepEqual(warmed, [], 'the service was off')
  // The worker is up now: her next open sends her warm again.
  refuse = false
  await speech.open('f_a')
  await speech.prewarmCast()
  // Her open re-sent hers; the cast run re-sends the others the service refused, the likeliest (诺亚, named) last.
  assert.deepEqual(warmed, ['f_a', 'f_b', 'f_c'])
  // The player is back after a pause and the story now names 希罗 last: the whole cast once more, 希罗 last.
  text = '诺亚走了，希罗来了。'
  warmed.length = 0
  await speech.prewarmCast({again:true})
  assert.deepEqual(warmed, ['f_a', 'f_c', 'f_b'])
})
// The session's cast over the real voice service, Fish adapter and service settings; only the HTTP server is a fake
// self-hosted Fish server (the local worker) recording /v1/info, /v1/warm and /v1/tts. No network, keys or audio.
const LOCAL = 'http://127.0.0.1:59884', CLOUD = 'https://api.fish.audio'
const CARD = PACK_ID, OTHER = '22222222-2222-4222-8222-222222222222'
// Each figure's reference clip has its own byte, so the fake server can tell whose pool a request carries.
const FIGURES = {a:{pack:CARD, byte:0x11}, seat:{pack:OTHER, byte:0x33}, recast:{pack:OTHER, byte:0x34}, general:{pack:OTHER, byte:0x44},
  narrator:{pack:OTHER, byte:0x55}, cloudy:{pack:OTHER, byte:0x66, voiceId:true}}
const hashOf = id => (Object.keys(FIGURES).indexOf(id) + 1).toString(16).padStart(2, '0').repeat(32)
const clipOf = hash => { const id = Object.keys(FIGURES).find(name => hashOf(name) === hash); return Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(64, FIGURES[id].byte)]) }
const specOf = id => FIGURES[id].voiceId
  ? {name:id, language:'ja', defaultSource:'id', sources:{id:{kind:'voice-id', provider:'fish-audio', serviceId:'fish-local', voiceId:'cloud-voice'}}}
  : {name:id, language:'ja', defaultSource:'local', sources:{local:{kind:'reference-list', provider:'fish-audio', serviceId:'fish-local', references:[{media:hashOf(id), text:'参考の台詞', language:'ja'}]}}}
const packs = Object.fromEntries([CARD, OTHER].map(packId => {
  const ids = Object.keys(FIGURES).filter(id => FIGURES[id].pack === packId)
  return [packId, {revision:'r-' + packId.slice(0, 4), manifest:{id:packId, voiceLibrary:{version:1, voices:Object.fromEntries(ids.map(id => [id, specOf(id)]))}},
    figures:Object.fromEntries(ids.map(id => [id, {id, name:id, enabled:true, voice:{voice:id}, emotions:[]}]))}]
}))
const seat = figureId => ({packId:FIGURES[figureId].pack, figureId})
const pointing = ({narrator = true} = {}) => ({general:{figure:seat('general')}, narrator:{enabled:narrator, figure:seat('narrator')}})

function fakeFish() {
  const log = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url), body = init.body ? Buffer.from(init.body) : null
    log.push({host:u.host, route:u.pathname, who:body ? Object.keys(FIGURES).filter(id => body.includes(Buffer.alloc(64, FIGURES[id].byte))) : []})
    if (u.pathname === '/v1/info') return Response.json({models:[{id:'drama-3', label:'Drama 3', billing:'free'}], capabilities:{prepareVoice:true, localSynthesis:true}, state:'ready', loaded:true})
    if (u.pathname === '/v1/warm') return new Response(JSON.stringify({voice:'k'}), {status:202})
    if (u.pathname === '/v1/tts') return new Response(Buffer.alloc(8820))
    return new Response(null, {status:404})
  }
  const routes = route => log.filter(row => row.route === route).map(row => row.who.join('+'))
  return {fetch, log, warmed:() => routes('/v1/warm'), spoken:() => routes('/v1/tts')}
}

// The voice service with one Fish service (id fish-local) at url; switchTo points the same service elsewhere.
function voiceService({url = LOCAL, reading = pointing()} = {}) {
  const server = fakeFish()
  const tts = createTts({profileId:'cast-warm', reading:() => reading})
  let settings = validateSettings({enabled:true, providers:[{id:'fish-local', kind:'fish-audio', label:'Fish', config:{url}}], voices:[], cacheMaxGB:1, cacheMaxAgeDays:30})
  const credentials = {resolve:async () => ({value:'fixture-token'}), describe:async () => ({configured:true, writable:true}), set:async () => {}, unset:async () => {}}
  const services = createServiceSettings({tts, get:() => settings, replace:async next => { settings = validateSettings(next) }, credentials:() => credentials, fetch:server.fetch})
  services.sync()
  const switchTo = next => { settings = validateSettings({...settings, providers:[{...settings.providers[0], config:{url:next}}]}); services.sync() }
  return {server, tts, switchTo, dispose:async () => { services.dispose(); await tts.dispose() }}
}
const library = {getPackSnapshot:async ({packId}) => packs[packId] || null, readMedia:async ({hash}) => ({bytes:clipOf(hash)})}

// A card binding CARD (its figure a); seats lends figures of OTHER, a pack the card does not use.
function cardSpeech(service, {seats = [], extension = stageEnabledExtension({schemaVersion:1, assetBindings:{boundPackIds:[CARD]}}), readOnly = false} = {}) {
  const rows = [{actorKey:'a', ref:seat('a'), name:'a', aliases:[], enabled:true, figure:packs[CARD].figures.a}]
  const presentation = {extension, subscribe:() => () => {}, figureRows:async () => rows,
    resolveName:async alias => { const row = rows.find(r => r.actorKey === alias); return row ? {status:'resolved', ref:row.ref} : {status:'unknown'} },
    resolveFigure:async ref => ({value:packs[ref.packId].figures[ref.figureId], voiceSpec:specOf(ref.figureId), revision:'r1'}),
    readReference:async (ref, revision, hash) => clipOf(hash)}
  return createAssetPackSpeech({presentation, getEngine:() => defaultAssetEngineSettings(), getTts:() => service.tts, getLibrary:() => library, scope:'dsh-browser', readOnly, leaseCast:() => seats})
}
const settle = ms => new Promise(resolve => setTimeout(resolve, ms))

test('a game\'s seats, 旁白 and 通用声音 warm with the session\'s cast before any line, each figure once, the first seat last', async t => {
  const service = voiceService()
  // a seat also named by 通用声音, a seat that is the card's own figure, a repeated seat, and a seat with a voice-ID voice
  const speech = cardSpeech(service, {seats:[seat('seat'), seat('general'), seat('a'), seat('cloudy'), seat('seat')]})
  t.after(async () => { speech.dispose(); await service.dispose() })
  await until(() => service.server.warmed().length === 4)
  await speech.prewarmCast(); await settle(50)
  // the worker warms the newest request first: the first seat is sent last
  assert.deepEqual(service.server.warmed(), ['narrator', 'a', 'general', 'seat'])
  assert.deepEqual(service.server.spoken(), [], 'warming synthesizes nothing')
  assert.ok(service.server.log.every(row => row.host === new URL(LOCAL).host))
  // A seat's line, then a 通用声音 line of the same figure: the second alias sends no warm of its own. (The service's first
  // answers change its capabilities, and so the voice's registration, once: a first line settles that.)
  await speech.synthesize('a', {text:'はじめまして'}); await settle(50)
  await speech.synthesize(lentVoiceAlias(seat('general')), {text:'こんにちは'}); await settle(50)
  const warms = service.server.warmed().length
  await speech.synthesize(GENERAL_VOICE, {text:'またね'}); await settle(50)
  assert.equal(service.server.warmed().length, warms)
  assert.deepEqual(service.server.spoken(), ['a', 'general', 'general'])
})

test('no cast warm with the card\'s voice off, 旁白 off, a cache-only speech, or a cloud service', async t => {
  const muted = voiceService(), card = cardSpeech(muted, {seats:[seat('seat')], extension:{schemaVersion:1, assetBindings:{boundPackIds:[CARD]}, stage:{enabled:true, switches:{voice:'off'}}}})
  const quiet = voiceService({reading:pointing({narrator:false})}), plain = cardSpeech(quiet, {seats:[seat('seat')]})
  const replay = voiceService(), cached = cardSpeech(replay, {seats:[seat('seat')], readOnly:true})
  const cloud = voiceService({url:CLOUD}), remote = cardSpeech(cloud, {seats:[seat('seat')]})
  t.after(async () => { for (const speech of [card, plain, cached, remote]) speech.dispose(); for (const service of [muted, quiet, replay, cloud]) await service.dispose() })
  await Promise.all([card.prewarmCast(), plain.prewarmCast(), cached.prewarmCast(), remote.prewarmCast()]); await settle(50)
  // (a local service is asked its /v1/info when it is set up, whoever speaks)
  assert.deepEqual(muted.server.log.filter(row => row.route !== '/v1/info'), [], 'the card\'s voice is off: no warm, no line')
  assert.deepEqual(quiet.server.warmed().sort(), ['a', 'general', 'seat'], '旁白 off is not warmed')
  assert.deepEqual(replay.server.warmed(), [], 'a cache-only speech never warms')
  assert.deepEqual(cloud.server.log, [], 'a cloud service gets no request at all: a warm costs nothing and sends nothing')
})
// The asset runtime (asset-runtime.js) over the same voice service: the seats a game lease picks (castLease, as
// getStageLeasePresentation passes them) and a voice service change, with no further request from the page.
async function stageSession(t, service) {
  const f = await fixture(() => assert.fail('no director'), {tts:service.tts})
  const own = f.services.get('assetLibrary'), base = own.getPackSnapshot
  own.getPackSnapshot = async args => args.packId === OTHER ? packs[OTHER] : base(args)
  own.readMedia = async ({hash}) => ({bytes:clipOf(hash)})
  t.after(async () => { await f.dispose(); await service.dispose() })
  return f
}

test('switching the voice service back to the local worker warms the session in play at once: its seats, 旁白 and 通用声音', async t => {
  const service = voiceService({url:CLOUD}), f = await stageSession(t, service)
  const other = await f.assets.consumer({...f.read(), sessionId:'other'}, 'http://localhost')
  await settle(5)
  const entry = await f.assets.consumer(f.read(), 'http://localhost')
  f.assets.castLease(entry, {'1号':seat('seat'), '2号':seat('cloudy'), '3号':seat('seat')})
  await entry.speech.prewarmCast(); await settle(50)
  assert.deepEqual(service.server.log, [], 'on the cloud nothing is sent for the cast')
  service.switchTo(LOCAL)
  await until(() => service.server.warmed().length === 3)
  await settle(100)
  assert.deepEqual(service.server.warmed(), ['general', 'narrator', 'seat'])
  assert.deepEqual(service.server.spoken(), [])
  assert.equal(other.speech, null, 'a session not in play waits for its own next request')
  // a seat recast: only the new figure is warmed; the same roster again (any order, a repeated seat) sends nothing
  f.assets.castLease(entry, {'1号':seat('recast'), '2号':seat('cloudy')})
  await until(() => service.server.warmed().length === 4)
  f.assets.castLease(entry, {'2号':seat('cloudy'), '1号':seat('recast'), '3号':seat('recast')})
  await entry.speech.prewarmCast(); await settle(50)
  assert.deepEqual(service.server.warmed(), ['general', 'narrator', 'seat', 'recast'])
})

test('a service change while the player has been away five minutes warms nothing until the session is used again', async t => {
  const service = voiceService({url:CLOUD}), f = await stageSession(t, service)
  let clock = Date.now()
  t.mock.method(Date, 'now', () => clock)
  const entry = await f.assets.consumer(f.read(), 'http://localhost')
  f.assets.castLease(entry, {'1号':seat('seat')})
  clock += 6 * 60 * 1000
  service.switchTo(LOCAL); await settle(150)
  assert.deepEqual(service.server.warmed(), [])
  assert.equal(entry.speech, null)
  const back = await f.assets.consumer(f.read(), 'http://localhost')
  await until(() => service.server.warmed().length === 3)
  await back.speech.prewarmCast(); await settle(50)
  assert.deepEqual(service.server.warmed().sort(), ['general', 'narrator', 'seat'], 'back: one run, each figure once')
})