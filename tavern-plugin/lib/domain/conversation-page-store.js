import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, opendir, readFile, readdir, rename, rm, link, stat, unlink, utimes } from 'node:fs/promises'
import path from 'node:path'
import { channel } from 'node:diagnostics_channel'
import { performance } from 'node:perf_hooks'
import { createDurableFilePromotion } from '../durable-file-promotion.js'
import { normalizeJsonCopy } from './copy-json-tree.js'
import { createConversationReadLanes, conversationReadLane } from './conversation-read-lanes.js'
import { createConversationSqliteBackend, SQLITE_FORMAT } from './conversation-sqlite-store.js'
import { isMobileRuntime } from './mobile-runtime.js'
import { registerWeakMemoryTrimmer } from './memory-budget.js'

// The format marker of a new, unpublished SQLite chat is constant. Reuse
// only that choice while restoring its history. Heads still come from SQLite.
const activeImport = new AsyncLocalStorage()
export async function withNewChatImport(dir, work) {
  const scope = { dir: path.resolve(dir), sqlite: false }
  try { return await activeImport.run(scope, work) }
  finally { scope.dir = null }
}
function importingSqlite(dir) {
  const scope = activeImport.getStore()
  return scope?.dir === dir && scope.sqlite
}

const readMetrics = channel('dsh.chat.read')

const PAGE_SIZE = 64, FANOUT = 32, FORMAT = 1, POINTER_FORMAT = 2
const PACK_BYTES = 64 * 1024, PACK_ENTRIES = 256
const RELAYOUT_RATIO = 2, RELAYOUT_MIN_EXCESS = 64, RELAYOUT_YIELD_MS = 200, RELAYOUT_STEP_MS = 300, RELAYOUT_LINK_BATCH = 1024
const SWEEP_PARALLEL = 16, SWEEP_LIST_BATCH = 4096
const HEX64 = /^[a-f0-9]{64}$/, HEX2 = /^[a-f0-9]{2}$/
const LINK_UNSUPPORTED = new Set(['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'])
const BLOCK_PACK = Buffer.from('{"kind":"block-pack-v1","records":[')
const RECORD_PACK = Buffer.from('{"kind":"record-pack-v1","records":[')
const QUOTE = 0x22, BACKSLASH = 0x5c

const noopIO = () => {}
const readablePointer = format => format === 1 || format === POINTER_FORMAT || format === SQLITE_FORMAT
const hash = value => createHash('sha256').update(value).digest('hex')
const copy = value => normalizeJsonCopy(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min
const conflict = () => Object.assign(new Error('Conversation revision conflict'), { code: 'CONVERSATION_CONFLICT' })
const blockOf = (packKind, item) => (packKind === 'block-pack-v1' ? item : { kind: 'record', value: item })

// Syncing every touched directory per commit is slow on mobile; relaxed windows defer and deduplicate fsyncs.
let relaxedDepth = 0
const relaxedDirectories = new Set()

async function runPool(items, concurrency, work) {
  if (!items.length) return
  let index = 0
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) await work(items[index++])
  }))
  const failed = results.find(r => r.status === 'rejected')
  if (failed) throw failed.reason
}

async function writeFileAtomic(target, bytes) {
  const staging = `${target}.staging-${randomUUID()}`
  let handle
  try {
    handle = await open(staging, 'wx')
    await handle.writeFile(bytes)
    await handle.sync()
    await handle.close()
    handle = null
    await rename(staging, target)
  } finally {
    if (handle) await handle.close()
    await rm(staging, { force: true })
  }
}

async function fsyncDirectoryRaw(dir) {
  if (process.platform === 'win32') return
  const handle = await open(dir, 'r')
  try { await handle.sync() }
  catch (error) { if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes(error.code)) throw error }
  finally { await handle.close() }
}

export function beginRelaxedSync() { relaxedDepth += 1 }
export function relaxedSyncPending() { return relaxedDirectories.size }
export async function endRelaxedSync() {
  if (relaxedDepth > 0) relaxedDepth -= 1
  if (relaxedDepth > 0) return
  const dirs = [...relaxedDirectories].sort((a, b) => b.length - a.length)
  relaxedDirectories.clear()
  await runPool(dirs, 8, fsyncDirectoryRaw)
}

export function recordBlock(value) {
  const bytes = JSON.stringify({ kind: 'record', value })
  return { bytes, ref: hash(bytes) }
}

export const RELAYOUT_COLD_VISITS = RELAYOUT_RATIO * RELAYOUT_MIN_EXCESS
export const supportsIndependentFiles = true

export function blockVisits(reads = []) {
  const visits = new Map()
  for (const { key, count } of reads) {
    const [name, chatId] = key.split(':')
    if (name === 'chat.block' && chatId) visits.set(chatId, (visits.get(chatId) || 0) + count)
  }
  return visits
}

// End offset of the JSON value starting at `start` (UTF-8 structural bytes are ASCII).
function jsonValueEnd(buffer, start) {
  let depth = 0, i = start
  while (i < buffer.length) {
    const c = buffer[i]
    if (c === QUOTE) {
      let q = i + 1
      for (;;) {
        q = buffer.indexOf(QUOTE, q)
        if (q < 0) return -1
        let slashes = 0
        while (buffer[q - 1 - slashes] === BACKSLASH) slashes++
        if (slashes % 2 === 0) break
        q++
      }
      i = q + 1
      if (!depth) return i
      continue
    }
    if (c === 0x7b || c === 0x5b) depth++
    else if (c === 0x7d || c === 0x5d) { if (!depth) return i; if (--depth === 0) return i + 1 }
    else if (!depth && c === 0x2c) return i
    i++
  }
  return -1
}

// Entry offsets of a pack file as [[ref, start, end]], or undefined for malformed packs.
function packOffsets(buffer) {
  const blocks = buffer.subarray(0, BLOCK_PACK.length).equals(BLOCK_PACK)
  if (!blocks && !buffer.subarray(0, RECORD_PACK.length).equals(RECORD_PACK)) return undefined
  const offsets = [], seen = new Set()
  let i = blocks ? BLOCK_PACK.length : RECORD_PACK.length
  for (;;) {
    if (buffer[i] !== 0x5b || buffer[i + 1] !== QUOTE || buffer[i + 66] !== QUOTE || buffer[i + 67] !== 0x2c) return undefined
    const ref = buffer.toString('latin1', i + 2, i + 66), start = i + 68, end = jsonValueEnd(buffer, start)
    if (end < 0 || buffer[end] !== 0x5d || seen.has(ref) || offsets.length >= PACK_ENTRIES) return undefined
    seen.add(ref); offsets.push([ref, start, end]); i = end + 1
    if (buffer[i] === 0x2c) { i++; continue }
    return buffer[i] === 0x5d && buffer[i + 1] === 0x7d && i + 2 === buffer.length ? { blocks, offsets } : undefined
  }
}

function decodeEntry(entry) {
  const value = JSON.parse(entry.raw.toString('utf8', entry.start, entry.end))
  const block = entry.blocks ? value : { kind: 'record', value }
  if (!record(block) || typeof block.kind !== 'string') throw Error('Invalid immutable block')
  return block
}

function hexRefs(value, out = []) {
  if (typeof value === 'string') { if (HEX64.test(value)) out.push(value) }
  else if (Array.isArray(value)) for (const item of value) hexRefs(item, out)
  else if (record(value)) for (const item of Object.values(value)) hexRefs(item, out)
  return out
}

function packer(flush, maxEntries = PACK_ENTRIES) {
  let group = [], groupBytes = 64, index = 0
  return {
    async add(entry, size) {
      if (group.length && (groupBytes + size > PACK_BYTES || group.length >= maxEntries)) {
        await flush(group, index++)
        group = []; groupBytes = 64
      }
      group.push(entry); groupBytes += size
      return index
    },
    async end() { if (group.length) await flush(group, index++) }
  }
}

async function writePackFile(packDir, records) {
  const bytes = JSON.stringify({ kind: 'block-pack-v1', records })
  const target = path.join(packDir, hash(bytes) + '.json')
  await writeFileAtomic(target, bytes)
  return { target, byteLength: Buffer.byteLength(bytes) }
}

function parseHeadPointer(bytes) {
  const pointer = JSON.parse(bytes)
  if (!readablePointer(pointer.format)) throw Error('Unsupported conversation format')
  return pointer
}

export function createConversationPageStore({ root, onIO = noopIO, linkFile = link, unlinkFile = unlink, format = POINTER_FORMAT, keepOpenMs = 0 } = {}) {
  const assertFormat = value => {
    if (value !== POINTER_FORMAT && value !== SQLITE_FORMAT) throw Error('Unsupported conversation storage format')
    return value
  }
  const newFormat = async () => assertFormat(typeof format === 'function' ? await format() : format)
  if (typeof format !== 'function') assertFormat(format)
  if (!root) throw Error('Conversation store requires root')
  root = path.resolve(root)
  const independentFiles = process.env.DSH_STORAGE_COPY_ONLY === '1'
  const sqlite = createConversationSqliteBackend({ onIO, keepOpenMs })
  const promotion = createDurableFilePromotion()
  const removing = new Map(), reusing = new Map()

  async function reusingName(file, work) {
    while (removing.has(file)) await removing.get(file).catch(() => {})
    reusing.set(file, (reusing.get(file) || 0) + 1)
    try { return await work() }
    finally {
      const left = reusing.get(file) - 1
      if (left) reusing.set(file, left); else reusing.delete(file)
    }
  }

  const packedLimit = (isMobileRuntime() ? 1 : 2) * 1024 * 1024
  const packedState = { packed: new Map(), packs: new Map(), packedBytes: 0, dirIds: new Map(), nextDirId: 1 }
  const { packed, packs, dirIds } = packedState
  const loading = new Map()
  const scheduleRead = createConversationReadLanes()
  registerWeakMemoryTrimmer(packedState, target => {
    target.packed.clear()
    target.packs.clear()
    target.packedBytes = 0
  })

  function packedKey(dir, id) {
    let dirId = dirIds.get(dir)
    if (dirId === undefined) {
      dirId = packedState.nextDirId++
      dirIds.set(dir, dirId)
    }
    return `${dirId}:${id}`
  }

  function evict(keep) {
    while (packs.size > (keep ? 1 : 0) && packedState.packedBytes > packedLimit) {
      const oldest = packs.keys().next().value
      packedState.packedBytes -= packs.get(oldest); packs.delete(oldest)
      for (const key of oldest) if (packed.get(key)?.pack === oldest) packed.delete(key)
    }
  }

  function admit(pack, entries, size, { force = false } = {}) {
    if (size > packedLimit) return false
    if (!force && conversationReadLane() === 'background') return false
    packedState.packedBytes += size; evict(false); packedState.packedBytes -= size
    entries.forEach((entry, index) => { entry.pack = pack; packed.set(pack[index], entry) })
    packs.set(pack, size); packedState.packedBytes += size
    return true
  }

  function forget(dir) {
    const dirId = dirIds.get(dir)
    if (dirId === undefined) return
    const prefix = `${dirId}:`
    for (const [pack, size] of packs) {
      if (!pack[0].startsWith(prefix)) continue
      packs.delete(pack); packedState.packedBytes -= size
      for (const key of pack) if (packed.get(key)?.pack === pack) packed.delete(key)
    }
  }

  const cachePacked = (dir, entries, size, options) => admit(entries.map(([id]) => packedKey(dir, id)), entries.map(([, value]) => ({ value })), size, options)
  const cacheRawPack = (dir, raw, { blocks, offsets }, options) =>
    admit(offsets.map(([ref]) => packedKey(dir, ref)), offsets.map(([, start, end]) => ({ raw, blocks, start, end })), raw.length, options)

  function decodeBlock(dir, id, bytes) {
    let value
    try { value = JSON.parse(bytes) } catch { throw Error('Invalid immutable block') }
    if (!record(value) || typeof value.kind !== 'string') throw Error('Invalid immutable block')
    if (value.kind !== 'record-pack-v1' && value.kind !== 'block-pack-v1') {
      if (Buffer.byteLength(bytes) <= 64 * 1024) cachePacked(dir, [[id, value]], Buffer.byteLength(bytes) * 2 + 128)
      return value
    }
    if (!Array.isArray(value.records) || value.records.length > PACK_ENTRIES) throw Error('Invalid immutable record pack')
    const entries = [], seen = new Set()
    for (const entry of value.records) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || seen.has(entry[0])) {
        throw Error('Invalid immutable record pack')
      }
      const [ref, item] = entry, block = blockOf(value.kind, item)
      if (!record(block) || typeof block.kind !== 'string') throw Error('Invalid immutable block')
      seen.add(ref); entries.push([ref, block])
    }
    if (!seen.has(id)) throw Error('Immutable pack is missing requested block')
    cachePacked(dir, entries, Buffer.byteLength(bytes) * 2)
    return entries.find(entry => entry[0] === id)[1]
  }

  function directory(id) {
    if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[\\/\0]/.test(id)) throw Error('Invalid conversation id')
    return path.join(root, id)
  }

  async function newBackend(dir) {
    if (sqlite.hasDatabase(dir)) return 'sqlite'
    if (existsSync(path.join(dir, 'blocks'))) return 'files'
    return (await newFormat()) === SQLITE_FORMAT ? 'sqlite' : 'files'
  }

  async function detectBackend(dir, allowMissingHead = false) {
    if (importingSqlite(dir)) {
      sqlite.setSessionBackend(dir, 'sqlite')
      return { backend: 'sqlite', pointer: null }
    }
    const sessionBackend = sqlite.getSessionBackend(dir)
    if (sessionBackend && allowMissingHead) return { backend: sessionBackend, pointer: null }
    const bytes = await promotion.read(path.join(dir, 'head.json'))
    if (bytes !== undefined) {
      const pointer = parseHeadPointer(bytes)
      const backend = pointer.format === SQLITE_FORMAT ? 'sqlite' : 'files'
      sqlite.setSessionBackend(dir, backend)
      return { backend, pointer }
    }
    if (!allowMissingHead) return { backend: null, pointer: null }
    const backend = await newBackend(dir)
    if (backend === 'sqlite') sqlite.setSessionBackend(dir, 'sqlite')
    return { backend, pointer: null }
  }

  function blobPath(dir, id) {
    if (!HEX64.test(id)) throw Error('Invalid block reference')
    return path.join(dir, 'blocks', id.slice(0, 2), id + '.json')
  }

  async function syncDirectory(dir) {
    if (relaxedDepth > 0) { relaxedDirectories.add(dir); return }
    await fsyncDirectoryRaw(dir)
  }

  async function reused(file) {
    const now = new Date()
    try { await utimes(file, now, now); return true }
    catch (error) { if (error.code === 'ENOENT') return false; throw error }
  }

  function checkDeduplicated(dir, ref, bytes, kind) {
    const target = blobPath(dir, ref)
    return reusingName(target, async () => {
      let existing
      try { existing = await readFile(target, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (existing === undefined) return false
      onIO({ kind: 'read', type: kind, bytes: Buffer.byteLength(existing), reason: 'deduplication' })
      if (existing !== bytes && JSON.stringify(decodeBlock(dir, ref, existing)) !== bytes) throw Error('Immutable block corruption')
      return reused(target)
    })
  }

  async function writeBlock(dir, value, directories, known) {
    const bytes = known?.bytes ?? JSON.stringify(value), id = known?.id ?? hash(bytes)
    const target = blobPath(dir, id), parent = path.dirname(target)
    await mkdir(parent, { recursive: true })
    if (directories) { directories.add(parent); directories.add(path.dirname(parent)); directories.add(dir) }
    if (await checkDeduplicated(dir, id, bytes, value.kind)) return id
    await writeFileAtomic(target, bytes)
    if (!directories) {
      await syncDirectory(parent)
      await syncDirectory(path.dirname(parent))
      await syncDirectory(dir)
    }
    onIO({ kind: 'write', type: value.kind, bytes: Buffer.byteLength(bytes) })
    return id
  }

  function cachedBlock(dir, id) {
    const dirId = dirIds.get(dir)
    if (dirId === undefined) return undefined
    const entry = packed.get(`${dirId}:${id}`)
    if (!entry) return undefined
    let decoded = 0
    if (entry.value === undefined) { entry.value = decodeEntry(entry); decoded = (entry.end - entry.start) * 2 }
    const size = packs.get(entry.pack) + decoded
    packs.delete(entry.pack); packs.set(entry.pack, size); packedState.packedBytes += decoded; evict(true)
    return entry.value
  }

  function admitFile(dir, id, bytes, options) {
    let value = cachedBlock(dir, id)
    if (!value) {
      const pack = packOffsets(bytes)
      const hit = pack?.offsets.find(([ref]) => ref === id)
      if (hit) {
        if (options?.force || conversationReadLane() !== 'background') {
          cacheRawPack(dir, bytes, pack, options)
          value = cachedBlock(dir, id)
        } else {
          value = decodeEntry({ raw: bytes, blocks: pack.blocks, start: hit[1], end: hit[2] })
        }
      }
      value ||= decodeBlock(dir, id, bytes.toString('utf8'))
    }
    return value
  }

  function readSqliteBlockSync(dir, id, lane, queueMs, chatId, cacheBlock) {
    const trackMetrics = readMetrics.hasSubscribers
    const started = trackMetrics ? performance.now() : 0
    const raw = sqlite.readBlockRaw(dir, id)
    if (!raw) throw Object.assign(Error('Block not found: ' + id), { code: 'ENOENT' })
    const loaded = trackMetrics ? performance.now() : 0
    if (raw.encoding !== 0) throw Error('Unsupported block encoding')
    const text = typeof raw.data === 'string' ? raw.data : Buffer.from(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).toString('utf8')
    let value
    try { value = JSON.parse(text) } catch { throw Error('Invalid immutable block') }
    if (!record(value) || typeof value.kind !== 'string') throw Error('Invalid immutable block')
    const byteLen = raw.byteLen ?? Buffer.byteLength(text)
    if (cacheBlock && byteLen <= 64 * 1024) cachePacked(dir, [[id, value]], byteLen * 2 + 128)
    if (trackMetrics) {
      const parsed = performance.now()
      const event = { kind: 'read', type: value.kind, bytes: byteLen, chatId, ref: id, lane: lane || conversationReadLane(), queueMs, readMs: loaded - started, decodeMs: parsed - loaded }
      onIO(event)
      readMetrics.publish({ name: 'chat.block', durationMs: parsed - started, ...event })
    } else if (onIO !== noopIO) {
      onIO({ kind: 'read', type: value.kind, bytes: byteLen, chatId, ref: id, lane: '', queueMs: 0, readMs: 0, decodeMs: 0 })
    }
    return value
  }

  function reader(dir, backendHint) {
    const cache = new Map()
    let resolvedBackend = backendHint || sqlite.getSessionBackend(dir)
    async function readBlock(id, kind) {
      if (!cache.has(id)) {
        const remembered = cachedBlock(dir, id)
        if (remembered) cache.set(id, remembered)
        else if ((resolvedBackend || sqlite.getSessionBackend(dir)) === 'sqlite') {
          resolvedBackend = 'sqlite'
          cache.set(id, readSqliteBlockSync(dir, id, '', 0, path.basename(dir), true))
        } else {
          const key = `${dir}/${id}`
          let pending = loading.get(key)
          if (!pending) {
            const queued = performance.now()
            pending = scheduleRead(async lane => {
              if (!resolvedBackend) resolvedBackend = (await detectBackend(dir, true)).backend
              if (resolvedBackend === 'sqlite') return readSqliteBlockSync(dir, id, lane, performance.now() - queued, path.basename(dir), true)
              const started = performance.now(), bytes = await readFile(blobPath(dir, id)), loaded = performance.now()
              const value = admitFile(dir, id, bytes), parsed = performance.now()
              const event = { kind: 'read', type: value.kind, bytes: bytes.length, chatId: path.basename(dir), ref: id, lane, queueMs: started - queued, readMs: loaded - started, decodeMs: parsed - loaded }
              onIO(event)
              if (readMetrics.hasSubscribers) readMetrics.publish({ name: 'chat.block', durationMs: parsed - started, ...event })
              return value
            })
            loading.set(key, pending)
          } else if (conversationReadLane() !== 'background') pending.promote()
          try { cache.set(id, await pending.promise) } finally { if (loading.get(key) === pending) loading.delete(key) }
        }
      }
      const value = cache.get(id)
      if (kind && value.kind !== kind) throw Error('Invalid block type')
      return value
    }
    readBlock.setBackend = backend => { resolvedBackend = backend }
    return readBlock
  }

  // Unbounded-cache-free reader for maintenance walks (pruneEntries, sweep).
  async function loadBoundedBlock(dir, ref, isSqlite, { required = true, onRead } = {}) {
    const cached = cachedBlock(dir, ref)
    if (cached) return cached
    if (isSqlite) {
      const loaded = sqlite.readBlock(dir, ref)
      if (!loaded) {
        if (!required) return undefined
        throw Object.assign(Error('Block not found: ' + ref), { code: 'ENOENT' })
      }
      onRead?.(loaded.bytes)
      if (loaded.bytes <= 64 * 1024) cachePacked(dir, [[ref, loaded.value]], loaded.bytes * 2 + 128)
      return loaded.value
    }
    let bytes
    try { bytes = await readFile(blobPath(dir, ref)) }
    catch (error) { if (error.code === 'ENOENT' && !required) return undefined; throw error }
    onRead?.(bytes.length)
    return admitFile(dir, ref, bytes)
  }

  function createStaging(diskRead) {
    const pending = new Map()
    const write = async block => {
      const bytes = JSON.stringify(block), ref = hash(bytes)
      pending.set(ref, { ref, block, bytes })
      return ref
    }
    const read = async (ref, kind) => {
      if (!pending.has(ref)) return diskRead(ref, kind)
      const value = pending.get(ref).block
      if (kind && value.kind !== kind) throw Error('Invalid block type')
      return value
    }
    const flushFiles = dir => {
      const entries = [...pending.values()]
      return writePacked(dir, entries.map(e => e.block), entries.map(e => e.ref), entries.map(e => e.bytes))
    }
    return { pending, write, read, flushFiles }
  }

  function validateHead(head, id) {
    if (head.format !== FORMAT || head.id !== id || !integer(head.revision, 1) || !integer(head.count) || !integer(head.height) || head.height > 10) {
      throw Error('Invalid conversation head')
    }
    return head
  }

  async function current(dir, id, read) {
    if (importingSqlite(dir)) {
      const headId = sqlite.getHeadId(dir)
      if (!headId) return undefined
      read.setBackend?.('sqlite')
      return { head: validateHead(await read(headId, 'head'), id), headId }
    }
    const started = performance.now()
    let lane
    const bytes = await scheduleRead(dispatched => { lane = dispatched; return promotion.read(path.join(dir, 'head.json')) }).promise
    if (readMetrics.hasSubscribers) readMetrics.publish({ name: 'chat.head', chatId: id, lane, durationMs: performance.now() - started, bytes: bytes?.length || 0 })
    if (bytes === undefined) return undefined
    const pointer = parseHeadPointer(bytes)
    const isSqlite = pointer.format === SQLITE_FORMAT
    const backend = isSqlite ? 'sqlite' : 'files'
    read.setBackend?.(backend); sqlite.setSessionBackend(dir, backend)
    const headId = isSqlite ? sqlite.getHeadId(dir) : pointer.headId
    if (!headId) throw Error('Invalid conversation head')
    return { head: validateHead(await read(headId, 'head'), id), headId }
  }

  async function readHeadId(id) {
    const dir = directory(id)
    if (importingSqlite(dir)) {
      sqlite.setSessionBackend(dir, 'sqlite')
      return sqlite.getHeadId(dir)
    }
    return sqlite.withSession(dir, async () => {
      const bytes = await scheduleRead(() => promotion.read(path.join(dir, 'head.json'))).promise
      if (bytes === undefined) return undefined
      const pointer = parseHeadPointer(bytes)
      const isSqlite = pointer.format === SQLITE_FORMAT
      const backend = isSqlite ? 'sqlite' : 'files'
      sqlite.setSessionBackend(dir, backend)
      const headId = isSqlite ? sqlite.getHeadId(dir) : pointer.headId
      if (!headId) throw Error('Invalid conversation head')
      return headId
    })
  }

  const resolveHead = async (dir, id, read, snapshotId) =>
    snapshotId ? { head: validateHead(await read(snapshotId, 'head'), id), headId: snapshotId } : current(dir, id, read)

  async function leaf(read, root, height, page) {
    if (root === null) return []
    if (height === 0) return (await read(root, 'page')).messages
    const node = await read(root, 'index'), slot = Math.floor(page / FANOUT ** (height - 1)) % FANOUT
    if (!node.children[slot]) throw Error('History index missing page')
    return leaf(read, node.children[slot], height - 1, page)
  }

  async function setLeaf(dir, read, root, height, page, messages, write = value => writeBlock(dir, value)) {
    if (height === 0) return write({ kind: 'page', messages })
    const children = root === null ? [] : [...(await read(root, 'index')).children]
    const slot = Math.floor(page / FANOUT ** (height - 1)) % FANOUT
    while (children.length <= slot) children.push(null)
    children[slot] = await setLeaf(dir, read, children[slot], height - 1, page, messages, write)
    return write({ kind: 'index', children })
  }

  async function build(dir, messages, write = value => writeBlock(dir, value)) {
    let refs = []
    for (let i = 0; i < messages.length; i += PAGE_SIZE) refs.push(await write({ kind: 'page', messages: messages.slice(i, i + PAGE_SIZE) }))
    let height = 0
    while (refs.length > 1) {
      const next = []
      for (let i = 0; i < refs.length; i += FANOUT) next.push(await write({ kind: 'index', children: refs.slice(i, i + FANOUT) }))
      refs = next; height++
    }
    return { root: refs[0] ?? null, height }
  }

  function recordKey(key) {
    if (typeof key !== 'string' || !key || key.length > 512) throw Error('Invalid record key')
    return hash(key)
  }

  async function lookup(read, root, key, route, depth = 0) {
    if (!root) return undefined
    const node = await read(root)
    if (node.kind === 'entry') return node.key === key ? node.valueRef : undefined
    if (node.kind !== 'entries' || depth >= 64) throw Error('Invalid record index')
    return lookup(read, node.children[route[depth]], key, route, depth + 1)
  }

  async function putEntries(dir, read, root, updates, depth = 0, write = value => writeBlock(dir, value)) {
    const node = root ? await read(root) : null
    if (!node || node.kind === 'entry') {
      const merged = new Map(node ? [[node.key, { key: node.key, valueRef: node.valueRef, route: recordKey(node.key) }]] : [])
      for (const entry of updates) merged.set(entry.key, entry)
      updates = [...merged.values()]
      if (updates.length === 1) { const { key, valueRef } = updates[0]; return write({ kind: 'entry', key, valueRef }) }
    } else if (node.kind !== 'entries') throw Error('Invalid record index')
    if (depth >= 64) throw Error('Record key hash collision')
    const children = node?.kind === 'entries' ? { ...node.children } : {}, groups = new Map()
    for (const entry of updates) {
      const slot = entry.route[depth]
      if (!groups.has(slot)) groups.set(slot, [])
      groups.get(slot).push(entry)
    }
    for (const [slot, entries] of groups) children[slot] = await putEntries(dir, read, children[slot], entries, depth + 1, write)
    return write({ kind: 'entries', children })
  }

  async function create(id, input, { assertCurrent, verifyBeforePublish } = {}) {
    const dir = directory(id), value = copy(input)
    if (!record(value.state) || !Array.isArray(value.messages ?? []) || !(value.messages ?? []).every(record)) {
      throw Error('Invalid initial conversation')
    }
    let result
    await sqlite.withSession(dir, () => promotion.update(path.join(dir, 'head.json'), async currentPointer => {
      if (currentPointer !== undefined) throw conflict()
      const backend = await newBackend(dir)
      const staging = createStaging()
      const messages = value.messages ?? [], tree = await build(dir, messages, staging.write)
      const head = {
        kind: 'head', format: FORMAT, id, revision: 1, count: messages.length, ...tree,
        stateId: await staging.write({ kind: 'state', value: value.state }),
        metadataId: await staging.write({ kind: 'metadata', value: value.metadata ?? {} })
      }
      const headId = await staging.write(head)
      if (backend === 'sqlite') sqlite.createInitial(dir, id, [...staging.pending.values()], headId)
      else await staging.flushFiles(dir)
      result = { revision: 1, snapshotId: headId }
      await verifyBeforePublish?.(headId)
      assertCurrent?.()
      return JSON.stringify(backend === 'sqlite' ? { format: SQLITE_FORMAT, engine: 'sqlite' } : { format: POINTER_FORMAT, headId })
    }))
    const scope = activeImport.getStore()
    if (scope?.dir === dir && sqlite.hasDatabase(dir)) scope.sqlite = true
    return result
  }

  async function buildCommitGraph(dir, id, read, write, headId, change) {
    const head = validateHead(await read(headId, 'head'), id)
    if (head.revision !== change.expectedRevision) throw conflict()
    if (!integer(head.revision + 1, 1)) throw Error('Revision overflow')
    const retained = change.truncateTo ?? head.count
    if (!integer(retained) || retained > head.count) throw Error('Invalid truncation')
    const pages = new Map()
    const pageAt = async page => {
      if (!pages.has(page)) {
        pages.set(page, page * PAGE_SIZE < retained ? (await leaf(read, head.root, head.height, page)).slice(0, Math.min(PAGE_SIZE, retained - page * PAGE_SIZE)) : [])
      }
      return pages.get(page)
    }
    for (const edit of change.edits ?? []) {
      if (!integer(edit.position) || edit.position >= retained || !record(edit.message)) throw Error('Invalid edit position or message')
      ;(await pageAt(Math.floor(edit.position / PAGE_SIZE)))[edit.position % PAGE_SIZE] = edit.message
    }
    if (retained < head.count && retained % PAGE_SIZE) await pageAt(Math.floor(retained / PAGE_SIZE))
    let count = retained
    for (const message of change.append ?? []) {
      if (!integer(count + 1) || count >= PAGE_SIZE * FANOUT ** 10) throw Error('History capacity exceeded')
      ;(await pageAt(Math.floor(count / PAGE_SIZE)))[count % PAGE_SIZE] = message; count++
    }
    let { root: treeRoot, height } = head
    const lastPage = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1)
    while (lastPage >= FANOUT ** height) { treeRoot = await write({ kind: 'index', children: treeRoot ? [treeRoot] : [] }); height++ }
    for (const [page, messages] of pages) treeRoot = await setLeaf(dir, read, treeRoot, height, page, messages, write)
    const next = { ...head, revision: head.revision + 1, count, root: treeRoot, height, previousHeadId: headId }
    if (change.records !== undefined) {
      if (!Array.isArray(change.records)) throw Error('Invalid keyed records')
      const updates = new Map()
      for (const entry of change.records) {
        if (!Array.isArray(entry) || entry.length !== 2) throw Error('Invalid keyed record')
        const [key, value] = entry, route = recordKey(key)
        updates.set(key, { key, valueRef: await write({ kind: 'record', value }), route })
      }
      if (updates.size) next.recordRoot = await putEntries(dir, read, next.recordRoot, [...updates.values()], 0, write)
    }
    if (Object.hasOwn(change, 'state')) next.stateId = await write({ kind: 'state', value: change.state })
    if (Object.hasOwn(change, 'metadata')) next.metadataId = await write({ kind: 'metadata', value: change.metadata })
    return { next, headId: await write(next) }
  }

  function addExtraRecords(pending, extraRecords) {
    if (extraRecords === undefined) return
    if (!Array.isArray(extraRecords)) throw Error('Invalid extra records')
    for (const item of extraRecords) {
      const block = { kind: 'record', value: item.bytes !== undefined ? item.value : copy(item.value) }
      const bytes = item.bytes ?? JSON.stringify(block), ref = item.ref ?? hash(bytes)
      pending.set(ref, { ref, block, bytes })
    }
  }

  async function commit(id, input, { assertCurrent } = {}) {
    const dir = directory(id)
    if (!record(input)) throw Error('Invalid commit')
    const change = {
      expectedRevision: input.expectedRevision,
      ...(Object.hasOwn(input, 'state') ? { state: copy(input.state) } : {}),
      ...(input.edits !== undefined ? { edits: copy(input.edits) } : {}),
      ...(input.append !== undefined ? { append: copy(input.append) } : {}),
      ...(input.truncateTo !== undefined ? { truncateTo: input.truncateTo } : {}),
      ...(input.records !== undefined ? { records: copy(input.records) } : {}),
      ...(input.extraRecords !== undefined ? { extraRecords: input.extraRecords } : {}),
    }
    if (!integer(change.expectedRevision, 1) || !Array.isArray(change.append ?? []) || !(change.append ?? []).every(record)
      || !Array.isArray(change.edits ?? []) || (Object.hasOwn(change, 'state') && !record(change.state))) throw Error('Invalid commit')
    const detected = await detectBackend(dir, false)
    if (!detected.backend) throw conflict()
    if (detected.backend === 'sqlite') {
      return sqlite.serializeWrite(dir, () => sqlite.withSession(dir, async () => {
        const initialHeadId = sqlite.getHeadId(dir, { fresh: true })
        if (!initialHeadId) throw conflict()
        const staging = createStaging(reader(dir, 'sqlite'))
        addExtraRecords(staging.pending, change.extraRecords)
        const { next, headId } = await buildCommitGraph(dir, id, staging.read, staging.write, initialHeadId, change)
        sqlite.commitHead(dir, initialHeadId, [...staging.pending.values()], headId, { assertCurrent })
        return { revision: next.revision, snapshotId: headId }
      }))
    }
    const staging = createStaging(reader(dir, 'files'))
    let result
    await promotion.update(path.join(dir, 'head.json'), async pointer => {
      if (pointer === undefined) throw conflict()
      const reference = JSON.parse(pointer)
      if (reference.format !== 1 && reference.format !== POINTER_FORMAT) throw Error('Unsupported conversation format')
      staging.pending.clear()
      addExtraRecords(staging.pending, change.extraRecords)
      const { next, headId } = await buildCommitGraph(dir, id, staging.read, staging.write, reference.headId, change)
      result = { revision: next.revision, snapshotId: headId }
      await staging.flushFiles(dir)
      assertCurrent?.()
      return JSON.stringify({ format: POINTER_FORMAT, headId })
    })
    return result
  }

  function pageLimit(limit) {
    if (!integer(limit, 1) || limit > 500) throw Error('Invalid page limit')
    return limit
  }

  async function page(read, head, headId, before, limit, shared = false) {
    if (!integer(before) || before > head.count) throw Error('Invalid cursor position')
    const start = Math.max(0, before - limit), messages = []
    for (let p = Math.floor(start / PAGE_SIZE); p < Math.ceil(before / PAGE_SIZE); p++) {
      const rows = await leaf(read, head.root, head.height, p)
      for (let position = Math.max(start, p * PAGE_SIZE); position < Math.min(before, (p + 1) * PAGE_SIZE); position++) {
        if (!record(rows[position % PAGE_SIZE])) throw Error('History page missing message')
        messages.push({ position, message: shared ? rows[position % PAGE_SIZE] : copy(rows[position % PAGE_SIZE]) })
      }
    }
    return {
      revision: head.revision, messageCount: head.count, messages,
      snapshotCursor: { snapshotId: headId, before }, previousCursor: start ? { snapshotId: headId, before: start } : null
    }
  }

  async function readHead(id, { snapshotId, shared = false } = {}) {
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir), selected = await resolveHead(dir, id, read, snapshotId)
      if (!selected) return undefined
      const { head, headId } = selected
      const stateVal = (await read(head.stateId, 'state')).value
      const metaVal = (await read(head.metadataId, 'metadata')).value
      return {
        revision: head.revision, messageCount: head.count, historyRoot: head.root, snapshotCursor: { snapshotId: headId, before: head.count },
        state: shared ? stateVal : copy(stateVal), metadata: shared ? metaVal : copy(metaVal)
      }
    })
  }

  async function openConversation(id, { limit = 50, snapshotId } = {}) {
    pageLimit(limit)
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir), selected = await resolveHead(dir, id, read, snapshotId)
      if (!selected) return undefined
      const { head, headId } = selected
      return {
        ...await page(read, head, headId, head.count, limit),
        state: copy((await read(head.stateId, 'state')).value), metadata: copy((await read(head.metadataId, 'metadata')).value)
      }
    })
  }

  async function collectPageRefs(read, root, height, pageCount) {
    if (!pageCount) return []
    const refs = []
    async function walk(nodeRef, level, basePage) {
      if (basePage >= pageCount) return
      if (!nodeRef) throw Error('History index missing page')
      if (level === 0) { refs.push(nodeRef); return }
      const node = await read(nodeRef, 'index')
      const span = FANOUT ** (level - 1)
      const slots = Math.min(FANOUT, Math.ceil((pageCount - basePage) / span))
      for (let slot = 0; slot < slots; slot++) {
        await walk(node.children[slot], level - 1, basePage + slot * span)
      }
    }
    await walk(root, height, 0)
    return refs
  }

  async function readHistoryPageRefs(id, { snapshotId } = {}) {
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir)
      let selected
      try { selected = await resolveHead(dir, id, read, snapshotId) }
      catch (error) { if (snapshotId && error.code === 'ENOENT') throw Error('Invalid history cursor'); throw error }
      if (!selected) return undefined
      const { head } = selected
      const pageCount = Math.ceil(head.count / PAGE_SIZE)
      const refs = await collectPageRefs(read, head.root, head.height, pageCount)
      return {
        pageSize: PAGE_SIZE,
        messageCount: head.count,
        pages: refs.map((ref, pageIndex) => ({
          pageIndex,
          ref,
          start: pageIndex * PAGE_SIZE,
          count: Math.min(PAGE_SIZE, head.count - pageIndex * PAGE_SIZE)
        }))
      }
    })
  }

  async function readHistoryPageByRef(id, ref, { shared = false } = {}) {
    if (typeof ref !== 'string' || !HEX64.test(ref)) throw Error('Invalid history page reference')
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const messages = (await reader(dir)(ref, 'page')).messages
      if (!Array.isArray(messages)) throw Error('History page missing message')
      return shared ? messages : copy(messages)
    })
  }

  async function readHistoryPage(id, { cursor, limit = 50, shared = false } = {}) {
    pageLimit(limit)
    if (!record(cursor)) throw Error('Invalid history cursor')
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir)
      let head
      try { head = await read(cursor.snapshotId, 'head') }
      catch (error) { if (error.code === 'ENOENT') throw Error('Invalid history cursor'); throw error }
      if (head.id !== id) throw Error('Foreign history cursor')
      validateHead(head, id)
      return page(read, head, cursor.snapshotId, cursor.before, limit, shared)
    })
  }

  async function readState(id, { snapshotId } = {}) {
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir), head = (await resolveHead(dir, id, read, snapshotId))?.head
      return head ? copy((await read(head.stateId, 'state')).value) : undefined
    })
  }

  async function writeRecord(id, value) {
    const dir = directory(id), { backend } = await detectBackend(dir, true)
    const block = { kind: 'record', value: copy(value) }
    if (backend === 'sqlite') return sqlite.withSession(dir, () => sqlite.writeBlocks(dir, [{ block }])[0])
    return promotion.withLock(path.join(dir, 'head.json'), () => writeBlock(dir, block))
  }

  async function writeRecords(id, values, known, knownBytes) {
    const dir = directory(id), { backend } = await detectBackend(dir, true)
    const blocks = knownBytes ? values.map(value => ({ kind: 'record', value })) : copy(values).map(value => ({ kind: 'record', value }))
    if (backend === 'sqlite') {
      if (known !== undefined && (!Array.isArray(known) || known.length !== blocks.length)) throw Error('Invalid record references')
      const entries = blocks.map((block, i) => {
        const bytes = knownBytes?.[i] ?? JSON.stringify(block)
        return { block, bytes, ref: known ? known[i] : hash(bytes) }
      })
      return sqlite.withSession(dir, () => sqlite.writeBlocks(dir, entries))
    }
    return promotion.withLock(path.join(dir, 'head.json'), () => writePacked(dir, blocks, known, knownBytes))
  }

  async function writePacked(dir, blocks, known, knownBytes) {
    const directories = new Set(), refs = new Array(blocks.length)
    if (known !== undefined && (!Array.isArray(known) || known.length !== blocks.length)) throw Error('Invalid record references')
    const entries = new Map(), groups = []
    for (let i = 0; i < blocks.length; i++) {
      const bytes = knownBytes?.[i] ?? JSON.stringify(blocks[i]), ref = known ? known[i] : hash(bytes)
      refs[i] = ref; entries.set(ref, { ref, block: blocks[i], bytes })
    }
    const grouped = packer(g => { groups.push(g) }, independentFiles ? 1 : PACK_ENTRIES)
    const ordered = [...entries.values()]
    for (let start = 0; start < ordered.length; start += 32) {
      const batch = ordered.slice(start, start + 32)
      const checked = await Promise.allSettled(batch.map(e => checkDeduplicated(dir, e.ref, e.bytes, e.block.kind)))
      const failure = checked.find(r => r.status === 'rejected')
      if (failure) throw failure.reason
      for (let i = 0; i < batch.length; i++) {
        if (checked[i].value) continue
        const entry = batch[i], parent = path.dirname(blobPath(dir, entry.ref))
        directories.add(parent); directories.add(path.join(dir, 'blocks')); directories.add(dir)
        await grouped.add(entry, Buffer.byteLength(entry.bytes) + 70)
      }
    }
    await grouped.end()
    const packDirectory = path.join(dir, 'blocks', '.packs')
    if (groups.some(g => g.length > 1)) { await mkdir(packDirectory, { recursive: true }); directories.add(packDirectory) }
    await runPool(groups, 8, async group => {
      if (group.length === 1) { await writeBlock(dir, group[0].block, directories, { bytes: group[0].bytes, id: group[0].ref }); return }
      const { target, byteLength } = await writePackFile(packDirectory, group.map(e => [e.ref, e.block]))
      onIO({ kind: 'write', type: 'block-pack', bytes: byteLength })
      for (const entry of group) {
        const destination = blobPath(dir, entry.ref)
        await mkdir(path.dirname(destination), { recursive: true })
        try { await linkFile(target, destination); onIO({ kind: 'link', type: entry.block.kind, bytes: 0 }) }
        catch (error) {
          if (error.code === 'EEXIST') {
            if (JSON.stringify(decodeBlock(dir, entry.ref, await readFile(destination, 'utf8'))) !== entry.bytes) throw Error('Immutable block corruption')
          } else if (LINK_UNSUPPORTED.has(error.code)) {
            await writeBlock(dir, entry.block, directories, { bytes: entry.bytes, id: entry.ref })
          } else throw error
        }
      }
    })
    const leaves = [...directories].filter(d => d !== dir && d !== path.join(dir, 'blocks'))
    await runPool(leaves, 8, syncDirectory)
    if (directories.size) { await syncDirectory(path.join(dir, 'blocks')); await syncDirectory(dir) }
    return refs
  }

  async function readRecord(id, reference, { shared = false } = {}) {
    const dir = directory(id)
    const remembered = cachedBlock(dir, reference)
    if (remembered) {
      if (remembered.kind !== 'record') throw Error('Invalid block type')
      return shared ? remembered.value : copy(remembered.value)
    }
    if (sqlite.getSessionBackend(dir) === 'sqlite') {
      const value = readSqliteBlockSync(dir, reference, '', 0, id, true)
      if (value.kind !== 'record') throw Error('Invalid block type')
      return shared ? value.value : copy(value.value)
    }
    return sqlite.withSession(dir, async () => {
      const value = (await reader(dir)(reference, 'record')).value
      return shared ? value : copy(value)
    })
  }

  async function readEntries(id, keys, { snapshotId } = {}) {
    if (!Array.isArray(keys)) throw Error('Invalid record keys')
    const routes = keys.map(recordKey), dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const read = reader(dir), head = (await resolveHead(dir, id, read, snapshotId))?.head
      if (!head) return undefined
      const entries = []
      for (let i = 0; i < keys.length; i++) {
        const ref = await lookup(read, head.recordRoot, keys[i], routes[i])
        if (ref) entries.push([keys[i], copy((await read(ref, 'record')).value)])
      }
      return Object.fromEntries(entries)
    })
  }

  async function pinnedHead(dir) {
    const pointer = await promotion.read(path.join(dir, 'head.json'))
    if (pointer === undefined) return undefined
    const reference = parseHeadPointer(pointer)
    if (reference.format === SQLITE_FORMAT) {
      const headId = sqlite.getHeadId(dir)
      if (!headId) throw Error('Invalid conversation head')
      return { ...reference, headId, backend: 'sqlite' }
    }
    return { ...reference, backend: 'files' }
  }

  const alone = step => step()

  async function pruneEntries(id, keep, { exclusive = alone } = {}) {
    const dir = directory(id)
    return sqlite.withSession(dir, async () => {
      const pinned = await pinnedHead(dir)
      if (pinned === undefined) throw conflict()
      const isSqlite = pinned.backend === 'sqlite'
      const read = async (ref, kind) => {
        const value = await loadBoundedBlock(dir, ref, isSqlite)
        if (kind && value.kind !== kind) throw Error('Invalid block type')
        return value
      }
      const base = validateHead(await read(pinned.headId, 'head'), id)
      if (!base.recordRoot) return { removed: 0 }
      const kept = [], stack = [[base.recordRoot, 0]]
      let removed = 0, busy = 0
      await Promise.all(Array.from({ length: SWEEP_PARALLEL }, async () => {
        for (;;) {
          if (!stack.length) { if (!busy) return; await new Promise(resolve => setImmediate(resolve)); continue }
          const [ref, depth] = stack.pop()
          busy++
          try {
            const node = await read(ref)
            if (node.kind === 'entry') { if (keep(node.key)) kept.push(node); else removed++; continue }
            if (node.kind !== 'entries' || depth >= 64) throw Error('Invalid record index')
            for (const child of Object.values(node.children)) if (child) stack.push([child, depth + 1])
          } finally { busy-- }
        }
      }))
      if (!removed) return { removed: 0 }
      const route = entry => ({ key: entry.key, valueRef: entry.valueRef, route: recordKey(entry.key) })
      const staged = async step => {
        const s = createStaging(read)
        const result = await step(s.write, s.read)
        if (isSqlite) sqlite.writeBlocks(dir, [...s.pending.values()])
        else await s.flushFiles(dir)
        return result
      }
      const pruned = kept.length ? await staged((write, staging) => putEntries(dir, staging, null, kept.map(route), 0, write)) : undefined
      async function added(previous, next, out, depth = 0) {
        if (!next || previous === next) return out
        const node = await read(next)
        if (node.kind === 'entry') { if (await lookup(read, previous, node.key, recordKey(node.key), depth) !== node.valueRef) out.push(node); return out }
        if (node.kind !== 'entries' || depth >= 64) throw Error('Invalid record index')
        const other = previous ? await read(previous) : null
        for (const [slot, child] of Object.entries(node.children)) {
          await added(other?.kind === 'entries' ? other.children[slot] : previous, child, out, depth + 1)
        }
        return out
      }
      async function buildPrunedHead(currentHeadId, head, write, staging) {
        let recordRoot = pruned
        const carried = currentHeadId === pinned.headId ? [] : await added(base.recordRoot, head.recordRoot, [])
        if (carried.length) recordRoot = await putEntries(dir, staging, recordRoot ?? null, carried.map(route), 0, write)
        const next = { ...head, revision: head.revision + 1, previousHeadId: currentHeadId }
        if (recordRoot) next.recordRoot = recordRoot; else delete next.recordRoot
        return write(next)
      }
      if (isSqlite) {
        await exclusive(() => sqlite.serializeWrite(dir, async () => {
          for (let attempt = 0; attempt < 5; attempt++) {
            const currentHeadId = sqlite.getHeadId(dir, { fresh: true })
            if (!currentHeadId) throw conflict()
            const head = validateHead(await read(currentHeadId, 'head'), id)
            const s = createStaging(read)
            const nextHeadId = await buildPrunedHead(currentHeadId, head, s.write, s.read)
            try { sqlite.commitHead(dir, currentHeadId, [...s.pending.values()], nextHeadId); return }
            catch (error) { if (error.code !== 'CONVERSATION_CONFLICT' || attempt === 4) throw error }
          }
        }))
        return { removed }
      }
      await exclusive(() => promotion.update(path.join(dir, 'head.json'), async pointer => {
        if (pointer === undefined) throw conflict()
        const reference = parseHeadPointer(pointer)
        const head = validateHead(await read(reference.headId, 'head'), id)
        return staged(async (write, staging) => JSON.stringify({ format: POINTER_FORMAT, headId: await buildPrunedHead(reference.headId, head, write, staging) }))
      }))
      return { removed }
    })
  }

  async function repack(dir, cutoff) {
    if (independentFiles) return { packs: 0, bytes: 0 }
    const packDir = path.join(dir, 'blocks', '.packs')
    const live = new Map(), stale = [], loose = []
    let names = [], shards = []
    try { names = await readdir(packDir) } catch (error) { if (error.code !== 'ENOENT') throw error }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = path.join(packDir, name), info = await stat(file)
      if (info.mtimeMs > cutoff) continue
      let pack
      try { pack = JSON.parse(await readFile(file, 'utf8')) } catch { continue }
      if (!['record-pack-v1', 'block-pack-v1'].includes(pack?.kind) || !Array.isArray(pack.records)) continue
      const blocks = []
      let liveBytes = 0, allBytes = 0
      for (const [ref, value] of pack.records) {
        const block = blockOf(pack.kind, value), size = JSON.stringify(block).length
        allBytes += size
        let same = false
        try { same = (await stat(blobPath(dir, ref))).ino === info.ino } catch (error) { if (error.code !== 'ENOENT') throw error }
        if (same) { blocks.push([ref, block]); liveBytes += size }
      }
      if (blocks.length >= 16 && liveBytes > allBytes * 0.8) continue
      stale.push({ file, size: info.size, ino: info.ino })
      for (const [ref, block] of blocks) live.set(ref, block)
    }
    try { shards = await readdir(path.join(dir, 'blocks')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    for (const shard of shards) {
      if (!HEX2.test(shard)) continue
      for (const name of await readdir(path.join(dir, 'blocks', shard))) {
        const ref = name.slice(0, -5)
        if (!name.endsWith('.json') || !HEX64.test(ref) || live.has(ref)) continue
        const file = path.join(dir, 'blocks', shard, name), info = await stat(file)
        if (info.nlink !== 1 || info.mtimeMs > cutoff) continue
        loose.push({ ref, file, size: info.size })
      }
    }
    if (loose.length >= 16 || stale.length) {
      for (const item of loose) live.set(item.ref, decodeBlock(dir, item.ref, await readFile(item.file, 'utf8')))
    }
    if (!stale.length && loose.length < 16) return { packs: 0, bytes: 0 }
    const entries = [...live.entries()]
    if (entries.length < 2) return { packs: 0, bytes: 0 }
    const groups = [], directories = new Set([packDir])
    const grouped = packer(g => { groups.push(g) })
    for (const entry of entries) await grouped.add(entry, Buffer.byteLength(JSON.stringify(entry[1])) + 70)
    await grouped.end()
    await mkdir(packDir, { recursive: true })
    let written = 0
    for (const group of groups) {
      if (group.length === 1) continue
      const { target, byteLength } = await writePackFile(packDir, group)
      written += byteLength
      for (const [ref] of group) {
        const destination = blobPath(dir, ref), temporary = `${destination}.relink-${randomUUID()}`
        try { await linkFile(target, temporary); await rename(temporary, destination); directories.add(path.dirname(destination)) }
        catch (error) { if (!LINK_UNSUPPORTED.has(error.code)) throw error }
        finally { await rm(temporary, { force: true }) }
      }
    }
    for (const d of directories) await syncDirectory(d)
    let freed = 0
    for (const pack of stale) {
      const info = await stat(pack.file).catch(() => null)
      if (info && info.ino === pack.ino && info.nlink === 1) { freed += pack.size; await rm(pack.file, { force: true }) }
    }
    for (const item of loose) if ((await stat(item.file).catch(() => null))?.nlink > 1) freed += item.size
    await syncDirectory(packDir)
    return { packs: stale.length, bytes: Math.max(0, freed - written) }
  }

  async function sweep(id, { retainEntry = () => true, graceMs = 10 * 60 * 1000, dryRun = false, now = Date.now(), exclusive = alone, signal } = {}) {
    const dir = directory(id), blocks = path.join(dir, 'blocks'), headPath = path.join(dir, 'head.json')
    return sqlite.withSession(dir, async () => {
      const pinned = await pinnedHead(dir)
      if (pinned === undefined) throw Error('Conversation not found')
      const isSqlite = pinned.backend === 'sqlite', marked = new Set()

      async function mark(headId) {
        const queue = [[headId, true]]
        while (queue.length) {
          const [ref, required] = queue.pop()
          if (marked.has(ref)) continue
          const value = await loadBoundedBlock(dir, ref, isSqlite, {
            required,
            onRead: byteLen => onIO({ kind: 'read', bytes: byteLen, chatId: id, ref, reason: 'sweep' })
          })
          if (value === undefined) continue
          marked.add(ref)
          if (value.kind === 'head') {
            for (const key of ['root', 'stateId', 'metadataId', ...(ref === headId ? ['recordRoot'] : [])]) {
              if (value[key]) queue.push([value[key], true])
            }
          } else if (value.kind === 'index') {
            for (const child of value.children) if (child) queue.push([child, true])
          } else if (value.kind === 'entries') {
            for (const child of Object.values(value.children)) if (child) queue.push([child, true])
          } else if (value.kind === 'entry') {
            if (retainEntry(value.key)) queue.push([value.valueRef, true])
            else marked.add(value.valueRef)
          } else {
            for (const next of hexRefs(value)) if (!marked.has(next)) queue.push([next, false])
          }
        }
      }

      await mark(pinned.headId)
      const cutoff = now - graceMs
      let removed = 0, kept = 0, bytes = 0, lockHolds = 0, maxLockMs = 0, stopped = false, markedHead = pinned.headId

      if (isSqlite) {
        const candidates = []
        for (const item of sqlite.listBlocks(dir)) {
          if (marked.has(item.ref) || item.touchedAt > cutoff) kept++
          else candidates.push(item)
        }
        if (dryRun) {
          return { reachable: marked.size, kept, removed: candidates.length, bytes: candidates.reduce((s, i) => s + i.size, 0), repackedPacks: 0, lockHolds: 0, maxLockMs: 0, stopped: false }
        }
        const BATCH = 500
        for (let i = 0; i < candidates.length; i += BATCH) {
          if (signal?.aborted) { stopped = true; break }
          const slice = candidates.slice(i, i + BATCH)
          await exclusive(() => sqlite.serializeWrite(dir, async () => {
            const started = performance.now(), currentHeadId = sqlite.getHeadId(dir, { fresh: true })
            if (!currentHeadId) { stopped = true; return }
            if (currentHeadId !== markedHead) { await mark(currentHeadId); markedHead = currentHeadId }
            const deletable = []
            for (const item of slice) { if (marked.has(item.ref)) kept++; else deletable.push(item) }
            const deleted = sqlite.deleteBlocksBatch(dir, deletable, cutoff)
            removed += deleted.removed; bytes += deleted.bytes; kept += deletable.length - deleted.removed
            lockHolds++; maxLockMs = Math.max(maxLockMs, Math.round(performance.now() - started))
          }))
          if (i + BATCH < candidates.length) await new Promise(resolve => setImmediate(resolve))
        }
        if (!stopped && removed > 0) await sqlite.reclaimSpace(dir, { signal })
        return { reachable: marked.size, kept, removed, bytes, repackedPacks: 0, lockHolds, maxLockMs, stopped }
      }

      const inodes = new Map()
      async function* listed(directoryPath) {
        let handle
        try { handle = await opendir(directoryPath, { bufferSize: 256 }) } catch (error) { if (error.code === 'ENOENT') return; throw error }
        let batch = []
        for await (const entry of handle) { batch.push(entry.name); if (batch.length >= SWEEP_LIST_BATCH) { yield batch; batch = [] } }
        if (batch.length) yield batch
      }
      async function removeChecked({ file, ref, pack }) {
        let info
        try { info = await stat(file) } catch (error) { if (error.code === 'ENOENT') return; throw error }
        if (info.mtimeMs > cutoff || (pack && info.nlink - (inodes.get(`${info.dev}:${info.ino}`)?.removed ?? 0) !== 1)) {
          if (ref) kept++; return
        }
        removed++
        if (dryRun) {
          const key = `${info.dev}:${info.ino}`, entry = inodes.get(key) || { nlink: info.nlink, size: info.size, removed: 0 }
          entry.removed++; inodes.set(key, entry); return
        }
        if (info.nlink === 1) bytes += info.size
        try { await unlinkFile(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
      }
      async function removeFile(item) {
        if (item.ref && marked.has(item.ref)) { kept++; return }
        if (reusing.has(item.file)) { if (item.ref) kept++; return }
        const work = removeChecked(item)
        removing.set(item.file, work)
        try { await work } finally { if (removing.get(item.file) === work) removing.delete(item.file) }
      }
      async function removeAll(files) {
        const step = async pointer => {
          const started = performance.now()
          if (pointer === undefined) { stopped = true; return }
          const { headId, format } = parseHeadPointer(pointer)
          if (format === SQLITE_FORMAT) { stopped = true; return }
          if (headId !== markedHead) { await mark(headId); markedHead = headId }
          if (signal?.aborted) { stopped = true; return }
          // Finish every submitted unlink (including on error) before releasing
          // the head lock. The budget only limits starting another batch.
          do {
            await runPool(files.splice(0, SWEEP_PARALLEL), SWEEP_PARALLEL, removeFile)
          } while (files.length && !signal?.aborted && performance.now() < started + RELAYOUT_YIELD_MS)
          lockHolds++; maxLockMs = Math.max(maxLockMs, Math.round(performance.now() - started))
        }
        while (files.length && !stopped) {
          if (signal?.aborted) { stopped = true; return }
          const pointer = await promotion.read(headPath)
          if (pointer === undefined) { stopped = true; return }
          const { headId, format } = parseHeadPointer(pointer)
          if (format === SQLITE_FORMAT) { stopped = true; return }
          if (headId !== markedHead) { await mark(headId); markedHead = headId }
          if (dryRun) await step(pointer)
          else await exclusive(() => promotion.update(headPath, async currentPointer => { await step(currentPointer); return undefined }))
        }
      }
      for await (const shards of listed(blocks)) for (const shard of shards) {
        if (stopped) break
        if (!HEX2.test(shard)) continue
        for await (const names of listed(path.join(blocks, shard))) {
          const files = []
          for (const name of names) {
            const ref = name.slice(0, -5)
            if (!name.endsWith('.json') || !HEX64.test(ref)) continue
            if (marked.has(ref)) kept++; else files.push({ file: path.join(blocks, shard, name), ref })
          }
          await removeAll(files)
          if (stopped) break
        }
      }
      if (!stopped) for await (const names of listed(path.join(blocks, '.packs'))) {
        await removeAll(names.filter(n => n.endsWith('.json')).map(n => ({ file: path.join(blocks, '.packs', n), pack: true })))
        if (stopped) break
      }
      if (dryRun) for (const entry of inodes.values()) if (entry.removed >= entry.nlink) bytes += entry.size
      let repacked = { packs: 0, bytes: 0 }
      if (!dryRun && !stopped && !independentFiles) {
        await exclusive(() => promotion.update(headPath, async pointer => {
          if (signal?.aborted || pointer === undefined || parseHeadPointer(pointer).format === SQLITE_FORMAT) {
            stopped = true
            return
          }
          const started = performance.now()
          repacked = await repack(dir, cutoff)
          lockHolds++; maxLockMs = Math.max(maxLockMs, Math.round(performance.now() - started))
        }))
      }
      return { reachable: marked.size, kept, removed, bytes: bytes + repacked.bytes, repackedPacks: repacked.packs, lockHolds, maxLockMs, stopped }
    })
  }

  async function layout(dir, headId, visit) {
    const seen = new Set(), pages = []
    let unit = 0
    async function load(ref) {
      let value = cachedBlock(dir, ref)
      if (value === undefined) {
        value = await scheduleRead(async () => {
          const bytes = await readFile(blobPath(dir, ref))
          onIO({ kind: 'read', bytes: bytes.length, chatId: path.basename(dir), ref, reason: 'relayout' })
          return admitFile(dir, ref, bytes, { force: true })
        }, 'background').promise
      }
      const dirId = dirIds.get(dir)
      return { value, pack: (dirId === undefined ? undefined : packed.get(`${dirId}:${ref}`)?.pack[0]) ?? ref }
    }
    async function walk(roots) {
      const stack = [...roots].reverse()
      while (stack.length) {
        const [ref, required] = stack.pop()
        if (seen.has(ref)) continue
        let loaded
        try { loaded = await load(ref) } catch (error) { if (error.code === 'ENOENT' && !required) continue; throw error }
        const { value } = loaded
        if (ref !== headId && ['head', 'entries', 'entry'].includes(value.kind)) continue
        seen.add(ref); await visit(ref, value, loaded.pack, unit)
        if (value.kind === 'page') pages.push(value)
        const next = value.kind === 'index' ? value.children.filter(Boolean).map(child => [child, true])
          : value.kind === 'head' || value.kind === 'page' ? [] : hexRefs(value).map(child => [child, false])
        for (let i = next.length - 1; i >= 0; i--) stack.push(next[i])
      }
    }
    const head = validateHead((await load(headId)).value, path.basename(dir))
    await walk([[headId, true], [head.metadataId, true], [head.stateId, true]])
    pages.length = 0; unit++
    if (head.root) await walk([[head.root, true]])
    for (let p = pages.length - 1; p >= 0; p--) for (let m = pages[p].messages.length - 1; m >= 0; m--) {
      unit++
      await walk(hexRefs(pages[p].messages[m]).map(ref => [ref, false]))
    }
  }

  async function relayout(id, { dryRun = false } = {}) {
    const dir = directory(id), pointer = await promotion.read(path.join(dir, 'head.json'))
    if (pointer === undefined) return undefined
    const reference = parseHeadPointer(pointer)
    if (reference.format === SQLITE_FORMAT) {
      return {
        headId: sqlite.getHeadId(dir), blocks: 0, bytes: 0, packs: 0, visits: 0, ideal: 0, relinked: 0, written: 0,
        measureMs: 0, writeMs: 0, relinkMs: 0, lockHolds: 0, maxLockMs: 0, fragmented: false, skipped: 'sqlite'
      }
    }
    const units = new Map(), sources = new Set()
    let blocks = 0, bytes = 0, phase = performance.now()
    forget(dir)
    const touch = (unit, key) => { if (!units.has(unit)) units.set(unit, { packs: new Set(), groups: new Set() }); return units.get(unit)[key] }
    const ideal = packer(async () => {})
    await layout(dir, reference.headId, async (ref, value, pack, unit) => {
      const size = Buffer.byteLength(JSON.stringify(value)) + 70
      blocks++; bytes += size; sources.add(pack); touch(unit, 'packs').add(pack)
      touch(unit, 'groups').add(await ideal.add(ref, size))
    })
    const sum = key => [...units.values()].reduce((total, u) => total + u[key].size, 0)
    const result = {
      headId: reference.headId, blocks, bytes, packs: sources.size, visits: sum('packs'), ideal: sum('groups'),
      relinked: 0, written: 0, measureMs: Math.round(performance.now() - phase), writeMs: 0, relinkMs: 0, lockHolds: 0, maxLockMs: 0
    }
    result.fragmented = result.visits > RELAYOUT_RATIO * result.ideal && result.visits - result.ideal >= RELAYOUT_MIN_EXCESS
    if (dryRun || independentFiles || !result.fragmented) return result
    const packDir = path.join(dir, 'blocks', '.packs'), written = []
    await mkdir(packDir, { recursive: true })
    const output = packer(async group => {
      if (group.length === 1) return
      const { target, byteLength } = await writePackFile(packDir, group)
      onIO({ kind: 'write', type: 'block-pack', bytes: byteLength, reason: 'relayout' })
      result.written += byteLength
      written.push({ target, refs: group.map(([ref]) => ref) })
    })
    await layout(dir, reference.headId, async (ref, value) => { await output.add([ref, value], Buffer.byteLength(JSON.stringify(value)) + 70) })
    await output.end()
    await syncDirectory(packDir)
    result.writeMs = Math.round(performance.now() - (phase + result.measureMs)); phase = performance.now()
    const skipped = error => error.code === 'ENOENT' || LINK_UNSUPPORTED.has(error.code)
    let next = 0, index = 0
    const prepared = []
    async function prepare() {
      const batch = []
      while (batch.length < RELAYOUT_LINK_BATCH && next < written.length) {
        const { target, refs } = written[next]
        while (index < refs.length && batch.length < RELAYOUT_LINK_BATCH) batch.push([target, refs[index++]])
        if (index >= refs.length) { next++; index = 0 }
      }
      await runPool(batch, 8, async ([target, ref]) => {
        const destination = blobPath(dir, ref), temporary = `${destination}.relink-${randomUUID()}`
        try { await linkFile(target, temporary); prepared.push([temporary, destination]) }
        catch (error) { await rm(temporary, { force: true }); if (!skipped(error)) throw error }
      })
    }
    result.overBudget = 0
    try {
      while (next < written.length || prepared.length) {
        if (!prepared.length) { await prepare(); continue }
        let gone = false
        const directories = new Set()
        await promotion.update(path.join(dir, 'head.json'), async currentPointer => {
          if (currentPointer === undefined || parseHeadPointer(currentPointer).headId !== reference.headId) {
            gone = true
            return
          }
          const started = performance.now()
          do {
            await runPool(prepared.splice(0, 8), 8, async ([temporary, destination]) => {
              try {
                await stat(destination)
                await rename(temporary, destination)
                directories.add(path.dirname(destination))
                result.relinked++
              } catch (error) {
                await rm(temporary, { force: true })
                if (!skipped(error)) throw error
              }
            })
          } while (prepared.length && performance.now() < started + RELAYOUT_YIELD_MS)
          const held = performance.now() - started
          result.lockHolds++; result.maxLockMs = Math.max(result.maxLockMs, Math.round(held))
          if (held > RELAYOUT_STEP_MS) result.overBudget++
          return undefined
        })
        for (const d of directories) await syncDirectory(d)
        if (gone) break
      }
    } finally {
      for (const [temporary] of prepared.splice(0)) await rm(temporary, { force: true })
    }
    result.relinkMs = Math.round(performance.now() - phase)
    return result
  }

  return Object.freeze({
    create, commit, readHead, readHeadId, openConversation, readHistoryPage, readHistoryPageRefs, readHistoryPageByRef, readState,
    writeRecord, writeRecords, readRecord, readEntries, sweep, pruneEntries, relayout,
    withSession: (id, work) => sqlite.withSession(directory(id), work),
    close: id => sqlite.close(directory(id)),
    closeAll: () => sqlite.closeAll()
  })
}
