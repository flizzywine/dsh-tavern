import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
const code = source.slice(source.indexOf('function nativeFullscreenElement('), source.indexOf('function TavernImmersiveAction('))
const install = new Function(code + ';return installTavernImmersiveMode')()

async function touchSwipe(page, x1, y1, x2, y2, steps = 6) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] })
  for (let i = 1; i <= steps; i++) {
    const x = x1 + ((x2 - x1) * i) / steps
    const y = y1 + ((y2 - y1) * i) / steps
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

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

test('全屏查看轨迹时保留对话和退出入口，返回正文后仍能收起工具栏', { skip: !process.env.TAVERN_BROWSER_TESTS }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(3000)
  const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  await page.setContent(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${css} main { position:relative; height:100dvh } [data-conversation-scroll] { height:100% }</style>
    <main data-phase="active">
      <header>
        <button class="dsh-tavern-play-fullscreen">全屏</button>
        <div data-conversation-tabs><button role="tab" aria-selected="true">对话</button>
          <button role="tab" aria-selected="false">轨迹</button></div>
      </header>
      <div data-conversation-scroll>
        <article>正文</article>
        <div data-trajectory-scroll hidden><div>轨迹记录</div></div>
      </div>
    </main>`)
  await page.evaluate(source => {
    document.documentElement.requestFullscreen = document.documentElement.webkitRequestFullscreen = undefined
    const button = document.querySelector('header button')
    const controller = new Function('TAVERN_MOBILE_QUERY', source + ';return installTavernImmersiveMode')('(max-width: 1023px)')(button)
    button.onclick = () => document.documentElement.classList.contains('dsh-tavern-play-fullscreen') ? controller.leave() : controller.enter()
    const tabs = document.querySelectorAll('[role=tab]')
    for (const tab of tabs) tab.onclick = () => {
      for (const item of tabs) item.setAttribute('aria-selected', String(item === tab))
      document.querySelector('article').hidden = tab !== tabs[0]
      document.querySelector('[data-trajectory-scroll]').hidden = tab !== tabs[1]
    }
  }, code)
  const fullscreen = page.locator('button.dsh-tavern-play-fullscreen')
  const chat = page.getByRole('tab', { name: '对话' })
  const trajectory = page.getByRole('tab', { name: '轨迹' })
  await fullscreen.tap()
  await page.locator('.dsh-tavern-immersive-wake').tap()
  await trajectory.tap()
  await page.getByText('轨迹记录').tap()
  await touchSwipe(page, 180, 420, 180, 260)
  assert.equal(await chat.isVisible(), true)
  await chat.tap()
  assert.equal(await fullscreen.isVisible(), true, '从轨迹切回对话后应保留退出全屏入口')
  await touchSwipe(page, 180, 420, 180, 260)
  assert.equal(await fullscreen.isVisible(), false)
  // 顶栏收起时宿主也可能通过快捷键切换视图。
  await page.locator('[data-conversation-tabs] button').nth(1).evaluate(el => el.click())
  assert.equal(await fullscreen.isVisible(), true)
  await fullscreen.tap()
  assert.equal(await page.locator('html.dsh-tavern-play-fullscreen').count(), 0)
  // 从轨迹页直接进入全屏。
  await fullscreen.tap()
  assert.equal(await chat.isVisible(), true)
  await fullscreen.tap()
  await page.setViewportSize({ width: 1280, height: 800 })
  await fullscreen.tap()
  assert.equal(await chat.isVisible(), true)
  await fullscreen.tap()
})

test('移动全屏滑动收起工具栏，轻点正文任意位置滑回并保留草稿和阅读位置', { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 60000 }, async t => {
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
      article { height:2300px; position:relative } [data-composer-seat] { position:sticky; bottom:0; height:90px }
      [data-slot], [data-chain-overlay-fallback] { display:contents }
    </style>
    <div data-mobile-nav="frame"><main data-phase="active">
      <header><div data-slot><button class="dsh-tavern-play-fullscreen">全屏</button></div></header>
      <div data-conversation-scroll>
        <article><button style="margin-top:650px">复制</button>
          <button id="edit" style="position:absolute;top:1186px;right:20px" onclick="this.textContent='已点'">编辑</button>
        </article>
        <div data-mobile-nav="chat-jump" style="position:fixed;right:12px;bottom:140px;width:40px;height:40px"><button type="button" style="width:100%;height:100%">跳底</button></div>
        <div data-composer-seat><div data-slot><div data-chain-overlay-fallback>
          <div id="stack"><textarea>保留这份草稿</textarea></div>
        </div></div></div>
      </div>
    </main></div>`)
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
  assert.equal(await wake.getAttribute('aria-label'), '轻点屏幕唤回工具栏，滑动收起')
  await wake.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
  const colors = await wake.evaluate(el => {
    const skin = (ink, surface) => {
      el.parentElement.style.cssText = `--fork-ink:${ink}; --fork-surface:${surface}`
      const button = getComputedStyle(el), hint = getComputedStyle(el, '::before')
      return [hint.color, hint.opacity, button.backgroundColor, hint.backgroundColor, hint.borderStyle, hint.backdropFilter]
    }
    return [skin('#111111', '#ffffff'), skin('#eeeeee', '#222222')]
  })
  const transparent = 'rgba(0, 0, 0, 0)'
  assert.deepEqual(colors[0], ['rgb(17, 17, 17)', '0.9', transparent, transparent, 'none', 'none'])
  assert.deepEqual(colors[1], ['rgb(238, 238, 238)', '0.9', transparent, transparent, 'none', 'none'])
  const box = await wake.boundingBox()
  assert.ok(box.width >= 380 && Math.abs(box.height - 844 / 6) < 1)
  assert.deepEqual(await wake.evaluate(el => {
    const hint = getComputedStyle(el, '::before')
    return [hint.content, hint.fontSize, getComputedStyle(el).paddingBottom]
  }), ['"轻点屏幕唤回工具栏，滑动收起"', '13px', '18px'])
  const scroll = page.locator('[data-conversation-scroll]')
  await page.mouse.move(185, 770)
  await page.mouse.wheel(0, 100)
  await page.waitForFunction(() => document.querySelector('[data-conversation-scroll]').scrollTop > 436)
  assert.equal(await header.isVisible(), false)
  await scroll.evaluate(el => { el.scrollTop = 436 })
  // 文字自行淡出，按钮恢复可点，正文任意空白处都能唤回。
  await page.waitForFunction(() => {
    const el = document.querySelector('.dsh-tavern-immersive-wake')
    return getComputedStyle(el, '::before').opacity === '0' && getComputedStyle(el).pointerEvents === 'none'
  }, null, { timeout: 4500 })
  await page.locator('#edit').tap({ timeout: 2000 })
  assert.equal(await page.locator('#edit').textContent(), '已点')
  assert.equal(await header.isVisible(), false)
  await page.touchscreen.tap(130, 320)
  assert.deepEqual(await page.evaluate(() => document.getAnimations().filter(a => a.effect.getKeyframes()[0].translate)
    .map(a => a.effect.target.id || a.effect.target.tagName).sort()), ['BUTTON', 'stack'])
  assert.equal(await top(), -436)
  assert.equal(await wake.isVisible(), false)
  assert.equal(await input.evaluate(el => el === document.activeElement), false)
  await page.getByRole('button', { name: '复制' }).tap()
  assert.equal(await header.isVisible(), true)
  await page.touchscreen.tap(130, 380)
  assert.equal(await header.isVisible(), true)
  await input.tap()
  await page.touchscreen.tap(130, 380)
  assert.equal(await input.isVisible(), true)
  await input.tap()
  await touchSwipe(page, 180, 520, 180, 360)
  assert.equal(await input.isVisible(), true)
  await page.evaluate(() => { document.activeElement.blur() })
  // 程序自动追尾滚动不应误收起工具栏。
  await scroll.evaluate(el => {
    el.scrollTop += 60
    el.dispatchEvent(new Event('scroll'))
  })
  assert.equal(await header.isVisible(), true)
  await scroll.evaluate(el => { el.scrollTop -= 60 })
  // 横向滑动、输入框内纵向滑动与浮动移动导航控件上的滑动不应收起工具栏。
  await touchSwipe(page, 300, 380, 120, 382)
  assert.equal(await header.isVisible(), true)
  const inputBox = await input.boundingBox()
  await touchSwipe(page, inputBox.x + 40, inputBox.y + 45, inputBox.x + 40, inputBox.y + 10)
  assert.equal(await header.isVisible(), true)
  const jumpBox = await page.locator('[data-mobile-nav="chat-jump"]').boundingBox()
  await touchSwipe(page, jumpBox.x + 20, jumpBox.y + 30, jumpBox.x + 20, jumpBox.y - 10)
  assert.equal(await header.isVisible(), true)
  // 在 [data-mobile-nav="frame"] 内的正文纵向触摸滑动即可收起工具栏，且不再重复显示提示。
  await touchSwipe(page, 180, 520, 180, 360)
  assert.equal(await input.isVisible(), false)
  assert.equal(await wake.getAttribute('data-hint'), null)
  assert.equal(await wake.evaluate(el => getComputedStyle(el, '::before').opacity), '0')
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.touchscreen.tap(180, 320)
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
  assert.equal(await scroll.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight), 0)
  const bottomBeforeWheel = await scroll.evaluate(el => el.scrollTop)
  await page.mouse.move(180, 360)
  // Hiding the toolbar changes the scroll range before Chromium finishes
  // applying the wheel delta. Start the next gesture only after both settle.
  await scroll.evaluate(el => {
    el.addEventListener('scrollend', () => { el.dataset.wheelFinished = '' }, { once: true })
  })
  await page.mouse.wheel(0, -40)
  await page.locator('[data-conversation-scroll][data-wheel-finished]').waitFor({ state: 'attached', timeout: 3000 })
  assert.equal(await input.isVisible(), false)
  assert.ok(await scroll.evaluate(el => el.scrollTop) < bottomBeforeWheel)
  await scroll.evaluate(el => {
    document.documentElement.dataset.dshMotion = 'reduced'
    el.scrollTop = 0
  })
  await page.touchscreen.tap(50, 220)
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
  assert.equal(await wake.getAttribute('data-hint'), '')
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  await page.touchscreen.tap(130, 320)
  assert.equal(await input.isVisible(), true)
  await touchSwipe(page, 180, 520, 180, 360)
  assert.equal(await input.isVisible(), false)
  assert.equal(await wake.getAttribute('data-hint'), null)
  await page.evaluate(() => window.controller.dispose())
  assert.equal(await wake.count(), 0)
  assert.equal(await input.isVisible(), true)
})
