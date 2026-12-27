// A stage taken away from the game or story it was showing is one play event (stage_exit) with its reason; a player who
// leaves it is not. The real settings store, stage views, leases and reason over a host the test answers for.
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
const answer = (dialogue, stage) => ({ cardPath: 'cards/x.json', config: { enabled: dialogue, stage: { enabled: stage } } })
function signal(value) {
  const listeners = new Set()
  return { get: () => value, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, set(next) { value = next; for (const fn of [...listeners]) fn() } }
}

async function open(t, { game = true, active = 'a' } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
  const saved = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.console.error = () => {}
  const reads = [], exits = [], up = signal(true), shown = signal(active)
  let problem = null, wanted = true, broken = false
  const context = vm.createContext({ React, window: dom.window, document: dom.window.document, Map, Set, Promise, setInterval: () => ({ unref() {} }), clearInterval() {},
    rpc: () => new Promise((resolve, reject) => reads.push({ resolve, reject })), tavernDataChangeAffects: () => true,
    stageClientProblem: { get: () => problem }, stageClientLoader: { availability: { getSnapshot: up.get } }, stageWantedOf: () => wanted, liveTavernView: { getSnapshot: () => null },
    tavernPlayEvents: { emit: (type, id, fields) => exits.push([type, id, fields.reason]) } })
  const core = vm.runInContext(fragment('const bubbleStore = (function', '// A chunk can change the words') + fragment('const STAGE_SETTINGS_LOST', '// What a page that needs the stage client') + ';({bubbleStore,useBubbles,reportStageExit})', context)
  const leases = vm.runInContext(fragment('function createTavernStageLeases()', 'const tavernStageLeases') + ';createTavernStageLeases()', context)
  const noop = () => {}
  const views = createStageViews({ React, ReactDOM, window: dom.window, document: dom.window.document, leases, Icon: () => null, useGalEntryLoader: () => 'ready',
    GalStage() { if (broken) throw new Error('stage broke'); return null }, stageExited: core.reportStageExit,
    useBubbles: core.useBubbles, settingsFailed: core.bubbleStore.failed, watchSettings: core.bubbleStore.subscribe,
    navigation: { galStageAvailable: up, galActive: shown, galMenuRequest: { request: noop }, galEscapeLock: noop, galHandoverEnd: noop, galCoverChat: noop, galUncover: noop, galLeave: () => shown.set(''), galEnter: noop } })
  const root = createRoot(document.getElementById('root'), { onCaughtError() {} })
  const render = sessionId => act(async () => root.render(sessionId ? React.createElement(views.Host, { sessionId }) : null))
  t.after(async () => {
    await act(() => root.unmount()); views.dispose(); dom.window.close()
    for (const [key, descriptor] of Object.entries(saved)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  await render('a')
  await act(async () => reads.at(-1).resolve(answer(true, true)))
  if (game) await act(async () => leases.publish('a', { owner: 'card', scene: {}, props: {} }))
  const reread = settle => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('dsh-tavern-data-changed')); settle(reads.at(-1)) })
  // Another reader asks again as soon as the settings are gone, before the stage has left.
  const askAgain = () => { const stop = core.bubbleStore.subscribe(() => { stop(); core.bubbleStore.load('a', true) }) }
  return { exits, render, leases, askAgain, leave: () => act(async () => shown.set('')),
    answers: (dialogue, stage) => reread(read => read.resolve(answer(dialogue, stage))),
    fails: code => reread(read => read.reject(Object.assign(new Error('SECRET'), { code }))),
    break: () => { broken = true; return reread(read => read.resolve(answer(true, true))) },
    serviceGoes: ({ unmounts = false, state = null } = {}) => act(async () => { problem = state; up.set(false); if (unmounts) root.render(null) }),
    turnedOff: () => act(async () => { wanted = false; up.set(false) }) }
}
const exit = reason => [['stage_exit', 'a', reason]]

test('settings that say off are one exit, however often they are read again', async t => {
  const game = await open(t)
  await game.answers(true, true)
  assert.deepEqual(game.exits, [])
  await game.answers(false, false)
  await game.answers(false, false)
  assert.deepEqual(game.exits, exit('settings_off'))
})

test('a game loses its stage when only 舞台模式 goes off, though 对话气泡 keeps the stage open', async t => {
  const game = await open(t)
  await game.answers(true, false)
  assert.deepEqual(game.exits, exit('settings_off'))
})

test('a story keeps its stage when only 舞台模式 goes off', async t => {
  const story = await open(t, { game: false })
  await story.answers(true, false)
  assert.deepEqual(story.exits, [])
})

for (const [code, reason] of [['FORBIDDEN', 'revoked'], ['ASSET_LIBRARY_UNAVAILABLE', 'assets_unavailable'], ['CONSUMER_UNAVAILABLE', 'assets_unavailable']]) {
  test(`settings lost to ${code} are an exit for ${reason}`, async t => {
    const game = await open(t)
    await game.fails(code)
    assert.deepEqual(game.exits, exit(reason))
  })

  test(`${code} stays the reason when another reader asks again at once`, async t => {
    const game = await open(t)
    game.askAgain()
    await game.fails(code)
    assert.deepEqual(game.exits, exit(reason))
    await game.answers(true, true)
    await act(async () => game.leases.publish('a', { owner: 'card', scene: {}, props: {} }))
    await game.answers(false, false)
    assert.deepEqual(game.exits, [...exit(reason), ...exit('settings_off')], 'a good read clears it')
  })
}

test('a read that only failed takes nothing away and is no exit', async t => {
  const game = await open(t)
  await game.fails('REVISION_CONFLICT')
  await game.fails(undefined)
  assert.deepEqual(game.exits, [])
})

for (const [name, how] of [['its views are told first', {}], ['its views go with it', { unmounts: true }], ['its plugin is off', { unmounts: true, state: { kind: 'off' } }]]) {
  test('the stage service going away is one exit: ' + name, async t => {
    const game = await open(t)
    await game.serviceGoes(how)
    await game.render(null)
    assert.deepEqual(game.exits, exit('service_unavailable'))
  })
}

test('a card whose stage the host turned off takes the client down: that is the setting, not the service', async t => {
  const game = await open(t)
  await game.turnedOff()
  assert.deepEqual(game.exits, exit('settings_off'))
})

test('a stage that throws is one exit for render_error', async t => {
  const game = await open(t, { game: false })
  await game.break()
  assert.deepEqual(game.exits, exit('render_error'))
})

test('a story the player left is not shown any more: nothing is an exit', async t => {
  const story = await open(t, { game: false })
  await story.leave()
  await story.answers(false, false)
  assert.deepEqual(story.exits, [])
})

test('leaving a game, ending it or going to another chat is no exit', async t => {
  const game = await open(t)
  await game.leave()
  await act(async () => game.leases.release('a', 'card'))
  await game.render('b')
  await game.render(null)
  assert.deepEqual(game.exits, [])
})
