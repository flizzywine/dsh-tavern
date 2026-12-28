import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { runningUserPlugins } from './user-plugins.js'

/**
 * The browser halves of Tavern's user plugins (data/plugins: card plugins, installed plugins) for a page that is
 * already open. DSH composes a plugin's browser half into its client graph when the plugin loads, but sends the new
 * graph to open pages only over its client-hmr channel, which the Tavern profile keeps off. So after Tavern enables or
 * removes plugins (a card imported, deleted, its 卡内插件 turned on or off) the page asks here: Tavern writes the plugin
 * entries the host loads (`sync`, the same step its folder watch runs), waits for the host's graph to show exactly the
 * enabled browser halves of data/plugins, and answers that graph for the page's module system (ctx.modules.entries.sync).
 *
 * `modules()` is DSH's clientModules service (undefined without a web client); `sync()` is the card plugin runtime's
 * sync, `{ plugins: [{ folder, name }] } | { pending: true }`. `settled: false` means the graph did not reach that set in
 * `timeoutMs` (a plugin that fails to load, a sync held by an update in progress); the page applies it as it is.
 */
export function createPagePluginGraph({ modules, sync, pluginsDir, cardPlugins, timeoutMs = 15000 }) {
  const root = path.resolve(pluginsDir) + path.sep
  // 缓存上次各插件浏览器端产物的 stat 指纹，仅在首次或文件/路径变化时触发 DSH rebuilt 检查。
  const rebuiltFingerprints = new Map()
  async function fileFingerprint(filePath) {
    if (!filePath) return 'none'
    try {
      const info = await stat(filePath, { bigint: true })
      return `${filePath}|${info.size}|${info.mtimeNs}|${info.ctimeNs}`
    } catch {
      return `missing:${filePath}`
    }
  }
  async function browserHalves(plugins, canonical) {
    const names = new Map()
    await Promise.all(plugins.map(async plugin => {
      let pkg = null
      try { pkg = JSON.parse(await readFile(path.join(root, plugin.folder, 'package.json'), 'utf8')) } catch {}
      if (pkg?.dsh?.client?.platform !== 'web') return
      const client = pkg.exports?.['./client']
      const file = typeof client === 'string' ? client : client?.default
      names.set(String(pkg.name), file ? path.resolve(canonical, plugin.folder, file) : null)
    }))
    return names
  }
  function matches(service, expected, canonical) {
    const normalize = file => file.startsWith(root) ? canonical + file.slice(root.length) : file
    const ours = service.graph().entries.map(entry => entry.id).filter(id => {
      const file = service.clientPath(id)
      return typeof file === 'string' && normalize(path.resolve(file)).startsWith(canonical)
    })
    return ours.length === expected.size && ours.every(id => expected.has(id) && (!expected.get(id) || normalize(path.resolve(service.clientPath(id))) === expected.get(id)))
  }
  // An unsettled graph may omit the very plugins the page needs to diagnose.
  // Report package ids and reason codes only, never filesystem paths or plugin data.
  function unsettledReply(service, expected, canonical, graph = service.graph()) {
    const entries = new Map(graph.entries.map(({ id }) => [id, service.clientPath(id)]))
    const normalize = file => file.startsWith(root) ? canonical + file.slice(root.length) : file
    const location = file => typeof file === 'string' ? normalize(path.resolve(file)) : null
    const issues = []
    for (const [id, clientFile] of expected) {
      const actual = location(entries.get(id))
      if (!entries.has(id)) issues.push({ id, reason: 'missing' })
      else if (!actual?.startsWith(canonical) || (clientFile && actual !== clientFile)) issues.push({ id, reason: 'client-mismatch' })
    }
    for (const [id, file] of entries) {
      if (!expected.has(id) && location(file)?.startsWith(canonical)) issues.push({ id, reason: 'unexpected' })
    }
    return { graph, settled: false, diagnostics: { kind: 'entries', issues } }
  }
  return async function pagePluginGraph() {
    const service = modules()
    if (!service) return { graph: null, settled: false }
    const result = await sync()
    if (!result || result.pending) return { graph: service.graph(), settled: false, diagnostics: { kind: 'pending' } }
    // Node resolves package paths through symlinks (e.g. /var → /private/var on macOS).
    const canonical = await realpath(root).then(dir => dir + path.sep, () => root)
    const expected = await browserHalves(result.plugins, canonical)
    let waited = false
    if (!matches(service, expected, canonical)) {
      waited = true
      await new Promise(resolve => {
        const done = () => { stop(); clearTimeout(timer); resolve() }
        const stop = service.onGraphChanged(() => { if (matches(service, expected, canonical)) done() })
        const timer = setTimeout(done, timeoutMs)
        timer.unref?.()
      })
    }
    let settled = matches(service, expected, canonical)
    // A same-path write doesn't change Loader entries. DSH's rebuild hook checks
    // the artifact baseline and republishes revisioned URLs only on change.
    if (settled && typeof service.rebuilt === 'function') {
      for (const id of rebuiltFingerprints.keys()) {
        if (!expected.has(id)) rebuiltFingerprints.delete(id)
      }
      for (const [id, clientFile] of expected.entries()) {
        const actualPath = clientFile || service.clientPath?.(id) || ''
        const fp = await fileFingerprint(actualPath)
        if (waited || result.changed === true || rebuiltFingerprints.get(id) !== fp) {
          service.rebuilt(id)
          rebuiltFingerprints.set(id, fp)
        }
      }
    }
    if (!settled) return unsettledReply(service, expected, canonical)
    // A guard installs a new identity object even for a same-name, same-artifact reload.
    const identities = new Map(runningUserPlugins)
    const bindings = await cardPlugins?.scope({ fresh: true })
    settled = matches(service, expected, canonical)
    const graph = service.graph()
    if (!settled) return unsettledReply(service, expected, canonical, graph)
    const candidates = new Map(result.plugins.map(row => [row.name, row]))
    const globalOwners = [], scopes = Object.create(null)
    for (const { id } of graph.entries) {
      const user = candidates.get(id), running = identities.get(id)
      if (running !== runningUserPlugins.get(id)) continue
      if (!user && !running) {
        const file = service.clientPath(id)
        if (file && !expected.has(id) && !bindings?.has(id) && !path.resolve(file).startsWith(canonical) && !path.resolve(file).startsWith(root)) globalOwners.push(id)
        continue
      }
      if (!user || !running || !expected.has(id) || user.folder !== running.folder || user.sha256 !== running.sha256 || user.origin !== running.origin) continue
      if (running.origin === 'global' && !user.bound && !running.bound && !bindings?.has(id)) globalOwners.push(id)
      if (running.origin === 'card' && bindings?.has(id)) scopes[id] = bindings.get(id).cards
    }
    return { graph, settled, globalOwners, ...(bindings && { scopes }) }
  }
}
