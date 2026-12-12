import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// Apply the Tavern Session surface patch before importing Session so native
// rollback/edit tests can write assistant replacements with sourceEventSeqs.
await import('./host-session-patch-preload.mjs')

// Follow the plugin's actual host link, not a coincidentally hoisted transitive
// dependency in its node_modules. An explicit boot target selects another host.
// The plugin link is resolved only without one: a checkout that was never installed has no link.
function resolveHostRequire() {
  if (process.env.DSH_BOOT_MODULE) return createRequire(process.env.DSH_BOOT_MODULE)
  const pluginRequire = createRequire(new URL('../../tavern-plugin/package.json', import.meta.url))
  return createRequire(pluginRequire.resolve('@deepseek-ai/dsh-tools'))
}

const hostRequire = resolveHostRequire()

function resolveHostModule(pkgName) {
  try {
    return pathToFileURL(hostRequire.resolve(pkgName))
  } catch (error) {
    if (process.env.DSH_BOOT_MODULE) {
      const short = pkgName.replace(/^@deepseek-ai\//, '')
      return new URL(`../../${short}/lib/index.js`, pathToFileURL(process.env.DSH_BOOT_MODULE))
    }
    throw error
  }
}

const sessionModule = await import(resolveHostModule('@deepseek-ai/dsh-session').href)
export const { adoptSessionEvent, KNOWN_SESSION_EVENT_TYPES, checkSessionLog } = sessionModule

let Session = sessionModule.Session
let ArraySessionData = null
let createDetachedSessionData = null
if (Session) {
  if (typeof Session.createForService !== 'function') {
    Session.createForService = (_service, id, seed, header, inheritedEventCount, projections) =>
      Session.create(id, seed, header, inheritedEventCount, projections)
  }
  if (typeof Session.fromRestoreForService !== 'function') {
    Session.fromRestoreForService = (_service, id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) =>
      Session.fromRestore(id, events, header, inheritedEventCount, eventState, projections)
  }
} else {
  const storeModule = await import(resolveHostModule('@deepseek-ai/dsh-session-store').href)
  const dataUrl = resolveHostModule('@deepseek-ai/dsh-session-data')
  const dataModule = await import(dataUrl.href)
  Session = storeModule.Session
  ArraySessionData = dataModule.ArraySessionData
  const { ReadonlyArraySessionData, SessionDataService } = dataModule
  const requiresService = Boolean(SessionDataService) && (
    ArraySessionData.length >= 2
    || Object.getPrototypeOf(ArraySessionData)?.length >= 2
    || ReadonlyArraySessionData?.length >= 2
    || typeof SessionDataService?.prototype?.getState === 'function'
  )
  let getFallbackService = () => undefined
  if (requiresService) {
    let Context = null
    try {
      const cordis = await import(resolveHostModule('@deepseek-ai/cordis').href)
      Context = cordis.Context ?? cordis.default ?? null
    } catch {
      try {
        const dataRequire = createRequire(dataUrl)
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
  createDetachedSessionData = (log, service) => requiresService
    ? new ArraySessionData(log, service ?? getFallbackService())
    : new ArraySessionData(log)
  const createFor = (service, id, seed, header, inheritedEventCount, projections) => Session.fromData(
    createDetachedSessionData(checkSessionLog(id, header, seed, inheritedEventCount, 'snapshot'), service),
    projections ? { mode: 'create', projections } : { mode: 'create' },
  )
  const restoreFor = (service, id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
    createDetachedSessionData(checkSessionLog(id, header, events, inheritedEventCount, eventState), service),
    projections ? { mode: 'restore', projections } : { mode: 'restore' },
  )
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
}
export { Session, ArraySessionData, createDetachedSessionData }
