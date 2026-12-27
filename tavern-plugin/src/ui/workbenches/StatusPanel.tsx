import React, { useEffect, type ReactNode, type RefObject } from 'react'
import {
  ActionInput, Alert, Badge, Button, Card, Dropdown, EmptyState, Icon, IconButton, Inline,
  List, ListItem, ListRow, PanelHeader, PanelPage, Section, Stack, Text,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

export type StatusEmptyProps = {
  title: string
  message: string
  retryLabel?: string
  onRetry?: () => void
}

export function StatusEmptyPanelUi({ title, message, retryLabel, onRetry }: StatusEmptyProps) {
  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader title={title} />
        <EmptyState
          compact
          title={message}
          action={onRetry && retryLabel ? <Button size="sm" onClick={onRetry}>{retryLabel}</Button> : undefined}
        />
      </PanelPage>
    </TavernUiRoot>
  )
}

export type StoryGraphStatusUiProps = {
  visitedCount: number
  totalStages: number
  nodeTitle: string
  isTerminal?: boolean
  trail: string
  worldbookSummary: string
  onOpen?: () => void
}

export function StoryGraphStatusUi(p: StoryGraphStatusUiProps) {
  return (
    <Section
      variant="plain"
      title={t('common.77141e85', '剧情图')}
      badge={<Badge size="sm">{t('statusPanel.e40fa759', `${p.visitedCount}/${p.totalStages} 阶段`, { p0: p.visitedCount, p1: p.totalStages })}</Badge>}
    >
      <Card padding="sm">
        <Stack gap={8}>
          <Inline justify="between" align="center" gap={8} wrap={false}>
            <Text variant="bodyStrong" truncate>
              {p.nodeTitle}
              {p.isTerminal ? t('common.c50a7be5', '（终局）') : ''}
            </Text>
            {p.onOpen ? (
              <Button size="sm" variant="secondary" onClick={p.onOpen}>
                {t('common.94a81bdc', '打开剧情图面板 ↗')}
              </Button>
            ) : null}
          </Inline>
          {p.trail ? (
            <Text variant="caption" tone="secondary">
              {t('common.e25bf060', '轨迹：')}{p.trail}
            </Text>
          ) : null}
          <Text variant="caption" tone="tertiary">{p.worldbookSummary}</Text>
        </Stack>
      </Card>
    </Section>
  )
}

export type StatusAlertEntry = {
  key: string
  tone: 'info' | 'warning' | 'error'
  text: string
  title?: string
  detail?: string
  action?: ReactNode
}

export type StatusGuideItem = {
  id?: string
  text: string
}

export type StatusPanelUiProps = {
  hasCardPath: boolean
  worldBookDisabled: boolean
  onOpenCard: () => void
  onOpenWorldBook: () => void
  resourceLinkError?: string
  backgroundWait?: ReactNode
  saveUpgrade?: ReactNode
  alerts: StatusAlertEntry[]
  cardAppDock?: ReactNode
  runtimeSlot?: ReactNode
  scriptSlot?: ReactNode
  storyGraphSlot?: ReactNode
  guides: StatusGuideItem[]
  guideDraft: string
  guideBusy: boolean
  guideError?: string
  guideNotice?: string
  guideInputRef: RefObject<HTMLInputElement | null>
  onGuideDraftChange: (value: string) => void
  onAddGuide: () => void
  onRemoveGuide: (guide: StatusGuideItem, index: number) => void
  onOpenGuideLibrary: () => void
  onSaveGuideLibrary: () => void
  pluginTasksSlot?: ReactNode
  pluginSectionsSlot?: ReactNode
  mvuSlot?: ReactNode
  running: boolean
  onFocusGuide: () => void
  onAdjustCardStyle: () => void
  onOpenPresets: () => void
  debugButton?: ReactNode
}

export function StatusPanelUi(p: StatusPanelUiProps) {
  useEffect(() => {
    function focus() {
      const node = p.guideInputRef.current
      if (node) {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' })
        node.focus({ preventScroll: true })
      }
    }
    window.addEventListener('dsh-fork-focus-guide', focus)
    return () => window.removeEventListener('dsh-fork-focus-guide', focus)
  }, [p.guideInputRef])

  return (
    <TavernUiRoot>
      <PanelPage className="dsh-tavern-status fork-status">
        <PanelHeader title={t('common.26b6ba8d', '酒馆状态')}>
          <Inline gap={4} wrap={false}>
            <Button size="sm" variant="secondary" disabled={!p.hasCardPath} onClick={p.onOpenCard}>
              {t('common.38ec06f9', '打开人物卡 ↗')}
            </Button>
            <Button size="sm" variant="secondary" disabled={p.worldBookDisabled} onClick={p.onOpenWorldBook}>
              {t('statusPanel.b75ed1c5', '打开世界书 ↗')}
            </Button>
          </Inline>
        </PanelHeader>

        {p.resourceLinkError ? (
          <Text role="status" variant="caption" tone="secondary">{p.resourceLinkError}</Text>
        ) : null}

        {p.backgroundWait}
        {p.saveUpgrade}

        {p.alerts.length > 0 ? (
          <Stack gap={8}>
            {p.alerts.map(item => (
              <Alert key={item.key} tone={item.tone} action={item.action}>
                <Stack gap={4}>
                  <span title={item.title}>{item.text}</span>
                  {item.detail ? <Text variant="caption" role="alert">{item.detail}</Text> : null}
                </Stack>
              </Alert>
            ))}
          </Stack>
        ) : null}

        {p.cardAppDock}

        {p.runtimeSlot ? <div className="fork-status-card">{p.runtimeSlot}</div> : null}

        {p.scriptSlot}
        {p.storyGraphSlot}

        <Section
          variant="plain"
          title="Guide"
          help={t('statusPanel.1cf4ff4c', 'Guide 会注入之后的正文、候选与变量结算')}
          badge={p.guides.length ? <Badge size="sm">{p.guides.length}</Badge> : undefined}
          action={
            <Dropdown
              iconOnly
              size="sm"
              variant="ghost"
              icon={<Icon name="more" />}
              label={t('statusPanel.guideActions', 'Guide 操作')}
              items={[
                { id: 'library', label: t('statusPanel.3c342613', '打开 Guide 库 ↗') },
                { id: 'save', label: t('statusPanel.f6e87aba', '保存到 Guide 库'), disabled: p.guideBusy || !p.guides.length },
              ]}
              onSelect={id => {
                if (id === 'library') p.onOpenGuideLibrary()
                else if (id === 'save') p.onSaveGuideLibrary()
              }}
            />
          }
        >
          <Stack gap={8}>
            {p.guides.length > 0 ? (
              <List>
                {p.guides.map((guide, index) => (
                  <ListRow key={guide.id || index}>
                    <ListItem as="div" compact title={guide.text}>
                      <IconButton
                        name="close"
                        size="sm"
                        variant="ghost"
                        label={t('statusPanel.88bb72e6', '删除这条指引')}
                        disabled={p.guideBusy}
                        onClick={() => p.onRemoveGuide(guide, index)}
                      />
                    </ListItem>
                  </ListRow>
                ))}
              </List>
            ) : null}

            {p.guideNotice ? (
              <Text role="status" variant="caption" tone="secondary">{p.guideNotice}</Text>
            ) : null}

            <ActionInput
              ref={p.guideInputRef}
              size="sm"
              label={t('statusPanel.1c50c143', '新 Guide 内容')}
              value={p.guideDraft}
              maxLength={2000}
              disabled={p.guideBusy}
              loading={p.guideBusy}
              enterKeyHint="done"
              placeholder={
                p.guides.length
                  ? t('statusPanel.14731a9c', '继续添加…')
                  : t('statusPanel.0fc6b81c', '写一条正文要求，例如：多写心理活动，对话不超过三句')
              }
              actionLabel={p.guideBusy ? t('statusPanel.af31a0f4', '添加中…') : t('common.94191ce2', '添加')}
              onChange={p.onGuideDraftChange}
              onAction={() => p.onAddGuide()}
            />

            {p.guideError ? <Alert tone="error" role="alert">{p.guideError}</Alert> : null}
          </Stack>
        </Section>

        {p.pluginTasksSlot}
        {p.pluginSectionsSlot}
        {p.mvuSlot}

        <Inline justify="between" align="center" gap={8}>
          <Dropdown
            label={t('statusPanel.94eeba03', '调整文风')}
            size="sm"
            variant="secondary"
            items={[
              { id: 'guide', label: t('statusPanel.c24870ee', '只改这一局'), description: t('common.e0e071b1', '写作指引') },
              { id: 'card', label: t('statusPanel.dd07134a', '改这张卡'), description: t('statusPanel.cf3c3008', '卡片助手'), disabled: p.running },
              { id: 'preset', label: t('statusPanel.dab18e6b', '换预设'), description: t('common.f1553bb2', '酒馆预设') },
            ]}
            onSelect={id => {
              if (id === 'guide') p.onFocusGuide()
              else if (id === 'card') p.onAdjustCardStyle()
              else if (id === 'preset') p.onOpenPresets()
            }}
          />
          {p.debugButton}
        </Inline>
      </PanelPage>
    </TavernUiRoot>
  )
}

export const StatusPanel = {
  StatusEmptyPanelUi,
  StoryGraphStatusUi,
  StatusPanelUi,
}
