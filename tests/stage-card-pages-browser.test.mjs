// 卡片页面 in the real stage (fixture and helpers: tests/helpers/stage-card-pages-page.mjs): the title page, M / S, the menu, CONFIG 跳过标题页, a fresh chat and a page's figures.
import test, {concurrency} from './helpers/parallel-test.mjs'
import assert from 'node:assert/strict'
import {ACTION_TITLE, SESSION, sheet, TITLE, MAP, STATUS, declared, openStage, openPage, frameOf, shot, waitPage, menu, openMenu, openStageInGame, enabled} from './helpers/stage-card-pages-page.mjs'

concurrency(6)

test('skin performances run in an isolated frame and report missing pages to the caller', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {pages: [STATUS]})
  await page.evaluate(sessionId => {
    const {React, ReactDOM, stageViews} = window.cardPagesCore
    const host = document.createElement('div')
    document.querySelector('.fork-gal-stage').appendChild(host)
    const root = ReactDOM.createRoot(host)
    window.showTestPerformance = (pageId, skinPage) => root.render(React.createElement(stageViews.statusPanel.Performance, {
      key: pageId, sessionId, pageId, skinPage, cue: {label: 'Report'},
      onEnd(result) {
        window.testPerformanceResult = result
        root.render(result.failed ? React.createElement('p', {id: 'performance-fallback'}, 'Report without performance') : null)
      },
    }))
    window.showTestPerformance('report', {
      html: '<output>Loading</output><script>(async () => {'
        + 'const asset = await DshCardPage.asset({skin: "caption"});'
        + 'const assets = DshCardPage.capabilities.assets;'
        + 'const same = await assets.get({skin: "caption"}) === asset && assets.list === DshCardPage.assets && (await assets.list())[0].skin === "caption";'
        + 'const missing = await assets.get({skin: "missing"}).then(() => false, () => true);'
        + 'const readOnly = await DshCardPage.fillInput("blocked").then(() => false, () => true);'
        + 'document.querySelector("output").value = [DshCardPage.data().perform.cue.label, await (await fetch(asset)).text(), same, missing, readOnly].join("/");'
        + '})();</script>',
      media: {caption: 'data:text/plain,Scene%20caption'},
    })
  }, SESSION)
  const selector = '.fork-gal-page-perform iframe'
  const output = page.frameLocator(selector).locator('output')
  await output.getByText('Report/Scene caption/true/true/true', {exact: true}).waitFor()
  const frame = page.locator(selector)
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts')
  assert.equal(await frame.evaluate(node => node.contentDocument), null)
  await output.evaluate(() => { void DshCardPage.close() })
  await frame.waitFor({state: 'detached'})
  assert.deepEqual(await page.evaluate(() => window.testPerformanceResult), {done: true})

  // A click asks the page: one that listens (onCloseRequest) stays up and decides; one that does not closes at once.
  // Esc always ends it.
  await page.evaluate(() => window.showTestPerformance('held', {
    html: '<output>0</output><script>let asks = 0; DshCardPage.onCloseRequest(() => {'
      + 'asks += 1; document.querySelector("output").value = String(asks); if (asks === 2) void DshCardPage.close();'
      + '});</script>',
    media: {},
  }))
  const held = page.frameLocator(selector).locator('output')
  await held.getByText('0', {exact: true}).waitFor()
  await page.mouse.click(40, 40)
  await held.getByText('1', {exact: true}).waitFor()
  assert.equal(await frame.count(), 1, 'the first click goes to the page, which stays')
  await page.keyboard.press('Enter')
  await frame.waitFor({state: 'detached'})
  assert.deepEqual(await page.evaluate(() => window.testPerformanceResult), {done: true})
  await page.evaluate(() => window.showTestPerformance('held-esc', {
    html: '<output>ready</output><script>DshCardPage.onCloseRequest(() => {});</script>', media: {},
  }))
  await page.frameLocator(selector).locator('output').getByText('ready', {exact: true}).waitFor()
  await page.keyboard.press('Escape')
  await frame.waitFor({state: 'detached'})
  assert.deepEqual(await page.evaluate(() => window.testPerformanceResult), {skipped: true})
  await page.evaluate(() => window.showTestPerformance('plain', {html: '<output>plain</output>', media: {}}))
  await page.frameLocator(selector).locator('output').getByText('plain', {exact: true}).waitFor()
  await page.mouse.click(40, 40)
  await frame.waitFor({state: 'detached'})
  assert.deepEqual(await page.evaluate(() => window.testPerformanceResult), {done: true}, 'a page that does not listen closes on the click')

  // Deliberately use a matching card page ID: a missing skin page must not read or mount the card page instead.
  await page.evaluate(() => window.showTestPerformance('status', {media: {}}))
  await page.getByText('Report without performance', {exact: true}).waitFor()
  assert.match((await page.evaluate(() => window.testPerformanceResult)).failed, /皮肤没有演出页面/)
  assert.equal(await frame.count(), 0)
})

test('entering the stage opens title; triggerSlash reaches the slash executor', {timeout: 90000}, async t => {
  const {page} = await openStage(t, {viewport: {width: 1920, height: 1080}})
  // (a) the entry opens title, a full sheet over the stage, drawn in its own frame
  await waitPage(page, 'title')
  assert.equal(await page.locator('.fork-gal-status[data-page="title"]').getAttribute('data-size'), 'full')
  assert.equal(await page.locator('.fork-gal-status[data-page="title"] iframe.fork-gal-status-frame').count(), 1, 'title has its iframe')
  await frameOf(page, 'title').locator('#title-name').waitFor()
  await page.waitForTimeout(500)
  await shot(page, 'title-1920.png')

  // (d) the page's script: triggerSlash('/send 你好|/trigger') through the core's slash executor into the conversation input
  await frameOf(page, 'title').locator('#start').click()
  assert.equal(await frameOf(page, 'title').locator('body').evaluate(() => window.__slash), 'ok')
  const sent = await page.evaluate(() => window.sent)
  assert.ok(sent[0].requestId)
  assert.deepEqual(sent, [{save: '你好', requestId: sent[0].requestId}, {submit: 'queue', text: '你好', requestId: sent[0].requestId}])
  // the title page is the entry: closing it would leave, continueGame() enters
  await frameOf(page, 'title').locator('body').evaluate(() => { setTimeout(() => DshCardPage.continueGame()) })
  await waitPage(page, null)
})

test('M / S toggle map and status, Esc closes', {timeout: 90000}, async t => {
  const page = await openStageInGame(t)
  // (b) M opens map, M again closes it; S toggles status; Esc closes
  await page.keyboard.press('m')
  await waitPage(page, 'map')
  await frameOf(page, 'map').locator('#map-body').waitFor()
  assert.equal(await page.locator('.fork-gal-status[data-page="map"]').getAttribute('data-size'), 'window')
  await page.waitForTimeout(400)
  const widths = await page.locator('.fork-gal-status-sheet').evaluate(el => [...el.querySelectorAll('header, .fork-gal-status-body, iframe')].map(e => e.getBoundingClientRect().width))
  assert.ok(Math.max(...widths) - Math.min(...widths) < 0.5, 'page frame and title bar align: ' + widths)
  await shot(page, 'map-1920.png')
  await page.keyboard.press('m')
  await waitPage(page, null)
  await page.keyboard.press('s')
  await waitPage(page, 'status')
  const hp = frameOf(page, 'status').getByText('体力 7')
  await hp.waitFor()
  assert.deepEqual(await hp.evaluate(() => ({hp: DshCardPage.data().ledger.hp, game: DshCardPage.game()})), {hp: 7, game: null})
  await page.keyboard.press('s')
  await waitPage(page, null)
  await page.keyboard.press('s')
  await waitPage(page, 'status')
  await hp.waitFor()
  assert.equal(await hp.evaluate(() => DshCardPage.game()), null, 'reopening a story page never starts a game')
  await page.keyboard.press('Escape')
  await waitPage(page, null)
  // the key also works with the focus inside the page's frame (its prelude closes it)
  await page.keyboard.press('m')
  await waitPage(page, 'map')
  await frameOf(page, 'map').locator('#map-body').click()
  await page.keyboard.press('m')
  await waitPage(page, null)
})

test('the menu has 地图 and 状态 rows; a row opens its page', {timeout: 90000}, async t => {
  const page = await openStageInGame(t)
  // (c) the menu has 地图 and 状态 rows; a row opens its page
  await page.waitForTimeout(500)
  await openMenu(page)
  assert.equal(await menu(page).getByRole('menuitem', {name: '地图', exact: true}).count(), 1)
  assert.equal(await menu(page).getByRole('menuitem', {name: '状态', exact: true}).count(), 1)
  await menu(page).getByRole('menuitem', {name: '地图', exact: true}).click()
  await waitPage(page, 'map')
  await page.keyboard.press('Escape')
  await waitPage(page, null)
  await page.waitForTimeout(500)
  await openMenu(page)
  await menu(page).getByRole('menuitem', {name: '状态', exact: true}).click()
  await waitPage(page, 'status')
  await page.keyboard.press('Escape')
  await waitPage(page, null)
})

test('CONFIG 跳过标题页: the 关 | 开 choice, and a later entry opens no page', {timeout: 90000}, async t => {
  const page = await openStageInGame(t)
  // (f) CONFIG › 文字 shows 跳过标题页 as the tiled 关 | 开 choice (owner 11-20: toggles read like 画质)
  await page.waitForTimeout(500)
  await openMenu(page)
  await menu(page).getByRole('menuitem', {name: '设置', exact: true}).click()
  await page.getByRole('tab', {name: '文字', exact: true}).click()
  const skip = page.getByRole('radiogroup', {name: '跳过标题页', exact: true})
  await skip.waitFor()
  await skip.scrollIntoViewIfNeeded()
  const off = skip.getByRole('radio', {name: '关', exact: true}), on = skip.getByRole('radio', {name: '开', exact: true})
  assert.equal(await off.getAttribute('aria-checked'), 'true')
  assert.equal(await on.getAttribute('aria-checked'), 'false')
  await page.waitForTimeout(400)
  assert.ok((await on.boundingBox()).height >= 30, 'the choice keeps a full touch target')
  await shot(page, 'config-1920.png')

  // (e) with 开 chosen, a second entry into this (non-fresh) chat opens no page
  await on.click()
  await page.waitForFunction(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="跳过标题页"] [role="radio"]')].find(n => n.textContent.trim() === '开')?.getAttribute('aria-checked') === 'true')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[role="radiogroup"][aria-label="跳过标题页"]'))
  await page.evaluate(id => window.cardPagesCore.galEnter(id, {turn: 1, para: 1}), SESSION)
  await page.waitForTimeout(1200)
  assert.equal(await openPage(page), null, 'skipTitlePage: no page on a later entry')
})

test('phone width: the title page fills the stage at 390 px', {timeout: 60000}, async t => {
  const {page} = await openStage(t, {viewport: {width: 390, height: 844}})
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('#title-name').waitFor()
  const box = await page.locator('.fork-gal-status[data-page="title"] iframe.fork-gal-status-frame').boundingBox()
  assert.ok(box.width >= 380, 'the full sheet spans the phone width: ' + box.width)
  await page.waitForTimeout(500)
  await shot(page, 'title-390.png')
})

test('跳过标题页 still opens the initial page of a fresh chat, and no page on entering a chat with messages', {timeout: 60000}, async t => {
  const initial = {...TITLE, initial: true}
  const fresh = await openStage(t, {pages: [initial, MAP, STATUS], fresh: true, skipTitlePage: true})
  await waitPage(fresh.page, 'title')
  const later = await openStage(t, {pages: [TITLE, MAP, STATUS], fresh: false, skipTitlePage: true})
  await later.page.waitForTimeout(1200)
  assert.equal(await openPage(later.page), null)
  await later.page.evaluate(id => window.cardPagesCore.galEnter(id, {turn: 1, para: 1}), SESSION)
  await later.page.waitForTimeout(1200)
  assert.equal(await openPage(later.page), null, 'nor on a second entry')
  // the same second entry with the switch off opens title again
  const shown = await openStage(t, {pages: [TITLE, MAP, STATUS], fresh: false})
  await waitPage(shown.page, 'title')
  await frameOf(shown.page, 'title').locator('body').evaluate(() => { setTimeout(() => DshCardPage.continueGame()) })
  await waitPage(shown.page, null)
  await shown.page.evaluate(id => window.cardPagesCore.galEnter(id, {turn: 1, para: 1}), SESSION)
  await waitPage(shown.page, 'title')
})

test('a card page gets its declared figures\' faces as data: URLs from the stage face cache', {timeout: 60000}, async t => {
  const face = {resource: true, kind: 'media', ref: {packId: 'pack-moon', figureId: 'fig-moon'}, alias: 'fig-moon', revision: 'pack-1',
    hash: 'a'.repeat(64), outfitKey: 'k01', stateId: 'calm', crop: null, identity: 'pack-moon:figures:fig-moon:' + 'a'.repeat(64)}
  const characters = [{alias: 'fig-moon', name: '月见', aliases: ['小月'], ref: {packId: 'pack-moon', figureId: 'fig-moon'}, avatarMedia: {default: face, moods: {}}}]
  const faces = {...STATUS, html: sheet('<div><h1>状态</h1><p id="face-state">无</p><img id="face" alt=""></div>', '#2b2030')
    + '<script>function show(d){var f=(d.figures||[]).find(function(x){return x.name==="月见"});var img=document.getElementById("face");if(f&&f.avatar){img.src=f.avatar;document.getElementById("face-state").textContent="有"}}show(DshCardPage.data());DshCardPage.onData(show)</script>'}
  const {page} = await openStage(t, {pages: [MAP, faces], characters, figures: [{name: '月见'}]})
  await page.waitForTimeout(800)
  await page.keyboard.press('s')
  await waitPage(page, 'status')
  await frameOf(page, 'status').getByText('有').waitFor()
  const src = await frameOf(page, 'status').locator('#face').evaluate(img => img.getAttribute('src') || '')
  assert.match(src, /^data:image\//, 'the page holds the face as a data: URL')
  await frameOf(page, 'status').locator('#face').evaluate(img => img.decode())
  await shot(page, 'status-face-1920.png')
  // reopening the page (faces already prepared and converted) shows the face again
  await page.keyboard.press('s')
  await waitPage(page, null)
  await page.keyboard.press('s')
  await waitPage(page, 'status')
  await frameOf(page, 'status').getByText('有').waitFor()
})
const ACTION_OPENING = {...ACTION_TITLE, id: 'opening', label: '开场', initial: true}
