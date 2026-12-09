import {recordBlock} from './conversation-page-store.js'
import {createIncrementalJsonState} from './incremental-json-state.js'

/** One transaction's private JSON tree builder. Intermediate roots never escape
 * to disk. Flush only nodes reachable from the roots that the head will publish.
 * A failed transaction can leave immutable orphans, never a partial active head.
 */
export function createBufferedJsonRecords({read,writeMany}){
 const pending=new Map(),loaded=new Map()
 const tree=createIncrementalJsonState({
  async read(ref){
   const staged=pending.get(ref)
   if(staged)return staged.value
   if(!loaded.has(ref))loaded.set(ref,await read(ref))
   return loaded.get(ref)
  },
  async write(value){
   const {ref,bytes}=recordBlock(value)
   if(!pending.has(ref))pending.set(ref,{value,bytes})
   return ref
  }
 })
 function collect(roots){
  const selected=new Map()
  function visit(ref){
   const staged=pending.get(ref)
   if(!staged||selected.has(ref))return
   const value=staged.value
   selected.set(ref,staged)
   if(value.type==='object'||value.type==='array')visit(value.entries)
   else if(value.type==='branches')Object.values(value.children).forEach(visit)
   else if(value.type==='bucket')value.items.forEach(([,link])=>{if(link.ref)visit(link.ref)})
   else if(value.type!=='scalar')throw Error('Invalid buffered JSON tree node')
  }
  roots.forEach(visit)
  const values=[],refs=[],bytes=[]
  for(const [ref,staged] of selected){refs.push(ref);values.push(staged.value);bytes.push(staged.bytes)}
  return {values,refs,bytes}
 }
 async function flush(roots){
  const {values,refs,bytes}=collect(roots)
  // refs and bytes come from the store's own record encoding (recordBlock); the store reuses
  // them rather than stringifying and hashing every record again.
  await writeMany(values,refs,bytes)
 }
 return Object.freeze({tree,flush,collect})
}
