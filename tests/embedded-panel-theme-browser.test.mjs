import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import surfaces from '../tavern-plugin/src/client/surfaces.cjs'

const read = path => readFile(new URL(`../tavern-plugin/${path}`, import.meta.url), 'utf8')

test('本局设置 and 发音字典 follow the host palette over their transparent backgrounds', async t => {
  const [base, theme, voice] = await Promise.all([
    read('lib/client-assets/tavern.css'), read('lib/client-assets/theme.css'),
    read('packages/dsh-tavern-tts/src/client.css'),
  ])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><html><body data-fk-context="chat-light">
    <div class="ap-ui ap-stage dsh-session-settings">
      <div class="dsh-session-rows">
        <div class="fork-inline-field" data-kind="text">
          <label class="fork-inline-label" for="player">玩家称呼</label>
          <div class="fork-inline-value"><input class="fork-inline-input" id="player" value="小夏"></div>
        </div>
      </div>
      <p class="ap-notice">设置仅用于本局</p>
    </div>
    <div class="dtts"><section class="dtts-readings"><div class="ap-ui fork-readings">
      <div class="fork-readings-bar"><div class="fork-inline-field" data-kind="menu">
        <span class="fork-inline-label">预设</span>
        <div class="fork-inline-value"><span class="fork-inline-anchor"><button type="button" class="fork-inline-trigger">默认</button></span></div>
      </div></div>
      <div class="ap-readings-row"><div class="fork-inline-field ap-reading-field" data-kind="text">
        <div class="fork-inline-value"><input class="fork-inline-input" aria-label="读音" value="よみ"></div>
      </div></div>
    </div></section></div>
  </body></html>`)
  await page.addStyleTag({ content: [base, theme, surfaces.css(), voice, '* { transition: none !important; }'].join('\n') })

  for (const [scheme, primary, secondary, surface] of [
    ['dark', 'rgb(249, 250, 251)', 'rgb(207, 211, 214)', 'rgb(27, 27, 28)'],
    ['light', 'rgb(15, 17, 21)', 'rgb(97, 102, 107)', 'rgb(249, 250, 251)'],
    ['dark', 'rgb(255, 227, 242)', 'rgb(200, 178, 220)', 'rgb(43, 29, 51)'],
  ]) {
    const computed = await page.evaluate(({ scheme, primary, secondary, surface }) => {
      document.documentElement.style.colorScheme = scheme
      document.body.toggleAttribute('data-ds-dark-theme', scheme === 'dark')
      document.body.style.setProperty('--dsw-alias-label-primary', primary)
      document.body.style.setProperty('--dsw-alias-label-secondary', secondary)
      document.body.style.setProperty('--dsw-alias-bg-base', surface)
      const style = selector => getComputedStyle(document.querySelector(selector))
      return {
        label: style('.fork-inline-label').color,
        input: style('.fork-inline-input').color,
        notice: style('.ap-notice').color,
        background: style('.dsh-session-settings').backgroundColor,
        readingLabel: style('.fork-readings .fork-inline-label').color,
        readingPreset: style('.fork-readings .fork-inline-trigger').color,
        readingInput: style('.fork-readings .fork-inline-input').color,
        readingBackground: style('.fork-readings').backgroundColor,
        controlSurface: style('.fork-readings').getPropertyValue('--fork-raised').trim(),
      }
    }, { scheme, primary, secondary, surface })
    assert.deepEqual(computed, {
      label: primary,
      input: primary,
      notice: secondary,
      background: 'rgba(0, 0, 0, 0)',
      readingLabel: secondary,
      readingPreset: primary,
      readingInput: primary,
      readingBackground: 'rgba(0, 0, 0, 0)',
      controlSurface: surface,
    }, `${scheme} host theme (${primary})`)
  }
})

test('开场设置 uses the card palette for both its background and shared fields', async t => {
  const [base, theme] = await Promise.all([read('lib/client-assets/tavern.css'), read('lib/client-assets/theme.css')])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><html><body data-fk-context="chat-light">
    <div class="dsh-opening-setup ap-ui" style="--dsh-opening-bg:#1c1830;--dsh-opening-surface:#2b2340;--dsh-opening-text:#f5f0fa;--dsh-opening-muted:#d2b8dc">
      <p class="dsh-opening-intro">选择故事开场</p>
      <div class="dsh-opening-fields"><div class="fork-inline-field" data-kind="text">
        <label class="fork-inline-label" for="player">玩家称呼</label>
        <div class="fork-inline-value"><input class="fork-inline-input" id="player" value="小夏"></div>
      </div></div>
    </div>
  </body></html>`)
  await page.addStyleTag({ content: [base, theme, surfaces.css()].join('\n') })
  const computed = await page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector))
    return {
      background: style('.dsh-opening-setup').backgroundColor,
      intro: style('.dsh-opening-intro').color,
      fieldSurface: style('.dsh-opening-fields').backgroundColor,
      label: style('.fork-inline-label').color,
      input: style('.fork-inline-input').color,
    }
  })
  assert.deepEqual(computed, {
    background: 'rgb(28, 24, 48)',
    intro: 'rgb(210, 184, 220)',
    fieldSurface: 'rgb(43, 35, 64)',
    label: 'rgb(210, 184, 220)',
    input: 'rgb(245, 240, 250)',
  })
})

test('右侧栏世界书库随宿主皮肤与壁纸实时更新表面调色板，且常驻排布按钮保留语义配色', async t => {
  const [base, theme, surfacesSrc, presentationSrc] = await Promise.all([
    read('lib/client-assets/tavern.css'),
    read('lib/client-assets/theme.css'),
    read('src/client/surfaces.cjs'),
    read('src/client/tavern-presentation.js'),
  ])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><html><body>
    <div data-sidebar-right-panel>
      <div class="fork-tab-scroll dsh-tavern-wblib">
        <div class="ap-ui ap-library">
          <header class="ap-head">
            <h2>世界书库</h2>
          </header>
          <div class="ap-pack-toolbar">
            <label class="ap-search"><input type="search" value=""></label>
          </div>
          <ul class="ap-pack-list dsh-tavern-wblib-list">
            <li class="ap-pack-row dsh-tavern-wblib-row">
              <div class="ap-pack-title">
                <button type="button" class="fork-help-tip-face dsh-tavern-worldbook-primary">主书</button>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </body></html>`)
  await page.addStyleTag({ content: [base, theme, '* { transition: none !important; }'].join('\n') })

  await page.evaluate(({ surfacesSrc, presentationSrc }) => {
    const fn = new Function(
      'tavernFonts', 'liveTavernView', 'isPlayMode', 'FontPicker', 'HelpTip', 'Spinner', 'InlineField', 'rpc',
      `${surfacesSrc}\n${presentationSrc}\nreturn installTavernPresentation;`
    )
    const installTavernPresentation = fn(
      { list: () => [], get: () => null, ensure: async () => {}, subscribe: () => () => {} },
      { getSnapshot: () => ({}), subscribe: () => () => {} },
      () => false, () => null, () => null, () => null, () => null, async () => null
    )
    const listeners = new Set()
    window.__emitThemeChange = () => listeners.forEach(cb => cb())
    const ctx = {
      effect(cb) { cb() },
      provide() {},
      on(ev, cb) { if (ev === 'theme/change') listeners.add(cb); return () => listeners.delete(cb) },
      sessions: { list: { getSnapshot: () => ({ current: '' }) } },
    }
    installTavernPresentation(ctx)
  }, { surfacesSrc, presentationSrc })

  // 1) 暖陶土浅色皮肤 + 开启壁纸（--dsw-alias-bg-base 半透明，--dsh-dream-skin-composer-base 保留不透明皮肤底色）
  const warm = await page.evaluate(async () => {
    document.body.removeAttribute('data-ds-dark-theme')
    document.body.style.setProperty('--dsw-alias-bg-base', 'rgba(250, 249, 245, 0.72)')
    document.body.style.setProperty('--dsh-dream-skin-composer-base', '#faf9f5')
    document.body.style.setProperty('--dsw-alias-label-primary', '#141413')
    document.body.style.setProperty('--dsw-alias-label-secondary', '#6c6a64')
    document.body.style.setProperty('--dsw-alias-brand-primary', '#cc785c')
    window.__emitThemeChange()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const style = s => getComputedStyle(document.querySelector(s))
    return {
      context: document.body.getAttribute('data-fk-context'),
      libraryBg: style('.ap-library').backgroundColor,
      searchBg: style('.ap-search > input').backgroundColor,
      primaryBg: style('.dsh-tavern-worldbook-primary').backgroundColor,
      primaryColor: style('.dsh-tavern-worldbook-primary').color,
    }
  })
  assert.equal(warm.context, 'chat-light')
  assert.equal(warm.libraryBg, 'rgba(0, 0, 0, 0)', '右侧栏内世界书库背景应透明以透出皮肤和壁纸')
  assert.notEqual(warm.searchBg, 'rgb(241, 241, 241)', '搜索框应跟随暖陶土底色而非默认冷灰')
  assert.equal(warm.primaryColor, 'rgb(204, 120, 92)', '主书标签文字应跟随暖陶土强调色')
  assert.notEqual(warm.primaryBg, 'rgb(230, 237, 252)', '主书标签底色不应停留在默认蓝色')

  // 2) 切换到深色皮肤，验证 data-fk-context 与表面文字/底色实时同步
  const dark = await page.evaluate(async () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    document.body.style.setProperty('--dsw-alias-bg-base', '#181715')
    document.body.style.setProperty('--dsh-dream-skin-composer-base', '#181715')
    document.body.style.setProperty('--dsw-alias-label-primary', '#faf9f5')
    document.body.style.setProperty('--dsw-alias-label-secondary', '#a09d96')
    document.body.style.setProperty('--dsw-alias-brand-primary', '#d4896c')
    window.__emitThemeChange()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const style = s => getComputedStyle(document.querySelector(s))
    return {
      context: document.body.getAttribute('data-fk-context'),
      libraryColor: style('.ap-library').color,
      primaryColor: style('.dsh-tavern-worldbook-primary').color,
      surfaceToken: style('.ap-library').getPropertyValue('--fk-current-bgSolid').trim(),
    }
  })
  assert.equal(dark.context, 'chat-dark')
  assert.equal(dark.libraryColor, 'rgb(250, 249, 245)')
  assert.equal(dark.primaryColor, 'rgb(212, 137, 108)')
  assert.equal(dark.surfaceToken, 'rgb(24, 23, 21)')

  await page.evaluate(() => {
    document.body.removeAttribute('data-ds-dark-theme')
    document.body.style.removeProperty('--dsw-alias-bg-base')
    document.body.style.removeProperty('--dsh-dream-skin-composer-base')
  })
  await page.waitForFunction(() => document.body.getAttribute('data-fk-context') === 'chat-light')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.waitForFunction(() => document.body.getAttribute('data-fk-context') === 'chat-dark')
})

test('Bloom paints both sidebars and keeps the fullscreen panel legible', async t => {
  const [base, theme, bloom] = await Promise.all([
    read('lib/client-assets/tavern.css'),
    read('lib/client-assets/theme.css'),
    read('packages/dsh-dream-skin/src/bloom-appearance.css'),
  ])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><body class="dsh-tavern-shell-active" style="
    --dsw-specific-sidebar-fill: oklch(92% .027 114 / .6);
    --dsw-alias-bg-layer-1: oklch(95% .01 114);
    --dsw-alias-label-primary: #232721;
    --dsw-alias-brand-primary: #53732e;
    --dsw-alias-border-l2: #b2bea8;
    --fk-s-base-bgSolid: #edf1e9">
    <div data-slot="sidebar"><div id="left" style="height: 80px"><aside class="dsh-tavern-sidebar">
      <div class="dsh-tavern-side-row active">当前游玩</div>
    </aside></div></div>
    <div data-sidebar-right-panel="push"><div data-dockkit-pane>
      <aside class="dsh-tavern-status fork-status"><div data-kind="info" class="fork-status-alert">已加载</div></aside>
    </div></div>
  </body>`)
  await page.addStyleTag({ content: [base, theme, bloom].join('\n') })
  const inspect = options => page.evaluate(({ enabled, dark = false, fullscreen = false, open = false }) => {
    document.body.toggleAttribute('data-dsh-bloom-backdrop', enabled)
    document.body.toggleAttribute('data-ds-dark-theme', dark)
    const panel = document.querySelector('[data-sidebar-right-panel]')
    panel.setAttribute('data-sidebar-right-panel', fullscreen ? 'fullscreen' : 'push')
    panel.toggleAttribute('data-sidebar-right-open', open)
    const style = selector => getComputedStyle(document.querySelector(selector))
    return {
      left: style('#left').backgroundImage,
      leftContent: style('.dsh-tavern-sidebar').backgroundColor,
      right: style('[data-sidebar-right-panel]').backgroundImage,
      rightBase: style('[data-sidebar-right-panel]').backgroundColor,
      rightContent: style('.fork-status').backgroundColor,
      selected: style('.dsh-tavern-side-row.active').boxShadow,
    }
  }, options)
  const light = await inspect({ enabled: true, open: true })
  assert.match(light.left, /linear-gradient\(158deg.*\/ 0\.6/)
  assert.match(light.right, /linear-gradient\(202deg.*\/ 0\.6/)
  assert.equal(light.leftContent, 'rgba(0, 0, 0, 0)')
  assert.equal(light.rightContent, 'rgba(0, 0, 0, 0)')
  assert.match(light.selected, /rgb\(83, 115, 46\) 2px 0px/)
  const fullscreen = await inspect({ enabled: true, dark: true, fullscreen: true, open: true })
  assert.notEqual(fullscreen.right, light.right)
  assert.equal(fullscreen.rightBase, 'rgb(237, 241, 233)')
  for (const mode of [{}, { dark: true, fullscreen: true }]) {
    const closed = await inspect({ enabled: true, ...mode })
    assert.equal(closed.right, 'none')
    assert.equal(closed.rightBase, 'rgba(0, 0, 0, 0)')
  }
  const custom = await inspect({ enabled: false })
  assert.equal(custom.left, 'none')
  assert.equal(custom.right, 'none')
  assert.notEqual(custom.rightContent, 'rgba(0, 0, 0, 0)')
})

test('DSH 0.3.0-rc.1: paper.css scopes _trigger to buttons and dream-skin material CSS matches without drift warnings', async t => {
  const [paperCss, dreamClient] = await Promise.all([
    read('packages/dsh-dream-skin/lib/skins/paper.css'),
    read('packages/dsh-dream-skin/lib/client.js'),
  ])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const driftWarnings = []
  page.on('console', msg => {
    if (msg.type() === 'warning' && msg.text().includes('dsh-dream-skin')) driftWarnings.push(msg.text())
  })
  const html = `<!doctype html><html><head><style>
    .wtg9ga_scrollFade { background: rgb(255, 0, 0); }
    .GRgSLq_root { background: rgb(255, 0, 0); }
    .wnLwla_card { background: rgba(255, 255, 255, 0.15); }
    .qBtc6G_tabHost:not(.qBtc6G_float) { background: rgb(255, 255, 255); }
  </style></head><body style="
    --dsw-alias-bg-base: rgb(30, 32, 38);
    --dsw-alias-bg-layer-1: rgb(42, 44, 52);
    --dsw-alias-bg-overlay: rgb(38, 40, 48);
    --dsw-specific-sidebar-fill: rgba(48, 52, 64, 0.72);
    --dsw-specific-input-major: rgba(255, 255, 255, 0.08);
    --dsw-alias-label-primary: #f5f5f5;
    --dsw-alias-brand-primary: #6688cc;
    --dsw-alias-border-l2: rgba(255, 255, 255, 0.2);
    --fk-s-base-bgSolid: #1e2026">
    <div class="wtg9ga_sidebarCol">
      <div class="wtg9ga_root">
        <div class="wtg9ga_regionArea"></div>
        <span class="wtg9ga_scrollFade"></span>
        <div class="wtg9ga_footArea">
          <div class="wtg9ga_footerActions"></div>
          <div class="wtg9ga_settingsArea"></div>
        </div>
      </div>
    </div>
    <div class="GRgSLq_root">
      <div class="GRgSLq_card" data-composer-card="true">
        <div data-composer-input="true">输入</div>
        <button type="button" class="_9r0rkG_trigger" style="background: transparent">
          <span class="_9r0rkG_triggerLabel">DeepSeek</span>
          <span class="_9r0rkG_triggerEffort" style="font-size: 11px">高</span>
        </button>
      </div>
    </div>
    <div data-question-key="q-1">
      <section class="wnLwla_card">提问选项</section>
    </div>
    <div data-sidebar-right-panel="push">
      <div class="qBtc6G_tabHost" data-dockkit-pane>
        <aside class="fork-status"><div data-kind="info" class="fork-status-alert">状态</div></aside>
      </div>
    </div>
  </body></html>`
  await page.route('http://tavern.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/dream-skin/api')) {
      let body = null
      try { body = route.request().postDataJSON() } catch {}
      if (body?.method === 'getActiveInterfaceSkin') return route.fulfill({ json: { ok: true, value: { css: '' } } })
      return route.fulfill({ json: { ok: false } })
    }
    return route.fulfill({ contentType: 'text/html', body: html })
  })
  await page.goto('http://tavern.test/')
  const paperStyle = await page.addStyleTag({ content: `${paperCss}\n* { transition: none !important; }` })

  // 1) Verify paper.css button[class*="_trigger"] does not leak font-size or hover background onto nested spans.
  await page.locator('button._9r0rkG_trigger').hover()
  const triggerStyles = await page.evaluate(() => {
    const btn = getComputedStyle(document.querySelector('button._9r0rkG_trigger'))
    const effort = getComputedStyle(document.querySelector('._9r0rkG_triggerEffort'))
    return {
      btnFontSize: btn.fontSize,
      btnBg: btn.backgroundColor,
      effortFontSize: effort.fontSize,
      effortBg: effort.backgroundColor,
    }
  })
  assert.equal(triggerStyles.btnFontSize, '13px')
  assert.notEqual(triggerStyles.btnBg, 'rgba(0, 0, 0, 0)')
  assert.equal(triggerStyles.effortFontSize, '11px')
  assert.equal(triggerStyles.effortBg, 'rgba(0, 0, 0, 0)')
  await paperStyle.evaluate(el => el.remove())

  // 2) The real CLI activates the skin before the session and sidebars mount.
  const bootSkin = () => page.evaluate(src => {
    const noop = () => () => {}
    window.__ModuleLoader__ = {
      load(def) {
        const mod = def.factory(name => {
          if (name === 'react') return { createElement: () => null, Fragment: Symbol.for('react.fragment') }
          if (name === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null, Fragment: Symbol.for('react.fragment') }
          if (name === '@deepseek-ai/dsh-client-store') {
            return {
              defineStore(spec) {
                const state = spec.init()
                const store = { getSnapshot: () => state, getState: () => state, subscribe: noop }
                for (const [k, fn] of Object.entries(spec.actions || {})) store[k] = (...args) => fn(state, ...args)
                return store
              },
            }
          }
          throw new Error(`unexpected require: ${name}`)
        })
        window.__dreamSkin = mod
      },
    }
    new Function(src)()
    window.__dreamSkin.apply({
      effect: cb => { const d = cb(); return typeof d === 'function' ? d : () => {} },
      on: noop,
      locale: { bind: noop, register: noop },
      slots: { inject: noop, register: noop },
      theme: { getTheme: () => ({ preference: 'system', themes: [] }), register: noop, overrideTokens: noop, setTheme() {} },
    })
  }, dreamClient)

  const paint = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.evaluate(() => {
    window.shell = Array.from(document.body.children)
    document.body.replaceChildren()
  })
  await bootSkin()
  await paint()
  assert.deepEqual(driftWarnings, [], 'the host has no surfaces to diagnose yet')
  await page.evaluate(() => document.body.append(...window.shell))
  await page.locator('[data-dsh-dream-skin-composer]').waitFor()
  await paint()
  assert.deepEqual(driftWarnings, [], 'dream-skin 0.3.0-rc.1 DOM probes must produce zero drift warnings')

  // Closed right sidebar stays transparent; question card, scrollFade, and composer root apply material rules.
  const closedState = await page.evaluate(() => {
    const style = sel => getComputedStyle(document.querySelector(sel))
    return {
      rightClosedBg: style('[data-sidebar-right-panel]').backgroundColor,
      paneBg: style('[data-dockkit-pane]').backgroundColor,
      questionCardBg: style('[data-question-key] > section.wnLwla_card').backgroundColor,
      questionCardBackdrop: style('[data-question-key] > section.wnLwla_card').backdropFilter,
      scrollFadeBg: style('.wtg9ga_scrollFade').backgroundColor,
      composerRootBg: style('.GRgSLq_root').backgroundColor,
    }
  })
  assert.equal(closedState.rightClosedBg, 'rgba(0, 0, 0, 0)')
  assert.equal(closedState.paneBg, 'rgba(0, 0, 0, 0)')
  assert.notEqual(closedState.questionCardBg, 'rgba(255, 255, 255, 0.15)')
  assert.notEqual(closedState.questionCardBg, 'rgba(0, 0, 0, 0)')
  assert.equal(closedState.questionCardBackdrop, 'none')
  assert.equal(closedState.scrollFadeBg, 'rgba(0, 0, 0, 0)')
  assert.equal(closedState.composerRootBg, 'rgba(0, 0, 0, 0)')

  // Switching to liquid material enables backdrop blur and liquid outlines on question cards and composer cards.
  const liquidState = await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-material', 'liquid')
    document.documentElement.style.setProperty('--dsh-dream-skin-glass-blur', '5px')
    document.documentElement.style.setProperty('--dsh-dream-skin-glass-tone', 'saturate(1.8) brightness(1.02) contrast(1.04)')
    const qStyle = getComputedStyle(document.querySelector('[data-question-key] > section.wnLwla_card'))
    const cStyle = getComputedStyle(document.querySelector('[data-composer-card]'))
    return {
      questionCardBackdrop: qStyle.backdropFilter,
      questionCardOutline: qStyle.outlineStyle,
      composerOutline: cStyle.outlineStyle,
    }
  })
  assert.match(liquidState.questionCardBackdrop, /blur\(/)
  assert.equal(liquidState.questionCardOutline, 'solid')
  assert.equal(liquidState.composerOutline, 'solid')

  // Open right sidebar gets --dsw-specific-sidebar-fill when Bloom is inactive, and keeps linear-gradient when Bloom is active.
  await page.evaluate(() => document.querySelector('[data-sidebar-right-panel]').setAttribute('data-sidebar-right-open', ''))
  const rightOpen = await page.evaluate(() => getComputedStyle(document.querySelector('[data-sidebar-right-panel]')).backgroundColor)
  assert.equal(rightOpen, 'rgba(48, 52, 64, 0.72)')

  await page.evaluate(() => {
    document.body.setAttribute('data-dsh-bloom-backdrop', '')
    document.body.style.setProperty('--dsh-bloom-backdrop', 'linear-gradient(#111, #222)')
  })
  const bloomRight = await page.evaluate(() => getComputedStyle(document.querySelector('[data-sidebar-right-panel]')).backgroundImage)
  assert.match(bloomRight, /linear-gradient\(202deg/)

  // A real host selector change still produces a single diagnostic after mount.
  await page.reload()
  await page.evaluate(() => document.querySelector('[data-sidebar-right-panel]').remove())
  await bootSkin()
  await paint()
  assert.equal(driftWarnings.length, 1)
  assert.match(driftWarnings[0], /data-sidebar-right-panel/)
})
