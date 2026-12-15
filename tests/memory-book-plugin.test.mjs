import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'

import {
  cleanEntry, fitSnapshot, memoryText, mergeEntries, parseEntries,
  placeEntries, recallEntries, toSillyWorld,
} from '../tavern-plugin/packages/dsh-tavern-memory-book/lib/book.mjs'
import { apply as applyHost, name as pluginName } from '../tavern-plugin/packages/dsh-tavern-memory-book/index.mjs'

const CLIENT_FILE = new URL('../tavern-plugin/packages/dsh-tavern-memory-book/client.js', import.meta.url)

function loadClientModule(dom) {
  let loaded = null
  const sandbox = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Promise,
    Map,
    Set,
    Object,
    Array,
    String,
    Number,
    Boolean,
    JSON,
    RegExp,
    Error,
  }
  sandbox.window.__ModuleLoader__ = {
    load(def) {
      loaded = def.factory(id => {
        if (id === 'react') return React
        throw new Error('Unexpected require: ' + id)
      })
    },
  }
  vm.runInNewContext(readFileSync(CLIENT_FILE, 'utf8'), sandbox, { filename: 'dsh-tavern-memory-book/client.js' })
  assert.ok(loaded, 'client.js should register module')
  return loaded
}

function createFakeHost() {
  const handles = new Map()
  const events = new Map()
  const turnData = new Map()
  const gameData = new Map()
  const turns = new Map()
  const reqCtx = new Map()
  let pluginData = {}
  let gameSettings = {}
  let gameSettingsRaw = null
  const published = []
  let manualTaskCalled = false
  let settlementTask = null
  let turnSection = null
  let memberDef = null
  let nextTaskNotes = null

  const tavern = {
    apiVersion: 8,
    capabilities: { scriptLibrary: 1, taskHistoryRecall: 1 },
    handle(route, fn) { handles.set(route, fn) },
    on(event, fn) { events.set(event, fn) },
    onTimelineChanged() {},
    onGameRemoved() {},
    gameSettings() {},
    compactionSection() {},
    worldbookEntries() {},
    member(def) { memberDef = def },
    settlementTask(def) { settlementTask = def },
    manualTask() { manualTaskCalled = true },
    turnSection(def) { turnSection = def },
    async readPluginData() { return pluginData },
    async savePluginData({ data }) { pluginData = data },
    async getGameSettings({ raw = false } = {}) { return raw ? (gameSettingsRaw ?? gameSettings) : gameSettings },
    async readGameData({ gameId }) { return gameData.get(gameId) || null },
    async saveGameData({ gameId, data }) { gameData.set(gameId, structuredClone(data)) },
    async readTurnData({ gameId, turn }) { return turnData.get(`${gameId}:${turn}`) || null },
    async saveTurnData({ gameId, turn, data }) { turnData.set(`${gameId}:${turn}`, { turn, data: structuredClone(data) }) },
    async getTurnState({ gameId }) {
      const list = [...turns.keys()].filter(k => k.startsWith(`${gameId}:`)).map(k => Number(k.split(':')[1]))
      const maxTurn = list.length ? Math.max(...list) : 0
      return maxTurn ? { turn: maxTurn, textVersion: `v${maxTurn}` } : null
    },
    async getTurn({ gameId, turn }) { return turns.get(`${gameId}:${turn}`) || null },
    async getRequestContext({ gameId, turn }) { return reqCtx.get(`${gameId}:${turn}`) || null },
    async getPlayerName() { return { playerName: '阿明' } },
    async publishState(payload) { published.push(payload) },
    async runTask({ gameId }) {
      if (memberDef && nextTaskNotes) {
        await memberDef.tools[0].execute({ gameId, arguments: nextTaskNotes })
        return { text: '' }
      }
      return { text: '' }
    },
  }

  applyHost({ tavern })

  return {
    handles,
    events,
    published,
    get manualTaskCalled() { return manualTaskCalled },
    get settlementTask() { return settlementTask },
    get turnSection() { return turnSection },
    setTurn(gameId, turn, user, reply) {
      turns.set(`${gameId}:${turn}`, { turn, text: reply, textVersion: `v${turn}` })
      reqCtx.set(`${gameId}:${turn}`, { input: user, sections: [] })
    },
    setNextTaskNotes(notes) { nextTaskNotes = notes },
    setGameSettings(next, raw = null) { gameSettings = next; gameSettingsRaw = raw },
    call(route, args) {
      const fn = handles.get(`${pluginName}/${route}`)
      assert.ok(fn, `handler ${route} should exist`)
      return fn(args)
    },
  }
}

test('lib/book.mjs 核心合并、保护、召回与导出逻辑稳定', () => {
  const e1 = cleanEntry({
    id: 'm1', kind: 'person', title: '林雪', keys: ['雪儿', '会长'],
    when: '文化祭前夜', text: '学生会长，讨厌被叫会长。',
    dialog: [{ who: '林雪', said: '别叫我会长。' }], from: 2, to: 2, pinned: true,
  })
  const e2 = cleanEntry({
    id: 'm2', kind: 'promise', title: '看海之约', keys: ['看海', '海边'],
    text: '约定考完试一起去看海。', from: 3, to: 3, edited: true,
  })
  const e3 = cleanEntry({
    id: 'm3', kind: 'thing', title: '铜钥匙', keys: ['旧钥匙', '地下室'],
    text: '老旧的铜钥匙藏在钟楼阁楼地板下面。', from: 1, to: 1,
  })

  // 同标题替换保留 pinned；edited 条目抗覆盖、抗删除；同内容去重
  const merged = mergeEntries([e1, e2, e3], {
    entries: [
      { kind: 'person', title: '林雪', keys: ['雪儿'], text: '学生会长，后来和主角冰释前嫌。' },
      { kind: 'promise', title: '看海之约', keys: ['看海'], text: '试图覆盖玩家编辑的条目' },
      { kind: 'thing', title: '阁楼铜钥匙', keys: ['阁楼'], text: '老旧的铜钥匙藏在钟楼阁楼地板下面。' },
    ],
    removed: ['看海之约'],
  }, {
    locate: placeEntries([{ turn: 5, user: '林雪来了', reply: '林雪点点头' }], { from: 5, to: 5 }),
    dedupe: true,
  })

  assert.equal(merged.length, 3, '同内容应去重，edited 条目不被删')
  const lin = merged.find(x => x.id === 'm1')
  assert.equal(lin.pinned, true)
  assert.equal(lin.from, 2)
  assert.equal(lin.to, 5)
  assert.equal(merged.find(x => x.id === 'm2').text, '约定考完试一起去看海。')

  // 召回：钉住优先 + 关键词命中
  const picked = recallEntries(merged, {
    coveredThrough: 4, scanText: '我们去阁楼找那把铜钥匙吧', focusText: '铜钥匙 阁楼', budget: 1200,
  })
  assert.equal(picked[0].id, 'm1', '钉住条目应排在最前')
  assert.ok(picked.some(x => x.id === 'm3'), '关键词命中且早于水位的条目应被召回')
  assert.match(memoryText(picked), /【人物｜林雪｜文化祭前夜】/)

  // 导出 & 快照拟合
  const silly = toSillyWorld(merged, '记忆簿')
  assert.equal(Object.keys(silly.entries).length, 3)
  assert.equal(silly.entries[0].constant, true)
  assert.ok(fitSnapshot(merged, 2).entries.length === 2)

  // 文本块容错解析
  const parsed = parseEntries('前文\n<记忆条目>\n[事件] 暴雨夜 | 暴雨, 阁楼\n两人在阁楼避雨。\n[删除] 铜钥匙\n</记忆条目>')
  assert.equal(parsed.entries.length, 1)
  assert.deepEqual(parsed.removed, ['铜钥匙'])
})

test('index.mjs 不再注册孤立 manualTask，完整支持 tidy/patch/source/export/settings 与召回', async () => {
  const host = createFakeHost()
  assert.equal(host.manualTaskCalled, false, '应移除独立 manualTask，避免状态页出现孤立的「插件任务 → 现在整理记忆」')
  assert.ok(host.settlementTask, '应保留后台 settlementTask')
  assert.ok(host.turnSection, '应保留按轮召回 turnSection')

  host.setTurn('g1', 1, '我们在钟楼发现了铜钥匙', '林雪把铜钥匙收进口袋。')
  host.setTurn('g1', 2, '林雪说别叫她会长', '林雪皱眉：「别叫我会长。」')

  host.setNextTaskNotes({
    entries: [
      { kind: 'person', title: '林雪', keys: ['会长'], when: '第 2 轮', text: '讨厌被叫会长。', dialog: [{ who: '林雪', said: '别叫我会长。' }] },
      { kind: 'thing', title: '铜钥匙', keys: ['钟楼'], text: '在钟楼发现的铜钥匙，被林雪收起。' },
    ],
    removed: [],
  })

  const tidyRes = await host.call('tidy', { gameId: 'g1' })
  assert.equal(tidyRes.ok, true)
  assert.equal(tidyRes.total, 2)

  const snap = await host.call('list', { gameId: 'g1' })
  assert.equal(snap.stats.total, 2)
  assert.equal(snap.tidiedThrough, 2)

  // 新增、钉住、查原文、清已提醒、导出
  await host.call('patch', { gameId: 'g1', op: 'add', entry: { kind: 'promise', title: '海边之约', keys: ['海边'], text: '考完去看海' } })
  const afterAdd = await host.call('list', { gameId: 'g1' })
  assert.equal(afterAdd.stats.total, 3)
  assert.equal(afterAdd.stats.edited, 1)

  const addedId = afterAdd.entries.find(e => e.title === '海边之约').id
  await host.call('patch', { gameId: 'g1', op: 'pin', id: addedId })
  const src = await host.call('source', { gameId: 'g1', turn: 2 })
  assert.match(src.reply, /别叫我会长/)

  const exp = await host.call('export', { gameId: 'g1', kind: 'silly' })
  assert.match(exp.json, /海边之约/)

  await host.call('patch', { gameId: 'g1', op: 'clearSeen' })
  const pubBefore = host.published.length
  const cfg = await host.call('settings', { gameId: 'g1', patch: { showRecallLine: false, every: 10, on: false } })
  assert.equal(cfg.globals.showRecallLine, false)
  assert.equal(cfg.globals.every, 10)
  assert.equal(cfg.globals.on, false)
  assert.equal(cfg.page.settings.on, false)
  assert.ok(host.published.slice(pubBefore).some(p => p.gameId === 'g1' && p.name === 'book'), '更新设置后应发布 book 状态以实时刷新右侧栏状态卡')
})

test('真实宿主 getGameSettings({ raw: true }) 仅返回本局覆盖，顶部开关与全局设置不被默认值遮蔽', async () => {
  const host = createFakeHost()
  host.setTurn('g1', 1, '开场对话', '林雪站在门口。')
  const schemaDefaults = {
    on: true, tidyOn: true, every: 8, budget: 1200, freshGuard: 4, contextTurns: 12,
    maxEntries: 160, gate: 'smart', minOverlap: 3, dedupe: true, skipLedger: true, askNames: true, mode: 'turn',
  }
  // 默认 getGameSettings 含 schema 默认值，但 raw: true 仅返回本局真实覆盖（此处为空对象）
  host.setGameSettings({ ...schemaDefaults }, {})

  // 1. 点面板顶部开关关闭记忆簿：必须立刻生效，且 perGame 不应误报「本局：开」
  const offRes = await host.call('settings', { gameId: 'g1', patch: { on: false, every: 12 } })
  assert.equal(offRes.globals.on, false)
  assert.equal(offRes.page.settings.on, false, '未手动改过本局设置时，关闭总开关必须立刻让当前对局生效')
  assert.equal(offRes.page.settings.every, 12, '全局 every 也不应被 schema 默认值 8 遮蔽')
  assert.equal(Object.prototype.hasOwnProperty.call(offRes.perGame, 'on'), false, 'schema 默认值不应被当成本局覆盖')

  // 关闭状态下 tidy 应拒绝，turnSection 应返回空
  await assert.rejects(host.call('tidy', { gameId: 'g1' }), /这一局关着记忆簿/)
  assert.equal(await host.turnSection.text({ gameId: 'g1', turn: 1, input: '林雪' }), '')

  // 2. 再次打开总开关：立刻恢复开启
  const onRes = await host.call('settings', { gameId: 'g1', patch: { on: true } })
  assert.equal(onRes.page.settings.on, true)

  // 3. 当玩家在本局设置中显式覆盖 on: false 时，raw: true 返回该覆盖且覆盖全局默认
  host.setGameSettings({ ...schemaDefaults, on: false }, { on: false })
  const snapLockedOff = await host.call('settings', { gameId: 'g1' })
  assert.equal(snapLockedOff.page.settings.on, false)
  assert.equal(snapLockedOff.perGame.on, false)
})

test('plugin-api getGameSettings 默认返回补齐默认值，raw: true 仅返回真实本局覆盖', async () => {
  const { createTavernPluginApi } = await import('../tavern-plugin/lib/plugin-api.js')
  const stored = { 'demo-plugin': { every: 12, invalidField: 'drop-me', on: 'not-bool' } }
  const api = createTavernPluginApi({
    ctx: { fiber: { name: 'demo-plugin' } },
    logger: { warn() {} },
    runningUserPlugins: new Map([['demo-plugin', { runtimeName: 'demo-plugin', origin: 'global' }]]),
    resolveGame: async gameId => gameId === 'g1' ? { chatId: 'c1', sessionId: 'g1' } : null,
    data: { readSettings: async () => ({ values: stored }) },
  })
  api.service.gameSettings({
    title: '测试',
    fields: [
      { key: 'on', type: 'boolean', label: '启用', default: true },
      { key: 'every', type: 'number', label: '间隔', min: 1, max: 30, default: 8 },
    ],
  })
  assert.deepEqual(await api.service.getGameSettings({ gameId: 'g1' }), { on: true, every: 12 })
  assert.deepEqual(await api.service.getGameSettings({ gameId: 'g1', raw: true }), { every: 12 })
})

test('client.js 统一状态卡、重构记忆簿面板与正文想起脚注渲染及交互', async t => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const mod = loadClientModule(dom)
  const calls = []
  const openedPanels = []
  let registeredPanel = null
  let registeredStatus = null
  let registeredTurnView = null
  const stateWatchers = new Map()

  let currentOn = true
  const makePage = () => ({
    turn: 12,
    textVersion: 'v12',
    entries: [
      {
        id: 'e1', kind: 'person', title: '林雪', when: '文化祭前夜',
        keys: ['雪儿', '会长'], text: '学生会长，讨厌被叫会长。',
        dialog: [{ who: '林雪', said: '别叫我会长。' }],
        from: 2, to: 5, pinned: true, edited: false,
      },
      {
        id: 'e2', kind: 'promise', title: '看海之约', when: '考完试',
        keys: ['看海'], text: '约定文化祭结束后一起去看海。',
        from: 6, to: 6, pinned: false, edited: true,
      },
    ],
    fromMirror: false,
    coveredThrough: 6,
    tidiedThrough: 10,
    seen: 2,
    mode: 'turn',
    member: true,
    settings: { on: currentOn, tidyOn: true, every: 8, budget: 1200, mode: 'turn', showRecallLine: true },
    stats: { total: 2, pinned: 1, edited: 1, byKind: { person: 1, event: 0, thing: 0, promise: 1 } },
  })

  const ui = {
    apiVersion: 8,
    registerPanel(def) { registeredPanel = def },
    registerStatusSection(def) { registeredStatus = def },
    registerTurnView(def) { registeredTurnView = def },
    watchState(gameId, name, cb) {
      const key = `${gameId}:${name}`
      if (!stateWatchers.has(key)) stateWatchers.set(key, new Set())
      stateWatchers.get(key).add(cb)
      return () => stateWatchers.get(key)?.delete(cb)
    },
    openPanel(panelId, gameId) {
      openedPanels.push({ panelId, gameId })
      return Promise.resolve(true)
    },
    async callHost(route, args) {
      calls.push({ route, args })
      if (route.endsWith('/list')) return makePage()
      if (route.endsWith('/settings')) {
        if (args?.patch && typeof args.patch.on === 'boolean') {
          currentOn = args.patch.on
          for (const cb of stateWatchers.get(`${args.gameId}:book`) || []) cb({ by: 'settings' })
        }
        const page = makePage()
        return { globals: { ...page.settings, gate: 'smart', freshGuard: 4, contextTurns: 12, maxEntries: 160, minOverlap: 3, dedupe: true, skipLedger: true, askNames: true }, perGame: {}, declared: { gameSettings: { ok: true, fields: 13 } }, page }
      }
      if (route.endsWith('/tidy')) return { ok: true, from: 11, to: 12, total: 2, ms: 420 }
      if (route.endsWith('/source')) return { turn: 2, user: '别紧张', reply: '林雪说：别叫我会长。' }
      if (route.endsWith('/patch')) return { ok: true, total: 2 }
      if (route.endsWith('/export')) return { json: '{"name":"记忆簿","entries":{}}' }
      return {}
    },
  }

  mod.apply({ tavernUi: ui })
  assert.ok(registeredPanel && registeredStatus && registeredTurnView)
  assert.ok(dom.window.document.getElementById(mod.__test.MB_STYLE_ID), '应注入内置样式表')

  // 模拟宿主 TavernPluginStatusSection：当 section.render 返回 null 时整块隐藏（不渲染外层 section 与标题）
  function HostStatusSection({ section, gameId }) {
    const body = section.render({ gameId })
    if (!body) return null
    return React.createElement('section', { className: 'dsh-tavern-status-section dsh-tavern-plugin-status-section' },
      React.createElement('div', { className: 'dsh-tavern-status-label' }, section.title),
      body)
  }

  // 1. 测试右侧栏统一状态卡：展示摘要 + 触发 tidy + 跳转记忆簿面板
  const container = dom.window.document.getElementById('root')
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(HostStatusSection, { section: registeredStatus, gameId: 'g1' }))
  })
  assert.match(container.textContent, /2 条记忆/)
  assert.match(container.textContent, /记到第 10 轮/)
  assert.match(container.textContent, /随轮召回/)

  const statusButtons = [...container.querySelectorAll('button')]
  const tidyBtn = statusButtons.find(b => b.textContent.includes('现在整理记忆'))
  const openBtn = statusButtons.find(b => b.textContent.includes('打开记忆簿'))
  assert.ok(tidyBtn && openBtn, '状态卡应同时提供「现在整理记忆」与「打开记忆簿」入口')

  await act(async () => { tidyBtn.click() })
  assert.ok(calls.some(c => c.route === 'dsh-tavern-memory-book/tidy'))
  assert.match(container.textContent, /已整理第 11–12 轮/)

  await act(async () => { openBtn.click() })
  assert.deepEqual(openedPanels, [{ panelId: 'memory-book', gameId: 'g1' }])

  // 2. 测试独立记忆簿面板：顶部一键总开关、筛选、展开原文、设置抽屉与「清掉已提醒记录」
  await act(async () => {
    root.render(React.createElement(React.Fragment, null,
      registeredPanel.render({ gameId: 'g1' }),
      React.createElement(HostStatusSection, { section: registeredStatus, gameId: 'g1' })))
  })
  assert.match(container.textContent, /林雪/)
  assert.match(container.textContent, /看海之约/)
  assert.match(container.textContent, /别叫我会长/)

  // 顶部总开关：点击关闭 -> 面板显示暂停提示、禁用整理按钮；酒馆状态页里的记忆簿区块（标题+卡片）整体隐藏无残留
  const masterSwitch = container.querySelector('.mb-master-toggle [role="switch"]')
  assert.ok(masterSwitch, '面板顶部应有直观的一键总开关')
  assert.equal(masterSwitch.getAttribute('aria-checked'), 'true')
  assert.match(container.querySelector('.mb-master-label').textContent, /已开启/)
  assert.ok(container.querySelector('.dsh-tavern-plugin-status-section'), '开启时状态页应渲染记忆簿区块')

  await act(async () => { masterSwitch.click() })
  assert.ok(calls.some(c => c.route === 'dsh-tavern-memory-book/settings' && c.args?.patch?.on === false))
  assert.equal(container.querySelector('.mb-master-toggle [role="switch"]').getAttribute('aria-checked'), 'false')
  assert.match(container.querySelector('.mb-master-label').textContent, /已关闭/)
  assert.ok(container.querySelector('.mb-header.is-disabled'), '关闭时顶部卡片应呈现灰态/关闭样式')
  assert.match(container.querySelector('.mb-paused-banner').textContent, /记忆簿已关闭，当前暂停自动整理与召回/)
  assert.equal(container.querySelector('.dsh-tavern-plugin-status-section'), null, '关闭时酒馆状态页的记忆簿区块（含标题与卡片）应整体隐藏无残留')
  assert.equal(container.querySelector('.mb-status-card'), null, '关闭时不应残留灰态状态卡')

  // 再次点击顶部总开关恢复开启：酒馆状态页记忆簿区块应实时恢复显示
  await act(async () => { container.querySelector('.mb-master-toggle [role="switch"]').click() })
  assert.equal(container.querySelector('.mb-master-toggle [role="switch"]').getAttribute('aria-checked'), 'true')
  assert.equal(container.querySelector('.mb-paused-banner'), null, '恢复开启后应隐藏暂停提示')
  assert.ok(container.querySelector('.dsh-tavern-plugin-status-section'), '重新开启后酒馆状态页记忆簿区块应实时恢复')
  assert.ok(container.querySelector('.mb-status-card'), '重新开启后状态卡应实时恢复')

  // 点击「人物」胶囊筛选
  const personChip = [...container.querySelectorAll('.mb-chip')].find(b => b.textContent.includes('人物'))
  await act(async () => { personChip.click() })
  assert.match(container.textContent, /林雪/)
  assert.doesNotMatch(container.textContent, /看海之约/)

  // 展开查原文
  const srcBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '查原文')
  await act(async () => { srcBtn.click() })
  assert.match(container.textContent, /【角色】林雪说：别叫我会长/)

  // 展开设置抽屉并点「清掉已提醒记录」
  const cfgBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('设置'))
  await act(async () => { cfgBtn.click() })
  const clearSeenBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('清掉已提醒记录'))
  assert.ok(clearSeenBtn)
  await act(async () => { clearSeenBtn.click() })
  assert.ok(calls.some(c => c.route === 'dsh-tavern-memory-book/patch' && c.args.op === 'clearSeen'))

  // 3. 测试正文下方「想起」脚注
  assert.equal(registeredTurnView.render({ gameId: 'g1', turn: 12, settled: true }), null, '首帧挂 watcher 返回 null')
  for (const cb of stateWatchers.get('g1:recall') || []) cb({ turn: 12, titles: ['林雪', '看海之约'] })
  await act(async () => {
    root.render(registeredTurnView.render({ gameId: 'g1', turn: 12, settled: true }))
  })
  assert.match(container.textContent, /想起/)
  assert.match(container.textContent, /林雪/)
  const recallChip = container.querySelector('.mb-recall-chip')
  assert.ok(recallChip)
  await act(async () => { recallChip.click() })
  assert.equal(openedPanels.length, 2)

  await act(async () => { root.unmount() })
})

test('tab-icons.js 为内置记忆簿插件注册了独立 SVG 图标', () => {
  const tabIconsSrc = readFileSync(new URL('../tavern-plugin/src/client/tab-icons.js', import.meta.url), 'utf8')
  const h = (type, props, ...children) => ({ type, props, children })
  const icons = vm.runInNewContext(
    tabIconsSrc + '; ({ BUILTIN_PLUGIN_ICON_PATHS, builtinPluginIconPath, pluginTabIconPath })',
    { React: { createElement: h }, DshUi: {} }
  )
  const mbPath = icons.builtinPluginIconPath('dsh-tavern-memory-book')
  assert.ok(typeof mbPath === 'string' && mbPath.length > 10, 'dsh-tavern-memory-book 应有专属 SVG path')
  assert.equal(
    icons.pluginTabIconPath('tavern-plugin:dsh-tavern-memory-book:memory-book'),
    mbPath,
    '侧栏记忆簿 tabId 应解析到专属图标'
  )
  const allPaths = Object.values(icons.BUILTIN_PLUGIN_ICON_PATHS)
  assert.equal(new Set(allPaths).size, allPaths.length, '所有内置插件图标 path 互不重复')
})
