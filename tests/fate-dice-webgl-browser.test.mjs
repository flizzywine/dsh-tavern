import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

const client = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-fate-dice/client.js', import.meta.url), 'utf8')

test('dice releases its WebGL probe and restores the shared renderer for mounted stages', {timeout: 15000}, async t => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<canvas style="width:320px;height:130px"></canvas><canvas style="width:480px;height:160px"></canvas>')
  await page.addScriptTag({ content: `window.__ModuleLoader__ = { load({factory}) {
    window.dice = factory(() => ({createElement() {}})).__test.FD3D
  } };\n` + client })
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
    return { releasedProbe, sameRenderer, lossHandled, rebuilt, drawn, closedRedraws, rightRedraws, releasedRenderer: gl.isContextLost() }
  })
  assert.deepEqual(result, {
    releasedProbe: true, sameRenderer: true, lossHandled: true, rebuilt: true, drawn: true,
    closedRedraws: 0, rightRedraws: 1, releasedRenderer: true
  })
  assert.deepEqual(errors, [])
})
