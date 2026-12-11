import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

async function resolvePkgUrl(bootUrl, pkgName) {
  const shortName = pkgName.replace(/^@deepseek-ai\//, '')
  try {
    const req = createRequire(bootUrl)
    return pathToFileURL(req.resolve(pkgName)).href
  } catch {
    const fallback = new URL('../../' + shortName + '/lib/index.js', bootUrl)
    return await import(fallback.href).then(() => fallback.href, () => null)
  }
}

/**
 * Resolve Cordis plugin entries for session storage across both pre-split
 * (`@deepseek-ai/dsh-session`) and 0.2.3-alpha.4+ split (`dsh-session-store`
 * + `dsh-session-data-persisted`) DSH runtimes.
 */
export async function resolveSessionPluginEntries(bootUrl, { includeData = true } = {}) {
  const url = bootUrl instanceof URL ? bootUrl : new URL(String(bootUrl))
  const storeUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-store')
  if (storeUrl) {
    const entries = [{ id: 'dsh-session-store', url: storeUrl }]
    if (includeData) {
      const persistedDataUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-data-persisted')
      if (persistedDataUrl) entries.push({ id: 'dsh-session-data-persisted', url: persistedDataUrl })
    }
    return entries
  }
  return [{ id: 'dsh-session', url: new URL('../../dsh-session/lib/index.js', url).href }]
}

/**
 * Load the host Session class from either `dsh-session` (<=0.2.3-alpha.3)
 * or `dsh-session-store` + `dsh-session-data` (0.2.3-alpha.4+), attaching
 * `Session.create` and `Session.fromRestore` shims when absent.
 */
export async function loadBootSessionClass(bootUrl) {
  const url = bootUrl instanceof URL ? bootUrl : new URL(String(bootUrl))
  const sessionUrl = (await resolvePkgUrl(url, '@deepseek-ai/dsh-session')) || new URL('../../dsh-session/lib/index.js', url).href
  const sessionMod = await import(sessionUrl)
  if (sessionMod.Session) return sessionMod.Session
  const storeUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-store')
  const dataUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-data')
  const [{ Session }, { ArraySessionData }] = await Promise.all([
    import(storeUrl),
    import(dataUrl),
  ])
  if (Session && typeof Session.create !== 'function') {
    Session.create = (id, seed, header, inheritedEventCount, projections) => Session.fromData(
      new ArraySessionData(sessionMod.checkSessionLog(id, header, seed, inheritedEventCount, 'snapshot')),
      projections ? { mode: 'create', projections } : { mode: 'create' },
    )
  }
  if (Session && typeof Session.fromRestore !== 'function') {
    Session.fromRestore = (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
      new ArraySessionData(sessionMod.checkSessionLog(id, header, events, inheritedEventCount, eventState)),
      projections ? { mode: 'restore', projections } : { mode: 'restore' },
    )
  }
  return Session
}
