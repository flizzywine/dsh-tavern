import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, rm } from 'node:fs/promises'
import { createDurableFilePromotion } from '../durable-file-promotion.js'
import path from 'node:path'
import { currentBackgroundSessionId, referencedBackgroundSessionIds } from './background-identity.js'
import { deleteReservedSession } from './session-deletion-reservation.js'

// One game's data lives in many places on disk. This is the single list of them:
// export packs from it, deletion cleans by it, and a new per-game store must be added here.
const sha = value => createHash('sha256').update(String(value)).digest('hex')
const str = value => typeof value === 'string' ? value : ''
const safeName = value => /^[a-zA-Z0-9_-]+$/.test(value)

export function ownedRetiredForegroundSessions(chat) {
  // Old forks and portable imports could copy foreign foreground ids. Only a
  // locally recorded rotation proves retirement ownership for these saves.
  if ((chat.forkedFrom || chat.importedSave) && chat.retiredForegroundOwner !== chat.id) return []
  return (Array.isArray(chat.retiredForegroundSessionIds) ? chat.retiredForegroundSessionIds : [])
    .map(str).filter(id => id && id !== chat.sessionId)
}

/**
 * Categories:
 *   core       the save itself (chat storage and registrations); removed by the conversation registry
 *   product    player-visible results kept with the game (scene image records)
 *   subsession native DSH sessions of this game: foreground and every background/image agent
 *   log        audit logs and diagnostics that can be dropped
 *   cache      transient state rebuilt on demand
 */
export function createGameFootprint({
  dataRoot, sessionsRoot = path.join(path.dirname(dataRoot), 'sessions'), readdir: listDirectory = readdir,
  getSessionPersistence = () => undefined, allowLegacySessionDeletion = false,
}) {
  const root = path.resolve(dataRoot)
  const sessionRoot = path.resolve(sessionsRoot)
  const file = relative => path.join(root, relative)

  function nativeTarget(item) {
    const directory = typeof item === 'string' ? item : item?.path
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) return null
    const resolved = path.resolve(directory)
    const relative = path.relative(sessionRoot, resolved)
    if (path.isAbsolute(relative)) return null
    const [project, id, ...rest] = relative.split(path.sep)
    if (!project || project === '..' || !safeName(id || '') || rest.length || item?.sessionId && item.sessionId !== id) return null
    const target = { path: resolved, sessionId: id, ...(typeof item?.identity === 'string' ? { identity: item.identity } : {}) }
    if (item?.orphan) {
      const { parentSession, createdAt } = item.orphan
      if (!safeName(str(parentSession)) || parentSession === id || !Number.isFinite(createdAt)) return null
      target.orphan = { parentSession, createdAt }
    }
    return target
  }

  async function directoryIdentity(directory) {
    try {
      // Both components come from the sessions tree. A replaced project symlink
      // must not redirect a cleanup to a different directory.
      if (!(await lstat(path.dirname(directory))).isDirectory()) return null
      const stat = await lstat(directory, { bigint: true })
      return stat.isDirectory() && stat.ino ? [stat.dev, stat.ino, stat.birthtimeNs].join(':') : null
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  function isMissingSessionError(error) {
    return error?.code === 'ENOENT' || error?.code === 'SESSION_NOT_FOUND'
  }

  async function verifyNativeLocation(persistence, target, legacy) {
    let snapshot
    try { snapshot = await persistence.stat(target.sessionId) }
    catch (error) {
      if (isMissingSessionError(error) && !(await directoryIdentity(target.path))) return false
      throw error
    }
    if (!snapshot && !(await directoryIdentity(target.path))) return false
    const location = snapshot?.location ?? (legacy && snapshot?.header ? await persistence.locate(snapshot.header) : null)
    if (snapshot?.header?.id !== target.sessionId || location?.kind !== 'jsonl' || typeof location.path !== 'string' ||
        !path.isAbsolute(location.path) || path.dirname(path.resolve(location.path)) !== target.path) {
      throw new Error('宿主无法确认待删除的原生会话目录：' + target.sessionId)
    }
    if (target.orphan) {
      const { parentSession, createdAt } = target.orphan
      if (snapshot.header.origin !== 'subagent' || snapshot.header.parentSession !== parentSession ||
        snapshot.header.createdAt !== createdAt) return false
      if (await persistence.stat(parentSession)) return false
    }
    return true
  }

  async function removeNativeSession(target) {
    const actual = await directoryIdentity(target.path)
    if (!actual) return false
    // Older persisted plans only recorded a pathname. Its present occupant
    // cannot be attributed to that plan after a restart.
    if (!target.identity) throw new Error('缺少原生会话目录的删除凭据：' + target.sessionId)
    if (actual !== target.identity) return false
    const persistence = getSessionPersistence()
    if (!persistence) throw new Error('宿主会话存储尚未就绪')
    const legacy = !target.orphan && allowLegacySessionDeletion && typeof persistence.locate === 'function' &&
      !('reserveDeletion' in persistence) && !('capabilities' in persistence)
    if (!legacy) {
      try {
        return await deleteReservedSession(persistence, target.sessionId, async () => {
          if (!await verifyNativeLocation(persistence, target, false)) return false
          return await directoryIdentity(target.path) === target.identity
        })
      } catch (error) {
        if (isMissingSessionError(error) && !(await directoryIdentity(target.path))) {
          return false
        }
        throw error
      }
    }
    if (!await verifyNativeLocation(persistence, target, true)) return false
    if (await directoryIdentity(target.path) !== target.identity) return false
    await rm(target.path, { recursive: true, force: true })
    return true
  }

  async function readJson(relative) {
    try { return JSON.parse(await readFile(file(relative), 'utf8')) } catch { return null }
  }

  // Native sessions are stored under a directory derived from their working directory,
  // which differs between installs and old versions; find each id in every project.
  async function nativeSessionDirectories(ids, { strict = false } = {}) {
    const wanted = new Set(ids.filter(safeName))
    if (!wanted.size) return []
    let projects
    try { projects = await listDirectory(sessionsRoot, { withFileTypes: true }) }
    catch (error) {
      if (strict && error.code !== 'ENOENT') throw error
      return []
    }
    const found = []
    for (const project of projects) {
      if (!project.isDirectory()) continue
      let entries
      try { entries = await listDirectory(path.join(sessionsRoot, project.name), { withFileTypes: true }) }
      catch (error) {
        if (strict && error.code !== 'ENOENT') throw error
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || !wanted.has(entry.name)) continue
        const directory = path.join(sessionRoot, project.name, entry.name)
        const identity = await directoryIdentity(directory)
        if (identity) found.push({ path: directory, sessionId: entry.name, identity })
      }
    }
    return found
  }

  // ownsSession(id): whether a background session really belongs to this game. Imported
  // saves and old bugs can leave another game's ids in history; never delete those.
  // One batch = one sessions-tree scan and one ownership probe per session id: bulk
  // deletion used to re-list every project directory once per game.
  async function describeMany(chats, { ownsSession = async () => true } = {}) {
    const prepared = []
    for (const chat of chats) {
      const chatId = str(chat?.id)
      if (!safeName(chatId)) throw new Error('无效的游戏编号')
      const foreground = str(chat.sessionId)
      const sceneAgent = await readJson('scene-images/' + sha(chatId) + '/agent.json')
      const retiredForeground = new Set(ownedRetiredForegroundSessions(chat))
      const background = new Set([
        currentBackgroundSessionId(chat), ...referencedBackgroundSessionIds(chat),
        ...(Array.isArray(chat.backgroundHistoryIds) ? chat.backgroundHistoryIds : []),
        chat.candidates?.traceSessionId, ...(Array.isArray(chat.candidates?.traceSessionIds) ? chat.candidates.traceSessionIds : []),
        sceneAgent?.sessionId
      ].map(str).filter(id => id && id !== foreground && !retiredForeground.has(id)))
      prepared.push({ chat, chatId, foreground, retiredForeground, background })
    }
    // Ownership is per game: one id can be a parent for one save and a stray for another.
    const ownership = new Map()
    for (const entry of prepared) {
      for (const id of [...entry.background]) {
        const key = entry.chatId + '\u0000' + id
        let owned = ownership.get(key)
        // Second argument keeps the per-game context available without changing the
        // positional contract existing callers (and tests) rely on.
        if (owned === undefined) { owned = await ownsSession(id, entry.chat); ownership.set(key, owned) }
        if (!owned) entry.background.delete(id)
      }
    }
    const wanted = [...new Set(prepared.flatMap(entry => [entry.foreground, ...entry.retiredForeground, ...entry.background]))].filter(safeName)
    const directories = new Map()
    for (const session of await nativeSessionDirectories(wanted)) if (!directories.has(session.sessionId)) directories.set(session.sessionId, session)
    return prepared.map(function (entry) {
      const { chat, chatId, foreground, retiredForeground, background } = entry
      const sessionIds = [foreground, ...retiredForeground, ...background].filter(Boolean)
      const items = []
      const add = (category, relative, kind = 'file') => items.push({ category, kind, path: file(relative) })
      add('product', 'scene-images/' + sha(chatId), 'dir')
      add('log', 'model-requests/' + chatId, 'dir')
      add('log', 'worldbook-recalls/' + chatId, 'dir')
      add('log', 'diagnostics/scene-' + sha(chatId) + '.json')
      add('log', 'diagnostics/scene-' + sha(chatId), 'dir')
      add('log', 'diffs/polish-' + chatId + '.html')
      const importOperation = str(chat.importHistory?.operationId)
      if (safeName(importOperation)) add('log', 'chat-imports/' + importOperation + '.json')
      add('cache', '.conversation-locks/' + chatId, 'dir')
      for (const id of sessionIds) {
        add('log', 'model-request-sessions/' + encodeURIComponent(id) + '.json')
        for (const kind of ['mvu', 'api-calls', 'compatibility']) add('log', 'diagnostics/' + kind + '-' + sha(id) + '.json')
        add('log', 'diagnostics/mvu-' + sha(id) + '.jsonl')
        add('cache', 'template-work/' + sha(id) + '.json')
        if (safeName(id)) add('cache', 'session-prefixes/' + id + '.json')
      }
      for (const id of sessionIds) {
        const found = directories.get(id)
        if (found) items.push({ category: 'subsession', kind: 'dir', ...found, foreground: id === foreground })
      }
      return { chatId, foregroundSessionId: foreground, backgroundSessionIds: [...background], items }
    })
  }

  async function describe(chat, options = {}) {
    return (await describeMany([chat], options))[0]
  }

  // Everything except the core save, which the conversation registry removes first.
  async function removeLeftovers(footprint) {
    const failures = []
    for (const item of footprint.items) {
      if (item.category === 'core') continue
      const resolved = path.resolve(item.path)
      try {
        if (item.category === 'subsession') {
          const target = nativeTarget(item)
          if (target) await removeNativeSession(target)
        } else if (resolved.startsWith(root + path.sep)) {
          await rm(resolved, { recursive: true, force: true })
        }
      } catch (error) { failures.push({ path: resolved, error: String(error?.message || error) }) }
    }
    return { failures }
  }

  // Scene image records belong to the game; the image agent binding is rebuilt after import.
  async function readSceneFiles(chatId) {
    const dir = file('scene-images/' + sha(chatId))
    let names
    try { names = await readdir(dir, { withFileTypes: true }) } catch { return [] }
    const files = []
    for (const entry of names) if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'agent.json') files.push({ path: entry.name, content: await readFile(path.join(dir, entry.name)) })
    return files
  }
  async function readSceneWorldbook(digest) {
    if (!safeName(str(digest))) return null
    try { return await readFile(file('scene-images/worldbooks/' + digest + '.json')) } catch { return null }
  }
  // A still-owned session can be retried at the next startup. Store the
  // original directory identity across retries.
  const pendingPath = file('pending-session-deletions.json')
  const pendingFiles = createDurableFilePromotion()
  function pendingItems(raw) {
    const value = raw ? JSON.parse(raw) : []
    if (!Array.isArray(value)) throw new Error('延迟删除队列格式无效')
    return value
  }
  async function deferSessionDeletion(items) {
    if (!items.length) return
    await pendingFiles.update(pendingPath, raw => {
      const targets = [...pendingItems(raw), ...items].map(nativeTarget).filter(Boolean)
      return JSON.stringify([...new Map(targets.map(target => [JSON.stringify(target), target])).values()])
    })
  }
  async function deferOrphanedChildren(children) {
    const persistence = getSessionPersistence()
    if (typeof persistence?.reserveDeletion !== 'function' || persistence.capabilities?.()?.delete !== true) return
    const byId = new Map(children.map(header => [header.id, header]))
    const directories = await nativeSessionDirectories([...byId.keys()], { strict: true })
    await deferSessionDeletion(directories.map(directory => {
      const { parentSession, createdAt } = byId.get(directory.sessionId)
      return { ...directory, orphan: { parentSession, createdAt } }
    }))
  }
  async function processDeferredDeletions({ orphanedParents } = {}) {
    let removed = 0
    await pendingFiles.update(pendingPath, async raw => {
      const remaining = []
      for (const entry of pendingItems(raw)) {
        const target = nativeTarget(entry)
        if (!target) continue
        if (orphanedParents && !orphanedParents.has(target.orphan?.parentSession)) {
          remaining.push(target)
          continue
        }
        try { if (await removeNativeSession(target)) removed++ }
        catch { remaining.push(target) }
      }
      // Keep failed deletions for the next start; enqueue and drain share one lock.
      return raw === undefined ? undefined : JSON.stringify(remaining)
    })
    return removed
  }
  // Games deleted before deletion cleaned by this list (2026-10-07) left their scene image
  // records behind. Remove each record folder whose game no longer has a save; when the
  // saves cannot be listed, nothing is removed.
  async function sweepDeletedGameImages() {
    let entries
    try { entries = await readdir(file('chats'), { withFileTypes: true }) } catch { return 0 }
    const live = new Set(entries.map(entry => entry.isDirectory() ? entry.name : entry.name.endsWith('.json') ? entry.name.slice(0, -5) : '')
      .filter(id => id.startsWith('chat-')).map(sha))
    let folders
    try { folders = await readdir(file('scene-images'), { withFileTypes: true }) } catch { return 0 }
    let removed = 0
    for (const folder of folders) {
      if (!folder.isDirectory() || !/^[0-9a-f]{64}$/.test(folder.name) || live.has(folder.name)) continue
      try { await rm(file('scene-images/' + folder.name), { recursive: true, force: true }); removed++ } catch {}
    }
    return removed
  }
  // 清理已退休的后台 Session 磁盘目录及其附属缓存文件。
  // 若宿主内存仍加载着该 Session，改走延迟删除队列在下次启动加载前安全移除。
  async function purgeRetiredSessions(sessionIds, { isLoaded = () => false } = {}) {
    const candidates = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).map(str).filter(safeName))]
    if (!candidates.length) return { removed: [], deferred: [], missing: [] }
    const directories = await nativeSessionDirectories(candidates)
    const dirById = new Map(directories.map(entry => [entry.sessionId, entry]))
    const removed = []
    const deferred = []
    const missing = []
    const deferItems = []
    for (const id of candidates) {
      const target = dirById.get(id)
      // 同步清理关联的小缓存/请求日志，即使原生目录已不存在也顺带收尾。
      for (const extra of [
        file('session-prefixes/' + id + '.json'),
        file('model-request-sessions/' + encodeURIComponent(id) + '.json')
      ]) {
        try { await rm(extra, { force: true }) } catch {}
      }
      if (!target) { missing.push(id); continue }
      if (isLoaded(id)) {
        deferItems.push(target)
        deferred.push(id)
        continue
      }
      try {
        if (await removeNativeSession(target)) removed.push(id)
        else missing.push(id)
      } catch {
        deferItems.push(target)
        deferred.push(id)
      }
    }
    if (deferItems.length) await deferSessionDeletion(deferItems)
    return { removed, deferred, missing }
  }
  return Object.freeze({ describe, describeMany, removeLeftovers, readSceneFiles, readSceneWorldbook, deferSessionDeletion, deferOrphanedChildren, processDeferredDeletions, sweepDeletedGameImages, purgeRetiredSessions })
}
