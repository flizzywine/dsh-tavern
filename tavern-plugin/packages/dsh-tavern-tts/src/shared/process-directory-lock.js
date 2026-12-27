// Generated from Tavern process lock by build.mjs; do not edit.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const OWNER = /^owner-(\d+)-(?:\d+-)?[0-9a-f-]+$/
const RETRY_DELAYS_MS = [0, 10, 30, 90, 200]
const MISSING_LOCK = new Set(['ENOENT', 'ENOTDIR'])
const sharingViolation = error => error.code === 'EBUSY' || error.code === 'EPERM'

async function retryBusy(operation, isBusy = error => error.code === 'EBUSY') {
  for (let attempt = 0; ; attempt++) {
    try { return await operation() }
    catch (error) {
      const delay = RETRY_DELAYS_MS[attempt + 1]
      if (!isBusy(error) || delay === undefined) throw error
      await sleep(delay)
    }
  }
}

async function removeEmpty(lock) {
  try { await rmdir(lock) }
  catch (error) {
    if (MISSING_LOCK.has(error.code) || ['EEXIST', 'ENOTEMPTY'].includes(error.code)) return
    if (error.code !== 'EPERM') throw error
    // On Windows a peer removing or repopulating the directory can surface as
    // EPERM. Recheck the path and keep real permission failures visible.
    let names
    try { names = await readdir(lock) }
    catch (readError) {
      if (MISSING_LOCK.has(readError.code)) return
      throw error
    }
    if (names.length === 0) throw error
  }
}

function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return false }
  catch (error) { return error.code === 'ESRCH' }
}

async function recoverLock(lock, busy) {
  const info = await lstat(lock).catch(error => { if (!MISSING_LOCK.has(error.code)) throw error })
  if (!info) return
  if (!info.isDirectory()) throw busy({ legacy: info.isFile() })
  const names = await readdir(lock).catch(error => {
    if (!MISSING_LOCK.has(error.code)) throw error
    return []
  })
  for (const name of names) {
    const owner = OWNER.exec(name)
    const pid = owner && Number(owner[1])
    if (!pid || !exited(pid)) throw busy({ pid })
  }
  for (const name of names) {
    // A late contender may only unlink the marker it read.
    // Windows can return a sharing EPERM while another contender is deleting
    // this exact marker. Retries never select a new marker or ignore a denial.
    try { await retryBusy(() => unlink(join(lock, name)), sharingViolation) }
    catch (error) { if (!MISSING_LOCK.has(error.code)) throw error }
  }
  await retryBusy(() => removeEmpty(lock), sharingViolation)
}

// The directory reserves the name without replacing even a legacy file lock.
// A contender recovering an empty directory may race its creator. A process
// enters only after observing its own marker as the sole owner; an active
// owner's marker prevents the directory from being removed.
async function acquireProcessDirectoryLock(lock, busy) {
  const marker = `owner-${process.pid}-${randomUUID()}`
  const markerPath = join(lock, marker)
  const release = async () => {
    try { await retryBusy(() => unlink(markerPath)) }
    catch (error) { if (!MISSING_LOCK.has(error.code)) throw error; return }
    try { await retryBusy(() => removeEmpty(lock)) }
    catch (error) {
      // Once the owner is gone, an occupied directory can be recovered by
      // the next caller. A sharing violation here must not fail a finished write.
      if (error.code !== 'EBUSY') throw error
    }
  }
  let markerOpenError
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await sleep(delay)
    let created = false, claimed = false
    try {
      try { await mkdir(lock) }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        await recoverLock(lock, busy)
        continue
      }
      created = true
      try { await writeFile(markerPath, '', { flag: 'wx' }) }
      catch (error) {
        // APFS can return EINVAL when another claimant removes the empty
        // parent during the exclusive open. Preserve it if retry cannot recover.
        if (error.code !== 'EINVAL' || error.syscall !== 'open' || error.path !== markerPath) throw error
        markerOpenError = error
        continue
      }
      const names = await readdir(lock)
      claimed = names.length === 1 && names[0] === marker
      if (claimed) return release
    } catch (error) {
      // Sharing violations can affect mkdir, lookup or removal while another
      // contender is changing the directory. Recheck from the start.
      if (error.code !== 'EBUSY' && !(created && MISSING_LOCK.has(error.code))) throw error
    } finally { if (created && !claimed) await release() }
  }
  throw markerOpenError ?? busy()
}

export async function withProcessDirectoryLock(lock, busy, operation) {
  const release = await acquireProcessDirectoryLock(lock, busy)
  let value
  try { value = await operation() }
  catch (error) {
    try { await release() }
    catch (releaseError) {
      throw new AggregateError([error, releaseError], 'Operation and process lock release both failed', { cause: error })
    }
    throw error
  }
  await release()
  return value
}
