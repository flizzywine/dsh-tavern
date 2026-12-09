// Native Session tests need the same host surface relaxation Tavern installs
// at runtime: assistant/message replacements may cite shadowed nodes. Without it,
// real Session.append rejects Tavern rollback/edit tombstones.
// The dedicated installer test verifies unpatched rejection itself, so skip there.
// 补丁不分 DSH 版本，这里也不按版本跳过：锚点漂移时直接抛错，而不是让
// 用真实 Session 的用例以难以定位的方式失败。
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { prepareExpandedPatch } from '../../tavern-plugin/lib/domain/host-session-patch.js'

const APPLIED = Symbol.for('dsh-tavern.host-session-patch-preload.v1')

function rootFromSessionFile(sessionPath) {
  const parts = sessionPath.split(sep)
  const index = parts.lastIndexOf('node_modules')
  return index > 0 ? parts.slice(0, index).join(sep) : sessionPath.split(/[/\\]node_modules[/\\]/)[0]
}

if (!globalThis[APPLIED] && !process.argv.some(arg => /[/\\]host-session-patch\.test\.mjs$/i.test(arg))) {
  let runtimeRoot
  if (process.env.DSH_BOOT_MODULE) {
    try {
      const bootRequire = createRequire(process.env.DSH_BOOT_MODULE)
      runtimeRoot = rootFromSessionFile(bootRequire.resolve('@deepseek-ai/dsh-session'))
    } catch {
      const anchor = new URL('../../dsh-session/package.json', pathToFileURL(process.env.DSH_BOOT_MODULE))
      runtimeRoot = fileURLToPath(new URL('../../../', anchor))
    }
  } else {
    const pluginRequire = createRequire(new URL('../../tavern-plugin/package.json', import.meta.url))
    const hostRequire = createRequire(pluginRequire.resolve('@deepseek-ai/dsh-tools'))
    runtimeRoot = rootFromSessionFile(hostRequire.resolve('@deepseek-ai/dsh-session'))
  }
  const patch = await prepareExpandedPatch(runtimeRoot)
  patch.selfTest()
  // On 0.2.3-alpha.4+ split layout, shim Session.create / Session.fromRestore
  // for existing native tests that call the pre-split static helpers.
  const runtimeRequire = createRequire(join(runtimeRoot, 'package.json'))
  try {
    const storePath = runtimeRequire.resolve('@deepseek-ai/dsh-session-store')
    const dataPath = runtimeRequire.resolve('@deepseek-ai/dsh-session-data')
    const sessionPath = runtimeRequire.resolve('@deepseek-ai/dsh-session')
    const [{ Session }, { ArraySessionData }, { checkSessionLog }] = await Promise.all([
      import(pathToFileURL(storePath).href),
      import(pathToFileURL(dataPath).href),
      import(pathToFileURL(sessionPath).href),
    ])
    const checkLog = patch.patchedSession?.checkSessionLog ?? checkSessionLog
    if (Session && typeof Session.create !== 'function') {
      Session.create = (id, seed, header, inheritedEventCount, projections) => Session.fromData(
        new ArraySessionData(checkLog(id, header, seed, inheritedEventCount, 'snapshot')),
        projections ? { mode: 'create', projections } : { mode: 'create' },
      )
    }
    if (Session && typeof Session.fromRestore !== 'function') {
      Session.fromRestore = (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
        new ArraySessionData(checkLog(id, header, events, inheritedEventCount, eventState)),
        projections ? { mode: 'restore', projections } : { mode: 'restore' },
      )
    }
    try {
      const persistedDataPath = runtimeRequire.resolve('@deepseek-ai/dsh-session-data-persisted')
      const { PersistedSessionDataService } = await import(pathToFileURL(persistedDataPath).href)
      if (PersistedSessionDataService?.prototype) {
        patch.patchSessionData?.(PersistedSessionDataService.prototype)
      }
    } catch { /* Optional on hosts without dsh-session-data-persisted. */ }
  } catch { /* Pre-0.2.3-alpha.4 layout already exposes Session.create / Session.fromRestore. */ }
  globalThis[APPLIED] = true
}
