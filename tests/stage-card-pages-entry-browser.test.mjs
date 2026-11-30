// 卡片页面 in the real stage (fixture and helpers: tests/helpers/stage-card-pages-page.mjs): the entry page's actions, 履历, closeControl, and the full / window page chrome.
import test, {concurrency} from './helpers/parallel-test.mjs'
import assert from 'node:assert/strict'
import {ACTION_TITLE, ACTION_OPENING, SESSION, sheet, TITLE, MAP, STATUS, declared, entryFrames, openStage, openPage, frameOf, shot, waitPage, menu, openMenu, enabled, typedGlyphs, waitEnabled, TITLE_MENU} from './helpers/stage-card-pages-page.mjs'

concurrency(6)

test('title actions: the line waits behind the page, 回想 and 履历 stand over it, 新游戏 asks first, no button stays disabled', {timeout: 90000}, async t => {
  const {page} = await openStage(t, {pages: [ACTION_TITLE, MAP], viewport: {width: 1920, height: 1080}})
  await page.evaluate(() => { window.newGames = []; window.addEventListener('dsh-tavern-new-game', event => window.newGames.push(event.detail.sessionId)) })
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('#title-name').waitFor()
  assert.deepEqual(await enabled(page, 'title'), TITLE_MENU, 'a saved chat can continue')
  // entering mid-chat: the current line (its typing, voice and AUTO) holds while the title page is up
  await page.waitForTimeout(1500)
  assert.equal(await typedGlyphs(page), 0, 'no glyph of the line typed behind the title page')
  await shot(page, 'title-actions-1920.png')

  // 回想 opens over the page; Esc closes it and the page is still there, its buttons enabled again
  await frameOf(page, 'title').locator('#gallery').click()
  await page.locator('.fork-cg-gallery').waitFor()
  assert.equal(await openPage(page), 'title')
  await page.keyboard.press('Escape')
  await page.locator('.fork-cg-gallery').waitFor({state: 'detached'})
  assert.equal(await openPage(page), 'title')
  await waitEnabled(page, 'title', TITLE_MENU)

  // 履历 opens over the page (on top of it, not under it); Esc closes it and the page is still there
  await frameOf(page, 'title').locator('#backlog').click()
  await page.locator('.fork-gal-backlog').waitFor()
  assert.equal(await openPage(page), 'title')
  await page.waitForFunction(() => Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.fork-gal-backlog')))  // 履历 stands over the page
  await page.keyboard.press('Escape')
  await page.locator('.fork-gal-backlog').waitFor({state: 'detached'})
  assert.equal(await openPage(page), 'title')
  await waitEnabled(page, 'title', TITLE_MENU)

  // 新游戏 on a saved chat asks with the core confirm; 取消 keeps the page and enables its buttons again
  await frameOf(page, 'title').locator('#new').click()
  const prompt = page.locator('dialog.dsh-tavern-prompt')
  await prompt.waitFor()
  assert.match(await prompt.textContent(), /开始新游戏？/)
  await prompt.getByRole('button', {name: '取消'}).click()
  await waitEnabled(page, 'title', TITLE_MENU)
  assert.equal(await frameOf(page, 'title').locator('body').evaluate(() => window.lastResult), '{"started":false}')
  assert.deepEqual(await page.evaluate(() => window.newGames), [])
  await frameOf(page, 'title').locator('#new').click()
  await prompt.getByRole('button', {name: '开始新游戏'}).click()
  await page.waitForFunction(() => window.newGames.length === 1)
  assert.deepEqual(await page.evaluate(() => window.newGames), [SESSION])

  // 继续 closes the page and the line starts from where the reader is
  await frameOf(page, 'title').locator('#continue').click()
  await waitPage(page, null)
  await page.waitForFunction(() => document.querySelectorAll('.fork-gal-stage .fork-gal-type-shown, .fork-gal-stage .fork-gal-glyph').length > 0)
})

// A jump from the 履历 opened over the title page enters the stage at that line: the page closes with the 履历.
test('title 履历: a jump from it closes the title page and the stage reads there', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [ACTION_TITLE, MAP], viewport: {width: 1920, height: 1080}})
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('#backlog').click()
  const row = page.locator('.fork-gal-backlog-row.is-jump').last()
  await row.waitFor()
  await page.waitForTimeout(400)
  await row.focus()
  await page.keyboard.press('Enter')
  await page.locator('.fork-gal-backlog').waitFor({state: 'detached'})
  await waitPage(page, null)
})

// closeControl 'page': a full page that closes itself; Esc / its shortcut go back inside it first (onCloseRequest).
const OWNED = {id: 'atlas', label: '地图册', shortcut: 'm', menu: true, size: 'full', closeControl: 'page',
  html: sheet('<div><h1>地图册</h1><p id="detail" hidden>港口详情</p><button id="open-detail" type="button">港口</button><button id="gallery" type="button">回想</button><button id="own-close" type="button">关闭</button></div>', '#16302b')
    + '<script>var page=DshCardPage,detail=document.getElementById("detail");window.requests=0;'
    + 'document.getElementById("open-detail").onclick=function(){detail.hidden=false;};document.getElementById("gallery").onclick=function(){page.openGallery();};'
    + 'document.getElementById("own-close").onclick=function(){page.close();};'
    + 'page.onCloseRequest(function(){window.requests++;if(!detail.hidden)detail.hidden=true;else page.close();});</script>'}

test('closeControl page: no stage ×; Esc and the shortcut ask the page, which goes back to its map before it closes', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [OWNED, STATUS], viewport: {width: 1280, height: 720}})
  const atlas = () => frameOf(page, 'atlas')
  const detailShown = () => atlas().locator('#detail').evaluate(node => !node.hidden)
  await page.keyboard.press('m')
  await waitPage(page, 'atlas')
  await atlas().locator('#own-close').waitFor()
  await page.waitForSelector('.fork-gal-status[data-close-control="page"]')
  assert.equal(await page.locator('.fork-gal-status[data-page="atlas"] .fork-gal-status-close').count(), 0, 'the page draws its own ×')
  // Esc inside the page's frame: the detail closes, the page stays
  await atlas().locator('#open-detail').click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert.equal(await detailShown(), false)
  assert.equal(await openPage(page), 'atlas')
  // Esc with the focus on the sheet (outside the frame) asks the page the same way
  await atlas().locator('#open-detail').click()
  await page.locator('.fork-gal-status-sheet').focus()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert.equal(await detailShown(), false)
  assert.equal(await openPage(page), 'atlas')
  // 回想 over the page: Esc closes 回想 first, the page is not asked
  const asked = await atlas().locator('body').evaluate(() => window.requests)
  await atlas().locator('#gallery').click()
  await page.locator('.fork-cg-gallery').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.fork-cg-gallery').waitFor({state: 'detached'})
  assert.equal(await openPage(page), 'atlas')
  assert.equal(await atlas().locator('body').evaluate(() => window.requests), asked)
  // on the map the shortcut closes the page (the page calls close())
  await atlas().locator('h1').click()
  await page.keyboard.press('m')
  await waitPage(page, null)
  // the page's own × closes it; an undeclared page keeps the stage ×
  await page.waitForTimeout(400)
  await page.keyboard.press('m')
  await waitPage(page, 'atlas')
  await atlas().locator('#own-close').click()
  await waitPage(page, null)
  await page.waitForTimeout(400)
  await page.keyboard.press('s')
  await waitPage(page, 'status')
  assert.equal(await page.locator('.fork-gal-status[data-page="status"] .fork-gal-status-close').count(), 1)
})

test('a fresh chat: the opening page holds the first line too and 继续 is off', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [ACTION_OPENING, MAP], fresh: true, viewport: {width: 375, height: 812}})
  await waitPage(page, 'opening')
  await frameOf(page, 'opening').locator('#title-name').waitFor()
  assert.deepEqual(await enabled(page, 'opening'), ['new', 'gallery', 'settings', 'exit'])
  await page.waitForTimeout(1500)
  assert.equal(await typedGlyphs(page), 0, 'no glyph of the first line typed behind the opening page')
  await shot(page, 'title-actions-375.png')
  // an unsaved chat is the new game - 新游戏 never asks and never makes a
  // second chat: the core is asked whether there is a 游戏准备 to replace it (fresh); with none this chat starts here
  await page.evaluate(() => { window.newGames = []; window.addEventListener('dsh-tavern-new-game', event => window.newGames.push([event.detail.sessionId, event.detail.fresh])) })
  await frameOf(page, 'opening').locator('#new').click()
  await waitPage(page, null)
  await page.waitForFunction(() => document.querySelectorAll('.fork-gal-stage .fork-gal-type-shown, .fork-gal-stage .fork-gal-glyph').length > 0)
  assert.equal(await page.locator('dialog.dsh-tavern-prompt').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.newGames), [[SESSION, true]])
})
test('every stage entry, frame by frame: a title page covers the stage from its first frame; a card without one never mounts a page', {timeout: 90000}, async t => {
  const titled = await openStage(t, {pages: [ACTION_TITLE, MAP], sample: true})
  const frames = await entryFrames(titled.page)
  // Each sample is a requestAnimationFrame, i.e. a frame the player is shown: a loaded machine paints fewer frames,
  // and every one it paints is still checked below. Guard only that the samples cover the whole 600 ms window.
  assert.ok(frames.length >= 2 && frames[0].t === 0 && frames.at(-1).t >= 600, 'sampled the first 600 ms: ' + JSON.stringify(frames.map(frame => frame.t)))
  assert.deepEqual(frames.filter(frame => frame.note), [], 'no 正在读取 frame')
  assert.deepEqual(frames.filter(frame => frame.scene > 0 && frame.page !== 'title'), [], 'the scene never shows without the title over it')
  assert.deepEqual(frames.filter(frame => frame.page !== null && frame.opacity !== 1), [], 'the title page does not fade in over the stage')
  assert.equal(frames.at(-1).page, 'title', 'the title is up within 600 ms')
  const plain = await openStage(t, {pages: [MAP, STATUS], sample: true})
  const plainFrames = await entryFrames(plain.page)
  assert.deepEqual(plainFrames.filter(frame => frame.page !== null || frame.note), [], 'no page is ever mounted')
  await plain.page.waitForFunction(() => document.querySelector('.fork-gal-stage')?.dataset.entry === 'ready')
})

test('a full entry page whose read is slow keeps its size and draws no chrome until its document is on screen', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [TITLE, MAP], viewport: {width: 1920, height: 1080}, sampleShell: true, readDelay: 400})
  await page.waitForFunction(() => window.shellFramesDone === true)
  const frames = await page.evaluate(() => window.shellFrames)
  const before = frames.filter(frame => !frame.shown), after = frames.filter(frame => frame.shown)
  assert.ok(before.length >= 10, 'sampled the page while its read was out: ' + before.length + ' frames')
  assert.deepEqual(before.filter(frame => frame.size !== 'full'), [], 'the declared full size, never the window sheet')
  assert.deepEqual(before.filter(frame => frame.title !== null), [], 'no title bar (never 「页面」)')
  assert.deepEqual(before.filter(frame => frame.close || frame.note), [], 'no × and no note before the page')
  assert.deepEqual(after.filter(frame => frame.size !== 'full'), [], 'still full once the page is up')
  assert.ok(after.slice(-3).every(frame => frame.close), 'the × comes with the page')
  await shot(page, 'title-slow-read-1920.png')
})

test('the × of a full entry page is the stage top bar × and leaves instead of entering', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [ACTION_TITLE, MAP], viewport: {width: 1920, height: 1080}})
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('#title-name').waitFor()
  const close = page.locator('.fork-gal-status[data-page="title"] .fork-gal-status-close')
  assert.equal(await close.getAttribute('aria-label'), '返回主页面')
  const look = selector => page.locator(selector).evaluate(node => { const s = getComputedStyle(node); return {background: s.backgroundColor, radius: s.borderRadius, width: s.width, height: s.height, color: s.color, filter: s.filter, border: s.borderStyle} })
  assert.deepEqual(await look('.fork-gal-status[data-page="title"] .fork-gal-status-close'), await look('.fork-gal-topbar .fork-gal-quit'), 'the same overlay button as 返回主页面')
  assert.equal((await look('.fork-gal-status[data-page="title"] .fork-gal-status-close')).background, 'rgba(0, 0, 0, 0)', 'no solid plate')
  await page.mouse.move(1000, 500)
  await shot(page, 'title-close-1920.png')
  // the export host's onExit is a no-op: the page stays and the stage is not entered
  await close.click()
  await page.waitForTimeout(800)
  assert.equal(await openPage(page), 'title')
  assert.equal(await typedGlyphs(page), 0, 'the × did not enter the stage')
})

test('phone width: the × of a full entry page is the 44 px top bar ×', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [ACTION_TITLE, MAP], viewport: {width: 375, height: 812}})
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('#title-name').waitFor()
  const box = await page.locator('.fork-gal-status[data-page="title"] .fork-gal-status-close').boundingBox()
  assert.deepEqual([box.width, box.height], [44, 44])
  assert.ok(box.x + box.width <= 375 && box.y >= 0, 'inside the stage: ' + JSON.stringify(box))
  await page.waitForTimeout(300)
  await shot(page, 'title-close-375.png')
})

test('a window page opened while a line types does not hold it', {timeout: 60000}, async t => {
  const line = '夜色里，旅馆的灯还亮着。'.repeat(12)
  const {page} = await openStage(t, {pages: [MAP, STATUS], line})
  await page.waitForFunction(() => document.querySelectorAll('.fork-gal-stage .fork-gal-type-shown, .fork-gal-stage .fork-gal-glyph').length > 0)
  await page.keyboard.press('m')
  await waitPage(page, 'map')
  const before = await typedGlyphs(page)
  await page.waitForTimeout(700)
  const after = await typedGlyphs(page)
  assert.equal(await openPage(page), 'map')
  assert.ok(before < line.length && after > before, `the line goes on typing behind the map: ${before} → ${after}`)
})

// A mobile shell (e.g. the dsh-pocket plugin) may cap every modal dialog at `calc(100vw - 32px)` below 1024 px. The stage's
// full-viewport surfaces (a full card page, 履历, CONFIG) keep the whole width; an ordinary centred dialog keeps the cap.
const SHELL_CAP_SELECTOR = '[aria-modal="true"]:not(:has(> :first-child > :last-child > button))'
const SHELL_DIALOG_CAP = `@media (max-width: 1023px) { ${SHELL_CAP_SELECTOR} { max-width: calc(100vw - 32px) !important; } }`
for (const width of [390, 900]) {
  test(`a shell's modal-dialog width cap leaves the stage's full-viewport surfaces at the viewport width (${width} px)`, {timeout: 60000}, async t => {
    const {page} = await openStage(t, {viewport: {width, height: 844}})
    await page.addStyleTag({content: SHELL_DIALOG_CAP})
    const surface = async (selector, name) => {
      const box = await page.locator(selector).first().evaluate((el, cap) => ({width: el.getBoundingClientRect().width, capped: el.matches(cap)}), SHELL_CAP_SELECTOR)
      assert.ok(box.capped, name + ' is a dialog the shell caps')
      assert.equal(box.width, width, name + ' spans the viewport')
    }
    await waitPage(page, 'title')
    await frameOf(page, 'title').locator('#title-name').waitFor()
    await page.waitForTimeout(500)
    await shot(page, `title-shell-cap-${width}.png`)
    await surface('.fork-gal-status[data-page="title"] > .fork-gal-status-sheet', 'the title page')
    assert.equal(await page.locator('.fork-gal-status[data-page="title"] iframe.fork-gal-status-frame').evaluate(el => el.getBoundingClientRect().width), width, 'the title page frame')
    await frameOf(page, 'title').locator('body').evaluate(() => { setTimeout(() => DshCardPage.continueGame()) })
    await waitPage(page, null)
    for (const [row, selector] of [['履历', '.fork-gal-backlog'], ['设置', '.fork-gal-config']]) {
      await page.waitForTimeout(500)
      await openMenu(page)
      await menu(page).getByRole('menuitem', {name: row, exact: true}).click()
      await page.locator(selector).waitFor()
      await surface(selector, row)
      await page.keyboard.press('Escape')
      await page.locator(selector).waitFor({state: 'detached'})
    }
    // an ordinary centred dialog on the stage keeps the shell's cap
    const capped = await page.evaluate(() => {
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.className = 'fork-gal-confirm'
      dialog.style.cssText = 'position:absolute;left:0;top:0;box-sizing:border-box;width:100vw;height:80px;padding:0;border:0'
      document.querySelector('.fork-gal-stage').append(dialog)
      const box = dialog.getBoundingClientRect().width; dialog.remove(); return box
    })
    assert.equal(capped, width - 32, 'an ordinary dialog keeps the cap')
  })
}
