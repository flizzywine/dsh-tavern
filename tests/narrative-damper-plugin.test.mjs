import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
// 叙事阻尼器内置插件：面板（浏览器半）与宿主半的接线、设置服务和打包清单。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createPluginApiBridge } from '../tavern-plugin/lib/host/plugin-api-bridge.js'
import { createDamperSettings } from '../tavern-plugin/lib/domain/damper-settings.js'
import { defaultNarrativeDamperConfig } from '../tavern-plugin/lib/domain/narrative-damper.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { apply as applyDamperPlugin } from '../tavern-plugin/packages/dsh-tavern-narrative-damper/lib/index.js'
import { buildNarrativeDamperClient } from '../tavern-plugin/packages/dsh-tavern-narrative-damper/build.mjs'

const PACKAGE_ROOT = new URL('../tavern-plugin/packages/dsh-tavern-narrative-damper/', import.meta.url)
const PLUGIN_NAME = 'dsh-tavern-narrative-damper'

// 与 tests/plot-compass.test.mjs 同一种接法：把真实的服务绑到一条假 fiber 上，owner 才有名字。
function createPluginFiber(pluginName, parentService) {
  const cleanups = []
  const ctx = {
    fiber: { name: pluginName },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    }
  }
  const boundService = Object.create(parentService, {
    ctx: { value: ctx, enumerable: false }
  })
  return {
    // Cordis pass: apply 自己返回清理函数
    ctx: { tavern: boundService, effect: agent => cleanups.push(agent) },
    settle(result) { if (typeof result === 'function') cleanups.push(result) },
    dispose() { for (const fn of cleanups.splice(0)) fn() }
  }
}

test('内置叙事阻尼器插件包 client.js 与源码保持同步', async () => {
  const res = await buildNarrativeDamperClient({ check: true, packageRoot: PACKAGE_ROOT })
  assert.equal(res.changed, false)
})

test('宿主半把面板调用转发给 tavern.damperSettings，停用后撤掉处理函数', async () => {
  const calls = []
  const credential = { configured: true, source: 'stored', keyName: 'GEMINI_API_KEY' }
  const config = { ...defaultNarrativeDamperConfig(), enabled: true }
  const api = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    damperSettings: {
      read: async () => { calls.push(['read']); return { config, credential } },
      update: async patch => { calls.push(['update', patch]); return { config: { ...config, ...patch }, credential } },
      setKey: async input => { calls.push(['setKey', input]); return { config, credential } },
      test: async draft => { calls.push(['test', draft]); return { ok: true, latencyMs: 12, sampleProbability: 0.9 } }
    }
  })
  assert.equal(api.capabilities.damperSettings, 1)
  const fiber = createPluginFiber(PLUGIN_NAME, api.service)
  fiber.settle(applyDamperPlugin(fiber.ctx))

  assert.deepEqual(await api.callHandler('narrative-damper:read', {}), { config, credential })
  const updated = await api.callHandler('narrative-damper:update', { values: { mode: 'strict' } })
  assert.equal(updated.config.mode, 'strict')
  assert.deepEqual(calls[1], ['update', { mode: 'strict' }])
  await api.callHandler('narrative-damper:set-key', { provider: 'openai', value: 'sk-test' })
  assert.deepEqual(calls[2], ['setKey', { provider: 'openai', value: 'sk-test' }])
  const probed = await api.callHandler('narrative-damper:test', {})
  assert.equal(probed.ok, true)
  assert.deepEqual(calls[3], ['test', undefined])

  // 插件停用（fiber 撤销）后处理函数一起消失，面板再调就是「未加载」。
  fiber.dispose()
  await assert.rejects(api.callHandler('narrative-damper:read', {}), /没有名为 narrative-damper:read 的插件处理函数/)
})

// 内存里的安全存储：和宿主凭据服务同一副样子（resolve/describe/set/unset）。
function memoryCredentials(stored = {}) {
  const map = new Map(Object.entries(stored))
  return {
    map,
    damper: {
      async credentialStatus(provider, keyName = '') {
        const name = 'DSH_TAVERN_DAMPER_' + String(provider).toUpperCase()
        if (map.has(name)) return { configured: true, source: 'stored', keyName: keyName || name }
        return { configured: false, source: null, keyName }
      },
      async isReference(value) { return /^[A-Z_][A-Z0-9_]*$/.test(String(value)) },
      async setKey(provider, value) {
        const name = 'DSH_TAVERN_DAMPER_' + String(provider).toUpperCase()
        if (value === null) map.delete(name)
        else map.set(name, value)
      },
      async test() { return { ok: true, latencyMs: 7, sampleProbability: 0.8 } }
    }
  }
}

test('设置服务：读取不回明文、补丁校验、环境变量名转键名引用、测试连接走引擎', async () => {
  // 设置文档与宿主同一条归一化路径（applyTavernSettingsPatch）：边界值在这里被收紧，不是测试里手改。
  let doc = {}
  const credentials = memoryCredentials()
  const service = createDamperSettings({
    readTavernSettings: async () => presentTavernSettings(doc, {}),
    updateTavernSettings: async patch => {
      doc = applyTavernSettingsPatch(doc, patch)
      return presentTavernSettings(doc, {})
    },
    damper: credentials.damper
  })

  const read = await service.read()
  assert.equal(read.config.enabled, false)
  assert.equal(read.credential.configured, false)
  assert.equal(JSON.stringify(read).includes('sk-'), false)

  const saved = await service.update({ provider: 'openai', model: 'gpt-6-luna', godmodeThreshold: 0.81 })
  assert.equal(saved.config.provider, 'openai')
  assert.equal(saved.config.godmodeThreshold, 0.81)

  await assert.rejects(service.update(null), /设置补丁无效/)
  // 越界阈值在宿主校验处被拒（面板这边已经先按 0.50–0.95 收紧，越界值不会送到这里）
  await assert.rejects(service.update({ godmodeThreshold: 2 }), /越权判定阈值须在 0\.50 至 0\.95 之间/)

  const keyed = await service.setKey({ provider: 'openai', value: 'sk-plain-secret' })
  assert.equal(keyed.credential.configured, true)
  assert.equal(keyed.credential.source, 'stored')
  assert.equal(JSON.stringify(keyed).includes('sk-plain-secret'), false)
  assert.equal(credentials.map.get('DSH_TAVERN_DAMPER_OPENAI'), 'sk-plain-secret')

  // 传环境变量名：存成键名引用，同时清掉已存明文
  const referenced = await service.setKey({ provider: 'openai', value: 'OPENAI_API_KEY' })
  assert.equal(referenced.config.keyName, 'OPENAI_API_KEY')
  assert.equal(credentials.map.has('DSH_TAVERN_DAMPER_OPENAI'), false)

  await assert.rejects(service.setKey({ provider: 'nope', value: 'x' }), /决策模型提供方无效/)
  await assert.rejects(service.setKey({ provider: 'openai', value: 'has space' }), /可见 ASCII/)

  const cleared = await service.setKey({ provider: 'openai', value: null })
  assert.equal(cleared.credential.configured, false)
  assert.equal(credentials.map.size, 0)

  const probe = await service.test(undefined)
  assert.equal(probe.ok, true)
  await assert.rejects(service.test({ provider: 'nope' }), /决策模型提供方无效/)
})

test('浏览器半能被模块加载器接上：注册面板，面板在无会话时也能画出加载态', async () => {
  const source = await readFile(new URL('client.js', PACKAGE_ROOT), 'utf8')
  let definition = null
  const context = vm.createContext({
    window: { __ModuleLoader__: { load: value => { definition = value } } },
    console
  })
  vm.runInContext(source, context, { filename: 'dsh-tavern-narrative-damper/client.js' })
  assert.ok(definition, 'client.js 没有调用 window.__ModuleLoader__.load')
  assert.equal(definition.id, PLUGIN_NAME)
  assert.deepEqual([...definition.inject], ['tavernUi'])
  const exported = definition.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外的依赖：' + spec)
  })
  assert.equal(exported.name, PLUGIN_NAME)
  assert.deepEqual([...exported.inject], ['tavernUi'])

  // 面板注册：id / title / render 齐备；同一插件重复 apply 也不炸。
  const panels = []
  const ui = {
    ui: loadWorkbenchUi().UI,
    apiVersion: 10,
    components: {},
    registerPanel: input => { panels.push(input); return () => {} },
    callHost: async () => ({ config: null })
  }
  exported.apply({ tavernUi: ui })
  assert.equal(panels.length, 1)
  assert.equal(panels[0].id, 'narrative-damper')
  assert.equal(panels[0].title, '叙事阻尼器')
  const html = renderToStaticMarkup(React.createElement(panels[0].render, { gameId: 'g1' }))
  assert.match(html, /正在读取叙事阻尼器设置/)
  assert.match(html, /tnd-root tnd-workbench/)
})


// 面板的读写路径：用真 React + jsdom 渲染一遍，改开关、换提供方、改阈值，看它发出去的是什么。
async function loadPanelModule(t) {
  const source = await readFile(new URL('client.js', PACKAGE_ROOT), 'utf8')
  let definition = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: value => { definition = value } } },
    console
  }), { filename: 'dsh-tavern-narrative-damper/client.js' })
  const mod = definition.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外的依赖：' + spec)
  })
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  return mod
}

test('面板真的会把改动写给宿主：开关、阈值各走一次调用，模型连接归设置页', async t => {
  // react-dom 的浏览器入口在 import 时就看 window/document：必须先立好 DOM 再动态导入，
  // 否则它会以为跑在无 DOM 的环境里，走 IE 事件补丁那条路（attachEvent）。
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const exported = await loadPanelModule(t)
  const { TndPanel } = exported
  let doc = {}
  const currentConfig = () => presentTavernSettings(doc, {}).narrativeDamper
  const { damper } = memoryCredentials({ DSH_TAVERN_DAMPER_GEMINI: 'test-key' })
  const service = createDamperSettings({
    readTavernSettings: async () => ({ narrativeDamper: currentConfig() }),
    updateTavernSettings: async patch => {
      doc = applyTavernSettingsPatch(doc, patch)
      return { narrativeDamper: currentConfig() }
    },
    damper
  })
  const calls = []
  const ui = {
    apiVersion: 10,
    components: {
      DecisionModelField: ({slotId}) => React.createElement('span', {'data-slot':slotId}),
      Switch: ({ label, checked, disabled, onChange }) => React.createElement('input', {
        type: 'checkbox', role: 'switch', 'aria-label': label, checked: Boolean(checked), disabled: Boolean(disabled),
        onChange: event => onChange(event.target.checked)
      }),
      Segmented: ({ label, value, options, disabled, onChange }) => React.createElement('div', { role: 'radiogroup', 'aria-label': label },
        options.map(([optionValue, text]) => React.createElement('button', {
          key: optionValue, type: 'button', role: 'radio', 'aria-checked': value === optionValue,
          disabled: Boolean(disabled), onClick: () => onChange(optionValue)
        }, text)))
    },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === 'narrative-damper:read') return service.read()
      if (name === 'narrative-damper:update') return service.update(args.values)
      if (name === 'narrative-damper:test') return service.test(args.config)
      return null
    }
  }
  // 面板跑在独立的 vm 上下文里，它造出来的对象换个 realm；比内容而不是原型。
  const plain = value => JSON.parse(JSON.stringify(value === undefined ? null : value))
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(TndPanel, { ui })) })
  assert.match(host.textContent, /叙事阻尼器/)
  assert.match(host.textContent, /设置 → 模型/)
  assert.doesNotMatch(host.textContent,/API Key|测试连接|决策服务提供方/)
  assert.equal(calls[0][0], 'narrative-damper:read')
  assert.equal(host.querySelectorAll('select option').length, 0)

  const enabled = host.querySelector('input[role="switch"][aria-label="启用叙事阻尼器"]')
  assert.ok(enabled, '顶栏应当有总开关')
  assert.equal(enabled.getAttribute('aria-checked'), 'false')
  await act(async () => { enabled.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(plain(calls.at(-1)), ['narrative-damper:update', { values: { enabled: true } }])
  assert.equal(enabled.getAttribute('aria-checked'), 'true')

  // 阈值：填 0.9 后失焦提交，面板先按 0.50–0.95 收紧。
  const threshold = [...host.querySelectorAll('input[type="number"]')][0]
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    setter.call(threshold, '0.9')
    threshold.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => {
    threshold.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }))
    threshold.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }))
  })
  const thresholdCall = calls.filter(([name, args]) => name === 'narrative-damper:update' && args.values.godmodeThreshold !== undefined).at(-1)
  assert.deepEqual(plain(thresholdCall[1]), { values: { godmodeThreshold: 0.9 } })

  // 命运之骰同款 ? / × 说明气泡：点开变 ×，出现标题栏 + 多段正文 + 右上角「收起」按钮。
  assert.equal(host.querySelectorAll('.tnd-help-pop').length, 0)
  const topHelp = host.querySelector('button.tnd-help-btn')
  assert.equal(topHelp.textContent, '?')
  assert.equal(topHelp.getAttribute('aria-expanded'), 'false')
  await act(async () => { topHelp.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(topHelp.textContent, '×')
  assert.equal(topHelp.getAttribute('aria-expanded'), 'true')
  const pop = host.querySelector('.tnd-help-pop')
  assert.ok(pop, '点开问号应当出现说明卡片')
  assert.equal(pop.querySelector('.tnd-help-pop-title').textContent, '叙事阻尼器')
  assert.ok(pop.querySelectorAll('.tnd-help-line').length >= 3, '说明应当分多段展示')
  assert.match(pop.textContent, /防口胡与状态惯性/)
  // 点右上角「收起」按钮可收起
  const closeBtn = pop.querySelector('button.tnd-help-close')
  assert.ok(closeBtn, '说明卡片应当有收起按钮')
  await act(async () => { closeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(host.querySelectorAll('.tnd-help-pop').length, 0)
  assert.equal(topHelp.textContent, '?')
  assert.equal(topHelp.getAttribute('aria-expanded'), 'false')

  assert.ok(host.querySelector('[data-slot="damperDecision"]'))
  // 所有主要配置项（含判定阈值）都有独立问号且不触发保存。
  const callsBeforeHelp = calls.length
  for (const label of ['查看说明：判定阈值']) {
    const btn = [...host.querySelectorAll('button.tnd-help-btn')].find(button => button.getAttribute('aria-label') === label)
    assert.ok(btn, `应当存在 ${label}`)
  }
  const rowHelp = [...host.querySelectorAll('button.tnd-help-btn')].find(button => button.getAttribute('aria-label') === '查看说明：判定阈值')
  await act(async () => { rowHelp.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.querySelector('.tnd-help-pop').textContent, /触发裁定干预的概率门槛/)
  assert.equal(host.querySelectorAll('.tnd-help-pop').length, 1)
  assert.equal(calls.length, callsBeforeHelp)

  // 卸载放在这里：全局 window/document 的还原在 t.after 里，晚一步 React 就找不到 window.event。
  await act(async () => { root.unmount() })
})

// 这一局自己的开关：存在对局的插件数据里，读写都按 chatId 隔离。
function memoryPluginData() {
  const games = new Map()
  return {
    games,
    async readGame({ chatId, owner }) { return games.get(`${owner}:${chatId}`) || null },
    async saveGame({ chatId, owner, data }) { data === null ? games.delete(`${owner}:${chatId}`) : games.set(`${owner}:${chatId}`, structuredClone(data)) }
  }
}

test('设置服务：开关按对局记忆，没记录过的对局跟随全局，模型与裁定参数全档共享', async () => {
  let doc = applyTavernSettingsPatch({}, { narrativeDamper: { enabled: true, mode: 'balanced' } })
  const pluginData = memoryPluginData()
  const { damper } = memoryCredentials({ DSH_TAVERN_DAMPER_GEMINI: 'test-key' })
  const service = createDamperSettings({
    readTavernSettings: async () => presentTavernSettings(doc, {}),
    updateTavernSettings: async patch => { doc = applyTavernSettingsPatch(doc, patch); return presentTavernSettings(doc, {}) },
    damper, pluginData
  })

  // 老存档没记录过：跟随全局默认（这里是开）
  const legacy = await service.read({ chatId: 'chat-old' })
  assert.equal(legacy.config.enabled, true)
  assert.equal(legacy.game.values, null)
  assert.equal(legacy.game.defaultEnabled, true)

  // 在新存档 A 关掉：只写 A 的对局数据，全局不变
  const off = await service.updateGameConfig('chat-a', { values: { enabled: false } })
  assert.equal(off.config.enabled, false)
  assert.deepEqual(off.game.values, { enabled: false })
  assert.equal(off.credential.configured, true)
  assert.equal((await readGlobal(doc)).enabled, true)
  assert.equal((await service.read({ chatId: 'chat-b' })).config.enabled, true)

  // A 里改阻尼模式：不是对局字段，照旧写全局，所有存档共用
  const strict = await service.updateGameConfig('chat-a', { values: { mode: 'strict' } })
  assert.equal(strict.config.mode, 'strict')
  assert.equal(strict.config.enabled, false)
  assert.equal((await service.read({ chatId: 'chat-b' })).config.mode, 'strict')

  // 同一局的开关按 chatId 隔离：B 打开、A 保持关闭
  await service.updateGameConfig('chat-b', { values: { enabled: true } })
  assert.deepEqual(await service.readGame('chat-a'), { enabled: false })
  assert.deepEqual(await service.readGame('chat-b'), { enabled: true })
  assert.equal(await service.readGame('chat-none'), null)

  // 恢复跟随全局：记录清掉后回到全局值
  const reset = await service.updateGameConfig('chat-a', { reset: true })
  assert.equal(reset.game.values, null)
  assert.equal(reset.config.enabled, true)
  assert.equal(await service.readGame('chat-a'), null)

  await assert.rejects(service.updateGameConfig('chat-a', { values: { enabled: 'yes' } }), /本局开关须为布尔值/)
  await assert.rejects(service.updateGameConfig('chat-a', { values: null }), /本局设置无效/)
  await assert.rejects(service.updateGameConfig('chat-a', { values: { enabled: false, mode: 'invalid' } }), /阻尼模式无效/)
  assert.equal(await service.readGame('chat-a'), null)
  await assert.rejects(service.updateGameConfig('chat-a', { values: { enabled: 'yes', mode: 'balanced' } }), /本局开关须为布尔值/)
  assert.equal((await readGlobal(doc)).mode, 'strict')
  async function readGlobal(current) { return presentTavernSettings(current, {}).narrativeDamper }
})

test('插件接口：本局开关读写当前对局，不动全局，也不动别的对局', async () => {
  const pluginData = memoryPluginData()
  let doc = applyTavernSettingsPatch({}, { narrativeDamper: { enabled: false } })
  const { damper } = memoryCredentials()
  const service = createDamperSettings({
    readTavernSettings: async () => presentTavernSettings(doc, {}),
    updateTavernSettings: async patch => { doc = applyTavernSettingsPatch(doc, patch); return presentTavernSettings(doc, {}) },
    damper, pluginData
  })
  const api = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    damperSettings: service,
    resolveGame: async gameId => (gameId === 'g-a' ? { chatId: 'chat-a' } : gameId === 'g-b' ? { chatId: 'chat-b' } : null)
  })
  assert.equal(api.capabilities.damperGameConfig, 1)

  // 真实接法：方法要在插件自己的 fiber 里调用，owner 才有名字。
  const fiber = createPluginFiber(PLUGIN_NAME, api.service)
  fiber.settle(applyDamperPlugin(fiber.ctx))
  const tavern = fiber.ctx.tavern
  await tavern.updateDamperGameConfig({ gameId: 'g-a', values: { enabled: true } })
  const readA = await tavern.readDamperGameConfig({ gameId: 'g-a' })
  assert.equal(readA.config.enabled, true)
  assert.equal((await tavern.readDamperGameConfig({ gameId: 'g-b' })).config.enabled, false)
  assert.equal((await tavern.readDamperSettings()).config.enabled, false)
  await assert.rejects(tavern.readDamperGameConfig({ gameId: 'g-none' }), /这一局不存在/)
  await assert.rejects(tavern.updateDamperGameConfig({ gameId: undefined }), /gameId 必须是非空字符串/)
})

test('宿主桥把本局设置读写都转给同一对局，保留全局默认', async () => {
  const service = createDamperSettings({
    readTavernSettings: async () => ({ narrativeDamper: defaultNarrativeDamperConfig() }),
    updateTavernSettings: async () => assert.fail('不应写全局设置'), pluginData: memoryPluginData()
  })
  const { pluginApi } = createPluginApiBridge({
    ctx: { get: name => name === 'loader' ? { locate: () => PLUGIN_NAME } : undefined },
    dataRoot: process.cwd(), backgroundTools: [], presetLibrary: {}, playWorldbooks: {},
    pluginTurns: { resolveGame: async id => ({ chatId: `chat-${id}` }) }, requireDamperSettings: () => service
  })
  assert.equal(pluginApi.capabilities.damperGameConfig, 1)
  const { tavern } = createPluginFiber(PLUGIN_NAME, pluginApi.service).ctx
  await tavern.updateDamperGameConfig({ gameId: 'a', values: { enabled: true } })
  assert.equal((await tavern.readDamperGameConfig({ gameId: 'a' })).config.enabled, true)
  assert.equal((await tavern.readDamperGameConfig({ gameId: 'b' })).config.enabled, false)
  assert.equal((await tavern.readDamperSettings()).config.enabled, false)
})

test('宿主半带着 gameId 时走本局接口，老宿主照旧读写全局', async () => {
  const calls = []
  const config = { ...defaultNarrativeDamperConfig(), enabled: false }
  const view = extra => ({ config, credential: {}, ...extra })
  const api = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    damperSettings: {
      read: async ({ chatId } = {}) => { calls.push([chatId ? 'readGame' : 'read', chatId]); return view(chatId ? { game: { values: { enabled: true }, defaultEnabled: false } } : {}) },
      update: async patch => { calls.push(['update', patch]); return view({}) },
      updateGameConfig: async (chatId, input) => { calls.push(['updateGame', chatId, input]); return view({ game: { values: input.values, defaultEnabled: false } }) }
    },
    resolveGame: async gameId => (gameId === 'g1' ? { chatId: 'chat-1' } : null)
  })
  const fiber = createPluginFiber(PLUGIN_NAME, api.service)
  fiber.settle(applyDamperPlugin(fiber.ctx))

  const game = await api.callHandler('narrative-damper:read', { gameId: 'g1' })
  assert.equal(game.game.values.enabled, true)
  assert.deepEqual(calls.at(-1), ['readGame', 'chat-1'])
  await api.callHandler('narrative-damper:update', { gameId: 'g1', values: { enabled: false } })
  assert.deepEqual(calls.at(-1), ['updateGame', 'chat-1', { values: { enabled: false }, reset: false }])
  await api.callHandler('narrative-damper:update', { gameId: 'g1', reset: true })
  assert.deepEqual(calls.at(-1), ['updateGame', 'chat-1', { values: undefined, reset: true }])

  // 不是游玩对话（没有这一局）：读写退回全局，面板照常可用
  await api.callHandler('narrative-damper:read', { gameId: 'g-writing' })
  assert.deepEqual(calls.at(-1), ['read', undefined])
  await api.callHandler('narrative-damper:update', { values: { enabled: true } })
  assert.deepEqual(calls.at(-1), ['update', { enabled: true }])
  assert.equal((await api.callHandler('narrative-damper:read', {})).game, undefined)
})

test('面板挂在一局下：开关只写本局，标出与全局默认的关系，可恢复跟随默认', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const exported = await loadPanelModule(t)
  const calls = []
  const global = { ...defaultNarrativeDamperConfig(), enabled: true }
  const games = new Map()
  const ui = {
    apiVersion: 10,
    components: {},
    async callHost(name, args) {
      calls.push([name, args])
      const key = `g:${args.gameId}`
      if (name === 'narrative-damper:read') return { config: { ...global, ...(games.get(key) || {}) }, credential: {}, game: { values: games.get(key) || null, defaultEnabled: true } }
      const own = {}
      for (const [field, value] of Object.entries(args.values || {})) if (field === 'enabled') own[field] = value
      args.reset ? games.delete(key) : games.set(key, { ...(games.get(key) || {}), ...own })
      return { config: { ...global, ...(games.get(key) || {}) }, credential: {}, game: { values: games.get(key) || null, defaultEnabled: true } }
    }
  }
  const plain = value => JSON.parse(JSON.stringify(value === undefined ? null : value))
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  const switchOf = label => host.querySelector(`[role="switch"][aria-label="${label}"]`)

  await act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId: 'g1' })) })
  assert.deepEqual(plain(calls[0]), ['narrative-damper:read', { gameId: 'g1' }])
  assert.match(host.textContent, /跟随全局默认（已开启）/)
  // 老存档跟着全局开着：在 B 这一局关掉，只发给宿主「本局关闭」
  await act(async () => { switchOf('启用叙事阻尼器').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(plain(calls.at(-1)), ['narrative-damper:update', { gameId: 'g1', values: { enabled: false } }])
  assert.equal(switchOf('启用叙事阻尼器').getAttribute('aria-checked'), 'false')
  assert.match(host.textContent, /仅本局生效 · 全局默认：已开启/)
  assert.match(host.textContent, /开关只对本局生效/)
  assert.equal(games.size, 1)
  assert.equal(global.enabled, true)

  // 切到 A 这一局：A 没记录过，显示跟随全局（开），不带上 B 的状态
  await act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId: 'g2' })) })
  await act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId: 'g2' })) })
  assert.deepEqual(plain(calls.at(-1)), ['narrative-damper:read', { gameId: 'g2' }])
  assert.equal(switchOf('启用叙事阻尼器').getAttribute('aria-checked'), 'true')
  assert.match(host.textContent, /跟随全局默认（已开启）/)
  assert.doesNotMatch(host.textContent, /仅本局生效/)

  // 回到 B 仍是关闭；点「跟随全局默认」清掉本局记录
  await act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId: 'g1' })) })
  await act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId: 'g1' })) })
  assert.equal(switchOf('启用叙事阻尼器').getAttribute('aria-checked'), 'false')
  const resetButton = [...host.querySelectorAll('button')].find(button => button.textContent === '跟随全局默认')
  assert.ok(resetButton, '单独设置过的对局应当能恢复跟随默认')
  await act(async () => { resetButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(plain(calls.at(-1)), ['narrative-damper:update', { gameId: 'g1', reset: true }])
  assert.equal(switchOf('启用叙事阻尼器').getAttribute('aria-checked'), 'true')
  assert.equal(games.size, 0)

  // 保存和读取都可能在切局后才返回，旧响应不能覆盖当前局，读失败时不能用旧配置继续操作。
  const save = Promise.withResolvers(), read = Promise.withResolvers()
  const call = ui.callHost
  ui.callHost = (name, args) => name === 'narrative-damper:update' ? save.promise
    : args.gameId === 'slow' ? read.promise : args.gameId === 'error' ? Promise.reject(new Error('读取失败')) : call(name, args)
  const open = gameId => act(async () => { root.render(React.createElement(exported.TndPanel, { ui, gameId })) })
  await act(async () => { switchOf('启用叙事阻尼器').click() })
  await open('slow')
  await open('g2')
  for (const pending of [read, save]) {
    await act(async () => { pending.resolve({ config: { ...global, enabled: false } }) })
    assert.equal(switchOf('启用叙事阻尼器').getAttribute('aria-checked'), 'true')
  }
  await open('error')
  assert.ok(switchOf('启用叙事阻尼器').disabled)
  await act(async () => { root.unmount() })
})
