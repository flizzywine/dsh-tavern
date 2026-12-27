import React, { useMemo, useState } from 'react'
import { Button, Dialog, Icon, Inline, Section, Stack, Tabs, Text } from '@dsh-tavern/ui'
import { CardHtmlFrame, type SlashExecutor } from './CardHtmlFrame.tsx'

export type StatusViewSpec = {
  viewId: string
  title?: string
  content: string
  targetTurn?: number
  sourcePartIndex?: number
  templateRevision?: string | number
}

export type CardAppSpec = {
  id: string
  title: string
  html?: string
  url?: string
  icon?: string
}

export function MobilePersistentStatusRuntime({
  sessionId,
  view,
  executeSlash,
  section = false,
}: {
  sessionId: string
  view?: {
    mode?: string
    tavernHelper?: unknown
    tavernStatusViews?: StatusViewSpec[]
  } | null
  executeSlash?: SlashExecutor
  section?: boolean
}) {
  const statuses = useMemo(
    () => (Array.isArray(view?.tavernStatusViews) ? view!.tavernStatusViews! : []),
    [view],
  )
  const [selected, setSelected] = useState('')
  if (!statuses.length) return null

  const active = statuses.some((item) => item.viewId === selected) ? selected : statuses[0].viewId
  const current = statuses.find((item) => item.viewId === active) || statuses[0]

  const content = (
    <Stack gap={8} data-persistent-status-runtime="true">
      {statuses.length > 1 && (
        <Tabs
          label="角色状态面板"
          size="sm"
          value={active}
          onValueChange={setSelected}
          items={statuses.map((item) => ({
            id: item.viewId,
            label: item.title || '角色状态',
          }))}
        />
      )}
      <CardHtmlFrame
        key={`${sessionId}:${current.viewId}:${current.templateRevision ?? ''}`}
        html={String(current.content || '')}
        title={current.title || '角色状态'}
        sessionId={sessionId}
        persistent
        minHeight={96}
        maxHeight={560}
        variables={(view as any)?.variables || (view as any)?.mvuVariables}
        executeSlash={executeSlash}
      />
    </Stack>
  )

  return section ? (
    <Section title="角色状态栏" variant="settings">
      {content}
    </Section>
  ) : (
    content
  )
}

export function MobileCardAppDock({
  sessionId,
  view,
  executeSlash,
}: {
  sessionId: string
  view?: {
    cardApps?: CardAppSpec[]
    phoneEnabled?: boolean
    phoneUrl?: string
  } | null
  executeSlash?: SlashExecutor
}) {
  const [activeApp, setActiveApp] = useState<CardAppSpec | null>(null)
  const apps = useMemo(() => {
    const list: CardAppSpec[] = Array.isArray(view?.cardApps) ? [...view!.cardApps!] : []
    if (view?.phoneEnabled && !list.some((a) => a.id === 'phone')) {
      list.unshift({
        id: 'phone',
        title: '仿真手机',
        url: view.phoneUrl || `/api/dsh-tavern/phone-view?sessionId=${encodeURIComponent(sessionId)}`,
      })
    }
    return list
  }, [view, sessionId])

  if (!apps.length) return null

  return (
    <Stack gap={8} data-card-app-dock="true">
      <Inline gap={8} wrap>
        {apps.map((app) => (
          <Button
            key={app.id}
            size="sm"
            variant="soft"
            icon={<Icon name="layers" size={14} />}
            onClick={() => setActiveApp(app)}
          >
            {app.title}
          </Button>
        ))}
      </Inline>
      {activeApp && (
        <Dialog
          open
          size="lg"
          title={activeApp.title}
          closeLabel="关闭"
          onClose={() => setActiveApp(null)}
        >
          {activeApp.html ? (
            <CardHtmlFrame
              html={activeApp.html}
              title={activeApp.title}
              sessionId={sessionId}
              persistent
              minHeight={360}
              maxHeight={680}
              executeSlash={executeSlash}
            />
          ) : activeApp.url ? (
            <iframe
              title={activeApp.title}
              src={activeApp.url}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              style={{ width: '100%', height: '72dvh', border: 0, display: 'block' }}
            />
          ) : (
            <Text tone="secondary">暂无可显示的应用内容。</Text>
          )}
        </Dialog>
      )}
    </Stack>
  )
}
