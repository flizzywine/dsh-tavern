import React, { type ComponentType, type ReactNode } from 'react'
import { Badge, Button, Card, Inline, Input, PanelHeader, SettingRow, Stack, Switch, Text } from '@dsh-tavern/ui'
import { SettingsFieldUi } from './ConversationSettings'
import { TavernUiRoot } from '../bridge.tsx'

type RowProps = {
  title: string
  help?: ReactNode
  helpLabel?: string
  note?: ReactNode
  noteRole?: string | null
  noteTone?: string
  className?: string
  children?: ReactNode
  switchType?: ComponentType<any>
}

type SurfaceProps = { children?: ReactNode; switchType?: ComponentType<any> }

// Preserve the controllers’ drafts and event handlers while adapting their action buttons.
function modernize(node: ReactNode, switchType?: ComponentType<any>): ReactNode {
  if (Array.isArray(node)) return node.map(child => modernize(child, switchType))
  if (!React.isValidElement<any>(node)) return node
  const props = node.props as Record<string, any>
  const children = props.children === undefined ? undefined : modernize(props.children, switchType)
  if (switchType && node.type === switchType && !props.bare) {
    return <Switch key={node.key ?? undefined} {...props} onCheckedChange={props.onChange} onChange={undefined} />
  }
  const className = typeof props.className === 'string' ? props.className : ''
  if (node.type === 'button' && /\b(?:dsh-tavern-btn|dsh-vertex-region-btn)\b/.test(className)) {
    return <Button key={node.key ?? undefined} {...props} variant={/\b(?:primary|is-primary)\b/.test(className) ? 'primary' : 'outline'} danger={/\bdanger\b/.test(className)}>{children}</Button>
  }
  if (props.children === undefined) return node
  return Array.isArray(children) ? React.cloneElement(node, undefined, ...children) : React.cloneElement(node, undefined, children)
}

export function TavernSettingRowUi({ title, help, helpLabel, note, noteRole, noteTone, className, children, switchType }: RowProps) {
  return <TavernUiRoot><SettingRow title={title} help={help} helpLabel={helpLabel} className={className}>
    {note ? <Text as="span" className="dsh-tavern-settings-note" role={noteRole === null ? undefined : noteRole || 'status'} data-tone={noteTone || undefined}>{note}</Text> : null}
    {modernize(children, switchType)}
  </SettingRow></TavernUiRoot>
}

function SettingsSurface({ children, switchType }: SurfaceProps) {
  return <TavernUiRoot>{modernize(children, switchType)}</TavernUiRoot>
}

export const ContextCompactionSettingsUi = SettingsSurface
export const TavernDefaultModelSettingUi = SettingsSurface
export const TavernModelSlotGroupsUi = SettingsSurface
export const PromptTemplateSettingsEntryUi = SettingsSurface
export const HeaderItemsSettingsUi = SettingsSurface
export const DebugSettingUi = SettingsSurface
function TavernPluginsSettingsSectionUi({ title, children }: { title: string; children: ReactNode }) {
  return <TavernUiRoot><Stack gap={12} padding={16}>
    <PanelHeader title={title} />
    {children}
  </Stack></TavernUiRoot>
}

function PluginInstallUi({ label, value, placeholder, disabled, onChange, children }: {
  label: string; value: string; placeholder: string; disabled: boolean; onChange: (text: string) => void; children: ReactNode
}) {
  return <Stack data-plugin-install="" gap={8}>
    <Input aria-label={label} value={value} placeholder={placeholder} disabled={disabled}
      onChange={event => onChange(event.target.value)} />
    <Inline gap={8} justify="end">{children}</Inline>
  </Stack>
}

function PluginRowUi({ icon, name, version, status, state, statusTitle, update, description, source, reason, error, children }: {
  icon: ReactNode; name: string; version?: string; status: string; state: string; statusTitle?: string; update?: ReactNode
  description?: string; source: string; reason?: string; error?: string; children: ReactNode
}) {
  return <Card data-plugin-row="" padding="sm"><Stack gap={8}>
    <Stack gap={4} data-plugin-copy="">
      <Inline gap={8} wrap={false}>{icon}<Stack grow gap={4}><Text variant="bodyStrong">{name}</Text></Stack>
        {version && <Text tone="secondary" variant="caption">{version}</Text>}
        <Badge title={statusTitle} tone={state === 'loaded' ? 'success' : state === 'failed' ? 'error' : 'neutral'}>{status}</Badge>
        {update}
      </Inline>
      {description && <Text>{description}</Text>}
      <Text variant="caption" tone="secondary">{source}</Text>
      {reason && <Text variant="caption" tone="secondary">{reason}</Text>}
      {error && <Text tone="error">{error}</Text>}
    </Stack>
    <Inline gap={8} wrap justify="end" data-plugin-actions="">{children}</Inline>
  </Stack></Card>
}
export const TavernUserPluginsSettingsUi = SettingsSurface
export const DecisionEditorUi = SettingsSurface
export const DecisionModelsSectionUi = SettingsSurface
export const DecisionModelFieldUi = SettingsSurface
export const VertexRegionUi = SettingsSurface

// The coordinator exposes this object as tavernModernUi.settings.SettingsControls.
export const SettingsControls = {
  SettingsFieldUi, PluginInstallUi, PluginRowUi,
  TavernSettingRowUi, ContextCompactionSettingsUi, TavernDefaultModelSettingUi,
  TavernModelSlotGroupsUi, PromptTemplateSettingsEntryUi, HeaderItemsSettingsUi,
  DebugSettingUi, TavernUserPluginsSettingsUi, TavernPluginsSettingsSectionUi, DecisionEditorUi,
  DecisionModelsSectionUi, DecisionModelFieldUi, VertexRegionUi,
}
