import React, { useEffect, useState } from 'react'
import {
  Alert,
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
  ListItem,
  SearchInput,
  Segmented,
  Select,
  SelectionBar,
  Spinner,
  Stack,
  Toolbar,
} from '@dsh-tavern/ui'
import type { Session as Game, SessionDirectoryAdapter } from './adapter'
import css from './directory.css'

function GroupToggle({
  name,
  count,
  label,
  open,
  flip,
  disabled,
  items,
  children,
}: {
  name: string
  count: number
  label: string
  open: boolean
  flip: () => void
  disabled: boolean
  items: Parameters<typeof useContextMenu>[0]['items']
  children: React.ReactNode
}) {
  const { targetProps, menu } = useContextMenu({ label, disabled, items })
  return (
    <>
      <Button
        {...targetProps}
        variant="ghost"
        aria-label={name + ' · ' + count}
        aria-expanded={open}
        onClick={flip}
        title={name}
      >
        {children}
      </Button>
      {menu}
    </>
  )
}

export function SessionDirectory({ adapter: a }: { adapter: SessionDirectoryAdapter }) {
  const t = a.translate ?? ((s: string) => s)
  const { sessions: games, currentSessionId: current, archivedIds: archived, preview, busy } = a
  const [query, search] = useState('')
  const [expanded, toggle] = useState<Record<string, boolean>>({})
  const [details, show] = useState('')
  const [limit, grow] = useState(24)
  const [selected, select] = useState<Game>()
  const [title, rename] = useState('')
  const [selection, setBatch] = useState<Game[]>([])
  const selectedIds = new Set(selection.map((row) => row.sessionId))
  const batch = games.filter((row) => selectedIds.has(row.sessionId))
  const [managing, manage] = useState(false)
  const [pending, lock] = useState(false)
  const [error, fail] = useState('')
  const [deleting, remove] = useState(false)
  const needle = query.trim().toLowerCase()
  const rows = needle
    ? games.filter((item) =>
        [a.title(item), item.cardName, preview(item)?.searchText].join(' ').toLowerCase().includes(needle),
      )
    : games
  const groups = a.groups(rows, archived, a.sortOrder === 'recent', a.mode === 'play')
  useEffect(() => {
    grow(24)
  }, [query, a.mode])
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
  function group(group: ReturnType<typeof a.groups>[number]) {
    const { key, name, items, path } = group
    const open =
      !!needle ||
      !name ||
      (a.expandedGroups?.[key] ?? expanded[key] ?? (!a.expandedGroups && key !== 'archived'))
    const flip = () => (a.onExpand ? a.onExpand(key, !open) : toggle((prev) => ({ ...prev, [key]: !open })))
    const menu = [{ id: 'fold', label: t(open ? '折叠' : '展开'), onSelect: flip }]
    if (path) menu.unshift({ id: 'new', label: t('新建游戏'), onSelect: () => a.onNewSession(null, path) })
    if (a.onOpenHistoryManager)
      menu.push({ id: 'manage', label: t('管理存档…'), onSelect: () => a.onOpenHistoryManager?.(key) })
    return (
      <section key={key}>
        {name && (
          <div className="dt-directory-group">
            <GroupToggle
              name={name}
              count={items.length}
              label={name + ' ' + t('操作')}
              disabled={disabled || managing}
              items={menu}
              open={open}
              flip={flip}
            >
              <span className="dt-directory-label">
                {open ? '▾' : '▸'} <span>{name}</span> · {items.length}
              </span>
              {!open && items.some((item) => a.generatingIds.has(item.sessionId)) && <Spinner />}
            </GroupToggle>
            {path && !managing && (
              <IconButton
                name="plus"
                label={t('新建游戏') + ' ' + name}
                disabled={disabled}
                onClick={(e) => a.onNewSession(e.currentTarget, path)}
              />
            )}
          </div>
        )}
        {open && (
          <List>
            {items.slice(0, limit).map((item) => {
              const id = item.sessionId,
                info = preview(item),
                label = a.title(item, name),
                saved = archived.has(id),
                checked = selectedIds.has(id)
              const pick = () =>
                setBatch(checked ? batch.filter((row) => row.sessionId !== id) : [...batch, item])
              const actions = [
                {
                  id: 'rename',
                  label: t('重命名'),
                  run: () => {
                    fail('')
                    rename(item.title || label)
                    select(item)
                  },
                },
                {
                  id: 'favorite',
                  label: t(item.favorite ? '取消收藏' : '收藏'),
                  run: () => run(() => a.onToggleFavorite(item)),
                },
                ...(a.onToggleArchive
                  ? [
                      {
                        id: 'archive',
                        label: t(saved ? '取消归档' : '归档'),
                        run: () => run(() => a.onToggleArchive!(item, !saved)),
                      },
                    ]
                  : []),
                ...(a.onRescue && !saved && a.mode === 'play'
                  ? [{ id: 'rescue', label: t('救援存档'), run: () => a.onRescue!(item) }]
                  : []),
                ...(a.onDelete || (a.onBatchDelete && item.chatId)
                  ? [
                      {
                        id: 'delete',
                        label: t('彻底删除'),
                        danger: true,
                        run: () => {
                          if (a.onDelete) void run(() => a.onDelete!(item, label))
                          else {
                            select(item)
                            remove(true)
                          }
                        },
                      },
                    ]
                  : []),
              ]
              return (
                <div key={id} role="listitem">
                  <div className="dt-directory-row" data-session-id={id}>
                    {managing && (
                      <Checkbox
                        aria-label={t('选择') + ' ' + label}
                        checked={checked}
                        disabled={disabled}
                        onCheckedChange={pick}
                      />
                    )}
                    <ListItem
                      compact
                      title={label}
                      aria-label={label}
                      leading={
                        a.generatingIds.has(id) ? (
                          <span role="status" aria-label={t('正在生成')}>
                            <Spinner />
                          </span>
                        ) : undefined
                      }
                      description={
                        info && (info.floorBadge || info.compactText) ? (
                          <span className="dt-directory-summary">
                            {[info.floorBadge, info.compactText].filter(Boolean).join(' · ')}
                          </span>
                        ) : undefined
                      }
                      selected={managing ? checked : id === current}
                      disabled={disabled || (!managing && saved && !info?.compactText)}
                      onClick={() => {
                        if (managing) pick()
                        else if (saved) show(details === id ? '' : id)
                        else void Promise.resolve(a.onSelectSession(item)).catch((err) => fail(String(err)))
                      }}
                    />
                    {!managing && info?.compactText && (
                      <IconButton
                        name={details === id ? 'up' : 'down'}
                        label={t(details === id ? '收起预览' : '展开预览')}
                        aria-expanded={details === id}
                        onClick={() => show(details === id ? '' : id)}
                      />
                    )}
                    {!managing && (
                      <Dropdown
                        iconOnly
                        icon={<Icon name="more" />}
                        variant="ghost"
                        label={t('管理') + ' ' + label}
                        disabled={disabled}
                        items={actions}
                        onSelect={(key) => actions.find((row) => row.id === key)?.run()}
                      />
                    )}
                  </div>
                  {details === id && (
                    <div className="dt-directory-detail">{info?.detailText || info?.compactText}</div>
                  )}
                </div>
              )
            })}
          </List>
        )}
        {open && items.length > limit && (
          <Button block variant="ghost" onClick={() => grow((n) => n + 24)}>
            {t('加载更多')}
          </Button>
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
          {a.newLabel}
        </Button>
      )}
      <Toolbar className="dt-directory-line" wrap={false}>
        <SearchInput
          label={t('搜索会话')}
          placeholder={t('搜索会话')}
          value={query}
          onChange={(e) => search(e.target.value)}
          onClear={() => search('')}
        />
        {a.onOpenHistoryManager && (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || !games.length}
            onClick={() => a.onOpenHistoryManager!()}
          >
            {t('管理')}
          </Button>
        )}
        {!managing && a.onBatchDelete && games.length > 1 && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => manage(true)}>
            {t('批量管理')}
          </Button>
        )}
      </Toolbar>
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
      <div
        className="dt-directory-scroll"
        onScroll={(e) => {
          const el = e.currentTarget
          if (
            el.clientHeight > 0 &&
            el.scrollHeight - el.scrollTop - el.clientHeight < 150 &&
            groups.some((g) => g.items.length > limit)
          )
            grow((n) => n + 24)
        }}
      >
        {groups.map(group)}
        {!busy && !rows.length && (
          <EmptyState title={needle ? t('没有匹配的会话') : a.emptyTitle || t('暂无会话')} />
        )}
      </div>
      {(selected || deleting) && (
        <Dialog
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
