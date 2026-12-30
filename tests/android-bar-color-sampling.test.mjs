import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'

const mainActivitySrc = await readFile(
  new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url),
  'utf8',
)
const dreamClientSrc = await readFile(
  new URL('../tavern-plugin/packages/dsh-dream-skin/lib/client.js', import.meta.url),
  'utf8',
)
const interfaceSkinSrc = await readFile(
  new URL('../tavern-plugin/packages/dsh-dream-skin/src/interface-skin.js', import.meta.url),
  'utf8',
)
const themes = JSON.parse(
  await readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/tavern-themes.json', import.meta.url), 'utf8'),
)

function extractJavaStringConstant(src, name) {
  const start = src.indexOf(`String ${name} =`)
  assert.notEqual(start, -1, `missing Java constant ${name}`)
  let i = src.indexOf('=', start) + 1
  const parts = []
  while (i < src.length) {
    const ch = src[i]
    if (ch === ';') break
    if (ch === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\') j += 2
        else j += 1
      }
      parts.push(JSON.parse(src.slice(i, j + 1)))
      i = j + 1
      continue
    }
    i += 1
  }
  assert.ok(parts.length > 0, `empty Java string literal for ${name}`)
  return parts.join('')
}

function extractDreamToRgba(src) {
  const start = src.indexOf('let toRgbaCanvas = null;')
  const end = src.indexOf('function resolveBase(', start)
  assert.ok(start !== -1 && end > start, 'toRgba helper must exist in dsh-dream-skin/lib/client.js')
  return src.slice(start, end)
}

const SAMPLE_JS = extractJavaStringConstant(mainActivitySrc, 'SAMPLE_JS')
const TO_RGBA_SRC = extractDreamToRgba(dreamClientSrc)

test('MainActivity parseSampledRgb guards channel bounds and rejects malformed values', () => {
  assert.match(mainActivitySrc, /static Integer parseSampledRgb\(String value\)/)
  assert.match(mainActivitySrc, /Math\.max\(0,\s*Math\.min\(255,\s*Math\.round\(rf\)\)\)/)
  assert.match(mainActivitySrc, /!Float\.isFinite\(rf\)/)
  assert.doesNotMatch(mainActivitySrc, /backgroundColor\.match\(\/\\\\d\+\/g\)/)
})

test('MainActivity SAMPLE_JS resolves oklch, color-mix, modal scrims, and all 32 shipped skins to valid sRGB', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })

  // 1) Regression checks for the exact reported skins (轻黄 & 竹青·深色), both opaque and color-mix washed, under a modal scrim.
  await page.setContent(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <style>
    html, body { margin: 0; height: 100%; }
    #scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.4); }
  </style></head><body><div id="scrim"></div></body></html>`)

  const checkSample = async (bg, composerBase = '') => page.evaluate(({ js, bg, composerBase }) => {
    document.body.style.backgroundColor = bg
    if (composerBase) document.body.style.setProperty('--dsh-dream-skin-composer-base', composerBase)
    else document.body.style.removeProperty('--dsh-dream-skin-composer-base')
    return eval(js)
  }, { js: SAMPLE_JS, bg, composerBase })

  // 轻黄: oklch(97.8% 0.006 95) -> ~rgb(249, 248, 243) (previously corrupted to #7d2f00)
  for (const bg of ['oklch(97.8% 0.006 95)', 'color-mix(in srgb, oklch(97.8% 0.006 95) 95%, transparent)']) {
    const out = await checkSample(bg)
    const rgb = out.split(',').map(Number)
    assert.equal(rgb.length, 3, `expected 3 channels for 轻黄 (${bg}), got ${out}`)
    assert.ok(rgb.every(n => Number.isInteger(n) && n >= 0 && n <= 255), `out-of-range rgb: ${out}`)
    assert.ok(Math.abs(rgb[0] - 249) <= 2 && Math.abs(rgb[1] - 248) <= 2 && Math.abs(rgb[2] - 243) <= 2,
      `轻黄 (${bg}) expected ~249,248,243, got ${out}`)
  }

  // 竹青 · 深色: oklch(20% 0.019 113) -> ~rgb(22, 23, 13) (previously corrupted to #21ef00)
  for (const bg of ['oklch(20% 0.019 113)', 'color-mix(in srgb, oklch(20% 0.019 113) 95%, transparent)']) {
    const out = await checkSample(bg)
    const rgb = out.split(',').map(Number)
    assert.equal(rgb.length, 3, `expected 3 channels for 竹青·深色 (${bg}), got ${out}`)
    assert.ok(rgb.every(n => Number.isInteger(n) && n >= 0 && n <= 255), `out-of-range rgb: ${out}`)
    assert.ok(Math.abs(rgb[0] - 22) <= 2 && Math.abs(rgb[1] - 23) <= 2 && Math.abs(rgb[2] - 13) <= 2,
      `竹青·深色 (${bg}) expected ~22,23,13, got ${out}`)
  }

  // 2) Low-opacity wallpaper wash falls back to opaque --dsh-dream-skin-composer-base.
  const washed = await checkSample('color-mix(in srgb, oklch(97.8% 0.006 95) 25%, transparent)', 'oklch(97.8% 0.006 95)')
  assert.equal(washed, '249,248,243')

  // 3) Fully transparent body returns empty string instead of fake black 0,0,0.
  assert.equal(await checkSample('transparent'), '')

  // 3b) True AMOLED pure black (#000000) resolves to 0,0,0 instead of being treated as transparent.
  for (const bg of ['#000000', 'color-mix(in srgb, #000000 95%, transparent)']) {
    assert.equal(await checkSample(bg), '0,0,0', `午夜黑 AMOLED (${bg}) 应采样为纯黑 0,0,0`)
  }

  // 4) Every single theme in tavern-themes.json resolves to valid 0..255 sRGB matching its light/dark scheme.
  for (const theme of themes) {
    const base = theme.tokens['--dsw-alias-bg-base']
    for (const variant of [base, `color-mix(in srgb, ${base} 95%, transparent)`]) {
      const out = await checkSample(variant)
      const rgb = out.split(',').map(Number)
      assert.equal(rgb.length, 3, `${theme.id} (${variant}) returned ${JSON.stringify(out)}`)
      assert.ok(rgb.every(n => Number.isInteger(n) && n >= 0 && n <= 255), `${theme.id} invalid rgb: ${out}`)
      const luma = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
      if (theme.colorScheme === 'light') {
        assert.ok(luma > 150, `light skin ${theme.id} (${variant}) expected luma > 150, got ${luma} (${out})`)
      } else {
        assert.ok(luma < 150, `dark skin ${theme.id} (${variant}) expected luma < 150, got ${luma} (${out})`)
      }
    }
  }
})

test('dsh-dream-skin toRgba converts oklch and color-mix tokens to standard rgba() for legacy APK compatibility', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()

  const results = await page.evaluate(({ fnSrc, items }) => {
    const toRgba = new Function(`${fnSrc}\nreturn toRgba`)()
    return items.map(({ id, base, sidebar }) => ({
      id,
      base95: toRgba(base, 0.95),
      base100: toRgba(base, 1),
      sidebar95: toRgba(sidebar, 0.95),
    }))
  }, {
    fnSrc: TO_RGBA_SRC,
    items: themes.map(t => ({
      id: t.id,
      base: t.tokens['--dsw-alias-bg-base'],
      sidebar: t.tokens['--dsw-specific-sidebar-fill'],
    })),
  })

  const rgbaRe = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, [0-9.]+\)$/
  for (const row of results) {
    assert.match(row.base95, rgbaRe, `${row.id} base95 should be rgba(): ${row.base95}`)
    assert.match(row.base100, rgbaRe, `${row.id} base100 should be rgba(): ${row.base100}`)
    assert.match(row.sidebar95, rgbaRe, `${row.id} sidebar95 should be rgba(): ${row.sidebar95}`)
  }
})

test('MainActivity SAMPLE_JS ignores opaque html fallback from dsh-web-mobile 3.4+ and resolves dark skin base', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })

  await page.setContent(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <style>
    html, body { margin: 0; height: 100%; background: var(--dsw-alias-bg-base, #fff) !important; }
    header { height: 64px; background: var(--dsw-alias-bg-base, #151517); }
  </style></head><body data-ds-dark-theme=""><header id="hdr"></header></body></html>`)

  const sample = async (bgBase, composerBase) => page.evaluate(({ js, bgBase, composerBase }) => {
    document.body.style.setProperty('--dsw-alias-bg-base', bgBase)
    if (composerBase) document.body.style.setProperty('--dsh-dream-skin-composer-base', composerBase)
    else document.body.style.removeProperty('--dsh-dream-skin-composer-base')
    return {
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      sampled: eval(js),
    }
  }, { js: SAMPLE_JS, bgBase, composerBase })

  // 即使 <html> 退化成了不透明纯白 rgb(255, 255, 255)，也必须优先采到深色皮肤的 composer-base，绝不能返回 255,255,255
  const sage = await sample('rgba(22, 23, 13, 0.45)', 'oklch(20% 0.019 113)')
  assert.equal(sage.htmlBg, 'rgb(255, 255, 255)')
  assert.equal(sage.sampled, '22,23,13')

  const midnight = await sample('rgba(0, 0, 0, 0.45)', '#000000')
  assert.equal(midnight.htmlBg, 'rgb(255, 255, 255)')
  assert.equal(midnight.sampled, '0,0,0')
})

test('dsh-dream-skin material stylesheet clears html white wash and syncs mobile header over dsh-web-mobile 3.4+', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()

  const htmlDoc = `<!doctype html><html><head><style id="dwm-34">
    @media (max-width: 1023px) and (pointer: coarse) {
      html, body { margin: 0; height: 100% !important; background: var(--dsw-alias-bg-base, #fff) !important; }
      body[data-ds-dark-theme] [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
        background-color: var(--dsw-alias-bg-base, #151517) !important;
      }
      [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
        background: var(--dsw-alias-bg-layer-1, #fff) !important;
      }
      #hdr { height: 64px; }
    }
  </style></head><body data-ds-dark-theme="">
    <div data-mobile-nav="frame">
      <div data-phase="active">
        <header id="hdr"><div class="wSkVaW_headerLeading"></div></header>
      </div>
    </div>
  </body></html>`
  await page.route('http://127.0.0.1:9999/**', route => {
    if (route.request().url() === 'http://127.0.0.1:9999/') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: htmlDoc })
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: null }) })
  })
  await page.goto('http://127.0.0.1:9999/')

  await page.evaluate(src => {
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
  }, dreamClientSrc)

  const check = async ({ dark, bgBase, layer1, composerBase, interfaceSkinCss = '' }) => page.evaluate(({ js, dark, bgBase, layer1, composerBase, interfaceSkinCss }) => {
    document.body.toggleAttribute('data-ds-dark-theme', dark)
    document.body.style.setProperty('--dsw-alias-bg-base', bgBase)
    document.body.style.setProperty('--dsw-alias-bg-layer-1', layer1)
    if (composerBase) document.body.style.setProperty('--dsh-dream-skin-composer-base', composerBase)
    else document.body.style.removeProperty('--dsh-dream-skin-composer-base')
    installTavernInterfaceSkin(document, interfaceSkinCss)
    return {
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      headerBg: getComputedStyle(document.getElementById('hdr')).backgroundColor,
      sampled: eval(js),
    }
  }, { js: SAMPLE_JS, dark, bgBase, layer1, composerBase, interfaceSkinCss })

  await page.addScriptTag({ content: interfaceSkinSrc })
  // 1) 深色皮肤 + 半透明壁纸洗色：html 必须恢复透明，header 必须为不透明深色底，状态栏采样为纯黑
  const darkRes = await check({ dark: true, bgBase: 'rgba(0, 0, 0, 0.45)', layer1: '#111111', composerBase: '#000000' })
  assert.equal(darkRes.htmlBg, 'rgba(0, 0, 0, 0)')
  assert.equal(darkRes.headerBg, 'rgb(0, 0, 0)')
  assert.equal(darkRes.sampled, '0,0,0')

  // 2) 浅色皮肤（如蔷薇 rose，layer-1 为纯白 #fff，base 为 #f7f0f3）：header 与状态栏均匹配皮肤底色
  const roseRes = await check({ dark: false, bgBase: 'rgba(247, 240, 243, 0.45)', layer1: '#ffffff', composerBase: '#f7f0f3' })
  assert.equal(roseRes.htmlBg, 'rgba(0, 0, 0, 0)')
  assert.equal(roseRes.headerBg, 'rgb(247, 240, 243)')
  assert.equal(roseRes.sampled, '247,240,243')

  // 3) 自定义 CSS 界面皮肤启用时，header 读取自定义皮肤自己的 --dsw-alias-bg-base，不被残留的 composer-base 覆盖
  const cssSkinRes = await check({
    dark: false,
    bgBase: 'rgba(250, 249, 245, 0.45)',
    layer1: '#ffffff',
    composerBase: '#faf9f5',
    interfaceSkinCss: 'body { --dsw-alias-bg-base: #1a2b3c !important; }',
  })
  assert.equal(cssSkinRes.htmlBg, 'rgba(0, 0, 0, 0)')
  assert.equal(cssSkinRes.headerBg, 'rgb(26, 43, 60)')
  assert.equal(cssSkinRes.sampled, '26,43,60')
})

test('edge-to-edge 透明状态栏下壁纸铺满顶部且原生安全区变量精准避让而不叠加', async t => {
  const tavernCss = await readFile(
    new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url),
    'utf8',
  )
  const webMobileClient = await readFile(
    new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url),
    'utf8',
  )

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()

  await page.setContent(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <style>
    html, body { margin: 0; height: 100%; background: transparent; }
    body { --dsw-alias-bg-base: rgba(24, 23, 21, 0.45); --dsh-dream-skin-composer-base: #181715; }
    ${tavernCss}
  </style></head><body class="dsh-tavern-shell-active" data-ds-dark-theme="">
    <div id="wallpaper" style="position:fixed;inset:0;z-index:-1;pointer-events:none;background-size:cover;background-position:center;background-repeat:no-repeat;background-image:linear-gradient(180deg,#234,#567);"></div>
    <div data-slot="root" style="height:100%;">
      <div class="AppFrame_frame" data-mobile-nav="frame" style="height:100%;box-sizing:border-box;">
        <div class="AppFrame_centerCol">
          <div data-phase="active">
            <header id="hdr" style="height:52px;"><div class="wSkVaW_headerLeading"></div></header>
          </div>
        </div>
        <div id="right-panel" data-sidebar-right-panel="fullscreen" style="position:fixed;inset:0;box-sizing:border-box;"></div>
      </div>
    </div>
  </body></html>`)

  // 验证移动端样式表内所有核心安全区规则都优先消费 --dsha-safe-area-inset-*
  assert.match(webMobileClient, /padding-top:\s*var\(--dsha-safe-area-inset-top,\s*env\(safe-area-inset-top,\s*0px\)\)/)
  assert.match(webMobileClient, /padding-bottom:\s*var\(--dsha-safe-area-inset-bottom,\s*env\(safe-area-inset-bottom,\s*0px\)\)/)

  // 1) 模拟原生 APK 推送安全区（顶部状态栏 39.27px、底部手势条 24px）
  const portrait = await page.evaluate(({ sampleJs }) => {
    const s = document.documentElement.style
    document.documentElement.dataset.dshNativeEdgeToEdge = '1'
    s.setProperty('--dsha-safe-area-inset-top', '39.27px')
    s.setProperty('--dsha-safe-area-inset-right', '0px')
    s.setProperty('--dsha-safe-area-inset-bottom', '24px')
    s.setProperty('--dsha-safe-area-inset-left', '0px')
    const wp = document.getElementById('wallpaper').getBoundingClientRect()
    const frame = document.querySelector('[data-mobile-nav="frame"]')
    const hdr = document.getElementById('hdr').getBoundingClientRect()
    const rightPanel = document.getElementById('right-panel')
    return {
      wpTop: wp.top,
      wpHeight: wp.height,
      playTopInset: getComputedStyle(document.documentElement).getPropertyValue('--dsh-play-top-inset').trim(),
      framePaddingTop: parseFloat(getComputedStyle(frame).paddingTop),
      hdrTop: hdr.top,
      rightPaddingTop: parseFloat(getComputedStyle(rightPanel).paddingTop),
      rightPaddingBottom: parseFloat(getComputedStyle(rightPanel).paddingBottom),
      sampled: eval(sampleJs),
    }
  }, { sampleJs: SAMPLE_JS })

  assert.equal(portrait.wpTop, 0, '壁纸层必须从屏幕最顶端 y=0 开始铺满状态栏背后')
  assert.equal(portrait.wpHeight, 844, '壁纸层必须铺满整屏高度')
  assert.ok(Math.abs(portrait.framePaddingTop - 39.27) < 0.1, `frame 顶部让位应等于 39.27px，实测 ${portrait.framePaddingTop}`)
  assert.ok(Math.abs(portrait.hdrTop - 39.27) < 0.1, `顶栏应从状态栏正下方 39.27px 起排布，实测 ${portrait.hdrTop}`)
  assert.ok(Math.abs(portrait.rightPaddingTop - 39.27) < 0.1, `全屏右侧面板顶部让位应为 39.27px，实测 ${portrait.rightPaddingTop}`)
  assert.ok(Math.abs(portrait.rightPaddingBottom - 24) < 0.1, `全屏右侧面板底部让位应为 24px，实测 ${portrait.rightPaddingBottom}`)
  assert.equal(portrait.sampled, '24,23,21', '壁纸透明状态栏下应能从 composer-base 准确采样深色图标明暗基色')

  // 2) 模拟软键盘弹出：原生将 bottom 安全区归零
  const withKeyboard = await page.evaluate(() => {
    document.documentElement.style.setProperty('--dsha-safe-area-inset-bottom', '0px')
    const rightPanel = document.getElementById('right-panel')
    return parseFloat(getComputedStyle(rightPanel).paddingBottom)
  })
  assert.equal(withKeyboard, 0, '软键盘弹出时底部安全区必须归零，不留双重空白')
})

test('移动端设置壁纸后顶栏与底栏透明融入壁纸、输入卡柔和半透明且滚动正文不穿过顶栏', { timeout: 60000 }, async t => {
  const [tavernCss, webMobileClient] = await Promise.all([
    readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8'),
  ])
  const layoutMatch = webMobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)
  assert.ok(layoutMatch, '应从本地 dsh-web-mobile/lib/client.js 提取到 LAYOUT_CSS')
  const mobileLayoutCss = layoutMatch[1]

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})

  const htmlDoc = `<!doctype html>
  <html class="dsh-tavern-viewport-pinned dsh-tavern-coarse-play" data-dsh-material="none">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
    <style>
      html, body { margin: 0; height: 100%; }
      body {
        --dsw-alias-bg-base: rgba(16, 22, 22, 0.45);
        --dsw-alias-bg-layer-1: #141c1c;
        --dsw-specific-sidebar-fill: #101616;
        --dsw-specific-input-major: #101616;
        --dsw-alias-border-l2: rgba(255, 255, 255, 0.14);
        --dsw-alias-label-primary: #eef4f4;
        --dsw-alias-label-secondary: #9fb2b2;
        --dsh-dream-skin-composer-base: #101616;
        --dsh-dream-skin-composer-fill: 100%;
        --mobile-nav-header-h: 72px;
      }
      .pI_x6G_frame { position: fixed; inset: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
      .pI_x6G_centerCol { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; }
      .wSkVaW_root { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; }
      .wSkVaW_header { flex: none; height: 72px; }
      .wSkVaW_scrollBody { flex: 1 1 0%; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
      .wSkVaW_composerSeat { position: sticky; bottom: 0; display: flex; flex-direction: column; margin-top: auto; padding: 0 8px 16px; }
      .wSkVaW_composerStack { display: flex; flex-direction: column; gap: 6px; }
      #regen-btn { transition: none !important; }
    </style>
  </head>
  <body class="dsh-tavern-shell-active" data-ds-dark-theme="">
    <div id="root">
      <div data-slot="root">
        <div class="pI_x6G_frame" data-mobile-nav="frame" data-sidebar-collapsed="true">
          <div class="pI_x6G_centerCol">
            <div class="wSkVaW_root" data-phase="active">
              <header id="hdr" class="wSkVaW_header"><div class="wSkVaW_headerLeading"></div><span>Cos 网吧</span></header>
              <div id="scroll" class="wSkVaW_scrollBody" data-conversation-scroll="true">
                <div style="min-height: 1200px; padding: 12px;">第 1 楼 开场正文</div>
                <div id="seat" class="wSkVaW_composerSeat" data-composer-seat="">
                  <div class="wSkVaW_composerStack">
                    <div class="dsh-tavern-dock-actions">
                      <button id="regen-btn" type="button" class="dsh-tavern-choice-trigger" data-fork-action="regen">重新生成正文</button>
                    </div>
                    <div class="dsh-tavern-mobile-dock-toggle-row">
                      <button type="button" class="dsh-tavern-mobile-dock-toggle" aria-expanded="false">
                        <span id="dock-tab" class="dsh-tavern-mobile-dock-toggle-tab">^</span>
                      </button>
                    </div>
                    <div id="card" class="uV2eYG_card" data-composer-card="true">
                      <div class="uV2eYG_scroll" data-input-scroll="true"><div data-composer-input="true" contenteditable="true"></div></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </body></html>`

  await page.route('http://127.0.0.1:9998/**', route => {
    if (route.request().url() === 'http://127.0.0.1:9998/') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: htmlDoc })
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: null }) })
  })
  await page.goto('http://127.0.0.1:9998/')

  // 预置一张图片壁纸 + 默认自动弱化（wash = 0.45 < 1），驱动 dsh-dream-skin 真实 applyWallpaper2 链路
  await page.evaluate(() => {
    localStorage.setItem('dsh-dream-skin:factory-applied', '1')
    localStorage.setItem('dsh-dream-skin:wallpaper-kind', 'image')
    localStorage.setItem('dsh-dream-skin:wallpaper', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
    localStorage.setItem('dsh-dream-skin:wallpaper-autodim', '1')
    localStorage.setItem('dsh-dream-skin:wallpaper-opacity', '1')
    localStorage.setItem('dsh-dream-skin:composer-opacity', '1')
  })

  await page.addStyleTag({ content: mobileLayoutCss })
  await page.addStyleTag({ content: tavernCss })

  await page.evaluate(src => {
    const noop = () => () => {}
    window.__ModuleLoader__ = {
      load(def) {
        window.__dreamSkin = def.factory(name => {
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
      },
    }
    new Function(src)()
    window.__dreamSkin.apply({
      effect: cb => { const d = cb(); return typeof d === 'function' ? d : () => {} },
      on: noop,
      locale: { bind: noop, register: noop },
      slots: { inject: noop, register: noop },
      theme: {
        getTheme: () => ({ preference: 'dark', active: { id: 'dark', colorScheme: 'dark', tokens: { '--dsw-alias-bg-base': '#101616' } }, themes: [] }),
        register: noop,
        overrideTokens: noop,
        setTheme() {},
      },
    })
  }, dreamClientSrc)

  // 模拟宿主会话组件在 dsh-dream-skin 之后挂载 .uV2eYG_card 样式（验证特异性不会被后挂载样式反超）
  await page.addStyleTag({ content: '.uV2eYG_card { background: var(--dsw-specific-input-major); border-radius: 14px; }' })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

  const alphaOf = bg => {
    const rgba = /^rgba?\(\s*[\d.]+,\s*[\d.]+,\s*[\d.]+(?:,\s*([\d.]+))?\s*\)$/.exec(bg)
    if (rgba) return rgba[1] === undefined ? 1 : Number(rgba[1])
    const modern = /^(?:color\(srgb|oklab|oklch)\s+[^/]+(?:\/\s*([\d.]+))?\s*\)$/.exec(bg)
    if (modern) return modern[1] === undefined ? 1 : Number(modern[1])
    return NaN
  }

  // 1) 壁纸激活态：上下栏全透明、输入卡柔和半透明、正文紧贴顶栏下沿不穿帮
  const active = await page.evaluate(js => {
    const hdr = document.getElementById('hdr')
    const scroll = document.getElementById('scroll')
    const seat = document.getElementById('seat')
    const card = document.getElementById('card')
    const dockTab = document.getElementById('dock-tab')
    const regenBtn = document.getElementById('regen-btn')
    scroll.scrollTop = 240
    return {
      hasWallpaperAttr: document.body.hasAttribute('data-dsh-wallpaper-active'),
      hasWallpaperEl: document.querySelector('[data-dsh-dream-skin-wallpaper="1"]') !== null,
      headerBg: getComputedStyle(hdr).backgroundColor,
      scrollMarginTop: getComputedStyle(scroll).marginTop,
      scrollPaddingTop: getComputedStyle(scroll).paddingTop,
      hdrBottom: hdr.getBoundingClientRect().bottom,
      scrollTopEdge: scroll.getBoundingClientRect().top,
      seatBg: getComputedStyle(seat).backgroundColor,
      cardBg: getComputedStyle(card).backgroundColor,
      cardBeforeBg: getComputedStyle(card, '::before').backgroundColor,
      dockTabBg: getComputedStyle(dockTab).backgroundColor,
      regenBtnBg: getComputedStyle(regenBtn).backgroundColor,
      sampled: eval(js),
    }
  }, SAMPLE_JS)

  assert.equal(active.hasWallpaperAttr, true, '启用半透明壁纸时 body 应挂载 data-dsh-wallpaper-active')
  assert.equal(active.hasWallpaperEl, true, '应创建壁纸层元素')
  assert.equal(active.headerBg, 'rgba(0, 0, 0, 0)', '壁纸启用时移动端顶栏应透明融入壁纸，不出现黑色横带')
  assert.equal(active.scrollMarginTop, '0px', '壁纸启用时滚动容器应取消负 margin-top 上钻')
  assert.equal(active.scrollPaddingTop, '0px', '壁纸启用时滚动容器应取消对应 padding-top')
  assert.ok(active.scrollTopEdge >= active.hdrBottom - 0.5, `滚动容器顶缘(${active.scrollTopEdge})应不高于顶栏下沿(${active.hdrBottom})，防止滚动正文向透明顶栏背后透字`)
  assert.equal(active.seatBg, 'rgba(0, 0, 0, 0)', '壁纸启用时底部输入座应透明，不出现底部黑色横带')
  assert.equal(active.cardBg, 'rgba(0, 0, 0, 0)', '输入卡本体背景在后挂载 .uV2eYG_card 后仍应保持透明')
  const cardBeforeAlpha = alphaOf(active.cardBeforeBg)
  assert.ok(cardBeforeAlpha > 0.35 && cardBeforeAlpha < 0.75, `输入卡 ::before 应为柔和半透明（实测 ${active.cardBeforeBg}）`)
  const dockTabAlpha = alphaOf(active.dockTabBg)
  assert.ok(dockTabAlpha > 0.35 && dockTabAlpha < 0.75, `收起拉手应为柔和半透明（实测 ${active.dockTabBg}）`)
  const regenAlpha = alphaOf(active.regenBtnBg)
  assert.ok(regenAlpha > 0.35 && regenAlpha < 0.75, `展开后的快捷动作按钮应具备柔和半透明底色（实测 ${active.regenBtnBg}）`)
  assert.equal(active.sampled, '16,22,22', '壁纸透明顶栏下原生状态栏采样仍应读到深色皮肤基色')

  // 2) 移除壁纸标记（无壁纸模式）：顶栏与底栏恢复不透明皮肤底色，避免普通模式底栏透字
  const inactive = await page.evaluate(() => {
    document.body.removeAttribute('data-dsh-wallpaper-active')
    return {
      headerBg: getComputedStyle(document.getElementById('hdr')).backgroundColor,
      seatBg: getComputedStyle(document.getElementById('seat')).backgroundColor,
      scrollMarginTop: getComputedStyle(document.getElementById('scroll')).marginTop,
    }
  })
  assert.equal(inactive.headerBg, 'rgb(16, 22, 22)', '无壁纸时顶栏应恢复不透明皮肤底色')
  assert.notEqual(inactive.seatBg, 'rgba(0, 0, 0, 0)', '无壁纸时底栏输入座应恢复不透明底色')
  assert.equal(inactive.scrollMarginTop, '-72px', '无壁纸时滚动容器应恢复选区拖选上提')

  // 3) 启用自定义实色 CSS 界面皮肤时，即使挂了 data-dsh-wallpaper-active 也不强行变透明
  await page.addScriptTag({ content: interfaceSkinSrc })
  const withInterfaceSkin = await page.evaluate(() => {
    document.body.setAttribute('data-dsh-wallpaper-active', '')
    installTavernInterfaceSkin(document, 'body { --dsw-alias-bg-base: #1a2b3c !important; }', 'sample')
    return {
      id: document.documentElement.dataset.dshSkin,
      headerBg: getComputedStyle(document.getElementById('hdr')).backgroundColor,
      seatBg: getComputedStyle(document.getElementById('seat')).backgroundColor,
      scrollMarginTop: getComputedStyle(document.getElementById('scroll')).marginTop,
    }
  })
  assert.equal(withInterfaceSkin.id, 'sample')
  assert.equal(withInterfaceSkin.headerBg, 'rgb(26, 43, 60)', '自定义界面皮肤启用时顶栏应服从界面皮肤实色')
  assert.notEqual(withInterfaceSkin.seatBg, 'rgba(0, 0, 0, 0)', '自定义界面皮肤启用时底栏应保持不透明')
  assert.equal(withInterfaceSkin.scrollMarginTop, inactive.scrollMarginTop)
  const restored = await page.evaluate(() => {
    installTavernInterfaceSkin(document, '')
    return [
      document.documentElement.hasAttribute('data-dsh-skin'),
      getComputedStyle(document.getElementById('hdr')).backgroundColor,
      getComputedStyle(document.getElementById('seat')).backgroundColor,
      getComputedStyle(document.getElementById('scroll')).marginTop,
    ]
  })
  assert.deepEqual(restored, [false, active.headerBg, active.seatBg, active.scrollMarginTop])
  // A root :has(style...) makes even an unrelated inserted story node invalidate the page.
  const rescans = await page.evaluate(() => Array.from(document.styleSheets)
    .filter(sheet => /:has\(\s*style\[data-plugin-css=["']dsh-dream-skin\/interface-skin/.test(sheet.ownerNode?.textContent))
    .map(sheet => sheet.ownerNode.dataset.pluginCss || sheet.ownerNode.id || 'inline'))
  assert.deepEqual(rescans, [], '界面皮肤随 data-dsh-skin 切换，避免正文更新触发根节点 :has() 匹配')
})

test('壁纸半透明洗色下 frame 安全区补刷一层 bg-base，与内容区叠色像素一致且不重叠', { timeout: 60000 }, async t => {
  const [tavernCss, tavernClient, webMobileClient] = await Promise.all([
    readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8'),
  ])
  const layoutMatch = webMobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)
  assert.ok(layoutMatch, '应从本地 dsh-web-mobile/lib/client.js 提取到 LAYOUT_CSS')
  const mobileLayoutCss = layoutMatch[1]

  assert.match(tavernClient, /background-origin:\s*border-box/, '构建后的 tavern-plugin/lib/client.js 必须包含安全区补层规则')

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})

  await page.setContent(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <style>
      html { margin: 0; height: 100%; background: transparent; }
      body {
        margin: 0;
        height: 100%;
        --dsw-alias-bg-base: rgba(24, 23, 21, 0.45);
        background-color: var(--dsw-alias-bg-base);
      }
      [data-slot="root"] { height: 100%; }
      .AppFrame_frame {
        height: 100%;
        box-sizing: border-box;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: minmax(0, 1fr);
        background-color: var(--dsw-alias-bg-base);
      }
      .AppFrame_centerCol { height: 100%; min-width: 0; min-height: 0; }
      .Conversation_root { height: 100%; background-color: var(--dsw-alias-bg-base); }
    </style>
    <style>${mobileLayoutCss}</style>
    <style>${tavernCss}</style>
    <style>html:root { background: transparent !important; }</style>
  </head><body class="dsh-tavern-shell-active" data-ds-dark-theme="" data-dsh-wallpaper-active="">
    <div style="position:fixed;inset:0;z-index:-1;background:#ffffff;"></div>
    <div data-slot="root">
      <div id="frame" class="AppFrame_frame" data-mobile-nav="frame" data-sidebar-collapsed="true">
        <div class="AppFrame_sidebarCol"></div>
        <div class="AppFrame_centerCol">
          <div class="Conversation_root" data-phase="active"></div>
        </div>
      </div>
    </div>
  </body></html>`)

  const samplePixels = async points => {
    const png = await page.screenshot({ type: 'png' })
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const out = {}
    for (const [name, [x, y]] of Object.entries(points)) {
      const idx = (y * info.width + x) * info.channels
      out[name] = [data[idx], data[idx + 1], data[idx + 2]]
    }
    return out
  }

  const expectSameRgb = (a, b, label) => {
    assert.ok(
      Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2 && Math.abs(a[2] - b[2]) <= 2,
      `${label}: 实测 [${a.join(',')}]，期望与内容区 [${b.join(',')}] 一致`,
    )
  }

  // 1) Android edge-to-edge 顶部 39.27px + 底部 24px + 左右挖孔安全区
  await page.evaluate(() => {
    const s = document.documentElement.style
    s.setProperty('--dsha-safe-area-inset-top', '39.27px')
    s.setProperty('--dsha-safe-area-inset-bottom', '24px')
    s.setProperty('--dsha-safe-area-inset-left', '32px')
    s.setProperty('--dsha-safe-area-inset-right', '16px')
  })
  const insetPx = await samplePixels({
    content: [195, 300],
    topBar: [195, 16],
    bottomBar: [195, 832],
    leftNotch: [16, 300],
    rightNotch: [382, 300],
    topLeftCorner: [16, 16],
    bottomLeftCorner: [16, 832],
  })
  // 壁纸层（z-index: -1）在纯白之上，内容区叠 frame + 会话根两层 rgba(24,23,21,0.45)，
  // 等效不透明度 1 - 0.55^2 = 0.6975，RGB ≈ (94, 93, 92)；
  // 若安全区少一层则为 (151, 150, 149)，若角部多叠一层则为 (62, 62, 60)。
  assert.ok(
    Math.abs(insetPx.content[0] - 94) <= 3,
    `内容区基准像素应为两层叠色 ~94，实测 [${insetPx.content.join(',')}]`,
  )
  expectSameRgb(insetPx.topBar, insetPx.content, '顶部状态栏安全区应与内容区色深一致')
  expectSameRgb(insetPx.bottomBar, insetPx.content, '底部手势条安全区应与内容区色深一致')
  expectSameRgb(insetPx.leftNotch, insetPx.content, '左侧安全区应与内容区色深一致')
  expectSameRgb(insetPx.rightNotch, insetPx.content, '右侧安全区应与内容区色深一致')
  expectSameRgb(insetPx.topLeftCorner, insetPx.content, '左上角顶/左安全区交汇处不应重复叠层变暗')
  expectSameRgb(insetPx.bottomLeftCorner, insetPx.content, '左下角底/左安全区交汇处不应重复叠层变暗')

  // 2) 全屏/无安全区（全部归零）：不产生额外第 4 层变暗
  await page.evaluate(() => {
    const s = document.documentElement.style
    s.setProperty('--dsh-play-top-inset', '0px')
    s.setProperty('--dsha-safe-area-inset-bottom', '0px')
    s.setProperty('--dsha-safe-area-inset-left', '0px')
    s.setProperty('--dsha-safe-area-inset-right', '0px')
  })
  const zeroPx = await samplePixels({
    content: [195, 300],
    topEdge: [195, 10],
    bottomEdge: [195, 834],
  })
  expectSameRgb(zeroPx.topEdge, insetPx.content, '全屏顶缘不应叠出第 4 层')
  expectSameRgb(zeroPx.bottomEdge, insetPx.content, '底部安全区归零时底缘不应叠出第 4 层')

  // 3) 非 dsh-web-mobile 的普通 frame（无 padding-bottom）：底部不应误刷第 4 层
  await page.evaluate(() => {
    const s = document.documentElement.style
    s.removeProperty('--dsh-play-top-inset')
    s.setProperty('--dsha-safe-area-inset-top', '39.27px')
    s.setProperty('--dsha-safe-area-inset-bottom', '24px')
    document.getElementById('frame').removeAttribute('data-mobile-nav')
  })
  const plainFramePx = await samplePixels({
    content: [195, 300],
    topBar: [195, 16],
    bottomEdge: [195, 832],
  })
  expectSameRgb(plainFramePx.topBar, plainFramePx.content, '普通 frame 顶部安全区应补齐三层')
  expectSameRgb(plainFramePx.bottomEdge, plainFramePx.content, '无 padding-bottom 的普通 frame 底部不应多叠一层变暗')
})
