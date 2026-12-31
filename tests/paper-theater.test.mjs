import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { paperReadingTokens, paperWorkerDefine } from '../bin/lib/paper-worker.mjs'
import { createPaperTheater } from '../tavern-plugin/lib/paper-theater/service.js'
import { createPrintsPackManager } from '../tavern-plugin/lib/paper-theater/prints-pack.js'
import { packPaperTheaterArchive, unpackPaperTheaterArchive, PAPER_PACK_FORMAT } from '../tavern-plugin/lib/paper-theater/pack.js'
import { compileReading, splitReading, marker, SCENES, FIXED_IMAGE_TEMPLATES } from '../tavern-plugin/lib/paper-theater/contract.js'
import { readTavernClientAsset } from '../tavern-plugin/lib/domain/tavern-client-assets.js'
import { artworkKey } from '../tavern-plugin/src/client/paper/props/original/prepare.js'
import { matchPrintEntry } from '../tavern-plugin/src/client/paper/props/original/prints.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createAssetPackService } from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/service.js'
import { decodeMedia } from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/media.js'
import { writeZip } from '../tavern-plugin/packages/dsh-asset-library/lib/zip.js'

function makeHarness(t, cards = new Map([['s1', 'cards/雾港.json'], ['s2', 'cards/他乡.json']]), extra = {}) {
  let root
  const ready = mkdtemp(join(tmpdir(), 'paper-theater-')).then(dir => {
    root = dir
    t.after(() => rm(dir, { recursive: true, force: true }))
    const store = createProfileDataStore({ dataRoot: dir })
    return createPaperTheater({
      store,
      cardFor: async id => cards.get(id),
      library: () => extra.library || null,
      bindings: async card => extra.bindings?.(card) || [],
      ...(extra.printsFetch ? { printsFetch: extra.printsFetch } : {}),
      ...(extra.printsSources ? { printsSources: extra.printsSources } : {})
    })
  })
  return ready
}

const mediaAssetsCache = new Map()
async function readTestPrint(service, name) {
  const hit = await service.print(name)
  if (hit) return hit
  if (!mediaAssetsCache.has(name)) {
    let bytes = null
    for (const ref of ['media-assets', 'origin/media-assets']) {
      try {
        bytes = execFileSync('git', ['show', `${ref}:paper-theater/prints/${name}`], { maxBuffer: 10 * 1024 * 1024 })
        break
      } catch {}
    }
    mediaAssetsCache.set(name, bytes)
  }
  const bytes = mediaAssetsCache.get(name)
  return bytes ? { bytes, mime: 'image/webp', immutable: true } : null
}

test('内置预制素材包支持按需下载、SHA-256 校验、双源回退与清理缓存', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'paper-prints-pack-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createProfileDataStore({ dataRoot: dir })
  const fakeBytesA = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 01234567')
  const fakeBytesB = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 abcdefgh')
  const shaA = createHash('sha256').update(fakeBytesA).digest('hex')
  const shaB = createHash('sha256').update(fakeBytesB).digest('hex')
  const fileA = `letter-closed-${shaA.slice(0, 16)}.webp`
  const fileB = `ticket-base-${shaB.slice(0, 16)}.webp`
  const manifest = {
    version: 2,
    entries: {
      'letter:closed': { layers: { closed: { file: fileA, bytes: fakeBytesA.length, sha256: shaA } } },
      'ticket:full': { layers: { base: { file: fileB, bytes: fakeBytesB.length, sha256: shaB } } }
    }
  }
  const hits = []
  const pack = createPrintsPackManager({
    store,
    readManifest: () => manifest,
    sources: ['https://mirror1.test/prints', 'https://mirror2.test/prints'],
    async fetchImpl(url) {
      hits.push(url)
      // 模拟镜像 1 对 fileA 返回篡改数据，应被 SHA-256 拒绝并回退到镜像 2
      if (url.startsWith('https://mirror1.test/') && url.endsWith(fileA)) {
        return { ok: true, status: 200, async arrayBuffer() { return Buffer.from('X'.repeat(fakeBytesA.length)) } }
      }
      const bytes = url.endsWith(fileA) ? fakeBytesA : fakeBytesB
      return { ok: true, status: 200, async arrayBuffer() { return bytes } }
    }
  })
  const before = await pack.status()
  assert.equal(before.ready, false)
  assert.equal(before.totalFiles, 2)
  assert.equal(before.installedFiles, 0)
  assert.equal(await pack.readPrint(fileA), null)

  await pack.startDownload()
  const after = await pack.waitForDownload()
  assert.equal(after.ready, true)
  assert.equal(after.installedFiles, 2)
  assert.equal(after.missingFiles, 0)
  assert.equal(after.error, '')
  assert.ok(hits.some(u => u === 'https://mirror2.test/prints/' + fileA), '损坏文件应自动回退至第二镜像')

  const cachedA = await pack.readPrint(fileA)
  assert.deepEqual(cachedA?.bytes, fakeBytesA)
  assert.equal(cachedA?.mime, 'image/webp')

  const cleared = await pack.clear()
  assert.equal(cleared.ready, false)
  assert.equal(cleared.installedFiles, 0)
  assert.equal(await pack.readPrint(fileA), null)
})

test('双包与空的本卡自建组始终存在，按卡隔离且提示词使用字面量注入', async t => {
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  assert.deepEqual(view.groups.map(g => g.id), ['harbor', 'paper', 'custom'])
  assert.equal(view.groups[0].items.length, 12)
  assert.equal(view.groups[1].items.length, 12)
  assert.equal(view.groups[2].items.length, 0)
  assert.equal(view.enabled, false)
  assert.equal(view.scenes.length, SCENES.length)
  assert.ok(view.art.length > 0)

  const assemblyOff = { sections: [] }
  await service.append(assemblyOff, 'cards/雾港.json')
  assert.deepEqual(assemblyOff.sections, [])

  const saved = await service.request({
    sessionId: 's1',
    op: 'save',
    card: view.card,
    revision: 0,
    enabled: true,
    selected: ['harbor/wax-letter', 'paper/chapter-rule'],
    off: [],
    overrides: {},
    custom: [],
    edits: {}
  })
  assert.equal(saved.revision, 1)
  const assemblyOn = { sections: [{ name: 'base', text: '正文' }] }
  await service.append(assemblyOn, 'cards/雾港.json')
  assert.equal(assemblyOn.sections.length, 2)
  assert.equal(assemblyOn.sections[1].name, 'tavern:paper-theater')
  assert.equal(assemblyOn.sections[1].interpolate, false)
  assert.match(assemblyOn.sections[1].text, /【火漆信｜标题｜信件正文｜落款】/)
  assert.match(assemblyOn.sections[1].text, /【章节分隔｜分隔文字】/)
  assert.match(assemblyOn.sections[1].text, /互动卡片末尾可按需附可选属性/)

  // 仅启用纯排版组件时，不应附加互动卡片换皮说明
  const onlyDivider = await service.request({
    sessionId: 's1',
    op: 'save',
    card: view.card,
    revision: 1,
    enabled: true,
    selected: ['paper/chapter-rule'],
    off: [],
    overrides: {},
    custom: [],
    edits: {}
  })
  assert.equal(onlyDivider.revision, 2)
  const assemblyDivider = { sections: [] }
  await service.append(assemblyDivider, 'cards/雾港.json')
  assert.doesNotMatch(assemblyDivider.sections[0].text, /互动卡片末尾可按需附可选属性/)

  // 另一张卡不受影响
  const other = await service.request({ sessionId: 's2', op: 'read' })
  assert.equal(other.enabled, false)
  const assemblyOther = { sections: [] }
  await service.append(assemblyOther, 'cards/他乡.json')
  assert.deepEqual(assemblyOther.sections, [])
})

test('新建自建组件、编辑内置组件改触发词保留旧词别名、上传校验封面与 Rive', async t => {
  const service = await makeHarness(t)
  const pngBytes = await readFile(new URL('../tavern-plugin/lib/paper-theater/headland.webp', import.meta.url))
  const riveBytes = Buffer.concat([Buffer.from('RIVE'), Buffer.from([7, 0, 0, 0, 1, 2, 3, 4])])
  const init = await service.request({ sessionId: 's1', op: 'read' })

  // 新建带封面与 Rive 动画的自建插画
  const created = await service.request({
    sessionId: 's1',
    op: 'save',
    card: init.card,
    revision: 0,
    enabled: true,
    selected: ['harbor/wax-letter', 'custom/harbor-shot'],
    off: [],
    overrides: {},
    custom: [{
      id: 'harbor-shot',
      base: 'coast-etch',
      template: 'scene',
      name: '海港秘景',
      trigger: '海港秘景',
      aliases: [],
      note: '海港{{user}}场景',
      sample: ['雾中海港'],
      cover: { upload: pngBytes.toString('base64') },
      animation: { upload: riveBytes.toString('base64') },
      stateMachine: 'Main'
    }],
    edits: {
      'harbor/wax-letter': {
        name: '密函',
        trigger: '密函',
        aliases: [],
        note: '递交密函',
        sample: ['密函标题', '内容', '落款']
      }
    }
  })
  assert.equal(created.revision, 1)
  const customItem = created.view.groups.find(g => g.id === 'custom').items[0]
  assert.equal(customItem.art, undefined, '上传封面后应固定为 image 并移除 art')
  assert.ok(customItem.image?.src.includes('/api/dsh-tavern/paper-media?'))
  assert.ok(customItem.rive?.includes('/api/dsh-tavern/paper-media?'))
  assert.equal(customItem.effect, 'rive')
  assert.equal(customItem.stateMachine, 'Main')

  // media 鉴权端点能读出已上传文件，且跨会话隔离
  const imgKey = new URL(customItem.image.src, 'http://localhost').searchParams.get('key')
  const imgMedia = await service.media('s1', imgKey)
  assert.equal(imgMedia.mime, 'image/webp')
  assert.equal(Buffer.compare(imgMedia.bytes, pngBytes), 0)
  assert.equal(await service.media('s2', imgKey), undefined)

  // 修改触发词后旧词火漆信保留为别名，新提示词只包含新词
  const editedLetter = created.view.groups[0].items.find(i => i.id === 'wax-letter')
  assert.ok(editedLetter.aliases.includes('火漆信'))
  const compiled = compileReading(created.view)
  assert.match(compiled.prompt, /【密函｜标题｜信件正文｜落款】/)
  assert.doesNotMatch(compiled.prompt, /【火漆信｜/)
  assert.doesNotMatch(compiled.prompt, /可选画面：.*雾中海港/)
  assert.equal(compiled.lookup('火漆信').key, 'harbor/wax-letter')

  // 非法 Rive 文件应被拒绝
  await assert.rejects(() => service.request({
    sessionId: 's1',
    op: 'save',
    card: init.card,
    revision: 1,
    enabled: true,
    selected: ['custom/bad-rive'],
    off: [],
    overrides: {},
    custom: [{
      id: 'bad-rive',
      base: 'coast-etch',
      template: 'scene',
      name: '坏动画',
      trigger: '坏动画',
      sample: ['北岸灯塔'],
      note: '',
      artIds: ['headland'],
      animation: { upload: Buffer.from('NOT_A_RIVE_FILE').toString('base64') }
    }],
    edits: {}
  }), /Rive/)

  // 触发词冲突时拒绝保存
  await assert.rejects(() => service.request({
    sessionId: 's1',
    op: 'save',
    card: init.card,
    revision: 1,
    enabled: true,
    selected: ['harbor/wax-letter', 'custom/dup'],
    off: [],
    overrides: {},
    custom: [{
      id: 'dup',
      base: 'sticky-note',
      template: 'note',
      name: '重名',
      trigger: '密函',
      sample: ['正文', '署名'],
      note: ''
    }],
    edits: created.view.edits
  }), /重复/)
})

test('绑定素材包 reading.json 可接入分组且解析不跨组冲突', async t => {
  const manifest = JSON.stringify({
    format: 'dsh.paper-theater/1',
    items: [{ id: 'extra-quote', name: '旅人摘记', template: 'quote', trigger: '摘记', sample: ['潮落有声', '航海日志'] }]
  })
  const packSnapshot = {
    revision: 3,
    manifest: {
      assets: [{ kind: 'other', id: 'notes', name: '旅人包', enabled: true, bundleKey: 'notes', entry: 'reading.json' }],
      files: [{ path: 'bundles/notes/reading.json', size: Buffer.byteLength(manifest) }]
    }
  }
  const service = await makeHarness(t, new Map([['s1', 'cards/雾港.json']]), {
    bindings: async () => ['pack-1'],
    library: {
      getPackSnapshot: async ({ packId }) => packId === 'pack-1' ? packSnapshot : null,
      readOtherFile: async () => ({ bytes: Buffer.from(manifest), mime: 'application/json' })
    }
  })
  const view = await service.request({ sessionId: 's1', op: 'read' })
  assert.ok(view.groups.some(g => g.id === 'pack-1/notes' && g.items[0].trigger === '摘记'))
  assert.equal(createHash('sha256').update('x').digest('hex').length, 64)
})

test('splitReading 保护代码块、流式半截行与正文括号内标记', async t => {
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  view.enabled = true
  const compiled = compileReading(view)
  const text = [
    '```\n【火漆信｜代码｜忽略｜我】\n```',
    '他说「【火漆信｜对话内｜忽略｜我】」',
    '【火漆信｜真信｜沿石阶走。｜北岸】',
    '【船票｜雾港渡口｜北岸灯塔｜18:42'
  ].join('\n')
  const streamed = splitReading(text, compiled, true)
  assert.equal(streamed.filter(b => b.item).length, 1)
  assert.equal(streamed.find(b => b.item).item.id, 'wax-letter')
  assert.equal(splitReading('【灯塔章首｜第十二章｜退潮｜北岸】\n\n雾散了。', compiled, false)[0].item.template, 'chapter')
})

test('互动卡片行内换皮属性解析、可变字段与 map 冒号保护', async t => {
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  view.enabled = true
  view.selected = view.groups.flatMap(g => g.items.map(i => i.key))
  const compiled = compileReading(view)

  // 火漆信末尾换皮属性应被剥离进 props，fallback 纯文本不含键值
  const styledLetter = splitReading('【火漆信｜午夜邀约｜十二点见。｜公爵｜风格=暗夜烫金｜徽章=皇冠｜抬头=黑塔议会｜色调=绯红】', compiled, false)
  assert.equal(styledLetter.length, 1)
  assert.equal(styledLetter[0].fields.length, 3)
  assert.equal(styledLetter[0].props.skin, 'midnight-foil')
  assert.equal(styledLetter[0].props.emblem, 'crown')
  assert.equal(styledLetter[0].props.header, '黑塔议会')
  assert.equal(styledLetter[0].props.accent, '绯红')
  assert.doesNotMatch(styledLetter[0].fallback, /暗夜烫金|黑塔议会/)

  // 航海图中的冒号地点:手记不应被误认为样式属性
  const mapBlocks = splitReading('【航海图｜北岸航线｜雾港栈桥:廿三时离岸；白鹭岛:潮退脚印｜风格=羊皮古卷】', compiled, false)
  assert.equal(mapBlocks.length, 1)
  assert.equal(mapBlocks[0].fields[1], '雾港栈桥:廿三时离岸；白鹭岛:潮退脚印')
  assert.equal(mapBlocks[0].props.skin, 'antique-vellum')

  // 船票兼容 3 字段与 4 字段；手记兼容 2 字段与 3 字段
  const ticket3 = splitReading('【船票｜雾港｜白鹭岛｜23:40】', compiled, false)
  const ticket4 = splitReading('【船票｜雾港｜白鹭岛｜23:40｜寻第三盏灯｜印章=已验】', compiled, false)
  assert.equal(ticket3[0].fields.length, 3)
  assert.equal(ticket4[0].fields.length, 4)
  assert.equal(ticket4[0].props.stamp, '已验')

  const diary2 = splitReading('【手记｜十二月三日｜雾散了。】', compiled, false)
  const diary3 = splitReading('【手记｜十二月三日｜雾散了。｜去旧塔下。】', compiled, false)
  assert.equal(diary2[0].fields.length, 2)
  assert.equal(diary3[0].fields.length, 3)

  // 新建带默认 skin 的自定义密电、地图、手记往返保存
  const saved = await service.request({
    sessionId: 's1',
    op: 'save',
    card: view.card,
    revision: 0,
    enabled: true,
    selected: ['custom/tg-1', 'custom/mp-1', 'custom/dr-1'],
    off: [],
    overrides: {},
    custom: [
      {
        id: 'tg-1', base: 'secret-telegram', template: 'telegram', name: '警局急电', trigger: '急电',
        aliases: [], note: '', sample: ['A-01', '立即撤离。', '总台'], skin: 'kraft-archive'
      },
      {
        id: 'mp-1', base: 'antique-map', template: 'map', name: '街区图', trigger: '街区图',
        aliases: [], note: '', sample: ['旧城区', '钟楼:集合点'], skin: 'modern-card'
      },
      {
        id: 'dr-1', base: 'private-diary', template: 'diary', name: '实验日志', trigger: '日志',
        aliases: [], note: '', sample: ['Day 1', '样品稳定。'], skin: 'midnight-foil'
      }
    ],
    edits: {}
  })
  const customItems = saved.view.groups.find(g => g.id === 'custom').items
  assert.equal(customItems.find(i => i.id === 'tg-1').skin, 'kraft-archive')
  assert.equal(customItems.find(i => i.id === 'mp-1').skin, 'modern-card')
  assert.equal(customItems.find(i => i.id === 'dr-1').skin, 'midnight-foil')
})

test('通用道具按组件保存材质，模型行内选择可覆盖默认材质', async t => {
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  const phone = view.groups[1].items.find(i => i.template === 'phone')
  const saved = await service.request({
    sessionId: 's1', op: 'save', card: view.card, revision: view.revision, enabled: true,
    selected: [phone.key], off: [], overrides: {}, custom: [],
    edits: { [phone.key]: { ...phone, skin: '陶瓷' } }
  })
  const compiled = compileReading(saved.view)
  assert.equal(compiled.lookup('手机').skin, '陶瓷')
  assert.match(compiled.prompt, /透明半哑光/)
  const [block] = splitReading('【手机｜旅人｜12:30｜我: 在吗？;旅人: 在。｜未读｜风格=拉丝钛｜徽章=gear】', compiled)
  assert.deepEqual(block.props, { skin: '拉丝钛', emblem: 'gear' })
  assert.equal(block.fields[2], '我: 在吗？;旅人: 在。')
})

test('纸张扫描线与逐像素插值保持相同的材质和随机数序列', async () => {
  const { paperNoise, paperSpeckle } = await import('../tavern-plugin/src/client/paper/props/original/grain.js')
  const w = 137, h = 67
  const random = () => {
    let seed = 1837
    return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
  }
  const speckle = new Float64Array(w)
  const reference = random()
  let seed = 1837
  for (let y = 0; y < h; ++y) {
    seed = paperSpeckle(speckle, seed)
    for (const value of speckle) assert.equal(value, reference() + reference() - 1)
  }
  const original = random(), current = random()
  const mix = (a, b, f) => a + (b - a) * f
  for (const step of [5, 23, 34, 144, 146]) {
    const cols = Math.ceil(w / step) + 1
    const values = Float32Array.from({ length: cols * (Math.ceil(h / step) + 1) }, () => original() - 0.5)
    const sample = paperNoise(w, h, step, current)
    for (const y of [0, 1, 5, 22, 23, 24, 66, 0]) {
      const row = new Float64Array(w)
      sample(row, y, 9)
      for (let x = 0; x < w; ++x) {
        const u = x / step, v = y / step, i = Math.floor(u) + cols * Math.floor(v)
        const a = mix(values[i], values[i + 1], u - Math.floor(u))
        const b = mix(values[i + cols], values[i + cols + 1], u - Math.floor(u))
        assert.equal(row[x], 9 * mix(a, b, v - Math.floor(v)))
      }
    }
  }
  assert.equal(current(), original())
})

test('首图合成逐帧调度，先处理可见项并丢弃过期任务', async t => {
  const { schedulePaint } = await import('../tavern-plugin/src/client/paper/props/original/prepare.js')
  const pending = new Map(), painted = []
  let seq = 0
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame]
  t.after(() => {
    for (const [index, key] of ['requestAnimationFrame', 'cancelAnimationFrame'].entries()) {
      if (saved[index]) globalThis[key] = saved[index]
      else delete globalThis[key]
    }
  })
  globalThis.requestAnimationFrame = fn => { pending.set(++seq, fn); return seq }
  globalThis.cancelAnimationFrame = id => pending.delete(id)
  function frame() {
    assert.equal(pending.size, 1)
    const [id, fn] = pending.entries().next().value
    pending.delete(id)
    fn()
  }
  const stale = schedulePaint(() => painted.push('stale'), () => true)
  schedulePaint(() => painted.push('prefetch'), () => false)
  let visible = false
  schedulePaint(() => painted.push('visible'), () => visible)
  visible = true
  stale()
  frame()
  assert.deepEqual(painted, ['visible'])
  frame()
  assert.deepEqual(painted, ['visible', 'prefetch'])
  const cancel = schedulePaint(() => painted.push('disposed'), () => true)
  cancel()
  assert.equal(pending.size, 0)
})

const browser = { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 45000 }

test('可见插图共享动效偏好，最后一张离屏释放监听，销毁后的可见性回调不能重新启动', browser, async t => {
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ reducedMotion: 'no-preference' })
  const bundle = await build({
    entryPoints: ['tavern-plugin/src/client/paper/effects.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paperEffects', write: false
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const steps = await page.evaluate(() => {
    const listeners = new Set(), intersections = []
    window.__dshTavernMotion = { subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
    window.IntersectionObserver = class {
      constructor(onChange) { intersections.push(isIntersecting => onChange([{ isIntersecting }])) }
      observe() {}
      disconnect() {}
    }
    // Keep the renderer loading so this test also works without a GPU.
    const pending = new Promise(() => {})
    const stop = [0, 1].map(() => paperEffects.watchArt({
      frame: document.body.appendChild(document.createElement('figure')), image: { height: 30, width: 60 },
      effect: 'dust', loadPixi: () => pending
    }))
    const stats = []
    const record = () => stats.push([listeners.size, document.querySelectorAll('canvas').length])
    record()
    intersections[0](true)
    intersections[1](true)
    record()
    document.documentElement.dataset.dshMotion = 'reduced'
    listeners.forEach(notify => notify())
    record()
    paperEffects.setPreviewMotion(false)
    record()
    intersections[1](false)
    record()
    stop[0]()
    intersections[0](true)
    record()
    stop[1]()
    return stats
  })
  assert.deepEqual(steps, [[0, 0], [1, 2], [1, 0], [1, 2], [1, 1], [0, 0]])
})

test('预制图队列限制并发，取消和清空后中止请求且释放已解码位图', async t => {
  const { prepare } = await import('../tavern-plugin/src/client/paper/props/original/prepare.js')
  const inflight = new Map(), completed = []
  let peak = 0, closed = 0, seq = 0
  const globals = {
    __DSH_PAPER_PRINTS__: { entries: { 'ticket:full': { layers: { base: { file: 'ticket-base.webp' } } } } },
    __DSH_PRINT_PREFIX__: '/prints/',
    location: { protocol: 'http:' },
    fetch(url, { signal } = {}) {
      const id = ++seq
      return new Promise((resolve, reject) => {
        const entry = {
          aborted: false,
          finish() {
            inflight.delete(id)
            resolve({ ok: true, async blob() { return { id } } })
          }
        }
        inflight.set(id, entry)
        peak = Math.max(peak, inflight.size)
        signal?.addEventListener('abort', () => {
          entry.aborted = true
          inflight.delete(id)
          reject(new Error('aborted'))
        })
      })
    },
    async createImageBitmap(blob) {
      return { id: blob.id, width: 10, height: 10, close() { closed++ } }
    }
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else delete globalThis[key]
    })
  }
  const submit = () => prepare({ block: { item: { template: 'ticket' }, fields: ['a', 'b', 'c', 'd'] } },
    plates => completed.push(plates.base.id), assert.fail, () => true)
  const cancel = [0, 1, 2, 3, 4].map(submit)
  t.after(() => cancel.forEach(stop => stop()))
  cancel[4]()
  await new Promise(r => setTimeout(r, 0))
  assert.ok(peak >= 1 && peak <= 3)
  while (inflight.size) {
    inflight.values().next().value.finish()
    await new Promise(r => setTimeout(r, 10))
  }
  assert.equal(completed.length, 4)
  const abort = submit()
  await new Promise(r => setTimeout(r, 0))
  assert.equal(inflight.size, 1)
  abort()
  assert.equal(inflight.size, 0)
  assert.equal(closed, 0)
})

test('静止层按印版、图层和像素尺寸隔离，动态绘制和释放后不再借用', async () => {
  const { createRestLayer } = await import('../tavern-plugin/src/client/paper/props/original/still.js')
  const plates = {}
  const copied = []
  let paints = 0
  const draw = () => paints++
  const layer = (width, name = 'base', edition = plates) => createRestLayer(edition, name, {
    canvas: { width, height: 100 }, save() {}, resetTransform() {}, restore() {},
    drawImage(source) { copied.push(source.width) }
  })
  const a = layer(200), b = layer(200)
  a.paint(draw)
  a.paint(draw)
  b.paint(draw)
  layer(201).paint(draw)
  layer(200, 'overlay').paint(draw)
  layer(200, 'base', {}).paint(draw)
  a.invalidate()
  b.invalidate()
  layer(200).paint(draw)
  assert.equal(paints, 5)
  assert.deepEqual(copied, [200])
})

test('自建 HTML 共用宿主帧时钟，离屏暂停、更新不重挂、纯文字释放', browser, async t => {
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ viewport: { width: 390, height: 800 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const bundle = await build({
    entryPoints: ['tavern-plugin/src/client/paper/props/widget-sandbox.js'],
    bundle: true, format: 'iife', globalName: 'sandbox', write: false
  })
  await page.route('https://bad.invalid/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 50))
    await route.abort()
  })
  await page.route('http://widget.test/', route => route.fulfill({
    contentType: 'text/html', body: '<div style="height:1800px"></div><main></main>'
  }))
  await page.goto('http://widget.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    const inlineHtml = `<!doctype html><html><head></head><body><script>
      window.mountComponent = (root, props) => {
        const frames = props.frames
        let draws = 0
        function update(next) {
          const cancel = frames.requestAnimationFrame(() => { root.textContent = 'stale' })
          frames.cancelAnimationFrame(cancel)
          frames.requestAnimationFrame(time => {
            root.textContent = [++draws, next.skin.preset, frames.visible, frames.maxPixels > 0,
              Number.isFinite(time), next.frames === frames, !!next.textures.bad].join('/')
          })
        }
        const unsubscribe = frames.onVisibility(v => { root.dataset.visible = v })
        root.textContent = 'waiting'
        update(props)
        return { update, dispose: unsubscribe }
      }
    </script></body></html>`
    window.widget = sandbox.mountWidgetSandbox(document.querySelector('main'), {
      inlineHtml, block: { item: { skin: 'a' }, fallback: '正文' }
    })
  })
  const root = page.frameLocator('iframe').locator('#pt-host-root')
  await root.waitFor()
  assert.equal(await root.textContent(), 'waiting')
  await page.locator('iframe').scrollIntoViewIfNeeded()
  await root.filter({ hasText: '1/a/true/true/true/true/false' }).waitFor()
  await page.evaluate(() => scrollTo(0, 0))
  await page.frameLocator('iframe').locator('[data-visible=false]').waitFor()
  await page.evaluate(() => {
    widget.update({ inlineTextures: { bad: 'https://bad.invalid/texture' }, block: { item: { skin: 'b' } } })
    widget.update({ inlineTextures: {}, block: { item: { skin: 'c' }, fallback: '正文' } })
  })
  await page.waitForTimeout(100)
  assert.match(await root.textContent(), /^1\/a\//)
  await page.locator('iframe').scrollIntoViewIfNeeded()
  await root.filter({ hasText: '2/c/true/true/true/true/false' }).waitFor()
  await page.evaluate(() => widget.update({ plain: true }))
  assert.equal(await page.locator('iframe,canvas').count(), 0)
  assert.equal(await page.locator('.pt-plain').textContent(), '正文')
  await page.evaluate(() => widget.dispose())
  assert.deepEqual(errors, [])
})

test('移动票根共用印版，拖动、离屏暂停、换主题与卸载保持独立', browser, async t => {
  const service = await makeHarness(t)
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({
    viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3
  })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  let fetchedPrints = 0
  await page.route('http://ticket.test/', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta name="viewport" content="width=device-width"><main></main><div style="height:2000px"></div>' })
  )
  await page.route('http://ticket.test/api/dsh-tavern/paper-media**', async route => {
    const name = new URL(route.request().url()).searchParams.get('print')
    const media = name ? await readTestPrint(service, name) : null
    if (!media) return route.fulfill({ status: 404 })
    fetchedPrints++
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paper', write: false
  })
  await page.goto('http://ticket.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    window.workers = window.closedPlates = 0
    window.revoked = new Set()
    const revoke = URL.revokeObjectURL
    URL.revokeObjectURL = url => { revoked.add(url); revoke.call(URL, url) }
    window.Worker = class extends Worker {
      constructor(...args) { super(...args); workers++ }
    }
    const close = ImageBitmap.prototype.close
    ImageBitmap.prototype.close = function () { closedPlates++; close.call(this) }
    window.block = { item: { template: 'ticket' }, fields: ['雾港', '白鹭岛', '17:00', '潮退之时'], raw: '票' }
    window.handles = [0, 1].map(() => {
      const host = document.createElement('div')
      document.querySelector('main').append(host)
      return paper.mountCard(host, { block })
    })
  })
  const tabs = page.locator('.pt-ticket .tab')
  await tabs.last().waitFor()
  const box = await tabs.first().boundingBox()
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, dx) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 }]
  })
  await touch('touchStart', 0)
  await touch('touchMove', 26)
  await touch('touchMove', 30)
  const overlay = page.locator('.pt-ticket canvas[aria-hidden="true"]')
  await overlay.waitFor()
  assert.ok(await overlay.evaluate(el => {
    const base = el.previousElementSibling
    return el.width * el.height < base.width * base.height / 2 && base.style.transform !== ''
  }))
  await touch('touchEnd')
  await page.evaluate(() => {
    scrollTo(0, document.querySelector('.pt-ticket').getBoundingClientRect().bottom + 50)
    handles.forEach(handle => handle.update({ block, dark: true }))
  })
  // 超过撕票动画时长，但仍在预加载范围内。返回才应提交最后一帧。
  await page.waitForTimeout(1800)
  assert.equal(await page.locator('figure.torn').count(), 0)
  await page.evaluate(() => scrollTo(0, 0))
  await page.locator('figure.torn').waitFor()
  assert.equal(await tabs.last().getAttribute('aria-label'), '撕下右侧票根')
  assert.deepEqual(await page.evaluate(() => {
    handles[0].dispose()
    return [workers, closedPlates]
  }), [0, 0])
  assert.equal(fetchedPrints, 3, '两张移动票根应共享同一份 3 图层预制底图')
  assert.equal(await overlay.count(), 0)
  // 新票复用完整分辨率的静止图，第一次互动恢复画布。
  await page.evaluate(() => {
    const host = document.createElement('div')
    host.id = 'next-ticket'
    document.body.append(host)
    handles.push(paper.mountCard(host, { block }))
    host.scrollIntoView()
  })
  const next = page.locator('#next-ticket')
  await next.locator('.tab').waitFor()
  const url = await next.locator('img').evaluate(async image => {
    await image.decode()
    if (image.naturalWidth < 1136) throw Error('低分辨率票根')
    return image.src
  })
  assert.equal(await next.locator('.tab').getAttribute('aria-expanded'), 'false')
  await next.locator('.tab').click()
  await next.locator('figure.torn').waitFor()
  assert.equal(await next.locator('img').count(), 0)
  assert.ok(await next.locator('canvas').evaluate(canvas => canvas.width >= 1136))
  assert.deepEqual(await page.evaluate(() => {
    handles[1].dispose()
    handles[2].dispose()
    return [workers, closedPlates]
  }), [0, 3])
  assert.ok(await page.evaluate(url => revoked.has(url), url))
  assert.deepEqual(errors, [])
})

test('不同信件独立显示和恢复，短篇手记不会读到另一篇的内容', browser, async t => {
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.route('https://paper.test/', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }))
  await page.goto('https://paper.test/')
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paper', write: false
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    const main = document.querySelector('main')
    window.handles = []
    window.drawCards = () => {
      handles.forEach(h => h.dispose())
      main.replaceChildren()
      handles = ['甲', '乙'].flatMap(name => ['letter', 'diary'].map(template => {
        const container = document.createElement('div')
        main.append(container)
        const fields = [name + '的故事', name + '的正文']
        if (template === 'letter') fields.push(name)
        return paper.mountCard(container, {
          identity: template + name,
          block: { item: { template }, fields, raw: fields.join('｜') }
        })
      }))
    }
    drawCards()
  })
  const first = page.locator('.pt-letter').first()
  const second = page.locator('.pt-letter').last()
  await first.locator('button').click()
  await page.locator('.pt-diary').last().scrollIntoViewIfNeeded()
  await page.locator('.pt-diary').last().locator('nav button').click()
  await page.waitForFunction(() => localStorage.length === 2)
  await page.evaluate(() => window.drawCards())
  await first.locator('#note').waitFor({ state: 'visible' })
  await second.scrollIntoViewIfNeeded()
  await second.locator('#note').waitFor({ state: 'attached' })
  assert.equal(await second.locator('#note').isVisible(), false)
  assert.match(await first.locator('.words').textContent(), /甲的正文/)
  assert.match(await second.locator('.words').textContent(), /乙的正文/)
  await page.locator('.pt-diary').last().scrollIntoViewIfNeeded()
  await page.locator('.pt-diary').last().locator('.words').filter({ hasText: '乙的正文' }).waitFor({ state: 'attached' })
  assert.equal(await page.locator('.pt-diary').first().locator('.words').textContent(), '')
  await first.locator('button').click()
  assert.equal(await first.locator('#note').isVisible(), false)
  assert.deepEqual(errors, [])
})

test('不同落款火漆信与不同站名船票共享无字底图，闭合火漆信只保留单张封面且卸载零残留', browser, async t => {
  const service = await makeHarness(t)
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 3 })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const fetched = []
  await page.route('http://share.test/', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><main></main>' })
  )
  await page.route('http://share.test/api/dsh-tavern/paper-media**', async route => {
    const name = new URL(route.request().url()).searchParams.get('print')
    const media = name ? await readTestPrint(service, name) : null
    if (!media) return route.fulfill({ status: 404 })
    fetched.push(name)
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paper', write: false
  })
  await page.goto('http://share.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const out = await page.evaluate(async () => {
    const live = new Set()
    let workers = 0
    const OrigWorker = window.Worker
    window.Worker = class extends OrigWorker {
      constructor(...a) { super(...a); workers++ }
    }
    const origBitmap = globalThis.createImageBitmap
    globalThis.createImageBitmap = async (...a) => {
      const b = await origBitmap(...a)
      live.add(b)
      const close = b.close.bind(b)
      b.close = () => { live.delete(b); return close() }
      return b
    }
    const snap = () => {
      let bytes = 0
      for (const b of live) bytes += b.width * b.height * 4
      return { count: live.size, bytes, workers }
    }
    const main = document.querySelector('main')
    const mount = (template, fields) => {
      const host = document.createElement('div')
      main.append(host)
      return paper.mountCard(host, { block: { item: { template }, fields, raw: fields.join('｜') } })
    }
    const readyCount = cls => [...document.querySelectorAll(cls + ' > div')].filter(el => el.shadowRoot).length
    const l1 = mount('letter', ['信一', '正文甲', '林屿'])
    const l2 = mount('letter', ['信二', '正文乙', '陈默'])
    for (let i = 0; i < 120 && readyCount('.pt-letter') < 2; i++) {
      await new Promise(r => setTimeout(r, 25))
    }
    const lettersClosed = snap()
    l1.dispose()
    l2.dispose()

    const t1 = mount('ticket', ['雾港渡口', '白鹭岛', '23:40', '暗记甲'])
    const t2 = mount('ticket', ['南岸码头', '灯塔礁', '06:15', '暗记乙'])
    for (let i = 0; i < 120 && readyCount('.pt-ticket') < 2; i++) {
      await new Promise(r => setTimeout(r, 25))
    }
    const tickets = snap()
    const [p1, p2] = [...document.querySelectorAll('.pt-ticket > div')].map(el => el.shadowRoot.querySelector('canvas').toDataURL())
    t1.dispose()
    t2.dispose()
    return { lettersClosed, tickets, distinctTickets: p1 !== p2, afterDispose: snap() }
  })
  assert.equal(out.lettersClosed.workers, 0, '纯预制架构不应启动任何 Worker')
  assert.equal(out.lettersClosed.count, 1, '两封不同落款的闭合火漆信只应常驻 1 张共享封面印版')
  assert.ok(out.lettersClosed.bytes < 3.5 * 1024 * 1024, '闭合火漆信印版应低于 3.5 MiB')
  assert.equal(fetched.filter(f => f.startsWith('letter-')).length, 1, '两封火漆信只应请求 1 张封面 WebP')
  assert.equal(fetched.filter(f => f.startsWith('ticket-')).length, 3, '两张不同站名船票只应共享请求 1 套 3 图层 WebP')
  assert.ok(out.tickets.bytes < 6 * 1024 * 1024, '分档船票印版应低于 6 MiB')
  assert.equal(out.distinctTickets, true, '共享底图的两张不同船票画面应独立叠字、互不串票')
  assert.equal(out.afterDispose.count, 0, '卸载后所有 ImageBitmap 应释放完毕')
  assert.deepEqual(errors, [])
})

test('选表面纹理或底图后，火漆信、船票、航海图、塔罗牌、密电、日记均保留原版精绘引擎且点击互动正常', browser, async t => {
  const service = await makeHarness(t)
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  await page.route('http://tex.test/', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><main style="max-width:720px;margin:auto"></main>' })
  )
  await page.route('http://tex.test/api/dsh-tavern/paper-media**', async route => {
    const sp = new URL(route.request().url()).searchParams
    if (sp.get('file') === 'custom.png') {
      return route.fulfill({ contentType: 'image/png', body: png1x1 })
    }
    const name = sp.get('print')
    const media = name ? await readTestPrint(service, name) : null
    if (!media) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paper', write: false
  })
  await page.goto('http://tex.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const result = await page.evaluate(async () => {
    const main = document.querySelector('main')
    const img = { src: '/api/dsh-tavern/paper-media?file=custom.png', focus: [0.5, 0.5] }
    const specs = [
      ['letter', ['火漆信', '今晚码头见。', '林屿'], {}],
      ['ticket', ['雾港渡口', '白鹭岛', '23:40', '暗记'], {}],
      ['map', ['雾港及邻海', '栈桥:灯亮着。'], { skin: 'antique-vellum' }],
      ['tarot', ['星辰', '正位', '希望', '新航线。'], { skin: '古典烫金棉纸' }],
      ['telegram', ['0719', '灯塔三号已亮。', '林屿 23:17'], {}],
      ['diary', ['潮汐手记', '雾散之前抵达。', '钥匙在夹层。'], {}],
    ]
    const handles = []
    const summary = {}
    for (const [template, fields, extra] of specs) {
      const box = document.createElement('div')
      main.append(box)
      const h = paper.mountCard(box, { block: { item: { template, ...extra }, fields, image: img, raw: fields.join('｜') } })
      handles.push(h)
      box.scrollIntoView({ block: 'center' })
      let sr = null
      for (let i = 0; i < 120; i++) {
        sr = box.querySelector('.pt-' + template + ' > div')?.shadowRoot
        if (sr?.querySelector('canvas')?.width > 1) break
        await new Promise(r => setTimeout(r, 25))
      }
      if (!sr) throw new Error(template + ' 降级离开了原版 shadowRoot 引擎')
      // 给异步底图加载留一小会儿
      await new Promise(r => setTimeout(r, 120))
      const warn = sr.querySelector('.warn')
      const warnText = warn && !warn.hidden ? warn.textContent : ''
      const isPlain = !!sr.querySelector('.plain')
      // 触发真实点击互动
      const trigger = template === 'letter'
        ? sr.querySelector('.stage')
        : template === 'ticket'
          ? sr.querySelector('.tab')
          : template === 'map'
            ? sr.querySelector('button')
            : template === 'tarot'
              ? sr.querySelector('button')
              : template === 'telegram'
                ? sr.querySelector('button')
                : sr.querySelector('nav button')
      trigger?.click()
      await new Promise(r => setTimeout(r, 120))
      const expanded = sr.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')
        || (sr.querySelector('figure.torn') ? 'torn' : '')
        || (sr.querySelector('.open') ? 'open' : '')
        || (sr.querySelector('.stage')?.getAttribute('aria-label') || 'clicked')
      summary[template] = { hasShadow: true, isPlain, warnText, clicked: !!trigger, expanded }
      h.dispose()
      box.remove()
    }
    return summary
  })
  for (const tpl of ['letter', 'ticket', 'map', 'tarot', 'telegram', 'diary']) {
    assert.equal(result[tpl].hasShadow, true, tpl + ' 应保留原版精绘引擎')
    assert.equal(result[tpl].isPlain, false, tpl + ' 不应降级为纯文本')
    assert.equal(result[tpl].warnText, '', tpl + ' 不应出现本地图像报错警告')
    assert.equal(result[tpl].clicked, true, tpl + ' 应具备可点击互动入口')
  }
  assert.deepEqual(errors, [])
})

test('主视觉只用于对应的道具、牌名和默认材质，尊重自选图与自定义徽记', async () => {
  const items = []
  for (const group of ['reading', 'basic']) {
    const file = new URL('../tavern-plugin/lib/paper-theater/' + group + '.json', import.meta.url)
    items.push(...JSON.parse(await readFile(file, 'utf8')).items)
  }
  const expected = { watch: 'watch', scroll: 'scroll', map: 'map', diary: 'diary', letter: 'seal' }
  for (const [template, key] of Object.entries(expected)) {
    const item = items.find(i => i.template === template)
    const block = { item, fields: item.sample }
    assert.equal(artworkKey({ block }), key)
    assert.equal(artworkKey({ block: { ...block, image: { src: '/author.webp' } } }), '')
    assert.equal(artworkKey({ block: { ...block, props: { skin: 'midnight-foil' } } }), '')
    if (template === 'watch') assert.equal(artworkKey({ block, props: { skin: { emblem: 'anchor' } } }), '')
  }
})

async function openPrintPage(t) {
  const service = await makeHarness(t)
  const { chromium } = await import('playwright')
  const instance = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => instance.close())
  const page = await instance.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const printHits = []
  await page.route('http://prints.test/', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><main style="max-width:720px;margin:auto"></main>' })
  )
  await page.route('http://prints.test/api/dsh-tavern/client-assets/paper/**', async route => {
    const asset = await readTavernClientAsset(new URL(route.request().url()).pathname)
    return asset ? route.fulfill({ contentType: asset.mediaType, body: asset.body }) : route.fulfill({ status: 404 })
  })
  await page.route('http://prints.test/api/dsh-tavern/paper-media**', async route => {
    const p = new URL(route.request().url()).searchParams
    const name = p.get('print')
    const media = name ? await readTestPrint(service, name) : null
    if (!media) return route.fulfill({ status: 404 })
    printHits.push(name)
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/mount.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paper', write: false
  })
  await page.goto('http://prints.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  return { page, errors, printHits }
}

test('原配怀表使用船纹表盖，表盘缺失时整套回退，开盖和铭文仍可用', browser, async t => {
  for (const missing of [false, true]) {
    const { page, errors, printHits } = await openPrintPage(t)
    page.setDefaultTimeout(6000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (missing) await page.route('**/art-dial.webp', route => route.fulfill({ status: 404 }))
    await page.evaluate(() => {
      paper.mountCard(document.querySelector('main'), { block: {
        item: { template: 'watch', skin: '古旧黄铜' }, fields: ['怀表', '23:40:00', '一路平安', '父亲']
      } })
    })
    const watch = page.locator('.pt-watch')
    await watch.locator('canvas').waitFor()
    assert.equal(printHits.some(name => name.startsWith('watch-')), missing)
    await watch.getByText('按下表冠', { exact: true }).click()
    await watch.getByText('掀开表盖', { exact: true }).click()
    await watch.locator('summary').click()
    await watch.getByText('一路平安', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  }
})

test('按需加载时首次点航图即展开，信笺反复开合有纸面，手记各自显示选图', browser, async t => {
  const { page, errors, printHits } = await openPrintPage(t)
  page.setDefaultTimeout(8000)
  await page.evaluate(() => {
    const mount = (template, fields, image) => {
      const d = document.createElement('div')
      document.querySelector('main').append(d)
      paper.mountCard(d, { block: { item: { template }, fields, image, raw: fields.join('｜') } })
    }
    mount('map', ['航图', '渡口:一；灯塔:二'])
    mount('letter', ['来信', '正文。', '署名'])
    for (const color of ['red', 'blue']) {
      const c = document.createElement('canvas')
      const g = c.getContext('2d')
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
      mount('diary', ['日记', '正文。', ''], { src: c.toDataURL() })
    }
  })
  await page.locator('.pt-map .touch').click()
  await page.getByText('展开中折', { exact: true }).waitFor()
  assert.ok(printHits.some(name => name.startsWith('map-chart-')))
  const letter = page.locator('.pt-letter')
  const opaque = canvas => canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]
  for (const state of ['ready', 'rest']) {
    await letter.locator('button').click()
    await letter.locator('.piece.' + state).waitFor()
    assert.equal(await letter.locator('canvas').evaluate(opaque), 255)
  }
  // 缺少动画部件时本地补画，不能只剩正文。
  await page.route('**/*print=letter-back-*', route => route.fulfill({ status: 404 }))
  await letter.locator('button').click()
  await letter.locator('.piece.ready').waitFor()
  assert.equal(await letter.locator('canvas').evaluate(opaque), 255)
  for (const [i, channel] of [[0, 0], [1, 2]]) {
    const diary = page.locator('.pt-diary').nth(i)
    await diary.scrollIntoViewIfNeeded()
    await page.waitForFunction(([i, channel]) => {
      const c = document.querySelectorAll('.pt-diary > div')[i]?.shadowRoot?.querySelector('canvas')
      if (!c) return false
      const rgb = c.getContext('2d').getImageData(c.width / 2, c.height / 3, 1, 1).data
      return rgb[channel] - rgb[2 - channel] > 120
    }, [i, channel])
  }
  assert.deepEqual(errors, [])
})

test('HTTP 环境下核心道具命中预制无字 WebP，零 Worker 制版且支持拆信撕票与零残留释放', browser, async t => {
  const { page, errors, printHits } = await openPrintPage(t)
  const out = await page.evaluate(async () => {
    let workers = 0
    const live = new Set()
    const OrigWorker = window.Worker
    window.Worker = class extends OrigWorker {
      constructor(...a) { super(...a); workers++ }
    }
    const origBitmap = globalThis.createImageBitmap
    globalThis.createImageBitmap = async (...a) => {
      const b = await origBitmap(...a)
      live.add(b)
      const close = b.close.bind(b)
      b.close = () => { live.delete(b); return close() }
      return b
    }
    const main = document.querySelector('main')
    const mount = (template, fields, extra = {}) => {
      const d = document.createElement('div')
      main.append(d)
      return paper.mountCard(d, { block: { item: { template, ...extra }, fields, raw: fields.join('｜') } })
    }
    const waitReady = async cls => {
      document.querySelector(cls)?.scrollIntoView({ block: 'center' })
      for (let i = 0; i < 120; i++) {
        const sr = document.querySelector(cls + ' > div')?.shadowRoot
        if (sr?.querySelector('canvas')?.width > 1) return sr
        await new Promise(r => setTimeout(r, 25))
      }
      throw new Error('超时未渲染：' + cls)
    }
    const l = mount('letter', ['信题', '正文内容。', '林屿'])
    await waitReady('.pt-letter')
    const t1 = mount('ticket', ['雾港渡口', '白鹭岛', '23:40', '暗记甲'])
    const t2 = mount('ticket', ['南岸码头', '灯塔礁', '06:15', '暗记乙'])
    for (let i = 0; i < 120 && [...document.querySelectorAll('.pt-ticket > div')].filter(el => el.shadowRoot?.querySelector('canvas')?.width > 1).length < 2; i++) {
      await new Promise(r => setTimeout(r, 25))
    }
    const m = mount('map', ['雾港及邻海', '栈桥:灯亮着。'], { skin: 'antique-vellum' })
    await waitReady('.pt-map')
    const ta = mount('tarot', ['星辰', '正位', '希望', '新航线。'], { skin: '古典烫金棉纸' })
    await waitReady('.pt-tarot')

    const [p1, p2] = [...document.querySelectorAll('.pt-ticket > div')].map(el => el.shadowRoot.querySelector('canvas').toDataURL())
    const loadedWorkers = workers
    const liveBeforeDispose = live.size
    l.dispose(); t1.dispose(); t2.dispose(); m.dispose(); ta.dispose()
    return { loadedWorkers, distinctTickets: p1 !== p2, liveBeforeDispose, liveAfterDispose: live.size }
  })
  assert.equal(out.loadedWorkers, 0, '命中预制无字 WebP 时不应启动任何制版 Worker')
  assert.ok(printHits.length >= 7, '应通过 HTTP 路由加载预制 WebP 图层: ' + printHits.length)
  assert.equal(out.distinctTickets, true, '预制船票底图叠字后两张票画面应互不串票')
  assert.ok(out.liveBeforeDispose > 0)
  assert.equal(out.liveAfterDispose, 0, '卸载后所有预制解码 ImageBitmap 应释放归零')
  assert.deepEqual(errors, [])
})

test('独立预览页通过 WebMessageChannel 渲染雾港六件和八件通用道具、交互与高度上报', browser, async t => {
  // 在内存中验证源码，不覆盖本机正在使用的预览脚本。
  const preview = await build({
    entryPoints: ['tavern-plugin/src/client/paper/preview-entry.js'],
    define: {
      ...await paperWorkerDefine(build),
      __DSH_PAPER_TOKENS__: JSON.stringify(await paperReadingTokens())
    },
    bundle: true, minify: true, write: false
  })
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  view.enabled = true
  view.selected = view.groups.flatMap(g => g.items.map(i => i.key))
  const html = (await service.previewPage()).replace(/<script>[\s\S]*?<\/script>/,
    () => '<script>' + preview.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>')

  const { chromium } = await import('playwright')
  const browserInst = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browserInst.close())
  const page = await browserInst.newPage({ viewport: { width: 390, height: 820 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  t.after(() => assert.deepEqual(errors, []))

  page.on('console', msg => {
    if (msg.text().includes('纸上剧场后台绘制不可用')) errors.push(msg.text())
  })
  await page.route('http://paper.test/api/dsh-tavern/paper-preview', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  )
  await page.route('http://paper.test/api/dsh-tavern/paper-media**', async route => {
    const p = new URL(route.request().url()).searchParams
    const media = p.has('print') ? await readTestPrint(service, p.get('print')) : await service.media('s1', p.get('key'))
    if (!media) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  await page.goto('http://paper.test/api/dsh-tavern/paper-preview')

  const sampleText = [
    SCENES[0].text,
    ...view.groups.flatMap(g => g.items.filter(i => i.sample).map(marker))
  ].join('\n\n')
  const result = await page.evaluate(async ({ catalog, text }) => {
    const heights = []
    const mc = new MessageChannel()
    let readyResolve
    const ready = new Promise(r => { readyResolve = r })
    mc.port1.onmessage = e => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'ready') readyResolve()
      if (msg.type === 'height') heights.push(msg.height)
    }
    window.postMessage('dsh-paper-preview-v1', '*', [mc.port2])
    await ready
    mc.port1.postMessage(JSON.stringify({
      type: 'render', readingMode: 'book', dark: false, reduced: true, catalog, text, plain: false, streaming: false
    }))
    await new Promise(r => setTimeout(r, 120))
    const shadow = name => document.querySelector('.pt-' + name + ' > div')?.shadowRoot
    const reveal = async name => {
      const card = document.querySelector('.pt-' + name)
      card.scrollIntoView({ block: 'center' })
      for (let i = 0; i < 400; i++) {
        if (shadow(name)) return shadow(name)
        await new Promise(r => setTimeout(r, 25))
      }
      throw new Error(name + ' 未绘制：' + card.textContent)
    }
    if (shadow('diary')) throw new Error('离屏手记不应提前绘制')
    const letter = await reveal('letter')
    const hiddenBefore = !letter.querySelector('#note').getClientRects().length
    letter.querySelector('button').click()
    const sheetVisible = hiddenBefore && !!letter.querySelector('#note').getClientRects().length &&
      letter.querySelector('.words').textContent.includes('等灯塔第三次亮起')
    const ticket = await reveal('ticket')
    ticket.querySelector('button').click()
    const ticketChecked = ticket.querySelector('figure').classList.contains('torn') &&
      ticket.querySelector('button').ariaLabel.includes('潮退之时')
    document.querySelector('.pt-postcard button').click()
    const postcardFlipped = document.querySelector('.pt-postcard button').getAttribute('aria-pressed') === 'true'
    const telegram = await reveal('telegram')
    telegram.querySelector('button').click()
    const telegramOpen = !telegram.querySelector('.words').hidden
    const map = await reveal('map')
    for (let i = 0; i < 3; i++) map.querySelector('.more').click()
    map.querySelector('.spot').click()
    const mapOpen = map.querySelector('.note p').textContent.includes('北极燕鸥号')
    const polaroid = await reveal('polaroid')
    polaroid.querySelector('button').click()
    const polaroidOut = polaroid.querySelector('.object').classList.contains('out')
    const diary = await reveal('diary')
    diary.querySelector('nav button').click()
    const hasDiary = diary.querySelector('.words').textContent.includes('雾把港口')
    const painted = []
    for (const name of ['archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals']) {
      const root = await reveal(name)
      for (let i = 0; i < 80; i++) {
        await new Promise(r => setTimeout(r, 25))
        const canvas = root.querySelector('canvas')
        if (!canvas?.width || !canvas.height) continue
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        if (pixels.some((v, j) => j % 4 === 3 && v)) {
          painted.push(name)
          break
        }
      }
    }
    // 离屏回收后，重新进入可视区应保留已拆信的状态。
    const restored = await reveal('letter')
    if (restored.querySelector('#note').hidden) throw new Error('返回信件时阅读状态丢失')
    const dropcap = !!document.querySelector('.pt-initial')
    await new Promise(r => setTimeout(r, 80))
    // 切换纯文本应保留可读文字
    mc.port1.postMessage(JSON.stringify({
      type: 'render', readingMode: 'quiet', dark: true, reduced: true, catalog, text, plain: true, streaming: false
    }))
    await new Promise(r => setTimeout(r, 80))
    const plainUnits = document.querySelectorAll('.pt-unit').length
    const hasPlainText = document.body.textContent.includes('等灯塔第三次亮起')
    return { heights, painted, mapOpen, sheetVisible, ticketChecked, postcardFlipped, telegramOpen, polaroidOut, hasDiary, dropcap, plainUnits, hasPlainText }
  }, { catalog: view, text: sampleText })

  assert.ok(result.heights.some(h => h > 200), '应上报真实内容高度')
  assert.deepEqual(errors, [])
  assert.deepEqual(result.painted, ['archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals'])
  assert.equal(result.mapOpen, true)
  assert.equal(result.sheetVisible, true)
  assert.equal(result.ticketChecked, true)
  assert.equal(result.postcardFlipped, true)
  assert.equal(result.telegramOpen, true)
  assert.equal(result.polaroidOut, true)
  assert.equal(result.hasDiary, true)
  assert.equal(result.dropcap, true)
  assert.equal(result.plainUnits, 0)
  assert.equal(result.hasPlainText, true)

  // 兼容旧版 APK 载荷（不含 type: 'render'）以及未勾选单条目快捷预览
  const compatResult = await page.evaluate(async ({ catalog }) => {
    const heights = []
    const mc = new MessageChannel()
    let readyResolve
    const ready = new Promise(r => { readyResolve = r })
    mc.port1.onmessage = e => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'ready') readyResolve()
      if (msg.type === 'height') heights.push(msg.height)
    }
    window.postMessage('dsh-paper-preview-v1', '*', [mc.port2])
    await ready
    // 无 type 字段但含 catalog + text
    mc.port1.postMessage(JSON.stringify({
      readingMode: 'book', dark: false, reduced: true, catalog,
      text: '【火漆信｜故人的信｜沿石阶往下走。｜林屿】', plain: false, streaming: false
    }))
    await new Promise(r => setTimeout(r, 80))
    const legacyRendered = !!document.querySelector('.pt-unit.pt-letter')

    // 未勾选组件单条目快捷预览仍应渲染为 .pt-unit 而非 .pt-plain
    const noteItem = catalog.groups.flatMap(g => g.items).find(i => i.key === 'paper/sticky-note')
    const quoteItem = catalog.groups.flatMap(g => g.items).find(i => i.key === 'paper/quotation')
    const singleCatalog = item => ({
      enabled: true,
      selected: [item.key],
      off: [],
      overrides: {},
      groups: [{ id: item.group, name: '预览', items: [item] }]
    })
    mc.port1.postMessage(JSON.stringify({
      type: 'render', readingMode: 'book', dark: false, reduced: true,
      catalog: singleCatalog(noteItem),
      text: '【' + [noteItem.trigger, ...noteItem.sample].join('｜') + '】',
      plain: false, streaming: false
    }))
    await new Promise(r => setTimeout(r, 60))
    const noteUnit = !!document.querySelector('.pt-unit.pt-note')
    const notePlain = document.querySelectorAll('.pt-plain').length

    mc.port1.postMessage(JSON.stringify({
      type: 'render', readingMode: 'book', dark: false, reduced: true,
      catalog: singleCatalog(quoteItem),
      text: '【' + [quoteItem.trigger, ...quoteItem.sample].join('｜') + '】',
      plain: false, streaming: false
    }))
    await new Promise(r => setTimeout(r, 60))
    const quoteUnit = !!document.querySelector('.pt-unit.pt-quote')
    const quotePlain = document.querySelectorAll('.pt-plain').length

    // 沿用同一个试读页，验证页面换色时已渲染的道具也能跟随、再切回来。
    const colors = []
    for (const [readingMode, dark] of [['book', true], ['quiet', false], ['stream', false], ['book', false]]) {
      mc.port1.postMessage(JSON.stringify({
        type: 'render', readingMode, dark, reduced: true, catalog,
        text: [noteItem, quoteItem].map(item => '【' + [item.trigger, ...item.sample].join('｜') + '】').join('\n\n')
      }))
      const selector = `.pt-page[data-mode="${readingMode}"][data-dark="${dark}"]`
      for (let n = 0; n < 100 && !document.querySelector(selector + ' .pt-note'); n++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
      }
      const page = document.querySelector(selector)
      const style = getComputedStyle(page)
      colors.push([style.backgroundColor, style.color, ...['.pt-note', '.pt-quote'].map(sel => getComputedStyle(page.querySelector(sel)).color)])
    }
    return { legacyRendered, legacyHeight: heights.some(h => h > 100), noteUnit, notePlain, quoteUnit, quotePlain, colors }
  }, { catalog: view })

  assert.equal(compatResult.legacyRendered, true, '旧版 APK 不带 type 字段的载荷也应渲染组件')
  assert.equal(compatResult.legacyHeight, true, '旧版 APK 载荷应上报高度')
  assert.equal(compatResult.noteUnit, true, '未勾选便签单条目预览应渲染为组件')
  assert.equal(compatResult.notePlain, 0, '未勾选便签单条目预览不应退化为纯文本')
  assert.equal(compatResult.quoteUnit, true, '未勾选引文单条目预览应渲染为组件')
  assert.equal(compatResult.quotePlain, 0, '未勾选引文单条目预览不应退化为纯文本')
  assert.deepEqual(compatResult.colors.map(row => row[0]), [
    'rgb(35, 31, 29)', 'rgb(23, 26, 32)', 'rgb(252, 253, 252)', 'rgb(250, 246, 236)'
  ])
  for (const [, ink, note, quote] of compatResult.colors) {
    assert.equal(note, ink)
    assert.equal(quote, ink)
  }
})

async function openPaperManager(t) {
  const service = await makeHarness(t)
  const bundle = await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/client.js'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'paperClientMod',
    write: false
  })
  const css = await paperReadingTokens() + '\n' + await readFile(new URL('../tavern-plugin/lib/client-assets/paper.css', import.meta.url), 'utf8')
  const { browserReactScript } = await import('./fixtures/browser-react.mjs')
  const reactJs = await browserReactScript()

  const { chromium } = await import('playwright')
  const browserInst = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browserInst.close())
  const page = await browserInst.newPage({ viewport: { width: 420, height: 860 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  t.after(() => assert.deepEqual(errors, []))

  await page.exposeFunction('__paperRpc', async (method, args, sessionId) => {
    assert.equal(method, 'paperTheater')
    return service.request({ ...args, sessionId })
  })
  await page.route('http://mgr.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><div id="app"></div>' }))
  await page.route('http://mgr.test/api/dsh-tavern/paper-media**', async route => {
    const key = new URL(route.request().url()).searchParams.get('key')
    const media = await service.media('s1', key)
    if (!media) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  await page.goto('http://mgr.test/')
  async function openManager() {
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: reactJs + '\n' + bundle.outputFiles[0].text })

    await page.evaluate(() => {
      const React = modules.react
      const createRoot = modules['react-dom/client'].createRoot
      function LargeModal({ open, title, subtitle, className, onClose, children }) {
        if (!open) return null
        return React.createElement('div', { className: 'modal ' + (className || '') },
          React.createElement('div', { className: 'fork-modal-body' }, children))
      }
      window.web = paperClientMod.createPaperWeb({
        React,
        rpc: (m, a, s) => window.__paperRpc(m, a, s),
        LargeModal,
        useSessionCardField: (_, field) => field === 'path' ? 'cards/雾港.json' : '雾港',
        subscribePackChanges: () => () => {},
        loadScript: () => Promise.resolve(),
        loadPixi: () => Promise.reject(new Error('skip')),
        createRoot
      })
      window.web.manage('s1')
    })
  }
  await openManager()
  await page.getByText('启用纸上剧场').waitFor()
  return { page, service, openManager }
}

test('编辑器可试翻全部塔罗，保存牌背不修改示例牌名和方向', browser, async t => {
  const { page, service } = await openPaperManager(t)
  page.setDefaultTimeout(5000)
  await page.getByText('基础组件', { exact: true }).click()
  await page.getByRole('button', { name: '互动卡片', exact: true }).click()
  await page.locator('strong', { hasText: '塔罗牌' }).click()
  const select = page.getByLabel('试翻牌面')
  assert.equal(await select.locator('optgroup option').count(), 78)
  await select.selectOption('圣杯骑士')
  await page.getByText('切为逆位').click()
  await page.getByText('牌背底图（可选）').waitFor()
  await page.locator('.pt-mgr-art-chip').nth(1).click()
  await page.locator('.pt-tarot').getByText('抽取并翻开', { exact: true }).click()
  await page.locator('.pt-tarot').getByText('圣杯骑士', { exact: true }).waitFor()
  await page.locator('.pt-tarot').getByText('逆位', { exact: true }).waitFor()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  const view = await service.request({ sessionId: 's1', op: 'read' })
  const item = view.groups.flatMap(g => g.items).find(i => i.template === 'tarot')
  assert.ok(item.image?.src)
  assert.deepEqual(item.sample.slice(0, 2), ['星辰', '正位'])
})

test('纸上剧场连续修改时保留最新选择，失败重试使用最近一次落盘版本', browser, async t => {
  const { page, service } = await openPaperManager(t)
  await page.evaluate(() => {
    const rpc = window.__paperRpc
    window.saves = []
    window.__paperRpc = async (method, args, sessionId) => {
      if (args.op === 'save') {
        const gate = Promise.withResolvers()
        saves.push({ ...gate, revision: args.revision })
        if (saves.length <= 2) await gate.promise
      }
      return rpc(method, args, sessionId)
    }
  })
  const master = page.getByRole('switch', { name: '启用纸上剧场' })
  const group = page.getByRole('switch', { name: '启用基础组件' })
  await master.check()
  await page.waitForFunction(() => saves.length === 1)
  await group.uncheck()
  await page.evaluate(() => saves[0].resolve())
  await page.waitForFunction(() => saves.length === 2)
  assert.equal(await group.isChecked(), false, '较早的响应不能复原后续点击')
  await master.uncheck()
  await page.evaluate(() => saves[1].reject(new Error('测试写入失败')))
  await page.getByRole('button', { name: '重试保存' }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  assert.deepEqual(await page.evaluate(() => saves.map(s => s.revision)), [0, 1, 1])
  const view = await service.request({ sessionId: 's1', op: 'read' })
  assert.equal(view.enabled, false)
  assert.deepEqual(view.off, ['paper'])
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await page.evaluate(() => web.manage('s1'))
  await group.waitFor()
  assert.equal(await group.isChecked(), false)
  assert.equal(await master.isChecked(), false)
})

test('Web 四页管理界面支持主页、包页、新建组件、改词保别名与预览流式', browser, async t => {
  const { page, service, openManager } = await openPaperManager(t)
  const master = page.getByRole('switch', { name: '启用纸上剧场' })
  await master.focus()
  await page.keyboard.press('Space')
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  assert.equal(await master.isChecked(), true)
  assert.equal(await page.getByRole('button', { name: '已保存' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '打开雾港手记' }).count(), 1)
  await page.getByText('雾港手记').click()
  await page.locator('strong', { hasText: '火漆信封' }).waitFor()
  async function checkThumbnails(category, count) {
    await page.getByRole('button', { name: category, exact: true }).click()
    const images = page.locator('.pt-mgr-thumb-lg img')
    assert.equal(await images.count(), count, category)
    await images.evaluateAll(list => Promise.all(list.map(img => img.decode())))
  }
  await page.setViewportSize({ width: 320, height: 860 })
  await checkThumbnails('互动卡片', 6)
  const cover = page.locator('.pt-mgr-thumb-lg img:not([src^="data:"])')
  const original = await cover.getAttribute('src')
  await cover.dispatchEvent('error')
  await page.waitForFunction(() => document.querySelectorAll('.pt-mgr-thumb-lg img[src^="data:"]').length === 6)
  await checkThumbnails('排版组件', 3)
  await page.setViewportSize({ width: 390, height: 860 })
  await page.reload()
  await openManager()
  await page.getByText('雾港手记').click()
  await checkThumbnails('互动卡片', 6)
  assert.equal(await cover.getAttribute('src'), original)
  await checkThumbnails('排版组件', 3)
  await page.getByRole('button', { name: '返回' }).click()
  await page.setViewportSize({ width: 680, height: 860 })
  await page.getByText('基础组件', { exact: true }).click()
  await checkThumbnails('互动卡片', 8)
  await checkThumbnails('排版组件', 3)
  await page.getByRole('button', { name: '返回' }).click()
  await page.getByText('＋ 新建组件').click()
  await page.getByPlaceholder('例如 港口密函').fill('港口密函')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('港口密函').waitFor()
  await page.getByRole('button', { name: '预览', exact: true }).click()
  await page.getByText('模拟流式').waitFor()
  const beforeDemo = await service.request({ sessionId: 's1', op: 'read' })
  for (const [name, count] of [['现代道具', 3], ['通用道具', 5], ['雾港六件', 6]]) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.waitForFunction(n => document.querySelectorAll('.pt-mgr-preview-box .pt-unit').length === n, count)
  }
  const afterDemo = await service.request({ sessionId: 's1', op: 'read' })
  assert.deepEqual(afterDemo.selected, beforeDemo.selected)
  assert.deepEqual(afterDemo.off, beforeDemo.off)
  // 切回普通演示场景，实时点击插入未勾选的通用/现代道具，应立即渲染为组件且不改动本卡已选配置
  await page.getByRole('button', { name: '退潮之前', exact: true }).click()
  await page.getByRole('button', { name: '＋ 档案', exact: true }).click()
  await page.getByRole('button', { name: '＋ 体征', exact: true }).click()
  await page.waitForFunction(() =>
    Boolean(document.querySelector('.pt-mgr-preview-box .pt-unit.pt-archive')) &&
    Boolean(document.querySelector('.pt-mgr-preview-box .pt-unit.pt-vitals'))
  )
  const afterInsert = await service.request({ sessionId: 's1', op: 'read' })
  assert.deepEqual(afterInsert.selected, beforeDemo.selected)
  assert.deepEqual(afterInsert.off, beforeDemo.off)
  await page.getByText('纯文本').click()
  await page.getByText('查看组件').waitFor()
  const finalView = await service.request({ sessionId: 's1', op: 'read' })
  assert.equal(finalView.enabled, true)
  assert.ok(finalView.groups.find(g => g.id === 'custom').items.some(i => i.name === '港口密函'))
})

test('.dshpt 打包解包往返：内置组、本卡自建（含封面与 Rive）、跨组已选与纯文字 JSON 兼容', async t => {
  const service = await makeHarness(t)
  const webpBytes = await readFile(new URL('../tavern-plugin/lib/paper-theater/headland.webp', import.meta.url))
  const riveBytes = Buffer.concat([Buffer.from('RIVE'), Buffer.from([7, 0, 0, 0, 1, 2, 3, 4])])
  const init = await service.request({ sessionId: 's1', op: 'read' })

  // 导出内置组 harbor
  const harborPacked = await service.exportPack({ sessionId: 's1', scope: 'group', groupId: 'harbor' })
  assert.ok(harborPacked.filename.endsWith('.dshpt'))
  assert.equal(harborPacked.meta.format, PAPER_PACK_FORMAT)
  const harborUnpacked = await unpackPaperTheaterArchive({ bytes: harborPacked.bytes })
  assert.equal(harborUnpacked.items.length, 12)
  assert.ok(harborUnpacked.stats.images > 0)
  assert.equal(harborUnpacked.warnings.length, 0)

  // 新建带上传封面与 Rive 动画的自建插画并导出 custom 组
  await service.request({
    sessionId: 's1',
    op: 'save',
    card: init.card,
    revision: 0,
    enabled: false,
    selected: [...init.selected, 'custom/harbor-shot'],
    off: [],
    overrides: {},
    custom: [{
      id: 'harbor-shot',
      base: 'coast-etch',
      template: 'scene',
      name: '海港秘景',
      trigger: '海港秘景',
      aliases: [],
      note: '秘景',
      sample: ['雾中海港'],
      cover: { upload: webpBytes.toString('base64') },
      animation: { upload: riveBytes.toString('base64') },
      stateMachine: 'Main'
    }],
    edits: {}
  })
  const customPacked = await service.exportPack({ sessionId: 's1', scope: 'group', groupId: 'custom' })
  assert.equal(customPacked.reading.items[0].effect, 'rive')
  assert.equal(customPacked.reading.items[0].stateMachine, 'Main')
  assert.ok(Array.isArray(customPacked.reading.items[0].art) && customPacked.reading.items[0].art.length === 1)
  const customUnpacked = await unpackPaperTheaterArchive({ bytes: customPacked.bytes })
  assert.equal(customUnpacked.stats.images, 1)
  assert.equal(customUnpacked.stats.animations, 1)

  // 跨组导出当前卡已选组件
  const selectedPacked = await service.exportPack({ sessionId: 's1', scope: 'selected' })
  const selectedUnpacked = await unpackPaperTheaterArchive({ bytes: selectedPacked.bytes })
  assert.ok(selectedUnpacked.items.some(i => i.id === 'harbor-shot'))
  assert.ok(selectedUnpacked.items.some(i => i.id === 'chapter-rule'))
  assert.ok(selectedUnpacked.items.some(i => i.id === 'wax-letter'))

  // 宽容导入纯文字裸 reading.json
  const bareJson = Buffer.from(JSON.stringify({
    format: 'dsh.paper-theater/1',
    items: [{ id: 'bare-note', name: '素笺', template: 'note', trigger: '素笺', sample: ['你好世界', '旅人'] }]
  }), 'utf8')
  const bareUnpacked = await unpackPaperTheaterArchive({ bytes: bareJson, filename: 'my-notes.json' })
  assert.equal(bareUnpacked.meta.id, 'my-notes')
  assert.equal(bareUnpacked.items.length, 1)
  assert.equal(bareUnpacked.stats.images, 0)
})

test('.dshpt 安全与格式校验拒绝恶意/篡改/尺寸不符包', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dshpt-neg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const webpBytes = await readFile(new URL('../tavern-plugin/lib/paper-theater/headland.webp', import.meta.url))
  const validReading = {
    format: 'dsh.paper-theater/1',
    images: [{ id: 'img1', name: '灯塔', path: 'assets/img1.webp', alt: '灯塔', width: 1280, height: 545 }],
    items: [{ id: 's1', name: '海景', template: 'scene', trigger: '海景', sample: ['灯塔'], art: ['img1'] }]
  }
  const validPack = {
    format: PAPER_PACK_FORMAT,
    id: 'safe-pack',
    name: '测试包'
  }

  // 非法垃圾二进制
  await assert.rejects(() => unpackPaperTheaterArchive({ bytes: Buffer.from([0x00, 0xff, 0xfe, 0x80]) }), /不支持的文件格式/)

  // 含图片的裸 reading.json 拒绝导入
  await assert.rejects(() => unpackPaperTheaterArchive({ bytes: Buffer.from(JSON.stringify(validReading)) }), /\.dshpt/)

  // 夹带 HTML 文件
  const htmlZipPath = join(dir, 'html.dshpt')
  await writeZip(htmlZipPath, [
    { path: 'pack.json', data: Buffer.from(JSON.stringify(validPack)) },
    { path: 'reading.json', data: Buffer.from(JSON.stringify(validReading)) },
    { path: 'assets/img1.webp', data: webpBytes },
    { path: 'evil.html', data: Buffer.from('<script>alert(1)</script>') }
  ])
  await assert.rejects(() => unpackPaperTheaterArchive({ filePath: htmlZipPath }), /不允许的文件/)

  // 篡改 integrity 哈希
  const badHashZipPath = join(dir, 'bad-hash.dshpt')
  await writeZip(badHashZipPath, [
    { path: 'pack.json', data: Buffer.from(JSON.stringify({ ...validPack, integrity: { 'assets/img1.webp': 'sha256:' + '0'.repeat(64) } })) },
    { path: 'reading.json', data: Buffer.from(JSON.stringify(validReading)) },
    { path: 'assets/img1.webp', data: webpBytes }
  ])
  await assert.rejects(() => unpackPaperTheaterArchive({ filePath: badHashZipPath }), /完整性校验失败/)

  // 图片声明尺寸与实际不符
  const badSizeReading = {
    ...validReading,
    images: [{ ...validReading.images[0], width: 640, height: 480 }]
  }
  const badSizeZipPath = join(dir, 'bad-size.dshpt')
  await writeZip(badSizeZipPath, [
    { path: 'pack.json', data: Buffer.from(JSON.stringify(validPack)) },
    { path: 'reading.json', data: Buffer.from(JSON.stringify(badSizeReading)) },
    { path: 'assets/img1.webp', data: webpBytes }
  ])
  await assert.rejects(() => unpackPaperTheaterArchive({ filePath: badSizeZipPath }), /尺寸与清单不符/)

  // 伪造 Rive 魔数
  const badRiveReading = {
    ...validReading,
    items: [{ id: 's1', name: '海景', template: 'scene', trigger: '海景', sample: ['灯塔'], art: ['img1'], effect: 'rive', rive: 'assets/fake.riv' }]
  }
  const badRiveZipPath = join(dir, 'bad-rive.dshpt')
  await writeZip(badRiveZipPath, [
    { path: 'pack.json', data: Buffer.from(JSON.stringify(validPack)) },
    { path: 'reading.json', data: Buffer.from(JSON.stringify(badRiveReading)) },
    { path: 'assets/img1.webp', data: webpBytes },
    { path: 'assets/fake.riv', data: Buffer.from('FAKE_RIVE_CONTENT') }
  ])
  await assert.rejects(() => unpackPaperTheaterArchive({ filePath: badRiveZipPath }), /Rive/)

  // 路径穿越
  const traversalZipPath = join(dir, 'traversal.dshpt')
  await writeZip(traversalZipPath, [
    { path: 'pack.json', data: Buffer.from(JSON.stringify(validPack)) },
    { path: 'reading.json', data: Buffer.from(JSON.stringify(validReading)) },
    { path: '../evil.webp', data: webpBytes }
  ]).catch(() => null)
  // writeZip 本身即拒绝 ../，若已生成则解包也必须拒绝
  const existsTraversal = await readFile(traversalZipPath).then(() => true, () => false)
  if (existsTraversal) {
    await assert.rejects(() => unpackPaperTheaterArchive({ filePath: traversalZipPath }))
  }
})

test('.dshpt 与真实 Asset Pack v2 集成：导入落库绑卡、冲突跳过、scenes 透出、更新与保留两份、再导出闭环', async t => {
  const root = await mkdtemp(join(tmpdir(), 'paper-pack-v2-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createProfileDataStore({ dataRoot: join(root, 'data') })
  const assetLib = createAssetPackService({
    assetRoot: join(root, 'assets'),
    decodeMedia
  })
  t.after(() => assetLib.dispose())

  const cardBindings = new Map([['cards/雾港.json', []]])
  const service = createPaperTheater({
    store,
    cardFor: async id => id === 's1' ? 'cards/雾港.json' : undefined,
    library: () => assetLib,
    bindings: async card => cardBindings.get(card) || [],
    bindPack: async (card, packId) => {
      const list = cardBindings.get(card) || []
      if (!list.includes(packId)) cardBindings.set(card, [...list, packId])
    }
  })

  const webpBytes = await readFile(new URL('../tavern-plugin/lib/paper-theater/headland.webp', import.meta.url))
  const v1Archive = await packPaperTheaterArchive({
    meta: {
      id: 'star-post',
      name: '星邮小册',
      description: '测试导入包',
      version: '1.0.0',
      author: '测试作者',
      license: 'CC-BY-4.0',
      defaults: { selected: ['star-scene', 'conflict-letter'] },
      scenes: [{ id: 'demo1', title: '星邮试写', text: '【星海版画｜北岸】' }]
    },
    reading: {
      format: 'dsh.paper-theater/1',
      images: [{ id: 'north', name: '北岸', path: 'assets/north.webp', alt: '北岸', width: 1280, height: 545 }],
      items: [
        { id: 'star-scene', name: '星海版画', template: 'scene', trigger: '星海版画', sample: ['北岸'], art: ['north'] },
        // 与内置默认选中的 harbor/wax-letter（火漆信）刻意冲突
        { id: 'conflict-letter', name: '冲突信件', template: 'letter', trigger: '火漆信', sample: ['标题', '正文', '落款'] }
      ]
    },
    mediaFiles: new Map([['assets/north.webp', webpBytes]])
  })

  // 第一步：预览
  const preview = await service.inspectPack({ sessionId: 's1', bytes: v1Archive.bytes })
  assert.equal(preview.pack.id, 'star-post')
  assert.equal(preview.existingPack, null)
  assert.ok(preview.conflicts.some(c => c.word === '火漆信'))

  // 第二步：确认导入（默认方案 A 写入 Asset Pack v2 并绑卡）
  const applied = await service.request({
    sessionId: 's1',
    op: 'applyImport',
    card: preview.card,
    importId: preview.importId,
    mode: 'install',
    bindToCard: true,
    selectNew: true
  })
  assert.equal(applied.bound, true)
  assert.equal(applied.skippedConflicts.length, 1)
  assert.equal(applied.skippedConflicts[0].word, '火漆信')
  assert.equal(applied.view.enabled, false, '总开关保持原状不强制开启')
  assert.ok(applied.view.selected.includes(applied.groupId + '/star-scene'))
  assert.ok(!applied.view.selected.includes(applied.groupId + '/conflict-letter'))
  assert.ok(applied.view.scenes.some(s => s.title === '星邮试写'))

  // 验证素材库内确实生成了标准的 other 条目
  const snap = await assetLib.getPackSnapshot({ packId: applied.packId })
  assert.equal(snap.manifest.assets[0].kind, 'other')
  assert.equal(snap.manifest.assets[0].entry, 'reading.json')
  assert.equal(snap.manifest.author, '测试作者')

  // 第三步：再次导出该外部组，应保留 pack.json 元信息与试写样文
  const reExport = await service.exportPack({ sessionId: 's1', scope: 'group', groupId: applied.groupId })
  assert.equal(reExport.meta.id, 'star-post')
  assert.equal(reExport.meta.author, '测试作者')
  assert.equal(reExport.meta.scenes[0].title, '星邮试写')

  // 第四步：导入 v2（同 id）应检测到 existingPack 并支持覆盖更新
  const v2Archive = await packPaperTheaterArchive({
    meta: { id: 'star-post', name: '星邮小册', version: '2.0.0', author: '测试作者' },
    reading: {
      format: 'dsh.paper-theater/1',
      images: [{ id: 'north', name: '北岸', path: 'assets/north.webp', alt: '北岸', width: 1280, height: 545 }],
      items: [
        { id: 'star-scene', name: '星海版画新版', template: 'scene', trigger: '星海版画', sample: ['北岸'], art: ['north'] },
        { id: 'extra-quote', name: '星语', template: 'quote', trigger: '星语', sample: ['星光落海', '星邮'] }
      ]
    },
    mediaFiles: new Map([['assets/north.webp', webpBytes]])
  })
  const previewV2 = await service.inspectPack({ sessionId: 's1', bytes: v2Archive.bytes })
  assert.equal(previewV2.existingPack.packId, applied.packId)
  assert.equal(previewV2.existingPack.version, '1.0.0')
  const updated = await service.request({
    sessionId: 's1',
    op: 'applyImport',
    card: previewV2.card,
    importId: previewV2.importId,
    mode: 'update',
    bindToCard: true,
    selectNew: true
  })
  assert.equal(updated.packId, applied.packId)
  assert.equal(updated.mode, 'update')
  const updatedGrp = updated.view.groups.find(g => g.id === applied.groupId)
  assert.equal(updatedGrp.items.find(i => i.id === 'star-scene').name, '星海版画新版')
  assert.ok(updatedGrp.items.some(i => i.id === 'extra-quote'))

  // 第五步：保留两份应创建全新 packId
  const previewKeepBoth = await service.inspectPack({ sessionId: 's1', bytes: v2Archive.bytes })
  assert.ok(previewKeepBoth.existingPack)
  const kept = await service.request({
    sessionId: 's1',
    op: 'applyImport',
    card: previewKeepBoth.card,
    importId: previewKeepBoth.importId,
    mode: 'keep-both',
    bindToCard: true,
    selectNew: false
  })
  assert.notEqual(kept.packId, applied.packId)
  assert.equal(kept.mode, 'keep-both')
  assert.equal((cardBindings.get('cards/雾港.json') || []).length, 2)
})

test('TavernScriptLayerPart 接管后保留 Canvas 像素与点击交互，且收缩容器下 .pt-unit 不塌缩', browser, async t => {
  const service = await makeHarness(t)
  const view = await service.request({ sessionId: 's1', op: 'read' })
  view.enabled = true
  view.selected = view.groups.flatMap(g => g.items.map(i => i.key))

  const { readFileSync } = await import('node:fs')
  const { browserReactScript } = await import('./fixtures/browser-react.mjs')
  const source = name => readFileSync(new URL('../tavern-plugin/src/client/' + name, import.meta.url), 'utf8')
  const slice = (file, from, to) => {
    const text = source(file)
    const start = text.indexOf(from), end = text.indexOf(to, start)
    assert.ok(start >= 0 && end > start, `未找到片段: ${from}..${to}`)
    return text.slice(start, end)
  }
  const paperBundle = (await build({
    define: await paperWorkerDefine(build),
    entryPoints: ['tavern-plugin/src/client/paper/client.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paperWebModule', write: false
  })).outputFiles[0].text
  const contractBundle = (await build({
    entryPoints: ['tavern-plugin/lib/paper-theater/contract.js'],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'paperContract', write: false
  })).outputFiles[0].text
  const paperCss = await paperReadingTokens() + '\n' + readFileSync(new URL('../tavern-plugin/lib/client-assets/paper.css', import.meta.url), 'utf8')

  const { chromium } = await import('playwright')
  const browserInst = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browserInst.close())
  const page = await browserInst.newPage({ viewport: { width: 390, height: 820 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  t.after(() => assert.deepEqual(errors, []))

  await page.route('http://sl-paper.test/', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><meta charset="utf-8"><style>${paperCss}</style></head><body><div id="mount" style="display:flex;flex-direction:column;align-items:center;width:390px"></div></body></html>` })
  )
  await page.route('http://sl-paper.test/api/dsh-tavern/paper-media**', async route => {
    const key = new URL(route.request().url()).searchParams.get('key')
    const media = await service.media('s1', key)
    if (!media) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: media.mime, body: media.bytes })
  })
  await page.goto('http://sl-paper.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: paperBundle })
  await page.addScriptTag({ content: contractBundle })
  await page.addScriptTag({ content: [
    'const React=modules.react, ReactDOM=modules["react-dom"], createRoot=modules["react-dom/client"].createRoot;',
    'const paperWeb = paperWebModule.createPaperWeb({ React, rpc: async () => ({}), LargeModal: () => null, useSessionCardField: () => "cards/雾港.json", subscribePackChanges: () => () => {}, loadScript: async () => {}, loadPixi: async () => ({}) });',
    'const installTavernTextColors = () => ({ dispose() {} }), findTavernQuoteRanges = () => [], announceTavernMessageRendered = () => {};',
    'const bubblePublicationType = () => ({ text }) => React.createElement("p", null, text);',
    'const galParagraphCount = () => 1;',
    slice('runtime/helper-host.js', 'function mountTavernScriptLayer(', 'function tavernScriptLayers('),
    slice('ui/message-frame.js', 'function projectionPartsOf(', 'function renderTavernAssistantBlocks(')
  ].join('\n') })

  const out = await page.evaluate(async catalog => {
    const compiled = paperContract.compileReading(catalog)
    const paper = { sessionId: 's1', catalog, compiled }
    const text = [
      '【海岸版画｜潮水尽头】',
      '【明信片｜北岸灯塔｜这里的海和你说的一样蓝。｜林屿】',
      '【火漆信｜一封信｜沿石阶往下走。｜林屿】',
      '【便签｜柜台留着柠檬茶。｜店主】',
      '【引文｜认得回家的鸟。｜手记】',
      '【章节分隔｜退潮之前】'
    ].join('\n\n')
    createRoot(document.getElementById('mount')).render(
      React.createElement('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' } },
        renderTavernProjection({ parts: [{ kind: 'markdown', text }] }, {
          sessionId: 's1', turn: 1, streaming: false, paper, paperFloor: ['k1', 'u1'],
          scriptLayer: { sessionId: 's1', messageId: 1 }
        })
      )
    )
    await new Promise(r => setTimeout(r, 150))
    const layer = document.querySelector('[data-dsh-script-layer]')
    layer.dataset.scriptTouched = '1'
    await new Promise(r => setTimeout(r, 120))
    layer.querySelector('.pt-letter').scrollIntoView()
    for (let i = 0; i < 400 && !layer.querySelector('.pt-letter > div')?.shadowRoot; i++) {
      await new Promise(r => setTimeout(r, 25))
    }
    const sampleNonZero = selector => {
      const canvas = selector === '.pt-letter canvas'
        ? layer.querySelector('.pt-letter > div')?.shadowRoot?.querySelector('canvas')
        : layer.querySelector(selector)
      if (!canvas) return -1
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let n = 0
      for (let i = 3; i < data.length; i += 400) if (data[i] > 0) n++
      return n
    }
    const postcardBtn = layer.querySelector('.pt-postcard button')
    const beforePressed = postcardBtn?.getAttribute('aria-pressed')
    postcardBtn?.click()
    await new Promise(r => setTimeout(r, 80))
    const afterPressed = postcardBtn?.getAttribute('aria-pressed')

    const metrics = Array.from(layer.querySelectorAll('.pt-unit')).map(u => {
      const r = u.getBoundingClientRect()
      return { tpl: u.dataset.paperTemplate, w: Math.round(r.width), h: Math.round(r.height) }
    })
    return {
      nativeHidden: document.querySelector('.dsh-tavern-script-part > div').hidden,
      layerHidden: layer.hidden,
      postcardPixels: sampleNonZero('.pt-postcard canvas'),
      letterPixels: sampleNonZero('.pt-letter canvas'),
      beforePressed,
      afterPressed,
      metrics
    }
  }, view)

  assert.equal(out.nativeHidden, true)
  assert.equal(out.layerHidden, false)
  assert.ok(out.postcardPixels > 50, '接管后明信片 Canvas 像素不应被清空: ' + out.postcardPixels)
  assert.ok(out.letterPixels > 50, '接管后火漆信 Canvas 像素不应被清空: ' + out.letterPixels)
  assert.equal(out.beforePressed, 'false')
  assert.equal(out.afterPressed, 'true', '接管后明信片点击仍应正常翻面')
  for (const m of out.metrics) {
    assert.ok(m.w > 200 && m.h > 20, `${m.tpl} 在收缩 flex 容器下不应塌缩: ${m.w}x${m.h}`)
  }
})

test('通用 8 件支持 FIXED_IMAGE_TEMPLATES 底图配置且体征监测仪五套皮肤均命中对应预制底图', async t => {
  const universal8 = ['archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals']
  for (const tpl of universal8) {
    assert.ok(FIXED_IMAGE_TEMPLATES.includes(tpl), `${tpl} 应包含在 FIXED_IMAGE_TEMPLATES 中`)
  }

  // 验证服务端支持编辑通用 8 件绑定图库 imageId 与上传自定义 cover，并支持 .dshpt 打包解包往返
  const service = await makeHarness(t)
  const init = await service.request({ sessionId: 's1', op: 'read' })
  const webpBytes = await readFile(new URL('../tavern-plugin/lib/paper-theater/headland.webp', import.meta.url))
  const saved = await service.request({
    sessionId: 's1',
    op: 'save',
    card: init.card,
    revision: init.revision,
    enabled: true,
    selected: [...init.selected, 'paper/archive', 'paper/vitals'],
    off: [],
    overrides: {},
    custom: [{
      id: 'custom-vitals',
      base: 'vitals',
      template: 'vitals',
      name: '医疗监测仪',
      trigger: '监护',
      aliases: [],
      note: '测试贴图',
      sample: ['观察室', '心率=80', '平稳', '备注'],
      skin: '未来冷蓝',
      cover: { upload: webpBytes.toString('base64') }
    }],
    edits: {
      'paper/archive': {
        name: '档案袋',
        trigger: '档案',
        aliases: ['档案袋'],
        note: '翻阅档案',
        sample: ['旧塔维修记录', 'A-17', '灯室钥匙已交还。', '请核对。'],
        skin: '牛皮档案',
        imageId: 'headland'
      }
    }
  })
  const paperGroup = saved.view.groups.find(g => g.id === 'paper')
  const editedArchive = paperGroup.items.find(i => i.key === 'paper/archive')
  assert.equal(editedArchive.imageId, 'headland')
  assert.ok(editedArchive.image?.src, '通用道具绑定 imageId 后应解析出 image.src')
  const customVitals = saved.view.groups.find(g => g.id === 'custom').items.find(i => i.id === 'custom-vitals')
  assert.ok(customVitals.image?.src && customVitals.coverDigest, '通用道具上传 cover 后应保存并解析 image.src')

  const exported = await service.exportPack({ sessionId: 's1', scope: 'group', groupId: 'paper' })
  const unpacked = await unpackPaperTheaterArchive({ bytes: exported.bytes })
  const packedArchive = unpacked.reading.items.find(i => i.id === 'archive')
  assert.ok(packedArchive?.image, '导出 .dshpt 应保留通用道具绑定的固定底图')

  // 验证 prints.js 对体征监测仪五套材质（含“未来冷蓝”）精确匹配对应预制瓦片
  const manifest = JSON.parse(await readFile(new URL('../tavern-plugin/lib/paper-theater/prints/manifest.json', import.meta.url), 'utf8'))
  const prevPrints = globalThis.__DSH_PAPER_PRINTS__
  const prevPrefix = globalThis.__DSH_PRINT_PREFIX__
  const prevBitmap = globalThis.createImageBitmap
  const prevLocation = globalThis.location
  try {
    globalThis.__DSH_PAPER_PRINTS__ = manifest
    globalThis.__DSH_PRINT_PREFIX__ = '/api/dsh-tavern/paper-media?print='
    globalThis.createImageBitmap = async () => ({})
    Object.defineProperty(globalThis, 'location', { value: { protocol: 'http:' }, configurable: true })
    const expected = [
      ['现代医疗白塑料', 'white'],
      ['军用哑黑', 'black'],
      ['工业拉丝灰', 'grey'],
      ['复古绿 CRT', 'crt'],
      ['未来冷蓝', 'blue'],
      ['冰蓝医疗壳', 'blue']
    ]
    for (const [preset, code] of expected) {
      const entry = matchPrintEntry({
        block: { item: { template: 'vitals' } },
        props: { skin: { preset } }
      })
      assert.equal(entry?.skinPreset, code, `体征监测仪材质「${preset}」应匹配 vitals:tile:${code}`)
    }
  } finally {
    globalThis.__DSH_PAPER_PRINTS__ = prevPrints
    globalThis.__DSH_PRINT_PREFIX__ = prevPrefix
    globalThis.createImageBitmap = prevBitmap
    if (prevLocation === undefined) delete globalThis.location
    else Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true })
  }
})
