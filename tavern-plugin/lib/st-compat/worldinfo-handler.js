import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { mergeJsonField } from '../domain/merge-json-field.js'
import { detectAndDecodeTextResource } from '../domain/text-encoding.js'
import { createReadVersions, saveToHost } from './read-versions.js'
import {
  parseRequestBody,
  requireSafeFilename,
  sanitizeFilename,
  sendJson,
} from './storage.js'

async function readUploadedTextFile(file) {
  if (typeof file?.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer()
    try { return detectAndDecodeTextResource(buffer).text } catch {}
  }
  return await file.text()
}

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

export function createWorldInfoHandler({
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
    if (await readCopyOwner(name) !== copyOwner) {
      // Either gateway can receive a delayed bare delete after seeing this
      // source. A second owner disables bare deletes for both gateways.
      await storage.createJsonIfAbsent(`${fence}.shared`, true)
    }
  }

  async function readCompatWorld(name) {
    const read = await storage.readBinary('worldinfo', compatFilename(name), { versioned: true })
    if (!read) return null
    try {
      return { worldInfo: JSON.parse(read.bytes.toString('utf8')), fileVersion: read.version }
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

  async function edit(name, data, sessionId, windowVersion, copyVersion, renameVersion) {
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
        pending = beginCopy(sessionId, source, id, name, Boolean(copyVersion))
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
      pending.sourceVersion = sourceRead.fileVersion
      if (renameVersion !== undefined) {
        if (!pending.sourceVersion || saveWorldBook) {
          throw Object.assign(new Error('只能直接改名独立世界书，已保留原世界书'), { status: 409 })
        }
        await requireIndependent(pending.source, sessionId)
      }
      if (sourceRead.lastSubmitted) {
        const rebased = mergeJsonField(sourceRead.lastSubmitted, sourceRead.worldInfo, normalized)
        if (!rebased.ok) throw Object.assign(new Error('世界书已变化，请重新读取'), { status: 409 })
        normalized = rebased.value
      }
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
    const afterCopy = copies.get(copyKey(sessionId, name))?.id
    const result = await storage.updateJson('worldinfo/' + compatFilename(name), null, current => {
      if ((pending || copyVersion === 'new') && current && !base) throw Object.assign(new Error('目标世界书已存在，请更换名称'), { status: 409 })
      if (!base) {
        if (!current || !host || !sessionId) return normalized
        throw Object.assign(new Error('世界书已变化，请重新读取'), { status: 409 })
      }
      const baseline = normalizeWorldInfoPayload(base.worldInfo)
      const desired = base.lastSubmitted ? mergeJsonField(base.lastSubmitted, baseline, normalized) : { ok: true, value: normalized }
      const merged = current && desired.ok && mergeJsonField(baseline, normalizeWorldInfoPayload(current), desired.value)
      if (!merged?.ok) throw Object.assign(new Error('世界书已变化，请重新读取'), { status: 409 })
      return merged.value
    }, { returnFileVersion: true })
    const saved = result.value
    const next = versions.remember(sessionId, name, {
      worldInfo: saved, fileVersion: result.version, clientVersion: version,
      afterCopy: base?.afterCopy ?? afterCopy, readAt: base?.readAt,
      lastSubmitted: isDeepStrictEqual(submitted, saved) ? undefined : submitted,
    }, {
      source: pending ? undefined : version,
      previous: !pending && version ? windowVersion : undefined,
    })
    if (pending) {
      pending.saved = next
      pending.targetVersion = result.version
    }
    return { savedByHost: false, snapshotSynced: false, scope: 'compat', _dshReadVersion: next }
  }

  async function handle(req, res, pathname, { sessionId }) {
    if (!pathname.startsWith('/api/worldinfo/')) return false
    const action = pathname.slice('/api/worldinfo/'.length)

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'list': {
        const names = await listAllWorldNames(sessionId)
        sendJson(res, 200, names)
        return true
      }

      case 'export':
      case 'get': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'Missing world info name' })
          return true
        }
        const afterCopy = copies.get(copyKey(sessionId, name))?.id
        const readAt = copySequence
        const loaded = await loadHost(name, sessionId)
        if (host && sessionId && !loaded && (await catalogNames(sessionId)).includes(name)) {
          throw Object.assign(new Error('请先将资料库中的同名世界书绑定到本局'), { status: 409 })
        }
        const external = loaded?.worldInfo || await getWorldBook?.(name, sessionId)
        const independent = external ? null : await readCompatWorld(name)
        const world = external || independent?.worldInfo
        if (!world) {
          sendJson(res, 404, { ok: false, error: 'World info not found' })
          return true
        }
        if (action === 'get') {
          const doc = { ...normalizeWorldInfoPayload(world) }
          if (!getWorldBook) doc._dshReadVersion = versions.remember(sessionId, name, loaded || { ...independent, afterCopy, readAt })
          sendJson(res, 200, doc, doc._dshReadVersion ? { 'X-DSH-Read-Version': doc._dshReadVersion } : {})
          return true
        }
        const { _dshReadVersion, ...exported } = normalizeWorldInfoPayload(world)
        const body = JSON.stringify(exported, null, 2)
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(sanitizeFilename(name))}.json"`,
        })
        res.end(body)
        return true
      }

      case 'edit': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        const data = parsed.data?.data
        if (!data || typeof data !== 'object') {
          sendJson(res, 400, { ok: false, error: 'Invalid world info payload' })
          return true
        }
        const result = await edit(name, data, sessionId, req.headers?.['x-dsh-read-version'],
          req.headers?.['x-dsh-copy-version'], req.headers?.['x-dsh-rename-version'])
        sendJson(res, 200, { ok: true, name, persisted: true, ...result },
          result._dshReadVersion ? { 'X-DSH-Read-Version': result._dshReadVersion } : {})
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        await requireIndependent(name, sessionId)
        if (deleteWorldBook) {
          if (!await deleteWorldBook(name, sessionId)) throw Object.assign(new Error('世界书删除失败'), { status: 409 })
        } else {
          const key = copyKey(sessionId, name)
          const guard = copies.get(key)
          // ST may read the source again or another window may start its
          // own copy before this delete. Only the matching copy can finish.
          const renameVersion = req.headers?.['x-dsh-rename-version']
          if (renameVersion !== undefined && renameVersion !== guard?.saved) {
            throw Object.assign(new Error('另存目标已变化，已保留原世界书，请重新读取'), { status: 409 })
          }
          // A fresh reader may still explicitly delete its own version. A
          // GET in another tab must never release a rename's delete guard.
          const nativeDelete = req.headers?.['x-dsh-world-delete'] === 'confirmed'
          const confirmed = parsed.data?._dshReadVersion !== undefined || nativeDelete
          const requested = parsed.data?._dshReadVersion ?? req.headers?.['x-dsh-read-version']
          const explicit = requested === undefined || renameVersion !== undefined ? null : versions.lookup(sessionId, name, requested)
          if (guard?.retired && (!confirmed || !explicit || explicit.afterCopy !== guard.id)) {
            throw Object.assign(new Error('旧改名已结束，请重新读取后明确删除'), { status: 409 })
          }
          const pending = guard && (renameVersion !== undefined || !confirmed || !explicit ||
            (!nativeDelete && explicit.afterCopy !== guard.id)) ? guard : null
          if (pending && !pending.saved) throw Object.assign(new Error('另存未完成，已保留原世界书，请重新读取'), { status: 409 })
          if (pending?.requiresReceipt && renameVersion === undefined) {
            throw Object.assign(new Error('存在多次另存操作，已保留原世界书，请重新读取后删除'), { status: 409 })
          }
          const base = pending ? versions.lookup(sessionId, name, pending.version) : explicit
          const expectedVersion = base ? (pending ? pending.sourceVersion : base.fileVersion) ?? null : undefined
          const check = async () => {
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
            if (pending && pending.targetVersion !== await storage.binaryVersion('worldinfo', compatFilename(pending.target))) {
              throw Object.assign(new Error('另存的世界书已变化，已保留原文件'), { status: 409 })
            }
            if (copies.get(key) !== guard) throw Object.assign(new Error('另存状态已变化，请重新读取'), { status: 409 })
          }
          if (!await storage.deleteBinary('worldinfo', compatFilename(name), {
            check, expectedVersion, guardPath: pending && compatFilename(pending.target),
          })) {
            throw Object.assign(new Error('World info not found'), { status: 404 })
          }
          versions.forget(sessionId, name)
          // Keep completed operations fenced if this name is used again.
          // A confirmed delete must carry a version of the current file.
          if (guard && copies.get(key) === guard) copies.set(key, { id: ++copySequence, sessionId, retired: true })
        }
        sendJson(res, 200, { ok: true, scope: deleteWorldBook ? 'host' : 'compat' })
        return true
      }

      case 'import': {
        const parsed = await parseRequestBody(req)
        let name = ''
        let worldData = null
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (!file || (typeof file.arrayBuffer !== 'function' && typeof file.text !== 'function')) {
            sendJson(res, 400, { ok: false, error: 'Missing world info file' })
            return true
          }
          const text = await readUploadedTextFile(file)
          worldData = JSON.parse(text)
          const rawName = String(parsed.formData.get('name') || file.name || 'Imported World')
          name = rawName.replace(/\.json$/i, '')
        } else {
          name = String(parsed.data?.name || parsed.data?.file_name || 'Imported World').replace(/\.json$/i, '')
          worldData = parsed.data?.data || parsed.data
        }
        await requireIndependent(name, sessionId)
        const normalized = normalizeWorldInfoPayload(worldData)
        delete normalized._dshReadVersion
        if (importWorldBook) {
          if (!await importWorldBook(name, normalized, sessionId)) throw Object.assign(new Error('世界书导入失败'), { status: 409 })
        } else {
          await storage.updateJson('worldinfo/' + compatFilename(name), null, current => {
            if (current) throw Object.assign(new Error('已存在同名世界书，请更换名称'), { status: 409 })
            return normalized
          })
        }
        sendJson(res, 200, { ok: true, name, scope: importWorldBook ? 'host' : 'compat' })
        return true
      }

      default:
        return false
    }
  }

  return Object.freeze({ handle, listAllWorldNames })
}
