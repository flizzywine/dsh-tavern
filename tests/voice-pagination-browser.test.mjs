import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = path => readFile(new URL('../tavern-plugin/' + path, import.meta.url), 'utf8')

test('the inline voice editor puts the controls above five voices per page', async t => {
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'], ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 600, height: 780 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<!doctype html><div id="root" class="ap-ui" style="margin-top:120px"></div>')
  await page.addStyleTag({ content: await read('lib/client-assets/theme.css') })
  await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
  const bundle = (await read('lib/client.js'))
    .replace('function VoiceTab(', 'window.testVoiceTab = VoiceTab;\nfunction VoiceTab(')
    .replace('function createAssetPackUI(', 'window.createTestAssetPackUI = createAssetPackUI;\nfunction createAssetPackUI(')
  await page.addScriptTag({ content: bundle })
  await page.evaluate(() => {
    const React = modules.react
    window.createTestAssetPackUI(React)
    const voices = Array.from({ length: 12 }, (_, i) => ({
      voiceId: 'voice-' + (i + 1), name: '音色 ' + (i + 1), languages: ['zh'],
      toneTags: i >= 10 ? ['叙事'] : ['闲聊'],
    }))
    const service = { id: 'fish', kind: 'fish-audio', label: 'Fish Audio', state: 'configured', portable: true, sources: ['voice-id', 'reference-list'],
      defaultModel: 'base', models: [{ id: 'base', label: '默认模型' }, { id: 'second', label: '备选模型' }] }
    const binding = { tts: { call: async (method, input) => {
      if (method === 'voiceServices') return { services: [service] }
      if (method === 'reading') return {}
      if (method === 'listRecommendedFishVoices') return { voices }
      if (method === 'searchFishVoices') return { voices: voices.slice().reverse() }
      if (method === 'validateFishVoice') return { voiceId: input.voiceId, name: '编号匹配的音色', languages: ['zh'] }
      throw new Error(method)
    } }, service: {
      async listVoiceCatalogue() { return { voices: [] } },
      async savePackVoice(input) { window.savedVoice = input.voiceSpec.sources.fish.voiceId; return true },
      async saveFigureVoiceBinding(input) { window.savedBinding = input.binding; return true },
    } }
    const preview = { of: () => null, stop() {}, play(...args) { window.voicePreview = args } }
    const spec = { name: '当前声音', defaultSource: 'fish', language: 'zh',
      sources: { fish: { kind: 'voice-id', provider: 'fish-audio', voiceId: 'voice-1' } } }
    const figure = { id: 'figure', name: '旁白声音', voice: { voice: 'saved', source: null, language: 'zh' } }
    const pack = { manifest: { id: 'pack', name: 'Pack', voiceLibrary: { voices: { saved: spec } } },
      figures: { figure }, sprites: {}, revision: 'r1' }
    const root = modules['react-dom/client'].createRoot(document.querySelector('#root'))
    root.render(React.createElement(window.testVoiceTab, { binding, pack, figure, preview, commitVoice: job => job(pack) }))
  })
  const results = page.getByRole('list', { name: 'Fish 声音' })
  const rows = results.locator('li')
  const pager = page.getByRole('navigation', { name: '音色分页' })
  const next = pager.getByRole('button', { name: '下一页' })
  const prev = pager.getByRole('button', { name: '上一页' })
  const save = page.getByRole('button', { name: '保存', exact: true })
  const preview = page.getByRole('button', { name: '试听', exact: true })
  const search = page.getByRole('searchbox', { name: '搜索 Fish 声音' })
  try { await rows.first().waitFor() }
  catch (error) {
    t.diagnostic(await page.locator('#root').innerText())
    t.diagnostic(JSON.stringify(errors))
    throw error
  }
  assert.equal(await rows.count(), 5)
  assert.equal(await page.getByRole('switch', { name: '配音', exact: true }).count(), 0)
  assert.ok(await prev.isDisabled())
  const boxes = await Promise.all([page.getByRole('group', { name: '设置' }), preview, save, search].map(control => control.boundingBox()))
  assert.ok(boxes.every(Boolean))
  assert.ok(boxes.slice(1).every((box, i) => boxes[i].y + boxes[i].height <= box.y))
  assert.ok(await save.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))

  await preview.click()
  assert.deepEqual(await page.evaluate(() => window.voicePreview[1].binding), { voice: 'saved', source: 'fish', language: 'zh' })
  assert.equal(await page.evaluate(() => window.savedBinding), undefined)

  await next.click()
  const voice = results.getByRole('button', { name: '音色 6', exact: true })
  await voice.click()
  await next.click()
  assert.equal(await rows.count(), 2)
  assert.ok(await next.isDisabled())
  await prev.click()
  assert.equal(await voice.getAttribute('aria-pressed'), 'true')
  await preview.click()
  await page.waitForFunction(() => window.voicePreview?.[1]?.voiceSpec?.sources?.fish?.voiceId === 'voice-6')
  await save.click()
  assert.equal(await page.evaluate(() => window.savedVoice), 'voice-6')

  await search.fill('叙事')
  assert.equal(await rows.count(), 2)
  assert.equal(await pager.count(), 0)
  await search.fill('')
  await pager.getByText('1 / 3', { exact: true }).waitFor()
  await next.click()
  await page.getByRole('button', { name: '排序：最常用' }).click()
  await page.getByRole('menuitemradio', { name: '按最新' }).click()
  await results.getByRole('button', { name: '音色 12', exact: true }).waitFor()
  assert.equal(await rows.count(), 5)
  assert.equal(await pager.getByRole('status').textContent(), '1 / 3')
  await search.fill('1234567890abcdef1234567890abcdef')
  await results.getByRole('button', { name: '编号匹配的音色', exact: true }).waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(await pager.count(), 0)
  await page.getByRole('button', { name: '选择声音', exact: true }).click()
  await page.getByRole('button', { name: '不配音', exact: true }).waitFor()
  await page.getByRole('button', { name: '当前声音', exact: true }).click()
  await page.waitForFunction(() => !!window.savedBinding)
  assert.deepEqual(await page.evaluate(() => window.savedBinding), { voice: 'saved', language: 'zh' })
  assert.deepEqual(errors, [])
})
