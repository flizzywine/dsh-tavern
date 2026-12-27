import React, { useMemo, useState } from 'react'
import { Badge, Button, Dialog, Inline, Stack, Text } from '@dsh-tavern/ui'
import { projectDisplayParts } from '../../../lib/domain/display-source.js'
import { resolveMediaUrl } from '../mobile/platform.ts'
import { CardHtmlFrame, type SlashExecutor } from './CardHtmlFrame.tsx'

export type ChatPluginMarker = {
  id?: string
  pattern?: RegExp
  match?: (text: string) => boolean
  render: (props: { text: string; sessionId: string; floorNo?: number }) => React.ReactNode
}

export type ChatPluginTurnView = {
  id: string
  key?: string
  render: (props: {
    sessionId: string
    gameId: string
    floorNo?: number
    messageUid?: string
    text: string
    role: string
  }) => React.ReactNode
}

export type ChatPluginMediaRenderer = {
  kind: string
  render: (props: { item: any; sessionId: string; floorNo?: number }) => React.ReactNode
}

export type ChatPluginExtensions = {
  turnViews?: () => ChatPluginTurnView[]
  markers?: () => ChatPluginMarker[]
  mediaRenderers?: () => Map<string, ChatPluginMediaRenderer>
  variableReceiptSummaries?: (sessionId: string) => Array<{
    id?: string
    label: string
    detail?: string
    tone?: 'neutral' | 'success' | 'warning' | 'error'
  }>
  subscribe?: (listener: () => void) => () => void
}

export type StoryRowLike = {
  absoluteIndex: number
  messageUid?: string
  floorNo?: number
  text: string
  projection?: {
    mode?: string
    parts?: Array<{ kind: string; text?: string; html?: string; media?: any }>
  }
  message: {
    role: string
    text?: string
    greeting?: boolean
    placeholder?: boolean
    name?: string
    media?: any[]
    receipts?: Array<{ label: string; detail?: string }>
  }
}

function renderBasicMarkdown(text: string): React.ReactNode {
  const blocks = text.split(/\n{2,}/)
  return blocks.map((block, idx) => {
    const trimmed = block.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('> ')) {
      return (
        <blockquote key={idx}>
          {trimmed.replace(/^>\s?/gm, '')}
        </blockquote>
      )
    }
    const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed)
    if (imgMatch && /^(\/|https?:\/\/|data:image\/)/i.test(imgMatch[2])) {
      return (
        <img
          key={idx}
          src={resolveMediaUrl(imgMatch[2])}
          alt={imgMatch[1] || '配图'}
          loading="lazy"
        />
      )
    }
    return <p key={idx}>{trimmed}</p>
  })
}

export function StoryTurnBody({
  row,
  sessionId,
  markdown,
  extensions,
  variables,
  executeSlash,
}: {
  row: StoryRowLike
  sessionId: string
  markdown?: (text: string) => React.ReactNode
  extensions?: ChatPluginExtensions
  variables?: Record<string, unknown>
  executeSlash?: SlashExecutor
}) {
  const [receiptOpen, setReceiptOpen] = useState(false)
  const player = row.message.role === 'user'

  const parts = useMemo(() => {
    if (player) return [{ kind: 'markdown', text: row.text }]
    const projected = row.projection?.parts
    if (Array.isArray(projected) && projected.length) return projected
    if (['html', 'rich'].includes(row.projection?.mode || '') || /<(div|style|script|table|details|iframe)\b/i.test(row.text)) {
      return projectDisplayParts(row.text).parts
    }
    return [{ kind: 'markdown', text: row.text }]
  }, [player, row.projection, row.text])

  const turnViews = !player && extensions?.turnViews ? extensions.turnViews() : []
  const mediaRenderers = !player && extensions?.mediaRenderers ? extensions.mediaRenderers() : undefined
  const receipts = !player && extensions?.variableReceiptSummaries
    ? extensions.variableReceiptSummaries(sessionId)
    : []

  return (
    <article
      data-index={row.absoluteIndex}
      data-player={player || undefined}
      data-floor={row.floorNo || undefined}
    >
      {!player && row.floorNo ? (
        <Inline justify="between" gap={8}>
          <Text as="small" variant="caption" tone="secondary">
            第 {row.floorNo} 楼
          </Text>
          {receipts.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setReceiptOpen(true)}>
              变量回执 ({receipts.length})
            </Button>
          )}
        </Inline>
      ) : null}

      {player ? (
        row.text
      ) : (
        <Stack gap={8}>
          {parts.map((part, idx) => {
            if (part.kind === 'html') {
              const html = String(('html' in part ? part.html : undefined) ?? part.text ?? '')
              if (!html.trim()) return null
              return (
                <CardHtmlFrame
                  key={`html-${idx}`}
                  html={html}
                  title={row.floorNo ? `第 ${row.floorNo} 楼互动卡片` : '互动卡片'}
                  sessionId={sessionId}
                  variables={variables}
                  executeSlash={executeSlash}
                />
              )
            }
            // An unresolved status slot belongs to the card runtime, never the prose.
            const text = String(part.text ?? '').replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '')
            if (!text.trim()) return null
            return (
              <div className="dt-prose" key={`md-${idx}`}>
                {markdown ? markdown(text) : renderBasicMarkdown(text)}
              </div>
            )
          })}

          {Array.isArray(row.message.media) && row.message.media.length > 0 && (
            <Stack gap={8}>
              {row.message.media.map((item, idx) => {
                const custom = item?.kind && mediaRenderers?.get(item.kind)
                if (custom) {
                  return (
                    <React.Fragment key={`media-${idx}`}>
                      {custom.render({ item, sessionId, floorNo: row.floorNo })}
                    </React.Fragment>
                  )
                }
                if (item?.url && (item.kind === 'image' || /^image\//i.test(item.mime || ''))) {
                  return (
                    <img
                      key={`media-${idx}`}
                      src={resolveMediaUrl(item.url)}
                      alt={item.alt || item.label || '配图'}
                      loading="lazy"
                    />
                  )
                }
                if (item?.url && (item.kind === 'audio' || /^audio\//i.test(item.mime || ''))) {
                  return <audio key={`media-${idx}`} controls src={resolveMediaUrl(item.url)} />
                }
                return null
              })}
            </Stack>
          )}

          {turnViews.map((tv) => (
            <React.Fragment key={tv.key ?? tv.id}>
              {tv.render({
                sessionId,
                gameId: sessionId,
                floorNo: row.floorNo,
                messageUid: row.messageUid,
                text: row.text,
                role: row.message.role,
              })}
            </React.Fragment>
          ))}
        </Stack>
      )}

      {receiptOpen && (
        <Dialog
          open
          title="变量回执"
          closeLabel="关闭"
          onClose={() => setReceiptOpen(false)}
        >
          <Stack gap={8}>
            {receipts.map((item, i) => (
              <Stack key={item.id || i} gap={4}>
                <Inline gap={8}>
                  <Badge tone={item.tone || 'neutral'}>{item.label}</Badge>
                </Inline>
                {item.detail && (
                  <Text variant="caption" tone="secondary">
                    {item.detail}
                  </Text>
                )}
              </Stack>
            ))}
          </Stack>
        </Dialog>
      )}
    </article>
  )
}
