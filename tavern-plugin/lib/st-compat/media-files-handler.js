import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import {
  getMimeType,
  parseRequestBody,
  sanitizeFilename,
  sendJson,
  sendNoContent,
  sendText,
} from './storage.js'
import {
  OutboundUrlError,
  fetchWithSafeRedirects,
} from './outbound-url.js'

const BLANK_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const BUILTIN_EXTENSION_MANIFESTS = Object.freeze({
  'js-slash-runner': {
    display_name: 'JS-Slash-Runner (DSH Tavern Compat)',
    version: '4.14.0',
    author: 'DSH Tavern',
    homePage: 'https://github.com/N0VI028/JS-Slash-Runner',
    js: 'index.js',
    loading_order: 10,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'js_slash_runner': {
    display_name: 'JS-Slash-Runner (DSH Tavern Compat)',
    version: '4.14.0',
    author: 'DSH Tavern',
    homePage: 'https://github.com/N0VI028/JS-Slash-Runner',
    js: 'index.js',
    loading_order: 10,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'tavernhelper': {
    display_name: 'TavernHelper (DSH Tavern Compat)',
    version: '4.14.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 10,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'tavern-helper': {
    display_name: 'TavernHelper (DSH Tavern Compat)',
    version: '4.14.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 10,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'prompttemplate': {
    display_name: 'ST-Prompt-Template (DSH Tavern Compat)',
    version: '2.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 20,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'prompt-template': {
    display_name: 'ST-Prompt-Template (DSH Tavern Compat)',
    version: '2.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 20,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'st-prompt-template': {
    display_name: 'ST-Prompt-Template (DSH Tavern Compat)',
    version: '2.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 20,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'st_prompt_template': {
    display_name: 'ST-Prompt-Template (DSH Tavern Compat)',
    version: '2.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 20,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'sillytavern-expression-images': {
    display_name: 'SillyTavern Expression Images (DSH Tavern Compat)',
    version: '1.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 30,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'expression-images': {
    display_name: 'SillyTavern Expression Images (DSH Tavern Compat)',
    version: '1.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 30,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'expressions': {
    display_name: 'Expressions (DSH Tavern Compat)',
    version: '1.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 30,
    requires: [],
    optional: [],
    auto_update: false,
  },
  'regex': {
    display_name: 'Regex (DSH Tavern Compat)',
    version: '1.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 40,
    requires: [],
    optional: [],
    auto_update: false,
  },
})

function buildExtensionManifest(rawName) {
  let decoded = String(rawName || '').trim()
  try { decoded = decodeURIComponent(decoded) } catch { /* keep raw */ }
  const extKey = decoded.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(BUILTIN_EXTENSION_MANIFESTS, extKey)) {
    return BUILTIN_EXTENSION_MANIFESTS[extKey]
  }
  const safeName = decoded || 'third-party-extension'
  return {
    display_name: `${safeName} (DSH Tavern Compat)`,
    version: '1.0.0',
    author: 'DSH Tavern',
    js: 'index.js',
    loading_order: 100,
    requires: [],
    optional: [],
    auto_update: false,
  }
}

function decodeBase64Payload(raw) {
  const str = String(raw || '').trim()
  const match = /^data:([^;]+);base64,(.+)$/is.exec(str)
  if (match) {
    return {
      mime: match[1].toLowerCase(),
      buffer: Buffer.from(match[2], 'base64'),
    }
  }
  return {
    mime: '',
    buffer: Buffer.from(str, 'base64'),
  }
}

function extFromFormatOrMime(format, mime) {
  const f = String(format || '').toLowerCase().replace(/^\./, '')
  if (f && /^[a-z0-9]{1,8}$/.test(f)) return f
  const map = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
  }
  return map[mime] || 'png'
}

function stripLeadingPrefix(rawPath, prefixes) {
  let clean = String(rawPath || '').trim()
  try {
    clean = decodeURIComponent(clean)
  } catch {
    // keep raw
  }
  for (const prefix of prefixes) {
    if (clean.startsWith(prefix)) {
      return clean.slice(prefix.length).replace(/^\/+/, '')
    }
  }
  return clean.replace(/^\/+/, '')
}

function serveBuffer(req, res, buffer, filename, { sandbox = true } = {}) {
  const mime = getMimeType(filename)
  const headers = {
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...(sandbox ? { 'Content-Security-Policy': 'sandbox' } : {}),
  }
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : buffer)
}

const BUNDLED_JQUERY_PATH = fileURLToPath(new URL('../vendor/runtime-assets/jquery/jquery.min.js', import.meta.url))
let cachedJqueryBuffer = null

async function readBundledJquery() {
  if (cachedJqueryBuffer) return cachedJqueryBuffer
  try {
    cachedJqueryBuffer = await fs.readFile(BUNDLED_JQUERY_PATH)
    return cachedJqueryBuffer
  } catch {
    return null
  }
}

const ASSET_DOWNLOAD_TIMEOUT_MS = 30_000
const ASSET_DOWNLOAD_MAX_BYTES = 64 * 1024 * 1024

export function createMediaFilesHandler({
  storage,
  resolveCardByAvatar,
  readCardImage,
  fetchImpl = globalThis.fetch,
  assetDownloadTimeoutMs = ASSET_DOWNLOAD_TIMEOUT_MS,
  assetDownloadMaxBytes = ASSET_DOWNLOAD_MAX_BYTES,
  allowCdnFakeIp,
  dnsLookup,
  resolvePublicDns,
}) {
  const METADATA_FILE = 'image-metadata.json'
  const defaultMetadata = () => ({ images: {}, folders: {} })

  async function handleStatic(req, res, pathname, urlObj, { sessionId }) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false

    if (pathname === '/lib/jquery-3.5.1.min.js' || pathname === '/lib/jquery.min.js') {
      const buf = await readBundledJquery()
      if (!buf) { sendJson(res, 404, { ok: false, error: 'jQuery asset not found' }); return true }
      serveBuffer(req, res, buf, 'jquery-3.5.1.min.js', { sandbox: false })
      return true
    }

    if (pathname.startsWith('/user/images/')) {
      const rel = pathname.slice('/user/images/'.length)
      const buf = await storage.readBinary('userImages', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'Image not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/user/files/')) {
      const rel = pathname.slice('/user/files/'.length)
      const buf = await storage.readBinary('userFiles', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'File not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/backgrounds/')) {
      const rel = pathname.slice('/backgrounds/'.length)
      const buf = await storage.readBinary('backgrounds', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'Background not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/User Avatars/') || pathname.startsWith('/User%20Avatars/')) {
      const rel = pathname.startsWith('/User Avatars/')
        ? pathname.slice('/User Avatars/'.length)
        : pathname.slice('/User%20Avatars/'.length)
      const buf = await storage.readBinary('avatars', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'Avatar not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/st-assets/')) {
      const rel = pathname.slice('/st-assets/'.length)
      const buf = await storage.readBinary('assets', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'Asset not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/sprites/')) {
      const rel = pathname.slice('/sprites/'.length)
      const buf = await storage.readBinary('sprites', rel)
      if (!buf) { sendJson(res, 404, { ok: false, error: 'Sprite not found' }); return true }
      serveBuffer(req, res, buf, rel)
      return true
    }

    if (pathname.startsWith('/characters/')) {
      const avatarFile = pathname.slice('/characters/'.length)
      if (typeof resolveCardByAvatar === 'function') {
        const resolved = await resolveCardByAvatar(avatarFile, sessionId).catch(() => null)
        if (resolved) {
          const img = typeof readCardImage === 'function' ? await readCardImage(resolved.cardPath).catch(() => null) : null
          const buf = Buffer.isBuffer(img) && img.length ? img : Buffer.from(BLANK_PNG_BASE64, 'base64')
          serveBuffer(req, res, buf, avatarFile || 'character.png')
          return true
        }
      }
      const fallback = await storage.readBinary('avatars', avatarFile)
      if (fallback) {
        serveBuffer(req, res, fallback, avatarFile)
        return true
      }
      sendJson(res, 404, { ok: false, error: 'Character image not found' })
      return true
    }

    if (pathname.startsWith('/scripts/extensions/third-party/')) {
      const rel = pathname.slice('/scripts/extensions/third-party/'.length)
      const match = /^([^/]+)\/manifest\.json$/i.exec(rel)
      if (match) {
        sendJson(res, 200, buildExtensionManifest(match[1]))
        return true
      }
      sendJson(res, 404, { ok: false, error: 'Extension asset not found' })
      return true
    }

    if (pathname === '/thumbnail') {
      const type = String(urlObj.searchParams.get('type') || 'avatar').toLowerCase()
      const file = String(urlObj.searchParams.get('file') || '').trim()
      if (!file) {
        sendJson(res, 400, { ok: false, error: 'Missing file query parameter' })
        return true
      }
      if (type === 'bg' || type === 'background') {
        const buf = await storage.readBinary('backgrounds', file)
        if (buf) { serveBuffer(req, res, buf, file); return true }
      } else if (type === 'persona') {
        const buf = await storage.readBinary('avatars', file)
        if (buf) { serveBuffer(req, res, buf, file); return true }
      } else {
        if (typeof resolveCardByAvatar === 'function') {
          const resolved = await resolveCardByAvatar(file, sessionId).catch(() => null)
          if (resolved) {
            const img = typeof readCardImage === 'function' ? await readCardImage(resolved.cardPath).catch(() => null) : null
            const buf = Buffer.isBuffer(img) && img.length ? img : Buffer.from(BLANK_PNG_BASE64, 'base64')
            serveBuffer(req, res, buf, file)
            return true
          }
        }
        const buf = await storage.readBinary('avatars', file)
        if (buf) { serveBuffer(req, res, buf, file); return true }
      }
      sendJson(res, 404, { ok: false, error: 'Thumbnail source not found' })
      return true
    }

    return false
  }

  async function handleImages(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    if (action === 'upload') {
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      if (!body.image) {
        sendJson(res, 400, { ok: false, error: 'Missing image data' })
        return true
      }
      const { mime, buffer } = decodeBase64Payload(body.image)
      const ext = extFromFormatOrMime(body.format, mime)
      const folder = body.ch_name ? sanitizeFilename(body.ch_name, 'default') : ''
      const baseName = body.filename
        ? sanitizeFilename(body.filename, `img_${Date.now()}`)
        : `img_${Date.now()}_${randomUUID().slice(0, 8)}`
      const finalName = path.extname(baseName) ? baseName : `${baseName}.${ext}`
      const rel = folder ? `${folder}/${finalName}` : finalName
      await storage.writeBinary('userImages', rel, buffer)
      const publicPath = `/user/images/${rel}`
      sendJson(res, 200, { path: publicPath })
      return true
    }

    if (action === 'folders') {
      const dirs = await storage.listDirs('userImages')
      sendJson(res, 200, dirs)
      return true
    }

    if (action === 'list' || action.startsWith('list/')) {
      const folderFromPath = action.startsWith('list/') ? action.slice('list/'.length) : ''
      const parsed = await parseRequestBody(req)
      const folder = folderFromPath || String(parsed.data?.folder || '').trim()
      const files = folder
        ? await storage.listFiles('userImages', folder)
        : await storage.listFilesRecursive('userImages')
      const out = files.map(f => ({
        src: folder ? `/user/images/${folder}/${f}` : `/user/images/${f}`,
        name: path.basename(f),
      }))
      sendJson(res, 200, out)
      return true
    }

    if (action === 'delete') {
      const parsed = await parseRequestBody(req)
      const rawPath = parsed.data?.path || ''
      const rel = stripLeadingPrefix(rawPath, ['/user/images/', 'user/images/'])
      if (!rel) {
        sendJson(res, 400, { ok: false, error: 'Missing image path' })
        return true
      }
      const deleted = await storage.deleteBinary('userImages', rel)
      await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
        delete meta.images[`/user/images/${rel}`]
        delete meta.images[rel]
        return meta
      })
      sendJson(res, 200, { ok: true, deleted })
      return true
    }

    return false
  }

  async function handleImageMetadata(req, res, pathname) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }
    const sub = pathname === '/api/image-metadata' ? '' : pathname.slice('/api/image-metadata/'.length)
    const parsed = await parseRequestBody(req)
    const body = parsed.data || {}

    switch (sub) {
      case '': {
        const meta = await storage.readJson(METADATA_FILE, defaultMetadata)
        if (Array.isArray(body.paths)) {
          const result = {}
          for (const p of body.paths) result[p] = meta.images[p] || null
          sendJson(res, 200, result)
          return true
        }
        if (body.path && body.metadata && typeof body.metadata === 'object') {
          await storage.updateJson(METADATA_FILE, defaultMetadata, current => {
            current.images[String(body.path)] = { ...(current.images[String(body.path)] || {}), ...body.metadata }
            return current
          })
          sendJson(res, 200, { ok: true })
          return true
        }
        const key = String(body.path || '')
        sendJson(res, 200, key ? (meta.images[key] || {}) : meta.images)
        return true
      }

      case 'all': {
        const meta = await storage.readJson(METADATA_FILE, defaultMetadata)
        const prefix = String(body.prefix || '')
        if (!prefix) {
          sendJson(res, 200, meta.images)
          return true
        }
        const filtered = {}
        for (const [k, v] of Object.entries(meta.images || {})) {
          if (k.startsWith(prefix)) filtered[k] = v
        }
        sendJson(res, 200, filtered)
        return true
      }

      case 'cleanup': {
        let removed = 0
        await storage.updateJson(METADATA_FILE, defaultMetadata, async meta => {
          for (const key of Object.keys(meta.images || {})) {
            const rel = stripLeadingPrefix(key, ['/user/images/', 'user/images/'])
            const ok = await storage.exists('userImages', rel).catch(() => false)
            if (!ok) {
              delete meta.images[key]
              removed++
            }
          }
          return meta
        })
        sendJson(res, 200, { ok: true, removed })
        return true
      }

      case 'folders/get': {
        const meta = await storage.readJson(METADATA_FILE, defaultMetadata)
        sendJson(res, 200, Object.values(meta.folders || {}))
        return true
      }

      case 'folders/create': {
        const id = String(body.id || randomUUID())
        const folder = { name: String(body.name || 'New Folder'), thumbnails: [], images: [], ...body, id }
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          meta.folders[id] = folder
          return meta
        })
        sendJson(res, 200, folder)
        return true
      }

      case 'folders/set-thumbnails': {
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          const updates = body.thumbnails && typeof body.thumbnails === 'object' ? body.thumbnails : {}
          for (const [fid, thumb] of Object.entries(updates)) {
            if (meta.folders[fid]) meta.folders[fid].thumbnail = thumb
          }
          return meta
        })
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'folders/update': {
        const id = String(body.id || '')
        if (!id) { sendJson(res, 400, { ok: false, error: 'Missing folder id' }); return true }
        let updated = null
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          if (meta.folders[id]) {
            meta.folders[id] = { ...meta.folders[id], ...body, id }
            updated = meta.folders[id]
          }
          return meta
        })
        sendJson(res, updated ? 200 : 404, updated || { ok: false, error: 'Folder not found' })
        return true
      }

      case 'folders/delete': {
        const id = String(body.id || '')
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          delete meta.folders[id]
          return meta
        })
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'folders/assign': {
        const id = String(body.folderId || body.id || '')
        const paths = Array.isArray(body.paths) ? body.paths : (body.path ? [body.path] : [])
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          if (meta.folders[id]) {
            const set = new Set([...(meta.folders[id].images || []), ...paths])
            meta.folders[id].images = Array.from(set)
          }
          return meta
        })
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'folders/unassign': {
        const id = String(body.folderId || body.id || '')
        const removeSet = new Set(Array.isArray(body.paths) ? body.paths : (body.path ? [body.path] : []))
        await storage.updateJson(METADATA_FILE, defaultMetadata, meta => {
          if (meta.folders[id]) {
            meta.folders[id].images = (meta.folders[id].images || []).filter(p => !removeSet.has(p))
          }
          return meta
        })
        sendJson(res, 200, { ok: true })
        return true
      }

      default:
        return false
    }
  }

  async function handleFiles(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'sanitize-filename': {
        const parsed = await parseRequestBody(req)
        const name = sanitizeFilename(parsed.data?.filename || parsed.data?.name || '', 'file')
        sendJson(res, 200, { filename: name, sanitized: name })
        return true
      }

      case 'upload': {
        const parsed = await parseRequestBody(req)
        let name = ''
        let buffer = null
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('file') || parsed.formData.get('avatar')
          if (file && typeof file.arrayBuffer === 'function') {
            name = sanitizeFilename(parsed.formData.get('name') || file.name || `file_${Date.now()}`)
            buffer = Buffer.from(await file.arrayBuffer())
          }
        } else {
          const body = parsed.data || {}
          name = sanitizeFilename(body.name || body.filename || `file_${Date.now()}`)
          if (typeof body.data === 'string') {
            buffer = decodeBase64Payload(body.data).buffer
          }
        }
        if (!buffer) {
          sendJson(res, 400, { ok: false, error: 'Missing file data' })
          return true
        }
        await storage.writeBinary('userFiles', name, buffer)
        sendJson(res, 200, { path: `/user/files/${name}`, name })
        return true
      }

      case 'verify': {
        const parsed = await parseRequestBody(req)
        const raw = parsed.data?.path || parsed.data?.name || ''
        const rel = stripLeadingPrefix(raw, ['/user/files/', 'user/files/'])
        const exists = rel ? await storage.exists('userFiles', rel).catch(() => false) : false
        sendJson(res, 200, { exists })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const raw = parsed.data?.path || parsed.data?.name || ''
        const rel = stripLeadingPrefix(raw, ['/user/files/', 'user/files/'])
        if (!rel) {
          sendJson(res, 400, { ok: false, error: 'Missing file path' })
          return true
        }
        const deleted = await storage.deleteBinary('userFiles', rel)
        sendJson(res, 200, { ok: true, deleted })
        return true
      }

      default:
        return false
    }
  }

  async function handleBackgrounds(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'all': {
        const files = await storage.listFiles('backgrounds')
        sendJson(res, 200, { images: files, config: {} })
        return true
      }

      case 'folders': {
        const meta = await storage.readJson(METADATA_FILE, defaultMetadata)
        sendJson(res, 200, Object.values(meta.folders || {}))
        return true
      }

      case 'upload': {
        const parsed = await parseRequestBody(req)
        let name = ''
        let buffer = null
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (file && typeof file.arrayBuffer === 'function') {
            name = sanitizeFilename(file.name || `bg_${Date.now()}.png`)
            buffer = Buffer.from(await file.arrayBuffer())
          }
        } else {
          const body = parsed.data || {}
          name = sanitizeFilename(body.name || body.bg || `bg_${Date.now()}.png`)
          if (typeof body.image === 'string' || typeof body.data === 'string') {
            buffer = decodeBase64Payload(body.image || body.data).buffer
          }
        }
        if (!buffer) { sendJson(res, 400, { ok: false, error: 'Missing background image' }); return true }
        await storage.writeBinary('backgrounds', name, buffer)
        sendText(res, 200, name)
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const bg = sanitizeFilename(parsed.data?.bg || '')
        if (!bg) { sendJson(res, 400, { ok: false, error: 'Missing bg' }); return true }
        await storage.deleteBinary('backgrounds', bg)
        sendNoContent(res)
        return true
      }

      case 'rename': {
        const parsed = await parseRequestBody(req)
        const oldBg = sanitizeFilename(parsed.data?.old_bg || '')
        const newBg = sanitizeFilename(parsed.data?.new_bg || '')
        if (!oldBg || !newBg) { sendJson(res, 400, { ok: false, error: 'Missing old_bg or new_bg' }); return true }
        await storage.renameBinary('backgrounds', oldBg, newBg)
        sendNoContent(res)
        return true
      }

      default:
        return false
    }
  }

  async function handleAvatars(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'get': {
        const files = await storage.listFiles('avatars')
        sendJson(res, 200, files)
        return true
      }

      case 'upload': {
        const parsed = await parseRequestBody(req)
        let name = ''
        let buffer = null
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (file && typeof file.arrayBuffer === 'function') {
            name = sanitizeFilename(parsed.formData.get('overwrite_name') || file.name || `avatar_${Date.now()}.png`)
            buffer = Buffer.from(await file.arrayBuffer())
          }
        } else {
          const body = parsed.data || {}
          name = sanitizeFilename(body.overwrite_name || body.name || `avatar_${Date.now()}.png`)
          if (typeof body.image === 'string' || typeof body.data === 'string') {
            buffer = decodeBase64Payload(body.image || body.data).buffer
          }
        }
        if (!buffer) { sendJson(res, 400, { ok: false, error: 'Missing avatar image' }); return true }
        await storage.writeBinary('avatars', name, buffer)
        sendJson(res, 200, { path: name })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const avatar = sanitizeFilename(parsed.data?.avatar || '')
        if (!avatar) { sendJson(res, 400, { ok: false, error: 'Missing avatar' }); return true }
        await storage.deleteBinary('avatars', avatar)
        sendNoContent(res)
        return true
      }

      default:
        return false
    }
  }

  async function handleSprites(req, res, action, urlObj) {
    if (action === 'get' && req.method === 'GET') {
      const name = sanitizeFilename(urlObj.searchParams.get('name') || '', '')
      if (!name) { sendJson(res, 200, []); return true }
      const files = await storage.listFiles('sprites', name)
      const list = files.map(f => ({
        label: path.basename(f, path.extname(f)),
        path: `/sprites/${encodeURIComponent(name)}/${encodeURIComponent(f)}`,
      }))
      sendJson(res, 200, list)
      return true
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'upload': {
        const parsed = await parseRequestBody(req)
        let charName = ''
        let label = ''
        let buffer = null
        let ext = 'png'
        if (parsed.kind === 'multipart') {
          charName = sanitizeFilename(parsed.formData.get('name') || 'default')
          label = sanitizeFilename(parsed.formData.get('label') || 'neutral')
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (file && typeof file.arrayBuffer === 'function') {
            ext = path.extname(file.name || '.png').replace(/^\./, '') || 'png'
            buffer = Buffer.from(await file.arrayBuffer())
          }
        } else {
          const body = parsed.data || {}
          charName = sanitizeFilename(body.name || 'default')
          label = sanitizeFilename(body.label || 'neutral')
          if (body.image || body.data) {
            const decoded = decodeBase64Payload(body.image || body.data)
            ext = extFromFormatOrMime(body.format, decoded.mime)
            buffer = decoded.buffer
          }
        }
        if (!buffer) { sendJson(res, 400, { ok: false, error: 'Missing sprite image' }); return true }
        const fileName = `${label}.${ext}`
        await storage.writeBinary('sprites', `${charName}/${fileName}`, buffer)
        sendJson(res, 200, { ok: true, path: `/sprites/${encodeURIComponent(charName)}/${encodeURIComponent(fileName)}` })
        return true
      }

      case 'upload-zip': {
        sendJson(res, 200, { ok: true, count: 0 })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const charName = sanitizeFilename(parsed.data?.name || '')
        const label = sanitizeFilename(parsed.data?.label || '')
        if (!charName || !label) { sendJson(res, 400, { ok: false, error: 'Missing name or label' }); return true }
        const files = await storage.listFiles('sprites', charName)
        for (const f of files) {
          if (path.basename(f, path.extname(f)) === label || f === label) {
            await storage.deleteBinary('sprites', `${charName}/${f}`)
          }
        }
        sendJson(res, 200, { ok: true })
        return true
      }

      default:
        return false
    }
  }

  async function handleAssets(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'get': {
        const categories = await storage.listDirs('assets')
        const out = {}
        for (const cat of categories) {
          out[cat] = await storage.listFilesRecursive('assets', cat)
        }
        sendJson(res, 200, out)
        return true
      }

      case 'character': {
        const parsed = await parseRequestBody(req)
        const category = sanitizeFilename(parsed.data?.category || 'bgm')
        const name = sanitizeFilename(parsed.data?.name || '')
        const files = name ? await storage.listFiles('assets', `${category}/${name}`) : []
        sendJson(res, 200, files.map(f => `/st-assets/${category}/${name}/${f}`))
        return true
      }

      case 'download': {
        const parsed = await parseRequestBody(req)
        const url = String(parsed.data?.url || '').trim()
        const category = sanitizeFilename(parsed.data?.category || 'misc')
        const filename = sanitizeFilename(parsed.data?.filename || path.basename(url.split('?')[0]) || `asset_${Date.now()}`)
        const controller = new AbortController()
        const onClose = () => {
          if (!res.writableEnded) controller.abort()
        }
        res.on?.('close', onClose)
        let fetched = null
        try {
          fetched = await fetchWithSafeRedirects(url, {
            method: 'GET',
            signal: controller.signal,
            timeoutMs: assetDownloadTimeoutMs,
            clearTimeoutOnResponse: false,
            fetchImpl,
            policy: {
              allowLoopback: false,
              allowPrivate: false,
              allowCdnFakeIp,
              dnsLookup,
              resolvePublicDns,
            },
          })
          const resp = fetched.response
          if (!resp.ok) {
            sendJson(res, 502, { ok: false, error: `Upstream returned ${resp.status}` })
            return true
          }
          const contentLength = Number(resp.headers?.get?.('content-length'))
          if (Number.isFinite(contentLength) && contentLength > assetDownloadMaxBytes) {
            fetched.controller.abort()
            await resp.body?.cancel?.().catch(() => {})
            sendJson(res, 413, { ok: false, error: `Asset exceeds maximum size of ${assetDownloadMaxBytes} bytes` })
            return true
          }
          let buf
          if (resp.body && typeof resp.body.getReader === 'function') {
            const reader = resp.body.getReader()
            const chunks = []
            let total = 0
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                const chunk = Buffer.from(value)
                total += chunk.length
                if (total > assetDownloadMaxBytes) {
                  fetched.controller.abort()
                  await reader.cancel().catch(() => {})
                  sendJson(res, 413, { ok: false, error: `Asset exceeds maximum size of ${assetDownloadMaxBytes} bytes` })
                  return true
                }
                chunks.push(chunk)
              }
            } finally {
              reader.releaseLock()
            }
            buf = Buffer.concat(chunks, total)
          } else {
            buf = Buffer.from(await resp.arrayBuffer())
            if (buf.length > assetDownloadMaxBytes) {
              sendJson(res, 413, { ok: false, error: `Asset exceeds maximum size of ${assetDownloadMaxBytes} bytes` })
              return true
            }
          }
          await storage.writeBinary('assets', `${category}/${filename}`, buf)
          sendJson(res, 200, { ok: true, path: `/st-assets/${category}/${filename}` })
          return true
        } catch (err) {
          if (res.headersSent || res.writableEnded) {
            if (!res.writableEnded) res.end()
            return true
          }
          if (err instanceof OutboundUrlError) {
            sendJson(res, err.status, { ok: false, error: err.message, code: err.code })
            return true
          }
          if (fetched?.isTimedOut?.() || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
            sendJson(res, 504, { ok: false, error: 'Asset download timed out' })
            return true
          }
          sendJson(res, 502, { ok: false, error: `Asset download failed: ${err?.message || err}` })
          return true
        } finally {
          fetched?.cleanup?.()
          if (typeof res.off === 'function') res.off('close', onClose)
          else res.removeListener?.('close', onClose)
        }
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const category = sanitizeFilename(parsed.data?.category || '')
        const filename = sanitizeFilename(parsed.data?.filename || '')
        if (!category || !filename) { sendJson(res, 400, { ok: false, error: 'Missing category or filename' }); return true }
        await storage.deleteBinary('assets', `${category}/${filename}`)
        sendJson(res, 200, { ok: true })
        return true
      }

      default:
        return false
    }
  }

  async function handle(req, res, pathname, urlObj, context) {
    if (await handleStatic(req, res, pathname, urlObj, context)) return true
    if (pathname.startsWith('/api/images/')) return await handleImages(req, res, pathname.slice('/api/images/'.length))
    if (pathname === '/api/image-metadata' || pathname.startsWith('/api/image-metadata/')) return await handleImageMetadata(req, res, pathname)
    if (pathname.startsWith('/api/files/')) return await handleFiles(req, res, pathname.slice('/api/files/'.length))
    if (pathname.startsWith('/api/backgrounds/')) return await handleBackgrounds(req, res, pathname.slice('/api/backgrounds/'.length))
    if (pathname.startsWith('/api/avatars/')) return await handleAvatars(req, res, pathname.slice('/api/avatars/'.length))
    if (pathname.startsWith('/api/sprites/')) return await handleSprites(req, res, pathname.slice('/api/sprites/'.length), urlObj)
    if (pathname.startsWith('/api/assets/')) return await handleAssets(req, res, pathname.slice('/api/assets/'.length))
    return false
  }

  return Object.freeze({ handle })
}
