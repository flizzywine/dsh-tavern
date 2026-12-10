import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

test('中心列覆盖规则命中 dsh-web-mobile 全部窄触屏布局（含横屏与输入法压缩视口）', t => {
  const block = /@media[^{}]*\{[^{}]*\[data-mobile-nav="frame"\][^{}]*_centerCol[^{}]*\{[^{}]*\}\s*\}/.exec(css)
  assert.ok(block, '应包含中心列的窄触屏覆盖规则')
  const dom = new JSDOM(`<style>${block[0]}</style><body class="dsh-tavern-shell-active">
    <div data-slot="root">
      <div class="PIRFFq_frame" data-mobile-nav="frame">
        <div class="PIRFFq_centerCol"></div>
      </div>
    </div>
  </body>`)
  t.after(() => dom.window.close())
  const { document } = dom.window
  const [media] = document.styleSheets[0].cssRules
  assert.equal(media.media.mediaText, '(max-width: 1023px) and (pointer: coarse)')
  const [rule] = media.cssRules
  const center = document.querySelector('.PIRFFq_centerCol')
  assert.ok(center.matches(rule.selectorText), '覆盖规则应命中移动插件接管的 frame')
  center.parentElement.dataset.mobileNav = 'other'
  assert.equal(center.matches(rule.selectorText), false, '覆盖规则应限定为 frame 标记')
  assert.equal(rule.style.getPropertyValue('grid-area'), '1 / 1', '中心列应回到第 1 轨')
  assert.equal(rule.style.getPropertyPriority('grid-area'), 'important', '需要 !important 压过宿主的动态内联样式')
})

test('折叠屏弹出输入法切到 landscape 时中心列保持铺满不白屏，桌面窄窗保持第 2 轨', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())

  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
      html, body { margin: 0; width: 100%; height: 100%; }
      [data-slot="root"] { width: 100%; height: 100%; }
      .PIRFFq_frame { display: grid; grid-template-columns: 260px minmax(0, 1fr) 0; width: 100%; height: 100%; }
      .PIRFFq_centerCol { grid-column: 2; grid-row: 1; }
      @media (max-width: 1023px) and (pointer: coarse) {
        html [data-mobile-nav="frame"] { grid-template-columns: minmax(0, 1fr) 0 0 !important; }
      }
    </style>
    <style>${css}</style>
  </head><body class="dsh-tavern-shell-active">
    <div data-slot="root">
      <div class="PIRFFq_frame" data-mobile-nav="frame">
        <div class="PIRFFq_sidebarCol"></div>
        <div class="PIRFFq_centerCol" id="center">正文内容</div>
      </div>
    </div>
  </body></html>`

  const touchPage = await browser.newPage({ viewport: { width: 720, height: 840 }, hasTouch: true, isMobile: true })
  await touchPage.setContent(html)
  const measure = page => page.evaluate(() => {
    const el = document.getElementById('center')
    const cs = getComputedStyle(el)
    return {
      width: Math.round(el.getBoundingClientRect().width),
      gridColumnStart: cs.gridColumnStart,
      landscape: matchMedia('(orientation: landscape)').matches,
      coarse: matchMedia('(pointer: coarse)').matches,
    }
  })

  const portrait = await measure(touchPage)
  assert.equal(portrait.coarse, true)
  assert.equal(portrait.landscape, false)
  assert.equal(portrait.width, 720, `折叠屏竖屏时正文列应占满视口：${JSON.stringify(portrait)}`)

  // 弹出软键盘后 WebView 高度压缩到小于宽度，触发 orientation: landscape
  await touchPage.setViewportSize({ width: 720, height: 420 })
  const imeLandscape = await measure(touchPage)
  assert.equal(imeLandscape.landscape, true, '键盘压缩高度后应进入 orientation: landscape')
  assert.equal(imeLandscape.gridColumnStart, '1', `进入 landscape 后中心列仍应留在第 1 轨：${JSON.stringify(imeLandscape)}`)
  assert.equal(imeLandscape.width, 720, `折叠屏弹出输入法后中心列不应塌缩为 0px 白屏：${JSON.stringify(imeLandscape)}`)

  // 普通手机横屏同样保持第 1 轨铺满
  await touchPage.setViewportSize({ width: 844, height: 390 })
  const phoneLandscape = await measure(touchPage)
  assert.equal(phoneLandscape.landscape, true)
  assert.equal(phoneLandscape.width, 844, `手机横屏时中心列应铺满：${JSON.stringify(phoneLandscape)}`)
  await touchPage.close()

  // 桌面鼠标窄窗（≤1023px 但 pointer: fine）不触发移动单列，中心列留在宿主第 2 轨
  const desktopPage = await browser.newPage({ viewport: { width: 800, height: 600 }, hasTouch: false, isMobile: false })
  await desktopPage.setContent(html)
  const desktop = await measure(desktopPage)
  assert.equal(desktop.coarse, false)
  assert.equal(desktop.gridColumnStart, '2', `桌面鼠标窄窗中心列应保持在第 2 轨：${JSON.stringify(desktop)}`)
  assert.equal(desktop.width, 540, `桌面鼠标窄窗中心列应占剩余轨道：${JSON.stringify(desktop)}`)
  await desktopPage.close()
})
