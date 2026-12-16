// 自定义协议: one adapter driven by the saved connection; the presets are plain values. All HTTP is mocked; no keys.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOpenAICompatibleAdapter } from '../src/providers/openai-compatible.js'
import { providerConfig } from '../src/providers/params.js'
import { HTTP_PRESETS } from '../src/providers/http-config.js'
import { createServiceSettings, validateSettings } from '../src/settings.js'
import { createTts } from '../src/service.js'
import { createVolcengineAdapter } from '../lib/providers/volcengine.js'
import { describeTtsError } from '../src/core.js'
import { handleControl } from '../src/routes.js'

const pcm = [Buffer.from([1,0,2,0]),Buffer.from([3,0,4,0])]
const adapterWith = respond => { const calls = []; return {calls, adapter:createOpenAICompatibleAdapter({fetch:async (url,options) => { calls.push({url,options}); return respond(url,options) }})} }

// docs.volcengine.com/docs/ark/agent-plan-personal-voice-model: HTTP Chunked, X-Api-Key + X-Api-Resource-Id, base64 lines.
test('a service saved from the old 火山方舟 Agent Plan preset still posts the documented request to the plan endpoint and joins the streamed audio', async () => {
  const provider = {config:providerConfig('openai-compatible',{preset:'volc-agent-plan'})}
  assert.equal(provider.config.url,'https://openspeech.bytedance.com')
  const lines = [...pcm.map(b => JSON.stringify({code:0,message:'',data:b.toString('base64')})),JSON.stringify({code:20000000,message:'OK',data:null,usage:{text_words:2}})]
  const {calls, adapter} = adapterWith(() => new Response(lines.join('\n') + '\n'))
  const wav = await adapter.synthesize(provider,{key:'plan-key'},{text:'你好',language:'zh',params:{voice:'zh_female_vv_uranus_bigtts'}})
  const [{url, options}] = calls
  assert.equal(url,'https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional'); assert.equal(options.method,'POST')
  assert.equal(options.headers['X-Api-Key'],'plan-key'); assert.equal(options.headers['X-Api-Resource-Id'],'seed-tts-2.0')
  assert.match(options.headers['X-Api-Request-Id'],/^[0-9a-f-]{36}$/); assert.equal(options.headers.Authorization,undefined)
  assert.deepEqual(JSON.parse(options.body),{req_params:{text:'你好',speaker:'zh_female_vv_uranus_bigtts',audio_params:{format:'pcm',sample_rate:24000}}})
  assert.equal(wav.toString('ascii',0,4),'RIFF'); assert.equal(wav.readUInt32LE(24),24000); assert.deepEqual(wav.subarray(44),Buffer.concat(pcm))
  // the builtin 豆包 2.0 speakers are its voice list; listing them requests nothing.
  const listed = await adapter.voices(provider,{key:'plan-key'})
  assert.equal(listed.source,'builtin'); assert.ok(listed.voices.some(v => v.id === 'zh_female_vv_uranus_bigtts')); assert.equal(calls.length,1)
  // a refusal shows its status value, never the provider's text; a cut stream is not half a line of audio.
  const refused = adapterWith(() => new Response(JSON.stringify({code:45000000,message:'secret detail'}) + '\n'))
  await assert.rejects(refused.adapter.synthesize(provider,{key:'k'},{text:'嗯',params:{voice:'v'}}),e => /code = 45000000/.test(e.message) && !e.message.includes('secret'))
  const cut = adapterWith(() => new Response(lines[0] + '\n'))
  await assert.rejects(cut.adapter.synthesize(provider,{key:'k'},{text:'嗯',params:{voice:'v'}}),/没有传完/)
  const denied = adapterWith(() => new Response('{}',{status:401}))
  await assert.rejects(denied.adapter.synthesize(provider,{key:'bad'},{text:'嗯',params:{voice:'v'}}),{code:'PROVIDER_AUTH_FAILED'})
})

test('OpenAI preset sends the OpenAI speech body; empty placeholders drop their key and a keyless server gets no Authorization', async () => {
  const provider = {config:providerConfig('openai-compatible',{preset:'openai',url:'https://speech.invalid/'})}
  const {calls, adapter} = adapterWith(() => new Response(Buffer.from('RIFF')))
  await adapter.synthesize(provider,{key:'k'},{text:'Hi',language:'en',params:{voice:'alloy',model:'tts-1',speed:1.2}})
  assert.equal(calls[0].url,'https://speech.invalid/v1/audio/speech'); assert.equal(calls[0].options.headers.Authorization,'Bearer k')
  assert.deepEqual(JSON.parse(calls[0].options.body),{model:'tts-1',voice:'alloy',input:'Hi',response_format:'wav',speed:1.2})
  await adapter.synthesize(provider,{},{text:'Hi',params:{voice:'alloy'}})
  assert.equal(calls[1].options.headers.Authorization,undefined); assert.equal(JSON.parse(calls[1].options.body).model,undefined)
})

test('JSON base64 responses and GET query templates follow the configured fields', async () => {
  const provider = {config:providerConfig('openai-compatible',{preset:'blank',url:'http://127.0.0.1:9000',speechPath:'/speak',method:'GET',headers:'X-Token: {{key}}',
    body:'{"q":"{{text}}","spk":"{{voice}}","rate":"{{speed}}"}',responseMode:'json',audioPath:'result.audio',statusPath:'ok',okValues:'true',audioFormat:'pcm',sampleRate:'16000'})}
  assert.equal(provider.config.sampleRate,16000)
  const {calls, adapter} = adapterWith(() => Response.json({ok:true,result:{audio:Buffer.concat(pcm).toString('base64')}}))
  const wav = await adapter.synthesize(provider,{key:'t'},{text:'你好',params:{voice:'a b'}})
  const url = new URL(calls[0].url)
  assert.equal(url.pathname,'/speak'); assert.equal(url.searchParams.get('q'),'你好'); assert.equal(url.searchParams.get('spk'),'a b'); assert.equal(url.searchParams.get('rate'),'1')
  assert.equal(calls[0].options.body,undefined); assert.equal(calls[0].options.headers['X-Token'],'t')
  assert.equal(wav.readUInt32LE(24),16000)
  const refused = adapterWith(() => Response.json({ok:false}))
  await assert.rejects(refused.adapter.synthesize(provider,{key:'t'},{text:'嗯',params:{voice:'a'}}),/ok = false/)
})

test('a connection is checked once when saved: only http(s), known placeholders, the key only in headers', () => {
  const blank = input => providerConfig('openai-compatible',{preset:'blank',url:'https://a.example',...input})
  assert.throws(() => blank({url:'file:///etc/passwd'}),/Base URL 无效/)
  assert.throws(() => blank({url:'https://user:pw@a.example'}),/Base URL 无效/)
  assert.throws(() => blank({body:'{"text":"{{text}}","k":"{{key}}"}'}),/不认识/)
  assert.throws(() => blank({body:'{"voice":"{{voice}}"}'}),/\{\{text\}\}/)
  assert.throws(() => blank({body:'not json'}),/JSON/)
  assert.throws(() => blank({headers:'Host: evil.example'}),/请求头/)
  assert.throws(() => blank({headers:'X-Voice: {{voice}}'}),/\{\{key\}\}/)
  assert.throws(() => blank({speechPath:'//evil.example/x'}),/合成路径/)
  assert.throws(() => blank({timeoutSec:600}),/超时/)
  assert.throws(() => blank({responseMode:'json'}),/音频字段/)
  assert.throws(() => providerConfig('openai-compatible',{preset:'nope',url:'https://a.example'}),/预设无效/)
  // a saved config is its expanded fields: normalizing it again changes nothing.
  for (const preset of Object.keys(HTTP_PRESETS)) {
    const c = providerConfig('openai-compatible',{preset,url:'https://a.example'})
    assert.deepEqual(providerConfig('openai-compatible',c),c)
  }
})

test('services saved before 自定义语音服务 load as the OpenAI preset and are written out in full once; keys stay in credentials', async t => {
  const legacy = {id:'openai',kind:'openai-compatible',label:'Old',config:{url:'https://speech.invalid',speechPath:'/v1/audio/speech',modelsPath:'/v1/models',voicesPath:''}}
  let settings = validateSettings({enabled:true,providers:[legacy],voices:[],cacheMaxGB:1,cacheMaxAgeDays:30}), writes = 0
  const store = new Map([['DSH_TAVERN_TTS_OPENAI_KEY','mock-key']]), tts = createTts()
  const credentials = {resolve:async ref => ({value:store.get(ref)}),describe:async ref => ({configured:store.has(ref),writable:true}),set:async (ref,value) => store.set(ref,value),unset:async ref => store.delete(ref)}
  const services = createServiceSettings({tts,get:() => settings,replace:async next => { writes++; settings = next },credentials:() => credentials,fetch:async () => new Response(null,{status:500})})
  t.after(async () => { services.dispose(); await tts.dispose() })
  assert.deepEqual(await services.upgradeHttpServices(),{upgraded:1})
  const [upgraded] = settings.providers
  assert.deepEqual(upgraded.config,{...HTTP_PRESETS.openai,url:'https://speech.invalid',modelsPath:'/v1/models'})
  assert.equal(JSON.stringify(settings).includes('mock-key'),false)
  assert.deepEqual(await services.upgradeHttpServices(),{upgraded:0}); assert.equal(writes,1)
})

// A player saw 「配音请求失败（REQUEST_FAILED），请检查语音后端中的服务状态」 when 添加 failed after a passing 测试: a save names the
// step that refused it and what to change, and a save that went through is not reported as failed.
test('saving a service says which step refused it; what happens after the write never fails the save', async t => {
  let settings = validateSettings({enabled:true,providers:[],voices:[],cacheMaxGB:1,cacheMaxAgeDays:30}), refuseWrite = false, refuseKey = false, warned = []
  const store = new Map(), tts = createTts()
  const credentials = {resolve:async ref => ({value:store.get(ref)}),describe:async ref => ({configured:store.has(ref),writable:true}),
    set:async (ref,value) => { if (refuseKey) throw new Error('disk full'); store.set(ref,value) },unset:async ref => store.delete(ref)}
  const services = createServiceSettings({tts,get:() => settings,replace:async next => { if (refuseWrite) throw new Error('locked'); settings = validateSettings(next) },credentials:() => credentials,
    fetch:async () => new Response(null,{status:500}),warn:line => warned.push(line)})
  t.after(async () => { services.dispose(); await tts.dispose() })
  const config = {...HTTP_PRESETS['volc-agent-plan']}
  // the connection's own check names the field
  await assert.rejects(services.save({id:'custom',kind:'openai-compatible',label:'A',config:{...config,headers:'X-Api-Key {{key}}'},secrets:{key:'k'}}),
    e => e.code === 'SERVICE_CONFIG_INVALID' && /^没有保存：请求头「X-Api-Key \{\{key\}\}」无效/.test(e.userMessage))
  await assert.rejects(services.save({id:'custom',kind:'openai-compatible',label:'A',config,secrets:{key:'a\nb'}}),e => e.code === 'API_KEY_INVALID' && /API Key/.test(e.userMessage))
  refuseKey = true
  await assert.rejects(services.save({id:'custom',kind:'openai-compatible',label:'A',config,secrets:{key:'k'}}),{code:'CREDENTIALS_WRITE_FAILED'})
  refuseKey = false; refuseWrite = true
  await assert.rejects(services.save({id:'custom',kind:'openai-compatible',label:'A',config,secrets:{key:'k'}}),{code:'SETTINGS_WRITE_FAILED'})
  assert.equal(store.has('DSH_TAVERN_TTS_CUSTOM_KEY'),false)
  refuseWrite = false
  // a listener that throws on the new service is logged; the save stands
  const off = tts.subscribe(event => { if (event.type === 'providerChanged') throw new Error('listener fault') })
  const saved = await services.save({id:'custom',kind:'openai-compatible',label:'A',config,secrets:{key:'k'}})
  off()
  assert.equal(saved.id,'custom'); assert.equal(settings.providers.length,1); assert.match(warned.join(),/saved service custom not registered/)
  for (const code of ['SERVICE_CONFIG_INVALID','CREDENTIALS_WRITE_FAILED','SETTINGS_WRITE_FAILED','ROLLBACK_FAILED']) assert.doesNotMatch(describeTtsError(code),/配音请求失败|服务状态/)
  // the control route shows our sentence and logs only the code
  const lines = [], request = body => new Request('http://127.0.0.1/api/dsh-tts/v1/control',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://127.0.0.1',Host:'127.0.0.1'},body:JSON.stringify(body)})
  const response = await handleControl(request({method:'saveService',args:{}}),async () => services.save({id:'custom-2',kind:'openai-compatible',label:'B',config:{...config,headers:'X-Api-Key: sk-secret-9\nbad line'},secrets:{key:'k'}}),{warn:(...a) => lines.push(a.join(' '))})
  const body = await response.json()
  assert.equal(body.error,'SERVICE_CONFIG_INVALID'); assert.match(body.message,/^没有保存：请求头「bad line」无效/)
  assert.equal(lines.join().includes('sk-secret'),false); assert.equal(lines.join().includes('bad line'),false)
})

// 方舟 Agent Plan is 火山引擎's 接入方式 (the same V3 request on the plan path, 2.0 speakers only). A service saved from the
// old 自定义协议 preset moves once to volcengine: same id, label and stored key; its saved voice presets speak the same
// speaker; one edited to another address stays the owner's own protocol.
test('Agent Plan: 火山引擎 接入方式 speaks on the plan path; old preset services move once with their id and key', async t => {
  const plan = {config:providerConfig('volcengine',{access:'agent-plan',resourceId:'seed-tts-1.0'})}
  assert.deepEqual(plan.config,{access:'agent-plan',resourceId:'seed-tts-2.0'})
  assert.deepEqual(providerConfig('volcengine',{access:'speech',resourceId:'seed-tts-1.0'}),{resourceId:'seed-tts-1.0'},'豆包语音 is saved as it always was')
  assert.throws(() => providerConfig('volcengine',{access:'other'}),/接入方式/)
  const calls = [], lines = [...pcm.map(b => JSON.stringify({code:0,data:b.toString('base64')})),JSON.stringify({code:20000000})]
  const volc = createVolcengineAdapter({fetch:async (url,options) => { calls.push({url,options}); return new Response(lines.join('\n')) }})
  await volc.synthesize(plan,{key:'plan-key'},{text:'你好',language:'zh',params:{speaker:'zh_male_M392_conversation_wvae_bigtts'}})
  assert.equal(calls[0].url,'https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional')
  assert.equal(calls[0].options.headers['X-Api-Key'],'plan-key'); assert.equal(calls[0].options.headers['X-Api-Resource-Id'],'seed-tts-2.0','a 1.0 speaker does not switch the plan to 1.0')
  const items = (await volc.catalog(plan)).items
  assert.ok(items.length > 0 && items.every(s => s.resourceId === 'seed-tts-2.0'))
  assert.ok((await volc.catalog({config:{resourceId:'seed-tts-2.0'}})).items.length > items.length,'豆包语音 lists every speaker')

  const preset = providerConfig('openai-compatible',{preset:'volc-agent-plan'})
  const edited = providerConfig('openai-compatible',{preset:'volc-agent-plan',url:'https://proxy.example'})
  let settings = validateSettings({enabled:true,providers:[{id:'custom',kind:'openai-compatible',label:'我的方舟',config:preset},{id:'custom-2',kind:'openai-compatible',label:'代理',config:edited}],
    voices:[{schemaVersion:1,id:'custom/a',label:'甲',enabled:true,kind:'openai-compatible',languages:['zh'],params:{voice:'zh_female_vv_uranus_bigtts',speed:1.5,model:'m'},providerId:'custom'}],cacheMaxGB:1,cacheMaxAgeDays:30}), writes = 0
  const store = new Map([['DSH_TAVERN_TTS_CUSTOM_KEY','mock-plan-key']]), tts = createTts()
  const credentials = {resolve:async ref => ({value:store.get(ref)}),describe:async ref => ({configured:store.has(ref),writable:true}),set:async (ref,value) => store.set(ref,value),unset:async ref => store.delete(ref)}
  const services = createServiceSettings({tts,get:() => settings,replace:async next => { writes++; settings = validateSettings(next) },credentials:() => credentials,fetch:async () => new Response(null,{status:500})})
  t.after(async () => { services.dispose(); await tts.dispose() })
  assert.deepEqual(services.agentPlanServices(),[{serviceId:'custom'}])
  assert.deepEqual(await services.moveAgentPlanServices(),{moved:1})
  assert.deepEqual(settings.providers[0],{id:'custom',kind:'volcengine',label:'我的方舟',config:{access:'agent-plan',resourceId:'seed-tts-2.0'}})
  assert.equal(settings.providers[1].kind,'openai-compatible','an edited connection stays')
  assert.deepEqual(settings.voices[0].kind,'volcengine'); assert.deepEqual(settings.voices[0].params,{speaker:'zh_female_vv_uranus_bigtts',speechRate:50})
  const listed = (await services.list()).find(p => p.id === 'custom')
  assert.equal(listed.kind,'volcengine'); assert.equal(listed.secrets.key.configured,true,'the stored key is the same ref')
  assert.deepEqual(await services.moveAgentPlanServices(),{moved:0}); assert.equal(writes,1)
})