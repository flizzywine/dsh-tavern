import {STORY_ROW_FIELDS} from './chat-field-transaction.js'
import {createHash} from 'node:crypto'
import {ScenePrefixHash} from './scene-prefix-hash.js'
import {HELPER_MESSAGE_FIELDS,boundedTavernSwipeId,hasTavernMvuBaseline,isExcludedVariableRow,latestTavernMessageVariableSnapshot,projectTavernHelperContext,projectTavernHelperMessage,tavernMessageVariableSnapshot} from './tavern-helper-context.js'
import {projectSessionMessage,projectChatSessionState,projectSceneImageState,projectDisplayRuntimeState,sessionStateHeaderFields,displayRuntimeHeaderFields,sceneImageHeaderFields} from './chat-session-state.js'
import {createScopedMessages} from './scoped-messages.js'
import {createBufferedJsonRecords} from './buffered-json-records.js'
import path from 'node:path'
import {createConversationPageStore,recordBlock} from './conversation-page-store.js'
import {createConversationState} from './conversation-state.js'
import {createIncrementalJsonState,createDecodedJsonCache,historyReadScope} from './incremental-json-state.js'
import {diffJson,applyJsonChangesShared} from './json-mutation.js'
import {validMessageUid,legacyMessageUid,ensureMessageUid} from './message-uid.js'
import {isMobileRuntime, mobileScaled} from './mobile-runtime.js'
import {registerWeakMemoryTrimmer} from './memory-budget.js'
import {copyJsonTree,normalizeJsonCopy} from './copy-json-tree.js'
import {freezeJson} from './freeze-json.js'

const pointer=parts=>parts.length?'/'+parts.map(part=>String(part).replace(/~/g,'~0').replace(/\//g,'~1')).join('/'):''
const failure=(code,message)=>Object.assign(new Error(message),{code})
const header=({messages,...value})=>value
// Same JSON contract as the state tree. A value the JSON round-trip cannot
// reproduce (undefined member, NaN, Date, class instance) is normalized to what
// the store would read back instead of aborting the whole chat transaction.
const jsonValue=value=>value===undefined?undefined:normalizeJsonCopy(value)
const CHANGE_WINDOW=64
const MVU_BASELINE_FIELDS=['role','tavernRole','swipeId','stub','placeholder','regenerationDiscarded','tavernHidden','is_hidden','hidden']
const WORLD_SOURCE_FIELDS=new Set(['variables',...MVU_BASELINE_FIELDS])
const SESSION_STATE_BASE_HEADER_FIELDS=Object.freeze(sessionStateHeaderFields.filter(field=>field!=='nativeCommits'))

// The page store bounds physical I/O across these independent decoders. Keep
// logical workers bounded too, and install results in the original order.
// Message lists go newest first: maintenance lays a head's blocks out in that order
// and older floors mostly reuse subtrees the newer ones already decoded.
export async function mapRead(values,read,newestFirst=false){
 const result=new Array(values.length)
 let next=0,completed=0,lastYield=performance.now()
 await Promise.all(Array.from({length:Math.min(8,values.length)},async()=>{
  while(next<values.length){
   const index=newestFirst?values.length-1-next++:next++
   result[index]=await read(values[index])
   completed++
   // Cached decodes resolve as microtasks too. Without a macrotask boundary a large
   // full Chat can starve every unrelated RPC even though each individual read awaits.
   if(completed%16===0&&completed<values.length&&performance.now()-lastYield>=8){
    await new Promise(resolve=>setImmediate(resolve))
    lastYield=performance.now()
   }
  }
 }))
 return result
}

/** Native pages/current-state storage behind the existing runtime Chat API.
 * Chat is a detached projection, never an authoritative monolithic disk blob.
 * Existing MVU receipts, sessions and undo metadata remain owned by the runtime;
 * this bridge publishes their changed rows and current world in ONE head CAS.
 * Full read/update remain explicit compatibility materializations. Migration
 * creates a verified head and retains pre-cutover revisions in legacy storage.
 */
export function createNativeConversationStorage({dataRoot,onIO,format,keepOpenMs,decodedCacheBytes,pageSummaryCacheBytes,pageSummaryCacheCount}){
 const mobile=isMobileRuntime()
 const summaryEntryMax=2*1024*1024,summaryCountMax=mobileScaled(4,2),summaryBytesMax=mobileScaled(3,1.5)*1024*1024
 const pageSummaryCountMax=Number.isSafeInteger(pageSummaryCacheCount)&&pageSummaryCacheCount>0?pageSummaryCacheCount:mobileScaled(256,96)
 const pageSummaryBytesMax=Number.isSafeInteger(pageSummaryCacheBytes)&&pageSummaryCacheBytes>0?pageSummaryCacheBytes:mobileScaled(32,12)*1024*1024
 const pageSummaryEntryMax=Math.min(pageSummaryBytesMax,mobileScaled(4,2)*1024*1024)
 const pages=createConversationPageStore({root:path.join(dataRoot,'chats'),onIO,...(format!==undefined?{format}:{}),...(keepOpenMs!==undefined?{keepOpenMs}:{})})
 const domain=createConversationState({store:pages})
 const cacheState={summaryCache:new Map(),summaryBytes:0,pageSummaryCache:new Map(),pageSummaryBytes:0,validatedHeads:new Set()}
 const {summaryCache,pageSummaryCache,validatedHeads}=cacheState
 const summaryLoads=new Map(),pageSummaryLoads=new Map()
 registerWeakMemoryTrimmer(cacheState,target=>{target.summaryCache.clear();target.summaryBytes=0;target.pageSummaryCache.clear();target.pageSummaryBytes=0;target.validatedHeads.clear()})
 function rememberValidHead(headId){
  if(validatedHeads.has(headId))return
  if(validatedHeads.size>=4096)validatedHeads.delete(validatedHeads.values().next().value)
  validatedHeads.add(headId)
 }
 function estimateSummaryBytes(row){
  let total=64
  if(row&&typeof row==='object'){
   for(const key in row){
    if(!Object.hasOwn(row,key))continue
    const val=row[key]
    total+=key.length*2+12+(typeof val==='string'?val.length*2:val&&typeof val==='object'?128:16)
   }
  }
  return total
 }
 function estimateJsonBytes(value,depth=0){
  if(value===null||value===undefined)return 8
  if(typeof value==='string')return 32+value.length
  if(typeof value!=='object')return 16
  if(depth>=8)return 64
  if(Array.isArray(value)){
   let total=48
   for(let i=0;i<value.length;i++)total+=8+estimateJsonBytes(value[i],depth+1)
   return total
  }
  let total=64
  for(const key in value){
   if(!Object.hasOwn(value,key))continue
   total+=key.length*2+12+estimateJsonBytes(value[key],depth+1)
  }
  return total
 }
 async function completeTailRow(row,runtimeRef,t){
  // Older page summaries lack the incomplete flag. Only the tail assistant
  // can be a cleanup target, so read just its missing metadata from the row.
  const cleanup=await t.getFields(runtimeRef,['/incomplete','/messageUid','/nativeAnchor/turn'])
  return projectSessionMessage({...row,...cleanup})
 }
 async function loadPageSummary(id,pageInfo,t){
  const pageKey=JSON.stringify([id,pageInfo.ref,pageInfo.count])
  const cached=pageSummaryCache.get(pageKey)
  if(cached){pageSummaryCache.delete(pageKey);pageSummaryCache.set(pageKey,cached);return cached}
  if(pageSummaryLoads.has(pageKey))return pageSummaryLoads.get(pageKey)
  const loading=(async()=>{
   const rows=await pages.readHistoryPageByRef(id,pageInfo.ref,{shared:true})
   if(rows.length<pageInfo.count)throw Error('History page missing message')
   const messages=new Array(pageInfo.count)
   let pending=null,bytes=128+pageInfo.count*8,summaryBytes=0,tailRuntimeRef=null,tailNeedsCompletion=false
   for(let idx=pageInfo.count-1;idx>=0;idx--){
    const message=rows[idx]
    if(!message||typeof message!=='object'||Array.isArray(message))throw Error('History page missing message')
    const summary=message.session || sessionSummary(await t.get(message.runtimeRef))
    if(idx===pageInfo.count-1){
     tailRuntimeRef=message.runtimeRef
     tailNeedsCompletion=Boolean(summary.message?.role==='assistant'&&summary.message.greeting!==true&&!Object.hasOwn(summary.message,'incomplete'))
    }
    const projected=projectSessionMessage(summary.message)
    messages[idx]=projected
    bytes+=48+estimateJsonBytes(projected)
    summaryBytes+=48+estimateSummaryBytes(projected)
    if(pending===null&&summary.pending)pending=copyJsonTree(summary.pending)
   }
   const entry={messages,pending,tailRuntimeRef,tailNeedsCompletion,bytes,summaryBytes}
   if(bytes<=pageSummaryEntryMax){
    while(pageSummaryCache.size && (pageSummaryCache.size>=pageSummaryCountMax || cacheState.pageSummaryBytes+bytes>pageSummaryBytesMax)){
     const oldest=pageSummaryCache.keys().next().value
     cacheState.pageSummaryBytes-=pageSummaryCache.get(oldest).bytes
     pageSummaryCache.delete(oldest)
    }
    pageSummaryCache.set(pageKey,entry);cacheState.pageSummaryBytes+=bytes
   }
   return entry
  })()
  pageSummaryLoads.set(pageKey,loading)
  try{return await loading}finally{pageSummaryLoads.delete(pageKey)}
 }
 async function sessionSummaries(id,view){
  const historyKey=view.historyRoot!==undefined?`${view.historyRoot ?? 'empty'}:${view.messageCount}`:view.snapshotCursor.snapshotId
  const key=JSON.stringify([id,historyKey])
  const cached=summaryCache.get(key)
  if(cached){summaryCache.delete(key);summaryCache.set(key,cached);return cached}
  if(summaryLoads.has(key))return summaryLoads.get(key)
  const started=performance.now()
  const loading=(async()=>{
   const messages=new Array(view.messageCount),t=tree(id)
   const pageList=await pages.readHistoryPageRefs(id,{snapshotId:view.snapshotCursor.snapshotId})
   let pending=null,bytes=messages.length*8,lastEntry=null
   for(let p=pageList.pages.length-1;p>=0;p--){
    const pageInfo=pageList.pages[p]
    const entry=await loadPageSummary(id,pageInfo,t)
    if(p===pageList.pages.length-1)lastEntry=entry
    for(let idx=0;idx<pageInfo.count;idx++)messages[pageInfo.start+idx]=entry.messages[idx]
    bytes+=entry.summaryBytes
    if(pending===null&&entry.pending)pending=copyJsonTree(entry.pending)
   }
   if(lastEntry?.tailNeedsCompletion&&view.messageCount>0){
    messages[view.messageCount-1]=await completeTailRow(messages[view.messageCount-1],lastEntry.tailRuntimeRef,t)
   }
   onIO?.({kind:'phase',name:'chat.native.summary-scan',chatId:id,durationMs:performance.now()-started})
   const value={messages,pending,bytes}
   // 手机在 12 个会话之间来回切：只留 4 份时刚切一圈就全部落空，每次都要重扫全历史
   // page。上限提到 12 份（与视图/故事窗口缓存同档），字节上限相应放宽。
   if(bytes<=summaryEntryMax){
    while(summaryCache.size && (summaryCache.size>=summaryCountMax || cacheState.summaryBytes+bytes>summaryBytesMax)){
     const oldest=summaryCache.keys().next().value;cacheState.summaryBytes-=summaryCache.get(oldest).bytes;summaryCache.delete(oldest)
    }
    summaryCache.set(key,value);cacheState.summaryBytes+=bytes
   }
   return value
  })()
  summaryLoads.set(key,loading)
  try{return await loading}finally{summaryLoads.delete(key)}
 }
 // Immutable content-addressed records can survive a head revision change.
 // Share one bounded decoded cache across conversations; sidebar/background
 // reads must not evict the active game's entire decoder. Public reads remain
 // detached and every request resolves the authoritative head from disk.
 const decodedCache=createDecodedJsonCache(decodedCacheBytes??(mobile?4:8)*1024*1024)
 function tree(id,{shared=false,memoBlocks=true}={}){
  // Tree operations never mutate stored nodes. Reuse the page store's bounded
  // immutable cache; public projections detach, while the journal's private
   // materialization can share it because journal owns the outer copy boundary.
  // Each tree() serves one operation, so its shared-subtree memo ends with it.
  // 在单次短命操作内对不可变内容寻址块做有界去重，避免 background 通道（跳过长寿命缓存）
  // 投影几十个头字段或单条消息多个字段时对同一根节点/分支/桶重复同步读库并 JSON.parse。
  const blocks=memoBlocks?new Map():null
  const read=blocks?ref=>{
   let pending=blocks.get(ref)
   if(pending!==undefined){
    blocks.delete(ref);blocks.set(ref,pending)
    return pending
   }
   pending=pages.readRecord(id,ref,{shared:true})
   if(blocks.size>=256)blocks.delete(blocks.keys().next().value)
   blocks.set(ref,pending)
   pending.catch(()=>{if(blocks.get(ref)===pending)blocks.delete(ref)})
   return pending
  }:ref=>pages.readRecord(id,ref,{shared:true})
  return createIncrementalJsonState({decodedCache:historyReadScope()?.cache??decodedCache,shareSubtrees:true,detach:!shared,
   read,write:value=>pages.writeRecord(id,value)})
 }
 async function head(id,snapshotId){
  const view=await pages.readHead(id,snapshotId?{snapshotId,shared:true}:{shared:true})
  if(view&&(view.metadata?.format!=='conversation-state-v2'||view.metadata.settings?.runtimeLayout!==1))throw failure('CHAT_STORAGE_FORMAT','Unsupported native runtime layout')
  if(view)rememberValidHead(view.snapshotCursor.snapshotId)
  return view
 }
 const snapshotStamp=view=>'native:'+view.snapshotCursor.snapshotId
 async function version(id){
  const headId=await pages.readHeadId(id)
  if(!headId)return null
  if(validatedHeads.has(headId))return 'native:'+headId
  const view=await head(id,headId)
  return view?snapshotStamp(view):null
 }
 async function readRevisionMetadata(id){
  const view=await head(id)
  return view?{revision:view.state.chatRevision,messageCount:view.messageCount,stamp:snapshotStamp(view)}:null
 }
 function result(chat,view){return {chat,revision:chat._storageRevision,native:{view},legacy:false,snapshot:null,open:null,openFrameCount:0,openInvalidLine:0}}
 async function headAtRevision(id,revision=Infinity,stamp){
  if(revision!==Infinity&&(!Number.isSafeInteger(revision)||revision<1))throw failure('DSH_TAVERN_REVISION_NOT_FOUND','Invalid native Chat revision')
  if(stamp!==undefined){
   if(typeof stamp!=='string'||!/^native:[a-f\d]{64}$/.test(stamp))return null
   try{
    const view=await head(id,stamp.slice('native:'.length))
    return view&&(revision===Infinity||view.state.chatRevision===revision)?view:null
   }catch(error){if(error.code==='ENOENT')return null;throw error}
  }
  // Only historical lookups within a single export share an index snapshot.
  // The live head and the final save consistency check always read from disk.
  const scope=revision!==Infinity?historyReadScope():undefined
  const known=scope?.heads.get(pages)
  let view=known?.id===id?known.view:await head(id)
  if(!view)return null
  if(scope&&known?.id!==id)scope.heads.set(pages,{id,view})
  if(revision!==Infinity&&revision<view.metadata.settings?.legacyInitialRevision)return null
  if(revision!==Infinity&&revision!==view.state.chatRevision){
   const ref=(await pages.readEntries(id,['chat-revision:'+revision],{snapshotId:view.snapshotCursor.snapshotId}))['chat-revision:'+revision]
   if(!ref)throw failure('DSH_TAVERN_REVISION_NOT_FOUND','Native Chat revision not found: '+revision)
   try{view=await head(id,ref)}catch(error){
    // compact() drops unretained revision heads but keeps their index entries.
    if(error.code==='ENOENT')throw failure('DSH_TAVERN_REVISION_NOT_FOUND','Native Chat revision was compacted: '+revision)
    throw error
   }
  }
  return view
 }
 async function read(id,revision=Infinity,snapshotId,shared=false){
  const view=snapshotId?await head(id,snapshotId):await headAtRevision(id,revision)
  if(!view)return null
  const started=performance.now(),t=tree(id,{shared}),chat=await selectedHeader(id,view,undefined,shared)
  onIO?.({kind:'phase',name:'chat.native.header',chatId:id,durationMs:performance.now()-started})
  const historyStarted=performance.now(),messages=new Array(view.messageCount)
  let cursor=view.snapshotCursor
  while(cursor){
   const page=await pages.readHistoryPage(id,{cursor,limit:500,shared:true})
   const decoded=await mapRead(page.messages,row=>t.get(row.message.runtimeRef),true)
   page.messages.forEach((row,index)=>{messages[row.position]=decoded[index]})
   cursor=page.previousCursor
  }
  chat.messages=messages
  onIO?.({kind:'phase',name:'chat.native.messages',chatId:id,durationMs:performance.now()-historyStarted})
  if(chat.id!==id||chat._storageRevision!==view.state.chatRevision)throw failure('CHAT_STORAGE_DAMAGED','Native Chat revision mismatch')
  return result(chat,view)
 }
 // Private journal materialization: the store never exposes this tree without
 // applying its existing public-copy or copy-on-write boundary first.
 async function readShared(id,revision=Infinity){return read(id,revision,undefined,true)}
 async function selectedHeader(id,view,fields,shared=false){
  const t=tree(id,{shared}),root=view.state.chatHeaderRef
  // Cache resource fields independently: a new task revision must not retain
  // another whole header containing the same large card and evict the card.
  const projection=fields==='settlement'||fields==='helper'?fields:null
  const complete=!Array.isArray(fields)&&!projection
  const result={}
  const paths=Array.isArray(fields)?fields:await t.keys(root)
  const selected=paths.map(field=>({field,parts:complete?[field]:String(field).split('.').filter(Boolean)}))
   .filter(({parts})=>parts.length&&parts[0]!=='messages'&&(projection!=='helper'||parts[0]!=='foregroundFrames')&&(complete||!parts.some(part=>['__proto__','prototype','constructor'].includes(part))))
  const values=await mapRead(selected,async({field,parts})=>{
   let value
   if(projection&&field==='timeline'&&await t.type(root,'/timeline')==='object'){
    value={}
    for(const key of await t.keys(root,'/timeline'))if(key!=='checkpoints')Object.defineProperty(value,key,{value:await t.get(root,pointer(['timeline',key])),enumerable:true,writable:true,configurable:true})
    value.checkpoints=[]
   }else value=await t.get(root,pointer(parts))
   return value
  })
  for(const [index,{parts}] of selected.entries()){
   const value=values[index]
   if(value===undefined)continue
   let target=result
   for(const key of parts.slice(0,-1))target=target[key]??={}
   Object.defineProperty(target,parts.at(-1),{value,enumerable:true,writable:true,configurable:true})
  }
  return result
 }
 // A window is explicitly NOT a writable Chat: coordinates refer to the pinned
 // full archive, while chat.messages contains only this bounded page.
 async function readWindow(id,{limit=48,before,revision,stamp,includeCheckpoints=false,requirePartial=false,fields,messageFields,readOnly=false}={}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('Invalid history window limit')
  const view=await headAtRevision(id,revision??Infinity,stamp)
  if(!view)return null
  const end=before??view.messageCount
  if(!Number.isSafeInteger(end)||end<0||end>view.messageCount)throw Error('Invalid history window cursor')
  const from=Math.max(0,end-limit)
  // Opening callers fall back to the complete view when no history is omitted.
  // Reject using pinned metadata before materializing the card and worldbook.
  if(requirePartial && from===0)return null
  const chat=await selectedHeader(id,view,fields ?? (includeCheckpoints?undefined:'settlement')),t=tree(id,{shared:readOnly})
  const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:end},limit,shared:true})
  chat.messages=[]
  const paths=messageFields?.map(field=>pointer(field.split('.')))
  chat.messages=await mapRead(page.messages,async row=>{
   const item=paths===undefined ? await t.get(row.message.runtimeRef) : await t.getFields(row.message.runtimeRef,paths)
   return readOnly ? freezeJson(item) : item
  },true)
  if(readOnly)Object.freeze(chat.messages)
  return {chat,messageCount:view.messageCount,from,to:end-1,revision:view.state.chatRevision,stamp:snapshotStamp(view),worldMessage:view.state.worldMessage??null,
   worldMessageUid:view.state.worldMessageUid??null,worldSwipe:view.state.worldSwipe,
   ...(messageFields===undefined?{}:{messageFields:[...messageFields]})}
 }
 // A pinned read of one save for callers that read it in their own shape (the stage's turn views): the header's
 // selected fields, the floor summaries, and any floor's fields by sub-path, without materializing the history.
 // Fields are dotted names; `omitted` names sub-paths left out of the selected ones, never read.
 async function openSnapshot(id,{revision}={}){
  const view=revision===undefined?await head(id):await headAtRevision(id,revision)
  if(!view)return null
  const t=tree(id),paths=fields=>fields.map(field=>pointer(field.split('.')))
  return Object.freeze({
   header:fields=>pages.withSession(id,()=>selectedHeader(id,view,fields)),
   summaries:()=>pages.withSession(id,async()=>(await sessionSummaries(id,view)).messages.map(projectSessionMessage)),
   // Each floor's runtime record reference: one page-metadata read per 500 floors.
   refs:indices=>pages.withSession(id,async()=>{
    const sorted=[...new Set(indices)].sort((a,b)=>a-b),references=new Map()
    for(let start=0;start<sorted.length;){
     let end=start
     while(end+1<sorted.length&&sorted[end+1]-sorted[start]<500)end++
     const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:sorted[end]+1},limit:sorted[end]+1-sorted[start],shared:true})
     for(const row of page.messages)references.set(row.position,row.message.runtimeRef)
     start=end+1
    }
    return references
   }),
   get:(ref,field)=>pages.withSession(id,()=>t.get(ref,pointer(field.split('.')))),
   fields:(ref,fields,omitted=[])=>pages.withSession(id,()=>t.getFields(ref,paths(fields),paths(omitted))),
   selectedSwipe:(ref,swipe)=>pages.withSession(id,()=>selectedSceneSwipe(t,ref,swipe)),
   // Bounded parallel floor reads, results in input order.
   map:(values,read,newestFirst)=>pages.withSession(id,()=>mapRead(values,read,newestFirst))
  })
 }
 // Floor summaries (role, turn, greeting, MVU flags) of the latest `count` floors, from
 // the page entries' inline summaries: never the bodies, never the whole history.
 async function readRecentSummaries(id,count,options={}){
  const view=await headAtRevision(id,options.revision??Infinity,options.stamp)
  if(!view)return null
  const stamp=snapshotStamp(view)
  const start=Math.max(0,view.messageCount-Math.max(0,Number(count)||0))
  if(start===0){
   // Session projections already build and cache this exact full-summary snapshot.
   // Reuse it instead of walking every page again for each story-window read;
   // project fresh rows so caller mutation cannot poison the shared cache.
   const {messages}=await sessionSummaries(id,view)
   return {messageCount:view.messageCount,from:0,messages:messages.map(projectSessionMessage),revision:view.state.chatRevision,stamp}
  }
  const messages=new Array(view.messageCount-start),t=tree(id),started=performance.now()
  if(messages.length>0){
   const pageList=await pages.readHistoryPageRefs(id,{snapshotId:view.snapshotCursor.snapshotId})
   const firstPage=Math.floor(start/pageList.pageSize)
   let lastEntry=null
   for(let p=pageList.pages.length-1;p>=firstPage;p--){
    const pageInfo=pageList.pages[p]
    const entry=await loadPageSummary(id,pageInfo,t)
    if(p===pageList.pages.length-1)lastEntry=entry
    const fromIdx=Math.max(0,start-pageInfo.start)
    for(let idx=fromIdx;idx<pageInfo.count;idx++){
     messages[pageInfo.start+idx-start]=projectSessionMessage(entry.messages[idx])
    }
   }
   if(lastEntry?.tailNeedsCompletion){
    messages[messages.length-1]=await completeTailRow(messages[messages.length-1],lastEntry.tailRuntimeRef,t)
   }
  }
  onIO?.({kind:'phase',name:'chat.native.summary-scan',chatId:id,durationMs:performance.now()-started})
  return {messageCount:view.messageCount,from:start,messages,revision:view.state.chatRevision,stamp}
 }
 async function readSlice(id,indices=[],fields,pinned){
  const view=pinned||await head(id)
  if(!view)return null
  if(indices.some(index=>index>=view.messageCount))return undefined
  if(indices.some(index=>!Number.isSafeInteger(index)||index<0))throw Error('消息楼层不存在')
  const chat=await selectedHeader(id,view,fields),t=tree(id)
  chat.messages=[]
  const sorted=[...new Set(indices)].sort((a,b)=>a-b),references=new Map()
  for(let start=0;start<sorted.length;){
   let end=start
   while(end+1<sorted.length&&sorted[end+1]-sorted[start]<500)end++
   const selected=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:sorted[end]+1},limit:sorted[end]-sorted[start]+1,shared:true})
   for(const row of selected.messages)references.set(row.position,row.message.runtimeRef)
   start=end+1
  }
  chat.messages=await mapRead(indices,position=>t.get(references.get(position)))
  return {chat,messageCount:view.messageCount,denseMessages:true}
 }
 // Revision-bounded change records; callers of rare operations may look further back.
 async function changeCoverage(id,revision,limit=CHANGE_WINDOW){
  const view=await head(id)
  if(!view)return null
  const current=view.state.chatRevision
  if(!Number.isSafeInteger(revision)||revision<1||revision>current||current-revision>limit)return undefined
  const keys=Array.from({length:current-revision},(_,i)=>'chat-change:'+(revision+i+1))
  const refs=await pages.readEntries(id,keys,{snapshotId:view.snapshotCursor.snapshotId})
  const indices=new Set();let tail=view.messageCount,layoutFrom=view.messageCount,layoutChanged=false
  for(let i=0;i<keys.length;i++){
   if(!refs[keys[i]])return undefined
   const frame=await pages.readRecord(id,refs[keys[i]])
   if(frame.baseRevision!==revision+i||frame.revision!==revision+i+1)return undefined
   for(const index of frame.indices)if(index<view.messageCount)indices.add(index)
   if(frame.tail!==null)tail=Math.min(tail,frame.tail)
   if(frame.layoutFrom!==null){layoutChanged=true;layoutFrom=Math.min(layoutFrom,frame.layoutFrom)}
  }
  for(let index=tail;index<view.messageCount;index++)indices.add(index)
  return {view,indices:[...indices].sort((a,b)=>a-b),baseRevision:revision,revision:current,layoutChanged,layoutFrom}
 }
 async function readChangedSlice(id,revision,fields,indicesOnly=false,limit){
  const coverage=await changeCoverage(id,revision,limit)
  if(!coverage)return coverage
  const {view,...changes}=coverage
  if(indicesOnly)return {indices:changes.indices,baseRevision:changes.baseRevision,revision:changes.revision}
  if(revision===changes.revision)return undefined
  return {...changes,...await readSlice(id,changes.indices,fields,view)}
 }
 // A transaction pins one immutable head; only explicit reads populate rows.
 async function readSettlementBase(id){
  const view=await head(id)
  if(!view)return null
  const chat=await selectedHeader(id,view,'settlement'),t=tree(id,{memoBlocks:false}),rows=new Map(),references=new Map()
  const count=view.messageCount
  let tail=Promise.resolve()
  async function pageFor(position){
   const start=Math.floor(position/64)*64,end=Math.min(count,start+64)
   if(!references.has(position)){
    const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:end},limit:end-start,shared:true})
    for(const row of page.messages)references.set(row.position,row.message)
   }
   return references.get(position)
  }
  async function ensure(indices){
   const ids=indices===undefined?Array.from({length:count},(_,i)=>i):[...new Set(indices)]
   for(const index of ids)if(!Number.isSafeInteger(index)||index<0||index>=count)throw Error('消息楼层不存在: '+index)
   const pending=tail.then(async()=>{for(const index of ids)if(!rows.has(index)){
    const reference=await pageFor(index)
    rows.set(index,await t.get(reference.runtimeRef))
   }})
   tail=pending.catch(()=>{})
   return pending
  }
  chat.messages=createScopedMessages(count,[],index=>{
   if(!rows.has(index))throw Object.assign(Error('MVU history floor is not loaded: '+index),{code:'MVU_HISTORY_NOT_LOADED'})
   return rows.get(index)
  })
  async function previousMvu(before){
   for(let index=before-1;index>=0;index--){
    const reference=await pageFor(index)
    let valid=reference.session?.mvuBaselineVersion===1?reference.session.mvuSnapshot:undefined
    // Old pages used a different predicate. Recheck only role, visibility
    // and the selected variable shape, without decoding the full floor.
    if(typeof valid!=='boolean'){
     const fields=Object.fromEntries(await Promise.all(MVU_BASELINE_FIELDS.map(async field=>[field,await t.get(reference.runtimeRef,'/'+field)])))
     if(isExcludedVariableRow(fields)||(fields.role==='tavern-helper'&&fields.tavernRole!=='user'))continue
     if(await t.type(reference.runtimeRef,'/variables')!=='array')continue
     const variableCount=await t.size(reference.runtimeRef,'/variables')
     const swipeCount=await t.type(reference.runtimeRef,'/swipes')==='array'?await t.size(reference.runtimeRef,'/swipes'):0
     const swipe=boundedTavernSwipeId(fields.swipeId,swipeCount,variableCount)
     if(!Number.isInteger(swipe))continue
     const path='/variables/'+swipe
     const keys=await t.type(reference.runtimeRef,path)==='object'?await t.keys(reference.runtimeRef,path):[]
     valid=keys.includes('stat_data')&&keys.includes('schema')
    }
    if(valid){await ensure([index]);return index}
   }
   return -1
  }
  return {chat,messageCount:count,denseMessages:true,ensure:indices=>pages.withSession(id,()=>ensure(indices)),previousMvu:before=>pages.withSession(id,()=>previousMvu(before))}
 }
 // Helper owns a read projection, not an editable runtime Chat. Bind header
 // and every page to one immutable head, even while another writer appends.
 async function readHelperContext(id,range){
  const view=await headAtRevision(id,range?.revision??Infinity)
  if(!view)return null
  const chat=await selectedHeader(id,view,range?['id','sessionId','_storageRevision','backgroundConfigVersion','conversationFeaturesVersion']:'helper'),t=tree(id,{shared:true})
  const from=range?Math.max(0,Number(range.from)||0):0
  const to=range?Math.min(view.messageCount-1,Number.isSafeInteger(Number(range.to))?Number(range.to):view.messageCount-1):view.messageCount-1
  if(!Number.isSafeInteger(from))throw Error('消息楼层不存在: '+from)
  const messages=[],turnMessageIds={}
  for(let start=from;start<=to;start+=500){
   const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:Math.min(to+1,start+500)},limit:Math.min(500,to-start+1),shared:true})
   for(const {position,message} of page.messages){
    const source={}
    for(const field of HELPER_MESSAGE_FIELDS){
     const value=await t.get(message.runtimeRef,'/'+field)
     if(value!==undefined)source[field]=value
    }
    const projected=projectTavernHelperMessage(source,position)
    messages.push(projected)
    const turn=Math.max(0,Number(source.turn)||(source.greeting===true?1:0))
    if(projected.role==='assistant'&&turn>0)turnMessageIds[String(turn)]=position
   }
  }
  const context={...projectTavernHelperContext({...chat,messages:[]}),messages,turnMessageIds}
  return {chat,context,from,to}
 }
 async function selectedSceneSwipe(t,ref,swipe){
  const type=await t.type(ref,'/swipes')
  if(type==='array'&&(!Number.isInteger(swipe)||swipe<0||swipe>=await t.size(ref,'/swipes')))return undefined
  return type==='array'||type==='object'?t.get(ref,'/swipes/'+swipe):undefined
 }
 // Persist the exact legacy scene-key prefix and a turn lookup. Only explicit
 // body/history edits rebuild a suffix; variable-only writes reuse this index.
 async function updateSceneIndex(id,view,encoded,count,start,t,sources=new Map()){
  const oldRows=new Map()
  async function oldRow(index){
   if(!oldRows.has(index)){
    const end=Math.min(view.messageCount,Math.floor(index/64)*64+64)
    const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:end},limit:end-Math.floor(index/64)*64,shared:true})
    for(const row of page.messages)oldRows.set(row.position,row.message)
   }
   return oldRows.get(index)
  }
  const valid=view?.state.sceneIndexRef&&view.state.sceneIndexRevision===view.state.chatRevision
  if(!valid)start=0
  let root=valid?view.state.sceneIndexRef:undefined,latest=-1
  let display={complete:true,inferred:1,latestTurn:1}
  let prefix=new ScenePrefixHash().update('['+JSON.stringify(id)+',[')
  if(start>0){const previous=await oldRow(start-1);prefix=new ScenePrefixHash(previous.scene.hash);latest=previous.scene.latest;display=previous.scene.display?{...previous.scene.display}:{complete:false,inferred:1,latestTurn:1}}
  const turns={}
  if(root)for(let index=start;index<view.messageCount;index++){
   const old=await oldRow(index),turn=old.scene?.target?.turn
   if(turn!==undefined&&await t.get(root,'/turns/'+turn)===index)root=(await t.apply(root,[{op:'remove',path:'/turns/'+turn}])).nextRoot
  }
  for(let index=start;index<count;index++){
   const reference=encoded.get(index)??await oldRow(index)
   let row=sources.get(index)
   if(!row){
    row={}
    for(const field of ['role','turn','greeting','text','sourceText','swipeId'])row[field]=await t.get(reference.runtimeRef,'/'+field)
    const swipe=Math.max(0,Number(row.swipeId)||0)
    const selected=await selectedSceneSwipe(t,reference.runtimeRef,swipe)
    if(selected!==undefined)row.swipes={[swipe]:selected}
   }
   const turn=Number(row.turn||(row.greeting?1:0)),swipeId=Math.max(0,Number(row.swipeId)||0)
   if(row.role==='user')display.inferred++
   if(row.role==='assistant'){
    const displayTurn=Math.max(1,Number(row.turn)||display.inferred)
    // The scene lookup may omit legacy inferred turns. Only share it when
    // every assistant has exactly the display API's original turn identity.
    display.complete&&=Number.isSafeInteger(displayTurn)&&turn===displayTurn
    display.latestTurn=Math.max(display.latestTurn,Math.max(1,Number(row.turn)||1))
   }
   let target
   if(row.role==='assistant'&&Number.isSafeInteger(turn)&&turn>=1){
    const source=String(row.swipes?.[swipeId]??row.sourceText??row.text??''),sourceDigest=createHash('sha256').update(source).digest('hex')
    target={turn,swipeId,sourceDigest,key:prefix.digest('],'+JSON.stringify([index,turn,swipeId,sourceDigest]).slice(1))}
    latest=index
    if(root){if(await t.get(root,'/turns/'+turn)===undefined)root=(await t.apply(root,[{op:'set',path:'/turns/'+turn,value:index}])).nextRoot}
    else if(turns[turn]===undefined)turns[turn]=index
   }
   if(index)prefix.update(',')
   prefix.update(JSON.stringify([row.role,row.turn,row.sourceText??row.text]))
   encoded.set(index,{...reference,scene:{hash:prefix.state(),latest,display:{...display},...(target?{target}:{})}})
  }
  if(!root)return t.create(jsonValue({turns,latest,display}))
  return (await t.apply(root,[{op:'set',path:'/latest',value:jsonValue(latest)},{op:'set',path:'/display',value:jsonValue(display)}])).nextRoot
 }
 async function readIndexedSceneState(id,options){
  const view=await headAtRevision(id,options.revision??Infinity)
  if(!view)return null
  if(!view.state.sceneIndexRef||view.state.sceneIndexRevision!==view.state.chatRevision)return undefined
  const chat=await selectedHeader(id,view,[...sceneImageHeaderFields,'_storageRevision'])
  const t=tree(id),targets={},root=view.state.sceneIndexRef
  for(const turn of new Set(options.turns)){
   if(!Number.isSafeInteger(turn)||turn<1)continue
   const index=await t.get(root,'/turns/'+turn)
   if(index===undefined||index>=view.messageCount)continue
   const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:index+1},limit:1,shared:true})
   const reference=page.messages[0].message,target=reference.scene?.target
   if(!target||target.turn!==turn)throw Error('Invalid scene index')
   const source=await selectedSceneSwipe(t,reference.runtimeRef,target.swipeId)??await t.get(reference.runtimeRef,'/sourceText')??await t.get(reference.runtimeRef,'/text')??''
   const messageUid=await t.get(reference.runtimeRef,'/messageUid')
   targets[turn]={...target,source:String(source),...(validMessageUid(messageUid)?{messageUid}:{})}
  }
  const latest=await t.get(root,'/latest')
  let latestTurn=0
  if(latest>=0){const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:latest+1},limit:1,shared:true});latestTurn=page.messages[0].message.scene.target.turn}
  return {...chat,messages:[],sceneTargets:targets,sceneLatestTurn:latestTurn}
 }
 async function readSceneImageState(id,options){
  if(Array.isArray(options?.turns)){
   const selected=await readIndexedSceneState(id,options)
   if(selected!==undefined)return selected
  }
  const view=await headAtRevision(id,options?.revision??Infinity)
  if(!view)return null
  const chat=await selectedHeader(id,view,sceneImageHeaderFields)
  const t=tree(id),messages=new Array(view.messageCount)
  let cursor=view.snapshotCursor
  while(cursor){
   const page=await pages.readHistoryPage(id,{cursor,limit:500,shared:true})
   for(const {position,message} of page.messages){
    const row={}
    for(const field of ['role','turn','greeting','text','sourceText','swipeId','messageUid']){
     const value=await t.get(message.runtimeRef,'/'+field)
     if(value!==undefined)row[field]=value
    }
    const count=await t.type(message.runtimeRef,'/swipes')==='array'?await t.size(message.runtimeRef,'/swipes'):null
    if(count!==null){
     row.swipes=new Array(count).fill(null)
     const selected=Math.max(0,Number(row.swipeId)||0)
     if(Number.isInteger(selected)&&selected<count)row.swipes[selected]=await t.get(message.runtimeRef,'/swipes/'+selected)
    }
    messages[position]=row
   }
   cursor=page.previousCursor
  }
  return projectSceneImageState({...chat,messages})
 }
 async function readDisplayRuntimeState(id,turn){
  const view=await head(id)
  if(!view)return null
  const chat=await selectedHeader(id,view,displayRuntimeHeaderFields)
  const t=tree(id),root=view.state.sceneIndexRef
  const display=root&&view.state.sceneIndexRevision===view.state.chatRevision&&view.state.displayIndexRevision===view.state.chatRevision?await t.get(root,'/display'):null
  if(display?.complete===true){
   const index=Number.isSafeInteger(turn)&&turn>=1?await t.get(root,'/turns/'+turn):undefined
   const result={...projectDisplayRuntimeState({...chat,messages:[]},turn),messageIndex:index??-1,latestTurn:display.latestTurn}
   if(index!==undefined){
    if(!Number.isSafeInteger(index)||index<0||index>=view.messageCount)throw Error('Invalid display index')
    const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:index+1},limit:1,shared:true})
    if(page.messages[0].message.scene?.target?.turn!==turn)throw Error('Invalid display index')
    result.displayRuntime=await t.get(page.messages[0].message.runtimeRef,'/displayRuntime')
   }
   return result
  }
  const {messages}=await sessionSummaries(id,view)
  const result=projectDisplayRuntimeState({...chat,messages},turn)
  if(result.messageIndex>=0){
   const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:result.messageIndex+1},limit:1,shared:true})
   result.displayRuntime=await tree(id).get(page.messages[0].message.runtimeRef,'/displayRuntime')
  }
  return result
 }
 async function readSessionState(id,options={}){
  const view=await head(id)
  if(!view)return null
  const chat=await selectedHeader(id,view,SESSION_STATE_BASE_HEADER_FIELDS)
  if(Object.values(chat.timeline?.operations??{}).some(op=>op?.kind==='body'&&op.status==='foreground-completed'))return projectChatSessionState((await read(id,Infinity,view.snapshotCursor.snapshotId)).chat,{detach:false})
  if((chat.mode||'story')==='card'){
   const commits=await tree(id).get(view.state.chatHeaderRef,'/nativeCommits')
   if(commits!==undefined)chat.nativeCommits=commits
  }
  // Cached rows never leave this module: full projections detach them below,
  // scoped projections clone each row on access. Snapshot identity pins validity.
  const {messages,pending}=await sessionSummaries(id,view)
  chat.messages=messages
  const pendingMvuSettlement=options.scoped!==true&&Object.hasOwn(chat,'pendingMvuSettlement')?chat.pendingMvuSettlement:copyJsonTree(pending)
  return projectChatSessionState(chat,{detach:false,pendingMvuSettlement,...(options.scoped===true?{messages:createScopedMessages(messages.length,[],position=>copyJsonTree(messages[position]))}:{})})
 }
 function sessionSummary(row){return JSON.parse(JSON.stringify({mvuBaselineVersion:1,mvuSnapshot:hasTavernMvuBaseline(row),message:projectSessionMessage(row),pending:row.role==='assistant'&&row.mvu?.pending===true&&!isExcludedVariableRow(row)?{
  hasSubmission:Boolean(row.mvu.pendingSubmission),prepared:Boolean(row.mvu.delivery?.prepared)}:null}))}
 function currentWorld(chat){
  const snapshot=latestTavernMessageVariableSnapshot(chat.messages)
  if(snapshot)return {position:snapshot.index,swipe:snapshot.swipe,messageUid:legacyMessageUid(snapshot.message,snapshot.index),
    world:{variables:snapshot.variables,...(chat.posture!==undefined?{posture:chat.posture}:{})}}
  return {position:null,swipe:0,messageUid:null,world:{variables:{},...(chat.posture!==undefined?{posture:chat.posture}:{})}}
 }
 async function encode(id,row,previous,changes,t=tree(id)){
  const runtimeRef=previous?await mutate(t,previous.runtimeRef,changes,row):await t.create(jsonValue(row))
  // Pages contain identity + references only; large variables/body/extension
  // payloads live in the incremental tree and share unchanged hashed blocks.
  return {runtimeRef,...(previous?.scene?{scene:previous.scene}:{}),session:sessionSummary(row),...(row.id!==undefined?{id:row.id}:{}),...(row.role!==undefined?{role:row.role}:{})}
 }
 async function mutate(t,root,changes,next){
  if(!changes.length)return root
  try{
   let ops=[]
   const flushOps=async()=>{
    if(!ops.length)return
    root=(await t.apply(root,ops)).nextRoot
    ops=[]
   }
   for(const change of changes){
    const p=pointer(change.path)
    if(change.op==='set'){
     if(change.value===undefined){
      await flushOps()
      // JSON has no undefined member: an object key disappears, while an array
      // slot keeps the null hole JSON writes for it.
      if(!change.path.length)throw Error('Invalid undefined root value')
      const parent=await t.get(root,pointer(change.path.slice(0,-1)))
      if(Array.isArray(parent))ops.push({op:'set',path:p,value:null})
      else if(parent&&typeof parent==='object'&&Object.hasOwn(parent,change.path[change.path.length-1]))ops.push({op:'remove',path:p})
     }else ops.push({op:'set',path:p,value:jsonValue(change.value)})
    }
    else if(change.op==='delete')ops.push({op:'remove',path:p})
    else if(change.op==='splice'){
     await flushOps()
     const length=await t.size(root,p)
     if(change.index===length&&change.deleteCount===0){
      for(const item of change.items)ops.push({op:'set',path:p+'/-',value:item===undefined?null:jsonValue(item)})
     }else{
      const array=await t.get(root,p)
      array.splice(change.index,change.deleteCount,...change.items.map(item=>item===undefined?null:jsonValue(item)))
      ops.push({op:'set',path:p,value:jsonValue(array)})
     }
    }else throw Error('Unsupported runtime mutation')
   }
   await flushOps()
   return root
  }catch(error){
   // JSON Chat permits null-filled sparse arrays. Keep its exact normalized
   // result when that contract cannot be expressed as strict tree operations.
   if(error.code!=='STATE_DELTA_INVALID')throw error
   return t.create(jsonValue(typeof next==='function'?await next():next))
  }
 }
 // Point mutations can be validated against just the header and touched rows.
 // Structural edits and removal of the latest world retain the full fallback.
 async function patch(id,revision,changes,assertCurrent,returnProjection,worldSelection){
  const view=await head(id)
  if(!view)return null
  if(view.state.chatRevision!==revision)return undefined
  // A pre-UID head needs the full source row once. Later point patches can keep
  // their bounded read because the stable source id is already in the head.
  if(view.state.worldMessage!==null&&!validMessageUid(view.state.worldMessageUid))return null
  // Task metadata changes do not touch story rows, world state or indexes.
  // Apply them directly to the header tree instead of materializing the card.
  if (Array.isArray(returnProjection) && changes.length && changes.every(change =>
    ['set','delete'].includes(change.op) && change.path?.length >= 1 && ['taskMailbox','timeline','candidateAgent','candidates','scriptState','compaction','contextCompaction','_storageRevision','updatedAt'].includes(change.path[0]))) {
   const nextRevision=changes.find(change=>change.path[0]==='_storageRevision')?.value
   if(nextRevision!==revision+1)throw Error('Invalid journal patch revision')
   const batch=createBufferedJsonRecords({read:ref=>pages.readRecord(id,ref,{shared:true}),writeMany:(values,refs,bytes)=>pages.writeRecords(id,values,refs,bytes)})
   let chatHeaderRef=view.state.chatHeaderRef
   const batchOps=[]
   const flushBatch=async()=>{if(batchOps.length){chatHeaderRef=(await batch.tree.apply(chatHeaderRef,batchOps)).nextRoot;batchOps.length=0}}
   for (const change of changes) {
    const p=pointer(change.path)
    if (change.op === 'delete') {
     await flushBatch()
     if(await batch.tree.type(chatHeaderRef,pointer(change.path.slice(0,-1))) !== 'object')throw Error('Invalid delete')
     batchOps.push({op:'remove',path:p})
    } else if (change.value === undefined) {
     await flushBatch()
     if (await batch.tree.get(chatHeaderRef,p) !== undefined) batchOps.push({op:'remove',path:p})
    } else batchOps.push({op:'set',path:p,value:jsonValue(change.value)})
   }
   await flushBatch()
   const state={...view.state,chatHeaderRef,chatRevision:nextRevision,
    ...(view.state.sceneIndexRevision===revision?{sceneIndexRevision:nextRevision}:{}),
    ...(view.state.displayIndexRevision===revision?{displayIndexRevision:nextRevision}:{})}
   assertCurrent?.()
   const flushed=batch.collect([chatHeaderRef])
   const changeFrame={baseRevision:revision,revision:nextRevision,indices:[],tail:null,layoutFrom:null}
   const changeBlock=recordBlock(changeFrame)
   const extraRecords=[...flushed.refs.map((ref,i)=>({ref,value:flushed.values[i],bytes:flushed.bytes[i]})),{ref:changeBlock.ref,value:changeFrame,bytes:changeBlock.bytes}]
   await pages.commit(id,{expectedRevision:view.revision,state,edits:[],append:[],truncateTo:view.messageCount,extraRecords,
    records:[['chat-revision:'+revision,view.snapshotCursor.snapshotId],['chat-change:'+nextRevision,changeBlock.ref]]},{assertCurrent})
   const saved=await head(id)
   return result({...await selectedHeader(id,saved,returnProjection),messages:[]},saved)
  }
  let messageCount=view.messageCount
  let touchesPosture=false
  const touchedHeaderRoots=new Set()
  for(const change of changes){
   if(!change.path?.length)return null
   if(change.path[0]!=='messages'){
    touchedHeaderRoots.add(String(change.path[0]))
    if(change.path[0]==='posture')touchesPosture=true
    continue
   }
   if(change.path.length===1){
    if(change.op!=='splice'||change.index!==messageCount||change.deleteCount!==0||!Array.isArray(change.items)
     ||change.items.some(item=>!item||typeof item!=='object'||Array.isArray(item)))return null
    messageCount+=change.items.length
    continue
   }
   if(change.path.length===2){
    if(change.op!=='set'||!Number.isSafeInteger(change.path[1])||change.path[1]<0||change.path[1]>=messageCount
     ||!change.value||typeof change.value!=='object'||Array.isArray(change.value))return null
    continue
   }
   if(!Number.isSafeInteger(change.path[1])||change.path[1]<0||change.path[1]>=messageCount)return null
  }
  const narrowHeaderFields=Array.isArray(returnProjection)
   ?[...new Set(['id','_storageRevision','posture','regenInProgress','regenRecovery',...touchedHeaderRoots,...returnProjection])]
   :undefined
  const t=tree(id),originalHeader=await selectedHeader(id,view,narrowHeaderFields),rows=new Map(),replaced=new Set(),previousPageRows=new Map()
  for(const change of changes){
   if(change.path[0]!=='messages'||change.path.length===1)continue
   const position=change.path[1]
   if(change.path.length===2){replaced.add(position);continue}
   if(position>=view.messageCount||replaced.has(position)||rows.has(position))continue
   const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:position+1},limit:1,shared:true})
   previousPageRows.set(position,page.messages[0].message)
   rows.set(position,await t.get(page.messages[0].message.runtimeRef))
  }
  let nextHeader=originalHeader,nextCount=view.messageCount
  const normalized=[]
  for(const raw of changes){
   if(raw.path[0]==='messages'&&raw.path.length===1&&raw.op==='splice'){
    const change=jsonValue(raw)
    for(const item of change.items)rows.set(nextCount++,item)
    normalized.push(change)
    continue
   }
   const isMessage=raw.path[0]==='messages',position=raw.path[1]
   if(isMessage&&raw.path.length===2){
    const change=jsonValue(raw)
    rows.set(position,change.value)
    normalized.push(change)
    continue
   }
   const base=isMessage?rows.get(position):nextHeader,relative=isMessage?raw.path.slice(2):raw.path
   let change=raw.op==='set'&&raw.value===undefined?{op:'set',path:[...raw.path],value:undefined}:jsonValue(raw)
   if(raw.op==='set'&&raw.value===undefined){
    let parent=base
    for(const key of relative.slice(0,-1))parent=parent?.[key]
    if(!parent||typeof parent!=='object')throw Error('Missing mutation parent')
    if(Array.isArray(parent))change.value=null
    else if(Object.hasOwn(parent,relative.at(-1)))change={op:'delete',path:raw.path}
    else continue
   }
   const next=applyJsonChangesShared(base,[{...change,path:relative}])
   if(isMessage)rows.set(position,next);else nextHeader=next
   normalized.push(change)
  }
  if(nextHeader.id!==id||nextHeader._storageRevision!==revision+(changes.length?1:0))throw Error('Invalid journal patch revision')
  if(!changes.length){assertCurrent?.();return result({...nextHeader,messages:[]},view)}
  const headerFallback=narrowHeaderFields?async()=>{
   const full=await selectedHeader(id,view)
   const headOnly=normalized.filter(c=>c.path[0]!=='messages')
   return header(applyJsonChangesShared(full,headOnly))
  }:undefined
  if(!touchesPosture&&rows.size===0){
   const next={...nextHeader,messages:createScopedMessages(nextCount,rows)}
   const {saved,sourceUidChanges}=await commitWrite(id,result({...originalHeader,messages:[]},view),next,normalized,assertCurrent,{unchanged:true,previousPageRows,headerFallback})
   return {...saved,chat:{...nextHeader,messages:[]},sourceUidChanges}
  }
  const old={position:view.state.worldMessage,swipe:view.state.worldSwipe,messageUid:view.state.worldMessageUid??null,world:await t.get(view.state.worldRef)}
  let selected={...old,world:{variables:old.world.variables,...(nextHeader.posture!==undefined?{posture:nextHeader.posture}:{})}}
  // A changed newer floor may introduce a new active variable snapshot.
  const preserveDetachedWorld=worldSelection?.preserveDetachedWorld===true&&old.position===null&&validMessageUid(old.messageUid)
  const candidates=preserveDetachedWorld?[]:[...rows].filter(([position])=>old.position===null||position>=old.position).sort(([a],[b])=>b-a)
  for(const [position,row] of candidates){
   const snapshotChanged=position>=view.messageCount||normalized.some(change=>change.path[0]==='messages'&&change.path[1]===position&&
    (change.path.length===2||WORLD_SOURCE_FIELDS.has(change.path[2])))
   // Body-only edits never choose another swipe for the current source. A
   // detached head likewise moves only for an explicit variable/swipe change.
   if((old.position===null&&validMessageUid(old.messageUid)||position===old.position)&&!snapshotChanged)continue
   const snapshot=isExcludedVariableRow(row)?undefined:tavernMessageVariableSnapshot(row)
   if(snapshot){
    selected={position,swipe:snapshot.swipe,messageUid:legacyMessageUid(row,position),world:{variables:snapshot.variables,...(nextHeader.posture!==undefined?{posture:nextHeader.posture}:{})}}
    break
   }
   if(position===old.position)return null // needs an earlier world lookup
  }
  const next={...nextHeader,messages:createScopedMessages(nextCount,rows)}
  const {saved,sourceUidChanges}=await commitWrite(id,result({...originalHeader,messages:[]},view),next,normalized,assertCurrent,{old,selected,previousPageRows,headerFallback})
  // The caller's cached Chat replays its own changes; it also needs the source
  // messageUid this commit stamped, or the cache and disk diverge.
  return {...saved,chat:{...nextHeader,messages:[]},sourceUidChanges}
 }
 async function readWorldSnapshot(id){
  const view=await head(id)
  if(!view)return null
  const t=tree(id)
  let source={position:view.state.worldMessage??null,swipe:view.state.worldSwipe,messageUid:view.state.worldMessageUid??null,
   world:await t.get(view.state.worldRef)}
  if(source.position!==null){
   const page=await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:source.position+1},limit:1,shared:true})
   const row=page.messages[0]?.message
   if(row?.role==='tavern-helper'){
    const tavernRole=await t.get(row.runtimeRef,'/tavernRole')
    // Older heads could point to a decorative Helper row. Recover the valid
    // source from the same immutable snapshot, including when exporting it.
    if(!tavernMessageVariableSnapshot({role:row.role,tavernRole,variables:[source.world.variables]})){
     source=currentWorld((await read(id,Infinity,view.snapshotCursor.snapshotId)).chat)
    }
   }
  }
  return {...source,chatRevision:view.state.chatRevision,worldRevision:view.state.worldRevision}
 }
 async function create(id,chat,assertCurrent,{migration,verifyBeforePublish,worldSelection}={}){
  const batch=createBufferedJsonRecords({read:ref=>pages.readRecord(id,ref,{shared:true}),writeMany:(values,refs,bytes)=>pages.writeRecords(id,values,refs,bytes)})
  const t=batch.tree,rows=[],selected=worldSelection?.selected??currentWorld(chat)
  if(selected.position!==null&&!migration)ensureMessageUid(chat.messages[selected.position],selected.position,selected.messageUid)
  for(const row of chat.messages??[])rows.push(await encode(id,row,undefined,undefined,t))
  const encoded=new Map(rows.map((row,i)=>[i,row]))
  const sceneIndexRef=await updateSceneIndex(id,null,encoded,rows.length,0,t,new Map((chat.messages??[]).map((row,i)=>[i,row])))
  for(const [index,row] of encoded)rows[index]=row
  const chatHeaderRef=await t.create(jsonValue(header(chat)))
  assertCurrent?.()
  await batch.flush([sceneIndexRef,chatHeaderRef,...rows.map(row=>row.runtimeRef)])
  // The initial head is published atomically, including runtime references.
  await domain.create(id,{world:selected.world,messages:rows,metadata:{runtimeLayout:1,...(migration?{legacyInitialRevision:chat._storageRevision}: {})},runtimeState:{displayIndexRevision:chat._storageRevision,sceneIndexRevision:chat._storageRevision,sceneIndexRef,chatHeaderRef,chatRevision:chat._storageRevision,worldMessage:selected.position,worldMessageUid:selected.messageUid,worldSwipe:selected.swipe}},{assertCurrent,verifyBeforePublish:verifyBeforePublish?async snapshotId=>verifyBeforePublish((await read(id,Infinity,snapshotId)).chat):undefined})
  return result(chat,await head(id))
 }
 async function write(...args){return (await commitWrite(...args)).saved}
 async function commitWrite(id,stored,next,changes,assertCurrent,worldSelection){
  const batch=createBufferedJsonRecords({read:ref=>pages.readRecord(id,ref,{shared:true}),writeMany:(values,refs,bytes)=>pages.writeRecords(id,values,refs,bytes)})
  const view=stored.native.view,t=batch.tree,grouped=new Map(),headChanges=[],sourceUidChanges=[]
  const previousPageRows=worldSelection?.previousPageRows
  const headerFallback=worldSelection?.headerFallback
  let from=Infinity
  for(const change of changes){
   if(!change.path.length){from=0;headChanges.splice(0,headChanges.length,{op:'set',path:[],value:header(next)});continue}
   if(change.path[0]!=='messages'){headChanges.push(change);continue}
   if(change.path.length===1){from=Math.min(from,change.op==='splice'?change.index:0);continue}
   const position=Number(change.path[1])
   if(!grouped.has(position))grouped.set(position,[])
   grouped.get(position).push({...change,path:change.path.slice(2)})
  }
  from=Math.min(from,next.messages.length<view.messageCount?next.messages.length:Infinity)
  const retained=Math.min(from,view.messageCount),edits=[],append=[]
  const worldUnchanged=worldSelection?.unchanged===true
  let old,selected
  if(worldUnchanged){
   old={position:view.state.worldMessage,swipe:view.state.worldSwipe,messageUid:view.state.worldMessageUid??null}
   selected=old
  }else{
   const preserveWorld=worldSelection?.preserveWorld===true,detachedHead=view.state.worldMessage===null&&validMessageUid(view.state.worldMessageUid)
   const preserveDetachedWorld=detachedHead&&(worldSelection?.preserveDetachedWorld===true||
    next.regenInProgress===true&&Boolean(next.regenRecovery?.id))
   const snapshotMutation=change=>!change.path.length||WORLD_SOURCE_FIELDS.has(change.path[0])
   const sourceChanged=view.state.worldMessage!==null&&(grouped.get(view.state.worldMessage)??[]).some(snapshotMutation)
   const detachedSnapshotChanged=detachedHead&&[...grouped.values()].some(mutations=>mutations.some(snapshotMutation))
   const oldSourceRow=stored.chat.messages?.[view.state.worldMessage]
   const obsoleteHelperSource=oldSourceRow?.role==='tavern-helper'&&!tavernMessageVariableSnapshot(oldSourceRow)
   const preserveCurrentWorld=!worldSelection&&!obsoleteHelperSource&&(detachedHead||view.state.worldMessage!==null)&&!Number.isFinite(from)&&!sourceChanged&&!detachedSnapshotChanged
   // Structural deletion is not an MVU rollback. Its Chat-only scan cannot see a
   // detached head, so preserve the authoritative world instead of resurrecting
   // an earlier snapshot (or clearing it) on the next deletion.
   old=preserveWorld||preserveDetachedWorld||preserveCurrentWorld||(!worldSelection&&(detachedHead||obsoleteHelperSource))
    ?{position:view.state.worldMessage,swipe:view.state.worldSwipe,messageUid:view.state.worldMessageUid??null,world:await t.get(view.state.worldRef)}
    :worldSelection?.old??{...currentWorld(stored.chat),messageUid:view.state.worldMessageUid??null}
   selected={...(worldSelection?.selected??currentWorld(next))}
   const withCurrentPosture=world=>({...world,...(next.posture!==undefined?{posture:next.posture}:{})})
   if(preserveWorld){
    selected.world=withCurrentPosture(old.world)
    if(old.position===null){selected.position=null;selected.swipe=old.swipe;selected.messageUid=old.messageUid}
    else if(selected.position===null)selected.messageUid=old.messageUid
   }else if(preserveDetachedWorld){
    // Regeneration replaces rows structurally, but that is not a historical
    // rollback. Keep a detached world until its subsequent variable settlement.
    selected={...old,world:withCurrentPosture(old.world)}
   }else if(preserveCurrentWorld){
    // Body/header writes keep the authoritative source and swipe. An explicit
    // variable/swipe change still takes over, including deletion of that snapshot.
    const producesSnapshot=selected.position!==null&&(selected.position>=retained||(grouped.get(selected.position)??[]).some(snapshotMutation))
    if(!producesSnapshot)selected={...old,world:withCurrentPosture(old.world)}
   }
  }
  const rowOverrides=new Map()
  if(!worldUnchanged&&selected.position!==null){
   const sourceRow=next.messages[selected.position]
   if(sourceRow){
    const preferred=old.position===selected.position?old.messageUid:selected.messageUid
    const created=!validMessageUid(sourceRow.messageUid)
    const messageUid=created?(validMessageUid(preferred)?preferred:legacyMessageUid(sourceRow,selected.position)):sourceRow.messageUid
    selected.messageUid=messageUid
    if(created){
     if(Object.isExtensible(sourceRow))sourceRow.messageUid=messageUid
     else rowOverrides.set(selected.position,{...sourceRow,messageUid})
     sourceUidChanges.push({op:'set',path:['messages',selected.position,'messageUid'],value:messageUid})
     if(selected.position<retained){
      if(!grouped.has(selected.position))grouped.set(selected.position,[])
      grouped.get(selected.position).push({op:'set',path:['messageUid'],value:messageUid})
     }
    }
   }else if(!validMessageUid(selected.messageUid))throw Error('Missing world message uid')
  }else selected.messageUid??=null
  const rowAt=position=>rowOverrides.get(position)??next.messages[position]
  for(const [position,mutations] of grouped){
   if(position>=retained)continue
   const previous=previousPageRows?.get(position)??(await pages.readHistoryPage(id,{cursor:{snapshotId:view.snapshotCursor.snapshotId,before:position+1},limit:1,shared:true})).messages[0].message
   edits.push({position,message:await encode(id,rowAt(position),previous,mutations,t)})
  }
  for(let position=retained;position<next.messages.length;position++)append.push(await encode(id,rowAt(position),undefined,undefined,t))
  const changedMessageIndices=edits.map(edit=>edit.position)
  let sceneFrom=from
  for(const [position,mutations] of grouped)if(mutations.some(change=>!change.path.length||STORY_ROW_FIELDS.includes(change.path[0])))sceneFrom=Math.min(sceneFrom,position)
  let sceneIndexRef=view.state.sceneIndexRef
  // Older writers know image keys but not display metadata. Never bless their
  // retained display state on a variable-only write; a body rebuild repairs it.
  let displayIndexCurrent=view.state.displayIndexRevision===view.state.chatRevision
  if(!sceneIndexRef||view.state.sceneIndexRevision!==view.state.chatRevision||Number.isFinite(sceneFrom)){
   const encoded=new Map([...edits.map(edit=>[edit.position,edit.message]),...append.map((row,i)=>[retained+i,row])])
   const sources=new Map([...encoded.keys()].map(index=>[index,next.messages[index]]))
   sceneIndexRef=await updateSceneIndex(id,view,encoded,next.messages.length,displayIndexCurrent?Math.min(sceneFrom,next.messages.length):0,t,sources)
   displayIndexCurrent=true
   edits.length=0;append.length=0
   for(const [position,message] of [...encoded].sort(([a],[b])=>a-b)){
    if(position<retained)edits.push({position,message});else append.push(message)
   }
  }
  let worldRef=view.state.worldRef
  if(!worldUnchanged){
   // Reuse the exact received leaf changes on the common settlement hot path.
   // Switching swipes/rollback selects another world and explicitly diffs it.
   let worldChanges
   if(old.position===selected.position&&old.swipe===selected.swipe&&from>selected.position){
    worldChanges=[]
    for(const change of grouped.get(selected.position)??[]){
     if(!change.path.length){worldChanges=null;break}
     if(change.path[0]!=='variables')continue
     if(change.path.length<2){worldChanges=null;break}
     if(Number(change.path[1])===selected.swipe)worldChanges.push({...change,path:['variables',...change.path.slice(2)]})
    }
    if(worldChanges)worldChanges.push(...diffJson(Object.hasOwn(old.world,'posture')?{posture:old.world.posture}:{},Object.hasOwn(selected.world,'posture')?{posture:selected.world.posture}:{}))
   }
   worldChanges??=diffJson(old.world,selected.world)
   worldRef=await mutate(t,view.state.worldRef,worldChanges,selected.world)
  }
  const chatHeaderRef=await mutate(t,view.state.chatHeaderRef,headChanges,headerFallback ?? (()=>header(next)))
  const state={...view.state,displayIndexRevision:displayIndexCurrent?next._storageRevision:view.state.displayIndexRevision,sceneIndexRevision:next._storageRevision,sceneIndexRef,chatHeaderRef,chatRevision:next._storageRevision,worldRef,
   worldMessage:selected.position,worldMessageUid:selected.messageUid,worldSwipe:selected.swipe,
   storyRevision:view.state.storyRevision+(append.length||changedMessageIndices.length||retained<view.messageCount?1:0),
   worldRevision:view.state.worldRevision+(worldRef!==view.state.worldRef?1:0)}
  assertCurrent?.()
  const flushed=batch.collect([sceneIndexRef,worldRef,chatHeaderRef,...edits.map(edit=>edit.message.runtimeRef),...append.map(row=>row.runtimeRef)])
  let layoutFrom=Number.isFinite(from)?from:null
  for(const [position,mutations] of grouped)if(mutations.some(change=>!change.path.length||['turn','role','greeting','tavernRole','importSource'].includes(change.path[0])))layoutFrom=Math.min(layoutFrom??Infinity,position)
  const changeFrame={baseRevision:stored.revision,revision:next._storageRevision,indices:changedMessageIndices,tail:Number.isFinite(from)?from:null,layoutFrom}
  const changeBlock=recordBlock(changeFrame)
  const extraRecords=[...flushed.refs.map((ref,i)=>({ref,value:flushed.values[i],bytes:flushed.bytes[i]})),{ref:changeBlock.ref,value:changeFrame,bytes:changeBlock.bytes}]
  await pages.commit(id,{expectedRevision:view.revision,state,edits,append,truncateTo:retained,extraRecords,
   records:[['chat-revision:'+stored.revision,view.snapshotCursor.snapshotId],['chat-change:'+next._storageRevision,changeBlock.ref]]},{assertCurrent})
  return {saved:result(next,await head(id)),sourceUidChanges}
 }
 // Physically drop revisions nothing can reach any more. `retain(revision)`
 // names the revisions rollback, undo, recovery and forks still need; the
 // newest keepRecent revisions also stay for in-flight work.
 // Only the header fields that decide which old revisions must stay readable.
 async function readRetentionHeader(id,revision=Infinity){
  const view=await headAtRevision(id,revision)
  if(!view)return null
  const header=await selectedHeader(id,view,['timeline','rollbackUndo','regenRecovery','forkedFrom','regenInProgress'])
  return {...header,id,_storageRevision:view.state.chatRevision,legacyInitialRevision:view.metadata.settings?.legacyInitialRevision}
 }
 // `exclusive(step)` runs one short publishing or deleting step alone with this save's writers.
 async function compact(id,{retain=()=>false,keepRecent=64,changeFloor,graceMs,dryRun,exclusive,signal}={}){
  const view=await head(id)
  if(!view)return null
  const current=view.state.chatRevision
  const needed=key=>{
   const revision=/^chat-revision:(\d+)$/.exec(key)
   if(revision)return Number(revision[1])>current-keepRecent||retain(Number(revision[1]))
   // Change records serve incremental reads over a recent window; rollback
   // reads back to its checkpoint, so the caller may extend the window.
   const change=/^chat-change:(\d+)$/.exec(key)
   return !change||Number(change[1])>Math.min(current-CHANGE_WINDOW,Number.isSafeInteger(changeFloor)?changeFloor:Infinity)
  }
  // Drop the index keys first: one small file per revision otherwise stays forever.
  const pruned=dryRun?{removed:0}:await pages.pruneEntries(id,needed,{exclusive})
  const result=await pages.sweep(id,{graceMs,dryRun,retainEntry:needed,exclusive,signal})
  return {...result,indexKeysRemoved:pruned.removed}
 }
 // Contiguous packs in read order for a fragmented current head; no lock while reading.
 async function relayout(id,options){return pages.relayout(id,options)}
 const scoped=fn=>(id,...args)=>pages.withSession(id,()=>fn(id,...args))
 return Object.freeze({compact:scoped(compact),relayout:scoped(relayout),readRetentionHeader:scoped(readRetentionHeader),patch:scoped(patch),read:scoped(read),readShared:scoped(readShared),readWindow:scoped(readWindow),readWorldSnapshot:scoped(readWorldSnapshot),openSnapshot:scoped(openSnapshot),readRecentSummaries:scoped(readRecentSummaries),readSettlementBase:scoped(readSettlementBase),readChangedSlice:scoped(readChangedSlice),readRevisionMetadata:scoped(readRevisionMetadata),readHelperContext:scoped(readHelperContext),readSlice:scoped(readSlice),readSessionState:scoped(readSessionState),readDisplayRuntimeState:scoped(readDisplayRuntimeState),readSceneImageState:scoped(readSceneImageState),version:scoped(version),create:scoped(create),write:scoped(write),withSession:(id,work)=>pages.withSession(id,work),close:id=>pages.close(id),closeAll:()=>pages.closeAll()})
}
