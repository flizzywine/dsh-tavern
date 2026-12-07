// 每段正文都经过对白气泡/舞台的渲染。气泡出错时，正文要以普通 Markdown 留下，错误报到错误面板。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import {clientI18nSource} from './helpers/client-i18n-source.mjs'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

// Slice the readable sources: the shipped client bundle is minified per fragment.
const source = (await Promise.all(['../tavern-plugin/src/client/ui/error-center.js', '../tavern-plugin/packages/dsh-tavern-stage/src/client/bubbles.js'].map(path => readFile(new URL(path, import.meta.url), 'utf8')))).join('\n')
const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))

test('气泡渲染抛错时退回普通 Markdown，正文不消失', async t => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let root
  t.after(async () => {
    if (root) await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const reports = [], listeners = new Set()
  let enabled = false
  const context = vm.createContext({ React, Object, stageViews:null,
    galStageAvailable:{subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},get:()=>enabled},
    tavernErrorHub: { report: (label, error) => reports.push([label, error.message]) },
    BubblePublication() { throw new Error('bubble failed') },
    TavernColoredMarkdown: props => React.createElement('p', { id: 'story' }, props.text) })
  vm.runInContext(clientI18nSource + fragment('let tavernStageBoundaryClass = null', '\n\t\t}\n') + '\n\t\t}', context)
  const Safe = vm.runInContext(fragment('function bubbleProseText(', 'let bubblePublicationMemo') + '; BubbleSafePublication', context)
  root = createRoot(document.getElementById('root'), { onCaughtError() {} })
  await act(() => root.render(React.createElement(Safe, { text: '她走进客舱。', sessionId: 's', voiceScope: '2:0' })))
  assert.equal(document.getElementById('story').textContent, '她走进客舱。')
  assert.deepEqual(reports, [], '插件尚未挂载时应直接显示正文，不触发错误边界')
  await act(() => { enabled=true; for(const fn of listeners)fn() })
  assert.deepEqual(reports, [], '状态已启用但视图缺失时仍显示正文')
  context.stageViews={}
  await act(() => root.render(React.createElement(Safe, { text: '她走进客舱。', sessionId: 's', voiceScope: '2:0' })))
  assert.deepEqual(reports, [['对白气泡', 'bubble failed']])
  await act(() => { enabled=false; context.stageViews=null; for(const fn of listeners)fn() })
  assert.equal(document.getElementById('story').textContent, '她走进客舱。')
  assert.equal(reports.length,1,'停用后不应再调用舞台气泡')
})

test('舞台关闭时 @bubble 行仍渲染为气泡（不显示原始标记），无 @bubble 的正文直接走 Markdown', async t => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let root
  t.after(async () => {
    if (root) await act(() => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]
  })
  const seen = []
  const context = vm.createContext({ React, Object, String, Boolean, stageViews:null,
    galStageAvailable:{subscribe:()=>()=>{},get:()=>false},
    tavernErrorHub: { report() {} },
    BubblePublication: props => { seen.push(props.staged); return React.createElement('div', { id: 'bubbles' }, props.text) },
    TavernColoredMarkdown: props => React.createElement('p', { id: 'story' }, props.text) })
  vm.runInContext(clientI18nSource + fragment('let tavernStageBoundaryClass = null', '\n\t\t}\n') + '\n\t\t}', context)
  const Safe = vm.runInContext(fragment('function bubbleProseText(', 'let bubblePublicationMemo') + '; BubbleSafePublication', context)
  root = createRoot(document.getElementById('root'))
  await act(() => root.render(React.createElement(Safe, { text: '@bubble:kaguya|辉夜|喜悦|[好耶]', sessionId: 's', voiceScope: '2:0' })))
  assert.ok(document.getElementById('bubbles'))
  assert.deepEqual(seen, [false], '舞台未挂载时以本体气泡渲染，不进入舞台')
  await act(() => root.render(React.createElement(Safe, { text: '她走进客舱。', sessionId: 's', voiceScope: '2:0' })))
  assert.equal(document.getElementById('story').textContent, '她走进客舱。')
  assert.deepEqual(seen, [false])
})
