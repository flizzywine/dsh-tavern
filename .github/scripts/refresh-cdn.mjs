import { readFile, appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const ENTRYPOINT_SCRIPTS = ['install.ps1', 'install.sh', 'android/setup.sh']

export function selectPurgeFiles(manifest, previousManifest) {
  if (!previousManifest || !Array.isArray(previousManifest.files) || !Array.isArray(manifest?.files)) {
    return [...ENTRYPOINT_SCRIPTS, 'dsh-tavern-runtime.json']
  }
  const prevMap = new Map(previousManifest.files.map(file => [String(file?.path || ''), String(file?.sha256 || '').toLowerCase()]))
  const currMap = new Map(manifest.files.map(file => [String(file?.path || ''), String(file?.sha256 || '').toLowerCase()]))
  const changed = ENTRYPOINT_SCRIPTS.filter(file => {
    const curr = currMap.get(file)
    const prev = prevMap.get(file)
    return !curr || !prev || curr !== prev
  })
  return [...changed, 'dsh-tavern-runtime.json']
}

export async function refreshCdn({ repo, branch, manifest, previousManifest = null, request = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), log = console.log }) {
  const dist = `runtime-archive-${branch}`
  let reset = 0
  const get = async url => {
    const response = await request(url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response
  }
  const purgeFiles = selectPurgeFiles(manifest, previousManifest)
  for (const file of purgeFiles) {
    try {
      const result = await (await get(`https://purge.jsdelivr.net/gh/${repo}@${dist}/${file}`)).json()
      for (const value of Object.values(result.paths || {})) {
        if (!value.throttled) continue
        const seconds = Math.max(0, Number(value.throttlingReset) || 0)
        reset = Math.max(reset, seconds)
        log(`::warning::jsDelivr purge throttled for ${file}; retry after ${seconds} seconds (about ${Math.ceil(seconds / 60)} minutes)`)
      }
    } catch (error) {
      log(`::warning::jsDelivr purge failed for ${file}: ${error.message}`)
    }
  }
  let served = ''
  const throttledBeyondRetryWindow = reset > 60
  for (let attempt = 0; attempt < (throttledBeyondRetryWindow ? 1 : 4); attempt++) {
    if (!throttledBeyondRetryWindow) await sleep(15_000)
    try {
      served = (await (await get(`https://cdn.jsdelivr.net/gh/${repo}@${dist}/dsh-tavern-runtime.json`)).json()).revision
    } catch (error) {
      log(`::warning::CDN manifest check failed: ${error.message}`)
    }
    if (served === manifest.revision) break
  }
  log(`CDN manifest revision=${served || '<none>'} expected=${manifest.revision}`)
  if (served !== manifest.revision) {
    const error = new Error(`jsDelivr still serves a stale manifest on ${dist}. Runtime published, CDN synchronization unverified.${reset ? ` Purge throttled; retry after ${reset} seconds (about ${Math.ceil(reset / 60)} minutes) from the purge response.` : ''}`)
    error.code = 'CDN_SYNC_UNVERIFIED'
    throw error
  }
  if (manifest.archive?.commit) {
    try {
      const response = await get(`https://cdn.jsdelivr.net/gh/${repo}@${manifest.archive.commit}/runtime.zip`)
      await response.arrayBuffer()
    } catch (error) {
      log(`::warning::jsDelivr could not fetch the runtime archive yet: ${error.message}`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const prevIdx = process.argv.indexOf('--previous-manifest')
    let previousManifest = null
    if (prevIdx !== -1 && process.argv[prevIdx + 1]) {
      try {
        previousManifest = JSON.parse(await readFile(process.argv[prevIdx + 1], 'utf8'))
      } catch {
        previousManifest = null
      }
    }
    await refreshCdn({ repo: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME, manifest: JSON.parse(await readFile('dsh-tavern-runtime.json', 'utf8')), previousManifest })
  } catch (error) {
    const advisory = process.argv.includes('--best-effort') && error.code === 'CDN_SYNC_UNVERIFIED'
    console.error(`::${advisory ? 'warning' : 'error'}::${error.message}`)
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### CDN synchronization ${advisory ? 'pending' : 'failed'}\n\n${error.message}\n`)
    if (!advisory) process.exitCode = 1
  }
}
