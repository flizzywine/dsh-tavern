// Touch taps on the real Pixi scene: a tap on the bare scene reaches the stage as a click (the stage's page turn), a
// quick double tap on a figure is the figure's reaction and stops there, and a swipe is no click at all. Pixi's
// InteractionManager must not cancel the touch (its preventDefault on touchstart suppresses the browser's click).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stageScenePage } from './helpers/stage-pixi-scene-page.mjs'
const root = new URL('../tavern-plugin/', import.meta.url)
const ANATOMY = { figureTop: 18 / 900, headTop: 18 / 900, chin: 162 / 900, feet: 890 / 900, visibleBottom: 890 / 900, supportX: 0.5, posture: 'standing', crop: 'full', poseHeightRatio: 1 }

test('scene: touch taps turn pages on the bare scene, a quick double tap on a figure reacts', { timeout: 120000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] }); t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://renderer.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/dsh-tavern/vendor/')) return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('lib/vendor/' + pathname.split('/vendor/')[1], root)) })
    return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#000}.fork-gal-stage,#host{position:fixed;inset:0}</style><div class="fork-gal-stage"><div id="host"></div></div>' })
  })
  await page.goto('http://renderer.test/')
  await page.addScriptTag({ content: await stageScenePage() })
  await page.evaluate(async anatomy => {
    const stage = await startStageScene()
    const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 900
    const g = canvas.getContext('2d'); g.fillStyle = '#e88fb0'; g.beginPath(); g.ellipse(150, 90, 62, 72, 0, 0, Math.PI * 2); g.fill(); g.fillRect(70, 170, 160, 720)
    const src = canvas.toDataURL('image/png')
    const figure = { key: 'anon', alias: 'anon', kind: 'static', src, identity: 'anon', visible: true, enter: 'soft', shade: 1, x: 0.75,
      figureSizing: { pack: true, version: 1, heightCm: 156, heightBasis: 'standing', source: 'anon', sourceUrl: src, anatomy, assetScale: 1 } }
    // The stage's own page-turn handler stands in as a bubbling click listener on the stage root.
    window.turns = 0
    document.querySelector('.fork-gal-stage').addEventListener('click', () => { window.turns++ })
    window.scene = stage.create(document.getElementById('host'), { quality: 'high' })
    scene.set({ visit: 1, snap: false, quality: 'high', background: null, figureScale: { version: 6, scene: 1, hMax: 160, rescales: 0 },
      figures: [figure], figureLayout: { cast: ['anon'], priority: ['anon'] }, effects: [], preload: [], tapGate: () => true })
  }, ANATOMY)
  await page.waitForFunction(() => { const s = scene.debug.stats(); return s.figures.length === 1 && s.figures[0].ready && s.figures[0].alpha >= 1 }, null, { timeout: 20000 })
  // A point on the figure's visible body, and the bare scene left of it.
  const body = await page.evaluate(() => { for (let y = 800; y > 100; y -= 20) for (let x = 200; x < 390; x += 10) { const hit = scene.debug.hitAt(x, y); if (hit && hit.region === 'body') return { x, y } } return null })
  assert.ok(body, 'a point on the figure body')
  assert.equal(await page.evaluate(() => scene.debug.hitAt(60, 300) || scene.debug.hitAt(60, 500)), null)
  // Bare scene, left of the figure: every tap is a page turn.
  await page.touchscreen.tap(60, 300)
  await page.waitForTimeout(450)
  await page.touchscreen.tap(60, 500)
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => window.turns), 2, 'taps on the bare scene reach the stage as clicks')
  // A quick double tap on the figure: the first tap turns the page, the second is the figure's reaction (no page turn).
  await page.touchscreen.tap(body.x, body.y)
  await page.waitForTimeout(80)
  await page.touchscreen.tap(body.x, body.y)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.turns), 3, 'the second tap of the double tap does not turn the page')
  const lastTap = await page.evaluate(() => scene.debug.stats().lastTap)
  assert.equal(lastTap?.key, 'anon', 'the double tap reacts on the figure')
  // A swipe across the bare scene is no tap.
  await page.waitForTimeout(450)
  const cdp = await context.newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  await touch('touchStart', 60, 200)
  for (let step = 1; step <= 6; step++) { await touch('touchMove', 60 + step * 20, 200 + step * 30); await page.waitForTimeout(16) }
  await touch('touchEnd')
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => window.turns), 3, 'a swipe does not turn the page')
  // The mouse follows the same rule: a click on the bare scene turns the page, a drag (the browser still clicks) does not.
  await page.mouse.click(60, 300)
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => window.turns), 4, 'a mouse click on the bare scene turns the page')
  await page.mouse.move(60, 300); await page.mouse.down(); await page.mouse.move(160, 420, { steps: 6 }); await page.mouse.up()
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => window.turns), 4, 'a mouse drag does not turn the page')
  await page.mouse.click(60, 500)
  assert.equal(await page.evaluate(() => window.turns), 5, 'the next click after a drag turns the page')
  assert.equal(await page.evaluate(() => scene.debug.error()), '')
  assert.deepEqual(errors, [])
  await page.evaluate(() => scene.destroy())
})
