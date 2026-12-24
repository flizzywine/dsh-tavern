import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'

function feature(file, start, end) {
  const source = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
}

const page = new Function('window', 'rpc', 'React', 'liveTavernView', 'tavernMainSessionId', 'tavernDataChangeAffects', `
  ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
  ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
  const tavernUiExtensions = createTavernUiExtensions()
  ${feature('plugin-extensions', 'function useTavernUiExtensions()', 'function TavernStagePluginPanel(')}
  const useLiveTavernView = liveTavernView.getSnapshot, tavernPluginBoundary = () => 'boundary'
  ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
  return { ui: tavernUiExtensions.service, followTavernPagePlugins, TavernComposerSlot, scopes: tavernCardPluginScopes }
`)

async function setup(t) {
  const window = new EventTarget(), running = new Map(), bindings = new Map(), mounted = new Map()
  const cards = { a: { path: 'cards/a.json' }, b: { path: 'cards/b.json' } }
  const host = createTavernPluginApi({ runningUserPlugins: running, cardScope: async () => bindings,
    resolveGame: async sessionId => ({ sessionId }), cardPathOf: async id => cards[id].path })
  let current = '', notify, delay
  async function rpc(method, input) {
    if (method === 'callPluginHandler') return { result: await host.callHandler(input.name, input.args) }
    if (method === 'pagePluginGraph') return { settled: true, graph: { entries: [...running.keys()].map(id => ({ id, rev: '1' })) } }
    assert.equal(method, 'cardPluginScopes')
    const scopes = Object.fromEntries([...bindings].map(([name, scope]) => [name, scope.cards]))
    if (delay) await delay.promise
    return { scopes }
  }
  const React = {
    useSyncExternalStore: (_, get) => get(),
    createElement: (type, props, ...children) => typeof type === 'function' ? type(props) : { type, props, children }
  }
  const client = page(window, rpc, React, { getSnapshot: id => ({ view: { mode: 'card', card: cards[id] } }) },
    () => current, event => event.detail.kinds.includes('cards'))
  const entries = { sync(graph) {
    for (const [name, remove] of mounted) if (!graph.entries.some(row => row.id === name)) {
      remove(); mounted.delete(name)
    }
    for (const { id: name } of graph.entries) if (!mounted.has(name)) {
      const plugin = Object.create(client.ui, { ctx: { value: { fiber: { name } } } })
      mounted.set(name, plugin.registerComposerSlot({ id: 'choices', render: ({ sessionId }) =>
        React.createElement('button', { onClick: () => plugin.callHost(name + '/choices', { gameId: sessionId }) }, name) }))
    }
  } }
  client.followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => t.after(fn()),
    sessions: { list: { subscribe(fn) { notify = fn; return () => {} } } } }) })
  const changed = () => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', { detail: { kinds: ['cards'] } }))
  await client.scopes.load()
  return {
    install(name, ...ids) {
      running.set(name, { runtimeName: name, origin: ids.length ? 'card' : 'global' })
      if (ids.length) bindings.set(name, { cards: ids.map(id => cards[id].path) })
      host.service.handle.call({ ctx: { fiber: { name } } }, name + '/choices', () => name)
    },
    changed,
    pauseRead() {
      delay = Promise.withResolvers()
      return () => { delay.resolve(); delay = null }
    },
    bind(name, ...ids) { bindings.set(name, { cards: ids.map(id => cards[id].path) }) },
    disable(name) { this.bind(name); window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed')) },
    unload(name) { running.delete(name); bindings.delete(name); changed() },
    async open(sessionId) { current = sessionId; notify(); await tick() },
    buttons() {
      const dock = client.TavernComposerSlot({ sessionId: current, useSession: read => read({}) })
      return Object.fromEntries((dock?.children[0] || []).map(row => [row.props['data-plugin'], row.children[0].children[0].props.onClick]))
    },
    call: (owner, gameId) => client.ui.callHost(owner + '/choices', { gameId })
  }
}

test('external imports in an open page: each game mounts only its own choices without a reload', async t => {
  const p = await setup(t)
  p.install('first', 'a')
  p.install('second', 'b')
  p.install('shared', 'a', 'b')
  p.install('global')
  await p.open('a')
  await assert.rejects(p.call('second', 'a'), /本局关闭/)
  const a = p.buttons()
  await p.open('b')
  await assert.rejects(p.call('first', 'b'), /本局关闭/)
  const b = p.buttons()
  assert.deepEqual([Object.keys(a), Object.keys(b)], [['first', 'shared', 'global'], ['second', 'shared', 'global']])
  assert.equal(await b.second(), 'second')
  await p.open('a')
  assert.equal(await p.buttons().first(), 'first')
})

test('a late scope snapshot cannot grant a newly registered slot to another card, even transiently', async t => {
  const p = await setup(t)
  const resume = p.pauseRead()
  p.install('first', 'a'); p.changed()
  await tick()
  p.install('second', 'b'); p.changed()
  await p.open('a')
  const pending = Object.keys(p.buttons())
  resume()
  await tick()
  const a = Object.keys(p.buttons())
  await p.open('b')
  assert.deepEqual({ pending: pending.includes('second'), a, b: Object.keys(p.buttons()) },
    { pending: false, a: ['first'], b: ['second'] })
})

test('a session switch picks up external binding changes even when the client graph is unchanged', async t => {
  const p = await setup(t)
  p.install('shared', 'a', 'b'); p.install('second', 'b'); p.changed()
  await p.open('a')
  assert.deepEqual(Object.keys(p.buttons()), ['shared'])
  p.bind('shared', 'a')
  await p.open('b')
  await assert.rejects(p.call('shared', 'b'), /本局关闭/)
  assert.deepEqual(Object.keys(p.buttons()), ['second'])
})

test('disable and unload remove only that slot; even a retained click is rejected by the host', async t => {
  const p = await setup(t)
  p.install('first', 'a'); p.install('other', 'a'); p.changed()
  await p.open('a')
  const { first } = p.buttons()
  assert.equal(await first(), 'first')
  p.disable('first')
  await tick()
  assert.deepEqual(Object.keys(p.buttons()), ['other'])
  await assert.rejects(first(), /本局关闭/)
  p.unload('first')
  await tick()
  assert.deepEqual(Object.keys(p.buttons()), ['other'])
  assert.equal(await p.buttons().other(), 'other')
})
