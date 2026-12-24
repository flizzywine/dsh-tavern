// Panel exit snapshot guard (2026-12).
//
// The exit animation runs on a frozen COPY of the panel. Where that copy is
// appended decides how much layout it costs: outside the frame it misses the
// frame-scoped `content-visibility` rules and the whole subtree has to be laid
// out; inside the frame it lands in that scope for free.
//
// Measured on the real app (390×844 touch emulation, median of 5, marginal cost
// over an empty ghost): outside the frame ~5.9ms for a 421-node panel, inside
// ~2.2ms — and the gap widens with the panel.
//
// The parent also has to stay safe: the frame must create NO stacking context
// (otherwise the ghost's z-index stops being root-relative) and must not clip a
// fixed-position descendant (its `overflow: clip` does not, because the
// containing block of a fixed element is the viewport). Those two properties
// are verified on the live app and recorded in the spec; this test pins the
// source side.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const pkgRoot = new URL('../tavern-plugin/packages/dsh-web-mobile/', import.meta.url)
const read = (rel) => readFile(new URL(rel, pkgRoot), 'utf8')

const panelExit = await read('src/client/effects/panel-exit.ts')
const layoutCss = await read('src/client/styles/layout.css.ts')

test('退场快照挂进 frame，而不是 body', async () => {
  assert.match(panelExit, /\(frame \?\? document\.body\)\.append\(ghost\)/, '快照没有挂进 frame')
  assert.ok(
    !/document\.body\.append\(ghost\)/.test(panelExit),
    '快照仍挂在 body 上（拿不到 frame 作用域的 content-visibility 优化）',
  )
  // 兜底仍然存在：frame 拿不到时退回 body
  assert.match(panelExit, /\?\? document\.body/, '缺少 frame 缺失时的兜底')
})

test('快照的容器与动画契约没变', async () => {
  assert.match(panelExit, /PANEL_GHOST_VALUE/, '缺少 panel-ghost 标记')
  assert.match(panelExit, /dsh-web-mobile-panel-ghost-out/, '缺少退场动画名')
  assert.match(panelExit, /cloneNode\(true\)/, '快照不再是整棵拷贝')
  // CSS：容器仍是 fixed + inset:0 + 自己带 z-index，时长走 token
  assert.match(layoutCss, /\[data-mobile-nav="panel-ghost"\] \{[^}]*position: fixed;[^}]*inset: 0;/s, '快照容器不再是 fixed + inset:0')
  assert.match(layoutCss, /\[data-mobile-nav="panel-ghost"\] \{[^}]*z-index: var\(--dsh-z-menu-panel/s, '快照容器没有自己的 z-index')
  assert.match(layoutCss, /animation: dsh-web-mobile-panel-ghost-out var\(--dsh-ui-motion-dur-base\)/, '快照退场动画应走 --dsh-ui-motion-dur-base（240ms，短于进场 280ms）')
  assert.match(layoutCss, /animation: dsh-web-mobile-panel-in var\(--dsh-ui-motion-dur-slow\)/, '面板进场动画应保持 --dsh-ui-motion-dur-slow（280ms）')
})

test('快照挂在 body 上会漏掉的 frame 作用域规则，现在覆盖得到', async () => {
  // 长会话的 content-visibility 规则锚在 frame 上：快照进了 frame 才会吃到
  assert.match(layoutCss, /\[data-mobile-nav="frame"\][^{]*\{[^}]*content-visibility: auto;/s, 'frame 作用域的 content-visibility 规则不见了')
})
