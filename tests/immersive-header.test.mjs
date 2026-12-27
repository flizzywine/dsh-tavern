import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
const code = source.slice(source.indexOf('function nativeFullscreenElement('), source.indexOf('function TavernImmersiveAction('))
const install = new Function(code + ';return installTavernImmersiveMode')()

function htmlList() {
  const classes = new Set()
  return {
    classes,
    classList: {
      add: k => classes.add(k),
      remove: k => classes.delete(k),
      contains: k => classes.has(k),
      toggle(k, on) { if (on) classes.add(k); else classes.delete(k) }
    }
  }
}

test('延迟全屏请求不能在退出或卸载后恢复沉浸状态', async () => {
  for (const action of ['leave', 'dispose']) {
    const html = htmlList(), doc = { documentElement: html }
    let complete, exits = 0
    html.requestFullscreen = () => new Promise(resolve => { complete = () => { doc.fullscreenElement = html; resolve() } })
    doc.exitFullscreen = async () => { exits++; doc.fullscreenElement = null }
    const controller = install({ closest: () => ({ ownerDocument: doc }), focus() {} })
    controller.enter(); controller[action](); complete()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(html.classes.has('dsh-tavern-play-fullscreen'), false)
    assert.equal(doc.fullscreenElement, null)
    assert.equal(exits, 1)
  }
})

test('移动全屏在底部提示一次，滑回双栏并保留草稿和阅读位置', { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  await page.setContent(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${css}
      body { margin:0 } main { position:relative; display:flex; flex-direction:column; height:100dvh }
      header { height:64px } [data-conversation-scroll] { flex:1; overflow:auto }
      article { height:2300px } [data-composer-seat] { position:sticky; bottom:0; height:90px }
      [data-slot], [data-chain-overlay-fallback] { display:contents }
    </style>
    <main data-phase="active">
      <header><div data-slot><button class="dsh-tavern-play-fullscreen">全屏</button></div></header>
      <div data-conversation-scroll>
        <article><button style="margin-top:650px">复制</button></article>
        <div data-composer-seat><div data-slot><div data-chain-overlay-fallback>
          <div id="stack"><textarea>保留这份草稿</textarea></div>
        </div></div></div>
      </div>
    </main>`)
  await page.evaluate(source => {
    // 模拟不提供原生全屏 API 的 WebView 和会抢先收键盘的宿主。
    document.documentElement.requestFullscreen = document.documentElement.webkitRequestFullscreen = undefined
    document.addEventListener('pointerdown', () => document.activeElement.blur(), true)
    document.querySelector('[data-conversation-scroll]').scrollTop = 500
    window.controller = new Function('TAVERN_MOBILE_QUERY', source + ';return installTavernImmersiveMode')('(max-width: 1023px)')(document.querySelector('header button'))
    window.dispatchEvent(new CustomEvent('dsh-tavern-play-chrome', { detail: 'toggle' }))
  }, code)
  const wake = page.locator('.dsh-tavern-immersive-wake')
  const header = page.locator('header'), input = page.locator('textarea')
  const top = () => page.locator('article').evaluate(el => el.getBoundingClientRect().top)
  assert.equal(await header.isVisible(), false)
  assert.equal(await input.isVisible(), false)
  assert.equal(await top(), -436)
  assert.match(await wake.textContent(), /唤回工具栏/)
  assert.equal(await wake.evaluate(el => getComputedStyle(el, '::before').borderStyle), 'dashed')
  await page.touchscreen.tap(195, 815)
  assert.deepEqual(await page.evaluate(() => document.getAnimations().filter(a => a.effect.getKeyframes()[0].translate)
    .map(a => a.effect.target.id || a.effect.target.tagName).sort()), ['BUTTON', 'stack'])
  assert.equal(await top(), -436)
  assert.equal(await wake.isVisible(), false)
  assert.equal(await input.evaluate(el => el === document.activeElement), false)
  await page.locator('article button').tap()
  assert.equal(await header.isVisible(), true)
  await input.tap()
  await page.touchscreen.tap(130, 380)
  assert.equal(await input.isVisible(), true)
  await page.touchscreen.tap(130, 380)
  assert.equal(await input.isVisible(), false)
  assert.equal(await wake.textContent(), '')
  assert.equal(await wake.evaluate(el => getComputedStyle(el, '::before').display), 'none')
  const scroll = page.locator('[data-conversation-scroll]')
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.touchscreen.tap(195, 815)
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
  assert.equal(await scroll.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight), 0)
  await page.touchscreen.tap(130, 380)
  await scroll.evaluate(el => {
    document.documentElement.dataset.dshMotion = 'reduced'
    el.scrollTop = 0
  })
  await page.touchscreen.tap(50, 820)
  assert.equal(await scroll.evaluate(el => el.scrollTop), 0)
  assert.equal(await input.inputValue(), '保留这份草稿')
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  await page.evaluate(() => window.controller.leave())
  assert.equal(await wake.count(), 0)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => window.controller.enter())
  assert.equal(await wake.count(), 0)
  assert.equal(await input.isVisible(), true)
  await page.evaluate(() => {
    window.controller.leave()
    window.DshTavernNative = {}
    window.controller.enter()
  })
  assert.equal(await input.isVisible(), false)
  assert.match(await wake.textContent(), /唤回工具栏/)
  await page.evaluate(() => window.controller.dispose())
  assert.equal(await wake.count(), 0)
  assert.equal(await input.isVisible(), true)
})
