import path from 'node:path'
import { cardContentDigest } from '../domain/play-card-snapshots.js'
import {
  parseRequestBody,
  sanitizeFilename,
  sendJson,
} from './storage.js'

function normalizeWorldInfoPayload(raw) {
  if (!raw || typeof raw !== 'object') return { entries: {} }
  if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
    return structuredClone(raw)
  }
  if (Array.isArray(raw.entries)) {
    const entries = {}
    raw.entries.forEach((entry, idx) => {
      const uid = entry?.uid ?? entry?.id ?? idx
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
  chatForSession,
  patchChat,
  updateChat,
}) {
  function compatFilename(name) {
    return `${sanitizeFilename(name, 'worldinfo')}.json`
  }

  async function readCompatWorld(name) {
    const file = compatFilename(name)
    const buf = await storage.readBinary('worldinfo', file)
    if (!buf) return null
    try {
      return JSON.parse(buf.toString('utf8'))
    } catch {
      return null
    }
  }

  async function writeCompatWorld(name, data) {
    const file = compatFilename(name)
    const normalized = normalizeWorldInfoPayload(data)
    await storage.writeBinary('worldinfo', file, Buffer.from(JSON.stringify(normalized, null, 2) + '\n', 'utf8'))
    return normalized
  }

  async function listCompatWorldNames() {
    const files = await storage.listFiles('worldinfo')
    return files
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -'.json'.length))
  }

  async function listAllWorldNames(sessionId) {
    const names = new Set()
    if (typeof listWorldBooks === 'function') {
      const books = await listWorldBooks(sessionId).catch(() => [])
      for (const b of books || []) {
        const n = typeof b === 'string' ? b : (b?.name || b?.title)
        if (n) names.add(String(n))
      }
    }
    for (const n of await listCompatWorldNames()) names.add(n)
    return Array.from(names).sort()
  }

  async function syncSessionWorldSnapshot(sessionId, worldName, worldData) {
    if (!sessionId || typeof chatForSession !== 'function') return { synced: false }
    const chat = await chatForSession(sessionId).catch(() => null)
    if (!chat?.cardDefinitionSnapshot) return { synced: false }
    const snap = structuredClone(chat.cardDefinitionSnapshot)
    const currentWorldName = String(snap?.extensions?.world || snap?.character_book?.name || '')
    if (!currentWorldName || currentWorldName !== String(worldName)) return { synced: false }

    const entriesArr = Object.values(worldData?.entries || {}).map((e, idx) => ({
      id: e.uid ?? e.id ?? idx,
      keys: Array.isArray(e.key) ? e.key : (Array.isArray(e.keys) ? e.keys : []),
      secondary_keys: Array.isArray(e.keysecondary) ? e.keysecondary : [],
      comment: String(e.comment || ''),
      content: String(e.content || ''),
      constant: Boolean(e.constant),
      enabled: e.disable === undefined ? (e.enabled !== false) : !e.disable,
      insertion_order: Number(e.order ?? e.insertion_order ?? 100),
      extensions: e.extensions && typeof e.extensions === 'object' ? e.extensions : {},
    }))
    snap.character_book = {
      ...(snap.character_book && typeof snap.character_book === 'object' ? snap.character_book : {}),
      name: String(worldName),
      entries: entriesArr,
    }
    const nextDigest = cardContentDigest(snap)

    if (typeof patchChat === 'function' && Number.isSafeInteger(chat._storageRevision)) {
      const saved = await patchChat(
        chat.id,
        chat._storageRevision,
        [
          { op: 'set', path: ['cardDefinitionSnapshot'], value: snap },
          { op: 'set', path: ['cardContentDigest'], value: nextDigest },
        ],
        { source: 'st-compat.worldinfo-edit', returnProjection: ['id', '_storageRevision'] },
      )
      return { synced: true, storageRevision: saved?._storageRevision ?? (chat._storageRevision + 1) }
    }
    if (typeof updateChat === 'function') {
      const saved = await updateChat(
        chat.id,
        current => ({
          ...current,
          cardDefinitionSnapshot: snap,
          cardContentDigest: nextDigest,
          _storageRevision: (Number(current._storageRevision) || 0) + 1,
        }),
        { source: 'st-compat.worldinfo-edit' },
      )
      return { synced: true, storageRevision: saved?._storageRevision ?? ((Number(chat._storageRevision) || 0) + 1) }
    }
    return { synced: false }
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

      case 'get': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'Missing world info name' })
          return true
        }
        let world = null
        if (typeof getWorldBook === 'function') {
          world = await getWorldBook(name, sessionId).catch(() => null)
        }
        if (!world) {
          world = await readCompatWorld(name)
        }
        if (!world) {
          sendJson(res, 404, { ok: false, error: 'World info not found' })
          return true
        }
        sendJson(res, 200, normalizeWorldInfoPayload(world))
        return true
      }

      case 'edit': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        const data = parsed.data?.data
        if (!name || !data || typeof data !== 'object') {
          sendJson(res, 400, { ok: false, error: 'Invalid world info payload' })
          return true
        }
        const normalized = normalizeWorldInfoPayload(data)
        let savedByHost = false
        if (typeof saveWorldBook === 'function') {
          savedByHost = Boolean(await saveWorldBook(name, normalized, sessionId).catch(() => false))
        }
        // Always persist to compat store for immediate standalone readback
        await writeCompatWorld(name, normalized)
        const sync = await syncSessionWorldSnapshot(sessionId, name, normalized)
        sendJson(res, 200, {
          ok: true,
          name,
          persisted: true,
          savedByHost,
          snapshotSynced: sync.synced,
          ...(sync.storageRevision !== undefined ? { storageRevision: sync.storageRevision } : {}),
        })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'Missing world info name' })
          return true
        }
        if (typeof deleteWorldBook === 'function') {
          await deleteWorldBook(name, sessionId).catch(() => false)
        }
        await storage.deleteBinary('worldinfo', compatFilename(name))
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'import': {
        const parsed = await parseRequestBody(req)
        let name = ''
        let worldData = null
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (!file || typeof file.text !== 'function') {
            sendJson(res, 400, { ok: false, error: 'Missing world info file' })
            return true
          }
          const text = await file.text()
          worldData = JSON.parse(text)
          const rawName = String(parsed.formData.get('name') || file.name || 'Imported World')
          name = rawName.replace(/\.json$/i, '')
        } else {
          name = String(parsed.data?.name || parsed.data?.file_name || 'Imported World').replace(/\.json$/i, '')
          worldData = parsed.data?.data || parsed.data
        }
        const normalized = normalizeWorldInfoPayload(worldData)
        if (typeof importWorldBook === 'function') {
          await importWorldBook(name, normalized, sessionId).catch(() => false)
        }
        await writeCompatWorld(name, normalized)
        sendJson(res, 200, { ok: true, name })
        return true
      }

      case 'export': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'Missing world info name' })
          return true
        }
        let world = null
        if (typeof getWorldBook === 'function') {
          world = await getWorldBook(name, sessionId).catch(() => null)
        }
        if (!world) {
          world = await readCompatWorld(name)
        }
        if (!world) {
          sendJson(res, 404, { ok: false, error: 'World info not found' })
          return true
        }
        const body = JSON.stringify(normalizeWorldInfoPayload(world), null, 2)
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(sanitizeFilename(name))}.json"`,
        })
        res.end(body)
        return true
      }

      default:
        return false
    }
  }

  return Object.freeze({ handle, listAllWorldNames })
}
