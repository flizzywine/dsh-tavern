// Generated from Tavern process lock by build.mjs; do not edit.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const OWNER = /^owner-(\d+)-(?:\d+-)?[0-9a-f-]+$/
const RENAME_COLLISION = new Set(['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES', 'ENOTDIR', 'EBUSY'])

async function removeEmpty(lock) {
  try { await rmdir(lock) }
  catch (error) {
    if (!['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
  }
}

function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return false }
  catch (error) { return error.code === 'ESRCH' }
}

/** Publish the lock with its unique owner already present. Only empty directories can be replaced. */
export async function acquireProcessDirectoryLock(lock, busy) {
  const marker = `owner-${process.pid}-${randomUUID()}`
  const staging = `${lock}.staging-${randomUUID()}`
  await mkdir(staging)
  let published = false
  try {
    await writeFile(join(staging, marker), '', { flag: 'wx' })
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(staging, lock)
        published = true
        return async () => {
          try { await unlink(join(lock, marker)) }
          catch (error) { if (error.code !== 'ENOENT') throw error; return }
          await removeEmpty(lock)
        }
      } catch (error) {
        if (!RENAME_COLLISION.has(error.code)) throw error
        const info = await lstat(lock).catch(error => { if (error.code !== 'ENOENT') throw error })
        if (info && !info.isDirectory()) throw busy({ legacy: info.isFile() })
        if (attempt === 2) throw busy()
        if (!info) continue
        const names = await readdir(lock).catch(error => { if (error.code !== 'ENOENT') throw error; return [] })
        if (names.length) {
          const owner = names.length === 1 && OWNER.exec(names[0])
          const pid = owner && Number(owner[1])
          if (!pid || !exited(pid)) throw busy({ pid })
          // Only unlink the dead owner's marker. A late contender cannot
          // remove a new owner's non-empty directory.
          try { await unlink(join(lock, names[0])) }
          catch (error) { if (error.code !== 'ENOENT') throw error }
        }
        await removeEmpty(lock)
      }
    }
  } finally {
    if (!published) {
      try { await unlink(join(staging, marker)) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      await removeEmpty(staging)
    }
  }
}
