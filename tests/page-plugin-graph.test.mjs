// A card imported into an open page brings its plugin's browser half without a refresh (without it a game card's first stage\n// entry stayed on Loading… because its game view never reached the page).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPagePluginGraph } from '../tavern-plugin/lib/domain/page-plugin-graph.js'

async function pluginsDir(t, packages) {
  const root = await mkdtemp(path.join(tmpdir(), 'page-plugin-graph-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = path.join(root, 'plugins')
  for (const [folder, pkg] of Object.entries(packages)) {
    await mkdir(path.join(dir, folder), { recursive: true })
    await writeFile(path.join(dir, folder, 'package.json'), JSON.stringify(pkg))
  }
  return dir
}

// DSH's clientModules as far as the page graph uses it: graph rows by package name, each row's bundle path, change events.
function clientModules(rows) {
  const table = new Map(rows), listeners = new Set()
  let subscribed
  const waiting = new Promise(resolve => { subscribed = resolve })
  return {
    graph: () => ({ rev: String(table.size), entries: [...table.keys()].map(id => ({ id })) }),
    clientPath: id => table.get(id),
    onGraphChanged(listener) { listeners.add(listener); subscribed(); return () => listeners.delete(listener) },
    waiting: () => waiting,
    set(id, file) { if (file === undefined) table.delete(id); else table.set(id, file); for (const listener of listeners) listener() },
    listening: () => listeners.size,
  }
}

const web = name => ({ name, version: '1.0.0', dsh: { client: { platform: 'web' } } })

test('waits for the host graph to load an imported card plugin, then answers that graph', async t => {
  const dir = await pluginsDir(t, { 'card-werewolf': web('dsh-card-werewolf'), 'host-only': { name: 'host-only', version: '1.0.0' } })
  const modules = clientModules([['dsh-tavern-plugin', '/app/tavern/client.js']])
  let synced = 0
  const graph = createPagePluginGraph({ modules: () => modules, pluginsDir: dir,
    sync: async () => { synced++; return { plugins: [{ folder: 'card-werewolf', name: 'dsh-card-werewolf' }, { folder: 'host-only', name: 'host-only' }] } } })
  const answer = graph()
  await modules.waiting()
  assert.equal(modules.listening(), 1)
  modules.set('dsh-card-werewolf', path.join(dir, 'card-werewolf', 'client.js'))
  const reply = await answer
  assert.equal(synced, 1)
  assert.equal(reply.settled, true)
  assert.deepEqual(reply.graph.entries.map(entry => entry.id), ['dsh-tavern-plugin', 'dsh-card-werewolf'])
  assert.equal(modules.listening(), 0)
})

test('a deleted card plugin is answered once the host graph has dropped it', async t => {
  const dir = await pluginsDir(t, {})
  const modules = clientModules([['dsh-card-werewolf', path.join(dir, 'card-werewolf', 'client.js')]])
  const answer = createPagePluginGraph({ modules: () => modules, pluginsDir: dir, sync: async () => ({ plugins: [] }) })()
  await modules.waiting()
  modules.set('dsh-card-werewolf')
  const reply = await answer
  assert.equal(reply.settled, true)
  assert.deepEqual(reply.graph.entries, [])
})

test('an unchanged graph is answered at once; a held sync or a plugin that never loads answers the graph as it is', async t => {
  const dir = await pluginsDir(t, { 'card-werewolf': web('dsh-card-werewolf') })
  const loaded = clientModules([['dsh-card-werewolf', path.join(dir, 'card-werewolf', 'client.js')]])
  const plugins = [{ folder: 'card-werewolf', name: 'dsh-card-werewolf' }]
  assert.equal((await createPagePluginGraph({ modules: () => loaded, pluginsDir: dir, sync: async () => ({ plugins }) })()).settled, true)
  const empty = clientModules([])
  assert.equal((await createPagePluginGraph({ modules: () => empty, pluginsDir: dir, sync: async () => ({ pending: true }) })()).settled, false)
  const reply = await createPagePluginGraph({ modules: () => empty, pluginsDir: dir, sync: async () => ({ plugins }), timeoutMs: 20 })()
  assert.equal(reply.settled, false)
  assert.equal(empty.listening(), 0)
  assert.deepEqual(await createPagePluginGraph({ modules: () => undefined, pluginsDir: dir, sync: async () => ({ plugins }) })(), { graph: null, settled: false })
})

test('user plugin settings mutations dispatch dsh-tavern-user-plugins-changed and followTavernPagePlugins listens to it', async () => {
  const { readFile } = await import('node:fs/promises')
  const settingsSource = await readFile(new URL('../tavern-plugin/src/client/features/settings.js', import.meta.url), 'utf8')
  const cardPluginsSource = await readFile(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8')
  assert.match(settingsSource, /new CustomEvent\("dsh-tavern-user-plugins-changed"\)/)
  assert.match(cardPluginsSource, /addEventListener\("dsh-tavern-user-plugins-changed",\s*follow\)/)
  assert.match(cardPluginsSource, /removeEventListener\("dsh-tavern-user-plugins-changed",\s*follow\)/)
})
