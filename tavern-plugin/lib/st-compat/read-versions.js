import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

// ST sends whole documents. Keep the original read per document (two tabs may
// share a session), without putting host paths or a second book in the payload.
export function createReadVersions() {
  const reads = new Map()
  let bytes = 0

  function touch(id, read) {
    reads.delete(id)
    reads.set(id, read)
    return id
  }

  // Identical settings reads share immutable bytes, not a writer identity.
  // The suffix distinguishes independent reads without keeping one copy
  // of the settings per world-list refresh.
  function snapshotId(token) {
    if (typeof token !== 'string') return
    const dot = token.indexOf('.')
    if (dot < 0) return token
    const id = token.slice(0, dot)
    const index = token.slice(dot + 1)
    if (/^[1-9]\d*$/.test(index) && Number(index) <= reads.get(id)?.aliases) return id
  }

  // A cloned ST document carries the same id. Advancing it in place would
  // silently turn an older clone into a writer based on the newest values.
  function remember(sessionId, name, value, { implicit = false, reuse = false, source, previous } = {}) {
    const json = JSON.stringify(value)
    // After a rename the body still references the deleted name. Follow
    // the destination's own chain, starting at its first successful copy.
    if (previous) source = reads.get(previous)?.source ?? previous
    // Refreshing world_names repeatedly also downloads the same settings.
    // Do not evict open editors for identical, immutable snapshots.
    if (reuse) {
      for (const [id, read] of reads) {
        if (read.aliases !== undefined && read.sessionId === sessionId && read.name === name && read.json === json) {
          touch(id, read)
          return id + '.' + (++read.aliases)
        }
      }
    }
    // An active editor still depends on its initial token for clone checks
    // and save-as, even after many autosaves. Evict inactive reads first.
    const root = snapshotId(source)
    const initial = reads.get(root)
    if (initial && initial.sessionId === sessionId && initial.name === name) touch(root, initial)
    const id = randomUUID()
    const size = Buffer.byteLength(json)
    // Keep even a single large book editable, but never retain many of them.
    while (reads.size && (reads.size >= 128 || bytes + size > 32 * 1024 * 1024)) {
      const oldest = reads.keys().next().value
      bytes -= reads.get(oldest).size
      reads.delete(oldest)
    }
    reads.set(id, { sessionId, name, json, size, implicit, source, aliases: reuse ? 0 : undefined })
    bytes += size
    return id
  }

  function receipt(sessionId, id) {
    const read = reads.get(snapshotId(id))
    if (!read || read.sessionId !== sessionId) {
      throw Object.assign(new Error('读取版本缺失或已过期，请重新读取后再保存'), { status: 409 })
    }
    return read
  }

  function lookup(sessionId, name, id) {
    const read = receipt(sessionId, id)
    if (read.name !== name) throw Object.assign(new Error('读取版本与目标不匹配'), { status: 409 })
    return JSON.parse(read.json)
  }

  function forget(sessionId, name) {
    for (const [id, read] of reads) {
      if (read.sessionId !== sessionId || read.name !== name) continue
      bytes -= read.size
      reads.delete(id)
    }
  }

  // Newly created ST books can be cached without an id. Recognize an
  // unchanged save-as against the last such write for each other name.
  // A match can only restrict the operation to creating a new file.
  function copySource(sessionId, name, value) {
    const latest = new Map()
    for (const [id, read] of reads) {
      if (read.sessionId === sessionId && read.implicit && read.name !== name) latest.set(read.name, id)
    }
    if (!latest.size) return undefined
    const size = Buffer.byteLength(JSON.stringify(value))
    for (const id of latest.values()) {
      const read = reads.get(id)
      if (read.size === size && isDeepStrictEqual(JSON.parse(read.json), value)) return id
    }
  }

  function isContinuation(sessionId, name, id, source) {
    const read = reads.get(id)
    return source !== undefined && !!read && read.sessionId === sessionId && read.name === name && read.source === source
  }

  return { remember, lookup, forget, copySource, isContinuation, nameOf: (sessionId, id) => receipt(sessionId, id).name }
}

export async function saveToHost(work) {
  try {
    const saved = await work()
    if (!saved?.updated) throw Object.assign(new Error('宿主未接受保存，请重新读取'), { status: 409 })
    return saved
  } catch (error) {
    if (!error.status && !error.code) error.status = 409
    throw error
  }
}
