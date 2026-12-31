import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { paperWorkerDefine } from '../bin/lib/paper-worker.mjs'
import { tarotDeck, tarotFace } from '../tavern-plugin/src/client/paper/tarot-deck.js'
import { artworkKey } from '../tavern-plugin/src/client/paper/props/original/prepare.js'

const assets = new URL('../tavern-plugin/packages/dsh-tavern-paper-theater/assets/', import.meta.url)

test('韦特牌组包含 22 张大牌和四组各 14 张小牌，牌背、材质与正逆位不改变选图', async () => {
  const unique = new Set()
  const groups = {}
  for (const { name, group, key } of tarotDeck) {
    groups[group] = (groups[group] || 0) + 1
    const file = await readFile(new URL('art-' + key + '.webp', assets))
    assert.equal(file.toString('ascii', 8, 12), 'WEBP')
    unique.add(createHash('sha256').update(file).digest('hex'))
    const block = { item: { template: 'tarot' }, fields: [name, '正位'] }
    assert.equal(artworkKey({ block }), key)
    const props = { textures: { body: '/custom.png' }, skin: { preset: '黑夜暗金' } }
    assert.equal(artworkKey({ block: { ...block, image: { src: '/custom.png' }, fields: [name, '逆位'] }, props }), key)
    assert.equal(artworkKey({ block, props: { plain: true } }), '')
  }
  assert.deepEqual(groups, { 大阿卡纳: 22, 权杖: 14, 圣杯: 14, 宝剑: 14, 星币: 14 })
  assert.equal(unique.size, 78)
  for (const [alias, expected] of [
    ['0 愚人', 'major-00'], ['The Star', 'major-17'], ['星星', 'major-17'], ['月亮', 'major-18'],
    ['权杖之三', 'wands-03'], ['聖杯皇后', 'cups-13'], ['宝剑10', 'swords-10'], ['金币首牌', 'pentacles-01'],
    ['3 of Cups', 'cups-03'], ['Knight of Swords', 'swords-12'], ['King of Pentacles', 'pentacles-14']
  ]) assert.equal(tarotFace(alias), 'tarot-' + expected)
  assert.equal(tarotFace('虚构的星辰牌'), '')
})

test('同一张牌更换牌背后正面不变，逆位旋转原图，缺图仍能翻牌解读', {
  skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 30000
}, async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' })
  const prefix = '/api/dsh-tavern/plugin-assets/dsh-tavern-paper-theater/'
  const bundle = await build({
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'], bundle: true, write: false,
    globalName: 'paper', define: await paperWorkerDefine(build, prefix + 'prints/')
  })
  const requested = new Set()
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const name = path.slice(prefix.length)
    requested.add(name)
    if (name !== 'art-tarot-major-17.webp') return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: 'image/webp', body: await readFile(new URL(name, assets)) })
  })
  await page.goto('http://tarot.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const results = await page.evaluate(async () => {
    const main = document.querySelector('main')
    const draw = CanvasRenderingContext2D.prototype.drawImage
    let face, back
    CanvasRenderingContext2D.prototype.drawImage = function (img, ...args) {
      if (img.src?.includes('art-tarot-') && this.canvas.width !== img.naturalWidth) face = [img.src.split('/').pop(), this.getTransform().a < 0]
      if (img.src?.startsWith('data:')) back = img.src
      return draw.call(this, img, ...args)
    }
    const wait = async check => {
      for (let i = 0; i < 150; i++) {
        if (check()) return
        await new Promise(r => setTimeout(r, 16))
      }
      throw Error('翻牌超时')
    }
    const run = async (name, dir, color) => {
      const image = document.createElement('canvas')
      const g = image.getContext('2d')
      g.fillStyle = color
      g.fillRect(0, 0, image.width, image.height)
      const src = image.toDataURL()
      face = back = null
      const handle = paper.mountCard(main, { block: {
        item: { template: 'tarot' }, fields: [name, dir, '关键词', '牌义正文'], image: { src }, raw: name + dir
      } })
      await wait(() => back === src)
      const shadow = main.querySelector('.pt-tarot > div').shadowRoot
      shadow.querySelector('button').click()
      await wait(() => shadow.querySelector('[aria-expanded=true]') && shadow.textContent.includes('牌义正文'))
      const result = face
      handle.dispose()
      return result
    }
    return [await run('星辰', '正位', 'red'), await run('星辰', '正位', 'blue'),
      await run('星辰', '逆位', 'red'), await run('月亮', '正位', 'blue')]
  })
  assert.deepEqual(results, [['art-tarot-major-17.webp', false], ['art-tarot-major-17.webp', false],
    ['art-tarot-major-17.webp', true], null])
  assert.deepEqual([...requested].sort(), ['art-tarot-major-17.webp', 'art-tarot-major-18.webp'])
})
