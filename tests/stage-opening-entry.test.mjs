// The opening floor of a card played on the stage (it declares a page shown on entering the stage, e.g. a title page)
// carries a 进入舞台 bar, so a blank text-mode opening never reads as broken; other cards keep their opening as it is.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import React, {act} from 'react'
import * as ReactDOM from 'react-dom'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
const require = createRequire(import.meta.url)
const {createStageViews} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/views.cjs')
function signal(value) { const listeners = new Set(); return {get: () => value, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) }, set(next) { value = next; for (const fn of listeners) fn() }} }

// The host's stageLeases (plugin-extensions.js createTavernStageLeases).
function hostLeases() {
  const leases = new Map(), consumers = new Map(), watchers = new Map()
  const notify = id => { for (const fn of [...(watchers.get(id) || [])]) fn(leases.get(id) || null) }
  return {
    publish(id, lease) { leases.set(id, Object.freeze({...lease})); notify(id) },
    release(id, owner) { if (leases.get(id)?.owner !== owner) return; leases.delete(id); notify(id) },
    get: id => leases.get(id) || null,
    subscribe(id, fn) { const set = watchers.get(id) || new Set(); set.add(fn); watchers.set(id, set); return () => set.delete(fn) },
    attach(id) { consumers.set(id, (consumers.get(id) || 0) + 1); notify(id); return () => { consumers.set(id, consumers.get(id) - 1); if (!consumers.get(id)) consumers.delete(id); notify(id) } },
    attached: id => consumers.has(id)
  }
}

async function render(pages, enabled = true, {leases = null, view = 'OpeningEntry'} = {}) {
  const dom = new JSDOM('<!doctype html><div id="app"></div>', {url: 'https://example.test'}), {window} = dom, document = window.document
  const before = {window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis, {window, document, IS_REACT_ACT_ENVIRONMENT: true})
  const active = signal('')
  const navigation = {galStageAvailable: signal(true), galActive: active, galMenuRequest: {request() {}}, galEscapeLock() {}, galEnter: id => active.set(id),
    galCoverChat() {}, galUncover() {}, galLeave() {}, galLeaveNow() {}}
  const views = createStageViews({React, ReactDOM, window, document, navigation, GalStage: () => null, Icon: () => null, useGalEntryLoader: () => 'ready',
    useBubbles: () => ({cardPath: 'card', config: {enabled: enabled !== false, stage: {enabled: enabled === true}}}), usePages: () => pages, leases})
  const root = createRoot(document.getElementById('app'))
  await act(async () => root.render(React.createElement(views[view], {sessionId: 's'})))
  return {document, active, close() { views.dispose(); act(() => root.unmount()); window.close(); Object.assign(globalThis, {window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act}) }}
}

test('no bar without a stage-enter page, while the pages read, or with the stage off for the card', async () => {
  for (const [pages, enabled] of [[{pages: [{id: 'map', shortcut: 'm'}], fresh: true}, true], [null, true], [undefined, true],
    [{pages: [{id: 'title', showOn: {event: 'stage-enter'}}], fresh: true}, false]]) {
    const view = await render(pages, enabled)
    try { assert.equal(view.document.querySelector('.fork-gal-opening-entry'), null) } finally { view.close() }
  }
})

// 舞台借用: a game played on the stage stays on it while the player steps out to the chat, instead of falling back to its page.
// Only 舞台模式 in effect lends it: 对话气泡 alone ('bubbles', 舞台模式 本卡关闭) or the stage off leaves the game its page (需要舞台).
test('the stage stays the lease consumer of a game it can show, open or not; with 舞台模式 or the stage off for the card it does not', async () => {
  for (const enabled of [true, 'bubbles', false]) {
    const leases = hostLeases()
    const view = await render(null, enabled, {leases, view: 'Host'})
    try { assert.equal(leases.attached('s'), enabled === true, String(enabled)) } finally { view.close() }
    assert.equal(leases.attached('s'), false, 'unmounting the stage host lets the game have its page view back')
  }
})

test('a game borrowing the stage puts 回到舞台 on the opening floor while the stage is closed, and it enters the stage', async () => {
  const leases = hostLeases()
  const view = await render({pages: [], fresh: true}, true, {leases})
  try {
    assert.equal(view.document.querySelector('.fork-gal-opening-entry'), null, 'no game on the stage, no bar')
    await act(async () => leases.publish('s', {owner: 'werewolf', scene: {actors: [], lines: []}, props: {}}))
    const bar = view.document.querySelector('.fork-gal-opening-entry')
    assert.match(bar.textContent, /这局游戏在舞台上进行/)
    await act(async () => bar.querySelector('button').click())
    assert.equal(view.active.get(), 's')
    assert.equal(view.document.querySelector('.fork-gal-opening-entry'), null, 'gone while the stage is open')
  } finally { view.close() }
})
