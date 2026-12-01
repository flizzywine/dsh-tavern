// 人物卡脚本按钮（.ap-ui.dsh-tavern-script-buttons）停靠在输入座位里时，
// 不能继承 .ap-ui 的整页容器属性（min-height: 100%、flex-shrink: 0、内边距、背景），
// 否则会撑满 [data-composer-seat]，把对话框挤出视口下方。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const cssAsset = name => readFile(new URL('../tavern-plugin/lib/client-assets/' + name, import.meta.url), 'utf8')
const paperSkinCss = () => readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')

const hostCss = `
:root{--dsw-alias-border-l2:#dfd9d0;--dsw-alias-bg-base:#faf9f7;--dsw-alias-label-primary:#262421;--dsw-alias-label-secondary:#746e65;--dsw-specific-sidebar-fill:#fff;--dsw-specific-input-major:#fff;--dsw-alias-brand-primary:#c96442}
html,body{margin:0;height:100%}
body{font:15px/1.5 system-ui}
.root{display:flex;flex-direction:column;height:100dvh}
.chat{flex:1 1 auto;min-height:0;overflow-y:auto}
.wSkVaW_composerSeat{display:flex;flex-direction:column;padding:0 8px 8px}
.wSkVaW_composerStack{--dsh-composer-stack-gap:6px;gap:var(--dsh-composer-stack-gap);display:flex;flex-direction:column}
.uV2eYG_card{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,780px);margin:0 auto;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-specific-input-major);display:flex;flex-direction:column;gap:12px;padding-top:8px;position:relative}
.uV2eYG_input{box-sizing:border-box;min-height:36px;padding:4px 8px 0 14px;outline:none}
.uV2eYG_row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:2px 8px 6px}
.uV2eYG_add,.uV2eYG_primary{width:34px;height:34px;border-radius:999px;display:grid;place-items:center}
`

const page_html = (htmlClass, extra = '') => `<!doctype html><html class="${htmlClass}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body class="dsh-tavern-shell-active">
  <div class="root">
    <div class="chat"><div style="height:2000px">正文</div></div>
    <div class="wSkVaW_composerSeat" data-composer-seat>
      <div class="wSkVaW_composerStack">
        <div data-slot="conversation.input.dock" style="display:contents">
          <div class="ap-ui dsh-tavern-script-buttons"><div class="ap-popover-anchor"><button type="button" class="ap-button">脚本按钮</button></div></div>
          <div class="dsh-tavern-dock-actions"><button type="button" class="dsh-tavern-choice-trigger">重新生成候选项</button></div>
          ${extra}
        </div>
        <div class="uV2eYG_card" data-composer-card="true">
          <div class="uV2eYG_input" data-composer-input="true" contenteditable="true" tabindex="0"><p>练习流星爆</p></div>
          <div class="uV2eYG_row"><div class="uV2eYG_tools"><button class="uV2eYG_add" type="button">+</button></div><div class="uV2eYG_trailing"><button class="uV2eYG_primary" type="button">↑</button></div></div>
        </div>
      </div>
    </div>
  </div>
</body></html>`

async function open(browser, { viewport, htmlClass, extra, mobile = true }) {
  const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile })
  const page = await context.newPage()
  const [tavernCss, themeCss, paperCss] = await Promise.all([cssAsset('tavern.css'), cssAsset('theme.css'), paperSkinCss()])
  await page.setContent(page_html(htmlClass, extra))
  await page.addStyleTag({ content: hostCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  await page.addStyleTag({ content: paperCss })
  return { context, page }
}

const measure = page => page.evaluate(() => {
  const buttons = document.querySelector('.dsh-tavern-script-buttons')
  const seat = document.querySelector('[data-composer-seat]')
  const card = document.querySelector('[data-composer-card]')
  const style = getComputedStyle(buttons)
  const seatRect = seat.getBoundingClientRect()
  const cardRect = card.getBoundingClientRect()
  return {
    display: style.display,
    minHeight: style.minHeight,
    paddingTop: style.paddingTop,
    backgroundImage: style.backgroundImage,
    containerType: style.containerType,
    buttonsHeight: buttons.getBoundingClientRect().height,
    cardBottom: cardRect.bottom,
    seatBottom: seatRect.bottom,
    viewportHeight: window.innerHeight,
    seatOverflow: seat.scrollHeight - seat.clientHeight,
  }
})

test('手机上脚本按钮保持紧凑，对话框不被挤出视口', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, { viewport: { width: 390, height: 844 }, htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play' })
  t.after(() => context.close())
  const m = await measure(page)
  assert.notEqual(m.display, 'none')
  assert.equal(m.minHeight, '0px')
  assert.equal(m.paddingTop, '0px')
  assert.equal(m.backgroundImage, 'none')
  assert.equal(m.containerType, 'normal')
  assert.ok(m.buttonsHeight <= 48, `脚本按钮行高 ${m.buttonsHeight}px 应不超过 48px`)
  assert.ok(m.cardBottom <= m.viewportHeight + 1, `对话框底部 ${m.cardBottom} 应在视口 ${m.viewportHeight} 之内`)
  assert.ok(m.cardBottom <= m.seatBottom + 1, '对话框应完整落在输入座位内')
  assert.ok(m.seatOverflow <= 1, `输入座位不应产生纵向溢出（${m.seatOverflow}px）`)
})

test('桌面上脚本按钮同样保持紧凑', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, { viewport: { width: 1280, height: 800 }, htmlClass: '', mobile: false })
  t.after(() => context.close())
  const m = await measure(page)
  assert.equal(m.minHeight, '0px')
  assert.equal(m.paddingTop, '0px')
  assert.ok(m.buttonsHeight <= 48, `脚本按钮行高 ${m.buttonsHeight}px 应不超过 48px`)
  assert.ok(m.cardBottom <= m.viewportHeight + 1)
})

test('候选抽屉展开时手机隐藏脚本按钮', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, {
    viewport: { width: 390, height: 844 },
    htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play',
    extra: '<div class="dsh-tavern-question dsh-tavern-candidate-question"><div class="dsh-tavern-question-head"><span>接下来的行动</span></div></div>',
  })
  t.after(() => context.close())
  const m = await measure(page)
  assert.equal(m.display, 'none')
})

test('软键盘弹出的极短视口里聚焦输入框时隐藏脚本按钮', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, { viewport: { width: 390, height: 844 }, htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play dsh-tavern-short-viewport' })
  t.after(() => context.close())
  assert.notEqual((await measure(page)).display, 'none')
  // 宿主输入框是 contenteditable，不能用 textarea 选择器以外的方式伪造焦点：直接聚焦它。
  await page.locator('[data-composer-input]').focus()
  assert.equal((await measure(page)).display, 'none')
})
