// tavernUi.packAssetUrl in a real page: the built client asks the host, the host side is the real resolver
// (lib/domain/plugin-pack-assets.js over a real asset pack's 其他 folder), and the URL it hands out draws in an <img>.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createAssetPackService } from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/service.js'
import { createPluginPackAssets, PLUGIN_PACK_ASSET_PREFIX } from '../tavern-plugin/lib/domain/plugin-pack-assets.js'

test('packAssetUrl: a file of a bound pack folder draws; an unbound pack, a missing entry and a missing file are null, reported once', async t => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-pack-assets-browser-'))
  const service = createAssetPackService({ assetRoot: join(root, 'packs') })
  t.after(async () => { await service.dispose?.(); await rm(root, { recursive: true, force: true }) })
  let pack = (await service.createPack({ name: '示例界面', expectedRevision: null })).snapshot
  const unbound = (await service.createPack({ name: '没绑的包', expectedRevision: null })).snapshot
  // a horizontal frame strip, as the card's battle chibi uses (6 frames of 512 x 512)
  const bytes = await sharp({ create: { width: 3072, height: 512, channels: 4, background: '#3060c0' } }).png().toBuffer()
  const folder = { kind: 'other', id: 'sample-ui', name: '战斗界面', enabled: true, recall: { mode: 'constant', keywords: [] }, directorNote: '', bundleKey: 'other-sample-ui', entry: 'chibi/actor-idle.png' }
  const install = target => service.patchPack({ packId: target.manifest.id, expectedRevision: target.revision,
    patch: { assets: [folder], bundles: { 'other-sample-ui': { kind: 'other', entry: 'chibi/actor-idle.png', contentHash: '0'.repeat(64) } } },
    fileUpdates: new Map([['bundles/other-sample-ui/chibi/actor-idle.png', bytes]]) }).then(result => result.snapshot)
  pack = await install(pack)
  const unboundPack = await install(unbound)
  const host = createPluginPackAssets({ scope: async () => new Map([['sample-card-plugin', { cards: ['cards/sample.json'] }]]),
    boundPackIds: async cardPath => cardPath === 'cards/sample.json' ? [pack.manifest.id] : [], library: () => service })

  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'], ...(executablePath ? { executablePath } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = [], warnings = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'warning' && message.text().startsWith('[tavernUi.packAssetUrl]')) warnings.push(message.text()) })
  await page.route('http://tavern.test/**', async route => {
    const url = new URL(route.request().url()), pathname = decodeURIComponent(url.pathname)
    if (pathname.startsWith(PLUGIN_PACK_ASSET_PREFIX)) {
      const file = await host.open(pathname)
      if (!file) return route.fulfill({ status: 404, body: 'not found' })
      const { bytes: body, mediaType } = await file.read()
      return route.fulfill({ status: 200, contentType: mediaType, headers: { ETag: file.etag }, body })
    }
    if (pathname === '/api/dsh-tavern/pluginPackAsset') {
      const args = route.request().postDataJSON()
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...await host.locate(args.plugin, args.ref) }) })
    }
    if (pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() + 'window.__ModuleLoader__={load(definition){window.client=definition.factory(name=>name==="react"?modules.react:{});}};' })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })

  const result = await page.evaluate(async ({ packId, unboundId }) => {
    // The core client provides tavernUi on apply; effects (sidebar, sessions, stage) stay off in this page.
    let tavernUi
    window.client.apply({ provide(name, value) { if (name === 'tavernUi') tavernUi = value }, effect() {}, inject() { return { dispose() {} } },
      sessions: { list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } } })
    // the card's plugin, as Cordis hands it tavernUi: its own fiber names it
    const ui = Object.setPrototypeOf({ ctx: { fiber: { name: 'sample-card-plugin' }, effect: run => run() } }, tavernUi)
    const ref = { packId, assetId: 'sample-ui', path: 'chibi/actor-idle.png' }
    const [hit, notBound, missing, missingAgain, noFile] = await Promise.all([ui.packAssetUrl(ref), ui.packAssetUrl({ ...ref, packId: unboundId }),
      ui.packAssetUrl({ ...ref, assetId: 'map-walpurgis' }), ui.packAssetUrl({ ...ref, assetId: 'map-walpurgis' }), ui.packAssetUrl({ ...ref, path: '../chibi/actor-idle.png' })])
    const img = document.createElement('img')
    document.querySelector('main').append(img)
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('picture did not load')); img.src = hit })
    return { apiVersion: tavernUi.apiVersion, hit, notBound, missing, missingAgain, noFile, size: [img.naturalWidth, img.naturalHeight] }
  }, { packId: pack.manifest.id, unboundId: unboundPack.manifest.id })

  assert.equal(result.apiVersion, 13)
  assert.equal(result.hit, PLUGIN_PACK_ASSET_PREFIX + 'sample-card-plugin/' + pack.manifest.id + '/sample-ui/chibi/actor-idle.png')
  assert.deepEqual(result.size, [3072, 512])
  assert.equal(result.notBound, null)
  assert.equal(result.missing, null)
  assert.equal(result.missingAgain, null)
  assert.equal(result.noFile, null)
  assert.equal(warnings.length, 3, warnings.join('\n'))
  assert.match(warnings.find(text => text.includes(unboundPack.manifest.id)) || '', /没有绑定到这个插件所在的人物卡/)
  assert.match(warnings.find(text => text.includes('map-walpurgis')) || '', /没有「其他」条目「map-walpurgis」/)
  assert.match(warnings.find(text => text.includes('../chibi')) || '', /文件夹里没有/)
  assert.deepEqual(errors, [])
})
