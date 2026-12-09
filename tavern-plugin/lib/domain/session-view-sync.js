import { randomUUID } from 'node:crypto'
import { createIndexedArrayApi } from './indexed-array.js'
import { createImmutableTurnFields, immutableTurnFieldChanges, isImmutableJson, immutableArrayChanges, isImmutableOrderedArray, immutableOrderedChanges } from './freeze-json.js'

const HASH_F64 = new Float64Array(1)
const HASH_I32 = new Int32Array(HASH_F64.buffer)
let HASH_STACK = new Int32Array(512)

function ensureStack(slot) {
  if (slot + 4 <= HASH_STACK.length) return
  const next = new Int32Array(Math.max(HASH_STACK.length * 2, slot + 64))
  next.set(HASH_STACK)
  HASH_STACK = next
}

function hashStrPair(text, seed1, seed2) {
  let h1 = seed1 | 0
  let h2 = seed2 | 0
  const len = text.length
  let i = 0
  const even = len & ~1
  while (i < even) {
    const w = text.charCodeAt(i) | (text.charCodeAt(i + 1) << 16)
    h1 = Math.imul(h1 ^ w, 0x01000193)
    h2 = Math.imul((h2 + w) | 0, 0x85ebca6b) ^ (h1 >>> 13)
    i += 2
  }
  if (i < len) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul((h2 + c) | 0, 0x85ebca6b) ^ (h1 >>> 13)
  }
  h1 = Math.imul(h1 ^ len, 0x85ebca6b)
  h2 = Math.imul(h2 ^ (len + 1), 0xc2b2ae35)
  h1 ^= h2 >>> 16; h1 = Math.imul(h1, 0x85ebca6b)
  h2 ^= h1 >>> 15; h2 = Math.imul(h2, 0xc2b2ae35)
  HASH_STACK[0] = h1
  HASH_STACK[1] = h2
}

function finishHex(h1, h2) {
  h1 ^= h2 >>> 16; h1 = Math.imul(h1, 0x85ebca6b)
  h2 ^= h1 >>> 15; h2 = Math.imul(h2, 0xc2b2ae35)
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}

// Reader cursors retain fingerprints only; never retain another full chat snapshot.
export function createSessionViewSync({ maxReaders = 32 } = {}) {
  const readers = new Map()
  const fieldHashes = createImmutableTurnFields()
  const messageHashes = createIndexedArrayApi()
  // Two-generation WeakMap for structural Merkle hashing over frozen subtrees:
  // shared subtrees across floors are hashed once instead of JSON.stringify-ing
  // hundreds of MB of repeated variables on cold view reads, and V8 WeakMap
  // metadata stays bounded across revisions.
  let immutableHashes = new WeakMap(), previousHashes = new WeakMap(), hashCount = 0, hashDepth = 0
  function hashNodeInto(value, slot) {
    if (value === null) {
      HASH_STACK[slot] = 0x11111111
      HASH_STACK[slot + 1] = 0x22222222
      return
    }
    const kind = typeof value
    if (kind === 'string') {
      hashStrPair(value, 0x53747231, 0x9e3779b1)
      HASH_STACK[slot] = HASH_STACK[0]
      HASH_STACK[slot + 1] = HASH_STACK[1]
      return
    }
    if (kind === 'number') {
      if (!Number.isFinite(value)) {
        HASH_STACK[slot] = 0x11111111
        HASH_STACK[slot + 1] = 0x22222222
        return
      }
      HASH_F64[0] = value === 0 ? 0 : value
      const lo = HASH_I32[0], hi = HASH_I32[1]
      HASH_STACK[slot] = Math.imul(0x6e756d31 ^ lo, 0x85ebca6b) ^ hi
      HASH_STACK[slot + 1] = Math.imul(0x6e756d32 ^ hi, 0xc2b2ae35) ^ lo
      return
    }
    if (kind === 'boolean') {
      HASH_STACK[slot] = value ? 0x33333333 : 0x44444444
      HASH_STACK[slot + 1] = value ? 0x55555555 : 0x66666666
      return
    }
    if (kind !== 'object') {
      HASH_STACK[slot] = 0x77777777
      HASH_STACK[slot + 1] = 0x88888888
      return
    }
    const imm = isImmutableJson(value)
    if (imm) {
      let cached = immutableHashes.get(value)
      if (cached !== undefined) {
        HASH_STACK[slot] = cached[0]
        HASH_STACK[slot + 1] = cached[1]
        return
      }
      cached = previousHashes.get(value)
      if (cached !== undefined) {
        immutableHashes.set(value, cached)
        hashCount++
        HASH_STACK[slot] = cached[0]
        HASH_STACK[slot + 1] = cached[1]
        return
      }
      if (hashDepth === 0 && hashCount > (1 << 18)) {
        previousHashes = immutableHashes
        immutableHashes = new WeakMap()
        hashCount = 0
      }
    }
    if (typeof value.toJSON === 'function') {
      hashStrPair(String(JSON.stringify(value)), 0x4a534f4e, 0x27d4eb2d)
      const r1 = HASH_STACK[0], r2 = HASH_STACK[1]
      HASH_STACK[slot] = r1
      HASH_STACK[slot + 1] = r2
      if (imm) { immutableHashes.set(value, [r1, r2]); hashCount++ }
      return
    }
    const childSlot = slot + 2
    ensureStack(childSlot)
    let h1 = 0x811c9dc5 | 0
    let h2 = 0x9e3779b1 | 0
    hashDepth++
    try {
      if (Array.isArray(value)) {
        const len = value.length
        h1 = Math.imul(h1 ^ (0x41000000 ^ len), 0x01000193)
        h2 = Math.imul((h2 + len) | 0, 0x85ebca6b)
        for (let i = 0; i < len; i++) {
          const child = value[i]
          if (child === undefined || typeof child === 'function' || typeof child === 'symbol') {
            h1 = Math.imul(h1 ^ 0x11111111, 0x01000193)
            h2 = Math.imul((h2 + 0x22222222) | 0, 0x85ebca6b)
          } else {
            hashNodeInto(child, childSlot)
            const c1 = HASH_STACK[childSlot], c2 = HASH_STACK[childSlot + 1]
            h1 = Math.imul(h1 ^ c1, 0x01000193) ^ (c2 >>> 11)
            h2 = Math.imul((h2 + c2) | 0, 0x85ebca6b) ^ (c1 >>> 13)
          }
        }
      } else {
        h1 = Math.imul(h1 ^ 0x4f000000, 0x01000193)
        for (const key in value) {
          if (!Object.hasOwn(value, key)) continue
          const child = value[key]
          if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue
          hashStrPair(key, 0x4b455931, 0x165667b1)
          const k1 = HASH_STACK[0], k2 = HASH_STACK[1]
          h1 = Math.imul(h1 ^ k1, 0x01000193)
          h2 = Math.imul((h2 + k2) | 0, 0x85ebca6b)
          hashNodeInto(child, childSlot)
          const c1 = HASH_STACK[childSlot], c2 = HASH_STACK[childSlot + 1]
          h1 = Math.imul(h1 ^ c1, 0x01000193) ^ (c2 >>> 11)
          h2 = Math.imul((h2 + c2) | 0, 0x85ebca6b) ^ (c1 >>> 13)
        }
      }
    } finally { hashDepth-- }
    h1 ^= h2 >>> 16; h1 = Math.imul(h1, 0x85ebca6b)
    h2 ^= h1 >>> 15; h2 = Math.imul(h2, 0xc2b2ae35)
    HASH_STACK[slot] = h1
    HASH_STACK[slot + 1] = h2
    if (imm) { immutableHashes.set(value, [h1, h2]); hashCount++ }
  }
  function hashValue(value) {
    if (value === null) return 'n'
    switch (typeof value) {
      case 'string': {
        if (value.length <= 256) return 's:' + value.length + ':' + value
        hashStrPair(value, 0x53747231, 0x9e3779b1)
        return 'S:' + value.length + ':' + finishHex(HASH_STACK[0], HASH_STACK[1])
      }
      case 'number': return 'd:' + (Number.isFinite(value) ? (Object.is(value, -0) ? '0' : String(value)) : 'null')
      case 'boolean': return value ? 't' : 'f'
      case 'undefined': return 'u'
      default: if (typeof value !== 'object') return 'u'
    }
    hashNodeInto(value, 2)
    return 'H:' + finishHex(HASH_STACK[2], HASH_STACK[3])
  }
  function parts(view, keyedReceipts) {
    const result = new Map()
    function add(path, value) {
      if (value === undefined) return
      const key = JSON.stringify(path)
      result.set(key, { path, value, hash: hashValue(value) })
    }
    for (const [key, value] of Object.entries(view || {})) {
      if(keyedReceipts && key==='mvuReceipts')continue
      if (['replyProjections','mvuReceipts'].includes(key) && Array.isArray(value)) {
        add([key, 'length'], value.length)
        // Row hashes are retained separately, like Helper messages.
      } else if (['inputSources', 'inputTemplateDisplays', 'regeneratedDshTurns', 'transcriptTurns', 'userInputEdits'].includes(key) && value && typeof value === 'object') {
        add([key], {})
      } else if (key === 'tavernHelper' && value && typeof value === 'object') {
        add([key], {})
        for (const [field, item] of Object.entries(value)) {
          if (key === 'tavernHelper' && field === 'messages' && Array.isArray(item)) {
            add([key, field, 'length'], item.length)
            // Per-floor hashes live in a persistent index, outside the small header map.
            // A trusted dirty set covers edits; append/truncation are explicit.
          } else add([key, field], item)
        }
      } else add([key], value)
    }
    return result
  }
  function synchronize(sessionId, view, cursor, options = {}) {
    if (view === null) return { view: null, viewCursor: null }
    const previous = readers.get(cursor)
    const dirtyMessageIndices = options.dirtyMessageIndices instanceof Set ? options.dirtyMessageIndices : null
    let base = previous?.sessionId === sessionId ? previous : null
    const keyedReceipts=options.receiptSync===1 && isImmutableOrderedArray(view?.mvuReceipts)
    const viewKey = typeof options.viewKey === 'string' && options.viewKey !== '' ? options.viewKey : undefined
    // 同一只读缓存快照且游标一致时直接返回空增量，跳过整份视图的 JSON 序列化与 SHA-256。
    if (viewKey && base && base.viewKey === viewKey && Boolean(base.receiptSync) === keyedReceipts) {
      const nextCursor = randomUUID()
      readers.set(nextCursor, {
        ...base,
        revision: Number.isSafeInteger(options.revision) ? options.revision : base.revision
      })
      while (readers.size > maxReaders) readers.delete(readers.keys().next().value)
      return {
        viewCursor: nextCursor,
        viewDelta: {
          baseCursor: cursor,
          set: [],
          remove: [],
          ...(keyedReceipts ? { receiptDelta: { set: [], remove: [] } } : {})
        }
      }
    }
    const keyedChanges=keyedReceipts && base?.receiptSync ? immutableOrderedChanges(base.receiptSource?.deref(),view.mvuReceipts) : null
    if(Boolean(base?.receiptSync)!==keyedReceipts || keyedReceipts && base && !keyedChanges)base=null
    const current = parts(view,keyedReceipts)
    const inputFields = new Map(), inputSet = [], inputRemove = []
    for (const field of ['inputSources','inputTemplateDisplays','regeneratedDshTurns','transcriptTurns','userInputEdits']) {
      const value=view[field], old=base?.inputFields?.get(field)
      if(isImmutableJson(value) && old?.source?.deref()===value){inputFields.set(field,old);continue}
      const changed=old && immutableTurnFieldChanges(old.source?.deref(),value)
      if(changed){
        const sets=[],removes=[]
        for(const entry of changed){
          if(entry.after===undefined){removes.push(entry.key);if(Object.hasOwn(old.hashes,entry.key))inputRemove.push([field,entry.key])}
          else {const hash=hashValue(entry.after);sets.push([entry.key,hash]);if(old.hashes[entry.key]!==hash)inputSet.push([[field,entry.key],entry.after])}
        }
        inputFields.set(field,{hashes:fieldHashes.update(old.hashes,sets,removes),source:new WeakRef(value)})
        continue
      }
      const hashes=Object.create(null)
      if(value && typeof value==='object')for(const [key,item] of Object.entries(value)){
        if(item===undefined)continue
        const hash=hashValue(item);hashes[key]=hash
        if(old?.hashes[key]!==hash)inputSet.push([[field,key],item])
      }
      if(old)for(const key of Object.keys(old.hashes))if(!Object.hasOwn(hashes,key))inputRemove.push([field,key])
      inputFields.set(field,{hashes:fieldHashes.from(hashes),source:isImmutableJson(value)?new WeakRef(value):undefined})
    }
    const messages = view?.tavernHelper?.messages, replies = view?.replyProjections
    const receipts=view?.mvuReceipts
    const receiptChanges=keyedReceipts ? null : immutableArrayChanges(base?.receiptSource?.deref(),receipts)
    const replyChanges = immutableArrayChanges(base?.replySource?.deref(),replies)
    const sameReplies = isImmutableJson(replies) && base?.replySource?.deref() === replies
    const arrays = [
      // Storage deltas cannot describe hydration: an unchanged old floor may
      // still be a placeholder in this reader's transport baseline.
      {path:['tavernHelper','messages'],value:messages,previous:base?.messageHashes,dirty:base?.messagesPending || view?.tavernHelper?.messagesPending ? null : dirtyMessageIndices},
      {path:['replyProjections'],value:replies,previous:base?.replyHashes,dirty:replyChanges ? new Set(replyChanges) : sameReplies ? new Set() : null},
      ...keyedReceipts ? [] : [{path:['mvuReceipts'],value:receipts,previous:base?.receiptHashes,dirty:receiptChanges ? new Set(receiptChanges) : null}]
    ]
    const messageSet = [], messageRemove = []
    for (const field of arrays) {
      if (Array.isArray(field.value)) {
        const canReuse = field.previous && field.dirty
        const indices = canReuse ? new Set(field.dirty) : new Set(field.value.keys())
        if (canReuse) for (let i=field.previous.length;i<field.value.length;i++) indices.add(i)
        const updates=[]
        for (const index of indices) {
          if (!Number.isSafeInteger(index) || index<0 || index>=field.value.length) continue
          const value=field.value[index],hash=hashValue(value)
          updates.push([index,hash])
          if (!field.previous || field.previous[index]!==hash) messageSet.push([[...field.path,index],value])
        }
        field.next=messageHashes.update(canReuse ? field.previous : [],updates,field.value.length)
      }
      if (field.previous) {
        const length=Array.isArray(field.value) ? field.value.length : 0
        for(let i=length;i<field.previous.length;i++) messageRemove.push([...field.path,i])
      }
    }
    const nextCursor = randomUUID()
    const hashes = new Map()
    for (const [key, item] of current) hashes.set(key, item.hash)
    readers.set(nextCursor, {
      sessionId,
      hashes,
      inputFields,
      messageHashes: arrays[0].next,
      messagesPending: Boolean(view?.tavernHelper?.messagesPending),
      replyHashes: arrays[1].next,
      receiptHashes: arrays[2]?.next,
      receiptSync: keyedReceipts,
      receiptSource: isImmutableJson(receipts) ? new WeakRef(receipts) : undefined,
      replySource: isImmutableJson(replies) ? new WeakRef(replies) : undefined,
      viewKey,
      revision: Number.isSafeInteger(options.revision) ? options.revision : previous?.revision
    })
    while (readers.size > maxReaders) readers.delete(readers.keys().next().value)
    if (!base) return { view, viewCursor: nextCursor, ...(keyedReceipts ? {receiptSync:1} : {}) }
    const set = [], remove = [...messageRemove,...inputRemove]
    for (const [key, item] of current) {
      if (previous.hashes.get(key) === item.hash) continue
      set.push([item.path, item.value])
    }
    for (const key of previous.hashes.keys()) if (!current.has(key)) remove.push(JSON.parse(key))
    for (const entry of inputSet) set.push(entry)
    for (const entry of messageSet) set.push(entry)
    return { viewCursor: nextCursor, viewDelta: { baseCursor: cursor, set, remove, ...(keyedReceipts ? {receiptDelta:{set:keyedChanges.filter(row=>row.after!==undefined).map(row=>row.after),remove:keyedChanges.filter(row=>row.after===undefined).map(row=>row.key)}} : {}) } }
  }
  synchronize.peek = function peek(cursor) {
    return readers.get(cursor) || null
  }
  return synchronize
}
