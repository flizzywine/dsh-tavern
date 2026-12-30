import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const jump = await readFile(new URL('../tavern-plugin/src/client/jump-latest.js', import.meta.url), 'utf8')

async function setup(t, options) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage(options)
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.setContent('<main style="height:400px;overflow:auto"><article style="height:2800px"></article></main><footer></footer>')
  await page.addScriptTag({ content: jump + '\nconst box = document.querySelector("main"); window.outcomes = [];' })
  return page
}

test('回到最新途中滚轮、触摸、键盘和楼层定位都能接管，延迟的 scrollend 不会再次拉到底部', async t => {
  const page = await setup(t, { viewport: { width: 390, height: 844 }, hasTouch: true })
  const result = await page.evaluate(async () => {
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'beforematch']) {
      jumpLatestScroll(box, value => outcomes.push(value))
      if (type === 'keydown') document.body.dispatchEvent(new KeyboardEvent(type, { key: 'PageUp', bubbles: true }))
      else box.dispatchEvent(new Event(type))
      box.scrollTop = 150
      box.dispatchEvent(new Event('scrollend'))
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { outcomes, top: box.scrollTop }
  })
  assert.deepEqual(result, { outcomes: [false, false, false, false, false], top: 150 })
})

test('浏览器实际滚轮接管平滑滚动后，晚到的正文不会把读者拉回末尾', async t => {
  const page = await setup(t)
  await page.mouse.move(150, 100)
  await page.evaluate(() => { jumpLatestScroll(box, value => outcomes.push(value)) })
  await page.waitForFunction(() => box.scrollTop > 80)
  await page.mouse.wheel(0, -220)
  await page.waitForFunction(() => outcomes.length > 0)
  const result = await page.evaluate(async () => {
    box.firstChild.style.height = '3400px'
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    box.scrollTo({ top: 110, behavior: 'instant' })
    box.dispatchEvent(new Event('scrollend'))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { outcomes, top: box.scrollTop }
  })
  assert.deepEqual(result, { outcomes: [false], top: 110 })
})

test('晚到的正文用平滑滚动衔接，持续增长也只再追两次，减弱动效直接定位', async t => {
  const page = await setup(t)
  const result = await page.evaluate(() => {
    const calls = []
    // Deliver native scrollend manually so every extension races a new paragraph.
    box.scrollTo = ({ top, behavior }) => { calls.push(behavior); box.scrollTop = top }
    const settle = () => {
      box.firstChild.style.height = (box.scrollHeight + 600) + 'px'
      box.dispatchEvent(new Event('scrollend'))
    }
    jumpLatestScroll(box, value => outcomes.push(value))
    settle()
    const firstFollow = box.scrollTop
    settle()
    settle()
    const gap = box.scrollHeight - box.clientHeight - box.scrollTop
    box.dispatchEvent(new Event('scrollend'))
    window.dshReducedMotion = () => true
    jumpLatestScroll(box, value => outcomes.push(value))
    return { calls, outcomes, firstFollow, gap, away: jumpLatestAway(box) }
  })
  assert.deepEqual(result, { calls: ['smooth', 'smooth', 'smooth', 'instant'], outcomes: [false, true], firstFollow: 3000, gap: 600, away: false })
})

test('实际平滑滚动跟上后到的正文，键盘焦点仅在成功抵达时交给输入区，卸载时取消', async t => {
  const page = await setup(t)
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, root = modules['react-dom/client'].createRoot(document.querySelector('footer'))
    function Control() {
      const latest = useJumpLatest(box)
      return React.createElement(JumpLatest, { away:latest.away, onJump:latest.jump, focusAfter:() => outcomes.push('focus') })
    }
    root.render(React.createElement(Control))
  ` })
  const button = page.getByRole('button', { name: '回到最新' })
  await button.press('Enter')
  await page.waitForFunction(() => box.scrollTop > 30)
  await page.evaluate(() => { box.firstChild.style.height = '3400px' })
  await page.waitForFunction(() => box.scrollTop >= 2998 && outcomes.length)
  assert.deepEqual(await page.evaluate(() => outcomes), ['focus'])
  await page.evaluate(() => { box.scrollTop = 100 })
  await button.press('Enter')
  await page.waitForFunction(() => box.scrollTop > 150)
  await page.keyboard.press('PageUp')
  await button.waitFor()
  await button.press('Enter')
  await page.evaluate(() => { root.unmount(); box.scrollTop = 175; box.dispatchEvent(new Event('scrollend')) })
  assert.deepEqual(await page.evaluate(() => [outcomes, box.scrollTop]), [['focus'], 175])
})
