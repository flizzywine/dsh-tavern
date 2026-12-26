import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { mergeWorldbookWrite, worldbookWriteIntent } from '../domain/worldbook-write.js'
import { createReadVersions, saveToHost } from './read-versions.js'
import {
  requireSafeFilename,
  sanitizeFilename,
} from './storage.js'

function normalizeWorldInfoPayload(raw) {
  if (!raw || typeof raw !== 'object') return { entries: {} }
  if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) return raw
  if (Array.isArray(raw.entries)) {
    const entries = Object.create(null)
    raw.entries.forEach((entry, idx) => {
      const uid = entry?.uid ?? entry?.id ?? idx
      if (Object.hasOwn(entries, uid)) throw Object.assign(new Error('世界书条目编号重复'), { status: 400 })
      entries[String(uid)] = { uid, ...entry }
    })
    return { ...raw, entries }
  }
  return { entries: {}, ...raw }
}

export function createWorldInfoWrites({
  storage,
  listWorldBooks,
  getWorldBook,
  saveWorldBook,
  deleteWorldBook,
  importWorldBook,
  host,
}) {
  const versions = createReadVersions({ identifySource: true })
  // ST implements rename as two separate requests. Even clients which ignore
  // a failed edit must not delete the sole copy of the source immediately after.
  const copies = new Map()
  const copyOwner = randomUUID()
  const copyKey = (sessionId, name) => JSON.stringify([sessionId, name])
  let copySequence = 0
  const unverifiedCopies = new Map()
  let evictedCopy = 0

  function requireFreshDelete(sessionId, sequence) {
    unverifiedCopies.delete(sessionId)
    unverifiedCopies.set(sessionId, sequence)
    if (unverifiedCopies.size > 128) {
      const [oldest, at] = unverifiedCopies.entries().next().value
      evictedCopy = Math.max(evictedCopy, at)
      unverifiedCopies.delete(oldest)
    }
  }

  function beginCopy(sessionId, source, version, target, requiresReceipt) {
    const key = copyKey(sessionId, source)
    for (const copy of copies.values()) {
      if (copy.source === source) copy.requiresReceipt = true
    }
    const pending = { sessionId, source, version, target, id: ++copySequence, requiresReceipt: requiresReceipt || copies.has(key) }
    copies.delete(key)
    copies.set(key, pending)
    if (copies.size > 128) {
      const [oldest, previous] = copies.entries().next().value
      requireFreshDelete(previous.sessionId, ++copySequence)
      copies.delete(oldest)
    }
    return pending
  }

  function compatFilename(name) {
    return `${sanitizeFilename(name, 'worldinfo')}.json`
  }

  const copyFenceArea = 'worldinfo-copy-fences'

  async function readCopyOwner(name) {
    const file = compatFilename(name)
    const owner = await storage.readJson(`${copyFenceArea}/${file}`, null).catch(error => {
      // An interrupted exclusive create can leave a partial owner record.
      if (error instanceof SyntaxError) return false
      throw error
    })
    return await storage.statFile(copyFenceArea, `${file}.shared`) ? false : owner
  }

  async function registerCopy(name) {
    const fence = `${copyFenceArea}/${compatFilename(name)}`
    if (await storage.createJsonIfAbsent(fence, copyOwner)) return
    // Keep the first owner immutable. Once another copy is attempted, a
    // name-only delete can belong to either attempt, including across gateways.
    await storage.createJsonIfAbsent(`${fence}.shared`, true)
  }

  async function readCompatWorld(name, versioned) {
    const read = await storage.readBookFile(compatFilename(name), { versioned })
    if (!read) return null
    try {
      return { worldInfo: JSON.parse(read.bytes.toString('utf8')), file: { version: read.version, identity: read.identity } }
    } catch {
      return null
    }
  }

  async function listCompatWorldNames() {
    const files = await storage.listFiles('worldinfo')
    return files
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -'.json'.length))
  }

  async function catalogNames(sessionId) {
    if (!listWorldBooks || (host && !sessionId)) return []
    const catalog = await listWorldBooks(sessionId)
    const rows = Array.isArray(catalog) ? catalog : [
      ...(catalog?.standalone || []),
      ...(catalog?.embedded || []).filter(book => book.cardPath === catalog.sessionCardPath),
    ]
    return rows.map(row => typeof row === 'string' ? row : row?.name || row?.title).filter(Boolean)
  }

  async function listAllWorldNames(sessionId) {
    return [...new Set([...await catalogNames(sessionId), ...await listCompatWorldNames()])].sort()
  }

  async function loadHost(name, sessionId) {
    if (!host || !sessionId) return null
    try {
      return await host.loadWorldInfo(sessionId, name)
    } catch (error) {
      if (error.code === 'WORLDBOOK_NOT_BOUND') return null
      throw error
    }
  }

  async function requireIndependent(name, sessionId) {
    const safe = requireSafeFilename(name, 'world info name')
    if (safe !== name) throw Object.assign(new Error('Invalid world info name'), { status: 400 })
    if (host && sessionId && ((await catalogNames(sessionId)).includes(name) || await loadHost(name, sessionId))) {
      throw Object.assign(new Error('同名世界书属于资料库或本局，请先读取再编辑，或在世界书管理中操作'), { status: 409 })
    }
  }

  async function edit(name, data, sessionId, windowVersion, copyVersion, renameVersion, native) {
    const { _dshReadVersion: version, ...document } = data
    // Native rename saves the old document under a new name, then deletes
    // the old file. Never borrow the destination's cached write permission.
    const validEntries = document.entries && typeof document.entries === 'object'
    const headerSource = windowVersion && versions.sourceName(sessionId, windowVersion)
    const inferred = copyVersion === 'new' ? undefined : copyVersion || (headerSource && headerSource !== name ? windowVersion : undefined)
    let pending
    let base
    if (windowVersion && !inferred) {
      if (headerSource === undefined) requireFreshDelete(sessionId, ++copySequence)
      base = versions.lookup(sessionId, name, windowVersion)
      // The body retains the first read id while ST reuses the same object.
      // Only a receipt issued for that exact chain may supersede the body.
      if (version !== windowVersion && base.clientVersion !== version) {
        throw Object.assign(new Error('世界书读取版本不匹配，请重新读取'), { status: 409 })
      }
    } else if (version !== undefined || inferred) {
      const id = inferred ?? version
      const source = versions.sourceName(sessionId, id)
      if (source === undefined) {
        // A legacy or previous-process token cannot identify the old name.
        // Prevent name-only deletion until the caller explicitly rereads it.
        requireFreshDelete(sessionId, ++copySequence)
        throw Object.assign(new Error('读取版本缺失或已过期，请重新读取后再保存'), { status: 409 })
      }
      if (inferred && source === name) throw Object.assign(new Error('另存目标与原世界书相同'), { status: 409 })
      if (source === name) {
        base = versions.lookup(sessionId, name, id)
      } else {
        pending = await storage.withBookQueue(() =>
          beginCopy(sessionId, source, id, name, Boolean(copyVersion)))
        await registerCopy(source)
      }
    }
    if (!name) throw Object.assign(new Error('Missing world info name'), { status: 400 })
    if (!validEntries) throw Object.assign(new Error('世界书需要 entries 对象'), { status: 400 })
    if (renameVersion !== undefined && (!pending || pending.version !== renameVersion)) {
      throw Object.assign(new Error('改名来源无法确认，已保留原世界书'), { status: 409 })
    }
    const submitted = normalizeWorldInfoPayload(document)
    let normalized = submitted
    if (pending) {
      const sourceRead = versions.lookup(sessionId, pending.source, pending.version)
      pending.sourceFile = sourceRead.file
      if (renameVersion !== undefined) {
        if (!pending.sourceFile || saveWorldBook) {
          throw Object.assign(new Error('只能直接改名独立世界书，已保留原世界书'), { status: 409 })
        }
        await requireIndependent(pending.source, sessionId)
      }
      normalized = worldbookWriteIntent(normalized, sourceRead.worldInfo, sourceRead.lastSubmitted)
    }
    if (base?.snapshot) {
      const saved = await saveToHost(() => host.saveWorldInfo(
        sessionId, name, normalized, base.worldInfo, base.snapshot, base.lastSubmitted,
      ))
      const next = versions.remember(sessionId, name, {
        worldInfo: saved.worldInfo, snapshot: saved.snapshot,
        clientVersion: version,
        lastSubmitted: isDeepStrictEqual(normalized, saved.worldInfo) ? undefined : normalized,
      }, { source: version, previous: windowVersion })
      return {
        savedByHost: true, snapshotSynced: Boolean(saved.snapshotSynced),
        storageRevision: saved.storageRevision, _dshReadVersion: next,
      }
    }
    if (saveWorldBook) {
      const result = await saveWorldBook(name, normalized, sessionId)
      if (!result) throw Object.assign(new Error('世界书保存失败'), { status: 409 })
      return { savedByHost: true, snapshotSynced: false }
    }
    await requireIndependent(name, sessionId)
    if (native && !pending && !base && sessionId && host?.createCompatibilityWorldInfo
      && !await readCompatWorld(name, false)) {
      const created = await host.createCompatibilityWorldInfo(sessionId, name, normalized)
      return { savedByHost: true, _dshReadVersion: versions.remember(sessionId, name, created) }
    }
    const afterCopy = copies.get(copyKey(sessionId, name))?.id
    const result = await storage.updateJson('worldinfo/' + compatFilename(name), null, async (current, file, bookVersion) => {
      if (pending?.sourceFile) {
        const source = await bookVersion(compatFilename(pending.source))
        if (source?.identity !== pending.sourceFile.identity) {
          throw Object.assign(new Error('原世界书已变化，请重新读取'), { status: 409 })
        }
      }
      if ((pending || copyVersion === 'new') && current && !base) throw Object.assign(new Error('目标世界书已存在，请更换名称'), { status: 409 })
      if (!base) {
        if (!current || !host || !sessionId) return normalized
        throw Object.assign(new Error('世界书已变化，请重新读取'), { status: 409 })
      }
      if (!base.file || base.file.identity !== file?.identity) {
        throw Object.assign(new Error('世界书已被替换，请重新读取'), { status: 409 })
      }
      const baseline = normalizeWorldInfoPayload(base.worldInfo)
      const desired = worldbookWriteIntent(normalized, baseline, base.lastSubmitted)
      return mergeWorldbookWrite(baseline, normalizeWorldInfoPayload(current), desired)
    }, { trackBook: true })
    const saved = result.value
    const file = { version: result.version, identity: result.identity }
    const next = versions.remember(sessionId, name, {
      worldInfo: saved, file, clientVersion: version,
      afterCopy: base?.afterCopy ?? afterCopy, readAt: base?.readAt,
      lastSubmitted: isDeepStrictEqual(submitted, saved) ? undefined : submitted,
    }, {
      source: pending ? undefined : version,
      previous: !pending && version ? windowVersion : undefined,
    })
    if (pending) {
      pending.saved = next
      pending.targetFile = file
    }
    return { savedByHost: false, snapshotSynced: false, scope: 'compat', _dshReadVersion: next }
  }

  async function read(name, sessionId, { editor }) {
    const afterCopy = copies.get(copyKey(sessionId, name))?.id
    const readAt = copySequence
    const loaded = await loadHost(name, sessionId)
    if (host && sessionId && !loaded && (await catalogNames(sessionId)).includes(name)) {
      throw Object.assign(new Error('请先将资料库中的同名世界书绑定到本局'), { status: 409 })
    }
    const external = loaded?.worldInfo || await getWorldBook?.(name, sessionId)
    const issueReceipt = editor && !getWorldBook
    const independent = external ? null : await readCompatWorld(name, issueReceipt)
    const world = external || independent?.worldInfo
    if (!world) return null
    const doc = { ...normalizeWorldInfoPayload(world) }
    delete doc._dshReadVersion
    if (issueReceipt) {
      doc._dshReadVersion = versions.remember(sessionId, name, loaded || { ...independent, afterCopy, readAt })
    }
    return doc
  }

  async function remove(name, sessionId, { renameVersion, nativeDelete, bodyVersion, readVersion }) {
    await requireIndependent(name, sessionId)
    if (deleteWorldBook) {
      if (!await deleteWorldBook(name, sessionId)) throw Object.assign(new Error('世界书删除失败'), { status: 409 })
    } else {
      const key = copyKey(sessionId, name)
      const guard = copies.get(key)
      // ST may read the source again or another window may start its
      // own copy before this delete. Only the matching copy can finish.
      if (renameVersion !== undefined && renameVersion !== guard?.saved) {
        throw Object.assign(new Error('另存目标已变化，已保留原世界书，请重新读取'), { status: 409 })
      }
      // A fresh reader may still explicitly delete its own version. A
      // GET in another tab must never release a rename's delete guard.
      const confirmed = bodyVersion !== undefined || nativeDelete
      const requested = bodyVersion ?? readVersion
      const explicit = requested === undefined || renameVersion !== undefined ? null : versions.lookup(sessionId, name, requested)
      if (guard?.retired && (!confirmed || !explicit || explicit.afterCopy !== guard.id)) {
        throw Object.assign(new Error('旧改名已结束，请重新读取后明确删除'), { status: 409 })
      }
      const pending = guard && (renameVersion !== undefined || !confirmed || !explicit ||
        (!nativeDelete && explicit.afterCopy !== guard.id)) ? guard : null
      if (pending && !pending.saved) throw Object.assign(new Error('另存未完成，已保留原世界书，请重新读取'), { status: 409 })
      if (pending) versions.lookup(sessionId, name, pending.version)
      const file = pending ? pending.sourceFile : explicit?.file
      const expectedVersion = pending || explicit ? file?.version ?? null : undefined
      const check = async bookVersion => {
        if (pending?.requiresReceipt && renameVersion === undefined) {
          throw Object.assign(new Error('存在多次另存操作，已保留原世界书，请重新读取后删除'), { status: 409 })
        }
        const fence = Math.max(evictedCopy, unverifiedCopies.get(sessionId) ?? 0)
        if (renameVersion === undefined && fence && (!confirmed || !(explicit?.readAt >= fence))) {
          throw Object.assign(new Error('另存来源无法确认，已保留原世界书，请重新读取后删除'), { status: 409 })
        }
        if (renameVersion === undefined && (!confirmed || !explicit)) {
          const owner = await readCopyOwner(name)
          if (owner !== null && (!pending || owner !== copyOwner)) {
            throw Object.assign(new Error('请重新读取并明确删除，已保留原世界书'), { status: 409 })
          }
        }
        if (pending && !isDeepStrictEqual(pending.targetFile, await bookVersion(compatFilename(pending.target)))) {
          throw Object.assign(new Error('另存的世界书已变化，已保留原文件'), { status: 409 })
        }
        if (copies.get(key) !== guard) throw Object.assign(new Error('另存状态已变化，请重新读取'), { status: 409 })
      }
      if (!await storage.deleteBinary('worldinfo', compatFilename(name), {
        check, expectedVersion, expectedIdentity: file?.identity,
        onDelete() {
          versions.forget(sessionId, name)
          // A confirmed delete after a completed copy needs a fresh read.
          if (guard) copies.set(key, { id: ++copySequence, sessionId, retired: true })
        },
      })) {
        throw Object.assign(new Error('World info not found'), { status: 404 })
      }
    }
    return deleteWorldBook ? 'host' : 'compat'
  }

  async function importBook(name, sessionId, worldData) {
    await requireIndependent(name, sessionId)
    const normalized = normalizeWorldInfoPayload(worldData)
    delete normalized._dshReadVersion
    if (importWorldBook) {
      if (!await importWorldBook(name, normalized, sessionId)) throw Object.assign(new Error('世界书导入失败'), { status: 409 })
    } else {
      await storage.updateJson('worldinfo/' + compatFilename(name), null, current => {
        if (current) throw Object.assign(new Error('已存在同名世界书，请更换名称'), { status: 409 })
        return normalized
      }, { trackBook: true })
    }
    return importWorldBook ? 'host' : 'compat'
  }

  return Object.freeze({ listAllWorldNames, read, edit, remove, importBook })
}
