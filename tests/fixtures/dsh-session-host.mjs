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
if (!Session) {
  const storeModule = await import(resolveHostModule('@deepseek-ai/dsh-session-store').href)
  const dataModule = await import(resolveHostModule('@deepseek-ai/dsh-session-data').href)
  Session = storeModule.Session
  ArraySessionData = dataModule.ArraySessionData
  if (typeof Session.create !== 'function') {
    Session.create = (id, seed, header, inheritedEventCount, projections) => Session.fromData(
      new ArraySessionData(checkSessionLog(id, header, seed, inheritedEventCount, 'snapshot')),
      projections ? { mode: 'create', projections } : { mode: 'create' },
    )
  }
  if (typeof Session.fromRestore !== 'function') {
    Session.fromRestore = (id, events, header, inheritedEventCount = 0, eventState = 'snapshot', projections) => Session.fromData(
      new ArraySessionData(checkSessionLog(id, header, events, inheritedEventCount, eventState)),
      projections ? { mode: 'restore', projections } : { mode: 'restore' },
    )
  }
}
export { Session, ArraySessionData }
