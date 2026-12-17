// A leased game's faces and figures over their stand-ins (lease-hud.cjs Avatar, FigurePortrait, Seats fallback), in Chromium
// with real image loading and the stage's production CSS: while a face loads (past a short grace) the card's stand-in covers it
// (never an empty disc), then the two cross-fade; a face that fails keeps the stand-in for good; one there within the grace (decoded, cached)
// shows at once with no stand-in layer and no fade. A figure picture likewise, its `standIn` while loading apart from its `fallback` for no picture, so a card
// that tells "no figure" by its fallback being drawn is not told so while a picture is merely on its way.
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {bundle, leaseHudScript, stageThemesCss} from './helpers/lease-hud-page.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')

test('a face or figure that is loading shows the card\'s stand-in, then cross-fades; a failed one keeps it; a decoded one shows at once', {timeout: 120000}, async t => {
  const script = await bundle()
  const css = await stageThemesCss()
  const browser = await chromium.launch({headless: true, args: ['--mute-audio']}); t.after(() => browser.close())
  const page = await browser.newPage({viewport: {width: 640, height: 360}})
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  let release
  const slow = new Promise(resolve => { release = resolve })
  await page.route('https://lease.test/**', async route => {
    const url = new URL(route.request().url()), key = url.searchParams.get('hash') || url.pathname.slice(1)
    if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><style>' + css + '</style><style>body{margin:0;background:#223}.card-effigy{display:block;width:100%;height:100%;background:#c9a227}.card-none{display:block;width:100%;height:100%;background:#a33}.card-box{position:relative;display:inline-block;width:120px;height:160px;overflow:hidden;margin:8px;background:#000}</style><div id="app"></div>'})
    if (url.pathname === '/app.js') return route.fulfill({contentType: 'text/javascript', body: script})
    if (key.startsWith('bad')) return route.fulfill({status: 404, body: ''})
    if (key.startsWith('slow')) await slow
    return route.fulfill({contentType: 'image/png', headers: {'cache-control': 'max-age=3600'}, body: PNG})
  })
  await page.goto('https://lease.test/')
  await page.addScriptTag({url: 'https://lease.test/app.js'})
  // the stage bundle's own form of the module: a classic script declaring createStageLeaseHud
  await page.addScriptTag({content: await leaseHudScript()})
  // the decoded face: loaded into the page's cache before the hud mounts
  await page.evaluate(() => new Promise(resolve => { const img = new Image(); img.onload = resolve; img.src = 'https://lease.test/ready.png' }))
  const still = hash => ({packId: 'p', hash, head: {top: .1, chin: .3, x: .5}})
  const rows = [
    {name: 'slow', face: {identity: 'slow', src: 'https://lease.test/slow.png'}, still: still('slow-still')},
    {name: 'bad', face: {identity: 'bad', src: 'https://lease.test/bad.png'}, still: still('bad-still')},
    {name: 'ready', face: {identity: 'ready', src: 'https://lease.test/ready.png'}},
    {name: 'none'},
  ]
  await page.evaluate(rows => {
    const h = React.createElement
    const effigy = name => h('i', {className: 'card-effigy', 'data-name': name})
    window.mountLease(({Avatar, Seats, FigurePortrait}) => h('div', {className: 'card'},
      h(Seats, {layout: 'arc', size: 64, seats: rows.map((row, i) => ({key: i + 1, name: row.name, number: i + 1})), fallback: seat => effigy(seat.name)}),
      h('div', {className: 'card-faces'}, rows.map(row => h(Avatar, {key: row.name, name: row.name, size: 48}))),
      ['slow', 'bad'].map(name => h('span', {key: name, className: 'card-box', 'data-box': name},
        h(FigurePortrait, {name, fallback: h('i', {className: 'card-none'}), standIn: effigy(name)})))), rows)
  }, rows)
  await page.waitForSelector('.fork-gal-seat')
  await page.waitForFunction(() => document.querySelectorAll('.fork-gal-lease-avatar.is-placeholder').length >= 4 && document.querySelector('.fork-gal-lease-portrait.is-waiting'), null, {timeout: 10000})
  const look = () => page.evaluate(() => {
    const out = {}
    for (const li of document.querySelectorAll('.fork-gal-seat')) {
      const avatar = li.querySelector('.fork-gal-lease-avatar'), img = avatar.querySelector(':scope > img'), standIn = avatar.querySelector('[data-fk-layer]')
      out[li.getAttribute('aria-label') || li.querySelector('[aria-label]').getAttribute('aria-label')] = {
        cls: avatar.className.replace('fork-gal-lease-avatar', '').trim(), img: img ? getComputedStyle(img).opacity : null,
        effigy: Boolean(avatar.querySelector('.card-effigy')), silhouette: Boolean(avatar.querySelector('svg')), layer: standIn ? getComputedStyle(standIn).opacity : null}
    }
    for (const box of document.querySelectorAll('.card-box')) {
      const portrait = box.querySelector('.fork-gal-lease-portrait')
      out['box:' + box.dataset.box] = {cls: portrait?.className.replace('fork-gal-lease-portrait', '').trim() ?? null,
        standIn: Boolean(box.querySelector('[data-fk-layer] .card-effigy')), none: Boolean(box.querySelector('.card-none'))}
    }
    return out
  })
  const waiting = await look()
  const shots = process.env.LEASE_STANDIN_SHOTS
  if (shots) await page.screenshot({path: shots + '/standin-waiting.png'})
  assert.deepEqual(waiting['1号 slow'], {cls: 'is-waiting', img: '0', effigy: true, silhouette: false, layer: '1'}, 'loading: the card\'s stand-in covers the hidden face')
  assert.deepEqual(waiting['2号 bad'], {cls: 'is-placeholder', img: null, effigy: true, silhouette: false, layer: null}, 'failed: the stand-in stays, no broken picture')
  assert.deepEqual(waiting['3号 ready'], {cls: '', img: '1', effigy: false, silhouette: false, layer: null}, 'decoded already: the face at once, no stand-in layer')
  assert.deepEqual(waiting['4号 none'], {cls: 'is-placeholder', img: null, effigy: true, silhouette: false, layer: null}, 'no face: the card\'s stand-in in place of the silhouette')
  assert.deepEqual(waiting['box:slow'], {cls: 'is-waiting', standIn: true, none: false}, 'a figure on its way: the stand-in, not the card\'s "no figure"')
  assert.deepEqual(waiting['box:bad'], {cls: null, standIn: false, none: true}, 'a figure that fails: the card\'s fallback')
  const plain = await page.evaluate(() => [...document.querySelectorAll('.card-faces > .fork-gal-lease-avatar')].map(node => Boolean(node.querySelector('svg'))))
  assert.deepEqual(plain, [true, true, false, true], 'without a card fallback the stage\'s silhouette stands in (loading, failed, none)')
  release()
  await page.waitForFunction(() => document.querySelector('.fork-gal-seat .fork-gal-lease-avatar.is-arrived'), null, {timeout: 10000})
  await page.waitForTimeout(500)
  const arrived = await look()
  if (shots) await page.screenshot({path: shots + '/standin-arrived.png'})
  assert.deepEqual(arrived['1号 slow'], {cls: 'is-arrived', img: '1', effigy: true, silhouette: false, layer: '0'}, 'arrived: the face, the stand-in faded out')
  assert.equal(arrived['box:slow'].cls, 'is-arrived')
  // Reuse one portrait across changes of box, display and figure, including the exact 1024 boundary.
  await page.evaluate(() => {
    const h = React.createElement
    window.mountLease(({FigurePortrait}) => {
      const [name, change] = React.useState('a')
      window.changeFigure = change
      return h('div', {id: 'box', className: 'card-box', style: {position: 'absolute', height: 256}}, h(FigurePortrait, {name, head: .5}))
    }, ['a', 'b', 'c'].map(name => ({name, still: {packId: 'p', hash: name, head: {top: 0, chin: name === 'c' ? .0625 : .125, x: .5}}})))
  })
  const shown = (hash, size) => page.waitForFunction(([hash, size]) => {
    const img = document.querySelector('#box img')
    return img?.complete && img.naturalWidth && img.src.includes(`size=${size}&`) && img.src.endsWith(`hash=${hash}`)
  }, [hash, size], {timeout: 4000})
  await shown('a', 1024)
  await page.locator('#box').evaluate(el => { el.style.height = '257px' })
  await shown('a', 2048)
  await page.locator('#box').evaluate(el => { el.style.height = '160px' })
  await page.setViewportSize({width: 375, height: 720})
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await shown('a', 2048)
  await page.evaluate(() => changeFigure('b'))
  await shown('b', 1024)
  const session = await page.context().newCDPSession(page)
  const density = deviceScaleFactor => session.send('Emulation.setDeviceMetricsOverride', {width: 375, height: 720, mobile: false, deviceScaleFactor})
  await density(2)
  await shown('b', 2048)
  await density(1)
  await page.evaluate(() => changeFigure('a'))
  await shown('a', 1024)
  await page.evaluate(() => changeFigure('c'))
  await shown('c', 2048)
  assert.deepEqual(errors, [])
})
