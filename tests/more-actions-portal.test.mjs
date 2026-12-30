import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React, { act } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
const start = source.indexOf('function TavernMoreActions(')
const inline = await readFile(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')
const component = inline + '\n' + source.slice(start, source.indexOf('// @include variable-receipt.js', start))

test('Portal menu supports focus, keyboard navigation, outside click and stage scheme', async t => {
  const dom = new JSDOM('<div data-dsh-card-stage-scheme="dark"><div id="root"></div></div><button id="outside">outside</button>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const button = (name, disabled = false) => () => React.createElement('button', { role: 'menuitem', disabled }, name)
  const Menu = vm.runInNewContext(component + ';TavernMoreActions', {
    React, ReactDOM, window, document, MutationObserver: window.MutationObserver,
    TavernStopBackgroundAction: button('stop', true), TavernEditBodyAction: button('edit'),
    TavernRollbackAction: button('rollback'), TavernUndoRollbackAction: button('undo'),
    TavernDebugButton: button('debug'), TavernCompactionAction: button('compact')
  })
  await act(() => root.render(React.createElement(Menu, { sessionId: 'game' })))
  const trigger = document.querySelector('[data-fork-action="more"]')
  window.innerWidth = 390
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { get() { return this.classList.contains('dsh-tavern-more-menu') ? 208 : 0 } })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this === trigger ? { right: 388, top: 700 } : { width: this.offsetWidth * 0.97 }
  }
  const key = async value => act(() => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })))
  trigger.focus()
  await key('ArrowDown')
  const menu = document.querySelector('[role="menu"]')
  assert.equal(menu.style.left, '174px', 'the unscaled menu keeps its 8 px margin after animating in')
  assert.ok(!document.getElementById('root').contains(menu), 'real body portal')
  assert.equal(document.activeElement.textContent, 'edit')
  assert.equal(menu.closest('[data-dsh-card-stage-scheme]')?.getAttribute('data-dsh-card-stage-scheme'), 'dark')
  const stage = document.getElementById('root').parentNode
  for (const scheme of [null, 'light']) {
    if (scheme) stage.dataset.dshCardStageScheme = scheme
    else stage.removeAttribute('data-dsh-card-stage-scheme')
    stage.dispatchEvent(new window.Event('dsh-tavern-stage-scheme-change'))
    assert.equal(menu.closest('[data-dsh-card-stage-scheme]')?.dataset.dshCardStageScheme ?? null, scheme)
  }
  await key('ArrowUp'); assert.equal(document.activeElement.textContent, 'compact')
  await key('ArrowDown'); assert.equal(document.activeElement.textContent, 'edit')
  await key('ArrowDown'); assert.equal(document.activeElement.textContent, 'rollback')
  await key('End'); assert.equal(document.activeElement.textContent, 'compact')
  await key('ArrowDown'); assert.equal(document.activeElement.textContent, 'edit')
  await key('Home'); assert.equal(document.activeElement.textContent, 'edit')
  await key('Escape')
  assert.equal(document.activeElement, trigger)
  assert.equal(document.querySelector('[role="menu"]'), null)
  await act(() => trigger.click())
  await act(() => document.activeElement.click())
  assert.equal(document.activeElement, trigger)
  await act(() => trigger.click())
  await key('Tab')
  assert.equal(document.querySelector('[role="menu"]'), null)
  await act(() => trigger.click())
  const outside = document.getElementById('outside')
  outside.focus()
  await act(() => outside.dispatchEvent(new window.Event('pointerdown', { bubbles: true })))
  assert.equal(document.activeElement, outside)
  assert.equal(document.querySelector('[role="menu"]'), null)
})

test('关闭的内联菜单不挂 role=menu，宿主不会把它当成打开中的模态菜单', async t => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const button = (name, disabled = false) => () => React.createElement('button', { role: 'menuitem', disabled }, name)
  const inlineReactDom = { ...ReactDOM, createPortal: undefined }
  const Menu = vm.runInNewContext(component + ';TavernMoreActions', {
    React, ReactDOM: inlineReactDom, window, document, MutationObserver: window.MutationObserver,
    TavernStopBackgroundAction: button('stop', true), TavernEditBodyAction: button('edit'),
    TavernRollbackAction: button('rollback'), TavernUndoRollbackAction: button('undo'),
    TavernDebugButton: button('debug'), TavernCompactionAction: button('compact')
  })
  await act(() => root.render(React.createElement(Menu, { sessionId: 'game' })))
  const menu = document.querySelector('.dsh-tavern-more-menu')
  assert.ok(menu, '没有 createPortal 时菜单常驻挂载')
  assert.equal(menu.hasAttribute('hidden'), true)
  assert.equal(menu.getAttribute('role'), null, '关闭时不能带 role=menu')
  assert.equal(document.querySelector('[role="menu"]'), null, 'DSH 以 [role=menu] 判定打开中的模态菜单')
  const trigger = document.querySelector('[data-fork-action="more"]')
  await act(() => trigger.click())
  assert.equal(menu.getAttribute('role'), 'menu')
  assert.equal(menu.hasAttribute('hidden'), false)
})
