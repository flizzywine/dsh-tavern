import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const worldbookFileDigest = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 20)
// Keep Unicode titles readable, but portable on Windows and safe in Markdown links.
export const worldbookFileLabel = value => String(value || '资料').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\[\]()#%`]/g, '-').replace(/\s+/g, '-').replace(/^[. -]+|[. -]+$/g, '').slice(0, 44) || '资料'
const COLLECT_DEFAULTS = { startDelayMs: 2 * 60_000, intervalMs: 10 * 60_000, retainMs: 3 * 86_400_000, graceMs: 30 * 60_000 }
// Numbered generations of one label form a group; only versioned names are grouped.
const generationGroup = name => name.replace(/（资料版本\d+）$/, '')

/** Derived files live outside global skill scan roots. Each scope owns exactly
 * one replaceable directory. A fresh staging tree prevents partial publication;
 * unchanged generations do no IO. Never remove a directory supplied by a card.
 * Every directory is regenerated from JSON when a game needs it again, so old
 * generations are only a cache: collect() retires the stale ones off the play path.
 */
export function createWorldbookFileStore(root, { collection, report = () => {}, warn = () => {} } = {}) {
  root = path.resolve(root)
  const queues = new Map(), versions = new Map(), names = new Map(), scannedDirs = new Set()
  const lastUsed = new Map(), stamped = new Set(), policy = { ...COLLECT_DEFAULTS, ...collection }, automatic = Boolean(collection)
  let collecting = null, collectTimer = null, lastCollect = 0, disposed = false
  const directory = key => {
    if (!/^[a-f0-9]{20}$/.test(key)) throw Error('Invalid generated worldbook scope')
    return path.join(root, names.get(key) || key)
  }
  // Directory operations share the root lock; repairs only contend for the same file.
  function serial(key, operation) {
    const job = (queues.get(key) || Promise.resolve()).catch(() => {}).then(operation)
    queues.set(key, job)
    job.finally(() => { if (queues.get(key) === job) queues.delete(key) }).catch(() => {})
    return job
  }
  async function ordinaryDirectory(dir) {
    await fs.mkdir(dir, { recursive: true })
    if ((await fs.lstat(dir)).isSymbolicLink()) throw Error('Generated worldbook directory must not be a symlink')
  }
  // Durable last-use mark for collect(): touched once per key per process.
  async function stamp(key) {
    if (stamped.has(key) || !names.has(key)) return
    stamped.add(key)
    const now = new Date()
    await fs.utimes(path.join(root, names.get(key), '.scope-id'), now, now).catch(e => { if (e.code !== 'ENOENT') throw e })
  }
  async function collect({ now = Date.now(), retainMs = policy.retainMs, graceMs = policy.graceMs } = {}) {
    const retired = [], skipped = []
    let owned = 0
    await serial(root, async () => {
      let entries
      try { entries = await fs.readdir(root, { withFileTypes: true }) } catch (e) { if (e.code === 'ENOENT') return; throw e }
      const groups = new Map(), victims = []
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        // Inside the lock no publication is in flight: these are leftovers of an interrupted run.
        if (/^\.(?:staging|retired)-/.test(entry.name)) { victims.push({ name: entry.name }); continue }
        if (entry.name.startsWith('.')) continue
        let owner, stat
        try {
          stat = await fs.stat(path.join(root, entry.name, '.scope-id'))
          owner = await fs.readFile(path.join(root, entry.name, '.scope-id'), 'utf8')
        } catch (e) { if (e.code === 'ENOENT') continue; throw e } // No mark: not ours.
        owned++
        const used = lastUsed.get(owner) ?? 0
        const item = { name: entry.name, owner, used, at: Math.max(stat.mtimeMs, used) }
        const group = generationGroup(entry.name)
        groups.set(group, [...(groups.get(group) || []), item])
      }
      for (const items of groups.values()) {
        items.sort((a, b) => b.at - a.at)
        for (const item of items.slice(1)) {
          if (now - item.used < graceMs || now - item.at < retainMs) continue
          victims.push(item)
        }
      }
      for (const item of victims) {
        const target = path.join(root, `.retired-gc-${randomUUID()}`)
        try { await fs.rename(path.join(root, item.name), target) }
        catch (e) { skipped.push({ name: item.name, code: e.code || String(e) }); continue } // In use (Windows): next run.
        retired.push({ name: item.name, path: target })
        scannedDirs.delete(item.name)
        for (const [key, name] of names) if (name === item.name) { names.delete(key); versions.delete(key); stamped.delete(key) }
      }
    })
    // Deleting thousands of files must not hold the lock that play-time reads wait on.
    // A failed delete stays a hidden .retired-* directory, out of play, and is retried next run.
    for (const item of retired) await fs.rm(item.path, { recursive: true, force: true }).catch(e => warn(`worldbook files: ${item.path} left for the next run (${e.code || e})`))
    const removed = retired.map(item => item.name).filter(name => !name.startsWith('.'))
    return { removed, kept: owned - removed.length, skipped }
  }
  /** Startup and each new generation ask for a collection; runs are spaced by the interval. */
  function collectSoon() {
    if (!automatic || disposed || collectTimer) return
    const delay = lastCollect ? Math.max(0, lastCollect + policy.intervalMs - Date.now()) : policy.startDelayMs
    collectTimer = setTimeout(() => {
      collectTimer = null
      if (collecting) return
      lastCollect = Date.now()
      collecting = collect().then(report, warn).finally(() => { collecting = null })
    }, delay)
    collectTimer.unref?.()
  }
  return {
    root, directory, collect, collectSoon,
    dispose() { disposed = true; clearTimeout(collectTimer); collectTimer = null; return collecting },
    assign(key, label, { legacyKey, versioned = false } = {}) {
      if (/^[a-f0-9]{20}$/.test(key)) lastUsed.set(key, Date.now())
      return serial(root, async () => {
        if (names.has(key)) return stamp(key)
        directory(key) // Validate the internal identity before any filesystem work.
        await ordinaryDirectory(root)
        const existing = new Set()
        for (const entry of await fs.readdir(root, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue
          existing.add(entry.name)
          if (scannedDirs.has(entry.name)) continue
          try {
            const owner = await fs.readFile(path.join(root, entry.name, '.scope-id'), 'utf8')
            scannedDirs.add(entry.name)
            if (owner) names.set(owner, entry.name)
          } catch (e) { if (e.code !== 'ENOENT') throw e }
        }
        if (names.has(key)) return stamp(key)
        if (legacyKey && names.has(legacyKey)) {
          const legacyDir = names.get(legacyKey)
          if (existing.has(legacyDir)) {
            await fs.writeFile(path.join(root, legacyDir, '.scope-id'), key)
            names.delete(legacyKey)
            names.set(key, legacyDir)
            return
          }
          names.delete(legacyKey)
          scannedDirs.delete(legacyDir)
        }
        const base = worldbookFileLabel(label)
        for (let number = 1; ; number++) {
          const name = number === 1 ? base : versioned ? `${base}（资料版本${number}）` : `${base}--${number}`
          if (existing.has(name)) continue
          try { await fs.mkdir(path.join(root, name)) }
          catch (e) { if (e.code === 'EEXIST') continue; throw e }
          await fs.writeFile(path.join(root, name, '.scope-id'), key, { flag: 'wx' })
          names.set(key, name)
          scannedDirs.add(name)
          stamped.add(key)
          if (versioned) collectSoon()
          return
        }
      })
    },
    async sync(key, files) {
      let retiredDir = null
      const target = await serial(root, async () => {
        const hasher = createHash('sha256')
        for (const [relative, content] of files) {
          hasher.update(relative).update('\0').update(content).update('\0')
        }
        const version = hasher.digest('hex')
        const target = directory(key)
        if (versions.get(key) === version) {
          try { if ((await fs.lstat(target)).isDirectory()) return target } catch (e) { if (e.code !== 'ENOENT') throw e }
        }
        await ordinaryDirectory(root)
        const stage = path.join(root, `.staging-${key}-${randomUUID()}`)
        const old = path.join(root, `.retired-${key}-${randomUUID()}`)
        await fs.mkdir(stage)
        try {
          if (names.has(key)) await fs.writeFile(path.join(stage, '.scope-id'), key)
          const createdDirs = new Set([stage])
          const items = []
          for (const [relative, content] of files) {
            const file = path.resolve(stage, relative)
            if (!file.startsWith(stage + path.sep)) throw Error('Invalid generated worldbook filename')
            const dir = path.dirname(file)
            if (!createdDirs.has(dir)) {
              await fs.mkdir(dir, { recursive: true })
              createdDirs.add(dir)
            }
            items.push([file, content])
          }
          for (let i = 0; i < items.length; i += 16) {
            await Promise.all(items.slice(i, i + 16).map(([file, content]) => fs.writeFile(file, content, { encoding: 'utf8', flag: 'wx' })))
          }
          let moved = false
          try { await fs.rename(target, old); moved = true } catch (e) { if (e.code !== 'ENOENT') throw e }
          try { await fs.rename(stage, target) }
          catch (e) { if (moved) await fs.rename(old, target); throw e }
          versions.set(key, version)
          if (moved) retiredDir = old
          if (names.has(key)) await fs.rm(path.join(root, key), { recursive: true, force: true })
          return target
        } finally { await fs.rm(stage, { recursive: true, force: true }) }
      })
      if (retiredDir) await fs.rm(retiredDir, { recursive: true, force: true }).catch(() => {})
      return target
    },
    remove(key) {
      return serial(root, async () => {
        if (!names.has(key)) {
          for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e })) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue
            try { if (await fs.readFile(path.join(root, entry.name, '.scope-id'), 'utf8') === key) { names.set(key, entry.name); break } }
            catch (e) { if (e.code !== 'ENOENT') throw e }
          }
        }
        const removedName = names.get(key)
        versions.delete(key); await fs.rm(directory(key), { recursive: true, force: true }); names.delete(key); stamped.delete(key)
        if (removedName) scannedDirs.delete(removedName) })
    },
    /** Removes every directory assign() named after label (its ·动态快照 sibling and numbered versions too); returns their names. */
    removeLabelled(label) {
      return serial(root, async () => {
        const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const bases = [label, label + '·动态快照'].map(text => escape(worldbookFileLabel(text)))
        const named = new RegExp('^(?:' + bases.join('|') + ')(?:（资料版本\\d+）|--\\d+)?$')
        const removed = []
        for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e })) {
          if (!entry.isDirectory() || !named.test(entry.name)) continue
          await fs.rm(path.join(root, entry.name), { recursive: true, force: true })
          scannedDirs.delete(entry.name)
          for (const [key, name] of names) if (name === entry.name) { names.delete(key); versions.delete(key); stamped.delete(key) }
          removed.push(entry.name)
        }
        return removed
      })
    },
    verify(file, expected) {
      // Recheck inside the queue so concurrent searches don't both replace the same file on Windows.
      return serial(file, async () => {
        const realRoot = await fs.realpath(root)
        await fs.mkdir(path.dirname(file), { recursive: true })
        const expectedParent = path.join(realRoot, path.relative(root, path.dirname(file)))
        if (await fs.realpath(path.dirname(file)) !== expectedParent) throw Error('Generated worldbook resource must not be a symlink')
        let actual
        try {
          if ((await fs.lstat(file)).isSymbolicLink()) throw Error('Generated worldbook resource must not be a symlink')
          actual = await fs.readFile(file, 'utf8')
        } catch (e) { if (e.code !== 'ENOENT') throw e }
        if (actual !== expected) {
          const temp = file + '.' + randomUUID() + '.tmp'
          try { await fs.writeFile(temp, expected); await fs.rename(temp, file) }
          finally { await fs.rm(temp, { force: true }) }
        }
      })
    }
  }
}
