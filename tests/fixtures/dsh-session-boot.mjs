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
    const entries = []
    if (includeData) {
      const persistedDataUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-data-persisted')
      if (persistedDataUrl) entries.push({ id: 'dsh-session-data-persisted', url: persistedDataUrl })
    }
    entries.push({ id: 'dsh-session-store', url: storeUrl })
    return entries
  }
  return [{ id: 'dsh-session', url: new URL('../../dsh-session/lib/index.js', url).href }]
}

function needsSessionDataService(dataMod) {
  const ArraySessionData = dataMod?.ArraySessionData
  if (!ArraySessionData) return false
  return Boolean(dataMod?.SessionDataService) && (
    ArraySessionData.length >= 2
    || Object.getPrototypeOf(ArraySessionData)?.length >= 2
    || dataMod.ReadonlyArraySessionData?.length >= 2
    || typeof dataMod.SessionDataService?.prototype?.getState === 'function'
  )
}

async function resolveCordisContext(bootUrl, dataUrl) {
  const cordisUrl = (await resolvePkgUrl(bootUrl, '@deepseek-ai/cordis'))
    || (dataUrl ? (() => {
      try { return pathToFileURL(createRequire(dataUrl).resolve('@deepseek-ai/cordis')).href }
      catch { return null }
    })() : null)
  if (!cordisUrl) return null
  const cordis = await import(cordisUrl)
  return cordis.Context ?? cordis.default ?? null
}

function createFallbackServiceFactory(Context, SessionDataService) {
  let cached = null
  return () => {
    if (!cached && Context && SessionDataService) {
      cached = new SessionDataService(new Context())
    }
    return cached
  }
}

/**
 * Create an ArraySessionData instance bound to `sessionData` (or a lazy
 * fallback SessionDataService on 0.3.0+) without top-level side effects.
 */
export async function createBootSessionData(bootUrl, log, sessionData) {
  const url = bootUrl instanceof URL ? bootUrl : new URL(String(bootUrl))
  const dataUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-data')
  const dataMod = await import(dataUrl)
  const { ArraySessionData, SessionDataService } = dataMod
  if (!needsSessionDataService(dataMod)) return new ArraySessionData(log)
  let service = sessionData
  if (!service) {
    const Context = await resolveCordisContext(url, dataUrl)
    service = createFallbackServiceFactory(Context, SessionDataService)()
  }
  return new ArraySessionData(log, service)
}

/**
 * Return a Session view whose `create` and `fromRestore` bind created
 * ArraySessionData instances to a live `sessionData` service without mutating
 * the shared Session class across tests.
 */
export function bindSessionData(Session, sessionData) {
  if (!Session || !sessionData || typeof Session.createForService !== 'function') return Session
  return new Proxy(Session, {
    get(target, prop, receiver) {
      if (prop === 'create') {
        return (id, seed, header, inheritedEventCount, projections) =>
          target.createForService(sessionData, id, seed, header, inheritedEventCount, projections)
      }
      if (prop === 'fromRestore') {
        return (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) =>
          target.fromRestoreForService(sessionData, id, events, header, inheritedEventCount, eventState, projections)
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}

/**
 * Load the host Session class from either `dsh-session` (<=0.2.3-alpha.3)
 * or `dsh-session-store` + `dsh-session-data` (0.2.3-alpha.4+), attaching
 * `Session.create`, `Session.fromRestore`, `Session.createForService`, and
 * `Session.fromRestoreForService` shims when absent.
 */
export async function loadBootSessionClass(bootUrl, { sessionData } = {}) {
  const url = bootUrl instanceof URL ? bootUrl : new URL(String(bootUrl))
  const sessionUrl = (await resolvePkgUrl(url, '@deepseek-ai/dsh-session')) || new URL('../../dsh-session/lib/index.js', url).href
  const sessionMod = await import(sessionUrl)
  if (sessionMod.Session) {
    if (typeof sessionMod.Session.createForService !== 'function') {
      sessionMod.Session.createForService = (_service, id, seed, header, inheritedEventCount, projections) =>
        sessionMod.Session.create(id, seed, header, inheritedEventCount, projections)
    }
    if (typeof sessionMod.Session.fromRestoreForService !== 'function') {
      sessionMod.Session.fromRestoreForService = (_service, id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) =>
        sessionMod.Session.fromRestore(id, events, header, inheritedEventCount, eventState, projections)
    }
    return sessionMod.Session
  }
  const storeUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-store')
  const dataUrl = await resolvePkgUrl(url, '@deepseek-ai/dsh-session-data')
  const [{ Session }, dataMod] = await Promise.all([
    import(storeUrl),
    import(dataUrl),
  ])
  const { ArraySessionData, SessionDataService } = dataMod
  const requiresService = needsSessionDataService(dataMod)
  let getFallbackService = () => undefined
  if (requiresService && !sessionData) {
    const Context = await resolveCordisContext(url, dataUrl)
    getFallbackService = createFallbackServiceFactory(Context, SessionDataService)
  }
  const makeData = (log, service) => requiresService
    ? new ArraySessionData(log, service ?? sessionData ?? getFallbackService())
    : new ArraySessionData(log)
  const createFor = (service, id, seed, header, inheritedEventCount, projections) => Session.fromData(
    makeData(sessionMod.checkSessionLog(id, header, seed, inheritedEventCount, 'snapshot'), service),
    projections ? { mode: 'create', projections } : { mode: 'create' },
  )
  const restoreFor = (service, id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
    makeData(sessionMod.checkSessionLog(id, header, events, inheritedEventCount, eventState), service),
    projections ? { mode: 'restore', projections } : { mode: 'restore' },
  )
  if (Session) {
    Session.createForService = createFor
    Session.fromRestoreForService = restoreFor
    if (typeof Session.create !== 'function') {
      Session.create = (id, seed, header, inheritedEventCount, projections) =>
        createFor(undefined, id, seed, header, inheritedEventCount, projections)
    }
    if (typeof Session.fromRestore !== 'function') {
      Session.fromRestore = (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) =>
        restoreFor(undefined, id, events, header, inheritedEventCount, eventState, projections)
    }
    if (sessionData) return bindSessionData(Session, sessionData)
  }
  return Session
}
