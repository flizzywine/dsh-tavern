export type ReplyStatus = {
  completionUnread?: boolean
  completionFailed?: boolean
  manualUnread?: boolean
  completedTurn?: number
  readTurn?: number
  running?: boolean
}
export type Session = ReplyStatus & {
  sessionId: string
  chatId?: string
  id?: string
  title?: string
  cardName?: string
  cardPath?: string
  requestMode?: string
  mode?: string
  task?: string
  favorite?: boolean
  preview?: unknown
  running?: boolean
}
export type Section = { key: string; name: string; path?: string; items: Session[] }
export type Preview = { compactText: string; detailText?: string; floorBadge: string; searchText: string }
export type SessionDirectoryAdapter = {
  sessions: Session[]
  currentSessionId?: string
  waitingSessionId?: string
  archivedIds: Set<string>
  status?: (item: Session) => ReplyStatus | undefined
  generatingIds: Set<string>
  modeTabs: { value: string; label: string }[]
  mode: string
  sortOrder: 'recent' | 'created'
  busy: boolean
  groups: (items: Session[], archived: Set<string>, recent: boolean, play: boolean) => Section[]
  title: (item: Session, groupName?: string) => string
  preview: (item: Session) => Preview | undefined
  expandedGroups?: Record<string, boolean>
  onExpand?: (key: string, value: boolean) => void
  onSwitchMode: (mode: string) => void
  historyLabel?: string
  newLabel: string
  onNewSession: (anchor: HTMLElement | null, path?: string) => void
  onSelectSession: (item: Session) => void | Promise<void>
  onRename: (item: Session, title: string) => Promise<unknown>
  onToggleFavorite: (item: Session) => Promise<unknown>
  onToggleArchive?: (item: Session, archive: boolean) => Promise<unknown>
  onBatchArchive?: (
    items: Session[],
    archive: boolean,
  ) => Promise<{ failures: { chatId: string; message: string }[] }>
  onBatchDelete?: (items: Session[]) => Promise<{ failures: { error: string }[] }>
  onDelete?: (item: Session, title: string) => Promise<unknown>
  onRescue?: (item: Session) => void
  onOpenHistoryManager?: (key?: string) => void
  reload?: () => Promise<void>
  emptyTitle?: string
  translate?: (text: string) => string
}
