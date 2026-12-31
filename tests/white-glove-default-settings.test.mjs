import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { clientControls } from './fixtures/native-controls.mjs'

import {
  applyTavernSettingsPatch,
  conversationUsesWhiteGlove,
  normalizePlayDefaults,
  presentTavernSettings
} from '../tavern-plugin/lib/domain/tavern-settings.js'
import { apply as applyWhiteGlove } from '../tavern-plugin/packages/dsh-tavern-pure-writer/lib/index.js'
import { createWritingPreparation } from '../tavern-plugin/lib/domain/writing-preparation.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createConversationInitialization } from '../tavern-plugin/lib/domain/conversation-initialization.js'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

function createInMemoryPluginData() {
  const store = new Map()
  return {
    async saveGame({ chatId, owner, data }) {
      const key = `${chatId}::${owner}`
      if (data === null) store.delete(key)
      else store.set(key, structuredClone(data))
    },
    async readGame({ chatId, owner }) {
      const key = `${chatId}::${owner}`
      return store.has(key) ? structuredClone(store.get(key)) : null
    },
    async readSettings() { return { values: {} } },
    async updateSettings(_chatId, fn) {
      const state = { values: {} }
      fn(state)
      return state
    }
  }
}

function createFakeCtx() {
  const services = new Map()
  const registry = new Map()
  const root = {
    name: 'root',
    registry,
    scope: { effect: fn => () => fn?.() },
    get: name => services.get(name),
    provide: (name, value) => services.set(name, value),
    effect: fn => () => fn?.()
  }
  function child(pluginName) {
    const disposers = []
    const fiber = {
      name: pluginName,
      runtime: { name: pluginName },
      parent: root,
      ctx: null,
      effect(fn) {
        const dispose = fn()
        if (typeof dispose === 'function') disposers.push(dispose)
        return () => {
          const i = disposers.indexOf(dispose)
          if (i >= 0) disposers.splice(i, 1)
          if (typeof dispose === 'function') dispose()
        }
      },
      dispose() {
        while (disposers.length) disposers.pop()()
      }
    }
    const ctx = Object.create(root)
    ctx.fiber = fiber
    ctx.scope = fiber
    ctx.effect = fn => fiber.effect(fn)
    fiber.ctx = ctx
    return { ctx, fiber }
  }
  return { root, child }
}

test('白手套全局默认开关未配置时默认为 false，支持布尔补丁与非法值校验', () => {
  assert.equal(normalizePlayDefaults().whiteGloveEnabled, false)
  assert.equal(presentTavernSettings({}, {}).defaultPlaySettings.whiteGloveEnabled, false)

  const enabled = applyTavernSettingsPatch({}, { defaultPlaySettings: { whiteGloveEnabled: true } })
  assert.equal(presentTavernSettings(enabled, {}).defaultPlaySettings.whiteGloveEnabled, true)

  const disabled = applyTavernSettingsPatch(enabled, { defaultPlaySettings: { whiteGloveEnabled: false } })
  assert.equal(presentTavernSettings(disabled, {}).defaultPlaySettings.whiteGloveEnabled, false)

  assert.throws(
    () => applyTavernSettingsPatch({}, { defaultPlaySettings: { whiteGloveEnabled: 'true' } }),
    /默认开关必须为布尔值/
  )

  assert.equal(conversationUsesWhiteGlove({ whiteGloveEnabled: true }, false), true)
  assert.equal(conversationUsesWhiteGlove({ whiteGloveEnabled: false }, true), false)
  assert.equal(conversationUsesWhiteGlove({}, false), false)
  assert.equal(conversationUsesWhiteGlove({}, true), true)
  assert.equal(conversationUsesWhiteGlove(null, false), false)
})

test('createWritingPreparation 在提供 defaultEnabled 时遵循默认开关并允许单局显式覆盖', async () => {
  let globalDefault = false
  let defaultReads = 0
  const overrides = new Map()
  const prep = createWritingPreparation({
    allowed: async owner => owner !== 'blocked',
    defaultEnabled: async () => { defaultReads++; return globalDefault },
    runAgent: async () => ({ text: '' }),
    readSources: () => ({})
  })
  prep.register('dsh-tavern-pure-writer', {
    prepare: async () => {},
    settingsForGame: async gameId => overrides.has(gameId) ? { enabled: overrides.get(gameId) } : {}
  })
  prep.register('blocked', {
    prepare: async () => {},
    settingsForGame: async () => assert.fail('不应读取不可用插件的配置')
  })

  assert.equal(await prep.forGame('g1'), null)
  assert.equal(defaultReads, 1)
  overrides.set('g1', true)
  assert.ok(await prep.forGame('g1'))
  assert.equal(defaultReads, 1)

  globalDefault = true
  assert.ok(await prep.forGame('g2'))
  overrides.set('g2', false)
  assert.equal(await prep.forGame('g2'), null)
  assert.equal(defaultReads, 2)
})

test('新局初始化按全局默认开关写入 whiteGloveEnabled，并联动白手套插件读写、单局覆盖与旧会话兼容', async () => {
  let settingsDoc = {}
  const readTavernSettings = async () => presentTavernSettings(settingsDoc, {})
  const chats = new Map()
  let seq = 0
  const init = createConversationInitialization({
    id: prefix => `${prefix}-${++seq}`,
    timeline: { apply: ({ chat }) => ({ chat }) },
    cards: {
      read: async () => ({ path: 'cards/a.json', name: '角色A', first_mes: '开场' }),
      extensions: async () => ({}),
      script: async () => undefined
    },
    chats: {
      resolve: async () => undefined,
      publish: async chat => {
        chat.sessionId = chat.sessionId || `sess-${chat.id}`
        chats.set(chat.sessionId, structuredClone(chat))
      }
    },
    snapshots: { prepare: async () => {} },
    presets: { fullSnapshot: async () => null },
    settings: readTavernSettings,
    emptyCardWorkspace: () => ({}),
    present: async chat => chat
  })

  // 1) Default OFF: new play game gets whiteGloveEnabled = false
  const gameOff = await init.start({ cardPath: 'cards/a.json', mode: 'story' })
  assert.equal(gameOff.whiteGloveEnabled, false)

  // 2) Global switch ON: new play game gets whiteGloveEnabled = true
  settingsDoc = applyTavernSettingsPatch(settingsDoc, { defaultPlaySettings: { whiteGloveEnabled: true } })
  const gameOn = await init.start({ cardPath: 'cards/a.json', mode: 'story' })
  assert.equal(gameOn.whiteGloveEnabled, true)

  // 3) Legacy chats (created before whiteGloveEnabled existed)
  chats.set('legacy-saved-on', { id: 'c-legacy-on', sessionId: 'legacy-saved-on', mode: 'story', cardPath: 'cards/a.json' })
  chats.set('legacy-saved-off', { id: 'c-legacy-off', sessionId: 'legacy-saved-off', mode: 'story', cardPath: 'cards/a.json' })
  chats.set('legacy-unset', { id: 'c-legacy-unset', sessionId: 'legacy-unset', mode: 'story', cardPath: 'cards/a.json' })

  const pluginData = createInMemoryPluginData()
  await pluginData.saveGame({ chatId: 'c-legacy-on', owner: 'dsh-tavern-pure-writer', data: { enabled: true } })
  await pluginData.saveGame({ chatId: 'c-legacy-off', owner: 'dsh-tavern-pure-writer', data: { enabled: false } })

  // Switch global default back to OFF to verify frozen new games & legacy saved games
  settingsDoc = applyTavernSettingsPatch(settingsDoc, { defaultPlaySettings: { whiteGloveEnabled: false } })

  const { root, child } = createFakeCtx()
  let modelDefaultReads = 0
  const defaultSelection = { provider: 'fixture', model: 'white-glove' }
  const runningUserPlugins = new Map([
    ['dsh-tavern-pure-writer', { runtimeName: 'dsh-tavern-pure-writer', folder: 'dsh-tavern-pure-writer', origin: 'global' }],
    ['other-plugin', { runtimeName: 'other-plugin', folder: 'other-plugin', origin: 'global' }]
  ])
  const api = createTavernPluginApi({
    ctx: root,
    data: pluginData,
    pluginData: {
      async read() {
        modelDefaultReads++
        return { defaultSelection }
      }
    },
    runningUserPlugins,
    writingSources: () => ({}),
    resolveGame: async gameId => {
      const chat = chats.get(gameId)
      return chat ? { chatId: chat.id, sessionId: chat.sessionId } : null
    },
    cardPathOf: async gameId => chats.get(gameId)?.cardPath ?? null,
    writingPreparationDefaultForGame: async gameId => {
      const [chat, settings] = await Promise.all([Promise.resolve(chats.get(gameId) ?? null), readTavernSettings()])
      if (chat && chat.mode === 'card') return false
      return conversationUsesWhiteGlove(chat, settings.defaultPlaySettings?.whiteGloveEnabled)
    }
  })

  const wg = child('dsh-tavern-pure-writer')
  const wgTavern = Object.create(api.service)
  wgTavern.ctx = wg.ctx
  applyWhiteGlove({ tavern: wgTavern })
  const wgSettingsForGame = gameId => api.callHandler('dsh-tavern-pure-writer/settings', { gameId })

  // Non-white-glove plugin still receives null when no game data is saved
  const other = child('other-plugin')
  const otherTavern = Object.create(api.service)
  otherTavern.ctx = other.ctx
  assert.equal(await otherTavern.readGameData({ gameId: gameOff.sessionId }), null)
  assert.equal(await otherTavern.readGameData({ gameId: 'missing-or-card-session' }), null)

  // Unresolved / non-play session still returns { enabled: false } for white-glove so plugin UI never shows enabled=true
  assert.deepEqual(await wgTavern.readGameData({ gameId: 'missing-or-card-session' }), { enabled: false })
  assert.equal((await wgSettingsForGame('missing-or-card-session')).enabled, false)

  // Game created while global default was OFF -> white-glove is OFF in both readGameData and forGame
  assert.deepEqual(await wgTavern.readGameData({ gameId: gameOff.sessionId }), { enabled: false })
  const offPanel = await wgSettingsForGame(gameOff.sessionId)
  assert.equal(offPanel.enabled, false)
  assert.deepEqual(offPanel.defaultSelection, defaultSelection)
  const readsBeforeOffTurn = modelDefaultReads
  assert.equal(await api.writingPreparation.forGame(gameOff.sessionId), null)
  assert.equal(modelDefaultReads, readsBeforeOffTurn)

  // Game created while global default was ON -> stays ON even after global default flipped back OFF
  assert.deepEqual(await wgTavern.readGameData({ gameId: gameOn.sessionId }), { enabled: true })
  assert.equal((await wgSettingsForGame(gameOn.sessionId)).enabled, true)
  assert.deepEqual((await api.writingPreparation.forGame(gameOn.sessionId)).selection, defaultSelection)

  // Manual per-session override: enable on gameOff, disable on gameOn
  await api.callHandler('dsh-tavern-pure-writer/save-settings', { gameId: gameOff.sessionId, enabled: true })
  assert.ok(await api.writingPreparation.forGame(gameOff.sessionId))
  await api.callHandler('dsh-tavern-pure-writer/save-settings', { gameId: gameOff.sessionId, selection: null, keepSubmitStory: true })
  const readsBeforeOverrideTurn = modelDefaultReads
  const withOverride = await api.writingPreparation.forGame(gameOff.sessionId)
  assert.equal(withOverride.selection, null)
  assert.equal(withOverride.keepSubmitStory, true)
  assert.equal(modelDefaultReads, readsBeforeOverrideTurn)

  await api.callHandler('dsh-tavern-pure-writer/save-settings', { gameId: gameOn.sessionId, enabled: false })
  assert.equal(await api.writingPreparation.forGame(gameOn.sessionId), null)

  // Legacy saved states are preserved regardless of global default
  assert.ok(await api.writingPreparation.forGame('legacy-saved-on'))
  assert.equal(await api.writingPreparation.forGame('legacy-saved-off'), null)

  // Legacy chat with no saved plugin data follows global default (currently OFF)
  assert.equal(await api.writingPreparation.forGame('legacy-unset'), null)
  settingsDoc = applyTavernSettingsPatch(settingsDoc, { defaultPlaySettings: { whiteGloveEnabled: true } })
  assert.ok(await api.writingPreparation.forGame('legacy-unset'))
  // Saved legacy-saved-off still stays OFF even when global default turns ON
  assert.equal(await api.writingPreparation.forGame('legacy-saved-off'), null)
})

test('酒馆全局设置不再显示白手套开关，即使用户之前已开启', async t => {
  const settings = presentTavernSettings({ defaultPlaySettings: { whiteGloveEnabled: true } }, {})
  const { page } = await openTavernSettings(t, {
    respond(method) {
      if (method === 'getTavernSettings') return { settings, modelCatalog: [] }
    }
  })
  await page.getByRole('switch', { name: '联网搜索', exact: true }).waitFor()
  assert.equal(await page.getByText(/白手套/).count(), 0)
})

test('白手套侧栏面板顶部注入「默认开启白手套（新对局生效）」全局开关，与本局开关成对展示并保存全局配置', async () => {
  const extensions = await readFile(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')
  const start = extensions.indexOf('function createTavernUiExtensions()')
  const factory = extensions.slice(start, extensions.indexOf('const tavernUiExtensions = createTavernUiExtensions()', start))

  let settingsDoc = {}
  const rpcCalls = []
  const listeners = new Map()
  const effects = []
  const states = []
  let stateIndex = 0
  const ReactMock = {
    Fragment: 'Fragment',
    useMemo: factory => factory(),
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const idx = stateIndex++
      if (!(idx in states)) states[idx] = initial
      return [states[idx], value => { states[idx] = typeof value === 'function' ? value(states[idx]) : value }]
    },
    useEffect(fn) { effects.push(fn) }
  }
  const ui = vm.runInNewContext(factory + '; createTavernUiExtensions()', {
    React: ReactMock,
    Switch: clientControls(ReactMock).Switch,
    tavernPluginBoundary: () => 'Boundary',
    tavernPluginAllowed: () => true,
    DshUi: { IconCordisPluginOutlineRegular: 'PluginIcon' },
    CustomEvent: class CustomEvent { constructor(type) { this.type = type } },
    window: {
      addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]) },
      removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(item => item !== fn)) },
      dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event) }
    },
    async rpc(method, args) {
      rpcCalls.push({ method, args })
      if (method === 'getTavernSettings') return { settings: presentTavernSettings(settingsDoc, {}) }
      if (method === 'updateTavernSettings') {
        settingsDoc = applyTavernSettingsPatch(settingsDoc, args.patch)
        return { settings: presentTavernSettings(settingsDoc, {}) }
      }
      throw new Error('unexpected rpc: ' + method)
    }
  })

  const tabs = new Map()
  ui.attachHost({ betterSidebar: { registerTab(tab) { tabs.set(tab.id, tab); return () => tabs.delete(tab.id) } } })
  const plugin = Object.assign(Object.create(ui.service), { ctx: { fiber: { name: 'dsh-tavern-pure-writer' } } })
  const client = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-pure-writer/client.js', import.meta.url), 'utf8')
  vm.runInNewContext(client, {
    window: { __ModuleLoader__: { load({ factory }) {
      factory(() => ReactMock).apply({ tavernUi: plugin })
    } } }
  })

  const tab = tabs.get('tavern-plugin:dsh-tavern-pure-writer:white-glove')
  const rendered = tab.component({ scope: { sessionId: 'game-1' }, visible: true })
  assert.equal(rendered.type, 'Boundary')
  const shell = rendered.children[0]
  assert.equal(shell.type, 'div')
  assert.equal(shell.props.className, 'dsh-white-glove-panel-shell')
  const [globalHeaderEl, pluginBodyEl] = shell.children
  assert.equal(pluginBodyEl.props.gameId, 'game-1')

  // Render the injected global switch component and run its mount effect
  stateIndex = 0
  globalHeaderEl.type(globalHeaderEl.props)
  assert.equal(effects.length, 1)
  const cleanup = effects[0]()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(states[0], false, '全局开关默认读取为关闭（false）')

  // Re-render to inspect switch props and trigger toggle ON
  stateIndex = 0
  const tree = globalHeaderEl.type(globalHeaderEl.props)
  assert.equal(tree.props.className, 'dsh-local-settings dsh-white-glove-global-default')
  assert.equal(tree.props.className.includes('dsh-tavern-status'), false, '顶部全局开关容器不得带 height:100% 的 dsh-tavern-status 类')
  const labelNode = tree.children[0].children[0]
  const toggle = labelNode.children[1]
  const inputNode = toggle.type(toggle.props)
  assert.equal(inputNode.props.role, 'switch')
  assert.equal(inputNode.props['aria-label'], '默认开启白手套（新对局生效）')
  assert.equal(inputNode.props.checked, false)

  await inputNode.props.onChange({ target: { checked: true } })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(presentTavernSettings(settingsDoc, {}).defaultPlaySettings.whiteGloveEnabled, true)
  assert.deepEqual(
    JSON.parse(JSON.stringify(rpcCalls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch)),
    { defaultPlaySettings: { whiteGloveEnabled: true } }
  )
  cleanup?.()

  // The bundled client contributes only the session switch, alongside the host's default.
  states.length = 0
  stateIndex = 0
  const body = pluginBodyEl.type(pluginBodyEl.props)
  const controls = body.type(body.props).children[0].children[0].children
  const switches = controls.filter(row => row?.children?.[1]?.props?.role === 'switch')
  assert.equal(switches.length, 1)
  assert.equal(switches[0].children[0], '由白手套接管本局写作流程')
  assert.equal(switches[0].children[1].props.checked, false)
})
