// Scrolling the 履历 up never pulls the rows back, and at the end a new page still keeps the end in view.
// The virtual list (backlog-view.cjs) measures a row as the distance to the next row's top;
// the first drawn row's own top margin used to stand outside that measure, so each time the first drawn row changed kind
// (a round separator, the player's words, a narration page) the rows jumped by the margins' difference against the wheel.
// What the reader sees is the rows' place on screen; scrollTop itself also moves when a row above the view is measured.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'
import { stageClientPage } from './helpers/stage-client-page.mjs'

// classic: the stage's own list; art: a drawn skin's 履历 (art.backlog) with its own row, narration and after-separator gaps.
const LOOKS = {
  classic: '',
  art: 'data-fk-skin-art-backlog style="--mu:1px;--art-bl-gap:14;--art-bl-top:10"',
  thumb: `data-fk-skin-art-backlog="close" data-fk-skin-art-backlog-parts="bar" style="--art-screen:700;--art-screen-w:1280;
    --art-bl-list-x:100;--art-bl-list-y:90;--art-bl-list-w:800;--art-bl-list-h:540;--art-bl-text-l:20;--art-bl-text-r:780;
    --art-backlog-font:17;--art-bl-pitch:24;--art-bl-gap:14;--art-bl-top:10;
    --art-bl-bar-x:906;--art-bl-bar-y:90;--art-bl-bar-w:5;--art-bl-bar-h:540;
    --art-backlog-close-x:904;--art-backlog-close-y:65;--art-backlog-close-w:36;--art-backlog-close-h:36;
    --art-bl-bar:linear-gradient(#483817,#483817);--art-bl-thumb:linear-gradient(#ddbb65,#ddbb65)"`,
}
// (the drawn 履历 places its list from the skin's art; here the list keeps the classic sheet's height)
const LOOK_CSS = {
  classic: '',
  art: '#root .fork-gal-backlog-list { flex: none; height: 600px; }',
  thumb: '#root { height: 100vh; } @media (min-width: 641px) { #root { transform: scale(.8); transform-origin: top left; } }',
}
const WHEEL = 60, STEPS = 45

async function openPage(browser, look, options = {}) {
  const page = await browser.newPage(options.phone ? { viewport: { width: 375, height: 812 }, hasTouch: true }
    : { viewport: { width: look === 'thumb' ? 1280 : 1100, height: 700 } })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.setContent('<!doctype html><div id="root" class="fork-gal-stage" data-theme="classic" ' + LOOKS[look] + '></div>')
  await page.addStyleTag({ content: await stageThemeCss() + '\n#root { height: 700px; } .fork-gal-backlog-text { font-size: 17px; line-height: 23.37px; }\n' + LOOK_CSS[look] })
  await page.addScriptTag({ content: await browserReactScript() + `
    const React=modules.react, ReactDOM=modules['react-dom/client'];
    ${stageClientPage()}
    const stage=stageClient.start({options:stageHost.options(),sessionInputs:()=>stageHost.sessionInputs({native:stageHost.nativeSession().native})});
    if(!stage.views)throw new Error('stage client did not mount: '+stage.errors.map(args=>String(args[1]?.stack||args[1])).join('\\n'));
    window.GalBacklog=stage.views.backlogView.Backlog;
    ` })
  await page.evaluate(look => {
    const root = ReactDOM.createRoot(document.getElementById('root'))
    // 30 earlier rounds of mixed rows (lines and narration pages of every length), each after the player's words.
    const unit = i => i % 3 ? { kind: 'narration', text: 'R' + i + ' ' + 'Narration that wraps. '.repeat(i * 7 % 13 + 1), para: i + 1 }
      : { kind: 'line', alias: 'sayo', name: '小夜', text: 'R' + i + ' ' + 'A spoken line. '.repeat(i * 5 % 9 + 1), para: i + 1 }
    const units = Array.from({ length: 300 }, (_, i) => unit(i))
    const index = new Map(Array.from({ length: 30 }, (_, i) => [i + 1, { units: units.slice(i * 10, i * 10 + 10) }]))
    const inputs = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, 'R-in' + i + ' ' + 'What I said. '.repeat(i % 4 + 1)]))
    const current = Array.from({ length: 13 }, (_, i) => ({ kind: 'narration', text: 'R-now' + i + ' ' + 'This round. '.repeat(i % 5 + 1), para: i + 1 }))
    // (rounds from `from` on: the earlier ones not read yet)
    window.actions = []
    window.show = (page, from = 1, leaving = false) => modules['react-dom'].flushSync(() => root.render(React.createElement(GalBacklog, {
      sessionId: 'offline', turn: 31, pages: current, page, textIndex: from > 1 ? new Map([...index].filter(([turn]) => turn >= from)) : index, inputs, config: {}, leaving,
      colorOf: () => '', avatarOf: () => null, nameOf: alias => alias, onClose() { window.actions.push('close') }, onJump() { window.actions.push('jump') }
    })))
    window.show(9, look.from)
  }, { from: options.from })
  await page.waitForTimeout(300)
  return { page, errors }
}

// Per frame: how far the row in the middle of the list moved on screen since the last frame (+ = down, the rows following
// an upward wheel).
async function watchRows(page) {
  await page.evaluate(() => {
    const box = document.querySelector('.fork-gal-backlog-list')
    const rows = () => [...box.querySelectorAll('.fork-gal-backlog-col > [data-bl-role], .fork-gal-backlog-col > .fork-gal-backlog-turn')]
    const idOf = node => node.textContent.match(/R[-\w]*\d+|第 \d+ 轮/)?.[0]
    window.moves = []
    // a script setting scrollTop stops a wheel's or touchpad's glide: count them
    const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    window.writes = 0
    Object.defineProperty(box, 'scrollTop', { configurable: true, get() { return own.get.call(this) }, set(value) { window.writes++; own.set.call(this, value) } })
    let last = null
    const tick = () => {
      if (last) {
        const node = rows().find(row => idOf(row) === last.id)
        if (node) { const d = node.getBoundingClientRect().top - last.y; if (Math.abs(d) > 0.5) window.moves.push(d) }
      }
      const r = box.getBoundingClientRect(), mid = r.top + r.height / 2
      const node = rows().find(row => row.getBoundingClientRect().bottom > mid)
      last = node ? { id: idOf(node), y: node.getBoundingClientRect().top } : null
      window.frame = requestAnimationFrame(tick)
    }
    tick()
  })
}

for (const look of ['classic', 'art']) {
  test(look + ': wheeling the 履历 up moves the rows down by the wheel, never back', { timeout: 120000 }, async t => {
    const browser = await chromium.launch({ headless: true })
    t.after(() => browser.close())
    const { page, errors } = await openPage(browser, look)
    const box = page.locator('.fork-gal-backlog-list')
    const start = await box.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)
    assert.ok(start <= 2, 'opens at the end: ' + start)
    await watchRows(page)
    const area = await box.boundingBox()
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
    for (let i = 0; i < STEPS; i++) { await page.mouse.wheel(0, -WHEEL); await page.waitForTimeout(40) }
    await page.waitForTimeout(200)
    const { moves, writes } = await page.evaluate(() => { cancelAnimationFrame(window.frame); return { moves: window.moves, writes: window.writes } })
    assert.equal(writes, 0, 'the list set its own scrollTop while the reader scrolled up')
    const back = moves.filter(d => d < -0.5), off = moves.filter(d => Math.abs(d - WHEEL) > 1)
    assert.deepEqual(back, [], 'rows pulled back against the wheel: ' + JSON.stringify(moves))
    assert.deepEqual(off, [], 'each wheel step moves the rows by the wheel: ' + JSON.stringify(moves))
    assert.ok(moves.length >= STEPS - 2, 'the wheel scrolled: ' + moves.length)
    // far enough up that the drawn window crossed many rounds, row kinds and measurements
    assert.ok(await page.locator('.fork-gal-backlog-turn').count() >= 2)
    assert.deepEqual(errors, [])
  })
}

test('the drawn skin thumb grips the virtual list in screen coordinates', { timeout: 60000 }, async t => {
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] })
  t.after(() => browser.close())
  const { page, errors } = await openPage(browser, 'thumb')
  const bar = page.locator('.fork-gal-backlog-bar'), thumb = bar.locator('b'), box = page.locator('.fork-gal-backlog-list')
  const track = await bar.boundingBox(), start = await thumb.boundingBox()
  const frame = async name => {
    if (process.env.DSH_BACKLOG_THUMB_EVIDENCE) await page.screenshot({ path: `${process.env.DSH_BACKLOG_THUMB_EVIDENCE}/${name}.png` })
  }
  const read = () => box.evaluate(node => ({ top: node.scrollTop, room: node.scrollHeight - node.clientHeight,
    row: [...node.querySelectorAll('.fork-gal-backlog-row')].find(row => row.getBoundingClientRect().bottom > node.getBoundingClientRect().top + 50)?.textContent }))
  const nearGrip = (y, grip) => page.waitForFunction(({ y, grip }) => {
    const rect = document.querySelector('.fork-gal-backlog-bar > b').getBoundingClientRect()
    return Math.abs(rect.top + grip * rect.height - y) <= 1.5
  }, { y, grip })
  const bottom = await read()
  assert.ok(bottom.room - bottom.top <= 2)
  await frame('desktop-start')
  const x = start.x + start.width + 5, y = Math.round(start.y + start.height * .35)
  const grip = (y - start.y) / start.height
  const hit = await thumb.evaluate((node, { x, y }) => ({ same: document.elementFromPoint(x, y) === node,
    under: document.elementsFromPoint(x, y).map(e => e.className || e.tagName), rect: node.getBoundingClientRect().toJSON(),
    pointer: getComputedStyle(node).pointerEvents, pseudo: getComputedStyle(node, '::after').content, attr: node.parentNode.getAttribute('style') }), { x, y })
  assert.equal(hit.same, true, JSON.stringify({ x, y, track, hit, bottom }))
  await page.mouse.move(x, y)
  await page.mouse.down()
  assert.equal(await bar.evaluate(node => node.hasPointerCapture(1)), true, 'the bar captures a press in the transparent margin')
  assert.deepEqual(await read(), bottom, 'grabbing outside the drawn edge must not jump')
  let last = bottom.top
  for (const f of [.64, .52, .36]) {
    const at = Math.round(track.y + f * track.height)
    await page.mouse.move(500, at, { steps: 6 })
    await nearGrip(at, grip)
    const pos = await read()
    assert.ok(pos.top < last, 'the list and thumb both moved up')
    assert.notEqual(pos.row, bottom.row)
    last = pos.top
    await frame(`desktop-drag-${f}`)
  }
  assert.notEqual((await read()).room, bottom.room, 'newly drawn rows changed the estimated height')
  await page.evaluate(() => window.show(10))
  await nearGrip(Math.round(track.y + .36 * track.height), grip)
  await page.mouse.up() // over a row, not over the thumb
  assert.deepEqual(await page.evaluate(() => window.actions), [])
  const away = await read()
  await page.evaluate(() => window.show(11))
  assert.equal((await read()).row, away.row, 'new content below must not pull the reader back down')

  async function grab() {
    const rect = await thumb.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
  }
  await grab()
  const close = page.locator('.fork-gal-backlog-close'), closeRect = await close.boundingBox()
  const closeX = track.x + track.width / 2, closeY = track.y + 3
  assert.ok(closeY < closeRect.y + closeRect.height)
  await page.mouse.move(closeX, closeY)
  await page.waitForFunction(() => document.querySelector('.fork-gal-backlog-list').scrollTop === 0)
  await page.mouse.up()
  assert.deepEqual(await page.evaluate(() => window.actions), [], 'releasing over Close does not activate it')
  assert.equal(await close.evaluate((node, { closeX, closeY }) => node.contains(document.elementFromPoint(closeX, closeY)), { closeX, closeY }), true)
  await grab()
  await page.mouse.move(500, track.y + track.height + 20)
  await page.mouse.up()
  assert.ok(await box.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 2))
  await page.evaluate(() => window.show(12))
  assert.ok(await box.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 2))
  assert.match(await page.locator('.fork-gal-backlog-row.is-here').textContent(), /R-now12/)

  await grab()
  const held = await bar.evaluate(node => node.hasPointerCapture(1))
  assert.equal(held, true)
  await bar.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' })
  const cancelled = await read()
  await page.mouse.move(500, track.y + 10)
  await page.mouse.up()
  assert.deepEqual(await read(), cancelled)
  await grab()
  await page.evaluate(() => window.show(11, 1, true))
  assert.equal(await bar.evaluate(node => node.hasPointerCapture(1)), false, 'a closing sheet releases the pointer')
  await page.mouse.up()
  await page.evaluate(() => window.show(0, 32))
  assert.equal(await bar.getAttribute('data-scrollable'), null)
  assert.ok(Math.abs((await thumb.boundingBox()).height - track.height) <= 1)

  assert.deepEqual(errors, [])
})

test('the same skin uses native keyboard, wheel and touch scrolling on a phone', { timeout: 60000 }, async t => {
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] })
  t.after(() => browser.close())
  // Mount at phone width rather than racing Home against a resize and the initial pin after replacing a short list.
  const { page, errors } = await openPage(browser, 'thumb', { phone: true, from: 30 })
  const box = page.locator('.fork-gal-backlog-list')
  assert.equal(await page.locator('.fork-gal-backlog-bar').isVisible(), false)
  assert.ok(await box.evaluate(node => node.scrollTop > 400 && node.scrollHeight - node.clientHeight - node.scrollTop <= 2))
  await box.focus()
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelector('.fork-gal-backlog-list').scrollTop === 0)
  const area = await box.boundingBox()
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await page.mouse.wheel(0, 200)
  await page.waitForFunction(() => document.querySelector('.fork-gal-backlog-list').scrollTop > 0)
  assert.equal(await box.evaluate(node => node.scrollWidth), await box.evaluate(node => node.clientWidth))
  const beforeSwipe = await box.evaluate(node => node.scrollTop)
  const touch = await page.context().newCDPSession(page)
  const tx = Math.round(area.x + area.width / 2), ty = Math.round(area.y + area.height / 2)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] })
  for (let dy = 15; dy <= 120; dy += 15) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx, y: ty - dy }] })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForFunction(top => document.querySelector('.fork-gal-backlog-list').scrollTop > top + 20, beforeSwipe)
  if (process.env.DSH_BACKLOG_THUMB_EVIDENCE) await page.screenshot({ path: `${process.env.DSH_BACKLOG_THUMB_EVIDENCE}/phone-scroll.png` })
  assert.deepEqual(await page.evaluate(() => window.actions), [])
  assert.deepEqual(errors, [])
})

// bug:backlog-react-185-r3 (live, Triangle Agency, 11-28): at a fractional device pixel ratio (1707 x 960 at 1.5) a row's
// measured height can stand a pixel off its drawn one, so drawing or dropping it at the window's edge moves the scroll
// position by that pixel through the browser's anchoring - across the edge and back on each layout pass, until React
// stopped the stage (#185). Reading up through long history a few pixels at a time, the 履历 stays open.
test('reading up through long history at a fractional pixel ratio never loops the window', { timeout: 240000 }, async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1707, height: 960 }, deviceScaleFactor: 1.5 })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.setContent('<!doctype html><div id="root" class="fork-gal-stage" data-theme="classic"></div>')
  await page.addStyleTag({ content: await stageThemeCss() + '\n#root { height: 960px; }\n' })
  await page.addScriptTag({ content: await browserReactScript() + `
    const React=modules.react, ReactDOM=modules['react-dom/client'];
    ${stageClientPage()}
    const stage=stageClient.start({options:stageHost.options(),sessionInputs:()=>stageHost.sessionInputs({native:stageHost.nativeSession().native})});
    if(!stage.views)throw new Error('stage client did not mount: '+stage.errors.map(args=>String(args[1]?.stack||args[1])).join('\\n'));
    window.GalBacklog=stage.views.backlogView.Backlog;
    ` })
  await page.evaluate(() => {
    // 130 earlier rounds of a seeded mix: short and long lines, wrapped narration and long lists.
    let s = 1
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, count = n => 1 + Math.floor(rnd() * n)
    const list = n => Array.from({ length: n }, (_, k) => '- 条目' + k + '：' + '很长的一段文字，'.repeat(count(6))).join('\n')
    const unit = i => {
      const r = rnd()
      if (r < 0.1) return { kind: 'narration', text: 'R' + i + ' ' + list(4 + count(60)), para: i + 1 }
      if (r < 0.5) return { kind: 'narration', text: 'R' + i + ' ' + '叙述文字会换行。'.repeat(count(30)), para: i + 1 }
      return { kind: 'line', alias: 'sayo', name: '小夜', text: 'R' + i + ' ' + '一句台词。'.repeat(count(20)), para: i + 1 }
    }
    const index = new Map(Array.from({ length: 130 }, (_, t) => [t + 1, { units: Array.from({ length: 2 + count(12) }, (_, i) => unit(t * 100 + i)) }]))
    const inputs = Object.fromEntries(Array.from({ length: 131 }, (_, i) => [i + 1, 'R-in' + i + ' ' + '我说的话。'.repeat(i % 7 + 1)]))
    const current = Array.from({ length: 12 }, (_, i) => ({ kind: 'narration', text: 'R-now' + i + ' ' + 'This round. '.repeat(i % 5 + 1), para: i + 1 }))
    modules['react-dom'].flushSync(() => ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(GalBacklog, {
      sessionId: 'offline', turn: 131, pages: current, page: 9, textIndex: index, inputs, config: {},
      colorOf: () => '', avatarOf: () => null, nameOf: alias => alias, onClose() {}, onJump() {}
    })))
  })
  await page.waitForTimeout(300)
  // 7 px a frame from 300 px above the end, each step read, measured and anchored before the next
  const steps = await page.evaluate(() => new Promise(done => {
    let step = 0
    const tick = () => {
      const box = document.querySelector('.fork-gal-backlog-list')
      if (!box || step >= 1600) return done(step)
      box.scrollTop = box.scrollHeight - box.clientHeight - 300 - 7 * step++
      requestAnimationFrame(() => requestAnimationFrame(tick))
    }
    tick()
  }))
  assert.deepEqual(errors, [])
  assert.equal(steps, 1600, 'the 履历 closed after ' + steps + ' steps')
})

test('at the end a new page keeps the end in view; scrolled up it keeps the rows where they are', { timeout: 120000 }, async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { page, errors } = await openPage(browser, 'classic')
  const box = page.locator('.fork-gal-backlog-list')
  const gap = () => box.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)
  for (const next of [10]) {
    await page.evaluate(next => window.show(next), next)
    // Wait for the list to land on its end rather than a fixed pause (a loaded gate saw it 72 px short after 150 ms).
    await box.evaluate(node => new Promise(resolve => { const end = performance.now() + 5000; const tick = () => node.scrollHeight - node.clientHeight - node.scrollTop <= 2 || performance.now() > end ? resolve() : requestAnimationFrame(tick); tick() }))
    assert.ok(await gap() <= 2, 'page ' + next + ' at the end: ' + await gap())
    assert.equal(await page.locator('.fork-gal-backlog-row.is-here').textContent().then(text => text.match(/R-now\d+/)[0]), 'R-now' + next)
  }
  // Scrolled up, a new page below does not move what the reader sees.
  await box.evaluate(node => { node.scrollTop -= 900 })
  await page.waitForTimeout(150)
  const mark = () => page.evaluate(() => {
    const box = document.querySelector('.fork-gal-backlog-list'), r = box.getBoundingClientRect()
    const node = [...box.querySelectorAll('.fork-gal-backlog-row')].find(row => row.getBoundingClientRect().top >= r.top + 40)
    return { id: node.textContent.match(/R[-\w]*\d+/)[0], y: node.getBoundingClientRect().top }
  })
  const before = await mark()
  await page.evaluate(() => window.show(11))
  await page.waitForTimeout(150)
  assert.deepEqual(await mark(), before)
  assert.deepEqual(errors, [])
})

// Paging: reading at the top of what is loaded, earlier rounds arrive above; the rows being read stay where they are.
for (const top of [0, 40]) {
  test('earlier rounds arriving above the reader at ' + top + ' px from the top keep the rows in place', { timeout: 120000 }, async t => {
    const browser = await chromium.launch({ headless: true })
    t.after(() => browser.close())
    const { page, errors } = await openPage(browser, 'classic', { from: 25 })
    const box = page.locator('.fork-gal-backlog-list')
    // up to the top in reading steps, so the rows on the way are drawn and measured
    for (let i = 0; i < 200 && await box.evaluate(node => node.scrollTop) > top; i++) {
      await box.evaluate((node, top) => { node.scrollTop = Math.max(top, node.scrollTop - 400) }, top)
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(150)
    const mark = () => page.evaluate(() => {
      const box = document.querySelector('.fork-gal-backlog-list'), r = box.getBoundingClientRect()
      const node = [...box.querySelectorAll('.fork-gal-backlog-row')].find(row => row.getBoundingClientRect().top >= r.top + 60)
      return { id: node.textContent.match(/R[-\w]*\d+/)[0], y: Math.round(node.getBoundingClientRect().top) }
    })
    const before = await mark()
    assert.equal(before.id.startsWith('R2'), true, 'reading round 25 at the top: ' + before.id)
    await page.evaluate(() => window.show(9))
    await page.waitForTimeout(300)
    assert.deepEqual(await mark(), before)
    assert.ok(await page.locator('.fork-gal-backlog-turn').count() > 0)
    assert.deepEqual(errors, [])
  })
}