// non-rendering client VM tests still initialize the foreground owner.
import vm from 'node:vm'

const scriptCache = new Map()
const MAX_CACHED_SCRIPTS = 8

function getCachedScript(source, options) {
  if (typeof source !== 'string' || source.length < 4096) return null
  const filename = typeof options === 'string' ? options : (options?.filename || '')
  const lineOffset = typeof options === 'object' && options ? (options.lineOffset || 0) : 0
  const columnOffset = typeof options === 'object' && options ? (options.columnOffset || 0) : 0
  if (lineOffset || columnOffset || (typeof options === 'object' && options && (options.cachedData || options.produceCachedData || options.importModuleDynamically))) {
    return null
  }
  const key = filename + '\0' + source
  let script = scriptCache.get(key)
  if (script) {
    scriptCache.delete(key)
    scriptCache.set(key, script)
    return script
  }
  script = new vm.Script(source, filename ? { filename } : undefined)
  if (scriptCache.size >= MAX_CACHED_SCRIPTS) scriptCache.delete(scriptCache.keys().next().value)
  scriptCache.set(key, script)
  return script
}

export function runInNewContext(source, sandbox = {}, options) {
  if (sandbox.window?.__ModuleLoader__) {
    sandbox.document ??= {
      visibilityState: 'visible', hasFocus: () => true,
      addEventListener() {}, removeEventListener() {},
      querySelector: () => null, querySelectorAll: () => [],
      createElement: () => ({ dataset: {}, style: {}, remove() {} }),
      head: { querySelector: () => null, appendChild() {} }
    }
    sandbox.fetch ??= fetch
    sandbox.Blob ??= Blob
    // Paper props construct a path when the client factory loads. These VMs
    // never paint a canvas. Rendering is exercised in the browser tests.
    sandbox.Path2D ??= class Path2D {}
    sandbox.location ??= {origin:"http://tavern.test",href:"http://tavern.test/"}
    sandbox.URL ??= URL
    const host = sandbox.window
    host.performance ??= performance
    sandbox.performance ??= host.performance
    host.addEventListener ??= () => {}
    host.removeEventListener ??= () => {}
    host.setTimeout ??= setTimeout
    host.clearTimeout ??= clearTimeout
  }
  const cached = getCachedScript(source, options)
  if (cached) {
    const runOpts = typeof options === 'object' && options
      ? { timeout: options.timeout, breakOnSigint: options.breakOnSigint, microtaskMode: options.microtaskMode, displayErrors: options.displayErrors }
      : undefined
    return cached.runInNewContext(sandbox, runOpts)
  }
  return vm.runInNewContext(source, sandbox, options)
}
export default { ...vm, runInNewContext }
