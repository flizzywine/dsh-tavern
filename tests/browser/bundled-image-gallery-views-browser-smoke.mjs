// 画廊 UI 的浏览器回归：视图切换、缩略图和直接删除。
// 运行：node tests/browser/bundled-image-gallery-views-browser-smoke.mjs
//
// 这里验的是「渲染出来的东西」而不是源码里写了什么：
//   - 游玩画廊、卡片画廊和收藏可切换，工具栏按钮有图标和无障碍名称。
//   - 宿主有按钮最小宽度时，展开缩略图也不会横向超出面板。
//   - 卡片和游玩画廊支持长按删除，旧回收记录不受影响。
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright'
import {browserReactScript} from '../fixtures/browser-react.mjs'
import {DEFAULT_MODULAR_TEMPLATE} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import {listTemplateModules} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/template-modules.js'

const source = await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/client.js', import.meta.url), 'utf8')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==', 'base64')
const clone = value => JSON.parse(JSON.stringify(value))
// 懒加载的图刚插进页面、还没开始请求时，decode() 会直接报 EncodingError：先等它载入再解码。
const imageLoaded = img => (img.complete ? Promise.resolve() : new Promise((resolve, reject) => {
  img.addEventListener('load', resolve, {once: true}); img.addEventListener('error', reject, {once: true})
})).then(() => img.decode())

const state = {
  config: {
    promptSystem: 'worldbook', imageEnabled: true, imageBackend: 'openai', activeImageChannel: 'test',
    imageDisplayPosition: 'inline', imageDisplayWidth: 0, promptDefaultEditable: true,
    promptWorkbench: true, promptWorkbenchDraw: true, promptDefault: clone(DEFAULT_MODULAR_TEMPLATE),
    promptPresets: [], promptPresetLibrary: [], promptEntries: [], promptEntryLimit: 1000, promptPresetLimit: 200,
    promptRevision: '1', promptModuleTypes: listTemplateModules(),
    imageChannels: [{id: 'test', provider: 'openai', name: '本地验证', model: 'test', options: {}}],
  },
  definitions: {revision: '1', characters: [
    {id: 'portrait-a', name: '测试角色甲', referenceImage: {id: 'a'.repeat(64)}},
    {id: 'portrait-b', name: '测试角色乙', referenceImage: {id: 'b'.repeat(64)}},
  ], outfits: []},
  outfits: [], workflows: [], tasks: [
    {id: 'recent-image-task', kind: '规划', label: '最新配图', state: 'failed', startedAt: 1700000100000, finishedAt: 1700000102000, error: '渠道繁忙'},
    {id: 'older-image-task', kind: '规划', label: '旧配图', state: 'running', startedAt: 1700000000000},
  ],
  imageProviders: [{id: 'openai', label: 'OpenAI 兼容'}],
  worldbookFormat: 'natural', worldbookBooks: [],
}

const playJobs = [
  {id: 'play-a', state: 'done', source: 'play', hasImage: true, label: '历史图片', size: '832x1216', favorite: false, trashedAt: null, gameId: 'g1', completedAt: 1700000000000, prompt: 'play positive', negative: 'play negative'},
  {id: 'play-b', state: 'done', source: 'play', hasImage: true, label: '收藏的图', size: '1024x1024', favorite: true, trashedAt: null, gameId: 'g1', completedAt: 1700000100000, prompt: 'fav positive', negative: ''},
  {id: 'play-c', state: 'done', source: 'play', hasImage: true, label: '删掉的图', size: '512x768', favorite: false, trashedAt: 1700000200000, gameId: 'g2', completedAt: 1700000200000, prompt: 'trashed positive', negative: ''},
  {id: 'play-d', state: 'done', source: 'play', hasImage: true, label: '同卡新对话', gameId: 'g3', completedAt: 1700000220000},
  {id: 'play-e', state: 'done', source: 'play', hasImage: true, label: '另一张角色卡', gameId: 'g4', completedAt: 1700000240000},
  {id: 'play-f', state: 'done', source: 'play', hasImage: true, label: '未归属图片', completedAt: 1700000050000},
]
const cardItems = [
  {id: 'card-a', jobId: 'card-a-job', file: 'a.png', at: 1700000300000, session: 's1', prompt: 'card positive', negative: 'card negative', preset: '默认画风', channel: 'openai', size: '832x1216', seed: 7, favorite: false, trashedAt: null, url: '/dsh-tavern-gen/img/a.png'},
  {id: 'card-b', file: 'b.png', at: 1700000400000, session: 's1', prompt: 'favorite card', negative: '', preset: '伪3D', channel: 'openai', size: '1024x1024', seed: 8, favorite: true, trashedAt: null, url: '/dsh-tavern-gen/img/b.png'},
  {id: 'card-c', file: 'c.png', at: 1700000500000, session: 's2', prompt: 'trashed card', negative: '', preset: '默认画风', channel: 'openai', size: '512x768', seed: 9, favorite: false, trashedAt: 1700000600000, url: '/dsh-tavern-gen/img/c.png'},
  {id: 'card-d', file: 'd.png', at: 1700000550000, session: 's1', prompt: 'AnotherCardPrompt'.repeat(750), negative: '', preset: '默认画风', channel: 'openai', size: '1216x832', seed: 10, favorite: false, url: '/dsh-tavern-gen/img/d.png'},
]
const cardWrites = [], deletes = []
const playVisible = mode => item => !item.trashedAt && (mode !== 'favorite' || item.favorite === true)
const applyOperation = (item, operation) => {
  item.favorite = operation === 'favorite'
  return item
}

const executablePath = [process.env.DSH_BROWSER_EXECUTABLE, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(path => path && existsSync(path)) || chromium.executablePath()
const browser = await chromium.launch({headless: true, executablePath})
async function mountGallery(viewport, mobile = false, unavailableCardFile = '') {
  const page = await browser.newPage({viewport, isMobile: mobile, hasTouch: mobile})
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const reply = (route, value) => route.fulfill({contentType: 'application/json', body: JSON.stringify(value)})
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/plugins/dsh-tavern-image', '')
    const method = route.request().method()
    if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>button{min-width:140px;padding:16px;border:2px solid transparent}</style><div id="root" style="box-sizing:border-box;width:' + (mobile ? '100%' : '1040px') + ';padding:20px"></div>'})
    if (url.pathname.startsWith('/dsh-tavern-gen/img/') || path === '/reference-image') {
      if (url.pathname.endsWith('/' + unavailableCardFile)) return route.fulfill({status: 404, body: 'missing'})
      const wide = url.pathname.endsWith('/d.png')
      return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + (wide ? '1200' : '620') +
        '" height="' + (wide ? '620' : '1100') + '"><rect width="100%" height="100%" fill="' + (wide ? '#c3775d' : '#54918a') +
        '"/><circle cx="50%" cy="45%" r="24%" fill="#f6eddf"/></svg>'})
    }
    if (path === '/jobs') {
      if (url.searchParams.get('image') === '1') return route.fulfill({contentType: 'image/png', body: png})
      if (url.searchParams.get('id') === 'card-a-job') return reply(route, {ok: true, job: {
        submittedCharacters: [{prompt: 'green coat', centers: '0.25,0.5', uc: 'wrong outfit'}],
      }})
      const job = playJobs.find(item => item.id === url.searchParams.get('id'))
      return reply(route, {ok: true, job: job ?? null})
    }
    if (path === '/history' && url.searchParams.get('view') === 'versions') {
      const id = url.searchParams.get('id')
      const versions = id === 'play-a' ? [{id}, {id: 'play-b', parentJobId: id}] : [{id}]
      return reply(route, {ok: true, versions})
    }
    if (path === '/history') return reply(route, {ok: true, jobs: playJobs.filter(playVisible(url.searchParams.get('gallery') || '')).map(clone)})
    if (path === '/gallery-delete' && method === 'POST') {
      const request = route.request().postDataJSON()
      deletes.push({source: 'play', request})
      return reply(route, {ok: true, deleted: [], failed: [{id: 'play-b', error: '图片占用中'}]})
    }
    if (url.pathname === '/dsh-tavern-gen/api/gallery') return reply(route, {ok: true, items: cardItems.map(clone)})
    if (url.pathname === '/dsh-tavern-gen/api/gallery-item' && method === 'POST') {
      const body = route.request().postDataJSON()
      cardWrites.push(clone(body))
      const item = cardItems.find(entry => entry.id === body.id)
      return reply(route, {ok: true, item: clone(applyOperation(item, body.operation))})
    }
    if (url.pathname === '/dsh-tavern-gen/api/gallery-delete' && method === 'POST') {
      deletes.push({source: 'card', request: route.request().postDataJSON()})
      cardItems.splice(cardItems.findIndex(item => item.id === 'card-a'), 1)
      return reply(route, {ok: true, deleted: ['card-a'], failed: []})
    }
    if (url.pathname === '/dsh-tavern-gen/api/tools-enabled') return reply(route, {ok: true, enabled: false})
    if (path === '/cards') return reply(route, {ok: true, current: '', cards: [
      {path: 'cards/12abcde34567.json', title: '海岸散步'},
      {path: 'cards/station.json', title: '车站来信'},
    ]})
    if (path === '/state') return reply(route, clone(state))
    if (path === '/runtime') return reply(route, {ok: true, tasks: state.tasks})
    if (path === '/task-log' && url.searchParams.get('id') === 'recent-image-task') {
      return reply(route, {ok: true, log: {id: 'recent-image-task', state: 'failed', error: '渠道繁忙'}})
    }
    return reply(route, {ok: true})
  })

  await page.goto('http://image-gallery.test/')
  await page.addScriptTag({content: await browserReactScript()})
  await page.addScriptTag({content: 'window.__ModuleLoader__={load(spec){window.__plugin=spec.factory(name=>modules[name])}};'})
  await page.addScriptTag({content: source})
  await page.evaluate(() => {
    let Settings, Overlay
    const games = {
      g1: {title: '出发', cardName: '海岸散步', cardPath: 'cards/12abcde34567.json'},
      g3: {title: '返程', cardName: '海岸散步', cardPath: 'cards/12abcde34567.json'},
      g4: {title: '等车', cardName: '车站来信', cardPath: 'cards/station.json'},
      s1: {title: '画风工作台', cardName: '海岸散步', cardPath: 'cards/12abcde34567.json'},
    }
    window.__plugin.apply({slots: {inject(name, install) { return install() }, register(spec, component) {
      if (spec.name === 'settings.section') Settings = component
      if (spec.id === 'dsh-tavern-image-overlay') Overlay = component
      return () => {}
    }}, inject() {}, get(name) {
      if (name === 'tavernUi') return {
        getCurrentGameId: () => 'g1',
        getGames: async ids => Object.fromEntries(ids.filter(id => games[id]).map(id => [id, games[id]])),
      }
    }})
    const h = modules.react.createElement
    modules['react-dom/client'].createRoot(document.querySelector('#root')).render(h(modules.react.Fragment, null, h(Settings), h(Overlay)))
  })
  await page.getByLabel('生图渠道', {exact: true}).waitFor()
  return {page, errors}
}

try {
  // DSH NEXT can import the client from a renderer without an HTTP origin.
  const desktopBoot = await browser.newPage()
  try {
    await desktopBoot.addScriptTag({content: await browserReactScript()})
    await desktopBoot.addScriptTag({content: 'window.__ModuleLoader__={load(spec){window.__plugin=spec.factory(name=>modules[name])}};'})
    await desktopBoot.addScriptTag({content: source})
    assert.equal(await desktopBoot.evaluate(() => typeof window.__plugin?.apply), 'function')
  } finally {
    await desktopBoot.close()
  }
  const {page: recovery, errors: recoveryErrors} = await mountGallery({width: 1050, height: 780}, false, 'a.png')
  await recovery.getByRole('button', {name: '画廊', exact: true}).click()
  await recovery.getByRole('button', {name: '卡片画廊', exact: true}).click()
  const recoveredTile = recovery.locator('[data-gallery-key="card:card-a"]')
  await recoveredTile.scrollIntoViewIfNeeded()
  await recovery.waitForFunction(() => {
    const image = document.querySelector('[data-gallery-key="card:card-a"] img')
    return image?.currentSrc.includes('id=card-a-job') && image.naturalWidth > 0
  })
  await recoveredTile.getByRole('button', {name: /^查看大图/}).click()
  await recovery.waitForFunction(() => {
    const image = document.querySelector('dialog[open] .dti-viewer-picture')
    return image?.currentSrc.includes('id=card-a-job') && image.naturalWidth > 0
  })
  assert.deepEqual(recoveryErrors, [])
  await recovery.close()
  const {page, errors} = await mountGallery({width: 1280, height: 1200})
  await page.locator('summary').filter({hasText: '任务记录'}).click()
  const taskLog = page.getByRole('button', {name: '导出任务日志'})
  assert.equal(await taskLog.count(), 1)
  assert.match(await taskLog.locator('..').innerText(), /最新配图.*渠道繁忙/)
  const [download] = await Promise.all([page.waitForEvent('download'), taskLog.click()])
  assert.equal(download.suggestedFilename(), 'dsh-image-task-recent-image-task.json')
  assert.equal(JSON.parse(await readFile(await download.path(), 'utf8')).error, '渠道繁忙')
  await page.getByRole('button', {name: '画廊', exact: true}).click()

  for (const name of ['游玩画廊', '卡片画廊', '收藏']) {
    assert.equal(await page.getByRole('button', {name, exact: true}).count(), 1, `${name} 应当是一级页签`)
  }
  assert.equal(await page.getByRole('button', {name: '回收站', exact: true}).count(), 0)
  const toolbar = page.getByRole('group', {name: '画廊操作'})
  await toolbar.getByRole('button', {name: '批量选择'}).click()
  await page.getByRole('group', {name: '批量操作'}).getByRole('button', {name: '全选', exact: true}).waitFor()
  await toolbar.getByRole('button', {name: '退出批量'}).click()
  const viewSwitch = page.getByRole('group', {name: '画廊视图', exact: true})
  await viewSwitch.getByRole('button', {name: '收藏'}).hover()
  assert.equal(await viewSwitch.evaluate(group => getComputedStyle(group).getPropertyValue('--dti-gallery-hover').trim()), '2')
  assert.equal(await viewSwitch.getByRole('button', {name: '游玩画廊'}).getAttribute('aria-pressed'), 'true', '悬停只移动滑块')

  // 当前视图已经说明来源，摘要只显示结果数量。
  const title = page.locator('[data-gallery-title]')
  await page.getByText('5 张图片', {exact: true}).waitFor()
  const actions = page.getByRole('group', {name: '画廊操作', exact: true})
  for (const action of ['refresh', 'preview-all', 'select']) {
    const control = actions.locator(`[data-gallery-action="${action}"]`)
    await control.locator('svg').waitFor()
    assert.equal(await control.getAttribute('title'), await control.getAttribute('aria-label'))
  }

  // 所有对话与未归属图片共用一个按时间排序的瀑布流。
  const masonry = page.locator('.dti-gallery .dti-masonry')
  assert.equal(await masonry.count(), 1)
  assert.equal(await page.locator('[data-gallery-group]').count(), 0)
  const imageKeys = () => masonry.locator('[data-gallery-key]').evaluateAll(tiles => tiles.map(tile => tile.dataset.galleryKey))
  assert.deepEqual(await imageKeys(), ['play:play-e', 'play:play-d', 'play:play-b', 'play:play-f', 'play:play-a'])
  await page.locator('[data-gallery-key="play:play-a"]').getByRole('button', { name: /^查看大图/ }).click()
  const versions = page.locator('dialog.dti-image-viewer[open]')
  await versions.getByRole('button', { name: '下一个版本' }).click()
  await versions.locator('.dti-viewer-picture[src*="play-b"]').waitFor()
  await versions.getByRole('button', { name: '上一个版本' }).click()
  await versions.locator('.dti-viewer-picture[src*="play-a"]').waitFor()
  await versions.getByRole('button', { name: '关闭', exact: true }).click()
  await versions.waitFor({ state: 'hidden' })
  const filters = page.getByRole('group', {name: '画廊筛选'})
  const cardFilter = filters.getByRole('combobox', {name: '卡片', exact: true})
  const conversationFilter = filters.getByRole('combobox', {name: '对话', exact: true})
  await cardFilter.selectOption({label: '海岸散步'})
  assert.deepEqual(await conversationFilter.locator('option').allTextContents(), ['全部对话', '返程', '出发'])
  await conversationFilter.selectOption({label: '返程'})
  assert.deepEqual(await imageKeys(), ['play:play-d'])
  await toolbar.getByRole('button', {name: '批量选择'}).click()
  await page.getByRole('group', {name: '批量操作'}).getByRole('button', {name: '全选', exact: true}).click()
  assert.equal(await page.getByLabel('已选图片数').textContent(), '1')
  await cardFilter.selectOption({label: '车站来信'})
  assert.equal(await conversationFilter.inputValue(), '')
  assert.equal(await page.getByRole('group', {name: '批量操作'}).count(), 0)
  assert.deepEqual(await conversationFilter.locator('option').allTextContents(), ['全部对话', '等车'])

  // 卡片画廊：图块结构和游玩画廊一致。
  await page.getByRole('button', {name: '卡片画廊', exact: true}).click()
  await page.locator('[data-gallery-key="card:card-a"]').waitFor()
  assert.equal(await page.locator('[data-gallery-key="card:card-c"]').count(), 0, '回收站里的图不出现在卡片画廊')
  assert.equal(await title.innerText(), '3 张图片')
  const tile = page.locator('[data-gallery-key="card:card-a"]')
  await masonry.waitFor()
  assert.equal(await masonry.locator('[data-gallery-key]').count(), 3)
  await page.waitForFunction(() => document.querySelector('.dti-gallery .dti-masonry > div')?.style.gridRowEnd.startsWith('span '))
  await tile.getByRole('img').evaluate(imageLoaded)
  const tileLayout = () => masonry.locator(':scope > div').evaluateAll(cells => cells.map(cell => [cell.offsetLeft, cell.offsetTop, cell.offsetWidth]))
  const beforeHover = await tileLayout()
  await tile.getByRole('img').hover()
  await expectTileScale(tile, 1.32)
  const compressed = masonry.locator('article[data-pressure-shifted]:not([data-pressure-active])')
  assert.ok(await compressed.evaluateAll(tiles => tiles.some(tile => parseFloat(getComputedStyle(tile).scale) < 0.98)),
    'adjacent tiles compress while the hovered image expands')
  await tile.locator('footer').waitFor()
  await expectFooterBelowImage(tile)
  assert.deepEqual(await tileLayout(), beforeHover, '放大保持瀑布流的原始布局')
  if (process.env.DSH_GALLERY_SNAPSHOT_DIR) await page.screenshot({ path: process.env.DSH_GALLERY_SNAPSHOT_DIR + '/masonry-hover.png' })
  const neighborKey = await compressed.first().getAttribute('data-gallery-key')
  const neighborTile = masonry.locator('[data-gallery-key="' + neighborKey + '"]')
  await neighborTile.locator('img').hover()
  assert.equal(await neighborTile.getAttribute('data-pressure-active'), '')
  await tile.locator('img').hover()
  await expectTileScale(tile, 1.32)
  await tile.getByRole('button', { name: /^查看大图/ }).click()
  const viewer = page.locator('dialog.dti-image-viewer[open]')
  await viewer.waitFor()
  await viewer.getByRole('heading', { name: '历史图片', exact: true }).waitFor()
  const previousButton = viewer.getByRole('button', { name: '上一张', exact: true })
  const nextButton = viewer.getByRole('button', { name: '下一张', exact: true })
  const picture = viewer.locator('.dti-viewer-picture')
  // 换图后等新图载入、切换按钮摆定再点：宽图会把两侧按钮换到底栏，点旧位置的按钮会扑空。
  const settleViewer = () => picture.evaluate(img => img.decode().then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
  await picture.evaluate(img => img.decode())
  await picture.evaluate(img => Promise.all(img.getAnimations().map(animation => animation.finished.catch(() => {}))))
  const [main, previous, nextBox] = await Promise.all([picture.boundingBox(), previousButton.boundingBox(), nextButton.boundingBox()])
  assert.ok(Math.abs(main.x - previous.x - previous.width - 8) < 2, '上一张贴主图左侧')
  assert.ok(Math.abs(nextBox.x - main.x - main.width - 8) < 2, '下一张贴主图右侧')
  assert.ok(Math.abs(previous.y + previous.height / 2 - main.y - main.height / 2) < 2)
  assert.equal(previous.width, 44)
  if (process.env.DSH_GALLERY_SNAPSHOT_DIR) await viewer.screenshot({ path: process.env.DSH_GALLERY_SNAPSHOT_DIR + '/viewer-aligned-desktop.png' })
  const position = viewer.getByLabel('当前图片')
  const initial = await position.innerText()
  const next = Number.parseInt(initial) % 3 + 1
  await viewer.getByRole('button', { name: '下一张', exact: true }).click()
  assert.equal(await position.innerText(), next + ' / 3')
  await settleViewer()
  assert.ok(!((await picture.getAttribute('alt')) || '').includes('AnotherCardPrompt'))
  assert.ok(await viewer.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth))
  await viewer.getByRole('button', { name: '上一张', exact: true }).click()
  assert.equal(await position.innerText(), initial)
  await viewer.getByRole('button', { name: '关闭', exact: true }).click()
  await viewer.waitFor({ state: 'hidden' })
  await title.click()
  await tile.locator('footer').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 375, height: 812 })
  await tile.getByRole('button', { name: /^查看大图/ }).click()
  await viewer.waitFor()
  assert.equal(await picture.evaluate(img => getComputedStyle(img).objectFit), 'contain')
  await viewer.locator('[data-neighbors=bottom]').waitFor()
  assert.equal(await viewer.locator('.dti-viewer-neighbor:visible').count(), 0, '窄屏不把缩略图和箭头压在主图上')
  await viewer.getByRole('group', { name: '切换图片', exact: true }).getByRole('button', { name: '上一张', exact: true }).waitFor()
  assert.equal(await nextButton.isVisible(), true)
  if (process.env.DSH_GALLERY_SNAPSHOT_DIR) {
    await viewer.evaluate(async dialog => {
      await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
    })
    await viewer.screenshot({ path: process.env.DSH_GALLERY_SNAPSHOT_DIR + '/viewer-aligned-mobile.png' })
  }
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1100, height: 800 })
  await tile.getByRole('img').hover()
  assert.equal(await tile.getByRole('button').count(), 4, '图卡显示预览、收藏、删除和更多操作')
  const more = tile.getByRole('button', {name: /^图片操作/})
  await more.scrollIntoViewIfNeeded()
  await more.press('Enter')
  const tileActions = tile.getByRole('group', {name: /^图片操作/})
  await tileActions.waitFor()
  await page.waitForFunction(() => {
    const menu = document.querySelector('.dti-gallery-menu:popover-open')
    if (!menu) return false
    const boundary = menu.getBoundingClientRect()
    const button = menu.previousElementSibling.getBoundingClientRect()
    const gap = Math.min(Math.abs(boundary.top - button.bottom), Math.abs(button.top - boundary.bottom))
    return gap < 10 && boundary.right > button.left && boundary.left < button.right &&
      boundary.top >= 0 && boundary.bottom <= innerHeight
  }, null, {timeout: 3000})
  await tile.getByRole('button', {name: /^查看提示词/}).click()
  const prompt = page.getByRole('dialog', {name: '图片提示词详情'})
  assert.match(await prompt.getByLabel('完整正面提示词').inputValue(), /^card positive[\s\S]*角色 1（位置 0.25,0.5）\ngreen coat$/)
  await prompt.getByRole('button', {name: '负面提示词'}).click()
  assert.match(await prompt.getByLabel('完整负面提示词').inputValue(), /^card negative[\s\S]*wrong outfit$/)
  await page.keyboard.press('Escape')
  await prompt.waitFor({state: 'hidden'})

  // 点按不能删除，按住后直接走卡片画廊接口。
  await tile.getByRole('img').hover()
  await tile.locator('button[aria-label^="收藏"]').click()
  await page.waitForFunction(() => !document.querySelector('[data-gallery-key="card:card-a"] button[aria-label^="收藏"]'))
  assert.deepEqual(cardWrites.at(-1), {id: 'card-a', operation: 'favorite'})
  const deleteCard = tile.getByRole('button', {name: /^删除/})
  await deleteCard.click()
  assert.deepEqual(deletes, [])
  assert.equal(await page.getByRole('dialog', {name: '确认删除图片'}).count(), 0)
  await tile.getByRole('img').hover()
  await deleteCard.hover()
  await page.mouse.down()
  await page.waitForFunction(() => document.querySelector('[data-gallery-key="card:card-a"] [data-holding]'))
  await page.waitForFunction(() => !document.querySelector('[data-gallery-key="card:card-a"]'))
  await page.mouse.up()
  assert.deepEqual(deletes, [{source: 'card', request: {ids: ['card-a'], direct: true}}])

  // 收藏视图：两个来源的收藏图一起出现。
  await page.getByRole('button', {name: '收藏', exact: true}).click()
  await page.locator('[data-gallery-key="play:play-b"]').waitFor()
  assert.equal(await page.locator('[data-gallery-key="card:card-b"]').count(), 1, '卡片画廊的收藏也要出现在收藏里')
  assert.equal(await title.innerText(), '2 张图片')
  assert.equal(await masonry.count(), 1)
  assert.deepEqual(await imageKeys(), ['card:card-b', 'play:play-b'])

  const playFavorite = page.locator('[data-gallery-key="play:play-b"]')
  await playFavorite.getByRole('img').hover()
  const deleteFavorite = playFavorite.getByRole('button', {name: /^删除/})
  await deleteFavorite.focus()
  await page.keyboard.down('Space')
  await page.getByText('已删除 0 张图，1 张删除失败：图片占用中', {exact: true}).waitFor()
  await page.keyboard.up('Space')
  assert.deepEqual(deletes.at(-1), {source: 'play', request: {ids: ['play-b'], direct: true}})
  await playFavorite.waitFor()
  assert.ok(cardItems.find(item => item.id === 'card-c'))

  await page.getByRole('button', { name: '人物与服装', exact: true }).click()
  const rosterFilter = page.getByRole('combobox', {name: '按卡筛选人物'})
  await rosterFilter.locator('option').filter({hasText: '当前卡 · 海岸散步'}).waitFor({state: 'attached'})
  assert.equal(await rosterFilter.inputValue(), 'cards/12abcde34567.json')
  const rosterSearch = page.getByRole('searchbox', {name: '搜索角色'})
  await rosterSearch.fill('乙')
  assert.equal(await page.getByRole('button', {name: '打开角色编辑 测试角色甲'}).count(), 0)
  await rosterSearch.clear()
  const portrait = page.getByRole('button', { name: '打开角色编辑 测试角色甲' })
  const portraitImage = portrait.locator('img')
  await portraitImage.evaluate(imageLoaded)
  await portraitImage.hover()
  await expectTileScale(portrait.locator('..'), 1.18)
  // The roster tile has no footer or separate edit button: its caption sits inside the one card button.
  const [portraitPhoto, portraitCaption] = await Promise.all([portraitImage.boundingBox(), portrait.locator('.dti-roster-tile-caption').boundingBox()])
  assert.ok(portraitPhoto && portraitCaption && portraitCaption.y >= portraitPhoto.y + portraitPhoto.height - 1, '角色名位于图片下方')
  assert.equal(await portrait.getAttribute('aria-pressed'), null)
  await portrait.click()
  await page.getByLabel('角色管理', { exact: true }).waitFor()
  assert.equal(await viewer.count(), 0)

  assert.deepEqual(errors, [], '页面不应该有未捕获的报错')
  playJobs.push(...Array.from({length: 50}, (_, index) => ({
    id: 'mobile-' + index, state: 'done', source: 'play', hasImage: true,
    label: '手机测试图 ' + index, gameId: 'g1', completedAt: 1800000000000 - index,
  })))
  const {page: phone, errors: phoneErrors} = await mountGallery({width: 375, height: 812}, true)
  const phoneViewer = phone.locator('dialog.dti-image-viewer[open]')
  const tapTile = async preview => {
    await preview.locator('img').evaluate(imageLoaded)
    const tile = preview.locator('..')
    await expectFooterBelowImage(tile)
    await preview.tap()
    await phoneViewer.waitFor()
    const main = phoneViewer.locator('.dti-viewer-picture')
    await main.evaluate(img => img.decode())
    const box = await main.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 375, '竖图完整留在屏幕内')
    await phoneViewer.getByRole('button', {name: '下一张', exact: true}).tap()
    await phoneViewer.getByRole('button', {name: '关闭', exact: true}).tap()
    await phoneViewer.waitFor({state: 'hidden'})
  }
  await phone.getByRole('button', {name: '画廊', exact: true}).tap()
  const phoneGrid = phone.locator('.dti-gallery .dti-masonry')
  await phoneGrid.locator('[data-gallery-key="play:mobile-0"]').waitFor()
  assert.equal(await phoneGrid.locator('[data-gallery-key]').count(), 48)
  await phone.getByRole('button', {name: '加载更多', exact: true}).scrollIntoViewIfNeeded()
  await phoneGrid.locator('[data-gallery-key="play:mobile-48"]').waitFor()
  assert.equal(await phoneGrid.count(), 1)
  assert.equal(await phoneGrid.locator('[data-gallery-key="play:mobile-0"]').count(), 1, '加载下一批后保留原图和瀑布流')
  await phone.getByRole('button', {name: '卡片画廊', exact: true}).tap()
  await tapTile(phone.locator('[data-gallery-key="card:card-b"]').getByRole('button', {name: /^查看大图/}))
  await phone.getByRole('button', {name: '人物与服装', exact: true}).tap()
  await phone.getByRole('button', {name: '打开角色编辑 测试角色甲'}).tap()
  await phone.getByLabel('角色管理', { exact: true }).waitFor()
  assert.equal(await phoneViewer.count(), 0)
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '手机设置没有横向溢出')
  assert.deepEqual(phoneErrors, [])
  console.log('gallery views browser smoke: desktop and touch phone ok')
} finally {
  await browser.close()
}

async function expectFooterBelowImage(tile) {
  const [photo, footer] = await Promise.all([tile.locator('img').boundingBox(), tile.locator('footer').boundingBox()])
  assert.ok(photo && footer && footer.y >= photo.y + photo.height - 1, '操作栏位于图片下方')
}

async function expectTileScale(tile, expected) {
  await tile.evaluate(async (node, scale) => {
    await new Promise(resolve => requestAnimationFrame(resolve))
    await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {})))
    if (Math.abs(parseFloat(getComputedStyle(node).scale) - scale) > 0.01) throw new Error('缩略图没有按预期放大')
  }, expected)
}
