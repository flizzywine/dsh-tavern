import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {stageThemeCss} from './helpers/stage-theme-css.mjs'

test('native insets bound the stage HUD, stand-ins and dialogue without changing browser layout', async t => {
  const browser = await chromium.launch({headless:true})
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><div class="fork-gal-mount"><div class="fork-gal-stage" data-theme="classic" data-reduced-motion="true">
    <div class="fork-gal-topbar"><div class="fork-gal-topleft"><button class="fork-gal-place fork-bg-chip">Phase</button></div>
      <div class="fork-gal-topright"><button class="fork-gal-quit">X</button></div></div>
    <div class="fork-gal-standins"><div class="fork-gal-standin" style="left:12%"></div><div class="fork-gal-standin" style="left:88%"></div></div>
    <div class="fork-gal-box"><div class="fork-gal-controls"><button>Menu</button></div></div>
  </div></div>`)
  await page.addStyleTag({content:await stageThemeCss() + '\n*{animation:none!important;transition:none!important}'})
  const measure = insets => page.evaluate(values => {
    const root = document.documentElement
    for (const [side,value] of Object.entries(values)) root.style.setProperty('--dsha-safe-area-inset-' + side, value == null ? '' : value + 'px')
    return [...document.querySelectorAll('.fork-gal-stage, button, .fork-gal-standin, .fork-gal-box')].map(el => {
      const {left,right,top,bottom} = el.getBoundingClientRect()
      return {name:el.className || el.textContent,left,right,top,bottom}
    })
  }, insets)
  for (const [width,height] of [[1280,800],[375,812],[844,390]]) {
    await page.setViewportSize({width,height})
    const initial = await measure({})
    assert.equal(initial.length,7)
    assert.deepEqual(initial[0],{name:'fork-gal-stage',left:0,right:width,top:0,bottom:height})
    const safe = {top:36,right:width>height?58:0,bottom:32,left:width>height?64:0}
    for (const [index,rect] of (await measure(safe)).entries()) {
      // Portrait has no lateral cutout: keep the original crop of edge slots.
      if (!safe.left) assert.deepEqual([rect.left,rect.right],[initial[index].left,initial[index].right])
      else assert.ok(rect.left>=safe.left && rect.right<=width-safe.right, JSON.stringify(rect))
      assert.ok(rect.right>rect.left && rect.bottom>rect.top &&
        rect.top>=safe.top && rect.bottom<=height-safe.bottom, `${width}: ${JSON.stringify(rect)}`)
    }
    assert.deepEqual(await measure({top:null,right:null,bottom:null,left:null}),initial)
  }
})
