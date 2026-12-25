// The pack retries a revision conflict once. Only the final error determines whether the pencil keeps a draft.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'

async function setup(kind) {
  const React = modules.react, { PackModal, stageScope } = window.packViews(React)
  stageScope.bind((await import('/stage.mjs')).createStageAssetPackViews(stageScope.names))
  const root = modules['react-dom/client'].createRoot(document.getElementById('root'))
  const figure = kind === 'figures'
  const id = '11111111-2222-4333-8444-555555555555', recall = { mode: 'constant', keywords: [] }
  window.start = (initial, field = figure ? 'guidance' : 'directorNote') => {
    const item = { id, enabled: true, recall, [field]: initial, ...(figure
      ? { name: '小林', appearance: 'sprite', outfits: [{ key: 'base', label: '默认', enabled: true, recall }] }
      : { name: '钥匙', kind }) }
    const pack = { revision: 'r1', sprites: {}, figures: figure ? { [id]: item } : {},
      manifest: { id: 'demo', name: '测试包', assets: figure ? [] : [item], figures: figure ? [id] : [], blobs: {}, bundles: {}, files: [] } }
    window.attempts = []
    const listeners = new Set()
    window.publish = value => {
      if (value) item[field] = value
      else delete item[field]
      item.name = '钥匙新版'
      pack.revision = 'r2'
      for (const notify of listeners) notify({ packId: pack.manifest.id, revision: pack.revision })
    }
    const service = { apiVersion: 2, capabilities: ['packs', 'figures'],
      subscribe(notify) { listeners.add(notify); return () => listeners.delete(notify) },
      listPackSummaries: async () => [structuredClone(pack)], getPackSnapshot: async () => structuredClone(pack),
      async [figure ? 'patchFigure' : 'patchPack']({ expectedRevision, patch }) {
        const text = (figure ? patch : patch.assets[0])[field]
        window.attempts.push([expectedRevision, text])
        if (field === 'inventoryId') {
          item[field] = text
          pack.revision += '+'
          return { snapshot: structuredClone(pack) }
        }
        if (window.attempts.length === 1) {
          pack.revision = 'r2'
          throw Object.assign(new Error('stale'), { code: 'REVISION_CONFLICT' })
        }
        const code = await new Promise(resolve => { window.finish = resolve })
        window.finish = null
        if (code) {
          if (code === 'REVISION_CONFLICT') { item[field] = '外部修改'; pack.revision = 'r3' }
          throw Object.assign(new Error('refused'), { code })
        }
        item[field] = text
        pack.revision += '+'
        return { snapshot: structuredClone(pack) }
      } }
    const binding = { service, rpc: async () => ({}), previewMedia: async () => ({ url: '', release() {} }) }
    window.openPack = () => root.render(React.createElement(PackModal, { key: initial, binding, packId: pack.manifest.id,
      initial: { kind, figureId: id }, packs: [structuredClone(pack)], onClose: () => root.render(null) }))
    window.openPack()
  }
}

async function openEditor(t, kind, width) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width === 375, locale: 'zh-CN' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const file = name => readFile(new URL('../tavern-plugin/' + name, import.meta.url), 'utf8')
  const stage = await file('packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs')
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root" class="ap-ui"></div>' }))
  await page.route('http://tavern.test/stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: stage }))
  await page.goto('http://tavern.test/')
  await page.addStyleTag({ content: await stageThemeCss() })
  await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
  await page.addScriptTag({ content: (await file('lib/client.js')).replace('function createAssetPackUI(', 'window.packViews=createAssetPackUI;function createAssetPackUI(') })
  await page.evaluate(setup, kind)
  return { page, errors }
}

for (const [change, external, input, key] of [
  ['外部清空，未输入就失焦', '', null, 'Tab'],
  ['外部改为 B，未输入就失焦', 'B', null, 'Tab'],
  ['外部清空，保留真实输入并提交', '', 'C', 'Tab'],
  ['外部改为 B，按 Esc 放弃输入', 'B', 'C', 'Escape'],
]) {
  test(`素材铅笔：库存标识聚焦时${change}`, async t => {
    const { page, errors } = await openEditor(t, 'props', 1280)
    const pen = page.getByRole('button', { name: '修改库存标识', exact: true })
    const add = page.getByRole('button', { name: '添加库存标识', exact: true })
    const box = page.getByRole('textbox', { name: '库存标识', exact: true })
    const read = page.locator('.fork-inline-field').filter({ has: pen }).locator('.fork-inline-read')
    const visibleValue = async () => {
      await pen.or(add).waitFor()
      return await add.isVisible() ? '' : read.textContent()
    }
    await page.evaluate(() => window.start('A', 'inventoryId'))
    await pen.click()
    assert.equal(await box.inputValue(), 'A')
    if (input) await box.fill(input)
    await page.evaluate(value => window.publish(value), external)
    // The new name and inventory ID belong to the same snapshot of the same item.
    await page.locator('.ap-pack-right[aria-label="钥匙新版"]').waitFor()
    assert.equal(await box.evaluate(node => node === document.activeElement), true)
    await page.keyboard.press(key)
    const shown = await visibleValue()
    await page.locator('.ap-pack-head').getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.evaluate(() => window.openPack())
    const reloaded = await visibleValue()
    const writes = await page.evaluate(() => window.attempts)
    const save = input && key === 'Tab', expected = save ? input : external
    assert.deepEqual(errors, [])
    assert.deepEqual({ writes, shown, reloaded }, { writes: save ? [['r2', input]] : [], shown: expected, reloaded: expected })
  })
}

for (const [kind, label, width] of [['props', '使用情景', 1280], ['figures', '人物使用情景', 375]]) {
  test(`素材铅笔：${label}只保留最终版本冲突的草稿`, async t => {
    const { page, errors } = await openEditor(t, kind, width)
    const button = name => page.getByRole('button', { name, exact: true })
    const pen = button('修改' + label), add = button('添加' + label), box = page.getByRole('textbox', { name: label, exact: true })
    const read = page.locator('.fork-inline-field').filter({ has: pen }).locator('.fork-inline-read')
    const alert = page.getByRole('alert')
    const start = async initial => {
      await page.evaluate(value => window.start(value), initial)
      await (initial ? pen : add).click()
      await box.fill('我的草稿')
      await box.press('Control+Enter')
      await page.waitForFunction(() => !!window.finish)
      assert.deepEqual(await page.evaluate(() => window.attempts), [['r1', '我的草稿'], ['r2', '我的草稿']])
    }
    const refuse = async code => {
      await page.evaluate(code => window.finish(code), code)
      await alert.filter({ hasText: code === 'REVISION_CONFLICT' ? '内容已被修改，请重新载入' : '素材内容没有通过检查' }).waitFor()
    }
    const reload = async () => {
      await page.locator('.ap-pack-head, .ap-fe-topbar').getByRole('button', { name: '关闭', exact: true }).click()
      await page.locator('.ap-pack-head').waitFor({ state: 'detached' })
      await page.evaluate(() => window.openPack())
      await pen.waitFor()
      assert.equal(await alert.count(), 0)
      return read.textContent()
    }
    await t.test('首次冲突、重试被普通拒绝：不保留拒绝稿', async () => {
      await start('原值')
      await refuse('INVALID_ASSET_PACK')
      assert.equal(await read.textContent(), '原值')
      await pen.click()
      assert.equal(await box.inputValue(), '原值')
      await box.press('Escape')
      assert.equal(await reload(), '原值')
    })
    await t.test('空字段最终冲突：提示旁保留可编辑的草稿，主动重载才读取外部值', async () => {
      await start('')
      await refuse('REVISION_CONFLICT')
      const shown = await read.allTextContents()
      assert.equal(await add.count(), 0)
      await pen.click()
      const reopened = await box.inputValue()
      await box.fill('可以继续编辑')
      await box.press('Escape')
      await box.waitFor({ state: 'detached' })
      const afterEsc = await read.allTextContents()
      assert.equal(await reload(), '外部修改')
      assert.equal(await page.evaluate(() => window.attempts.length), 2)
      assert.deepEqual([shown, reopened, afterEsc], [['我的草稿'], '我的草稿', ['我的草稿']])
    })
    for (const queued of [false, true]) await t.test('旧冲突不能覆盖' + (queued ? '已排队的下一稿' : '正在输入的下一稿'), async () => {
      await start(queued ? '初始值' : '旧值')
      await pen.click()
      await box.fill('下一稿')
      if (queued) await box.press('Control+Enter')
      await refuse('REVISION_CONFLICT')
      if (queued) assert.equal(await read.textContent(), '下一稿')
      else { assert.equal(await box.inputValue(), '下一稿'); await box.press('Control+Enter') }
      await page.waitForFunction(() => !!window.finish && window.attempts.length === 3)
      await page.evaluate(() => window.finish(null))
      assert.equal(await reload(), '下一稿')
      assert.deepEqual(await page.evaluate(() => window.attempts.map(([, text]) => text)), ['我的草稿', '我的草稿', '下一稿'])
    })
    assert.deepEqual(errors, [])
  })
}
