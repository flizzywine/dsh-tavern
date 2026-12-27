import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import React, { act } from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import vm from './fixtures/client-vm.mjs'
import { readClientSource } from './helpers/runtime-artifacts.mjs'
const { createStageViews } = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/views.cjs')
const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const cell = value => {
  const watchers = new Set()
  return { get: () => value, set(next) { value = next; for (const fn of [...watchers]) fn() }, subscribe(fn) { watchers.add(fn); return () => watchers.delete(fn) } }
}
const { createStageClientLoader, stageWantedOf } = createRequire(import.meta.url)('../tavern-plugin/src/client/stage-client-loader.cjs')
const flags = (stage, dialogue = true) => ({ view: { stage: { dialogue, stage } } })
const settings = (stage, enabled = true) => ({ cardPath: 'card', config: { enabled, stage: { enabled: stage } } })

// The host publishes cached session projections before React tears down the old chat.
// Only the host, the game registration and the canvas are stand-ins; no polling ticks.
async function open(t, { stage = true, story = false, pending = false } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const saved = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const noop = () => {}, list = cell({ current: 'a' }), active = cell(story ? 'a' : '')
  const sessions = { a: cell(flags(stage)), b: cell(flags(false, false)), c: cell(flags(true)) }
  const liveTavernView = { getSnapshot: id => sessions[id].get(), subscribe: (id, fn) => sessions[id].subscribe(fn) }
  const exits = [], reads = [], answers = { a: pending ? null : settings(stage), b: settings(false, false), c: settings(true) }
  let status = 'ready', wake
  const loader = createStageClientLoader({ sessions: { list: { getSnapshot: list.get, subscribe: list.subscribe } }, views: liveTavernView,
    runtime: { read: async () => ({ status }), subscribe(_changed, refresh) { wake = refresh; return noop } },
    load: async () => ({ default: { apply: noop } }), install: () => ({ dispose: noop }), report: assert.fail })
  const available = { get: loader.availability.getSnapshot, subscribe: loader.availability.subscribe }
  const registered = { owner: 'card-plugin', page: true, lobby: null, stage: { scene: () => ({ actors: [], lines: [] }), hud: null }, render: () => 'page view' }
  const context = vm.createContext({ React, ReactDOM, Object, Array, Map, Set, Error, Promise, String, window, document, crypto: globalThis.crypto,
    setInterval: () => ({ unref: noop }), clearInterval: noop, tavernDataChangeAffects: () => true,
    useTavernUiExtensions: () => 0, tavernSessionSignals: { subscribe: () => noop }, tavernPluginBoundary: () => props => props.children,
    tavernUiExtensions: { gameModeView: () => registered }, randomId: () => 'action', liveTavernView, stageClientLoader: loader, stageWantedOf,
    stageClientProblem: { get: loader.status.getSnapshot, subscribe: loader.status.subscribe },
    tavernPlayEvents: { emit: (type, id, fields) => exits.push([type, id, fields.reason]) },
    rpc: async (method, _args, id) => {
      if (method !== 'getDialogueBubbles') return { mode: { key: 'card:mode', revision: 1, cursor: 0, length: 1, data: {} } }
      if (answers[id] === null) return new Promise((resolve, reject) => reads.push({ id, resolve, reject }))
      if (answers[id] instanceof Error) throw answers[id]
      return answers[id]
    },
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + ';createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const core = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') +
    fragment('const STAGE_SETTINGS_LOST', '// What a page that needs the stage client') + ';({bubbleStore,useBubbles,reportStageExit})', context)
  const GamePage = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePageView(') + ';TavernGamePage', context)
  const views = createStageViews({ React, ReactDOM, window, document, leases, Icon: () => null, GalStage: () => null, useGalEntryLoader: () => 'ready',
    useBubbles: core.useBubbles, settingsFailed: core.bubbleStore.failed, watchSettings: core.bubbleStore.subscribe, stageExited: core.reportStageExit,
    navigation: { galStageAvailable: available, galActive: active, galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop,
      galCoverChat: noop, galUncover: noop, galLeave: () => active.set(''), galLeaveNow: () => active.set(''), galEnter: noop } })
  const root = createRoot(document.getElementById('root'))
  const Library = ({ sessionId }) => { core.useBubbles(sessionId, true); return null }
  const show = (sessionId, retained = [], current = sessionId) => act(async () => {
    const byId = Object.fromEntries(retained.map(id => [id, { id, retainedBy: { tab: 1 } }]))
    list.set({ current, byId })
    const components = story ? [views.Host, Library] : [GamePage, views.Host, Library]
    root.render(sessionId ? React.createElement(React.Fragment, null, ...components.map(Component =>
      React.createElement(Component, { sessionId, key: Component.name }))) : null)
  })
  const stop = loader.start()
  t.after(async () => {
    await act(() => root.unmount()); views.dispose(); stop(); dom.window.close()
    for (const [key, descriptor] of Object.entries(saved)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await show('a')
  const refresh = () => window.dispatchEvent(new window.CustomEvent('dsh-tavern-data-changed'))
  return { show, exits, answers, reads, available, hold: loader.hold,
    lost: () => act(async () => { status = 'failed'; wake() }),
    enable: () => sessions.a.set(flags(true)),
    enableAndRefresh: () => act(async () => { sessions.a.set(flags(true)); refresh() }),
    refresh: () => act(async () => { refresh() }),
    surface: () => ({ pages: document.querySelectorAll('[aria-label="专属游玩页面"]').length,
      games: Object.keys(sessions).filter(id => leases.get(id)) }),
  }
}

const page = { pages: 1, games: [] }, waiting = { pages: 0, games: [] }
const borrowed = id => ({ pages: 0, games: [id] })
for (const story of [false, true]) {
  const kind = story ? 'story' : 'game'
  for (const target of ['b', '']) test(`${kind}: ${target ? 'cached disabled chat' : 'closing the chat'} releases demand without a service exit`, async t => {
    const app = await open(t, { story })
    assert.equal(app.available.get(), true)
    if (!story) assert.deepEqual(app.surface(), borrowed('a'))
    await app.show(target)
    assert.equal(app.available.get(), false)
    assert.deepEqual(app.exits, [])
  })
  test(`${kind}: losing the service while retained but not current reports once`, async t => {
    const app = await open(t, { story })
    await app.show('a', ['a', 'b'], 'b')
    await app.lost()
    await app.lost()
    assert.deepEqual(app.exits, [['stage_exit', 'a', 'service_unavailable']])
  })
}
for (const hold of [true, false]) test(`switching with ${hold ? 'workbench hold' : 'another retained stage'} does not lose the service`, async t => {
  const app = await open(t)
  const release = hold && app.hold()
  await app.show('b', hold ? [] : ['b', 'c'])
  assert.equal(app.available.get(), true)
  assert.deepEqual(app.surface(), page)
  if (hold) await act(async () => release())
  assert.deepEqual(app.exits, [])
})

test('returning to a bubbles-only cache picks up a stage enabled while away', async t => {
  const app = await open(t, { stage: false })
  assert.deepEqual(app.surface(), page)
  await app.show('c')
  assert.deepEqual(app.surface(), borrowed('c'))
  app.answers.a = settings(true)
  app.enable()
  await app.show('a')
  assert.deepEqual(app.surface(), borrowed('a'))
})

for (const code of ['REVISION_CONFLICT', 'offline']) test(`enabling the stage: ${code} leaves a usable page until recovery`, async t => {
  const app = await open(t, { stage: false })
  assert.deepEqual(app.surface(), page)
  app.answers.a = Object.assign(new Error(code), { code })
  await app.enableAndRefresh()
  const failed = app.surface()
  app.answers.a = settings(true)
  await app.refresh()
  assert.deepEqual([failed, app.surface()], [page, borrowed('a')])
})

test('an actual pending read waits without a page, then lends only to its own game', async t => {
  const app = await open(t, { pending: true })
  assert.deepEqual(app.surface(), waiting)
  const request = app.reads.at(-1)
  assert.equal(request.id, 'a')
  await act(async () => request.resolve(settings(true)))
  assert.deepEqual(app.surface(), borrowed('a'))
})

test('a late recovery after switching games cannot cover the new game', async t => {
  const app = await open(t, { stage: false })
  app.answers.a = null
  await app.enableAndRefresh()
  const request = app.reads.at(-1)
  assert.equal(request.id, 'a')
  await app.show('c')
  assert.deepEqual(app.surface(), borrowed('c'))
  await act(async () => request.resolve(settings(true)))
  assert.deepEqual(app.surface(), borrowed('c'))
})

test('a settled stage-off reply still leaves the page even when the session view already says on', async t => {
  const app = await open(t, { stage: false })
  await app.enableAndRefresh()
  assert.deepEqual(app.surface(), page)
})

test('returning to an old stage-off cache retries now; a failed read leaves only the page', async t => {
  const app = await open(t, { stage: false })
  await app.show('c')
  app.answers.a = null
  app.enable()
  await app.show('a')
  const request = app.reads.at(-1)
  assert.equal(request?.id, 'a', 'settings for the returning game must be requested again')
  await act(async () => request.reject(new Error('offline')))
  assert.deepEqual(app.surface(), page)
  app.answers.a = settings(true)
  await app.refresh()
  assert.deepEqual(app.surface(), borrowed('a'))
})
