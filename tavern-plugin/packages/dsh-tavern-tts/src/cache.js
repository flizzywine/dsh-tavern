import { mkdir, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { hash, SHA, wav, fail } from './core.js'
import { measureVoiceLoudness, measureVoiceLoudnessSafely, voiceLoudnessGain } from './loudness.js'

// Only synthesized clips owned by this directory; never scan a consumer's assets.
// Retention is measured in days (maxAgeDays >= 1), so persisting access timestamps on disk at most
// once per hour avoids atomic temp-file write + rename on every cache hit (and on the immediate
// synthesize -> redeemAudioTicket double read), while in-memory access stays exact for LRU.
const ACCESS_PERSIST_MS = 3600000
export function createCache({ dataDir, maxBytes = 1024 ** 3, maxAgeDays = 30, measureLoudness = measureVoiceLoudness, onBoot = () => {} } = {}) {
  const root = dataDir && join(dataDir, 'cache', 'audio-v2')
  const entries = new Map(), persistedAccess = new Map()
  let loaded = false, indexing = null, warming, loadError, chain = Promise.resolve()
  const serial = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p }
  async function readEntry(key) {
    try {
      const entry = JSON.parse(await readFile(join(root, key + '.json'), 'utf8'))
      if (SHA.test(entry.hash) && Array.isArray(entry.scopes) && entry.scopes.length <= 128 && entry.scopes.every(s => typeof s === 'string') && Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= 32 * 1024 ** 2 && Number.isFinite(entry.access)) {
        persistedAccess.set(key, entry.access)
        return entry
      }
    } catch { /* An interrupted manifest is a miss, never a guessed cache hit. */ }
    return null
  }
  async function find(key) {
    // The directory is the record: a clip placed there after the index was read (a cache rekey) is still found.
    if (!entries.has(key) && root) {
      const entry = await readEntry(key)
      if (entry) entries.set(key, entry)
    }
    return entries.get(key)
  }
  // The whole index, read once from disk for eviction. It never holds the chain: a host's first synthesized line used to
  // wait behind it (thousands of manifests, 20-80 s on a busy host; bug:drama3-voice-slow), and every playback
  // lookup with it. Entries found or written meanwhile stay; they are on disk too.
  function index() {
    if (loaded) return Promise.resolve()
    indexing ||= (async () => {
      if (!root) { loaded = true; loadError = undefined; return }
      const started = performance.now()
      onBoot({ phase: 'voice-cache.begin', hostUptimeMs: Math.round(process.uptime() * 1000) })
      const files = await readdir(root).catch(e => { if (e.code === 'ENOENT') return []; throw e })
      const manifests = files.filter(f => /^[a-f0-9]{64}\.json$/.test(f))
      let cursor = 0
      // Keep concurrency below Node's default 4-thread fs pool and yield regularly so
      // foreground playback/writes never starve behind background cache hydration.
      const workers = Math.min(3, manifests.length)
      await Promise.all(Array.from({ length: workers }, async () => {
        let processed = 0
        while (cursor < manifests.length) {
          const key = manifests[cursor++].slice(0, 64)
          if (entries.has(key)) continue
          const entry = await readEntry(key)
          if (entry && !entries.has(key)) entries.set(key, entry)
          if (++processed % 16 === 0) await new Promise(resolve => setImmediate(resolve))
        }
      }))
      loaded = true; loadError = undefined
      onBoot({ phase: 'voice-cache.end', hostUptimeMs: Math.round(process.uptime() * 1000), durationMs: Math.round(performance.now() - started), files: files.length, entries: entries.size })
    })().finally(() => { indexing = null })
    return indexing
  }
  // Index, then apply the limits (on the chain). Callers that need the whole index wait for it outside the chain.
  const indexed = fn => index().then(() => serial(async () => { await trim(); return fn() }))
  // A write does not wait for the index: the limits apply once it is read.
  function warm() {
    if (loaded || warming) return
    warming = index().then(() => serial(trim)).catch(() => { loadError = 'CACHE_UNAVAILABLE' })
  }
  async function atomic(file, bytes) {
    const tmp = file + '.' + randomUUID() + '.tmp'
    await writeFile(tmp, bytes, { mode: 0o600 }); await rename(tmp, file)
  }
  async function remove(key) {
    entries.delete(key); persistedAccess.delete(key)
    if (root) for (const ext of ['wav', 'json']) await unlink(join(root, key + '.' + ext)).catch(e => { if (e.code !== 'ENOENT') throw e })
  }
  async function trim() {
    const cutoff = Date.now() - maxAgeDays * 86400000
    for (const [key, e] of entries) if (e.access < cutoff) await remove(key)
    let size = [...entries.values()].reduce((sum, e) => sum + e.bytes, 0)
    for (const [key, e] of [...entries].sort((a,b) => a[1].access - b[1].access)) {
      if (size <= maxBytes && entries.size <= 10000) break
      await remove(key); size -= e.bytes
    }
  }
  return {
    // Export must not hydrate/trim the cache, update access time, or associate a new scope.
    peek: (key, metadata = false) => serial(async () => {
      if (!SHA.test(key)) fail('INVALID_INPUT')
      try {
        const entry = root ? JSON.parse(await readFile(join(root, key + '.json'), 'utf8')) : entries.get(key)
        if (!entry) return null
        const audio = root ? await readFile(join(root, key + '.wav')) : entry.audio
        if(audio?.length !== entry.bytes)return null
        return metadata ? {audio,loudness:entry.loudness} : audio
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'INVALID_AUDIO' || error instanceof SyntaxError) return null
        throw error
      }
    }),
    get: (key, scope) => serial(async () => {
      if (!SHA.test(key)) fail('INVALID_INPUT')
      // A cold playback hit needs its own manifest, not the entire cache index.
      const e = await find(key); if (!e) return null
      if (e.bytes > maxBytes || e.access < Date.now() - maxAgeDays * 86400000) { await remove(key); return null }
      try {
        const b = root ? await readFile(join(root, key + '.wav')) : e.audio
        // Validated at put(); a size check rejects interrupted files without re-parsing.
        if (b.length !== e.bytes) { await remove(key); return null }
        const now = Date.now()
        e.access = now
        let scopeAdded = false
        if (scope && !e.scopes.includes(scope)) { if (e.scopes.length >= 128) { await remove(key); return null }; e.scopes.push(scope); scopeAdded = true }
        if (root && (scopeAdded || now - (persistedAccess.get(key) ?? -Infinity) >= ACCESS_PERSIST_MS)) {
          await atomic(join(root, key + '.json'), JSON.stringify(e))
          persistedAccess.set(key, now)
        }
        return b
      } catch { await remove(key); return null }
    }),
    put: (key, bytes, scopes, qa) => serial(async () => {
      const b = wav(bytes)
      if (!SHA.test(key) || b.length > maxBytes) fail('CACHE_FULL')
      const e = { hash: hash(b), bytes: b.length, scopes: [...new Set(scopes)], access: Date.now(), ...(qa ? { qa } : {}) }
      if (root) { await mkdir(root, { recursive: true }); await atomic(join(root, key + '.wav'), b); await atomic(join(root, key + '.json'), JSON.stringify(e)); persistedAccess.set(key, e.access) }
      else e.audio = b
      entries.set(key, e)
      if (loaded) await trim(); else warm()
      // Preserve paid audio even when optional measurement fails.
      e.loudness = await measureVoiceLoudnessSafely(b, measureLoudness)
      if (root && entries.has(key)) { await atomic(join(root, key + '.json'), JSON.stringify(e)); persistedAccess.set(key, e.access) }
    }),
    loudness: key => serial(async () => {
      if (!SHA.test(key)) fail('INVALID_INPUT')
      const entry = await find(key)
      if (!entry) fail('AUDIO_GONE')
      if (entry.bytes > maxBytes || entry.access < Date.now() - maxAgeDays * 86400000) { await remove(key); fail('AUDIO_GONE') }
      return { ...(entry.loudness || voiceLoudnessGain(null, null)) }
    }),
    // Startup settings must not hydrate disk. Explicit management and writes still
    // hydrate before global age/LRU eviction; a warm cache applies limits now.
    configure: (limits, { lazy = false } = {}) => serial(async () => { maxBytes = limits.maxBytes; maxAgeDays = limits.maxAgeDays }).then(() => !loaded && lazy ? undefined : indexed(() => {})),
    stats: () => indexed(() => ({ count: entries.size, bytes: [...entries.values()].reduce((s,e) => s + e.bytes, 0), maxBytes, maxAgeDays })),
    // Management must not wait behind disk hydration, eviction or a synthesis write.
    snapshot() {
      warm()
      return {count:entries.size,bytes:[...entries.values()].reduce((s,e) => s + e.bytes,0),maxBytes,maxAgeDays,loading:!loaded && !loadError,...(loadError ? {error:loadError} : {})}
    },
    deleteEntry: key => serial(async () => {
      if (typeof key !== 'string' || !SHA.test(key)) fail('INVALID_INPUT')
      // Do not hydrate: indexing also evicts unrelated expired/LRU entries.
      const exists = !!await find(key)
      await remove(key)
      return { removed: exists ? 1 : 0, keys: exists ? [key] : [] }
    }),
    clear: scope => indexed(async () => { const keys = [...entries].filter(([,e]) => !scope || e.scopes.includes(scope)).map(([k]) => k); for (const k of keys) await remove(k); return { removed: keys.length, keys } }),
    flush: () => Promise.resolve(warming).then(() => chain),
  }
}
