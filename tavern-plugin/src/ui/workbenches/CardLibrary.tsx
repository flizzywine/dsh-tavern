import React, { useState, type ComponentType, type ReactNode } from 'react'
import { Button, Icon, IconButton, PanelHeader, Text, Tooltip } from '@dsh-tavern/ui'

/** The host retains ownership of state, file inputs, actions and RPCs. */
function CardLibraryHeaderUi({ title, actions }: { title: string; actions: ReactNode }) {
  return <PanelHeader title={title} className="dsh-tavern-status-head">{actions}</PanelHeader>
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

export const CardLibrary = { CardLibraryHeaderUi, CardBatchToolbarUi, CardTextFoldUi }
