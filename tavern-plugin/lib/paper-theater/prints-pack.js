// 纸上剧场内置预制无字 WebP 素材包按需下载与本地校验缓存管理器。
// 素材托管在主仓库 media-assets 分支（与命运之骰资产同分支），不打入 runtime.zip。
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export const PRINTS_SOURCE_LABEL = 'flizzywine/dsh-tavern@media-assets/paper-theater/prints'
export const PRINTS_SOURCES = Object.freeze([
  'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@media-assets/paper-theater/prints',
  'https://raw.githubusercontent.com/flizzywine/dsh-tavern/media-assets/paper-theater/prints'
])

const PRINT_FILE_RE = /^[a-z]+-[a-zA-Z0-9]+-[a-f0-9]{16}\.webp$/
const SHA256_RE = /^[a-f0-9]{64}$/
const INDEX_KEY = 'paper-theater/prints-cache/index.json'
const CACHE_KEY = name => 'paper-theater/prints-cache/' + name
const sha256Hex = buf => createHash('sha256').update(buf).digest('hex')

async function defaultReadManifest() {
  const url = new URL('./prints/manifest.json', import.meta.url)
  const raw = await readFile(url, 'utf8').catch(() => '')
  return raw ? JSON.parse(raw) : null
}

function uniqueItemsFromManifest(manifest) {
  const map = new Map()
  for (const entry of Object.values(manifest?.entries || {})) {
    for (const layer of Object.values(entry?.layers || {})) {
      if (!layer?.file || !PRINT_FILE_RE.test(layer.file) || map.has(layer.file)) continue
      map.set(layer.file, {
        file: layer.file,
        bytes: Number(layer.bytes) || 0,
        sha256: typeof layer.sha256 === 'string' && SHA256_RE.test(layer.sha256) ? layer.sha256 : ''
      })
    }
  }
  return map
}

async function fetchVerifiedPrint(item, sources, fetchImpl, signal) {
  let lastError = null
  for (const base of sources) {
    const url = `${base.replace(/\/+$/, '')}/${encodeURIComponent(item.file)}`
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => ctrl.abort(), 25_000)
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal, credentials: 'omit' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const bytes = Buffer.from(await res.arrayBuffer())
      if (item.bytes && bytes.length !== item.bytes) {
        throw new Error(`字节数不匹配：期望 ${item.bytes}，实际 ${bytes.length}`)
      }
      if (item.sha256 && sha256Hex(bytes) !== item.sha256) {
        throw new Error('SHA-256 校验失败')
      }
      return bytes
    } catch (err) {
      lastError = err
      if (signal?.aborted) throw err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
  throw lastError || new Error('素材下载失败：' + item.file)
}

export function createPrintsPackManager({
  store,
  readManifest = defaultReadManifest,
  readBundled = null,
  fetchImpl = globalThis.fetch,
  sources = PRINTS_SOURCES
} = {}) {
  let catalogPromise = null
  let downloadTask = null
  let abortCtrl = null
  let state = {
    downloading: false,
    doneFiles: 0,
    totalPending: 0,
    failedFiles: 0,
    error: ''
  }

  async function getCatalog() {
    if (!catalogPromise) {
      catalogPromise = Promise.resolve(readManifest())
        .then(manifest => {
          const items = uniqueItemsFromManifest(manifest)
          let totalBytes = 0
          for (const it of items.values()) totalBytes += it.bytes
          return { items, totalFiles: items.size, totalBytes }
        })
        .catch(() => ({ items: new Map(), totalFiles: 0, totalBytes: 0 }))
    }
    return catalogPromise
  }

  async function readIndex() {
    const raw = await store?.readJson?.(INDEX_KEY).catch(() => null)
    return raw && typeof raw === 'object' && raw.files && typeof raw.files === 'object' ? raw.files : {}
  }

  async function writeIndex(files) {
    if (!store?.writeJson) return
    await store.writeJson(INDEX_KEY, { version: 1, updatedAt: Date.now(), files })
  }

  async function resolveInstalled(items) {
    const index = await readIndex()
    const installed = new Set()
    let installedBytes = 0
    for (const [file, meta] of items) {
      const rec = index[file]
      const indexHit = rec && (!meta.bytes || rec.bytes === meta.bytes) && (!meta.sha256 || rec.sha256 === meta.sha256)
      if (indexHit) {
        installed.add(file)
        installedBytes += meta.bytes || rec.bytes || 0
        continue
      }
      if (typeof readBundled === 'function') {
        const bundled = await readBundled(file).catch(() => null)
        if (bundled && (!meta.bytes || bundled.length === meta.bytes)) {
          installed.add(file)
          installedBytes += meta.bytes || bundled.length
        }
      }
    }
    return { index, installed, installedBytes }
  }

  async function status() {
    const { items, totalFiles, totalBytes } = await getCatalog()
    const { installed, installedBytes } = await resolveInstalled(items)
    const installedFiles = installed.size
    const missingFiles = Math.max(0, totalFiles - installedFiles)
    return {
      source: PRINTS_SOURCE_LABEL,
      totalFiles,
      installedFiles,
      missingFiles,
      totalBytes,
      installedBytes,
      ready: totalFiles > 0 && missingFiles === 0,
      downloading: state.downloading,
      progress: state.downloading
        ? { done: state.doneFiles, total: state.totalPending, failed: state.failedFiles }
        : null,
      error: state.error
    }
  }

  async function runDownload() {
    const { items } = await getCatalog()
    const { index, installed } = await resolveInstalled(items)
    const queue = [...items.values()].filter(it => !installed.has(it.file))
    if (!queue.length) {
      state = { downloading: false, doneFiles: 0, totalPending: 0, failedFiles: 0, error: '' }
      return await status()
    }
    if (typeof fetchImpl !== 'function') {
      state = { downloading: false, doneFiles: 0, totalPending: queue.length, failedFiles: queue.length, error: '当前环境不支持网络下载' }
      return await status()
    }

    abortCtrl = new AbortController()
    const signal = abortCtrl.signal
    const nextIndex = { ...index }
    state = { downloading: true, doneFiles: 0, totalPending: queue.length, failedFiles: 0, error: '' }

    let cursor = 0
    let firstError = ''
    let dirtyCount = 0

    const worker = async () => {
      while (!signal.aborted) {
        const idx = cursor++
        if (idx >= queue.length) break
        const item = queue[idx]
        try {
          const bytes = await fetchVerifiedPrint(item, sources, fetchImpl, signal)
          if (signal.aborted) break
          await store.writeBytes(CACHE_KEY(item.file), bytes)
          nextIndex[item.file] = { bytes: bytes.length, sha256: item.sha256 || sha256Hex(bytes) }
          state.doneFiles++
          dirtyCount++
          if (dirtyCount >= 8) {
            dirtyCount = 0
            await writeIndex(nextIndex).catch(() => {})
          }
        } catch (err) {
          if (signal.aborted) break
          state.failedFiles++
          if (!firstError) firstError = String(err?.message || err || '网络异常')
        }
      }
    }

    try {
      const concurrency = Math.min(4, queue.length)
      await Promise.all(Array.from({ length: concurrency }, worker))
      await writeIndex(nextIndex).catch(() => {})
      state = {
        downloading: false,
        doneFiles: state.doneFiles,
        totalPending: queue.length,
        failedFiles: state.failedFiles,
        error: signal.aborted ? '' : (state.failedFiles ? `有 ${state.failedFiles} 个素材下载失败（${firstError}），可重试断点续传` : '')
      }
    } finally {
      abortCtrl = null
      downloadTask = null
    }
    return await status()
  }

  async function startDownload() {
    if (!downloadTask) {
      downloadTask = runDownload()
      downloadTask.catch(() => {})
      // 让微任务把 downloading 状态置为 true 再立即返回，避免 RPC 超时阻塞。
      await Promise.resolve()
    }
    return await status()
  }

  async function waitForDownload() {
    if (downloadTask) await downloadTask
    return await status()
  }

  async function clear() {
    if (abortCtrl) abortCtrl.abort()
    if (downloadTask) await downloadTask.catch(() => {})
    const index = await readIndex()
    for (const file of Object.keys(index)) {
      await store?.remove?.(CACHE_KEY(file)).catch(() => {})
    }
    await store?.remove?.(INDEX_KEY).catch(() => {})
    state = { downloading: false, doneFiles: 0, totalPending: 0, failedFiles: 0, error: '' }
    return await status()
  }

  async function readPrint(name) {
    if (typeof name !== 'string' || !PRINT_FILE_RE.test(name)) return null
    const { items } = await getCatalog()
    const expected = items.get(name)
    if (!expected) return null
    if (store?.readBytes) {
      const cached = await store.readBytes(CACHE_KEY(name)).catch(() => null)
      if (cached && (!expected.bytes || cached.length === expected.bytes)) {
        return { bytes: cached, mime: 'image/webp', immutable: true }
      }
    }
    if (typeof readBundled === 'function') {
      const bundled = await readBundled(name).catch(() => null)
      if (bundled && (!expected.bytes || bundled.length === expected.bytes)) {
        return { bytes: bundled, mime: 'image/webp', immutable: true }
      }
    }
    return null
  }

  return {
    status,
    startDownload,
    waitForDownload,
    clear,
    readPrint
  }
}
