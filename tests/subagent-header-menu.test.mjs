import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import React from 'react'
import { act } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

const PORTAL_SOURCE = readFileSync(new URL('../tavern-plugin/src/client/ui/header-menu-portal.js', import.meta.url), 'utf8')
const MENU_SOURCE = readFileSync(new URL('../tavern-plugin/src/client/features/subagent-header-menu.js', import.meta.url), 'utf8')
const SESSION_COMPAT_SOURCE = readFileSync(new URL('../tavern-plugin/src/client/modules/session-compat.js', import.meta.url), 'utf8')

function createStore(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot() { return value },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

function createHarness(options = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div><div id="outside"></div></body></html>', {
    url: 'http://127.0.0.1:3081/',
  })
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const displayStore = createStore({ debugViewEnabled: options.debugViewEnabled === true })
  const displayPreferences = {
    subscribe: displayStore.subscribe,
    snapshot: displayStore.getSnapshot,
  }
  const modeStore = createStore(options.mode ?? 'story')
  const listStore = createStore(options.listSnapshot ?? { byId: {}, projectionsBySession: {} })
  const statusStore = options.withSessionStatus === false ? null : createStore(options.statusMap ?? new Map())
  const slotEntriesStore = createStore(options.slotEntries ?? [])

  const opened = []
  const refreshed = []
  const subagentAddresses = new Map(Object.entries(options.subagentAddresses ?? {}))

  const sessions = {
    list: listStore,
    subagentAddress(id) { return subagentAddresses.get(id) },
    refreshProjections(id) {
      refreshed.push(id)
      return Promise.resolve()
    },
    retain(target) {
      opened.push({ via: 'retain', target })
      return { sessionId: typeof target === 'string' ? target : target.childSessionId, release() {} }
    },
  }

  const uiWorkspace = {
    openSession(target) {
      opened.push({ via: 'uiWorkspace.openSession', target: typeof target === 'object' && target ? { ...target } : target })
    },
  }

  const services = new Map([
    ['uiWorkspace', uiWorkspace],
  ])
  if (statusStore) services.set('uiSession', { sessionStatus: statusStore })
  if (options.hasSessionPanelActivities) services.set('sessionPanelActivities', { register() {} })

  const ctx = {
    sessions,
    get(name) { return services.get(name) },
  }

  const slots = {
    entries(name) { return name === 'conversation.session.header.actions' ? slotEntriesStore.getSnapshot() : [] },
    subscribe(name, listener) {
      return name === 'conversation.session.header.actions' ? slotEntriesStore.subscribe(listener) : () => {}
    },
  }

  const sandbox = {
    React,
    ReactDOM,
    window: dom.window,
    document: dom.window.document,
    console,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Boolean,
    Math,
    globalThis: {},
    isPlayMode: mode => mode === 'story' || mode === 'script',
    displayPreferences,
    useTavernSessionMode: () => React.useSyncExternalStore(modeStore.subscribe, modeStore.getSnapshot, modeStore.getSnapshot),
  }

  vm.runInNewContext(
    SESSION_COMPAT_SOURCE + '\n' + PORTAL_SOURCE + '\n' + MENU_SOURCE + '\n'
      + 'globalThis.__exports = { hasNativeSubagentHeaderEntry, shouldShowTavernSubagentHeaderMenu, readSubagentCatalogView, computeHeaderMenuPlacement, TavernSubagentHeaderMenu };',
    sandbox,
  )

  const exports = sandbox.globalThis.__exports
  const container = dom.window.document.getElementById('root')
  const root = createRoot(container)

  async function render(sessionId = options.sessionId ?? 'parent-A') {
    await act(async () => {
      root.render(React.createElement(exports.TavernSubagentHeaderMenu, {
        sessionId,
        ctx,
        slots,
        sessions,
      }))
    })
  }

  async function cleanup() {
    await act(async () => {
      root.unmount()
    })
    dom.window.close()
    globalThis.window = prevWindow
    globalThis.document = prevDocument
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv
  }

  return {
    dom,
    container,
    exports,
    ctx,
    slots,
    sessions,
    opened,
    refreshed,
    displayStore,
    modeStore,
    listStore,
    statusStore,
    slotEntriesStore,
    render,
    cleanup,
  }
}

test('0.2.2-rc.5: yields when host subagent-catalog or sessionPanelActivities exists, ignores Tavern own shadow', async () => {
  const h = createHarness({
    debugViewEnabled: true,
    mode: 'story',
    slotEntries: [{ id: 'subagent-catalog', order: 10 }],
  })
  try {
    await h.render('parent-A')
    assert.equal(h.container.querySelector('[data-tavern-subagent-trigger]'), null, 'must yield to native 0.2.2 subagent-catalog')

    // Only Tavern's own shadow entry (priority: -1) must not suppress the 0.3.0+ menu.
    await act(async () => {
      h.slotEntriesStore.set([{ id: 'subagent-catalog', order: 10, priority: -1 }])
    })
    assert.ok(h.container.querySelector('[data-tavern-subagent-trigger]'), 'must render when only priority:-1 shadow exists')
  } finally {
    await h.cleanup()
  }

  const hPanel = createHarness({
    debugViewEnabled: true,
    mode: 'story',
    hasSessionPanelActivities: true,
  })
  try {
    await hPanel.render('parent-A')
    assert.equal(hPanel.container.querySelector('[data-tavern-subagent-trigger]'), null, 'must yield when sessionPanelActivities exists')
  } finally {
    await hPanel.cleanup()
  }
})

test('0.3.0+: visibility across normal play, debug play, card workbench, and subagent sessions', async () => {
  const h = createHarness({
    debugViewEnabled: false,
    mode: 'story',
    subagentAddresses: {
      'child-1': { parentSessionId: 'parent-A', childSessionId: 'child-1', mode: 'continuable' },
    },
    listSnapshot: {
      byId: {
        'parent-A': { id: 'parent-A', origin: 'user' },
        'child-1': { id: 'child-1', origin: 'subagent', parentId: 'parent-A' },
        'child-origin-only': { id: 'child-origin-only', origin: 'subagent', parentId: 'parent-A' },
      },
      projectionsBySession: {},
    },
  })
  try {
    // Normal play: hidden
    await h.render('parent-A')
    assert.equal(h.container.querySelector('[data-tavern-subagent-trigger]'), null)

    // Debug play: visible
    await act(async () => { h.displayStore.set({ debugViewEnabled: true }) })
    assert.ok(h.container.querySelector('[data-tavern-subagent-trigger]'))

    // Subagent session (via subagentAddress): hidden even in debug view
    await h.render('child-1')
    assert.equal(h.container.querySelector('[data-tavern-subagent-trigger]'), null)

    // Subagent session (via byId.origin === 'subagent'): hidden
    await h.render('child-origin-only')
    assert.equal(h.container.querySelector('[data-tavern-subagent-trigger]'), null)

    // Card workbench with debugViewEnabled: false -> visible
    await act(async () => {
      h.displayStore.set({ debugViewEnabled: false })
      h.modeStore.set('card')
    })
    await h.render('parent-A')
    assert.ok(h.container.querySelector('[data-tavern-subagent-trigger]'))
  } finally {
    await h.cleanup()
  }
})

test('0.3.0+: parent isolation, refreshProjections on open, status resolution, navigation, and external guard', async () => {
  const h = createHarness({
    debugViewEnabled: true,
    mode: 'story',
    statusMap: new Map([
      ['child-run', { running: true }],
    ]),
    listSnapshot: {
      byId: {
        'child-run': { id: 'child-run', running: false, title: '结算任务' },
        'child-done': {
          id: 'child-done',
          running: false,
          projectionValues: { subagentTiming: { lastTurnCompleted: true, settledMs: 1200 } },
        },
        'child-other': { id: 'child-other', running: true, title: '别局子代理' },
      },
      projectionsBySession: {
        'parent-A': {
          state: 'ready',
          values: {
            subagentCatalog: [
              { id: 'child-run', mode: 'continuable', label: '酒馆后台 Agent', name: 'bg-1' },
              { id: 'child-done', mode: 'one-shot', label: '候选生成' },
              { id: 'ext-1', mode: 'external', label: '外部任务', name: 'ext-worker' },
            ],
          },
        },
        'parent-B': {
          state: 'ready',
          values: {
            subagentCatalog: [
              { id: 'child-other', mode: 'continuable', label: '别局子代理', name: 'other-bg' },
            ],
          },
        },
      },
    },
  })

  try {
    await h.render('parent-A')
    const trigger = h.container.querySelector('[data-tavern-subagent-trigger]')
    assert.ok(trigger)
    assert.equal(h.refreshed.length, 0, 'should not call refreshProjections before menu opens')

    // Open menu -> triggers refreshProjections for parent-A
    await act(async () => { trigger.click() })
    assert.deepEqual(h.refreshed, ['parent-A'])

    const doc = h.dom.window.document
    const menu = doc.body.querySelector('[role="menu"]')
    assert.ok(menu, 'menu should be rendered in document.body')
    assert.equal(menu.parentElement, doc.body, 'menu should be portaled directly under document.body')
    assert.equal(h.container.querySelector('[role="menu"]'), null, 'menu must not stay inside header container')

    const items = [...menu.querySelectorAll('[role="menuitem"]')]
    assert.deepEqual(
      items.map(node => node.getAttribute('data-subagent-id')),
      ['child-run', 'child-done', 'ext-1'],
      'must strictly isolate parent-A entries and exclude parent-B',
    )

    // Status checks: uiSession.sessionStatus overrides byId.running; done & external resolved properly
    assert.equal(items[0].getAttribute('data-subagent-status'), 'running')
    assert.equal(items[1].getAttribute('data-subagent-status'), 'done')
    assert.equal(items[2].getAttribute('data-subagent-status'), 'external')
    assert.equal(items[2].disabled, true)
    assert.equal(items[2].getAttribute('aria-disabled'), 'true')

    // Clicking external item must NOT call openSession
    await act(async () => { items[2].click() })
    assert.equal(h.opened.length, 0)

    // Clicking continuable item opens { parentSessionId, childSessionId, mode } and closes menu
    await act(async () => { items[0].click() })
    assert.deepEqual(h.opened, [{
      via: 'uiWorkspace.openSession',
      target: { parentSessionId: 'parent-A', childSessionId: 'child-run', mode: 'continuable' },
    }])
    assert.equal(doc.body.querySelector('[role="menu"]'), null, 'menu should close after opening child')

    // Re-open and test Escape dismissal
    await act(async () => { trigger.click() })
    assert.ok(doc.body.querySelector('[role="menu"]'))
    await act(async () => {
      doc.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    assert.equal(doc.body.querySelector('[role="menu"]'), null)

    // Re-open and test outside pointerdown dismissal
    await act(async () => { trigger.click() })
    assert.ok(doc.body.querySelector('[role="menu"]'))
    await act(async () => {
      doc.getElementById('outside').dispatchEvent(new h.dom.window.Event('pointerdown', { bubbles: true }))
    })
    assert.equal(doc.body.querySelector('[role="menu"]'), null)
  } finally {
    await h.cleanup()
  }
})

test('fallback to byId[id].running when uiSession.sessionStatus is absent', async () => {
  const h = createHarness({
    debugViewEnabled: true,
    mode: 'story',
    withSessionStatus: false,
    listSnapshot: {
      byId: {
        'child-bg': { id: 'child-bg', running: true },
      },
      projectionsBySession: {
        'parent-A': {
          state: 'ready',
          values: {
            subagentCatalog: [
              { id: 'child-bg', mode: 'one-shot', label: '后台结算' },
            ],
          },
        },
      },
    },
  })
  try {
    await h.render('parent-A')
    const trigger = h.container.querySelector('[data-tavern-subagent-trigger]')
    await act(async () => { trigger.click() })
    const item = h.dom.window.document.body.querySelector('[data-subagent-id="child-bg"]')
    assert.equal(item.getAttribute('data-subagent-status'), 'running')
    await act(async () => { item.click() })
    assert.deepEqual(h.opened, [{
      via: 'uiWorkspace.openSession',
      target: { parentSessionId: 'parent-A', childSessionId: 'child-bg', mode: 'one-shot' },
    }])
  } finally {
    await h.cleanup()
  }
})

test('play-controls registers dsh-tavern-subagent-menu while preserving 0.2.2 subagent-catalog shadow', () => {
  const playControls = readFileSync(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  assert.match(playControls, /id:\s*"subagent-catalog",\s*order:\s*10,\s*priority:\s*-1/)
  assert.match(playControls, /id:\s*"dsh-tavern-subagent-menu",\s*order:\s*10/)
})

test('portal fixed positioning, viewport clamping, resize/scroll updates, inside click preservation, and unmount cleanup', async () => {
  const h = createHarness({
    debugViewEnabled: true,
    mode: 'story',
    listSnapshot: {
      byId: { 'child-1': { id: 'child-1', running: true, title: '后台代理' } },
      projectionsBySession: {
        'parent-A': {
          state: 'ready',
          values: {
            subagentCatalog: [{ id: 'child-1', mode: 'continuable', label: '后台代理' }],
          },
        },
      },
    },
  })

  try {
    const win = h.dom.window
    const doc = win.document
    Object.defineProperty(win, 'innerWidth', { configurable: true, value: 1200 })
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 800 })
    Object.defineProperty(doc.documentElement, 'clientWidth', { configurable: true, value: 1200 })

    // Pure placement math checks (left-aligned, right-edge clamped, narrow viewport)
    const { computeHeaderMenuPlacement } = h.exports
    assert.deepEqual(
      { ...computeHeaderMenuPlacement({ top: 8, bottom: 36, left: 48, right: 140 }, { width: 296, height: 180 }, { width: 1200, height: 800 }) },
      { top: 42, left: 48, maxHeight: 360, side: 'down' },
    )
    assert.deepEqual(
      { ...computeHeaderMenuPlacement({ top: 8, bottom: 36, left: 1080, right: 1180 }, { width: 296, height: 180 }, { width: 1200, height: 800 }) },
      { top: 42, left: 884, maxHeight: 360, side: 'down' },
    )
    assert.deepEqual(
      { ...computeHeaderMenuPlacement({ top: 8, bottom: 36, left: 200, right: 260 }, { width: 296, height: 180 }, { width: 320, height: 640 }) },
      { top: 42, left: 12, maxHeight: 360, side: 'down' },
    )

    await h.render('parent-A')
    const trigger = h.container.querySelector('[data-tavern-subagent-trigger]')
    let triggerRect = { top: 8, bottom: 36, left: 64, right: 156, width: 92, height: 28 }
    trigger.getBoundingClientRect = () => triggerRect

    await act(async () => { trigger.click() })
    const menu = doc.body.querySelector('[data-tavern-subagent-menu-panel]')
    assert.ok(menu, 'portaled menu panel should exist in document.body')
    assert.equal(menu.parentElement, doc.body)
    assert.equal(menu.style.position, 'fixed')
    assert.equal(menu.style.top, '42px')
    assert.equal(menu.style.left, '64px')

    // pointerdown inside the portaled menu must NOT close the menu
    await act(async () => {
      menu.querySelector('.dsh-tavern-subagent-refresh').dispatchEvent(new win.Event('pointerdown', { bubbles: true }))
    })
    assert.ok(doc.body.querySelector('[data-tavern-subagent-menu-panel]'), 'pointerdown inside portaled menu must keep menu open')

    // resize / scroll updates fixed coordinates from trigger rect
    triggerRect = { top: 12, bottom: 44, left: 1040, right: 1160, width: 120, height: 32 }
    await act(async () => {
      win.dispatchEvent(new win.Event('resize'))
    })
    assert.equal(menu.style.top, '50px')
    assert.equal(menu.style.left, '864px')

    triggerRect = { top: 20, bottom: 52, left: 120, right: 220, width: 100, height: 32 }
    await act(async () => {
      win.dispatchEvent(new win.Event('scroll'))
    })
    assert.equal(menu.style.top, '58px')
    assert.equal(menu.style.left, '120px')

    // Unmount cleans up the portaled menu from document.body
    await h.cleanup()
    assert.equal(doc.body.querySelector('[data-tavern-subagent-menu-panel]'), null, 'unmount must remove portaled menu from document.body')
  } finally {
    // cleanup is idempotent if already called above; restore globals safely if test threw early
    if (globalThis.window === h.dom.window) await h.cleanup()
  }
})
