import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

const client = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-fate-dice/client.js', import.meta.url), 'utf8')

async function openDice(t, deviceScaleFactor = 1) {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ deviceScaleFactor })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<canvas style="width:320px;height:130px"></canvas><canvas style="width:480px;height:160px"></canvas>')
  await page.addScriptTag({ content: `window.__ModuleLoader__ = { load({factory}) {
    window.dice = factory(() => ({createElement() {}})).__test.FD3D
  } };\n` + client })
  return {page, errors}
}

test('dice releases its WebGL probe and restores the shared renderer for mounted stages', {timeout: 15000}, async t => {
  const {page, errors} = await openDice(t)
  const result = await page.evaluate(async () => {
    const webgl = []
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
      const context = getContext.call(this, kind, ...options)
      if (kind === 'webgl2') webgl.push(context)
      return context
    }
    if (!dice.canUseWebGL2()) throw new Error('The test browser needs WebGL2')
    const releasedProbe = webgl[0].isContextLost()
    const [left, right] = [...document.querySelectorAll('canvas')].map(
      canvas => new dice.SharedBlitDiceStage(canvas, {compact: true})
    )
    const gl = left.renderer.gl
    const sameRenderer = right.renderer === left.renderer
    const spec = dice.rollToStageSpec({dice: [3, 4], total: 7}, false)
    left.setStaticRoll(spec)
    right.setStaticRoll(spec)
    const cachedBeforeLoss = Boolean(left.renderer.spareFBOs)
    const before = left.renderer.diceProg.prog
    const contextEvent = type => Promise.race([
      new Promise(resolve => gl.canvas.addEventListener(type, resolve, {once: true})),
      new Promise((_, reject) => setTimeout(() => reject(new Error(type + ' did not fire')), 5000))
    ])
    const lost = contextEvent('webglcontextlost')
    const ext = gl.getExtension('WEBGL_lose_context')
    ext.loseContext()
    const lossHandled = (await lost).defaultPrevented
    if (!lossHandled) throw new Error('The renderer did not opt in to context restoration')
    const clearedOnLoss = !left.renderer.fbos && !left.renderer.spareFBOs && left.renderer.spareTimer === null
    left.stop()
    right.displayCtx.clearRect(0, 0, right.displayCanvas.width, right.displayCanvas.height)
    let closedRedraws = 0, rightRedraws = 0
    left.renderSingleFrame = () => closedRedraws++
    const render = right.renderSingleFrame.bind(right)
    right.renderSingleFrame = () => { rightRedraws++; render() }
    const restored = contextEvent('webglcontextrestored')
    // Let Chromium finish processing the context-lost event before requesting restoration.
    await new Promise(resolve => setTimeout(resolve, 0))
    ext.restoreContext()
    await restored
    const rebuilt = gl.isProgram(right.renderer.diceProg.prog) && right.renderer.diceProg.prog !== before
    const drawn = right.displayCtx.getImageData(240, 80, 1, 1).data[3] === 255
    right.stop()
    dice.disposeSharedRenderers()
    return { releasedProbe, sameRenderer, cachedBeforeLoss, lossHandled, clearedOnLoss, rebuilt, drawn, closedRedraws, rightRedraws, releasedRenderer: gl.isContextLost() }
  })
  assert.deepEqual(result, {
    releasedProbe: true, sameRenderer: true, cachedBeforeLoss: true, lossHandled: true, clearedOnLoss: true, rebuilt: true, drawn: true,
    closedRedraws: 0, rightRedraws: 1, releasedRenderer: true
  })
  assert.deepEqual(errors, [])
})

test('mixed dice sizes reuse the exact attachments and render the same normal and pixel frames', {timeout: 30000}, async t => {
  const {page, errors} = await openDice(t, 2)
  const time = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({time})
  await page.clock.pauseAt(new Date(+time + 1000))
  const result = await page.evaluate(() => {
    const [leftCanvas, rightCanvas] = document.querySelectorAll('canvas')
    const left = new dice.SharedBlitDiceStage(leftCanvas, {compact: true})
    const renderer = left.renderer, gl = renderer.gl
    const frameCounts = { created: 0, deleted: 0 }
    const create = gl.createFramebuffer.bind(gl), remove = gl.deleteFramebuffer.bind(gl)
    gl.createFramebuffer = () => { frameCounts.created++; return create() }
    gl.deleteFramebuffer = fbo => { frameCounts.deleted++; return remove(fbo) }
    const spec = dice.rollToStageSpec({dice: [3, 4], total: 7}, false)
    const pixels = stage => {
      const {width, height} = stage.displayCanvas
      return new Uint32Array(stage.displayCtx.getImageData(0, 0, width, height).data.buffer)
    }
    const themes = ['atelier', 'pixel'].map(name => dice.resolveTheme(name, 'normal', false))
    if (themes[1].themeIndex !== 7) throw new Error('Expected the pixel render path')
    left.setStaticRoll(spec)
    const reference = themes.map(theme => {
      left.theme = theme
      left.renderSingleFrame()
      return pixels(left)
    })
    const right = new dice.SharedBlitDiceStage(rightCanvas, {compact: true})
    right.setStaticRoll(spec)
    const warmup = {...frameCounts}
    const sizes = [[leftCanvas.width, leftCanvas.height], [rightCanvas.width, rightCanvas.height]]
    const payloadBytes = renderer.fbos.bytes + renderer.spareFBOs.bytes
    frameCounts.created = frameCounts.deleted = 0
    for (let i = 0; i < 30; i++) {
      left.renderSingleFrame()
      right.renderSingleFrame()
    }
    const alternating = {...frameCounts}
    const samePixels = themes.map((theme, index) => {
      left.theme = theme
      left.renderSingleFrame()
      right.renderSingleFrame()
      left.renderSingleFrame()
      const actual = pixels(left)
      return reference[index].length === actual.length && actual.every((pixel, i) => pixel === reference[index][i])
    })
    window.cacheTest = {left, right, renderer, frameCounts}
    // RGBA16F is available in SwiftShader. Confirm enough of the image is drawn to make a useful pixel comparison.
    const visible = reference.every(frame => frame.some(pixel => pixel !== frame[0]))
    return {sizes, payloadBytes, warmup, alternating, samePixels, visible}
  })
  assert.deepEqual(result, {
    sizes: [[640, 260], [960, 320]], payloadBytes: 7_888_000,
    warmup: {created: 12, deleted: 0}, alternating: {created: 0, deleted: 0},
    samePixels: [true, true], visible: true
  })

  await page.clock.runFor(2100)
  assert.deepEqual(await page.evaluate(() => {
    const {left, right, renderer, frameCounts} = cacheTest
    const afterIdle = {...frameCounts}
    const idleCleared = renderer.fbos.w === 640 && !renderer.spareFBOs && renderer.spareTimer === null
    right.renderSingleFrame()
    const repopulated = renderer.spareFBOs.w === 640
    left.stop()
    const remaining = renderer.fbos.w === 960 && !renderer.spareFBOs
    right.stop()
    const stopped = !renderer.fbos && !renderer.spareFBOs
    return {afterIdle, idleCleared, repopulated, remaining, stopped}
  }), {afterIdle: {created: 0, deleted: 6}, idleCleared: true, repopulated: true, remaining: true, stopped: true})
  assert.deepEqual(errors, [])
})

test('rapid dice resizes evict old sizes, over-budget sets stay uncached, and unload deletes both sets', {timeout: 15000}, async t => {
  const {page, errors} = await openDice(t)
  const result = await page.evaluate(() => {
    const [left, right] = Array.from(document.querySelectorAll('canvas'), canvas => new dice.SharedBlitDiceStage(canvas))
    const renderer = left.renderer, gl = renderer.gl
    let deleted = 0
    const remove = gl.deleteFramebuffer.bind(gl)
    gl.deleteFramebuffer = fbo => { deleted++; return remove(fbo) }
    renderer.resize(640, 260)
    const oldest = renderer.fbos.scene.fbo
    for (let i = 0; i < 8; i++) renderer.resize(650 + i, 261 + i)
    const resizeBounded = deleted === 7 * 6 && !gl.isFramebuffer(oldest)
    renderer.resize(1600, 500)
    const oversized = renderer.fbos
    renderer.resize(640, 260)
    const oversizedEvicted = oversized.bytes > 6 * 1024 * 1024 && !renderer.spareFBOs && !gl.isFramebuffer(oversized.scene.fbo)

    const check = gl.checkFramebufferStatus.bind(gl)
    let retried = false
    gl.checkFramebufferStatus = target => {
      // Simulate an allocation failure while holding a spare. The single-set retry should keep float rendering.
      if (!retried && renderer.spareFBOs) { retried = true; return gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT }
      return check(target)
    }
    renderer.resize(800, 300)
    const singleSetRetry = retried && renderer.fbos.complete && renderer.hasFloatFBO && !renderer.spareFBOs
    renderer.resize(640, 260)
    const beforeUnload = deleted
    dice.disposeSharedRenderers()
    const deletedOnUnload = deleted - beforeUnload
    left.stop()
    right.stop()
    return {resizeBounded, oversizedEvicted, singleSetRetry, deletedOnUnload, lost: gl.isContextLost(), timer: renderer.spareTimer}
  })
  assert.deepEqual(result, {resizeBounded: true, oversizedEvicted: true, singleSetRetry: true, deletedOnUnload: 12, lost: true, timer: null})
  assert.deepEqual(errors, [])
})
