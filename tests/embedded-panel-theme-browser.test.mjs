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
