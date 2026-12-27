import React from 'react'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Combobox,
  Dialog,
  Dropdown,
  EmptyState,
  Icon,
  Inline,
  Input,
  List,
  ListRow,
  SearchInput,
  Select,
  SelectionBar,
  Stack,
  Text,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'
import css from './history-manager.css'

const t = (key: string, fallback: string, p0?: string | number) =>
  (globalThis as any).__dshTavernT?.(key, p0 == null ? undefined : { p0 }) ?? fallback

type Command = () => void
type Change = (value: string) => void
type Row = {
  id: string
  title: string
  selected: boolean
  current: boolean
  archived: boolean
  favorite: boolean
  context: string
  time: string
  floor: string
  preview: string
  activate: Command
  open: Command
  rename: Command
  toggleFavorite: Command
  toggleArchive: Command
  remove: Command
  edit: { value: string; change: Change; commit: Command; cancel: Command } | null
}
type Group = {
  key: string
  name?: string
  path?: string
  count: number
  folded: boolean
  toggle?: Command
  rows: Row[]
}
type Option = { value: string; label: string }
type Props = {
  picking: boolean
  busy: boolean
  modeLabel?: string
  onClose: Command
  query: string
  setQuery: Change
  card: string
  setCard: Change
  status: string
  setStatus: Change
  cards: (Option & { path: string; duplicate: boolean })[]
  statuses: Option[]
  groups: Group[]
  checked: boolean
  mixed: boolean
  visible: number
  toggleAll: Command
  active: number
  archived: number
  clear: Command
  archive: (value: boolean) => void
  remove: Command
  notice?: string
  error?: string
  linked?: {
    title?: string
    cardName?: string
    missing?: boolean
    turn?: number
    open?: Command
    detach?: Command
  }
}

function HistoryRow({ row: r, picking, busy }: { row: Row; picking: boolean; busy: boolean }) {
  const { edit } = r
  const actions = [
    { id: 'open', label: t('common.65fc81e1', '打开'), run: r.open },
    { id: 'rename', label: t('common.1cd80fd7', '重命名'), run: r.rename },
    {
      id: 'favorite',
      label: r.favorite ? t('common.26acae04', '取消收藏') : t('common.d07cee78', '收藏'),
      run: r.toggleFavorite,
    },
    {
      id: 'archive',
      label: r.archived ? t('common.79748ca1', '恢复') : t('sidebar.ddfde75b', '归档'),
      run: r.toggleArchive,
    },
    { id: 'delete', label: t('sidebar.8c0b37b6', '彻底删除'), danger: true, run: r.remove },
  ]
  const body = (
    <>
      <span className="dt-history-headline">
        {edit ? (
          <Input
            autoFocus
            aria-label={t('sidebar.b259c016', '对话标题')}
            value={edit.value}
            maxLength={80}
            disabled={busy}
            onChange={(e) => edit.change(e.target.value)}
            onBlur={edit.commit}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.blur()
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                edit.cancel()
              }
            }}
          />
        ) : (
          <span className="dt-history-title" aria-current={r.current || undefined} title={r.title}>
            {r.title}
          </span>
        )}
        {r.favorite && (
          <Icon
            className="dt-history-favorite"
            name="star"
            size={14}
            label={t('pluginExtensions.2d2cdabf', '已收藏')}
          />
        )}
        {r.current && <Badge>{picking ? '当前已关联' : '当前'}</Badge>}
        {!edit && (r.time || r.floor) && (
          <span className="dt-history-meta" title={r.time || undefined}>
            {r.floor || r.time}
            {r.floor && r.time && <span className="dt-history-time"> · {r.time}</span>}
          </span>
        )}
      </span>
      {r.context && (
        <span className="dt-history-card" title={r.context}>
          {r.context}
        </span>
      )}
      {r.preview && (
        <span className="dt-history-preview" title={r.preview}>
          {r.preview}
        </span>
      )}
    </>
  )
  return (
    <ListRow>
      <div
        className="dt-history-row"
        data-checked={r.selected || undefined}
        onClick={(e) => {
          if (
            busy ||
            picking ||
            edit ||
            !e.currentTarget.contains(e.target as Node) ||
            (e.target as Element).closest('button,input,label,[role=checkbox]')
          )
            return
          const selection = e.currentTarget.ownerDocument.getSelection()
          if (selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)) return
          r.activate()
        }}
      >
        {picking ? (
          <Button className="dt-history-pick" variant="ghost" block disabled={busy} onClick={r.activate}>
            {body}
          </Button>
        ) : (
          <>
            <Checkbox
              className="dt-history-check"
              checked={r.selected}
              disabled={busy}
              aria-label={t('sidebar.cace3042', '选择对话：' + r.title, r.title)}
              onCheckedChange={r.activate}
            />
            <div className="dt-history-copy">{body}</div>
            <Dropdown
              iconOnly
              size="sm"
              align="end"
              disabled={busy}
              label={t('sidebar.df60446b', '对话操作：' + r.title, r.title)}
              icon={<Icon name="more" />}
              items={actions}
              onSelect={(id) => actions.find((a) => a.id === id)?.run()}
            />
          </>
        )}
      </div>
    </ListRow>
  )
}

export function HistoryManager(p: Props) {
  const count = p.active + p.archived
  const cards = [
    { value: 'all', label: t('sidebar.63f577c7', '全部人物卡') },
    ...p.cards.map((c) => ({
      value: c.value,
      label: c.label,
      keywords: c.path,
      description: c.duplicate ? c.path : undefined,
    })),
  ]
  const cardLabel = cards.find((c) => c.value === p.card)?.label ?? cards[0].label
  const linked = p.linked
  const footer =
    !p.picking && count > 0 ? (
      <SelectionBar
        className="dt-history-foot"
        count={count}
        label={t('sidebar.2e34abc2', '已选 ' + count + ' 个', count)}
        clearLabel={t('common.f02e9439', '取消选择')}
        onClear={p.busy ? undefined : p.clear}
      >
        {p.active > 0 && (
          <Button size="sm" disabled={p.busy} onClick={() => p.archive(true)}>
            {t('sidebar.c5a7f428', '归档所选（' + p.active + '）', p.active)}
          </Button>
        )}
        {p.archived > 0 && (
          <Button size="sm" disabled={p.busy} onClick={() => p.archive(false)}>
            {t('sidebar.23ac4602', '恢复所选（' + p.archived + '）', p.archived)}
          </Button>
        )}
        <Button size="sm" danger disabled={p.busy} onClick={p.remove}>
          {t('sidebar.663c405b', '彻底删除（' + count + '）', count)}
        </Button>
      </SelectionBar>
    ) : undefined
  return (
    <TavernUiRoot>
      <style>{css}</style>
      <Dialog
        open
        size="lg"
        className="dt-history"
        title={p.picking ? '选择要关联的游玩对话' : p.modeLabel || t('sidebar.35a427a6', '会话管理')}
        closeLabel={t('common.6c14bd7f', '关闭')}
        onClose={p.onClose}
        footer={footer}
      >
        <div className="dt-history-layout">
          {linked && (
            <Stack gap={4}>
              <Text>当前已关联：{linked.title || linked.cardName || '游玩对话'}</Text>
              <Text variant="caption" tone="secondary">
                {linked.missing
                  ? '原对话已不存在'
                  : [linked.cardName, linked.turn ? '第 ' + linked.turn + ' 轮' : '新开局']
                      .filter(Boolean)
                      .join(' · ')}
              </Text>
              <Inline gap={8} wrap>
                {linked.open && (
                  <Button size="sm" disabled={p.busy} onClick={linked.open}>
                    打开该对局
                  </Button>
                )}
                {linked.detach && (
                  <Button size="sm" danger disabled={p.busy} onClick={linked.detach}>
                    断开关联
                  </Button>
                )}
              </Inline>
            </Stack>
          )}
          <div className="dt-history-tools">
            <SearchInput
              label={t('sidebar.11b93c0d', '搜索会话')}
              placeholder={t('sidebar.a89c91c2', '搜索对话')}
              value={p.query}
              onChange={(e) => p.setQuery(e.target.value)}
              onClear={() => p.setQuery('')}
            />
            <div className="dt-history-filters">
              {p.cards.length > 0 && (
                <Combobox
                  variant="filled"
                  focusSearchOnSheet
                  options={cards}
                  value={p.card}
                  onValueChange={p.setCard}
                  aria-label={t('sidebar.75e982e2', '按人物卡筛选：' + cardLabel, cardLabel)}
                  placeholder={t('sidebar.cf3a8327', '筛选人物卡')}
                  searchPlaceholder={t('sidebar.3bf06981', '搜索人物卡')}
                  emptyText={t('common.a08eb233', '没有匹配的人物卡')}
                />
              )}
              <Select
                fullWidth
                label={t('sidebar.fe317271', '按状态筛选')}
                options={p.statuses}
                value={p.status}
                onValueChange={p.setStatus}
              />
            </div>
            {!p.picking && (
              <Checkbox
                label={t('common.3e44b2a9', '全选')}
                aria-label={t('sidebar.d96a34b4', '全选筛选结果')}
                checked={p.checked}
                indeterminate={p.mixed}
                disabled={p.busy || !p.visible}
                onCheckedChange={p.toggleAll}
              />
            )}
          </div>
          {p.error && <Alert tone="error">{p.error}</Alert>}
          {p.notice && (
            <Text role="status" variant="caption">
              {p.notice}
            </Text>
          )}
          <div className="dt-history-list">
            {p.groups.map((g) => {
              const label = (
                <>
                  <span className="dt-history-name">{g.name}</span>
                  <Text variant="caption" tone="secondary">
                    {g.count}
                  </Text>
                </>
              )
              const rows = (
                <List>
                  {g.rows.map((r) => (
                    <HistoryRow key={r.id} row={r} busy={p.busy} picking={p.picking} />
                  ))}
                </List>
              )
              if (!g.name) return <React.Fragment key={g.key}>{rows}</React.Fragment>
              return (
                <section key={g.key} className="dt-history-group" aria-label={g.name}>
                  {g.toggle ? (
                    <Button
                      className="dt-history-group-toggle"
                      variant="ghost"
                      block
                      aria-expanded={!g.folded}
                      aria-label={g.name + ' ' + g.count}
                      title={g.path || g.name}
                      onClick={g.toggle}
                    >
                      <Icon name={g.folded ? 'right' : 'down'} size={14} />
                      {label}
                    </Button>
                  ) : (
                    <Inline gap={8}>{label}</Inline>
                  )}
                  {!g.folded && rows}
                </section>
              )
            })}
            {!p.groups.length && (
              <EmptyState
                title={
                  p.query || p.card !== 'all' || p.status !== 'all'
                    ? t('sidebar.e44ab4cb', '没有匹配的会话')
                    : t('sidebar.290c31af', '没有会话')
                }
              />
            )}
          </div>
        </div>
      </Dialog>
    </TavernUiRoot>
  )
}
