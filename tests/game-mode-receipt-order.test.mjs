// A game's answer to an action is the game after it. The server tells the page that the game changed (a signal) before it
// answers the action, so the answer always lands after that signal and while the view read it started is still out. The
// surfaces a card drives the game from must show the answered game as soon as the action resolves: a card that offers the
// next move on resolve would otherwise offer the move it just made again (the box flashing back, a second submission).
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRequire } from 'node:module'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
const { createStageStatusPanel } = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/status-panel.cjs')

const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)) }

// One game on one session, leased on the stage by a minimal card: it offers the turn in data.turn unless its answer is still
// out, and lets go of the turn when the answer resolves (what a card does when the game accepted the move).
async function stagedGame(t) {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let root
  t.after(async () => {
    if (root) await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const game = { key: 'card:duel', revision: 3, cursor: 0, length: 1, busy: false, data: { turn: 1 } }
  const committed = () => ({ ...game, data: { turn: 2 }, revision: 4, cursor: 1, length: 2 })
  const reads = []
  let changed = null, held = null
  const card = { pending: false, offered: [] }
  const scene = props => {
    const turn = card.pending ? null : props.data.turn
    card.offered.push(turn)
    return { actors: [], lines: [], turn }
  }
  const view = { owner: 'card', page: true, stage: { scene, hud: () => null }, render: () => null, lobby: null }
  const context = vm.createContext({
    liveTavernView: { getSnapshot: () => null, subscribe: () => () => {} }, stageClientProblem: { get: () => null, subscribe: () => () => {} },
    React, ReactDOM, Object, Array, Map, Set, Error, Promise, window: dom.window, document: dom.window.document,
    useTavernUiExtensions: () => 0,
    tavernSessionSignals: { subscribe: (_session, kind, fn) => { if (kind === 'plugin-state:@tavern:game-mode') changed = fn; return () => {} } },
    tavernPluginBoundary: () => props => props.children,
    tavernUiExtensions: { gameModeView: key => key === game.key ? view : null }, randomId: () => 'action',
    rpc: async (_, args) => {
      if (args.op === 'view') {
        // the first read answers at once; later reads stay out until the test lets them land
        if (!reads.length) { reads.push(null); return { mode: { ...game } } }
        held = Promise.withResolvers(); reads.push(held)
        return held.promise
      }
      if (args.op === 'advance') {
        // the server writes the node, tells the session the game changed, then answers with the game after the action
        changed()
        return { mode: committed() }
      }
      return {}
    }
  })
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + '; createTavernStageLeases()', context)
  context.tavernStageLeases = leases
  const Surface = vm.runInContext(fragment('function TavernGameModeSurface(props)', 'function TavernGamePage(') + '; TavernGameModeSurface', context)
  root = createRoot(document.getElementById('root'))
  await act(() => root.render(React.createElement(Surface, { sessionId: 's', pageHost: true })))
  await act(() => leases.attach('s'))
  assert.equal(leases.get('s').props.revision, 3)
  return { leases, card, reads, committed, landRead: value => act(async () => { held.resolve(value); await settle() }) }
}

test('the stage scene and lease show the answered game as soon as the action resolves, before the view read lands', async t => {
  const { leases, card, reads, landRead } = await stagedGame(t)
  assert.deepEqual(card.offered.at(-1), 1)
  const lease = leases.get('s'), before = card.offered.length
  let ok
  await act(async () => {
    card.pending = true; lease.props.invalidate()
    ok = await lease.props.advance({ pick: 'left' })
    // the card lets go of the answered turn and asks for its scene again
    card.pending = false; leases.get('s').props.invalidate()
  })
  assert.equal(ok, true)
  assert.equal(reads.length, 2, 'the signal started a view read that is still out')
  const after = card.offered.slice(before).filter(turn => turn !== null)
  assert.deepEqual(after, [2], 'once the turn is let go the scene offers only the next turn, never the answered one again')
  for (const surface of [leases.get('s').props, leases.get('s').game]) {
    assert.equal(surface.revision, 4)
    assert.deepEqual({ ...surface.data }, { turn: 2 })
  }
  // A read the signal started while the node was still being written reports the game before it: the answer stays.
  await landRead({ mode: { key: 'card:duel', revision: 3, cursor: 0, length: 1, busy: true, data: { turn: 1 } } })
  assert.equal(leases.get('s').game.revision, 4, 'an older read never takes the answered game back')
  assert.notEqual(card.offered.at(-1), 1)
})

test('a read after the answer with the same game is taken as it is (a director record lands on the node)', async t => {
  const { leases, committed, landRead } = await stagedGame(t)
  await act(async () => { await leases.get('s').game.advance({ pick: 'right' }) })
  assert.equal(leases.get('s').game.revision, 4)
  await landRead({ mode: { ...committed(), stage: { scene: 'dusk' } } })
  assert.equal(leases.get('s').game.revision, 4)
  assert.deepEqual({ ...leases.get('s').props.data }, { turn: 2 })
})

// The card's own page (DshCardPage, a frame): advance resolves only after game() already reads the answered game.
test('a card page reads the answered game when its advance resolves', async t => {
  const { leases } = await stagedGame(t)
  const frames = [], lifecycles = [], messageListeners = new Set()
  const document = { createElement: () => {
    const contentWindow = { posted: [], postMessage(message) { contentWindow.posted.push(message) }, addEventListener() {} }
    const frame = { isConnected: false, contentWindow, style: {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
      addEventListener() {}, remove() { frame.isConnected = false } }
    frames.push(frame)
    return frame
  } }
  const page = { id: 'board', label: '对局', size: 'window', html: '<p>对局</p>', figures: [], card: { name: '对决' }, preload: [], data: { ledger: {} } }
  const panels = createStageStatusPanel({ React: {}, document, leases,
    window: { console, getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener: (type, fn) => { if (type === 'message') messageListeners.add(fn) },
      removeEventListener: (type, fn) => { if (type === 'message') messageListeners.delete(fn) } },
    rpc: (method, args) => method === 'readCardPage' ? Promise.resolve({ ok: true, page: args.withHtml ? page : { ...page, html: undefined } })
      : Promise.reject(new Error('unexpected ' + method)),
    signals: { subscribe: () => () => {} }, themeTokens: () => ({}), packService: () => null, fillInput() {},
    createCardFrame: props => {
      const lifecycle = { props }
      const descriptor = { token: 'doc-' + lifecycles.length, html: '<!doctype html>' + props.content, trustedCardMode: true, ref() {} }
      Object.assign(lifecycle, { update() {}, snapshot: () => ({ visibleDocument: descriptor, pendingDocument: null, height: 0 }), start: () => () => {} })
      lifecycles.push(lifecycle)
      return lifecycle
    } })
  const opened = panels.open({ sessionId: 's', page: 'board', trustedCardMode: true, host: () => ({ appendChild: frame => { frame.isConnected = true } }),
    onClose() {}, onState() {}, onAction() {} })
  t.after(() => opened.dispose())
  await settle()
  // the page's own document: its parent is the host, posts both ways are messages
  const frame = frames[0], listeners = []
  const script = /<script data-dsh-card-page>([\s\S]*?)<\/script>/.exec(lifecycles[0].props.content)[1]
  const parent = { postMessage: data => { for (const fn of [...messageListeners]) fn({ source: frame.contentWindow, data }) } }
  const pageContext = vm.createContext({ parent, console, setTimeout, performance, URL, addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn) } })
  pageContext.window = pageContext
  const posted = frame.contentWindow.postMessage
  frame.contentWindow.postMessage = message => { posted(message); for (const fn of listeners) fn({ source: parent, data: message }) }
  vm.runInContext(script, pageContext)
  const api = pageContext.window.DshCardPage
  assert.equal(api.game().revision, 3)
  let seen
  await act(async () => {
    assert.equal(await api.advance({ pick: 'left' }), true)
    seen = api.game()
  })
  assert.equal(seen.revision, 4, 'game() already reads the answered game when advance resolves')
  assert.deepEqual(JSON.parse(JSON.stringify(seen.data)), { turn: 2 })
})
