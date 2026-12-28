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

test('only session switches request a graph and an incompatible host prompts once without replacing the page', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('const tavernCardPluginScopes'), source.indexOf('/** Whether a plugin may show itself'))
  const notices = [], window = new EventTarget()
  // The in-app error center keeps focus in the page.
  let visible
  const tavernErrorHub = {
    report(source, message) { visible = source; notices.push(message.message || message) },
    resolve(source) { if (source === visible) visible = undefined }
  }
  let current = 'A', calls = 0, syncs = 0, notify, dispose, rev = 'new'
  const rpc = async method => {
    if (method === 'cardPluginScopes') return { scopes: {} }
    calls++
    return { settled: true, graph: { entries: [{ id: 'dsh-tavern-plugin', rev }] } }
  }
  const follow = new Function('window', 'rpc', 'tavernMainSessionId', 'console', 'tavernErrorHub', body + '; return followTavernPagePlugins')(
    window, rpc, () => current, { warn() {} }, tavernErrorHub)
  follow({ inject: (_, run) => run({
    modules: { entries: { sync() { syncs++ } }, manifest: { modules: [{ id: 'dsh-tavern-plugin', rev: 'old' }] } },
    sessions: { list: { subscribe(fn) { notify = fn; return () => { notify = null } } } },
    effect(fn) { dispose = fn() }
  }) })
  for (const id of ['A', 'B', 'B', 'B', 'A']) {
    current = id
    notify()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(calls, 2)
  assert.equal(syncs, 0)
  assert.equal(notices.length, 1)
  assert.match(notices[0], /保存.*刷新/)
  assert.ok(visible)
  rev = 'old'
  current = 'B'
  notify()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(syncs, 1)
  assert.equal(visible, undefined)
  rev = 'new'
  current = 'A'
  notify()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(notices.length, 2)
  assert.ok(visible)
  dispose()
  assert.equal(visible, undefined)
  assert.equal(notify, null)
})

test('only the latest switch publishes scopes, including after failed reads and partial unloads', async t => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('const tavernCardPluginScopes'), source.indexOf('function useTavernCardPluginScopes'))
  let current = 'a', notify, fail = '', rev = '1', delay, syncs = 0
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const rpc = async method => {
    if (method === 'pagePluginGraph') return { settled: true, graph: { entries: [{ id: 'slot', rev }] } }
    const scopes = { slot: [current] }
    if (delay) await delay.promise
    if (fail === 'read') throw new Error('offline')
    return { scopes }
  }
  const entries = { sync() { syncs++; if (fail === 'sync') throw new Error('partial unload') } }
  const view = { getSnapshot: id => ({ view: { card: { path: id } } }) }
  const { follow, store, allowed } = new Function('window', 'rpc', 'tavernMainSessionId', 'liveTavernView', 'console', 'tavernErrorHub',
    body + '; return { follow: followTavernPagePlugins, store: tavernCardPluginScopes, allowed: tavernPluginAllowed }')(
    new EventTarget(), rpc, () => current, view, { warn() {} }, { report() {}, resolve() {} })
  follow({ inject: (_, run) => run({ modules: { entries }, effect: fn => t.after(fn()),
    sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
  const open = id => { current = id; notify() }
  await store.load()
  const seen = []
  t.after(store.subscribe(() => { if (store.get()) seen.push(store.get().slot[0]) }))
  delay = Promise.withResolvers()
  open('b'); await tick()
  open('c'); open('d')
  assert.equal(allowed('slot', 'a'), false)
  delay.resolve(); delay = null
  await tick()
  assert.deepEqual(seen, ['d'])
  assert.equal(allowed('global', 'd'), true)
  fail = 'read'; open('a'); await tick()
  assert.equal(store.get(), null)
  fail = 'sync'; rev = '2'; open('b'); await tick()
  await store.load()
  assert.equal(store.get(), null)
  const before = syncs
  fail = ''; rev = '1'; open('c'); await tick()
  assert.equal(syncs, before + 1, 'repair partially changed registrations even on return to the old revision')
  assert.deepEqual(seen, ['d', 'c'])
  assert.equal(allowed('slot', 'c'), true)
  assert.equal(allowed('global', 'c'), true)
})

test('refreshes the enabled client artifact before returning a same-name graph, leaving the host alone', async t => {
  const dir = await pluginsDir(t, { game: { ...web('game'), exports: { './client': { default: './client.js' } } } })
  const file = path.join(dir, 'game/client.js')
  const service = clientModules([['tavern', '/app/client.js'], ['game', path.join(dir, 'old/client.js')]])
  let rev = 'old'
  service.graph = () => ({ entries: [{ id: 'tavern' }, { id: 'game', rev }] })
  service.rebuilt = id => {
    assert.equal(id, 'game')
    assert.equal(service.clientPath(id), file)
    rev = 'new'
  }
  const query = createPagePluginGraph({ modules: () => service, pluginsDir: dir,
    sync: async () => ({ plugins: [{ folder: 'game' }] }) })
  const answer = query()
  await service.waiting()
  service.set('game', file)
  assert.equal((await answer).graph.entries[1].rev, 'new')
})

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
  const pending = await createPagePluginGraph({ modules: () => empty, pluginsDir: dir, sync: async () => ({ pending: true }) })()
  assert.equal(pending.settled, false)
  assert.deepEqual(pending.diagnostics, { kind: 'pending' })
  const reply = await createPagePluginGraph({ modules: () => empty, pluginsDir: dir, sync: async () => ({ plugins }), timeoutMs: 20 })()
  assert.equal(reply.settled, false)
  assert.deepEqual(reply.diagnostics, { kind: 'entries', issues: [{ id: 'dsh-card-werewolf', reason: 'missing' }] })
  assert.equal(empty.listening(), 0)
  assert.deepEqual(await createPagePluginGraph({ modules: () => undefined, pluginsDir: dir, sync: async () => ({ plugins }) })(), { graph: null, settled: false })
})


test('an unsettled host identifies absent, wrong-source, and extra plugin entries without disclosing paths', async t => {
  const dir = await pluginsDir(t, {
    'missing': web('dsh-missing'),
    'correct-source': { ...web('dsh-wrong'), exports: { './client': './client.js' } },
  })
  const service = clientModules([
    ['dsh-wrong', path.join(dir, 'old-source', 'client.js')],
    ['dsh-extra', path.join(dir, 'retired', 'client.js')],
    ['dsh-tavern-plugin', '/app/host/client.js'],
  ])
  const result = await createPagePluginGraph({ modules: () => service, pluginsDir: dir,
    sync: async () => ({ plugins: [{ folder: 'missing' }, { folder: 'correct-source' }] }), timeoutMs: 20 })()
  assert.equal(result.settled, false)
  assert.deepEqual(new Map(result.diagnostics.issues.map(issue => [issue.id, issue.reason])), new Map([
    ['dsh-missing', 'missing'], ['dsh-wrong', 'client-mismatch'], ['dsh-extra', 'unexpected'],
  ]))
  assert.ok(!JSON.stringify(result.diagnostics).includes(dir))
  assert.deepEqual(Object.keys(result.diagnostics.issues[0]).sort(), ['id', 'reason'])
})

test('user plugin settings mutations dispatch dsh-tavern-user-plugins-changed and followTavernPagePlugins listens to it', async () => {
  const { readFile } = await import('node:fs/promises')
  const settingsSource = await readFile(new URL('../tavern-plugin/src/client/features/settings.js', import.meta.url), 'utf8')
  const cardPluginsSource = await readFile(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8')
  assert.match(settingsSource, /new CustomEvent\("dsh-tavern-user-plugins-changed"\)/)
  assert.match(cardPluginsSource, /addEventListener\("dsh-tavern-user-plugins-changed",\s*follow\)/)
  assert.match(cardPluginsSource, /removeEventListener\("dsh-tavern-user-plugins-changed",\s*follow\)/)
})

test('unchanged client bundle fingerprint skips redundant rebuilt() on repeated session switches', async t => {
  const dir = await pluginsDir(t, { game: { ...web('game'), exports: { './client': { default: './client.js' } } } })
  const file = path.join(dir, 'game/client.js')
  await writeFile(file, 'export const v = 1;\n')
  const service = clientModules([['tavern', '/app/client.js'], ['game', file]])
  let rebuiltCalls = 0
  service.rebuilt = id => { if (id === 'game') rebuiltCalls += 1 }
  const query = createPagePluginGraph({
    modules: () => service,
    pluginsDir: dir,
    sync: async () => ({ plugins: [{ folder: 'game' }], changed: false }),
  })
  await query()
  assert.equal(rebuiltCalls, 1, 'first call checks artifact baseline once')
  await query()
  assert.equal(rebuiltCalls, 1, 'repeated session switch with unchanged file skips rebuilt()')
  await writeFile(file, 'export const v = 2; // changed size\n')
  await query()
  assert.equal(rebuiltCalls, 2, 'modified client bundle triggers rebuilt() again')
})
