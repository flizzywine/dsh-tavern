import * as UI from '@dsh-tavern/ui'
import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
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

function createFakeHost({ runTask, beforeSaveTurnData } = {}) {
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
  let dispose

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
    async saveTurnData({ gameId, turn, data }) {
      beforeSaveTurnData?.()
      turnData.set(`${gameId}:${turn}`, { turn, data: structuredClone(data) })
    },
    async getTurnState({ gameId }) {
      const list = [...turns.keys()].filter(k => k.startsWith(`${gameId}:`)).map(k => Number(k.split(':')[1]))
      const maxTurn = list.length ? Math.max(...list) : 0
      return maxTurn ? { turn: maxTurn, textVersion: `v${maxTurn}` } : null
    },
    async getTurn({ gameId, turn }) { return turns.get(`${gameId}:${turn}`) || null },
    async getHistory({ gameId, from, to }) {
      const replies = []
      for (let turn = from; turn <= Math.min(to, from + 49); turn++) {
        const reply = turns.get(`${gameId}:${turn}`)
        if (reply) replies.push({ turn, text: reply.text })
      }
      return replies
    },
    async getRequestContext({ gameId, turn }) { return reqCtx.get(`${gameId}:${turn}`) || null },
    async getPlayerName() { return { playerName: '阿明' } },
    async publishState(payload) { published.push(payload) },
    async runTask({ gameId, signal }) {
      if (runTask) return runTask({ gameId, signal, tool: memberDef.tools[0] })
      if (memberDef && nextTaskNotes) {
        await memberDef.tools[0].execute({ gameId, arguments: nextTaskNotes })
        return { text: '' }
      }
      return { text: '' }
    },
  }

  applyHost({ tavern, effect(init) { dispose = init() } })

  return {
    handles,
    events,
    published,
    dispose,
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

test('连续轮保持整理间隔，跨过多页空轮后只在快照写入成功时推进', async () => {
  let stale = false
  const host = createFakeHost({ beforeSaveTurnData() {
    if (stale) throw Object.assign(new Error('版本已替换'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
  } })
  const gameId = 'g1'
  host.setNextTaskNotes({ entries: [{ kind: 'event', title: '测试条目', text: '剧情已经发生。' }] })
  for (const turn of [1, 2, 3, 4, 5, 6, 7, 8, 110, 111]) host.setTurn(gameId, turn, '', `正文 ${turn}`)
  const settle = turn => host.settlementTask.run({ gameId, turn, textVersion: `v${turn}` })
  assert.equal((await settle(7)).ok, false)
  const first = await settle(8)
  assert.deepEqual([first.from, first.to], [1, 8])

  stale = true
  await assert.rejects(host.call('tidy', { gameId }), /剧情已经改写/)
  assert.equal((await host.call('list', { gameId })).tidiedThrough, 8)
  stale = false
  const resumed = await host.call('tidy', { gameId })
  assert.deepEqual([resumed.from, resumed.to], [110, 111])
  assert.equal((await host.call('list', { gameId })).tidiedThrough, 111)
})

test('卸载时取消正在整理的模型，迟到完成也不写入记忆', async () => {
  let started, finish
  const inProvider = new Promise(resolve => { started = resolve })
  const lateResult = new Promise(resolve => { finish = resolve })
  const host = createFakeHost({ async runTask({ signal, tool }) {
    started({ signal, tool })
    return lateResult
  } })
  host.setTurn('g1', 1, '玩家打开门', '门后有一把蓝钥匙。')
  const running = host.call('tidy', { gameId: 'g1' })
  const { signal, tool } = await inProvider
  await host.dispose()
  assert.equal(signal.aborted, true)
  await assert.rejects(tool.execute({ gameId: 'g1' }), { name: 'AbortError' })
  finish({ text: '<记忆条目>\n[物品] 蓝钥匙\n门后有一把蓝钥匙。\n</记忆条目>' })
  await assert.rejects(running, { name: 'AbortError' })
  assert.deepEqual((await host.call('list', { gameId: 'g1' })).entries, [])
  await assert.rejects(host.settlementTask.run({ gameId: 'g1', turn: 8, textVersion: 'v8' }), { name: 'AbortError' })
})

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
  assert.equal(cfg.globals.on, undefined)
  assert.equal(cfg.page.settings.on, true)
  assert.ok(host.published.slice(pubBefore).some(p => p.gameId === 'g1' && p.name === 'book'), '更新设置后应发布 book 状态以实时刷新右侧栏状态卡')
})

test('真实宿主 getGameSettings({ raw: true }) 仅返回本局覆盖，局内暂停和全局细分设置各自生效', async () => {
  const host = createFakeHost()
  host.setTurn('g1', 1, '开场对话', '林雪站在门口。')
  const schemaDefaults = {
    on: true, tidyOn: true, every: 8, budget: 1200, freshGuard: 4, contextTurns: 12,
    maxEntries: 160, gate: 'smart', minOverlap: 3, dedupe: true, skipLedger: true, askNames: true, mode: 'turn',
  }
  // 默认 getGameSettings 含 schema 默认值，但 raw: true 仅返回本局真实覆盖（此处为空对象）
  host.setGameSettings({ ...schemaDefaults }, {})

  const configured = await host.call('settings', { gameId: 'g1', patch: { on: false, every: 12 } })
  assert.equal(configured.page.settings.on, true)
  assert.equal(configured.page.settings.every, 12)
  assert.equal(Object.hasOwn(configured.perGame, 'on'), false)

  host.setGameSettings({ ...schemaDefaults, on: false }, { on: false })
  const snapLockedOff = await host.call('settings', { gameId: 'g1' })
  assert.equal(snapLockedOff.page.settings.on, false)
  await assert.rejects(host.call('tidy', { gameId: 'g1' }), /这一局关着记忆簿/)
  assert.equal(await host.turnSection.text({ gameId: 'g1', turn: 1, input: '林雪' }), '')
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
    ui: loadWorkbenchUi().UI,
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

  // 2. 测试独立记忆簿面板：筛选、展开原文、设置抽屉与「清掉已提醒记录」
  await act(async () => {
    root.render(React.createElement(React.Fragment, null,
      registeredPanel.render({ gameId: 'g1' }),
      React.createElement(HostStatusSection, { section: registeredStatus, gameId: 'g1' })))
  })
  assert.match(container.textContent, /林雪/)
  assert.match(container.textContent, /看海之约/)
  assert.match(container.textContent, /别叫我会长/)

  assert.equal(container.querySelector('.mb-master-toggle'), null)
  assert.ok(container.querySelector('.dsh-tavern-plugin-status-section'))

  await act(async () => { container.querySelector('[aria-label="记忆类型"]').click() })
  const person = [...document.querySelectorAll('[role="menuitemradio"]')].find(b => b.textContent.includes('人物'))
  await act(async () => { person.click() })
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
  const tabIconsSrc = readFileSync(new URL('../tavern-plugin/src/client/modules/tab-glyphs.js', import.meta.url), 'utf8')
  const h = (type, props, ...children) => ({ type, props, children })
  const icons = vm.runInNewContext(
    tabIconsSrc + '; ({ BUILTIN_PLUGIN_ICONS, builtinPluginIconPath, pluginTabIconPath })',
    { React: { createElement: h }, DshUi: {}, tavernModernUi: { UI } }
  )
  const mbPath = icons.builtinPluginIconPath('dsh-tavern-memory-book')
  assert.ok(typeof mbPath === 'string' && mbPath.length > 10, 'dsh-tavern-memory-book 应有专属 SVG path')
  assert.equal(
    icons.pluginTabIconPath('tavern-plugin:dsh-tavern-memory-book:memory-book'),
    mbPath,
    '侧栏记忆簿 tabId 应解析到专属图标'
  )
  const allPaths = Object.values(icons.BUILTIN_PLUGIN_ICONS).map(UI.iconPath)
  assert.equal(new Set(allPaths).size, allPaths.length, '所有内置插件图标 path 互不重复')
})
