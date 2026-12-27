// A settings read that met a write (REVISION_CONFLICT: the pack or prompt changed while it was read) says "read again", not
// "the stage is off": the game being played keeps its stage. The real settings store and stage views over a host whose
// answers the test releases one at a time.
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

async function openGame(t) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const saved = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const reads = []
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document, Map, Set, Promise, setInterval: () => ({ unref() {} }), clearInterval() {},
    rpc: () => new Promise((resolve, reject) => reads.push({ resolve, reject })), tavernDataChangeAffects: () => true })
  const { bubbleStore, useBubbles } = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') + ';({bubbleStore,useBubbles})', context)
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + ';createTavernStageLeases()', context)
  const noop = () => {}, still = value => ({ get: () => value, subscribe: () => noop })
  const views = createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, GalStage: () => null, useGalEntryLoader: () => 'ready',
    useBubbles, settingsFailed: bubbleStore.failed, watchSettings: bubbleStore.subscribe,
    navigation: { galStageAvailable: still(true), galActive: still(''), galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: noop, galEnter: noop } })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount()); views.dispose(); dom.window.close()
    for (const [key, descriptor] of Object.entries(saved)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await act(async () => root.render(React.createElement(views.Host, { sessionId: 'a' })))
  return { reads, onStage: () => leases.attached('a'), refused: () => leases.refused('a'),
    reply: (index, stage) => act(async () => reads[index].resolve(answer(stage))),
    conflict: index => act(async () => reads[index].reject(Object.assign(new Error('Pack changed during validation'), { code: 'REVISION_CONFLICT' }))),
    refresh: () => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('dsh-tavern-data-changed')) }) }
}

test('a settings read that met a write leaves the game on its stage, and the next read still counts', async t => {
  const game = await openGame(t)
  await game.reply(0, true)
  assert.equal(game.onStage(), true)
  await game.refresh()
  await game.conflict(1)
  assert.equal(game.onStage(), true, 'one conflicting read does not take the stage away')
  assert.equal(game.refused(), false)
  await game.refresh()
  await game.reply(2, false)
  assert.equal(game.onStage(), false, 'settings really turned off still end it')
})

test('a stage with no settings yet is refused by a conflicting read, and taken on the next good one', async t => {
  const game = await openGame(t)
  await game.conflict(0)
  assert.equal(game.onStage(), false)
  assert.equal(game.refused(), true)
  await game.refresh()
  await game.reply(1, true)
  assert.equal(game.onStage(), true)
  assert.equal(game.refused(), false)
})
