import React, { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Alert, Button, Card, DisclosureRow, Inline, Spinner, Stack, Text, Textarea } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type CandidateErrorBannerUiProps = {
  message: string
  closeLabel: string
  onClose: () => void
}

export function CandidateErrorBannerUi({ message, closeLabel, onClose }: CandidateErrorBannerUiProps) {
  return (
    <TavernUiRoot>
      <Alert tone="warning" role="alert" closable closeLabel={closeLabel} onClose={onClose}>
        {message}
      </Alert>
    </TavernUiRoot>
  )
}

export type PolishEditEntry = {
  reason: string
  find?: string
  replace?: string
}

export function PolishProgressUi({ title, edits, deleteLabel }: { title: string; edits: PolishEditEntry[]; deleteLabel: string }) {
  const [openMap, setOpenMap] = useState<Record<number, boolean>>({})
  return (
    <TavernUiRoot>
      <Stack gap={8} role="status">
        <Text variant="caption" tone="secondary">{title}</Text>
        <Stack gap={4}>
          {edits.map((edit, index) => (
            <DisclosureRow
              key={index}
              label={`${index + 1}. ${edit.reason}`}
              open={!!openMap[index]}
              onToggle={() => setOpenMap(prev => ({ ...prev, [index]: !prev[index] }))}
            >
              <Stack gap={4}>
                {edit.find ? <Text variant="caption" tone="secondary"><del>{edit.find}</del></Text> : null}
                <Text variant="caption"><ins>{edit.replace || deleteLabel}</ins></Text>
              </Stack>
            </DisclosureRow>
          ))}
        </Stack>
      </Stack>
    </TavernUiRoot>
  )
}

export type RegenGuideFormUiProps = {
  title: string
  hint?: string
  loading?: string
  loadingExtra?: ReactNode
  error?: string
  value: string
  placeholder?: string
  shortcuts?: ReactNode
  extra?: ReactNode
  secondary?: { label: string; title?: string; disabled?: boolean; onClick: () => void } | null
  submitLabel: string
  onChange: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}

export function RegenGuideFormUi(p: RegenGuideFormUiProps) {
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      p.onSubmit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      p.onCancel()
    }
  }

  return (
    <TavernUiRoot>
      <Card padding="sm" className="dsh-tavern-question dsh-tavern-regen">
        <Stack gap={8}>
          <Inline justify="between" align="center" gap={8} wrap>
            <Text variant="bodyStrong">{p.title}</Text>
            {p.hint ? <Text variant="caption" tone="secondary" className="dsh-tavern-question-sub">{p.hint}</Text> : null}
          </Inline>

          {p.loading ? (
            <Stack gap={8}>
              <Inline gap={8} align="center" className="dsh-tavern-regen-loading">
                <Spinner size="sm" />
                <Text variant="caption" tone="secondary">{p.loading}</Text>
              </Inline>
              {p.loadingExtra}
            </Stack>
          ) : (
            <Stack gap={8}>
              {p.error ? <Alert tone="error" role="alert">{p.error}</Alert> : null}
              <Textarea
                className="dsh-tavern-regen-input"
                rows={2}
                autoSize
                autoFocus
                value={p.value}
                placeholder={p.placeholder}
                onChange={event => p.onChange(event.target.value)}
                onKeyDown={onKeyDown}
              />
              {p.extra}
              <Inline justify="between" align="center" gap={8} wrap>
                <div className="dsh-tavern-regen-examples">{p.shortcuts}</div>
                <Inline gap={4} wrap={false}>
                  <Button size="sm" variant="ghost" className="dsh-tavern-regen-cancel" onClick={p.onCancel}>
                    {t('common.4d0b4688', '取消')}
                  </Button>
                  {p.secondary ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="dsh-tavern-regen-cancel"
                      title={p.secondary.title}
                      disabled={p.secondary.disabled}
                      onClick={p.secondary.onClick}
                    >
                      {p.secondary.label}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="primary" className="dsh-tavern-regen-submit" onClick={p.onSubmit}>
                    {p.submitLabel}
                  </Button>
                </Inline>
              </Inline>
            </Stack>
          )}
        </Stack>
      </Card>
    </TavernUiRoot>
  )
}

export const PlayInteractionPanels = {
  CandidateErrorBannerUi,
  PolishProgressUi,
  RegenGuideFormUi,
}
