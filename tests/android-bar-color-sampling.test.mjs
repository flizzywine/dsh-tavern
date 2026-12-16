import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

const mainActivitySrc = await readFile(
  new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url),
  'utf8',
)
const dreamClientSrc = await readFile(
  new URL('../tavern-plugin/packages/dsh-dream-skin/lib/client.js', import.meta.url),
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
    const prev = document.querySelector('style[data-plugin-css="dsh-dream-skin/interface-skin"]')
    if (prev) prev.remove()
    if (interfaceSkinCss) {
      const st = document.createElement('style')
      st.dataset.plugin = 'dsh-dream-skin'
      st.dataset.pluginCss = 'dsh-dream-skin/interface-skin'
      st.textContent = interfaceSkinCss
      document.head.appendChild(st)
    }
    return {
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      headerBg: getComputedStyle(document.getElementById('hdr')).backgroundColor,
      sampled: eval(js),
    }
  }, { js: SAMPLE_JS, dark, bgBase, layer1, composerBase, interfaceSkinCss })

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
