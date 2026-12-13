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
  await page.setContent(`<!doctype html><html><head><style>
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
