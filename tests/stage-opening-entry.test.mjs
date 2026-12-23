// The opening floor of a card played on the stage (it declares a page shown on entering the stage, e.g. a title page, or a
// game borrows the stage) is the card's opening panel: its cover, its name, the greeting itself, one 进入舞台 / 回到舞台
// button and, when the card has creator notes, 阅读介绍 that unfolds them as Markdown. The panel reads only the card's
// standard fields. Every other opening floor shows its greeting as it is.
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

const CARD = {name: '狼人杀', cover: '/api/dsh-tavern/card-image?path=werewolf.json', notes: '## 特色\n- **程序裁判**'}
const TITLE_PAGE = {pages: [{id: 'title', showOn: {event: 'stage-enter'}}], fresh: true}
// The host's Markdown (MarkdownText): stands in as a marked block holding the source.
const Markdown = props => React.createElement('div', {'data-markdown': ''}, props.text)

async function render(pages, enabled = true, {leases = null, view = 'OpeningEntry', card = CARD, greeting = '欢迎游玩狼人杀！'} = {}) {
  const dom = new JSDOM('<!doctype html><div id="app"></div>', {url: 'https://example.test'}), {window} = dom, document = window.document
  const before = {window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis, {window, document, IS_REACT_ACT_ENVIRONMENT: true})
  const active = signal('')
  const navigation = {galStageAvailable: signal(true), galActive: active, galMenuRequest: {request() {}}, galEscapeLock() {}, galEnter: id => active.set(id),
    galCoverChat() {}, galUncover() {}, galLeave() {}, galLeaveNow() {}}
  const views = createStageViews({React, ReactDOM, window, document, navigation, GalStage: () => null, Icon: () => null, useGalEntryLoader: () => 'ready', Markdown,
    useBubbles: () => ({cardPath: 'card', config: {enabled: enabled !== false, stage: {enabled: enabled === true}}}), usePages: () => pages, leases})
  const root = createRoot(document.getElementById('app'))
  const children = React.createElement('p', {className: 'greeting'}, greeting)
  await act(async () => root.render(React.createElement(views[view], {sessionId: 's', card}, view === 'OpeningEntry' ? children : null)))
  const panel = () => document.querySelector('.fork-gal-opening-entry')
  const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label) || null
  return {document, active, panel, button, close() { views.dispose(); act(() => root.unmount()); window.close(); Object.assign(globalThis, {window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act}) }}
}

test('without a stage-enter page or a game on the stage, or with the stage off for the card, the greeting shows as it is', async () => {
  for (const [pages, enabled] of [[{pages: [{id: 'map', shortcut: 'm'}], fresh: true}, true], [null, true], [undefined, true], [TITLE_PAGE, false]]) {
    const view = await render(pages, enabled)
    try {
      assert.equal(view.panel(), null, 'no panel')
      assert.equal(view.document.querySelector('.greeting')?.textContent, '欢迎游玩狼人杀！', 'the greeting itself is still there')
      assert.equal(view.document.querySelectorAll('button').length, 0)
    } finally { view.close() }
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

test('a card with a title page opens in a panel: cover, name, the greeting inside and one 进入舞台 that enters the stage', async () => {
  const view = await render(TITLE_PAGE)
  try {
    const panel = view.panel()
    assert.ok(panel, 'the opening floor is the panel')
    assert.equal(panel.querySelector('h2')?.textContent, '狼人杀')
    assert.equal(panel.querySelector('img')?.getAttribute('src'), CARD.cover)
    assert.equal(panel.querySelector('.greeting')?.textContent, '欢迎游玩狼人杀！', 'the greeting is inside the panel')
    assert.equal(view.document.querySelectorAll('.greeting').length, 1, 'and only once')
    const enter = view.button('进入舞台')
    assert.ok(enter && panel.contains(enter))
    await act(async () => enter.click())
    assert.equal(view.active.get(), 's')
    assert.equal(view.panel(), null, 'no panel while the stage is open')
    assert.equal(view.document.querySelector('.greeting')?.textContent, '欢迎游玩狼人杀！', 'the greeting stays behind the stage')
  } finally { view.close() }
})

test('a game borrowing the stage turns the opening floor into the panel with 回到舞台, which enters the stage', async () => {
  const leases = hostLeases()
  const view = await render({pages: [], fresh: true}, true, {leases})
  try {
    assert.equal(view.panel(), null, 'no game on the stage, no panel')
    assert.ok(view.document.querySelector('.greeting'))
    await act(async () => leases.publish('s', {owner: 'werewolf', scene: {actors: [], lines: []}, props: {}}))
    assert.ok(view.panel())
    assert.ok(view.panel().querySelector('.greeting'))
    assert.equal(view.button('进入舞台'), null)
    await act(async () => view.button('回到舞台').click())
    assert.equal(view.active.get(), 's')
    assert.equal(view.panel(), null, 'gone while the stage is open')
  } finally { view.close() }
})

test('阅读介绍 unfolds the card notes as Markdown in the panel and folds them back', async () => {
  const view = await render(TITLE_PAGE)
  try {
    const read = view.button('阅读介绍')
    assert.ok(read && view.panel().contains(read))
    assert.equal(read.getAttribute('aria-expanded'), 'false')
    assert.equal(view.document.querySelector('[data-markdown]'), null, 'folded: the notes are not drawn')
    await act(async () => read.click())
    const notes = view.panel().querySelector('[data-markdown]')
    assert.equal(notes?.textContent, CARD.notes, 'the notes go through the host Markdown as written')
    const fold = view.button('收起介绍')
    assert.equal(fold.getAttribute('aria-expanded'), 'true')
    assert.equal(fold.getAttribute('aria-controls'), notes.closest('[id]').id, 'the toggle names the region it opens')
    await act(async () => fold.click())
    assert.equal(view.document.querySelector('[data-markdown]'), null)
    assert.equal(view.button('阅读介绍').getAttribute('aria-expanded'), 'false')
  } finally { view.close() }
})

test('a card without notes has no 阅读介绍; without a cover, or a cover that fails to load, the panel has no picture', async () => {
  const bare = await render(TITLE_PAGE, true, {card: {name: '狼人杀', cover: '', notes: '  '}})
  try {
    assert.ok(bare.panel())
    assert.equal(bare.button('阅读介绍'), null)
    assert.equal(bare.panel().querySelector('img'), null)
    assert.equal(bare.panel().getAttribute('data-cover'), null)
  } finally { bare.close() }
  const broken = await render(TITLE_PAGE)
  try {
    assert.equal(broken.panel().getAttribute('data-cover'), '')
    await act(async () => broken.panel().querySelector('img').dispatchEvent(new broken.document.defaultView.Event('error')))
    assert.equal(broken.panel().querySelector('img'), null, 'a broken cover is dropped, not drawn as a broken image')
    assert.equal(broken.panel().getAttribute('data-cover'), null)
    assert.ok(broken.button('进入舞台'))
  } finally { broken.close() }
})
