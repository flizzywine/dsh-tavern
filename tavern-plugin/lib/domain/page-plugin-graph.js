import { readFile } from 'node:fs/promises'
import path from 'node:path'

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
export function createPagePluginGraph({ modules, sync, pluginsDir, timeoutMs = 15000 }) {
  const root = path.resolve(pluginsDir) + path.sep
  async function browserHalves(plugins) {
    const names = new Set()
    for (const plugin of plugins) {
      let pkg = null
      try { pkg = JSON.parse(await readFile(path.join(root, plugin.folder, 'package.json'), 'utf8')) } catch {}
      if (pkg?.dsh?.client?.platform === 'web') names.add(String(pkg.name))
    }
    return names
  }
  function matches(service, expected) {
    const ours = service.graph().entries.map(entry => entry.id).filter(id => {
      const file = service.clientPath(id)
      return typeof file === 'string' && path.resolve(file).startsWith(root)
    })
    return ours.length === expected.size && ours.every(id => expected.has(id))
  }
  return async function pagePluginGraph() {
    const service = modules()
    if (!service) return { graph: null, settled: false }
    const result = await sync()
    if (!result || result.pending) return { graph: service.graph(), settled: false }
    const expected = await browserHalves(result.plugins)
    if (!matches(service, expected)) {
      await new Promise(resolve => {
        const done = () => { stop(); clearTimeout(timer); resolve() }
        const stop = service.onGraphChanged(() => { if (matches(service, expected)) done() })
        const timer = setTimeout(done, timeoutMs)
        timer.unref?.()
      })
    }
    return { graph: service.graph(), settled: matches(service, expected) }
  }
}
