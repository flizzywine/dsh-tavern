// A defocused figure (depth of field on another one) moves as smoothly as a sharp one. Its blur used to draw at
// resolution 1 under a hi-DPI renderer: Pixi rounds the filter frame to the screen's device pixels, so the resolution-1
// filter texture stretched the figure by up to one CSS pixel, by an amount that changed with every breath, and the blurred
// figures shook (bug:sprite-jitter, a 4K screen at 225 %). Real Pixi scene renderer and pixi-filters, synthetic figures,
// offline: the scene clock is stopped and the defocused figure is grown in equal tiny steps (a breath); the stripes drawn
// across it must follow a straight line, not a staircase.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stageScenePage } from './helpers/stage-pixi-scene-page.mjs'
const root = new URL('../tavern-plugin/', import.meta.url)

test('a defocused figure follows a breath in a straight line at 225 % (no stretch from a low-resolution blur)', { timeout: 120000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2.25 }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://renderer.test/**', async route => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname)
    if (pathname.startsWith('/api/dsh-tavern/vendor/')) return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('lib/vendor/' + pathname.split('/vendor/')[1], root)) })
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}</style><body></body>' })
  })
  await page.goto('http://renderer.test/')
  await page.addScriptTag({ content: await stageScenePage() })
  await page.evaluate(async () => {
    const started = await startStageScene()
    // the depth of field draws with pixi-filters (loaded by the stage in the background)
    if (!PIXI.filters?.KawaseBlurFilter) await new Promise((ok, fail) => { const script = document.createElement('script'); script.src = '/api/dsh-tavern/vendor/runtime-assets/pixi/pixi-filters.js'; script.onload = ok; script.onerror = fail; document.head.append(script) })
    // 600x1800 figure: a grey body with three white stripes across it (near the head, the waist and the knees), lit by a
    // mid-grey background (the figure takes the background's light)
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 1800
    const g = canvas.getContext('2d')
    g.fillStyle = '#404048'; g.fillRect(150, 40, 300, 1740)
    g.fillStyle = '#ffffff'; for (const y of [300, 900, 1500]) g.fillRect(150, y, 300, 24)
    const sky = document.createElement('canvas'); sky.width = 64; sky.height = 36
    sky.getContext('2d').fillStyle = '#8a8a90'; sky.getContext('2d').fillRect(0, 0, 64, 36)
    const stage = document.createElement('div'); stage.className = 'fork-gal-stage'; stage.style.cssText = 'position:fixed;inset:0'
    stage.innerHTML = '<div class="fork-gal-scene" id="host"></div>'
    document.body.append(stage)
    const anatomy = { figureTop: 0.02, headTop: 0.02, chin: 0.16, feet: 0.99, visibleBottom: 0.99, supportX: 0.5, posture: 'standing', crop: 'full', poseHeightRatio: 1 }
    const figure = (alias, x) => ({ key: alias, alias, kind: 'static', src: canvas.toDataURL('image/png'), identity: alias, visible: true, enter: 'none', shade: 1, x, speaking: false,
      figureSizing: { pack: true, version: 1, heightCm: 156, heightBasis: 'standing', source: alias, sourceUrl: alias, outfitKey: 'default', anatomy, assetScale: 1 } })
    window.scene = started.create(document.getElementById('host'), { quality: 'high' })
    scene.set({ visit: 1, snap: true, quality: 'high', background: { identity: 'bg', url: sky.toDataURL(), transition: 'cut' }, figureScale: { version: 6, scene: 1, hMax: 156, rescales: 0 },
      figures: [figure('back', 0.3), figure('front', 0.7)], figureLayout: { cast: ['back', 'front'], priority: ['front', 'back'] }, effects: [], preload: [], dof: 'front' })
  })
  await page.waitForFunction(() => { const s = scene.debug.stats(); return s.figures.length === 2 && s.figures.every(f => f.ready && f.alpha >= 0.999) && s.dof >= 0.99 }, null, { timeout: 30000 })
  await page.waitForTimeout(1500)
  const result = await page.evaluate(() => {
    const app = scene.app, renderer = app.renderer, gl = renderer.gl, R = renderer.resolution
    const blurred = scene.layers.figures.children.find(c => (c.filters || []).some(f => f instanceof PIXI.filters.KawaseBlurFilter))
    if (!blurred) return { error: 'no defocused figure' }
    const sprite = blurred.children.find(c => c instanceof PIXI.Sprite && c.texture?.height > 1000)
    app.ticker.stop()
    const bounds = sprite.getBounds(), x = Math.round((bounds.x + bounds.width / 2) * R), H = gl.drawingBufferHeight
    const column = new Uint8Array(9 * H * 4), rows = []
    const scaleY = sprite.scale.y
    for (let k = 0; k < 40; k++) {
      // a breath in equal steps of 0.01 % of the figure's height (the idle breath grows it by up to 0.3 %)
      sprite.scale.y = scaleY * (1 + k * 0.0001)
      app.render(); renderer.renderTexture.bind(null)
      gl.readPixels(x - 4, 0, 9, H, gl.RGBA, gl.UNSIGNED_BYTE, column)
      const lum = Array.from({ length: H }, (_, y) => { let sum = 0; for (let i = 0; i < 9; i++) sum += column[(y * 9 + i) * 4]; return sum / 9 })
      rows.push(lum)
    }
    sprite.scale.y = scaleY; app.ticker.start()
    return { rows, R, H }
  })
  assert.equal(result.error, undefined)
  assert.equal(result.R, 2.25)
  // Each stripe's centre (the brightness centroid over the stripe's blurred band) at every step.
  const stripes = []
  // bright bands (a blurred stripe can have several small peaks), merged when closer than 30 device px
  const bands = []
  for (let y = 0; y < result.H; y++) if (result.rows[0][y] > 170) {
    const last = bands.at(-1)
    if (last && y - last[1] <= 30) last[1] = y; else bands.push([y, y])
  }
  for (const [from, to] of bands) stripes.push(Math.round((from + to) / 2))
  assert.equal(stripes.length, 3, 'three stripes on the defocused figure: ' + stripes)
  for (const start of stripes) {
    let at = start
    const track = result.rows.map(lum => {
      let sum = 0, weight = 0
      for (let y = Math.round(at) - 40; y <= Math.round(at) + 40; y++) { const w = Math.max(0, lum[y] - 80); sum += w * y; weight += w }
      return at = sum / weight
    })
    // straight line through the track (least squares) and the largest step away from it
    const n = track.length, mx = (n - 1) / 2, my = track.reduce((a, b) => a + b) / n
    const slope = track.reduce((a, y, i) => a + (i - mx) * (y - my), 0) / track.reduce((a, _, i) => a + (i - mx) ** 2, 0)
    const worst = Math.max(...track.map((y, i) => Math.abs(y - (my + slope * (i - mx)))))
    t.diagnostic(`stripe ${start}px above the bottom: moves ${(track[n - 1] - track[0]).toFixed(2)} device px, off its straight line by up to ${worst.toFixed(2)}`)
    assert.ok(worst < 0.5, `the stripe at ${start}px jumps ${worst.toFixed(2)} device px off a steady breath`)
  }
  assert.deepEqual(errors, [])
})
