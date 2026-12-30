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

test('桌面人物卡库按侧栏可用宽度排列，空搜索和跨断点不丢列数或输入', async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5000)
  const cards = ['Alice', 'Bob', 'Caroline'.repeat(10), 'David'].map((name, i) => ({ path: 'cards/' + name + '.json', name, tags: [], hasImage: i < 2 }))
  const { promise: thumbnail, resolve: decode } = Promise.withResolvers()
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="dsh-tavern-shell-active"><main data-sidebar-right-panel style="width:431px;height:800px"></main>' })
    if (method === 'card-image') {
      if (route.request().url().includes('Bob')) return route.fulfill({ status: 404 })
      await thumbnail
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="100"></svg>' })
    }
    return route.fulfill({ json: { ok: true, ...({ listCards: { cards }, getCardOrganization: { tags: [] } }[method]) } })
  })
  await openCardDetail(page)
  const css = await Promise.all(['tavern', 'theme', 'panels'].map(name => readFile(new URL('../tavern-plugin/lib/client-assets/' + name + '.css', import.meta.url), 'utf8')))
  await page.addStyleTag({ content: css.join('\n') })
  await page.getByRole('heading', { name: '人物卡库', level: 2 }).waitFor()
  const grid = page.locator('.dsh-tavern-card-grid')
  const columns = n => page.waitForFunction(n => document.querySelector('.dsh-tavern-card-grid')?.style.getPropertyValue('--dsh-tavern-card-grid-cols') === String(n), n)
  await columns(3)
  const tiles = grid.locator('.dsh-tavern-card-grid-open')
  const geometry = () => tiles.evaluateAll(nodes => nodes.map(el => {
    const { x, y, height } = el.getBoundingClientRect()
    const cover = el.querySelector('.dsh-tavern-card-media')
    return { x, y, height, ratio: cover.offsetWidth / cover.offsetHeight }
  }))
  await tiles.nth(1).locator('.is-placeholder').waitFor()
  const before = await geometry()
  assert.equal(before.length, 4)
  assert.ok(before[0].x < before[1].x && before[1].x < before[2].x && before[3].y > before[2].y)
  assert.ok(before.every(box => Math.abs(box.ratio - 0.75) < 0.01 && Math.abs(box.height - before[0].height) < 0.05))
  await tiles.nth(2).focus()
  decode()
  await tiles.first().locator('img').evaluate(img => img.decode())
  assert.deepEqual(await geometry(), before, '图片下载完成不重排')
  assert.ok(await tiles.nth(2).evaluate(el => document.activeElement === el))
  await page.getByRole('button', { name: '每行少一张' }).click()
  await columns(2)
  await page.getByRole('button', { name: '每行多一张' }).click()
  await columns(3)
  const search = page.getByRole('searchbox')
  await search.fill('no-results')
  await grid.waitFor({ state: 'hidden' })
  await page.locator('.dsh-tavern-card-columns').getByText('3', { exact: true }).waitFor()
  const heading = await page.getByRole('heading', { name: '人物卡库', level: 2 }).elementHandle()
  for (const width of [1023, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForFunction(desktop => document.documentElement.hasAttribute('data-dsh-desktop-ui') === desktop, width === 1440)
    assert.ok(await heading.evaluate(node => node.isConnected))
    assert.equal(await page.getByRole('heading', { name: '人物卡库', level: 2 }).count(), 1)
  }
  assert.equal(await search.inputValue(), 'no-results')
  await search.fill('')
  await page.locator('main').evaluate(el => { el.style.width = '300px' })
  await columns(2)
  assert.ok(await grid.evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.locator('main').evaluate(el => { el.style.width = '700px' })
  await columns(3)
})

test('人物卡详情期间拖窄侧栏，返回后仍能看见并操作原来聚焦的卡', async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5000)
  const cards = Array.from({ length: 60 }, (_, i) => ({ path: 'cards/' + i + '.json', name: '角色 ' + i, tags: [] }))
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="dsh-tavern-shell-active"><main data-sidebar-right-panel style="width:431px;height:710px"></main>' })
    const args = route.request().postDataJSON() || {}
    return route.fulfill({ json: { ok: true, cards, tags: [], card: cards.find(c => c.path === (args.path || args.cardPath)) } })
  })
  await openCardDetail(page)
  for (const file of ['tavern', 'theme', 'panels']) {
    await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/' + file + '.css', import.meta.url), 'utf8') })
  }
  const columns = n => page.waitForFunction(n => document.querySelector('.dsh-ui-card-grid')?.style.getPropertyValue('--dsh-tavern-card-grid-cols') === String(n), n)
  await columns(3)
  const target = page.locator('.dsh-tavern-card-grid-open').nth(44)
  const key = await target.getAttribute('data-dsh-list-key')
  await target.press('Enter')
  const back = page.getByRole('button', { name: '返回人物卡库' })
  await back.waitFor()
  await page.locator('main').evaluate(el => { el.style.width = '300px' })
  await back.click()
  await columns(2)
  assert.equal(await page.locator(':focus').getAttribute('data-dsh-list-key'), key)
  assert.ok(await target.evaluate(el => {
    const list = el.closest('.dsh-tavern-resource-body'), frame = list.getBoundingClientRect(), card = el.getBoundingClientRect()
    return list.scrollTop > 0 && card.top >= frame.top - 1 && card.bottom <= frame.bottom + 1
  }))
})

test('人物卡库单标签排除可以切回包含，清空后不沿用排除', async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const tags = ['同人', '待玩']
  const cards = tags.map((tag, i) => ({ path: `cards/${i}.json`, name: ['Alice', 'Bob'][i], tags: [tag] }))
  for (const action of ['切回或', '菜单全部', '快捷全部', '取消最后一项']) await t.test(action, async sub => {
    const page = await browser.newPage({ locale: 'zh-CN' })
    sub.after(() => page.close())
    page.setDefaultTimeout(3000)
    await page.route('http://tavern.test/**', route => {
      const method = new URL(route.request().url()).pathname.split('/').at(-1)
      if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
      return route.fulfill({ json: { ok: true, ...({ listCards: { cards }, getCardOrganization: { tags } }[method]) } })
    })
    await openCardDetail(page)
    const filter = page.getByRole('button', { name: /^按标签筛选/ })
    const tag = name => page.getByRole('menuitemcheckbox', { name, exact: true })
    const option = name => page.getByRole('menuitemradio', { name, exact: true })
    const visible = async (...names) => {
      for (const { name } of cards) assert.equal(await page.getByRole('button', { name, exact: true }).isVisible(), names.includes(name), name)
    }
    await page.getByRole('button', { name: 'Alice', exact: true }).waitFor()
    await filter.click()
    await tag('同人').click()
    await option('不满足所选条件（非）').click()
    await visible('Bob')
    if (action === '切回或') {
      const any = option('满足任一条件（或）')
      assert.ok(await any.isEnabled())
      await any.click()
      return visible('Alice')
    }
    if (action === '菜单全部') await option('全部').click()
    if (action === '快捷全部') {
      await page.keyboard.press('Escape')
      await page.locator('.dsh-card-ui-pill').getByText('全部', { exact: true }).click()
    }
    if (action === '取消最后一项') await tag('同人').click()
    await visible('Alice', 'Bob')
    assert.equal(await filter.getAttribute('aria-label'), '按标签筛选：全部')
    if (action !== '取消最后一项') await filter.click()
    await tag('待玩').click()
    await visible('Bob')
  })
})

test('人物卡编辑遇到工作台修改：重新载入展示新值，明确重新应用才写入草稿', async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const card = { path: 'cards/test.json', name: '示例', description: '原值', fileRevision: 1, tags: [] }
  const writes = []
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'updateCard') {
      const args = route.request().postDataJSON()
      writes.push(args.expectedFileRevision)
      if (args.expectedFileRevision !== card.fileRevision) return route.fulfill({ json: { ok: false, errorCode: 'REVISION_CONFLICT', error: '内容已被修改' } })
      Object.assign(card, args.patch)
      card.fileRevision++
    }
    return route.fulfill({ json: { ok: true, card, cards: [card] } })
  })
  await openCardDetail(page, card.path)
  const fold = page.locator('.dsh-card-fold').first()
  await fold.locator('.dsh-card-fold-head').click()
  await fold.locator('.dsh-card-fold-text').dblclick()
  await fold.locator('textarea').fill('草稿')
  card.description = '工作台'
  card.fileRevision++
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', { detail: { kinds: ['cards'], source: 'coordination' } })))
  await page.getByText('这张人物卡在别处改过了').waitFor()
  assert.equal(await fold.locator('textarea').inputValue(), '草稿')
  await fold.locator('textarea').blur()
  await page.getByText('内容已被修改', { exact: false }).waitFor()
  await page.getByText('重新载入', { exact: true }).click()
  await fold.getByText('工作台', { exact: true }).waitFor()
  assert.equal(card.description, '工作台')
  await page.getByText('重新应用', { exact: true }).click()
  await fold.getByText('草稿', { exact: true }).waitFor()
  assert.deepEqual(writes, [1, 2])
  assert.equal(card.description, '草稿')
})

test('重命名人物卡同步修改底层文件名和 JSON 角色名称', async t => {
  const fileName = '示例卡文件.json'
  const cardPath = 'cards/' + fileName
  const characterName = '示例角色'
  const newName = '自定展示名'
  const renamedFileName = newName + '.json'
  const renamedPath = 'cards/' + renamedFileName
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
      assert.equal(args.path, card.path)
      return route.fulfill({ json: { ok: true, card } })
    }
    if (method === 'renameResource') {
      assert.equal(args.path, card.path)
      card.path = 'cards/' + args.name + '.json'
      return route.fulfill({ json: { ok: true, resource: { kind: 'card', path: card.path } } })
    }
    if (method === 'updateCard') {
      assert.equal(args.path, card.path)
      if (args.patch && typeof args.patch.name === 'string') card.name = args.patch.name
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
  assert.equal(await title.getAttribute('title'), renamedFileName)
  assert.equal(card.name, newName)
  assert.equal(card.path, renamedPath)
  const fileRenames = requests.filter(({ method }) => method === 'renameResource').map(({ args: { path, name } }) => ({ path, name }))
  assert.deepEqual(fileRenames, [{ path: cardPath, name: newName }])
  const cardUpdates = requests.filter(({ method }) => method === 'updateCard').map(({ args: { path, patch } }) => ({ path, patch }))
  assert.deepEqual(cardUpdates, [{ path: renamedPath, patch: { name: newName } }])
  const renames = requests.filter(({ method }) => method === 'organizeCards').map(({ args: { action, paths, displayName } }) => ({ action, paths, displayName }))
  assert.deepEqual(renames, [{ action: 'cards', paths: [renamedPath], displayName: '' }])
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

// A real picture of `width` × `height` made by the page's canvas (PNG, or JPEG / WebP by `type`).
const pagePicture = (page, width, height, type = 'image/png') => page.evaluate(async ([width, height, type]) => {
  const canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d')
  context.fillStyle = '#c33'; context.fillRect(0, 0, width, height); context.fillStyle = '#33c'; context.fillRect(0, 0, width / 2, height / 2)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.9))
  return [...new Uint8Array(await blob.arrayBuffer())]
}, [width, height, type]).then(bytes => Buffer.from(bytes))
// The pixel size of an uploaded cover (setCardCover's base64), decoded by the page.
const pictureSize = (page, base64) => page.evaluate(async base64 => {
  const bitmap = await createImageBitmap(await (await fetch('data:application/octet-stream;base64,' + base64)).blob())
  return [bitmap.width, bitmap.height]
}, base64)

test('封面右下角的上传：图片先进「调整封面」按 3:4 裁剪，确定才写入、取消不改，卡文件进入「更新人物卡」', async t => {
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
  await page.setViewportSize({ width: 1100, height: 850 })
  const pick = async (trigger, name, mimeType, buffer) => {
    const chooser = page.waitForEvent('filechooser')
    await trigger()
    await (await chooser).setFiles({ name, mimeType, buffer })
  }
  const framer = page.getByRole('dialog', { name: '调整封面', exact: true })
  const frame = framer.getByRole('group', { name: /调整图片/ })
  const ready = async () => { await framer.waitFor(); await framer.locator('img').evaluate(img => img.decode()); await framer.getByRole('button', { name: '使用这张', exact: true }).and(page.locator(':enabled')).waitFor() }
  const wide = await pagePicture(page, 300, 200), tall = await pagePicture(page, 150, 200, 'image/jpeg')
  // a wide picture: the frame is 3:4 (the library's cover shape) inside the stage, the picture around it still visible.
  await pick(() => upload.click(), '横图.png', 'image/png', wide)
  await ready()
  const [frameBox, stageBox] = await Promise.all([frame.boundingBox(), framer.locator('.ap-framer-stage').boundingBox()])
  assert.ok(Math.abs(frameBox.width / frameBox.height - 3 / 4) < 0.01, `the frame is 3:4 (${frameBox.width}×${frameBox.height})`)
  assert.ok(frameBox.width < stageBox.width && frameBox.height < stageBox.height, 'the frame leaves room for the picture around it')
  // Esc cancels: nothing is written, the cover stays.
  await page.keyboard.press('Escape')
  await framer.waitFor({ state: 'detached' })
  await pick(() => upload.click(), '横图.png', 'image/png', wide)
  await ready()
  await framer.getByRole('button', { name: '取消', exact: true }).click()
  await framer.waitFor({ state: 'detached' })
  assert.equal(covers.length, 0)
  // Enter uses the frame: the middle 3:4 of the picture at its own pixels.
  await pick(() => upload.click(), '横图.png', 'image/png', wide)
  await ready()
  await frame.focus()
  await page.keyboard.press('Enter')
  await framer.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.dsh-card-cover img')?.getAttribute('src').includes('&v='))
  assert.deepEqual(await pictureSize(page, covers[0].image), [150, 200])
  // already 3:4 and untouched: the file goes as it is; zoomed in with the slider: the smaller region is never enlarged.
  await pick(() => upload.click(), '竖图.jpg', 'image/jpeg', tall)
  await ready()
  await framer.getByRole('button', { name: '使用这张', exact: true }).click()
  await framer.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.dsh-card-cover img')?.getAttribute('src').endsWith('&v=2'))
  assert.ok(Buffer.from(covers[1].image, 'base64').equals(tall), 'an untouched 3:4 picture is uploaded as it is')
  await pick(() => upload.click(), '竖图.jpg', 'image/jpeg', tall)
  await ready()
  const zoom = framer.getByRole('slider', { name: '缩放', exact: true })
  await zoom.focus()
  await page.keyboard.press('End')
  assert.equal(await zoom.getAttribute('aria-valuetext'), '400%')
  await page.keyboard.press('Enter')
  await framer.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.dsh-card-cover img')?.getAttribute('src').endsWith('&v=3'))
  assert.deepEqual(await pictureSize(page, covers[2].image), [38, 50])
  assert.ok(images.some(search => search.endsWith('&v=3')), 'the new cover is fetched again')
  // card files open 更新人物卡 with the file already chosen, never the framer or the cover write.
  const dialog = page.getByRole('dialog', { name: '更新人物卡', exact: true })
  for (const [name, mimeType, buffer] of [['卡.png', 'image/png', cardPng], ['卡.json', 'application/json', Buffer.from('{"name":"示例角色"}')], ['卡.dshcard', 'application/zip', Buffer.from('PK\x03\x04')]]) {
    await pick(() => upload.click(), name, mimeType, buffer)
    await dialog.waitFor()
    await dialog.getByText(name + ' · ', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  assert.equal(await framer.count(), 0)
  assert.equal(covers.length, 3)
  // 人物卡库's card menu (right click on the tile): 上传封面… right after 重命名, the same flow.
  await page.getByRole('button', { name: '返回人物卡库', exact: true }).click()
  await page.getByRole('button', { name: card.name, exact: true }).click({ button: 'right' })
  const items = await page.getByRole('menuitem').allInnerTexts()
  assert.equal(items[items.indexOf('重命名') + 1], '上传封面…')
  await pick(() => page.getByRole('menuitem', { name: '上传封面…', exact: true }).click(), '横图.png', 'image/png', wide)
  await ready()
  await page.keyboard.press('Enter')
  await framer.waitFor({ state: 'detached' })
  await expectCovers(covers, 4)
  assert.equal(covers[3].path, card.path)
  assert.deepEqual(await pictureSize(page, covers[3].image), [150, 200])
  assert.deepEqual(errors, [])
})
async function expectCovers(covers, count) {
  for (let i = 0; i < 50 && covers.length < count; i++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(covers.length, count)
}test('人物卡文风参考在剧本下方，默认无参考，可选小说或沿用全局默认', async t => {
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

test('人物卡保存未完成时切换到另一张卡，迟到响应不会覆盖当前页面或错位重命名目标', async t => {
  const alice = { path: 'cards/Alice.json', name: 'Alice', first_mes: 'Hello from Alice', alternate_greetings: [], tags: [] }
  const bob = { path: 'cards/Bob.json', name: 'Bob', first_mes: 'Hello from Bob', alternate_greetings: [], tags: [] }
  let resolveAliceSave
  const aliceSaveGate = new Promise(resolve => { resolveAliceSave = resolve })
  let aliceSaveSeen
  const aliceSaveWait = new Promise(resolve => { aliceSaveSeen = resolve })
  const requests = []
  const errors = []

  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))

  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const args = route.request().postDataJSON() || {}
    requests.push({ method, args })
    if (method === 'listCards') return route.fulfill({ json: { ok: true, cards: [alice, bob] } })
    if (method === 'getCard') {
      const target = args.path === alice.path ? alice : bob
      return route.fulfill({ json: { ok: true, card: target } })
    }
    if (method === 'updateCard') {
      if (args.path === alice.path) {
        aliceSaveSeen()
        await aliceSaveGate
        return route.fulfill({ json: { ok: true, card: { ...alice, ...args.patch } } })
      }
      return route.fulfill({ json: { ok: true, card: { ...bob, ...args.patch } } })
    }
    if (method === 'renameResource') {
      const nextPath = 'cards/' + args.name + '.json'
      if (args.path === bob.path) bob.path = nextPath
      return route.fulfill({ json: { ok: true, resource: { kind: 'card', path: nextPath } } })
    }
    if (method === 'organizeCards') {
      return route.fulfill({ json: { ok: true, groups: [] } })
    }
    return route.fulfill({ json: { ok: true } })
  })

  await openCardDetail(page, alice.path)
  await page.locator('.dsh-card-detail .dsh-card-name').filter({ hasText: 'Alice' }).waitFor()
  await page.locator('.dsh-card-fold-head', { hasText: '开场白' }).click()
  await page.getByRole('button', { name: '编辑开场白', exact: true }).click()
  const greetingInput = page.locator('.dsh-card-fold-body textarea')
  await greetingInput.fill('Alice edited')
  await greetingInput.blur()
  await aliceSaveWait

  // 立即返回列表并切换到 Bob
  await page.getByRole('button', { name: '返回人物卡库', exact: true }).click()
  await page.getByRole('button', { name: 'Bob', exact: true }).click()
  await page.locator('.dsh-card-detail .dsh-card-name').filter({ hasText: 'Bob' }).waitFor()

  // 放行 Alice 的迟到保存响应：页面应仍显示 Bob，重命名应针对 Bob
  resolveAliceSave()
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(await page.locator('.dsh-card-detail .dsh-card-name-text').innerText(), 'Bob')

  await page.locator('.dsh-card-fold-head', { hasText: '开场白' }).click()
  assert.equal(await page.locator('.dsh-card-fold-text').innerText(), 'Hello from Bob')

  await page.getByRole('button', { name: '重命名', exact: true }).click()
  const renameDialog = page.getByRole('dialog', { name: '重命名人物卡', exact: true })
  const renameInput = renameDialog.getByRole('textbox')
  assert.equal(await renameInput.inputValue(), 'Bob')
  await renameInput.fill('Bob Renamed')
  const renamed = page.waitForResponse(resp => resp.url().endsWith('/organizeCards'))
  await renameInput.press('Enter')
  await renamed
  const renameCall = requests.find(r => r.method === 'renameResource')
  assert.deepEqual({ path: renameCall.args.path, name: renameCall.args.name }, { path: 'cards/Bob.json', name: 'Bob Renamed' })
  const updateNameCall = requests.find(r => r.method === 'updateCard' && r.args.path === 'cards/Bob Renamed.json')
  assert.deepEqual(updateNameCall.args.patch, { name: 'Bob Renamed' })
  const orgCall = requests.find(r => r.method === 'organizeCards')
  assert.deepEqual(orgCall.args.paths, ['cards/Bob Renamed.json'])
  assert.equal(orgCall.args.displayName, '')
  assert.deepEqual(errors, [])
})

for (const reopen of [false, true]) test(reopen ? '保存期间退出并重开同一人物卡，读取和后续编辑等待上次写入' : '快速连续编辑两条备选开场白不会丢失前一次修改', async t => {
  let stored = { path: 'cards/multi.json', name: '多开场白', first_mes: 'Main', alternate_greetings: ['Hi', 'Hello'], tags: [] }
  let releaseFirst
  const firstGate = new Promise(resolve => { releaseFirst = resolve })
  let signalFirstSeen
  const firstSeen = new Promise(resolve => { signalFirstSeen = resolve })
  const updatePayloads = []
  const errors = []

  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))

  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const args = route.request().postDataJSON() || {}
    if (method === 'listCards') return route.fulfill({ json: { ok: true, cards: [stored] } })
    if (method === 'getCard') return route.fulfill({ json: { ok: true, card: stored } })
    if (method === 'updateCard') {
      updatePayloads.push(args.patch.alternate_greetings)
      if (updatePayloads.length === 1) {
        signalFirstSeen()
        await firstGate
      }
      stored = { ...stored, ...args.patch }
      return route.fulfill({ json: { ok: true, card: stored } })
    }
    return route.fulfill({ json: { ok: true } })
  })

  await openCardDetail(page, stored.path)
  await page.locator('.dsh-card-fold-head', { hasText: '备选 1' }).click()
  await page.locator('.dsh-card-fold-head', { hasText: '备选 2' }).click()

  // 编辑第一条并触发保存（保持第一条保存请求在途）
  await page.getByRole('button', { name: '编辑备选 1', exact: true }).click()
  const fold1 = page.locator('.dsh-card-fold').filter({ has: page.locator('.dsh-card-fold-label', { hasText: '备选 1' }) })
  await fold1.locator('textarea').fill('FIRST')
  await fold1.locator('textarea').blur()
  await firstSeen

  if (reopen) {
    await page.getByRole('button', { name: '返回人物卡库', exact: true }).click()
    await page.getByRole('button', { name: stored.name, exact: true }).click()
    await page.getByRole('button', { name: '← 返回人物卡库', exact: true }).waitFor()
    const read = page.waitForResponse(resp => resp.url().endsWith('/getCard'))
    releaseFirst()
    assert.deepEqual((await (await read).json()).card.alternate_greetings, ['FIRST', 'Hello'])
    for (const label of ['备选 1', '备选 2']) await page.locator('.dsh-card-fold-head', { hasText: label }).click()
  }

  await page.getByRole('button', { name: '编辑备选 2', exact: true }).click()
  const fold2 = page.locator('.dsh-card-fold').filter({ has: page.locator('.dsh-card-fold-label', { hasText: '备选 2' }) })
  await fold2.locator('textarea').fill('SECOND')
  const secondDone = page.waitForResponse(resp => resp.url().endsWith('/updateCard') && updatePayloads.length >= 2)
  await fold2.locator('textarea').blur()

  // 放行第一条保存，等待两条保存均完成
  if (!reopen) releaseFirst()
  await secondDone
  await fold2.locator('.dsh-card-fold-text', { hasText: 'SECOND' }).waitFor()

  assert.deepEqual(updatePayloads, [['FIRST', 'Hello'], ['FIRST', 'SECOND']])
  assert.deepEqual(stored.alternate_greetings, ['FIRST', 'SECOND'])
  assert.equal(await fold1.locator('.dsh-card-fold-text').innerText(), 'FIRST')
  assert.equal(await fold2.locator('.dsh-card-fold-text').innerText(), 'SECOND')
  assert.deepEqual(errors, [])
})
