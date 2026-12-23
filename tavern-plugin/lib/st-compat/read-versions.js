import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

const sourceKey = randomBytes(32)

function sourceTag(sessionId, nonce, name) {
  return createHmac('sha256', sourceKey).update(JSON.stringify([sessionId, nonce, name])).digest()
}

// ST sends whole documents. Keep the original read per document (two tabs may
// share a session), without putting host paths or a second book in the payload.
export function createReadVersions({ identifySource = false } = {}) {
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
  function remember(sessionId, name, value, { reuse = false, source, previous } = {}) {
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
    const nonce = randomUUID()
    const id = identifySource
      ? [nonce, Buffer.from(name).toString('base64url'), sourceTag(sessionId, nonce, name).toString('base64url')].join('~')
      : nonce
    const size = Buffer.byteLength(json)
    // Keep even a single large book editable, but never retain many of them.
    while (reads.size && (reads.size >= 128 || bytes + size > 32 * 1024 * 1024)) {
      const oldest = reads.keys().next().value
      bytes -= reads.get(oldest).size
      reads.delete(oldest)
    }
    reads.set(id, { sessionId, name, json, size, source, aliases: reuse ? 0 : undefined })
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

  // The authenticated name can still fence a failed rename after its read
  // baseline is evicted. It cannot authorize a save without that baseline.
  function sourceName(sessionId, id) {
    if (!identifySource || typeof id !== 'string' || id.length > 4096) return undefined
    const parts = id.split('~')
    if (parts.length !== 3) return undefined
    const [nonce, encodedName, signature] = parts
    const name = Buffer.from(encodedName, 'base64url').toString('utf8')
    const tag = Buffer.from(signature, 'base64url')
    const expected = sourceTag(sessionId, nonce, name)
    if (tag.length === expected.length && timingSafeEqual(tag, expected)) return name
  }

  function isContinuation(sessionId, name, id, source) {
    const read = reads.get(id)
    return source !== undefined && !!read && read.sessionId === sessionId && read.name === name && read.source === source
  }

  return { remember, lookup, forget, sourceName, isContinuation }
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
