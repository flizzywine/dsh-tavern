// A registration can be replaced before its previous owner is disposed.
function createWorkbenchPages() {
  const entries = new Map(),
    listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  function subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  function add(spec) {
    entries.set(spec.id, spec)
    changed()
    return () => {
      if (entries.get(spec.id) === spec) {
        entries.delete(spec.id)
        changed()
      }
    }
  }
  function pages() {
    return Array.from(entries.values())
      .filter(
        (entry) =>
          entry.component &&
          !entry.hidden &&
          typeof entry.title === 'string' &&
          entry.title &&
          entry.id !== 'dsh-tavern:attachment-preview',
      )
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        launcherId: entry.launcherId,
        icon: entry.icon,
        disabled: entry.disabled,
        placement: entry.placement,
        withoutSession: entry.withoutSession,
        render(sessionId, meta, visible = true) {
          const scope = { sessionId }
          const tab = { id: entry.id, type: entry.id, scope, meta }
          return React.createElement(entry.component, { scope, tab, meta, visible })
        },
      }))
  }
  return { add, pages, subscribe }
}

function registerShellSettings(add, sessions, onExitFull) {
  const h = React.createElement
  add({
    id: 'models',
    withoutSession: true,
    title: '模型与 API Key',
    component: () => h(tavernModernUi.mobile.ModelProvidersPage),
  })
  add({
    id: 'global',
    withoutSession: true,
    title: '全局设置',
    component: () => h(TavernSettingsSection, { sessions, renderSlot: () => null }),
  })
  add({
    id: 'appearance', launcherId: 'dsh-tavern:appearance',
    withoutSession: true,
    title: '外观与主题',
    component: tavernModernUi.settings.AppearancePage,
  })
  if (typeof TavernPluginsSettingsSection === 'function') add({
    id: 'plugins',
    withoutSession: true,
    title: '插件管理',
    component: () => h(TavernPluginsSettingsSection, { sessions, renderSlot: () => null }),
  })
  add({
    id: 'preferences',
    withoutSession: true,
    title: '通用偏好',
    component: () => h(tavernModernUi.mobile.HostPreferencesPage, { onExitFull: onExitFull && (() => window.dispatchEvent(new Event('tavern-request-full'))) }),
  })
}

function sessionWorkbenchPages({ sessions, Settings, status, icon }) {
  return {
    settings: {
      id: 'dsh-tavern:conversation-settings',
      title: globalThis.__dshTavernT?.('common.4b2eeef3') ?? '本局设置',
      order: 8, single: true,
      component: ({ scope }) => React.createElement(Settings, { sessionId: scope.sessionId, sessions }),
    },
    status: {
      id: 'dsh-tavern:status',
      title: globalThis.__dshTavernT?.('common.26b6ba8d') ?? '酒馆状态',
      order: 7, single: true, icon, component: status,
    },
  }
}
