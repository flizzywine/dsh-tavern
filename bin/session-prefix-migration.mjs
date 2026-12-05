import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { createDurableFilePromotion } from '../tavern-plugin/lib/durable-file-promotion.js'

// Node's decoder stops at the first frame. DSH stores the header in its own
// frame, followed by multiple append frames: every frame must survive repair.
export function decodeZstdFrames(bytes) {
  const decoded = []
  let offset = 0
  while (offset < bytes.length) {
    const result = zstdDecompressSync(bytes.subarray(offset), { info: true })
    const consumed = result.engine.bytesWritten
    if (!Number.isSafeInteger(consumed) || consumed <= 0) throw new Error('无法读取完整 Zstandard 历史')
    decoded.push(result.buffer)
    offset += consumed
  }
  return Buffer.concat(decoded)
}

/** Offline-only upgrade: call after checking the Tavern service is stopped. */
export async function migrateSessionPrefixEvents({ sessionsRoot, backupRoot }) {
  const changed = []
  const files = createDurableFilePromotion()
  const scanFile = path.join(backupRoot, 'session-scan-v1.json')
  const root = path.resolve(sessionsRoot)
  let previous = new Map()
  let previousDirStamps = null
  try {
    const scan = JSON.parse(await readFile(scanFile, 'utf8'))
    if (scan.root === root) {
      previous = new Map(scan.files)
      if (scan.dirStamps && typeof scan.dirStamps === 'object') previousDirStamps = scan.dirStamps
    }
  } catch {} // The scan can always be rebuilt from the history.
  async function computeDirStamps() {
    let rootInfo
    try { rootInfo = await stat(root) } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    const stamps = { '.': rootInfo.mtimeMs }
    const entries = await readdir(root, { withFileTypes: true })
    await Promise.all(entries.map(async entry => {
      if (!entry.isDirectory()) return
      try { stamps[entry.name] = (await stat(path.join(root, entry.name))).mtimeMs } catch {}
    }))
    return stamps
  }
  const currentDirStamps = await computeDirStamps()
  if (currentDirStamps && previousDirStamps) {
    const prevKeys = Object.keys(previousDirStamps)
    const currKeys = Object.keys(currentDirStamps)
    if (prevKeys.length === currKeys.length && currKeys.every(k => previousDirStamps[k] === currentDirStamps[k])) {
      let unchanged = true
      await Promise.all([...previous.entries()].map(async ([relative, prevSig]) => {
        if (!unchanged) return
        try {
          const info = await stat(path.join(root, relative), { bigint: true })
          const sig = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
          if (sig !== prevSig) unchanged = false
        } catch {
          unchanged = false
        }
      }))
      if (unchanged) return []
    }
  }
  const scanned = new Map()
  async function visit(directory) {
    let entries
    try { entries = await readdir(directory, { withFileTypes: true }) } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) { await visit(file); continue }
      if (!entry.isFile() || !['session.jsonl', 'session.jsonl.zstd'].includes(entry.name)) continue
      const relative = path.relative(root, file)
      const info = await stat(file, { bigint: true })
      const signature = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
      scanned.set(relative, signature)
      if (previous.get(relative) === signature) continue
      const original = await readFile(file)
      const compressed = entry.name.endsWith('.zstd')
      const text = (compressed ? decodeZstdFrames(original) : original).toString('utf8')
      if (!text.includes('dsh-tavern/stable-prefix') && !text.includes('tavern-session-prefix:')) continue
      if (!text.endsWith('\n')) throw new Error('历史末尾不完整，未改写：' + file)
      const lines = text.slice(0, -1).split('\n')
      const header = JSON.parse(lines[0])
      if (header.type !== 'session' || typeof header.id !== 'string') throw new Error('历史头无效，未改写：' + file)
      const prefixId = 'tavern-session-prefix:' + header.id
      let count = 0
      let visiblePrefixSeen = false
      for (let index = 1; index < lines.length; index++) {
        const event = JSON.parse(lines[index])
        if (event.type === 'dsh-tavern/stable-prefix' && event.ignorable !== true) {
          if (event.data?.version !== 1 || event.data.id !== prefixId || typeof event.data.text !== 'string' || !event.data.text.trim() || event.surfaceOp !== undefined) throw new Error('固定背景事件格式无效，未改写：' + file)
          // Unknown to DSH, but retained verbatim for Tavern to recover its prefix.
          lines[index] = JSON.stringify({ ...event, ignorable: true })
          count++
          continue
        }
        if (event.type !== 'user/message' || event.data?.id !== prefixId) continue
        if (event.surfaceOp !== 'append' || event.data.role !== 'user' || event.data.source?.kind !== 'plugin' || event.data.source.plugin !== 'dsh-tavern' || event.data.source.form !== 'snapshot' || !Array.isArray(event.data.content)) throw new Error('固定背景消息格式无效，未改写：' + file)
        if (!visiblePrefixSeen) {
          visiblePrefixSeen = true
          continue
        }
        // Older runtimes appended this deterministic message ID twice. DSH's
        // event sequence remains intact, while its chat surface sees one ID.
        lines[index] = JSON.stringify({
          type: 'dsh-tavern/duplicate-stable-prefix',
          seq: event.seq,
          time: event.time,
          ignorable: true,
          data: { version: 1, id: prefixId, originalType: event.type },
        })
        count++
      }
      if (!count) continue
      const head = lines[0] + '\n', body = lines.slice(1).join('\n') + '\n'
      const output = compressed ? Buffer.concat([zstdCompressSync(head), zstdCompressSync(body)]) : Buffer.from(head + body)
      if (compressed && decodeZstdFrames(output).toString('utf8') !== head + body) throw new Error('历史压缩校验失败：' + file)
      const hash = createHash('sha256').update(original).digest('hex')
      const backup = path.join(backupRoot, relative + '.' + hash + '.bak')
      await mkdir(path.dirname(backup), { recursive: true })
      try { await copyFile(file, backup, constants.COPYFILE_EXCL) } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      if (!(await readFile(backup)).equals(original) || !(await readFile(file)).equals(original)) throw new Error('历史在修复期间发生变化，拒绝覆盖：' + file)
      await files.write(file, output)
      // Verify the replacement from disk on the next run before caching it.
      scanned.delete(relative)
      changed.push({ file, backup, events: count })
    }
  }
  await visit(root)
  const dirStampsChanged = JSON.stringify(currentDirStamps) !== JSON.stringify(previousDirStamps)
  if (dirStampsChanged || scanned.size !== previous.size || [...scanned].some(([file, signature]) => previous.get(file) !== signature)) {
    await files.write(scanFile, JSON.stringify({ root, dirStamps: currentDirStamps, files: [...scanned] }) + '\n').catch(() => {})
  }
  return changed
}
