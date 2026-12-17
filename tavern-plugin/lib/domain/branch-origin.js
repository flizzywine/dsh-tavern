// A Tavern branch is a forked conversation, not a delegated subagent.
// The host's own fork writes `parentSession` + `isSeeded` and no `origin`; the page
// then reads the branch's history like any other Session and keeps the game's
// composer. Branches forked by older Tavern versions carried `origin: "subagent"`
// without the `subagent/descriptor` that marker now requires, so DSH 0.2.1 answers
// every history read with "subagent descriptor is corrupt" and replaces the game's
// composer with its read-only subagent seat. The stale marker is dropped here; a
// session that really was delegated keeps its descriptor and is left untouched.
import { matchesEventType } from './session-events.js'
import { randomUUID } from 'node:crypto'
import { open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { parseSessionHeaderFrame, parseSessionLog, encodeCurrentGeneration } from './session-log-codec.js'

function refuse(reason) {
  return { ok: false, changed: false, reason: reason || '未知原因' }
}

/**
 * Decide whether one stored branch log still carries the stale subagent marker.
 * @param buffer - current-generation session log bytes.
 * @param catalog - host session format catalog.
 * @param sessionId - expected session id, when known.
 * @returns `{ ok, changed, bytes?, reason }`; bytes only when the header changed.
 */
export function withoutBranchSubagentOrigin(buffer, catalog, sessionId) {
  if (typeof catalog?.createRestore !== 'function' || typeof catalog?.encodeCurrentHeader !== 'function') {
    return refuse('宿主会话格式目录不可用')
  }
  let parsed
  try { parsed = parseSessionLog(buffer) } catch (error) { return refuse(error.message || String(error)) }
  const header = parsed.header
  if (header?.version !== catalog.currentVersion) return refuse('不是当前版本会话日志')
  if (sessionId && header.id !== sessionId) return refuse('会话日志头部 ID 与请求不符')
  if (header.origin !== 'subagent') return { ok: true, changed: false, reason: '不是按子智能体记录的会话' }
  // The host delegated this session: its descriptor is the record both sides rely on.
  if (parsed.events.some(event => matchesEventType(event, 'subagent/descriptor'))) {
    return { ok: true, changed: false, reason: '会话带子智能体描述，保持原样' }
  }
  return rewriteParsedLog(parsed, catalog, artifact => {
    const { origin: _stale, ...restored } = artifact.header
    return { ...artifact, header: restored }
  }, '已把分支恢复成普通分叉会话')
}

/**
 * Re-encode one parsed current-generation log with `edit` applied to its strictly
 * restored artifact. The rewritten generation must open exactly like the one it replaces.
 * @returns `{ ok, changed, bytes?, reason }` like {@link withoutBranchSubagentOrigin}.
 */
export function rewriteParsedLog(parsed, catalog, edit, reason) {
  let artifact
  try {
    const restore = catalog.createRestore(parsed.header, { recovery: 'strict', validation: 'current' })
    // One row at a time: never hold two copies of a whole log.
    for (const event of parsed.events) restore.decodeRow(structuredClone(event))
    artifact = restore.finish()
  } catch (error) {
    return refuse(error.message || String(error))
  }
  let bytes
  try {
    bytes = encodeCurrentGeneration(edit(artifact), catalog)
  } catch (error) {
    return refuse(error.message || String(error))
  }
  try {
    const verify = parseSessionLog(bytes)
    const restore = catalog.createRestore(verify.header, { recovery: 'strict', validation: 'current' })
    for (const event of verify.events) restore.decodeRow(structuredClone(event))
    restore.finish()
  } catch (error) {
    return refuse('改写后无法读回：' + (error.message || String(error)))
  }
  return { ok: true, changed: true, bytes, reason }
}

/**
 * Rewrite one stored log with `decide(bytes)`'s result. A healthy log is never
 * touched, and the original generation is kept beside it.
 */
export async function rewriteStoredLog(file, decide, label = 'tavern-branch-origin', { canRewrite = () => true, acquireLease } = {}) {
  let original, before
  try {
    before = await stat(file, { bigint: true })
    original = await readFile(file)
  }
  catch (error) { return { ...refuse(error.message || String(error)), written: false } }
  const decided = decide(original)
  if (!decided.ok || !decided.changed) return { ...decided, written: false, file }
  const deferred = () => ({ ...refuse('会话日志已变化或已打开，下次打开时处理'), retry: true, written: false, file })
  let lease
  try {
    lease = await acquireLease?.()
  } catch (error) {
    if (error?.name === 'SessionAlreadyOwnedError') return deferred()
    throw error
  }
  const stillCurrent = async () => {
    const after = await stat(file, { bigint: true })
    return ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key]) && canRewrite()
  }
  const backup = file + '.bak-' + label
  const temporary = file + '.tmp-' + label + '-' + randomUUID()
  try {
    if (!await stillCurrent()) return deferred()
    await writeFile(temporary, decided.bytes, { flag: 'wx' })
    try { await writeFile(backup, original, { flag: 'wx' }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    if (!await stillCurrent()) return deferred()
    await rename(temporary, file)
  } finally {
    try { await rm(temporary, { force: true }) }
    finally { await lease?.release() }
  }
  return { ...decided, written: true, backup, file }
}

async function hasOrdinaryHeader(file, catalog, sessionId) {
  if (!sessionId || catalog?.currentVersion !== 4 || typeof catalog.readHeader !== 'function'
    || typeof catalog.createRestore !== 'function' || typeof catalog.encodeCurrentHeader !== 'function') return false
  try {
    const handle = await open(file, 'r')
    try {
      const prefix = Buffer.alloc(8 * 1024)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      const header = parseSessionHeaderFrame(prefix.subarray(0, bytesRead))
      if (header?.type !== 'session' || header.version !== catalog.currentVersion || header.id !== sessionId
        || Object.hasOwn(header, 'origin')) return false
      const decoded = catalog.readHeader(header)
      return decoded.status === 'current' && decoded.header?.id === sessionId && decoded.header.origin === undefined
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
}

/** Rewrite one stored branch log without the stale marker. */
export async function repairBranchOriginFile(file, catalog, sessionId, options) {
  // This repair only concerns the marker. Native readers still validate the body.
  if (await hasOrdinaryHeader(file, catalog, sessionId)) {
    return { ok: true, changed: false, reason: '不是按子智能体记录的会话', written: false, file }
  }
  return rewriteStoredLog(file, bytes => withoutBranchSubagentOrigin(bytes, catalog, sessionId), 'tavern-branch-origin', options)
}
