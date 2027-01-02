import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
const require=createRequire(import.meta.url)
const {createStageSourceWidgets}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/source-widgets.cjs')
function fixture({prepare,...options}={}){
 const dom=new JSDOM('<!doctype html><main class="fork-gal-stage"></main>',{url:'https://example.test'}),{window}=dom,document=window.document
 const previous={window:globalThis.window,document:globalThis.document,act:globalThis.IS_REACT_ACT_ENVIRONMENT}
 globalThis.window=window;globalThis.document=document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const jobs=new Map(),subscriptions=new Set();let serial=0,observers=0,widgetReads=0
 const prefs={get:()=>null,subscribe:fn=>{subscriptions.add(fn);return ()=>subscriptions.delete(fn)}}
 window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}})
 window.ResizeObserver=class{constructor(){observers++}observe(){}disconnect(){observers--}}
 window.requestAnimationFrame=fn=>window.setTimeout(fn,0)
 window.cancelAnimationFrame=id=>window.clearTimeout(id)
 const foreground={setInterval:fn=>{jobs.set(++serial,fn);return serial},clearInterval:id=>jobs.delete(id),setTimeout:fn=>{jobs.set(++serial,fn);return serial},clearTimeout:id=>jobs.delete(id)}
 const context={state:null,refs:new Map()}
 prepare?.(window)
 const plugin=createStageSourceWidgets({React,window,document,storage:window.localStorage,foreground,
  views:{sourceDevice:{modId:'dsh.phone',presentation:'getStagePhonePresentation',glyph:'phone',mark:'mark',group:'group',threads:state=>state?.threads,prefs,min:()=>50},admission:{shown:{get:()=>true,settled:()=>Promise.resolve()}},scene:{rects:()=>[]}},
  sessions:()=>({owner:{getWidgetContext(){widgetReads++;return context}}}),sandbox:{theme:()=>null,stopSfx(){},scroll(){}},
  playerErrorText:String,useModOptions:()=>null,...options})
 const mount=document.querySelector('main'),root=createRoot(mount)
 return {plugin,mount,root,jobs,subscriptions,window,document,get observers(){return observers},get widgetReads(){return widgetReads},
  close(){try{plugin.dispose()}finally{act(()=>root.unmount());dom.window.close();Object.assign(globalThis,{window:previous.window,document:previous.document,IS_REACT_ACT_ENVIRONMENT:previous.act})}}}
}
test('stopping phone settings prevents queued writes after an in-flight config read',async()=>{
 let finish;const calls=[]
 const f=fixture({rpc:(method,args)=>{calls.push(method);if(method==='getModConfig')return new Promise(resolve=>finish=resolve);return Promise.resolve({sources:[]})}})
 let settings
 function View(){settings=f.plugin.usePhoneSettings({sessionId:'s'});return null}
 try {
 act(()=>f.root.render(React.createElement(View)))
 let work
 await act(async()=>{work=settings.request({op:'save',key:'sound',layer:'card',value:{fixed:false}});await Promise.resolve()})
 assert.deepEqual(calls,['getModConfig','listModConfigSources'])
 act(()=>f.plugin.dispose())
 await act(async()=>{finish({schema:[],card:{},global:{},resolved:{},revision:1});await work})
 assert.deepEqual(calls,['getModConfig','listModConfigSources'])
 await assert.rejects(settings.request({op:'load'}),{name:'AbortError'})
 }finally{f.close()}
})
test('a phone config response from the prior session cannot replace the new session view',async()=>{
 const pending=new Map()
 const f=fixture({rpc:(method,args,id)=>method==='getModConfig'?new Promise(resolve=>pending.set(id,resolve)):Promise.resolve({sources:[]})})
 let settings
 function View({id}){settings=f.plugin.usePhoneSettings({sessionId:id});return null}
 try {
 act(()=>f.root.render(React.createElement(View,{id:'old'})))
 let old;await act(async()=>{old=settings.request({op:'load'})})
 act(()=>f.root.render(React.createElement(View,{id:'new'})))
 let current;await act(async()=>{current=settings.request({op:'load'})})
 await act(async()=>{pending.get('new')({schema:[],card:{},global:{},resolved:{},revision:2});await current})
 const accepted=settings.view
 await act(async()=>{pending.get('old')({schema:[],card:{},global:{},resolved:{},revision:1});await old})
 assert.equal(settings.view,accepted)
 }finally{f.close()}
})
test('a late widget avatar lease is released without warming the shared cache after stop',async()=>{
 let finish,prepared=0,released=0
 const f=fixture({characters:{face:(config,name,sessionId)=>({identity:'face',revision:1,sessionId})},
  avatarCache:{subscribe:()=>()=>{},get:()=>null,ready:()=>null,prepare:()=>prepared++},
  sessions:()=>({resourceOwner:{acquire:()=>new Promise(resolve=>finish=resolve)}})})
 function View(){f.plugin.useFaces({config:{},sessionId:'s',source:{sessionId:'s',authorityEpoch:1},names:['person'],px:96});return null}
 try {
 act(()=>f.root.render(React.createElement(View)))
 act(()=>f.plugin.dispose())
 await act(async()=>{finish({handle:{url:'blob:face'},release:()=>released++});await Promise.resolve()})
 assert.equal(released,1);assert.equal(prepared,0)
 }finally{f.close()}
})
test('a phone contact keeps one face across rounds, outfit changes and moods',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs'),drawn=[]
 // The card face is the contact's only face; the stage portrait follows the current outfit and mood.
 const characters=[{alias:'alice',name:'Alice',avatarMedia:{default:{identity:'alice-default-calm',revision:1},moods:{happy:{identity:'alice-happy'},sad:{identity:'alice-sad'}}}}]
 const f=fixture({phoneProtocol,
  characters:{character:(config,name)=>config.characters.find(row=>row.alias===(name?.alias ?? name)),
   face:(config,name,sessionId)=>{const row=config.characters.find(row=>row.alias===name);return row ? {...row.avatarMedia.default,sessionId} : null}},
  figureResolution:{resolveFigureName:(rows,id)=>{const row=rows.find(value=>value.actorKey===id);return row ? {status:'resolved',row,actorKey:id} : {status:'unresolved'}}},
  avatarCache:{subscribe:()=>()=>{},get:face=>'card:'+face.identity,ready:face=>'card:'+face.identity,prepare(){}},
  sessions:()=>({owner:{getWidgetContext:()=>null}}),
  // Thumbnails are drawn from the face's image: a canvas here keeps the url it drew.
  prepare:window=>{
   window.Image=class{set src(value){this.url=value;this.naturalWidth=this.naturalHeight=64;queueMicrotask(()=>this.onload())}get src(){return this.url}}
   window.HTMLCanvasElement.prototype.getContext=function(){return {drawImage:image=>{this.drawn=image.src;drawn.push(image.src)}}}
   // Encoded through toBlob and read back as a data url (source-widgets.cjs): the fake blob carries the url it drew.
   window.HTMLCanvasElement.prototype.toBlob=function(done){done({thumb:'thumb:'+this.drawn})}
   window.FileReader=class{readAsDataURL(blob){queueMicrotask(()=>{this.result=blob.thumb;this.onload()})}}
  }})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'corner-right'}}}}}
 const round=(turn,mood,outfitKey)=>({turn,page:0,pages:[{kind:'line',para:1,alias:'alice',name:'Alice',mood,text:'hi '+turn}],
  actors:{alice:{outfitKey,figure:{packId:'p',figureId:'f'}}},
  record:{phase:'done',through:1,token:{bindingKey:'b',sourceKey:'k'+turn,generation:1},entries:[{at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'alice',side:'in'}}]}]}})
 let value
 function View(props){value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},config:{characters},widgets:[phone],enabled:true,mode:'live',
  readHistory:()=>Promise.resolve(null),phoneThreadsRpc:()=>Promise.resolve(null),
  avatarOf:()=>({src:'stage:'+props.mood+':'+props.actors.alice.outfitKey}),...props});return null}
 const faces=()=>{const source=value.items.find(item=>item.ref.modId==='dsh.phone').source
  const person=source.threads.flatMap(thread=>thread.participants).find(row=>row.id==='alice')
  return {contact:source.avatars[person.avatar],messages:source.messages.map(row=>row.avatar ?? null)}}
 try {
 const seen=[]
 for (const props of [round(1,'happy','i01'),round(2,'sad','i05'),round(3,'angry','i02')]) {
  await act(async()=>{f.root.render(React.createElement(View,props));await new Promise(resolve=>setTimeout(resolve,0))})
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0))})
  seen.push(faces())
 }
 // The header, every bubble, the banner and the call read the contact face; no message carries a face of its own.
 assert.deepEqual(seen,Array(3).fill({contact:'thumb:card:alice-default-calm',messages:[null]}))
 assert.deepEqual([...new Set(drawn)],['card:alice-default-calm'])
 }finally{f.close()}
})
test('a real phone that covers the stage stops the 100 ms re-measure until it is put away',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 // A real phone: a narrow viewport with a coarse pointer, so the open phone is the device itself.
 const f=fixture({phoneProtocol,sessions:()=>({owner:{getWidgetContext:()=>null}}),prepare:window=>{
  window.matchMedia=query=>({matches:query.includes('coarse'),addEventListener(){},removeEventListener(){}})
  Object.assign(window,{innerWidth:390,innerHeight:844});Object.defineProperty(window.document,'hidden',{value:false})
  Object.assign(window,{requestAnimationFrame:()=>0,cancelAnimationFrame(){}})
 }})
 f.mount.getBoundingClientRect=()=>({left:0,top:0,width:390,height:844})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'corner-right'}}}}}
 let value
 function View(){value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},config:{characters:[]},widgets:[phone],turn:1,page:0,
  pages:[{kind:'line',para:1,name:'Alice',text:'hi'}],enabled:true,mode:'live',readHistory:()=>Promise.resolve(null),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,0))})
 try {
 act(()=>f.root.render(React.createElement(View)));await settle()
 assert.equal(f.jobs.size,1,'the stage is in view')
 assert.equal(value.covered,false)
 const item=()=>value.items.find(row=>row.ref.modId==='dsh.phone')
 act(()=>value.action(item().key,'open'));act(()=>value.onReady(item().identity,true));await settle()
 assert.equal(item().presentation.device?.kind,'phone')
 assert.equal(f.jobs.size,0,'nothing re-measures under the opaque phone')
 assert.equal(value.covered,true,'the stage reports the cover to other plugins')
 act(()=>value.action(item().key,'collapse'));await settle()
 assert.equal(f.jobs.size,1,'putting it away measures again')
 assert.equal(value.covered,false)
 }finally{f.close()}
})
test('a projected phone makes zero getStagePhonePresentation requests across settling re-renders and remounts',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs'),reads=[]
 const f=fixture({phoneProtocol,sessions:()=>({owner:{getWidgetContext:()=>null}}),
  rpc:(method,args)=>{if(method==='getStagePhonePresentation'){reads.push(args.turn+':'+args.at);return Promise.resolve({status:'ready',widgets:[]})}return Promise.resolve(null)}})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'corner-right'}}}}}
 const record={phase:'done',through:2,assetRevision:3,token:{bindingKey:'b',sourceKey:'k2',generation:1},entries:[]}
 const earlier={turn:1,pages:[],record:{phase:'done',through:0,token:{bindingKey:'b',sourceKey:'k1',generation:1},entries:[]}}
 function View({rows,page=0}){f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},config:{characters:[]},widgets:[phone],turn:2,page,record,assetRevision:3,
  pages:[{kind:'line',para:1,name:'Alice',text:'hi'},{kind:'line',para:2,name:'Alice',text:'again'}],enabled:true,mode:'live',readHistory:()=>Promise.resolve({rows}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
 act(()=>f.root.render(React.createElement(View,{rows:[earlier]})));await settle()
 act(()=>f.root.render(React.createElement(View,{rows:[{...earlier}]})));await settle()
 act(()=>f.root.render(React.createElement('div')));await settle()
 act(()=>f.root.render(React.createElement(View,{rows:[earlier],page:1})));await settle()
 assert.deepEqual(reads,[])
 }finally{f.close()}
})

test('a seen source widget absent on the current page reads its window once across settling re-renders and same-page remount, and invalidates on revision change',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs'),reads=[]
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'}}}}}
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{if(method==='getAssetPackPresentation' && args.widgetWindow){reads.push(args.turn+':'+args.at);return Promise.resolve({status:'ready',widgets:[radio]})}return Promise.resolve(null)}})
 const turn1Record={phase:'done',through:1,assetRevision:3,token:{bindingKey:'b',sourceKey:'k1',generation:1},entries:[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]}
 const turn1Pages=[{kind:'line',para:1,name:'HQ',text:'signal'}]
 const earlier={turn:1,sourceKey:'k1',pages:turn1Pages,record:turn1Record}
 const makeTurn2Record=rev=>({phase:'done',through:2,assetRevision:rev,token:{bindingKey:'b',sourceKey:'k2',generation:1},entries:[]})
 let value
 function View({turn=2,widgets=[],rows=[earlier],rev=3,record=makeTurn2Record(rev),pages=[{kind:'line',para:1,name:'Alice',text:'hi'},{kind:'line',para:2,name:'Alice',text:'next'}]}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:'k'+turn,generation:1},config:{characters:[]},widgets,turn,page:0,record,assetRevision:rev,
   pages,enabled:true,mode:'live',readHistory:()=>Promise.resolve({rows}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  // Seen on Turn 1 (projected in widgets): registers in session widget context without window RPC.
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio],rows:[],record:turn1Record,pages:turn1Pages})));await settle()
  assert.deepEqual(reads,[])
  // Absent on Turn 2 (`widgets: []`): settling re-renders and unmount/remount on the same page share the single ready window read.
  act(()=>f.root.render(React.createElement(View,{rows:[earlier],rev:3})));await settle()
  act(()=>f.root.render(React.createElement(View,{rows:[{...earlier}],rev:3})));await settle()
  act(()=>f.root.render(React.createElement('div')));await settle()
  act(()=>f.root.render(React.createElement(View,{rows:[earlier],rev:3})));await settle()
  assert.deepEqual(reads,['2:1'])
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
  // Bumping assetRevision invalidates the cached window read and re-validates once.
  act(()=>f.root.render(React.createElement(View,{rows:[earlier],rev:4})));await settle()
  assert.deepEqual(reads,['2:1','2:1'])
 }finally{f.close()}
})

test('paging forward and backward across a current-turn source mark never displays early and revokes on back-paging',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'}}}}}
 const pages=[1,2,3,4].map(para=>({kind:'line',para,name:'HQ',text:'line '+para}))
 const turn2Record={phase:'done',through:4,assetRevision:1,token:{bindingKey:'b',sourceKey:'k2',generation:1},entries:[{at:3,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]}
 const turn1Unmarked={turn:1,sourceKey:'k1',pages:[{kind:'line',para:1,name:'Alice',text:'hello'}],record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'k1',generation:1},entries:[]}}
 const reads=[]
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    reads.push(args.turn+':'+args.at)
    // Mirrors widget-window-projection.js `entry.at <= at` authorization on the current turn (Turn 1 has no mark).
    const authorized=turn2Record.entries.some(entry=>entry.at<=turn2Record.through && entry.at<=args.at && entry.ops.some(op=>op.op==='widget.source' && op.ref.assetId==='radio'))
    return Promise.resolve(authorized ? {status:'ready',widgets:[radio]} : {status:'revoked',widgets:[]})
   }
   return Promise.resolve(null)
  }})
 let value
 function View({page,widgets}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn:2,sourceKey:'k2',generation:1},
   config:{characters:[]},widgets,turn:2,page,record:turn2Record,assetRevision:1,pages,enabled:true,mode:'live',
   readHistory:()=>Promise.resolve({rows:[turn1Unmarked]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  // Seed context.refs by first visiting Turn 2 at para 3 with projected widget, then jump back to para 1 with widgets:[].
  act(()=>f.root.render(React.createElement(View,{page:2,widgets:[radio]})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
  // Jump backward to para 1 (page 0, before mark at para 3) with widgets:[]: must NOT show synchronously nor after settle!
  act(()=>f.root.render(React.createElement(View,{page:0,widgets:[]})))
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'must not flash held widget synchronously when paging back before its earliest mark')
  await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'para 1 before mark must stay unauthorized')
  // Advance to para 2 (still before mark at para 3): reuses unmarked prefix [1..2] without another RPC and stays hidden.
  const countAfterPara1=reads.length
  act(()=>f.root.render(React.createElement(View,{page:1,widgets:[]})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'para 2 before mark must not display early')
  assert.equal(reads.length,countAfterPara1,'unmarked prefix [1..2] reuses authorization basis')
  // Advance across mark to para 3 (`widgets: []`): authorization basis changes (`0 -> 3`), queries `2:3` and mounts!
  act(()=>f.root.render(React.createElement(View,{page:2,widgets:[]})));await settle()
  assert.equal(reads.at(-1),'2:3')
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true,'para 3 at mark authorizes widget')
  // Advance to para 4 (`widgets: []`): reuses marked interval `[3..4]` without another RPC!
  const countAtPara3=reads.length
  act(()=>f.root.render(React.createElement(View,{page:3,widgets:[]})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true,'para 4 after mark stays authorized')
  assert.equal(reads.length,countAtPara3,'marked interval [3..4] reuses authorization basis')
  // Page backward across mark (`para 4 -> para 2`) both with `widgets: []` and with `widgets: [radio]`: immediately hidden!
  for (const w of [[],[radio]]) {
   act(()=>f.root.render(React.createElement(View,{page:1,widgets:w})))
   assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'synchronous back-page before mark must immediately hide widget')
   await settle()
   assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'settled back-page before mark must stay hidden')
  }
 }finally{f.close()}
})

test('revocation removes historical source widget immediately and late out-of-order responses never resurrect it',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'}}}}}
 let lateResolve=null,mode='ready'
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    if(mode==='slow')return new Promise(resolve=>{lateResolve=resolve})
    if(mode==='revoked')return Promise.resolve({status:'revoked',widgets:[]})
    return Promise.resolve({status:'ready',widgets:[radio]})
   }
   return Promise.resolve(null)
  }})
 const turn1={turn:1,sourceKey:'k1',pages:[{kind:'line',para:1,name:'HQ',text:'msg'}],record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'k1',generation:1},entries:[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]}}
 const pages=[{kind:'line',para:1,name:'Alice',text:'p1'},{kind:'line',para:2,name:'Alice',text:'p2'}]
 let value
 function View({turn=2,widgets=[],rev=1,page=0}){
  const record=turn===1 ? turn1.record : {phase:'done',through:2,assetRevision:rev,token:{bindingKey:'b',sourceKey:'k2',generation:1},entries:[]}
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:'k'+turn,generation:1},
   config:{characters:[]},widgets,turn,page,record,assetRevision:rev,pages:turn===1?turn1.pages:pages,enabled:true,mode:'live',
   readHistory:()=>Promise.resolve({rows:[turn1]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio],rev:1})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,widgets:[],rev:1,page:0})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
  // Start a slow in-flight check at rev 2, then supersede it with rev 3 returning `revoked`.
  mode='slow'
  act(()=>f.root.render(React.createElement(View,{turn:2,widgets:[],rev:2,page:0})));await settle()
  mode='revoked'
  act(()=>f.root.render(React.createElement(View,{turn:2,widgets:[],rev:3,page:0})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'revoked widget is removed immediately')
  // Late ready response from rev 2 arrives out of order: must NOT resurrect the revoked widget!
  await act(async()=>{lateResolve({status:'ready',widgets:[radio]});await new Promise(resolve=>setTimeout(resolve,0))})
  await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'late response must not resurrect revoked widget')
  act(()=>f.root.render(React.createElement(View,{turn:2,widgets:[],rev:3,page:1})));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'subsequent page turns keep revoked widget unmounted')
 }finally{f.close()}
})

test('failed, stale, or rejected window responses are not cached as whole-turn results',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'}}}}}
 const outcomes=[
  ()=>Promise.resolve({status:'failed',widgets:[]}),
  ()=>Promise.resolve({status:'stale',widgets:[]}),
  ()=>Promise.reject(new Error('transient rpc failure')),
  ()=>Promise.resolve({status:'ready',widgets:[radio]}),
 ]
 let calls=0
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    const fn=outcomes[Math.min(calls,outcomes.length-1)];calls++;return fn()
   }
   return Promise.resolve(null)
  }})
 const turn1={turn:1,sourceKey:'k1',pages:[{kind:'line',para:1,name:'HQ',text:'msg'}],record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'k1',generation:1},entries:[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]}}
 const turn2Pages=[1,2,3,4].map(para=>({kind:'line',para,name:'Alice',text:'p'+para}))
 const turn2Record={phase:'done',through:4,assetRevision:1,token:{bindingKey:'b',sourceKey:'k2',generation:1},entries:[]}
 let value
 function View({turn=2,widgets=[],page=0}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:'k'+turn,generation:1},
   config:{characters:[]},widgets,turn,page,record:turn===1?turn1.record:turn2Record,assetRevision:1,pages:turn===1?turn1.pages:turn2Pages,
   enabled:true,mode:'live',readHistory:()=>Promise.resolve({rows:[turn1]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio]})));await settle()
  // Call 1 (`failed`) on page 0 -> not cached in sourceWindowReads (remount retries!).
  act(()=>f.root.render(React.createElement(View,{page:0})));await settle()
  assert.equal(calls,1)
  act(()=>f.root.render(React.createElement('div')));await settle()
  // Call 2 (`stale`) on remount at page 0 -> not cached as whole-turn grant (page 1 retries!).
  act(()=>f.root.render(React.createElement(View,{page:0})));await settle()
  assert.equal(calls,2)
  // Call 3 (rejection) on page 1 -> not cached as whole-turn grant (page 2 retries!).
  act(()=>f.root.render(React.createElement(View,{page:1})));await settle()
  assert.equal(calls,3)
  // Call 4 (`ready`) on page 2 -> recovers and mounts!
  act(()=>f.root.render(React.createElement(View,{page:2})));await settle()
  assert.equal(calls,4)
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
  // Page 3 now reuses the settled `ready` grant without another RPC!
  act(()=>f.root.render(React.createElement(View,{page:3})));await settle()
  assert.equal(calls,4)
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
 }finally{f.close()}
})

test('incremental phone projection matches cold full messages and ordering, and never mixes messages across history rewrite, branch switch, or session switch',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'corner-right'}}}}}
 const characters=[
  {alias:'f_alice',name:'Alice',aliases:['alice']},
  {alias:'f_bob',name:'Bob',aliases:['bob']},
  {alias:'f_carol',name:'Carol',aliases:['carol']},
 ]
 const find=(rows,id)=>rows.find(v=>v.actorKey===id) || rows.find(v=>v.name?.toLowerCase()===String(id).toLowerCase() || v.aliases?.includes(id))
 const makeHarness=()=>{
  const f=fixture({phoneProtocol,
   characters:{character:(config,name)=>config.characters.find(r=>r.alias===(name?.alias ?? name)),face:()=>null},
   figureResolution:{resolveFigureName:(rows,id)=>{const row=find(rows,id);return row ? {status:'resolved',row,actorKey:row.actorKey} : {status:'unknown'}}},
   avatarCache:{subscribe:()=>()=>{},get:()=>null,ready:()=>null,prepare(){}},
   rpc:()=>Promise.resolve(null)})
  const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
  return {f,settle}
 }
 // Normalize out function identity on voiceHandles; compare EVERY data field of `phone.source` including full messages array & exact order!
 const extractPhoneSource=stage=>{
  const item=stage.items.find(row=>row.ref.modId==='dsh.phone')
  assert.ok(item?.source,'phone source must exist')
  return JSON.parse(JSON.stringify(item.source))
 }
 const turn1V1={
  turn:1,sourceKey:'s1-t1-v1',
  pages:[
   {kind:'line',para:1,anchor:{para:1,offset:0},alias:'alice',name:'Alice',text:'Turn1-A part1 '},
   {kind:'line',para:1,anchor:{para:1,offset:14},alias:'alice',name:'Alice',text:'part2'},
   {kind:'line',para:2,anchor:{para:2,offset:0},alias:'f_bob',name:'Bob',text:'Turn1-Group hello'},
  ],
  record:{phase:'done',through:2,assetRevision:1,token:{bindingKey:'b',sourceKey:'s1-t1-v1',generation:1},entries:[
   {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'alice',side:'in'}},{op:'mod.command',modId:'dsh.phone',commandId:'group',params:{thread:'grp_band',name:'Band Group',participants:['$player','f_alice','f_bob']}}]},
   {at:2,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{thread:'grp_band',sender:'f_bob',side:'in'}}]},
  ]},
 }
 const turn2={
  turn:2,sourceKey:'s1-t2',
  pages:[
   {kind:'line',para:1,anchor:{para:1,offset:0},alias:'$player',name:'你',text:'Turn2 reply to Alice'},
   {kind:'line',para:2,anchor:{para:2,offset:0},alias:'f_carol',name:'Carol',text:'Turn2 NPC->NPC secret'},
   {kind:'line',para:3,anchor:{para:3,offset:0},alias:'f_alice',name:'Alice',text:'Turn2 voice note',voice:{click(){}}},
  ],
  record:{phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:'s1-t2',generation:1},entries:[
   {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_alice',side:'out'}}]},
   {at:2,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_carol',to:'f_bob',side:'in'}}]},
   {at:3,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_alice',side:'in',form:'voice'}}]},
  ]},
 }
 const turn3Pages=[
  {kind:'line',para:1,anchor:{para:1,offset:0},alias:'f_alice',name:'Alice',text:'Turn3 message #1 to player'},
  {kind:'narration',para:2,anchor:{para:2,offset:0},text:'Narration between messages'},
  {kind:'line',para:3,anchor:{para:3,offset:0},alias:'f_bob',name:'Bob',text:'Turn3 message #2 in group'},
 ]
 const turn3Record={phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:'s1-t3',generation:1},entries:[
  {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_alice',side:'in'}}]},
  {at:3,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{thread:'grp_band',sender:'f_bob',side:'in'}}]},
 ]}
 const directory={enabled:true,playerId:null,contacts:characters.map(c=>({id:c.alias,name:c.name})),threads:[]}

 const cloneRowsUncached=rows=>rows.map(r=>({...r,pages:[...r.pages],record:{...r.record,entries:[...r.record.entries]}}))
 const coldSnapshotAt=async(props,savedReadsJson,historyRows)=>{
  const {f:cf,settle:cSettle}=makeHarness()
  if(savedReadsJson)cf.window.localStorage.setItem('fork-phone-read',savedReadsJson)
  const freshRows=cloneRowsUncached(historyRows)
  let coldVal
  function Cold(){coldVal=cf.plugin.useStage({rootRef:{current:cf.mount},config:{characters},widgets:[phone],enabled:true,mode:'live',
   historyVoice:line=>line.voice || null,phoneThreadsRpc:()=>Promise.resolve(directory),...props,
   readHistory:()=>Promise.resolve({rows:freshRows})});return null}
  try {
   act(()=>cf.root.render(React.createElement(Cold)));await cSettle()
   if(props.typedPrefix!==undefined){act(()=>coldVal.onVisible(props.typedPrefix));await cSettle()}
   return extractPhoneSource(coldVal)
  }finally{cf.close()}
 }

 const {f,settle}=makeHarness()
 let liveVal
 function Live(props){liveVal=f.plugin.useStage({rootRef:{current:f.mount},config:{characters},widgets:[phone],enabled:true,mode:'live',
  historyVoice:line=>line.voice || null,phoneThreadsRpc:()=>Promise.resolve(directory),...props});return null}

 try {
  const s1Main={sessionId:'s1',authorityEpoch:1,branchId:'main',turn:3,sourceKey:'s1-t3',generation:1}
  // 1. Step through Turn 3 pages (including typewriter partial reveal + finished reveal + back-paging) and assert FULL deepEqual on entire phone.source!
  for (const step of [
   {page:0,revealed:false,typedPrefix:'Turn3 msg...'},
   {page:0,revealed:true,typedPrefix:turn3Pages[0].text},
   {page:1,revealed:true},
   {page:2,revealed:true,typedPrefix:turn3Pages[2].text},
   {page:0,revealed:true,typedPrefix:turn3Pages[0].text},
  ]) {
   const props={sessionId:'s1',source:s1Main,turn:3,page:step.page,pages:turn3Pages,record:turn3Record,assetRevision:1,revealed:step.revealed,
    readHistory:()=>Promise.resolve({rows:[turn1V1,turn2]})}
   act(()=>f.root.render(React.createElement(Live,props)));await settle()
   if(step.typedPrefix!==undefined){act(()=>liveVal.onVisible(step.typedPrefix));await settle()}
   const actual=extractPhoneSource(liveVal)
   const expected=await coldSnapshotAt({...props,typedPrefix:step.typedPrefix},f.window.localStorage.getItem('fork-phone-read'),[turn1V1,turn2])
   assert.deepEqual(actual.messages,expected.messages,`step page=${step.page} revealed=${step.revealed}: full messages array and order must match 100%`)
   assert.deepEqual(actual,expected,`step page=${step.page} revealed=${step.revealed}: entire phone.source projection must match 100%`)
  }
  assert.ok(extractPhoneSource(liveVal).messages.some(m=>m.text==='Turn1-A part1 part2'))

  // 2. Rewrite historical Turn 1 (`s1-t1-v1 -> s1-t1-v2`) within the SAME scope (`authorityEpoch: 1`):
  // old Turn 1 text & group message must vanish, and rewritten message must match cold render in exact order!
  const turn1Rewritten={
   turn:1,sourceKey:'s1-t1-v2',
   pages:[{kind:'line',para:1,anchor:{para:1,offset:0},alias:'f_alice',name:'Alice',text:'Turn1-REWRITTEN clean'}],
   record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'s1-t1-v2',generation:2},entries:[
    {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_alice',side:'in'}}]},
   ]},
  }
  const rewriteProps={sessionId:'s1',source:s1Main,turn:3,page:0,pages:turn3Pages,record:turn3Record,assetRevision:1,revealed:true,
   readHistory:()=>Promise.resolve({rows:[turn1Rewritten,turn2]})}
  // Re-open phone (`action(..., 'open')`) so useWidgetStage re-reads history within the same scope and picks up the rewritten Turn 1.
  act(()=>liveVal.action(JSON.stringify(['dsh.phone','source']),'open'))
  act(()=>f.root.render(React.createElement(Live,rewriteProps)));await settle()
  act(()=>liveVal.action(JSON.stringify(['dsh.phone','source']),'collapse'))
  act(()=>f.root.render(React.createElement(Live,rewriteProps)));await settle()
  act(()=>liveVal.onVisible(turn3Pages[0].text));await settle()
  const afterRewrite=extractPhoneSource(liveVal)
  assert.equal(afterRewrite.messages.some(m=>m.text.includes('Turn1-A')),false,'rewritten historical message must not linger')
  assert.equal(afterRewrite.messages[0].text,'Turn1-REWRITTEN clean','oldest message in Alice thread must be the rewritten Turn 1 message')
  assert.deepEqual(afterRewrite,await coldSnapshotAt({...rewriteProps,typedPrefix:turn3Pages[0].text},f.window.localStorage.getItem('fork-phone-read'),[turn1Rewritten,turn2]),'rewritten history full phone.source must match cold render')

  // 3. Switch branch (`branchId: 'main' -> 'branch-alt'`): zero messages, threads, or phones from `main` may leak!
  const altTurn1={
   turn:1,sourceKey:'alt-t1',
   pages:[{kind:'line',para:1,anchor:{para:1,offset:0},alias:'f_carol',name:'Carol',text:'Alt branch Carol only'}],
   record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'alt-t1',generation:1},entries:[
    {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_carol',side:'in'}}]},
   ]},
  }
  const altTurn2Pages=[{kind:'line',para:1,anchor:{para:1,offset:0},alias:'$player',name:'你',text:'Alt branch reply'}]
  const altTurn2Record={phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'alt-t2',generation:1},entries:[
   {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_carol',side:'out'}}]},
  ]}
  const branchProps={sessionId:'s1',source:{sessionId:'s1',authorityEpoch:3,branchId:'branch-alt',turn:2,sourceKey:'alt-t2',generation:1},
   turn:2,page:0,pages:altTurn2Pages,record:altTurn2Record,assetRevision:1,revealed:true,readHistory:()=>Promise.resolve({rows:[altTurn1]})}
  act(()=>f.root.render(React.createElement(Live,branchProps)));await settle()
  act(()=>liveVal.onVisible(altTurn2Pages[0].text));await settle()
  const afterBranch=extractPhoneSource(liveVal)
  assert.deepEqual(afterBranch.threads.map(t=>t.id),['f_carol'],'branch switch must not leak threads from main branch')
  assert.deepEqual(afterBranch.messages.map(m=>m.text),['Alt branch Carol only','Alt branch reply'])
  assert.deepEqual(afterBranch,await coldSnapshotAt({...branchProps,typedPrefix:altTurn2Pages[0].text},f.window.localStorage.getItem('fork-phone-read'),[altTurn1]),'branch switch full phone.source must match cold render')

  // 4. Switch session (`sessionId: 's1' -> 's2'`): zero messages, threads, or context refs from `s1` may leak!
  const s2Pages=[{kind:'line',para:1,anchor:{para:1,offset:0},alias:'f_bob',name:'Bob',text:'Session 2 fresh message'}]
  const s2Record={phase:'done',through:1,assetRevision:1,token:{bindingKey:'b2',sourceKey:'s2-t1',generation:1},entries:[
   {at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact:'f_bob',side:'in'}}]},
  ]}
  const s2Props={sessionId:'s2',source:{sessionId:'s2',authorityEpoch:1,branchId:'main',turn:1,sourceKey:'s2-t1',generation:1},
   turn:1,page:0,pages:s2Pages,record:s2Record,assetRevision:1,revealed:true,readHistory:()=>Promise.resolve({rows:[]})}
  act(()=>f.root.render(React.createElement(Live,s2Props)));await settle()
  act(()=>liveVal.onVisible(s2Pages[0].text));await settle()
  const afterSession=extractPhoneSource(liveVal)
  assert.deepEqual(afterSession.threads.map(t=>t.id),['f_bob'],'session switch must not leak threads from prior session')
  assert.deepEqual(afterSession.messages.map(m=>m.text),['Session 2 fresh message'])
  assert.deepEqual(afterSession,await coldSnapshotAt({...s2Props,typedPrefix:s2Pages[0].text},f.window.localStorage.getItem('fork-phone-read'),[]),'session switch full phone.source must match cold render')
 }finally{f.close()}
})

test('rewriting an earlier turn in history invalidates historical source-widget grants and revokes removed marks within the same scope',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'}}}}}
 let currentTurn1={
  turn:1,sourceKey:'t1-with-radio',
  pages:[{kind:'line',para:1,name:'HQ',text:'Original radio transmission'}],
  record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'t1-with-radio',generation:1},entries:[
   {at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]},
  ]},
 }
 const windowCalls=[]
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    windowCalls.push(args.turn+':'+args.at+':'+currentTurn1.sourceKey)
    const hasMark=currentTurn1.record.entries.some(e=>e.ops.some(op=>op.op==='widget.source' && op.ref.assetId==='radio'))
    return Promise.resolve(hasMark ? {status:'ready',widgets:[radio]} : {status:'revoked',widgets:[]})
   }
   return Promise.resolve(null)
  }})
 const turn2Pages=[{kind:'line',para:1,name:'Alice',text:'Turn 2 line'}]
 const turn2Record={phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'t2',generation:1},entries:[]}
 let value
 function View({turn=2,widgets=[]}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:turn===1?currentTurn1.sourceKey:'t2',generation:1},
   config:{characters:[]},widgets,turn,page:0,record:turn===1?currentTurn1.record:turn2Record,assetRevision:1,pages:turn===1?currentTurn1.pages:turn2Pages,
   enabled:true,mode:'live',readHistory:()=>Promise.resolve({rows:[currentTurn1]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio]})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,widgets:[]})));await settle()
  const radioKey=JSON.stringify(['pack-1','widgets','radio'])
  act(()=>value.action(radioKey,'open'));await settle()
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),true)
  const itemBefore=value.items.find(item=>item.ref.assetId==='radio')
  assert.deepEqual(itemBefore.source.messages.map(m=>m.text),['Original radio transmission'])

  // Rewrite Turn 1 without the `widget.source` mark (same session, branch, authorityEpoch, and Turn 2 record/assetRevision!):
  currentTurn1={
   turn:1,sourceKey:'t1-rewritten-no-radio',
   pages:[{kind:'line',para:1,name:'Alice',text:'Plain dialogue after edit'}],
   record:{phase:'done',through:1,assetRevision:1,token:{bindingKey:'b',sourceKey:'t1-rewritten-no-radio',generation:2},entries:[]},
  }
  // Toggle collapse/open to trigger readHistory refresh on Turn 2 within the same scope:
  act(()=>value.action(radioKey,'collapse'));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  assert.equal(windowCalls.at(-1),'2:1:t1-rewritten-no-radio','rewriting historical turn must invalidate grantKey and re-query host window')
  assert.equal(value.items.some(item=>item.ref.assetId==='radio'),false,'historical widget whose earlier mark was removed by edit must be revoked')
 }finally{f.close()}
})

test('remountEdit: unmounting while an earlier turn is rewritten invalidates cross-remount window cache and shiftMark back-paging, while unmodified remount reads once',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'},compact:{width:200,height:48,minWidth:140,minHeight:44,anchor:'corner-right'}}}}}
 const radioKey=JSON.stringify(['pack-1','widgets','radio'])
 const makeRow=(turn,gen,hasRadio,at=1)=>({
  turn,sourceKey:`t${turn}-${gen}`,
  pages:[1,2,3].map(para=>({kind:'line',para,name:'HQ',text:`line ${gen}:${para}`})),
  record:{phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:`t${turn}-${gen}`,generation:gen},
   entries:hasRadio?[{at,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]:[]},
 })
 let earlier=makeRow(1,1,true),active=makeRow(2,1,false)
 const requests=[]
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    const marked=r=>r.record.entries.some(e=>(r.turn===1||e.at<=args.at) && e.ops.some(op=>op.ref.assetId==='radio'))
    const ok=marked(active) || marked(earlier)
    const status=ok ? 'ready' : 'revoked'
    requests.push([args.turn,args.at,status])
    return Promise.resolve({status,widgets:ok?[radio]:[]})
   }
   return Promise.resolve(null)
  }})
 Object.defineProperty(f.document,'hidden',{value:false})
 Object.assign(f.window,{innerWidth:1440,innerHeight:900})
 Object.defineProperty(f.mount,'offsetWidth',{value:1440})
 f.mount.getBoundingClientRect=()=>({left:0,top:0,width:1440,height:900})
 let value
 function View({turn,page,projected=false}){
  const r=turn===1 ? earlier : active
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:r.sourceKey,generation:1},
   config:{characters:[]},widgets:projected?[radio]:[],turn,page,pages:r.pages,record:r.record,assetRevision:1,enabled:true,mode:'live',
   readHistory:()=>Promise.resolve({unavailable:false,limited:false,rows:turn===2?[earlier]:[]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,page:0,projected:true})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  assert.equal(requests.length,1)
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking),i.presentation.state,i.presentation.suspended]),[['radio',false,'open',false]])
  act(()=>value.action(radioKey,'collapse'));await settle()
  act(()=>f.root.render(React.createElement('div')));await settle()

  // Unmodified remount (`same`): remount on Turn 2 page 0, reopen, and turn to page 1 -> still 1 total RPC!
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:1})));await settle()
  assert.equal(requests.length,1,'unmodified history across remount and next page must reuse the single window read')
  assert.equal(value.items.some(i=>i.ref.assetId==='radio' && !i.checking),true)

  // Unmount, rewrite Turn 1 (`remountEdit`) to remove `radio`, remount & reopen -> immediately revokes!
  act(()=>value.action(radioKey,'collapse'));await settle()
  act(()=>f.root.render(React.createElement('div')));await settle()
  earlier=makeRow(1,2,false)
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  assert.equal(requests.length,2,'rewritten earlier turn discovered after remount must bypass stale window cache and re-query')
  assert.deepEqual(value.items,[])
  act(()=>f.root.render(React.createElement(View,{turn:2,page:1})));await settle()
  assert.deepEqual(value.items,[])

  // `shiftMark`: after earlier-turn mark removal is observed at Turn 2 para 3, back-paging to para 2 must NOT flash synchronously!
  earlier=makeRow(1,3,true);active=makeRow(2,2,true,3)
  act(()=>f.root.render(React.createElement(View,{turn:1,page:0,projected:true})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
  earlier=makeRow(1,4,false)
  act(()=>f.root.render(React.createElement(View,{turn:2,page:2,projected:true})));await settle()
  act(()=>value.action(radioKey,'collapse'));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:1,projected:false})))
  assert.deepEqual(value.items,[],'back-paging before para 3 after earlier-turn mark removal must not flash checking placeholder synchronously')
  await settle()
  assert.deepEqual(value.items,[])
 }finally{f.close()}
})

test('deleteBeforeOpen: losing a witnessed earlier turn before first history open revokes across remount, while depth truncation (limited: true) still reads once',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const radio={ref:{packId:'pack-1',kind:'widgets',assetId:'radio'},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:'radio-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'},compact:{width:200,height:48,minWidth:140,minHeight:44,anchor:'corner-right'}}}}}
 const radioKey=JSON.stringify(['pack-1','widgets','radio'])
 const makeRow=(turn,gen,hasRadio)=>({
  turn,sourceKey:`t${turn}-${gen}`,
  pages:[1,2,3].map(para=>({kind:'line',para,name:'HQ',text:`line ${gen}:${para}`})),
  record:{phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:`t${turn}-${gen}`,generation:gen},
   entries:hasRadio?[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'}]}]:[]},
 })

 // 1) `deleteBeforeOpen`: Turn 1 visited, Turn 2 closed (never opened before unmount!), Turn 1 loses valid token (`rows: []`), remount & open:
 {
  let deleted=false
  const t1=makeRow(1,1,true),t2=makeRow(2,1,false),requests=[]
  const f=fixture({phoneProtocol,
   rpc:(method,args)=>{
    if(method==='getAssetPackPresentation' && args.widgetWindow){
     const status=!deleted ? 'ready' : 'revoked'
     requests.push([args.turn,args.at,status])
     return Promise.resolve({status,widgets:!deleted?[radio]:[]})
    }
    return Promise.resolve(null)
   }})
  Object.defineProperty(f.document,'hidden',{value:false})
  Object.assign(f.window,{innerWidth:1440,innerHeight:900})
  Object.defineProperty(f.mount,'offsetWidth',{value:1440})
  f.mount.getBoundingClientRect=()=>({left:0,top:0,width:1440,height:900})
  let value
  function View({turn,page,projected=false}){
   const r=turn===1 ? t1 : t2
   value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:r.sourceKey,generation:1},
    config:{characters:[]},widgets:projected?[radio]:[],turn,page,pages:r.pages,record:r.record,assetRevision:1,enabled:true,mode:'live',
    readHistory:()=>Promise.resolve({unavailable:false,limited:false,rows:turn===2 && !deleted?[t1]:[]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
  const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
  try {
   act(()=>f.root.render(React.createElement(View,{turn:1,page:0,projected:true})));await settle()
   act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
   assert.equal(requests.length,1)
   act(()=>f.root.render(React.createElement('div')));await settle()
   deleted=true
   act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
   act(()=>value.action(radioKey,'open'));await settle()
   assert.equal(requests.length,2,'missing previously witnessed Turn 1 in complete history must re-validate window grant')
   assert.deepEqual(value.items,[],'revoked widget after deleteBeforeOpen must be removed immediately')
   act(()=>f.root.render(React.createElement(View,{turn:2,page:1})));await settle()
   assert.deepEqual(value.items,[])
  }finally{f.close()}
 }

 // 2) Depth truncation (`limited: true`): Turn 1 omitted at Turn 25 only because depth=19 loaded Turns 24..6 -> keeps 1 window RPC!
 {
  const t1=makeRow(1,1,true),t25=makeRow(25,1,false)
  const truncatedRows=Array.from({length:19},(_,i)=>makeRow(24-i,1,i===0))
  const requests=[]
  const f=fixture({phoneProtocol,
   rpc:(method,args)=>{
    if(method==='getAssetPackPresentation' && args.widgetWindow){
     requests.push([args.turn,args.at])
     return Promise.resolve({status:'ready',widgets:[radio]})
    }
    return Promise.resolve(null)
   }})
  let value
  function View({turn,page,projected=false}){
   const r=turn===1 ? t1 : t25
   value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:r.sourceKey,generation:1},
    config:{characters:[]},widgets:projected?[radio]:[],turn,page,pages:r.pages,record:r.record,assetRevision:1,enabled:true,mode:'live',
    readHistory:()=>Promise.resolve({unavailable:false,limited:true,rows:truncatedRows}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
  const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
  try {
   act(()=>f.root.render(React.createElement(View,{turn:1,page:0,projected:true})));await settle()
   act(()=>f.root.render(React.createElement(View,{turn:25,page:0})));await settle()
   act(()=>f.root.render(React.createElement('div')));await settle()
   act(()=>f.root.render(React.createElement(View,{turn:25,page:0})));await settle()
   act(()=>value.action(radioKey,'open'));await settle()
   act(()=>f.root.render(React.createElement(View,{turn:25,page:1})));await settle()
   assert.equal(requests.length,1,'depth-truncated Turn 1 (limited: true) must not be mistaken for a deleted turn')
   assert.equal(value.items.some(i=>i.ref.assetId==='radio' && !i.checking),true)
  }finally{f.close()}
 }
})

test('mixed multi-ref window checks settle ready refs unsuspended while clearing and retrying failed siblings independently',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const makeWidget=id=>({ref:{packId:'pack-1',kind:'widgets',assetId:id},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:id+'-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'},compact:{width:200,height:48,minWidth:140,minHeight:44,anchor:'corner-right'}}}}})
 const radio=makeWidget('radio'),other=makeWidget('other')
 const radioKey=JSON.stringify(['pack-1','widgets','radio'])
 const pages=[1,2,3].map(para=>({kind:'line',para,name:'HQ',text:'line '+para}))
 const turn1={turn:1,sourceKey:'t1',pages,record:{phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:'t1',generation:1},
  entries:[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'},{op:'widget.source',ref:other.ref,contact:'hq',side:'in'}]}]}}
 const turn2Record=rev=>({phase:'done',through:3,assetRevision:rev,token:{bindingKey:'b',sourceKey:'t2',generation:1},entries:[]})
 let otherStatus='failed'
 const calls=[]
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    const id=args.widgetWindow.ref.assetId
    calls.push(`${id}:${args.turn}:${args.at}`)
    if(id==='radio')return Promise.resolve({status:'ready',widgets:[radio]})
    return Promise.resolve(otherStatus==='ready' ? {status:'ready',widgets:[other]} : {status:'failed',widgets:[]})
   }
   return Promise.resolve(null)
  }})
 Object.defineProperty(f.document,'hidden',{value:false})
 Object.assign(f.window,{innerWidth:1440,innerHeight:900})
 Object.defineProperty(f.mount,'offsetWidth',{value:1440})
 f.mount.getBoundingClientRect=()=>({left:0,top:0,width:1440,height:900})
 let value
 function View({turn=2,page=0,widgets=[],rev=1}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:'t'+turn,generation:1},
   config:{characters:[]},widgets,turn,page,pages,record:turn===1?turn1.record:turn2Record(rev),assetRevision:rev,enabled:true,mode:'live',
   readHistory:()=>Promise.resolve({rows:[turn1]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio,other]})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0})));await settle()
  act(()=>value.action(radioKey,'open'));await settle()
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking),i.presentation.state,i.presentation.suspended]),[['radio',false,'open',false]],'ready sibling opens unsuspended while failed sibling placeholder is removed')
  otherStatus='ready'
  const radioCallsBefore=calls.filter(c=>c.startsWith('radio:')).length
  act(()=>f.root.render(React.createElement(View,{turn:2,page:1})));await settle()
  assert.equal(calls.filter(c=>c.startsWith('radio:')).length,radioCallsBefore,'already settled ready sibling must not be re-polled when retrying failed sibling')
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking)]),[['other',false],['radio',false]])
 }finally{f.close()}
})

test('revokePending: a revoked source widget unmounts immediately without waiting for an in-flight sibling check',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 const makeWidget=id=>({ref:{packId:'pack-1',kind:'widgets',assetId:id},modSource:false,sourceOnly:true,state:{},definition:{contentIdentity:id+'-1',document:{presentation:{open:{width:280,height:200,minWidth:180,minHeight:140,anchor:'corner-right'},compact:{width:200,height:48,minWidth:140,minHeight:44,anchor:'corner-right'}}}}})
 const radio=makeWidget('radio'),other=makeWidget('other')
 const pages=[1,2,3].map(para=>({kind:'line',para,name:'HQ',text:'line '+para}))
 const turn1={turn:1,sourceKey:'t1',pages,record:{phase:'done',through:3,assetRevision:1,token:{bindingKey:'b',sourceKey:'t1',generation:1},
  entries:[{at:1,ops:[{op:'widget.source',ref:radio.ref,contact:'hq',side:'in'},{op:'widget.source',ref:other.ref,contact:'hq',side:'in'}]}]}}
 const turn2Record=rev=>({phase:'done',through:3,assetRevision:rev,token:{bindingKey:'b',sourceKey:'t2',generation:1},entries:[]})
 let rev=1,releaseOther=null
 const f=fixture({phoneProtocol,
  rpc:(method,args)=>{
   if(method==='getAssetPackPresentation' && args.widgetWindow){
    const id=args.widgetWindow.ref.assetId
    if(rev===1)return Promise.resolve({status:'ready',widgets:[id==='radio'?radio:other]})
    if(id==='radio')return Promise.resolve({status:'revoked',widgets:[]})
    return new Promise(resolve=>{releaseOther=resolve})
   }
   return Promise.resolve(null)
  }})
 let value
 function View({turn=2,page=0,widgets=[],r=1}){
  value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},source:{sessionId:'s',authorityEpoch:1,branchId:'main',turn,sourceKey:'t'+turn,generation:1},
   config:{characters:[]},widgets,turn,page,pages,record:turn===1?turn1.record:turn2Record(r),assetRevision:r,enabled:true,mode:'live',
   readHistory:()=>Promise.resolve({rows:[turn1]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 const settle=()=>act(async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0))})
 try {
  act(()=>f.root.render(React.createElement(View,{turn:1,widgets:[radio,other],r:1})));await settle()
  act(()=>f.root.render(React.createElement(View,{turn:2,page:0,r:1})));await settle()
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking)]),[['other',false],['radio',false]])
  rev=2
  act(()=>f.root.render(React.createElement(View,{turn:2,page:1,r:2})));await settle()
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking)]),[['other',true]],'revoked ref must unmount immediately without waiting for slow sibling')
  await act(async()=>{releaseOther({status:'ready',widgets:[other]});await new Promise(resolve=>setTimeout(resolve,0))})
  await settle()
  assert.deepEqual(value.items.map(i=>[i.ref.assetId,Boolean(i.checking)]),[['other',false]])
 }finally{f.close()}
})

test('manual SMS perspective survives narration and replies, not a different pair or a scene change',async()=>{
 const f=fixture({phoneProtocol:{...require('../tavern-plugin/mods/phone/stage-phone.cjs'),run:require('../tavern-plugin/mods/phone/client/beat.cjs').phoneModRun},
  characters:{face:()=>null},figureResolution:require('../tavern-plugin/packages/dsh-presentation-protocol/src/figure-resolution.cjs')})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'center-card'}}}}}
 const pairs=['ab','','ba','ab','bc','cb','cb']
 const pages=pairs.map(([alias],i)=>({para:i+1,kind:alias?'line':'narration',alias,text:String(i)}))
 const entries=pairs.flatMap(([contact,to],i)=>contact?[{at:i+1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact,to,side:'in'}}]}]:[])
 entries.at(-1).ops.unshift({op:'scene.set',value:{background:'next'}})
 const record={token:{bindingKey:'sms',sourceKey:'sms',generation:1},phase:'done',through:pages.length,entries}
 const config={characters:['a','b','c'].map(alias=>({alias,name:alias.toUpperCase()}))}
 let stage
 function View({page}){stage=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},config,widgets:[phone],turn:1,page,pages,record,
  enabled:true,mode:'live',revealed:true,readHistory:async()=>({rows:[]}),phoneThreadsRpc:async()=>null});return null}
 const show=async page=>{
  await act(async()=>f.root.render(React.createElement(View,{page})))
  return stage.items[0].source.phoneId
 }
 try {
  assert.equal(await show(0),'b')
  await act(async()=>stage.items[0].onPhoneView(null,'a'))
  assert.equal(stage.items[0].source.phoneId,'a')
  assert.equal(await show(1),'a')
  assert.equal(await show(2),'a')
  assert.equal(await show(3),'a')
  assert.deepEqual(stage.items[0].source.messages.map(m=>m.side),['out','in','out'])
  assert.equal(await show(4),'c')
  assert.equal(await show(5),'c')
  assert.equal(await show(6),'b')
 }finally{f.close()}
})

test('a contact first marked by its source handle and later by its figure is one conversation',async()=>{
 const phoneProtocol=require('../tavern-plugin/mods/phone/stage-phone.cjs')
 // Round 1 had no figure for her (the mark carries the speaker handle); the figure arrived before round 2 (the mark carries its actor key).
 const characters=[{alias:'f_gf',name:'Girlfriend',aliases:['gf']}]
 const find=(rows,id)=>rows.find(value=>value.actorKey===id) || rows.find(value=>value.name.toLowerCase()===id || value.aliases?.includes(id))
 const f=fixture({phoneProtocol,
  characters:{character:(config,name)=>config.characters.find(row=>row.alias===(name?.alias ?? name)),face:()=>null},
  figureResolution:{resolveFigureName:(rows,id)=>{const row=find(rows,id);return row ? {status:'resolved',row,actorKey:row.actorKey} : {status:'unknown'}}},
  avatarCache:{subscribe:()=>()=>{},get:()=>null,ready:()=>null,prepare(){}},rpc:()=>Promise.resolve(null),
  sessions:()=>({owner:{getWidgetContext:()=>null}})})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'corner-right'}}}}}
 const round=(turn,alias,contact)=>({turn,para:1,sourceKey:'k'+turn,pages:[{kind:'line',para:1,alias,name:'Girlfriend',text:'hi '+turn}],
  record:{phase:'done',through:1,token:{bindingKey:'b',sourceKey:'k'+turn,generation:1},entries:[{at:1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact,side:'in'}}]}]}})
 let value
 function View(){value=f.plugin.useStage({sessionId:'s',rootRef:{current:f.mount},config:{characters},widgets:[phone],enabled:true,mode:'live',page:0,...round(2,'f_gf','f_gf'),readHistory:()=>Promise.resolve({rows:[round(1,'girlfriend','girlfriend')]}),phoneThreadsRpc:()=>Promise.resolve(null)});return null}
 try {
  await act(async()=>{f.root.render(React.createElement(View));await new Promise(resolve=>setTimeout(resolve,0))})
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0))})
  const source=value.items.find(item=>item.ref.modId==='dsh.phone').source
  assert.deepEqual(source.threads.map(thread=>thread.id),['f_gf'])
 }finally{f.close()}
})
test('reading the shared direct thread removes only those 27 mirrored arrivals, including on remount',async()=>{
 const f=fixture({phoneProtocol:{...require('../tavern-plugin/mods/phone/stage-phone.cjs'),run:require('../tavern-plugin/mods/phone/client/beat.cjs').phoneModRun},
  characters:{face:()=>null},figureResolution:require('../tavern-plugin/packages/dsh-presentation-protocol/src/figure-resolution.cjs')})
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'center-card'}}}}}
 const config={characters:['长崎素世','若叶睦','丰川祥子'].map((name,i)=>({alias:'smk'[i],name}))}
 const pairs=['sk','ms',...Array(10).fill('sk'),...Array(27).fill('sm'),'ms','km','sm']
 const pages=pairs.map(([alias],i)=>({para:i+1,kind:'line',alias,text:String(i)}))
 const entries=pairs.map(([contact,to],i)=>({at:i+1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params:{contact,to,side:'in'}}]}))
 const record={token:{bindingKey:'sms',sourceKey:'sms',generation:1},phase:'done',through:pages.length,entries}
 let stage
 function View({page}){
  stage=f.plugin.useStage({sessionId:'shared',rootRef:{current:f.mount},config,widgets:[phone],turn:1,page,pages,record,
   enabled:true,mode:'live',revealed:true,readHistory:async()=>({rows:[]}),phoneThreadsRpc:async()=>null})
  React.useLayoutEffect(()=>stage.onVisible(pages[page].text),[stage.readingKey])
  return null
 }
 const show=async(page,key=0)=>act(async()=>f.root.render(React.createElement(View,{page,key})))
 const counts=()=>['m','k'].map(id=>stage.items[0].source.phones.find(row=>row.id===id).unread)
 try {
  await show(0);await show(1);await show(39)
  const {source,onPhoneRead}=stage.items[0]
  assert.equal(source.phoneId,'s')
  assert.deepEqual(counts(),[27,10])
  await act(async()=>onPhoneRead(source.threadId,source.phoneId))
  assert.deepEqual(counts(),[0,10])
  await show(39,1)
  assert.deepEqual(counts(),[0,10])
  await show(40,1)
  assert.deepEqual(counts(),[1,10])
  await show(41,1)
  assert.deepEqual(counts(),[2,10])
 } finally {f.close()}
})

// A streaming preview and its saved turn use different source keys for the same operation.
// Drive the admitted record and the real owner hook, including re-renders without navigation.
function phoneStory(t,sequence){
 const {phoneModRun,phoneModBeat}=require('../tavern-plugin/mods/phone/client/beat.cjs')
 const {stageAutoVoiceAllowed}=require('../tavern-plugin/src/client/source-beat.cjs')
 const f=fixture({phoneProtocol:{...require('../tavern-plugin/mods/phone/stage-phone.cjs'),run:phoneModRun},
  prepare:window=>Object.defineProperty(window.document,'hidden',{value:false}),
  characters:{face:()=>null},figureResolution:require('../tavern-plugin/packages/dsh-presentation-protocol/src/figure-resolution.cjs')})
 t.after(()=>f.close())
 const phone={ref:{modId:'dsh.phone'},modSource:true,sourceOnly:true,state:{},definition:{contentIdentity:'phone',document:{presentation:{open:{width:280,anchor:'center-card'}}}}}
 const config={characters:[...'abcd'].map(alias=>({alias,name:alias.toUpperCase()}))}
 const pages=sequence.map(([from],i)=>({kind:from?'line':'narration',alias:from==='p'?'$player':from,para:i+1,text:`line ${i+1}`}))
 const entries=sequence.flatMap(([from,to],i)=>{
  if(!from)return []
  const params=to==='G'?{thread:'G',sender:from,side:'in'}:from==='p'?{contact:to,side:'out'}:{contact:from,to:to==='p'?'$player':to,side:'in'}
  return [{at:i+1,ops:[{op:'mod.command',modId:'dsh.phone',commandId:'mark',params}]}]
 })
 const baseline={modState:{'dsh.phone':{threads:{G:{id:'G',name:'Group',participants:['a','b','c']}}}}}
 let stage
 function View({page,record}){
  stage=f.plugin.useStage({sessionId:'sms',rootRef:{current:f.mount},config,widgets:[phone],turn:1,page,pages,record,
   enabled:true,mode:'live',revealed:true,readHistory:async()=>({rows:[]}),phoneThreadsRpc:async()=>null})
  React.useLayoutEffect(()=>stage.onVisible(pages[page].text),[stage.readingKey])
  return null
 }
 return {
  async show(para,through=pages.length,generation=1){
   const done=through===pages.length,record={phase:done?'done':'partial',through,baseline,binding:{stream:{operationId:'stream',epoch:generation,committed:done}},
    token:{bindingKey:'prefix-'+through,sourceKey:done?'saved':'preview',generation},entries:entries.filter(e=>e.at<=through)}
   await act(async()=>f.root.render(React.createElement(View,{page:para-1,record})))
   const item=stage.items[0],{phoneId,threadId,messages}=item.source
   return {owner:phoneId,thread:threadId,open:item.requestedState==='open',autoVoice:stageAutoVoiceAllowed(record,para,true,true,phoneModBeat),
    rows:messages.map(row=>[row.para,row.side]),threads:item.source.threads.map(row=>row.id)}
  },
  act:type=>act(async()=>stage.action(stage.items[0].key,type))
 }
}

const pair=(a,b)=>'direct:'+JSON.stringify([a,b])
test('an unsealed tail is not a phone exit, even when a prefix covers more narration',async t=>{
 const story=phoneStory(t,['pa','','','ap',''])
 await story.show(1,1)
 await story.show(1,3)
 assert.ok((await story.show(2,3)).open,'a later message may still follow the sealed narration')
 assert.ok((await story.show(3,3)).open)
 assert.ok((await story.show(4)).open)
 assert.ok(!(await story.show(5)).open)
})

test('closing an outgoing SMS survives the preview to saved handoff, not a new generation',async t=>{
 const story=phoneStory(t,['pa','','ap','pa'])
 await story.show(1,1)
 await story.act('collapse')
 assert.equal((await story.show(1,1)).open,false)
 assert.equal((await story.show(1)).open,false,'commit is not a second send')
 assert.equal((await story.show(2)).open,false)
 assert.equal((await story.show(3)).open,false,'incoming to a dismissed phone is a banner')
 assert.equal((await story.show(4)).open,true)
 await story.act('collapse')
 assert.equal((await story.show(4,4,2)).open,true)
})

for(const para of [2,3])test(`NPC exchange: commit on ${para===2?'narration':'the reply'} preserves the handset and thread`,async t=>{
 const story=phoneStory(t,['ab','','ba',''])
 await story.show(1,1)
 const before=await story.show(para,para===2?1:3)
 assert.equal(before.owner,'b')
 assert.deepEqual(await story.show(para),before)
 assert.deepEqual((await story.show(3)).rows,[[1,'in'],[3,'out']])
})

test('cold entry to the reply uses the same handset as reading the exchange from the start',async t=>{
 const story=phoneStory(t,['ab','','ba'])
 assert.equal((await story.show(3)).owner,'b')
})

test('change threads on the same phone, change phones only when necessary, prefer the player',async t=>{
 const story=phoneStory(t,['ab','bc','cb','cd','dp','pd'])
 const shots=[]
 for(let n=1;n<=6;n++)shots.push(await story.show(n))
 assert.deepEqual(shots.map(s=>[s.owner,s.thread]),[['b',pair('a','b')],['b',pair('b','c')],['b',pair('b','c')],
  ['d',pair('c','d')],['$player','d'],['$player','d']])
 assert.deepEqual(shots[2].rows,[[2,'out'],[3,'in']])
 assert.deepEqual(shots[3].threads,[pair('c','d')])
 assert.deepEqual(shots[5].threads,['d'])
})

test('a group is a phone beat even without contact; changing senders never changes its camera',async t=>{
 const story=phoneStory(t,['aG','bG','cG'])
 const first=await story.show(1),second=await story.show(2),third=await story.show(3)
 assert.ok([first,second,third].every(row=>!row.autoVoice && row.thread==='G' && row.owner===first.owner))
 assert.ok(['a','b','c'].includes(first.owner) && second.open && third.open)
 assert.deepEqual(third.rows,[...'abc'].map((alias,i)=>[i+1,alias===first.owner?'out':'in']))
})

test('a shared group between private replies stays on the same handset',async t=>{
 const story=phoneStory(t,['ab','bG','cG','ba'])
 const shots=[]
 for(let n=1;n<=4;n++)shots.push(await story.show(n))
 assert.deepEqual(shots.map(s=>s.owner),['b','b','b','b'])
 assert.deepEqual(shots[2].rows,[[2,'out'],[3,'in']])
 assert.deepEqual(shots[3].rows,[[1,'in'],[4,'out']])
})
