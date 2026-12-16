import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const {leaseScene,leaseCursor,leaseStands,leaseTable,leaseLineFigure,leaseLightAt}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-scene.cjs')

// Fixture ids (actorKey) differ from names and aliases on purpose.
const row=(actorKey,name,alias,figureId)=>({actorKey,name,aliases:[alias],alias:actorKey,ref:{packId:'pk-'+figureId,figureId},enabled:true})
const rows=[
 row('a-1k7','小夜','Aolan','f-1'),
 row('a-2b9','包豪斯','Bauhaus','f-2'),
 row('a-3x','葛城','katsuragi-a','f-3'),
 row('a-4y','葛城','katsuragi-b','f-4'),
 row('a-5','甲一','fig-five','f-5'),
 row('a-6','甲二','fig-six','f-6'),
 row('a-7','甲三','fig-seven','f-7'),
 row('a-8','甲四','fig-eight','f-8'),
]
// Each figure's own vocabulary: 小夜 has 得意, 包豪斯 does not.
const emotions={'a-1k7':new Map([['生气','angry'],['平静','calm'],['得意','smug']]),'a-2b9':new Map([['生气','anger'],['平静','calm']])}
const normalizeEmotion=(value,alias)=>emotions[alias]?.get(value)
const effects=require('../tavern-plugin/src/client/stage-effects.cjs')
const lease=scene=>leaseScene(scene,{rows,normalizeEmotion,effects})

test('only a silent whole-stage picker can name a HUD row for MENU; focus never selects it',()=>{
 const pick=patch=>lease({textbox:false,actors:[{name:'小夜',focus:true}],hudNames:['包豪斯'],lines:[],...patch}).tint
 assert.equal(pick({}),null)
 assert.equal(pick({tint:'包豪斯'}),'包豪斯')
 assert.equal(pick({tint:'无名氏'}),null)
 assert.equal(pick({tint:'小夜',textbox:true}),null)
 for(const speaker of [undefined,'包豪斯'])assert.equal(pick({tint:'小夜',lines:[{id:'L1',text:'x',speaker}]}),null)
})

test('a line and an actor resolve their emotion word against that figure\'s own vocabulary; an unknown word or speaker gives none',()=>{
 const scene=lease({actors:[{name:'小夜',emotion:'得意'},{name:'包豪斯',emotion:'得意'}],lines:[
  {id:'L1',speaker:'小夜',text:'x',emotion:'得意'},{id:'L2',speaker:'包豪斯',text:'x',emotion:'生气'},
  {id:'L3',speaker:'包豪斯',text:'x',emotion:'得意'},{id:'L4',speaker:'无名氏',text:'x',emotion:'生气'},{id:'L5',text:'旁白',emotion:'生气'}]})
 assert.deepEqual(scene.actors.map(actor=>actor.emotion),['smug',undefined])
 assert.deepEqual(scene.pages.map(page=>page.emotion),['smug','anger',undefined,undefined,undefined])
 assert.deepEqual(scene.pages.slice(0,3).map(page=>page.voice.mood),['smug','anger',undefined],'the voice mood is the same resolved id')
})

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

test('a submitted input has the same face as the committed speaker even before the reply arrives',()=>{
 for(const name of ['小夜','Aolan','葛城','无名氏']){
  const scene=lease({lines:[{id:'L1',speaker:name,text:'x'}],input:{key:'k',name,onSubmit(){}}})
  assert.equal(scene.inputAlias,scene.pages[0].voice?.alias ?? null)
 }
})

test('lines carry their tag, and the scene its choices (with onChoice) and the player input',()=>{
 const onChoice=()=>{},input={key:'k',onSubmit:()=>{}}
 const scene=lease({lines:[{id:'L1',speaker:'小夜',text:'x',tag:' 狼队密谈 '},{id:'L2',text:'旁白'}],choices:[{id:'go',label:'继续'},{id:'',label:'x'},{id:'n'},{id:'seal',label:'选这张',icon:'/seal.webp'},{id:'bad',label:'无图',icon:3}],onChoice,input})
 assert.deepEqual(scene.pages.map(page=>page.tag),['狼队密谈',undefined])
 assert.deepEqual(scene.choices,[{id:'go',label:'继续'},{id:'seal',label:'选这张',icon:'/seal.webp'},{id:'bad',label:'无图'}],'a choice needs an id and a label; its icon is kept only as a URL')
 assert.equal(scene.onChoice,onChoice)
 assert.equal(scene.input,input)
 const none=lease({lines:[{id:'L1',text:'x'}],choices:[{id:'go',label:'继续'}],input:{key:'k'}})
 assert.deepEqual([none.choices,none.onChoice,none.input],[[],null,null],'no handler: no choices and no input')
})
test('a scene keeps the text box unless it says textbox: false (a whole-stage screen once its lines are read)',()=>{
 assert.equal(lease({lines:[{id:'L1',text:'x'}]}).textbox,true)
 assert.equal(lease({lines:[],textbox:false}).textbox,false)
 assert.equal(lease({lines:[{id:'L1',text:'x'}],textbox:false}).textbox,false)
 assert.equal(lease({lines:[],textbox:0}).textbox,true,'only false hides it')
 assert.equal(lease({lines:[],textbox:'until-end'}).textbox,true,'no second value')
})
test('a scene names a one-shot beat and a held screen look by the director\'s own effect names, nothing else',()=>{
 assert.deepEqual(lease({lines:[],beat:{key:'g1:night-2:kill',name:'flash-red'}}).beat,{key:'g1:night-2:kill',name:'flash-red'})
  assert.deepEqual(lease({lines:[{id:'a',text:'x',beat:{key:'k1',name:'shake-2'}},{id:'b',text:'y',beat:{key:'k2',name:'fireball'}}]}).pages.map(page=>page.beat),[{key:'k1',name:'shake-2'},undefined],'a line\'s beat: a director beat name only')
 assert.equal(lease({lines:[],beat:{key:'k',name:'red-flash'}}).beat,null,'not a director beat')
 assert.equal(lease({lines:[],beat:{key:'k',name:'vignette'}}).beat,null,'a look is not a beat')
 assert.equal(lease({lines:[],beat:{name:'flash'}}).beat,null,'a beat without a key never plays')
 assert.equal(lease({lines:[],beat:{key:' ',name:'flash'}}).beat,null)
 assert.equal(lease({lines:[],beat:{key:'x'.repeat(121),name:'flash'}}).beat,null)
 assert.equal(lease({lines:[]}).beat,null)
 assert.equal(lease({lines:[],screen:'vignette'}).screen,'vignette')
 assert.equal(lease({lines:[],screen:'shake-1'}).screen,null,'a beat is not a held look')
 assert.equal(lease({lines:[]}).screen,null,'no screen look of the story\'s')
})
test('a cue is a look of the card worn once for 100..5000 ms under a key; anything else is no cue',()=>{
 const look={packId:'p',assetId:'werewolf-charm'}
 assert.deepEqual(lease({lines:[],cue:{key:'g1:n1:charm',look:{...look,extra:1},ms:900}}).cue,{key:'g1:n1:charm',look,ms:900})
 for(const cue of [{look,ms:900},{key:'k',look,ms:50},{key:'k',look,ms:6000},{key:'k',ms:900},{key:'k',look:{packId:'p'},ms:900},{key:' ',look,ms:900}])
  assert.equal(lease({lines:[],cue}).cue,null,JSON.stringify(cue))
})
// lines[].offstage: a protagonist heard, not shown - its line stands the scene as narration does, never its speaker alone
test('a line marked offstage keeps the scene standing and does not stand its speaker; speakerOnly stands nobody on it',()=>{
  const cast=[row('npc','旅客','guest','f-w'),row('me','山野圆','riko','f-m')]
  const scene=leaseScene({actors:[{name:'旅客'}],lines:[{id:'a',speaker:'山野圆',text:'我来了。',offstage:true},{id:'b',speaker:'山野圆',text:'看这边！'}]},{rows:cast,normalizeEmotion,effects})
  assert.equal(scene.pages[0].offstage,true)
  assert.equal(scene.pages[1].offstage,undefined)
  assert.equal(scene.standing,'me','the last line is shown: its speaker is the phone\'s standing actor')
  assert.equal(leaseScene({lines:[{id:'a',speaker:'山野圆',text:'嗯。',offstage:true}]},{rows:cast,normalizeEmotion,effects}).standing,null,'an offstage last line stands nobody on a phone')
  const read=page=>({kind:'line',alias:page.voice.alias,offstage:page.offstage})
  const rule={speakerOnly:false,sceneAliases:['npc']}
  const npc={id:'npc'},me={id:'me'}
  assert.equal(leaseStands(read(scene.pages[0]),npc,rule),true,'the NPC stays while the protagonist speaks offstage')
  assert.equal(leaseStands(read(scene.pages[0]),me,rule),false,'the protagonist does not step up')
  assert.equal(leaseStands(read(scene.pages[1]),me,rule),true,'a shown line stands its speaker')
  assert.equal(leaseStands(read(scene.pages[1]),npc,rule),false)
  assert.equal(leaseStands(read(scene.pages[0]),me,{speakerOnly:true,sceneAliases:['npc']}),false)
  assert.equal(leaseStands(read(scene.pages[0]),npc,{speakerOnly:true,sceneAliases:['npc']}),false,'speakerOnly: nobody on an offstage line')
})
// The projection asks for the whole table, not the line read: a change of speaker reads no new
// projection, so the actors asked for are the scene's own, then every other seat - never the reader's position.
test('the table a lease projects is its actors with their emotions, then its other names; speakerOnly asks for no actors of its own',()=>{
  const scene={actors:[{name:'小夜',emotion:'生气',focus:true}],lines:[{id:'1',speaker:'包豪斯',text:'a'},{id:'2',speaker:'小夜',text:'b'}]}
  assert.deepEqual(leaseTable(scene,['包豪斯','小夜','葛城']),[{name:'小夜',emotion:'生气',focus:true},{name:'包豪斯'},{name:'葛城'}])
  assert.deepEqual(leaseTable({...scene,speakerOnly:true},['包豪斯','小夜']),[{name:'包豪斯'},{name:'小夜'}])
  assert.deepEqual(leaseTable(null),[])
})
test('a line\'s emotion turns a Live2D or Spine figure on the client by its outfit\'s map; a still is projected instead',()=>{
  const outfit={live2d:{emotionMap:{joy:{expression:'smile'},shy:{expression:'blush'},calm:{expression:'idle'}}},spine:{emotionMap:{joy:{animation:'laugh'}}},fallbackTo:{smug:'joy'}}
  const live2d={alias:'a',form:'live2d',outfit,live2dEmotion:{expression:'idle'},live2dBlush:true}
  assert.deepEqual(leaseLineFigure(live2d,'joy'),{alias:'a',form:'live2d',outfit,live2dEmotion:{expression:'smile'}},'its own entry; a shy blush of the projected emotion goes')
  assert.deepEqual(leaseLineFigure(live2d,'smug').live2dEmotion,{expression:'smile'},'what stands in for it (fallbackTo)')
  assert.deepEqual(leaseLineFigure(live2d,'sad').live2dEmotion,{expression:'idle'},'else the projected default')
  assert.equal(leaseLineFigure(live2d,'shy').live2dBlush,true,'shy blushes, as the projection\'s rule')
  const spine={alias:'s',form:'spine',outfit,spineEmotion:null}
  assert.deepEqual(leaseLineFigure(spine,'joy').spineEmotion,{animation:'laugh'})
  assert.equal(leaseLineFigure({alias:'p',form:'sprite',outfit},'joy'),null,'a still is projected for the emotion')
})
test('a line that sets a light holds it for the lines after it; before any, the scene\'s light stands',()=>{
 const scene=lease({light:{warmth:0.4},lines:[{id:'L1',text:'a'},{id:'L2',text:'b',light:{warmth:-0.5,point:{x:0.9,y:0.4,color:'#ff2a1a',strength:3}}},{id:'L3',text:'c'},{id:'L4',text:'d',light:'dusk'}]})
 assert.equal(scene.light.warmth,0.4)
 assert.equal(scene.pages[0].light,undefined)
 assert.deepEqual([0,1,2,3].map(i=>leaseLightAt(scene,scene.pages,i).warmth),[0.4,-0.5,-0.5,-0.5],'a light out of shape (a word) is no light: the one before stands')
 assert.deepEqual(leaseLightAt(scene,scene.pages,2).pointColor,[1,42/255,26/255])
 assert.equal(leaseLightAt(lease({lines:[{id:'L1',text:'a'}]}),[{}],0),null,'no light anywhere: the picture as it is')
})
