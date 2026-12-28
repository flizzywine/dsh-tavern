import React from 'react'
import { Alert, DisclosureRow, Inline, Spinner, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
export type ChatCompactionPhase = 'running' | 'failed' | 'completed' | 'ended' | 'succeeded'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type CompactionCheckpointUiProps = {
  summary?: string
  label?: string
}

export function CompactionCheckpointUi({
  summary,
  label = t('turnActions.ed73856a', '已整理较早的剧情'),
}: CompactionCheckpointUiProps) {
  const [open, setOpen] = React.useState(false)

  if (!summary) {
    return (
      <TavernUiRoot>
        <div className="fork-compaction-line" data-fork-compaction="succeeded">
          <Text as="span" variant="caption" tone="secondary" className="fork-compaction-text">
            {label}
          </Text>
        </div>
      </TavernUiRoot>
    )
  }

  return (
    <TavernUiRoot>
      <div className="fork-compaction-result" data-fork-compaction="succeeded">
        <DisclosureRow label={label} open={open} onToggle={() => setOpen(v => !v)}>
          <div className="fork-compaction-summary">
            <Text variant="caption" tone="secondary">
              {summary}
            </Text>
          </div>
        </DisclosureRow>
      </div>
    </TavernUiRoot>
  )
}

export type ManualCompactionStatusUiProps = {
  phase: Exclude<ChatCompactionPhase, 'succeeded' | 'completed'>
  text: string
}

export function ManualCompactionStatusUi({ phase, text }: ManualCompactionStatusUiProps) {
  return (
    <TavernUiRoot>
      <div className="fork-compaction-line" role="status" data-fork-compaction={phase}>
        <Inline gap={8} align="center" className="fork-compaction-text">
          {phase === 'running' ? <Spinner size="sm" /> : null}
          <Text as="span" variant="caption" tone={phase === 'failed' ? 'error' : 'secondary'}>
            {text}
          </Text>
        </Inline>
      </div>
    </TavernUiRoot>
  )
}

export type CompactionStatusBannerUiProps = {
  phase: 'running' | 'failed' | 'completed'
  text: string
  dismissLabel?: string
  onDismiss?: () => void
}

export function CompactionStatusBannerUi({
  phase,
  text,
  dismissLabel = t('playControls.c168c9f3', '关闭这条提示'),
  onDismiss,
}: CompactionStatusBannerUiProps) {
  const tone = phase === 'failed' ? 'warning' : phase === 'completed' ? 'success' : 'info'
  return (
    <TavernUiRoot>
      <div
        className="fork-compaction-status"
        data-phase={phase}
        role={phase === 'failed' ? 'alert' : 'status'}
        aria-live={phase === 'failed' ? 'assertive' : 'polite'}
      >
        <Alert
          tone={tone}
          closable={phase !== 'running' && typeof onDismiss === 'function'}
          closeLabel={dismissLabel}
          onClose={onDismiss}
        >
          <Inline gap={8} align="center" wrap={false}>
            {phase === 'running' ? <Spinner size="sm" /> : null}
            <Text as="span" variant="caption" title={text}>
              {text}
            </Text>
          </Inline>
        </Alert>
      </div>
    </TavernUiRoot>
  )
}
