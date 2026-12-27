// A stage client that is here but cannot take the game says so (stageLeases.refuse), and the game shows its page view
// instead of waiting for it: the stage failed before it ever attached, or its settings cannot be read.
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import React, { act } from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { createRequire } from 'node:module'
const { createStageViews } = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/views.cjs')

const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const cell = value => {
  const watchers = new Set()
  return { get: () => value, set(next) { value = next; for (const fn of [...watchers]) fn() }, subscribe(fn) { watchers.add(fn); return () => watchers.delete(fn) } }
}

async function mount(t, { settings, failed = false, active = '', broken = false }) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.console.error = () => {}
  const stageView = { view: { stage: { dialogue: true, stage: true } } }
  const registered = { owner: 'card-plugin', page: true, lobby: null, stage: { scene: () => ({ actors: [], lines: [] }), hud: null }, render: () => 'page view' }
  const none = () => () => {}
  const context = vm.createContext({
    React, ReactDOM, Object, Array, Map, Set, Error, window: dom.window, document: dom.window.document, crypto: globalThis.crypto,
    useTavernUiExtensions: () => 0, tavernSessionSignals: { subscribe: none }, tavernPluginBoundary: () => props => props.children,
    tavernUiExtensions: { gameModeView: () => registered }, randomId: () => 'action',
    liveTavernView: { getSnapshot: () => stageView, subscribe: none }, stageClientProblem: { get: () => null, subscribe: none },
    rpc: async () => ({ mode: { key: 'card:mode', revision: 1, cursor: 0, length: 1, data: {} } }),
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const Surface = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePage(') + '; TavernGameModeSurface', context)
  const data = cell(settings), unreadable = cell(failed), current = cell(active), noop = () => {}
  const views = createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, GalStage: () => null,
    navigation: { galStageAvailable: cell(true), galActive: current, galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: noop, galLeaveNow: () => current.set(''), galEnter: noop },
    useBubbles: () => React.useSyncExternalStore(data.subscribe, data.get), settingsFailed: () => unreadable.get(), watchSettings: unreadable.subscribe,
    useGalEntryLoader: () => { if (broken) throw new Error('loader failed'); return 'ready' } })
  const root = createRoot(document.getElementById('root'), { onCaughtError: noop })
  t.after(async () => {
    views.dispose()
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await act(async () => { root.render(React.createElement(React.Fragment, null, React.createElement(Surface, { sessionId: 's', pageHost: true }), React.createElement(views.Host, { sessionId: 's' }))) })
  return { data, unreadable, leases, page: () => Boolean(document.querySelector('[aria-label="专属游玩页面"]')) }
}
const ON = { cardPath: 'card', config: { enabled: true, stage: { enabled: true } } }

test('a stage that fails before it takes the game: the page view', async t => {
  const game = await mount(t, { settings: ON, active: 's', broken: true })
  assert.equal(game.leases.attached('s'), false)
  assert.equal(game.page(), true)
})

test('stage settings that cannot be read: the page view, until a later read brings them', async t => {
  const game = await mount(t, { settings: null })
  assert.equal(game.page(), false, 'still being read')
  await act(() => game.unreadable.set(true))
  assert.equal(game.page(), true)
  await act(() => { game.unreadable.set(false); game.data.set(ON) })
  assert.equal(game.page(), false)
  assert.equal(game.leases.get('s').owner, 'card-plugin')
})
