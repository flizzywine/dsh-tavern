import React, { useRef, useState, type MutableRefObject, type ReactNode, type ComponentType } from 'react'
import {
  Alert, Badge, Button, EmptyState, HelpTip, Icon, IconButton, PanelHeader, PanelSkeleton,
  Popover, PortalContainerProvider, SearchInput, Segmented, Select, SubpageHeader, Switch, Text, Toolbar, Tooltip, useContextMenu,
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
            <Button className="dsh-tavern-wbsw-btn" size="sm" variant="outline"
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
  return <li {...context.targetProps}
    className={'ap-pack-row dsh-tavern-wblib-row' + (row.available ? ' is-openable' : ' is-missing')}
    data-state={row.state} onClick={event => {
      const target = event.target as Element
      if (row.available && event.currentTarget.contains(target) && !target.closest('button,a,input,label,[role=menu],[role=dialog]')) m.onOpen(row)
    }}>
    {context.menu}
    <span className="ap-pack-title">
      {row.available ? <Button variant="ghost" size="sm" className="ap-pack-name" style={{ paddingInline: 0, height: 'auto', minHeight: 0, justifyContent: 'flex-start', fontWeight: 500 }} title={row.name}
        aria-label={t('common.bb6cc13a', '打开 ' + row.name, { p0: row.name })}
        aria-keyshortcuts={context.targetProps['aria-keyshortcuts']} onClick={event => { event.stopPropagation(); m.onOpen(row) }}>{row.name}</Button>
        : <Text className="ap-pack-name is-missing" title={t('common.6f2a0e46', '这本世界书已被删除或移走')}><Icon name="warning" />{t('common.9dd90580', '找不到这本世界书')}</Text>}
      {row.primary ? <Popover label={t('common.0bc681d6', '主书')}
        trigger={trigger => <Tooltip label={t('worldbookLibrary.98bb558d', '主书：游戏里新建的人物写进这本。在人物卡库的世界书列表里拖动排序可以换主书。')}>
          <Button {...trigger} variant="ghost" size="sm" className="dsh-tavern-worldbook-primary">{t('common.0bc681d6', '主书')}</Button>
        </Tooltip>}>
        {t('worldbookLibrary.98bb558d', '主书：游戏里新建的人物写进这本。在人物卡库的世界书列表里拖动排序可以换主书。')}
      </Popover> : null}
      {where ? <Text variant="caption" tone="secondary" className="dsh-tavern-wblib-where" title={where}>{where}</Text> : null}
      {row.diagnostics ? <Text className="ap-hint-mark" role="img"
        aria-label={t('worldbookLibrary.b155c0f5', row.diagnostics + ' 个诊断', { p0: row.diagnostics })}
        title={t('worldbookLibrary.b155c0f5', row.diagnostics + ' 个诊断', { p0: row.diagnostics })}><Icon name="warning" /></Text> : null}
    </span>
    {row.available ? <Text variant="caption" tone="secondary" className="dsh-tavern-wblib-count"
      title={t('worldbookLibrary.f7dc5e65', '启用 ' + row.enabledCount + ' 条，共 ' + row.entryCount + ' 条', { p0: row.enabledCount, p1: row.entryCount })}>{count}</Text> : null}
    {row.options.length ? <span onClick={event => event.stopPropagation()}>
      <Select className="ap-state-anchor" value={row.state} disabled={!!m.scope.pending[row.id]}
        aria-label={t('assetPackUi.2c7a1de2', name + '：' + stateNames[row.state] + '，更改', { p0: name, p1: stateNames[row.state] })}
        title={m.scope.titles[row.state]} options={row.options.map((value: string) => ({ value, label: stateNames[value] }))}
        onValueChange={value => m.scope.set(row.id, value)} />
    </span> : null}
  </li>
}

export function WorldBookLibraryUi(m: LibraryModel) {
  const input = useRef<HTMLInputElement>(null)
  const [sortOpen, setSortOpen] = useState(false)
  const sortName = m.sorts.find((item: string[]) => item[0] === m.sortMode)?.[1] || m.sorts[0][1]
  const direction = m.sortReversed ? t('cardOrganization.sortReverse', '倒序') : t('cardOrganization.sortForward', '正序')
  const sortLabel = t('common.c4368cea', '排序：' + sortName, { p0: sortName }) + '，' + direction
  return <TavernUiRoot>
    <div className="fork-tab-scroll dsh-tavern-wblib"><div className="ap-ui ap-library">
      <PanelHeader
        title={t('worldbookLibrary.4fc71981', '世界书库')}
        divider
        badge={<HelpTip label={t('worldbookLibrary.cc01a705', '世界书如何召回')} title={t('worldbookLibrary.cc01a705', '世界书如何召回')}>
          <ol>{m.recallSteps.map((step: { title: string; body: string }) => <li key={step.title}><b>{step.title}</b><span>{step.body}</span></li>)}</ol>
          <ul>{m.recallNotes.map((note: string) => <li key={note}>{note}</li>)}</ul>
        </HelpTip>}
      />
      <input ref={input} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={event => {
        const file = event.currentTarget.files?.[0]; m.onImport(file); event.currentTarget.value = ''
      }} />
      <Toolbar
        wrap={false}
        leading={<SearchInput label={t('worldbookLibrary.fa3094ee', '搜索世界书')} placeholder={t('worldbookLibrary.87a4b154', '搜索世界书或人物卡')}
          value={m.searchQuery} onChange={event => m.setSearchQuery(event.target.value)} onClear={() => m.setSearchQuery('')} />}
        trailing={<>
          <IconButton name="layers" label={m.layoutBtnLabel} onClick={m.onLayout} />
          <Popover label={t('common.dc35af8d', '排序')} open={sortOpen} onOpenChange={setSortOpen}
            trigger={trigger => <IconButton {...trigger} name="sort" label={sortLabel} />}>
            <Segmented aria-label={t('common.dc35af8d', '排序')} value={m.sortReversed ? 'reverse' : 'forward'}
              options={[{ value: 'forward', label: t('cardOrganization.sortForward', '正序') }, { value: 'reverse', label: t('cardOrganization.sortReverse', '倒序') }]}
              onValueChange={value => m.setSortReversed(value === 'reverse')} />
            <div role="menu">{m.sorts.map(([value, label]: string[]) => <Button key={value} variant="ghost" role="menuitemradio" aria-checked={m.sortMode === value}
              onClick={() => { if (m.sortMode === value) m.setSortReversed(!m.sortReversed); else { m.changeSortMode(value); setSortOpen(false) } }}>
              {t('common.4ddcaa93', '按' + label, { p0: label })}
            </Button>)}</div>
          </Popover>
          <IconButton name="download" label={t('common.0270837c', '导入世界书')} disabled={m.busy} onClick={() => input.current?.click()} />
        </>}
      />
      {m.error ? <Alert tone="error" action={<Button variant="ghost" onClick={m.refresh}>{t('common.7784972f', '重新读取')}</Button>}>{m.error}</Alert> : null}
      {m.catalogWarning ? <Alert tone="warning">{m.catalogWarning}</Alert> : null}
      {!m.catalog ? (m.loading ? <PanelSkeleton shape="rows" label={t('common.3e46f2f1', '正在读取世界书…')} /> : null)
        : !m.rows.length ? <EmptyState title={t('inlineField.533ad213', '还没有世界书', { p0: t('common.fb67f57f', '世界书') })} />
          : !m.shown.length ? <EmptyState title={t('inlineField.81bb7afb', '没有找到「' + m.searchQuery.trim() + '」', { p0: m.searchQuery.trim() })}
            action={<Button variant="ghost" onClick={() => m.setSearchQuery('')}>{t('inlineField.318ea18e', '清除搜索')}</Button>} />
            : <ul className="ap-pack-list dsh-tavern-wblib-list" aria-label={t('common.fb67f57f', '世界书')}>
              {m.shown.map((row: LibraryRow) => <WorldBookLibraryRowUi key={row.id} row={row} m={m} />)}
            </ul>}
    </div></div>
  </TavernUiRoot>
}

type DetailHeaderProps = {
  title: string; editing?: ReactNode; onRename: () => void; onBack: () => void
  backLabel: string; renameLabel: string; saveState?: string; more?: ReactNode
}

export function WorldBookDetailHeaderUi(p: DetailHeaderProps) {
  return <TavernUiRoot><SubpageHeader className="dsh-wbd-head" onBack={p.onBack} backLabel={p.backLabel}
    title={p.editing ? '' : <><span className="dsh-card-name-text" title={p.title}>{p.title}</span>
      <IconButton name="edit" label={p.renameLabel} title={p.renameLabel} tooltip={false} className="ap-icon-button dsh-card-rename" onClick={p.onRename} /></>}
    badge={p.editing} actions={<>{p.saveState && <span className="ap-save-state dsh-wbd-save" role="status">{p.saveState}</span>}{p.more}</>} />
  </TavernUiRoot>
}

export function WorldBookEntryEditorUi(p: { gateState?: string; gateLabel?: string; gateNotice?: string; children: ReactNode }) {
  return <TavernUiRoot className="dsh-wbd-editor">
    {p.gateState && <Alert className="dsh-wbd-gate-notice" data-gate={p.gateState} role="note">
      <span data-gate={p.gateState}><Badge className="dsh-wbd-gate-badge">{p.gateLabel}</Badge></span>
      <span className="dsh-wbd-gate-notice-text">{p.gateNotice}</span>
    </Alert>}
    {p.children}
  </TavernUiRoot>
}

export function WorldBookEntryTextUi(p: { value: string; readOnly: boolean; onCommit: (value: string) => unknown; InlineField: ComponentType<any>; editing: boolean; setEditing: (editing: boolean) => void }) {
  const { editing, setEditing } = p
  const label = t('common.163aec91', '内容')
  return <TavernUiRoot>
    <div className="dsh-wbd-text" data-readonly={p.readOnly || undefined} onBlur={event => { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setEditing(false), 0) }}>
      <div className="dsh-wbd-text-head"><span>{p.readOnly ? '程序管理 · 只读，不进入 LLM' : label}</span>
        {!p.readOnly && !editing && <IconButton name="edit" label={t('worldbookDetail.b527a049', '编辑内容')} title={t('common.a7f814c0', '编辑')} tooltip={false} className="ap-icon-button dsh-card-fold-edit" onClick={() => setEditing(true)} />}
      </div>
      {!p.readOnly && editing ? <p.InlineField kind="text" multiline lines wide hideLabel trim={false} label={label} value={p.value} autoEdit onCommit={p.onCommit} />
        : <Text as="div" className="dsh-wbd-text-body" data-empty={t('worldbookDetail.b4473300', '还没有内容')} onDoubleClick={p.readOnly ? undefined : () => setEditing(true)}>{p.value}</Text>}
    </div>
  </TavernUiRoot>
}

export const WorldbookWorkbench = { WorldBookLibraryUi, WorldBookSwitcherUi, WorldBookDetailHeaderUi, WorldBookEntryEditorUi, WorldBookEntryTextUi }
