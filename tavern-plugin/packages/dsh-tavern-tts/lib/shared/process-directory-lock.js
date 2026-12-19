// Generated from Tavern process lock by build.mjs; do not edit.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const OWNER = /^owner-(\d+)-(?:\d+-)?[0-9a-f-]+$/

async function removeEmpty(lock) {
  try { await rmdir(lock) }
  catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
  }
}

function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return false }
  catch (error) { return error.code === 'ESRCH' }
}

// The directory reserves the name without replacing even a legacy file lock.
// A contender recovering an empty directory may race its creator. A process
// enters only after observing its own marker as the sole owner; an active
// owner's marker prevents the directory from being removed.
export async function acquireProcessDirectoryLock(lock, busy) {
  const marker = `owner-${process.pid}-${randomUUID()}`
  const markerPath = join(lock, marker)
  const release = async () => {
    try { await unlink(markerPath) }
    catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; return }
    await removeEmpty(lock)
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await mkdir(lock)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const info = await lstat(lock).catch(error => { if (error.code !== 'ENOENT') throw error })
      if (!info) continue
      if (!info.isDirectory()) throw busy({ legacy: info.isFile() })
      const names = await readdir(lock).catch(error => {
        if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error
        return []
      })
      for (const name of names) {
        const owner = OWNER.exec(name)
        const pid = owner && Number(owner[1])
        if (!pid || !exited(pid)) throw busy({ pid })
      }
      for (const name of names) {
        // A late contender may only unlink the marker it read.
        try { await unlink(join(lock, name)) }
        catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error }
      }
      await removeEmpty(lock)
      continue
    }
    try { await writeFile(markerPath, '', { flag: 'wx' }) }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error
      continue
    }
    let claimed = false
    try {
      const names = await readdir(lock)
      claimed = names.length === 1 && names[0] === marker
      if (claimed) return release
    } finally { if (!claimed) await release() }
  }
  throw busy()
}
