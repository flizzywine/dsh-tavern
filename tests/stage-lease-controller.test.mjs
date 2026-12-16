import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import {voiceSpeechSource} from './helpers/voice-speech-source.mjs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
const require=createRequire(import.meta.url)
// (loaded before a test page defines window: the resolver exports itself to Node only, and is required lazily)
require('../tavern-plugin/packages/dsh-presentation-protocol/src/figure-resolution.cjs')
const client=name=>require('../tavern-plugin/packages/dsh-tavern-stage/src/client/'+name+'.cjs')
const {createStageController}=client('controller')
const {leaseScene,leaseCursor}=client('lease-scene')
const stageEffectNames=require('../tavern-plugin/src/client/stage-effects.cjs')
const {createStageSpeech}=client('speech')
const bubbleLine=require('../tavern-plugin/src/client/bubble-line.cjs')
const {bubbleCharacter,characterVoiceLanguage}=bubbleLine
const {matchBubbleMood}=require('../tavern-plugin/packages/dsh-asset-library/src/shared/emotion-identity.cjs')

// Fixture actor keys differ from names and aliases; two characters share 葛城 (ambiguous: no figure, no voice).
const character=(alias,name,latin,figureId)=>({alias,name,aliases:[latin],ref:{packId:'pk-'+figureId,figureId},voiceKey:'v-'+figureId})
const config={characters:[character('c-81q','小夜','Aolan','f-1'),character('c-2zx','包豪斯','Bauhaus','f-2'),character('c-k1','葛城','katsuragi-a','f-3'),character('c-k2','葛城','katsuragi-b','f-4')]}
const moods=[{id:'angry',label:'生气',words:'愤怒'},{id:'calm',label:'平静',words:''}]

// The host's in-memory stageLeases as the stage sees it (plugin-api: publish / release / get / subscribe).
function leaseRegistry(){
  const leases=new Map(),watchers=new Set()
  const notify=()=>watchers.forEach(fn=>fn())
  return {publish(sessionId,lease){leases.set(sessionId,Object.freeze(lease));notify()},release(sessionId,owner){if(leases.get(sessionId)?.owner===owner){leases.delete(sessionId);notify()}},
    get:sessionId=>leases.get(sessionId)||null,subscribe:(sessionId,fn)=>{watchers.add(fn);return()=>watchers.delete(fn)}}
}
const strictly=()=>{throw new Error('a lease must not reach the story runtime or the director')}

async function harness(run,{lent,voiceConfig=config,speechInput=(segment,config)=>bubbleCharacter(config,segment)?.voice===''?null:{text:segment.text,mood:segment.mood||null}}={}){
  const dom=new JSDOM('<!doctype html><div id="app"></div>',{url:'https://example.test'}),{window}=dom
  const before={window:globalThis.window,document:globalThis.document,act:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
  const registry=leaseRegistry(),played=[],opened=[],spoken=[]
  const player={prefetch:async()=>{},play:async(resource,request)=>{played.push(request.selectionKey);spoken.push(request.text);await resource()},get:()=>null,stopPlayback(){}}
  const speech=createStageSpeech({player,available:()=>true,speechInput,character:bubbleCharacter,language:characterVoiceLanguage,open:async(id,args)=>{opened.push(args);return null}})
  const views={speech,lease:{subscribe:registry.subscribe,get:registry.get,cursor:leaseCursor,
    scene:(scene,{rows,config})=>leaseScene(scene,{rows,normalizeEmotion:raw=>matchBubbleMood(raw,moods)?.id,effects:stageEffectNames})},
    // the story runtime and its sessions: any use under a lease fails the check
    sessions:{get:strictly,get owner(){return {navigate:strictly}}}}
  const controller=createStageController({React,window,document:window.document,views,navigation:{},services:{dialogue:{},figures:{}},legacy:{},
    options:{speech:{player},speaker:{character:bubbleCharacter}}})
  const story={pages:[1,2,3,4].map(n=>({kind:'narration',text:'故事 '+n,para:n,anchor:{para:n,paragraphId:'p'+n}})),page:3,
    setPage:strictly,markRead:strictly}
  let view=null, availableLent=lent
  function Probe(){view=controller.useLease({sessionId:'s1',config:voiceConfig,voiceAvailable:true,story,lent:availableLent});return null}
  const root=createRoot(window.document.getElementById('app'))
  try{
    await act(async()=>root.render(React.createElement(Probe)))
    await run({registry,story,played,opened,spoken,view:()=>view,step:async fn=>{await act(async()=>fn(view))},
      useLent:async rows=>{availableLent=rows;await act(async()=>root.render(React.createElement(Probe)))},
      remount:async()=>{await act(async()=>root.render(null));await act(async()=>root.render(React.createElement(Probe)))}})
  }finally{act(()=>root.unmount());controller.dispose();speech.dispose();window.close()
    Object.assign(globalThis,{window:before.window,document:before.document,IS_REACT_ACT_ENVIRONMENT:before.act})}
}
const lease=(owner,lines,actors=[])=>({owner,scene:{actors,lines},hud:null,props:{}})
const LINES=[{id:'L1',speaker:'小夜',text:'我先说。',emotion:'生气'},{id:'L2',speaker:'葛城',text:'谁在说话？'},{id:'L3',text:'夜色渐深。'}]

test('two cards resume their own lease reading position after leaving and re-entering the stage',async()=>{
  await harness(async({registry,view,step,remount})=>{
    for (const [owner,lines,page] of [
      ['werewolf',LINES,2],
      ['detective',[{id:'clue-1',text:'First clue'},{id:'clue-2',text:'Second clue'}],1]
    ]) {
      await step(()=>registry.publish('s1',lease(owner,lines)))
      assert.equal(view().page,0,'a different card does not inherit the other bookmark')
      await step(view=>view.setPage(page))
      await step(view=>view.markRead())
      await step(view=>view.pastEnd())
      await step(()=>registry.release('s1',owner))
      await remount()
      await step(()=>registry.publish('s1',lease(owner,lines)))
      assert.equal(view().page,page)
      assert.equal(view().read.lineId,lines[page].id)
      assert.equal(view().waiting,true)
    }
    await remount()
    await step(()=>registry.publish('s1',lease('werewolf',[...LINES,{id:'L4',text:'The next day'}])))
    assert.equal(view().page,3,'new lines resume after the saved end, not at the opening')
    assert.equal(view().read.lineId,'L3')
    await step(()=>registry.publish('s1',lease('werewolf',[{id:'new-game-1',text:'A new game'}])))
    assert.equal(view().page,0,'a replaced game does not consume a stale reading position')
    assert.equal(view().read.lineId,null)
  })
})

test('a delivered announcement is read on arrival, but remains a history destination',async()=>{
  await harness(async({registry,view,step,remount})=>{
    const publish=lines=>step(()=>registry.publish('s1',lease('table',lines)))
    const night={id:'night',text:'天黑请闭眼',textbox:false,delivered:true}
    await publish([night])
    assert.equal(view().waiting,true)
    assert.deepEqual(view().read,{lineId:'night',unread:0})
    await step(v=>v.markRead())
    await remount()
    assert.equal(view().waiting,true)
    await publish([night,LINES[0]])
    assert.equal(view().page,1)
    await step(v=>v.pastEnd())
    await publish([night,LINES[0],{...night,id:'second'},LINES[1]])
    assert.equal(view().page,3)
    assert.equal(view().read.unread,1)
    await step(v=>v.setPage(2))
    assert.equal(view().page,2)
    assert.equal(view().pages[2].text,night.text)
  })
})

test('turning past a rolling lease resumes with the first new speaker even if the line count stays fixed',async()=>{
  await harness(async({registry,view,step,spoken,remount})=>{
    const publish=lines=>step(()=>registry.publish('s1',lease('dialogue',lines)))
    await publish(LINES)
    await step(v=>v.setPage(2))
    await step(v=>v.markRead())
    await step(v=>v.pastEnd())
    const own={id:'L4',speaker:'小夜',text:'我想问问。',offstage:true}
    const reply={id:'L5',speaker:'包豪斯',text:'请说。'}
    await publish([LINES[2],own,reply])
    const current=()=>view().pages[view().page]
    assert.equal(view().waiting,false)
    assert.equal(current().lineId,own.id)
    assert.equal(view().isRead(view().page),false)
    await current().voice.click()
    await step(v=>v.markRead())
    await remount()
    assert.equal(current().lineId,own.id,'a read line stays on screen until a page turn')
    await step(v=>v.setPage(v.page+1))
    assert.equal(current().lineId,reply.id)
    await current().voice.click()
    assert.deepEqual(spoken,[own.text,reply.text])
    await step(v=>v.pastEnd())
    assert.equal(view().waiting,true)
    await publish([reply])
    assert.equal(view().waiting,true,'retiring earlier lines alone does not advance')
    await publish([reply,{...own,id:'L6'}])
    assert.equal(current().lineId,'L6')
    assert.equal(view().waiting,false)
  })
})

test('a game line\'s badge (a seat number) is read with its speaker, trimmed; a blank one is none',async()=>{
  await harness(async({registry,view,step})=>{
    await step(()=>registry.publish('s1',lease('werewolf',[{id:'L1',speaker:'小夜',text:'我先说。',badge:' 3 '},{id:'L2',speaker:'葛城',text:'谁在说话？',badge:'  '},{id:'L3',text:'夜色渐深。',badge:'9'}])))
    // (narration has no speaker, so no name plate to carry it)
    assert.deepEqual(view().pages.map(page=>[page.kind,page.name,page.badge]),[['line','小夜','3'],['line','葛城',undefined],['narration',undefined,'9']])
  })
})
test('game history includes all committed lines; story borrows still show only the lines read',async()=>{
  for(const name of ['backlog-rows','backlog-history','backlog-paging','backlog-voice','backlog-view'])client(name)
  await harness(async({registry,view,step})=>{
    await step(()=>registry.publish('s1',lease('werewolf',[...LINES,{id:'L4',speaker:'小夜',text:'还没说完',pending:true}])))
    await step(view=>view.setPage(1))
    const document=globalThis.document,player={get:()=>null,subscribe:()=>()=>{}}
    const backlogRows=client('backlog-rows').createStageBacklogRows({registry:()=>({get:()=>null,list:()=>[]}),core:[]})
    const backlogHistory=client('backlog-history').createStageBacklogHistory({React,read:async()=>({turns:[],kinds:[]}),subscribe:()=>()=>{}})
    const backlogPaging=client('backlog-paging').createStageBacklogPaging({React,hasOlder:()=>false})
    const backlogVoice=client('backlog-voice').createStageBacklogVoice({player})
    const backlog=client('backlog-view').createStageBacklogView({React,window:globalThis.window,document,stageViews:{backlogRows,backlogHistory,backlogPaging,backlogVoice},voicePlayer:player,useJumpLatest:()=>({away:false,jump(){}}),JumpLatest:()=>null,useFigureTextContrast(){},bubbleCharacter,galQuoted:text=>text,VoiceButton:()=>null,PackImage:()=>null,Icon:()=>null,HelpTip:()=>null,Spinner:()=>null,getComputedStyle:globalThis.window.getComputedStyle.bind(globalThis.window),setTimeout,clearTimeout,requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout})
    const host=document.createElement('div');document.body.appendChild(host)
    const root=createRoot(host),jumps=[]
    try{
      const render=(game,history)=>act(async()=>root.render(React.createElement(backlog.Backlog,{lease:true,game,history,sessionId:'s1',turn:7,textIndex:new Map(),pages:view().pages,page:view().page,inputs:{7:'玩家输入'},config,
        colorOf:()=>'',avatarOf:()=>null,nameOf:alias=>bubbleCharacter(config,alias)?.name||'',onJump:(...args)=>jumps.push(args),onClose(){}})))
      await render(true)
      const text=host.textContent
      assert.match(text,/小夜.*我先说。/);assert.match(text,/葛城.*谁在说话？/)
      assert.match(text,/夜色渐深/,'the last committed line is visible even before reading it')
      assert.doesNotMatch(text,/玩家输入|还没说完/)
      assert.equal(host.querySelector('.fork-gal-backlog-turn'),null)
      await act(async()=>[...host.querySelectorAll('.fork-gal-backlog-row')].at(-1).click())
      assert.equal(jumps[0][0],2,'an unread committed line is jumpable')
      const toggle=()=>host.querySelector('.fork-gal-backlog-hidden-info')
      assert.equal(toggle(),null)
      const review={key:'match-1',rows:[{id:'role-1',name:'小夜',text:'身份：狼人'},{id:'L1'},{id:'private-1',name:'小夜',text:'选择了空守'},{id:'L2'},{id:'L3'}]}
      await render(true,review)
      assert.equal(toggle().getAttribute('aria-pressed'),'true')
      assert.equal([...host.querySelectorAll('.fork-gal-backlog-row')].filter(row=>row.textContent.includes('我先说。')).length,1)
      assert.match(host.textContent,/身份：狼人.*我先说。.*选择了空守.*谁在说话？/)
      const secret=[...host.querySelectorAll('.fork-gal-backlog-row')].find(row=>row.textContent.includes('空守'))
      await act(async()=>secret.click())
      assert.equal(jumps.length,1,'history-only rows cannot navigate the stage')
      await act(async()=>toggle().click())
      assert.equal(toggle().getAttribute('aria-pressed'),'false')
      assert.doesNotMatch(host.textContent,/身份：狼人|空守/)
      assert.match(host.textContent,/夜色渐深/)
      await render(true,{...review,key:'match-2'})
      assert.equal(toggle().getAttribute('aria-pressed'),'true')
      await render(true)
      assert.equal(toggle(),null,'rewinding out of a finished match removes the toggle')
      assert.doesNotMatch(host.textContent,/身份：狼人|空守/)
      await render(false,review)
      assert.doesNotMatch(host.textContent,/夜色渐深|身份：狼人/,'story borrows cannot show game review rows')
    }finally{act(()=>root.unmount());[backlog,backlogVoice,backlogPaging,backlogHistory].forEach(module=>module.dispose())}
  })
})

test('a growing lease subtitle keeps its page and starts using the shared voice only at commit',async()=>{
  await harness(async({registry,view,step,spoken})=>{
    const update=async line=>step(()=>registry.publish('s1',lease('werewolf',line ? [...LINES,line] : LINES)))
    await update()
    await step(v=>v.setPage(2))
    await step(v=>v.markRead())
    await step(v=>v.pastEnd())
    const draft={id:'L4',speaker:'小夜',text:'发言开头',pending:true}
    await update(draft)
    assert.equal(view().page,3)
    assert.equal(view().pages[3].pending,true)
    assert.equal(view().pages[3].voice,null)
    assert.equal(view().read.lineId,'L3')
    await update()
    assert.equal(view().waiting,true,'cancelled draft does not consume the reading cursor')
    await update({...draft,text:'发言定稿。',pending:false})
    assert.equal(view().page,3)
    await view().pages[3].voice.click()
    assert.deepEqual(spoken,['发言定稿。'])
  })
})

test('a story borrow reads each scene from its first line and keeps no bookmark in the browser',async()=>{
  await harness(async({registry,view,step})=>{
    const borrowed=(id,lines)=>({owner:'journey',scene:{actors:[],lines},hud:null,props:{borrow:{id,choices:[],pending:false,choose(){},finish(){}}}})
    const lines=[{id:'1:a',text:'一'},{id:'1:b',text:'二'}]
    await step(()=>registry.publish('s1',borrowed('borrow-1:1',lines)))
    assert.equal(view().borrow.id,'borrow-1:1')
    await step(view=>view.setPage(1))
    await step(view=>view.markRead())
    await step(view=>view.pastEnd())
    assert.equal(view().waiting,true)
    assert.equal(Object.keys(window.localStorage).filter(key=>key.startsWith('dsh-tavern:stage-lease-position:')).length,0)
    await step(()=>registry.release('s1','journey'))
    await step(()=>registry.publish('s1',borrowed('borrow-2:1',lines)))
    assert.deepEqual([view().page,view().read.lineId,view().waiting],[0,null,false],'the same scene borrowed again (重温) plays again')
  })
})
test('a lent figure speaks with the voice its own pack binds, and a lent figure without one stays silent',async()=>{
  const lent=Object.freeze([{name:'甲零',alias:'s_a',color:'',ref:{packId:'pk-cote',figureId:'f-ayano'},voice:{voiceKey:'k1',language:'ja',voiceId:'v1'}},
    {name:'路人甲',alias:'s_b',color:'',ref:{packId:'pk-cote',figureId:'f-mob'},voice:null}])
  await harness(async({registry,view,step,opened})=>{
    const ownLine={id:'L3',speaker:'小夜',text:'我先说。'}
    const selected=lease('werewolf',[{id:'L1',speaker:'甲零',text:'请投票。'},{id:'L2',speaker:'路人甲',text:'嗯。'}])
    selected.scene.figures=Object.fromEntries(lent.map(row=>[row.name,row.ref]))
    await step(()=>registry.publish('s1',selected))
    const pages=view().pages
    assert.equal(typeof pages[0].voice?.click,'function','the lent figure with a binding has a voice handle')
    assert.equal(pages[1].voice,null,'a lent figure without a binding is silent (not the general voice)')
    await pages[0].voice.click()
    await step(()=>registry.publish('s1',lease('werewolf',[ownLine])))
    assert.ok(view().pages[0].voice,'without a roster the card still voices its own character')
    assert.deepEqual(opened,[{alias:'s_a',figure:{packId:'pk-cote',figureId:'f-ayano'}}],'the voice opens by the figure ref the lease lent')
  },{lent})
})

test('a figure the projection found by the name alone (byName) speaks like a picked one, with or without a figures map',async()=>{
  const lent=Object.freeze([{name:'甲零',alias:'s_a',byName:true,color:'',ref:{packId:'pk-cote',figureId:'f-ayano'},voice:{voiceKey:'k1',language:'ja',voiceId:'v1'}}])
  for (const figures of [undefined,{}]) await harness(async({registry,view,step})=>{
    const selected=lease('werewolf',[{id:'L1',speaker:'甲零',text:'请投票。'}])
    if(figures)selected.scene.figures=figures
    await step(()=>registry.publish('s1',selected))
    assert.equal(view().pages[0].alias,'s_a','the name stands as the figure the library gave it')
    assert.equal(typeof view().pages[0].voice?.click,'function')
  },{lent})
})

test('lease keeps Chinese subtitles and sends Japanese voice text to figures from two packs, without changing the general voice',async()=>{
  const lent=[
    {name:'甲零',alias:'s_a',ref:{packId:'pk-a',figureId:'f-a'},voice:{voiceKey:'k1',language:'ja',voiceId:'v1'}},
    {name:'乙一',alias:'s_b',ref:{packId:'pk-b',figureId:'f-b'},voice:{voiceKey:'k2',language:'ja',voiceId:'v2'}},
  ]
  const voiceConfig={voice:{enabled:true,general:'browser:',generalLanguage:'zh'},
    characters:[{...config.characters[0],voice:'v3',voiceLanguage:'ja'}]}
  const speechInput=runInNewContext(voiceSpeechSource+'\nsegmentSpeechInput',{
    ...bubbleLine,bubbleMood:()=>null,bubbleMoodList:()=>[],
  })
  await harness(async({registry,view,step,useLent,opened,spoken})=>{
    const selected=lease('werewolf',[
      {id:'L1',speaker:'甲零',text:'请投票。',voiceText:'投票してください。'},
      {id:'L2',speaker:'乙一',text:'我同意。',voiceText:'賛成です。'},
      {id:'L3',speaker:'路人',text:'嗯。',voiceText:'うん。'},
      {id:'L4',speaker:'甲零',text:'旧发言。'},
    ])
    selected.scene.figures=Object.fromEntries(lent.map(row=>[row.name,row.ref]))
    await step(()=>registry.publish('s1',selected))
    assert.deepEqual(view().pages.map(page=>page.text),['请投票。','我同意。','嗯。','旧发言。'])
    assert.deepEqual(view().pages.map(page=>Boolean(page.voice)),[false,false,true,false],
      'a pending figure binding must not offer the general voice, even while its visible lines are already committed')
    await useLent([{...lent[0],ref:lent[1].ref}])
    assert.equal(view().pages[0].voice,null,'a projection for a different figure cannot supply this line’s voice')
    await useLent(lent)
    for(const page of view().pages) await page.voice.click()
    assert.deepEqual(opened,[{alias:'s_a',figure:lent[0].ref},{alias:'s_b',figure:lent[1].ref},{general:true},{alias:'s_a',figure:lent[0].ref}])
    assert.deepEqual(spoken,['投票してください。','賛成です。','嗯。','旧发言。'])
    await step(()=>registry.publish('s1',lease('other-card',[{id:'L1',speaker:'Aolan',text:'我先说。',voiceText:'私から話します。'}])))
    assert.equal(view().pages[0].text,'我先说。')
    await view().pages[0].voice.click()
    assert.deepEqual(opened.at(-1),{alias:'c-81q'})
    assert.equal(spoken.at(-1),'私から話します。')
  },{voiceConfig,speechInput})
})