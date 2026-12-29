// Included inside TavernSidebar. Host stores and navigation stay on this side
// of the adapter. The React directory receives no host objects or DOM handles.
function desktopDirectoryAdapter() {
  const sessions = activeHistory.concat(archivedHistory)
  return {
    sessions,
    currentSessionId: current,
    waitingSessionId,
    archivedIds: archivedSessions,
    status: (item) => liveStatus.get(item.sessionId),
    generatingIds: new Set(
      listedHistory.filter((item) => sessionGenerating(item.sessionId)).map((item) => item.sessionId),
    ),
    mode: uiMode,
    modeTabs: [
      { value: 'play', label: globalThis.__dshTavernT?.('sidebar.9a83dd80') ?? '游玩' },
      { value: 'card', label: globalThis.__dshTavernT?.('common.46b64b21') ?? '卡片' },
      ...pluginModeTabs.map((entry) => ({ value: 'task:' + entry.task, label: entry.modeTab.label })),
    ],
    onSwitchMode: (mode) => (mode === 'play' ? switchToPlay() : switchMode(mode)),
    sortOrder: historyOrder,
    busy,
    groups: (items, archived, recent, play) => {
      // The sidebar already orders the full history for the manager.
      if (items !== sessions) return directoryGroups(items, archived, recent, play, summaries)
      const regular = play ? groupedRegularActiveHistory : [{ key: 'regular', name: '', items: orderedRegularActiveHistory }]
      return [favoriteHistoryGroup, ...regular, archiveHistoryGroup].filter(group => group.items.length)
    },
    title: (item, group) => {
      const text = historyTitle(item, summaries[item.sessionId])
      return group ? compactTavernHistoryTitle(text, group) : text
    },
    preview: (item) => historyPreview(item, summaries[item.sessionId]),
    expandedGroups: historyGroupState,
    onExpand: (key, value) => setHistoryGroupState((prev) => ({ ...prev, [key]: value })),
    historyLabel: activePluginMode?.modeTab.historyLabel,
    newLabel:
      uiMode === 'play'
        ? openingPicker
          ? globalThis.__dshTavernT
            ? globalThis.__dshTavernT('sidebar.d1a701e2', { p0: openingPicker.card.name })
            : '继续开局 · ' + openingPicker.card.name
          : (globalThis.__dshTavernT?.('sidebar.8d4384c1') ?? '＋ 选择人物卡 · 新开游玩')
        : activePluginMode
          ? activePluginMode.modeTab.newLabel
          : (globalThis.__dshTavernT?.('sidebar.0a604ad3') ?? '＋ 新建卡片工作台对话'),
    onNewSession: (anchor, path) =>
      path
        ? newPlayFromGroup({ path })
        : activePluginMode
          ? launchPluginMode(activePluginMode)
          : openPicker(anchor),
    onSelectSession: openSidebarConversation,
    onRename: saveConversationTitle,
    onToggleFavorite: (item) => saveConversationFavorite(item, !item.favorite),
    onToggleArchive: changeConversationArchive,
    onDelete: deleteConversation,
    onRescue: rescueConversation,
    onOpenHistoryManager: (key) => {
      openHistoryManager()
      if (key === 'archived' || key === 'favorites')
        setManagerStatusFilter(key === 'archived' ? 'archived' : 'favorite')
      else if (key) setManagerCardFilter(key)
    },
    translate: typeof tavernTranslateText === 'function' ? tavernTranslateText : undefined,
  }
}
