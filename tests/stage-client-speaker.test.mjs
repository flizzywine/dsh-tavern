import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {createStageSpeaker}=createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/speaker.cjs')
test('stage-only figure placement and missing-image notices respect visibility and authored fallback',()=>{
 const speaker=createStageSpeaker({})
 const state={cast:['a','b'],actors:{a:{gaze:'b'},b:{gaze:'a'}}}
 assert.deepEqual(speaker.members(state,id=>id==='b').map(({id,x})=>({id,x})),[{id:'b',x:.5}])
 assert.equal(speaker.shade('b','a',[{id:'a'},{id:'b'}],{},false),1)
 assert.equal(speaker.shade('b','a',[{id:'a'},{id:'b'}],{mode:'close',actor:'a'},true),.8*.82)
 const missing={alias:'a',form:'sprite',spriteResolution:{missing:true,requestedEmotion:'joy'}}
 assert.equal(speaker.standIn(missing),true)
 assert.equal(speaker.fallbacks([missing],()=>true,()=>true)[0].shown,'@avatar')
 assert.deepEqual(speaker.fallbacks([{...missing,views:{stage:false}}]),[])
 assert.deepEqual(speaker.fallbacks([{...missing,spriteResolution:{...missing.spriteResolution,intentionalFallback:true}}]),[])
})
test('a game lease routes the shared audio to its borrowed actor, not the story cast',()=>{
 const audio={paused:false}
 const speaker=createStageSpeaker({character:()=>null,render:(_figure,options)=>options})
 const figures=[{alias:'lent-akari'},{alias:'lent-mikoto'}], line={kind:'line',name:'高松灯',alias:'lent-akari'}
 assert.equal(speaker.key({},figures,line),'','ordinary lookups only know the story card')
 const key=speaker.key({},figures,line,true)
 assert.equal(key,'lent-akari')
 const rendered=speaker.voiceInputs(figures,{audio,speaker:key,turn:1,page:2,sessionId:'game'})
 assert.equal(rendered.get('lent-akari').audio,audio)
 assert.equal(rendered.get('lent-akari').speaking,true)
 assert.equal(rendered.get('lent-mikoto').speaking,false)
})

test('speaker framing follows deterministic history and suppresses covered or off-screen anchors',()=>{
 const speaker=createStageSpeaker({})
 assert.deepEqual(speaker.shotSubject(['a','','a','b','a'],'alternate'),{alias:'a',side:'left'})
 assert.deepEqual(speaker.shotSubject(['a','b'],'anchor',id=>id==='b'?.8:.2),{alias:'b',side:'right'})
 assert.deepEqual(speaker.shotSide({head:{left:[.2,.3,1]},roll:{left:5}},'right'),{head:[.8,.3,1],roll:-5})
 const input={line:{kind:'line'},speaker:'a',layout:{width:1000,x:{a:.2},body:{a:.7}},drawn:()=>true}
 assert.equal(speaker.anchor(input).x,700)
 assert.equal(speaker.anchor({...input,covered:true}),null)
 assert.equal(speaker.anchor({...input,layout:{width:1000,x:{a:1}}}),null)
 assert.deepEqual(speaker.priority(['a','b','c'],['b','missing','b']),['b','a','c'])
 assert.deepEqual(speaker.recent([{kind:'line',id:'a'},{kind:'line',id:'b'}],2,[[{kind:'line',id:'c'}]],row=>row.id),['b','a','c'])
 assert.equal(speaker.gaze('b',.2,{b:.8}),1)
})
