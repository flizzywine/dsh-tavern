function createMobileWorkbenches(React, ReactDOM, tavernModernUi, api, ReactDOMClient) {
  const { rpc } = api
  // @include features/story-reader.js
  // @include features/send-motion.js
  // @include modules/directory-modes.js
  // @include modules/workbench-pages.js
  // @include-domain mvu-visibility.js
  const { pages, add, subscribe } = createWorkbenchPages()
  let route, updateTab
  const mobileEnabled = true
  const isPlayMode = (mode) => mode === 'story' || mode === 'script'
  const tavernMainSessionId = () => api.current()
  const useTavernSessionMode = (id) => useLiveTavernView(id).view?.mode || (id ? 'story' : '')
  const groupOfMode = (mode) => (isPlayMode(mode || 'story') ? 'play' : 'card')
  const tavernSessionRetention = {
    discard(id) {
      if (id === api.current()) void api.select('')
    },
  }
  const signalListeners = new Map()
  const tavernSessionSignals = {
    subscribe(id, listener) {
      if (!id || typeof listener !== 'function') return () => {}
      let set = signalListeners.get(id)
      if (!set) {
        set = new Set()
        signalListeners.set(id, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (!set.size) signalListeners.delete(id)
      }
    },
    emit(id, detail) {
      const set = signalListeners.get(id)
      if (set) set.forEach((fn) => { try { fn(detail) } catch {} })
    },
  }
  function openTavernSidebarTab(_ctx, seed, options) {
    if (!route?.(seed.type, seed.meta, options?.sessionId)) throw Error('当前移动端无法打开此页面')
    return Promise.resolve(true)
  }
  const openTab = (type, sessionId) => openTavernSidebarTab(ctx, { type }, { sessionId })
  const openSettingsSection = () => openTab('global')
  const DshUi = {
    writeClipboard: (text) =>
      navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      ),
  }
  const tavernPlayEvents = {
    emit: (id) => {
      const target = id || api.current()
      invalidateView(target)
      tavernSessionSignals.emit(target, { kind: 'play-event' })
    },
  }
  const extListeners = new Set()
  const extNotify = () => extListeners.forEach((fn) => { try { fn() } catch {} })
  const extTurnViews = []
  const extMarkers = []
  const extMediaRenderers = new Map()
  const extStartGroups = []
  const extScriptReaders = []
  const extReceiptSummaries = []
  const extMessageActions = []
  const composerActions = [], composerSlots = [], composerTools = [], headerTools = []
  const addExtItem = (list, item) => {
    list.push(item)
    extNotify()
    return () => {
      const idx = list.indexOf(item)
      if (idx >= 0) { list.splice(idx, 1); extNotify() }
    }
  }
  const tavernUiExtensions = {
    subscribe: (fn) => { extListeners.add(fn); return () => extListeners.delete(fn) },
    startGroups: () => extStartGroups.slice(),
    scriptReaderExtensions: () => extScriptReaders.slice(),
    turnViews: () => extTurnViews.slice(),
    markers: () => extMarkers.slice(),
    mediaRenderers: () => extMediaRenderers,
    messageActions: () => extMessageActions.slice(),
    composerActions: () => composerActions.slice(),
    composerSlots: () => composerSlots.slice(),
    composerTools: () => composerTools.slice(),
    headerTools: () => headerTools.slice(),
    addComposerAction: item => addExtItem(composerActions, item),
    addComposerSlot: item => addExtItem(composerSlots, item),
    addComposerTool: item => addExtItem(composerTools, item),
    addHeaderTool: item => addExtItem(headerTools, item),
    variableReceiptSummaries: (sessionId) =>
      extReceiptSummaries.flatMap((fn) => { try { return fn(sessionId) || [] } catch { return [] } }),
    addTurnView: (item) => addExtItem(extTurnViews, item),
    addMarker: (item) => addExtItem(extMarkers, item),
    addMediaRenderer: (kind, entry) => {
      extMediaRenderers.set(kind, entry)
      extNotify()
      return () => { if (extMediaRenderers.get(kind) === entry) { extMediaRenderers.delete(kind); extNotify() } }
    },
    addStartGroup: (item) => addExtItem(extStartGroups, item),
    addScriptReaderExtension: (item) => addExtItem(extScriptReaders, item),
    addVariableReceiptSummary: (fn) => addExtItem(extReceiptSummaries, fn),
    addMessageAction: (item) => addExtItem(extMessageActions, item),
  }
  const tavernPluginBoundary = () => React.Fragment
  const useTavernUiExtensions = () => tavernUiExtensions
  const packListeners = new Set()
  let packRevision = 0
  let packTransport = null
  const bumpPackRevision = () => {
    packRevision += 1
    packListeners.forEach((fn) => { try { fn() } catch {} })
  }
  const packClient = () => (packTransport?.available?.() ? packTransport.service : undefined)
  const usePackRevision = (select) =>
    React.useSyncExternalStore(
      (fn) => {
        packListeners.add(fn)
        return () => packListeners.delete(fn)
      },
      () => (typeof select === 'function' ? select() : packRevision),
    )

  const stageAvailListeners = new Set()
  let stageAvailable = false
  let stageProbed = false
  const galStageAvailable = {
    subscribe: (fn) => {
      stageAvailListeners.add(fn)
      return () => stageAvailListeners.delete(fn)
    },
    get: () => stageAvailable,
  }
  const galStageHold = () => {
    if (!stageProbed) {
      stageProbed = true
      void rpc('getStageRuntimeStatus', {}).then(
        (res) => {
          const next = res?.enabled !== false && res?.ready !== false
          if (next !== stageAvailable) {
            stageAvailable = next
            stageAvailListeners.forEach((fn) => { try { fn() } catch {} })
          }
        },
        () => {},
      )
    }
    return () => {}
  }
  const dshReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  const StageClientWait = (props) => h(tavernModernUi.mobile.MobileStageClientWait, { sessionId: api.current(), ...props })
  const StagePackView = StageClientWait
  const latestTavernAssistantMessageId = () => null
  const TavernDebugButton = () => null
  const TavernCardAppDock = (props) => {
    const view = useLiveTavernView(props.sessionId).view
    return h(tavernModernUi.chat.MobileCardAppDock, { sessionId: props.sessionId, view })
  }
  const TavernPersistentStatusRuntime = (props) =>
    h(tavernModernUi.chat.MobilePersistentStatusRuntime, {
      sessionId: props.sessionId,
      view: props.view,
      executeSlash: props.executeSlash,
      section: props.section,
    })
  function TavernStopBackgroundAction({ sessionId }) {
    const activity = useLiveTavernView(sessionId).view?.activity
    return activity?.operationId
      ? h(
          tavernModernUi.UI.Button,
          {
            onClick: () =>
              rpc('stopBackground', { operationId: activity.operationId }, sessionId)
                .then(() => invalidateView(sessionId))
                .catch((e) => tavernErrorHub.report('停止后台', e)),
          },
          '停止后台',
        )
      : null
  }
  const appendMention = () => {
    throw Error('请在改卡会话中引用资源')
  }
  function updateWorkbenchTab(_ctx, id, patch) {
    updateTab?.(id, patch.meta)
  }

  // @include features/white-glove-default.js
// @include modules/mobile-plugins.js
  // @include modules/plugin-tasks.js
  // @include modules/tab-glyphs.js
  // @include modules/zip-files.js
  // @include modules/background-wait.js
  // @include modules/mvu-variables.js
  // @include script-navigation.js
  // @include figure-color-contrast.js
  // @include asset-pack-ui.js
  // @include debug.js
  // @include full-template-executor.js
  const h = React.createElement
  const sessions = { subagentAddress: () => null }
  const ctx = {
    sessions,
    effect: (install) => install(),
    workspaces: { archiveSession: (id) => api.archive(id, true) },
  }
  // @include modules/card-files.js
  // @include modules/card-import.js
  // @include features/card-list.js
  // @include modules/card-grid.js
  // @include modules/library-events.js
  // @include modules/missing-card.js
  // @include modules/live-tavern-view.js
  // @include modules/read-live.js
  // @include modules/use-live.js
  // @include text-resource-file.js
  // @include download.js
  // @include clipboard.js
  // @include modules/card-password.js
  // @include modules/task-poll.js
  // @include modules/card-update-dialog.js
  // @include hidden-confirms.js
  // @include ui/error-center.js
  // @include spinner.js
  // @include settings-ui.js
  // @include spine-runtime-entry.js
  // @include modules/start-catalog.js
  // @include modules/view-tabs.js
  // @include modules/about-dialog.js
  // @include card-dsh-export.js
  // @include card-scripts.js
  // @include pack-transport.js
  // @include asset-pack-binding.js
  // @include features/disable-enter-send.js
  // @include image-viewer.js
  // @include modules/session-status.js
  // @include panel-loading.cjs
  const liveTavernView = createLiveTavernViewModule({
    load: (id, options) => rpc('getSession', {}, id, options),
    shouldPoll: (view) => !!view?.activity?.busy,
    loadTimeoutMs: 15000,
  })
  const invalidateView = (id) => liveTavernView.invalidate(id)

  // @include ui/primitives.js
  // @include ui/lazy-details.js
  // @include ui/visible-refresh.js
  // @include inline-field.js
  // @include modules/library-refresh.js
  // @include modules/session-refresh-controller.js
  // @include modules/conversation-settings.js
  // @include features/settings.js
  // @include features/decision-models.js
  // @include features/player-personas.js
  // @include features/guide-library.js
  // @include features/regex-library.js
  // @include features/system-prompts.js
  // @include features/card-personas.js
  // @include features/resources-library.js
  // @include card-memory.js
  // @include features/skills.js
  // @include features/preset-library.js
  // @include features/preset-hub.js
  // @include features/worldbook-library.js
  // @include features/card-plugins.js
  // @include features/card-library.js
  // @include modules/library-registry.js
  const packUi = createAssetPackUI(React, { HelpTip, libraryOnly: true })
  packTransport = createPackTransport()
  packTransport.service.subscribe(bumpPackRevision)
  packTransport.start()
  const { TavernConversationSettingsTab } = createConversationSettingsModule({
    React,
    rpc,
    useLiveTavernView,
    useTavernSessionMode,
    isPlayMode,
    invalidateView,
    notifyTavernDataChanged,
    openTab,
    backgroundModelLabel,
  })

  add({
    id: 'dsh-tavern:conversation-settings',
    title: '本局设置',
    component: ({ scope }) => h(TavernConversationSettingsTab, { sessions, ...scope }),
  })
  add({
    id: 'dsh-tavern:status',
    title: '酒馆状态',
    component: ({ scope }) =>
      h(TavernStatusPanel, {
        ...scope,
        active: true,
        useSession: () => !!useLiveTavernView(scope.sessionId).view?.activity?.busy,
        useChat: () => null,
        openStyleTab: (type, meta) => openTavernSidebarTab(ctx, { type, meta }, scope),
      }),
  })
  registerTavernLibraries({ ctx, appendMention, add })
  add({
    id: 'dsh-tavern:asset-packs',
    withoutSession: true,
    title: '素材包管理',
    component: ({ scope }) => {
      const client = usePackRevision(() => packClient())
      const sessionId = scope?.sessionId || ''
      const binding = React.useMemo(
        () =>
          client && packTransport
            ? createAssetPackBinding({
                service: client,
                rpc: (method, args) => rpc(method, args || {}, sessionId),
                engineRpc: (method, args) => rpc(method, args || {}),
                settings: packTransport.settings,
                download: (result, options) => packTransport.download(result, options),
                pickSave: (options) => packTransport.pickSave(options),
                readExport: (result) => packTransport.bytes(result),
                onUnavailable: (fn) => packTransport.onUnavailable(fn),
              })
            : null,
        [client, sessionId],
      )
      React.useEffect(() => () => binding?.dispose?.(), [binding])
      if (!client || !binding) return h(tavernModernUi.UI.EmptyState, { title: '素材库未就绪或未启用' })
      if (typeof packUi?.App === 'function') {
        return h(packUi.App, { enabled: true, binding, sessionId })
      }
      return h(tavernModernUi.mobile.MobileStageClientWait, { sessionId })
    },
  })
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
    id: 'appearance',
    withoutSession: true,
    title: '外观与主题',
    component: tavernModernUi.settings.AppearancePage,
  })
  add({
    id: 'plugins',
    withoutSession: true,
    title: '插件管理',
    component: () => h(TavernPluginsSettingsSection, { sessions, renderSlot: () => null }),
  })
  add({
    id: 'preferences',
    withoutSession: true,
    title: '通用偏好',
    component: () => h(tavernModernUi.mobile.HostPreferencesPage, { onExitFull: api.exit }),
  })
  tavernHeaderCatalog.attach({
    subscribe,
    guide: () => pages().map((p) => ({ kind: p.id, title: () => p.title })),
  })
  const bridge = {
    rpc,
    isZh: () => true,
    t: (key, args, fallback) => fallback || key,
    askConfirm: askTavernConfirm,
    openSidebarTab: (seed, options) => openTavernSidebarTab(ctx, seed, options),
    notifyDataChanged: notifyTavernDataChanged,
    notifySettingsChanged: () => window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed')),
    reportError: (context, error) => tavernErrorHub.report(context, error),
  }
  tavernModernUi.setGlobalTavernBridge(bridge)
  return {
    StoryReader: TavernStoryReader, sendMotion: tavernSendMotion,
    archiveBatch: (items, archive) => changeTavernArchives(items, archive, api.archive),
    removeChats: (items) => deleteTavernChats(items, ctx.workspaces.archiveSession),
    groups: directoryGroups, directoryModes: () => loadDirectoryModes(rpc),
    preview: formatTavernHistoryPreview,
    pages,
    subscribePages(fn) {
      const off = subscribe(fn),
        stop = subscribeBuiltinPanels()
      return () => {
        off()
        stop()
      }
    },
    bridge,
    extensions: tavernUiExtensions,
    route(open, update) {
      route = open
      updateTab = update
      return () => {
        route = undefined
        updateTab = undefined
      }
    },
  }
}
