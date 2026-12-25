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
const drawerSrc = read('tavern-plugin/src/client/modules/native-session-drawer.js')
const tavernCss = read('tavern-plugin/lib/client-assets/tavern.css')
const themeCss = read('tavern-plugin/lib/client-assets/theme.css')

function extractSegmentedSource() {
  const start = inlineFieldSrc.indexOf('function Segmented(props)')
  const end = inlineFieldSrc.indexOf('// the one slider', start)
  assert.ok(start > 0 && end > start, '未找到 Segmented 组件源码')
  return inlineFieldSrc.slice(start, end)
}

async function bundleReactBrowserRuntime() {
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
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

function extractNativeSidebarLayout() {
  const start = drawerSrc.indexOf('function nativeSidebarLayout(')
  const end = drawerSrc.indexOf('// Only Android', start)
  assert.ok(start > 0 && end > start, '未找到 nativeSidebarLayout 函数')
  return drawerSrc.slice(start, end)
}

test('静态约束：各高频切换控件接入滑动指示器，舞台皮肤保持跳过，减弱动效走单一事实源', () => {
  assert.match(primitivesSrc, /function useSlidingIndicator\(/, 'primitives.js 应提供 useSlidingIndicator')
  assert.match(primitivesSrc, /sliding\.element/, 'DshTabs 应渲染 sliding.element')
  assert.match(sidebarSrc, /useSlidingIndicator\(modeSwitchRef,\s*uiMode/, 'sidebar.js 应对 mode-switch 接入滑动指示器')
  assert.match(sidebarSrc, /data-mode-enter/, 'sidebar.js 应触发方向性 data-mode-enter')
  assert.match(read('tavern-plugin/src/client/asset-pack-ui.js'), /useSlidingIndicator\(tabsLineRef,\s*current/, 'PackKindNav 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/asset-pack-setup-ui.js'), /useSlidingIndicator\(tabsLineRef,\s*step/, 'StageSetupSteps 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/asset-pack-figure-ui.js'), /useSlidingIndicator\(tabsRef,\s*tab/, 'FigureTabs 应接入下划线滑块')
  assert.match(read('tavern-plugin/src/client/features/story-graph-panel.js'), /useSlidingIndicator\(sgTabsRef,\s*inspectorTab/, 'story-graph-panel 应接入页签滑块')
  assert.match(read('tavern-plugin/src/client/features/turn-history.js'), /useSlidingIndicator\(panelTabsRef,\s*active/, 'turn-history 应接入面板页签滑块')

  const tavernClean = tavernCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const tavernReducedQueries = tavernClean.match(/@media[^{]*prefers-reduced-motion/g) || []
  assert.equal(tavernReducedQueries.length, 0, `tavern.css 应统一收敛到 data-dsh-motion，不应再含 prefers-reduced-motion（当前 ${tavernReducedQueries.length}）`)
  const themeClean = themeCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(themeClean.match(/@media[^{]*prefers-reduced-motion/g)?.length, 1, 'theme.css 应仅保留既有一条 prefers-reduced-motion')
  assert.match(themeClean, /animation:\s*fork-vscroll-edges/, 'theme.css 应保留 fork-vscroll-edges 滚动阴影动画')
  assert.match(read('tavern-plugin/src/client/asset-pack-widgets.js'), /data-pop-open/, 'Popover 与 useContextMenu 应挂载 data-pop-open')
  assert.match(inlineFieldSrc, /data-pop-state/, 'useInlinePopup 应挂载 data-pop-state 两拍过渡')
  assert.match(sidebarSrc, /IconChevronRightOutlineRegular/, '历史分组折叠箭头应保持单一图标由 CSS 旋转')
})

test('浏览器实测：mode-switch / DshTabs / Segmented 滑块跟随、方向性入场与清理、减弱动效与抽屉取色', async t => {
  const reactBundle = await bundleReactBrowserRuntime()
  const segmentedSrc = extractSegmentedSource()
  const layoutSrc = extractNativeSidebarLayout()

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <style>
      :root {
        --dsw-alias-interactive-bg-hover: rgba(128,128,128,.16);
        --dsw-specific-input-major: rgb(255, 255, 255);
        --dsw-alias-label-secondary: rgb(90, 95, 105);
        --dsw-alias-label-primary: rgb(15, 17, 21);
        --dsh-tavern-accent-active: rgb(65, 118, 230);
        --dsw-shadow-lv1: 0 1px 2px rgba(0,0,0,.08);
        --dsh-ui-border: rgba(0,0,0,.12);
        --dsh-ui-surface-sunken: rgb(242, 243, 245);
        --dsh-ui-surface-lowest: rgb(255, 255, 255);
        --dsh-ui-text: rgb(15, 17, 21);
        --dsh-ui-text-secondary: rgb(90, 95, 105);
        --dsh-ui-accent: rgb(65, 118, 230);
        --dsh-ui-radius-sm: 6px;
        --dsh-ui-radius-md: 10px;
        --dsh-ui-space-1: 4px;
        --dsh-ui-space-3: 12px;
        --dsh-ui-fs-xs: 12px;
        --dsh-ui-fs-sm: 13px;
        --dsh-ui-font-sans: sans-serif;
      }
      body { margin: 0; padding: 20px; font-family: sans-serif; }
      .dsh-tavern-sidebar { width: 260px; color: rgb(15, 17, 21); }
      .dsh-tavern-side-list { min-height: 60px; }
      .dsh-tavern-side-new { border-top: 1px solid rgba(0,0,0,.12); background: rgb(245,246,248); }
      .dsh-tavern-side-collapse { background: rgb(250,250,250); }
    </style>
    <div id="app"></div>
  </body></html>`)
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  await page.addScriptTag({ content: reactBundle })
  await page.addScriptTag({
    content: `
      ${primitivesSrc}
      ${segmentedSrc}
      ${layoutSrc}
      window.nativeSidebarLayout = nativeSidebarLayout;
      const h = React.createElement;
      function Demo() {
        const [mode, setMode] = React.useState('play');
        const [tab, setTab] = React.useState('a');
        const [seg, setSeg] = React.useState('s1');
        const [galSeg, setGalSeg] = React.useState('g1');
        const modeSwitchRef = React.useRef(null);
        const listRef = React.useRef(null);
        const prevRef = React.useRef(mode);
        const modeSliding = useSlidingIndicator(modeSwitchRef, mode, { variant: 'pill', selector: 'button.active' });
        React.useLayoutEffect(() => {
          if (prevRef.current === mode) return;
          const order = ['play', 'card'];
          const dir = order.indexOf(mode) >= order.indexOf(prevRef.current) ? 'forward' : 'backward';
          prevRef.current = mode;
          const el = listRef.current;
          if (!el) return;
          el.removeAttribute('data-mode-enter');
          void el.offsetWidth;
          el.dataset.modeEnter = dir;
          const onEnd = e => { if (e.target === el) el.removeAttribute('data-mode-enter'); };
          el.addEventListener('animationend', onEnd);
          const timer = setTimeout(() => el.removeAttribute('data-mode-enter'), 260);
          return () => { el.removeEventListener('animationend', onEnd); clearTimeout(timer); };
        }, [mode]);
        window.__listRef = listRef;
        return h(React.Fragment, null,
          h('div', { className: 'dsh-tavern-sidebar' },
            h('div', { className: 'dsh-tavern-side-collapse' }, '收起'),
            h('div', { ref: modeSwitchRef, className: 'dsh-tavern-mode-switch' },
              modeSliding.element,
              h('button', { type: 'button', 'data-native-mode': 'play', className: mode === 'play' ? 'active' : '', onClick: () => setMode('play') }, '游玩'),
              h('button', { type: 'button', 'data-native-mode': 'card', className: mode === 'card' ? 'active' : '', onClick: () => setMode('card') }, '卡片')
            ),
            h('button', { type: 'button', className: 'dsh-tavern-side-new' }, mode === 'play' ? '新开游玩' : '新建卡片'),
            h('div', { className: 'dsh-tavern-history-heading' }, h('span', null, mode === 'play' ? '游玩历史' : '卡片历史'), h('button', { type: 'button' }, '管理')),
            h('div', { ref: listRef, className: 'dsh-tavern-side-list' },
              h('div', { className: 'dsh-tavern-side-row active', 'data-native-session': 's1' },
                h('div', { className: 'dsh-tavern-side-row-title' }, mode === 'play' ? '游玩条目' : '卡片条目'))
            )
          ),
          h('div', { className: 'ap-ui' },
            h(DshTabs, {
              label: '视图',
              value: tab,
              onChange: setTab,
              items: [{ id: 'a', label: '短' }, { id: 'b', label: '较长标签项' }, { id: 'c', label: '第三项' }],
            }),
            h('div', { className: 'dsh-tab-panel-enter', key: tab }, '面板 ' + tab),
            h(Segmented, {
              label: '分段',
              value: seg,
              onChange: setSeg,
              options: [['s1', '选项一'], ['s2', '选项二']],
            }),
            h(Segmented, {
              base: 'fork-gal-config-seg',
              label: '舞台分段',
              value: galSeg,
              onChange: setGalSeg,
              options: [['g1', '甲'], ['g2', '乙']],
            })
          )
        );
      }
      window.__root = createRoot(document.getElementById('app'));
      window.__root.render(h(Demo));
    `,
  })

  await page.waitForFunction(() => document.querySelector('.dsh-tavern-mode-switch')?.dataset.sliding === 'ready')

  // 1. 首次挂载就绪但不飞入动画；舞台皮肤 Segmented 不渲染滑块
  const initial = await page.evaluate(() => {
    const sw = document.querySelector('.dsh-tavern-mode-switch')
    const ind = sw.querySelector('.dsh-sliding-indicator')
    const btn = sw.querySelector('button.active')
    const galSeg = document.querySelector('.fork-gal-config-seg')
    const handles = Object.assign(new WeakMap(), { serial: 0 })
    const layout = window.nativeSidebarLayout(window, { sideList: window.__listRef }, handles, new Map())
    return {
      sliding: sw.dataset.sliding,
      slidingAnimate: sw.dataset.slidingAnimate || null,
      indTransform: ind.style.transform,
      btnLeft: btn.offsetLeft,
      btnWidth: btn.offsetWidth,
      indWidth: parseFloat(ind.style.width),
      galIndicatorCount: galSeg.querySelectorAll('.dsh-sliding-indicator').length,
      drawerTabBg: getComputedStyle(ind).backgroundColor,
      drawerTabArgb: layout.colors.tab,
      drawerTabAlpha: (layout.colors.tab >>> 24) & 255,
      drawerTabAttr: sw.dataset.sliding,
      indCount: sw.querySelectorAll('.dsh-sliding-indicator').length,
      layoutColors: layout.colors,
    }
  })
  assert.equal(initial.sliding, 'ready')
  assert.equal(initial.slidingAnimate, null, '首次挂载不应开启滑块飞入动画')
  assert.ok(Math.abs(initial.indWidth - initial.btnWidth) <= 1, '初始滑块宽度应与激活按钮一致')
  assert.equal(initial.galIndicatorCount, 0, '舞台皮肤 Segmented 不应渲染滑块')
  assert.equal(initial.drawerTabAlpha, 255, `nativeSidebarLayout 读取到的 colors.tab 应为非透明色 (bg=${initial.drawerTabBg}, colors=${JSON.stringify(initial.layoutColors)})`)

  // 2. 切换游玩 -> 卡片：滑块移动 + data-mode-enter="forward" -> animationend 后清理
  await page.click('.dsh-tavern-mode-switch button[data-native-mode="card"]')
  const afterForward = await page.evaluate(() => {
    const sw = document.querySelector('.dsh-tavern-mode-switch')
    const ind = sw.querySelector('.dsh-sliding-indicator')
    const btn = sw.querySelector('button.active')
    const list = document.querySelector('.dsh-tavern-side-list')
    const m = /translate3d\(([-\d.]+)px/.exec(ind.style.transform)
    return {
      slidingAnimate: sw.dataset.slidingAnimate,
      x: m ? parseFloat(m[1]) : NaN,
      btnLeft: btn.offsetLeft,
      modeEnter: list.dataset.modeEnter || null,
      transitionDur: getComputedStyle(ind).transitionDuration,
    }
  })
  assert.equal(afterForward.slidingAnimate, 'true')
  assert.ok(Math.abs(afterForward.x - afterForward.btnLeft) <= 1, `滑块 X(${afterForward.x}) 应对齐卡片按钮(${afterForward.btnLeft})`)
  assert.equal(afterForward.modeEnter, 'forward')
  assert.notEqual(afterForward.transitionDur, '0s')

  await page.waitForFunction(() => !document.querySelector('.dsh-tavern-side-list').hasAttribute('data-mode-enter'))

  // 3. 切回卡片 -> 游玩：方向应为 backward
  await page.click('.dsh-tavern-mode-switch button[data-native-mode="play"]')
  const backDir = await page.evaluate(() => document.querySelector('.dsh-tavern-side-list').dataset.modeEnter)
  assert.equal(backDir, 'backward')

  // 4. DshTabs 与 Segmented 滑块跟移
  await page.click('.dsh-ui-tabs button[data-dsh-tab="b"]')
  const tabCheck = await page.evaluate(() => {
    const root = document.querySelector('.dsh-ui-tabs')
    const ind = root.querySelector('.dsh-sliding-indicator')
    const btn = root.querySelector('button[aria-selected="true"]')
    const m = /translate3d\(([-\d.]+)px/.exec(ind.style.transform)
    return { animate: root.dataset.slidingAnimate, x: m ? parseFloat(m[1]) : NaN, left: btn.offsetLeft, w: parseFloat(ind.style.width), bw: btn.offsetWidth }
  })
  assert.equal(tabCheck.animate, 'true')
  assert.ok(Math.abs(tabCheck.x - tabCheck.left) <= 1)
  assert.ok(Math.abs(tabCheck.w - tabCheck.bw) <= 1)

  await page.click('.ap-segmented button:nth-of-type(2)')
  const segCheck = await page.evaluate(() => {
    const root = document.querySelector('.ap-segmented')
    const ind = root.querySelector('.dsh-sliding-indicator')
    const btn = root.querySelector('button[aria-pressed="true"]')
    const m = /translate3d\(([-\d.]+)px/.exec(ind.style.transform)
    return { animate: root.dataset.slidingAnimate, x: m ? parseFloat(m[1]) : NaN, left: btn.offsetLeft }
  })
  assert.equal(segCheck.animate, 'true')
  assert.ok(Math.abs(segCheck.x - segCheck.left) <= 1)

  // 5. data-dsh-motion="reduced" 下滑块过渡与入场动画全部关闭
  await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion', 'reduced'))
  await page.click('.dsh-tavern-mode-switch button[data-native-mode="card"]')
  await page.click('.dsh-ui-tabs button[data-dsh-tab="c"]')
  const reduced = await page.evaluate(() => {
    const ind = document.querySelector('.dsh-tavern-mode-switch .dsh-sliding-indicator')
    const list = document.querySelector('.dsh-tavern-side-list')
    const panel = document.querySelector('.dsh-tab-panel-enter')
    return {
      transitionDuration: getComputedStyle(ind).transitionDuration,
      listAnimationName: getComputedStyle(list).animationName,
      panelAnimationName: getComputedStyle(panel).animationName,
    }
  })
  assert.equal(reduced.transitionDuration, '0s')
  assert.equal(reduced.listAnimationName, 'none')
  assert.equal(reduced.panelAnimationName, 'none')
})

test('vm 兼容：nativeSidebarLayout 在缺少滑块节点时仍正常读取激活按钮颜色', () => {
  const layoutSrc = extractNativeSidebarLayout()
  const sandbox = {
    document: {
      querySelector: () => null,
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {}, getImageData: (_, __, w) => ({ data: new Uint8ClampedArray(w * 4).fill(200) }) }) }),
    },
  }
  vm.runInNewContext(layoutSrc + '\nglobalThis.__layout = nativeSidebarLayout;', sandbox)
  const makeEl = (extra = {}) => ({ dataset: {}, classList: { contains: () => false }, textContent: '文本', querySelector: () => null, querySelectorAll: () => [], ...extra })
  const activeBtn = makeEl({ classList: { contains: c => c === 'active' }, textContent: '游玩' })
  const modes = makeEl({
    querySelector: s => s === '.active' ? activeBtn : null,
    querySelectorAll: () => [activeBtn],
  })
  const rootEl = makeEl({
    querySelector: s => ({
      '.dsh-tavern-mode-switch': modes,
      '.dsh-tavern-side-new': makeEl(),
      '.dsh-tavern-history-heading': makeEl({ querySelector: () => makeEl() }),
    })[s] || null,
  })
  const listEl = { closest: () => rootEl, querySelectorAll: () => [], querySelector: () => null }
  const host = { document: sandbox.document, getComputedStyle: () => ({ color: 'rgb(1,2,3)', backgroundColor: 'rgb(4,5,6)', borderTopColor: 'rgb(7,8,9)' }) }
  const res = sandbox.__layout(host, { sideList: { current: listEl } }, Object.assign(new WeakMap(), { serial: 0 }), new Map())
  assert.ok(res && typeof res.colors.tab === 'number')
})

test('P1 浏览器实测：历史分组折叠旋转、InlineMenu 两拍过渡、Popover 方向进场及减弱动效', async t => {
  const reactBundle = await bundleReactBrowserRuntime()
  const glyphStart = inlineFieldSrc.indexOf('const INLINE_GLYPHS =')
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
          h('div', { className: 'dsh-tavern-sidebar' },
            h('section', { className: 'dsh-tavern-history-group' },
              h('button', { type: 'button', className: 'dsh-tavern-history-group-toggle', 'aria-expanded': expanded, onClick: () => setExpanded(v => !v) },
                h('span', { className: 'dsh-tavern-history-group-chevron', 'aria-hidden': true }, '▸'),
                h('span', { className: 'dsh-tavern-history-group-name' }, '测试分组')
              ),
              expanded ? h('div', { className: 'dsh-tavern-history-group-items' },
                h('div', { className: 'dsh-tavern-side-row' }, '条目一')
              ) : null
            )
          ),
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

  // 1. 历史分组展开：箭头目标旋转 90°，子列表播放 dsh-fold-enter
  await page.click('.dsh-tavern-history-group-toggle')
  await page.waitForSelector('.dsh-tavern-history-group-items')
  const groupState = await page.evaluate(() => {
    const chev = document.querySelector('.dsh-tavern-history-group-chevron')
    const items = document.querySelector('.dsh-tavern-history-group-items')
    return {
      chevTransition: getComputedStyle(chev).transitionProperty,
      chevTransformRule: chev.matches('.dsh-tavern-history-group-toggle[aria-expanded="true"] .dsh-tavern-history-group-chevron'),
      itemsAnim: getComputedStyle(items).animationName,
    }
  })
  assert.equal(groupState.chevTransition, 'transform')
  assert.equal(groupState.chevTransformRule, true)
  assert.equal(groupState.itemsAnim, 'dsh-fold-enter')
  await page.waitForTimeout(220)
  const rotatedMatrix = await page.evaluate(() => getComputedStyle(document.querySelector('.dsh-tavern-history-group-chevron')).transform)
  assert.equal(rotatedMatrix, 'matrix(0, 1, -1, 0, 0, 0)', '展开后箭头应旋转 90 度')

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
    chevDur: getComputedStyle(document.querySelector('.dsh-tavern-history-group-chevron')).transitionDuration,
    itemsAnim: getComputedStyle(document.querySelector('.dsh-tavern-history-group-items')).animationName,
    popDownAnim: getComputedStyle(document.querySelector('#pop-down')).animationName,
    popUpAnim: getComputedStyle(document.querySelector('#pop-up')).animationName,
    inlinePopDur: getComputedStyle(document.querySelector('.fork-inline-pop')).transitionDuration,
    inlineGlyphDur: getComputedStyle(document.querySelector('.fork-inline-trigger > .fork-inline-glyph[data-glyph="chevDown"]')).transitionDuration,
  }))
  assert.equal(reducedP1.chevDur, '0s')
  assert.equal(reducedP1.itemsAnim, 'none')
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
  const paperCss = read('tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css')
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

  // B. 纸张皮肤（paper.css）：顶部 padding:0 对齐 & 右侧 Dockkit 自动降级 underline 并扣除关闭位 padding
  {
    const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
    t.after(() => page.close())
    await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active" data-dream-skin="paper">
      <style>
        body { margin: 0; padding: 20px; font-family: sans-serif; }
        .host_pane { display: flex; flex-direction: column; width: 420px; margin-top: 20px; }
        .host_tabStrip { display: flex; align-items: center; }
        .host_stripTabs { display: flex; align-items: center; overflow-x: auto; flex: 1 1 auto; min-width: 0; }
        .host_tab { position: relative; display: flex; align-items: center; cursor: pointer; white-space: nowrap; }
      </style>
      <div data-slot="conversation.session.header">
        <div class="wSkVaW_tabs" role="tablist" data-conversation-tabs="">
          <button type="button" role="tab" aria-selected="true" class="wSkVaW_tab wSkVaW_tabActive">对话</button>
          <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">轨迹</button>
        </div>
      </div>
      <div data-sidebar-right-panel="dock" data-sidebar-right-open="true">
        <div class="host_pane" data-dockkit-pane="p1">
          <div class="host_tabStrip" role="tablist" data-dockkit-strip="p1">
            <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="p1">
              <div role="tab" aria-selected="true" class="host_tab" data-dockkit-tab="t1"><span data-dockkit-tab-title>素材库</span></div>
              <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t2"><span data-dockkit-tab-title>舞台素材</span></div>
            </div>
          </div>
          <div id="paper-body">内容</div>
        </div>
      </div>
    </body></html>`)
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    await page.addStyleTag({ content: paperCss })
    await page.addScriptTag({
      content: `
        const displayPreferences = {
          snapshot: () => ({ viewTabs: { items: ['chat', 'trajectory'] } }),
          subscribe: () => () => {}
        };
        ${primitivesSrc}
        ${viewTabsSrc}
        ${dockStripScript}
        installTavernViewTabLayout({
          document,
          slots: { entries: () => [{ options: { id: 'chat', label: '对话' } }, { options: { id: 'trajectory', label: '轨迹' } }] }
        });
        installTavernPhoneTabStrip({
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

    const paper = await page.evaluate(() => {
      const vtRow = document.querySelector('[data-conversation-tabs]')
      const vtInd = vtRow.querySelector('[data-dsh-host-tab-indicator]')
      const vtBtn = vtRow.querySelector('button[aria-selected="true"]')
      const vtMatch = /translate3d\(([-\d.]+)px,\s*[-\d.]+px,\s*[-\d.]+(?:px)?\)\s*scaleX\(([-\d.]+)\)/.exec(vtInd.style.transform)
      const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
      const dockInd = dockRow.querySelector('[data-dsh-host-tab-indicator]')
      const dockBtn = dockRow.querySelector('[role="tab"][aria-selected="true"]')
      const dockCs = getComputedStyle(dockBtn)
      const dockMatch = /translate3d\(([-\d.]+)px,\s*[-\d.]+px,\s*[-\d.]+(?:px)?\)\s*scaleX\(([-\d.]+)\)/.exec(dockInd.style.transform)
      return {
        vtW: vtMatch ? parseFloat(vtMatch[2]) : NaN,
        vtBtnW: vtBtn.getBoundingClientRect().width,
        dockVariant: dockRow.dataset.slidingVariant,
        dockIndClass: dockInd.className,
        dockW: dockMatch ? parseFloat(dockMatch[2]) : NaN,
        dockExpectW: dockBtn.getBoundingClientRect().width - parseFloat(dockCs.paddingLeft) - parseFloat(dockCs.paddingRight),
      }
    })
    assert.ok(Math.abs(paper.vtW - paper.vtBtnW) <= 1.5, `纸张皮肤下顶部下划线宽(${paper.vtW}) 应对齐按钮宽(${paper.vtBtnW})`)
    assert.equal(paper.dockVariant, 'underline', '纸张皮肤透明标签应自动切换为 underline 模式')
    assert.match(paper.dockIndClass, /is-underline/)
    assert.ok(Math.abs(paper.dockW - paper.dockExpectW) <= 1.5, `纸张皮肤下右栏下划线宽(${paper.dockW}) 应扣除右侧关闭位 padding(${paper.dockExpectW})`)
  }
})

test('移动端 390×844 实测：Dockkit 宽度变化不打断滑块、顶部视图、设置横向导航、多标签弹层、行动建议与 MVU 变量滑块', async t => {
  const { BASE_CSS } = await import('../tavern-plugin/packages/dsh-web-mobile/src/client/styles/base.css.ts')
  const { LAYOUT_CSS } = await import('../tavern-plugin/packages/dsh-web-mobile/src/client/styles/layout.css.ts')
  const reactBundle = await bundleReactBrowserRuntime()
  const viewTabsSrc = read('tavern-plugin/src/client/modules/view-tabs.js')
  const sidebarStartSrc = read('tavern-plugin/src/client/modules/sidebar-start.js')
  const settingsNavSrc = read('tavern-plugin/src/client/settings-nav-icons.js')
  const playPanelsSrc = read('tavern-plugin/src/client/features/play-interaction-panels.js')
  const mvuSrc = read('tavern-plugin/src/client/modules/mvu-variables.js')
  assert.match(playPanelsSrc, /useSlidingIndicator\(questionTabsRef/, 'CandidateQuestion 应接入 question-tabs 滑动指示器')
  assert.match(mvuSrc, /useSlidingIndicator\(mvuTabsRef/, 'TavernMvuVariables 应接入 mvu-tabs 滑动指示器')

  const stripStart = sidebarStartSrc.indexOf('const TAVERN_PHONE_PANEL_QUERY =')
  const stripEnd = sidebarStartSrc.indexOf('function registerTavernPhonePanel(')
  assert.ok(stripStart >= 0 && stripEnd > stripStart)
  const dockStripScript = sidebarStartSrc.slice(stripStart, stripEnd)

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  t.after(() => context.close())

  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body class="dsh-tavern-shell-active">
    <style>
      body { margin: 0; font-family: sans-serif; }
      .wSkVaW_header { display: grid; width: 390px; }
      .wSkVaW_tabs { display: flex; align-items: center; }
      .wSkVaW_viewTabs { display: flex; gap: 16px; }
      .wSkVaW_tab {
        --dsh-tab-hit-inline: 10px;
        position: relative; box-sizing: border-box;
        margin: 0 calc(-1 * var(--dsh-tab-hit-inline));
        padding: 10px var(--dsh-tab-hit-inline) 9px;
        border: 0; background: transparent; font-size: 13px; cursor: pointer; font-weight: 400;
      }
      .wSkVaW_tab[aria-selected="true"] { font-weight: 600; }
      .wSkVaW_tab::after {
        content: ""; position: absolute; left: var(--dsh-tab-hit-inline); right: var(--dsh-tab-hit-inline); bottom: 0; height: 2px; background: rgb(65, 118, 230); opacity: 0;
      }
      .wSkVaW_tab[aria-selected="true"]::after { opacity: 1; }
      .host_pane { display: flex; flex-direction: column; width: 390px; }
      .host_tabStrip { display: flex; align-items: center; gap: 6px; padding: 6px; width: 390px; box-sizing: border-box; }
      .host_stripTabs { display: flex; align-items: center; gap: 4px; overflow-x: auto; flex: 1 1 auto; min-width: 0; }
      .host_tab { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; background: transparent; cursor: pointer; white-space: nowrap; }
      .host_tab[aria-selected="true"] { background: rgb(238, 242, 247); border-radius: 8px; }
      .VOzbGW_navList { display: flex; flex-direction: row; gap: 4px; overflow-x: auto; padding: 8px; }
      .VOzbGW_navCell { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 12px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; white-space: nowrap; }
      .VOzbGW_navCell[aria-current="true"] { background: rgb(232, 236, 244); }
      .VOzbGW_options { padding: 12px; }
    </style>
    <div data-mobile-nav="frame">
      <div data-phase="active">
        <header class="wSkVaW_header">
          <div class="wSkVaW_headerLeading"></div>
          <div class="wSkVaW_tabs">
            <div class="wSkVaW_viewTabs" role="tablist" data-conversation-tabs="">
              <button type="button" role="tab" aria-selected="true" class="wSkVaW_tab">对话</button>
              <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">轨迹</button>
              <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab">完整上下文</button>
            </div>
          </div>
        </header>
        <main id="host-view-body">对话正文</main>
      </div>
      <div data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true">
        <div class="host_pane" data-dockkit-pane="p1">
          <div class="host_tabStrip" role="tablist" data-dockkit-strip="p1">
            <div class="host_stripTabs" role="presentation" data-dockkit-strip-tabs="p1">
              <div role="tab" aria-selected="true" class="host_tab" data-dockkit-tab="t1"><span data-dockkit-tab-title><span aria-hidden="true">I</span><span>素材</span></span><button data-dockkit-tab-close>x</button></div>
              <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t2"><span data-dockkit-tab-title><span aria-hidden="true">I</span><span>舞台素材长标题测试</span></span><button data-dockkit-tab-close>x</button></div>
              <div role="tab" aria-selected="false" class="host_tab" data-dockkit-tab="t3"><span data-dockkit-tab-title><span aria-hidden="true">I</span><span>酒馆状态</span></span><button data-dockkit-tab-close>x</button></div>
            </div>
          </div>
          <div class="host_paneBody" id="dock-body">面板内容</div>
        </div>
      </div>
    </div>
    <div data-shortcut-modal="settings" role="dialog" aria-modal="true">
      <nav class="VOzbGW_nav">
        <div class="VOzbGW_navList">
          <button type="button" class="VOzbGW_navCell" aria-current="true"><span class="host_navIcon"><svg width="14" height="14"></svg></span><span>通用设置</span></button>
          <button type="button" class="VOzbGW_navCell"><span class="host_navIcon"><svg width="14" height="14"></svg></span><span>模型</span></button>
          <button type="button" class="VOzbGW_navCell"><span class="host_navIcon"><svg width="14" height="14"></svg></span><span>DSH Tavern</span></button>
        </div>
      </nav>
      <div class="VOzbGW_options" id="settings-options">设置内容</div>
    </div>
    <div id="react-tabs-root"></div>
  </body></html>`)

  await page.addStyleTag({ content: BASE_CSS })
  await page.addStyleTag({ content: LAYOUT_CSS })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  await page.addScriptTag({ content: reactBundle })
  await page.addScriptTag({
    content: `
      const displayPreferences = {
        snapshot: () => ({ viewTabs: { items: ['chat', 'trajectory', 'dsh-tavern:full-context'] } }),
        subscribe: () => () => {}
      };
      ${primitivesSrc}
      ${viewTabsSrc}
      ${dockStripScript}
      ${settingsNavSrc}
      installTavernViewTabLayout({
        document,
        slots: { entries: () => [
          { options: { id: 'chat', label: '对话' } },
          { options: { id: 'trajectory', label: '轨迹' } },
          { options: { id: 'dsh-tavern:full-context', label: '完整上下文' } }
        ] }
      });
      installTavernPhoneTabStrip({
        view: window,
        doc: document,
        narrow: window.matchMedia('(max-width: 767px)')
      });
      installSettingsNavIcons({
        entries: () => [
          { options: { id: 'general', order: 0 } },
          { options: { id: 'models', order: 10 } },
          { options: { id: 'dsh-tavern', order: 110 } }
        ],
        subscribe: () => () => {}
      }, document);

      function MobileTavernTabsDemo() {
        const h = React.createElement;
        const [qTab, setQTab] = React.useState('featured');
        const [mTab, setMTab] = React.useState('fields');
        const qRef = React.useRef(null);
        const mRef = React.useRef(null);
        const qSliding = useSlidingIndicator(qRef, qTab, { variant: 'pill', selector: 'button[role="tab"][aria-selected="true"]', deps: [] });
        const mSliding = useSlidingIndicator(mRef, mTab, { variant: 'pill', selector: 'button[role="tab"][aria-selected="true"]', deps: [] });
        return h('div', null,
          h('div', { className: 'dsh-tavern-question dsh-tavern-candidate-question' },
            h('div', { ref: qRef, className: 'dsh-tavern-question-tabs', role: 'tablist' },
              qSliding.element,
              [['featured', '推荐'], ['alice', '爱丽丝']].map(([id, label]) =>
                h('button', { key: id, id: 'qt-' + id, type: 'button', role: 'tab', 'aria-selected': qTab === id, className: 'dsh-tavern-question-tab' + (qTab === id ? ' active' : ''), onClick: () => setQTab(id) }, label)
              )
            )
          ),
          h('div', { ref: mRef, className: 'dsh-ledger-tabs dsh-mvu-tabs', role: 'tablist' },
            mSliding.element,
            [['fields', '字段'], ['json', 'JSON']].map(([id, label]) =>
              h('button', { key: id, id: 'mt-' + id, type: 'button', role: 'tab', 'aria-selected': mTab === id, onClick: () => setMTab(id) }, label)
            )
          )
        );
      }
      window.createRoot(document.getElementById('react-tabs-root')).render(React.createElement(MobileTavernTabsDemo));
    `,
  })

  await page.waitForFunction(() => {
    const vtRow = document.querySelector('[data-conversation-tabs]')
    const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
    const navList = document.querySelector('.VOzbGW_navList')
    const qRow = document.querySelector('.dsh-tavern-question-tabs')
    const mRow = document.querySelector('.dsh-mvu-tabs')
    return [vtRow, dockRow, navList].every(el => {
      const ind = el?.querySelector('[data-dsh-host-tab-indicator]')
      return el?.dataset.sliding === 'ready' && ind && !ind.hasAttribute('data-instant')
    }) && qRow?.dataset.sliding === 'ready' && mRow?.dataset.sliding === 'ready'
  })

  // 1. 移动端 Dockkit + 顶部视图切换：即使容器宽度变化，前 3 帧内也不得误写 data-instant / 0s
  const switchCheck = await page.evaluate(async () => {
    const vtRow = document.querySelector('[data-conversation-tabs]')
    const dockRow = document.querySelector('[data-dockkit-strip-tabs]')
    const dockInd = dockRow.querySelector('[data-dsh-host-tab-indicator]')
    const dockW0 = dockRow.getBoundingClientRect().width
    const vtBtns = vtRow.querySelectorAll('button[role="tab"]')
    vtBtns[0].setAttribute('aria-selected', 'false')
    vtBtns[2].setAttribute('aria-selected', 'true')
    const dockTabs = dockRow.querySelectorAll('[role="tab"]')
    dockTabs[0].setAttribute('aria-selected', 'false')
    dockTabs[1].setAttribute('aria-selected', 'true')
    const frames = []
    for (let i = 0; i < 4; i++) {
      await new Promise(r => requestAnimationFrame(r))
      frames.push({
        dockW: Math.round(dockRow.getBoundingClientRect().width * 100) / 100,
        dockInstant: dockInd.getAttribute('data-instant'),
        dockDur: getComputedStyle(dockInd).transitionDuration,
      })
    }
    return { dockW0: Math.round(dockW0 * 100) / 100, frames }
  })
  assert.notEqual(switchCheck.dockW0, switchCheck.frames[0].dockW, '测试应触发移动端 Dockkit 容器宽度变化')
  for (const frame of switchCheck.frames.slice(1)) {
    assert.equal(frame.dockInstant, null, `切换过渡窗口内不应写入 data-instant: ${JSON.stringify(switchCheck)}`)
    assert.notEqual(frame.dockDur, '0s', `切换过渡窗口内不应打断 transitionDuration: ${JSON.stringify(switchCheck)}`)
  }

  // 2. 设置弹窗手机横向导航滑块 + nth-child 图标未错位 + 切页淡入
  const navCheck = await page.evaluate(async () => {
    const navList = document.querySelector('.VOzbGW_navList')
    const ind = navList.querySelector('[data-dsh-host-tab-indicator]')
    const btns = Array.from(navList.querySelectorAll('button'))
    const indIsLast = navList.lastElementChild === ind
    const thirdBefore = getComputedStyle(btns[2], '::before').content
    const thirdIconDisplay = getComputedStyle(btns[2].firstElementChild).display
    btns[0].removeAttribute('aria-current')
    btns[2].setAttribute('aria-current', 'true')
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const optionsEl = document.getElementById('settings-options')
    return {
      indIsLast,
      thirdBefore,
      thirdIconDisplay,
      navAnimate: navList.dataset.slidingAnimate,
      navIndDur: getComputedStyle(ind).transitionDuration,
      activeBg: getComputedStyle(btns[2]).backgroundColor,
      paneEnter: optionsEl.getAttribute('data-dsh-settings-pane-enter'),
      paneAnim: getComputedStyle(optionsEl).animationName,
    }
  })
  assert.equal(navCheck.indIsLast, true, '设置导航滑块必须 append 到末尾以免错位 nth-child 图标')
  assert.equal(navCheck.thirdBefore, '""', 'DSH Tavern 图标规则应仍命中第 3 个按钮')
  assert.equal(navCheck.thirdIconDisplay, 'none', 'DSH Tavern 原生占位图标应被隐藏')
  assert.equal(navCheck.navAnimate, 'true')
  assert.notEqual(navCheck.navIndDur, '0s')
  assert.equal(navCheck.activeBg, 'rgba(0, 0, 0, 0)', '选中按钮自身背景应透明化')
  assert.equal(navCheck.paneEnter, 'true')
  assert.equal(navCheck.paneAnim, 'dsh-mode-fade-in')

  // 3. 移动端多标签下拉总览弹层进退场
  const popCheck = await page.evaluate(() => {
    const btn = document.querySelector('[data-dsh-mobile-tab-switcher]')
    btn.click()
    const pop = document.querySelector('[data-dsh-mobile-tab-popover]')
    const openAnim = pop ? getComputedStyle(pop).animationName : ''
    btn.click()
    const queryAfterClose = Boolean(document.querySelector('[data-dsh-mobile-tab-popover]'))
    const leavingEl = document.querySelector('.dsh-tavern-mobile-tab-popover[data-leaving="true"]')
    const closeAnim = leavingEl ? getComputedStyle(leavingEl).animationName : ''
    return { openAnim, queryAfterClose, hasLeaving: Boolean(leavingEl), closeAnim }
  })
  assert.equal(popCheck.openAnim, 'dsh-mobile-tab-pop-in')
  assert.equal(popCheck.queryAfterClose, false, '关闭瞬间应同步移除 data-dsh-mobile-tab-popover 属性')
  assert.equal(popCheck.hasLeaving, true, '退场期间应标记 data-leaving="true"')
  assert.equal(popCheck.closeAnim, 'dsh-mobile-tab-pop-out')
  await page.waitForFunction(() => !document.querySelector('.dsh-tavern-mobile-tab-popover'))

  // 4. 行动建议视角 Tab 与 MVU 变量编辑 Tab 滑动指示器
  const tavernTabCheck = await page.evaluate(async () => {
    document.getElementById('qt-alice').click()
    document.getElementById('mt-json').click()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const qRow = document.querySelector('.dsh-tavern-question-tabs')
    const mRow = document.querySelector('.dsh-mvu-tabs')
    return {
      qAnimate: qRow.dataset.slidingAnimate,
      qDur: getComputedStyle(qRow.querySelector('.dsh-sliding-indicator')).transitionDuration,
      qActiveBg: getComputedStyle(document.getElementById('qt-alice')).backgroundColor,
      mAnimate: mRow.dataset.slidingAnimate,
      mDur: getComputedStyle(mRow.querySelector('.dsh-sliding-indicator')).transitionDuration,
      mActiveBg: getComputedStyle(document.getElementById('mt-json')).backgroundColor,
    }
  })
  assert.equal(tavernTabCheck.qAnimate, 'true')
  assert.notEqual(tavernTabCheck.qDur, '0s')
  assert.equal(tavernTabCheck.qActiveBg, 'rgba(0, 0, 0, 0)')
  assert.equal(tavernTabCheck.mAnimate, 'true')
  assert.notEqual(tavernTabCheck.mDur, '0s')
  assert.equal(tavernTabCheck.mActiveBg, 'rgba(0, 0, 0, 0)')

  // 5. 减弱动效 data-dsh-motion="reduced" 覆盖全部新增动效
  await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion', 'reduced'))
  const reducedCheck = await page.evaluate(async () => {
    const btn = document.querySelector('[data-dsh-mobile-tab-switcher]')
    btn.click()
    const popAnim = getComputedStyle(document.querySelector('[data-dsh-mobile-tab-popover]')).animationName
    btn.click()
    const leavingExists = Boolean(document.querySelector('.dsh-tavern-mobile-tab-popover'))
    const navList = document.querySelector('.VOzbGW_navList')
    const btns = Array.from(navList.querySelectorAll('button'))
    btns[2].removeAttribute('aria-current')
    btns[1].setAttribute('aria-current', 'true')
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    return {
      popAnim,
      leavingExists,
      navDur: getComputedStyle(navList.querySelector('[data-dsh-host-tab-indicator]')).transitionDuration,
      qDur: getComputedStyle(document.querySelector('.dsh-tavern-question-tabs .dsh-sliding-indicator')).transitionDuration,
      mDur: getComputedStyle(document.querySelector('.dsh-mvu-tabs .dsh-sliding-indicator')).transitionDuration,
    }
  })
  assert.equal(reducedCheck.popAnim, 'none')
  assert.equal(reducedCheck.leavingExists, false, '减弱动效下弹层关闭应直接移除')
  assert.equal(reducedCheck.navDur, '0s')
  assert.equal(reducedCheck.qDur, '0s')
  assert.equal(reducedCheck.mDur, '0s')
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
      dockGcsCount,
      navScanDelta: window.__navQueryCount - navBefore,
      dockReady: dockRow.dataset.sliding,
    }
  })

  assert.equal(result.slidingAttrRemoved, 0, '修改 style 或非主题类名不应重置 data-sliding')
  assert.equal(result.dockGcsCount, 0, '修改 style 或非主题类名不应触发 Dockkit 滑块 getComputedStyle 重采样')
  assert.equal(result.navScanDelta, 0, '正文流插入节点不应触发设置导航 _navList 扫描')
  assert.equal(result.dockReady, 'ready')
})
