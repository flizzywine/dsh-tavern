import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const jump = readFileSync(new URL('../tavern-plugin/src/client/jump-latest.js', import.meta.url), 'utf8')
const rail = readFileSync(new URL('../tavern-plugin/src/client/modules/turn-rail.js', import.meta.url), 'utf8')

test('长局滚动复用楼层索引，回到最新允许中断并遵守减少动态效果偏好', async t => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
  t.after(() => browser.close())
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: width === 390 })
    await page.setContent('<style>body{margin:0}main{height:700px;overflow:auto}article{height:140px}nav{position:fixed}</style><main data-conversation-scroll></main>')
    await page.addScriptTag({ content: jump + '\n' + rail })
    await page.evaluate(() => {
      const box = document.querySelector('main')
      box.innerHTML = Array.from({ length: 600 }, (_, i) =>
        '<article data-story-row data-floor="' + (i+1) + '">正文</article>').join('')
      window.railTest = createStoryFloorRail(box)
      window.railTest.apply()
    })
    // Let the initial ResizeObserver delivery and its deferred layout finish.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.waitForTimeout(180)
    await page.evaluate(() => {
      const box = document.querySelector('main')
      window.scans = 0
      const select = box.querySelectorAll
      box.querySelectorAll = function (selector) {
        if (selector.includes('data-story-row')) window.scans++
        return select.call(this, selector)
      }
      box.scrollTop = 430 * 140
      box.lastChild.textContent += '流式追加'
    })
    await page.waitForSelector('nav [data-active][data-floor="431"]')
    await page.waitForTimeout(160)
    assert.equal(await page.evaluate(() => window.scans), 0)
    await page.evaluate(() => {
      const box = document.querySelector('main')
      box.lastChild.dataset.floor = '601'
    })
    await page.waitForSelector('nav [data-floor="601"]')
    await page.evaluate(touch => {
      const box = document.querySelector('main')
      window.results = []
      jumpLatestScroll(box, ok => results.push(ok))
      box.dispatchEvent(new Event(touch ? 'touchstart' : 'wheel'))
      box.scrollTop = 800
      box.dispatchEvent(new Event('scrollend'))
      window.railTest.dispose()
    }, width === 390)
    await page.waitForTimeout(950)
    assert.deepEqual(await page.evaluate(() => [results, document.querySelector('main').scrollTop]), [[false], 800])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.deepEqual(await page.evaluate(() => {
      const box = document.querySelector('main')
      jumpLatestScroll(box, ok => results.push(ok))
      return [results, jumpLatestAway(box)]
    }), [[false, true], false])
    await page.close()
  }
})

test('滑向最新时流式内容增长，接续滚动仍可立即打断', () => {
  const glide = new Function(jump + ';return jumpLatestScroll')()
  const moves = [], results = []
  const box = Object.assign(new EventTarget(), { scrollHeight: 2000, clientHeight: 500, scrollTop: 100,
    scrollTo(options) { moves.push(options) } })
  glide(box, ok => results.push(ok))
  box.scrollTop = 1500
  box.scrollHeight += 450
  box.dispatchEvent(new Event('scrollend'))
  assert.deepEqual(moves.map(x => x.behavior), ['smooth', 'smooth'])
  assert.equal(box.scrollTop, 1500)
  box.dispatchEvent(new Event('touchstart'))
  assert.deepEqual(results, [false])
  assert.equal(moves.at(-1).behavior, 'instant')
})
