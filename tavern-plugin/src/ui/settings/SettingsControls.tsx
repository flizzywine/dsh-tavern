import React, { type ReactNode } from 'react'
import { Badge, Card, Inline, Input, PanelHeader, SettingRow, Stack, Text } from '@dsh-tavern/ui'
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
}

export function TavernSettingRowUi({ title, help, helpLabel, note, noteRole, noteTone, className, children }: RowProps) {
  return <TavernUiRoot><SettingRow title={title} help={help} helpLabel={helpLabel} className={className}>
    {note ? <Text as="span" className="dsh-tavern-settings-note" role={noteRole === null ? undefined : noteRole || 'status'} data-tone={noteTone || undefined}>{note}</Text> : null}
    {children}
  </SettingRow></TavernUiRoot>
}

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

export const SettingsControls = {
  SettingsFieldUi, TavernSettingRowUi, TavernPluginsSettingsSectionUi, PluginInstallUi, PluginRowUi,
}
