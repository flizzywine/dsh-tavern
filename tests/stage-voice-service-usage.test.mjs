import test from 'node:test'
import assert from 'node:assert/strict'
import {chooseService} from '../tavern-plugin/packages/dsh-tavern-tts/src/voice-resolver.js'
import {migrateServiceSourceModels, migrateAgentPlanSources} from '../tavern-plugin/packages/dsh-tavern-stage/lib/service-model-migration.js'
import {agentPlanParams} from '../tavern-plugin/packages/dsh-tavern-tts/lib/settings.js'

// The Fish / MiniMax model moves once from 语音后端 to the figures: a source with no model of its own, spoken by a service of
// its kind whose saved config still names one, takes it; the service then loses the field; with no field left nothing is written.
// 方舟 Agent Plan moves once from a 自定义协议 preset to 火山引擎: every figure source speaking through such a service becomes a
// volcengine source of the same speaker and service (no model; its speed tuning as speech rate); other services' sources
// stay; the services move after the sources, and with none left nothing is written.
test('Agent Plan migration moves the figure sources of the old preset services to volcengine, then the services', async () => {
  const custom = (extra = {}) => ({kind:'preset',provider:'openai-compatible',voiceName:'zh_female_vv_uranus_bigtts',...extra})
  const voices = {
    a:{name:'甲',defaultSource:'plan',sources:{plan:custom({serviceId:'custom',model:'m'})},variants:{normal:{tuning:{plan:{speed:0.8,instructions:'温柔'}}}},emotions:{joy:{tuning:{plan:{speed:1.2}}}}},
    b:{name:'乙',defaultSource:'other',sources:{other:custom({serviceId:'openai'})}},
  }
  let packs = [{manifest:{id:'p1',voiceLibrary:{version:1,voices}},revision:'r1'}]
  const patches = []
  const library = {listPacks:async () => packs, patchPack:async input => { patches.push(input); packs = packs.map(p => p.manifest.id === input.packId ? {...p, manifest:{...p.manifest, voiceLibrary:input.patch.voiceLibrary}, revision:'next'} : p) }}
  let config = [{id:'custom',kind:'openai-compatible',plan:true},{id:'openai',kind:'openai-compatible'}]
  const tts = {chooseService, agentPlanParams, listServices:async () => config.map(({id,kind}) => ({id,kind})),
    agentPlanServices:() => config.filter(p => p.plan).map(p => ({serviceId:p.id})),
    moveAgentPlanServices:async () => { const moved = config.filter(p => p.plan).length; config = config.map(p => p.plan ? {id:p.id,kind:'volcengine'} : p); return {moved} }}
  assert.deepEqual(await migrateAgentPlanSources({library,tts}), {packs:1, sources:1, services:1})
  const moved = patches[0].patch.voiceLibrary.voices
  assert.deepEqual(moved.a.sources.plan, {kind:'preset',provider:'volcengine',voiceName:'zh_female_vv_uranus_bigtts',serviceId:'custom'})
  assert.deepEqual(moved.a.variants.normal.tuning.plan, {speechRate:-20}); assert.deepEqual(moved.a.emotions.joy.tuning.plan, {speechRate:20})
  assert.equal(moved.b.sources.other.provider, 'openai-compatible', 'another 自定义协议 service keeps its sources')
  assert.equal(await migrateAgentPlanSources({library,tts}), null, 'nothing left to move')
  assert.equal(patches.length, 1)
})
test('service model migration writes the service model into the sources it speaks for, then drops it once', async () => {
  const fish = (extra = {}) => ({kind:'reference-list',provider:'fish-audio',references:[],...extra})
  const voices = {
    a:{name:'甲',defaultSource:'clone',sources:{clone:fish({serviceId:'cloud'}),lib:{kind:'voice-id',provider:'fish-audio',voiceId:'x',serviceId:'local'}}},
    b:{name:'乙',defaultSource:'clone',sources:{clone:fish({serviceId:'cloud',model:'s2.1-pro-free'})}},
    c:{name:'丙',defaultSource:'online',sources:{online:{kind:'preset',provider:'qwen',voiceName:'Cherry'}}},
    d:{name:'丁',defaultSource:'mm',sources:{mm:{kind:'preset',provider:'minimax',voiceName:'female-shaonv'}}},
  }
  let packs = [{manifest:{id:'p1',voiceLibrary:{version:1,voices}},revision:'r1'},{manifest:{id:'p2',voiceLibrary:{version:1,voices:{c:voices.c}}},revision:'r2'}]
  const patches = []
  const library = {listPacks:async () => packs, patchPack:async input => { patches.push(input); packs = packs.map(p => p.manifest.id === input.packId ? {...p, manifest:{...p.manifest, voiceLibrary:input.patch.voiceLibrary}, revision:'next'} : p) }}
  let config = [{id:'cloud',kind:'fish-audio',config:{url:'https://api.fish.audio',model:'drama-3'}},{id:'local',kind:'fish-audio',config:{url:'http://127.0.0.1:9884'}},{id:'q',kind:'qwen',config:{}},{id:'mm',kind:'minimax',config:{url:'https://api.minimaxi.com',model:'speech-02-hd'}}]
  const tts = {chooseService, listServices:async () => config.map(({id,kind}) => ({id,kind})),
    legacyServiceModels:() => config.filter(p => p.config.model).map(p => ({serviceId:p.id, kind:p.kind, model:p.config.model})),
    dropLegacyServiceModels:async () => { const before = config.filter(p => p.config.model).length; config = config.map(p => p.config.model ? {...p, config:{url:p.config.url}} : p); return {dropped:before} }}
  assert.deepEqual(await migrateServiceSourceModels({library,tts}), {packs:1, sources:2, services:2})
  assert.deepEqual(patches.map(p => [p.packId, p.expectedRevision]), [['p1','r1']])
  const moved = patches[0].patch.voiceLibrary.voices
  assert.equal(moved.a.sources.clone.model, 'drama-3', 'the cloud source takes the cloud service model')
  assert.equal(moved.a.sources.lib.model, undefined, 'a service with no model gives none')
  assert.equal(moved.b.sources.clone.model, 's2.1-pro-free', 'a source that picked its own model keeps it')
  assert.equal(moved.d.sources.mm.model, 'speech-02-hd', 'the MiniMax source takes the MiniMax service model')
  assert.equal(moved.c.sources.online.model, undefined, 'another kind takes nothing')
  assert.deepEqual(config.map(p => p.config.model), [undefined, undefined, undefined, undefined], 'the old field is gone')
  assert.equal(await migrateServiceSourceModels({library,tts}), null, 'no old field: nothing to do')
  assert.equal(patches.length, 1)
})
