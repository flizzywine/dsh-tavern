import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'

import { UpstreamTemplateRuntime } from './fixtures/upstream-template-runtime.mjs'
import test from 'node:test'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import assert from 'node:assert/strict'
import { Session } from './fixtures/dsh-session-host.mjs'
import { createChatHistoryImportService } from '../tavern-plugin/lib/domain/chat-history-import-service.js'
import { sanitizeSillyTavernChatForDsh } from '../tavern-plugin/lib/domain/sillytavern-migration-helper.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const timeline = createStoryTimeline()
const text = [ {chat_metadata:{}}, {is_user:false,mes:'opening',variables:[{stat_data:{hp:10},schema:{}}]},
 {is_user:true,mes:'walk'}, {is_user:false,mes:'walked',variables:[{stat_data:{hp:8},schema:{}}]},
 {is_user:true,mes:'rest'}, {is_user:false,mes:'rested',variables:[{stat_data:{hp:9},schema:{}}]} ].map(JSON.stringify).join('\n')
function fixture() {
 const journals=new Map(), records=new Map(), history=new Map(), links=new Map()
 const session=Session.create('session'), phase={kind:'idle',lastTurn:0}
 let publishes=0, failFlush=false
 const clone=x=>x===undefined?undefined:structuredClone(x)
 const chats={resolve:async id=>clone(links.get(id)),read:async id=>clone(records.get(id)),readRevision:async(id,revision)=>clone(history.get(revision)),
  write:async chat=>{ const saved={...clone(chat),_storageRevision:(records.get(chat.id)?._storageRevision||0)+1};records.set(chat.id,saved);history.set(saved._storageRevision,clone(saved));return clone(saved)},
  publish:async chat=>{publishes++;await chats.write(chat);links.set(chat.sessionId,clone(chat))}}
 const options={planner:createContextPlanner({prompt:()=> 'Fixture writing rules'}),cards:{read:async()=>({name:'card'})},worldBooks:{bound:async()=>({view:{entries:[{comment:'[initvar]',content:'hp: 10'}]}})},
 store:{readJson:async p=>clone(journals.get(p)),writeJson:async(p,v)=>journals.set(p,clone(v))},chats,
 initialization:{prepareImport:async()=>timeline.apply({chat:{id:'chat',sessionId:'session',messages:[],mvu:{enabled:true},scriptState:null,cardContextSnapshot:'rules'},intent:{kind:'ensure'}}).chat},
 native:{wait:async()=>({session,agent:{phase}}),ensurePrefix:async()=>{},flush:async()=>{if(failFlush){failFlush=false;throw Error('offline')}}}}
 return {options,session,phase,history,chats,records,get publishes(){return publishes},fail:()=>{failFlush=true}}
}
const input={cardPath:'card.json',text,operationId:'operation-123',sessionId:'session'}

test('直导与助手导入落盘后均保留编辑正文、人物卡初值和上轮有效状态', async () => {
  const rows = [
    { chat_metadata: {} },
    { is_user: false, mes: '开场' },
    { is_user: true, mes: '出发' },
    { is_user: false, mes: '受伤', variables: [{ stat_data: { hp: 5 } }] },
    { is_user: true, mes: '查看药水' },
    { is_user: false, mes: '编辑后拒绝喝药', swipe_id: 1, swipes: ['喝药', '拒绝'], variables: [{ stat_data: { hp: 9 } }, null] }
  ]
  for (const text of [rows.map(JSON.stringify).join('\n'), sanitizeSillyTavernChatForDsh(rows).jsonl]) {
    const h = fixture()
    const request = { ...input, text }
    const service = createChatHistoryImportService(h.options)
    const preview = await service.preview(request)
    assert.match(preview.warnings.join(''), /当前候选.*沿用此前状态/)
    assert.match(preview.warnings.join(''), /使用人物卡初值/)
    await service.import(request)
    const saved = await h.chats.resolve('session')
    assert.deepEqual(saved.messages.map(m => m.variables[0].stat_data.hp), [10, 10, 5, 5, 5])
    assert.equal(saved.messages.at(-1).text, '编辑后拒绝喝药')
    assert.equal(saved.messages.at(-1).importSource.stateSourceLine, 4)
    assert.equal(saved.importHistory.digest, preview.digest)
  }
})

function openPersistedImport(h, dataRoot) {
  const db = createChatPersistence({ store: createChatJournalStore({ dataRoot, newConversations: true, keepOpenMs: 0 }) })
  h.options.store = createProfileDataStore({ dataRoot })
  Object.assign(h.chats, { read: db.read, readRevision: db.readRevision, write: db.write })
  return createChatHistoryImportService(h.options)
}

test('按条数或字节裁剪后，预览和落盘都标明从已裁剪历史继承的状态，直到出现新快照', async t => {
  const rows = [
    { chat_metadata: {} },
    { is_user: false, mes: '开场', variables: [{ stat_data: { hp: 10 } }] },
    { is_user: true, mes: '出发' },
    { is_user: false, mes: '早期'.repeat(800), variables: [{ stat_data: { hp: 5 } }] },
    { is_user: true, mes: '查看药水' },
    { is_user: false, mes: '拒绝喝药' },
    { is_user: true, mes: '休息', variables: [{ stat_data: { hp: 7 } }] }
  ]
  for (const options of [{ maxMessages: 4 }, { maxBytes: 1200 }]) {
    const dataRoot = await mkdtemp(join(tmpdir(), 'chat-import-trim-'))
    t.after(() => rm(dataRoot, { recursive: true, force: true }))
    const h = fixture()
    const service = openPersistedImport(h, dataRoot)
    const request = { ...input, text: sanitizeSillyTavernChatForDsh(rows, options).jsonl }
    const preview = await service.preview(request)
    assert.match(preview.warnings.join(''), /继承自已裁剪的历史/)
    await service.import(request)
    const saved = await h.chats.read('chat')
    assert.deepEqual(saved.messages.map(m => [m.variables[0].stat_data.hp, m.importSource.stateSourceLine,
      m.importSource.stateInherited, m.importSource.stateFromTruncatedHistory === true]), [
      [10, 2, false, false], [5, null, true, true], [5, null, true, true], [7, 5, false, false]
    ])
    assert.equal(saved.importHistory.digest, preview.digest)
  }
})

test('开场无初值时从裁剪历史回填，不把缺失的来源显示为行号', async () => {
  const h = fixture()
  h.options.worldBooks.bound = async () => null
  const service = createChatHistoryImportService(h.options)
  const { jsonl } = sanitizeSillyTavernChatForDsh([
    { chat_metadata: {} }, { mes: '开场' }, { is_user: true, mes: '出发', variables: [{ stat_data: { hp: 5 } }] },
    { is_user: true, mes: '继续' }, { mes: '到达' }
  ], { maxMessages: 3 })
  const request = { ...input, text: jsonl }
  const preview = await service.preview(request)
  assert.match(preview.warnings.join(''), /已裁剪历史中的 MVU 快照回填/)
  await service.import(request)
  const saved = await h.chats.resolve('session')
  assert.equal(saved.messages[0].importSource.stateFromTruncatedHistory, true)
  assert.equal(saved.messages[0].importSource.stateSourceLine, null)
})

test('检查点写入中断后从已落盘的前缀续跑，保留各轮回退位置且只发布一次', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'chat-import-retry-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const h = fixture()
  const request = { ...input, text: text + '\n' + [{ is_user: true, mes: 'read' }, { is_user: false, mes: 'done' }].map(JSON.stringify).join('\n') }
  const open = () => openPersistedImport(h, dataRoot)
  const first = open()
  const write = h.chats.write
  let writes = 0
  h.chats.write = async (...args) => {
    if (++writes === 3) throw new Error('interrupted')
    return write(...args)
  }
  await assert.rejects(first.import(request), /interrupted/)
  assert.equal(h.publishes, 0)
  const changed = open()
  const read = h.chats.read
  h.chats.read = async id => {
    const head = await read(id)
    head.messages[0].text = 'unrelated change'
    return head
  }
  await assert.rejects(changed.import(request), /拒绝覆盖/)
  assert.equal(h.publishes, 0)
  await open().import(request)
  await open().import(request)
  assert.equal(h.publishes, 1)
  const chat = await h.chats.read('chat')
  assert.deepEqual(chat.timeline.checkpoints.map(cp => cp.beforeRevision), [1, 2, 3])
  for (const cp of chat.timeline.checkpoints) {
    const before = await h.chats.readRevision(chat.id, cp.beforeRevision)
    assert.equal(before.messages.length, 2 * cp.beforeRevision - 1)
    assert.equal(cp.importBefore, undefined)
    assert.equal(cp.importMessageCount, undefined)
  }
})

for (const textOnly of [false,true]) test(`历史导入与旧预筛调用均不启动 Agent（textOnly=${textOnly}）`, async()=>{
 const h=fixture(), runtime=await UpstreamTemplateRuntime.create()
 let calls=0
 const worldBook={view:{entries:[{comment:'[initvar]',content:'hp: 10',enabled:false},
  ...['walk','rest'].flatMap(word=>Array.from({length:6},(_,i)=>({ref:word+i,enabled:true,primaryKeys:[word],content:`${word} rule ${i} `+'x'.repeat(4400)})))]}}
 const project=createForegroundWorldbook({bound:async()=>worldBook,runtime:async()=>runtime,globalVariables:async()=>({}),
  filterCandidates:async()=>{calls++;throw Error('model transport reached')}})
 h.options.worldBooks.bound=async()=>worldBook;h.options.projectForegroundWorldbook=args=>project({...args,chat:{...args.chat,backgroundTasks:{worldbookScreening:true}}})
 await createChatHistoryImportService(h.options).import({...input,textOnly})
 assert.equal(calls,0)
 const frames=foregroundContexts(h.session)
 assert.equal(frames.length, 2)
 assert.doesNotMatch(frames[0],/walk rule/);assert.doesNotMatch(frames[1],/rest rule/)
 for (const frame of frames) {
  assert.match(frame, /<lorebook_title_hints>\n可能用到的世界书条目：[^\n]+\n<\/lorebook_title_hints>/)
  assert.doesNotMatch(frame, /<lorebook_activated>/)
 }
 await project({chat:{id:'live',sessionId:'session',messages:[]},card:{},userText:'walk',worldBook})
 assert.equal(calls,0,'发送正文不等待模型筛选')
 await project({chat:{id:'live',sessionId:'session',backgroundTasks:{worldbookScreening:true},messages:[{role:'assistant',turn:1,text:'walk'}]},card:{},userText:'',worldBook,purpose:'prefilter'})
 assert.equal(calls,0,'旧预筛调用不再启动模型')
})

function foregroundContexts(session) {
 const rounds = new Map()
 for (const message of session.deriveMessages()) {
  if (!['foreground-frame', 'worldbook-snapshot'].includes(message.source?.form)) continue
  const turn = message.source.trace.turn
  rounds.set(turn, [rounds.get(turn), ...message.content.map(block => block.text)].filter(Boolean).join('\n\n'))
 }
 return [...rounds.values()]
}

test('导入失败时同样撤销草稿引用，不泄漏到后续请求',async()=>{
 const h=fixture(), drafts=new Map()
 h.options.drafts={hold:(id,chat)=>drafts.set(id,chat),clear:id=>drafts.delete(id)}
 h.options.projectForegroundWorldbook=async()=>({context:'',error:'worldbook unavailable'})
 await assert.rejects(createChatHistoryImportService(h.options).import(input),/worldbook unavailable/)
 assert.equal(drafts.size,0)
})

test('rescue carries the selected last valid MVU snapshot, reenables settlement and labels stale state',async()=>{
 const h=fixture()
 const snapshot={stat_data:{hp:7,inventory:['key']},schema:{type:'object'},initialized_lorebooks:{book:true}}
 const source={id:'broken-mvu',sessionId:'missing',cardPath:'card.json',mode:'story',mvu:{enabled:true},messages:[
  {role:'assistant',turn:1,text:'Opening'},
  {role:'assistant',turn:2,text:'State saved',swipeId:1,variables:[{stat_data:{hp:999},schema:{}},snapshot]},
  {role:'user',text:'Continue'}, {role:'assistant',turn:3,text:'Later text without state'}, {role:'user',text:'Pending'}]}
 h.records.set(source.id,structuredClone(source))
 const service=createChatHistoryImportService(h.options)
 await service.rescue({sourceChatId:source.id,operationId:'mvu-rescue-123',sessionId:'session'})
 const chat=await h.chats.resolve('session')
 assert.equal(chat.mvu.enabled,true);assert.equal(chat.mvu.owner,'official')
 assert.equal(chat.mvu.openingInitialization.status,'complete')
  assert.equal(chat.backgroundTasks.variables,true)
  assert.equal(chat.messages[0].variables,undefined,'救援只携带末次有效状态，不把它倒填进开场')
  assert.deepEqual(chat.messages.findLast(m=>m.role==='assistant').variables[0],snapshot)
 assert.equal(chat.importHistory.rescue.mvuSnapshot.sourceTurn,2)
 assert.equal(chat.importHistory.rescue.mvuSnapshot.laterAssistantMessages,1)
 assert.match(chat.importHistory.warnings.join(''),/数值可能滞后/)
 assert.equal(chat.timeline.checkpoints.length,0)
 assert.deepEqual(h.records.get(source.id),source)
})

const partialMvuText = [
  { chat_metadata: {}, character_name: 'card', user_name: 'Hero' },
  { is_user: false, mes: '开场缺少变量' },
  { is_user: true, mes: '推进一轮' },
  { is_user: false, mes: '带变量的回复', variables: [{ stat_data: { hp: 8 }, schema: {} }] },
].map(JSON.stringify).join('\n')

for (const textOnly of [false, true]) test(`可读取初值时不倒填后续快照，回退保留开场状态（textOnly=${textOnly}）`, async () => {
  const h = fixture()
  const request = { ...input, text: partialMvuText, textOnly }
  const service = createChatHistoryImportService(h.options)
  const preview = await service.preview(request)
  assert.doesNotMatch(preview.warnings.join(''), /回填/)
  await service.import(request)
  const chat = await h.chats.resolve('session')
  assert.deepEqual(chat.messages.map(m => m.variables[0].stat_data.hp), [10, 10, textOnly ? 10 : 8])
  assert.deepEqual(chat.messages.map(m => m.importSource.stateSourceLine), [null, null, textOnly ? null : 4])
  assert.equal(chat.importHistory.digest, preview.digest)
  const before = await h.chats.readRevision(chat.id, chat.timeline.checkpoints[0].beforeRevision)
  assert.equal(before.messages[0].variables[0].stat_data.hp, 10)
})

test('动态 <initvar> 人物卡在首楼缺 MVU 但后续楼层含有效快照时自动回填首楼并成功导入', async () => {
  const h = fixture()
  h.options.cards = { read: async () => ({ name: 'card', first_mes: '<initvar><% if (true) { %>hp: 10<% } %></initvar>' }) }
  h.options.worldBooks = { bound: async () => ({ view: { entries: [] } }) }
  const service = createChatHistoryImportService(h.options)
  const preview = await service.preview({ ...input, text: partialMvuText })
  assert.match(preview.warnings.join(''), /回填/)
  assert.doesNotMatch(preview.warnings.join(''), /使用人物卡初值/)
  await service.import({ cardPath: 'card.json', text: partialMvuText, operationId: 'op-dynamic-initvar-1', sessionId: 'session' })
  const imported = await h.chats.resolve('session')
  assert.match(imported.importHistory.warnings.join(''), /回填/)
  assert.deepEqual(imported.messages.map(m => m.importSource.stateSourceLine), [4, 4, 4])
  assert.deepEqual(imported.messages.map(m => m.importSource.stateInherited), [true, true, false])
  assert.equal(imported.messages[0].variables[0].stat_data.hp, 8)
  assert.equal(imported.messages[2].variables[0].stat_data.hp, 8)
})

test('仅正文不采用后续快照，缺少必要的初始值时拒绝导入并释放草稿', async () => {
  const h = fixture(), drafts = new Map()
  h.options.worldBooks.bound = async () => null
  h.options.drafts = { hold: (id, chat) => drafts.set(id, chat), clear: id => drafts.delete(id) }
  const service = createChatHistoryImportService(h.options)
  const request = { ...input, text: partialMvuText, textOnly: true }
  assert.doesNotMatch((await service.preview(request)).warnings.join(''), /回填/)
  await assert.rejects(service.import(request), /初始变量/)
  assert.equal(drafts.size, 0)
  assert.equal(h.publishes, 0)
})

test('旧日志按既有候选规则校验原计划并续写；新日志只接受修正后的有效候选', async () => {
  const request = (selected, raw) => ({ ...input, text: [
    { chat_metadata: {} }, { is_user: false, mes: 'opening', swipe_id: 5, swipes: ['a', 'opening'],
      variables: { 1: { stat_data: { hp: selected } }, 5: { stat_data: { hp: raw } } } },
    { is_user: true, mes: 'walk' }, { is_user: false, mes: 'walked' },
    { is_user: true, mes: 'rest' }, { is_user: false, mes: 'rested' }
  ].map(JSON.stringify).join('\n') })
  const h = fixture(), path = 'chat-imports/' + input.operationId + '.json'
  const write = h.chats.write
  let writes = 0
  h.chats.write = async chat => {
    if (++writes === 2) throw Error('interrupted')
    return write(chat)
  }
  // Generate the exact normalized plan the old reader produced for request(8, 9).
  await assert.rejects(createChatHistoryImportService(h.options).import(request(9, 9)), /interrupted/)
  const journal = await h.options.store.readJson(path)
  await h.options.store.writeJson(path, { ...journal, version: 1 })
  const resume = createChatHistoryImportService(h.options)
  await assert.rejects(resume.import(request(8, 7)), /不能更换/)
  await resume.import(request(8, 9))
  await resume.import(request(8, 9))
  assert.equal(h.publishes, 1)
  assert.equal((await h.chats.resolve('session')).messages[0].variables[0].stat_data.hp, 9)

  const fresh = fixture(), service = createChatHistoryImportService(fresh.options)
  await service.import(request(8, 9))
  assert.equal((await fresh.chats.resolve('session')).messages[0].variables[0].stat_data.hp, 8)
  await assert.rejects(service.import(request(7, 8)), /不能更换/)
})
