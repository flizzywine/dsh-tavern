import React, { forwardRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Alert, Badge, Button, Card, DisclosureRow, Icon, IconButton, Inline, Sheet, Spinner, Stack, Text, Textarea, useViewport } from '@dsh-tavern/ui'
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
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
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
  accessibleLabel?: string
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
  pickedCount?: number
  totalCount?: number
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
  tabsRef?: React.Ref<HTMLDivElement>
  bodyRef?: React.Ref<HTMLDivElement>
  slidingIndicator?: ReactNode
}

export function CandidateQuestionCardUi(p: CandidateQuestionUiProps) {
  const { isPhone } = useViewport()
  const pickedCount = p.pickedCount ?? 0
  const totalCount = p.totalCount ?? p.items.length
  const compactMeta =
    p.summary ||
    (isPhone && p.hasContent
      ? pickedCount > 0
        ? t('playInteractionPanels.pickedSummary', `已选 ${pickedCount} 项`)
        : `${totalCount} ${t('playInteractionPanels.choiceUnit', '个行动')}`
      : '')

  const choicesContent = (
    <>
      {p.tabs.length > 0 ? (
        <div
          ref={p.tabsRef}
          className="dsh-tavern-question-tabs"
          role="tablist"
          aria-label={p.tablistLabel}
          onKeyDown={p.onTabKeyDown}
        >
          {p.slidingIndicator}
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

      <div ref={p.bodyRef} className="dsh-tavern-question-body dt-chat-choice-body">
        {p.items.map((item, visibleIndex) => (
          <Button
            variant={item.isAdded ? "soft" : "ghost"}
            key={item.index}
            type="button"
            className={'dsh-tavern-question-option' + (item.isAdded ? ' selected' : '')}
            data-type={item.type}
            data-actor={item.actorAttr}
            aria-pressed={item.isAdded}
            aria-label={item.accessibleLabel}
            tabIndex={p.expanded ? undefined : -1}
            title={p.pickTitle(item)}
            onClick={event => p.onPick(item.index, event)}
          >
            <span className="dsh-tavern-question-index" aria-hidden="true">
              {item.isAdded ? '✓' : String(visibleIndex + 1)}
            </span>
            <span className="dsh-tavern-question-text dt-chat-choice-text">
              {item.badges.length > 0 ? (
                <span className="dsh-tavern-question-tags dt-chat-choice-tags">
                  {item.badges.map((badge, badgeIndex) => (
                    <Badge key={badgeIndex} size="sm" className={badge.className}>{badge.label}</Badge>
                  ))}
                </span>
              ) : null}
              <span>{item.text}</span>
            </span>
          </Button>
        ))}
      </div>
    </>
  )

  if (isPhone) {
    const sheetOpen = p.expanded && p.hasContent
    return (
      <>
        <Card padding="sm" className="dt-scope dsh-tavern-question dsh-tavern-candidate-question collapsed">
          <div
            className="dsh-tavern-question-head dt-chat-choice-head"
            role="button"
            tabIndex={0}
            aria-expanded={sheetOpen ? 'true' : 'false'}
            onClick={() => { if (p.hasContent) p.onToggle() }}
            onKeyDown={event => {
              if (p.hasContent && event.target === event.currentTarget && !event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault()
                p.onToggle()
              }
            }}
          >
            <Inline gap={8} align="center" wrap={false}>
              <Text variant="bodyStrong">{p.title}</Text>
              {p.loading ? <Spinner size="sm" /> : null}
              {compactMeta ? <Text variant="caption" tone="secondary" className="dsh-tavern-question-sub">{compactMeta}</Text> : null}
            </Inline>
            {p.hasContent ? (
              <IconButton
                name={sheetOpen ? "down" : "up"}
                label={p.toggleLabel}
                tooltip={false}
                size="sm"
                variant="ghost"
                className="dsh-tavern-question-close"
                title={p.toggleLabel}
                aria-label={p.toggleLabel}
                onClick={event => {
                  event.stopPropagation()
                  p.onToggle()
                }}
              />
            ) : null}
          </div>
        </Card>
        <Sheet
          open={sheetOpen}
          onClose={p.onToggle}
          side="bottom"
          title={p.title}
          description={p.summary || undefined}
          className="dt-scope dsh-tavern-candidate-sheet"
          footer={
            !p.directMode && pickedCount > 0 ? (
              <Inline justify="between" align="center" gap={8}>
                <Text variant="caption" tone="secondary">
                  {t('playInteractionPanels.pickedFooter', `已加入输入框（${pickedCount} 项）`)}
                </Text>
                <Button size="sm" variant="primary" onClick={p.onToggle}>
                  {t('common.done', '完成')}
                </Button>
              </Inline>
            ) : undefined
          }
        >
          {choicesContent}
        </Sheet>
      </>
    )
  }

  return (
      <Card padding="sm" className={'dt-scope dsh-tavern-question dsh-tavern-candidate-question' + (p.expanded ? '' : ' collapsed')}>
        <div
          className="dsh-tavern-question-head dt-chat-choice-head"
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
          <IconButton
            name={p.expanded ? "up" : "down"}
            label={p.toggleLabel}
            tooltip={false}
            size="sm"
            variant="ghost"
            className="dsh-tavern-question-close"
            title={p.toggleLabel}
            aria-label={p.toggleLabel}
            onClick={event => {
              event.stopPropagation()
              p.onToggle()
            }}
          />
        </div>

        {p.hasContent ? (
          <div className="dsh-tavern-question-collapse" aria-hidden={p.expanded ? undefined : 'true'}>
            <div className="dsh-tavern-question-collapse-inner">
              {choicesContent}
            </div>
          </div>
        ) : null}
      </Card>
  )
}


export const DockButtonUi = forwardRef<HTMLButtonElement, React.ComponentProps<typeof Button>>(function DockButtonUi(props, ref) {
  const action = (props as { 'data-fork-action'?: string })['data-fork-action']
  const name = action === 'regen' ? 'refresh' : action === 'choices' || action === 'choices-again' ? 'checklist' : null
  return <Button icon={name ? <Icon name={name} size={14} className="dsh-tavern-choice-icon" /> : undefined} {...props} className={["dt-scope", props.className].filter(Boolean).join(" ")} ref={ref} size="sm" variant="secondary" />
})

export function TurnRegenIconButtonUi({ busy, children: _children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return <IconButton {...props} className={["dt-scope", props.className].filter(Boolean).join(" ")} name="refresh" loading={busy} label={String(props['aria-label'] || '')} tooltip={false} size="sm" data-fork-action="regen" data-busy={busy || undefined} aria-busy={busy || undefined} />
}

export type BodyEditPanelUiProps = {
  label: string; subtitle?: string; error?: string; busy: boolean; mobile: boolean
  parts: { kind: string; text?: string }[]; texts: string[]
  closeLabel: string; cancelLabel: string; saveLabel: string; htmlLabel: string
  textLabel: (index: number) => string; onChange: (index: number, value: string) => void
  onClose: () => void; onSave: () => void
}
export function BodyEditPanelUi(p: BodyEditPanelUiProps) {
  let textIndex = 0
  return <Card padding="sm" className={'dt-scope dsh-tavern-question fork-body-edit' + (p.mobile ? ' dsh-body-edit-sheet' : '')} role={p.mobile ? 'dialog' : 'region'} aria-modal={p.mobile ? 'true' : undefined} aria-label={p.label}>
    <div className="dsh-tavern-question-head"><Text variant="bodyStrong">{p.label}</Text>{p.mobile ? <IconButton name="close" label={p.closeLabel} tooltip={false} size="sm" className="dsh-tavern-question-close" disabled={p.busy} onClick={p.onClose} /> : null}</div>
    {p.subtitle ? <Text variant="caption" tone="secondary" className="dsh-tavern-question-sub">{p.subtitle}</Text> : null}
    {p.error ? <Alert tone="error" role="alert">{p.error}</Alert> : null}
    <div className={'dsh-body-edit-body' + (p.texts.length > 1 ? ' is-multipart' : '')}>{p.parts.map((part, index) => {
      if (part.kind === 'html') return <Text key={index} variant="caption" tone="secondary" className="dsh-tavern-question-sub">{p.htmlLabel}</Text>
      if (part.kind !== 'text') return null
      const current = textIndex++; const lines = String(p.texts[current] ?? '').split('\n').length
      return <Textarea key={index} className="dsh-tavern-regen-input" aria-label={p.textLabel(current + 1)} rows={p.mobile ? Math.min(10, Math.max(4, lines)) : Math.min(60, Math.max(3, lines))} value={p.texts[current]} disabled={p.busy} onChange={event => p.onChange(current, event.target.value)} />
    })}</div>
    <div className="dsh-tavern-question-foot"><Button size="sm" variant="secondary" className="dsh-tavern-question-free" disabled={p.busy} onClick={p.onClose}>{p.cancelLabel}</Button><Button size="sm" variant="primary" className="dsh-tavern-question-primary" disabled={p.busy} onClick={p.onSave}>{p.saveLabel}</Button></div>
  </Card>
}

export const PlayInteractionPanels = {
  CandidateErrorBannerUi,
  CandidateQuestionCardUi,
  DockButtonUi,
  TurnRegenIconButtonUi,
  BodyEditPanelUi,
  PolishProgressUi,
  RegenGuideFormUi,
}
