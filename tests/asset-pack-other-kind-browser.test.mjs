// The library's 其他 (other) tab: a card plugin's folders gather under their own kind, one row per entry with its file count
// and total size (no per-file thumbnails), with only 蓝灯 / 关闭 and no 触发词 or 使用情景 (the director never reads them).
// Real PackModal, real React, fixture service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { readFile } from 'node:fs/promises'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'

async function openPack(t, pack, initial) {
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: 'zh-CN' }), errors = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://other.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }))
  await page.goto('http://other.test/')
  await page.addStyleTag({ content: await stageThemeCss() })
  await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
  const client = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  await page.addScriptTag({ content: client.replace('function createAssetPackUI(', 'window.testPackViews=createAssetPackUI;function createAssetPackUI(') })
  await page.evaluate(({ pack, packId, initial }) => {
    const clone = value => structuredClone(value), listeners = new Set()
    window.patches = []
    const binding = { service: { subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) }, getPackSnapshot: async () => clone(pack),
      apiVersion: 2, capabilities: ['packs', 'figures'], listPackSummaries: async () => [pack], patchPack: async ({ patch }) => { window.patches.push(clone(patch)); Object.assign(pack.manifest, clone(patch)); pack.revision += '+'; listeners.forEach(fn => fn({ packId, revision: pack.revision })); return { snapshot: clone(pack) } },
      releaseLease() {} }, previewMedia: async () => ({ url: '/media', release() {} }), rpc: async () => ({}) }
    const React = modules.react, views = window.testPackViews(React)
    views.stageScope.bind({useAssetGen:()=>({})})
    modules['react-dom/client'].createRoot(document.getElementById('root')).render(React.createElement(views.PackModal, { binding, packId, initial, packs: [pack], onClose() {} }))
  }, { pack, packId: pack.manifest.id, initial })
  t.after(() => assert.deepEqual(errors, []))
  return page
}

test('其他 entries list one row per folder with its files and size, and switch only on or off', async t => {
  const packId = '11111111-2222-4333-8444-555555555555', hash = 'a'.repeat(64)
  const entry = (id, name, enabled = true) => ({ kind: 'other', id, name, enabled, recall: { mode: 'constant', keywords: [] }, directorNote: '', bundleKey: 'other-' + id, entry: 'index.json' })
  const file = (key, name, size) => ({ path: 'bundles/other-' + key + '/' + name, sha256: hash, size })
  const pack = { revision: 'r1', manifest: { format: 'dsh-asset-pack', schemaVersion: 2, id: packId, name: '示例界面', contentHash: 'b'.repeat(64), figures: [], sprites: {}, blobs: {},
    bundles: { 'other-sample-ui': { kind: 'other', entry: 'index.json', contentHash: hash }, 'other-map': { kind: 'other', entry: 'index.json', contentHash: hash } },
    files: [file('sample-ui', 'index.json', 512), file('sample-ui', 'battle/enemy-a.png', 2 * 1024 ** 2), file('sample-ui', 'chibi/actor-idle.webp', 1024 ** 2 - 512), file('map', 'index.json', 2048)],
    assets: [entry('sample-ui', '战斗界面'), entry('map', '世界地图', false),
      { kind: 'directions', id: 'style', name: '风格', enabled: true, recall: { mode: 'constant', keywords: [] }, directorNote: '', text: '' }] }, figures: {} }
  const page = await openPack(t, pack, { kind: 'other', figureId: 'sample-ui' })
  const detail = page.locator('.ap-detail-pane')
  await detail.getByText('文件夹', { exact: true }).waitFor()
  // one row per folder, each naming its file count and total size; the 演出风格 is not in this tab
  const rows = await page.locator('.ap-item').evaluateAll(items => items.map(item => [item.querySelector('.ap-item-name').textContent, item.querySelector('.ap-item-meta')?.textContent]))
  assert.deepEqual(rows, [['战斗界面', '3 个文件 · 3.0 MB'], ['世界地图', '1 个文件 · 2.0 KB']])
  assert.equal(await page.locator('.ap-item img').count(), 0, 'no per-file thumbnails')
  assert.match(await detail.locator('.fork-inline-field').filter({ has: page.locator('.fork-inline-label-text', { hasText: /^文件夹$/ }) }).innerText(), /3 个文件 · 3\.0 MB/)
  assert.equal(await detail.getByText('触发词', { exact: true }).count(), 0)
  assert.equal(await detail.getByText('使用情景', { exact: true }).count(), 0)
  await detail.locator('button.ap-lamp-trigger[data-mode=constant]').click()
  const modes = page.getByRole('menuitemradio')
  assert.deepEqual(await modes.evaluateAll(items => items.map(item => item.dataset.mode)), ['constant', 'off'])
  await modes.and(page.locator('[data-mode=off]')).click()
  await page.waitForFunction(() => window.patches.length > 0)
  const written = (await page.evaluate(() => window.patches.at(-1))).assets.find(asset => asset.id === 'sample-ui')
  assert.equal(written.enabled, false)
  assert.deepEqual(written.recall, { mode: 'constant', keywords: [] })
})

test('模组外观共用开关、单选和滑块，取消拖动不写入，精确值与重置同步', async t => {
  const asset = { kind: 'widgets', id: 'clock', name: '时钟', enabled: true, bundleKey: 'widget', entry: 'widget.json', recall: { mode: 'constant', keywords: [] } }
  const clock = {
    i18n: { defaultLocale: 'zh-CN', messages: { 'zh-CN': { show: '显示', mode: '模式', brief: '简洁', full: '完整', duration: '停留时间' } } },
    settingsSchema: { fields: [
      { type: 'toggle', key: 'show', label: 'show', default: true },
      { type: 'choice', key: 'mode', label: 'mode', default: 'brief', choices: ['brief', 'full'].map(value => ({ value, label: value })) },
      { type: 'range', key: 'duration', label: 'duration', default: 1, min: 0.25, max: 2.25, step: 0.25, unit: 's' },
    ] },
  }
  const pack = { revision: 'r1', widgets: { clock }, figures: {}, manifest: { id: 'demo', name: '测试包', assets: [asset], figures: [], blobs: {}, bundles: {}, files: [] } }
  const page = await openPack(t, pack, { kind: asset.kind, figureId: asset.id })
  const form = page.locator('.ap-widget-settings')
  const written = async (count, expected) => {
    await page.waitForFunction(n => window.patches.length >= n, count)
    const patches = await page.evaluate(() => window.patches.map(patch => patch.assets[0].settingsDefaults || {}))
    assert.equal(patches.length, count)
    assert.deepEqual(patches.at(-1), expected)
  }
  await form.getByRole('switch', { name: '显示' }).press('Enter')
  await written(1, { show: false })
  await form.getByRole('radio', { name: '简洁' }).press('ArrowRight')
  await written(2, { show: false, mode: 'full' })
  assert.equal(await form.getByRole('radio', { name: '完整' }).isChecked(), true)
  const slider = form.getByRole('slider', { name: '停留时间' })
  await slider.press('ArrowLeft')
  await written(3, { show: false, mode: 'full', duration: 0.75 })
  const { x, y, width, height } = await slider.boundingBox()
  await page.mouse.move(x + width * 0.75, y + height / 2)
  await page.mouse.down()
  assert.equal(await slider.getAttribute('aria-valuetext'), '1.75s')
  await slider.dispatchEvent('pointercancel', { pointerId: 1 })
  await page.mouse.up()
  assert.equal(await slider.getAttribute('aria-valuetext'), '0.75s')
  const number = form.getByLabel('停留时间 数值', { exact: true })
  await number.fill('1.5')
  await number.press('Enter')
  await written(4, { show: false, mode: 'full', duration: 1.5 })
  assert.equal(await slider.getAttribute('aria-valuetext'), '1.5s')
  // On a narrow panel the status and its reset wrap as a unit, leaving room to drag.
  await page.setViewportSize({ width: 320, height: 760 })
  await slider.waitFor({ state: 'visible' })
  assert.ok((await slider.boundingBox()).width >= 100)
  assert.equal(await form.evaluate(node => node.scrollWidth > node.clientWidth), false)
  const reset = form.getByRole('button', { name: '恢复默认 模式' })
  assert.equal(await reset.evaluate(node => node.parentElement.textContent.trim()), '已修改')
  await reset.click()
  await written(5, { show: false, duration: 1.5 })
  await form.getByRole('button', { name: '全部恢复默认' }).click()
  await written(6, {})
  assert.equal(await slider.getAttribute('aria-valuetext'), '1s')
})
