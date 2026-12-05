import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import vm from 'node:vm'
import {sourceFunction} from './fixtures/source-function.mjs'
import {replyBody} from '../tavern-plugin/lib/domain/round-body.js'
import {createCardPagesService} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/status-panel-service.js'
const require=createRequire(import.meta.url)
const {createStageControls}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/controls.cjs')
const {stageEnterPage}=createStageControls()

const title={id:'title',label:'标题',html:'<p>t</p>',showOn:{event:'stage-enter'},initial:true}
const intro={id:'intro',label:'导览',html:'<p>i</p>',showOn:{event:'stage-enter'}}
const map={id:'map',label:'地图',html:'<p>m</p>',shortcut:'m',menu:true,showOn:{event:'stage-enter'}}
const status={id:'status',label:'状态',html:'<p>s</p>',shortcut:'s',menu:true}

test('the controller handles each navigation visit once and skipping resumes the latest round', async()=>{
 const source=await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs',import.meta.url),'utf8')
 const effect=source.slice(source.indexOf('        if (!cardPages || !stageVisit'),source.indexOf('    }, [cardPages, stageVisit'))
 const {createStageNavigation}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/navigation.cjs')
 const document={documentElement:{setAttribute(){},removeAttribute(){}},querySelectorAll:()=>[],fullscreenElement:null}
 const navigation=createStageNavigation({window:{},document,navigator:{},playCue(){},getSessionId:()=> 's',getSettings:()=>null})
 const stop=navigation.galStageLifetime(), opened=[], entries=[]
 let latest=0,ended=0
 const context={cardPages:{pages:[intro],fresh:false},sessionId:'s',cardPageVisits:new Map(),galActive:navigation.galActive,galEntryPage:navigation.getEntryPage,
  stageViews:{controls:{stageEnterPage}},reading:{skipTitlePage:false},setHidden(){},setOpenPage:id=>opened.push(id),setEntryCardPage:id=>entries.push(id),entrance:{end:()=>ended++},jumpLatest:()=>latest++}
 const run=()=>{context.stageVisit=navigation.visit();vm.runInNewContext('(function(){'+effect+'})()',context)}
 navigation.galOpen('s');run()
 run();context.reading.skipTitlePage=true;run();context.cardPages={...context.cardPages};run()
 assert.deepEqual(opened,['intro'],'remount, settings and round refresh do not reopen')
 assert.equal(latest,0,'a settings change is not an entry')
 context.reading.skipTitlePage=false
 navigation.galLeave();navigation.galOpen('s');run()
 assert.deepEqual(opened,['intro','intro']);assert.equal(ended,2)
 context.reading.skipTitlePage=true
 navigation.galLeave();navigation.galOpen('s');run()
 assert.equal(latest,1);assert.equal(opened.length,2)
 context.cardPages={pages:[title,intro],fresh:true}
 navigation.galLeave();navigation.galOpen('s');run()
 assert.deepEqual(opened,['intro','intro','title']);assert.equal(latest,1)
 assert.deepEqual(entries,opened,'each page an entry opens is the entry page')
 // an entry that names its page (a new game's opening page, or none for its first act) opens exactly that
 navigation.galLeave();navigation.galOpen('s',{page:'intro'});run()
 assert.deepEqual(opened.slice(3),['intro'])
 navigation.galLeave();navigation.galOpen('s',{page:''});run()
 assert.deepEqual(opened.slice(3),['intro'],'page \'\' opens none');assert.equal(latest,1,'and does not skip to the latest round')
 // the entry page stands in for that visit's entrance (继续 from the title page plays none; a new game plays it after the opening, owner 11-12)
 assert.equal(ended,opened.length,'every entry page ends its entrance');assert.equal(ended,4,'page \'\' ends none')
 stop()
})

test('closing an entry page leaves the stage; continueGame enters it; only an entry page holds the line', async()=>{
 const source=await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs',import.meta.url),'utf8')
 const fn=name=>source.slice(source.indexOf('    function '+name+'('),source.indexOf('\n',source.indexOf('    function '+name+'(')))
 const calls=[]
 const context={props:{onExit:()=>calls.push('exit')},forkUiSfx:{play:cue=>calls.push('sfx:'+cue)},backlogClosedAt:{current:0},setOpenPage:id=>calls.push('open:'+id)}
 vm.runInNewContext(fn('leaveEntryPage')+';'+fn('closeCardPage')+';leaveEntryPage();closeCardPage();',context)
 assert.deepEqual(calls,['sfx:close','exit','sfx:close','open:null'])
 // the Overlay's close (×, Esc, the backdrop, the page's close()) on an entry page is leaveEntryPage, CONFIG / 回想 / 履历 over it first
 assert.match(source,/onClose: configOpen \? closeConfig : galleryOpen \? closeGallery : backlog \? closeBacklog : entryOpen \? leaveEntryPage : closeCardPage/)
 assert.match(source,/if \(kind === 'continue'\) \{ closeCardPage\(\); return; \}/)
 const reveal=source.slice(source.indexOf('    const stageRevealed ='),source.indexOf('\n',source.indexOf('    const stageRevealed =')))
 assert.match(reveal,/&& !entryOpen\b/,'the reveal holds for the entry page')
 assert.doesNotMatch(reveal,/\bpageOpen\b/,'ordinary open pages do not hold the reveal')
})

test('turning past the last opening line opens the declared page only once at that position', async () => {
 const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs', import.meta.url), 'utf8')
 const card = {extensions:{dsh_tavern:{pages:[status]}, dsh_tavern_opening_end_page:'status'}}
 const service = createCardPagesService({
  readWorkspace:async () => ({raw:{spec:'chara_card_v3', data:card}}),
  chatForSession:async () => ({cardPath:'card.json', mode:'story'}),
  index:async () => ({messages:[]}),
 })
 const body = replyBody({turn:1,text:'开场白。'}, {id:'game'}, {greeting:true})
 const opened = []
 let nextEnd
 const context = vm.createContext({
  cardPages:await service.list({sessionId:'game'}), atLastLine:true, readingPage:{}, pageOpen:false,
  turn:1, endKey:'end:1', endedAt:null, leasing:false,
  runtime:{textIndex:new Map([[1,{body}]])},
  setEndedAt:key => { nextEnd = key },
  setAuto:() => {}, openCardPage:id => opened.push(id),
 })
 // React's state setter commits after handling the event.
 vm.runInContext(sourceFunction(source,'turnPastEnd'), context)
 context.turnPastEnd()
 context.endedAt = nextEnd
 context.turnPastEnd()
 context.endedAt = null
 context.runtime.textIndex.set(1, {body:replyBody({turn:1,text:'之后的对话。'}, {id:'game'})})
 context.turnPastEnd()
 assert.deepEqual(opened,['status'])
 card.extensions.dsh_tavern_opening_end_page = 'missing'
 assert.equal((await service.list({sessionId:'game'})).openingEndPage, undefined)
})
