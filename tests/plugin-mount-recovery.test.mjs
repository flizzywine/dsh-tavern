import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'

function feature(file, start, end) {
  const text = readFileSync(new URL(`../tavern-plugin/src/client/features/${file}.js`, import.meta.url), 'utf8')
  return text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)))
}

const makePage = new Function('window', 'rpc', 'tavernMainSessionId', 'tavernErrorHub', 'console', 'slots', `
  ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
  const liveTavernView = { getSnapshot: id => ({ view: { mode: 'card', card: { path: id } } }) }
  const useLiveTavernView = liveTavernView.getSnapshot, tavernPluginBoundary = () => 'boundary'
  const tavernUiExtensions = { composerSlots: () => slots }, useTavernUiExtensions = () => {}
  const React = { createElement: (type, props) => { if (typeof type === 'function') type(props) } }
  ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
  return { followTavernPagePlugins, TavernComposerSlot, scopes: tavernCardPluginScopes }
`)

async function setup(t) {
  const window = new EventTarget(), slots = [], frames = [], warnings = []
  const bindings = { first: ['a'], second: ['b'] }
  let current = 'a', notify, stop, unsubscribe, frame, rev = 1, fail, gate
  async function pause(step) {
    if (gate?.step === step) {
      gate.started.resolve()
      await gate.release.promise
    }
    if (fail === step) throw new Error(step)
  }
  async function rpc(method) {
    if (method === 'pagePluginGraph') {
      const entries = [...Object.keys(bindings), 'global'].map(id => ({ id, rev: String(rev) }))
      return { settled: true, graph: { entries } }
    }
    assert.equal(method, 'cardPluginScopes')
    const scopes = structuredClone(bindings)
    await pause('read')
    return { scopes }
  }
  const page = makePage(window, rpc, () => current, {
    report() { warnings.push('shown') }, resolve() { warnings.push('cleared') }
  }, { warn() {} }, slots)
  // Record every render on registration and store publication, not just the last settled view.
  function draw() {
    if (!unsubscribe) return
    frame = []
    page.TavernComposerSlot({ sessionId: current, useSession: read => read({}) })
    frames.push(frame)
  }
  const entries = { async sync(graph) {
    await pause('sync')
    slots.length = 0
    for (const { id } of graph.entries) slots.push({ owner: id, modes: ['card'],
      render: ({ sessionId }) => frame.push(`${id}:${sessionId}`) })
    draw()
  } }
  function start() {
    page.followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => { stop = fn() },
      sessions: { list: { subscribe(fn) { notify = fn; return () => { notify = null } } } } }) })
  }
  function mount() { unsubscribe = page.scopes.subscribe(draw); draw() }
  function change() { rev++; window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed')) }
  start(); mount(); change(); await tick()
  t.after(() => { unsubscribe(); stop() })
  assert.deepEqual(frame, ['first:a', 'global:a'])
  frames.length = 0
  return {
    frames, warnings, bindings, change, draw, visible: () => frame,
    open(id) { current = id; rev++; notify(); draw() },
    fail(step) { fail = step },
    restart() { stop(); start() },
    remount() { unsubscribe(); mount() },
    hold(step) {
      gate = { step, started: Promise.withResolvers(), release: Promise.withResolvers() }
      return { started: gate.started.promise, resume() { gate.release.resolve(); gate = null } }
    }
  }
}

test('external unload during graph sync never mounts a deleted card slot as global before notification', async t => {
  const p = await setup(t)
  const sync = p.hold('sync')
  p.open('b'); await sync.started
  delete p.bindings.first
  sync.resume(); await tick(); p.draw()
  assert.ok(!p.frames.flat().includes('first:b'), JSON.stringify(p.frames))
  p.change(); await tick()
  assert.ok(!p.frames.flat().includes('first:b'))
  assert.deepEqual(p.visible(), ['second:b', 'global:b'])
})

test('replacing the follower during a scope read recovers the same game without another event', async t => {
  const p = await setup(t)
  const read = p.hold('read')
  p.change(); await read.started
  p.restart(); read.resume(); await tick()
  p.remount(); await tick()
  assert.deepEqual(p.visible(), ['first:a', 'global:a'])
})

test('remount after a failed sync restores the current game and global slots without switching', async t => {
  const p = await setup(t)
  p.fail('sync'); p.change(); await tick()
  assert.deepEqual(p.visible(), [])
  p.fail(null); p.remount(); await tick()
  assert.deepEqual(p.visible(), ['first:a', 'global:a'])
})

test('a failed scope read cannot clear a sync warning; a successful refresh clears it', async t => {
  const p = await setup(t)
  p.fail('sync'); p.change(); await tick()
  assert.deepEqual(p.warnings, ['shown'])
  p.fail('read'); p.change(); await tick()
  assert.deepEqual(p.visible(), [])
  assert.equal(p.warnings.at(-1), 'shown')
  p.fail(null); p.change(); await tick()
  assert.equal(p.warnings.at(-1), 'cleared')
  assert.deepEqual(p.visible(), ['first:a', 'global:a'])
})
