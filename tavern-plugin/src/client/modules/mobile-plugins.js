// Only repository-owned panel factories are bundled. Server data selects entries,
// never a script URL. Keep background listeners scoped to the mounted shell.
const statusSections = createWorkbenchPages()
function TavernPluginStatusSections({ sessionId, placement }) {
  const [, refresh] = React.useReducer((n) => n + 1, 0)
  React.useEffect(() => statusSections.subscribe(refresh), [])
  return statusSections.pages().filter(page => page.placement === placement).map((page) => h('section', { key: page.id }, page.render(sessionId)))
}
function subscribeBuiltinPanels() {
  const mounted = new Map()
  let revision = 0
  function watch(read, notify) {
    let last,
      disposed = false,
      timer
    async function poll() {
      try {
        if (document.hidden) return
        const value = await read()
        const key = JSON.stringify(value)
        if (!disposed && last !== key) {
          last = key
          notify(value)
        }
      } catch (error) {
        if (!disposed) console.warn('无法刷新插件状态', error)
      } finally {
        if (!disposed) timer = setTimeout(poll, 3500)
      }
    }
    void poll()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }
  function mount(plugin) {
    const disposers = []
    const dispose = () => disposers.reverse().forEach((stop) => stop())
    const owner = plugin.id
    const panelId = (id) => owner + ':' + id
    const kit = tavernModernUi.UI
    function registerTool(spec, add) {
      if (!spec?.id || typeof spec.render !== 'function') throw new TypeError('插件工具需要 id 和 render')
      const off = add({ ...spec, owner, key: panelId(spec.id), modes: spec.modes ?? ['card'] })
      disposers.push(off)
      return off
    }
    const ui = {
      apiVersion: 15,
      components: {
        DecisionModelField,
        Button: kit.Button,
        Badge: kit.Badge,
        Tabs: kit.Tabs,
        Section: kit.Section,
        FieldRow: kit.SettingRow,
      },
      ui: kit,
      uiRoot: tavernModernUi.TavernUiRoot,
      capabilities: { panelsOnly: false, statusSectionPlacement: 1 },
      assetUrl: (file) =>
        '/api/dsh-tavern/plugin-assets/' +
        owner.split('/').map(encodeURIComponent).join('/') +
        '/' +
        String(file || '').split('/').map(encodeURIComponent).join('/'),
      readPluginData: (key, sessionId) => rpc('readPluginData', { plugin: owner, key }, sessionId),
      savePluginData: (key, value, sessionId) => rpc('savePluginData', { plugin: owner, key, value }, sessionId),
      callHost: async (name, args) => (await rpc('callPluginHandler', { name, args })).result,
      watchState: (id, name, notify) =>
        watch(async () => (await rpc('pluginState', { plugin: owner, name }, id)).data, notify),
      watchTurnState: (id, notify) => watch(async () => (await rpc('pluginTurnState', {}, id)).state, notify),
      openPanel: (id, sessionId, meta) =>
        openTavernSidebarTab(ctx, { type: id.includes(':') ? id : panelId(id), meta }, { sessionId }),
      notifyResourceChanges: notifyTavernDataChanged,
      registerStatusSection(spec) {
        const placement = spec.placement ?? 'afterGuide'
        if (!['beforeGuide', 'afterGuide'].includes(placement)) throw new TypeError('未知状态分节位置')
        const off = statusSections.add({
          placement,
          id: panelId(spec.id),
          title: spec.title,
          component: ({ scope }) => h(spec.render, { gameId: scope.sessionId }),
        })
        disposers.push(off)
        return off
      },
      registerPanel(spec) {
        const off = add({
          id: panelId(spec.id),
          launcherId: 'tavern-plugin:' + panelId(spec.id),
          icon: spec.icon,
          withoutSession: spec.withoutSession,
          title: spec.title,
          component: ({ scope, visible = true, meta }) => {
            const panel = h(spec.render, { gameId: scope.sessionId, visible, meta })
            if (spec.id !== 'white-glove' || !['dsh-tavern-pure-writer', 'dsh-tavern-white-glove'].includes(owner)) return panel
            return h(React.Fragment, null, h(WhiteGloveGlobalDefaultPanel, { visible }), panel)
          },
        })
        disposers.push(off)
        return off
      },
      registerTurnView(spec) {
        const off = tavernUiExtensions.addTurnView({ ...spec, id: panelId(spec.id || 'turn'), owner })
        disposers.push(off)
        return off
      },
      registerTextMarker(spec) {
        const off = tavernUiExtensions.addMarker({ ...spec, owner })
        disposers.push(off)
        return off
      },
      registerMediaRenderer(kind, render) {
        const off = tavernUiExtensions.addMediaRenderer(kind, { kind, owner, render })
        disposers.push(off)
        return off
      },
      registerStartGroup(spec) {
        const off = tavernUiExtensions.addStartGroup({ ...spec, owner,
          tabs: spec.tabs.map(id => id.includes(':') ? id : 'tavern-plugin:' + panelId(id)),
        })
        disposers.push(off)
        return off
      },
      registerScriptReaderExtension(spec) {
        const off = tavernUiExtensions.addScriptReaderExtension({ ...spec, owner })
        disposers.push(off)
        return off
      },
      registerVariableReceiptSummary(fn) {
        const off = tavernUiExtensions.addVariableReceiptSummary(fn)
        disposers.push(off)
        return off
      },
      registerComposerSlot: spec => registerTool(spec, tavernUiExtensions.addComposerSlot),
      registerComposerTool: spec => registerTool(spec, tavernUiExtensions.addComposerTool),
      registerHeaderTool: spec => registerTool(spec, tavernUiExtensions.addHeaderTool),
      registerComposerAction(spec) {
        if (!spec?.label || typeof spec.run !== 'function') return () => {}
        const off = tavernUiExtensions.addComposerAction({ ...spec, id: spec.id || spec.label, owner })
        disposers.push(off)
        return off
      },
      registerMessageAction(spec) {
        if (!spec || typeof spec.run !== 'function') return () => {}
        const off = tavernUiExtensions.addMessageAction?.({ ...spec, id: spec.id || spec.label, owner }) || (() => {})
        disposers.push(off)
        return off
      },
    }
    const slots = {
      register(spec, component) {
        return { spec, component }
      },
      inject(name, factory) {
        if (name === 'settings.section' && typeof factory === 'function') {
          try {
            const reg = factory()
            if (reg && reg.component) {
              const label =
                typeof reg.spec?.label === 'function'
                  ? reg.spec.label()
                  : reg.spec?.label || reg.spec?.id || owner
              const off = add({
                id: 'settings:' + (reg.spec?.id || owner),
                withoutSession: true,
                title: String(label),
                component: ({ scope }) =>
                  h(reg.component, { sessions, sessionId: scope?.sessionId, renderSlot: () => null }),
              })
              disposers.push(off)
              return off
            }
          } catch (err) {
            console.warn('插件设置页注册失败', owner, err)
          }
        }
        return () => {}
      },
    }
    const pluginCtx = {
      tavernUi: ui,
      slots,
      get(key) {
        if (key === 'tavernUi') return ui
        if (key === 'slots') return slots
        return undefined
      },
      inject(deps, callback) {
        if (typeof callback === 'function') {
          try {
            callback(pluginCtx)
          } catch (err) {
            console.warn('插件 inject 初始化失败', owner, err)
          }
        }
      },
      effect(install) {
        const stop = typeof install === 'function' ? install() : undefined
        if (typeof stop === 'function') disposers.push(stop)
        return stop || (() => {})
      },
    }
    const modules = new Map([
      ['react', React],
      ['react-dom', ReactDOM],
      ['react-dom/client', ReactDOMClient],
      ['@deepseek-ai/dsh-client-ui-primitives', { Menu: ui.ui.Menu }],
    ])
    try {
      const client = plugin.factory((name) => {
        if (!modules.has(name)) throw Error('缺少插件依赖 ' + name)
        return modules.get(name)
      })
      client.apply(pluginCtx)
      return dispose
    } catch (error) {
      dispose()
      throw error
    }
  }
  const pending = new Map()
  const versions = new Map()
  async function tryLoadThirdParty(row) {
    const pkg = row.packageName || row.id
    if (pending.has(pkg) || mounted.has(pkg)) return
    const controller = new AbortController()
    pending.set(pkg, controller)
    try {
      const url = '/api/dsh-tavern/plugin-assets/' + pkg.split('/').map(encodeURIComponent).join('/') + '/client.js'
      const res = await fetch(url, { credentials: 'same-origin', signal: controller.signal, cache: 'no-cache' })
      if (!res.ok) return
      const code = await res.text()
      if (controller.signal.aborted || !code.trim()) return
      let captured = null
      const prevLoader = window.__ModuleLoader__
      window.__ModuleLoader__ = {
        load(def) {
          captured = def
        },
      }
      try {
        new Function(code)()
      } finally {
        if (prevLoader === undefined) delete window.__ModuleLoader__
        else window.__ModuleLoader__ = prevLoader
      }
      if (captured && typeof captured.factory === 'function') {
        mounted.set(pkg, mount({ ...captured, id: pkg }))
      }
    } catch (err) {
      if (!controller.signal.aborted) console.warn('第三方插件动态加载跳过', pkg, err)
    } finally {
      if (pending.get(pkg) === controller) pending.delete(pkg)
    }
  }
  async function refresh() {
    const token = ++revision
    try {
      const { plugins } = await rpc('listUserPlugins', {})
      if (token !== revision) return
      const builtinIds = new Set(builtinPanels.map((p) => p.id))
      for (const plugin of builtinPanels) {
        const active =
          plugin.core === true ||
          plugins.some(
            (row) =>
              (row.packageName === plugin.id || row.id === plugin.id) &&
              row.enabled &&
              row.state === 'loaded',
          )
        if (!active) {
          mounted.get(plugin.id)?.()
          mounted.delete(plugin.id)
        } else if (!mounted.has(plugin.id)) {
          try {
            mounted.set(plugin.id, mount(plugin))
          } catch (error) {
            console.warn('内置插件挂载失败', plugin.id, error)
          }
        }
      }
      const desired = new Map()
      for (const row of plugins) {
        const pkg = row.packageName || row.id
        if (!pkg || builtinIds.has(pkg) || !row.enabled || row.state !== 'loaded' || !(row.hasClient || row.clientEntry)) continue
        desired.set(pkg, { row, version: row.rev ?? row.version ?? '' })
      }
      for (const pkg of new Set([...mounted.keys(), ...pending.keys()])) {
        if (builtinIds.has(pkg)) continue
        if (desired.has(pkg) && versions.get(pkg) === desired.get(pkg).version) continue
        pending.get(pkg)?.abort()
        pending.delete(pkg)
        mounted.get(pkg)?.()
        mounted.delete(pkg)
        versions.delete(pkg)
      }
      for (const [pkg, {row, version}] of desired) {
        versions.set(pkg, version)
        void tryLoadThirdParty(row)
      }
    } catch (error) {
      if (token === revision) console.warn('无法读取内置插件列表', error)
    }
  }
  void refresh()
  const wake = () => { if (!document.hidden) void refresh() }
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('online', wake)
  window.addEventListener('dsh-tavern-user-plugins-changed', refresh)
  return () => {
    revision++
    window.removeEventListener('dsh-tavern-user-plugins-changed', refresh)
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('online', wake)
    pending.forEach(controller => controller.abort())
    mounted.forEach((stop) => stop())
  }
}
