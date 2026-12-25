// What one game's stage did says nothing about the next one shown, nor about the same game entered again: the real game
// page, leases, stage views and settings store, over a host whose answers the test gives. A game is never left with neither
// the stage nor its page.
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
const settings = stage => ({ cardPath: 'card', config: { enabled: stage, stage: { enabled: stage } } })

// answers: per session, what a settings read gets now (true / false: 舞台模式; an Error: the read fails; null: no answer yet).
async function open(t, { answers = { a: true, b: true }, wanted = true, up = true } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.console.error = () => {}
  const noop = () => {}, none = () => noop, view = cell({ view: { stage: { stage: wanted } } }), available = cell(up), active = cell(''), broken = { a: false, b: false }
  const registered = { owner: 'card-plugin', page: true, lobby: null, stage: { scene: () => ({ actors: [], lines: [] }), hud: null }, render: () => 'page view' }
  const context = vm.createContext({
    React, ReactDOM, Object, Array, Map, Set, Error, Promise, String, window: dom.window, document: dom.window.document, crypto: globalThis.crypto,
    setInterval: () => ({ unref: noop }), clearInterval: noop, tavernDataChangeAffects: () => true,
    useTavernUiExtensions: () => 0, tavernSessionSignals: { subscribe: none }, tavernPluginBoundary: () => props => props.children,
    tavernUiExtensions: { gameModeView: () => registered }, randomId: () => 'action',
    liveTavernView: { getSnapshot: view.get, subscribe: (_id, fn) => view.subscribe(fn) }, stageClientProblem: cell(null),
    rpc: async (method, _args, id) => {
      if (method !== 'getDialogueBubbles') return { mode: { key: 'card:mode', revision: 1, cursor: 0, length: 1, data: {} } }
      if (answers[id] === null) return new Promise(noop)
      if (answers[id] instanceof Error) throw answers[id]
      return settings(answers[id])
    },
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const { bubbleStore, useBubbles } = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') + ';({bubbleStore,useBubbles})', context)
  const GamePage = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePageView(') + '; TavernGamePage', context)
  const views = createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, useBubbles, settingsFailed: bubbleStore.failed, watchSettings: bubbleStore.subscribe,
    GalStage: ({ sessionId }) => { if (broken[sessionId]) throw new Error('stage failed'); return null },
    useGalEntryLoader: () => 'ready',
    navigation: { galStageAvailable: available, galActive: active, galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: () => active.set(''), galLeaveNow: () => active.set(''), galEnter: noop } })
  const root = createRoot(document.getElementById('root'), { onCaughtError: noop })
  // The side bar's 素材库 reads the shown game's settings with or without a stage.
  const Library = ({ id }) => { useBubbles(id, true); return null }
  const show = id => act(async () => { root.render(React.createElement(React.Fragment, null, React.createElement(GamePage, { sessionId: id }), React.createElement(views.Host, { sessionId: id }), React.createElement(Library, { id }))) })
  t.after(async () => {
    views.dispose()
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const page = () => Boolean(document.querySelector('[aria-label="专属游玩页面"]'))
  return { answers, broken, leases, show, page, shown: id => page() ? 'page' : leases.attached(id) ? 'stage' : 'nothing',
    enter: id => act(async () => active.set(id)),
    // the service as the page sees it: the stage client and the session view follow it together
    service: value => act(async () => { view.set({ view: { stage: { stage: value } } }); available.set(value) }),
    press: text => act(async () => [...document.querySelectorAll('button')].find(button => button.textContent.includes(text)).click()),
    reread: () => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('dsh-tavern-data-changed')) }) }
}

test('a stage that stood for one game leaves no page over the next, nor over the same game entered again', async t => {
  const game = await open(t, { answers: { a: true, b: null } })
  await game.show('a')
  assert.equal(game.shown('a'), 'stage')
  await game.show('b')
  assert.equal(game.page(), false, 'the next game waits for its own stage')
  game.answers.b = true
  await game.reread()
  assert.equal(game.shown('b'), 'stage')
  await game.show('a')
  assert.equal(game.shown('a'), 'stage')
})

test('a stage that failed for one game does not refuse the next, and takes the first again when it is entered again', async t => {
  const game = await open(t)
  await game.show('a')
  game.broken.a = true
  await game.enter('a')
  assert.equal(game.shown('a'), 'page')
  await game.show('b')
  assert.equal(game.shown('b'), 'stage')
  game.broken.a = false
  await game.enter('')
  await game.show('a')
  assert.equal(game.shown('a'), 'stage')
  assert.equal(game.leases.refused('a'), false)
})

test('returning to the chat from a failed stage lets it take the game again', async t => {
  const game = await open(t)
  await game.show('a')
  game.broken.a = true
  await game.enter('a')
  assert.equal(game.shown('a'), 'page')
  game.broken.a = false
  await game.press('返回普通聊天')
  assert.equal(game.shown('a'), 'stage')
})

test('a stage that fails every time gives the page every time', async t => {
  const game = await open(t)
  await game.show('a')
  game.broken.a = true
  for (let i = 0; i < 2; i++) {
    await game.enter('a')
    assert.equal(game.shown('a'), 'page')
    await game.press('返回普通聊天')
  }
  await game.enter('a')
  assert.equal(game.shown('a'), 'page')
})

test('a card with 舞台模式 off has its page, entered once or again', async t => {
  const game = await open(t, { answers: { a: false, b: true }, wanted: false })
  await game.show('a')
  assert.equal(game.shown('a'), 'page')
  await game.show('b')
  await game.show('a')
  assert.equal(game.shown('a'), 'page')
})

test('settings that fail to read: the page, and the stage once a read brings them', async t => {
  const game = await open(t, { answers: { a: new Error('offline'), b: true } })
  await game.show('a')
  assert.equal(game.shown('a'), 'page')
  game.answers.a = true
  await game.reread()
  assert.equal(game.shown('a'), 'stage')
})

test('the service returns but the settings cannot be read again: the page, not an empty screen', async t => {
  const game = await open(t, { answers: { a: false, b: true }, wanted: false, up: false })
  await game.show('a')
  assert.equal(game.shown('a'), 'page', 'opened while the service is away')
  game.answers.a = new Error('offline')
  await game.service(true)
  assert.equal(game.shown('a'), 'page')
  await game.reread()
  assert.equal(game.shown('a'), 'page', 'as long as it cannot be read')
  game.answers.a = true
  await game.reread()
  assert.equal(game.shown('a'), 'stage')
})
