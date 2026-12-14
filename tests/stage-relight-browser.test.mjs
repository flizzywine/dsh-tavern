// 分层光照（背景条目的深度 / 法线 / 发光贴图 + 借用场景的 light）在真实 Pixi 场景上的像素检查：
// 不写 light 时就是原图；色温、主光方向（按法线图）、红色点光（按深度与法线）、发光贴图各自让对应的像素变；
// 换 light 时按 ms 慢慢过渡，过渡完不再占帧；「减少动态」下退回原图。桌面与手机尺寸各跑一遍。
// 想看图：STAGE_LEASE_SHOTS=目录 会把每个场景存成 PNG。
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, mkdir, writeFile} from 'node:fs/promises'
import {stageScenePage} from './helpers/stage-pixi-scene-page.mjs'

const root = new URL('../tavern-plugin/', import.meta.url)
const shots = process.env.STAGE_LEASE_SHOTS
const {leaseLightOf} = (await import('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-scene.cjs')).default

async function openPage(browser, viewport) {
  const page = await browser.newPage({viewport}), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://renderer.test/**', async route => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname)
    if (pathname.startsWith('/api/dsh-tavern/vendor/')) return route.fulfill({contentType:'text/javascript', body:await readFile(new URL('lib/vendor/' + pathname.split('/vendor/')[1], root))})
    return route.fulfill({contentType:'text/html', body:'<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}</style><body></body>'})
  })
  await page.goto('http://renderer.test/')
  await page.addScriptTag({content:await stageScenePage()})
  await page.evaluate(async () => {
    const started = await startStageScene()
    const canvas = (paint, w = 640, h = 360) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); return c.toDataURL('image/png') }
    // a flat mid grey picture; its depth: the left half near, the right far; its normals: the left half faces left, the right
    // half faces right (camera space, OpenGL colours: R = (1 - x) / 2); its glow: one lit window left of the middle, near the top
    const picture = canvas(g => { g.fillStyle = '#808080'; g.fillRect(0, 0, 640, 360) })
    const depth = canvas((g, w, h) => { g.fillStyle = '#e0e0e0'; g.fillRect(0, 0, w / 2, h); g.fillStyle = '#202020'; g.fillRect(w / 2, 0, w / 2, h) })
    const normal = canvas((g, w, h) => { g.fillStyle = 'rgb(218,128,165)'; g.fillRect(0, 0, w / 2, h); g.fillStyle = 'rgb(37,128,165)'; g.fillRect(w / 2, 0, w / 2, h) })
    const glow = canvas((g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w * 0.42, h * 0.1, w * 0.06, h * 0.1) })
    const stage = document.createElement('div'); stage.className = 'fork-gal-stage'; stage.style.cssText = 'position:fixed;inset:0'
    stage.innerHTML = '<div class="fork-gal-scene" id="host"></div>'
    document.body.append(stage)
    window.scene = started.create(document.getElementById('host'), {quality:'high', onPresented:revision => { window.presentedRevision = revision }})
    let visit = 0
    window.setup = ({light = null, maps = true, reducedMotion = false, snap = true}) => {
      visit++
      scene.set({visit, presentationRevision:visit, snap, quality:'high', reducedMotion, background:{identity:'bg', url:picture, transition:'cut', relight:maps ? {depth, normal, glow} : null},
        backdropLight:light, effects:[], preload:[], figures:[], figureLayout:{cast:[], priority:[]}})
      return visit
    }
  })
  return {page, errors}
}
// The scene as drawn now, the mean RGB of a few spots (fractions of the screen): {name: [r, g, b]}.
async function read(page, spots) {
  return page.evaluate(spots => {
    const app = scene.app, renderer = app.renderer, gl = renderer.gl, W = gl.drawingBufferWidth, H = gl.drawingBufferHeight
    app.render(); renderer.renderTexture.bind(null)
    const raw = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    return Object.fromEntries(Object.entries(spots).map(([name, [fx, fy]]) => {
      const x = Math.round(fx * W), y = Math.round((1 - fy) * H), sum = [0, 0, 0]
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const i = ((y + dy) * W + x + dx) * 4; for (let c = 0; c < 3; c++) sum[c] += raw[i + c] }
      return [name, sum.map(v => Math.round(v / 25))]
    }))
  }, spots)
}
async function shown(page, setting, {settled = true} = {}) {
  const revision = await page.evaluate(setting => setup(setting), setting)
  await page.waitForFunction(({revision, maps, lit}) => {
    const {layers} = scene.debug.stats()
    return window.presentedRevision === revision && layers.length === 1 && layers[0].lit === lit && (!lit || !maps || layers[0].maps)
  }, {revision, maps:setting.maps !== false, lit:Boolean(setting.light) && !setting.reducedMotion}, {timeout:30000})
  if (settled) await page.waitForFunction(() => !scene.debug.stats().lighting, null, {timeout:30000})
}
const SPOTS = {left:[0.3, 0.6], right:[0.7, 0.6], window:[0.45, 0.16]}
const save = async (page, name) => { if (shots) { await mkdir(shots, {recursive:true}); await writeFile(`${shots}/relight-${name}.png`, await page.screenshot()) } }
const near = (a, b, tolerance = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance)

test('a background entry carries its relight maps, checked once on write and counted as its media', async () => {
  const {validateAssetContent} = await import('../tavern-plugin/packages/dsh-asset-library/src/asset-packs/manifest.js')
  const {assetContentMedia} = await import('../tavern-plugin/packages/dsh-asset-library/src/shared/asset-variant-content.js')
  const hash = c => c.repeat(64)
  const relight = {depth:hash('a'), normal:hash('b'), glow:hash('c')}
  validateAssetContent('backgrounds', {media:hash('d'), relight})
  validateAssetContent('backgrounds', {media:hash('d'), relight:{depth:hash('a'), normal:hash('b')}})
  assert.throws(() => validateAssetContent('backgrounds', {media:hash('d'), relight:{depth:hash('a')}}))
  assert.throws(() => validateAssetContent('backgrounds', {media:hash('d'), relight:{...relight, light:hash('e')}}))
  assert.throws(() => validateAssetContent('backgrounds', {media:null, pendingMedia:true, relight}))
  const entry = {kind:'backgrounds', variants:{default:'night', entries:[{id:'night', name:'夜', content:{media:hash('d'), relight}}, {id:'day', name:'日', content:{media:hash('f'), relight}}]}}
  assert.deepEqual(assetContentMedia(entry).map(row => row.hash).sort(), [hash('a'), hash('b'), hash('c'), hash('d'), hash('f')])
})

test('leaseLightOf keeps the fields in shape and leaves the rest neutral', () => {
  assert.equal(leaseLightOf(null), null)
  assert.equal(leaseLightOf('warm'), null)
  const light = leaseLightOf({warmth:0.5, ambient:9, sun:{x:-1, y:0.5, strength:1}, point:{x:0.9, y:0.4, color:'#ff2010', strength:3, radius:0.3, pulse:1}, vignette:{amount:0.4, color:'#300000'}, ms:2000})
  assert.equal(light.warmth, 0.5); assert.equal(light.ambient, 1, 'an ambient out of range stays neutral'); assert.equal(light.sun, 1); assert.equal(light.sunX, -1)
  assert.deepEqual(light.pointColor.map(v => Math.round(v * 255)), [255, 32, 16]); assert.equal(light.point, 3); assert.equal(light.pulse, 1)
  assert.equal(light.vignette, 0.4); assert.equal(light.ms, 2000)
  assert.equal(leaseLightOf({point:{color:'red', strength:2}}).pointColor.join(), '1,1,1', 'a colour not written #rrggbb stays white')
})

for (const [label, viewport] of [['desktop', {width:1280, height:720}], ['phone', {width:390, height:844}]]) {
  test(`${label}: a lit background follows its maps and its light, glides between lights and rests when settled`, {timeout:180000}, async t => {
    const {chromium} = await import('playwright')
    const browser = await chromium.launch({headless:true, args:['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']}); t.after(() => browser.close())
    const {page, errors} = await openPage(browser, viewport)
    const spots = label === 'phone' ? {left:[0.35, 0.6], right:[0.65, 0.6], window:[0.3, 0.16]} : SPOTS
    await shown(page, {light:null})
    const plain = await read(page, spots)
    await save(page, `${label}-plain`)
    assert.ok(near(plain.left, [128, 128, 128]) && near(plain.right, [128, 128, 128]), `no light: the picture as it is (${JSON.stringify(plain)})`)

    await shown(page, {light:leaseLightOf({warmth:1})})
    const warm = await read(page, spots)
    assert.ok(warm.left[0] > plain.left[0] + 8 && warm.left[2] < plain.left[2] - 15, `warmth +1 turns the picture amber (${warm.left})`)

    await shown(page, {light:leaseLightOf({sun:{x:-1, y:0, strength:1.5}})})
    const sun = await read(page, spots)
    await save(page, `${label}-sun`)
    assert.ok(sun.left[1] > sun.right[1] + 30, `a key light from the left lights the faces turned left (${sun.left} vs ${sun.right})`)

    await shown(page, {light:leaseLightOf({ambient:0.4, point:{x:0.9, y:0.5, near:0.2, color:'#ff2010', strength:4, radius:0.4}})})
    const red = await read(page, spots)
    await save(page, `${label}-point`)
    assert.ok(red.right[0] > red.left[0] + 20 && red.right[0] > red.right[1] + 40, `a red light on the right reddens the right, far faces (${red.left} vs ${red.right})`)

    await shown(page, {light:leaseLightOf({ambient:0.5, glow:2})})
    const night = await read(page, spots)
    assert.ok(night.window[0] > night.left[0] + 60, `the glow map lights its window (${night.window} vs ${night.left})`)

    await shown(page, {light:leaseLightOf({warmth:1}), maps:false})
    const flat = await read(page, spots)
    assert.ok(flat.left[0] > plain.left[0] + 8, `without maps the light still warms the flat picture (${flat.left})`)

    await shown(page, {light:leaseLightOf({warmth:1}), reducedMotion:true})
    assert.ok(near(await read(page, spots).then(r => r.left), plain.left), '「减少动态」: the picture as it is')

    // a change glides over its ms, the scene drawing on while it does; once there it rests
    await shown(page, {light:leaseLightOf({ambient:1})})
    await shown(page, {light:leaseLightOf({ambient:0.3, ms:2000}), snap:false}, {settled:false})
    await page.waitForTimeout(700)
    const midway = await read(page, spots)
    assert.equal(await page.evaluate(() => scene.debug.stats().lighting), true, 'the scene keeps drawing while the light glides')
    assert.ok(midway.left[1] < 125 && midway.left[1] > 45, `halfway the light is between the two (${midway.left})`)
    await page.waitForFunction(() => !scene.debug.stats().lighting, null, {timeout:10000})
    const rested = await read(page, spots)
    assert.ok(Math.abs(rested.left[1] - 38) <= 6, `after the glide the new light (${rested.left})`)
    assert.notEqual(await page.evaluate(() => scene.debug.stats().unsettled), 'light', 'a settled light keeps no frames')
    assert.deepEqual(errors, [])
  })
}
