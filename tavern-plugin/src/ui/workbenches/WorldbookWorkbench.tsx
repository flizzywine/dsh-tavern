import React, { useRef, useState, type MutableRefObject, type ReactNode, type ComponentType } from 'react'
import {
  Alert, Badge, Button, Dialog, EmptyState, HelpTip, Icon, IconButton, Inline, List, ListItem, ListRow, PanelHeader, PanelPage, PanelSkeleton,
  Popover, PortalContainerProvider, SearchInput, Segmented, Select, Stack, SubpageHeader, Switch, Text, Toolbar, Tooltip, useContextMenu,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

type Row = { key: string; name: string; cardName?: string }
type Entry = { ref: string; enabled?: boolean; gateControlled?: boolean; gateEffectiveEnabled?: boolean }
type SwitcherModel = {
  rootRef: MutableRefObject<HTMLDivElement | null>
  geometry: { left: number; top: number; width: number; height: number } | null
  book: { key: string } | null
  groups: { label: string; rows: Row[] }[]
  entries: Entry[]
  allEntries: Entry[]
  loading: boolean
  error: string
  query: string
  needle: string
  setQuery: (value: string) => void
  selectKey: (value: string) => void
  openLibrary: () => void
  toggleEntry: (entry: Entry, enabled: boolean) => void
  rowLabel: (entry: Entry) => string
}

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

export function WorldBookSwitcherUi(m: SwitcherModel) {
  const [portal, setPortal] = useState<HTMLDivElement | null>(null)
  const options = m.groups.flatMap(group => group.rows.map(row => ({
    value: row.key, label: row.name + (row.cardName ? ' · ' + row.cardName : ''), group: group.label,
  })))
  const noBook = t('worldbookSwitcher.1daaec8a', '暂无世界书')
  const noEntries = t('inlineField.533ad213', '还没有条目', { p0: t('common.4e5f90ff', '条目') })
  return <TavernUiRoot>
    <div ref={setPortal} data-worldbook-switcher-portal="">
      <PortalContainerProvider container={portal}>
        <div ref={m.rootRef} className="dsh-tavern-wbsw-shell" role="dialog"
          aria-label={t('worldbookSwitcher.350f0aee', '世界书快捷面板')}
          style={m.geometry ? { left: m.geometry.left, top: m.geometry.top, width: m.geometry.width, height: m.geometry.height } : { visibility: 'hidden' }}>
          <Toolbar className="dsh-tavern-wbsw-head">
            <Select className="dsh-tavern-wbsw-select" aria-label={t('worldbookSwitcher.6143800d', '选择世界书')}
              value={m.book?.key ?? ''} options={options.length ? options : [{ value: '', label: noBook }]}
              placeholder={noBook} disabled={!m.groups.length} onValueChange={m.selectKey} />
            <Button className="dsh-tavern-wbsw-btn" size="sm" variant="secondary"
              title={t('worldbookSwitcher.535be19b', '在右侧栏打开完整世界书库')} onClick={m.openLibrary}>
              {t('worldbookSwitcher.6e6e5811', '完整')}
            </Button>
          </Toolbar>
          <div className="dsh-tavern-wbsw-list">
            {m.loading ? <PanelSkeleton label={t('common.3e46f2f1', '正在读取世界书…')} /> : null}
            {m.error ? <Alert className="dsh-tavern-wbsw-error" tone="error" role="alert">{m.error}</Alert> : null}
            {!m.loading && !m.book && !m.error ? <EmptyState compact title={t('worldbookSwitcher.10bdf856', '还没有世界书。点「完整」进入世界书库导入。')} /> : null}
            {!m.loading && m.book && !m.entries.length ? <EmptyState compact title={m.needle
              ? t('inlineField.81bb7afb', '没有找到「' + m.query.trim() + '」', { p0: m.query.trim() }) : noEntries} /> : null}
            {m.entries.map(entry => {
              const enabled = entry.enabled !== false
              const gate = entry.gateControlled === true ? (entry.gateEffectiveEnabled === true ? 'on' : enabled ? 'off' : 'standby') : ''
              const gateLabel = gate === 'on' ? t('worldbookDetail.gateOn', '程序开启') : gate === 'off'
                ? t('worldbookDetail.gateOff', '程序关闭') : gate === 'standby' ? t('worldbookDetail.gateStandby', '程序待命') : ''
              const effective = gate ? gate === 'on' : enabled
              const label = enabled ? t('worldbookSwitcher.6968384c', '停用条目') : t('worldbookSwitcher.8029c35e', '启用条目')
              return <div key={entry.ref} className={'dsh-tavern-wbsw-row' + (effective ? '' : ' is-disabled')}
                data-gate={gate || undefined} onClick={() => m.toggleEntry(entry, !enabled)}>
                <span className="dsh-tavern-wbsw-switch" onClick={event => event.stopPropagation()}>
                  <Switch checked={enabled} label={label} title={label} onCheckedChange={next => m.toggleEntry(entry, next)} />
                </span>
                <Text className="dsh-tavern-wbsw-row-name" title={m.rowLabel(entry)}>{m.rowLabel(entry)}</Text>
                {gateLabel ? <span data-gate={gate}><Badge className="dsh-wbd-gate-badge">{gateLabel}</Badge></span> : null}
              </div>
            })}
          </div>
          {m.allEntries.length > 8 ? <Toolbar className="dsh-tavern-wbsw-footer">
            <SearchInput className="dsh-tavern-wbsw-search" value={m.query}
              placeholder={t('worldbookSwitcher.afdcaa5d', '搜索条目…')} label={t('common.50cd128d', '搜索条目')}
              onChange={event => m.setQuery(event.target.value)} onClear={() => m.setQuery('')} />
          </Toolbar> : null}
        </div>
      </PortalContainerProvider>
    </div>
  </TavernUiRoot>
}

type LibraryRow = Record<string, any>
type LibraryModel = Record<string, any>

function WorldBookLibraryRowUi({ row, m }: { row: LibraryRow; m: LibraryModel }) {
  const actions = [
    { id: 'open', label: t('common.65fc81e1', '打开'), onSelect: () => m.onOpen(row) },
    ...(m.mention ? [{ id: 'mention', label: t('common.93c71c2e', '在对话中引用'), onSelect: () => m.onMention(row) }] : []),
    { id: 'copy', label: t('common.4edd1d00', '复制'), disabled: m.busy, onSelect: () => m.onCopy(row) },
    { id: 'export', label: t('common.18889679', '导出'), onSelect: () => m.onExport(row) },
    { type: 'separator' as const },
    { id: 'delete', label: t('common.fd45f58a', '删除…'), danger: true, disabled: m.busy, onSelect: () => m.onDelete(row) },
  ]
  const context = useContextMenu({
    label: (row.name || t('common.fb67f57f', '世界书')) + t('common.eddbcfbd', ' 操作'),
    items: actions, disabled: !row.available,
  })
  const where = row.available ? m.sourceLabel(row.kind === 'card'
    ? { kind: 'card', cardPath: row.resourcePath, cardName: row.cardName } : row, m.cardPath) : ''
  const count = row.enabledCount === row.entryCount
    ? t('common.2a23e842', row.entryCount + ' 条', { p0: row.entryCount })
    : t('worldbookLibrary.59d02571', row.enabledCount + ' / ' + row.entryCount + ' 条', { p0: row.enabledCount, p1: row.entryCount })
  const stateNames: Record<string, string> = {
    global: t('common.a5644f4b', '全局'), card: t('common.a03a7ec9', '本卡'), off: t('common.6c14bd7f', '关闭'),
  }
  const name = row.name || t('common.b405aaa5', '这本世界书')
  const description = (where || row.primary || row.diagnostics) ? (
    <Inline gap={4} align="center" wrap>
      {row.primary ? (
        <Popover
          label={t('common.0bc681d6', '主书')}
          trigger={trigger => (
            <Tooltip label={t('worldbookLibrary.98bb558d', '主书：游戏里新建的人物写进这本。在人物卡库的世界书列表里拖动排序可以换主书。')}>
              <Button {...trigger} size="sm" variant="soft" pill onClick={e => { e.stopPropagation(); trigger.onClick?.(e) }}>
                {t('common.0bc681d6', '主书')}
              </Button>
            </Tooltip>
          )}
        >
          {t('worldbookLibrary.98bb558d', '主书：游戏里新建的人物写进这本。在人物卡库的世界书列表里拖动排序可以换主书。')}
        </Popover>
      ) : null}
      {where ? <Text variant="caption" tone="secondary" title={where}>{where}</Text> : null}
      {row.diagnostics ? (
        <Badge tone="warning" size="sm" title={t('worldbookLibrary.b155c0f5', row.diagnostics + ' 个诊断', { p0: row.diagnostics })}>
          <Icon name="warning" size={12} />
        </Badge>
      ) : null}
    </Inline>
  ) : undefined
  return (
    <ListRow {...context.targetProps} data-state={row.state}>
      {context.menu}
      <ListItem
        as="div"
        title={row.available ? row.name : t('common.9dd90580', '找不到这本世界书')}
        description={description}
        disabled={!row.available}
        aria-label={row.available ? t('common.bb6cc13a', '打开 ' + row.name, { p0: row.name }) : t('common.6f2a0e46', '这本世界书已被删除或移走')}
        aria-keyshortcuts={context.targetProps['aria-keyshortcuts']}
        onClick={row.available ? () => m.onOpen(row) : undefined}
      >
        {row.available ? (
          <Text
            variant="caption"
            tone="secondary"
            tabular
            title={t('worldbookLibrary.f7dc5e65', '启用 ' + row.enabledCount + ' 条，共 ' + row.entryCount + ' 条', { p0: row.enabledCount, p1: row.entryCount })}
          >
            {count}
          </Text>
        ) : null}
        {row.options.length ? (
          <Select
            size="sm"
            value={row.state}
            disabled={!!m.scope.pending[row.id]}
            aria-label={t('assetPackUi.2c7a1de2', name + '：' + stateNames[row.state] + '，更改', { p0: name, p1: stateNames[row.state] })}
            title={m.scope.titles[row.state]}
            options={row.options.map((value: string) => ({ value, label: stateNames[value] }))}
            onValueChange={value => m.scope.set(row.id, value)}
          />
        ) : null}
      </ListItem>
    </ListRow>
  )
}

export function WorldBookLibraryUi(m: LibraryModel) {
  const input = useRef<HTMLInputElement>(null)
  const [sortOpen, setSortOpen] = useState(false)
  const sortName = m.sorts.find((item: string[]) => item[0] === m.sortMode)?.[1] || m.sorts[0][1]
  const direction = m.sortReversed ? t('cardOrganization.sortReverse', '倒序') : t('cardOrganization.sortForward', '正序')
  const sortLabel = t('common.c4368cea', '排序：' + sortName, { p0: sortName }) + '，' + direction
  const recallHelp = (
    <>
      <ol>{m.recallSteps.map((step: { title: string; body: string }) => <li key={step.title}><b>{step.title}</b><span>{step.body}</span></li>)}</ol>
      <ul>{m.recallNotes.map((note: string) => <li key={note}>{note}</li>)}</ul>
    </>
  )
  return <TavernUiRoot>
    <PanelPage>
      <PanelHeader
        title={t('worldbookLibrary.4fc71981', '世界书库')}
        help={recallHelp}
        helpLabel={t('worldbookLibrary.cc01a705', '世界书如何召回')}
      />
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={event => {
        const file = event.currentTarget.files?.[0]; m.onImport(file); event.currentTarget.value = ''
      }} />
      <Toolbar
        wrap={false}
        leading={<SearchInput label={t('worldbookLibrary.fa3094ee', '搜索世界书')} placeholder={t('worldbookLibrary.87a4b154', '搜索世界书或人物卡')}
          value={m.searchQuery} onChange={event => m.setSearchQuery(event.target.value)} onClear={() => m.setSearchQuery('')} />}
        trailing={<>
          <IconButton name="layers" label={m.layoutBtnLabel} onClick={m.onLayout} />
          <Popover label={t('common.dc35af8d', '排序')} open={sortOpen} onOpenChange={setSortOpen} contentClassName="dt-menu-popover"
            trigger={trigger => <IconButton {...trigger} name="sort" label={sortLabel} />}>
            <div>
              <div className="dt-menu-popover-head">
                <Segmented fullWidth aria-label={t('common.dc35af8d', '排序')} value={m.sortReversed ? 'reverse' : 'forward'}
                  options={[{ value: 'forward', label: t('cardOrganization.sortForward', '正序') }, { value: 'reverse', label: t('cardOrganization.sortReverse', '倒序') }]}
                  onValueChange={value => m.setSortReversed(value === 'reverse')} />
              </div>
              <div className="dt-menu-list" role="menu">{m.sorts.map(([value, label]: string[]) => (
                <button key={value} type="button" role="menuitemradio" aria-checked={m.sortMode === value}
                  onClick={() => { if (m.sortMode === value) m.setSortReversed(!m.sortReversed); else { m.changeSortMode(value); setSortOpen(false) } }}>
                  <span>{t('common.4ddcaa93', '按' + label, { p0: label })}</span>
                  {m.sortMode === value ? <span aria-hidden="true" className="dt-menu-item-check">✓</span> : null}
                </button>
              ))}</div>
            </div>
          </Popover>
          <IconButton name="download" label={t('common.0270837c', '导入世界书')} disabled={m.busy} onClick={() => input.current?.click()} />
        </>}
      />
      {m.error ? <Alert tone="error" action={<Button size="sm" variant="ghost" onClick={m.refresh}>{t('common.7784972f', '重新读取')}</Button>}>{m.error}</Alert> : null}
      {m.catalogWarning ? <Alert tone="warning">{m.catalogWarning}</Alert> : null}
      {!m.catalog ? (m.loading ? <PanelSkeleton shape="rows" label={t('common.3e46f2f1', '正在读取世界书…')} /> : null)
        : !m.rows.length ? <EmptyState title={t('inlineField.533ad213', '还没有世界书', { p0: t('common.fb67f57f', '世界书') })} />
          : !m.shown.length ? <EmptyState title={t('inlineField.81bb7afb', '没有找到「' + m.searchQuery.trim() + '」', { p0: m.searchQuery.trim() })}
            action={<Button size="sm" variant="ghost" onClick={() => m.setSearchQuery('')}>{t('inlineField.318ea18e', '清除搜索')}</Button>} />
            : <List aria-label={t('common.fb67f57f', '世界书')}>
              {m.shown.map((row: LibraryRow) => <WorldBookLibraryRowUi key={row.id} row={row} m={m} />)}
            </List>}
    </PanelPage>
  </TavernUiRoot>
}

type DetailHeaderProps = {
  title: string; editing?: ReactNode; onRename: () => void; onBack: () => void
  backLabel: string; renameLabel: string; saveState?: string; more?: ReactNode
}

export function WorldBookDetailHeaderUi(p: DetailHeaderProps) {
  return <TavernUiRoot><SubpageHeader onBack={p.onBack} backLabel={p.backLabel}
    title={p.editing ? '' : <><span className="dsh-card-name-text" title={p.title}>{p.title}</span>
      <IconButton name="edit" label={p.renameLabel} title={p.renameLabel} tooltip={false} size="sm" className="dsh-card-rename" onClick={p.onRename} /></>}
    badge={p.editing} actions={<>{p.saveState && <span className="ap-save-state dsh-wbd-save" role="status">{p.saveState}</span>}{p.more}</>} />
  </TavernUiRoot>
}

export function WorldBookEntryEditorUi(p: { gateState?: string; gateLabel?: string; gateNotice?: string; children: ReactNode }) {
  return <TavernUiRoot className="dsh-wbd-editor">
    {p.gateState && <Inline gap={4} data-gate={p.gateState} role="note">
      <span data-gate={p.gateState}><Badge className="dsh-wbd-gate-badge">{p.gateLabel}</Badge></span>
      <Text variant="caption" tone="secondary">{p.gateNotice}</Text>
    </Inline>}
    {p.children}
  </TavernUiRoot>
}

export function WorldBookEntryTextUi(p: { value: string; readOnly: boolean; onCommit: (value: string) => unknown; InlineField: ComponentType<any>; editing: boolean; setEditing: (editing: boolean) => void }) {
  const { editing, setEditing } = p
  const label = t('common.163aec91', '内容')
  return <TavernUiRoot>
    <Stack gap={4} data-entry-content="" data-readonly={p.readOnly || undefined} onBlur={event => { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setEditing(false), 0) }}>
      <Inline gap={4}><Text variant="secondaryStrong">{p.readOnly ? '程序管理 · 只读，不进入 LLM' : label}</Text>
        {!p.readOnly && !editing && <IconButton name="edit" label={t('worldbookDetail.b527a049', '编辑内容')} title={t('common.a7f814c0', '编辑')} tooltip={false} onClick={() => setEditing(true)} />}
      </Inline>
      {!p.readOnly && editing ? <p.InlineField kind="text" multiline lines wide hideLabel trim={false} label={label} value={p.value} autoEdit onCommit={p.onCommit} />
        : <Text as="div" preserveLines data-entry-preview="" tone={p.value ? 'primary' : 'secondary'} onDoubleClick={p.readOnly ? undefined : () => setEditing(true)}>{p.value || t('worldbookDetail.b4473300', '还没有内容')}</Text>}
    </Stack>
  </TavernUiRoot>
}

export function WorldBookLayoutPreviewModalUi(p: {
  item: {
    id: string
    title?: string
    zone: string
    order: number
    bookName: string
    bookIndex: number
    bookIsGlobal?: boolean
    bookIsPrimary?: boolean
    bookSource: unknown
    entryRef: unknown
    tokens: number
    dynamic?: boolean
    forcedChannel?: boolean
    budgetEvicted?: boolean
    lockedToTail?: boolean
    primaryKeys?: string[]
    contentLength?: number
  }
  colorIndex: number
  placementLabel: string
  tokensText: string
  fullContent: string
  loadingFull: boolean
  loadError: string
  busy?: boolean
  onNudge: (id: string, delta: number) => void
  onSwitchZone: (id: string) => void
  onOpenBookEntry: (source: unknown, entryRef: unknown) => void
  onClose: () => void
}) {
  const { item } = p
  const toPrefix = item.zone === 'tail'
  return (
    <TavernUiRoot>
      <Dialog
        open
        onClose={p.onClose}
        title={item.title || t('common.7ff24384', '未命名条目')}
        size="lg"
        className="dsh-wbl-preview-modal"
        footer={
          <Inline justify="between" align="center" gap={8} wrap className="dsh-wbl-preview-foot">
            <Inline gap={4} wrap className="dsh-wbl-preview-move-group">
              <Button size="sm" variant="secondary" className="dsh-wbl-chip-btn" disabled={p.busy} onClick={() => p.onNudge(item.id, -1)}>
                {t('worldbookLayout.6846a7d9', '↑ 前移')}
              </Button>
              <Button size="sm" variant="secondary" className="dsh-wbl-chip-btn" disabled={p.busy} onClick={() => p.onNudge(item.id, 1)}>
                {t('worldbookLayout.264f1588', '↓ 后移')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="dsh-wbl-chip-btn"
                disabled={p.busy || (toPrefix && item.lockedToTail)}
                title={toPrefix && item.lockedToTail ? t('worldbookLayout.793a4cf4', '内容含变量、模板或随机，每轮会变化，仅支持注入尾部') : undefined}
                onClick={() => p.onSwitchZone(item.id)}
              >
                {toPrefix
                  ? (item.lockedToTail ? t('worldbookLayout.424f060e', '动态条目锁尾部') : t('worldbookLayout.240e8038', '⇄ 移入注入头部'))
                  : t('worldbookLayout.6e74445d', '⇄ 移至注入尾部')}
              </Button>
            </Inline>
            <div className="dsh-wbl-preview-primary-group">
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  p.onClose()
                  p.onOpenBookEntry(item.bookSource, item.entryRef)
                }}
              >
                {t('worldbookLayout.372bc183', '去原书编辑')}
              </Button>
            </div>
          </Inline>
        }
      >
        <Stack gap={12}>
          <div className="dsh-wbl-preview-meta">
            <span className="dsh-wbl-meta-pill" data-book-color={p.colorIndex}>
              <i className="dsh-wbl-color-dot" />
              {item.bookName}
              {item.bookIsGlobal ? t('worldbookLayout.af36b149', ' · 全局') : item.bookIsPrimary ? t('worldbookLayout.dfa73fea', ' · 主书') : ''}
            </span>
            <span className="dsh-wbl-meta-pill">
              {item.zone === 'prefix' ? t('worldbookDetail.channelPrefix', '注入头部') : t('worldbookDetail.channelTail', '注入尾部')}
            </span>
            <span className="dsh-wbl-meta-pill dsh-wbl-mono">{`#${item.order}`}</span>
            <span className="dsh-wbl-meta-pill">{p.placementLabel}</span>
            <span className="dsh-wbl-meta-pill dsh-wbl-mono">{p.tokensText}</span>
            {item.dynamic ? <span className="dsh-wbl-meta-pill is-warn">{t('worldbookLayout.b1fc4e7d', '动态 · 锁定尾部')}</span> : null}
            {item.forcedChannel ? <span className="dsh-wbl-meta-pill is-accent">{t('worldbookLayout.0fca8ca0', '非常驻强注')}</span> : null}
            {item.budgetEvicted ? <span className="dsh-wbl-meta-pill is-danger">{t('worldbookLayout.6d339d00', '超出尾部预算')}</span> : null}
          </div>
          {item.primaryKeys && item.primaryKeys.length ? (
            <div className="dsh-wbl-preview-keys">
              <span className="dsh-wbl-preview-keys-label">{t('worldbookLayout.23ee13d1', '触发词：')}</span>
              {item.primaryKeys.join('、')}
            </div>
          ) : null}
          {p.loadError ? <Alert tone="warning">{p.loadError}</Alert> : null}
          <div className="dsh-wbl-preview-body" role="region" aria-label={t('worldbookLayout.1b77ff65', '条目正文预览')}>
            {p.fullContent ? (
              <pre className="dsh-wbl-preview-text">{p.fullContent}</pre>
            ) : (
              <p className="dsh-wbl-preview-empty">{t('worldbookLayout.224238e1', '该条目目前没有正文内容')}</p>
            )}
            {p.loadingFull ? (
              <p className="dsh-wbl-preview-loading">
                {`正在载入剩余全文（共 ${item.contentLength ?? 0} 字）…`}
              </p>
            ) : null}
          </div>
        </Stack>
      </Dialog>
    </TavernUiRoot>
  )
}

export const WorldbookWorkbench = { WorldBookLibraryUi, WorldBookSwitcherUi, WorldBookDetailHeaderUi, WorldBookEntryEditorUi, WorldBookEntryTextUi, WorldBookLayoutPreviewModalUi }
