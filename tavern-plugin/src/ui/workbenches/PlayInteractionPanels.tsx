import React, { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Alert, Badge, Button, Card, DisclosureRow, Icon, Inline, Spinner, Stack, Text, Textarea } from '@dsh-tavern/ui'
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

export type CandidateChoiceBadge = {
  className: string
  label: string
}

export type CandidateChoiceItem = {
  index: number
  text: string
  type?: string
  actorAttr?: string
  isAdded: boolean
  badges: CandidateChoiceBadge[]
}

export type CandidateChoiceTab = {
  key: string
  kind: string
  label: string
  selected: boolean
  hasPicked: boolean
}

export type CandidateQuestionUiProps = {
  title: string
  summary?: string
  loading?: boolean
  expanded: boolean
  hasContent: boolean
  toggleLabel: string
  tablistLabel: string
  directMode: boolean
  tabs: CandidateChoiceTab[]
  items: CandidateChoiceItem[]
  onToggle: () => void
  onSelectTab: (key: string) => void
  onTabKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onPick: (index: number, event: MouseEvent<HTMLButtonElement>) => void
  pickTitle: (item: CandidateChoiceItem) => string
}

export function CandidateQuestionUi(p: CandidateQuestionUiProps) {
  return (
    <TavernUiRoot>
      <Card padding="none" className={'dsh-tavern-question dsh-tavern-candidate-question' + (p.expanded ? '' : ' collapsed')}>
        <div
          className="dsh-tavern-question-head"
          role="button"
          tabIndex={0}
          aria-expanded={p.expanded ? 'true' : 'false'}
          onClick={p.onToggle}
          onKeyDown={event => {
            if (event.target === event.currentTarget && !event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              p.onToggle()
            }
          }}
        >
          <Inline gap={8} align="center" wrap={false}>
            <Text variant="bodyStrong">{p.title}</Text>
            {p.loading ? <Spinner size="sm" /> : null}
            {p.summary ? <Text variant="caption" tone="secondary" className="dsh-tavern-question-sub">{p.summary}</Text> : null}
          </Inline>
          <Button
            size="sm"
            variant="ghost"
            className="dsh-tavern-question-close"
            title={p.toggleLabel}
            aria-label={p.toggleLabel}
            onClick={event => {
              event.stopPropagation()
              p.onToggle()
            }}
          >
            <Icon name={p.expanded ? 'up' : 'down'} size={14} className="dsh-tavern-question-chevron" />
          </Button>
        </div>

        {p.hasContent ? (
          <div className="dsh-tavern-question-collapse" aria-hidden={p.expanded ? undefined : 'true'}>
            <div className="dsh-tavern-question-collapse-inner">
              {p.tabs.length > 0 ? (
                <div
                  className="dsh-tavern-question-tabs"
                  role="tablist"
                  aria-label={p.tablistLabel}
                  onKeyDown={p.onTabKeyDown}
                >
                  {p.tabs.map(tab => (
                    <Button
                      key={tab.key}
                      size="sm"
                      variant={tab.selected ? 'soft' : 'ghost'}
                      role="tab"
                      data-tab={tab.key}
                      data-kind={tab.kind}
                      className={'dsh-tavern-question-tab' + (tab.selected ? ' active' : '') + (tab.hasPicked ? ' has-picked' : '')}
                      aria-selected={tab.selected ? 'true' : 'false'}
                      tabIndex={p.expanded && tab.selected ? 0 : -1}
                      onClick={() => p.onSelectTab(tab.key)}
                    >
                      <span className="dsh-tavern-question-tab-label">{tab.label}</span>
                      {tab.hasPicked ? <span className="dsh-tavern-question-tab-picked">✓</span> : null}
                    </Button>
                  ))}
                </div>
              ) : null}

              <div className="dsh-tavern-question-body">
                {p.items.map((item, visibleIndex) => (
                  <button
                    key={item.index}
                    type="button"
                    className={'dsh-tavern-question-option' + (item.isAdded ? ' selected' : '')}
                    data-type={item.type}
                    data-actor={item.actorAttr}
                    aria-pressed={item.isAdded}
                    tabIndex={p.expanded ? undefined : -1}
                    title={p.pickTitle(item)}
                    onClick={event => p.onPick(item.index, event)}
                  >
                    <span className="dsh-tavern-question-index" aria-hidden="true">
                      {item.isAdded ? '✓' : String(visibleIndex + 1)}
                    </span>
                    <span className="dsh-tavern-question-text">
                      {item.badges.length > 0 ? (
                        <span className="dsh-tavern-question-tags">
                          {item.badges.map((badge, badgeIndex) => (
                            <Badge key={badgeIndex} size="sm" className={badge.className}>{badge.label}</Badge>
                          ))}
                        </span>
                      ) : null}
                      <span>{item.text}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Card>
    </TavernUiRoot>
  )
}

export const PlayInteractionPanels = {
  CandidateErrorBannerUi,
  CandidateQuestionUi,
  PolishProgressUi,
  RegenGuideFormUi,
}
