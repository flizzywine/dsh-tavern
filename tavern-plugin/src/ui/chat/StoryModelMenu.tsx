import React, { useEffect, useState } from 'react'
import { Dropdown } from '@dsh-tavern/ui'
import { command, errorText, type ChatHostAdapter } from './adapter'

type Model = { provider: string; model: string }
type Group = { provider: string; providerName?: string; models: { id: string; name?: string }[] }
const key = (item: Model) => JSON.stringify([item.provider, item.model])

export function StoryModelMenu({ api, sessionId, disabled, hidden, onBusy, onSettings, report }: {
  api: ChatHostAdapter
  sessionId: string
  disabled: boolean
  hidden: boolean
  onBusy: (busy: boolean) => void
  onSettings: () => void
  report: (message: string) => void
}) {
  const [selected, select] = useState<Model>()
  const [catalog, setCatalog] = useState<Group[]>([])
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (hidden || saving) return
    const controller = new AbortController()
    const { signal } = controller
    api.rpc('getStoryModel', {}, sessionId, { signal }).then(result => {
      if (!signal.aborted) select(result.selection)
    }).catch(() => {})
    if (open) api.rpc('getTavernModelCatalog', {}, sessionId, { signal }).then(result => {
      if (!signal.aborted) setCatalog(result.modelCatalog || [])
    }).catch(error => { if (!signal.aborted) report(errorText(error)) })
    return () => controller.abort()
  }, [api, sessionId, hidden, saving, open, report])
  const choices = catalog.flatMap(group => group.models.map(row => {
    const choice = { provider: group.provider, model: row.id }
    return { id: key(choice), label: row.name || row.id, description: group.providerName || group.provider, choice }
  }))
  const current = selected && key(selected)
  async function change(id: string) {
    if (id === 'settings') return onSettings()
    const next = choices.find(row => row.id === id)
    if (!next || disabled || saving || id === current) return
    onBusy(true)
    setSaving(true)
    try {
      const result = await command(api, sessionId, 'setStoryModel', next.choice)
      select(result.selection)
    } catch (error) {
      report(errorText(error))
    } finally {
      onBusy(false)
      setSaving(false)
    }
  }
  return <Dropdown size="sm" variant="ghost" side="top" align="end" aria-label="本局前台模型"
    className="dt-story-model" open={open && !hidden} onOpenChange={setOpen} disabled={saving}
    label={saving ? '切换中…' : choices.find(row => row.id === current)?.label || selected?.model || '模型'}
    selectedId={current} onSelect={id => void change(id)}
    items={[...choices.map(row => ({ ...row, disabled })), { id: 'settings', label: '模型与 API Key' }]} />
}
