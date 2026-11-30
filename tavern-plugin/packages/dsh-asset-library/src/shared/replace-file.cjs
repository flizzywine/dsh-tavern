// Replace an existing file by renaming a temporary file over it. Windows refuses the replacing rename while another
// process (a synced drive, antivirus, a reader such as the stage) has the target open: EPERM / EACCES / EBUSY.
// The block is transient, so wait and retry; the error that survives the last retry carries
// `dshTavernRenameRetriesExhausted`. This is the single retry policy for replacing renames.
const TRANSIENT_RENAME_ERRORS = new Set(['EACCES', 'EBUSY', 'EPERM'])
const RENAME_RETRY_DELAYS_MS = [25, 75, 150]
const WINDOWS_RENAME_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1600, 2000]
const renameRetryDelays = platform => platform === 'win32' ? WINDOWS_RENAME_RETRY_DELAYS_MS : RENAME_RETRY_DELAYS_MS
async function replaceFile(temporary, target, { rename, sleep = delay => new Promise(resolve => setTimeout(resolve, delay)), platform = process.platform } = {}) {
  const delays = renameRetryDelays(platform)
  for (let attempt = 0; ; attempt += 1) {
    try { await rename(temporary, target); return } catch (error) {
      const delay = delays[attempt]
      if (!TRANSIENT_RENAME_ERRORS.has(error?.code)) throw error
      if (delay === undefined) { error.dshTavernRenameRetriesExhausted = true; throw error }
      await sleep(delay)
    }
  }
}
module.exports = { replaceFile, renameRetryDelays, TRANSIENT_RENAME_ERRORS }