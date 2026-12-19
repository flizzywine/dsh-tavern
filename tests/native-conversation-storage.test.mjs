import {projectTavernHelperContext,hydrateTavernHelperMessages} from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createChatJournalStore} from '../tavern-plugin/lib/domain/chat-journal-store.js'
import {createStageReads} from '../tavern-plugin/lib/domain/stage-read-projection.js'
import {createChatPersistence} from '../tavern-plugin/lib/domain/chat-persistence.js'
import {createConversationPageStore} from '../tavern-plugin/lib/domain/conversation-page-store.js'
import {createConversationState} from '../tavern-plugin/lib/domain/conversation-state.js'
import { projectChatSessionState, projectChatBackgroundConfig, projectSessionMessage } from '../tavern-plugin/lib/domain/chat-session-state.js'
import { createNativeConversationStorage, mapRead } from '../tavern-plugin/lib/domain/native-conversation-storage.js'

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'native-chat-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const io=[],store=createChatJournalStore({dataRoot:root,newConversations:true,onNativeIO:e=>io.push(e)})
 const persistence=createChatPersistence({store})
 const pages=createConversationPageStore({root:join(root,'chats')})
 return {root,store,persistence,pages,domain:createConversationState({store:pages}),io}
}
const row=gold=>({role:'assistant',text:'reward',variables:[{stat_data:{gold},schema:{}}]})

test('a hidden or discarded candidate cannot become the world source after a persisted patch', async t => {
 const {root,persistence}=await fixture(t)
 const saved=await persistence.write({id:'state-visibility',messages:[row(1),row(2),{...row(500),tavernHidden:true}]})
 const edited=await persistence.patch(saved.id,saved._storageRevision,[
  {op:'set',path:['messages',1,'regenerationDiscarded'],value:true},
  {op:'set',path:['messages',2,'variables',0,'stat_data','gold'],value:700},
 ])
 const reopened=createChatJournalStore({dataRoot:root})
 const world=await reopened.readWorldSnapshot(saved.id)
 assert.equal(world.position,0)
 assert.equal(world.world.variables.stat_data.gold,1)
 const state=await reopened.read(saved.id)
 assert.equal(state._storageRevision,edited._storageRevision)
 assert.equal(state.messages[2].variables[0].stat_data.gold,700)
})

for (const newConversations of [false,true]) test(`settlement reopens with the last eligible candidate snapshot (${newConversations?'native':'journal'})`, async t => {
 const root=await mkdtemp(join(tmpdir(),'mvu-visible-baseline-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const store=createChatJournalStore({dataRoot:root,newConversations})
 const persistence=createChatPersistence({store})
 await persistence.write({id:'settlement-baseline',messages:[
  row(1),
  {...row(9),swipeId:5,swipes:['未选','当前'],variables:[row(9).variables[0],row(2).variables[0]]},
  {...row(6),hidden:true},
  {...row(7),regenerationDiscarded:true},
  {...row(8),role:'tavern-helper',tavernRole:'assistant'},
  {role:'assistant',text:'当前正文'},
 ]})
 const reopened=createChatJournalStore({dataRoot:root,newConversations})
 const base=await reopened.readSettlementBase('settlement-baseline')
 assert.equal(await base.previousMvu(5),1)
 assert.equal(base.chat.messages[1].variables[1].stat_data.gold,2)
})

test('cold reads share materialization and do not queue behind an unpublished write',async t=>{
 const {root,store}=await fixture(t)
 await store.update('a',()=>({id:'a',_storageRevision:1,messages:[row(1)]}))
 let entered,release
 const waiting=new Promise(resolve=>{entered=resolve}),resume=new Promise(resolve=>{release=resolve})
 const writing=store.update('a',async chat=>{entered();await resume;return {...chat,_storageRevision:2,messages:[row(2)]}})
 await waiting
 try {
  const io=[],cold=createChatJournalStore({dataRoot:root,onNativeIO:e=>io.push(e)})
  const reads=await Promise.race([Promise.all(Array.from({length:6},()=>cold.read('a'))),
   new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('read waited for writer')),3000);timer.unref()})])
  assert.ok(reads.every(chat=>chat._storageRevision===1))
  reads[0].messages[0].text='detached'
  assert.equal(reads[1].messages[0].text,'reward')
 } finally {release();await writing}
 assert.equal((await store.read('a'))._storageRevision,2)
})

test('大量原生记录解码时主动让出事件循环并保持原索引顺序',async()=>{
 let ticked=false
 const tick=new Promise(resolve=>setImmediate(()=>{ticked=true;resolve()}))
 const values=Array.from({length:32},(_,index)=>index)
 const result=await mapRead(values,async value=>{
  const until=performance.now()+4
  while(performance.now()<until){}
  return value
 },true)
 const yieldedDuringRead=ticked
 await tick
 assert.equal(yieldedDuringRead,true)
 assert.deepEqual(result,values)
})

test('process death during a buffered flush cannot publish half a variable transaction',async t=>{
 const {root,persistence}=await fixture(t)
 const original=await persistence.write({id:'a',messages:[row(0)]})
 const child=spawnSync(process.execPath,['--input-type=module','-e',`
  import {createChatJournalStore} from ${JSON.stringify(new URL('../tavern-plugin/lib/domain/chat-journal-store.js',import.meta.url).href)};
  import {createChatPersistence} from ${JSON.stringify(new URL('../tavern-plugin/lib/domain/chat-persistence.js',import.meta.url).href)};
  import {writeSync} from 'node:fs';
  let writes=0;
  const store=createChatJournalStore({dataRoot:${JSON.stringify(root)},onNativeIO:e=>{if(['write','link'].includes(e.kind)&&e.type==='record'&&++writes===2){writeSync(1,'fixture-kill');process.kill(process.pid,'SIGKILL')}}});
  await createChatPersistence({store}).patch('a',1,[{op:'set',path:['messages',0,'variables',0,'stat_data','gold'],value:10}]);
 `],{encoding:'utf8',timeout:15000})
 // Windows reports TerminateProcess as exit code 1, not a POSIX signal.
 assert.ifError(child.error)
 assert.equal(child.stdout,'fixture-kill','the child must reach the intended partial-flush crash point')
 if(process.platform==='win32')assert.equal(child.status,1,child.stderr)
 else assert.equal(child.signal,'SIGKILL',child.stderr)
 const restarted=createChatPersistence({store:createChatJournalStore({dataRoot:root})})
 assert.deepEqual(await restarted.read('a'),original)
 await restarted.patch('a',1,[{op:'set',path:['messages',0,'variables',0,'stat_data','gold'],value:10}])
 assert.equal((await restarted.read('a')).messages[0].variables[0].stat_data.gold,10)
})

test('cold stage projections use the native reader and preserve the requested floor',async t=>{
 const {root,persistence}=await fixture(t)
 const saved=await persistence.write({id:'stage',sessionId:'stage-session',messages:[{...row(1),turn:1,sourceText:'A quiet room.'}]})
 const cold=createChatJournalStore({dataRoot:root})
 // The stage reads a save on storage's pinned snapshots; storage itself knows no stage field.
 const stage=createStageReads({open:cold.openSnapshot,whole:cold.read})
 const view=await stage.readView('stage',{turn:1})
 assert.equal(view.id,'stage')
 assert.equal(view._storageRevision,saved._storageRevision)
 const floors=await stage.readFloors('stage',[0],{revision:saved._storageRevision,fields:['sourceText','turn']})
 assert.deepEqual(floors,[{sourceText:'A quiet room.',turn:1}])
})

test('cold selected reads skip historical variables and return the same session projection',async t=>{
 const {root,persistence}=await fixture(t)
 const historical=row(1)
 historical.variables[0].stat_data.archive='history-only'.repeat(15000)
 const chat=await persistence.write({id:'a',sessionId:'s',messages:[historical,...Array.from({length:128},()=>row(2)),{...row(3),mvu:{pending:true,pendingSubmission:{ops:[]}}}],
  timeline:{schemaVersion:1,operations:{},checkpoints:['large-checkpoint'.repeat(15000)],participants:{background:{status:'idle'}}},mode:'story'})
 let io=[]
 const fresh=createChatJournalStore({dataRoot:root,onNativeIO:e=>io.push(e)})
 const selected=await fresh.readSlice('a',[129],'settlement')
 assert.equal(selected.messageCount,130)
 assert.deepEqual(selected.chat.messages,[chat.messages[129]])
 assert.deepEqual(selected.chat.timeline.checkpoints,[])
 assert.ok(io.every(e=>e.bytes<65536),'selected reads must skip historical variables and checkpoints')
 assert.ok(io.filter(e=>e.type==='page').length<=3,'tail selection must not read every page')
 io=[]
 const tail=await fresh.readSlice('a',Array.from({length:100},(_,i)=>30+i),'settlement')
 assert.deepEqual(tail.chat.messages,chat.messages.slice(30))
 assert.ok(io.filter(e=>e.type==='page').length<=4,'adjacent row selections must share page reads')
 const duplicates=await fresh.readSlice('a',[129,30,129],['id','_storageRevision'])
 assert.deepEqual(duplicates.chat.messages,[chat.messages[129],chat.messages[30],chat.messages[129]])
 duplicates.chat.messages[0].text='changed'
 assert.notEqual(duplicates.chat.messages[2].text,'changed')
 io=[]
 assert.deepEqual(await fresh.readBackgroundConfig('a'),projectChatBackgroundConfig(chat))
 assert.ok(io.every(e=>e.bytes<65536))
 io=[]
 const sessionState=await fresh.readSessionState('a')
  assert.deepEqual(sessionState,projectChatSessionState(chat))
  sessionState.timeline.participants.background.status='outside'
  sessionState.timeline.checkpoints[0]='outside'
  assert.equal((await fresh.readSessionState('a')).timeline.participants.background.status,'idle')
  assert.equal((await fresh.readSessionState('a')).timeline.checkpoints[0],chat.timeline.checkpoints[0])
 // Session's public contract includes checkpoints, but never historical variables.
 const historyBytes=Buffer.byteLength(JSON.stringify({kind:'record',value:{type:'scalar',value:historical.variables[0].stat_data.archive}}))
 assert.ok(!io.some(e=>e.bytes===historyBytes),'session metadata must not hydrate history-only payload')
 const scoped=await fresh.readSessionState('a',{scoped:true})
 assert.deepEqual([...scoped.messages],projectChatSessionState(chat).messages)
 assert.deepEqual(scoped.pendingMvuSettlement,{hasSubmission:true,prepared:false})
 scoped.messages[0].role='changed'
 assert.equal((await fresh.readSessionState('a')).messages[0].role,'assistant')
 assert.deepEqual((await fresh.read('a')).messages,chat.messages,'full read still returns complete historical values')
})

test('旧原生摘要从末尾正文补读截断标记与身份',async t=>{
 const {root,persistence,pages}=await fixture(t)
 const saved=await persistence.write({id:'legacy-summary',sessionId:'s',mode:'story',messages:[
  {role:'user',text:'input'}, {...row(1),turn:2,incomplete:true,nativeAnchor:{turn:3,input:1,reply:2}}
 ]})
 const view=await pages.readHead(saved.id)
 const page=await pages.readHistoryPage(saved.id,{cursor:view.snapshotCursor,limit:1})
 const {position,message}=page.messages[0]
 for(const key of ['incomplete','messageUid','nativeAnchor'])delete message.session.message[key]
 await pages.commit(saved.id,{expectedRevision:view.revision,edits:[{position,message}],append:[]})
 const fresh=createChatJournalStore({dataRoot:root})
 const state=await fresh.readSessionState(saved.id,{scoped:true})
 const tail=state.messages.at(-1)
 assert.equal(tail.incomplete,true)
 assert.equal(tail.messageUid,saved.messages.at(-1).messageUid)
 assert.deepEqual(tail.nativeAnchor,{turn:3})
 const recent=await fresh.readRecentSummaries(saved.id,1)
 assert.deepEqual(recent.messages,[tail])
})

test('全量故事摘要复用会话缓存并透传固定版本',async t=>{
 const {store,persistence,io}=await fixture(t)
 const messages=Array.from({length:130},(_,index)=>({role:index%2?'assistant':'user',turn:index%2?(index+1)/2:undefined,text:'text-'+index}))
 const saved=await persistence.write({id:'story',sessionId:'s',mode:'story',messages})
 const snapshot=await store.openSnapshot('story',{revision:saved._storageRevision})
 const expected=await snapshot.summaries()
 io.length=0
 const recent=await persistence.readRecentSummaries('story',messages.length,{revision:saved._storageRevision})
 assert.deepEqual(recent.messages,expected)
 assert.equal(io.filter(event=>event.name==='chat.native.summary-scan').length,0,'同一快照的全量摘要不得再次扫描页面')
 recent.messages[0].role='changed'
 assert.equal((await snapshot.summaries())[0].role,'user','调用方修改不得污染共享摘要')

 await persistence.update('story',draft=>{draft.messages[0].text='newer'})
 const pinned=await persistence.readRecentSummaries('story',1,{revision:saved._storageRevision})
 assert.equal(pinned.revision,saved._storageRevision,'persistence 必须透传固定 revision')
})

test('projectSessionMessage 深层隔离嵌套对象与数组',()=>{
 const source={
  role:'assistant',
  turn:1,
  incomplete:true,
  messageUid:'uid-1',
  nativeAnchor:{turn:2},
  source:{rpcId:'rpc-1'},
  importSource:{operationId:'op-1'},
  mvu:{
   pending:true,
   modified:['hp','gold'],
   receipt:{status:'initial',ops:[{path:'/hp',value:10}]},
   diagnostics:{warnings:['w1'],meta:{retries:[1,2]}}
  }
 }
 const projected=projectSessionMessage(source)
 assert.notEqual(projected.mvu.receipt,source.mvu.receipt)
 assert.notEqual(projected.mvu.diagnostics,source.mvu.diagnostics)
 assert.notEqual(projected.mvu.modified,source.mvu.modified)
 projected.mvu.receipt.status='mutated'
 projected.mvu.receipt.ops[0].value=999
 projected.mvu.diagnostics.warnings.push('w2')
 projected.mvu.diagnostics.meta.retries.push(3)
 projected.mvu.modified.push('mp')
 assert.equal(source.mvu.receipt.status,'initial')
 assert.equal(source.mvu.receipt.ops[0].value,10)
 assert.deepEqual(source.mvu.diagnostics,{warnings:['w1'],meta:{retries:[1,2]}})
 assert.deepEqual(source.mvu.modified,['hp','gold'])
})

test('readRecentSummaries 与会话摘要接口隔离嵌套 MVU 回执、诊断与部分/全量交替读取',async t=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'summary-isolation-'))
 const io=[]
 const db=createNativeConversationStorage({dataRoot,onIO:e=>io.push(e)})
 t.after(async()=>{
  await db.closeAll()
  await rm(dataRoot,{recursive:true,force:true})
 })
 await db.create('c',{
  id:'c',mode:'story',_storageRevision:1,
  messages:[
   {role:'user',text:'turn 1 input'},
   {
    role:'assistant',turn:1,text:'turn 1 reply',
    mvu:{
     pending:false,
     modified:['gold'],
     receipt:{status:'initial-1',changes:[{key:'gold',delta:5}]},
     diagnostics:{warnings:['older-warning'],details:{step:1}}
    }
   },
   {role:'user',text:'turn 2 input'},
   {
    role:'assistant',turn:2,text:'turn 2 reply',
    mvu:{
     pending:true,
     pendingSubmission:{id:'sub-1'},
     delivery:{prepared:true},
     modified:['hp'],
     receipt:{status:'initial',changes:[{key:'hp',delta:-2}]},
     diagnostics:{warnings:['w1'],details:{tags:['combat']}}
    }
   }
  ]
 })

 // 1. 全量读取（start === 0）：修改 mvu.receipt / diagnostics / modified 等嵌套字段不影响下一次读取
 const full1=await db.readRecentSummaries('c',4)
 io.length=0
 full1.messages[3].mvu.receipt.status='client-edit'
 full1.messages[3].mvu.receipt.changes.push({key:'hp',delta:-99})
 full1.messages[3].mvu.diagnostics.warnings.push('injected')
 full1.messages[3].mvu.diagnostics.details.tags.push('poison')
 full1.messages[3].mvu.modified.push('mp')

 const full2=await db.readRecentSummaries('c',4)
 assert.equal(full1.revision,full2.revision)
 assert.equal(io.filter(event=>event.name==='chat.native.summary-scan').length,0,'第二次全量摘要应继续命中缓存')
 assert.notEqual(full1.messages[3].mvu.receipt,full2.messages[3].mvu.receipt)
 assert.notEqual(full1.messages[3].mvu.diagnostics,full2.messages[3].mvu.diagnostics)
 assert.notEqual(full1.messages[3].mvu.modified,full2.messages[3].mvu.modified)
 assert.deepEqual(full2.messages[3].mvu.receipt,{status:'initial',changes:[{key:'hp',delta:-2}]})
 assert.deepEqual(full2.messages[3].mvu.diagnostics,{warnings:['w1'],details:{tags:['combat']}})
 assert.deepEqual(full2.messages[3].mvu.modified,['hp'])

 // 2. 部分读取（start > 0）与全量读取交替执行并修改返回值
 const partial1=await db.readRecentSummaries('c',1)
 assert.equal(partial1.from,3)
 assert.deepEqual(partial1.messages[0].mvu.receipt,{status:'initial',changes:[{key:'hp',delta:-2}]})
 partial1.messages[0].mvu.receipt.status='partial-edit'
 partial1.messages[0].mvu.receipt.changes[0].delta=100
 partial1.messages[0].mvu.diagnostics.warnings[0]='partial-warn'

 const full3=await db.readRecentSummaries('c',4)
 assert.deepEqual(full3.messages[3].mvu.receipt,{status:'initial',changes:[{key:'hp',delta:-2}]})
 assert.deepEqual(full3.messages[3].mvu.diagnostics,{warnings:['w1'],details:{tags:['combat']}})
 full3.messages[1].mvu.receipt.status='older-edit'
 full3.messages[1].mvu.diagnostics.details.step=999

 const partial2=await db.readRecentSummaries('c',3)
 assert.equal(partial2.from,1)
 assert.deepEqual(partial2.messages[0].mvu.receipt,{status:'initial-1',changes:[{key:'gold',delta:5}]})
 assert.deepEqual(partial2.messages[0].mvu.diagnostics,{warnings:['older-warning'],details:{step:1}})
 assert.deepEqual(partial2.messages[2].mvu.receipt,{status:'initial',changes:[{key:'hp',delta:-2}]})

 // 3. readSessionState（普通与 scoped）以及 openSnapshot.summaries 同样隔离缓存
 const session1=await db.readSessionState('c')
 session1.messages[3].mvu.receipt.status='session-edit'
 session1.messages[3].mvu.diagnostics.details.tags.push('session')
 session1.pendingMvuSettlement.prepared=false
 const session2=await db.readSessionState('c')
 assert.equal(session2.messages[3].mvu.receipt.status,'initial')
 assert.deepEqual(session2.messages[3].mvu.diagnostics.details.tags,['combat'])
 assert.deepEqual(session2.pendingMvuSettlement,{hasSubmission:true,prepared:true})

 const scoped=await db.readSessionState('c',{scoped:true})
 scoped.messages[3].mvu.receipt.status='scoped-edit'
 scoped.pendingMvuSettlement.hasSubmission=false
 const scoped2=await db.readSessionState('c',{scoped:true})
 assert.equal(scoped2.messages[3].mvu.receipt.status,'initial')
 assert.deepEqual(scoped2.pendingMvuSettlement,{hasSubmission:true,prepared:true})

 const snapshot=await db.openSnapshot('c')
 const snapSummaries=await snapshot.summaries()
 snapSummaries[3].mvu.receipt.status='snapshot-edit'
 assert.equal((await snapshot.summaries())[3].mvu.receipt.status,'initial')
 assert.equal((await db.readRecentSummaries('c',4)).messages[3].mvu.receipt.status,'initial')
})

test('旧前台正文的原生状态保留完整历史提示但不序列化内部标记',async t=>{
 const {persistence}=await fixture(t)
 await persistence.write({id:'a',sessionId:'s',mode:'story',messages:[row(0)],timeline:{schemaVersion:1,branchId:'b',revision:0,checkpoints:[],participants:{},operations:{old:{kind:'body',status:'foreground-completed'}}}})
 const state=await persistence.readSessionState('a')
 assert.equal(state._sessionStateHistoryComplete,true)
 assert.equal(state.messages[0].text,'reward')
 assert.equal(JSON.stringify(state).includes('_sessionStateHistoryComplete'),false)
  state.messages[0].text='outside';state.timeline.operations.old.status='outside'
  const reread=await persistence.readSessionState('a')
  assert.equal(reread.messages[0].text,'reward')
  assert.equal(reread.timeline.operations.old.status,'foreground-completed')
})

test('内部共享解码不泄漏到完整读取、窗口、历史版本或放弃的回写',async t=>{
 const {persistence}=await fixture(t)
 await persistence.write({id:'a',sessionId:'s',mode:'story',messages:[row(0)]})
 const full=await persistence.read('a')
 full.messages[0].text='changed';full.messages[0].variables[0].stat_data.gold=99
 assert.equal((await persistence.read('a')).messages[0].text,'reward')
 assert.equal((await persistence.read('a')).messages[0].variables[0].stat_data.gold,0)
 const window=await persistence.readWindow('a',{limit:1})
 window.chat.messages[0].text='window changed'
 assert.equal((await persistence.readWindow('a',{limit:1})).chat.messages[0].text,'reward')
 const revision=await persistence.readRevision('a',1)
 revision.messages[0].text='revision changed'
 assert.equal((await persistence.read('a')).messages[0].text,'reward')
 await persistence.update('a',draft=>{draft.messages[0].text='aborted change';return undefined})
 assert.equal((await persistence.read('a')).messages[0].text,'reward')
})

test('fresh native gameplay writes pages, recovers variables and preserves historical revisions',async t=>{
 const {root,store,persistence,domain,pages}=await fixture(t)
 const chat=await persistence.write({id:'a',messages:[row(0)],posture:'standing'})
 const initial=structuredClone(chat)
 chat.messages.push({role:'user',text:'play'},row(10))
 const saved=await persistence.write(chat)
 const head=await domain.open('a')
 assert.equal(head.metadata.format,'conversation-state-v2')
 assert.equal(head.state.world.variables.stat_data.gold,10)
 assert.equal(head.state.worldMessage,2)
 assert.equal(head.state.worldMessageUid,saved.messages[2].messageUid)
 assert.equal(head.state.worldSwipe,0)
 assert.ok(saved.messages[2].messageUid)
 assert.equal((await store.readWindow('a',{limit:1})).worldMessageUid,saved.messages[2].messageUid)
 assert.equal(head.messageCount,3)
 assert.ok(head.messages.every(r=>r.message.runtimeRef&&!Object.hasOwn(r.message,'variables')))
 assert.deepEqual((await readdir(join(root,'chats/a'))).sort(),['blocks','head.json'])
 assert.deepEqual(await store.readRevision('a',initial._storageRevision),initial)
 const fresh=createChatJournalStore({dataRoot:root})
 assert.deepEqual(await fresh.read('a'),saved)
 const read=await fresh.read('a');read.messages[0].variables[0].stat_data.gold=999
 assert.equal((await fresh.read('a')).messages[0].variables[0].stat_data.gold,0)
 await persistence.patch('a',saved._storageRevision,[{op:'set',path:['messages',2,'variables',0,'stat_data','gold'],value:23}])
 assert.equal((await domain.readWorld('a')).variables.stat_data.gold,23)
 assert.equal((await fresh.read('a')).messages[2].variables[0].stat_data.gold,23)
 const before=await pages.openConversation('a')
 let checks=0
 await assert.rejects(persistence.patch('a',saved._storageRevision+1,[{op:'set',path:['posture'],value:'lost'}],{assertCurrent(){if(++checks===2)throw Error('cancelled')}}),/cancelled/)
 assert.equal(checks,2,'guard must be checked again immediately before head publication')
 assert.equal((await pages.openConversation('a')).revision,before.revision)
})

test('world source keeps its permanent message uid across swipe and body writes',async t=>{
 const {persistence,domain}=await fixture(t)
 const chat=await persistence.write({id:'source',messages:[{...row(1),messageUid:'message-A',swipes:['a','b'],swipeId:0,variables:[{gold:1},{gold:2}]}]})
 await persistence.patch(chat.id,chat._storageRevision,[{op:'set',path:['messages',0,'swipeId'],value:1}])
 let head=await domain.open(chat.id)
 assert.equal(head.state.worldMessageUid,'message-A')
 assert.equal(head.state.worldSwipe,1)
 assert.equal(head.state.world.variables.gold,2)
 await persistence.patch(chat.id,chat._storageRevision+1,[{op:'set',path:['messages',0,'text'],value:'edited'}])
 head=await domain.open(chat.id)
 assert.equal(head.state.worldMessageUid,'message-A')
 assert.equal(head.state.worldSwipe,1)
})

test('body-only writes keep the authoritative swipe when a legacy row disagrees with the head',async t=>{
 const {persistence,domain}=await fixture(t)
 const chat=await persistence.write({id:'swipe-head',messages:[{...row(0),messageUid:'message-A',swipeId:1,variables:[{gold:0},{gold:100}]}]})
 const divergent=await persistence.read(chat.id)
 divergent.messages[0].swipeId=0
 await persistence.write(divergent,{worldSelection:{preserveWorld:true,selected:{position:0,swipe:1,messageUid:'message-A',world:{variables:{gold:100}}}}})
 let head=await domain.open(chat.id)
 assert.equal(head.state.worldSwipe,1)
 assert.equal(head.state.world.variables.gold,100)
 await persistence.patch(chat.id,divergent._storageRevision,[{op:'set',path:['messages',0,'text'],value:'point-edited'}])
 head=await domain.open(chat.id)
 assert.equal(head.state.worldSwipe,1)
 assert.equal(head.state.world.variables.gold,100)
 const full=await persistence.read(chat.id)
 full.messages[0].text='full-edited'
 await persistence.write(full)
 head=await domain.open(chat.id)
 assert.equal(head.state.worldSwipe,1)
 assert.equal(head.state.world.variables.gold,100)
})

test('save import restores an authoritative detached world instead of reviving an older row',async t=>{
 const {persistence,domain}=await fixture(t)
 const selected={position:null,swipe:2,messageUid:'deleted-source',world:{variables:{stat_data:{gold:44}},posture:'kept'}}
 await persistence.write({id:'imported',sessionId:'s',mode:'story',_storageRevision:0,messages:[row(3)]},{worldSelection:{selected}})
 const head=await persistence.readWorldSnapshot('imported')
 assert.equal(head.position,null)
 assert.equal(head.swipe,2)
 assert.equal(head.messageUid,'deleted-source')
 assert.equal(head.world.variables.stat_data.gold,44)
 assert.equal(head.world.posture,'kept')
 assert.ok(head.chatRevision>0)
 assert.ok(Number.isSafeInteger(head.worldRevision))
 assert.equal((await domain.readWorld('imported')).variables.stat_data.gold,44)
})

test('legacy heads and restored rows heal the world source uid on their next story write',async t=>{
 const {root,persistence,pages,domain}=await fixture(t)
 const chat=await persistence.write({id:'legacy-source',messages:[{...row(7),messageUid:'legacy-stable-uid'}]})
 const view=await pages.openConversation(chat.id),legacyState={...view.state}
 delete legacyState.worldMessageUid
 await pages.commit(chat.id,{expectedRevision:view.revision,state:legacyState,edits:[],append:[],truncateTo:view.messageCount})
 const cold=createChatPersistence({store:createChatJournalStore({dataRoot:root})})
 await cold.patch(chat.id,chat._storageRevision,[{op:'set',path:['posture'],value:'after'}],{returnProjection:['id']})
 assert.equal((await domain.open(chat.id)).state.worldMessageUid,'legacy-stable-uid')
 const nullView=await pages.openConversation(chat.id)
 await pages.commit(chat.id,{expectedRevision:nullView.revision,state:{...nullView.state,worldMessageUid:null},edits:[],append:[],truncateTo:nullView.messageCount})
 const coldNull=createChatPersistence({store:createChatJournalStore({dataRoot:root})})
 await coldNull.patch(chat.id,chat._storageRevision+1,[{op:'set',path:['posture'],value:'null-healed'}])
 assert.equal((await domain.open(chat.id)).state.worldMessageUid,'legacy-stable-uid')
 const restored=await coldNull.read(chat.id)
 delete restored.messages[0].messageUid
 const healed=await coldNull.write(restored)
 assert.ok(healed.messages[0].messageUid)
 assert.equal(healed.messages[0].messageUid,'legacy-stable-uid','同一世界来源恢复缺 UID 行时沿用原身份')
 assert.equal((await domain.open(chat.id)).state.worldMessageUid,healed.messages[0].messageUid)
 assert.equal((await domain.readWorld(chat.id)).variables.stat_data.gold,7)
})

test('scalar variable writes do not read unrelated large values and corrupt heads never fall back',async t=>{
 const {root,persistence,io,domain}=await fixture(t)
 const message=row(0)
 message.variables[0].stat_data.archive='untouched'.repeat(20000)
 const chat=await persistence.write({id:'a',messages:[message]})
 io.length=0
 await persistence.patch('a',chat._storageRevision,[{op:'set',path:['messages',0,'variables',0,'stat_data','gold'],value:42}])
 assert.ok(io.every(event=>event.bytes<65536),'a scalar patch must not load or write the large sibling: '+JSON.stringify(io.filter(event=>event.bytes>=65536)))
 assert.equal((await domain.readWorld('a',{path:'/variables/stat_data/gold'})),42)
 const {writeFile}=await import('node:fs/promises')
 await writeFile(join(root,'chats/a/head.json'),'{broken')
 await assert.rejects(createChatJournalStore({dataRoot:root}).read('a'),SyntaxError)
})

test('rollback across page boundaries and undo keep old immutable snapshots readable',async t=>{
 const {persistence,store,pages,domain}=await fixture(t)
 const chat=await persistence.write({id:'a',messages:Array.from({length:140},(_,i)=>row(i))})
 const before=await pages.openConversation('a')
 const original=structuredClone(chat)
 chat.messages.splice(63)
 await persistence.write(chat)
 assert.equal((await domain.readWorld('a')).variables.stat_data.gold,62)
 chat.messages.push(row(900),row(901))
 await persistence.write(chat)
 assert.deepEqual((await store.read('a')).messages.slice(62).map(r=>r.variables[0].stat_data.gold),[62,900,901])
 assert.equal((await pages.readHistoryPage('a',{cursor:before.snapshotCursor,limit:1})).messageCount,140)
 chat.messages=original.messages
 await persistence.write(chat)
 assert.deepEqual((await store.read('a')).messages,original.messages)
 assert.equal((await domain.readWorld('a')).variables.stat_data.gold,139)
})

test('new-format option does not convert existing journals or card chats; stale merges remain isolated',async t=>{
 const {root,persistence,store}=await fixture(t)
 const legacy=createChatJournalStore({dataRoot:root})
 await legacy.update('old',()=>({id:'old',messages:[row(1)],_storageRevision:1}))
 await store.update('old',chat=>({...chat,_storageRevision:2,posture:'still legacy'}))
 assert.ok((await readdir(join(root,'chats/old'))).includes('snapshots'))
 await assert.rejects(readFile(join(root,'chats/old/head.json')),{code:'ENOENT'})
 await persistence.write({id:'card',mode:'card',messages:[]})
 await assert.rejects(readFile(join(root,'chats/card/head.json')),{code:'ENOENT'})
 await persistence.write({id:'a',messages:[row(1)],posture:'start'})
 const first=await persistence.read('a'),second=await persistence.read('a')
 first.posture='changed';await persistence.write(first)
 second.extra='independent';await persistence.write(second)
 assert.equal((await persistence.read('a')).posture,'changed')
 const third=await persistence.read('a'),fourth=await persistence.read('a')
 third.posture='third';await persistence.write(third)
 fourth.posture='fourth'
 await assert.rejects(persistence.write(fourth),{code:'DSH_TAVERN_CHAT_CONFLICT'})
})

test('legacy Helper reads keep the complete context and range fallback',async t=>{
 const {root}=await fixture(t)
 const p=createChatPersistence({store:createChatJournalStore({dataRoot:root,newConversations:false})})
 const chat=await p.write({id:'legacy-helper',messages:[row(1),row(2)],variables:{custom:true}})
 assert.deepEqual((await p.readHelperContext(chat.id)).context,projectTavernHelperContext(chat))
 const selected=await p.readHelperContext(chat.id,{from:1,to:1})
 assert.deepEqual({from:selected.from,to:selected.to,messages:selected.context.messages},hydrateTavernHelperMessages(chat,1,1))
})

test('a cold native point patch reads only its target and keeps current world and revisions atomic',async t=>{
 const {root,persistence,domain}=await fixture(t)
 const historical={...row(1),displayRuntime:{frames:['unrelated-history'.repeat(20000)]}}
 const chat=await persistence.write({id:'cold-patch',messages:[historical,row(2),{role:'user',text:'next'}],posture:'before'})
 const io=[]
 const cold=createChatPersistence({store:createChatJournalStore({dataRoot:root,cacheMaxBytes:1,onNativeIO:e=>io.push(e)})})
 assert.equal(await cold.patch(chat.id,0,[{op:'set',path:['posture'],value:'stale'}]),undefined)
 const saved=await cold.patch(chat.id,chat._storageRevision,[
  {op:'set',path:['messages',1,'variables',0,'stat_data','gold'],value:3},
  {op:'set',path:['posture'],value:'after'}])
 assert.equal(saved._storageRevision,2)
 assert.ok(io.every(e=>e.bytes<65536),'point patch must not read unrelated historical payloads')
 assert.deepEqual((await domain.readWorld(chat.id)),{variables:{stat_data:{gold:3},schema:{}},posture:'after'})
 const full=await cold.read(chat.id)
 assert.deepEqual(full.messages[0],historical)
 assert.deepEqual((await cold.readRevision(chat.id,1)).messages,chat.messages)
 await cold.patch(chat.id,2,[{op:'set',path:['messages',2,'variables'],value:[{stat_data:{gold:4}}]}])
 assert.equal((await domain.readWorld(chat.id)).variables.stat_data.gold,4)
 await cold.patch(chat.id,3,[{op:'delete',path:['messages',2,'variables']}])
 assert.equal((await domain.readWorld(chat.id)).variables.stat_data.gold,3,'removing current variables must reselect the earlier world')
})

test('native snapshots skip decorative Helper rows on append and point writes',async t=>{
 const {persistence,domain}=await fixture(t)
 const helper={role:'tavern-helper',tavernRole:'user',text:'opening',variables:[{playerName:'Ada'}]}
 const decoration={role:'tavern-helper',tavernRole:'assistant',text:'panel',variables:[{stat_data:{gold:99},schema:{}}]}
 const saved=await persistence.write({id:'helper-world',messages:[row(1),helper,decoration]})
 assert.equal((await persistence.readWorldSnapshot(saved.id)).position,0)
 await persistence.patch(saved.id,saved._storageRevision,[{op:'set',path:['messages',1,'variables',0],value:{stat_data:{gold:2},schema:{}}}])
 assert.equal((await persistence.readWorldSnapshot(saved.id)).position,1)
 assert.equal((await domain.readWorld(saved.id)).variables.stat_data.gold,2)
 await persistence.patch(saved.id,saved._storageRevision+1,[{op:'set',path:['messages',2,'variables',0,'stat_data','gold'],value:100}])
 assert.equal((await domain.readWorld(saved.id)).variables.stat_data.gold,2)
})

test('cold native patches match warm JSON semantics and reject invalid or cancelled writes',async t=>{
 const {root,persistence}=await fixture(t)
 const initial={messages:[{...row(1),messageUid:'stable-world-source',swipes:['a','b'],swipeId:0,variables:[{gold:1},{gold:2}],tavernPluginData:{old:true}},{role:'user',text:'next',messageUid:'later-world-source'}],variables:{chat:true},tavernHelperScriptVariables:{a:{value:1}}}
 await persistence.write({id:'warm',...structuredClone(initial)})
 await persistence.write({id:'cold',...structuredClone(initial)})
 const cold=createChatPersistence({store:createChatJournalStore({dataRoot:root,cacheMaxBytes:1})})
 const frames=[
  [{op:'set',path:['messages',0,'swipeId'],value:1}],
  [{op:'set',path:['messages',0,'tavernPluginData','old'],value:undefined},{op:'set',path:['messages',0,'variables',0],value:undefined}],
  [{op:'splice',path:['messages',0,'swipes'],index:0,deleteCount:1,items:['c','d']}],
  [{op:'set',path:['messages',1,'variables'],value:[{gold:4}]}],
  [{op:'set',path:['messages',0,'variables',0],value:{gold:8}}],
  [{op:'set',path:['variables','chat'],value:false},{op:'set',path:['tavernHelperScriptVariables','a','value'],value:3}],
  [{op:'delete',path:['messages',1,'variables']}]
 ]
 for(let index=0;index<frames.length;index++){
  await persistence.patch('warm',index+1,frames[index],{touchUpdatedAt:false})
  await cold.patch('cold',index+1,frames[index],{touchUpdatedAt:false})
  const {id:a,updatedAt:b,...warm}=await persistence.read('warm')
  const {id:c,updatedAt:d,...actual}=await cold.read('cold')
  assert.deepEqual(actual,warm)
 }
 const before=await cold.read('cold'),revision=before._storageRevision
 await assert.rejects(cold.patch('cold',revision,[{op:'set',path:['messages',0,'text'],value:'late'}],{assertCurrent(){throw Error('cancelled')}}),/cancelled/)
 await assert.rejects(cold.patch('cold',revision,[{op:'set',path:['messages',0,'missing','child'],value:1}]),/Missing mutation parent/)
 assert.deepEqual(await cold.read('cold'),before)
 let guards=0
 await assert.rejects(cold.patch('cold',revision,[{op:'set',path:['messages',0,'text'],value:'prepared'}],{assertCurrent(){if(++guards===2)throw Error('cancelled before head')}}),/cancelled before head/)
 assert.equal(guards,2)
 assert.deepEqual(await cold.read('cold'),before)
})

test('Helper hydration is pinned to the view revision across concurrent edits and rollback',async t=>{
 const {root,persistence}=await fixture(t)
 const before=await persistence.write({id:'hydration',messages:[row(1),row(2)]})
 await persistence.patch(before.id,1,[{op:'set',path:['messages',0,'variables',0,'stat_data','gold'],value:99}])
 await persistence.patch(before.id,2,[{op:'splice',path:['messages'],index:1,deleteCount:1,items:[]}])
 const cold=createChatPersistence({store:createChatJournalStore({dataRoot:root})})
 const selected=await cold.readHelperContext(before.id,{from:0,to:1,revision:1})
 assert.equal(selected.chat._storageRevision,1)
 assert.deepEqual(selected.context.messages,projectTavernHelperContext(before).messages)
 assert.equal((await cold.readHelperContext(before.id)).context.messages.length,1)
 await assert.rejects(cold.readHelperContext(before.id,{revision:999}),{code:'DSH_TAVERN_REVISION_NOT_FOUND'})
})

test('scoped mailbox commit preserves story, world and historical revisions',async t=>{
 const {root,persistence,domain}=await fixture(t)
 const original=await persistence.write({id:'mailbox',cardSnapshot:{large:'card'.repeat(20000)},messages:[row(7)]})
 const cold=createChatPersistence({store:createChatJournalStore({dataRoot:root})})
 const saved=await cold.patch('mailbox',original._storageRevision,[{op:'set',path:['taskMailbox'],value:{version:1,tasks:{},latestByKind:{},optional:undefined}}],{returnProjection:['id','_storageRevision','taskMailbox']})
 assert.equal(saved.taskMailbox.version,1)
 assert.equal(saved.cardSnapshot,undefined)
 assert.deepEqual((await cold.read('mailbox')).messages,original.messages)
 assert.deepEqual((await cold.read('mailbox')).cardSnapshot,original.cardSnapshot)
 assert.deepEqual((await domain.readWorld('mailbox')).variables.stat_data,{gold:7})
 assert.deepEqual(await cold.readRevision('mailbox',original._storageRevision),original)
 assert.equal(await cold.patch('mailbox',original._storageRevision,[{op:'set',path:['taskMailbox'],value:{version:99}}],{returnProjection:['id']}),undefined)
})

test('不可变页摘要缓存：末楼/中间页编辑、回退分支、末页变中间页、旧版末楼修复、待结算项选择与隔离',async t=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'page-summary-cache-'))
 const io=[]
 const db=createNativeConversationStorage({dataRoot,format:3,onIO:e=>io.push(e)})
 const pageReads=()=>io.filter(e=>e.kind==='read'&&e.type==='page')
 t.after(async()=>{await db.closeAll();await rm(dataRoot,{recursive:true,force:true})})

 // 构造 3 页（130 楼：页 0 = 0..63，页 1 = 64..127，页 2 = 128..129）
 const makeFloor=(i,extra={})=>({
  id:`f-${i}`,role:'assistant',turn:i+1,greeting:i===0,text:`body-${i}`,incomplete:false,
  mvu:{pending:false,modified:['hp'],receipt:{seq:i,tag:`t-${i}`}},
  ...extra
 })
 const initialMessages=Array.from({length:130},(_,i)=>makeFloor(i,
  i===10?{mvu:{pending:true,pendingSubmission:{id:'sub-10'},delivery:{prepared:false},receipt:{seq:10,tag:'t-10'}}}:
  i===129?{mvu:{pending:true,pendingSubmission:{id:'sub-129'},delivery:{prepared:true},receipt:{seq:129,tag:'t-129'}}}:{}
 ))
 await db.create('c',{id:'c',mode:'story',_storageRevision:1,messages:initialMessages})

 // 1. 冷读：3 页各读一次
 io.length=0
 const s1=await db.readSessionState('c')
 assert.equal(pageReads().length,3,'冷读应读取全部 3 页')
 assert.equal(s1.messages.length,130)
 assert.deepEqual(s1.pendingMvuSettlement,{hasSubmission:true,prepared:true})

 // 2. #1929 引用隔离：篡改返回对象不影响缓存复用
 s1.messages[5].mvu.receipt.tag='mutated-5'
 s1.pendingMvuSettlement.prepared=false

 // 3. 只改末楼（页 2）并清除末楼 pending：只重读 1 页，且最新 pending 回落到页 0 的第 10 楼
 const p2=await db.patch('c',1,[
  {op:'set',path:['messages',129,'mvu','receipt','seq'],value:999},
  {op:'set',path:['messages',129,'mvu','pending'],value:false},
  {op:'set',path:['messages',129,'mvu','pendingSubmission'],value:undefined},
  {op:'set',path:['messages',129,'mvu','delivery'],value:undefined},
  {op:'set',path:['updatedAt'],value:2},
  {op:'set',path:['_storageRevision'],value:2}
 ],undefined,['id','_storageRevision'])
 assert.ok(p2)
 io.length=0
 const s2=await db.readSessionState('c')
 assert.equal(pageReads().length,1,'仅改末楼应只重读末页 1 次')
 assert.equal(s2.messages[129].mvu.receipt.seq,999)
 assert.equal(s2.messages[5].mvu.receipt.tag,'t-5','未改动页复用时仍应保持引用隔离')
 assert.deepEqual(s2.pendingMvuSettlement,{hasSubmission:true,prepared:false},'清除末楼待结算后应选中更早页的待结算项')

 // 4. 只改中间页（页 1 第 70 楼）：只重读页 1（1 次）
 const p3=await db.patch('c',2,[
  {op:'set',path:['messages',70,'mvu','receipt','seq'],value:7070},
  {op:'set',path:['updatedAt'],value:3},
  {op:'set',path:['_storageRevision'],value:3}
 ],undefined,['id','_storageRevision'])
 assert.ok(p3)
 io.length=0
 const s3=await db.readSessionState('c')
 assert.equal(pageReads().length,1,'仅改中间页应只重读该中间页 1 次')
 assert.equal(s3.messages[70].mvu.receipt.seq,7070)
 assert.equal(s3.messages[129].mvu.receipt.seq,999)

 // 5. readRecentSummaries(10) 直接复用已缓存末页，0 次 page 读取
 io.length=0
 const recent=await db.readRecentSummaries('c',10)
 assert.equal(pageReads().length,0,'readRecentSummaries 命中页摘要缓存时应为 0 次 page 读取')
 assert.equal(recent.from,120)
 assert.equal(recent.messages[9].mvu.receipt.seq,999)

 // 6. 回退（截断到页边界 64 楼）：只剩页 0，且页 0 直接命中缓存，0 次 page 读取
 const full3=await db.read('c')
 const rolled={...full3.chat,_storageRevision:4,updatedAt:4,messages:full3.chat.messages.slice(0,64)}
 await db.write('c',full3,rolled,[{op:'splice',path:['messages'],index:64,deleteCount:66,items:[]},{op:'set',path:['_storageRevision'],value:4},{op:'set',path:['updatedAt'],value:4}])
 io.length=0
 const s4=await db.readSessionState('c')
 assert.equal(pageReads().length,0,'回退到完整页边界时页 0 应命中缓存')
 assert.equal(s4.messages.length,64)
 assert.deepEqual(s4.pendingMvuSettlement,{hasSubmission:true,prepared:false})

 // 7. 回退到更早楼层（5 楼，第 10 楼 pending 被截掉）：pendingMvuSettlement 必须变为 null
 const full4=await db.read('c')
 const rolled5={...full4.chat,_storageRevision:5,updatedAt:5,messages:full4.chat.messages.slice(0,5)}
 await db.write('c',full4,rolled5,[{op:'splice',path:['messages'],index:5,deleteCount:59,items:[]},{op:'set',path:['_storageRevision'],value:5},{op:'set',path:['updatedAt'],value:5}])
 io.length=0
 const s5=await db.readSessionState('c')
 assert.equal(pageReads().length,1,'截断到页内位置后新页应重新读取 1 次')
 assert.equal(s5.messages.length,5)
 assert.equal(s5.pendingMvuSettlement,null,'回退越过待结算楼层后 pendingMvuSettlement 必须清空')

 // 8. 旧版末楼修复 + 末页变中间页 + 回退后中间页再变末页
 const pages=createConversationPageStore({root:join(dataRoot,'chats'),format:3})
 const legacyRows=Array.from({length:64},(_,i)=>makeFloor(i,
  i===63?{incomplete:true,messageUid:'uid-63',nativeAnchor:{turn:64}}:{}
 ))
 await db.create('legacy-tail',{id:'legacy-tail',mode:'story',_storageRevision:1,messages:legacyRows})
 // 将第 63 楼（页 0 末楼）的 inline session.message 删掉 incomplete，模拟旧版页摘要
 const oldHead=await pages.readHead('legacy-tail')
 const page0=(await pages.readHistoryPage('legacy-tail',{cursor:{snapshotId:oldHead.snapshotCursor.snapshotId,before:64},limit:64})).messages
 const stripped={...page0[63].message,session:{...page0[63].message.session,message:{role:'assistant',turn:64,greeting:false}}}
 await pages.commit('legacy-tail',{expectedRevision:oldHead.revision,edits:[{position:63,message:stripped}]})

 // 8a. 此时 63 楼是末楼：应补读 incomplete/messageUid/nativeAnchor
 const lt1=await db.readSessionState('legacy-tail')
 assert.equal(lt1.messages[63].incomplete,true)
 assert.equal(lt1.messages[63].messageUid,'uid-63')
 assert.deepEqual(lt1.messages[63].nativeAnchor,{turn:64})

 // 8b. 追加第 64 楼，页 0（同一不可变 ref）从末页变为中间页：63 楼不再走末楼修复，不泄漏 tail 补读字段
 const pAppend=await db.patch('legacy-tail',1,[
  {op:'splice',path:['messages'],index:64,deleteCount:0,items:[makeFloor(64)]},
  {op:'set',path:['updatedAt'],value:2},
  {op:'set',path:['_storageRevision'],value:2}
 ],undefined,['id','_storageRevision'])
 assert.ok(pAppend)
 io.length=0
 const lt2=await db.readSessionState('legacy-tail')
 assert.equal(pageReads().length,1,'追加到页 1 时页 0 应复用缓存，仅读页 1')
 assert.equal(lt2.messages.length,65)
 assert.equal(lt2.messages[63].incomplete,false,'末页变为中间页后不得残留旧末楼补读状态')
 assert.equal(lt2.messages[63].messageUid,undefined)

 // 8c. 回退回 64 楼，页 0 再次成为末页：63 楼仍能正确触发旧版末楼修复
 const fullLt=await db.read('legacy-tail')
 const back64={...fullLt.chat,_storageRevision:3,updatedAt:3,messages:fullLt.chat.messages.slice(0,64)}
 await db.write('legacy-tail',fullLt,back64,[{op:'splice',path:['messages'],index:64,deleteCount:1,items:[]},{op:'set',path:['_storageRevision'],value:3},{op:'set',path:['updatedAt'],value:3}])
 // 再将页 0 第 63 楼回退到 stripped 状态的 head（模拟截断保留原页 0 ref）
 const headAfter=await pages.readHead('legacy-tail')
 await pages.commit('legacy-tail',{expectedRevision:headAfter.revision,edits:[{position:63,message:stripped}]})
 const lt3=await db.readSessionState('legacy-tail')
 assert.equal(lt3.messages[63].incomplete,true,'回退后中间页重新成为末页时应再次补读旧版末楼标记')
 assert.equal(lt3.messages[63].messageUid,'uid-63')
 assert.deepEqual(lt3.messages[63].nativeAnchor,{turn:64})
})

test('不可变页摘要缓存遵守条目数与字节数上限淘汰',async t=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'page-summary-bound-'))
 const io=[]
 // 最多缓存 2 页，确保 3 页存档无法全部常驻
 const db=createNativeConversationStorage({dataRoot,format:3,pageSummaryCacheCount:2,onIO:e=>io.push(e)})
 const pageReads=()=>io.filter(e=>e.kind==='read'&&e.type==='page')
 t.after(async()=>{await db.closeAll();await rm(dataRoot,{recursive:true,force:true})})

 const messages=Array.from({length:130},(_,i)=>({
  id:`b-${i}`,role:'assistant',turn:i+1,greeting:i===0,text:`t-${i}`,incomplete:false,
  mvu:{pending:false,receipt:{seq:i,pad:'p'.repeat(1200)}}
 }))
 await db.create('bound',{id:'bound',mode:'story',_storageRevision:1,messages})
 await db.readSessionState('bound')
 // 改末楼使整档 summaryCache 失效；由于页缓存上限为 2，第 1 次扫描（倒序 2->1->0）后仅留页 1 与页 0，页 2 被淘汰且改版，至少会有未命中重读
 await db.patch('bound',1,[
  {op:'set',path:['messages',129,'mvu','receipt','seq'],value:555},
  {op:'set',path:['updatedAt'],value:2},
  {op:'set',path:['_storageRevision'],value:2}
 ],undefined,['id','_storageRevision'])
 io.length=0
 const reread=await db.readSessionState('bound')
 assert.equal(reread.messages[129].mvu.receipt.seq,555)
 // 由于总页数 3 > 上限 2，页 0/1 命中后页 2 写入会淘汰最老页，确保不会无限增长
 const readsAfter1=pageReads().length
 assert.ok(readsAfter1>=1&&readsAfter1<=3)

 // 再验证字节上限极小时（1024 字节）不会缓存任何大页，每次改版重扫都会读取全部 3 页
 const ioTiny=[]
 const dbTiny=createNativeConversationStorage({dataRoot,format:3,pageSummaryCacheBytes:1024,onIO:e=>ioTiny.push(e)})
 t.after(async()=>{await dbTiny.closeAll()})
 await dbTiny.readSessionState('bound')
 await dbTiny.patch('bound',2,[
  {op:'set',path:['messages',129,'mvu','receipt','seq'],value:556},
  {op:'set',path:['updatedAt'],value:3},
  {op:'set',path:['_storageRevision'],value:3}
 ],undefined,['id','_storageRevision'])
 ioTiny.length=0
 await dbTiny.readSessionState('bound')
 assert.equal(ioTiny.filter(e=>e.kind==='read'&&e.type==='page').length,3,'超过字节上限的页不得驻留页摘要缓存')
})

test('readSessionState 在剧情模式按需跳过 nativeCommits，并保留卡片模式与旧档迁移分支',async t=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'session-native-commits-'))
 t.after(async()=>{await rm(dataRoot,{recursive:true,force:true})})
 const largeCommits={'1':{turn:1,blob:'x'.repeat(512*1024)}}

 {
  const setup=createNativeConversationStorage({dataRoot,format:3})
  await setup.create('story-chat',{id:'story-chat',mode:'story',_storageRevision:1,nativeCommits:largeCommits,messages:[{role:'assistant',turn:1,greeting:true,text:'hi'}]})
  await setup.create('card-chat',{id:'card-chat',mode:'card',_storageRevision:1,nativeCommits:{'2':{turn:2,userText:'hello'}},messages:[{role:'assistant',turn:1,greeting:true,text:'hi'}]})
  await setup.create('legacy-chat',{id:'legacy-chat',mode:'story',_storageRevision:1,nativeCommits:{'1':{turn:1,userText:'legacy'}},timeline:{schemaVersion:1,branchId:'b',revision:1,checkpoints:[],participants:{},operations:{op1:{kind:'body',status:'foreground-completed'}}},messages:[{role:'assistant',turn:1,text:'body'}]})
  await setup.closeAll()
 }

 // 1. 剧情模式冷读：不读取 512 KiB nativeCommits
 const ioStory=[]
 const dbStory=createNativeConversationStorage({dataRoot,format:3,onIO:e=>ioStory.push(e)})
 t.after(async()=>{await dbStory.closeAll()})
 const storyState=await dbStory.readSessionState('story-chat')
 const storyNonPageBytes=ioStory.filter(e=>e.kind==='read'&&e.type!=='page').reduce((sum,e)=>sum+(e.bytes||0),0)
 assert.equal(storyState.nativeCommits,undefined)
 assert.ok(storyNonPageBytes<64*1024,`剧情模式不应读取大 nativeCommits，实际非 page 字节=${storyNonPageBytes}`)

 // 2. 卡片模式冷读：同快照内按需读取 nativeCommits
 const dbCard=createNativeConversationStorage({dataRoot,format:3})
 t.after(async()=>{await dbCard.closeAll()})
 const cardState=await dbCard.readSessionState('card-chat')
 assert.deepEqual(cardState.nativeCommits,{'2':{turn:2,userText:'hello'}})

 // 3. 旧版 foreground-completed 迁移分支：仍返回完整历史并保留 nativeCommits
 const dbLegacy=createNativeConversationStorage({dataRoot,format:3})
 t.after(async()=>{await dbLegacy.closeAll()})
 const legacyState=await dbLegacy.readSessionState('legacy-chat')
 assert.equal(legacyState._sessionStateHistoryComplete,true)
 assert.deepEqual(legacyState.nativeCommits,{'1':{turn:1,userText:'legacy'}})
 assert.equal(legacyState.messages[0].text,'body')
})
