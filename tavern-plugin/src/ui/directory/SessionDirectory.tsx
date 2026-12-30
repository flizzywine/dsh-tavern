import React, { useEffect, useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  useContextMenu,
  Dialog,
  Dropdown,
  EmptyState,
  Icon,
  IconButton,
  Input,
  List,
  NavigationRow,
  SearchInput,
  Segmented,
  Select,
  SelectionBar,
  Spinner,
  Stack,
} from '@dsh-tavern/ui'
import type { Session as Game, SessionDirectoryAdapter } from './adapter'
import css from './directory.css'

const pageSize = 24
type PageProps = { items: Game[]; renderRow: (item: Game) => React.ReactNode }

const DirectoryPage = React.memo(function DirectoryPage({ items, renderRow, start }: PageProps & { start: number }) {
  return <>{items.slice(start, start + pageSize).map(renderRow)}</>
})

// Keep pagination local. Only the last group can append automatically, so
// passing an earlier group never pushes the next heading away from the reader.
function GroupRows({ items, renderRow, moreLabel, auto, pages, groupKey, needle }: PageProps & {
  moreLabel: string
  auto: boolean
  pages: Map<string, number>
  groupKey: string
  needle: string
}) {
  // Preserve the unfiltered page depth even when a group drops out of search.
  const [page, setPage] = useState(() => ({ needle, limit: needle ? pageSize : pages.get(groupKey) ?? pageSize }))
  const { limit } = page
  if (needle !== page.needle) setPage({ needle, limit: needle ? pageSize : pages.get(groupKey) ?? pageSize })
  function grow(next: number) {
    if (!needle) pages.set(groupKey, next)
    setPage({ needle, limit: next })
  }
  const more = React.useRef<HTMLButtonElement>(null)
  const hasMore = items.length > limit
  useEffect(() => {
    const button = more.current
    if (!auto || !button || !hasMore || typeof IntersectionObserver !== 'function') return
    let disposed = false
    const observer = new IntersectionObserver(entries => {
      if (!disposed && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        grow(limit + pageSize)
      }
    }, { root: button.closest('.dt-directory-scroll'), rootMargin: '0px 0px 240px' })
    observer.observe(button)
    return () => { disposed = true; observer.disconnect() }
  }, [auto, hasMore, limit, needle, pages, groupKey])
  return (
    <>
      <List>
        {Array.from({ length: Math.ceil(Math.min(limit, items.length) / pageSize) }, (_, page) => (
          <DirectoryPage key={page} start={page * pageSize} items={items} renderRow={renderRow} />
        ))}
      </List>
      {hasMore && (
        <Button ref={more} block variant="ghost" onClick={() => grow(limit + pageSize)}>
          {moreLabel}
        </Button>
      )}
    </>
  )
}

function GroupToggle({
  name,
  count,
  label,
  open,
  flip,
  disabled,
  items,
  active,
  leading,
  actions,
}: {
  name: string
  count: number
  label: string
  open: boolean
  flip: () => void
  disabled: boolean
  items: Parameters<typeof useContextMenu>[0]['items']
  active: boolean
  leading?: React.ReactNode
  actions?: React.ReactNode
}) {
  const { targetProps, menu } = useContextMenu({ label, disabled, items })
  return (
    <>
      <NavigationRow
        {...targetProps}
        rowClassName="dt-directory-group"
        activeGroup={active}
        aria-label={name + ' · ' + count}
        aria-expanded={open}
        onClick={flip}
        title={name}
        label={
          <span className="dt-directory-label">
            <span>{name}</span>
          </span>
        }
        leading={leading}
        actions={actions}
      />
      {menu}
    </>
  )
}

type RowProps = {
  item: Game
  label: string
  description?: string
  hasPreview: boolean
  saved: boolean
  checked: boolean
  managing: boolean
  active: boolean
  expanded: boolean
  waiting: boolean
  generating: boolean
  unread?: number
  disabled: boolean
  canArchive: boolean
  canRescue: boolean
  canDelete: boolean
  t: (text: string) => string
  manageLabel: string
  togglePreview: (id: string, row: HTMLElement | null) => void
  dispatch: (command: string, item: Game, label: string) => void
}

const DirectoryRow = React.memo(function DirectoryRow({
  item, label, description, hasPreview, saved, checked, managing, active, expanded,
  waiting, generating, unread, disabled, canArchive, canRescue, canDelete, t, manageLabel, togglePreview, dispatch,
}: RowProps) {
  const id = item.sessionId
  const row = React.useRef<HTMLDivElement>(null)
  const send = (command: string) => dispatch(command, item, label)
  const actions = [
    { id: 'rename', label: t('重命名') },
    { id: 'favorite', label: t(item.favorite ? '取消收藏' : '收藏') },
    ...(canArchive ? [{ id: 'archive', label: t(saved ? '取消归档' : '归档') }] : []),
    ...(canRescue ? [{ id: 'rescue', label: t('救援存档') }] : []),
    ...(canDelete ? [{ id: 'delete', label: t('彻底删除'), danger: true }] : []),
  ]
  return (
    <div ref={row} role="listitem">
      <NavigationRow
        rowClassName="dt-directory-row"
        data-session-id={id}
        aria-busy={waiting || undefined}
        selectionControl={
          managing && (
            <Checkbox
              aria-label={t('选择') + ' ' + label}
              checked={checked}
              disabled={disabled}
              onCheckedChange={() => send('pick')}
            />
          )
        }
        label={label}
        title={label}
        aria-label={label}
        aria-current={!managing && active ? 'true' : undefined}
        leading={
          waiting ? <Spinner /> : generating ? (
            <span role="status" aria-label={t('正在生成')}>
              <Spinner />
            </span>
          ) : unread ? <Badge size="sm">{t('新回复')} {unread}</Badge> : undefined
        }
        description={description}
        descriptionExpanded={expanded && !managing}
        selected={managing ? checked : active}
        disabled={disabled || (!managing && saved && !hasPreview)}
        onClick={() => {
          if (managing) send('pick')
          else if (saved) togglePreview(id, row.current)
          else send('open')
        }}
        actions={
          !managing && (
            <>
              {hasPreview && (
                <IconButton
                  size="sm"
                  name={expanded ? 'up' : 'down'}
                  label={t(expanded ? '收起预览' : '展开预览')}
                  aria-expanded={expanded}
                  onClick={() => togglePreview(id, row.current)}
                />
              )}
              <Dropdown
                size="sm"
                iconOnly
                icon={<Icon name="more" />}
                variant="ghost"
                label={manageLabel + ' ' + label}
                disabled={disabled}
                items={actions}
                onSelect={(key) => send(key)}
              />
            </>
          )
        }
      />
    </div>
  )
})

const identity = (text: string) => text

export function SessionDirectory({ adapter: a }: { adapter: SessionDirectoryAdapter }) {
  const t = a.translate ?? identity
  const { sessions: games, currentSessionId: current, archivedIds: archived, preview, busy } = a
  const unread = React.useMemo(() => {
    const unread = new Map<string, number>()
    for (const game of games) {
      const status = a.status?.(game) ?? game
      if (status.completionUnread && !status.running && !status.completionFailed && !archived.has(game.sessionId)) {
        unread.set(game.sessionId, Math.max(1, (Number(status.completedTurn) || 0) - (Number(status.readTurn) || 0)))
      }
    }
    return unread
  }, [a, games, archived])
  const [unreadOnly, setUnreadOnly] = useState(false)
  const onlyNew = unreadOnly && unread.size > 0
  React.useEffect(() => {
    if (!unread.size) setUnreadOnly(false)
  }, [unread.size])
  const [query, search] = useState('')
  const list = React.useRef<HTMLDivElement>(null)
  const composing = React.useRef(false)
  const beforeSearch = React.useRef<number | null>(null)
  function updateSearch(text: string) {
    if (!query.trim()) beforeSearch.current = text.trim() ? list.current?.scrollTop ?? 0 : null
    // The uncontrolled field paints immediately. Filtering can be interrupted
    // by the next keystroke without delaying the native caret or composition.
    React.startTransition(() => search(text))
  }
  const [searching, setSearching] = useState(false)
  const searchButton = React.useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState('all')
  const filters = [
    { id: 'all', label: t('全部会话') },
    { id: 'favorite', label: t('收藏') },
    { id: 'archived', label: t('已归档') },
  ]
  function closeSearch() {
    if (!query.trim()) beforeSearch.current = null
    composing.current = false
    search('')
    setSearching(false)
    requestAnimationFrame(() => searchButton.current?.focus({ preventScroll: true }))
  }
  const [expanded, toggle] = useState<Record<string, boolean>>({})
  const [resultGroups, toggleResult] = useState<Record<string, boolean>>({})
  const [details, show] = useState('')
  const previewAnchor = React.useRef<{ row: HTMLElement; top: number } | null>(null)
  const togglePreview = React.useCallback((id: string, row: HTMLElement | null) => {
    if (row) previewAnchor.current = { row, top: row.getBoundingClientRect().top }
    show(previous => previous === id ? '' : id)
  }, [])
  React.useLayoutEffect(() => {
    const anchor = previewAnchor.current
    previewAnchor.current = null
    const viewport = list.current
    if (!anchor || !viewport?.contains(anchor.row)) return
    // Keep the tapped title still when a previous preview above it folds.
    const rect = anchor.row.getBoundingClientRect()
    const top = viewport.getBoundingClientRect().top + viewport.clientTop
    const target = Math.max(top, Math.min(anchor.top, top + viewport.clientHeight - rect.height))
    if (Math.abs(rect.top - target) >= 1) viewport.scrollTop += rect.top - target
  }, [details])
  const [selected, select] = useState<Game>()
  const [title, rename] = useState('')
  const [selection, setBatch] = useState<Game[]>([])
  const selectedIds = new Set(selection.map((row) => row.sessionId))
  const batch = selection.length ? games.filter((row) => selectedIds.has(row.sessionId)) : []
  const [managing, manage] = useState(false)
  const [pending, lock] = useState(false)
  const [error, fail] = useState('')
  const [deleting, remove] = useState(false)
  const needle = query.trim().toLowerCase()
  const pages = React.useMemo(() => new Map<string, number>(), [filter, onlyNew, a.mode])
  const previousNeedle = React.useRef(needle)
  React.useLayoutEffect(() => {
    // React Activity reconnects effects on reveal. Only a new search should
    // move the list, never returning to a still-open result.
    if (previousNeedle.current === needle) return
    previousNeedle.current = needle
    if (!list.current || beforeSearch.current === null) return
    list.current.scrollTop = needle ? 0 : beforeSearch.current
    if (!needle) beforeSearch.current = null
  }, [needle])
  const searchText = React.useMemo(() => {
    const index = new Map<Game, string>()
    return (item: Game) => {
      let text = index.get(item)
      if (text === undefined) {
        text = [a.title(item), item.cardName, preview(item)?.searchText].join(' ').toLowerCase()
        index.set(item, text)
      }
      return text
    }
  }, [a, preview])
  const rows = React.useMemo(() => {
    if (!onlyNew && filter === 'all' && !needle) return games
    return games.filter(item => {
      if (onlyNew && !unread.has(item.sessionId)) return false
      if (!onlyNew && filter === 'archived' && !archived.has(item.sessionId)) return false
      if (!onlyNew && filter === 'favorite' && (!item.favorite || archived.has(item.sessionId))) return false
      return !needle || searchText(item).includes(needle)
    })
  }, [games, onlyNew, unread, filter, archived, needle, searchText])
  const groups = React.useMemo(
    () => a.groups(rows, archived, a.sortOrder === 'recent', a.mode === 'play'),
    [a, rows, archived],
  )
  useEffect(() => {
    toggleResult(prev => Object.keys(prev).length ? {} : prev)
  }, [query, filter, onlyNew, a.mode])
  function clear() {
    manage(false)
    setBatch([])
    remove(false)
    select(undefined)
  }
  async function run(action: () => Promise<unknown>) {
    lock(true)
    fail('')
    try {
      await action()
      clear()
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      lock(false)
      await a.reload?.()
    }
  }
  async function changeArchives(value: boolean) {
    const { failures } = await a.onBatchArchive!(
      batch.filter((item) => archived.has(item.sessionId) !== value),
      value,
    )
    if (failures.length) {
      setBatch(batch.filter((item) => failures.some((row) => row.chatId === item.chatId)))
      throw Error(failures.map((row) => row.message).join('、'))
    }
  }
  async function deleteSelected(items: Game[]) {
    const { failures } = await a.onBatchDelete!(items)
    if (failures.length) {
      clear()
      throw Error(failures.map((row) => row.error).join('、'))
    }
  }
  const disabled = pending || busy
  const modeProps = {
    options: a.modeTabs,
    value: a.mode,
    disabled: disabled || managing,
    onValueChange: a.onSwitchMode,
    'aria-label': t('会话模式'),
  }
  const all = rows.length > 0 && rows.every((item) => selectedIds.has(item.sessionId))
  // Keep row props stable across host renders. Events always use the latest
  // committed adapter and selection, including after a hidden drawer reopens.
  function command(key: string, item: Game, label: string) {
    const id = item.sessionId
    switch (key) {
      case 'pick':
        setBatch(selectedIds.has(id) ? batch.filter(row => row.sessionId !== id) : [...batch, item])
        break
      case 'open':
        void Promise.resolve(a.onSelectSession(item)).catch(err => fail(String(err)))
        break
      case 'rename':
        fail('')
        rename(item.title || label)
        select(item)
        break
      case 'favorite':
        void run(() => a.onToggleFavorite(item))
        break
      case 'archive':
        void run(() => a.onToggleArchive!(item, !archived.has(id)))
        break
      case 'rescue':
        a.onRescue?.(item)
        break
      case 'delete':
        if (a.onDelete) void run(() => a.onDelete!(item, label))
        else {
          select(item)
          remove(true)
        }
        break
    }
  }
  const latestCommand = React.useRef(command)
  React.useLayoutEffect(() => { latestCommand.current = command })
  const dispatch = React.useCallback((key: string, item: Game, label: string) => {
    latestCommand.current(key, item, label)
  }, [])
  function group(group: ReturnType<typeof a.groups>[number]) {
    const { key, name, items, path } = group
    const forced = onlyNew || !!needle || filter !== 'all'
    const open =
      !name ||
      (forced
        ? (resultGroups[key] ?? true)
        : (a.expandedGroups?.[key] ?? expanded[key] ?? (!a.expandedGroups && key !== 'archived')))
    const flip = () => {
      if (forced) {
        toggleResult((prev) => ({ ...prev, [key]: !open }))
        return
      }
      if (a.onExpand) a.onExpand(key, !open)
      else toggle((prev) => ({ ...prev, [key]: !open }))
    }
    const menu = [{ id: 'fold', label: t(open ? '折叠' : '展开'), onSelect: flip }]
    if (path)
      menu.unshift({
        id: 'new',
        label: t('新建游戏'),
        onSelect: () => a.onNewSession(null, path),
      })
    if (a.onOpenHistoryManager)
      menu.push({
        id: 'manage',
        label: t('管理存档…'),
        onSelect: () => a.onOpenHistoryManager?.(key),
      })
    return (
      <section key={key}>
        {name && (
          <GroupToggle
            name={name}
            count={items.length}
            label={name + ' ' + t('操作')}
            disabled={disabled || managing}
            items={menu}
            open={open}
            flip={flip}
            active={items.some((item) => item.sessionId === current)}
            leading={
              !open && items.some((item) => a.generatingIds.has(item.sessionId)) ? (
                <Spinner />
              ) : !open && items.some(item => unread.has(item.sessionId)) ? (
                <Badge size="sm">{items.filter(item => unread.has(item.sessionId)).length} {t('未读')}</Badge>
              ) : key === 'favorites'  || key === 'archived' ? (
                <Icon name={key === 'favorites' ? 'star' : 'archive'} />
              ) : undefined
            }
            actions={
              path &&
              !managing && (
                <IconButton
                  size="sm"
                  name="newChat"
                  label={t('新建游戏') + ' ' + name}
                  disabled={disabled}
                  onClick={(e) => a.onNewSession(e.currentTarget, path)}
                />
              )
            }
          />
        )}
        {open && (
          <GroupRows
            key={JSON.stringify([filter, onlyNew])}
            needle={needle}
            pages={pages}
            groupKey={key}
            items={items}
            moreLabel={t('加载更多')}
            auto={group === groups[groups.length - 1]}
            renderRow={(item) => {
              const id = item.sessionId,
                info = preview(item),
                label = a.title(item, name),
                saved = archived.has(id),
                checked = selectedIds.has(id)
              return (
                <DirectoryRow
                  key={id} item={item} label={label}
                  description={info?.detailText || info?.compactText || info?.floorBadge}
                  hasPreview={!!info?.compactText} saved={saved} checked={checked} managing={managing}
                  waiting={id === a.waitingSessionId}
                  active={id === current} expanded={details === id} generating={a.generatingIds.has(id)}
                  unread={unread.get(id)} disabled={disabled} canArchive={!!a.onToggleArchive}
                  canRescue={!!a.onRescue && !saved && a.mode === 'play'}
                  canDelete={!!(a.onDelete || (a.onBatchDelete && item.chatId))}
                  t={t} manageLabel={t('管理')} togglePreview={togglePreview} dispatch={dispatch}
                />
              )
            }}
          />
        )}
      </section>
    )
  }
  return (
    <div className="dt-directory">
      <style>{css}</style>
      {a.modeTabs.length > 1 &&
        (a.modeTabs.length > 3 ? <Select {...modeProps} /> : <Segmented {...modeProps} fullWidth />)}
      {!managing && (
        <Button
          className="dt-directory-create"
          block
          disabled={disabled}
          onClick={(e) => a.onNewSession(e.currentTarget)}
        >
          <Icon name="newChat" strokeWidth={1.3} />
          <span>{a.newLabel.replace(/^[＋+]\s*/, '')}</span>
        </Button>
      )}
      <div className="dt-directory-line" data-searching={searching || undefined}>
        {searching ? (
          <>
            <SearchInput
              autoFocus
              label={t('搜索会话')}
              placeholder={t('搜索会话')}
              onCompositionStart={() => { composing.current = true }}
              onCompositionEnd={(e) => {
                composing.current = false
                updateSearch(e.currentTarget.value)
              }}
              onChange={(e) => {
                if (!composing.current) updateSearch(e.target.value)
              }}
              onClear={() => updateSearch('')}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                  e.stopPropagation()
                  closeSearch()
                }
              }}
            />
            <IconButton size="sm" name="close" label={t('关闭搜索')} onClick={closeSearch} />
          </>
        ) : (
          <>
            {a.onOpenHistoryManager && (
              <span className="dt-directory-heading">
                {a.historyLabel || t(a.mode === 'play' ? '游玩历史' : '对话历史')}
              </span>
            )}
            <IconButton
              ref={searchButton}
              size="sm"
              name="search"
              label={t('搜索会话')}
              onClick={() => setSearching(true)}
            />
            {!a.onOpenHistoryManager && (
              <Dropdown
                size="sm"
                iconOnly
                icon={<Icon name="sliders" />}
                variant={filter === 'all' ? 'ghost' : 'soft'}
                label={
                  filter === 'all'
                    ? t('筛选会话')
                    : t('筛选会话') + ' · ' + filters.find((f) => f.id === filter)?.label
                }
                items={filters}
                selectedId={filter}
                onSelect={id => { setUnreadOnly(false); setFilter(id) }}
              />
            )}
            {!a.onOpenHistoryManager && <span className="dt-directory-spacer" />}
            {a.onOpenHistoryManager && (
              <IconButton
                size="sm"
                name="sliders"
                label={t('管理')}
                disabled={disabled || !games.length}
                onClick={() => a.onOpenHistoryManager?.()}
              />
            )}
            {!managing && a.onBatchDelete && games.length > 1 && (
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => manage(true)}>
                {t('批量管理')}
              </Button>
            )}
          </>
        )}
      </div>
      {!managing && unread.size > 0 && (
        <Button size="sm" variant={onlyNew ? 'soft' : 'ghost'} aria-pressed={onlyNew}
          onClick={() => { setFilter('all'); setUnreadOnly(!onlyNew) }}>
          {t('未读回复')} · {Array.from(unread.values()).reduce((sum, n) => sum + n, 0)}
        </Button>
      )}
      {managing && (
        <>
          <SelectionBar
            count={batch.length}
            allSelected={all}
            onToggleAll={disabled ? undefined : () => setBatch(all ? [] : rows)}
            onClear={disabled ? undefined : clear}
          />
          <div className="dt-directory-actions">
            {a.onBatchArchive && batch.some((row) => !archived.has(row.sessionId)) && (
              <Button size="sm" disabled={disabled} onClick={() => run(() => changeArchives(true))}>
                批量归档
              </Button>
            )}
            {a.onBatchArchive && batch.some((row) => archived.has(row.sessionId)) && (
              <Button size="sm" disabled={disabled} onClick={() => run(() => changeArchives(false))}>
                批量恢复
              </Button>
            )}
            <Button size="sm" danger disabled={!batch.length || disabled} onClick={() => remove(true)}>
              删除所选（{batch.length}）
            </Button>
          </div>
        </>
      )}
      {error && !selected && <Alert tone="error">{error}</Alert>}
      <div className="dt-directory-scroll" ref={list}>
        {groups.map(group)}
        {!busy && !rows.length && (
          <EmptyState
            title={needle || filter !== 'all' ? t('没有匹配的会话') : a.emptyTitle || t('暂无会话')}
          />
        )}
      </div>
      {(selected || deleting) && (
        <Dialog
          className="dt-dialog"
          open
          title={deleting ? (selected ? '永久删除会话？' : '永久删除所选会话？') : t('重命名')}
          closeLabel={t('关闭')}
          onClose={() => {
            if (!pending) {
              remove(false)
              select(undefined)
            }
          }}
        >
          <Stack>
            {error && <Alert tone="error">{error}</Alert>}
            {deleting ? (
              <>
                <p>将删除以下会话及全部聊天记录，无法撤销。</p>
                <ul>
                  {(selected ? [selected] : batch).map((item) => (
                    <li key={item.sessionId}>{a.title(item)}</li>
                  ))}
                </ul>
                <Button
                  disabled={pending}
                  onClick={() => {
                    remove(false)
                    select(undefined)
                  }}
                >
                  取消
                </Button>
                <Button
                  danger
                  disabled={disabled}
                  onClick={() => run(() => deleteSelected(selected ? [selected] : batch))}
                >
                  永久删除
                </Button>
              </>
            ) : (
              selected && (
                <>
                  <Input
                    aria-label={t('会话名称')}
                    maxLength={80}
                    value={title}
                    disabled={disabled}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <Button
                    disabled={disabled || !title.trim()}
                    onClick={() => run(() => a.onRename(selected, title.trim()))}
                  >
                    {t('保存名称')}
                  </Button>
                </>
              )
            )}
          </Stack>
        </Dialog>
      )}
    </div>
  )
}
