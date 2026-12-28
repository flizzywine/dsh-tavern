// Desktop profile switching and Tavern installation management.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import sharp from 'sharp'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createPluginDataStore } from '../tavern-plugin/lib/domain/plugin-data-store.js'
import { apply as applyMedals, name as medalPlugin } from '../tavern-plugin/packages/dsh-tavern-achievements/lib/index.js'
import { readAchievementLibrary } from '../tavern-plugin/packages/dsh-tavern/lib/achievements.mjs'

const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern/client.js', import.meta.url), 'utf8')

async function mount(status, calls = [], options = {}) {
  const inTavern = options.inTavern ?? (status.activeIsLink === true && status.linkTargetName === 'tavern')
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  // The Tavern client sets this flag on pages where it loaded.
  if (inTavern) dom.window.__dshTavernLoaded = true
  if (options.next) dom.window.desktopNext = { state: async () => ({}), command: options.next }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = (await import('react')).default
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const reply = async (endpoint, payload) => {
    calls.push([endpoint, payload])
    if (options.rpc) return options.rpc(endpoint, payload)
    if (endpoint === 'achievements') return { ok: true, value: [] }
    if (endpoint === 'shortcut') return { ok: true, value: { path: '/Users/me/Desktop/DSH 酒馆.app', existed: false } }
    return endpoint === 'status' ? { ok: true, value: status } : { ok: true, value: { closesApp: true } }
  }
  let mounting = []
  const rpc = (_channel, endpoint, payload) => {
    const request = reply(endpoint, payload)
    mounting?.push(request)
    return request
  }
  let module
  dom.window.__ModuleLoader__ = { load: ({ factory }) => { module = factory(name => name === 'react' ? React : undefined) } }
  new Function('window', source)(dom.window)
  let registered, page
  const dictionaries = {}
  const ctx = {
    locale: { bind: () => key => dictionaries.zh[key] ?? key, register: (_ns, value) => Object.assign(dictionaries, value) },
    connection: { rpc: { call: rpc } },
    effect: run => run(),
    inject: (services, inject) => {
      assert.deepEqual(services, ['tavernUi'])
      if (options.callHost) inject({ tavernUi: { callHost: options.callHost }, effect: run => run() })
    },
    slots: { inject: (_name, run) => run(), register: (meta, component) => { registered = meta; page = component; return () => {} } }
  }
  await act(async () => { module.apply(ctx) })
  if (!registered) return { registered: false, calls, dispose: () => dom.window.close() }
  const root = createRoot(dom.window.document.getElementById('root'))
  await act(async () => { root.render(React.createElement(page, registered.inject())) })
  const initialRequests = mounting
  mounting = null
  await act(async () => { await Promise.allSettled(initialRequests) })
  return { dom, act, label: () => registered.label(), text: () => dom.window.document.body.textContent, button: () => dom.window.document.querySelector('.pb-bar .pb-btn'), calls, dispose: () => act(() => root.unmount()) }
}

const tavernProfile = { name: 'tavern', bundles: ['dsh-tavern-plugin', 'dsh-tavern'], hasBridge: true, hasNodeModules: true }
const coverA = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEALmk0mk0iIiIiIgBoSygABc6zbAAA'
const coverB = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

test('原版 Profile 隐藏旧版补记的空白卡，成就库只展示有真实解锁记录的卡', async t => {
  const home = await mkdtemp(join(tmpdir(), 'launcher-achievements-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  assert.deepEqual(await readAchievementLibrary(home), [])
  const data = join(home, 'profile-data', 'tavern', 'data', 'plugin-data')
  await mkdir(data, { recursive: true })
  const unlockedAt = Date.UTC(2026, 9, 22)
  const locked = { id: 'silver', title: '传奇冒险者', rounds: 300, earned: false, unlockedAt: null }
  const backfill = { id: 'starter', title: '佳作', rounds: 50, earned: true, unlockedAt: null }
  const write = achievements => writeFile(join(data, 'dsh-tavern-adventure-medal.json'), JSON.stringify({ version: 1, achievements }))
  const status = { activeName: 'desktop', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const options = {
    rpc: async endpoint => ({ ok: true, value: endpoint === 'achievements' ? await readAchievementLibrary(home) : status }),
  }
  await write([backfill, locked])
  assert.deepEqual(await readAchievementLibrary(home), [])
  const emptyPage = await mount(status, [], options)
  try {
    assert.equal(emptyPage.calls.some(([endpoint]) => endpoint === 'achievements'), true)
    assert.doesNotMatch(emptyPage.text(), /成就库|佳作|传奇冒险者/)
  } finally {
    await emptyPage.dispose()
  }

  const historical = { ...locked, id: 'gold', title: '故事收藏家', rounds: 500, earned: true, unlockedAt, cover: 'https://external.example/art.webp' }
  const bronze = { id: 'bronze', title: '小有名气', rounds: 100, earned: true, unlockedAt, cardName: '测试卡甲', cover: coverA,
    contextChars: 1263067, startedAt: Date.UTC(2026, 9, 20, 12), turnCount: 105 }
  await write([backfill, bronze, locked, historical])
  const page = await mount(status, [], options)
  try {
    const library = page.dom.window.document.querySelector('section[aria-label="成就库"]')
    const cards = library.querySelectorAll('.pb-achievement-card')
    assert.equal(cards.length, 2)
    const earned = cards[0]
    assert.equal(earned.dataset.tier, 'bronze')
    assert.equal(earned.textContent.match(/名篇/g)?.length, 1)
    assert.match(cards[1].textContent, /史诗/)
    assert.doesNotMatch(library.textContent, /冒险|小有名气|故事收藏家/)
    assert.equal(earned.querySelector('.achievement-art-badge').textContent, '100')
    assert.equal(earned.querySelector('.achievement-art-badge').getAttribute('aria-hidden'), 'true')
    assert.equal(earned.querySelector('.achievement-art-cover').getAttribute('src'), coverA)
    assert.equal(earned.querySelector('[data-stat="name"] b').textContent, '测试卡甲')
    assert.equal(earned.querySelector('[data-stat="words"] b').textContent, bronze.contextChars.toLocaleString() + ' 字')
    assert.deepEqual([...earned.querySelectorAll('[data-stat]')].map(row => row.dataset.stat), ['name', 'words', 'date'])
    const sticker = earned.querySelector('.achievement-art-sticker')
    assert.equal(sticker.textContent, '游玩满 100 轮！')
    assert.equal(sticker.nextElementSibling, earned.querySelector('.achievement-art-title'))
    assert.equal(sticker.nextElementSibling.textContent, '名篇')
    assert.equal(earned.textContent.match(/游玩满/g)?.length, 1)
    assert.equal(earned.querySelector('[data-stat="date"] b').textContent, '2026.10.20')
    assert.equal(cards[1].querySelector('.achievement-art-cover'), null)
    assert.equal(cards[1].querySelector('[data-stat="words"] b').textContent, '—')
    assert.equal(earned.querySelector('time').dateTime, new Date(unlockedAt).toISOString())
    assert.doesNotMatch(library.textContent, /传奇|未解锁/)
  } finally {
    await page.dispose()
  }
})

test('正式启动器没有成就测试入口，解锁后刷新已经打开的成就库', async () => {
  let tiers = [
    ['starter', '佳作', 50], ['bronze', '名篇', 100], ['silver', '传奇', 300],
    ['gold', '史诗', 500], ['rainbow', '神话', 1000],
  ].map(([id, title, rounds]) => ({ id, title, rounds, earned: false, unlockedAt: null }))
  const status = { activeName: 'tavern', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const page = await mount(status, [], { inTavern: true,
    rpc: async endpoint => ({ ok: true, value: endpoint === 'achievements' ? tiers : status }) })
  try {
    const win = page.dom.window
    assert.doesNotMatch(page.text(), /成就测试|神话/)
    assert.equal(win.document.querySelectorAll('.pb-achievement-card').length, 0)
    const refresh = win.document.querySelector('.pb-achievement-library button')
    assert.equal(refresh.textContent, '刷新成就')
    await page.act(async () => refresh.click())
    assert.match(win.document.querySelector('.pb-achievement-library [role="alert"]').textContent, /启用成就插件/)
    const contextChars = 9800
    tiers = [{ ...tiers[0], earned: true, cardName: '测试卡乙', cover: coverB, contextChars }, ...tiers.slice(1)]
    await page.act(async () => win.dispatchEvent(new win.Event('dsh-tavern-achievements:unlocked')))
    const library = win.document.querySelector('.pb-achievement-library')
    assert.doesNotMatch(page.text(), /成就测试|神话/)
    assert.equal(library.querySelector('.pb-achievement-card').dataset.tier, 'starter')
    assert.equal(library.querySelector('.achievement-art-cover').getAttribute('src'), coverB)
    assert.equal(library.querySelector('[data-stat="words"] b').textContent, contextChars.toLocaleString() + ' 字')
  } finally {
    await page.dispose()
  }
})

test('成就库补读后来添加的封面并保留历史解锁记录', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-achievement-cover-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dataRoot = join(home, 'profile-data', 'tavern', 'data')
  const files = createFileResourceStore({ dataRoot })
  await files.ensure()
  const addedPath = 'cards/后来加封面.json'
  const otherPath = 'cards/同名.json'
  const renamedPath = 'cards/改名后.json'
  await Promise.all([addedPath, otherPath, renamedPath].map(path => files.writeWorking(path, '{"name":"同名人物"}')))
  const startedAt = Date.UTC(2026, 9, 20), unlockedAt = Date.UTC(2026, 9, 22)
  const tier = { earned: true, cardName: '同名人物', unlockedAt, contextChars: 1200 }
  const achievements = [
    { ...tier, id: 'starter', title: '佳作', rounds: 50, startedAt },
    { ...tier, id: 'bronze', title: '名篇', rounds: 100 },
    { ...tier, id: 'silver', title: '传奇', rounds: 300, chatId: 'linked', cardPath: 'cards/改名前.json', cover: coverA },
    { ...tier, id: 'gold', title: '史诗', rounds: 500, cardName: '旧存档人物', startedAt: startedAt + 3 },
  ]
  const store = createPluginDataStore({ dataRoot })
  await store.save(medalPlugin, { version: 1, achievements })
  await writeFile(join(dataRoot, 'index.json'), JSON.stringify({ chats: [
    { id: 'legacy', cardPath: addedPath, cardName: tier.cardName, createdAt: startedAt },
    { id: 'other', cardPath: otherPath, cardName: tier.cardName, createdAt: startedAt + 1 },
    { id: 'linked', cardPath: renamedPath, cardName: '改名后', createdAt: startedAt + 2 },
    { id: 'remaining', cardPath: addedPath, cardName: '旧存档人物', createdAt: startedAt + 4 },
    { id: 'newer', cardPath: otherPath, cardName: '旧存档人物', createdAt: unlockedAt + 1 },
  ] }))
  const initial = await readAchievementLibrary(home)
  assert.equal(initial[0].cover, undefined)
  assert.equal(initial[2].cover, coverA)

  async function setCover(path, background) {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer()
    await files.setCardCover(path, png, () => '{"name":"同名人物"}')
  }
  await setCover(addedPath, '#ed3250')
  await setCover(otherPath, '#4455ef')
  await setCover(renamedPath, '#aa58dd')
  const refreshed = await readAchievementLibrary(home)
  assert.match(refreshed[0].cover, /^data:image\/webp;base64,/)
  assert.equal(refreshed[1].cover, undefined, '无来源记录的同名卡有歧义时不猜封面')
  assert.match(refreshed[2].cover, /^data:image\/webp;base64,/)
  assert.notEqual(refreshed[2].cover, coverA, '已记录来源的成就跟随人物卡改名和更换封面')
  assert.equal(refreshed[3].cover, refreshed[0].cover, '旧存档已移除时，按解锁前的唯一同名卡找回封面')
  assert.deepEqual(refreshed.map(({ cover, ...record }) => record), initial.map(({ cover, ...record }) => record))
  await setCover(addedPath, '#1c7f3f')
  assert.notEqual((await readAchievementLibrary(home))[0].cover, refreshed[0].cover)
  assert.deepEqual((await store.read(medalPlugin)).achievements, achievements)
})

test('成就封面在独立编码进程生成 WebP、拒绝坏图，且不在宿主进程加载 sharp/libvips (#1841)', async t => {
  const exec = promisify(execFile)
  const home = await mkdtemp(join(tmpdir(), 'tavern-achievement-cover-isolation-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dataRoot = join(home, 'profile-data', 'tavern', 'data')
  const files = createFileResourceStore({ dataRoot })
  await files.ensure()

  const validCard = 'cards/大图封面.json'
  const brokenCard = 'cards/坏图封面.json'
  await files.writeWorking(validCard, '{"name":"大图封面"}')
  await files.writeWorking(brokenCard, '{"name":"坏图封面"}')
  const bigPng = await sharp({ create: { width: 960, height: 1440, channels: 3, background: '#5279aa' } }).png().toBuffer()
  await files.setCardCover(validCard, bigPng)
  await files.setCardCover(brokenCard, bigPng)
  await writeFile(join(dataRoot, 'card-covers', '坏图封面.png'), Buffer.from('\x89PNG\r\n\x1a\ncorrupted-payload'))

  const readerUrl = new URL('../tavern-plugin/lib/domain/achievement-cover.js', import.meta.url).href
  const script = `
    const { createAchievementCoverReader } = await import(${JSON.stringify(readerUrl)})
    const readCover = createAchievementCoverReader(${JSON.stringify(dataRoot)})
    const valid = await readCover(${JSON.stringify(validCard)})
    const broken = await readCover(${JSON.stringify(brokenCard)})
    const loaded = process.report.getReport().sharedObjects.filter(name => /sharp|libvips/i.test(name))
    console.log(JSON.stringify({ valid, broken, loaded }))
  `
  const { stdout } = await exec(process.execPath, ['--input-type=module', '--eval', script], {
    windowsHide: true,
    env: process.env,
  })
  const result = JSON.parse(stdout)
  assert.deepEqual(result.loaded, [], '宿主进程不应加载 sharp 或 libvips 动态库')
  assert.match(result.valid, /^data:image\/webp;base64,/)
  assert.equal(result.broken, undefined, '坏图应返回 undefined')

  const decoded = Buffer.from(result.valid.slice('data:image/webp;base64,'.length), 'base64')
  assert.ok(decoded.length <= 150_000)
  const meta = await sharp(decoded).metadata()
  assert.equal(meta.format, 'webp')
  assert.equal(meta.width, 480)
  assert.equal(meta.height, 720)
})

test('启动器从旧存档补记成就，保留原卡片并继续提示新结算的成就', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-achievements-refresh-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  t.mock.property(process, 'env', { ...process.env, DSH_HOME: home })
  const dataRoot = join(home, 'profile-data', 'tavern', 'data')
  const profile = join(home, 'profiles', 'tavern')
  await Promise.all(['chats', 'automation'].map(dir => mkdir(join(dataRoot, dir), { recursive: true })))
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    dshTavern: { source: fileURLToPath(new URL('..', import.meta.url)) },
  }))
  const createdAt = Date.UTC(2026, 9, 20)
  const writeChat = async (id, rounds) => {
    const messages = [{ role: 'assistant', greeting: true, text: '开场' }]
    for (let i = 0; i < rounds; i++) messages.push({ role: 'user', text: '问' }, { role: 'assistant', text: '答' })
    await writeFile(join(dataRoot, 'chats', id + '.json'), JSON.stringify({ id, createdAt, messages }))
  }
  await writeChat('recent', 100)
  await writeChat('legacy', 300)
  const automationId = 'test-01234567-89ab-cdef-0123-456789abcdef'
  await writeFile(join(dataRoot, 'automation', automationId + '.json'), JSON.stringify({ sessionId: automationId }))
  const chats = [
    { id: 'recent', sessionId: 'recent-game', cardName: '百轮存档', cardPath: 'cards/百轮存档.json', createdAt, updatedAt: 2, preview: { turnCount: 100 } },
    { id: 'legacy', cardName: '旧版存档', createdAt, updatedAt: 1 },
    { id: 'automation', sessionId: automationId, updatedAt: 3, preview: { turnCount: 1000 } },
    { id: 'workbench', sessionId: 'workbench-game', mode: 'card', updatedAt: 4, preview: { turnCount: 1000 } },
    { id: 'compatibility', sessionId: 'compatibility-game', requestMode: 'sillytavern', updatedAt: 5, preview: { turnCount: 1000 } },
  ]
  const writeIndex = () => writeFile(join(dataRoot, 'index.json'), JSON.stringify({ chats }))
  await writeIndex()

  const store = createPluginDataStore({ dataRoot })
  const existing = { id: 'gold', title: '史诗', rounds: 500, earned: true, unlockedAt: createdAt, cardName: '已解锁档位' }
  await store.save('dsh-tavern-adventure-medal', { version: 1, achievements: [
    { id: 'starter', title: '佳作', rounds: 50, earned: true, unlockedAt: null },
    existing,
  ] })
  const handlers = new Map()
  const notifications = []
  let settle
  applyMedals({
    tavern: {
      handle: (name, handler) => handlers.set(name, handler),
      onTurnSettled: handler => { settle = handler },
      readPluginData: () => store.read(medalPlugin),
      savePluginData: ({ data }) => store.save(medalPlugin, data),
      publishState: event => notifications.push(event),
    },
    effect: run => run(),
  })

  const status = { activeName: 'tavern', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  let scan
  let readLibrary
  const page = await mount(status, [], {
    inTavern: true,
    callHost: (name, args) => (scan = handlers.get(name)(args)),
    rpc: async endpoint => {
      if (endpoint !== 'achievements') return { ok: true, value: status }
      readLibrary = readAchievementLibrary(home)
      return { ok: true, value: await readLibrary }
    },
  })
  try {
    const library = page.dom.window.document.querySelector('.pb-achievement-library')
    const tiers = () => [...library.querySelectorAll('.pb-achievement-card')].map(card => card.dataset.tier)
    const button = library.querySelector('button')
    assert.deepEqual(tiers(), ['gold'])
    const clickRefresh = () => page.act(async () => {
      button.click()
      await scan
      await readLibrary
    })
    await clickRefresh()
    // 原有「已解锁档位」gold + 「百轮存档」starter/bronze + 「旧版存档」starter/bronze/silver，不同人物卡各自独立解锁
    assert.deepEqual(tiers(), ['gold', 'starter', 'bronze', 'starter', 'bronze', 'silver'])
    assert.match(library.textContent, /已补记 5 项成就/)
    const saved = await readAchievementLibrary(home)
    assert.deepEqual(saved[0], existing)
    assert.equal(saved[1].cardName, '百轮存档')
    assert.equal(saved[2].cardName, '百轮存档')
    assert.equal(saved[2].contextChars, 202)
    assert.equal(saved[3].cardName, '旧版存档')
    assert.equal(saved[5].turnCount, 300)
    const recorded = (await store.read(medalPlugin)).achievements
    assert.equal(recorded[2].cardPath, 'cards/百轮存档.json')
    assert.equal(recorded[2].chatId, 'recent')
    assert.deepEqual(recorded[0], existing)
    assert.equal((await store.read('dsh-tavern-adventure-medal')).achievements.length, 2)
    assert.deepEqual(notifications, [])

    // 同一人物卡的同档位不会重复补记
    await clickRefresh()
    assert.match(library.textContent, /没有新的成就可补记/)
    assert.deepEqual(await readAchievementLibrary(home), saved)

    // 另一张新卡达到 50 轮时，尽管已有卡片拿过 starter，新卡仍应正常触发 starter 弹窗并入库
    await writeChat('fresh-card', 55)
    chats.push({ id: 'fresh-card', sessionId: 'fresh-game', cardName: '新人物卡', cardPath: 'cards/新人物卡.json', createdAt, updatedAt: 6, preview: { turnCount: 55 } })
    await writeIndex()
    await settle({ gameId: 'fresh-game' })
    assert.deepEqual(notifications.at(-1), { gameId: 'fresh-game', name: 'achievement', data: { id: 'starter' } })
    const claim = handlers.get(medalPlugin + '/claim-achievement')
    assert.equal(claim({ gameId: 'fresh-game', id: 'starter' }).cardName, '新人物卡')
    // 同一张新卡再次结算 56 轮不再重复触发 starter
    chats.at(-1).preview.turnCount = 56
    await writeIndex()
    await settle({ gameId: 'fresh-game' })
    assert.equal(notifications.length, 1)

    chats[0].preview.turnCount = 1000
    await writeIndex()
    const [, refreshed] = await Promise.all([settle({ gameId: 'recent-game' }), handlers.get(medalPlugin + '/refresh-achievements')()])
    assert.deepEqual(refreshed, { added: 0 })
    assert.deepEqual(notifications.at(-1), { gameId: 'recent-game', name: 'achievement', data: { id: 'rainbow' } })
    assert.equal(claim({ gameId: 'recent-game', id: 'rainbow' }).title, '神话')
    assert.equal(claim({ gameId: 'recent-game', id: 'rainbow' }), null)
  } finally {
    await page.dispose()
  }
})

test('NEXT 共用酒馆启动器和更新状态，通过原生 Profile 切换', async () => {
  const nativeCalls = []
  const token = 'f12bdd91-b896-4288-a13e-400c499b5323'
  const status = { host: 'next', activeName: 'desktop', appKind: 'desktop', desktopApp: true,
    profiles: [tavernProfile], installation: { available: true } }
  const calls = []
  let settle
  let entered
  const nativeStarted = new Promise(resolve => { entered = resolve })
  const page = await mount(status, calls, {
    next: command => {
      nativeCalls.push(command)
      return new Promise(resolve => { settle = resolve; entered() })
    },
    rpc: async endpoint => ({ ok: true, value: endpoint === 'check-next-switch' ? { target: 'tavern', token } : status }),
  })
  try {
    assert.equal(page.label(), '酒馆启动器')
    const logo = page.dom.window.document.querySelector('.pb-head img')
    assert.equal(logo.getAttribute('src'), '/profile-bridge/logo.png')
    assert.equal(logo.alt, '')
    assert.match(page.text(), /检查更新/)
    assert.match(page.text(), /删除 DSH 酒馆/)
    await page.act(async () => { page.button().click(); await nativeStarted })
    assert.deepEqual(nativeCalls, [{ type: 'switch', name: 'tavern' }])
    assert.deepEqual(page.calls.slice(-2), [
      ['check-next-switch', { target: 'tavern' }],
      ['start-next-switch', { token }],
    ])
    await page.act(async () => settle())
    assert.deepEqual(page.calls.at(-1), ['release-next-switch', { token }])
  } finally {
    await page.dispose()
  }
})

test('NEXT 缺少原生切换接口时显示原因并且不预约切换', async () => {
  const status = { host: 'next', activeName: 'desktop', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const page = await mount(status)
  try {
    await page.act(async () => page.button().click())
    assert.match(page.text(), /当前窗口没有提供 NEXT 的 Profile 切换功能/)
    assert.equal(page.calls.some(([endpoint]) => endpoint === 'check-next-switch'), false)
  } finally { await page.dispose() }
})

test('NEXT 切入前发现独立酒馆正在运行时保留当前窗口', async () => {
  const status = { host: 'next', activeName: 'desktop', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const calls = []
  const page = await mount(status, [], {
    next: command => calls.push(command),
    rpc: async endpoint => endpoint === 'check-next-switch'
      ? { ok: false, error: { message: '独立酒馆服务仍在运行' } }
      : { ok: true, value: endpoint === 'status' ? status : [] },
  })
  try {
    await page.act(async () => page.button().click())
    assert.deepEqual(calls, [])
    assert.match(page.text(), /独立酒馆服务仍在运行/)
    assert.equal(page.button().disabled, false)
  } finally { await page.dispose() }
})

test('NEXT 原生切换命令失败时释放切换锁并展示原错误', async () => {
  const status = { host: 'next', activeName: 'desktop', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const token = 'f12bdd91-b896-4288-a13e-400c499b5323'
  const page = await mount(status, [], {
    next: async command => {
      assert.deepEqual(command, { type: 'switch', name: 'tavern' })
      throw new Error('原生切换被拒绝')
    },
    rpc: async endpoint => {
      if (endpoint === 'check-next-switch') return { ok: true, value: { target: 'tavern', token } }
      if (endpoint === 'release-next-switch') return { ok: false, error: { message: '释放失败应被忽略' } }
      return { ok: true, value: endpoint === 'status' ? status : [] }
    },
  })
  try {
    await page.act(async () => page.button().click())
    assert.deepEqual(page.calls.slice(-3), [
      ['check-next-switch', { target: 'tavern' }],
      ['start-next-switch', { token }],
      ['release-next-switch', { token }],
    ])
    assert.match(page.text(), /原生切换被拒绝/)
    assert.doesNotMatch(page.text(), /释放失败应被忽略/)
    assert.equal(page.button().disabled, false)
  } finally { await page.dispose() }
})

test('NEXT 区分链接的原版 Profile 和无法切换的原版 Profile', async () => {
  const cases = [
    [[{ ...tavernProfile, name: 'desktop', isLink: true, linkTargetName: 'tavern' }], /官方 DeepSeek Harness.*酒馆启动器.*切回原版 DSH/],
    [[], /桌面设置 → Profile/],
  ]
  for (const [profiles, hint] of cases) {
    const page = await mount({ host: 'next', activeName: 'tavern', appKind: 'desktop', desktopApp: true,
      profiles: [...profiles, tavernProfile] }, [], { next() {} })
    try {
      assert.match(page.text(), hint)
      assert.doesNotMatch(page.text(), /找不到原版 DSH 的备份/)
      assert.equal(page.button(), null)
    } finally {
      await page.dispose()
    }
  }
})

test('NEXT 先准备更新，等用户确认后才请求原生退出', async () => {
  const order = []
  const status = { host: 'next', activeName: 'tavern', appKind: 'desktop', desktopApp: true,
    profiles: [{ ...tavernProfile, name: 'desktop' }, tavernProfile], installation: { available: true } }
  const available = { phase: 'update-available', canUpdate: true }
  let preparing = false
  const page = await mount(status, [], {
    next: async command => {
      order.push(command)
      throw Error('native quit unavailable')
    },
    rpc: async (endpoint, payload) => {
      if (endpoint === 'status') return { ok: true, value: preparing ? { ...status, nextUpdatePreparation: 'ready',
        lastResult: { status: 'pending', mode: 'install', stamp: 'next-update' } } : status }
      if (endpoint === 'start-update') {
        order.push(endpoint)
        preparing = true
        return { ok: true, value: { ...available, canUpdate: false, scheduled: { stamp: 'next-update' } } }
      }
      if (endpoint === 'restart-update') {
        order.push([endpoint, payload])
        return { ok: true, value: { confirmed: true } }
      }
      return { ok: true, value: available }
    },
  })
  try {
    assert.match(page.text(), /准备更新期间可以继续使用酒馆/)
    await page.act(async () => namedButton(page, '准备更新').click())
    assert.deepEqual(order, ['start-update'])
    assert.ok(page.dom.window.document.querySelector('progress'))
    assert.doesNotMatch(page.text(), /从应用菜单或托盘退出/)
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
    assert.match(page.text(), /新版已准备好/)
    assert.deepEqual(order, ['start-update'])
    await page.act(async () => namedButton(page, '重启并应用更新').click())
    assert.deepEqual(order, ['start-update', ['restart-update', { stamp: 'next-update' }], { type: 'quit' }])
    assert.match(page.text(), /从应用菜单或托盘退出/)
    assert.equal(page.dom.window.document.querySelector('[role="alert"]'), null)
  } finally {
    await page.dispose()
  }
})

test('快捷方式打开的独立酒馆窗口：不给切换按钮，只说明原版 DSH 直接打开', async () => {
  // 桌面版此时是原版（没有链接），这一页却是酒馆：以页面为准，不能给出「切到 DSH 酒馆」。
  const status = { appKind: 'desktop', desktopApp: false, activeIsLink: false, backups: [], profiles: [tavernProfile] }
  const page = await mount(status, [], { inTavern: true })
  assert.equal(page.label(), '酒馆启动器')
  assert.doesNotMatch(page.text(), /切到 DSH 酒馆/)
  assert.match(page.text(), /独立窗口/)
  const open = [...page.dom.window.document.querySelectorAll('button')].find(item => item.textContent === '打开原版 DSH')
  assert.ok(open, '给一个直接打开原版 DSH 的按钮')
  await page.act(async () => { open.click() })
  assert.deepEqual(page.calls.at(-1), ['openOriginal', {}])
  page.dispose()
})


test('重开页面后切换失败显示在折叠日志之外；文本不会解析成 HTML', async () => {
  const page = await mount({ appKind: 'desktop', profiles: [tavernProfile], lastResult: {
    status: 'failed', message: '<img src=x onerror=alert(1)> EBUSY desktop', logPath: 'C:\\dsh\\profile-bridge\\last-run.log',
  } })
  const alert = page.dom.window.document.querySelector('[role="alert"]')
  assert.ok(alert)
  assert.equal(alert.closest('details'), null)
  assert.match(alert.textContent, /上次切换失败.*EBUSY desktop/)
  assert.match(alert.textContent, /last-run.log/)
  assert.equal(alert.querySelector('img'), null)
  await page.act(async () => { page.button().click() })
  assert.equal(page.dom.window.document.querySelector('[role="alert"]'), null, 'accepted retry replaces previous failure with pending')
  page.dispose()
})

test('切换已完成后启动失败，提示手动打开桌面并保留实际配置', async () => {
  const page = await mount({ appKind: 'desktop', desktopApp: true, activeIsLink: true, linkTargetName: 'tavern',
    profiles: [tavernProfile], backups: ['desktop.fresh-test'],
    lastResult: { status: 'failed', mode: 'link', code: 'relaunch-failed', message: '切换完成。请手动启动。' } })
  try {
    assert.match(page.text(), /当前配置 · DSH 酒馆/)
    assert.match(page.text(), /桌面启动失败.*手动启动/)
    assert.doesNotMatch(page.text(), /上次切换失败/)
  } finally { await page.dispose() }
})

test('等待退出时禁用重复切换，超时结果不需要重新打开页面即可看到', async () => {
  let status = { appKind: 'desktop', profiles: [tavernProfile], lastResult: { status: 'pending', stamp: '1' } }
  const page = await mount(status, [], { rpc: async () => ({ ok: true, value: status }) })
  assert.equal(page.button().disabled, true)
  status = { ...status, lastResult: { status: 'failed', stamp: '1', message: '等待桌面退出超时' } }
  await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
  assert.match(page.dom.window.document.querySelector('[role="alert"]').textContent, /等待桌面退出超时/)
  assert.equal(page.button().disabled, false)
  page.dispose()
})

test('启动器轮询遇到临时缺失的结果仍能显示退出超时并恢复切换按钮', async () => {
  const base = { appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  let status = base
  const page = await mount(base, [], { rpc: async endpoint => ({ ok: true, value: endpoint === 'status'
    ? status : endpoint === 'link' ? { stamp: 'one', closesApp: true } : [] }) })
  try {
    await page.act(async () => page.button().click())
    status = { progressOnly: true }
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
    assert.deepEqual(page.calls.filter(([name]) => name === 'status').at(-1), ['status', { pendingSwitch: 'one' }])
    assert.equal(page.button().textContent, '取消切换')
    status = { ...base, lastResult: { mode: 'link', status: 'failed', stamp: 'one', message: '退出超时' } }
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
    assert.match(page.dom.window.document.querySelector('[role="alert"]').textContent, /退出超时/)
    assert.equal(page.button().disabled, false)
  } finally { await page.dispose() }
})

test('默认配置损坏时可独立重置，仍可切换并看到清理警告', async () => {
  const status = { appKind: 'desktop', desktopApp: true, profiles: [tavernProfile], defaultProfileError: 'bad JSON',
    lastResult: { status: 'succeeded', mode: 'unlink', warning: '旧链接未能清理' } }
  const page = await mount(status, [], { rpc: async endpoint => ({ ok: true, value: endpoint === 'status'
    ? status : endpoint === 'set-default' ? { defaultProfile: null } : [] }) })
  try {
    assert.match(page.text(), /旧链接未能清理/)
    assert.equal(page.button().disabled, false)
    await page.act(async () => namedButton(page, '重置默认配置').click())
    assert.deepEqual(page.calls.at(-1), ['set-default', { profile: null }])
    assert.doesNotMatch(page.text(), /无法读取默认启动配置/)
    assert.match(page.text(), /下次从官方入口启动时打开原版 DSH/)
  } finally { await page.dispose() }
})

const managedStatus = {
  platform: 'win32', appKind: 'desktop', desktopApp: true, profiles: [tavernProfile],
  installation: { available: true, appDir: 'C:\\DSH\\apps\\dsh-tavern', profileDir: 'C:\\DSH\\profiles\\tavern', dataDir: 'C:\\DSH\\profile-data\\tavern', sharedHome: 'C:\\DSH' },
}
const namedButton = (page, text) => [...page.dom.window.document.querySelectorAll('button')].find(button => button.textContent === text)

test('Windows 独立酒馆显示更新检查和原生桌面更新指引', async () => {
  const status = { ...managedStatus, appKind: 'cli', desktopApp: false, desktopTavernWindow: true, activeName: 'tavern' }
  const page = await mount(status, [], { inTavern: true, rpc: async endpoint => ({ ok: true, value: endpoint === 'status'
    ? status : { phase: 'update-available', canUpdate: false } }) })
  try {
    assert.match(page.text(), /发现新版本/)
    assert.match(page.text(), /dsh-tavern stop --host desktop.*官方 DeepSeek Harness/)
    await page.act(async () => namedButton(page, '检查更新').click())
    assert.ok(page.calls.some(([endpoint]) => endpoint === 'check-update'))
    assert.equal(namedButton(page, '更新酒馆'), undefined)
  } finally {
    await page.dispose()
  }
})

test('CLI 复用启动器更新面板，连接中断后继续跟踪安装结果', async () => {
  const status = { host: 'cli', updateSupported: true }
  let update = { phase: 'idle', canUpdate: true, currentVersion: '3.4.0' }
  const page = await mount(status, [], { rpc: async endpoint => {
    if (endpoint === 'status') return { ok: true, value: status }
    if (endpoint === 'achievements') return { ok: true, value: [] }
    if (endpoint === 'check-update') update = { ...update, phase: 'update-available', latestVersion: '3.4.1' }
    if (endpoint === 'start-update') throw new Error('连接暂时断开')
    return { ok: true, value: update }
  } })
  try {
    assert.equal(page.label(), '酒馆启动器')
    assert.match(page.text(), /命令行版.*酒馆版本与更新/)
    assert.equal(page.button(), null)
    assert.doesNotMatch(page.text(), /切换到原版|桌面快捷方式|安装位置/)
    await page.act(async () => namedButton(page, '检查更新').click())
    assert.match(page.text(), /最新发布v3\.4\.1/)
    assert.match(page.text(), /自动重启酒馆服务/)
    page.dom.window.confirm = () => false
    await page.act(async () => namedButton(page, '更新酒馆').click())
    assert.equal(page.calls.filter(([endpoint]) => endpoint === 'start-update').length, 0)
    page.dom.window.confirm = () => true
    await page.act(async () => namedButton(page, '更新酒馆').click())
    assert.equal(namedButton(page, '检查更新'), undefined)
    update = { ...update, phase: 'completed', currentVersion: '3.4.1' }
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1550)) })
    assert.match(page.text(), /酒馆服务已重启。刷新页面即可加载新版界面。/)
    assert.equal(page.calls.filter(([endpoint]) => endpoint === 'start-update').length, 1)
  } finally {
    await page.dispose()
  }
})

test('官方酒馆启动器按提交检查同版本更新，并跟踪安装到完成', async () => {
  const tavern = { ...managedStatus, activeIsLink: true, linkTargetName: 'tavern', backups: ['desktop.fresh-test'] }
  const build = { canUpdate: true, currentVersion: '3.2.8', currentCommit: '12345678'.padEnd(40, '0') }
  const latest = { ...build, latestVersion: '3.2.8', latestCommit: 'abcdef12'.padEnd(40, '0') }
  let update = { ...build, phase: 'idle' }
  let checkResult = { ...latest, latestCommit: build.currentCommit, phase: 'up-to-date' }
  const page = await mount(tavern, [], { rpc: async endpoint => {
    if (endpoint === 'status') return { ok: true, value: tavern }
    if (endpoint === 'check-update') update = checkResult
    if (endpoint === 'start-update') update = { ...latest, phase: 'running', stage: '正在下载新版' }
    return { ok: true, value: update }
  } })
  try {
    assert.match(page.text(), /DSH Tavernv3\.2\.8 · 12345678/)
    await page.act(async () => namedButton(page, '检查更新').click())
    assert.match(page.text(), /已是最新版本/)
    assert.equal(namedButton(page, '更新酒馆'), undefined)

    checkResult = { ...latest, phase: 'update-available' }
    await page.act(async () => namedButton(page, '检查更新').click())
    assert.match(page.text(), /最新发布v3\.2\.8 · abcdef12/)
    assert.match(page.text(), /发现新版本/)
    assert.equal([...page.dom.window.document.querySelectorAll('.pb-builds a')].at(-1).href, `https://github.com/flizzywine/dsh-tavern/commit/${latest.latestCommit}`)

    await page.act(async () => {
      namedButton(page, '更新酒馆').click()
      namedButton(page, '更新酒馆').click()
    })
    assert.equal(page.calls.filter(([endpoint]) => endpoint === 'start-update').length, 1)
    assert.match(page.text(), /正在下载新版/)
    assert.equal(namedButton(page, '重启并切换到原版 DSH').disabled, true)
    update = { ...latest, phase: 'completed', requiresRestart: true }
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1550)) })
    assert.match(page.text(), /更新已安装。请退出并重新打开/)
    assert.equal(namedButton(page, '检查更新'), undefined)
  } finally {
    await page.dispose()
  }
})

test('官方桌面在新版准备好后提供重启和手动退出提示', async () => {
  const tavern = { ...managedStatus, activeIsLink: true, linkTargetName: 'tavern' }
  const ready = { phase: 'running', canUpdate: true, cancellable: true, awaitingDesktopExit: true }
  const page = await mount(tavern, [], { rpc: async endpoint => ({
    ok: true, value: endpoint === 'status' ? tavern : endpoint === 'restart-desktop-update' ? { ...ready, closesApp: false } : ready,
  }) })
  try {
    assert.match(page.text(), /新版已准备好/)
    assert.equal(namedButton(page, '取消更新').disabled, false)
    await page.act(async () => namedButton(page, '重启并应用更新').click())
    assert.equal(page.calls.filter(([endpoint]) => endpoint === 'restart-desktop-update').length, 1)
    assert.match(page.text(), /请从应用菜单或托盘退出 DeepSeek Harness/)
  } finally {
    await page.dispose()
  }
})

test('原版桌面首次安装需要确认，排队后隐藏安装按钮', async () => {
  const interrupted = { status: 'failed', mode: 'install', code: 'install-interrupted', recoveryRequired: true, retryableInstall: true }
  for (const lastResult of [undefined, interrupted]) {
    const page = await mount({ appKind: 'desktop', desktopApp: true, installAvailable: true, profiles: [], lastResult })
    try {
      await page.act(async () => namedButton(page, '安装酒馆').click())
      assert.deepEqual(page.calls, [['achievements', {}], ['status', {}]])
      await page.act(async () => namedButton(page, '确认安装').click())
      assert.deepEqual(page.calls.at(-1), ['install', { confirmed: true }])
      assert.equal(namedButton(page, '安装酒馆'), undefined)
    } finally {
      await page.dispose()
    }
  }
})

test('安装完成后可手动添加快捷方式，并重启切换到酒馆 Profile', async () => {
  const page = await mount({
    appKind: 'desktop', desktopApp: true, installAvailable: false,
    profiles: [tavernProfile], lastResult: { status: 'succeeded', mode: 'install', stamp: 'installed' },
  })
  try {
    assert.deepEqual(page.calls, [['achievements', {}], ['status', {}]])
    await page.act(async () => namedButton(page, '添加桌面快捷方式').click())
    assert.deepEqual(page.calls.at(-1), ['shortcut', {}])
    await page.act(async () => namedButton(page, '重启并切换到 DSH 酒馆').click())
    assert.deepEqual(page.calls.at(-1), ['link', { target: 'tavern' }])
  } finally {
    await page.dispose()
  }
})

test('酒馆启动器只提供切换到原版和酒馆的入口', async () => {
  const readerProfile = { name: 'reader', bundles: ['dsh-reader', 'dsh-tavern'], hasBridge: true, hasNodeModules: true }
  const original = '重启并切换到原版 DSH'
  const tavern = '重启并切换到 DSH 酒馆'
  for (const [current, label, available, action, request] of [
    ['desktop', '原版 DSH', [tavern], tavern, ['link', { target: 'tavern' }]],
    ['reader', 'DSH 阅读器', [original, tavern], tavern, ['link', { target: 'tavern' }]],
    ['tavern', 'DSH 酒馆', [original], original, ['unlink', {}]],
  ]) {
    const linked = current !== 'desktop'
    const page = await mount({
      appKind: 'desktop', desktopApp: true, activeIsLink: linked, linkTargetName: linked ? current : undefined,
      backups: linked ? ['desktop.fresh-test'] : [], profiles: [tavernProfile, readerProfile],
    })
    assert.match(page.text(), new RegExp(`当前配置 · ${label}`))
    assert.deepEqual([...page.dom.window.document.querySelectorAll('.pb-bar button')].map(button => button.textContent), available)
    await page.act(async () => namedButton(page, action).click())
    assert.deepEqual(page.calls.at(-1), request)
    await page.dispose()
  }
})

async function enterDestination(page, value) {
  const input = page.dom.window.document.querySelector('#pb-destination')
  await page.act(async () => {
    Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }))
  })
}

test('卸载需要独立确认，保留数据和原版 DSH；重复点击只提交一次', async () => {
  let finish
  const calls = []
  const page = await mount(managedStatus, calls, { rpc: async endpoint => {
    if (endpoint === 'achievements') return { ok: true, value: [] }
    if (endpoint === 'status') return { ok: true, value: managedStatus }
    if (endpoint === 'update-status') return { ok: true, value: { phase: 'idle' } }
    return new Promise(resolve => { finish = resolve })
  } })
  await page.act(async () => namedButton(page, '删除 DSH 酒馆').click())
  assert.match(page.text(), /原版 DSH、两份资料、备份和共享凭据都会保留/)
  assert.match(page.text(), /当前宿主兼容时才会自动启用/)
  assert.deepEqual(calls.map(([endpoint]) => endpoint), ['achievements', 'status', 'update-status'])
  await page.act(async () => {
    namedButton(page, '确认删除').click()
    namedButton(page, '确认删除').click()
  })
  assert.deepEqual(calls.at(-1), ['uninstall', { confirmed: true }])
  assert.equal(calls.filter(([endpoint]) => endpoint === 'uninstall').length, 1)
  assert.equal(namedButton(page, '取消').disabled, true)
  await page.act(async () => finish({ ok: true, value: { closesApp: true } }))
  assert.match(page.text(), /操作已排队/)
  assert.equal(namedButton(page, '删除 DSH 酒馆').disabled, true)
  page.dispose()
})

test('NEXT 从酒馆配置确认删除，排队成功后请求正常退出，失败时提示手动退出', async () => {
  const steps = []
  const status = { ...managedStatus, host: 'next', activeName: 'tavern', profiles: [tavernProfile] }
  let queued = false
  const page = await mount(status, [], {
    next: async command => { steps.push(command); throw new Error('native quit unavailable') },
    rpc: async (endpoint, payload) => {
      if (endpoint === 'achievements') return { ok: true, value: [] }
      if (endpoint === 'status') return { ok: true, value: status }
      if (endpoint === 'update-status') return { ok: true, value: { phase: 'idle' } }
      steps.push([endpoint, payload])
      return queued ? { ok: true, value: { stamp: 'uninstall' } } : { ok: false, error: { message: '暂时无法排队' } }
    },
  })
  try {
    await page.act(async () => namedButton(page, '删除 DSH 酒馆').click())
    assert.match(page.text(), /删除完成后会重新打开原版 DSH/)
    assert.deepEqual(steps, [])
    await page.act(async () => namedButton(page, '确认删除').click())
    assert.deepEqual(steps, [['uninstall', { confirmed: true }]])
    assert.match(page.text(), /暂时无法排队/)
    queued = true
    await page.act(async () => namedButton(page, '确认删除').click())
    assert.deepEqual(steps.slice(1), [['uninstall', { confirmed: true }], { type: 'quit' }])
    assert.match(page.text(), /两分钟内从应用菜单或托盘退出 NEXT/)
    assert.match(page.text(), /卸载后仅在原版配置兼容时自动打开/)
    assert.equal(namedButton(page, '删除 DSH 酒馆').disabled, true)
  } finally {
    await page.dispose()
  }
})

test('迁移只接受绝对路径，显示失败后保留输入允许取消或重试', async () => {
  const page = await mount(managedStatus, [], { rpc: async endpoint => endpoint === 'status'
    ? { ok: true, value: managedStatus } : { ok: false, error: { message: '目标目录非空' } } })
  await page.act(async () => namedButton(page, '切换安装目录').click())
  await enterDestination(page, 'relative/path')
  assert.equal(namedButton(page, '确认迁移并重启').disabled, true)
  await enterDestination(page, 'D:\\DSH-Tavern')
  assert.equal(namedButton(page, '确认迁移并重启').disabled, false)
  await page.act(async () => namedButton(page, '确认迁移并重启').click())
  assert.deepEqual(page.calls.at(-1), ['relocate', { confirmed: true, destination: 'D:\\DSH-Tavern' }])
  assert.match(page.text(), /目标目录非空/)
  assert.equal(page.dom.window.document.querySelector('#pb-destination').value, 'D:\\DSH-Tavern')
  await page.act(async () => namedButton(page, '取消').click())
  assert.equal(page.dom.window.document.querySelector('#pb-destination'), null)
  page.dispose()
})

test('轻量轮询保留当前配置和重试入口，助手确认失败时重新加载目标与恢复提示', async () => {
  const base = { appKind: 'desktop', desktopApp: true, profiles: [tavernProfile] }
  const pending = { status: 'pending', mode: 'link', stamp: 'one' }
  let progress = { progressOnly: true, lastResult: { ...pending, closesApp: false } }
  const page = await mount(base, [], { rpc: async (endpoint, payload) => {
    if (endpoint === 'link') return { ok: true, value: { stamp: 'one', closesApp: true } }
    if (endpoint === 'status') return { ok: true, value: payload.pendingSwitch ? progress : base }
    return { ok: true, value: [] }
  } })
  try {
    await page.act(async () => page.button().click())
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
    assert.match(page.text(), /请从托盘退出桌面版/)
    assert.equal(namedButton(page, '重启并切换到 DSH 酒馆').disabled, false)
    progress = { ...base, profiles: [], lastResult: { ...pending, status: 'failed', recoveryRequired: true, message: '助手已退出' } }
    await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
    assert.match(page.text(), /助手已退出/)
    assert.equal(page.button(), null)
    assert.equal(page.calls.filter(([name]) => name === 'link').length, 1)
  } finally { await page.dispose() }
})

test('等待自动或手动退出时可取消当前切换，收到助手确认后恢复按钮', async () => {
  for (const closesApp of [true, false]) {
    const base = { appKind: 'desktop', desktopApp: true, linkTargetName: 'tavern', backups: ['desktop.fresh-test'],
      profiles: [tavernProfile] }
    let status = { ...base, lastResult: { status: 'pending', mode: 'unlink', stamp: 'current', closesApp } }
    const page = await mount(status, [], { rpc: async (endpoint, payload) => {
      if (endpoint === 'cancel-switch') {
        assert.deepEqual(payload, { stamp: 'current' })
        status = { ...base, lastResult: { status: 'cancelled', mode: 'unlink', stamp: 'current' } }
      }
      return { ok: true, value: endpoint === 'status' ? status : [] }
    } })
    try {
      const cancel = [...page.dom.window.document.querySelectorAll('button')].find(b => b.textContent === '取消切换')
      await page.act(async () => { cancel.click(); cancel.click() })
      assert.equal(page.calls.filter(([name]) => name === 'cancel-switch').length, 1)
      assert.match(page.text(), /正在取消切换/)
      await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 500)) })
      assert.deepEqual(page.calls.filter(([name]) => name === 'status').at(-1), ['status', { pendingSwitch: 'current' }])
      assert.match(page.text(), /已取消切换/)
      assert.equal(page.button().textContent, '重启并切换到原版 DSH')
      assert.equal(page.button().disabled, false)
      assert.doesNotMatch(page.text(), /上次切换失败/)
    } finally { await page.dispose() }
  }
})

test('取消切换遇到 switch-expired 时立即刷新完整状态并干净收敛到已取消切换', async () => {
  const base = { appKind: 'desktop', desktopApp: true, linkTargetName: 'tavern', backups: ['desktop.fresh-test'],
    profiles: [tavernProfile] }
  let status = { ...base, lastResult: { status: 'pending', mode: 'unlink', stamp: 'current', closesApp: true } }
  const page = await mount(status, [], { rpc: async (endpoint, payload) => {
    if (endpoint === 'cancel-switch') {
      assert.deepEqual(payload, { stamp: 'current' })
      status = { ...base, lastResult: { status: 'cancelled', mode: 'unlink', stamp: 'current' } }
      return { ok: false, error: { code: 'switch-expired', message: '本次切换已结束或无法取消，请刷新后查看结果。' } }
    }
    return { ok: true, value: endpoint === 'status' ? status : [] }
  } })
  try {
    const cancel = namedButton(page, '取消切换')
    await page.act(async () => { cancel.click() })
    assert.equal(page.calls.filter(([name]) => name === 'cancel-switch').length, 1)
    assert.deepEqual(page.calls.filter(([name]) => name === 'status').at(-1), ['status', {}])
    assert.match(page.text(), /已取消切换/)
    assert.doesNotMatch(page.text(), /操作失败|本次切换已结束/)
    assert.equal(page.dom.window.document.querySelector('[role="alert"]'), null)
    assert.equal(page.button().textContent, '重启并切换到原版 DSH')
    assert.equal(page.button().disabled, false)
  } finally { await page.dispose() }
})

test('备份启动器损坏时说明原因并隐藏恢复按钮', async () => {
  const page = await mount({ appKind: 'desktop', desktopApp: true, linkTargetName: 'tavern', backups: ['desktop.fresh-test'],
    profiles: [tavernProfile], backupError: '原版备份中的酒馆启动器缺失' })
  try {
    assert.equal(page.button(), null)
    assert.match(page.text(), /原版备份中的酒馆启动器缺失/)
  } finally { await page.dispose() }
})

test('自动退出失败的待完成切换在新打开设置页时显示手动退出提示，且允许再次点击重试自动退出', async () => {
  let status = {
    appKind: 'desktop', desktopApp: true, profiles: [tavernProfile],
    lastResult: { status: 'pending', mode: 'link', stamp: '1', closesApp: false },
  }
  const page = await mount(status, [], {
    rpc: async endpoint => {
      if (endpoint === 'status') return { ok: true, value: status }
      if (endpoint === 'link') {
        status = { ...status, lastResult: { status: 'pending', mode: 'link', stamp: '1', closesApp: true } }
        return { ok: true, value: { stamp: '1', closesApp: true } }
      }
      return { ok: true, value: {} }
    },
  })
  assert.match(page.text(), /请从托盘退出桌面版/)
  assert.doesNotMatch(page.text(), /正在重启/)
  assert.equal(page.button().disabled, false)
  await page.act(async () => { page.button().click() })
  assert.deepEqual(page.calls.at(-1), ['link', { target: 'tavern' }])
  assert.match(page.text(), /正在重启/)
  assert.equal(page.button().textContent, '取消切换')
  page.dispose()
})
