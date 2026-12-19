import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { acknowledgeCommittedWrite } from '../domain/commit-recovery.js'

// Gateways serving the same on-disk resources must share the file queue.
const writeQueues = new Map()

function lockKey(filePath) {
  // Serialize aliases on case-insensitive volumes. On case-sensitive volumes
  // two names that differ only in case can safely share a queue.
  return path.resolve(filePath).normalize('NFC').toLowerCase()
}

const areaWriteQueues = new Map()

export const ST_COMPAT_SUBDIRS = Object.freeze({
  userImages: 'user-images',
  userFiles: 'user-files',
  backgrounds: 'backgrounds',
  avatars: 'avatars',
  assets: 'assets',
  sprites: 'sprites',
  presets: 'presets',
  quickReplies: 'quick-replies',
  themes: 'themes',
  backups: 'backups',
  settingsSnapshots: 'settings-snapshots',
  profileSettingsSnapshots: 'profile-settings-snapshots',
  movingUi: 'moving-ui',
  groupChats: 'group-chats',
  chats: 'chats',
  worldinfo: 'worldinfo',
  comfyWorkflows: 'comfy-workflows',
  vectors: 'vectors',
})

const MIME_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.charx': 'application/zip',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
})

export function getMimeType(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase()
  return MIME_TYPES[ext] || 'application/octet-stream'
}

export function sanitizeFilename(raw, fallback = 'file') {
  const input = String(raw ?? '').trim()
  if (!input) return fallback
  const cleaned = input
    .replace(/\0/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .replace(/^\.+/g, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned.slice(0, 200)
}

export function requireSafeFilename(raw, fieldName = 'filename') {
  const safe = sanitizeFilename(raw, '')
  if (!safe) {
    throw Object.assign(new Error(`Missing or invalid ${fieldName}`), {
      status: 400,
      code: 'INVALID_FILENAME',
    })
  }
  return safe
}

export function resolveSafePath(baseDir, ...segments) {
  const base = path.resolve(baseDir)
  const parts = []
  for (const raw of segments) {
    if (raw === undefined || raw === null || raw === '') continue
    const str = String(raw)
    if (str.includes('\0')) {
      throw Object.assign(new Error('Invalid path: null byte'), { status: 400, code: 'INVALID_PATH' })
    }
    const normalized = str.replace(/\\/g, '/')
    if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
      throw Object.assign(new Error('Invalid path: absolute path not allowed'), { status: 400, code: 'INVALID_PATH' })
    }
    for (const piece of normalized.split('/')) {
      if (!piece || piece === '.') continue
      if (piece === '..') {
        throw Object.assign(new Error('Invalid path: traversal not allowed'), { status: 403, code: 'PATH_TRAVERSAL' })
      }
      parts.push(piece)
    }
  }
  const target = parts.length ? path.resolve(base, ...parts) : base
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw Object.assign(new Error('Invalid path: outside root directory'), { status: 403, code: 'PATH_TRAVERSAL' })
  }
  return target
}

export async function readRawBody(req, maxBytes = 64 * 1024 * 1024) {
  if (req && Buffer.isBuffer(req.rawBody)) return req.rawBody
  if (req && typeof req.body === 'string') return Buffer.from(req.body, 'utf8')
  if (req && Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw Object.assign(new Error('Payload too large'), { status: 413, code: 'PAYLOAD_TOO_LARGE' })
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks, total)
}

export async function parseJsonBody(req, maxBytes = 64 * 1024 * 1024) {
  if (req && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const buf = await readRawBody(req, maxBytes)
  if (!buf.length) return {}
  const text = buf.toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400, code: 'BAD_JSON' })
  }
}

export async function parseRequestBody(req, maxBytes = 64 * 1024 * 1024) {
  const contentType = String(req?.headers?.['content-type'] || '').toLowerCase()
  if (contentType.includes('multipart/form-data')) {
    const buf = await readRawBody(req, maxBytes)
    const request = new Request('http://localhost/', {
      method: 'POST',
      headers: { 'content-type': String(req.headers['content-type']) },
      body: buf,
    })
    const formData = await request.formData()
    return { kind: 'multipart', formData, raw: buf }
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const buf = await readRawBody(req, maxBytes)
    const params = new URLSearchParams(buf.toString('utf8'))
    const data = {}
    for (const [k, v] of params.entries()) data[k] = v
    return { kind: 'urlencoded', data, raw: buf }
  }
  const data = await parseJsonBody(req, maxBytes)
  return { kind: 'json', data }
}

export function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(body)
}

export function sendText(res, status, text, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(String(text ?? ''))
}

export function sendNoContent(res, extraHeaders = {}) {
  res.writeHead(204, {
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end()
}

export function createStCompatStorage({ dataRoot, promoteFile = rename }) {
  const rootDir = path.resolve(dataRoot, 'st-compat')

  function withFileLock(filePath, fn, queues = writeQueues) {
    const key = lockKey(filePath)
    const prev = queues.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(fn)
    queues.set(key, next)
    const cleanup = () => { if (queues.get(key) === next) queues.delete(key) }
    next.then(cleanup, cleanup)
    return next
  }

  async function ensureDir(dirPath) {
    await mkdir(dirPath, { recursive: true })
    return dirPath
  }

  function areaDir(area) {
    const folder = ST_COMPAT_SUBDIRS[area] || area
    return resolveSafePath(rootDir, folder)
  }

  function resolveAreaPath(area, ...segments) {
    return resolveSafePath(areaDir(area), ...segments)
  }

  async function readJson(relPath, defaultValue = {}) {
    const target = resolveSafePath(rootDir, relPath)
    try {
      const raw = await readFile(target, 'utf8')
      return JSON.parse(raw)
    } catch (err) {
      if (err && err.code === 'ENOENT') return typeof defaultValue === 'function' ? defaultValue() : structuredClone(defaultValue)
      throw err
    }
  }

  async function writeJson(relPath, value) {
    const target = resolveSafePath(rootDir, relPath)
    return withJsonMutation(target, async () => {
      await ensureDir(path.dirname(target))
      const tmp = `${target}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
      const payload = JSON.stringify(value, null, 2) + '\n'
      try {
        await writeFile(tmp, payload, 'utf8')
        await rename(tmp, target)
      } catch (err) {
        await unlink(tmp).catch(() => {})
        throw err
      }
      return value
    })
  }

  async function createJsonIfAbsent(relPath, value) {
    const target = resolveSafePath(rootDir, relPath)
    return withJsonMutation(target, async () => {
      await ensureDir(path.dirname(target))
      let file
      try {
        file = await open(target, 'wx')
      } catch (error) {
        if (error.code === 'EEXIST') return false
        throw error
      }
      try {
        await file.writeFile(JSON.stringify(value) + '\n', 'utf8')
      } finally {
        await file.close()
      }
      return true
    })
  }

  async function fileVersion(target) {
    try {
      return statVersion(await stat(target, { bigint: true }))
    } catch (err) {
      if (err?.code === 'ENOENT') return null
      throw err
    }
  }

  function statVersion(info) {
    return [info.dev, info.ino, info.birthtimeNs, info.ctimeNs, info.mtimeNs, info.size].join(':')
  }

  async function readVersionedFile(target) {
    const file = await open(target)
    try {
      const version = statVersion(await file.stat({ bigint: true }))
      return { version, bytes: await file.readFile() }
    } finally {
      await file.close()
    }
  }

  function hasBookIdentities(connection) {
    return Boolean(connection?.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'book_identities'").get())
  }

  function bookVersion(connection, version) {
    if (version === null) return null
    const recorded = hasBookIdentities(connection) && connection.prepare('SELECT identity FROM book_identities WHERE version = ?').get(version)
    // Legacy or externally replaced files have no recorded lineage.
    return { version, identity: recorded?.identity ?? version }
  }

  async function currentBookVersion(connection, filename) {
    return bookVersion(connection, await fileVersion(resolveAreaPath('worldinfo', filename)))
  }

  async function updateJson(relPath, defaultValue, mutator, { commit, returnFileVersion = false, trackBook = false } = {}) {
    const target = resolveSafePath(rootDir, relPath)
    return withJsonMutation(target, async connection => {
      let current
      let previous = null
      try {
        if (trackBook) {
          const read = await readVersionedFile(target)
          current = JSON.parse(read.bytes.toString('utf8'))
          previous = bookVersion(connection, read.version)
        } else {
          current = JSON.parse(await readFile(target, 'utf8'))
        }
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          current = typeof defaultValue === 'function' ? defaultValue() : structuredClone(defaultValue)
        } else {
          throw err
        }
      }
      const next = await mutator(current, previous, filename => currentBookVersion(connection, filename))
      const toWrite = next === undefined ? current : next
      const tmp = `${target}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
      let promoted = false
      let receipt
      async function promote() {
        if (promoted) return
        // NTFS can restore a reused name's creation time on rename. Stat the
        // published file through its handle, not a possibly replaced path.
        const versioned = trackBook || returnFileVersion
        const file = versioned || commit ? await open(tmp) : null
        try {
          await acknowledgeCommittedWrite(() => promoteFile(tmp, target), async () => {
            // Recover only if the staged file itself is now at the final path.
            // Equal JSON could still be the old file after a failed rename.
            const staged = await file?.stat({ bigint: true })
            const published = staged && await stat(target, { bigint: true }).catch(() => null)
            if (published?.ino && staged.ino === published.ino && staged.dev === published.dev) return true
          })
          promoted = true
          if (versioned) {
            const version = statVersion(await file.stat({ bigint: true }))
            if (trackBook) {
              const identity = previous?.identity ?? randomUUID()
              connection.exec('CREATE TABLE IF NOT EXISTS book_identities (version TEXT PRIMARY KEY, identity TEXT NOT NULL)')
              if (previous) connection.prepare('DELETE FROM book_identities WHERE version = ?').run(previous.version)
              connection.prepare('INSERT INTO book_identities (version, identity) VALUES (?, ?)').run(version, identity)
              receipt = { version, identity }
            } else receipt = { version }
          }
        } finally {
          if (file) await file.close()
        }
      }
      try {
        await ensureDir(path.dirname(target))
        await writeFile(tmp, JSON.stringify(toWrite, null, 2) + '\n', 'utf8')
        if (commit) await commit(promote, () => promoted)
        else await promote()
        if (!promoted) throw new Error('兼容存储未完成写入')
      } catch (err) {
        // The associated writer can report an error releasing its lock after
        // promotion, when the two writes have already completed.
        if (!promoted) {
          await unlink(tmp).catch(() => {})
          throw err
        }
        if ((trackBook || returnFileVersion) && !receipt) throw err
      }
      return receipt ? { value: toWrite, ...receipt } : toWrite
    })
  }

  function readLockedJson(relPath, defaultValue, project) {
    return withFileLock(resolveSafePath(rootDir, relPath), async () => project(await readJson(relPath, defaultValue)))
  }

  async function writeBinary(area, relPath, buffer) {
    const target = resolveAreaPath(area, relPath)
    return withBinaryMutation(area, target, target, async () => {
      await ensureDir(path.dirname(target))
      const tmp = `${target}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
      try {
        await writeFile(tmp, buffer)
        await rename(tmp, target)
      } catch (err) {
        await unlink(tmp).catch(() => {})
        throw err
      }
      return target
    }, { createArea: true })
  }

  async function readBinary(area, relPath, { versioned = false } = {}) {
    const target = resolveAreaPath(area, relPath)
    try {
      return versioned ? await readVersionedFile(target) : await readFile(target)
    } catch (err) {
      if (err && err.code === 'ENOENT') return null
      throw err
    }
  }

  function withFilePair(first, second, work) {
    const left = lockKey(first), right = lockKey(second)
    if (left === right) return withFileLock(first, work)
    const [a, b] = left < right ? [first, second] : [second, first]
    return withFileLock(a, () => withFileLock(b, work))
  }

  function withJsonMutation(target, work) {
    if (target.startsWith(areaDir('worldinfo') + path.sep)) {
      return withAreaMutation('worldinfo', work, { createArea: true })
    }
    return withFileLock(target, work)
  }

  function withBinaryMutation(area, first, second, work, options) {
    if (area === 'worldinfo' || area === 'chats' || area === 'groupChats') {
      return withAreaMutation(area, work, options)
    }
    return withFilePair(first, second, work)
  }

  async function withAreaQueue(area, work, { createArea = false } = {}) {
    const directory = areaDir(area)
    if (createArea) await ensureDir(directory)
    let canonicalDirectory
    try {
      canonicalDirectory = await realpath(directory)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    const worldInfo = area === 'worldinfo'
    const lockPath = path.join(canonicalDirectory, worldInfo ? '.worldinfo-mutations.sqlite' : '.chat-mutations.sqlite')
    return withFileLock(lockPath, () => work(lockPath), areaWriteQueues)
  }

  function withAreaMutation(area, work, { createArea, waitForWriter = false } = {}) {
    // One OS lock covers both names of a rename, including filesystem aliases.
    // Version reads in the mutation use stat directly without taking another lock.
    return withAreaQueue(area, async lockPath => {
      // SQLite owns the OS lock until this connection closes or the process exits.
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      const connection = new DatabaseSync(lockPath)
      try {
        const deadline = performance.now() + 1000
        for (;;) {
          try {
            connection.exec('BEGIN IMMEDIATE')
            break
          } catch (error) {
            if (error.errcode !== 5) throw error // SQLITE_BUSY
            if (waitForWriter && performance.now() < deadline) {
              // Let the local HTTP server continue while another process publishes.
              await delay(20)
              continue
            }
            const message = area === 'worldinfo' ? '另一个网关正在修改世界书，请重试' : 'Another gateway is updating chats, please retry'
            throw Object.assign(new Error(message), { status: 409 })
          }
        }
        const result = await work(connection)
        if (area === 'worldinfo') connection.exec('PRAGMA busy_timeout=1000; COMMIT')
        return result
      } finally {
        connection.close()
      }
    }, { createArea })
  }

  async function deleteBinary(area, relPath, { check, guardPath, expectedVersion, expectedIdentity, onDelete } = {}) {
    const target = resolveAreaPath(area, relPath)
    const guard = guardPath ? resolveAreaPath(area, guardPath) : target
    return await withBinaryMutation(area, target, guard, async connection => {
      try {
        const version = area === 'worldinfo' || expectedVersion !== undefined || expectedIdentity !== undefined
          ? await fileVersion(target)
          : null
        const current = area === 'worldinfo' ? bookVersion(connection, version) : null
        if ((expectedVersion !== undefined && expectedVersion !== version)
          || (expectedIdentity !== undefined && expectedIdentity !== current?.identity)) {
          throw Object.assign(new Error('文件已变化，请重新读取'), { status: 409 })
        }
        if (check) await check(filename => currentBookVersion(connection, filename))
        await unlink(target)
        if (current && hasBookIdentities(connection)) {
          connection.prepare('DELETE FROM book_identities WHERE version = ?').run(version)
        }
        onDelete?.()
        return true
      } catch (err) {
        if (err && err.code === 'ENOENT') return false
        throw err
      }
    }) ?? false
  }

  async function renameBinary(area, fromRelPath, toRelPath, { overwrite = true } = {}) {
    const fromTarget = resolveAreaPath(area, fromRelPath)
    const toTarget = resolveAreaPath(area, toRelPath)
    return withBinaryMutation(area, fromTarget, toTarget, async () => {
      if (!overwrite) {
        const statEntry = target => lstat(target, { bigint: true }).catch(error => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        const source = await statEntry(fromTarget)
        if (!source?.isFile()) return null
        if (fromTarget === toTarget) return toTarget
        const destination = await statEntry(toTarget)
        // A case-only rename on a case-insensitive volume resolves to the same file.
        const sameEntry = destination && source.ino !== 0n && source.nlink === 1n
          && destination.dev === source.dev && destination.ino === source.ino
        if (destination && !sameEntry) {
          throw Object.assign(new Error('Chat already exists at the destination'), { status: 409 })
        }
      }
      await ensureDir(path.dirname(toTarget))
      await rename(fromTarget, toTarget)
      return toTarget
    })
  }

  async function exists(area, relPath) {
    const target = resolveAreaPath(area, relPath)
    try {
      const info = await stat(target)
      return info.isFile()
    } catch {
      return false
    }
  }

  async function statFile(area, relPath) {
    const target = resolveAreaPath(area, relPath)
    try {
      return await stat(target)
    } catch (err) {
      if (err && err.code === 'ENOENT') return null
      throw err
    }
  }

  async function listFiles(area, subDir = '') {
    const dir = subDir ? resolveAreaPath(area, subDir) : areaDir(area)
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      return entries.filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name).sort()
    } catch (err) {
      if (err && err.code === 'ENOENT') return []
      throw err
    }
  }

  async function listDirs(area, subDir = '') {
    const dir = subDir ? resolveAreaPath(area, subDir) : areaDir(area)
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort()
    } catch (err) {
      if (err && err.code === 'ENOENT') return []
      throw err
    }
  }

  async function listFilesRecursive(area, subDir = '') {
    const base = subDir ? resolveAreaPath(area, subDir) : areaDir(area)
    const results = []
    async function walk(current, prefix) {
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch (err) {
        if (err && err.code === 'ENOENT') return
        throw err
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          await walk(path.join(current, entry.name), rel)
        } else if (entry.isFile()) {
          results.push(rel)
        }
      }
    }
    await walk(base, '')
    return results.sort()
  }

  async function removeDir(area, subDir = '') {
    const dir = subDir ? resolveAreaPath(area, subDir) : areaDir(area)
    await rm(dir, { recursive: true, force: true })
  }

  return Object.freeze({
    rootDir,
    areaDir,
    resolveSafePath: (...segments) => resolveSafePath(rootDir, ...segments),
    resolveAreaPath,
    sanitizeFilename,
    requireSafeFilename,
    readJson,
    readLockedJson,
    writeJson,
    createJsonIfAbsent,
    updateJson,
    readBinary,
    binaryVersion: (area, relPath) => fileVersion(resolveAreaPath(area, relPath)),
    async readBookFile(relPath, { versioned = true } = {}) {
      if (!versioned) {
        return withAreaQueue('worldinfo', async () => {
          const bytes = await readBinary('worldinfo', relPath)
          return bytes && { bytes }
        })
      }
      // A writer can publish the JSON before committing its identity. Hold
      // the same area lock across both reads before issuing an edit receipt.
      return withAreaMutation('worldinfo', async connection => {
        const read = await readBinary('worldinfo', relPath, { versioned: true })
        return read && { ...read, ...bookVersion(connection, read.version) }
      }, { waitForWriter: true })
    },
    withBookQueue: work => withAreaQueue('worldinfo', work, { createArea: true }),
    writeBinary,
    deleteBinary,
    renameBinary,
    exists,
    statFile,
    listFiles,
    listDirs,
    listFilesRecursive,
    removeDir,
    ensureDir,
  })
}
