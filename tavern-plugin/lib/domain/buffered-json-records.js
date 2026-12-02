import {recordBlock} from './conversation-page-store.js'
import {createIncrementalJsonState} from './incremental-json-state.js'
import {copyJsonTree} from './copy-json-tree.js'

/** One transaction's private JSON tree builder. Intermediate roots never escape
 * to disk. Flush only nodes reachable from the roots that the head will publish.
 * A failed transaction can leave immutable orphans, never a partial active head.
 */
export function createBufferedJsonRecords({read,writeMany}){
 const pending=new Map(),loaded=new Map()
 const tree=createIncrementalJsonState({
  async read(ref){
   if(pending.has(ref))return copyJsonTree(pending.get(ref))
   if(!loaded.has(ref))loaded.set(ref,await read(ref))
   return copyJsonTree(loaded.get(ref))
  },
  async write(value){
   const {ref}=recordBlock(value)
   if(!pending.has(ref))pending.set(ref,copyJsonTree(value))
   return ref
  }
 })
 function collect(roots){
  const selected=new Map()
  function visit(ref){
   if(!pending.has(ref)||selected.has(ref))return
   const value=pending.get(ref)
   selected.set(ref,value)
   if(value.type==='object'||value.type==='array')visit(value.entries)
   else if(value.type==='branches')Object.values(value.children).forEach(visit)
   else if(value.type==='bucket')value.items.forEach(([,link])=>{if(link.ref)visit(link.ref)})
   else if(value.type!=='scalar')throw Error('Invalid buffered JSON tree node')
  }
  roots.forEach(visit)
  return {values:[...selected.values()],refs:[...selected.keys()]}
 }
 async function flush(roots){
  const {values,refs}=collect(roots)
  // refs come from the store's own record encoding (recordBlock); the store reuses them
  // rather than hashing every record again and comparing.
  await writeMany(values,refs)
 }
 return Object.freeze({tree,flush,collect})
}
