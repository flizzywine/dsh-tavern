import test from 'node:test'
import assert from 'node:assert/strict'
import {createSpeechRecognitionHost} from '../tavern-plugin/lib/speech-recognition-host.js'
import {createStagePhoneHost} from '../tavern-plugin/mods/phone/host/extension.js'
import {modLibrary} from '../tavern-plugin/lib/mod-library.js'

const live = {id:'live', label:'Local', kind:'openai-compatible', url:'https://first.invalid/v1', model:'sensevoice', language:'zh'}
const second = {id:'second', label:'Secondary', kind:'openai-compatible', url:'https://second.invalid/v1', model:'whisper-small', language:'und'}
const audio = Buffer.alloc(16000).toString('base64')
const sessionId = 'synthetic'

async function fixture(t, services, status = 200) {
  let document = {revision:7, config:{services}}
  const uploads = [], chat = {id:'mock',sessionId,messages:[]}
  const speechRecognition = await createSpeechRecognitionHost({
    store:{readJson:async()=>document, updateJson:async(_,update)=>document=update(document)},
    credentials:()=>null, providers:()=>[], fetch:async(url,request)=>{
      if (!request.body) return Response.json({})
      uploads.push([url, request.body.get('model')])
      return Response.json({text:'ok'},{status})
    },
  })
  t.after(()=>speechRecognition.service.dispose())
  const {phoneCallHost:phone} = createStagePhoneHost({speechRecognition,hostLibrary:modLibrary,
    ctx:{get:()=>null,effect:install=>t.after(install())},pluginApi:{builtinPromptSection(){},promptSections:async()=>[]},
    profileData:{readJson:async()=>null},readStageChat:{view:async()=>chat},chatForSession:async()=>chat,
    readRoundOps:async()=>({view:async()=>chat,records:[]}),readChatCard:async()=>({}),readModCard:async()=>({meta:{id:'mock'}}),
    modConfigHost:{store:{read:async()=>({global:{},card:{}})}},replyDisplayForChat:async()=>({projections:[]}),
    managedModManagement:{enabled:async()=>false},resolveSlot:async()=>({}),
  })
  // Duplex is available globally, but this contact has no compatible voice.
  phone.read = async()=>({consumer:{speech:{realtimeOffered:()=>true,realtimeCall:()=>false}}})
  assert.equal(await phone.cloudOffered(sessionId),true)
  phone.contact = async()=>({voiceAvailable:true,language:'zh',contact:{id:'a',name:'A',handle:'a'}})
  phone.greeting = async()=>null
  const {saveSpeechRecognitionService:save,...methods} = speechRecognition.methods
  return {uploads,methods,current:speechRecognition.current,
    select:(service,expectedRevision=7)=>save({service,primary:true,expectedRevision}),
    dial:()=>phone.startByContact({sessionId,contactId:'a'}),
    hear:({recognition,recognitionRevision})=>phone.hear({chat,audio,recognition,recognitionRevision}),
  }
}
const sent = service => [service.url+'/audio/transcriptions',service.model]

test('default selection is atomic, persists first place and ignores old final routes even before the first switch',async t=>{
  const old = {...live,final:second.id}
  const f = await fixture(t,[old,second])
  await f.hear(await f.dial())
  assert.deepEqual(f.uploads,[sent(live)])
  const view = await f.select(second)
  assert.deepEqual(view.services.map(row=>row.id),['second','live'])
  assert.equal(f.current(),'second')
  await assert.rejects(f.select(old),{code:'ASR_SETTINGS_CONFLICT'})
  await f.hear(await f.dial())
  assert.deepEqual(f.uploads,[sent(live),sent(second)])
  const back = await f.select(old,view.revision)
  assert.equal(back.services[0].id,'live');assert.equal(back.services[0].final,undefined)
  await f.hear(await f.dial())
  assert.deepEqual(f.uploads,[sent(live),sent(second),sent(live)])
})

test('a rejected secondary upload never retries or sends audio to the other model',async t=>{
  const f = await fixture(t,[live],429)
  await f.select(second)
  const opened = await f.dial()
  await assert.rejects(f.hear(opened))
  assert.deepEqual(f.uploads,[sent(second)])
})

test('changing recognition during a call invalidates both existing caption sessions and full snapshots before upload',async t=>{
  const f = await fixture(t,[live,second])
  const opened = await f.dial()
  const args = {sessionId,serviceId:opened.recognition,recognitionRevision:opened.recognitionRevision}
  const {id} = await f.methods.startSpeechRecognition(args)
  await f.select(second)
  const stale = {code:'ASR_SETTINGS_CONFLICT'}
  await assert.rejects(f.hear(opened),stale)
  await assert.rejects(async()=>f.methods.appendSpeechRecognition({sessionId,id,sequence:1,audio}),stale)
  await assert.rejects(async()=>f.methods.startSpeechRecognition(args),stale)
  assert.deepEqual(f.uploads,[])
  const again = await f.dial()
  assert.notEqual(again.recognitionRevision,opened.recognitionRevision)
  await f.hear(again)
  assert.deepEqual(f.uploads,[sent(second)])
})
