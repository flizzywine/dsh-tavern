import React, { useState, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import { ActionDock, SelectionBar, Button, DisclosureRow, Icon, List, ListItem, ListRow, IconButton, MediaSummary, Stack, PanelHeader, PanelPage, SubpageHeader, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

/** Unified page shell for 人物卡库 so its margins, background, and scroll match every other sidebar tab. */
export function LibraryPage({ children, ...props }: ComponentProps<typeof PanelPage>) {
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
  selectedCount: number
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
  return <ActionDock label={props.label} notice={props.notice}>
    <SelectionBar count={props.selectedCount} label={props.count} clearLabel={props.label}>
      <IconButton name="close" label={props.exitLabel} size="sm" disabled={props.busy} onClick={props.onExit} />
      <Button variant="ghost" size="sm" disabled={props.selectDisabled} onClick={props.onSelect}>{props.selectLabel}</Button>
      {props.extra}
      <Button variant="ghost" size="sm" danger icon={<Icon name="trash" size={14} />} disabled={props.deleteDisabled} onClick={props.onDelete}>{props.deleteLabel}</Button>
    </SelectionBar>
  </ActionDock>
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
  return <DisclosureRow label={label} preview={preview} open={open}
    onToggle={() => { if (open) setEditing(false); onToggle() }}
    action={open && !editing && !disabled && <IconButton name="edit" label={editLabel} title={editTitle} tooltip={false} size="sm" onClick={() => setEditing(true)} />}>
    <Stack onBlur={event => { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setEditing(false), 0) }}>
      {editing ? <InlineField kind="text" multiline lines wide hideLabel label={label} value={value} autoEdit onCommit={onCommit} /> :
        <Text as="div" data-field-value="" preserveLines onDoubleClick={disabled ? undefined : () => setEditing(true)}>{value}</Text>}
    </Stack>
  </DisclosureRow>
}

type CardDetailHeaderProps = {
  title: string; pathLabel: string; coverUrl: string; settings: ReactNode
  counts: string[]; more?: ReactNode; onBack?: () => void; backLabel: string
  onRename?: () => void; renameLabel: string; busy: boolean
  previewLabel: string; onPreview: () => void; uploadLabel: string; onUpload?: () => void; uploading: boolean
  playLabel: string; onPlay: () => void
}

function CardDetailHeaderUi(p: CardDetailHeaderProps) {
  return <TavernUiRoot><Stack gap={12}>
    <SubpageHeader onBack={p.onBack} backLabel={p.backLabel} title={<span title={p.pathLabel}>{p.title}</span>}
      badge={p.onRename && <IconButton name="edit" label={p.renameLabel} size="sm" disabled={p.busy} onClick={p.onRename} />} actions={p.more} />
    <MediaSummary label={p.title} src={p.coverUrl} previewLabel={p.previewLabel} onPreview={p.onPreview}
      coverAction={p.onUpload && <IconButton name="upload" label={p.uploadLabel} loading={p.uploading} disabled={p.busy || p.uploading} onClick={p.onUpload} />}
      action={<Button block variant="primary" icon={<Icon name="play" />} disabled={p.busy} onClick={p.onPlay}>{p.playLabel}</Button>}>
      <Stack gap={8}>{p.settings}<Stack gap={4}>{p.counts.map(count => <Text key={count} variant="secondary" tone="secondary">{count}</Text>)}</Stack></Stack>
    </MediaSummary>
  </Stack></TavernUiRoot>
}

function CardDetailSectionsUi(p: { packs: { id: string; name: string; note: string; missing?: boolean }[]; label: string; missingLabel: string; openLabel: string; onOpen: (id: string) => void }) {
  return <TavernUiRoot><List aria-label={p.label}>{p.packs.map(pack =>
    <ListRow key={pack.id}>
      <ListItem compact title={pack.name} description={pack.note} disabled={pack.missing} leading={<Icon name="stage" />}
        aria-label={pack.name + ' · ' + (pack.missing ? p.missingLabel : p.openLabel)} onClick={() => p.onOpen(pack.id)} />
    </ListRow>)}</List></TavernUiRoot>
}

export const CardLibrary = { CardLibraryShellUi: LibraryPage, CardLibraryHeaderUi, CardBatchToolbarUi, CardTextFoldUi, CardDetailHeaderUi, CardDetailSectionsUi }
