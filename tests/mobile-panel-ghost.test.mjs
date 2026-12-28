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
import { build } from 'esbuild'
import { chromium } from 'playwright'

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

test('浏览器行为：减少动态不建快照、快照 inert、动画取消立即清理', async (t) => {
  const bundle = await build({
    entryPoints: [new URL('../tavern-plugin/packages/dsh-web-mobile/src/client/effects/panel-exit.ts', import.meta.url).pathname],
    bundle: true,
    format: 'iife',
    globalName: '__panelExitTest',
    write: false,
    platform: 'browser',
  })
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  t.after(() => browser.close())

  const openPage = async (contextOptions = {}) => {
    const context = await browser.newContext(contextOptions)
    const page = await context.newPage()
    await page.setContent(`<!doctype html><html><body>
      <div data-mobile-nav="frame" style="position:relative;width:390px;height:844px">
        <div class="_centerCol">
          <div><div id="center-slot"></div></div>
        </div>
      </div>
      <style>
        @keyframes dsh-web-mobile-panel-ghost-out { to { opacity: .72; transform: translateX(100%); } }
        @keyframes panel-in { from { opacity: 0; } to { opacity: 1; } }
        [data-mobile-nav="panel-ghost"] { position: fixed; inset: 0; animation: dsh-web-mobile-panel-ghost-out 240ms linear both; }
        [data-mobile-panel-exit] #center-slot { animation: panel-in 200ms linear both; }
        @media (prefers-reduced-motion: reduce) {
          [data-mobile-nav="panel-ghost"], [data-mobile-panel-exit] #center-slot { animation: none !important; }
        }
        :root[data-dsh-motion="reduced"] [data-mobile-nav="panel-ghost"],
        :root[data-dsh-motion="reduced"] [data-mobile-panel-exit] #center-slot { animation: none; }
      </style>
      <script>${bundle.outputFiles[0].text}</script>
    </body></html>`)
    return { context, page }
  }

  // 1. Normal motion: ghost mounts inert + aria-hidden, focus cannot enter it,
  //    and it leaves via animationend (well under the 400ms net).
  {
    const { context, page } = await openPage()
    const info = await page.evaluate(async () => {
      const row = document.createElement('button')
      row.className = 'panelRow'
      row.setAttribute('aria-current', 'page')
      document.body.append(row)
      const panel = document.createElement('section')
      panel.innerHTML = '<button id="panel-btn">面板按钮</button>'
      document.getElementById('center-slot').append(panel)
      const inst = __panelExitTest.createPanelExit({ selectPanel() {
        row.removeAttribute('aria-current')
        document.getElementById('center-slot').innerHTML = '<div id="chat">聊天</div>'
      } })
      const t0 = performance.now()
      inst.exit()
      const ghost = document.querySelector('[data-mobile-nav="panel-ghost"]')
      if (!ghost) return { mounted: false }
      const btn = ghost.querySelector('#panel-btn')
      btn.focus()
      const focusedInside = document.activeElement === btn
      const inertAttr = ghost.hasAttribute('inert') && ghost.inert === true
      const ariaHidden = ghost.getAttribute('aria-hidden')
      let endSeen = false
      ghost.addEventListener('animationend', () => { endSeen = true })
      while (ghost.isConnected && performance.now() - t0 < 1000) {
        await new Promise(r => setTimeout(r, 5))
      }
      return { mounted: true, focusedInside, inertAttr, ariaHidden, endSeen, goneMs: performance.now() - t0 }
    })
    assert.equal(info.mounted, true)
    assert.equal(info.focusedInside, false, 'inert 快照内的按钮不应获得焦点')
    assert.equal(info.inertAttr, true)
    assert.equal(info.ariaHidden, 'true')
    assert.ok(info.goneMs < 350, `普通动效快照应在动画结束时移除（实测 ${info.goneMs.toFixed(0)}ms）`)
    await context.close()
  }

  // 2. OS reduced motion: no ghost at all, marker settles quickly.
  {
    const { context, page } = await openPage({ reducedMotion: 'reduce' })
    const info = await page.evaluate(async () => {
      const row = document.createElement('button')
      row.className = 'panelRow'
      row.setAttribute('aria-current', 'page')
      document.body.append(row)
      const panel = document.createElement('section')
      panel.textContent = '面板'
      document.getElementById('center-slot').append(panel)
      const inst = __panelExitTest.createPanelExit({ selectPanel() {} })
      inst.exit()
      const ghostNow = document.querySelectorAll('[data-mobile-nav="panel-ghost"]').length
      await new Promise(r => setTimeout(r, 120))
      return {
        ghostNow,
        ghostLater: document.querySelectorAll('[data-mobile-nav="panel-ghost"]').length,
        markerLeft: document.querySelector('[data-mobile-nav="frame"]').hasAttribute('data-mobile-panel-exit'),
      }
    })
    assert.equal(info.ghostNow, 0, '系统减少动态下不应创建快照')
    assert.equal(info.ghostLater, 0)
    assert.equal(info.markerLeft, false, '减少动态下退场标记应及时清理')
    await context.close()
  }

  // 3. In-app reduced motion (data-dsh-motion="reduced"): no ghost either.
  {
    const { context, page } = await openPage()
    const count = await page.evaluate(() => {
      document.documentElement.setAttribute('data-dsh-motion', 'reduced')
      const row = document.createElement('button')
      row.className = 'panelRow'
      row.setAttribute('aria-current', 'page')
      document.body.append(row)
      const panel = document.createElement('section')
      panel.textContent = '面板'
      document.getElementById('center-slot').append(panel)
      __panelExitTest.createPanelExit({ selectPanel() {} }).exit()
      return document.querySelectorAll('[data-mobile-nav="panel-ghost"]').length
    })
    assert.equal(count, 0, '应用内减少动态下不应创建快照')
    await context.close()
  }

  // 4. Animation cancel mid-flight cleans the ghost immediately.
  {
    const { context, page } = await openPage()
    const goneMs = await page.evaluate(async () => {
      const row = document.createElement('button')
      row.className = 'panelRow'
      row.setAttribute('aria-current', 'page')
      document.body.append(row)
      const panel = document.createElement('section')
      panel.textContent = '面板'
      document.getElementById('center-slot').append(panel)
      __panelExitTest.createPanelExit({ selectPanel() {} }).exit()
      const ghost = document.querySelector('[data-mobile-nav="panel-ghost"]')
      await new Promise(r => setTimeout(r, 40))
      const t0 = performance.now()
      for (const a of ghost.getAnimations()) a.cancel()
      while (ghost.isConnected && performance.now() - t0 < 1000) {
        await new Promise(r => setTimeout(r, 5))
      }
      return performance.now() - t0
    })
    assert.ok(goneMs < 150, `动画取消后快照应立即清理（实测 ${goneMs.toFixed(0)}ms）`)
    await context.close()
  }
})
