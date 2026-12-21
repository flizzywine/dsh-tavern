// A game's whole-stage screen (scene textbox: false, .is-lease-full) under a drawn-button skin draws only the skin's menu
// button (art.buttons.menu), laid out as reading is: the fold steps aside for it (stage-lease-skin-menu-browser on the real
// stage). A skin without a drawn menu button leaves the screen bare (.is-lease-bare): its top bar is the plain one, the folded
// menu control is the way to the menu, and on a phone the row is not narrowed for drawn buttons that are not there (主人
// 12-07: on a phone the bar wrapped onto a second row over a game's own date tag). There the controller draws the fold as the
// 44 px ≡ orb (menuFoldButton), never the skin's 「菜单」 capsule.
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {stageThemeCss} from './helpers/stage-theme-css.mjs'

const ICONS = ['fork-gal-place fork-bg-chip', 'fork-gal-track', 'fork-gal-mixer-toggle', 'fork-gal-scene-image', 'fork-gal-page-entry', 'fork-gal-film']
// screen: reading | drawn (a whole-stage screen drawing the skin's menu button) | bare (one under a skin without a menu button)
const stage = screen => `<div class="fork-gal-stage${screen === 'reading' ? '' : ' is-lease-full'}${screen === 'bare' ? ' is-lease-bare' : ''}" data-theme="classic" data-fk-skin="s" data-fk-skin-buttons=""${screen === 'bare' ? '' : ' data-fk-skin-menu=""'}
  style="--fk-area-t:0px;--art-bar-l:0;--art-bar-r:120;--art-ub:1px;--art-hud-t:10;--art-hud-r:10">
  <div class="fork-gal-topbar"><div class="fork-gal-topleft">${ICONS.slice(0, 3).map(c => `<button class="${c}">·</button>`).join('')}</div>
  <div class="fork-gal-topright">${ICONS.slice(3).map(c => `<button class="${c}">·</button>`).join('')}<button class="fork-gal-menu-fold" data-kind="${screen === 'bare' ? 'orb' : 'capsule'}">≡</button><button class="fork-gal-quit">✕</button></div></div></div>`

async function measure(browser, screen, viewport = {width: 375, height: 812}) {
  const page = await browser.newPage({viewport})
  await page.setContent('<!doctype html><meta charset="utf-8"><main>' + stage(screen) + '</main>')
  await page.addStyleTag({content: await stageThemeCss() + '\nmain{position:fixed;inset:0}.fork-gal-stage{position:absolute;inset:0}'})
  const result = await page.evaluate(() => {
    const fold = document.querySelector('.fork-gal-menu-fold'), bar = document.querySelector('.fork-gal-topbar')
    const tops = new Set([...bar.querySelectorAll('button')].map(button => Math.round(button.getBoundingClientRect().top)))
    return {fold: getComputedStyle(fold).display !== 'none', barRight: getComputedStyle(bar).getPropertyValue('--bar-r').trim(), rows: tops.size}
  })
  await page.close()
  return result
}

test('a whole-stage game screen under a drawn-button skin: the drawn menu button is its menu control; bare, the fold and one phone row', {timeout: 60000}, async t => {
  const browser = await chromium.launch({headless: true, args: ['--mute-audio']}); t.after(() => browser.close())
  const reading = await measure(browser, 'reading')
  assert.equal(reading.fold, false, 'while reading, the drawn menu button is the menu control')
  const drawn = await measure(browser, 'drawn')
  assert.deepEqual([drawn.fold, drawn.barRight], [false, reading.barRight], 'the whole-stage screen draws the same button: laid out as reading')
  const bare = await measure(browser, 'bare')
  assert.equal(bare.fold, true, 'a skin without a menu button: the folded control is shown')
  assert.equal(bare.barRight, '8px', 'no room kept for a drawn button that is not there')
  assert.equal(bare.rows, 1, 'eight 44 px icons stay on one row of a 375 px phone')
})

test('on a desktop the whole-stage game screen shows no menu orb beside a drawn menu button (2000x1125 game setup)', {timeout: 60000}, async t => {
  const browser = await chromium.launch({headless: true, args: ['--mute-audio']}); t.after(() => browser.close())
  const drawn = await measure(browser, 'drawn', {width: 2000, height: 1125})
  assert.equal(drawn.fold, false, 'the drawn button is the menu control')
})
