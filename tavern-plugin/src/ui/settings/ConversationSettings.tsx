import React, { type ReactNode } from 'react'
import {
  Alert, Badge, Button, Dropdown, EmptyState, HelpTip, Icon, IconButton, Inline,
  Grid, Input, PanelHeader, PanelPage, PanelSkeleton, Section, Select, SettingRow, Spinner, Stack, Switch, Text,
  registerIcons, type PanelSkeletonProps,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback
const helpLabel = (label: string) => t('common.b6f80951', label + '说明', { p0: label })
const sectionHelpLabel = (label: string) => t('common.9f615526', label + ' 说明', { p0: label })
const helpContent = (help: ReactNode) => React.isValidElement<{ children?: ReactNode }>(help) ? help.props.children : help

registerIcons({
  'conversation-chevron-right': 'M6 4l4 4-4 4',
  'conversation-stage': 'M2 2.5h12M3 2.5v11M13 2.5v11M3 2.5c0 3.5 2 5 4 5.5M13 2.5c0 3.5-2 5-4 5.5M2 13.5h12',
  'conversation-action': size => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 7h3m4 0h9M4 17h9m4 0h3" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></svg>,
})

function Group({ title, meta, help, foldKey, defaultFolded, action, className, children }: {
  title: string; meta?: string; help?: ReactNode; foldKey?: string; defaultFolded?: boolean
  action?: ReactNode; className?: string; children?: ReactNode
}) {
  const key = foldKey || title
  const read = () => { try { const value = JSON.parse(localStorage.getItem('dsh-tavern:stage-panel-folded') || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {} } catch { return {} } }
  const [open, setOpen] = React.useState(() => typeof read()[key] === 'boolean' ? !read()[key] : !defaultFolded)
  return <Section title={title} variant="settings" keepMounted help={help} helpLabel={sectionHelpLabel(title)} badge={meta}
    action={action} collapsible open={open} className={className} onOpenChange={next => {
      setOpen(next)
      try { localStorage.setItem('dsh-tavern:stage-panel-folded', JSON.stringify({ ...read(), [key]: !next })) } catch { /* storage is optional */ }
    }}>{children}</Section>
}

type FieldOption = { value: any; label: string; group?: string; note?: string; title?: string; disabled?: boolean }
type FieldProps = {
  kind?: 'menu' | 'text' | 'number'; label: string; controlLabel?: string; hideLabel?: boolean
  fullWidth?: boolean; secret?: boolean; unit?: string; integer?: boolean; announceValue?: boolean; className?: string
  value: any; options?: FieldOption[]; disabled?: boolean
  error?: string; help?: ReactNode; placeholder?: string; maxLength?: number; min?: number; max?: number; step?: number
  validate?: (value: any) => string; onCommit: (value: any) => void | Promise<void>
  numberProblem?: (value: string, props: any, label: string) => string
}
function Editable({ kind, label, value, error, validate, onCommit, numberProblem, ...props }: FieldProps) {
  const shown = (v: any) => v == null ? '' : String(v)
  const [draft, setDraft] = React.useState(shown(value))
  const [localError, setLocalError] = React.useState('')
  const last = React.useRef(shown(value)), focused = React.useRef(false), cancelled = React.useRef(false)
  const errorId = React.useId()
  React.useEffect(() => { const next = shown(value); if (next !== last.current) { last.current = next; if (!focused.current) { setDraft(next); setLocalError('') } } }, [value])
  const commit = () => {
    const text = draft.trim()
    if (text === last.current) { setDraft(text); setLocalError(''); return true }
    const next = kind === 'number' ? (text ? Number(text) : null) : text
    const problem = (kind === 'number' ? numberProblem?.(text, props, label) : '') || validate?.(next) || ''
    setLocalError(problem)
    if (problem) return false
    last.current = text; setDraft(text); void onCommit(next); return true
  }
  const problem = localError || error
  const input = <Input type={props.secret ? 'password' : 'text'} inputMode={kind === 'number' ? (props.integer ? 'numeric' : 'decimal') : undefined} aria-label={label}
    aria-invalid={problem ? true : undefined} aria-describedby={problem ? errorId : undefined}
    value={draft} placeholder={props.placeholder} maxLength={props.maxLength} disabled={props.disabled} spellCheck={false} autoComplete={props.secret ? "new-password" : "off"}
    onFocus={() => { focused.current = true }} onChange={event => { setDraft(event.target.value); setLocalError('') }}
    onBlur={() => { focused.current = false; if (cancelled.current) cancelled.current = false; else commit() }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Enter') { event.preventDefault(); if (commit()) event.currentTarget.blur() }
      else if (event.key === 'Escape' && (draft !== last.current || problem)) { event.preventDefault(); event.stopPropagation(); cancelled.current = true; setDraft(last.current); setLocalError(''); event.currentTarget.blur() }
      else if (kind === 'number' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault(); const number = Number(draft); if (!Number.isFinite(number)) return
        let next = number + (event.key === 'ArrowUp' ? 1 : -1) * (props.step || 1)
        if (props.min !== undefined) next = Math.max(props.min, next)
        if (props.max !== undefined) next = Math.min(props.max, next)
        setDraft(String(+next.toFixed(6))); setLocalError('')
      }
    }} />
  return <>
    {props.unit ? <Inline gap={8} wrap={false}>{input}<Text as="span" variant="caption" tone="secondary">{props.unit}</Text></Inline> : input}
    {problem ? <Text id={errorId} as="span" role="alert" tone="error">{problem}</Text> : null}
  </>
}
function Field({ kind, label, controlLabel, hideLabel, value, options = [], error, help, validate, onCommit, numberProblem, ...props }: FieldProps) {
  const name = controlLabel || label
  const selected = options.findIndex(option => Object.is(option.value, value))
  const control = kind === 'menu'
    ? <Select fullWidth={props.fullWidth || props.className === 'dsh-tavern-model-pick' || props.className === 'dsh-tavern-effort-pick'} label={name} className={props.className} aria-label={props.announceValue !== false ? name + '：' + (options[selected]?.label ?? '') : undefined} value={selected < 0 ? '' : String(selected)} options={options.map((option, index) => ({ value: String(index), label: option.label, group: option.group, description: option.note ?? option.title, disabled: option.disabled }))}
        disabled={props.disabled} placeholder={props.placeholder} onValueChange={index => { const option = options[Number(index)]; if (option) onCommit(option.value) }} />
    : <Editable {...props} label={name} value={value} kind={kind} error={error} validate={validate} onCommit={onCommit} numberProblem={numberProblem} />
  if (hideLabel) return control
  return <SettingRow title={label} layout={kind === 'text' && props.fullWidth ? 'vertical' : 'horizontal'} help={helpContent(help)} helpLabel={helpLabel(label)}>
    {control}{kind === 'menu' && error ? <Text as="span" role="alert" tone="error">{error}</Text> : null}
  </SettingRow>
}
export function SettingsFieldUi(props: FieldProps) {
  return <TavernUiRoot><Field {...props} announceValue /></TavernUiRoot>
}

function Row({ label, help, className, children }: { label: string; help?: ReactNode; className?: string; children?: ReactNode }) {
  return <SettingRow layout="vertical" title={label} help={helpContent(help)} helpLabel={helpLabel(label)} className={className}><Grid min={122} gap={8}>{children}</Grid></SettingRow>
}
function SwitchRow({ label, help, checked, disabled, onChange, status }: {
  label: string; help?: ReactNode; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void; status?: ReactNode
}) {
  return <div onClick={event => {
    const target = event.target as Element
    if (!disabled && event.currentTarget.contains(target) && !target.closest('button,a,input,label,[role=menu],[role=menuitem],[role=dialog]')) onChange(!checked)
  }}><SettingRow title={label} help={help} helpLabel={sectionHelpLabel(label)} disabled={disabled}>
    {status}<Switch label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </SettingRow></div>
}
function StageRow({ label, status, opening, openingLabel, openLabel, onOpen }: {
  label: string; status: string; opening: boolean; openingLabel: string; openLabel: string; onOpen: () => void
}) {
  return <div onClick={event => { const target = event.target as Element; if (event.currentTarget.contains(target) && !target.closest('button,a,input,label,[role=menu],[role=menuitem],[role=dialog]')) onOpen() }}><SettingRow title={label} leading={<Icon name="conversation-stage" />} className="is-openable">
    <Text as="span" className="dsh-session-stage-state">{opening ? <Spinner label={openingLabel} /> : status}</Text>
    <IconButton name="conversation-chevron-right" label={openLabel} title={openLabel} variant="ghost" className="ap-kind-jump" onClick={onOpen} />
  </SettingRow></div>
}
function Problem({ text, retry, retryLabel }: { text: string; retry?: () => void; retryLabel?: string }) {
  return <Alert tone="warning" role="alert" className="dsh-session-problem" action={retry ? <Button variant="ghost" onClick={retry}>{retryLabel}</Button> : undefined}>{text}</Alert>
}
function Empty({ text, noun, compact }: { text?: string; noun?: string; compact?: boolean }) {
  const word = noun || t('common.4e5f90ff', '条目')
  return <EmptyState compact={compact} title={text || t('inlineField.533ad213', '还没有' + word, { p0: word })} />
}
function ToolsMenu({ label, actionLabel, enableLabel, disableLabel, refreshLabel, disableEnable, disableDisable, disableRefresh, onEnable, onDisable, onRefresh }: {
  label: string; actionLabel: string; enableLabel: string; disableLabel: string; refreshLabel: string
  disableEnable: boolean; disableDisable: boolean; disableRefresh: boolean
  onEnable: () => void; onDisable: () => void; onRefresh: () => void
}) {
  return <Dropdown label={actionLabel} title={label} iconOnly icon={<Icon name="more" />} items={[
    { id: 'on', label: enableLabel, disabled: disableEnable }, { id: 'off', label: disableLabel, disabled: disableDisable },
    { id: 'reload', label: refreshLabel, disabled: disableRefresh },
  ]} onSelect={id => { if (id === 'on') onEnable(); else if (id === 'off') onDisable(); else if (id === 'reload') onRefresh() }} />
}
function RequestTools({ entries, scope, labels, empty, noTools, turnLabel }: {
  entries?: Array<{ scope: string; task: string; createdAt?: string | number; turn: number; names: string[] }>
  scope: string; labels: Record<string, string>; empty: string; noTools: string; turnLabel: (turn: number) => string
}) {
  const requests = (entries || []).filter(entry => entry.scope === scope)
  if (!requests.length) return <Empty text={empty} compact />
  return <Stack gap={8}>{requests.map(entry => <Stack key={entry.task} gap={4} className="dsh-session-request-tools">
    <Inline className="dsh-session-request-tools-head"><Text as="strong">{Object.hasOwn(labels, entry.task) ? labels[entry.task] : entry.task}</Text>
      {entry.createdAt ? <time dateTime={new Date(entry.createdAt).toISOString()}>{new Date(entry.createdAt).toLocaleString()}{entry.turn > 0 ? turnLabel(entry.turn) : ''}</time> : null}</Inline>
    {entry.names.length ? <ul>{entry.names.map(name => <li key={name}><Text as="code" variant="code">{name}</Text></li>)}</ul>
      : <Text as="p" className="dsh-session-request-tools-empty">{noTools}</Text>}
  </Stack>)}</Stack>
}
// The host supplies its tracked write and live view. The standalone reader
// supplies a conditional read and the same single-attempt command.
export function PlayerNameField({ name, error, pending, save }: {
  name: string
  error?: string
  pending?: boolean
  save: (value: string) => Promise<void>
}) {
  const label = t('common.f38de842', '玩家称呼')
  const fallback = t('common.5630b886', '你')
  const display = name === '你' ? fallback : name
  return <Field kind="text" label={label} value={display} maxLength={80}
    placeholder={name ? fallback : t('common.fcabadb2', '正在读取…')} disabled={pending || !name} error={error}
    help={t('conversationSettings.1a901f3a', '本局故事使用的称呼。人设管理中的绑定会填入人设名称。留空时使用「你」。')}
    onCommit={value => value === display ? undefined : save(value)} />
}

// Section(variant="settings") draws hairlines via `.group > * + *`; keep rows as direct children.
function Rows({ children }: { className?: string; children?: ReactNode }) {
  return <>{children}</>
}

const primitives = { Group, Field, PlayerNameField, Row, SwitchRow, StageRow, Problem, Empty, ToolsMenu, RequestTools, Help: HelpTip,
  Loading: PanelSkeleton, Rows, Button, Text, Badge }

type PageProps = {
  playable: boolean; regionLabel: string; emptyLabel: string; scope: string; scopeHelp: string; saveState: string; saveText: string
  templateLabel: string; templateAction: string; templateActionLabel: string; saveLabel: string; restoreLabel: string
  onSave: () => void; onRestore: () => void; error: string; notice: string; children?: ReactNode
}
export function ConversationSettingsUi({ playable, regionLabel, emptyLabel, scope, scopeHelp, saveState, saveText, templateLabel,
  templateAction, templateActionLabel, saveLabel, restoreLabel, onSave, onRestore, error, notice, children }: PageProps) {
  return <TavernUiRoot><PanelPage className="dsh-session-settings" role="region" aria-label={regionLabel}>
    {!playable ? <Empty text={emptyLabel} /> : <>
      <PanelHeader title={regionLabel} help={scope + "。" + scopeHelp} helpLabel={helpLabel(regionLabel)}>
        <Text as="span" tone="secondary" variant="caption" role="status" data-state={saveState}>{saveText}</Text>
        <Dropdown label={templateActionLabel || templateLabel} disabled={Boolean(templateAction)} items={[
          { id: 'save', label: saveLabel }, { id: 'restore', label: restoreLabel },
        ]} onSelect={id => { if (id === 'save') onSave(); else if (id === 'restore') onRestore() }} />
      </PanelHeader>
      {error ? <Problem text={error} /> : notice ? <Text as="p" role="status" tone="secondary" variant="caption">{notice}</Text> : null}
      {children}
    </>}
  </PanelPage></TavernUiRoot>
}
ConversationSettingsUi.primitives = primitives

export function ConversationSettingsLoadingUi(props: PanelSkeletonProps) { return <PanelSkeleton {...props} /> }
export function ConversationSettingsActionUi({ onOpen, label, title }: { onOpen: () => void; label: string; title: string }) {
  return <TavernUiRoot><Button className="dsh-tavern-btn dsh-tavern-header-settings" aria-label={label} title={title} onClick={onOpen}>
    <Icon name="conversation-action" size={18} /><Text as="span" className="dsh-tavern-header-action-label">{label}</Text>
  </Button></TavernUiRoot>
}
