import { detectAndDecodeTextResource } from '../domain/text-encoding.js'
import { parseRequestBody, sanitizeFilename, sendJson } from './storage.js'
import { createWorldInfoWrites } from './worldinfo-writes.js'

async function readUploadedTextFile(file) {
  if (typeof file?.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer()
    try { return detectAndDecodeTextResource(buffer).text } catch {}
  }
  return await file.text()
}

export function createWorldInfoHandler(options) {
  const books = createWorldInfoWrites(options)

  async function handle(req, res, pathname, { sessionId }) {
    if (!pathname.startsWith('/api/worldinfo/')) return false
    const action = pathname.slice('/api/worldinfo/'.length)

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'list': {
        const names = await books.listAllWorldNames(sessionId)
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
        const doc = await books.read(name, sessionId, { editor: action === 'get' })
        if (!doc) {
          sendJson(res, 404, { ok: false, error: 'World info not found' })
          return true
        }
        if (action === 'get') {
          sendJson(res, 200, doc, doc._dshReadVersion ? { 'X-DSH-Read-Version': doc._dshReadVersion } : {})
          return true
        }
        const body = JSON.stringify(doc, null, 2)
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
        const result = await books.edit(name, data, sessionId, req.headers?.['x-dsh-read-version'],
          req.headers?.['x-dsh-copy-version'], req.headers?.['x-dsh-rename-version'],
          req.headers?.['x-dsh-native-worldinfo'] === 'v1')
        sendJson(res, 200, { ok: true, name, persisted: true, ...result },
          result._dshReadVersion ? { 'X-DSH-Read-Version': result._dshReadVersion } : {})
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        const scope = await books.remove(name, sessionId, {
          renameVersion: req.headers?.['x-dsh-rename-version'],
          nativeDelete: req.headers?.['x-dsh-world-delete'] === 'confirmed',
          bodyVersion: parsed.data?._dshReadVersion,
          readVersion: req.headers?.['x-dsh-read-version'],
        })
        sendJson(res, 200, { ok: true, scope })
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
        const scope = await books.importBook(name, sessionId, worldData)
        sendJson(res, 200, { ok: true, name, scope })
        return true
      }

      default:
        return false
    }
  }

  return Object.freeze({ handle, listAllWorldNames: books.listAllWorldNames })
}
