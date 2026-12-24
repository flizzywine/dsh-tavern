// The opening floor belongs to the card: a story card's greeting stays ordinary chat text, and a card that wants its own
// opening draws it with registerTurnView. For the way into the stage the view gets `stageEntry`, the host's own button as an
// element: the card decides where it sits and how it looks, the host decides what it does (this game's stage, only while
// this game is the open one). Both floors are covered: the story list and the native assistant row.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { openingFloorScript, openingGames, openingFloorStyles } from './fixtures/opening-floor-page.mjs'

const GREETING = '欢迎游玩狼人杀！\n\n请点击下方按钮进入舞台，选择规则并输入同局 NPC 的姓名。'
const STORY = '夜班的走廊只亮着一半的灯。\n\n你把登记簿翻到新的一页。'
const TITLE_PAGE = { pages: [{ id: 'title', showOn: { event: 'stage-enter' } }], fresh: true }
const GAMES = {
  wolf: { card: 'cards/wolf.json', name: '狼人杀', messages: [GREETING, '第二轮的正文。'] },
  wolfTwo: { card: 'cards/wolf.json', name: '狼人杀', messages: [GREETING] },
  story: { card: 'cards/story.json', name: '夜班', messages: [STORY], pages: TITLE_PAGE, helper: true },
  plain: { card: 'cards/plain.json', name: '普通卡', messages: [STORY] },
}
const FLOORS = ['list', 'native'], SCREENS = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } }
const ENTER = /^(进入|回到)舞台$/
const [script, styles, browser] = await Promise.all([openingFloorScript(), openingFloorStyles(), chromium.launch()])
test.after(() => browser.close())

/** A page with the werewolf card's plugin, whose opening view draws a panel around the greeting and the entry it was given. */
async function open(t, { games = GAMES, viewport = SCREENS.desktop, theme = 'light', lease = true } = {}) {
  const page = await browser.newPage({ viewport }), errors = []
  page.setDefaultTimeout(3000)
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => page.close())
  await page.route('http://127.0.0.1/opening', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="${theme}"><meta charset="utf-8"><div id="app"></div>` }))
  await page.goto('http://127.0.0.1/opening')
  await page.addStyleTag({ content: styles + `
    .wolf{background:#120d18;color:#f4eff8;--dsw-alias-label-primary:#f4eff8;padding:20px;border-radius:14px}
    .wolf .way button{min-height:46px;padding:0 28px;border:0;border-radius:999px;background:#e9dcb8;color:#1c1420;font-size:16px}` })
  await page.addScriptTag({ content: script })
  await page.evaluate(async ({ games, lease }) => {
    await floor.games(games, { wolf: ['cards/wolf.json'] })
    if (lease) for (const id of ['wolf', 'wolfTwo']) floor.leases.publish(id, { owner: 'wolf', scene: {}, props: {} })
    window.inputs = []
    window.stopWolf = floor.plugin('wolf').registerTurnView({ id: 'opening', label: '狼人杀开场', render(input) {
      if (window.breakWolf) throw Error('card view failed')
      window.inputs.push({ game: input.gameId, turn: input.turn, greeting: input.greeting, entry: Boolean(input.stageEntry) })
      if (!input.greeting) return null
      window.kept = input.stageEntry
      return floor.h('section', { className: 'wolf' }, floor.h('h2', null, '狼人杀'), input.children, floor.h('div', { className: 'way' }, input.stageEntry))
    } }) || (() => {})
  }, { games: openingGames(games), lease })
  return { page, errors, show: (id, kind) => page.evaluate(([id, kind]) => floor.open(id, kind), [id, kind]), active: () => page.evaluate(() => floor.active()) }
}
const enterOf = (page, scope = '#app') => page.locator(scope).getByRole('button', { name: ENTER })

/** The lowest text contrast in `selector`, each text against the solid paints behind it. */
function contrast(page, selector) {
  return page.evaluate(selector => {
    const rgba = value => { const n = value.match(/[\d.]+/g).map(Number); return n.length < 4 ? [...n.slice(0, 3), 1] : n }
    const light = c => c.slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    return Math.min(...[...document.querySelectorAll(selector)].map(node => {
      const layers = []
      for (let at = node; at; at = at.parentElement) { const paint = rgba(getComputedStyle(at).backgroundColor); layers.push(paint); if (paint[3] === 1) break }
      const back = layers.reduceRight((under, top) => under.map((v, i) => top[i] * top[3] + v * (1 - top[3])), [255, 255, 255])
      const [a, b] = [light(rgba(getComputedStyle(node).color)), light(back)].sort((x, y) => y - x)
      return (a + .05) / (b + .05)
    }))
  }, selector)
}

for (const kind of FLOORS) {
  test(`${kind}: a story card's greeting is ordinary readable chat text in light and dark, title page or not`, async t => {
    for (const theme of ['light', 'dark']) for (const viewport of Object.values(SCREENS)) for (const id of ['story', 'plain']) {
      const { page, show, errors } = await open(t, { theme, viewport })
      await show(id, kind)
      await page.getByText('夜班的走廊只亮着一半的灯。').waitFor()
      const label = [id, theme, viewport.width].join(' ')
      assert.ok(await contrast(page, '#app .host-prose p') >= 4.5, label + ': the greeting reads on what is behind it')
      assert.equal(await page.locator('#app h2').count(), 0, label + ': no panel title is put on it')
      assert.equal(await enterOf(page).count(), 0, label + ': no stage button is put on it')
      assert.deepEqual(errors, [])
    }
  })

  test(`${kind}: the card's own opening shows its entry without hovering, in the card's look, and the keyboard enters the stage`, async t => {
    for (const theme of ['light', 'dark']) for (const viewport of Object.values(SCREENS)) {
      const { page, show, active, errors } = await open(t, { theme, viewport })
      await show('wolf', kind)
      await page.locator('.wolf').waitFor()
      const enter = enterOf(page), label = [theme, viewport.width].join(' ')
      assert.equal(await page.getByRole('heading', { name: '狼人杀' }).count(), 1, label + ': one panel, the card\'s')
      assert.equal(await page.getByText('欢迎游玩狼人杀！').count(), 1, label + ': the greeting once')
      assert.equal(await enter.count(), 1, label + ': one entry')
      assert.ok(await enter.isVisible())
      assert.ok(await page.locator('.wolf .way').getByRole('button', { name: ENTER }).count(), 'where the card put it')
      const box = await enter.boundingBox()
      assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width, label + ': a large button inside the screen')
      assert.equal(await enter.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(233, 220, 184)', 'in the card\'s colours')
      assert.ok(await contrast(page, '.wolf .host-prose p, .wolf h2, .wolf .way button') >= 4.5, label)
      for (let step = 0; step < 12 && !await enter.evaluate(node => node === document.activeElement); step++) await page.keyboard.press('Tab')
      assert.ok(await enter.evaluate(node => node === document.activeElement), label + ': Tab reaches it')
      await show('wolf', kind)
      assert.ok(await enter.evaluate(node => node === document.activeElement), label + ': a redraw of the floor keeps the focus on it')
      assert.equal(await active(), '')
      await page.keyboard.press('Enter')
      assert.equal(await active(), 'wolf')
      assert.deepEqual(await page.evaluate(() => floor.entry()), { at: null, page: null }, 'the plain entry: the card\'s title page stays the stage\'s own choice')
      assert.deepEqual(errors, [])
    }
  })

  test(`${kind}: the entry follows the stage, not the bubbles; with the stage off for the card there is none`, async t => {
    const bubblesOff = await open(t, { games: { ...GAMES, wolf: { ...GAMES.wolf, bubbles: false } } })
    await bubblesOff.show('wolf', kind)
    await enterOf(bubblesOff.page, '.wolf .way').click()
    assert.equal(await bubblesOff.active(), 'wolf')
    const stageOff = await open(t, { lease: false, games: { ...GAMES, wolf: { ...GAMES.wolf, bubbles: false, stage: false } } })
    await stageOff.show('wolf', kind)
    await stageOff.page.locator('.wolf').waitFor()
    assert.equal(await enterOf(stageOff.page).count(), 0)
  })

  test(`${kind}: only the opening is given an entry; without the card's view the greeting is plain text`, async t => {
    const { page, show, errors } = await open(t)
    await show('wolf', kind)
    await page.getByText('第二轮的正文。').waitFor()
    const seen = await page.evaluate(() => window.inputs)
    assert.ok(seen.some(input => input.turn === 1 && input.greeting && input.entry), 'the opening has it')
    assert.ok(seen.some(input => input.turn === 2) && seen.filter(input => input.turn === 2).every(input => !input.entry), 'a later round has not')
    for (const fail of [true, false]) {
      await page.evaluate(fail => { if (fail) window.breakWolf = true; else { window.breakWolf = false; window.stopWolf() } }, fail)
      await show('plain', kind); await show('wolf', kind)
      await page.getByText('欢迎游玩狼人杀！').waitFor()
      assert.equal(await page.locator('#app h2').count(), 0, fail ? 'view failed' : 'plugin removed')
      assert.equal(await enterOf(page).count(), 0)
      assert.ok(await contrast(page, '#app .host-prose p') >= 4.5)
    }
    assert.deepEqual(errors, [])
  })

  test(`${kind}: an entry kept from one game is dead in any other and cannot be pointed at another game`, async t => {
    const { page, show, active } = await open(t)
    await show('wolf', kind)
    await enterOf(page).waitFor()
    assert.ok(await page.evaluate(() => Boolean(window.kept)), 'the card was given its entry')
    // the card draws the element it kept outside the floor, and copies of it naming another game
    await page.evaluate(() => {
      const other = { sessionId: 'plain', gameId: 'plain', id: 'plain' }
      floor.elsewhere(floor.h('div', null, floor.h('div', { id: 'same' }, window.kept), floor.h('div', { id: 'renamed' }, floor.React.cloneElement(window.kept, other))))
    })
    for (const id of ['story', 'plain', 'wolfTwo']) {
      await show(id, kind)
      for (const scope of ['#same', '#renamed']) {
        await enterOf(page, scope).click()
        assert.equal(await active(), '', scope + ' while ' + id + ' is open')
      }
    }
    await show('wolf', kind)
    await enterOf(page, '#renamed').click()
    assert.equal(await active(), 'wolf', 'back in its own game it enters that game, whatever it was told')
  })
}