import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { resolveTavernDataRoot } from './tavern-data.js'

export const FULL_PROMPT_TEMPLATE_ASSET_PREFIX = '/api/dsh-tavern/vendor/st-prompt-template/'
const root = new URL('../vendor/st-prompt-template/host-build/artifact/', import.meta.url)
const commit = 'd6f520d149aba146305b0b781ddd691d449c28d2'
// Immutable Git commit carrying tavern-plugin/lib/vendor/st-prompt-template/host-build/artifact/.
const ASSET_CDN_REVISION = 'e2df0c1e09d5839b695f6ade0e01ddc19020a0f3'
const ASSET_REPO_PATH = 'tavern-plugin/lib/vendor/st-prompt-template/host-build/artifact'

async function fileVersion(url) {
  const value = await stat(url, { bigint: true })
  return [value.dev, value.ino, value.size, value.mtimeNs, value.ctimeNs].join(':')
}

async function downloadVerifiedAsset(name, expected, fetchImpl, revision) {
  const suffix = `flizzywine/dsh-tavern@${revision}/${ASSET_REPO_PATH}/${name}`
  const urls = [
    `https://cdn.jsdelivr.net/gh/${suffix}`,
    `https://raw.githubusercontent.com/flizzywine/dsh-tavern/${revision}/${ASSET_REPO_PATH}/${name}`,
  ]
  for (const url of urls) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25_000)
    const deadline = new Promise((_resolve, reject) =>
      controller.signal.addEventListener('abort', () => reject(new Error('模板运行时资源下载超时')), { once: true }))
    deadline.catch(() => {})
    let reader
    try {
      const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error', credentials: 'omit' })
      if (!response.ok || response.redirected || (response.url && response.url !== url)) throw new Error('模板运行时资源源不可用')
      const contentLength = response.headers.get('content-length')
      if (contentLength !== null && Number(contentLength) !== expected.bytes) throw new Error('模板运行时资源大小不匹配')
      reader = response.body.getReader()
      let size = 0
      const chunks = []
      while (true) {
        const { done, value } = await Promise.race([reader.read(), deadline])
        if (done) break
        size += value.byteLength
        if (size > expected.bytes) throw new Error('模板运行时资源超出预期大小')
        chunks.push(Buffer.from(value))
      }
      const body = Buffer.concat(chunks)
      const sha = createHash('sha256').update(body).digest('hex')
      if (body.length !== expected.bytes || sha !== expected.sha256) throw new Error('模板运行时资源校验失败')
      return body
    } catch {
      // Fall back to the second immutable mirror for the exact same commit.
    } finally {
      clearTimeout(timer)
      reader?.cancel().catch(() => {})
      controller.abort()
    }
  }
  throw new Error('模板运行时资源下载失败：' + name)
}

export function createFullPromptTemplateAssetReader({
  directory = root,
  read = readFile,
  version = read === readFile ? fileVersion : null,
  maxBytes = 32 * 1024 * 1024,
  cacheDir = read === readFile ? () => path.join(resolveTavernDataRoot(), 'vendor-cache', 'st-prompt-template') : null,
  fetchImpl = globalThis.fetch,
  revision = ASSET_CDN_REVISION,
} = {}) {
  let manifestCache
  const assets = new Map()
  const inflight = new Map()
  let bytes = 0
  async function manifestAt(url) {
    const stamp = version ? await version(url) : null
    if (stamp !== null && manifestCache?.stamp === stamp) return manifestCache.value
    const value = JSON.parse(await read(url, 'utf8'))
    if (version && await version(url) === stamp) manifestCache = { stamp, value }
    return value
  }
  async function loadMissingAsset(name, expected) {
    const dir = typeof cacheDir === 'function' ? cacheDir() : cacheDir
    const cachedPath = dir ? path.join(dir, expected.sha256) : ''
    if (cachedPath) {
      try {
        const body = await readFile(cachedPath)
        const sha = createHash('sha256').update(body).digest('hex')
        if (body.length === expected.bytes && sha === expected.sha256) return body
      } catch {}
    }
    if (typeof fetchImpl !== 'function') throw Object.assign(new Error('ENOENT: ' + name), { code: 'ENOENT' })
    let pending = inflight.get(expected.sha256)
    if (!pending) {
      pending = (async () => {
        const body = await downloadVerifiedAsset(name, expected, fetchImpl, revision)
        if (cachedPath) {
          try {
            await mkdir(dir, { recursive: true })
            const tmp = `${cachedPath}.tmp-${process.pid}-${Date.now()}`
            await writeFile(tmp, body)
            await rename(tmp, cachedPath).catch(async () => { await unlink(tmp).catch(() => {}) })
          } catch {}
        }
        return body
      })().finally(() => inflight.delete(expected.sha256))
      inflight.set(expected.sha256, pending)
    }
    return pending
  }
  return async function readAsset(pathname) {
    if (!String(pathname).startsWith(FULL_PROMPT_TEMPLATE_ASSET_PREFIX)) return undefined
    const name = pathname.slice(FULL_PROMPT_TEMPLATE_ASSET_PREFIX.length)
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name) || name.includes('..')) return undefined
    const manifest = await manifestAt(new URL('manifest.json', directory))
    if (manifest.upstreamCommit !== commit) throw new Error('模板运行时版本与宿主不一致')
    if (!Object.prototype.hasOwnProperty.call(manifest.files, name)) return undefined
    const mediaType = name.endsWith('.js') ? 'text/javascript; charset=utf-8'
      : name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.ttf') ? 'font/ttf' : name.endsWith('.txt') ? 'text/plain; charset=utf-8' : undefined
    if (!mediaType) return undefined
    const url = new URL(name, directory)
    const expected = manifest.files[name]
    let stamp = null
    if (version) {
      try { stamp = await version(url) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    }
    const cached = assets.get(name)
    if (cached && cached.sha === expected.sha256 && cached.asset.body.length === expected.bytes
      && (stamp === null || cached.stamp === stamp)) {
      assets.delete(name); assets.set(name, cached)
      return cached.asset
    }
    if (cached) { bytes -= cached.asset.body.length; assets.delete(name) }
    let body
    try {
      body = await read(url)
    } catch (error) {
      if (error?.code === 'ENOENT' && cacheDir !== null) {
        body = await loadMissingAsset(name, expected)
      } else {
        throw error
      }
    }
    const sha = createHash('sha256').update(body).digest('hex')
    if (sha !== expected.sha256 || body.length !== expected.bytes) throw new Error('模板运行时资源校验失败')
    const asset = { body, mediaType, etag: '"sha256-' + sha + '"' }
    if (body.length <= maxBytes && (stamp === null || await version(url).catch(() => null) === stamp)) {
      if (assets.has(name)) { bytes -= assets.get(name).asset.body.length; assets.delete(name) }
      while (assets.size && bytes + body.length > maxBytes) {
        const key = assets.keys().next().value
        bytes -= assets.get(key).asset.body.length; assets.delete(key)
      }
      assets.set(name, { stamp, sha, asset }); bytes += body.length
    }
    return asset
  }
}
export const readFullPromptTemplateAsset = createFullPromptTemplateAssetReader()
