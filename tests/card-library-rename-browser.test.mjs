import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const browserOptions = { headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }

async function openCardDetail(page, cardPath) {
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>modules[name]||{});}};` })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(path => {
    let library, tab = { id: 'cards-tab', meta: { cardPath: path } }
    const scope = { sessionId: 'cards-session' }
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const render = (key = 'library') => root.render(modules.react.createElement(library, { key, tab, scope, ctx, visible: true }))
    const ctx = {
      effect(run, label) { if (label === 'dsh-tavern: Better Sidebar card library tab') return run() },
      inject() { return { dispose() {} } }, get() {}, provide() {},
      slots: {}, tavernSessionSignals: { subscribe() { return () => {} } },
      betterSidebar: {
        registerTab(spec) { library = spec.component },
        updateTab(id, patch) {
          if (id !== tab.id) throw new Error('Wrong sidebar tab')
          tab = { ...tab, ...patch }
          render()
        },
      },
    }
    window.client.apply(ctx)
    window.reopenCardLibrary = () => render('reopened')
    render()
  }, cardPath)
}

test('重命名人物卡修改详情和列表里的展示名，保留文件路径和角色名称', async t => {
  const fileName = '示例卡文件.json'
  const cardPath = 'cards/' + fileName
  const characterName = '示例角色'
  const newName = '自定展示名'
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = [], requests = []
  page.on('pageerror', error => errors.push(error.message))
  const card = { path: cardPath, name: characterName, tags: [] }
  let displayName
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const args = route.request().postDataJSON()
    requests.push({ method, args })
    if (method === 'getCard') {
      assert.equal(args.path, cardPath)
      return route.fulfill({ json: { ok: true, card } })
    }
    if (method === 'organizeCards') {
      displayName = args.displayName
      return route.fulfill({ json: { ok: true, groups: [] } })
    }
    if (method === 'listCards') return route.fulfill({ json: { ok: true, cards: [{ ...card, displayName }] } })
    return route.fulfill({ json: { ok: true } })
  })
  await openCardDetail(page, cardPath)
  const rename = page.getByRole('button', { name: '重命名', exact: true })
  const title = page.locator('.dsh-card-detail .dsh-card-name')
  const input = page.getByRole('dialog', { name: '重命名人物卡', exact: true }).getByRole('textbox')
  const expectTitle = text => title.filter({ hasText: text }).waitFor()
  await rename.click()
  assert.equal(await input.inputValue(), characterName)
  await input.fill(newName)
  await input.press('Enter')
  await expectTitle(newName)
  const reloaded = page.waitForResponse(response => response.url().endsWith('/getCard'))
  await page.evaluate(() => window.reopenCardLibrary())
  await reloaded
  await expectTitle(newName)
  // the file name is no line under the card name (主人 11-24): the name's tooltip says it.
  assert.equal(await title.getAttribute('title'), fileName)
  // the card's own 角色名称 is untouched: renaming writes only the library's display name (no updateCard, checked below).
  await page.getByRole('button', { name: '返回人物卡库', exact: true }).click()
  await page.getByRole('searchbox', { name: '搜索人物卡' }).fill(newName)
  await page.getByRole('button', { name: newName, exact: true }).click()
  await rename.click()
  assert.equal(await input.inputValue(), newName)
  await input.fill('')
  await input.press('Enter')
  await expectTitle(characterName)
  const renames = requests.filter(({ method }) => method === 'organizeCards').map(({ args: { action, paths, displayName } }) => ({ action, paths, displayName }))
  assert.deepEqual(renames, [
    { action: 'cards', paths: [cardPath], displayName: newName },
    { action: 'cards', paths: [cardPath], displayName: '' },
  ])
  assert.ok(!requests.some(({ method }) => method === 'renameResource' || method === 'updateCard'))
  assert.deepEqual(errors, [])
})

test('人物卡详情点击封面查看大图，独立的「开始游玩」按钮在宽屏居右、窄屏通栏且触发开局', async t => {
  const card = { path: 'cards/example.json', name: '示例角色', hasImage: true, tags: [] }
  const coverImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64')
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  await page.route('http://tavern.test/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').at(-1)) {
      case '': return route.fulfill({ contentType: 'text/html', body: '<main style="container-type: inline-size"></main>' })
      case 'getCard': return route.fulfill({ json: { ok: true, card } })
      case 'listCards': return route.fulfill({ json: { ok: true, cards: [card] } })
      case 'card-image': return route.fulfill({ contentType: 'image/png', body: coverImage })
      default: return route.fulfill({ json: { ok: true } })
    }
  })
  await openCardDetail(page, card.path)
  const cover = page.getByRole('button', { name: '查看封面', exact: true })
  const play = page.getByRole('button', { name: '开始游玩', exact: true })
  const glyph = play.locator('svg')
  const tags = page.getByRole('button', { name: '添加标签', exact: true })
  await cover.waitFor()
  await play.waitFor()
  await tags.waitFor()
  assert.equal(await play.innerText(), '开始游玩')
  const hero = page.locator('.dsh-card-hero')
  for (const [width, coverWidth, narrow] of [[1100, 192, false], [520, 120, true], [375, 120, true], [320, 120, true]]) {
    await page.setViewportSize({ width, height: 850 })
    const [heroBox, coverBox, playBox, glyphBox, tagsBox] = await Promise.all([hero.boundingBox(), cover.boundingBox(), play.boundingBox(), glyph.boundingBox(), tags.boundingBox()])
    assert.equal(coverBox.width, coverWidth, `cover width at ${width}px`)
    assert.equal(coverBox.height, coverWidth * 4 / 3, `cover keeps its aspect ratio at ${width}px`)
    assert.ok(playBox.width > glyphBox.width && playBox.x + playBox.width <= width, `play button fits inside viewport at ${width}px`)
    assert.ok(glyphBox.x >= playBox.x && glyphBox.x + glyphBox.width <= playBox.x + playBox.width, `play icon sits inside play button at ${width}px`)
    assert.ok(tagsBox.x >= coverBox.x + coverBox.width && tagsBox.x + tagsBox.width <= width, `tags fit beside the cover at ${width}px`)
    const overlapsCover = !(playBox.x + playBox.width <= coverBox.x || playBox.x >= coverBox.x + coverBox.width || playBox.y + playBox.height <= coverBox.y || playBox.y >= coverBox.y + coverBox.height)
    assert.equal(overlapsCover, false, `play button must not sit on top of the cover at ${width}px`)
    if (narrow) {
      assert.ok(playBox.y >= coverBox.y + coverBox.height, `play button sits below the cover on narrow screen (${width}px)`)
      assert.ok(Math.abs(playBox.width - heroBox.width) < 1, `play button spans full width on narrow screen (${width}px: ${playBox.width} vs ${heroBox.width})`)
      assert.ok(playBox.height >= 36, `play button meets mobile tap target height (${width}px)`)
    } else {
      assert.ok(playBox.x >= coverBox.x + coverBox.width, `play button sits in the info column beside the cover (${width}px)`)
      assert.ok(playBox.y >= tagsBox.y + tagsBox.height, `play button sits below tags/counts (${width}px)`)
      assert.ok(playBox.height >= 36, `play button meets desktop height (${width}px)`)
    }
  }
  await page.setViewportSize({ width: 1100, height: 850 })
  // Clicking the center of the cover (previously blocked by the centered play button) opens the shared image viewer.
  await cover.click()
  const viewer = page.getByRole('dialog', { name: card.name, exact: true })
  await viewer.waitFor()
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  // Re-open and close via × button.
  await cover.click()
  await viewer.waitFor()
  await viewer.getByRole('button', { name: '关闭', exact: true }).click()
  await viewer.waitFor({ state: 'detached' })
  // Re-open and close via backdrop click (wait for the cover image to settle into its fitted transform).
  await cover.click()
  await viewer.waitFor()
  await viewer.locator('img[data-shown="true"]').waitFor()
  await page.mouse.click(10, 10)
  await viewer.waitFor({ state: 'detached' })
  // Standalone 「开始游玩」 button dispatches the original play-card event.
  await page.evaluate(() => {
    window.addEventListener('dsh-tavern-play-card', event => { window.startedCardPath = event.detail.path }, { once: true })
  })
  await play.click()
  assert.equal(await page.evaluate(() => window.startedCardPath), card.path)
})

test('封面右下角的上传：图片换封面并读回新图，PNG/JSON/DSHCARD 卡文件进入「更新人物卡」', async t => {
  const card = { path: 'cards/example.json', name: '示例角色', hasImage: true, tags: [] }
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64')
  // a card PNG: the same picture with a chara text chunk before IEND (what 导入 reads as card data).
  const chara = Buffer.from(JSON.stringify({ spec: 'chara_card_v2', data: { name: '示例角色', character_version: '2.0' } })).toString('base64')
  const text = Buffer.concat([Buffer.from('chara\0'), Buffer.from(chara)])
  const chunk = Buffer.concat([Buffer.alloc(4), Buffer.from('tEXt'), text, Buffer.alloc(4)]); chunk.writeUInt32BE(text.length, 0)
  const cardPng = Buffer.concat([pngBytes.subarray(0, pngBytes.length - 12), chunk, pngBytes.subarray(pngBytes.length - 12)])
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = [], covers = [], images = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://tavern.test/**', route => {
    const url = new URL(route.request().url())
    switch (url.pathname.split('/').at(-1)) {
      case '': return route.fulfill({ contentType: 'text/html', body: '<main style="container-type: inline-size"></main>' })
      case 'getCard': return route.fulfill({ json: { ok: true, card } })
      case 'listCards': return route.fulfill({ json: { ok: true, cards: [card] } })
      case 'setCardCover': covers.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, path: card.path } })
      case 'card-image': images.push(url.search); return route.fulfill({ contentType: 'image/png', body: pngBytes })
      default: return route.fulfill({ json: { ok: true } })
    }
  })
  await openCardDetail(page, card.path)
  const upload = page.getByRole('button', { name: '上传封面或人物卡', exact: true })
  const cover = page.getByRole('button', { name: '查看封面', exact: true })
  await cover.waitFor()
  for (const width of [1100, 375]) {
    await page.setViewportSize({ width, height: 850 })
    const [coverBox, uploadBox] = await Promise.all([cover.boundingBox(), upload.boundingBox()])
    assert.ok(uploadBox.x + uploadBox.width <= coverBox.x + coverBox.width && uploadBox.y + uploadBox.height <= coverBox.y + coverBox.height, `upload sits inside the cover at ${width}px`)
    assert.ok(uploadBox.x > coverBox.x + coverBox.width / 2 && uploadBox.y > coverBox.y + coverBox.height / 2, `upload sits in the bottom-right corner at ${width}px`)
    assert.ok(uploadBox.width >= 30 && uploadBox.width < coverBox.width / 3, `upload is a small tap target at ${width}px`)
  }
  const pick = async (name, mimeType, buffer) => {
    const chooser = page.waitForEvent('filechooser')
    await upload.click()
    await (await chooser).setFiles({ name, mimeType, buffer })
  }
  // a picture (a PNG without card data, or a JPG) becomes the cover; the page reads the new cover again.
  await pick('新封面.png', 'image/png', pngBytes)
  await page.waitForFunction(() => document.querySelector('.dsh-card-cover img')?.getAttribute('src').includes('&v='))
  await pick('新封面.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))
  await page.waitForFunction(() => document.querySelector('.dsh-card-cover img')?.getAttribute('src').endsWith('&v=2'))
  assert.deepEqual(covers.map(args => [args.path, Buffer.from(args.image, 'base64').length]), [[card.path, pngBytes.length], [card.path, 6]])
  assert.ok(images.some(search => search.endsWith('&v=2')), 'the new cover is fetched again')
  // card files open 更新人物卡 with the file already chosen, never the cover write.
  const dialog = page.getByRole('dialog', { name: '更新人物卡', exact: true })
  for (const [name, mimeType, buffer] of [['卡.png', 'image/png', cardPng], ['卡.json', 'application/json', Buffer.from('{"name":"示例角色"}')], ['卡.dshcard', 'application/zip', Buffer.from('PK\x03\x04')]]) {
    await pick(name, mimeType, buffer)
    await dialog.waitFor()
    await dialog.getByText(name + ' · ', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  assert.equal(covers.length, 2)
  assert.deepEqual(errors, [])
})
test('人物卡文风参考在剧本下方，默认无参考，可选小说或沿用全局默认', async t => {
  const card = { path: 'cards/example.json', name: '示例角色', tags: [] }
  const script = { path: 'materials/剧本.txt', title: '剧本.txt', chunkCount: 8 }
  const novel = { path: 'materials/小说.txt', title: '小说.txt', boundCards: [{ path: 'cards/other.json' }] }
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const writes = []
  let source = ''
  const global = { source: script.path, enabled: true }
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'getCard') return route.fulfill({ json: { ok: true, card } })
    if (method === 'listCards') return route.fulfill({ json: { ok: true, cards: [card] } })
    if (method === 'getScriptInfo') return route.fulfill({ json: { ok: true, script } })
    if (method === 'listResources') return route.fulfill({ json: { ok: true, resources: [script, novel], globalStyleReference: global } })
    if (method === 'getCardStyleReference') {
      const args = route.request().postDataJSON()
      assert.equal(args.cardPath, card.path)
      return route.fulfill({ json: { ok: true, cardPath: card.path, source, global } })
    }
    if (method === 'setCardStyleReference') {
      const args = route.request().postDataJSON()
      assert.equal(args.cardPath, card.path)
      writes.push({ cardPath: args.cardPath, source: args.source })
      source = args.source
      return route.fulfill({ json: { ok: true, cardPath: card.path, source } })
    }
    assert.ok(!['bindScript', 'deleteScript', 'updateCard', 'callPluginHandler'].includes(method), method)
    return route.fulfill({ json: { ok: true } })
  })

  await openCardDetail(page, card.path)
  const scriptMenu = page.getByRole('button', { name: '剧本：剧本.txt', exact: true })
  const noneMenu = page.getByRole('button', { name: '文风参考：无参考', exact: true })
  await noneMenu.waitFor()
  await scriptMenu.waitFor()
  const styleRow = scriptMenu.locator('xpath=ancestor::div[contains(@class,"fork-inline-field")]/following-sibling::*[1]')
  assert.equal(await styleRow.getByRole('button', { name: '文风参考：无参考', exact: true }).count(), 1)
  await noneMenu.click()
  const menu = page.getByRole('menu', { name: '文风参考', exact: true })
  await menu.getByRole('menuitemradio', { name: '小说.txt', exact: true }).click()
  const boundMenu = page.getByRole('button', { name: '文风参考：小说.txt', exact: true })
  await boundMenu.waitFor()
  assert.deepEqual(writes, [{ cardPath: card.path, source: novel.path }])
  await boundMenu.click()
  await menu.getByRole('menuitemradio', { name: /沿用全局默认/ }).click()
  const globalMenu = page.getByRole('button', { name: '文风参考：沿用全局默认', exact: true })
  await globalMenu.waitFor()
  assert.deepEqual(writes.at(-1), { cardPath: card.path, source: 'global' })

  const reload = page.waitForResponse(response => response.url().endsWith('/getCardStyleReference'))
  await page.evaluate(() => window.reopenCardLibrary())
  await reload
  await globalMenu.click()
  await menu.getByRole('menuitemradio', { name: '无参考', exact: true }).click()
  await noneMenu.waitFor()
  assert.deepEqual(writes.at(-1), { cardPath: card.path, source: '' })
  assert.equal(await scriptMenu.count(), 1)
})
