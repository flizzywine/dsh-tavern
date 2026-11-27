import test from 'node:test'
import assert from 'node:assert/strict'
import {createAssetPackSpeech, lentVoiceAlias} from '../tavern-plugin/lib/domain/asset-pack-speech.js'
import {createTts} from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import {pcmWav} from '../tavern-plugin/packages/dsh-tavern-tts/src/providers/audio.js'

// A figure a game lease lent from a pack the card does not use opens its own pack's voice, by its ref (not by the card's names).
test('a lent figure opens the voice its own pack binds it to, unbound or 「不配音」 opens none',async t => {
  const ref={packId:'11111111-1111-4111-8111-111111111111',figureId:'22222222-2222-4222-8222-222222222222'}
  const voiceSpec={name:'Kiyotaka',language:'ja',defaultSource:'qwen',sources:{qwen:{kind:'preset',provider:'qwen',voiceName:'Bella'}}}
  const figures={[ref.figureId]:{enabled:true,voice:{voice:'kiyotaka'}},mute:{enabled:true,voice:{voice:'kiyotaka',source:null}},plain:{enabled:true}}
  const pack={manifest:{id:ref.packId,voiceLibrary:{voices:{kiyotaka:voiceSpec}}},figures,revision:'r1'}
  const presentation={extension:{schemaVersion:1,assetBindings:{boundPackIds:[]}},subscribe:() => () => {},
    resolveName:async() => assert.fail('a lent figure is not resolved by the card\'s names')}
  const tts=createTts({}), speech=createAssetPackSpeech({presentation,getTts:() => tts,getLibrary:() => ({getPackSnapshot:async({packId}) => packId===ref.packId ? pack : null}),scope:'card'})
  t.after(async () => {speech.dispose(); await tts.dispose()})
  tts.registerProvider('local',{id:'local',kind:'qwen',revision:'provider',capabilities:{serviceVoiceEngines:['service-engine']},discover:async () => {},health:async () => ({state:'ready'}),
    catalog:async () => [],synthesize:async () => pcmWav(Buffer.alloc(100,1))})
  const opened=await speech.open(lentVoiceAlias(ref))
  assert.equal(opened.available,true); assert.equal(opened.voiceId,'kiyotaka'); assert.equal(opened.language,'ja')
  for (const figureId of ['mute','plain','absent']) assert.equal((await speech.open(lentVoiceAlias({packId:ref.packId,figureId}))).available,false,figureId)
})
