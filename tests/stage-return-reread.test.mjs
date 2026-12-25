// How often the settings are read again when the stage service returns, and whose answer counts: the real settings store
// and stage views over a host whose answers the test releases one at a time.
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
const answer = stage => ({ cardPath: 'cards/x.json', config: { enabled: stage, stage: { enabled: stage } } })

async function open(t) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const saved = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const reads = []
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document, Map, Set, Promise, setInterval: () => ({ unref() {} }), clearInterval() {},
    rpc: (_method, _args, id) => new Promise((resolve, reject) => reads.push({ id, resolve, reject })), tavernDataChangeAffects: () => true })
  const { bubbleStore, useBubbles } = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') + ';({bubbleStore,useBubbles})', context)
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + ';createTavernStageLeases()', context)
  const watchers = new Set(), noop = () => {}, still = value => ({ get: () => value, subscribe: () => noop })
  let up = false, session = 'a', views = null
  // The stage client goes with its service, views and all, and a new one comes with it.
  const build = () => createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, GalStage: () => null, useGalEntryLoader: () => 'ready',
    useBubbles, settingsFailed: bubbleStore.failed, watchSettings: bubbleStore.subscribe,
    navigation: { galStageAvailable: { get: () => up, subscribe: fn => { watchers.add(fn); return () => watchers.delete(fn) } }, galActive: still(''), galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: noop, galEnter: noop } })
  const root = createRoot(document.getElementById('root'))
  const Library = ({ id }) => { useBubbles(id, true); return null }
  const render = () => act(async () => root.render(React.createElement(React.Fragment, null, views && React.createElement(views.Host, { sessionId: session }), React.createElement(Library, { id: session }))))
  t.after(async () => {
    await act(() => root.unmount()); views?.dispose(); dom.window.close()
    for (const [key, descriptor] of Object.entries(saved)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await render()
  return { reads, onStage: id => leases.attached(id), refused: id => leases.refused(id),
    reply: (index, stage) => act(async () => reads[index].resolve(answer(stage))),
    fail: (index, code) => act(async () => reads[index].reject(Object.assign(new Error('offline'), { code }))),
    refresh: () => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('dsh-tavern-data-changed')) }),
    async service(next) { const old = views; up = next; views = next ? build() : null; await render(); old?.dispose() },
    show(id) { session = id; return render() } }
}

test('off settings from before the service came back are read once more, by all its views together', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  assert.equal(game.reads.length, 2)
  await game.reply(1, true)
  assert.equal(game.onStage('a'), true)
  assert.equal(game.reads.length, 2, 'nothing more to read')
})

test('settings already on are not read again', async t => {
  const game = await open(t)
  await game.reply(0, true)
  await game.service(true)
  assert.equal(game.onStage('a'), true)
  assert.equal(game.reads.length, 1)
})

test('a card that is really off is asked once per return, never in a loop', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  await game.reply(1, false)
  assert.equal(game.reads.length, 2)
  assert.equal(game.onStage('a'), false)
  await game.service(false)
  assert.equal(game.reads.length, 2, 'going away asks nothing')
  await game.service(true)
  assert.equal(game.reads.length, 3)
})

test('an answer asked for before the return and arriving after it does not decide', async t => {
  const game = await open(t)
  await game.service(true)
  assert.equal(game.reads.length, 1, 'the read under way is not doubled')
  await game.reply(0, false)
  assert.equal(game.reads.length, 2)
  await game.reply(1, true)
  assert.equal(game.onStage('a'), true)
})

test('an older read answered after the newer one is dropped', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.refresh()
  await game.service(true)
  await game.refresh()
  assert.equal(game.reads.length, 3)
  await game.reply(2, true)
  await game.reply(1, false)
  assert.equal(game.onStage('a'), true)
  assert.equal(game.reads.length, 3)
})

test('settings read as the service was going, before the page knew, are read again on its return', async t => {
  const game = await open(t)
  await game.reply(0, true)
  await game.service(true)
  await game.refresh()
  await game.reply(1, false)
  assert.equal(game.onStage('a'), false)
  await game.service(false)
  await game.service(true)
  assert.equal(game.reads.length, 3)
  await game.reply(2, true)
  assert.equal(game.onStage('a'), true)
})

test('changing games during the read: a late answer for the old game leaves the shown one alone', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  await game.show('b')
  assert.deepEqual(game.reads.map(read => read.id), ['a', 'a', 'b'])
  await game.reply(2, false)
  await game.reply(1, true)
  assert.equal(game.onStage('a') || game.onStage('b'), false)
  assert.equal(game.reads.length, 3)
})

test('a failed second read is not retried at once', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  await game.fail(1)
  assert.equal(game.reads.length, 2)
  assert.equal(game.onStage('a'), false)
})

test('off settings from before the return that cannot be read again count as unread, however often that fails', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  assert.equal(game.refused('a'), false, 'still being read')
  await game.fail(1)
  assert.equal(game.refused('a'), true)
  await game.refresh()
  await game.fail(2)
  assert.equal(game.refused('a'), true)
  assert.equal(game.reads.length, 3, 'one read per renewal')
  await game.refresh()
  await game.reply(3, true)
  assert.equal(game.onStage('a'), true)
  assert.equal(game.refused('a'), false)
})

test('a read from before the return that fails after it counts too', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.refresh()
  await game.service(true)
  await game.fail(1)
  assert.equal(game.refused('a'), true)
})

test('a failed renewal leaves good settings alone: on, or off as read with the stage here', async t => {
  const game = await open(t)
  await game.reply(0, true)
  await game.service(true)
  await game.refresh()
  await game.fail(1)
  assert.equal(game.onStage('a'), true)
  await game.refresh()
  await game.reply(2, false)
  await game.refresh()
  await game.fail(3)
  assert.equal(game.onStage('a') || game.refused('a'), false)
  assert.equal(game.reads.length, 4)
})

test('a late failure for the game left behind refuses only its own', async t => {
  const game = await open(t)
  await game.reply(0, false)
  await game.service(true)
  await game.show('b')
  await game.fail(1)
  await game.reply(2, true)
  assert.equal(game.onStage('b'), true)
  assert.equal(game.refused('b'), false)
})

test('settings taken back by the host are not asked for again at once, and are on the next renewal', async t => {
  const game = await open(t)
  await game.reply(0, true)
  await game.service(true)
  await game.refresh()
  await game.fail(1, 'FORBIDDEN')
  assert.equal(game.onStage('a'), false)
  assert.equal(game.refused('a'), true)
  assert.equal(game.reads.length, 2)
  await game.refresh()
  await game.reply(2, true)
  assert.equal(game.onStage('a'), true)
})

test('a read that failed while no stage was here does not refuse the stage that comes: it reads for itself', async t => {
  const game = await open(t)
  await game.fail(0)
  await game.service(true)
  assert.equal(game.reads.length, 2)
  assert.equal(game.refused('a'), false, 'its own read is still under way')
  await game.reply(1, true)
  assert.equal(game.onStage('a'), true)
})

test('a first read from before the stage that fails after it came refuses it', async t => {
  const game = await open(t)
  await game.service(true)
  await game.fail(0)
  assert.equal(game.refused('a'), true)
})
