import React, { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import {
  Button, Dropdown, Icon, Inline, InlineEdit, Input, Section, Select, SettingRow,
  SubpageHeader, Switch, Text, getOverlayCount,
  type SelectOption,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

// The host keeps ownership of settings state, RPCs, and injected legacy components.
const helpLabelFor = (label: string) => (globalThis as any).__dshTavernT
  ? (globalThis as any).__dshTavernT('common.b6f80951', { p0: label }) : label + '说明' 
type RowProps = {
  title: string
  help?: ReactNode
  helpLabel?: string
  note?: ReactNode
  noteRole?: string | null
  noteTone?: string
  className?: string
  children?: ReactNode
}
function Row({ title, help, helpLabel, note, noteRole, noteTone, className, children }: RowProps) {
  return <SettingRow title={title} help={help} helpLabel={helpLabel || helpLabelFor(title)} className={className}>
    {note ? <Text as="span" role={noteRole === null ? undefined : noteRole || 'status'} tone={noteTone === 'warn' ? 'warning' : 'secondary'}>{note}</Text> : null}
    {children}
  </SettingRow>
}

type FieldProps = {
  kind?: 'menu' | 'text' | 'number'
  label?: string
  value: string | number
  options?: SelectOption[]
  onCommit: (value: any) => void
  disabled?: boolean
  maxLength?: number
  placeholder?: string
  min?: number
  max?: number
  integer?: boolean
  numberProblem?: (value: string, props: any, label: string) => string
  unit?: string
  autoEdit?: boolean
  className?: string
  validate?: (value: string) => string | undefined
}
function DirectTextInput({ value, onCommit, label, disabled, maxLength, placeholder, className }: FieldProps) {
  const [draft, setDraft] = useState(String(value ?? ''))
  useEffect(() => { setDraft(String(value ?? '')) }, [value])
  const commit = () => {
    const next = draft.trim()
    if (next !== String(value ?? '')) onCommit(next)
  }
  return <Input
    size="sm"
    aria-label={label}
    value={draft}
    disabled={disabled}
    maxLength={maxLength}
    placeholder={placeholder}
    className={className}
    style={{ width: '148px' }}
    onChange={event => setDraft(event.target.value)}
    onBlur={commit}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); commit() }
      else if (event.key === 'Escape') { event.preventDefault(); setDraft(String(value ?? '')) }
    }}
  />
}

function Field({ kind, options = [], onCommit, integer, numberProblem, ...props }: FieldProps) {
  if (kind === 'menu') {
    const valStr = String(props.value ?? '')
    const matched = options.find((opt) => (typeof opt === 'string' ? opt === valStr : (opt.id ?? opt.value) === valStr))
    const currentLabel = typeof matched === 'string' ? matched : matched?.label ?? valStr
    const fullAriaLabel = props.label ? `${props.label}：${currentLabel}` : undefined
    return <Select label={props.label} aria-label={fullAriaLabel} value={valStr} options={options} disabled={props.disabled} onValueChange={onCommit} />
  }
  if (kind === 'text' && !props.autoEdit) {
    return <DirectTextInput kind={kind} onCommit={onCommit} {...props} />
  }
  return <InlineEdit {...props} kind={kind === 'number' ? 'number' : 'text'}
    validate={value => {
      const error = props.validate?.(value)
      if (error) return error
      if (kind === 'number') {
        const problem = numberProblem?.(value.trim(), { ...props, integer }, props.label || '')
        if (problem) return problem
      }
      return undefined
    }}
    onCommit={value => { const next = value.trim(); if (next !== String(props.value)) onCommit(kind === 'number' ? Number(next) : next) }} />
}

export function ConversationStorageConversionUi({ title, help, notice, busy, onConvert, upgradeLabel, revertLabel }: {
  title: string; help: string; notice: string; busy: boolean; onConvert: (format: number) => void; upgradeLabel: string; revertLabel: string
}) {
  return <Row title={title} help={help} note={notice}><Inline gap={8}>
    <Button size="sm" type="button" disabled={busy} onClick={() => onConvert(3)}>{upgradeLabel}</Button>
    <Button size="sm" type="button" disabled={busy} onClick={() => onConvert(2)}>{revertLabel}</Button>
  </Inline></Row>
}

export function GlobalPlayDefaultsUi({ basicTitle, featureTitle, basic, features, message, loading }: {
  basicTitle: string; featureTitle: string; basic: ReactNode; features: ReactNode; message: string; loading: boolean
}) {
  const subhead: React.CSSProperties = {
    padding: '10px 0 4px',
    fontSize: 'var(--dsh-ui-fs-xs)',
    fontWeight: 600,
    color: 'var(--dsh-ui-text-muted)',
    borderTop: 0,
  }
  return <div className="dsh-tavern-global-defaults" aria-busy={loading || undefined} style={{ borderTop: 0 }}>
    <section aria-label={basicTitle}>
      <div style={subhead}>{basicTitle}</div>
      {React.Children.toArray(basic)}
    </section>
    <section aria-label={featureTitle} style={{ borderTop: 'var(--dsh-ui-hairline) solid var(--dsh-ui-border)' }}>
      <div style={{ ...subhead, paddingTop: 12 }}>{featureTitle}</div>
      {React.Children.toArray(features)}
    </section>
    {message ? <Text as="p" role="status">{message}</Text> : null}
  </div>
}

type Use = { key: string; label: string; kind?: string; initialEffort?: unknown; follow?: string }
type Profile = { id: string; name: string; models: Record<string, any> }
type Catalog = Array<{ provider: string; providerName?: string; models: Array<{ id: string; name?: string }> }>
export function ModelProfileEditorUi({ profile, named, rest, catalogOf, modelOptions, fresh, notice, onName, onUse, onApply, onDelete, onBack, ModelSetting }: {
  profile: Profile; named: Use[]; rest: Use[]; catalogOf: (use: Use) => Catalog; modelOptions: (use: Use) => SelectOption[];
  fresh: boolean; notice?: { tone?: string; text: string } | null; onName: (name: string) => void;
  onUse: (key: string, value: any) => void; onApply: () => void; onDelete: () => void; onBack: () => void;
  ModelSetting: ComponentType<any>
}) {
  return <>
    <SubpageHeader onBack={onBack} backLabel={(globalThis as any).__dshTavernT
      ? (globalThis as any).__dshTavernT('assetPackUi.7329a389', { p0: 'DSH Tavern' }) : '返回DSH Tavern'}
      title={<InlineEdit label="名称" value={profile.name} maxLength={40} autoEdit={fresh} className="dsh-tavern-profile-name"
        validate={value => value.trim() ? undefined : '名称不能为空'} onCommit={name => onName(name.trim())} />}
      actions={<Inline gap={8}>
        {notice ? <Text as="span" role={notice.tone === 'alert' ? 'alert' : 'status'} tone={notice.tone === 'alert' ? 'warning' : 'secondary'}>{notice.text}</Text> : null}
        <Button type="button" disabled={!named.length} onClick={onApply}>应用</Button>
        <Dropdown label="更多" iconOnly icon="⋯" data-profile-more="true" items={[{ id: 'delete', label: '删除…', danger: true }]} onSelect={onDelete} />
      </Inline>} />
    <div className="dsh-tavern-settings-section dsh-tavern-global-settings">
      <Section title="" variant="settings">
        {named.map(use => <ModelSetting key={use.key} label={use.label} title={use.label} kind={use.kind} initialEffort={use.initialEffort}
          modeOptions={[{ value: 'keep', label: '从方案中去掉' }, ...(use.follow ? [{ value: 'follow', label: use.follow }] : [])]}
          selection={profile.models[use.key] === null ? 'follow' : profile.models[use.key]} catalog={catalogOf(use)} onChange={(value: any) => onUse(use.key, value)} />)}
        {rest.length ? <Inline gap={8} className="fork-inline-adds dsh-tavern-profile-adds">{rest.map(use =>
          <Select key={use.key} aria-label={'添加' + use.label} title={'添加' + use.label} value="" placeholder={'＋ ' + use.label} options={modelOptions(use)} searchable
            onValueChange={value => onUse(use.key, value === 'follow' ? 'follow' : JSON.parse(value))} />)}</Inline> : null}
      </Section>
    </div>
  </>
}

function Group({ title, help, status, children }: { title: string; help?: ReactNode; status?: ReactNode; children?: ReactNode }) {
  return <Section title={title} help={help || undefined} helpLabel={helpLabelFor(title)} action={status} variant="settings">{children}</Section>
}
function ProfileRow({ profile, disabled, onOpen, onApply }: { profile: Profile; disabled: boolean; onOpen: () => void; onApply: () => void }) {
  return <div className="dsh-tavern-settings-row dsh-tavern-profile-row" onClick={event => { if (!(event.target as Element).closest('button')) onOpen() }}>
    <Button type="button" variant="ghost" className="dsh-tavern-profile-open" data-profile={profile.id}
      aria-label={'打开「' + profile.name + '」'} onClick={onOpen}><span className="dsh-tavern-settings-title">{profile.name}</span><Icon name="right" /></Button>
    <Button type="button" variant="ghost" className="dsh-tavern-text-btn" aria-label={'应用「' + profile.name + '」'}
      disabled={disabled || !Object.keys(profile.models).length} onClick={onApply}>应用</Button>
  </div>
}
function ProfileAdd({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return <div className="dsh-tavern-profile-add-row" style={{ padding: '8px 0' }}><Button type="button" variant="outline" size="sm" className="fork-inline-add-field dsh-tavern-profile-add"
    style={{ width: 28, height: 28, padding: 0, borderRadius: 999 }}
    aria-label="添加模型方案" title="添加模型方案" disabled={disabled} onClick={onClick}><Icon name="plus" /></Button></div>
}

const CompactButton = (props: React.ComponentProps<typeof Button>) => <Button size="sm" {...props} />
const primitives = { Row, Field, Switch, Button: CompactButton, Group, ProfileRow, ProfileAdd, ConversationStorageConversionUi, GlobalPlayDefaultsUi, ModelProfileEditorUi, getOverlayCount }
export function TavernSettingsSectionUi({ Legacy, ...props }: { Legacy: ComponentType<any>; [key: string]: any }) {
  return <TavernUiRoot><Legacy {...props} modern={primitives} /></TavernUiRoot>
}
export const GlobalSettings = TavernSettingsSectionUi
