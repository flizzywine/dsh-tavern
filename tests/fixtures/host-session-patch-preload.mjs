// Native Session tests need the same host surface relaxation Tavern installs
// at runtime: assistant/message replacements may cite shadowed nodes. Without it,
// real Session.append rejects Tavern rollback/edit tombstones.
// The dedicated installer test verifies unpatched rejection itself, so skip there.
// 补丁不分 DSH 版本，这里也不按版本跳过：锚点漂移时直接抛错，而不是让
// 用真实 Session 的用例以难以定位的方式失败。
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const APPLIED = Symbol.for('dsh-tavern.host-session-patch-preload.v1')
const APPLYING = Symbol.for('dsh-tavern.host-session-patch-preload.applying.v1')
const HOOKED = Symbol.for('dsh-tavern.host-session-patch-preload.hooked.v1')
const FACADE_URL = 'dsh-tavern-session-facade://patched'

function rootFromSessionFile(sessionPath) {
  const parts = sessionPath.split(sep)
  const index = parts.lastIndexOf('node_modules')
  return index > 0 ? parts.slice(0, index).join(sep) : sessionPath.split(/[/\\]node_modules[/\\]/)[0]
}

function hasDefaultExport(fileUrl) {
  try {
    const code = readFileSync(fileURLToPath(fileUrl), 'utf8')
    return /(?:^|[\r\n])\s*export\s+(?:default\b|\{[^}]*\bas\s+default\b)/.test(code)
  } catch {
    return false
  }
}

export async function applyHostSessionPatch() {
  if (globalThis[APPLIED]) return globalThis[APPLIED]
  if (globalThis[APPLYING]) return globalThis[APPLYING]
  const task = (async () => {
    const { prepareExpandedPatch } = await import('../../tavern-plugin/lib/domain/host-session-patch.js')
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
      const [{ Session }, dataMod, { checkSessionLog }] = await Promise.all([
        import(pathToFileURL(storePath).href),
        import(pathToFileURL(dataPath).href),
        import(pathToFileURL(sessionPath).href),
      ])
      const { ArraySessionData, ReadonlyArraySessionData, SessionDataService } = dataMod
      const checkLog = patch.patchedSession?.checkSessionLog ?? checkSessionLog
      const requiresService = Boolean(SessionDataService) && (
        ArraySessionData?.length >= 2
        || Object.getPrototypeOf(ArraySessionData)?.length >= 2
        || ReadonlyArraySessionData?.length >= 2
        || typeof SessionDataService?.prototype?.getState === 'function'
      )
      let getFallbackService = () => undefined
      if (requiresService) {
        let Context = null
        try {
          const cordis = await import(pathToFileURL(runtimeRequire.resolve('@deepseek-ai/cordis')).href)
          Context = cordis.Context ?? cordis.default ?? null
        } catch {
          try {
            const dataRequire = createRequire(dataPath)
            const cordis = await import(pathToFileURL(dataRequire.resolve('@deepseek-ai/cordis')).href)
            Context = cordis.Context ?? cordis.default ?? null
          } catch {}
        }
        let fallbackService = null
        getFallbackService = () => {
          if (!fallbackService && Context && SessionDataService) {
            fallbackService = new SessionDataService(new Context())
          }
          return fallbackService
        }
      }
      const makeData = (log, service) => requiresService
        ? new ArraySessionData(log, service ?? getFallbackService())
        : new ArraySessionData(log)
      const createFor = (service, id, seed, header, inheritedEventCount, projections) => Session.fromData(
        makeData(checkLog(id, header, seed, inheritedEventCount, 'snapshot'), service),
        projections ? { mode: 'create', projections } : { mode: 'create' },
      )
      const restoreFor = (service, id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
        makeData(checkLog(id, header, events, inheritedEventCount, eventState), service),
        projections ? { mode: 'restore', projections } : { mode: 'restore' },
      )
      if (Session && typeof Session.createForService !== 'function') Session.createForService = createFor
      if (Session && typeof Session.fromRestoreForService !== 'function') Session.fromRestoreForService = restoreFor
      if (Session && typeof Session.create !== 'function') {
        Session.create = (id, seed, header, inheritedEventCount, projections) =>
          createFor(undefined, id, seed, header, inheritedEventCount, projections)
      }
      if (Session && typeof Session.fromRestore !== 'function') {
        Session.fromRestore = (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) =>
          restoreFor(undefined, id, events, header, inheritedEventCount, eventState, projections)
      }
      try {
        const persistedDataPath = runtimeRequire.resolve('@deepseek-ai/dsh-session-data-persisted')
        const { PersistedSessionDataService } = await import(pathToFileURL(persistedDataPath).href)
        if (PersistedSessionDataService?.prototype) {
          patch.patchSessionData?.(PersistedSessionDataService.prototype)
        }
      } catch { /* Optional on hosts without dsh-session-data-persisted. */ }
    } catch { /* Pre-0.2.3-alpha.4 layout already exposes Session.create / Session.fromRestore. */ }
    globalThis[APPLIED] = patch
    return patch
  })()
  globalThis[APPLYING] = task
  try {
    return await task
  } finally {
    delete globalThis[APPLYING]
  }
}

const skipPatch = process.argv.some(arg => /[/\\]host-session-patch\.test\.mjs$/i.test(arg))
if (!globalThis[APPLIED] && !skipPatch) {
  if (process.env.DSH_TAVERN_LAZY_SESSION_PATCH === '1' && typeof registerHooks === 'function') {
    if (!globalThis[HOOKED]) {
      globalThis[HOOKED] = true
      let realSessionUrl = null
      const preloadUrl = import.meta.url
      const isSessionEntry = url => typeof url === 'string' && /\/(?:@deepseek-ai\/)?dsh-session(?:-store|-data(?:-persisted)?|-persistence)?\/lib\/index\.js$/.test(url)
      registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === FACADE_URL) return { url: FACADE_URL, shortCircuit: true }
          const resolved = nextResolve(specifier, context)
          if (globalThis[APPLIED] || globalThis[APPLYING] || realSessionUrl || context.parentURL === FACADE_URL || !context.conditions?.includes('import')) return resolved
          if (isSessionEntry(resolved?.url)) {
            realSessionUrl = resolved.url
            return { url: FACADE_URL, shortCircuit: true }
          }
          return resolved
        },
        load(url, context, nextLoad) {
          if (url === FACADE_URL && realSessionUrl) {
            const defaultExport = hasDefaultExport(realSessionUrl)
              ? `\nexport { default } from ${JSON.stringify(realSessionUrl)};`
              : ''
            return {
              format: 'module',
              shortCircuit: true,
              source: `export * from ${JSON.stringify(realSessionUrl)};${defaultExport}\nimport { applyHostSessionPatch } from ${JSON.stringify(preloadUrl)};\nawait applyHostSessionPatch();\n`,
            }
          }
          return nextLoad(url, context)
        },
      })
    }
  } else {
    await applyHostSessionPatch()
  }
}
