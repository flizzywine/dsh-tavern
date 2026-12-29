import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { chromium } from 'playwright'
import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')
const read = rel => readFileSync(path.join(root, rel), 'utf8')

const primitivesSrc = read('tavern-plugin/src/client/ui/primitives.js')
const inlineFieldSrc = read('tavern-plugin/src/client/inline-field.js')
const sidebarSrc = read('tavern-plugin/src/client/features/sidebar.js')
const tavernCss = read('tavern-plugin/lib/client-assets/tavern.css')
const themeCss = read('tavern-plugin/lib/client-assets/theme.css')

async function bundleReactBrowserRuntime() {
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { iconPath } from '@dsh-tavern/ui';
        window.tavernModernUi = { UI: { iconPath } };
        window.React = React;
        window.createRoot = createRoot;
      `,
      resolveDir: root,
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  return result.outputFiles[0].text
}

test('静态约束：各高频切换控件接入滑动指示器，舞台皮肤保持跳过，减弱动效走单一事实源', () => {
  assert.match(primitivesSrc, /function useSlidingIndicator\(/, 'primitives.js 应提供 useSlidingIndicator')
  assert.match(primitivesSrc, /React\.createElement\(tavernModernUi\.UI\.Tabs/, 'DshTabs 应交由共享组件库渲染')
  assert.match(sidebarSrc, /tavernModernUi.SessionDirectory/)
  assert.match(inlineFieldSrc, /React\.createElement\(tavernModernUi\.UI\.Segmented/, 'Segmented 应交由共享组件库渲染')
  assert.match(read('tavern-plugin/src/client/asset-pack-ui.js'), /useSlidingIndicator\(tabsLineRef,\s*current/, 'PackKindNav 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/asset-pack-setup-ui.js'), /useSlidingIndicator\(tabsLineRef,\s*step/, 'StageSetupSteps 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/asset-pack-figure-ui.js'), /useSlidingIndicator\(tabsRef,\s*tab/, 'FigureTabs 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/features/turn-history.js'), /h\(kit\.Tabs,/, 'turn-history 应使用共享页签')

  const tavernClean = tavernCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const tavernReducedQueries = tavernClean.match(/@media[^{]*prefers-reduced-motion/g) || []
  assert.equal(tavernReducedQueries.length, 0, `tavern.css 应统一收敛到 data-dsh-motion，不应再含 prefers-reduced-motion（当前 ${tavernReducedQueries.length}）`)
  const themeClean = themeCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(themeClean.match(/@media[^{]*prefers-reduced-motion/g)?.length, 1, 'theme.css 应仅保留既有一条 prefers-reduced-motion')
  assert.match(themeClean, /animation:\s*fork-vscroll-edges/, 'theme.css 应保留 fork-vscroll-edges 滚动阴影动画')
  assert.match(read('tavern-plugin/src/client/asset-pack-widgets.js'), /data-pop-open/, 'Popover 与 useContextMenu 应挂载 data-pop-open')
  assert.match(sidebarSrc, /tavernModernUi.SessionDirectory/)
  assert.match(inlineFieldSrc, /data-pop-state/, 'useInlinePopup 应挂载 data-pop-state 两拍过渡')
})

test('P1 浏览器实测：InlineMenu 两拍过渡、Popover 方向进场及减弱动效', async t => {
  const reactBundle = await bundleReactBrowserRuntime()
  const glyphStart = inlineFieldSrc.indexOf('const INLINE_ICON_NAMES =')
  const glyphEnd = inlineFieldSrc.indexOf('function ResetButton(', glyphStart)
  const placeStart = inlineFieldSrc.indexOf('function inlinePlace(')
  const placeEnd = inlineFieldSrc.indexOf('function inlineNumberProblem(', placeStart)
  const menuStart = inlineFieldSrc.indexOf('function InlineMenu(p)')
  const menuEnd = inlineFieldSrc.indexOf('function InlineColor(', menuStart)
  const inlineSubset = [
    inlineFieldSrc.slice(glyphStart, glyphEnd),
    inlineFieldSrc.slice(placeStart, placeEnd),
    inlineFieldSrc.slice(menuStart, menuEnd),
  ].join('\n')

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <style>
      body { margin: 0; padding: 24px; font-family: sans-serif; }
      .dsh-tavern-sidebar { width: 260px; }
    </style>
    <div id="app"></div>
  </body></html>`)
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  await page.addScriptTag({ content: reactBundle })
  await page.addScriptTag({
    content: `
      window.ReactDOM = { createPortal: (node) => node };
      ${primitivesSrc}
      ${inlineSubset}
      const h = React.createElement;
      function P1Demo() {
        const [expanded, setExpanded] = React.useState(false);
        const [val, setVal] = React.useState('a');
        const [popDown, setPopDown] = React.useState(false);
        const [popUp, setPopUp] = React.useState(false);
        return h('div', null,
          h('div', { className: 'ap-ui' },
            h(InlineMenu, { name: '排序', value: val, options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }], onCommit: setVal }),
            h('div', { className: 'ap-popover-anchor' },
              h('button', { type: 'button', id: 'btn-pop-down', onClick: () => setPopDown(v => !v) }, '下弹'),
              popDown ? h('div', { className: 'ap-popover', id: 'pop-down', 'data-placement': 'bottom', 'data-pop-open': 'true', role: 'menu' }, '菜单内容') : null
            ),
            h('div', { className: 'ap-popover-anchor' },
              h('button', { type: 'button', id: 'btn-pop-up', onClick: () => setPopUp(v => !v) }, '上弹'),
              popUp ? h('div', { className: 'ap-popover', id: 'pop-up', 'data-placement': 'top', 'data-pop-open': 'true', role: 'menu' }, '上弹菜单') : null
            )
          )
        );
      }
      createRoot(document.getElementById('app')).render(h(P1Demo));
    `,
  })

  // 2. InlineMenu 打开：data-pop-state 推进到 open，chevDown 图标旋转 180°，保留 fork-vscroll-edges
  await page.click('.fork-inline-trigger')
  await page.waitForFunction(() => document.querySelector('.fork-inline-pop')?.dataset.popState === 'open')
  const inlineState = await page.evaluate(() => {
    const pop = document.querySelector('.fork-inline-pop')
    const glyph = document.querySelector('.fork-inline-trigger > .fork-inline-glyph[data-glyph="chevDown"]')
    return {
      popState: pop.dataset.popState,
      popTransition: getComputedStyle(pop).transitionProperty,
      glyphTransition: getComputedStyle(glyph).transitionProperty,
    }
  })
  assert.equal(inlineState.popState, 'open')
  assert.match(inlineState.popTransition, /opacity/)
  assert.match(inlineState.popTransition, /transform/)
  assert.equal(inlineState.glyphTransition, 'transform')
  await page.waitForTimeout(220)
  const inlineChevronMatrix = await page.evaluate(() => getComputedStyle(document.querySelector('.fork-inline-trigger > .fork-inline-glyph[data-glyph="chevDown"]')).transform)
  assert.equal(inlineChevronMatrix, 'matrix(-1, 0, 0, -1, 0, 0)', 'InlineMenu 展开后箭头应旋转 180 度')

  // 3. Popover 上下方向动画名区分
  await page.click('#btn-pop-down')
  await page.click('#btn-pop-up')
  const popAnims = await page.evaluate(() => ({
    down: getComputedStyle(document.querySelector('#pop-down')).animationName,
    up: getComputedStyle(document.querySelector('#pop-up')).animationName,
  }))
  assert.equal(popAnims.down, 'dsh-pop-in-down')
  assert.equal(popAnims.up, 'dsh-pop-in-up')

  // 4. 减弱动效 data-dsh-motion="reduced" 全部归零
  await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion', 'reduced'))
  await page.click('.fork-inline-trigger')
  await page.waitForSelector('.fork-inline-pop')
  const reducedP1 = await page.evaluate(() => ({
    popDownAnim: getComputedStyle(document.querySelector('#pop-down')).animationName,
    popUpAnim: getComputedStyle(document.querySelector('#pop-up')).animationName,
    inlinePopDur: getComputedStyle(document.querySelector('.fork-inline-pop')).transitionDuration,
    inlineGlyphDur: getComputedStyle(document.querySelector('.fork-inline-trigger > .fork-inline-glyph[data-glyph="chevDown"]')).transitionDuration,
  }))
  assert.equal(reducedP1.popDownAnim, 'none')
  assert.equal(reducedP1.popUpAnim, 'none')
  assert.equal(reducedP1.inlinePopDur, '0s')
  assert.equal(reducedP1.inlineGlyphDur, '0s')
})

test('P2：主会话切换纯 opacity 淡入（避让 StoryLoading）、视图页签与开场白淡入及减弱动效', async t => {
  assert.match(sidebarSrc, /data-dsh-session-enter/, 'sidebar.js 应在会话切换时触发 data-dsh-session-enter')
  assert.match(sidebarSrc, /\[data-story-phase\]/, 'sidebar.js 应在 StoryLoading 在场时避让避免叠播')
  assert.match(tavernCss, /@keyframes dsh-session-enter/, 'tavern.css 应定义 dsh-session-enter')
  assert.match(tavernCss, /:root\[data-dsh-motion="reduced"\] \.dsh-tavern-full-context/, 'tavern.css 应对 full-context 接入减弱动效')
  assert.match(tavernCss, /:root\[data-dsh-motion="reduced"\] \.dsh-tavern-greeting-preview/, 'tavern.css 应对 greeting-preview 接入减弱动效')

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <div data-conversation-session="s2">
      <div data-conversation-scroll>
        <div data-chat-flow id="flow">会话内容</div>
      </div>
    </div>
    <section class="dsh-tavern-full-context" id="ctx-view">完整上下文</section>
    <div class="dsh-tavern-greeting-preview" id="greet">开场白</div>
  </body></html>`)
  await page.addStyleTag({ content: tavernCss })

  const active = await page.evaluate(() => {
    const flow = document.getElementById('flow')
    flow.dataset.dshSessionEnter = 'true'
    flow.addEventListener('animationend', e => { if (e.target === flow) flow.removeAttribute('data-dsh-session-enter') })
    return {
      flowAnim: getComputedStyle(flow).animationName,
      flowTransform: getComputedStyle(flow).transform,
      ctxAnim: getComputedStyle(document.getElementById('ctx-view')).animationName,
      greetAnim: getComputedStyle(document.getElementById('greet')).animationName,
    }
  })
  assert.equal(active.flowAnim, 'dsh-session-enter')
  assert.equal(active.flowTransform, 'none', '主会话淡入不应修改 transform')
  assert.equal(active.ctxAnim, 'dsh-mode-fade-in')
  assert.equal(active.greetAnim, 'dsh-mode-fade-in')
  await page.waitForFunction(() => !document.getElementById('flow').hasAttribute('data-dsh-session-enter'))

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-motion', 'reduced')
    document.getElementById('flow').dataset.dshSessionEnter = 'true'
  })
  const reduced = await page.evaluate(() => ({
    flowAnim: getComputedStyle(document.getElementById('flow')).animationName,
    ctxAnim: getComputedStyle(document.getElementById('ctx-view')).animationName,
    greetAnim: getComputedStyle(document.getElementById('greet')).animationName,
  }))
  assert.equal(reduced.flowAnim, 'none')
  assert.equal(reduced.ctxAnim, 'none')
  assert.equal(reduced.greetAnim, 'none')
})

test('宿主标签栏实测：顶部视图下划线滑动与淡入、右侧 Dockkit 胶囊/纸张下划线自适应及减弱动效', async t => {
  const viewTabsSrc = read('tavern-plugin/src/client/modules/view-tabs.js')
  const sidebarStartSrc = read('tavern-plugin/src/client/modules/sidebar-start.js')
  const stripStart = sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY =')
  const stripEnd = sidebarStartSrc.indexOf('function registerTavernPhonePanel(')
  assert.ok(stripStart >= 0 && stripEnd > stripStart, '应能定位 sidebar-start.js 中的标签栏辅助逻辑')
  const dockStripScript = sidebarStartSrc.slice(stripStart, stripEnd)

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  // A. 顶部视图标签栏（桌面宿主 --dsh-tab-hit-inline: 10px）+ 右侧 Dockkit 默认胶囊皮肤
  {
    const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
    t.after(() => page.close())
    await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
      <style>
        body { margin: 0; padding: 20px; font-family: sans-serif; }
        .wSkVaW_tabs { display: flex; align-items: center; }
        .wSkVaW_viewTabs { display: flex; gap: 32px; }
        .wSkVaW_tab {
          --dsh-tab-hit-inline: 10px;
          position: relative; box-sizing: border-box;
          margin: 0 calc(-1 * var(--dsh-tab-hit-inline));
          padding: 10px var(--dsh-tab-hit-inline) 9px;
          border: 0; background: transparent; font-size: 13px; cursor: pointer;
        }
        .wSkVaW_tab::after {
          content: ''; position: absolute; left: var(--dsh-tab-hit-inline); right: var(--dsh-tab-hit-inline); bottom: 0; height: 2px; background: rgb(65, 118, 230); opacity: 0;
        }
        .wSkVaW_tab[aria-selected="true"]::after { opacity: 1; }
        .host_pane { display: flex; flex-direction: column; width: 380px; margin-top: 24px; }
        .host_tabStrip { display: flex; align-items: center; gap: 6px; padding: 6px; }
        .host_stripTabs { display: flex; align-items: center; gap: 4px; overflow-x: auto; flex: 1 1 auto; min-width: 0; }
        .host_tab { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; background: transparent; cursor: pointer; white-space: nowrap; }
        .host_tab[aria-selected="true"] { background: rgb(238, 242, 247); border-radius: 8px; }
        .host_paneBody { padding: 12px; }
      </style>
      <div data-phase="active">
        <header>
          <div class="wSkVaW_tabs">
            <div class="wSkVaW_viewTabs" role="tablist" data-conversation-tabs="">
              <button type="button" role="tab" aria-selected="true" class="wSkVaW_tab">对话</button>
              <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">轨迹</button>
              <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">完整上下文</button>
              <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">画廊</button>
            </div>
          </div>
        </header>
        <main id="host-view-body">对话正文</main>
      </div>
      <div data-sidebar-right-panel="dock" data-sidebar-right-open="true">
        <div class="host_pane" data-dockkit-pane="p1">
          <div class="host_tabStrip" role="tablist" data-dockkit-strip="p1">
            <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="p1">
              <div role="tab" aria-selected="true" class="host_tab" data-dockkit-tab="t1"><span data-dockkit-tab-title>素材库</span></div>
              <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t2"><span data-dockkit-tab-title>舞台素材</span></div>
              <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t3"><span data-dockkit-tab-title>酒馆状态</span></div>
            </div>
          </div>
          <div class="host_paneBody" id="dock-body">面板内容</div>
        </div>
      </div>
    </body></html>`)
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    await page.addScriptTag({
      content: `
        const displayPreferences = {
          snapshot: () => ({ viewTabs: { items: ['chat', 'trajectory', 'dsh-tavern:full-context', 'dsh-tavern:gallery'] } }),
          subscribe: () => () => {}
        };
        ${primitivesSrc}
        ${viewTabsSrc}
        ${dockStripScript}
        window.__viewTabs = installTavernViewTabLayout({
          document,
          slots: {
            entries: () => [
              { options: { id: 'chat', label: '对话' } },
              { options: { id: 'trajectory', label: '轨迹' } },
              { options: { id: 'dsh-tavern:full-context', label: '完整上下文' } },
              { options: { id: 'dsh-tavern:gallery', label: '画廊' } }
            ]
          }
        });
        window.__dockStrip = installTavernPhoneTabStrip({
          view: window,
          doc: document,
          narrow: window.matchMedia('(max-width: 767px)')
        });
      `,
    })
    await page.waitForFunction(() => {
      const vtRow = document.querySelector('[data-conversation-tabs]')
      const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
      const vtInd = vtRow?.querySelector('[data-dsh-host-tab-indicator]')
      const dockInd = dockRow?.querySelector('[data-dsh-host-tab-indicator]')
      return vtRow?.dataset.sliding === 'ready' && dockRow?.dataset.sliding === 'ready'
        && vtInd && dockInd && !vtInd.hasAttribute('data-instant') && !dockInd.hasAttribute('data-instant')
    })

    const init = await page.evaluate(() => {
      const vtRow = document.querySelector('[data-conversation-tabs]')
      const vtInd = vtRow.querySelector('[data-dsh-host-tab-indicator]')
      const vtBtn = vtRow.querySelector('button[aria-selected="true"]')
      const vtBtnRect = vtBtn.getBoundingClientRect()
      const vtRowRect = vtRow.getBoundingClientRect()
      const vtCs = getComputedStyle(vtBtn)
      const vtMatch = /translate3d\(([-\d.]+)px,\s*[-\d.]+px,\s*[-\d.]+(?:px)?\)\s*scaleX\(([-\d.]+)\)/.exec(vtInd.style.transform)
      const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
      const dockInd = dockRow.querySelector('[data-dsh-host-tab-indicator]')
      const dockBtn = dockRow.querySelector('[role="tab"][aria-selected="true"]')
      return {
        vtReady: vtRow.dataset.sliding,
        vtAnimate: vtRow.dataset.slidingAnimate || null,
        vtAfterOpacity: getComputedStyle(vtBtn, '::after').opacity,
        vtX: vtMatch ? parseFloat(vtMatch[1]) : NaN,
        vtW: vtMatch ? parseFloat(vtMatch[2]) : NaN,
        vtExpectX: vtBtnRect.left - vtRowRect.left + parseFloat(vtCs.paddingLeft),
        vtExpectW: vtBtnRect.width - parseFloat(vtCs.paddingLeft) - parseFloat(vtCs.paddingRight),
        dockReady: dockRow.dataset.sliding,
        dockVariant: dockRow.dataset.slidingVariant,
        dockIndBg: getComputedStyle(dockInd).backgroundColor,
        dockIndRadius: getComputedStyle(dockInd).borderRadius,
        dockActiveBg: getComputedStyle(dockBtn).backgroundColor,
      }
    })
    assert.equal(init.vtReady, 'ready')
    assert.equal(init.vtAnimate, null, '顶部视图首次挂载不应飞入')
    assert.equal(init.vtAfterOpacity, '0', '应隐藏宿主静态 ::after 下划线')
    assert.ok(Math.abs(init.vtX - init.vtExpectX) <= 1.5, `顶部下划线 X(${init.vtX}) 应对齐文字左缘(${init.vtExpectX})`)
    assert.ok(Math.abs(init.vtW - init.vtExpectW) <= 1.5, `顶部下划线宽(${init.vtW}) 应对齐文字宽(${init.vtExpectW})`)
    assert.equal(init.dockReady, 'ready')
    assert.equal(init.dockVariant, 'pill', '默认胶囊皮肤应识别为 pill 模式')
    assert.equal(init.dockIndBg, 'rgb(238, 242, 247)', '胶囊滑块应 1:1 承接宿主选中底色')
    assert.equal(init.dockIndRadius, '8px')
    assert.equal(init.dockActiveBg, 'rgba(0, 0, 0, 0)', '激活 tab 自身底色应透明化以免双影')

    // 模拟切换 tab
    const afterSwitch = await page.evaluate(async () => {
      const vtRow = document.querySelector('[data-conversation-tabs]')
      const vtBtns = vtRow.querySelectorAll('button[role="tab"]')
      vtBtns[0].setAttribute('aria-selected', 'false')
      vtBtns[2].setAttribute('aria-selected', 'true')
      const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
      const dockTabs = dockRow.querySelectorAll('[role="tab"]')
      dockTabs[0].setAttribute('aria-selected', 'false')
      dockTabs[2].setAttribute('aria-selected', 'true')
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const viewBody = document.getElementById('host-view-body')
      const dockBody = document.getElementById('dock-body')
      const vtInd = vtRow.querySelector('[data-dsh-host-tab-indicator]')
      const dockInd = dockRow.querySelector('[data-dsh-host-tab-indicator]')
      return {
        vtAnimate: vtRow.dataset.slidingAnimate,
        vtDur: getComputedStyle(vtInd).transitionDuration,
        viewEnter: viewBody.getAttribute('data-dsh-view-enter'),
        viewAnim: getComputedStyle(viewBody).animationName,
        viewTransform: getComputedStyle(viewBody).transform,
        dockAnimate: dockRow.dataset.slidingAnimate,
        dockDur: getComputedStyle(dockInd).transitionDuration,
        paneEnter: dockBody.getAttribute('data-dsh-pane-enter'),
        paneAnim: getComputedStyle(dockBody).animationName,
        paneTransform: getComputedStyle(dockBody).transform,
      }
    })
    assert.equal(afterSwitch.vtAnimate, 'true')
    assert.notEqual(afterSwitch.vtDur, '0s')
    assert.equal(afterSwitch.viewEnter, 'true')
    assert.equal(afterSwitch.viewAnim, 'dsh-mode-fade-in')
    assert.equal(afterSwitch.viewTransform, 'none', '视图淡入不应修改 transform')
    assert.equal(afterSwitch.dockAnimate, 'true')
    assert.notEqual(afterSwitch.dockDur, '0s')
    assert.equal(afterSwitch.paneEnter, 'true')
    assert.equal(afterSwitch.paneAnim, 'dsh-mode-fade-in')
    assert.equal(afterSwitch.paneTransform, 'none', '面板淡入不应修改 transform')

    await page.waitForFunction(() =>
      !document.getElementById('host-view-body').hasAttribute('data-dsh-view-enter')
      && !document.getElementById('dock-body').hasAttribute('data-dsh-pane-enter')
    )

    // 减弱动效 data-dsh-motion="reduced"
    await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion', 'reduced'))
    const reduced = await page.evaluate(async () => {
      const vtRow = document.querySelector('[data-conversation-tabs]')
      const vtBtns = vtRow.querySelectorAll('button[role="tab"]')
      vtBtns[2].setAttribute('aria-selected', 'false')
      vtBtns[1].setAttribute('aria-selected', 'true')
      const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
      const dockTabs = dockRow.querySelectorAll('[role="tab"]')
      dockTabs[2].setAttribute('aria-selected', 'false')
      dockTabs[1].setAttribute('aria-selected', 'true')
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return {
        vtDur: getComputedStyle(vtRow.querySelector('[data-dsh-host-tab-indicator]')).transitionDuration,
        dockDur: getComputedStyle(dockRow.querySelector('[data-dsh-host-tab-indicator]')).transitionDuration,
        viewEnter: document.getElementById('host-view-body').hasAttribute('data-dsh-view-enter'),
        paneEnter: document.getElementById('dock-body').hasAttribute('data-dsh-pane-enter'),
      }
    })
    assert.equal(reduced.vtDur, '0s')
    assert.equal(reduced.dockDur, '0s')
    assert.equal(reduced.viewEnter, false)
    assert.equal(reduced.paneEnter, false)
  }


})

test('性能回归：无同步 offsetWidth 重排，style/非主题类变更不重采样滑块，正文流插入不扫设置导航', async t => {
  assert.doesNotMatch(primitivesSrc, /void\s+\w+\.offsetWidth/, 'primitives.js 不应使用 void el.offsetWidth 强制同步重排')
  assert.doesNotMatch(sidebarSrc, /void\s+\w+\.offsetWidth/, 'sidebar.js 不应使用 void el.offsetWidth 强制同步重排')
  const viewTabsSrc = read('tavern-plugin/src/client/modules/view-tabs.js')
  const sidebarStartSrc = read('tavern-plugin/src/client/modules/sidebar-start.js')
  const settingsNavSrc = read('tavern-plugin/src/client/settings-nav-icons.js')
  const stripStart = sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY =')
  const stripEnd = sidebarStartSrc.indexOf('function registerTavernPhonePanel(')
  const dockStripScript = sidebarStartSrc.slice(stripStart, stripEnd)

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  t.after(() => page.close())
  await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <style>
      .host_pane { display: flex; flex-direction: column; width: 380px; }
      .host_stripTabs { display: flex; align-items: center; gap: 4px; }
      .host_tab { padding: 4px 10px; border-radius: 8px; background: transparent; }
      .host_tab[aria-selected="true"] { background: rgb(238, 242, 247); }
    </style>
    <div data-conversation-session="s1">
      <div data-conversation-scroll>
        <div data-chat-flow id="flow"></div>
      </div>
    </div>
    <div data-sidebar-right-panel="dock" data-sidebar-right-open="true">
      <div class="host_pane" data-dockkit-pane="p1">
        <div role="tablist" data-dockkit-strip="p1">
          <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="p1">
            <div role="tab" aria-selected="true" class="host_tab" data-dockkit-tab="t1"><span data-dockkit-tab-title>素材</span></div>
            <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t2"><span data-dockkit-tab-title>状态</span></div>
          </div>
        </div>
      </div>
    </div>
  </body></html>`)
  await page.addStyleTag({ content: tavernCss })
  await page.addScriptTag({
    content: `
      window.__navQueryCount = 0;
      const origQS = Element.prototype.querySelector;
      Element.prototype.querySelector = function (sel) {
        if (typeof sel === 'string' && sel.includes('_navList')) window.__navQueryCount++;
        return origQS.call(this, sel);
      };
      const displayPreferences = {
        snapshot: () => ({ viewTabs: { items: ['chat'] } }),
        subscribe: () => () => {}
      };
      ${primitivesSrc}
      ${viewTabsSrc}
      ${dockStripScript}
      ${settingsNavSrc}
      installTavernPhoneTabStrip({ view: window, doc: document, narrow: window.matchMedia('(max-width: 767px)') });
      installSettingsNavIcons({ entries: () => [], subscribe: () => () => {} }, document);
    `,
  })
  await page.waitForFunction(() => {
    const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
    const ind = dockRow?.querySelector('[data-dsh-host-tab-indicator]')
    return dockRow?.dataset.sliding === 'ready' && ind && !ind.hasAttribute('data-instant')
  })

  const result = await page.evaluate(async () => {
    const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
    let slidingAttrRemoved = 0
    const watch = new MutationObserver(records => {
      for (const r of records) {
        if (r.type === 'attributes' && r.attributeName === 'data-sliding' && !dockRow.hasAttribute('data-sliding')) {
          slidingAttrRemoved++
        }
      }
    })
    watch.observe(dockRow, { attributes: true, attributeFilter: ['data-sliding'] })

    const origGcs = window.getComputedStyle
    let dockGcsCount = 0
    window.getComputedStyle = function (el, pseudo) {
      if (el && el.closest && el.closest('[data-dockkit-strip-tabs]')) dockGcsCount++
      return origGcs.call(window, el, pseudo)
    }

    // 修改 html/body style 与非主题类名，不应触发滑块重采样
    document.documentElement.style.setProperty('--dsh-test-inset', '12px')
    document.body.style.setProperty('--dsh-test-body', '1px')
    document.body.classList.add('dsh-tavern-sessions-pending')
    document.body.classList.remove('dsh-tavern-sessions-pending')
    document.body.classList.add('dsh-tavern-picker-open')

    // Let the initial ResizeObserver deliveries settle before counting list edits.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pane = document.querySelector('[data-dockkit-pane]')
    let dockReads = 0
    const rect = dockRow.getBoundingClientRect.bind(dockRow)
    dockRow.getBoundingClientRect = () => { dockReads++; return rect() }
    const list = document.createElement('section')
    pane.appendChild(list)
    for (let i = 0; i < 30; i++) {
      const row = document.createElement('div')
      row.innerHTML = '<button role="tab" aria-selected="false">筛选</button>'
      list.appendChild(row)
      row.firstChild.setAttribute('aria-selected', 'true')
    }

    // 正文流批量插入节点，不应扫描设置导航 _navList
    const navBefore = window.__navQueryCount
    const flow = document.getElementById('flow')
    for (let i = 0; i < 30; i++) {
      const p = document.createElement('div')
      p.innerHTML = '<span>段落 ' + i + '</span>'
      flow.appendChild(p)
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    watch.disconnect()
    window.getComputedStyle = origGcs
    return {
      slidingAttrRemoved,
      dockReads,
      dockGcsCount,
      navScanDelta: window.__navQueryCount - navBefore,
      dockReady: dockRow.dataset.sliding,
    }
  })

  assert.equal(result.slidingAttrRemoved, 0, '修改 style 或非主题类名不应重置 data-sliding')
  assert.equal(result.dockReads, 0, '右栏工作台内容和内层标签变化不重新测量宿主标签条')
  assert.equal(result.dockGcsCount, 0, '修改 style 或非主题类名不应触发 Dockkit 滑块 getComputedStyle 重采样')
  assert.equal(result.navScanDelta, 0, '正文流插入节点不应触发设置导航 _navList 扫描')
  assert.equal(result.dockReady, 'ready')
})

test('轻按仅改变图标，菜单定位不移动，弹窗淡入与减弱动效互斥', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<button class="dsh-tavern-start-card" style="width:140px;height:48px">
    <span class="dsh-tavern-start-icon" style="display:inline-block">☆</span> 打开
    </button><main></main>`)
  await page.addStyleTag({ content: read('tavern-plugin/src/ui/motion.css') })
  const button = page.locator('button')
  const box = await button.boundingBox()
  await page.mouse.move(box.x + 12, box.y + 12)
  await page.mouse.down()
  const press = await page.evaluate(async () => {
    const icon = document.querySelector('.dsh-tavern-start-icon')
    await Promise.all(icon.getAnimations().map(a => a.finished))
    return getComputedStyle(icon).scale
  })
  assert.equal(press, '0.91')
  assert.deepEqual(await button.boundingBox(), box)
  await page.mouse.up()
  const enter = () => page.evaluate(() => {
    document.querySelector('main').innerHTML = '<div role="dialog" class="dt-dialog">确认</div><div class="dt-menu-popover">菜单</div>'
    return [...document.querySelectorAll('main > div')].map(el =>
      el.getAnimations().map(a => a.transitionProperty).sort())
  })
  assert.deepEqual(await enter(), [['opacity', 'translate'], ['opacity']])
  await page.evaluate(() => { document.documentElement.dataset.dshMotion = 'reduced' })
  assert.deepEqual(await enter(), [[], []])
  await page.mouse.down()
  assert.equal(await page.locator('span').evaluate(el => getComputedStyle(el).scale), 'none')
  await page.mouse.up()
})
