// The stage service goes away for a moment while a game is on (its plugin reloads) and comes back: the real host's answers
// through the real client loader and settings store. A game whose card has 舞台模式 on is back on the stage as soon as the
// service is; a card with it off, a service that stays away and another game are never given a stage.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import React, { act } from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import vm from './fixtures/client-vm.mjs'
import { createPluginHost } from './fixtures/plugin-host.mjs'
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
const require = createRequire(import.meta.url)
const { createStageViews } = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/views.cjs')
const { createStageClientLoader } = require('../tavern-plugin/src/client/stage-client-loader.cjs')

const source = await readClientSource()
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const CARDS = { on: { enabled: true }, off: { dialogue: true, stage: false }, other: { enabled: true } }

// library: the side bar's 素材库 is open on this game; it reads the game's settings with or without a stage (asset-launcher.js AssetLibraryTab).
async function openGame(t, sessionId, { library = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'stage-return-')), before = process.env.DSH_HOME, fetch = globalThis.fetch
  process.env.DSH_HOME = home
  const dataRoot = join(home, 'profile-data/tavern/data'), journal = createChatJournalStore({ dataRoot, keepOpenMs: 0 })
  await createProfileDataStore({ dataRoot }).writeJson('sessions.json', Object.fromEntries(Object.keys(CARDS).map(id => [id, 'chat-' + id])))
  const host = await createPluginHost({ withTools: true })
  for (const [id, stage] of Object.entries(CARDS)) {
    host.services.get('sessions').set(id, { id, events: [] })
    const card = { name: id, first_mes: '开场。', tags: ['dsh-agent-test'], extensions: { dsh_tavern: { schemaVersion: 1, assetBindings: { boundPackIds: [] }, stage } } }
    const { card: { path } } = await host.rpc('importCard', { payload: { name: id + '.json', text: JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: card }) } })
    await journal.update('chat-' + id, () => ({ id: 'chat-' + id, _storageRevision: 1, sessionId: id, mode: 'story', cardPath: path, backgroundConfigVersion: 1,
      conversationFeaturesVersion: 1, cardDefinitionSnapshot: card, messages: [{ role: 'assistant', turn: 1, text: '开场。', sourceText: '开场。' }] }))
  }
  // The host loads its stage modules before this process gets a page's globals: they tell a browser by `window`.
  assert.equal((await host.rpc('getSession', { sessionId: 'on' })).view.stage.stage, true)
  assert.equal((await host.rpc('getStageRuntimeStatus', {})).status, 'ready')
  // Reads still under way when a test ends are waited for before the host goes.
  const reads = new Set(), ask = (...args) => { const read = host.rpc(...args); reads.add(read); read.then(() => reads.delete(read), () => reads.delete(read)); return read }
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const saved = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })

  // The core's settings store, over the host's own answers.
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document, Map, Set, Promise, setInterval: () => ({ unref() {} }), clearInterval() {},
    rpc: (method, args, id) => ask(method, { ...args, sessionId: id }),
    tavernDataChangeAffects: (event, kinds) => !event.detail?.kinds?.length || event.detail.kinds.some(kind => kinds.includes(kind)) })
  const store = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') + ';({bubbleStore,useBubbles})', context)
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + ';createTavernStageLeases()', context)

  // The client loader, over the host's lifecycle signals and session views.
  const snapshots = new Map(), viewWatchers = new Set(), stopSignals = new AbortController()
  const readView = async id => { snapshots.set(id, await ask('getSession', { sessionId: id })); for (const fn of [...viewWatchers]) fn() }
  await readView(sessionId)
  const loader = createStageClientLoader({
    sessions: { list: { getSnapshot: () => ({ current: sessionId, byId: {} }), subscribe: () => () => {} } },
    views: { getSnapshot: id => snapshots.get(id), subscribe: (_id, fn) => { viewWatchers.add(fn); return () => viewWatchers.delete(fn) }, invalidate: id => void readView(id) },
    runtime: { read: () => ask('getStageRuntimeStatus', {}), subscribe(changed) {
      const signals = host.services.get('tavernSessionSignals').follow(['plugin:dsh-tavern-stage'], stopSignals.signal)
      void (async () => { for await (const { signal } of signals) if (signal?.kind === 'plugin-lifecycle') changed(signal) })().catch(() => {})
      return () => stopSignals.abort()
    } },
    load: async () => ({ default: { apply() {} } }), install: () => ({ dispose() {} }), report() {},
  })
  const signal = value => ({ get: () => value, subscribe: () => () => {} }), noop = () => {}
  const available = { get: loader.availability.getSnapshot, subscribe: loader.availability.subscribe }
  const views = createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, GalStage: () => null, useGalEntryLoader: () => 'ready',
    useBubbles: store.useBubbles, settingsFailed: store.bubbleStore.failed, watchSettings: store.bubbleStore.subscribe,
    navigation: { galStageAvailable: available, galActive: signal(''), galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: noop, galEnter: noop } })
  const root = createRoot(document.getElementById('root'))
  let stop
  t.after(async () => {
    views.dispose(); await act(() => root.unmount()); stop?.(); stopSignals.abort()
    while (reads.size) await Promise.allSettled([...reads])
    await host.dispose(); dom.window.close()
    for (const [key, descriptor] of Object.entries(saved)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
    globalThis.fetch = fetch
    if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before
  })
  const Library = ({ id }) => { store.useBubbles(id, true); return null }
  const shell = id => act(async () => root.render(React.createElement(React.Fragment, null, React.createElement(views.Host, { sessionId: id }), library ? React.createElement(Library, { id }) : null)))
  await act(async () => { stop = loader.start() })
  await shell(sessionId)
  // Settles the host's answers; far below the store's 60 s renewal, which this page's clock never fires.
  const until = async read => { const end = Date.now() + 5000; while (Date.now() < end) { if (read()) return true; await act(() => new Promise(resolve => setTimeout(resolve, 20))) } return read() }
  return { host, leases, available, until, shell,
    onStage: id => leases.attached(id), settings: id => store.bubbleStore.get(id)?.config.stage.enabled,
    // the page reads its settings again, as on a card change or when the window is shown
    reread: () => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('dsh-tavern-data-changed', { detail: { kinds: ['cards'] } })) }),
    async away() { await act(() => host.rpc('setStageEnabled', { enabled: false })) },
    async back() { await act(() => host.rpc('setStageEnabled', { enabled: true })) } }
}

test('the service goes and comes back: the game is on the stage again', async t => {
  const game = await openGame(t, 'on')
  assert.equal(await game.until(() => game.onStage('on')), true, 'on the stage to begin with')
  await game.away()
  assert.equal(await game.until(() => !game.available.get()), true)
  assert.equal(game.onStage('on'), false, 'no stage while the service is away')
  await game.back()
  assert.equal(await game.until(() => game.onStage('on')), true)
})

test('the settings read while the service was away (素材库 open) do not keep the game off the stage', async t => {
  const game = await openGame(t, 'on', { library: true })
  assert.equal(await game.until(() => game.onStage('on')), true, 'on the stage to begin with')
  await game.away()
  await game.reread()
  assert.equal(await game.until(() => game.settings('on') === false && !game.available.get()), true, 'the host answers without a stage')
  assert.equal(game.onStage('on'), false, 'no stage while the service is away')
  await game.back()
  assert.equal(await game.until(() => game.available.get()), true, 'the service is back')
  assert.equal(await game.until(() => game.onStage('on')), true, 'the game is on the stage again')
})
test('a service that stays away gives no stage', async t => {
  const game = await openGame(t, 'on')
  assert.equal(await game.until(() => game.onStage('on')), true)
  await game.away()
  await game.reread()
  assert.equal(await game.until(() => !game.onStage('on')), true)
  await act(() => new Promise(resolve => setTimeout(resolve, 300)))
  assert.equal(game.onStage('on'), false)
})

test('a card with 舞台模式 off gets no stage before, during or after', async t => {
  const game = await openGame(t, 'off', { library: true })
  assert.equal(await game.until(() => game.settings('off') === false), true)
  assert.equal(game.onStage('off'), false)
  await game.away(); await game.reread(); await game.back(); await game.reread()
  assert.equal(await game.until(() => game.available.get()), true)
  await act(() => new Promise(resolve => setTimeout(resolve, 300)))
  assert.equal(game.onStage('off'), false)
})

test('changing games while the service is up: only the shown game holds the stage', async t => {
  const game = await openGame(t, 'on')
  assert.equal(await game.until(() => game.onStage('on')), true)
  await game.shell('other')
  assert.equal(await game.until(() => game.onStage('other')), true)
  assert.equal(game.onStage('on'), false)
  await game.shell('off')
  assert.equal(await game.until(() => game.settings('off') === false), true)
  assert.equal(game.onStage('other') || game.onStage('off'), false)
})
