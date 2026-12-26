import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createPagePluginGraph } from '../tavern-plugin/lib/domain/page-plugin-graph.js'
import { registerRunningUserPlugin } from '../tavern-plugin/lib/domain/user-plugins.js'

const entries = ['slot', 'shared'].map(id => ({ id, rev: '1' }))

test('a stable graph distinguishes running globals from missing, replaced and card identities', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'plugin-identity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const plugins = entries.map(({ id }) => ({ name: id, folder: id, origin: 'global', sha256: '', bound: false }))
  for (const { name } of plugins) {
    await mkdir(path.join(root, name))
    await writeFile(path.join(root, name, 'package.json'), JSON.stringify({ name, dsh: { client: { platform: 'web' } } }))
  }
  const service = { graph: () => ({ entries }), clientPath: id => path.join(root, id, 'client.js') }
  const read = createPagePluginGraph({ modules: () => service, pluginsDir: root, sync: async () => ({ plugins }) })
  const register = row => t.after(registerRunningUserPlugin(row.name, { ...row }))
  register(plugins[1])
  for (const [identity, expected] of [
    [null, ['shared']], [{ folder: 'old' }, ['shared']], [{ origin: 'card', bound: true }, ['shared']],
    [{}, ['slot', 'shared']],
  ]) {
    if (identity) register({ ...plugins[0], ...identity })
    const reply = await read()
    assert.equal(reply.settled, true)
    assert.deepEqual(new Set(reply.globalOwners), new Set(expected))
  }
  plugins[0].origin = 'card'
  plugins[0].bound = true
  assert.deepEqual((await read()).globalOwners, ['shared'])
})

const source = readFileSync(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8')
const page = new Function('window', 'rpc', 'tavernMainSessionId', 'liveTavernView', 'console', 'tavernErrorHub',
  source.slice(source.indexOf('const tavernCardPluginScopes'), source.indexOf('function useTavernCardPluginScopes')) +
  ';return { followTavernPagePlugins, tavernCardPluginScopes, tavernPluginAllowed }')

// Hold the unload notification until after publication. The page still has the old registration.
async function switchGame(t, { owners, scopes = {}, duringSync, afterRead }) {
  let current = 'a', notify, installed = []
  const window = new EventTarget(), frames = []
  const host = { entries, owners, scopes }
  const api = page(window, async method => {
    if (method === 'pagePluginGraph') return structuredClone({ settled: true, graph: { entries: host.entries },
      ...(host.owners === undefined ? {} : { globalOwners: host.owners }) })
    assert.equal(method, 'cardPluginScopes')
    const reply = structuredClone({ scopes: host.scopes })
    afterRead?.(host); afterRead = null
    return reply
  }, () => current, { getSnapshot: id => ({ view: { card: { path: id } } }) }, { warn() {} }, { report() {}, resolve() {} })
  function draw() {
    frames.push(installed.map(row => row.id).filter(id => api.tavernPluginAllowed(id, current)))
  }
  const modules = { entries: { async sync(graph) {
    installed = graph.entries
    duringSync?.(host); duringSync = null
    draw()
  } } }
  api.followTavernPagePlugins({ inject: (_, run) => run({ modules, effect: fn => t.after(fn()),
    sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
  current = 'b'; notify()
  t.after(api.tavernCardPluginScopes.subscribe(draw))
  await tick(); draw()
  return { frames, host, async refresh() {
    window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    await tick(); draw()
  } }
}

test('same-name same-revision reinstall across an empty scope read never grants the old card global access', async t => {
  const p = await switchGame(t, { owners: ['shared'], scopes: { slot: ['a'] },
    duringSync(host) { host.entries = entries.slice(1); delete host.scopes.slot },
    afterRead(host) { host.entries = entries; host.scopes = { slot: ['a'] } } })
  assert.ok(!p.frames.flat().includes('slot'), JSON.stringify(p.frames))
  assert.deepEqual(p.frames.at(-1), ['shared'])
  p.host.scopes.slot = ['b']; await p.refresh()
  assert.deepEqual(p.frames.at(-1), ['slot', 'shared'])
})

for (const owners of [['slot', 'shared'], undefined]) {
  test(`${owners ? 'explicit' : 'legacy'} stable global owners survive an empty scope read`, async t => {
    const p = await switchGame(t, { owners })
    assert.deepEqual(p.frames.at(-1), ['slot', 'shared'])
  })
}

for (const [label, owners, change] of [
  ['missing owner', ['shared'], () => {}],
  ['global becomes card at the same revision', ['slot', 'shared'], host => { host.owners = ['shared'] }],
  ['identity evidence disappears', ['slot', 'shared'], host => { delete host.owners }],
  ['legacy graph loses the card', undefined, host => { host.entries = entries.slice(1) }],
]) {
  test(`${label}: no stale slot before notification, legitimate globals recover`, async t => {
    const p = await switchGame(t, { owners, duringSync: change })
    assert.ok(!p.frames.flat().includes('slot'), JSON.stringify(p.frames))
    p.host.entries = entries
    p.host.owners = ['slot', 'shared']
    await p.refresh()
    assert.deepEqual(p.frames.at(-1), ['slot', 'shared'])
  })
}
