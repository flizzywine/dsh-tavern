import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, mkdir} from 'node:fs/promises'
import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import vm from 'node:vm'
import {inspect} from 'node:util'
import {mkdtemp} from './helpers/temp-directory.mjs'
import {createAssetPackService} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/service.js'
import {createFigureVoiceAuthoring} from '../tavern-plugin/packages/dsh-tavern-stage/lib/figure-voice-authoring.js'
import {createTts} from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import {createServiceSettings} from '../tavern-plugin/packages/dsh-tavern-tts/src/settings.js'
import {FIGURE_ID} from './fixtures/asset-packs/pack.mjs'
import {pcmWav} from '../tavern-plugin/packages/dsh-tavern-tts/src/providers/audio.js'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const figureResolution=require('../tavern-plugin/packages/dsh-presentation-protocol/src/figure-resolution.cjs')
const {effectiveVoiceLanguage}=require('../tavern-plugin/src/client/bubble-line.cjs')

const source=await readFile(new URL('../tavern-plugin/src/client/asset-pack-voice-ui.js',import.meta.url),'utf8')
const h=(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(Boolean)})
const nodes=tree=>tree&&typeof tree==='object'?[tree,...(tree.children||[]).flatMap(nodes)]:[]
function ui(){
  const ctx={h,structuredClone,figureResolution,PackSearchBox:'search',InlineGrid:'inline-grid',React:{Fragment:'fragment',useState:v=>[typeof v==='function'?v():v,()=>{}],useRef:v=>({current:v}),useEffect:()=>{}},Button:'button',Glyph:'glyph',Spinner:'spinner',SearchBox:'search',Segmented:'segmented',Popover:'popover',InlineRow:'inline-row',InlineGrid:'inline-grid',InlineField:'inline-field',EmptyState:'empty',sessionStorage:{setItem:()=>{}}}
  vm.createContext(ctx);vm.runInContext(source,ctx)
  vm.runInContext('useVoiceLoad=()=>({value:{voices:testVoices,models:[]}});this.catalogServices=catalogServices;',ctx)
  return ctx
}

for(const kind of ['minimax','qwen'])test(`${kind} only: new figure -> online voice -> saved preview keeps selected provider`,async t=>{
  const calls=[]
  const server=createServer(async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk
    calls.push({path:req.url,body:JSON.parse(text||'{}')})
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({base_resp:{status_code:0},data:{audio:'01000200'}}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const root=new URL('../.tmp/',import.meta.url);await mkdir(root,{recursive:true})
  const library=createAssetPackService({assetRoot:await mkdtemp(fileURLToPath(new URL('online-flow-',root))),authorizeLease:async()=>true})
  const tts=createTts({profileId:'online-flow'})
  let settings
  if(kind==='minimax'){
    const mockUrl=`http://127.0.0.1:${server.address().port}`
    t.diagnostic(`MiniMax mock URL=${mockUrl} port=${server.address().port}`)
    const diagnosticFetch=async(...args)=>{
      try{return await globalThis.fetch(...args)}catch(error){
        t.diagnostic(`MiniMax fetch URL=${args[0]} port=${server.address().port} error=${inspect(error)} cause=${inspect(error.cause)}`)
        throw error
      }
    }
    settings=createServiceSettings({fetch:diagnosticFetch,get:()=>({enabled:true,providers:[{id:'mm',kind,config:{url:mockUrl,model:'speech-02-turbo'}}],voices:[]}),replace:async()=>{},credentials:()=>({resolve:async()=>({value:'mock-key'}),describe:async()=>({configured:true,writable:true})}),tts})
    settings.sync()
  }else tts.registerProvider('fixture',{id:'qw',kind,revision:'1',capabilities:{paid:false,serviceVoiceEngines:['qwen']},synthesize:async spec=>{calls.push({body:spec});return pcmWav(Buffer.alloc(100,1))}})
  const api=createFigureVoiceAuthoring({getLibrary:()=>library,getTts:()=>tts})
  t.after(async()=>{api.dispose();settings?.dispose();await tts.dispose();await library.dispose()})
  let pack=(await library.createPack({name:'测试',expectedRevision:null})).snapshot
  pack=(await library.createFigure({packId:pack.manifest.id,expectedRevision:pack.revision,figure:{schemaVersion:1,id:FIGURE_ID,name:'新人物',enabled:true,outfits:[]}})).snapshot
  const figureId=pack.manifest.figures[0]
  assert.equal(pack.figures[figureId].voice,undefined)
  const ctx=ui(),voiceId=kind==='minimax'?'female-shaonv':'Cherry'
  // 新建声音 › this service: its voices are rows; 「使用」 makes the picked one a new voice of the pack the figure speaks with.
  const serviceId=kind==='minimax'?'mm':'qw'
  ctx.testVoices=[{id:voiceId,label:'少女',languages:['zh']},{id:kind==='minimax'?'female-yujie':'Serena',label:'御姐',languages:['zh']}]
  const writer=ctx.useVoiceWriter({binding:{service:library},pack,figure:pack.figures[figureId],setError:message=>assert.equal(message,''),commitVoice:async job=>{const result=await job(pack);pack=result.snapshot;return result}})
  const list=ctx.VoiceAddVoices({binding:{},service:{id:serviceId,kind,voiceList:'preset'},serviceKind:kind,bind:{},language:'zh',preview:{of:()=>null},candidate:spec=>spec,picked:null,onPick(){},withParams:spec=>spec})
  const row=list.props.rows.find(r=>r.name==='少女')
  await writer.createVoice(row.spec)
  const saved=await library.getPackSnapshot({packId:pack.manifest.id}),binding=saved.figures[figureId].voice,spec=saved.manifest.voiceLibrary.voices[binding.voice]
  assert.equal(spec.sources[binding.source??spec.defaultSource].provider,kind)
  assert.equal(spec.sources[binding.source??spec.defaultSource].voiceName,voiceId)
  assert.equal(spec.defaultSource,kind)
  assert.deepEqual((await api.editor({packId:pack.manifest.id,figureId})).issues,[])
  const input={packId:pack.manifest.id,figureId,expectedRevision:pack.revision}
  let preview=await api.preview(input,'http://localhost')
  if(preview.status==='confirmation-required')preview=await api.preview({...input,confirmToken:preview.confirmToken},'http://localhost')
  assert.equal(preview.status,'submitted')
  const result=await tts.jobs.wait(preview.requestId,'dsh-browser')
  assert.equal(result.state,'ready',JSON.stringify(result))
  assert.equal(calls.length,1)
  assert.equal(kind==='minimax'?calls[0].body.voice_setting.voice_id:calls[0].body.params.voice,voiceId)
  api.close({scope:preview.scope})
})

// A voice ID pasted into a service's search box (火山引擎: a voice opened later in the console, one trained on the account):
// a row of its own, saved and auditioned like a listed voice; 火山引擎 judges it, and a refusal says why in its words.
test('火山引擎: a pasted voice ID is a row, saved, auditioned with that speaker; a refusal shows Volcengine\'s reason',async t=>{
  const calls=[]
  let reply=()=>new Response(JSON.stringify({code:0,data:Buffer.alloc(100).toString('base64')})+'\n'+JSON.stringify({code:20000000}))
  const root=new URL('../.tmp/',import.meta.url);await mkdir(root,{recursive:true})
  const library=createAssetPackService({assetRoot:await mkdtemp(fileURLToPath(new URL('volc-id-',root))),authorizeLease:async()=>true})
  const tts=createTts({profileId:'volc-id'})
  const settings=createServiceSettings({fetch:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return reply()},get:()=>({enabled:true,providers:[{id:'volc',kind:'volcengine',config:{resourceId:'seed-icl-2.0'}}],voices:[]}),replace:async()=>{},credentials:()=>({resolve:async()=>({value:'mock-key'}),describe:async()=>({configured:true,writable:true})}),tts})
  settings.sync()
  const api=createFigureVoiceAuthoring({getLibrary:()=>library,getTts:()=>tts})
  t.after(async()=>{api.dispose();settings.dispose();await tts.dispose();await library.dispose()})
  let pack=(await library.createPack({name:'测试',expectedRevision:null})).snapshot
  pack=(await library.createFigure({packId:pack.manifest.id,expectedRevision:pack.revision,figure:{schemaVersion:1,id:FIGURE_ID,name:'新人物',enabled:true,outfits:[]}})).snapshot
  const figureId=pack.manifest.figures[0],ctx=ui(),typed='S_my_voice_01'
  ctx.testVoices=[{id:'zh_female_vv_uranus_bigtts',label:'Vivi 2.0',languages:['zh']}]
  // VoiceAddVoices' state: 列出的语言, the search box, the custom endpoint's typed voice.
  const list=(query,current)=>{const states=['zh',query,''];ctx.React.useState=v=>[states.length?states.shift():v,()=>{}];
    try{return ctx.VoiceAddVoices({binding:{},service:{id:'volc',kind:'volcengine',voiceList:'preset'},serviceKind:'volcengine',bind:{},language:'zh',preview:{of:()=>null},candidate:spec=>spec,picked:null,current,onPick(){},withParams:spec=>spec});}
    finally{ctx.React.useState=v=>[typeof v==='function'?v():v,()=>{}];}};
  const search=nodes(list('',undefined).props.tools).find(n=>n.type==='search')
  assert.equal(search.props.placeholder,'搜名字、风格或音色 ID')
  const voices=(query,current)=>JSON.parse(JSON.stringify(list(query,current).props.rows.map(r=>[r.voice,r.meta])))
  assert.deepEqual(voices('',undefined),[['zh_female_vv_uranus_bigtts','']],'nothing typed: the built-in list only')
  assert.deepEqual(voices('vivi',undefined),[['vivi','音色 ID'],['zh_female_vv_uranus_bigtts','']],'what is typed is offered as an ID first, the matches below')
  assert.deepEqual(voices('zh_female_vv_uranus_bigtts',undefined),[['zh_female_vv_uranus_bigtts','']],'a listed ID is not repeated')
  assert.deepEqual(voices('小何',undefined),[],'Chinese words are a search, not an ID')
  const row=list(typed,undefined).props.rows[0]
  assert.deepEqual([row.name,row.meta,row.spec.language],[typed,'音色 ID','zh'])
  assert.deepEqual(JSON.parse(JSON.stringify(row.spec.sources)),{volcengine:{kind:'preset',provider:'volcengine',voiceName:typed}})
  const writer=ctx.useVoiceWriter({binding:{service:library},pack,figure:pack.figures[figureId],setError:message=>assert.equal(message,''),commitVoice:async job=>{const result=await job(pack);pack=result.snapshot;return result}})
  await writer.createVoice({...row.spec,name:'我的声音'})
  const saved=await library.getPackSnapshot({packId:pack.manifest.id}),binding=saved.figures[figureId].voice,spec=saved.manifest.voiceLibrary.voices[binding.voice]
  assert.deepEqual([spec.name,spec.sources[spec.defaultSource].voiceName],['我的声音',typed])
  assert.deepEqual(voices('',typed),[[typed,'音色 ID'],['zh_female_vv_uranus_bigtts','']],'the saved ID stays listed when the voice is edited')
  const audition=async text=>{const input={packId:pack.manifest.id,figureId,expectedRevision:pack.revision,text}
    let preview=await api.preview(input,'http://localhost')
    if(preview.status==='confirmation-required')preview=await api.preview({...input,confirmToken:preview.confirmToken},'http://localhost')
    assert.equal(preview.status,'submitted',JSON.stringify(preview))
    const result=await tts.jobs.wait(preview.requestId,'dsh-browser');api.close({scope:preview.scope});return result}
  assert.equal((await audition('你好')).state,'ready')
  assert.equal(calls.at(-1).body.req_params.speaker,typed)
  reply=()=>Response.json({code:45002000,message:'speaker not found'},{status:400})
  const refused=await audition('再试一句')
  assert.equal(refused.state,'error')
  assert.equal(refused.error,'VOLCENGINE_INVALID_SPEAKER')
  assert.match(refused.message,/^火山引擎不认这个音色 ID.*（原文：speaker not found）$/)
})

// 新建声音 / 编辑声音 list the services set up in 语音后端 (浏览器朗读 is its own); a service that offers no source kind is not listed.
test('新建声音 services: the catalog order, without 浏览器朗读 or a service with nothing to offer',()=>{
  const ctx=ui()
  assert.equal(ctx.catalogServices({services:[{id:'browser',kind:'browser',sources:['preset']}]}).length,0)
  const listed=ctx.catalogServices({services:[{id:'q',kind:'qwen',sources:['preset']},{id:'x',kind:'minimax',sources:[]},{id:'m',kind:'minimax',sources:['preset']}]})
  assert.deepEqual(listed.map(s=>s.id),['q','m'])
})

test('the inline editor shows saved reference clips and auditions the unchanged figure binding',async()=>{
  const ctx=ui(),calls=[]
  Object.assign(ctx,{StageSection:'section',effectiveVoiceLanguage})
  const refs=[{media:'clip',text:'こんにちは',language:'ja'}]
  const spec={name:'声',language:'ja',defaultSource:'fish',sources:{fish:{kind:'reference-list',provider:'fish-audio',references:refs}}}
  const readiness=Object.assign(()=>null,{loaded:true,services:[{id:'fish',kind:'fish-audio',sources:['reference-list']}]})
  const saved={packId:'pack',figureId:'figure',expectedRevision:'rev'}
  const tree=ctx.VoiceEditor({inline:true,binding:{tts:{}},pack:{manifest:{id:'pack'}},figure:{id:'figure'},language:'ja',edit:{spec,sourceId:'fish'},readiness,
    candidate:voiceSpec=>({...saved,...(voiceSpec?{voiceSpec}:{})}),preview:{of:()=>null,play:(_key,request)=>calls.push(request)}})
  assert.equal(tree.type,'section')
  assert.equal(nodes(tree).find(n=>n.type===ctx.VoiceCloneClips).props.items[0].text,refs[0].text)
  assert.equal(nodes(tree).find(n=>n.type==='button'&&n.children.includes('保存')).props.disabled,true)
  await nodes(tree).find(n=>n.type===ctx.VoiceSay).props.onPlay()
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{...saved,mood:'calm'}])
})

test('preview warning is per failed audition, not the selected provider',()=>{
  const ctx=ui()
  const failed=ctx.VoicePlay({state:{phase:'error',error:'账户余额不足'},label:'少女'})
  const untouched=ctx.VoicePlay({state:null,label:'御姐'})
  assert.equal(nodes(failed).find(n=>n.type==='glyph').props.name,'warning')
  assert.equal(failed.props.title,'账户余额不足')
  assert.equal(nodes(untouched).find(n=>n.type==='glyph').props.name,'play')
  for(const provider of ['minimax','qwen'])assert.match(ctx.voiceIssueText('SERVICE_REQUIRED',{provider}),/^这个声音绑定的语音服务还没设置.*重新选择/)
})

// 编辑声音's 保存 (useVoiceWriter saveVoice): the figure's voice becomes what the editor showed — the same voice, moved to
// another service, its other sources kept — and the figure speaks with it as it is (no source or language of its own left).
test('编辑声音 保存: the same voice is rewritten as the editor showed it; the figure speaks with it as it is',async t=>{
  const root=new URL('../.tmp/',import.meta.url);await mkdir(root,{recursive:true})
  const library=createAssetPackService({assetRoot:await mkdtemp(fileURLToPath(new URL('service-switch-',root))),authorizeLease:async()=>true})
  t.after(()=>library.dispose())
  let pack=(await library.createPack({name:'测试',expectedRevision:null})).snapshot
  pack=(await library.createFigure({packId:pack.manifest.id,expectedRevision:pack.revision,figure:{schemaVersion:1,id:FIGURE_ID,name:'新人物',enabled:true,outfits:[]}})).snapshot
  const figureId=pack.manifest.figures[0],ctx=ui()
  const commitVoice=async job=>{const result=await job(pack);pack=result.snapshot;return result}
  const writer=()=>ctx.useVoiceWriter({binding:{service:library},pack,figure:pack.figures[figureId],setError:message=>assert.equal(message,''),commitVoice})
  const voiceId='a'.repeat(32),fish={kind:'voice-id',provider:'fish-audio',voiceId,serviceId:'local',model:'drama-3'}
  await writer().createVoice({name:'声音',language:'ja',defaultSource:'fish',sources:{fish}})
  const id=pack.figures[figureId].voice.voice
  pack=(await library.saveFigureVoiceBinding({packId:pack.manifest.id,figureId,expectedRevision:pack.revision,binding:{voice:id,source:'fish',language:'zh'}})).snapshot
  const azure={kind:'preset',provider:'azure',voiceName:'ja-JP-NanamiNeural'}
  await writer().saveVoice({name:'新名字',language:'ja',defaultSource:'azure',sources:{fish:{...fish,serviceId:'cloud'},azure},variants:{normal:{name:'原声',tuning:{azure:{rate:10}}}}})
  const saved=pack.manifest.voiceLibrary.voices[id]
  assert.deepEqual([saved.name,saved.defaultSource,saved.sources.azure,saved.sources.fish.serviceId],['新名字','azure',azure,'cloud'])
  assert.deepEqual(saved.variants.normal.tuning,{azure:{rate:10}},'the parameters stay with the voice')
  assert.deepEqual(pack.figures[figureId].voice,{voice:id},'the same voice; the source and language the figure had chosen before are gone')
})
