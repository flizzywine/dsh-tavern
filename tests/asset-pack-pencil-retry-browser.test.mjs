// Run the shipped editor and its real write queue; the service alone owns the stored snapshot.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'

async function mount({ kind, field, locale }) {
  window.__dshTavernI18n.setOverride(locale)
  const React = modules.react, { PackModal, stageScope } = window.packViews(React)
  stageScope.bind((await import('/stage.mjs')).createStageAssetPackViews(stageScope.names))
  const root = modules['react-dom/client'].createRoot(document.getElementById('root'))
  const figure = kind === 'figures', style = kind === 'directions'
  const id = '11111111-2222-4333-8444-555555555555', recall = { mode: 'constant', keywords: [] }
  const item = { id, name: '测试', enabled: true, recall, ...(figure
    ? { appearance: 'sprite', guidance: '原值', outfits: [{ key: 'base', label: '原值', enabled: true, recall }] }
    : style ? { kind, variants: { default: 'a', entries: ['a', 'b'].map(id => ({ id, name: id, content: { text: id + '正文' } })) } }
      : { kind, [field]: '原值' }) }
  const pack = { revision: 'r1', sprites: {}, figures: figure ? { [id]: item } : {},
    manifest: { id: 'demo', name: '测试包', figures: figure ? [id] : [], assets: figure ? [] : [item], blobs: {}, bundles: {}, files: [] } }
  const target = row => style ? row.variants.entries[0].content : field === 'label' ? row.outfits[0] : row
  const listeners = new Set()
  window.writes = []
  window.conflicts = 2
  window.publish = () => {
    item.name = '刷新' + pack.revision
    for (const notify of listeners) notify({ packId: pack.manifest.id, revision: pack.revision })
  }
  const service = { apiVersion: 2, capabilities: ['packs', 'figures'],
    subscribe(notify) { listeners.add(notify); return () => listeners.delete(notify) },
    listPackSummaries: async () => [structuredClone(pack)], getPackSnapshot: async () => structuredClone(pack),
    async [figure ? 'patchFigure' : 'patchPack']({ expectedRevision, patch }) {
      const row = figure ? patch : patch.assets[0]
      window.writes.push([expectedRevision, style ? row.variants.entries.map(v => v.content.text) : target(row)[field]])
      if (window.conflicts) {
        window.conflicts--
        pack.revision = 'r' + (window.writes.length + 1)
        target(item)[field] = window.emptyConflict ? null : '外部' + pack.revision
      }
      if (expectedRevision !== pack.revision) throw Object.assign(new Error('stale'), { code: 'REVISION_CONFLICT' })
      if (window.delayClear && row.guidance === null) {
        await new Promise(resolve => { window.releaseClear = resolve })
        item.name = '清空已返回'
      }
      Object.assign(item, structuredClone(row))
      pack.revision += '+'
      return { snapshot: structuredClone(pack) }
    } }
  const binding = { service, rpc: async () => ({}), previewMedia: async () => ({ url: '', release() {} }) }
  window.openPack = () => root.render(React.createElement(PackModal, { binding, packId: pack.manifest.id,
    initial: { kind, figureId: id }, packs: [structuredClone(pack)], onClose: () => root.render(null) }))
  window.openPack()
}

async function openEditor(t, browser, kind, field, label, locale = 'zh') {
  const width = kind === 'figures' ? 375 : 1280
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width === 375, locale })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  t.after(async () => { if (!page.isClosed()) await page.close(); assert.deepEqual(errors, []) })
  page.setDefaultTimeout(5000)
  const file = name => readFile(new URL('../tavern-plugin/' + name, import.meta.url), 'utf8')
  const stage = await file('packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs')
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root" class="ap-ui"></div>' }))
  await page.route('http://tavern.test/stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: stage }))
  await page.goto('http://tavern.test/')
  await page.addStyleTag({ content: await stageThemeCss() })
  await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
  await page.addScriptTag({ content: (await file('lib/client.js')).replace('function createAssetPackUI(', 'window.packViews=createAssetPackUI;function createAssetPackUI(') })
  await page.evaluate(mount, { kind, field, locale })
  const pen = page.getByRole('button', { name: '修改' + label, exact: true })
  const box = page.getByRole('textbox', { name: label, exact: true })
  const read = page.locator('.fork-inline-field').filter({ has: pen }).locator('.fork-inline-read')
  const alert = page.getByRole('alert').filter({ hasText: locale === 'en' ? 'Content has been modified' : '内容已被修改' })
  const writes = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.writes)))))
  const submit = async (key, value) => {
    const shown = await read.textContent()
    await pen.click()
    assert.equal(await box.inputValue(), shown)
    if (value !== undefined) await box.fill(value)
    await box.press(key)
    await pen.waitFor()
  }
  const refresh = async revision => {
    await page.evaluate(() => window.publish())
    await page.locator(`.ap-pack-right[aria-label="刷新${revision}"]`).waitFor()
    assert.equal(await read.textContent(), '我的草稿')
  }
  const reload = async () => {
    await page.locator('.ap-pack-head, .ap-fe-topbar').getByRole('button', { name: locale === 'en' ? 'Close' : '关闭', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.evaluate(() => window.openPack())
    await pen.waitFor()
    assert.equal(await alert.count(), 0)
    return read.textContent()
  }
  const enter = ['guidance', 'text'].includes(field) ? 'Control+Enter' : 'Enter'
  return { page, pen, box, submit, read, alert, writes, refresh, reload, enter }
}

async function editor(...args) {
  const controls = await openEditor(...args)
  const { submit, enter, writes, alert, read } = controls
  await submit(enter)
  await submit('Tab')
  assert.deepEqual(await writes(), [])
  await submit(enter, '我的草稿')
  await alert.waitFor()
  assert.equal(await read.textContent(), '我的草稿')
  assert.equal((await writes()).length, 2)
  return controls
}

const attempts = (...revisions) => revisions.map(revision => [revision, '我的草稿'])
test('素材铅笔：人物使用情景从非空变为空时按编辑状态收起', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const setup = t => openEditor(t, browser, 'figures', 'guidance', '人物使用情景')
  await t.test('外部清空后连续两次冲突，保留铅笔草稿供重交', async t => {
    const { page, pen, box, enter, alert, writes, read, reload } = await setup(t)
    await page.evaluate(() => { window.emptyConflict = true })
    await pen.click()
    assert.equal(await box.inputValue(), '原值')
    await box.fill('我的草稿')
    await box.press(enter)
    await alert.waitFor()
    assert.deepEqual(await writes(), attempts('r1', 'r2'))
    assert.equal(await read.isVisible(), true, '冲突后仍应显示草稿而非添加按钮')
    assert.equal(await read.textContent(), '我的草稿')
    await pen.click()
    assert.equal(await box.inputValue(), '我的草稿')
    await box.press(enter)
    assert.deepEqual(await writes(), attempts('r1', 'r2', 'r2', 'r3'))
    assert.equal(await reload(), '我的草稿')
  })
  for (const reopen of [true, false]) await t.test(reopen ? '清空回包晚于第二稿，输入框保留焦点和内容' : '正常清空成功后收回添加按钮', async t => {
    const { page, pen, box, enter, submit, writes, reload } = await setup(t)
    await page.evaluate(() => { window.conflicts = 0; window.delayClear = true })
    await submit(enter, '')
    assert.deepEqual(await writes(), [['r1', null]])
    if (reopen) {
      await pen.click()
      await box.fill('第二稿')
      assert.equal(await box.evaluate(node => node === document.activeElement), true)
    }
    await page.evaluate(() => window.releaseClear())
    await page.locator('.ap-pack-right[aria-label="清空已返回"]').waitFor()
    if (!reopen) {
      await page.getByRole('button', { name: '添加人物使用情景', exact: true }).waitFor()
      assert.equal(await pen.count(), 0)
      assert.equal(await box.count(), 0)
      return
    }
    assert.equal(await box.isVisible(), true, '清空回包不应卸载正在编辑的第二稿')
    assert.equal(await box.evaluate(node => node === document.activeElement), true)
    assert.equal(await box.inputValue(), '第二稿')
    await box.press(enter)
    assert.deepEqual(await writes(), [['r1', null], ['r1+', '第二稿']])
    assert.equal(await reload(), '第二稿')
  })
})

for (const [kind, field, label, locale] of [['props', 'directorNote', '使用情景'], ['figures', 'guidance', '人物使用情景'],
  ['props', 'inventoryId', 'Inventory ID', 'en'], ['figures', 'label', 'Outfit name', 'en']]) {
  test(`素材铅笔：${label}最终冲突后，原稿直接重交`, async t => {
    const browser = await chromium.launch({ headless: true })
    t.after(() => browser.close())
    const setup = t => editor(t, browser, kind, field, label, locale)
    if (field === 'directorNote' || field === 'guidance') await t.test('没有订阅通知时，直接重交仍走原有版本冲突重试', async t => {
      const { submit, enter, writes, reload } = await setup(t)
      await submit(enter)
      // The first request still carries r2. The queue can then retry once against r3.
      assert.deepEqual(await writes(), attempts('r1', 'r2', 'r2', 'r3'))
      assert.equal(await reload(), '我的草稿')
    })
    await t.test('同目标订阅保留草稿，主动重载才读取外部值', async t => {
      const { refresh, reload, writes, submit } = await setup(t)
      await submit('Escape')
      await refresh('r3')
      assert.equal(await reload(), '外部r3')
      assert.deepEqual(await writes(), attempts('r1', 'r2'))
    })
    for (const blur of [false, true]) await t.test(blur ? '失焦重交，再冲突后仍可保存' : '按键重交只写一次', async t => {
      const { page, submit, read, alert, writes, refresh, reload, enter } = await setup(t)
      await refresh('r3')
      assert.deepEqual(await writes(), attempts('r1', 'r2'))
      if (blur) {
        await submit('Escape')
        assert.equal(await read.textContent(), '我的草稿')
        assert.deepEqual(await writes(), attempts('r1', 'r2'))
        await page.evaluate(() => { window.conflicts = 2 })
        await submit('Tab')
        assert.deepEqual(await writes(), attempts('r1', 'r2', 'r3', 'r4'))
        await alert.waitFor()
        await refresh('r5')
      }
      await submit(blur ? 'Tab' : enter)
      const expected = blur ? attempts('r1', 'r2', 'r3', 'r4', 'r5') : attempts('r1', 'r2', 'r3')
      assert.deepEqual(await writes(), expected)
      assert.equal(await alert.count(), 0)
      assert.equal(await read.textContent(), '我的草稿')
      await submit(enter)
      await submit('Tab')
      assert.equal(await reload(), '我的草稿')
      assert.deepEqual(await writes(), expected)
    })
  })
}

test('素材铅笔：演出风格订阅保留本变体草稿，切换不能把草稿带到另一变体', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { page, submit, enter, read, writes, refresh, reload } = await editor(t, browser, 'directions', 'text', '正文')
  await refresh('r3')
  const b = page.getByRole('button', { name: 'b', exact: true })
  await b.click()
  assert.equal(await b.getAttribute('aria-pressed'), 'true')
  assert.equal(await read.textContent(), 'b正文')
  await submit(enter, '乙修改')
  assert.deepEqual(await writes(), [['r1', ['我的草稿', 'b正文']], ['r2', ['我的草稿', 'b正文']], ['r3', ['外部r3', '乙修改']]])
  assert.equal(await reload(), '外部r3')
  await b.click()
  assert.equal(await read.textContent(), '乙修改')
})
