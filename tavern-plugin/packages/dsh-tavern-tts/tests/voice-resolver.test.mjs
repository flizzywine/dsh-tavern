// A source whose service is not set up stays silent (SERVICE_REQUIRED); nothing switches to the browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { createTts } from '../src/service.js'
import { validateVoiceSpec, activeSourceId } from '../src/shared/voice-schema.js'
import { resolveVoiceSpec } from '../src/voice-resolver.js'
import { pcmWav } from '../src/providers/audio.js'

const voice = {defaultSource:'cloud',sources:{cloud:{provider:'fish-audio',kind:'voice-id',voiceId:'akane'}}}, binding = {voice:'akane'}
const fish = (id, extra = {}) => ({id,kind:'fish-audio',revision:'one',capabilities:{paid:false},health:async () => ({state:'ready'}),catalog:async () => [],synthesize:async () => pcmWav(Buffer.alloc(64,1)),...extra})

test('a source with no service set up for it is silent with SERVICE_REQUIRED, live and read-only', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  for (const readOnly of [false, true]) {
    assert.deepEqual(await tts.resolveVoiceService({voice,binding},{readOnly}),{effective:null,issues:[{code:'SERVICE_REQUIRED'}]})
  }
  assert.equal(tts.pendingCount(),0)
  // Only the service the settings name for portable IDs (portable) speaks one, never another by address.
  tts.registerProvider('test',{...fish('qwen'),kind:'qwen'})
  assert.deepEqual((await tts.resolveVoiceService({voice,binding})).issues,[{code:'SERVICE_REQUIRED'}])
  tts.registerProvider('test',fish('cloud',{endpoint:'https://api.fish.audio',portable:() => true}))
  assert.equal((await tts.resolveVoiceService({voice,binding})).effective.serviceId,'cloud')
  // A source not set up yet still says what it lacks.
  assert.deepEqual(await tts.resolveVoiceService({voice:{defaultSource:'cloud',sources:{cloud:{provider:'fish-audio',kind:'voice-id'}}},binding}),{effective:null,issues:[{code:'VOICE_UNSET'}]})
})

// A source names its own service instance; ids differ from labels on purpose.
test('a source speaks through its own serviceId, else the sole compatible service; several unnamed is SERVICE_REQUIRED', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  const cloned = id => ({defaultSource:'clone',sources:{clone:{provider:'fish-audio',kind:'voice-id',voiceId:'akane',...(id ? {serviceId:id} : {})}}})
  tts.registerProvider('test',fish('svc-a',{label:'Fish Audio'}))
  // An explicitly bound Fish ID does not switch services.
  assert.equal((await tts.resolveVoiceService({voice:cloned('svc-gone'),binding})).effective,null)
  tts.registerProvider('test',fish('svc-b',{label:'Fish Audio（本地）'}))
  assert.equal((await tts.resolveVoiceService({voice:cloned('svc-b'),binding})).effective.serviceId,'svc-b')
  assert.equal(tts.chooseService(cloned('svc-b').sources.clone,await tts.listServices()).id,'svc-b')
  assert.deepEqual(await tts.resolveVoiceService({voice:cloned(),binding}),{effective:null,issues:[{code:'SERVICE_REQUIRED'}]})
  assert.equal(tts.chooseService(cloned().sources.clone,await tts.listServices()),undefined)
})

// A voice keeps a source per service and way (a Drama 3 clone and a Fish 声音库 voice); it speaks with the one it last saved
// (defaultSource), a figure's own choice over it, and none at all for 不配音.
test('a voice with a source per service speaks with its saved one, through that source\'s service', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  tts.registerProvider('test',fish('fish',{label:'Fish Audio'}))
  tts.registerProvider('test',fish('fish-local',{label:'本地 Drama3'}))
  const both = defaultSource => ({name:'两种做法',language:'zh',defaultSource,sources:{
    fish:{kind:'voice-id',provider:'fish-audio',serviceId:'fish',voiceId:'0f1e2d3c4b5a69788796a5b4c3d2e1f0'},
    'fish-local':{kind:'reference-list',provider:'fish-audio',serviceId:'fish-local',references:[{media:'a'.repeat(64),text:'你好',language:'zh'}]}}})
  for (const [defaultSource, serviceId, kind] of [['fish-local','fish-local','reference'],['fish','fish','fish-audio'],['fish-local','fish-local','reference']]) {
    const v = validateVoiceSpec(both(defaultSource))
    assert.equal((await tts.resolveVoiceService({voice:v,binding},{readOnly:true})).effective.serviceId,serviceId)
    const spec = resolveVoiceSpec({voice:v,binding})
    assert.deepEqual([spec.effective.sourceId,spec.effective.voice.kind],[defaultSource,kind])
  }
  assert.equal(resolveVoiceSpec({voice:both('fish-local'),binding:{voice:'both',source:'fish'}}).effective.voice.params.referenceId,'0f1e2d3c4b5a69788796a5b4c3d2e1f0')
  assert.deepEqual(resolveVoiceSpec({voice:both('fish'),binding:{source:null}}),{effective:null,issues:[]})
  assert.equal(activeSourceId(both('fish'),{voice:'both'}),'fish')
})

test('portable Fish IDs default to the official endpoint and never use a local endpoint implicitly', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  tts.registerProvider('test',fish('local',{endpoint:'http://127.0.0.1:9884'}))
  const resolve = () => tts.resolveVoiceService({voice,binding},{readOnly:true})
  assert.deepEqual(await resolve(),{effective:null,issues:[{code:'SERVICE_REQUIRED'}]})
  tts.registerProvider('test',fish('cloud',{endpoint:'https://api.fish.audio',portable:() => true}))
  assert.equal((await resolve()).effective.serviceId,'cloud')
  const services = await tts.listServices(), source = voice.sources.cloud
  assert.equal(tts.chooseService({...source,serviceType:'fish-official'},services).id,'cloud')
  assert.equal(tts.chooseService({...source,serviceId:'cloud'},services).id,'cloud')
  assert.equal(tts.chooseService({kind:'reference-list',provider:'fish-audio'},services),undefined)
})

test('a portable source may name its service; the id is validated on write', () => {
  const spec = serviceId => ({name:'Akane',language:'ja',defaultSource:'clone',sources:{clone:{kind:'voice-id',provider:'fish-audio',voiceId:'akane',serviceId}}})
  assert.equal(validateVoiceSpec(spec('svc-drama')).sources.clone.serviceId,'svc-drama')
  assert.throws(() => validateVoiceSpec(spec('http://x')),{code:'INVALID_INPUT'})
})

test('a chosen service reports its own failure and never falls back to the browser', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  const explicit = {...voice,sources:{cloud:{...voice.sources.cloud,serviceId:'fish-local'}}}
  const off = tts.registerProvider('test',fish('fish-local',{health:async () => ({state:'credentials-required'})}))
  assert.deepEqual(await tts.resolveVoiceService({voice:explicit,binding}),{effective:null,issues:[{code:'CREDENTIALS_REQUIRED'}]})
  off()
  tts.registerProvider('test',fish('fish-local',{synthesize:async () => { throw Object.assign(new Error('FISH_REQUEST_FAILED'),{code:'FISH_REQUEST_FAILED'}) }}))
  const pool = {schemaVersion:1,id:'v',label:'Voice',enabled:true,kind:'fish-audio',languages:['ja'],params:{referenceId:'akane'}}
  tts.registerVoiceSource({owner:'consumer',sourceId:'card',revision:'one',voices:[pool],bindings:{v:'fish-local'}})
  const {grant} = tts.grantConsumer({source:'card',principal:'user',scope:'card'})
  await assert.rejects(tts.synthesize({voice:{source:'card',id:'v'},mood:'default',text:'こんにちは',language:'ja'},{grant,scope:'card'}),{code:'FISH_REQUEST_FAILED'})
  assert.equal((await tts.resolveVoiceService({voice:explicit,binding})).effective.serviceId,'fish-local')
})
test('ttsClient is available with zero configured services', async () => {
  const source = await readFile(new URL('../src/client.js',import.meta.url),'utf8')
  const exports = {}, provided = new Map(); let events
  class EventSource { constructor() { events = this } close() {} }
  vm.runInNewContext(source,{exports,require:() => ({createElement:() => null}),fetch:async () => ({ok:true,json:async () => ({configured:[],running:[]})}),EventSource,AbortController,Date,Set,setTimeout,clearTimeout})
  exports.apply({provide:(key,value) => { provided.set(key,value); return () => provided.delete(key) },effect:fn => fn(),inject:() => {},slots:{inject:() => {}}})
  events.onmessage({data:JSON.stringify({enabled:true})}); await Promise.resolve()
  assert.equal(provided.get('ttsClient').available(),true)
})

test('a portable official Fish ID speaks through the service marked for it; other services on the same address take no part', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  const official = {endpoint:'https://api.fish.audio'}
  tts.registerProvider('test',fish('fish-local',official))
  tts.registerProvider('test',fish('fish',{...official,portable:() => true}))
  for (const readOnly of [false, true]) assert.equal((await tts.resolveVoiceService({voice,binding},{readOnly})).effective.serviceId,'fish')
  const services = await tts.listServices()
  assert.deepEqual(services.filter(s => s.portable).map(s => s.id),['fish'])
  assert.equal(tts.chooseService(voice.sources.cloud,services).id,'fish')
})

test('the service marked for portable official Fish IDs lacking its key says so; a sibling on the same address does not stand in', async t => {
  const tts = createTts(); t.after(() => tts.dispose())
  const official = {endpoint:'https://api.fish.audio'}
  tts.registerProvider('test',fish('fish',{...official,portable:() => true,health:async () => ({state:'credentials-required'})}))
  tts.registerProvider('test',fish('fish-local',official))
  assert.deepEqual(await tts.resolveVoiceService({voice,binding}),{effective:null,issues:[{code:'CREDENTIALS_REQUIRED'}]})
})
