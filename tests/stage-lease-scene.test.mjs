import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const {leaseScene,leaseCursor,leaseLightAt}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-scene.cjs')

// Fixture ids (actorKey) differ from names and aliases on purpose.
const row=(actorKey,name,alias,figureId)=>({actorKey,name,aliases:[alias],alias:actorKey,ref:{packId:'pk-'+figureId,figureId},enabled:true})
const rows=[
 row('a-1k7','小夜','Kaguya','f-1'),
 row('a-2b9','包豪斯','Bauhaus','f-2'),
 row('a-3x','葛城','katsuragi-a','f-3'),
 row('a-4y','葛城','katsuragi-b','f-4'),
 row('a-5','甲一','fig-five','f-5'),
 row('a-6','甲二','fig-six','f-6'),
 row('a-7','甲三','fig-seven','f-7'),
 row('a-8','甲四','fig-eight','f-8'),
]
const emotions=new Map([['生气','angry'],['平静','calm']])
const normalizeEmotion=value=>emotions.get(value) ?? value
const lease=scene=>leaseScene(scene,{rows,normalizeEmotion})

test('a focus actor dims the others and the phone standing actor is the focus actor, else the speaker',()=>{
 const focused=lease({actors:[{name:'小夜'},{name:'包豪斯',focus:true}],lines:[{id:'L1',speaker:'小夜',text:'x'}]})
 assert.deepEqual(focused.actors,[
  {alias:'a-1k7',emotion:undefined,focus:false,dim:true},
  {alias:'a-2b9',emotion:undefined,focus:true,dim:false}])
 assert.equal(focused.standing,'a-2b9')
 const spoken=lease({actors:[{name:'小夜'},{name:'包豪斯'}],lines:[{id:'L1',speaker:'包豪斯',text:'x'}]})
 assert.equal(spoken.actors.some(actor=>actor.dim),false)
 assert.equal(spoken.standing,'a-2b9')
 assert.equal(lease({actors:[{name:'小夜'}],lines:[{id:'L1',text:'旁白'}]}).standing,null)
 assert.equal(lease(null),null)
})

test('hudNames lists seats for the HUD in the card order without adding stage actors',()=>{
 const scene=lease({hudNames:['甲一','小夜','甲二','甲一'],actors:[{name:'包豪斯'},{name:'小夜'}],lines:[{id:'L1',speaker:'甲三',text:'x'},{id:'L2',text:'旁白'}]})
 assert.deepEqual(scene.hudNames,['甲一','小夜','甲二','包豪斯','甲三'],'seat order first, then actors and speakers not listed, no repeats')
 assert.deepEqual(scene.actors.map(actor=>actor.alias),['a-2b9','a-1k7'],'hudNames never stands on the stage')
 assert.deepEqual(lease({lines:[{id:'L1',text:'x'}]}).hudNames,[])
})

test('lines carry their tag, and the scene its choices (with onChoice) and the player input',()=>{
 const onChoice=()=>{},input={key:'k',onSubmit:()=>{}}
 const scene=lease({lines:[{id:'L1',speaker:'小夜',text:'x',tag:' 狼队密谈 '},{id:'L2',text:'旁白'}],choices:[{id:'go',label:'继续'},{id:'',label:'x'},{id:'n'}],onChoice,input})
 assert.deepEqual(scene.pages.map(page=>page.tag),['狼队密谈',undefined])
 assert.deepEqual(scene.choices,[{id:'go',label:'继续'}],'a choice needs an id and a label')
 assert.equal(scene.onChoice,onChoice)
 assert.equal(scene.input,input)
 const none=lease({lines:[{id:'L1',text:'x'}],choices:[{id:'go',label:'继续'}],input:{key:'k'}})
 assert.deepEqual([none.choices,none.onChoice,none.input],[[],null,null],'no handler: no choices and no input')
})
test('a scene keeps the text box unless it says textbox: false (a setup screen takes the whole stage)',()=>{
 assert.equal(lease({lines:[{id:'L1',text:'x'}]}).textbox,true)
 assert.equal(lease({lines:[],textbox:false}).textbox,false)
 assert.equal(lease({lines:[],textbox:0}).textbox,true,'other values keep the box')
 assert.equal(lease({lines:[{id:'L1',text:'x'}],textbox:'until-end'}).textbox,'until-end')
})
test('a line that sets a light holds it for the lines after it; before any, the scene\'s light stands',()=>{
 const scene=lease({light:{warmth:0.4},lines:[{id:'L1',text:'a'},{id:'L2',text:'b',light:{warmth:-0.5,point:{x:0.9,y:0.4,color:'#ff2a1a',strength:3}}},{id:'L3',text:'c'},{id:'L4',text:'d',light:'dusk'}]})
 assert.equal(scene.light.warmth,0.4)
 assert.equal(scene.pages[0].light,undefined)
 assert.deepEqual([0,1,2,3].map(i=>leaseLightAt(scene,scene.pages,i).warmth),[0.4,-0.5,-0.5,-0.5],'a light out of shape (a word) is no light: the one before stands')
 assert.deepEqual(leaseLightAt(scene,scene.pages,2).pointColor,[1,42/255,26/255])
 assert.equal(leaseLightAt(lease({lines:[{id:'L1',text:'a'}]}),[{}],0),null,'no light anywhere: the picture as it is')
})