import { installDesktopTheme } from './desktop-theme.mjs'
import { readClientSource } from '../helpers/runtime-artifacts.mjs'
import { readFile } from 'node:fs/promises'
import { browserReactScript } from './browser-react.mjs'
import { chromium } from 'playwright'
import { readStageClientChunk } from '../../tavern-plugin/packages/dsh-tavern-stage/lib/client-assets.js'

// Exercise the public plugin registration and real React effects/events. Only
// the DSH host and HTTP boundary are fixtures; no component source extraction.
// stageClient: the page loads the built stage client through the core's hold and loader, as in production.
export async function openTavernSettings(t, { settings, respond, exposeModelSlotGroups = false, section: pageSection, provided, sessionId, beforeRender, stageClient = false, sidebarStart = false, displayPreferences = false, browserExecutable, desktopTheme = false, renderPropsCode, contextOptions } = {}) {
  const executablePath = browserExecutable || process.env.PLAYWRIGHT_EXECUTABLE_PATH
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio', ...(desktopTheme ? ['--force-device-scale-factor=2'] : [])],
    ...(desktopTheme ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}), ...(executablePath ? { executablePath } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', ...(desktopTheme ? { deviceScaleFactor: 2 } : {}), ...contextOptions })
  page.setDefaultTimeout(5000)
  const calls = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    // the core's on-demand loader imports the built stage client (packages/dsh-tavern-stage/lib/client.js)
    if (stageClient && route.request().url().endsWith('/api/dsh-tavern/client-assets/stage-client.mjs'))
      return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/lib/client.js', import.meta.url), 'utf8') })
    // the stage's on-demand chunks (live2d-client.mjs, stage-asset-pack-ui.mjs, stage-theme-families.mjs, skin-overlay.mjs)
    if (stageClient && route.request().url().includes('/api/dsh-tavern/client-assets/')) {
      const chunk = await readStageClientChunk(method)
      if (chunk) return route.fulfill({ contentType: 'text/javascript', body: chunk.body })
    }
    if (!route.request().url().includes('/api/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>' })
    const args = route.request().postDataJSON()
    calls.push({ method, args })
    let result
    try { result = await respond?.(method, args) } catch (error) {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: error.message }) })
    }
    if (result === undefined) {
      if (method === 'getTavernSettings') result = { settings: { defaultPlaySettings: { playerName: "你", backgroundTasks: { variables: true, posture: true } } } }
      // optional runtime detection is an offline settings read.
      else if (method === 'getLive2dRuntime') result = { core: '', installed: false, coreInstalled: false, displayInstalled: false, missing: ['core', 'display'] }
      else if (method === 'getAssetEngineSettings') result = { revision: 'e1', writable: true, values: { stageToggles: { dialogue: false, stage: false } } }
      else if (method === 'getSpineRuntimeStatus') result = { installed: false, runtime: '', importSupported: true }
      else if (method === 'getWebSearchStatus') result = { provider: 'tavern-search', attempts: [] }
      else if (method === 'listPresets') result = { presets: [], activePresetPath: '' }
      else if (method === 'getPlayerPersonas') result = { playerPersonas: { items: [], defaultId: '', cardDefaults: {} } }
      else if (method === 'getCandidatePreferences') result = { candidateDismissMode: 'after-fill' }
      else if (method === 'confirmSessionPatch') result = {}
      else if (method === 'getTavernModelCatalog') result = { modelCatalog: [] }
      else if (method === 'getDefaultWritingSkills') result = { skills: [] }
      else if (method === 'listUserPlugins') result = { plugins: [], dir: '/tmp/tavern/plugins' }
      else if (method === 'managedModsList') result = { revision: 'fixture', mods: [] }
      else if (method === 'listLegacyPlugins') result = { plugins: [] }
      else if (method === 'checkUserPluginUpdates') result = { plugins: [] }
      else if (method === 'getActiveInterfaceSkin') result = { id: null, css: '' }
      else if (method === 'listInterfaceSkins') result = { active: null, skins: [] }
      else if (method === 'getSpeechSettings') result = { enabled: false, provider: 'browser', providers: [{ id: 'browser', label: '浏览器朗读', browser: true, key: false, fields: [], voices: [], voice: '', narratorVoice: '' }] }
      else throw new Error('Unexpected settings request: ' + method)
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...result }) })
  })
  // These tests exercise host slots, including the full UI on touch devices.
  if (pageSection !== 'mobile shell') await page.addInitScript(() => sessionStorage.setItem('tavern.shell.full', '1'))
  await page.goto('http://tavern.test/')
  if (desktopTheme) await installDesktopTheme(page)
  if (beforeRender) await page.evaluate(beforeRender)
  let script = await browserReactScript()
  script += `window.__ModuleLoader__={load(definition){window.client=definition.factory(name=>name==='react'||name==='react-dom'||name==='react-dom/client'?modules[name]:{});}};`
  await page.addScriptTag({ content: script })
  let source = exposeModelSlotGroups ? await readClientSource() : await readFile(new URL('../../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  // the core's slot rows component, for a page that also mounts the stage's settings (they take it as an option)
  if (exposeModelSlotGroups) source = source.replace('function TavernModelSlotGroups({', 'window.__modelSlotGroups = TavernModelSlotGroups; function TavernModelSlotGroups({')
  // The opening editor normally lives inside a greeting, outside the host slot registry.
  if (pageSection === 'opening form') source = source.replace('function OpeningSetupForm(props)', 'window.__openingForm = OpeningSetupForm; function OpeningSetupForm(props)')
  await page.addScriptTag({ content: source })
  const section = provided || sidebarStart ? '' : pageSection || (sessionId ? 'dsh-tavern: conversation settings tab' : 'dsh-tavern: settings section')
  await page.evaluate(async ({ section, provided, sessionId, stageClient, sidebarStart, displayPreferences, renderPropsCode }) => {
    let Settings, currentTab
    // stageClient: the core's stage client hold and loader run, and the loader's ctx.plugin applies the stage plugin
    // with the core's tavernStageFrontend.
    // The 舞台设置 tab is the core's (registered with it, not with the stage client) and comes with the loader.
    const services = {}, stageEffects = ['dsh-tavern: stage client hold', 'dsh-tavern: stage client loader', 'dsh-tavern: dialogue bubbles tab']
    const stageCtx = { provide() {}, get: name => services[name], effect(run) { return run() } }
    const tabs = new Map()
    const sidebarEffects = ['dsh-tavern: stage config tab', 'dsh-tavern: player personas tab', 'dsh-tavern: header item catalog', 'dsh-tavern: native start page', 'tavernUi.registerStartGroup()']
    if (sidebarStart) tabs.set('dsh-asset-library:library', { id: 'dsh-asset-library:library', title: '舞台素材', order: 9.5 })
    const registryListeners = new Set()
    const registry = {
      guide: () => [...tabs.values()].sort((a, b) => a.order - b.order)
        .map(tab => ({ kind: tab.id, title: () => tab.title, icon: tab.icon })),
      subscribe(listener) { registryListeners.add(listener); return () => registryListeners.delete(listener) }
    }
    window.__tavernTestSlots = []
    const testSignals = new EventTarget()
    window.__tavernTestSignal = (id, kind) => testSignals.dispatchEvent(new Event(id + ':' + kind))
    const mobileShell = section === 'mobile shell'
    const stream = new EventTarget()
    let snapshot = { running: false, chat: {} }
    const binding = { session: {
      subscribe(fn) { stream.addEventListener('change', fn); return () => stream.removeEventListener('change', fn) },
      getSnapshot: () => snapshot
    } }
    window.__mobileReply = (text, running) => {
      snapshot = { running, chat: { legacy: { partial: { blocks: [{ kind: 'text', text }] } } } }
      stream.dispatchEvent(new Event('change'))
    }
    const host = {
      inject(names, apply) {
        if (sidebarStart && names[0] === 'sidebarRightTabs') apply(host)
        if (names[0] === 'remote.llm' && section.startsWith('dsh-tavern: provider card extras for ')) {
          const settingsNs = section.split(' ').at(-1)
          apply({ ...host, remote: { llm: { listConfigurableProviders: async () => ({ ok: true, value: [{ settingsNs }] }) } } })
        }
        return { dispose() {} }
      },
      // A provided panel (e.g. ttsLineSpeechSettings, placed by another plugin's page) renders as the page itself.
      provide(name, value) { services[name] = value; if (name === provided) Settings = () => value.render() },
      plugin(plugin) { return plugin.apply(stageCtx) },
      get(name) { if (name === 'sidebarRightTabs') return registry },
      sessions: { ...(mobileShell ? { open() {}, binding: () => binding } : {}), subagentAddress() {}, list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } },
      betterSidebar: {
        registerTab(spec) {
          tabs.set(spec.id, spec)
          registryListeners.forEach(listener => listener())
          if (!sidebarStart && spec.id !== 'dsh-tavern:player-personas' && spec.id !== 'dsh-tavern:bubbles') Settings = () => modules.react.createElement(spec.component, { scope: { sessionId } })
          return () => { if (tabs.get(spec.id) === spec) { tabs.delete(spec.id); registryListeners.forEach(listener => listener()) } }
        },
        // As the right sidebar does: the open tab's body is whatever is registered for its type now, else its fallback line.
        openTab({ type, meta }, scope) {
          currentTab = { id: type, meta, scope }
          render(TabBody, { type, scope, tab: currentTab })
        },
        updateTab(id, patch) {
          if (currentTab?.id !== id) return
          currentTab = { ...currentTab, ...patch }
          render(TabBody, { type: id, scope: currentTab.scope, tab: currentTab })
        }
      },
      tavernSessionSignals: { subscribe(id, kind, listener) {
        const key = id + ':' + kind
        testSignals.addEventListener(key, listener)
        return () => testSignals.removeEventListener(key, listener)
      } },
      effect(run, label) { if (((section === "dsh-tavern: settings section" || section === "dsh-tavern: decision models on the models page" || section.startsWith("dsh-tavern: provider card extras for ")) && label === "dsh-tavern: modern ui overlay host") || (mobileShell && ['dsh-tavern: modern ui overlay host', 'dsh-tavern: conversation settings tab', 'dsh-tavern: Better Sidebar card library tab', 'dsh-tavern: Better Sidebar status tab'].includes(label)) || label === section || (stageClient && stageEffects.includes(label)) || (sidebarStart && sidebarEffects.includes(label)) ||
      (sessionId && label === 'dsh-tavern: player personas tab') || (displayPreferences && label === 'dsh-tavern: global display preferences')) return run() },
      slots: { inject(name, run) { window.__tavernTestSlots.push(name); return run() }, register(spec, Component) {
        if (spec?.name !== 'settings.models.provider-card') { Settings = Component; return }
        // The host mounts the editor as a sibling of the provider-card slot.
        Settings = function ProviderRow(props) {
          const [open, setOpen] = modules.react.useState(true)
          const h = modules.react.createElement
          return h('li', null, h(Component, props),
            h('button', { onClick: () => setOpen(!open) }, '切换编辑器'),
            open && h('div', null, h('details', null, h('summary', null, '自定义设置'))))
        }
      } }
    }
    window.client.apply(host)
    window.__tavernTestUi = services.tavernUi
    if (mobileShell || section === 'plugin workbench') return
    if (section === 'opening form') Settings = window.__openingForm
    if (sidebarStart) services.tavernUi.registerStartGroup({ title: '舞台装置', tabs: ['dsh-asset-library:library'] })
    // A renamed or removed section would otherwise leave the test waiting forever.
    for (const deadline = Date.now() + 3000; !Settings; await new Promise(resolve => setTimeout(resolve, 10)))
      if (Date.now() > deadline) throw new Error('No settings section ' + JSON.stringify(section || provided))
    const renderProps = renderPropsCode ? new Function('modules', 'return ' + renderPropsCode)(modules) : {};
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const render = (Component, props) => root.render(modules.react.createElement(Component, props))
    function TabBody({ type, ...props }) {
      const spec = modules.react.useSyncExternalStore(registry.subscribe, () => tabs.get(type))
      return spec ? modules.react.createElement(spec.component, props) : modules.react.createElement('p', { 'data-sidebar-right-unavailable': true }, '这类内容还没有可用的查看方式。')
    }
    window.__tavernTestOpenTab = type => host.betterSidebar.openTab({ type }, { sessionId })
    const useTabInfo = () => ({ tab: { actions: { openTab: type => host.betterSidebar.openTab({ type }, {}) } } })
    render(Settings, { renderSlot: () => null, useTabInfo, ...renderProps })
  }, { section, provided, sessionId, stageClient, sidebarStart, displayPreferences, renderPropsCode })
  t.after(() => { if (errors.length) throw Error(errors.join('\n')) })
  return { page, calls }
}
