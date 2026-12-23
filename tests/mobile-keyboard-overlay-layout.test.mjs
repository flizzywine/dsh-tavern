// 原生键盘覆盖层的真实布局验收：外壳高度在开合全程不变，输入栏贴键盘顶沿，
// 停在底部的消息始终落在输入栏上方，收起后回到原位。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url)
const read = name => readFile(new URL(name, root), 'utf8')

test('原生键盘覆盖层：外壳高度不变，输入栏贴键盘顶沿，底部消息跟着走且不被遮挡', async () => {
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
    + '#frame{position:fixed;top:0;left:0;right:0;height:100%;display:flex;flex-direction:column}'
    + '#frame>header{height:44px;flex:none}'
    + '#scroller{flex:1;min-height:0;overflow-y:auto;position:relative}'
    + '#flow{max-width:600px;margin:0 auto}'
    + '#seat{position:sticky;bottom:var(--dsh-keyboard-lift,0px);display:flex;flex-direction:column;padding-bottom:var(--dsh-safe-bottom);background:#eee}'
    + '#card{height:60px;margin:4px 8px;background:#fff}'
    + '</style></head><body class="dsh-tavern-shell-active">'
    + '<div data-slot="root"><div id="frame" class="_frame" data-mobile-nav="frame"><header>head</header>'
    + '<div id="scroller" data-conversation-scroll><div id="flow" data-chat-flow>' + messages + '</div>'
    + '<div id="seat" data-composer-seat><div id="card" data-composer-card>composer</div></div>'
    + '</div></div></div></body></html>'

  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } })
    const page = await ctx.newPage()
    await page.setContent(html)
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    await page.evaluate(({ helpers, primitives, layout }) => {
      document.documentElement.style.setProperty('--dsha-safe-area-inset-bottom', '24px')
      window.DshTavernNative = {
        setImeSyncEnabled() {},
        getImeState: () => JSON.stringify({ height: 0, target: 0, animating: false, restSafeBottom: 24 }),
      }
      const install = new Function(`${helpers}\n${primitives}\n${layout}\nreturn installVisualViewportPin;`)()
      window.__release = install(document)
    }, { helpers, primitives, layout })
    await page.waitForTimeout(60)
    await page.evaluate(() => {
      const scroller = document.querySelector('#scroller')
      scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight
    })
    await page.waitForTimeout(30)

    const measure = () => page.evaluate(() => {
      const frame = document.querySelector('#frame')
      const scroller = document.querySelector('#scroller')
      const seat = document.querySelector('#seat')
      const card = document.querySelector('#card')
      const flow = document.querySelector('#flow')
      const last = flow.lastElementChild
      const rect = el => { const box = el.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height } }
      const style = name => getComputedStyle(document.documentElement).getPropertyValue(name)
      return {
        frame: rect(frame), seat: rect(seat), card: rect(card), last: rect(last),
        scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight,
        shell: style('--dsh-shell-height'), vv: style('--dsh-vv-height'), lift: style('--dsh-keyboard-lift'),
        safe: style('--dsha-safe-area-inset-bottom'), flowPad: getComputedStyle(flow).paddingBottom,
      }
    })

    const initial = await measure()
    assert.equal(initial.frame.height, 800)
    assert.equal(initial.seat.bottom, 800, '收起时输入栏贴屏幕底部')
    assert.equal(initial.last.bottom, initial.seat.top, '停在底部的消息紧贴输入栏上沿')

    await page.evaluate(() => window.__dshNativeImeFrame(0, 320, true, 24, true))
    await page.evaluate(() => window.__dshNativeImeFrame(160, 320, true, 24, true))
    const midOpen = await measure()
    assert.equal(midOpen.frame.height, 800, '弹起动画中外壳高度不变')
    assert.equal(midOpen.card.bottom, 636, '输入卡随笔键盘 1:1 上移（800 - 160 - 4）')
    assert.equal(midOpen.last.bottom, midOpen.seat.top, '消息流同步跟到输入栏上方')

    await page.evaluate(() => window.__dshNativeImeFrame(320, 320, true, 24, true))
    await page.evaluate(() => window.__dshNativeImeFrame(320, 320, false, 24, true))
    await page.waitForTimeout(30)
    const open = await measure()
    assert.equal(open.frame.height, 800, '键盘停稳后外壳仍是满屏，不缩 320px')
    assert.equal(open.seat.bottom, 480, '输入栏底沿贴键盘顶沿')
    assert.equal(open.card.bottom, 476, '输入卡在键盘上方留出 4px')
    assert.equal(open.last.bottom, open.seat.top, '最后一条消息停在输入栏上方')
    assert.equal(open.scrollTop, open.scrollHeight - open.clientHeight, '容器滚到新的底部')
    assert.equal(open.flowPad, '320px', '消息流末尾垫出键盘留白')
    assert.equal(open.lift, '320px')
    assert.equal(open.vv, '480px')
    assert.equal(open.safe, '0px')

    await page.evaluate(() => window.__dshNativeImeFrame(320, 0, true, 24, true))
    await page.evaluate(() => window.__dshNativeImeFrame(160, 0, true, 24, true))
    const midClose = await measure()
    assert.equal(midClose.frame.height, 800, '收起动画中外壳高度不变')
    assert.equal(midClose.card.bottom, 636, '输入卡跟着键盘回落')
    assert.equal(midClose.last.bottom, midClose.seat.top, '消息流回落时不掉队')

    await page.evaluate(() => window.__dshNativeImeFrame(0, 0, false, 24, true))
    await page.waitForTimeout(30)
    const closed = await measure()
    assert.equal(closed.frame.height, 800)
    assert.equal(closed.seat.bottom, 800, '收起后输入栏回到屏幕底部')
    assert.equal(closed.last.bottom, closed.seat.top, '最后一条消息回到输入栏上方')
    assert.equal(closed.scrollTop, initial.scrollTop, '滚动位置回到原处')
    assert.equal(closed.flowPad, '0px')
    assert.equal(closed.lift, '0px')
    assert.equal(closed.safe, '24px')

    await page.evaluate(() => window.__release())
    await ctx.close()
  } finally {
    await browser.close()
  }
})
