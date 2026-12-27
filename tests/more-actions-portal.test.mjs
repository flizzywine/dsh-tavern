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
const component = source.slice(start, source.indexOf('// @include variable-receipt.js', start))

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
  const button = (name, disabled = false) => () => React.createElement('button', { disabled }, name)
  const Menu = vm.runInNewContext(component + ';TavernMoreActions', {
    React, ReactDOM, window, document, MutationObserver: window.MutationObserver,
    TavernStopBackgroundAction: button('stop', true), TavernEditBodyAction: button('edit'),
    TavernRollbackAction: button('rollback'), TavernUndoRollbackAction: button('undo'),
    TavernDebugButton: button('debug'), TavernCompactionAction: button('compact')
  })
  await act(() => root.render(React.createElement(Menu, { sessionId: 'game' })))
  const trigger = document.querySelector('[data-fork-action="more"]')
  const key = async value => act(() => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })))
  trigger.focus()
  await act(() => trigger.click())
  const menu = document.querySelector('[role="menu"]')
  assert.ok(!document.getElementById('root').contains(menu), 'real body portal')
  assert.equal(document.activeElement.textContent, 'edit')
  assert.equal(menu.closest('[data-dsh-card-stage-scheme]')?.getAttribute('data-dsh-card-stage-scheme'), 'dark')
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
  const button = (name, disabled = false) => () => React.createElement('button', { disabled }, name)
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

test('卡片工作台压缩按钮在剧情双 off 时仍保留，只在游玩模式隐藏', async t => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const start = source.indexOf('function compactionCompletedLabel(')
  const component = source.slice(start, source.indexOf('// @include modules/mvu-variables.js', start))
  const Action = vm.runInNewContext(component + ';TavernCompactionAction', {
    React, window, document,
    rpc: async method => method === 'getTavernSettings'
      ? { settings: { contextCompaction: { foreground: { mode: 'off' }, background: { mode: 'off' } } } }
      : {},
    useCompactionState: () => ({ running: false, settled: false, operation: null, local: null }),
    compactionRuns: { start: () => 1, finish() {} },
    compactionProgressTitle: () => '',
    liveTavernView: { invalidate() {} }
  })
  const useSession = fn => fn({ running: false })
  await act(async () => {
    root.render(React.createElement(Action, { sessionId: 'card-1', useSession, playMode: false }))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  assert.ok(document.querySelector('.dsh-tavern-choice-trigger'), '卡片工作台仍显示独立压缩按钮')
  await act(() => root.render(React.createElement(Action, { sessionId: 'story-1', useSession, playMode: true })))
  assert.equal(document.querySelector('.dsh-tavern-choice-trigger'), null, '游玩模式双 off 时隐藏压缩按钮')
})

test('游玩模式前台关闭且未绑定后台会话时隐藏压缩入口，绑定后恢复', async t => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const start = source.indexOf('function compactionCompletedLabel(')
  const component = source.slice(start, source.indexOf('// @include modules/mvu-variables.js', start))
  const Action = vm.runInNewContext(component + ';TavernCompactionAction', {
    React, window, document,
    rpc: async method => method === 'getTavernSettings'
      ? { settings: { contextCompaction: { foreground: { mode: 'off' }, background: { mode: 'manual' } } } }
      : {},
    useCompactionState: () => ({ running: false, settled: false, operation: null, local: null }),
    compactionRuns: { start: () => 1, finish() {} },
    compactionProgressTitle: () => '',
    liveTavernView: { invalidate() {} }
  })
  const useSession = fn => fn({ running: false })
  let backgroundSessionId = ''
  const useChat = selector => selector({ timeline: { participants: { background: { sessionId: backgroundSessionId } } } })
  await act(async () => {
    root.render(React.createElement(Action, { sessionId: 'story-1', useSession, useChat, playMode: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  assert.equal(document.querySelector('.dsh-tavern-choice-trigger'), null, '前台关闭且没有后台绑定时不显示压缩入口')
  backgroundSessionId = 'bg-1'
  await act(async () => {
    root.render(React.createElement(Action, { sessionId: 'story-1', useSession, useChat, playMode: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  assert.ok(document.querySelector('.dsh-tavern-choice-trigger'), '绑定后台会话后前台关闭仍允许手动压后台')
})

test('压缩完成文案不会把后台无历史误报为已压缩', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const start = source.indexOf('function compactionCompletedLabel(')
  const component = source.slice(start, source.indexOf('function TavernCompactionAction(', start))
  const label = vm.runInNewContext(component + ';compactionCompletedLabel', {})
  assert.equal(label({ foreground: { status: 'skipped' }, backgroundSessionId: 'back', background: { status: 'succeeded', message: 'No compactable history yet.' } }), '暂时没有可以整理的较早剧情')
  assert.equal(label({ foreground: { status: 'succeeded' }, backgroundSessionId: 'back', background: { status: 'succeeded', message: 'No compactable history yet.' } }), '前台已压缩')
  assert.equal(label({ foreground: { status: 'skipped' }, backgroundSessionId: 'back', background: { status: 'succeeded', message: 'done' } }), '后台已压缩')
})
