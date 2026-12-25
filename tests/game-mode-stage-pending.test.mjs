// A game played on the stage never shows its page view while the stage is still on its way (a reload, a restart after a
// crash): the page's 「只能在舞台上玩」 stood there until the stage client had mounted. The page stays the way out when the stage
// is off for the card, cannot start, or has failed after it stood.
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const cell = value => {
  const watchers = new Set()
  return { get: () => value, set(next) { value = next; for (const fn of [...watchers]) fn() },
    subscribe(fn) { watchers.add(fn); return () => watchers.delete(fn) } }
}

// view: the session view as the host sends it (null: not arrived); problem: why the stage client is not coming (null: none).
async function mount(t, { view = null, problem = null } = {}) {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const session = cell(view && { view }), trouble = cell(problem)
  const registered = { owner: 'card-plugin', page: true, lobby: null, stage: { scene: () => ({ actors: [], lines: [] }), hud: null }, render: () => 'page view' }
  const context = vm.createContext({
    React, ReactDOM, Object, Array, Map, Set, Error, window: dom.window, document: dom.window.document, crypto: globalThis.crypto,
    useTavernUiExtensions: () => 0, tavernSessionSignals: { subscribe: () => () => {} }, tavernPluginBoundary: () => props => props.children,
    tavernUiExtensions: { gameModeView: () => registered }, randomId: () => 'action',
    liveTavernView: { getSnapshot: () => session.get(), subscribe: (_id, fn) => session.subscribe(fn) }, stageClientProblem: trouble,
    rpc: async () => ({ mode: { key: 'card:mode', revision: 1, cursor: 0, length: 1, data: {} } }),
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const Surface = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePage(') + '; TavernGameModeSurface', context)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await act(async () => { root.render(React.createElement(Surface, { sessionId: 's', pageHost: true })) })
  return { session, trouble, leases, page: () => Boolean(document.querySelector('[aria-label="专属游玩页面"]')) }
}
const ON = { stage: { dialogue: true, stage: true } }, OFF = { stage: { dialogue: true, stage: false } }

test('no page view between a reload and the stage', async t => {
  const game = await mount(t)
  assert.equal(game.page(), false, 'the session view has not arrived')
  await act(() => game.session.set({ view: ON }))
  assert.equal(game.page(), false, 'the stage client is loading')
  await act(() => { game.leases.attach('s') })
  assert.equal(game.page(), false)
  assert.equal(game.leases.get('s').owner, 'card-plugin', 'the stage has the game')
})

test('the stage switched off for the card: the page view', async t => {
  const game = await mount(t, { view: OFF })
  assert.equal(game.page(), true)
})

test('the stage client cannot come: the page view, and it leaves once the stage is expected again', async t => {
  const game = await mount(t, { view: ON })
  await act(() => game.trouble.set({ kind: 'error', message: 'offline' }))
  assert.equal(game.page(), true)
  await act(() => game.trouble.set(null))
  assert.equal(game.page(), false)
})

test('a stage that stood and failed gives the game its page view', async t => {
  const game = await mount(t, { view: ON })
  let detach
  await act(() => { detach = game.leases.attach('s') })
  await act(() => detach())
  assert.equal(game.page(), true)
})
