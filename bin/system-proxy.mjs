import http from 'node:http'
import { createRequire } from 'node:module'
import { fetchProxyEnvironment, proxyEnvironment } from '../tavern-plugin/packages/dsh-tavern/lib/proxy-environment.mjs'

export { describeProxy, proxyEnvironment } from '../tavern-plugin/packages/dsh-tavern/lib/proxy-environment.mjs'

let applied = null
let appliedWithCustomOptions = false
let proxyDispatcherActive = false
const appliedEnvironment = new Map()
const startupEnvProxy = process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy')

// A service/updater child must inherit the user's original proxy policy, not the
// settings synthesized for this process's downloads. Remove only values we really
// inserted, and preserve any later explicit changes. Never mutate the parent env.
export function withoutAppliedSystemProxy(env = process.env) {
  const environment = { ...env }
  for (const [key, value] of appliedEnvironment) {
    if (environment[key] === value) delete environment[key]
  }
  return environment
}

function clearAppliedEnvironment(env) {
  if (env !== process.env) return
  for (const [key, value] of appliedEnvironment) {
    if (env[key] === value) delete env[key]
  }
  appliedEnvironment.clear()
}

function resetDirectDispatcher() {
  if (!proxyDispatcherActive) return
  try {
    if (typeof http.setGlobalProxyFromEnv === 'function') {
      http.setGlobalProxyFromEnv({ HTTP_PROXY: '', HTTPS_PROXY: '', NO_PROXY: '' })
    } else {
      const { Agent, setGlobalDispatcher } = createRequire(new URL('../tavern-plugin/package.json', import.meta.url))('undici')
      setGlobalDispatcher(new Agent())
    }
    proxyDispatcherActive = false
  } catch { /* best-effort reset to direct networking */ }
}

// Apply proxyEnvironment() to `env` and to this process's own fetch.
// Prefer Node's native API when available. Node 22 / older Electron need undici.
export function applySystemProxy(env = process.env, options = {}) {
  const refresh = options.refresh === true
  const forceRefresh = options.forceRefresh === true
  const hasCustomOptions = options.platform !== undefined || options.exec !== undefined
  if (applied !== null && env === process.env && !refresh) return applied
  if (applied !== null && env === process.env && refresh && appliedWithCustomOptions && !forceRefresh) return applied
  if (refresh && env === process.env) clearAppliedEnvironment(env)
  let result
  try { result = proxyEnvironment(env, options) } catch { result = { added: {}, source: null } }
  for (const [key, value] of Object.entries(result.added)) {
    if (env[key] !== undefined) continue
    env[key] = value
    if (env === process.env) appliedEnvironment.set(key, value)
  }
  if (result.source === 'system' || result.source === 'environment') {
    try {
      const { HTTP_PROXY: httpProxy, HTTPS_PROXY: httpsProxy, NO_PROXY: noProxy } = fetchProxyEnvironment(env)
      if (typeof http.setGlobalProxyFromEnv === 'function') {
        http.setGlobalProxyFromEnv({ HTTP_PROXY: httpProxy, HTTPS_PROXY: httpsProxy, NO_PROXY: noProxy })
        if (env === process.env) proxyDispatcherActive = true
      } else if (env === process.env && startupEnvProxy && Object.keys(result.added).length === 0 && !env.ALL_PROXY && !env.all_proxy && (httpProxy || httpsProxy)) {
        // Node 22+ with NODE_USE_ENV_PROXY=1 already activated its built-in undici
        // EnvHttpProxyAgent from HTTP_PROXY/HTTPS_PROXY/NO_PROXY at startup; skip
        // loading the external 81-file npm `undici` package into the V8 heap.
      } else {
        // bin/ is outside the plugin's pnpm dependency links in CLI installations.
        const { EnvHttpProxyAgent, setGlobalDispatcher } = createRequire(new URL('../tavern-plugin/package.json', import.meta.url))('undici')
        setGlobalDispatcher(new EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy }))
        if (env === process.env) proxyDispatcherActive = true
      }
    } catch (error) {
      result.activationFailed = true
      result.summary = `代理启用失败：${error?.code || error?.name || '未知错误'}`
    }
  } else if (refresh && env === process.env) {
    resetDirectDispatcher()
  }
  if (env === process.env) {
    applied = result
    if (hasCustomOptions) appliedWithCustomOptions = true
  }
  return result
}

export function refreshSystemProxy(env = process.env, options = {}) {
  return applySystemProxy(env, { ...options, refresh: true })
}
