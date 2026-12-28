import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

function mount(kind) {
  const React = modules.react, { EntryDetail, stageScope } = window.packViews(React)
  const root = modules['react-dom/client'].createRoot(document.getElementById('root'))
  const ids = ['A', 'B']
  window.writes = []
  async function save(patch) {
    window.writes.push(patch)
    if (window.writes.length === 1) throw Object.assign(new Error('stale'), { code: 'REVISION_CONFLICT' })
  }
  if (kind === 'outfits') {
    const record = { outfits: ids.map(id => ({ id, upper: '上衣' + id })) }
    const look = { status: 'ready', record, write: patch => save(patch.outfits) }
    window.selectOutfit = key => root.render(React.createElement(stageScope.names.GenLookFields, {
      c: { look, outfit: { key, label: key } },
    }))
    window.selectOutfit('A')
    return
  }
  const entries = ids.map((id, i) => ({ id, name: id, content: kind === 'music' ? { usage: '用途' + id }
    : { mode: 'reply', look: 'plate', seconds: 10 + i, label: '显示名' + id, onTimeout: '超时回应' + id } }))
  const asset = { kind, id: 'sample', name: '测试', enabled: true, recall: { mode: 'constant', keywords: [] }, variants: { default: 'A', entries } }
  const pack = { manifest: { id: 'demo', assets: [asset], files: [], blobs: {} }, figures: {} }
  root.render(React.createElement(EntryDetail, {
    binding: { service: {} }, pack, asset, audio: { stop() {} },
    commit: (_, id, update) => save(update(asset).variants.entries.map(row => row.content)),
  }))
}

test('素材铅笔：保存冲突后切换目标，不把上一份草稿交给下一项', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const client = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  const react = await browserReactScript()
  for (const [kind, label, field, expected] of [
    ['outfits', '服装上衣', 'upper', '上衣B'], ['music', '用途', 'usage', '用途B'],
    ['timers', '显示名', 'label', '显示名B'], ['timers', '超时回应', 'onTimeout', '超时回应B'],
    ['timers', '时长（秒）', 'seconds', '11'],
  ]) await t.test(label, async t => {
    const page = await browser.newPage({ locale: 'zh-CN' })
    t.after(() => page.close())
    page.setDefaultTimeout(4000)
    await page.setContent('<div id="root" class="ap-ui"></div>')
    await page.addScriptTag({ content: react + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
    await page.addScriptTag({ content: client.replace('function createAssetPackUI(', 'window.packViews=createAssetPackUI;function createAssetPackUI(') })
    await page.evaluate(mount, kind)
    const pen = page.getByRole('button', { name: '修改' + label, exact: true })
    const box = page.getByRole('textbox', { name: label, exact: true })
    const alert = page.getByRole('alert')
    const numeric = field === 'seconds'
    await page.locator('.ap-variant-pick, .ap-gw-look').first().waitFor()
    const pencil = !numeric || !await box.count()
    if (pencil) await pen.click()
    await box.fill(numeric ? '20' : '甲的草稿')
    await box.press('Enter')
    await alert.waitFor()
    if (kind === 'outfits') await page.evaluate(() => window.selectOutfit('B'))
    else await page.getByRole('button', { name: 'B', exact: true }).click()
    if (pencil) await pen.click()
    assert.equal(await box.inputValue(), expected)
    assert.ok(await alert.isVisible())
    await box.fill(numeric ? '21' : '乙的新值')
    await box.press('Enter')
    const writes = await page.evaluate(() => window.writes)
    if (kind === 'outfits') assert.deepEqual(writes, [[{ id: 'A', upper: '甲的草稿' }], [{ id: 'B', upper: '乙的新值' }]])
    else assert.deepEqual(writes.map(rows => rows.map(row => row[field])), numeric
      ? [[20, 11], [10, 21]] : [['甲的草稿', expected], [label + 'A', '乙的新值']])
  })
})
