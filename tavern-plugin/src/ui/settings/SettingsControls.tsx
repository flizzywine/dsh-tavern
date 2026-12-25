import React, { type ComponentType, type ReactNode } from 'react'
import { Button, SettingRow, Switch, Text } from '@dsh-tavern/ui'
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

// Transform only controls with a direct equivalent. InlineField and the region
// picker retain their own draft, validation, focus and keyboard behavior.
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
export const TavernUserPluginsSettingsUi = SettingsSurface
export const TavernPluginsSettingsSectionUi = SettingsSurface
export const DecisionEditorUi = SettingsSurface
export const DecisionModelsSectionUi = SettingsSurface
export const DecisionModelFieldUi = SettingsSurface
export const VertexRegionUi = SettingsSurface

// The coordinator exposes this object as tavernModernUi.settings.SettingsControls.
export const SettingsControls = {
  TavernSettingRowUi, ContextCompactionSettingsUi, TavernDefaultModelSettingUi,
  TavernModelSlotGroupsUi, PromptTemplateSettingsEntryUi, HeaderItemsSettingsUi,
  DebugSettingUi, TavernUserPluginsSettingsUi, TavernPluginsSettingsSectionUi, DecisionEditorUi,
  DecisionModelsSectionUi, DecisionModelFieldUi, VertexRegionUi,
}
