import React, { useState, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import { Button, Card, Icon, IconButton, PanelHeader, PanelPage, SubpageHeader, Text, Tooltip } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

/** Unified page shell for 人物卡库 so its margins, background, and scroll match every other sidebar tab. */
function CardLibraryShellUi({ children, ...props }: ComponentProps<typeof PanelPage>) {
  return <TavernUiRoot><PanelPage {...props}>{children}</PanelPage></TavernUiRoot>
}

/** The host retains ownership of state, file inputs, actions and RPCs. */
function CardLibraryHeaderUi({ title, actions }: { title: string; actions: ReactNode }) {
  return <PanelHeader title={title}>{actions}</PanelHeader>
}

type CardBatchToolbarUiProps = {
  notice: string
  label: string
  exitLabel: string
  count: string
  selectLabel: string
  deleteLabel: string
  busy: boolean
  selectDisabled: boolean
  deleteDisabled: boolean
  onExit: () => void
  onSelect: () => void
  onDelete: () => void
  extra?: ReactNode
}

function CardBatchToolbarUi(props: CardBatchToolbarUiProps) {
  return <div className="dsh-tavern-card-batch-dock">
    {props.notice && <div role="status" className="dsh-tavern-card-batch-notice">{props.notice}</div>}
    <div className="dsh-tavern-card-batch" role="toolbar" aria-label={props.label}>
      <Tooltip label={props.exitLabel} side="bottom"><IconButton name="close" label={props.exitLabel} tooltip={false} className="dsh-card-ui-btn is-ghost is-sm dsh-card-ui-icon-btn dsh-tavern-card-batch-exit" size="sm" disabled={props.busy} onClick={props.onExit} /></Tooltip>
      <Text className="dsh-tavern-card-batch-count">{props.count}</Text>
      <span className="dsh-tavern-card-batch-sep" aria-hidden="true" />
      <Button variant="ghost" size="sm" className="dsh-card-ui-btn is-ghost is-sm" disabled={props.selectDisabled} onClick={props.onSelect}>{props.selectLabel}</Button>
      {props.extra}
      <Button variant="ghost" size="sm" danger className="dsh-card-ui-btn is-ghost is-sm is-danger" icon={<Icon name="trash" size={14} />} disabled={props.deleteDisabled} onClick={props.onDelete}>{props.deleteLabel}</Button>
    </div>
  </div>
}

type CardTextFoldUiProps = {
  label: string
  value: string
  open: boolean
  disabled?: boolean
  editLabel: string
  editTitle: string
  onToggle: () => void
  onCommit: (value: string) => unknown
  InlineField: ComponentType<any>
}

function CardTextFoldUi({ label, value, open, disabled, editLabel, editTitle, onToggle, onCommit, InlineField }: CardTextFoldUiProps) {
  const [editing, setEditing] = useState(false)
  const preview = String(value || '').replace(/\s+/g, ' ').trim()
  return <div className="dsh-card-fold" data-open={open || undefined}>
    <div className="dsh-card-fold-row">
      <Button variant="ghost" className="dsh-card-fold-head" aria-expanded={open} onClick={() => { if (open) setEditing(false); onToggle() }}>
        <Icon name="right" size={12} className="ap-glyph" />
        <span className="dsh-card-fold-label">{label}</span>
        <span className="dsh-card-fold-preview">{open ? '' : preview}</span>
      </Button>
      {open && !editing && !disabled && <IconButton name="edit" label={editLabel} title={editTitle} tooltip={false} className="ap-icon-button dsh-card-fold-edit" onClick={() => setEditing(true)} />}
    </div>
    {open && <div className="dsh-card-fold-body" onBlur={event => { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setEditing(false), 0) }}>
      {editing ? <InlineField kind="text" multiline lines wide hideLabel label={label} value={value} autoEdit onCommit={onCommit} /> :
        <Text as="div" className="dsh-card-fold-text" onDoubleClick={disabled ? undefined : () => setEditing(true)}>{value}</Text>}
    </div>}
  </div>
}

type CardDetailHeaderProps = {
  title: string; pathLabel: string; coverUrl: string; cover: ReactNode; settings: ReactNode
  counts: string; play: ReactNode; more?: ReactNode; onBack?: () => void; backLabel: string
  onRename?: () => void; renameLabel: string; busy: boolean
}

function CardDetailHeaderUi(p: CardDetailHeaderProps) {
  return <TavernUiRoot><div className="dsh-card-head">
    <div className="dsh-card-banner" data-empty={p.coverUrl ? undefined : true}>{p.coverUrl && <img className="dsh-card-banner-bg" src={p.coverUrl} alt="" aria-hidden="true" />}</div>
    <SubpageHeader onBack={p.onBack} backLabel={p.backLabel} title={<span className="dsh-card-name" title={p.pathLabel}><span className="dsh-card-name-text" title={p.pathLabel}>{p.title}</span>
      {p.onRename && <IconButton name="edit" label={p.renameLabel} title={p.renameLabel} tooltip={false} className="ap-icon-button dsh-card-rename" disabled={p.busy} onClick={p.onRename} />}</span>} actions={p.more} />
    <div className="dsh-card-hero">{p.cover}<div className="dsh-card-side">{p.settings}<Text as="div" className="dsh-card-counts">{p.counts}</Text></div>{p.play}</div>
  </div></TavernUiRoot>
}

function CardDetailSectionsUi(p: { packs: { id: string; name: string; note: string; missing?: boolean }[]; label: string; missingLabel: string; openLabel: string; onOpen: (id: string) => void }) {
  return <TavernUiRoot><ul className="dsh-card-packs" aria-label={p.label}>{p.packs.map(pack =>
    <li key={pack.id} className={'dsh-card-fold-row' + (pack.missing ? ' is-missing' : '')}>
      <Button variant="ghost" className="dsh-card-fold-head" disabled={pack.missing} title={pack.missing ? p.missingLabel : p.openLabel} onClick={() => p.onOpen(pack.id)}>
        <Icon name="stage" /><Text className="dsh-card-book-name">{pack.name}</Text><Text className="dsh-card-fold-preview">{pack.note}</Text>
      </Button>
    </li>)}</ul></TavernUiRoot>
}

export const CardLibrary = { CardLibraryShellUi, CardLibraryHeaderUi, CardBatchToolbarUi, CardTextFoldUi, CardDetailHeaderUi, CardDetailSectionsUi }
