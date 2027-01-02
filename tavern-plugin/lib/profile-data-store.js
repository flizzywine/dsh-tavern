import path from 'node:path'
import { readdir } from 'node:fs/promises'
import { createDurableFilePromotion } from './durable-file-promotion.js'
import { copyJsonTree, normalizeJsonCopy } from './domain/copy-json-tree.js'
import {channel} from 'node:diagnostics_channel'
import {performance} from 'node:perf_hooks'
const readMetrics=channel('dsh.chat.read')
export const TAVERN_SETTINGS_PATH = 'tavern-settings.json'

function resolveSafePath(dataRoot, relativePath) {
  if (typeof relativePath !== 'string' || relativePath === '' || path.isAbsolute(relativePath)) throw new Error('Profile 数据路径不合法')
  const target = path.resolve(dataRoot, relativePath)
  const relative = path.relative(dataRoot, target)
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Profile 数据路径不合法')
  return target
}

function decodeJson(value, allowEmpty) {
  if (value === undefined) return undefined
  const text = value.toString('utf8')
  return allowEmpty && text.trim() === '' ? undefined : JSON.parse(text)
}

function encodeJson(value, { compact = false } = {}) {
  return Buffer.from(compact ? JSON.stringify(value) : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

const MAX_JSON_CACHE_ENTRIES = 64
const MAX_JSON_CACHE_BYTES = 4 * 1024 * 1024
const MAX_SINGLE_CACHED_JSON_BYTES = 1 * 1024 * 1024

/** Safe relative-path JSON adapter over durable absolute-file promotion. */
export function createProfileDataStore(options) {
  const dataRoot = path.resolve(options.dataRoot)
  const files = createDurableFilePromotion(options)
  const settingsFile = path.join(dataRoot, TAVERN_SETTINGS_PATH)
  const jsonCache = new Map()
  let jsonCacheBytes = 0

  function evictJson(target) {
    const entry = jsonCache.get(target)
    if (!entry) return
    jsonCacheBytes -= entry.bytes
    jsonCache.delete(target)
  }

  function cacheJson(target, version, value, byteLength) {
    if (!version || byteLength > MAX_SINGLE_CACHED_JSON_BYTES) { evictJson(target); return }
    evictJson(target)
    while (jsonCache.size >= MAX_JSON_CACHE_ENTRIES || jsonCacheBytes + byteLength > MAX_JSON_CACHE_BYTES) {
      const oldest = jsonCache.keys().next().value
      if (oldest === undefined) break
      evictJson(oldest)
    }
    jsonCache.set(target, { version, value, bytes: byteLength })
    jsonCacheBytes += byteLength
  }

  return Object.freeze({
    async version(relativePath) { return files.version(resolveSafePath(dataRoot, relativePath)) },
    async size(relativePath) { return files.size(resolveSafePath(dataRoot, relativePath)) },
    async readJson(relativePath) {
      const target = resolveSafePath(dataRoot, relativePath)
      const trackMetrics = readMetrics.hasSubscribers && (relativePath === 'sessions.json' || relativePath === 'index.json')
      const started = trackMetrics ? performance.now() : 0
      const cached = jsonCache.get(target)
      if (cached) {
        const currentVersion = await files.version(target)
        if (currentVersion && currentVersion === cached.version) {
          // Refresh LRU order
          jsonCache.delete(target)
          jsonCache.set(target, cached)
          const copy = copyJsonTree(cached.value)
          if (trackMetrics) readMetrics.publish({ name: 'chat.routing.' + relativePath, durationMs: performance.now() - started, readMs: 0, decodeMs: 0, bytes: cached.bytes })
          return copy
        }
        evictJson(target)
      }
      const loaded = await files.readWithVersion(target)
      const afterRead = trackMetrics ? performance.now() : 0
      const bytes = loaded?.bytes
      const value = decodeJson(bytes, target === settingsFile)
      if (loaded?.version && value !== undefined) cacheJson(target, loaded.version, copyJsonTree(value), bytes?.length || 0)
      if (trackMetrics) readMetrics.publish({ name: 'chat.routing.' + relativePath, durationMs: performance.now() - started, readMs: afterRead - started, decodeMs: performance.now() - afterRead, bytes: bytes?.length || 0 })
      return value
    },
    async readText(relativePath) { return (await files.read(resolveSafePath(dataRoot, relativePath)))?.toString('utf8') },
    async appendText(relativePath, text, options) {
      const target = resolveSafePath(dataRoot, relativePath)
      evictJson(target)
      return files.append(target, text, {
        ...options,
        compact: async (current, frame) => options.compact(current?.toString('utf8'), frame.toString('utf8'))
      })
    },
    async readBytes(relativePath) { return files.read(resolveSafePath(dataRoot, relativePath)) },
    async writeBytes(relativePath, data) {
      const target = resolveSafePath(dataRoot, relativePath)
      evictJson(target)
      return files.write(target, data)
    },
    async writeJson(relativePath, value, options) {
      const target = resolveSafePath(dataRoot, relativePath)
      evictJson(target)
      return files.write(target, encodeJson(value, options), options)
    },
    async updateJson(relativePath, updater, options) {
      const target = resolveSafePath(dataRoot, relativePath)
      const allowEmpty = target === settingsFile
      let finalValue
      let mutated = false
      let encodedBytes = 0
      evictJson(target)
      await files.update(target, async function (current) {
        const decoded = decodeJson(current, allowEmpty)
        const next = await updater(decoded)
        if (next === undefined) {
          finalValue = decoded
          mutated = false
          return undefined
        }
        const normalized = normalizeJsonCopy(next)
        const encoded = encodeJson(normalized, options)
        finalValue = normalized
        mutated = true
        encodedBytes = encoded.length
        return encoded
      }, { commit: options?.commit, isCommitted: options?.isCommitted })
      if (mutated && finalValue !== undefined && options?.cacheResult !== false) {
        const ver = await files.version(target)
        if (ver) cacheJson(target, ver, copyJsonTree(finalValue), encodedBytes)
      }
      return finalValue
    },
    async remove(relativePath, options) {
      const target = resolveSafePath(dataRoot, relativePath)
      if (typeof options?.beforeRemove === 'function') {
        return await files.remove(target, {
          beforeRemove: async raw => {
            const decoded = decodeJson(raw, target === settingsFile)
            const gate = await options.beforeRemove(decoded)
            if (!gate?.cancel) evictJson(target)
            return gate
          }
        })
      }
      evictJson(target)
      await files.remove(target)
    },
    /** Directory entries; a missing directory is empty. */
    async list(relativePath) {
      try {
        const entries = await readdir(resolveSafePath(dataRoot, relativePath), { withFileTypes: true })
        return entries.map(entry => ({ name: entry.name, directory: entry.isDirectory() }))
      } catch (error) {
        if (error?.code === 'ENOENT') return []
        throw error
      }
    }
  })
}
