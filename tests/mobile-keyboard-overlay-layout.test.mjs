import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url)
const read = name => readFile(new URL(name, root), 'utf8')

test('WebView 两种视口收放均保留草稿和阅读位置，收起时输入栏随视口回底', async () => {
  const [tavernCss, themeCss, primitives, layout, frame] = await Promise.all([
    read('tavern-plugin/lib/client-assets/tavern.css'),
    read('tavern-plugin/lib/client-assets/theme.css'),
    read('tavern-plugin/src/client/ui/primitives.js'),
    read('tavern-plugin/src/client/modules/mobile-layout.js'),
    read('tavern-plugin/src/client/ui/message-frame.js'),
  ])
  const helpers = frame.slice(0, frame.indexOf('// @include modules/mobile-layout.js'))
  const messages = Array.from({ length: 12 }, (_, index) => `<div class="msg" style="height:120px">message ${index}</div>`).join('')
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
    + 'html,body{margin:0;height:100%;overflow:hidden}'
    + '#frame{position:fixed;top:0;left:0;right:0;height:100%;display:flex;flex-direction:column;padding-bottom:var(--dsha-safe-area-inset-bottom)}'
    + '#frame>header{height:44px;flex:none}'
    + '#scroller{flex:1;min-height:0;overflow-y:auto;position:relative}'
    + '#flow{max-width:600px;margin:0 auto}'
    + '#seat{position:sticky;bottom:0;display:flex;flex-direction:column;background:#eee}'
    + '#card{height:60px;margin:4px 8px;background:#fff}'
    + '</style></head><body class="dsh-tavern-shell-active">'
    + '<div data-slot="root"><div id="frame" class="_frame" data-mobile-nav="frame"><header>head</header>'
    + '<div id="scroller" data-conversation-scroll><div id="flow" data-chat-flow>' + messages + '</div>'
    + '<div id="seat" data-composer-seat><div id="card" data-composer-card><textarea>草稿</textarea></div></div>'
    + '</div></div></div></body></html>'

  const browser = await chromium.launch()
  try {
    for (const mode of ['visualViewport', 'resize']) {
      const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
      await page.setContent(html)
      await page.addStyleTag({ content: tavernCss })
      await page.addStyleTag({ content: themeCss })
      await page.evaluate(({ helpers, primitives, layout, mode }) => {
        window.DshTavernNative = {}
        document.documentElement.dataset.dshNativeEdgeToEdge = '1'
        document.documentElement.style.setProperty('--dsha-safe-area-inset-bottom', mode === 'resize' ? '0px' : '24px')
        if (mode === 'visualViewport') {
          Object.defineProperty(window, 'visualViewport', {
            value: Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 }),
          })
        }
        const install = new Function(`${helpers}\n${primitives}\n${layout}\nreturn installVisualViewportPin;`)()
        window.__release = install(document)
        document.querySelector('textarea').focus({ preventScroll: true })
        document.querySelector('#scroller').scrollTop = 250
      }, { helpers, primitives, layout, mode })

      // 模拟输入法自己的收起键。没有 blur、触摸正文或额外 resize 来修正落点。
      for (const height of [800, 480, 800, 480, 610, 480, 800]) {
        // 旧内核始终由原生边距让出导航栏或键盘。新内核保留完整布局视口。
        const bottom = height === 800 ? 776 : height
        if (mode === 'resize') await page.setViewportSize({ width: 390, height: bottom })
        const actual = await page.evaluate(async ({ mode, height }) => {
          if (mode === 'visualViewport') {
            visualViewport.height = height
            visualViewport.dispatchEvent(new Event('resize'))
          }
          await new Promise(requestAnimationFrame)
          const seat = document.querySelector('#seat')
          const input = document.querySelector('textarea')
          return {
            frame: document.querySelector('#frame').getBoundingClientRect().height,
            bottom: seat.getBoundingClientRect().bottom,
            seatPadding: getComputedStyle(seat).paddingBottom,
            transform: getComputedStyle(seat).transform,
            padding: getComputedStyle(document.querySelector('#flow')).paddingBottom,
            reading: document.querySelector('#scroller').scrollTop,
            focused: document.activeElement === input,
            draft: input.value,
          }
        }, { mode, height })
        assert.deepEqual(actual, {
          frame: mode === 'resize' ? bottom : height, bottom, seatPadding: '0px',
          transform: 'none', padding: '0px',
          reading: 250, focused: true, draft: '草稿',
        }, mode + ' ' + height)
        // 外壳改变高度后，fixed 菜单仍以布局视口定位。它的底边应与输入栏的上沿重合。
        const gap = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const offset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-composer-offset'))
          return innerHeight - offset - document.querySelector('#seat').getBoundingClientRect().top
        })
        assert.ok(Math.abs(gap) <= 1, mode + ' 菜单偏差 ' + gap)
      }
      await page.evaluate(() => window.__release())
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
