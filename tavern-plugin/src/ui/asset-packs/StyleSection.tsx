import React from 'react'
import { Alert, Button, Dialog, Icon, Inline, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export function PackGenStyleUsesModalUi(p: {
  title: string
  loading?: React.ReactNode
  rows?: React.ReactNode
  error?: string
  onClose: () => void
}) {
  return (
    <TavernUiRoot>
      <Dialog
        open
        onClose={p.onClose}
        title={p.title}
        size="md"
        className="ap-style-uses-modal"
      >
        <Stack gap={12}>
          {p.rows || p.loading}
          {p.error ? <Alert tone="error" role="alert">{p.error}</Alert> : null}
        </Stack>
      </Dialog>
    </TavernUiRoot>
  )
}

export function GenStyleLineUi(p: {
  className?: string
  label?: string
  picker: React.ReactNode
}) {
  return (
    <TavernUiRoot>
      <div className={'ap-style-line' + (p.className ? ' ' + p.className : '')}>
        <span className="ap-style-line-key">{p.label || t('assetPackStyleUi.9a534147', '画风')}</span>
        {p.picker}
      </div>
    </TavernUiRoot>
  )
}

export function CardGenStyleBodyUi(p: {
  busy: boolean
  notice: string
  error?: React.ReactNode
  grid: React.ReactNode
  ownModal?: React.ReactNode
}) {
  return (
    <TavernUiRoot>
      <div className="ap-my-style" aria-busy={p.busy || undefined}>
        <Stack gap={8}>
          {p.grid}
          {p.notice ? (
            <Text as="p" variant="caption" tone="secondary" className="ap-my-style-note" role="status">
              {p.notice}
            </Text>
          ) : (
            <p className="ap-my-style-note" role="status" />
          )}
          {p.error}
          {p.ownModal}
        </Stack>
      </div>
    </TavernUiRoot>
  )
}

export function CardGenStyleResetButtonUi(p: {
  disabled: boolean
  onReset: () => void
}) {
  return (
    <TavernUiRoot>
      <Button
        size="sm"
        variant="ghost"
        className="ap-icon-button ap-kit-button"
        aria-label="全部用回卡片内置"
        title="全部用回卡片内置"
        disabled={p.disabled}
        onClick={p.onReset}
      >
        <Icon name="refresh" size={14} />
      </Button>
    </TavernUiRoot>
  )
}
