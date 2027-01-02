import { AsyncLocalStorage } from 'node:async_hooks'
import {copyJsonTree} from './copy-json-tree.js'
import {createHash} from 'node:crypto'
import {conversationReadLane,createConversationReadContext} from './conversation-read-lanes.js'
import {registerWeakMemoryTrimmer} from './memory-budget.js'

const fail=message=>Object.assign(new Error(message),{code:'STATE_DELTA_INVALID'})
// 一个子树整体小于这个字节数就不拆块了：直接内联在父节点的条目里。以前每个对象都要
// 一个 object 块 + 一个 bucket 块 + 每个键一条目，一局对话的状态就被拆成两千多块；
// 内联之后块数掉到 1/7，代价是改到内联区域时重写那一小块（≤ INLINE_BYTES）。
// 4 KB 是实测拐点：2 KB→4 KB 还降 17%，4 KB→8 KB 只降 5%，但每轮改写的放大反而更贵。
const INLINE_BYTES=4096
function remainingBudget(value,budget){
 if(budget<0)return budget
 if(value===null)return budget-4
 switch(typeof value){
  case 'string':return budget-(value.length+2)
  case 'boolean':return budget-(value?4:5)
  case 'number':return budget-1
 }
 if(Array.isArray(value)){
  budget-=2+(value.length>1?value.length-1:0)
  for(let i=0;i<value.length&&budget>=0;i++)budget=remainingBudget(value[i],budget)
  return budget
 }
 budget-=2
 let first=true
 for(const key in value){
  if(!Object.hasOwn(value,key))continue
  budget-=(first?0:1)+key.length+3
  first=false
  if(budget<0)return budget
  budget=remainingBudget(value[key],budget)
  if(budget<0)return budget
 }
 return budget
}
const fits=(value)=>{
 if(remainingBudget(value,INLINE_BYTES)<0)return false
 try{return JSON.stringify(value).length<=INLINE_BYTES}catch{return false}
}
const digest=key=>createHash('sha256').update(key).digest('hex')
const own=(value,key)=>Object.hasOwn(value,key)
function captureLossless(value,stack){
 if(value===null)return null
 switch(typeof value){
  case 'string':case 'boolean':return value
  case 'number':
   if(!Number.isFinite(value)||Object.is(value,-0))throw fail('Expected lossless JSON')
   return value
  default:
   if(typeof value!=='object')throw fail('Expected lossless JSON')
 }
 if(stack.has(value))throw fail('Expected lossless JSON')
 if(Object.getOwnPropertySymbols(value).length>0)throw fail('Expected lossless JSON')
 if(typeof value.toJSON==='function')throw fail('Expected lossless JSON')
 stack.add(value)
 try{
  if(Array.isArray(value)){
   if(Object.getPrototypeOf(value)!==Array.prototype)throw fail('Expected lossless JSON')
   const length=value.length,result=new Array(length)
   let ownCount=0
   for(const key in value){
    if(!own(value,key))continue
    ownCount++
   }
   if(ownCount!==length)throw fail('Expected lossless JSON')
   for(let index=0;index<length;index++){
    if(!own(value,index))throw fail('Expected lossless JSON')
    result[index]=captureLossless(value[index],stack)
   }
   return result
  }
  if(Object.getPrototypeOf(value)!==Object.prototype)throw fail('Expected lossless JSON')
  const result={}
  for(const key in value){
   if(!own(value,key))continue
   const child=captureLossless(value[key],stack)
   if(key==='__proto__')Object.defineProperty(result,key,{value:child,enumerable:true,writable:true,configurable:true})
   else result[key]=child
  }
  return result
 }finally{stack.delete(value)}
}
export function captureJson(value){return captureLossless(value,new Set())}
function pathParts(path){
 if(typeof path!=='string'||(path!==''&&!path.startsWith('/'))||/~(?:[^01]|$)/.test(path))throw fail('Invalid JSON pointer')
 return path===''?[]:path.slice(1).split('/').map(key=>key.replace(/~1/g,'/').replace(/~0/g,'~'))
}
function indexOf(key,length,append=false){
 if(append&&key==='-')return length
 if(!/^(0|[1-9]\d*)$/.test(key))throw fail('Invalid array index')
 const index=Number(key)
 if(!Number.isSafeInteger(index)||index<0||index>=length+(append?1:0))throw fail('Array index out of range')
 return index
}

/** Owned, bounded decoded values for immutable record references. */
function estimateJsonBytes(value) {
 if (value === null || value === undefined) return 8
 const kind = typeof value
 if (kind === 'string') return value.length * 2 + 4
 if (kind === 'number' || kind === 'boolean') return 16
 if (Array.isArray(value)) {
  let total = 4
  for (let i = 0; i < value.length; i++) total += estimateJsonBytes(value[i]) + 2
  return total
 }
 let total = 4
 for (const key in value) {
  if (!Object.hasOwn(value, key)) continue
  total += key.length * 2 + 8 + estimateJsonBytes(value[key])
 }
 return total
}

// A rollback walk repeatedly visits the same content-addressed message roots.
// Keep the temporary working set out of the foreground decoder's LRU.
const historyDecoder = new AsyncLocalStorage()
export async function withHistoryReads(work) {
 const scope = { cache: createDecodedJsonCache(40 * 1024 * 1024), heads: new Map() }
 try { return await historyDecoder.run(scope, work) }
 finally { scope.cache.clear(); scope.heads.clear(); scope.done = true }
}
export function historyReadScope() {
 const scope = historyDecoder.getStore()
 return scope?.done ? undefined : scope
}

export function createDecodedJsonCache(maxBytes = 0) {
 const state = { entries: new Map(), bytes: 0 }
 const { entries } = state
 const pending = new Map()
 registerWeakMemoryTrimmer(state, target => { target.entries.clear(); target.bytes = 0 })
 return {
  // Independent readers of one immutable reference share its in-flight decode; each gets its own copy
  // unless the caller opted into a store-owned private view (`detach: false`).
  // A foreground reader joining a background decode promotes that decode's remaining reads.
  async load(ref, operation, detach = true) {
   let work = pending.get(ref)
   if (!work) {
    const context=createConversationReadContext()
    work = {context,promise:context.run(()=>Promise.resolve().then(operation))}
    pending.set(ref, work)
   }else if(conversationReadLane()==='foreground')work.context.promote()
   try { const value = await work.promise; return detach ? copyJsonTree(value) : value }
   finally { if (pending.get(ref) === work) pending.delete(ref) }
  },
  get(ref) {
   const entry = entries.get(ref)
   if (entry) { entries.delete(ref); entries.set(ref, entry) }
   return entry
  },
  clear() {
   entries.clear()
   state.bytes = 0
  },
  // `owned`: the value is a decoder-owned tree no caller holds (callers get
  // copies), so it is kept as is and may share subtrees with other entries.
  remember(ref, value, owned = false) {
   if (!(maxBytes > 0) || conversationReadLane() === 'background') return
   // UTF-16 bytes of the JSON text. The decoded tree is usually smaller still
   // (V8 one-byte strings, subtrees shared between floors): a 50 MB JSON chat
   // measured 38 MB retained. The former 4x estimate counted that chat as
   // 200 MB, so it never fit and every read decoded it again from storage.
   const size = estimateJsonBytes(value) + 256
   if (size > maxBytes) return
   if (entries.has(ref)) { state.bytes -= entries.get(ref).size; entries.delete(ref) }
   while (entries.size && state.bytes + size > maxBytes) {
    const key = entries.keys().next().value; state.bytes -= entries.get(key).size; entries.delete(key)
   }
   entries.set(ref, { value: owned ? value : copyJsonTree(value), size }); state.bytes += size
  }
 }
}

// A shared decoder cache is valid only for one immutable reference namespace.
// Native storage uses content hashes; unrelated opaque-reference stores must
// retain the default private cache.
// shareSubtrees is for short-lived instances (one storage operation). Floors of a
// chat repeat most of their tree (variables, card state); with it each referenced
// subtree is built once per instance and shared inside the decoder-owned trees.
// Callers still receive detached copies by default. `detach:false` is reserved for
// an outer store that owns the only public copy boundary and keeps this tree private.
export function createIncrementalJsonState({read,write,decodedCacheBytes=0,decodedCache=createDecodedJsonCache(decodedCacheBytes),shareSubtrees=false,detach=true}){
 const rememberDecoded = (ref,value,owned) => decodedCache.remember(ref,value,owned)
 const subtrees=shareSubtrees?new Map():null
 function session(){
  const cache=new Map()
  return {get:async ref=>{if(!cache.has(ref))cache.set(ref,await read(ref));return cache.get(ref)},
   put:async node=>{const ref=await write(node);cache.set(ref,node);return ref}}
 }
 async function bucket(s,items,depth=0){
  if(items.length<=32||depth===64)return s.put({type:'bucket',items:items.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)})
  const groups={}
  for(const item of items)(groups[digest(item[0])[depth]]??=[]).push(item)
  const children={}
  for(const slot of Object.keys(groups).sort())children[slot]=await bucket(s,groups[slot],depth+1)
  return s.put({type:'branches',children})
 }
 async function lookup(s,ref,key,route=digest(key),depth=0){
  if(!ref)return undefined
  const node=await s.get(ref)
  if(node.type==='bucket')return node.items.find(item=>item[0]===key)
  if(node.type!=='branches'||depth>=64)throw fail('Corrupt state index')
  return lookup(s,node.children[route[depth]],key,route,depth+1)
 }
 async function change(s,ref,key,item,route=digest(key),depth=0){
  if(!ref)return item?bucket(s,[item],depth):null
  const node=await s.get(ref)
  if(node.type==='bucket'){
   const items=node.items.filter(entry=>entry[0]!==key)
   if(item)items.push(item)
   return items.length?bucket(s,items,depth):null
  }
  if(node.type!=='branches'||depth>=64)throw fail('Corrupt state index')
  const slot=route[depth],children={...node.children},next=await change(s,children[slot],key,item,route,depth+1)
  if(next)children[slot]=next;else delete children[slot]
  if(!Object.keys(children).length)return null
  return s.put({type:'branches',children:Object.fromEntries(Object.entries(children).sort(([a],[b])=>a<b?-1:a>b?1:0))})
 }
 async function entries(s,ref){
  if(!ref)return []
  const node=await s.get(ref)
  if(node.type==='bucket')return node.items
  if(node.type!=='branches')throw fail('Corrupt state index')
  const result=[]
  for(const child of Object.values(node.children))result.push(...await entries(s,child))
  return result
 }
 async function encode(s,value,{split=false}={}){
  if(value===null||typeof value!=='object'){
   return JSON.stringify(value).length<=128?{value}:{ref:await s.put({type:'scalar',value})}
  }
  if(!split&&fits(value))return {inline:copyJsonTree(value)}
  const items=[],array=Array.isArray(value),keys=Object.keys(value)
  for(let order=0;order<keys.length;order++)items.push([keys[order],await encode(s,value[keys[order]]),order])
  return {ref:await s.put({type:array?'array':'object',size:keys.length,nextOrder:keys.length,entries:items.length?await bucket(s,items):null})}
 }
 async function decode(s,link,cacheResult=true){
  if(own(link,'value'))return link.value
  if(own(link,'inline'))return detach?copyJsonTree(link.inline):link.inline
  const previous=decodedCache.get(link.ref)
  // With shared subtrees a nested result stays inside a decoder-owned tree.
  if(previous)return (subtrees&&!cacheResult)||!detach?previous.value:copyJsonTree(previous.value)
  if(subtrees&&!cacheResult){
   let work=subtrees.get(link.ref)
   if(!work){work=build(s,link);subtrees.set(link.ref,work);work.catch(()=>subtrees.delete(link.ref))}
   return work
  }
  // Budget only requested projections. Retaining every nested subtree repeats
  // the same large strings and evicts otherwise reusable resource snapshots.
  if(!cacheResult)return build(s,link)
  // Concurrent header/window/full readers share one in-flight projection. The decoded
  // tree is only ever handed out as copies (load), so the cache may keep it as is.
  return decodedCache.load(link.ref,async()=>{
   const value=await build(s,link)
   rememberDecoded(link.ref,value,true)
   return value
  },detach)
 }
 async function build(s,link){
  const node=await s.get(link.ref)
  if(node.type==='scalar')return node.value
  if(!['object','array'].includes(node.type))throw fail('Corrupt state value')
  const value=node.type==='array'?[]:{}
  // A copy: the index node is shared and immutable.
  for(const [key,child] of (await entries(s,node.entries)).slice().sort((a,b)=>a[2]-b[2])){
   Object.defineProperty(value,key,{value:await decode(s,child,false),enumerable:true,writable:true,configurable:true})
  }
  return value
 }
 async function locate(s,link,parts){
  for(const key of parts){
   if(own(link,'inline')){
    const value=link.inline
    if(value===null||typeof value!=='object')return undefined
    if(Array.isArray(value))indexOf(key,value.length)
    if(!own(value,key))return undefined
    const child=value[key]
    link=child===null||typeof child!=='object'?{value:child}:{inline:child}
    continue
   }
   if(!link.ref)return undefined
   const node=await s.get(link.ref)
   if(!['object','array'].includes(node.type))return undefined
   if(node.type==='array')indexOf(key,node.size)
   const item=await lookup(s,node.entries,key)
   if(!item)return undefined
   link=item[1]
  }
  return link
 }
 // 内联子树上的改写：在内存里改完再编码回去，块数不涨。
 function applyInMemory(value,parts,op){
  if(!parts.length){
   if(op.op==='remove')throw fail('Cannot remove root')
   if(op.op==='delta'){
    if(typeof value!=='number'||!Number.isFinite(value+op.value))throw fail('Delta requires a finite numeric target')
    const next=value+op.value
    return {root:next,leaf:next}
   }
   const next=copyJsonTree(op.value)
   return {root:next,leaf:next}
  }
  if(value===null||typeof value!=='object')throw fail('Missing parent object')
  const array=Array.isArray(value),[key,...rest]=parts
  if(array)indexOf(key,value.length,!rest.length&&op.op==='set')
  const normalized=array&&key==='-'?String(value.length):key
  const has=own(value,normalized)
  if(rest.length&&!has)throw fail('Missing parent path')
  if(!rest.length&&op.op==='remove'){
   if(!has)throw fail('Cannot remove missing path')
   if(array)value.splice(Number(normalized),1)
   else delete value[normalized]
   return {root:value,leaf:undefined}
  }
  if(!has&&op.op==='delta'&&!rest.length)throw fail('Delta target missing')
  const result=applyInMemory(has?value[normalized]:null,rest,op)
  value[normalized]=result.root
  return {root:value,leaf:result.leaf}
 }
 async function modify(s,link,parts,op){
  if(!parts.length){
   if(op.op==='remove')throw fail('Cannot remove root')
   let value=op.value
   if(op.op==='delta'){
    const previous=await decode(s,link)
    if(typeof previous!=='number'||!Number.isFinite(previous+value))throw fail('Delta requires a finite numeric target')
    value+=previous
   }
   // 根节点始终结构化：世界根被别人按 ref 引用，内联块没法当根用。
   return {link:await encode(s,value,{split:true}),value}
  }
  if(own(link,'inline')){
   const result=applyInMemory(copyJsonTree(link.inline),parts,op)
   return {link:await encode(s,result.root),value:result.leaf}
  }
  if(!link.ref)throw fail('Missing parent object')
  const node=await s.get(link.ref),[key,...rest]=parts
  if(!['object','array'].includes(node.type))throw fail('Missing parent object')
  if(node.type==='array')indexOf(key,node.size,!rest.length&&op.op==='set')
  const normalized=node.type==='array'&&key==='-'?String(node.size):key
  const item=await lookup(s,node.entries,normalized)
  if(rest.length&&!item)throw fail('Missing parent path')
  if(!rest.length&&op.op==='remove'){
   if(!item)throw fail('Cannot remove missing path')
   // Removing an array element shifts its suffix by JSON semantics. This is
   // explicitly proportional to the affected array, not unrelated variables.
   if(node.type==='array'){
    const array=await decode(s,link);array.splice(Number(normalized),1)
    return {link:await encode(s,array)}
   }
   return {link:{ref:await s.put({...node,size:node.size-1,entries:await change(s,node.entries,normalized,null)})}}
  }
  if(!item&&op.op==='delta'&&!rest.length)throw fail('Delta target missing')
  const result=await modify(s,item?.[1]??{value:null},rest,op)
  const next={...node,size:node.size+(item?0:1),nextOrder:node.nextOrder+(item?0:1),
   entries:await change(s,node.entries,normalized,[normalized,result.link,item?.[2]??node.nextOrder])}
  return {link:{ref:await s.put(next)},value:result.value}
 }
 async function create(value){
  const root=captureJson(value),encoded=await encode(session(),root,{split:true})
  return encoded.ref??write({type:'scalar',value:root})
 }
 // A record already decoded in the shared cache answers pointer and field reads
 // from memory, the same JSON the stored index would lead to, without walking it.
 function held(root){return typeof root==='string'?decodedCache.get(root)?.value:undefined}
 function out(value){return detach&&value!==null&&typeof value==='object'?copyJsonTree(value):value}
 // locate() over a decoded value: a missing member is undefined, an invalid array index throws.
 function at(value,parts){
  for(const key of parts){
   if(value===null||typeof value!=='object')return undefined
   if(Array.isArray(value))indexOf(key,value.length)
   if(!own(value,key))return undefined
   value=value[key]
  }
  return value
 }
 async function get(root,path=''){
  const parts=pathParts(path),record=held(root)
  if(record!==undefined)return out(at(record,parts))
  const s=session(),link=await locate(s,{ref:root},parts)
  return link?decode(s,link):undefined
 }
 // A container behind a link: its stored node, or an inline value read as one.
 async function container(s,link){
  if(own(link,'inline'))return link.inline!==null&&typeof link.inline==='object'?{type:Array.isArray(link.inline)?'array':'object',inline:link.inline}:undefined
  if(!link.ref)return undefined
  const node=await s.get(link.ref)
  return ['object','array'].includes(node.type)?node:undefined
 }
 async function members(s,node){
  if(node.inline)return Object.keys(node.inline).map(key=>{const child=node.inline[key];return [key,child!==null&&typeof child==='object'?{inline:child}:{value:child}]})
  return (await entries(s,node.entries)).slice().sort((a,b)=>a[2]-b[2])
 }
 // Selected members only (each path a pointer; `*` selects every member of a container), decoded
 // without the rest of their record. `omitted`: pointers left out of the selected subtrees, never read.
 async function getFields(root,paths,omitted=[]){
  const record=held(root)
  if(record!==undefined){
   // project() below over a decoded value; selected members stay shared until out() copies the result.
   const pick=(value,paths,omit)=>{
    const whole=paths.some(parts=>!parts.length)
    if(whole&&!omit.length)return value
    if(value===null||typeof value!=='object')return whole?value:undefined
    const selected=new Map(),result=Array.isArray(value)?[]:{}
    for(const [key,...rest] of paths){if(!selected.has(key))selected.set(key,[]);selected.get(key).push(rest)}
    const every=selected.get('*')
    for(const key of Object.keys(value)){
     const below=whole?[[]]:every?[...every,...(selected.get(key)||[])]:selected.get(key)
     if(!below)continue
     const skip=omit.filter(([first])=>first===key).map(([,...rest])=>rest)
     if(skip.some(rest=>!rest.length))continue
     const item=pick(value[key],below,skip)
     if(item!==undefined)Object.defineProperty(result,key,{value:item,enumerable:true,writable:true,configurable:true})
    }
    return whole||every||Object.keys(result).length?result:undefined
   }
   return out(pick(record,paths.map(pathParts),omitted.map(pathParts))??{})
  }
  const s=session()
  async function project(link,paths,omit){
   const whole=paths.some(parts=>!parts.length)
   if(whole&&!omit.length)return decode(s,link)
   const node=await container(s,link)
   if(!node)return whole?decode(s,link):undefined
   const selected=new Map(),value=node.type==='array'?[]:{}
   for(const [key,...rest] of paths){if(!selected.has(key))selected.set(key,[]);selected.get(key).push(rest)}
   const every=selected.get('*')
   if(!whole&&!every&&!node.inline){
    // 明确字段查询只按目标键 lookup，避免在共享 session 内把不相关的 bucket 全部读出。
    const found=[]
    for(const [key,below] of selected){
     const skip=omit.filter(([first])=>first===key).map(([,...rest])=>rest)
     if(skip.some(rest=>!rest.length))continue
     const entry=await lookup(s,node.entries,key)
     if(entry)found.push([entry[2],key,entry[1],below,skip])
    }
    found.sort((a,b)=>a[0]-b[0])
    for(const [,key,child,below,skip] of found){
     const item=await project(child,below,skip)
     if(item!==undefined)Object.defineProperty(value,key,{value:item,enumerable:true,writable:true,configurable:true})
    }
    return Object.keys(value).length?value:undefined
   }
   for(const [key,child] of await members(s,node)){
    const below=whole?[[]]:every?[...every,...(selected.get(key)||[])]:selected.get(key)
    if(!below)continue
    const skip=omit.filter(([first])=>first===key).map(([,...rest])=>rest)
    if(skip.some(rest=>!rest.length))continue
    const item=await project(child,below,skip)
    if(item!==undefined)Object.defineProperty(value,key,{value:item,enumerable:true,writable:true,configurable:true})
   }
   // Every member of an empty container is still a selection.
   return whole||every||Object.keys(value).length?value:undefined
  }
  return await project({ref:root},paths.map(pathParts),omitted.map(pathParts))??{}
 }
 async function apply(root,input){
  const operations=captureJson(input)
  if(!Array.isArray(operations))throw fail('Expected changes array')
  // Validate all operations before writing any prepared blocks.
  for(const op of operations){
   if(!op||!['set','remove','delta'].includes(op.op))throw fail('Unsupported change')
   pathParts(op.path)
   if(op.op!=='remove'&&!own(op,'value'))throw fail('Missing change value')
   if(op.op==='delta'&&(typeof op.value!=='number'||!Number.isFinite(op.value)))throw fail('Delta must be finite')
  }
  const s=session(),changes=[]
  let link={ref:root}
  for(const op of operations){
   const result=await modify(s,link,pathParts(op.path),op)
   link=result.link
   changes.push(op.op==='remove'?{op:'remove',path:op.path}:{op:'set',path:op.path,value:result.value})
  }
  const nextRoot=link.ref??await s.put({type:'scalar',value:link.value})
  return {baseRoot:root,nextRoot,changes}
 }
 async function calculate(root,callback){
  if(typeof callback!=='function')throw fail('Expected calculation function')
  let current=root,queue=Promise.resolve()
  const changes=[]
  const enqueue=fn=>{const task=queue.then(fn);queue=task;task.catch(()=>{});return task}
  const mutate=op=>enqueue(async()=>{const result=await apply(current,[op]);current=result.nextRoot;changes.push(...result.changes)})
  await callback(Object.freeze({get:path=>enqueue(()=>get(current,path)),
   set:(path,value)=>mutate({op:'set',path,value:captureJson(value)}),
   delta:(path,value)=>mutate({op:'delta',path,value}),remove:path=>mutate({op:'remove',path})}))
  await queue
  return {baseRoot:root,nextRoot:current,changes}
 }
 async function keys(root,path=''){
  const record=held(root)
  if(record!==undefined){
   const value=at(record,pathParts(path))
   if(value===null||typeof value!=='object')throw fail('Expected container')
   return Object.keys(value)
  }
  const s=session(),link=await locate(s,{ref:root},pathParts(path))
  if(link&&own(link,'inline')&&link.inline!==null&&typeof link.inline==='object')return Object.keys(link.inline)
  if(!link?.ref)throw fail('Expected container')
  const node=await s.get(link.ref)
  if(!['array','object'].includes(node.type))throw fail('Expected container')
  return (await entries(s,node.entries)).slice().sort((a,b)=>a[2]-b[2]).map(([key])=>key)
 }
 async function size(root,path=''){
  const record=held(root)
  if(record!==undefined){
   const value=at(record,pathParts(path))
   if(value===null||typeof value!=='object')throw fail('Expected container')
   return Array.isArray(value)?value.length:Object.keys(value).length
  }
  const s=session(),link=await locate(s,{ref:root},pathParts(path))
  if(link&&own(link,'inline')&&link.inline!==null&&typeof link.inline==='object')return Array.isArray(link.inline)?link.inline.length:Object.keys(link.inline).length
  if(!link?.ref)throw fail('Expected container')
  const node=await s.get(link.ref)
  if(!['array','object'].includes(node.type))throw fail('Expected container')
  return node.size
 }
 async function type(root,path=''){
  const record=held(root)
  if(record!==undefined){
   const value=at(record,pathParts(path))
   return value===undefined?undefined:value===null?'null':Array.isArray(value)?'array':typeof value
  }
  const s=session(),link=await locate(s,{ref:root},pathParts(path))
  if(!link)return undefined
  if(own(link,'value'))return link.value===null?'null':typeof link.value
  if(own(link,'inline'))return link.inline===null?'null':Array.isArray(link.inline)?'array':typeof link.inline
  const node=await s.get(link.ref)
  return node.type==='scalar'?(node.value===null?'null':typeof node.value):node.type
 }
 async function exportSnapshot(root){
  const s=session(),blocks=new Map()
  async function visit(ref){
   if(!ref||blocks.has(ref))return
   const node=await s.get(ref);blocks.set(ref,node)
   if(node.type==='object'||node.type==='array')await visit(node.entries)
   else if(node.type==='branches'){for(const child of Object.values(node.children))await visit(child)}
   else if(node.type==='bucket'){for(const [,link] of node.items)if(link.ref)await visit(link.ref)}
   else if(node.type!=='scalar')throw fail('Corrupt state snapshot')
  }
  await visit(root)
  return {version:1,root,blocks:[...blocks]}
 }
 async function importSnapshot(input){
  const snapshot=captureJson(input)
  if(snapshot?.version!==1||typeof snapshot.root!=='string'||!Array.isArray(snapshot.blocks))throw fail('Invalid state snapshot')
  const seen=new Set()
  for(const entry of snapshot.blocks){
   if(!Array.isArray(entry)||entry.length!==2||seen.has(entry[0]))throw fail('Invalid snapshot block')
   seen.add(entry[0])
   if(await write(entry[1])!==entry[0])throw fail('Snapshot checksum mismatch')
  }
  // A self-contained resync must not quietly rely on unrelated local blocks.
  const tree=createIncrementalJsonState({write,read:ref=>{if(!seen.has(ref))throw fail('Incomplete snapshot');return read(ref)}})
  await tree.get(snapshot.root)
  return snapshot.root
 }
 async function receive(root,input){
  const delta=captureJson(input)
  if(!delta||typeof delta.baseRoot!=='string'||typeof delta.nextRoot!=='string'||!Array.isArray(delta.changes))throw fail('Invalid state delta')
  if(root===delta.nextRoot)return root
  if(root!==delta.baseRoot)throw Object.assign(new Error('State delta requires its exact base'),{code:'STATE_DELTA_BASE_MISMATCH'})
  const result=await apply(root,delta.changes)
  if(result.nextRoot!==delta.nextRoot)throw fail('State delta result mismatch')
  return result.nextRoot
 }
 return Object.freeze({create,get,getFields,type,size,keys,apply,calculate,receive,exportSnapshot,importSnapshot})
}
