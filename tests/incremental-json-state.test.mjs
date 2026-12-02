import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createIncrementalJsonState, createDecodedJsonCache, captureJson } from '../tavern-plugin/lib/domain/incremental-json-state.js'
function fixture(){
 const blocks=new Map(),io=[]
 const adapter={write:async value=>{const json=JSON.stringify(value),ref=createHash('sha256').update(json).digest('hex');io.push({kind:'write',bytes:Buffer.byteLength(json)});blocks.set(ref,json);return ref},
  read:async ref=>{const json=blocks.get(ref);assert.ok(json,'missing block');io.push({kind:'read',bytes:Buffer.byteLength(json)});return JSON.parse(json)}}
 return {tree:createIncrementalJsonState(adapter),adapter,blocks,io}
}

test('resynchronization transfers exact immutable roots after history-dependent edits',async()=>{
 const source=fixture(),replica=fixture()
 const base=await source.tree.create({v:Object.fromEntries(Array.from({length:40},(_,i)=>['k'+i,i]))})
 const edited=await source.tree.apply(base,Array.from({length:20},(_,i)=>({op:'remove',path:'/v/k'+i})))
 const snapshot=JSON.parse(JSON.stringify(await source.tree.exportSnapshot(edited.nextRoot)))
 const root=await replica.tree.importSnapshot(snapshot)
 assert.equal(root,edited.nextRoot)
 assert.deepEqual(await replica.tree.get(root),await source.tree.get(root))
 const next=await source.tree.apply(root,[{op:'delta',path:'/v/k30',value:1}])
 assert.equal(await replica.tree.receive(root,next),next.nextRoot)
 await assert.rejects(replica.tree.importSnapshot({...snapshot,blocks:snapshot.blocks.slice(1)}),/Incomplete/)
 const bad=structuredClone(snapshot);bad.blocks[0][1].size=999
 await assert.rejects(replica.tree.importSnapshot(bad),/checksum/)
})

test('decodedCache.load respects detach=false while keeping detach=true isolated across concurrent callers', async () => {
 const { adapter } = fixture()
 const decodedCache = createDecodedJsonCache(1024 * 1024)
 const sharedTree = createIncrementalJsonState({ ...adapter, decodedCache, shareSubtrees: true, detach: false })
 const detachedTree = createIncrementalJsonState({ ...adapter, decodedCache, shareSubtrees: true, detach: true })
 const root = await sharedTree.create({ nested: { label: 'orig', count: 1 }, payload: 'p'.repeat(5000) })
 // 并发冷读：detach:false 共享缓存对象不做多余深拷贝，detach:true 仍获得独立副本。
 const [sharedA, detachedA] = await Promise.all([sharedTree.get(root), detachedTree.get(root)])
 const sharedB = await sharedTree.get(root)
 assert.equal(sharedA, sharedB, 'detach=false 冷读与热读应共享同一缓存根对象')
 assert.notEqual(detachedA, sharedA, 'detach=true 必须返回独立副本')
 detachedA.nested.count = 999
 assert.equal(sharedA.nested.count, 1, '修改 detached 副本不得污染共享缓存')
})

test('captureJson enforces strict lossless JSON semantics without stringify round-trip', () => {
 const valid = { a: 1, b: '中文', c: [true, false, null, 0, { nested: [] }] }
 const protoObj = JSON.parse('{"__proto__": {"ok": 1}}')
 assert.deepEqual(captureJson(valid), valid)
 assert.notEqual(captureJson(valid), valid)
 assert.equal(Object.hasOwn(captureJson(protoObj), '__proto__'), true)

 const sparse = [1, , 3]
 const extraPropArr = Object.assign([1], { extra: 2 })
 const withSym = { [Symbol('s')]: 1 }
 const cyclic = {}; cyclic.self = cyclic
 const withToJson = { toJSON() { return 1 } }
 for (const invalid of [
  undefined, NaN, Infinity, -Infinity, -0, 1n, () => {}, Symbol('x'),
  { a: undefined }, sparse, extraPropArr, withSym, cyclic, withToJson,
  new Date(), Object.create(null), new Map(), new Set()
 ]) {
  assert.throws(() => captureJson(invalid), { code: 'STATE_DELTA_INVALID' })
 }
})
// A stage playback node list: many small objects and one-element reference arrays.
