import React, { useEffect, useState } from 'react'
import { SessionDirectory } from '../directory/SessionDirectory'
import { command, titleOf, type Game, type MobileAdapter } from './model'
export function MobileDirectory({
  api,
  games,
  current,
  busy,
  choose,
  reload,
  openCard,
  generating,
  filtered,
  openTask,
}: {
  api: MobileAdapter
  games: Game[]
  current?: string
  busy: boolean
  choose: (item: Game) => Promise<void>
  reload: () => Promise<void>
  openCard: (path?: string) => void
  generating: boolean
  filtered: boolean
  openTask: (item?: Game, mode?: string) => void
}) {
  const [mode, switchMode] = useState('play')
  const [archived, archive] = useState(new Set<string>())
  const [recent, sort] = useState(false)
  const [previews, fill] = useState<Record<string, unknown>>({})
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const stop = api.archives?.((ids) => archive(new Set(ids)))
    api
      .rpc('getTavernSettings', {}, undefined, options)
      .then((r) => sort(!!r.settings.recentReplyFirst))
      .catch(() => {})
    const missing = games.filter((item) => item.chatId && !item.preview).map((item) => item.chatId)
    async function load() {
      while (missing.length && !controller.signal.aborted) {
        const result = await api.rpc(
          'loadSessionPreviews',
          { chatIds: missing.splice(0, 40), limit: 40 },
          undefined,
          options,
        )
        if (!controller.signal.aborted) fill((prev) => ({ ...prev, ...result.previews }))
      }
    }
    void load().catch(() => {})
    return () => {
      controller.abort()
      stop?.()
    }
  }, [api, games])
  const preview = (item: Game) => api.preview?.(item.preview ?? previews[item.chatId || ''])

  const [tasks, setTasks] = useState<{ value: string; label: string }[]>([])
  useEffect(() => {
    let active = true
    api
      .directoryModes?.()
      .then((entries) => {
        if (active) setTasks(entries)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [api])
  const tabs = [
    { value: 'play', label: '游玩' },
    ...(filtered ? [] : [{ value: 'card', label: '卡片' }, ...tasks]),
  ]
  const active = tabs.some((tab) => tab.value === mode) ? mode : 'play'
  const sessions = games.filter((item) =>
    active === 'play'
      ? item.mode !== 'card'
      : active === 'card'
        ? item.mode === 'card' && !tasks.some((tab) => tab.value === 'task:' + item.task)
        : 'task:' + item.task === active,
  )
  const ids = new Set(games.filter((g) => g.running).map((g) => g.sessionId))
  if (current && generating) ids.add(current)
  return (
    <SessionDirectory
      key={active}
      adapter={{
        sessions,
        archivedIds: archived,
        currentSessionId: current,
        generatingIds: ids,
        modeTabs: tabs,
        mode: active,
        onSwitchMode: switchMode,
        sortOrder: recent ? 'recent' : 'created',
        busy,
        preview,
        title: titleOf,
        groups: api.groups ?? ((items) => [{ key: 'all', name: '', items }]),
        onSelectSession: (item) => (active === 'play' ? choose(item) : openTask(item, active)),
        newLabel: active === 'play' ? '选择人物卡 · 新开游玩' : '在完整界面新建对话',
        onNewSession: (_, path) => (active === 'play' ? openCard(path) : openTask(undefined, active)),
        onRename: (item, title) => command(api, item.sessionId, 'renameConversation', { title }),
        onToggleFavorite: (item) =>
          command(api, item.sessionId, 'setConversationFavorite', { favorite: !item.favorite }),
        onToggleArchive: api.archive
          ? async (item, value) => archive(new Set(await api.archive!(item.sessionId, value)))
          : undefined,
        onBatchDelete: api.removeChats,
        onBatchArchive: api.archiveBatch,
        reload,
        emptyTitle: filtered ? '这张人物卡还没有存档' : '暂无会话',
      }}
    />
  )
}
