// Exercise the shipped PackModal and its write queue. Only the pack service controls when a write settles.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'

async function mount(kind) {
  const figure = kind === 'figures', id = '11111111-2222-4333-8444-555555555555'
  const recall = { mode: 'constant', keywords: [] }
  const asset = { kind, id, name: '钥匙', enabled: true, recall, inventoryId: '原值' }
  const person = { id, name: '小林', enabled: true, recall, appearance: 'sprite', outfits: [{ key: 'default', label: '原值', enabled: true, recall }] }
  const pack = { revision: 'r1', sprites: {}, figures: figure ? { [id]: person } : {},
    manifest: { id: 'demo', name: '测试包', figures: figure ? [id] : [], assets: figure ? [] : [asset], blobs: {}, bundles: {}, files: [] } }
  window.writes = []
  const service = { apiVersion: 2, capabilities: ['packs', 'figures'], subscribe: () => () => {},
    listPackSummaries: async () => [structuredClone(pack)], getPackSnapshot: async () => structuredClone(pack),
    async [figure ? 'patchFigure' : 'patchPack']({ patch }) {
      const field = figure ? patch.outfits[0] : patch.assets[0], key = figure ? 'label' : 'inventoryId'
      window.writes.push(field[key])
      const outcome = await new Promise(resolve => { window.finishWrite = resolve })
      window.finishWrite = null
      if (outcome === 'reject') throw Object.assign(new Error('invalid'), { code: 'INVALID_ASSET_PACK' })
      if (outcome === 'normalize') field[key] = field[key].replaceAll(' ', '')
      Object.assign(figure ? person : pack.manifest, structuredClone(patch))
      pack.revision += '+'
      return { snapshot: structuredClone(pack) }
    } }
  const binding = { service, rpc: async () => ({}), previewMedia: async () => ({ url: '', release() {} }) }
  const React = modules.react, { PackModal, stageScope } = window.pencilViews(React)
  stageScope.bind((await import('/stage.mjs')).createStageAssetPackViews(stageScope.names))
  const root = modules['react-dom/client'].createRoot(document.getElementById('root'))
  let key = 0
  window.openPack = () => root.render(React.createElement(PackModal, { key: ++key, binding, packId: pack.manifest.id,
    initial: { kind, figureId: id }, packs: [structuredClone(pack)], onClose() {} }))
  window.openPack()
}

for (const [kind, label, width] of [['props', '库存标识', 1280], ['figures', '服装名称', 375]]) {
  test(`素材铅笔：${label}保存后与素材包一致，旧请求不覆盖新输入`, async t => {
    const browser = await chromium.launch({ headless: true })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width === 375, locale: 'zh-CN' })
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); t.diagnostic(error.stack) })
    page.setDefaultTimeout(5000)
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root" class="ap-ui"></div>' }))
    const stage = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs', import.meta.url), 'utf8')
    await page.route('http://tavern.test/stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: stage }))
    await page.goto('http://tavern.test/')
    await page.addStyleTag({ content: await stageThemeCss() })
    await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
    const bundle = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
    await page.addScriptTag({ content: bundle.replace('function createAssetPackUI(', 'window.pencilViews=createAssetPackUI;function createAssetPackUI(') })
    await page.evaluate(mount, kind)
    const pen = page.getByRole('button', { name: '修改' + label, exact: true })
    const box = page.getByRole('textbox', { name: label, exact: true })
    const read = page.locator('.fork-inline-field').filter({ has: pen }).locator('.fork-inline-read')
    const alert = page.getByRole('alert').filter({ hasText: '素材内容没有通过检查' })
    const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const edit = async value => { await pen.click(); await box.fill(value) }
    const submit = async value => { await edit(value); await box.press('Enter'); await pen.waitFor() }
    const finish = async outcome => {
      await page.waitForFunction(() => !!window.finishWrite)
      await page.evaluate(result => window.finishWrite(result), outcome)
      if (outcome === 'reject') await alert.waitFor()
      await paint()
    }
    const check = async () => {
      const shown = await read.textContent()
      await pen.click()
      const reopened = await box.inputValue()
      await box.press('Escape')
      const previous = await pen.elementHandle()
      await page.evaluate(() => window.openPack())
      await previous.waitForElementState('hidden')
      return [shown, reopened, await read.textContent()]
    }
    await pen.waitFor()
    await t.test('首尾空格不产生写入', async () => {
      await submit('  原值  ')
      assert.deepEqual(await check(), ['原值', '原值', '原值'])
      assert.deepEqual(await page.evaluate(() => window.writes), [])
    })
    await t.test('拒绝后有提示，展示、重开铅笔和重新加载均为原值', async () => {
      await submit('未保存')
      assert.equal(await read.textContent(), '未保存')
      await finish('reject')
      assert.deepEqual(await check(), ['原值', '原值', '原值'])
    })
    await t.test('写入成功但返回值归一化为原值', async () => {
      await submit('原 值')
      await finish('normalize')
      assert.equal(await alert.count(), 0)
      assert.deepEqual(await check(), ['原值', '原值', '原值'])
    })
    await t.test('保存成功后，展示和重开都是去除首尾空格的新值', async () => {
      await submit('  新值  ')
      await finish('save')
      assert.equal(await alert.count(), 0)
      assert.deepEqual(await check(), ['新值', '新值', '新值'])
    })
    await t.test('旧请求被拒时，保留正在输入的草稿，确认后只保存一次', async () => {
      await submit('被拒')
      await edit('继续输入')
      await finish('reject')
      assert.equal(await box.inputValue(), '继续输入')
      await box.press('Enter')
      await finish('save')
      assert.equal(await alert.count(), 0)
      assert.deepEqual(await check(), ['继续输入', '继续输入', '继续输入'])
      assert.deepEqual(await page.evaluate(() => window.writes), ['未保存', '原 值', '新值', '被拒', '继续输入'])
    })
    await t.test('先提交的请求结束时，不撤掉已经提交但仍在排队的新值', async () => {
      await submit('第一稿')
      await submit('第二稿')
      await finish('save')
      const pending = await read.textContent()
      await finish('save')
      assert.deepEqual(await check(), ['第二稿', '第二稿', '第二稿'])
      assert.equal(pending, '第二稿')
    })
    await t.test('单行失焦也保存并收起编辑框', async () => {
      await edit('失焦保存')
      await box.press('Tab')
      await finish('save')
      assert.equal(await box.count(), 0)
      assert.deepEqual(await check(), ['失焦保存', '失焦保存', '失焦保存'])
    })
    assert.deepEqual(errors, [])
  })
}
