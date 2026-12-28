import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Button, Dialog, Inline, Stack, Text } from '@dsh-tavern/ui'
import { projectDisplayParts } from '../../../lib/domain/display-source.js'
import { resolveMediaUrl } from '../mobile/platform.ts'
import { renderStoryMarkdown } from './StoryMarkdown'
import { CardHtmlFrame, type SlashExecutor } from './CardHtmlFrame.tsx'
import type {
  ChatPluginExtensions,
  ChatPluginMarker,
  ChatPluginMediaRenderer,
  ChatPluginTurnView,
  StoryRowLike,
} from './adapter.ts'

export type {
  ChatPluginExtensions,
  ChatPluginMarker,
  ChatPluginMediaRenderer,
  ChatPluginTurnView,
  StoryRowLike,
}

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

export type StoryReasoningBoxProps = {
  text: string
  live?: boolean
}

/**
 * Shared collapsible reasoning box with streaming auto-scroll-to-bottom
 * (pauses when the user scrolls up, resumes when scrolled back near bottom).
 */
export function StoryReasoningBox({ text, live = false }: StoryReasoningBoxProps) {
  const active = live === true
  const displayText = String(text || '')
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const scrollStateRef = useRef<{
    pinned: boolean
    prevActive: boolean
    lastTop: number
    programmaticTop: number | null
  }>({
    pinned: true,
    prevActive: active,
    lastTop: 0,
    programmaticTop: null,
  })

  const syncToBottom = useCallback(() => {
    const pre = preRef.current
    const details = detailsRef.current
    if (!pre || !active || !scrollStateRef.current.pinned) return
    if (details && details.open === false) return
    const floor = Math.max(0, pre.scrollHeight - pre.clientHeight)
    if (floor <= 0) {
      scrollStateRef.current.lastTop = pre.scrollTop
      return
    }
    if (floor - pre.scrollTop > 1) {
      pre.scrollTop = floor
      const actual = pre.scrollTop
      scrollStateRef.current.programmaticTop = actual
      scrollStateRef.current.lastTop = actual
    }
  }, [active])

  useEffect(() => {
    const state = scrollStateRef.current
    if (active && !state.prevActive) state.pinned = true
    state.prevActive = active
    if (!displayText) return
    syncToBottom()
  }, [active, displayText, syncToBottom])

  const onScroll = useCallback((event: React.UIEvent<HTMLPreElement>) => {
    const el = event.currentTarget
    if (!el) return
    const state = scrollStateRef.current
    const top = el.scrollTop
    const floor = Math.max(0, el.scrollHeight - el.clientHeight)
    if (floor - top <= 16) {
      state.pinned = true
    } else if (state.programmaticTop !== null && Math.abs(top - state.programmaticTop) <= 1) {
      // Ignore synthetic scroll triggered by programmatic scrollTop update.
    } else if (top < state.lastTop - 1 || state.programmaticTop === null) {
      state.pinned = false
    }
    state.programmaticTop = null
    state.lastTop = top
  }, [])

  const onToggle = useCallback(
    (event: React.SyntheticEvent<HTMLDetailsElement>) => {
      if (event.currentTarget.open && active && scrollStateRef.current.pinned) {
        syncToBottom()
      }
    },
    [active, syncToBottom],
  )

  if (!displayText) return null
  return (
    <details
      ref={detailsRef}
      className="dsh-tavern-assistant-reasoning dsh-tavern-stream-reasoning"
      open={active}
      onToggle={onToggle}
    >
      <summary>
        {active ? t('common.29653ff3', '思考中…') : t('common.bcc347f5', '思考过程')}
      </summary>
      <pre ref={preRef} onScroll={onScroll}>
        {displayText}
      </pre>
    </details>
  )
}

export type StoryToolCallEntry = {
  id: string
  name: string
  status?: string
  arguments?: string
  result?: string
}

export type StoryToolCallsViewProps = {
  calls: StoryToolCallEntry[]
  maskResult?: (call: StoryToolCallEntry) => string | undefined
}

/**
 * Shared collapsible tool-call trace view for story turns.
 */
export function StoryToolCallsView({ calls, maskResult }: StoryToolCallsViewProps) {
  if (!calls.length) return null
  return (
    <details className="dsh-tavern-assistant-reasoning dsh-tavern-story-tools">
      <summary>
        {t('storyTranscriptList.02c76f4b', `工作过程 · ${calls.length} 次工具调用`, { p0: calls.length })}
      </summary>
      <ol>
        {calls.map((call) => {
          const resultText = maskResult ? maskResult(call) : call.result
          const statusTone =
            call.status === 'error' ? 'error' : call.status === 'success' ? 'success' : 'neutral'
          const statusLabel =
            call.status === 'error'
              ? t('common.3e3c8068', '失败')
              : call.status === 'success'
                ? t('common.33246f6a', '完成')
                : t('storyTranscriptList.79fb1033', '未返回结果')
          return (
            <li key={call.id}>
              <Stack gap={4}>
                <Inline gap={8} align="center">
                  <Text as="span" variant="bodyStrong">
                    {call.name}
                  </Text>
                  <Badge size="sm" tone={statusTone}>
                    {statusLabel}
                  </Badge>
                </Inline>
                {call.arguments ? (
                  <pre>{t('storyTranscriptList.2e48b8cd', `参数\n${call.arguments}`, { p0: call.arguments })}</pre>
                ) : null}
                {resultText ? (
                  <pre>{t('storyTranscriptList.08284631', `结果\n${resultText}`, { p0: resultText })}</pre>
                ) : null}
              </Stack>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function renderTextWithMarkers(
  text: string,
  markers: ChatPluginMarker[],
  renderPlain: (segment: string) => React.ReactNode,
  ctx: { sessionId: string; floorNo?: number; turn?: number; streaming?: boolean },
): React.ReactNode {
  if (!markers.length) return renderPlain(text)
  const nodes: React.ReactNode[] = []
  let remaining = text
  let keySeq = 0
  for (const marker of markers) {
    if (!marker.pattern) continue
    const flags = marker.pattern.flags.includes('g') ? marker.pattern.flags : marker.pattern.flags + 'g'
    const re = new RegExp(marker.pattern.source, flags)
    const parts: React.ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(remaining)) !== null) {
      if (match.index > lastIndex) {
        parts.push(
          <React.Fragment key={`txt-${keySeq++}`}>
            {renderPlain(remaining.slice(lastIndex, match.index))}
          </React.Fragment>,
        )
      }
      parts.push(
        <React.Fragment key={`mk-${keySeq++}`}>
          {marker.render({
            text: match[0],
            groups: match.slice(1),
            sessionId: ctx.sessionId,
            gameId: ctx.sessionId,
            turn: ctx.turn,
            floorNo: ctx.floorNo,
            streaming: ctx.streaming,
          })}
        </React.Fragment>,
      )
      lastIndex = match.index + match[0].length
      if (!match[0].length) re.lastIndex++
    }
    if (parts.length > 0) {
      if (lastIndex < remaining.length) {
        parts.push(
          <React.Fragment key={`txt-${keySeq++}`}>
            {renderPlain(remaining.slice(lastIndex))}
          </React.Fragment>,
        )
      }
      return parts
    }
  }
  nodes.push(<React.Fragment key="plain">{renderPlain(remaining)}</React.Fragment>)
  return nodes
}

export function StoryTurnBody({
  row,
  sessionId,
  floorCount,
  markdown,
  extensions,
  variables,
  executeSlash,
  footer,
}: {
  row: StoryRowLike
  sessionId: string
  floorCount?: number
  markdown?: (text: string) => React.ReactNode
  extensions?: ChatPluginExtensions
  variables?: Record<string, unknown>
  executeSlash?: SlashExecutor
  footer?: React.ReactNode
}) {
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [htmlExpanded, setHtmlExpanded] = useState(false)
  const player = row.message.role === 'user'

  const parts = useMemo(() => {
    if (player) return [{ kind: 'markdown', text: row.text }]
    const projected = row.projection?.parts
    if (Array.isArray(projected) && projected.length) return projected
    if (
      ['html', 'rich'].includes(row.projection?.mode || '') ||
      /<(div|style|script|table|details|iframe)\b/i.test(row.text)
    ) {
      return projectDisplayParts(row.text).parts
    }
    return [{ kind: 'markdown', text: row.text }]
  }, [player, row.projection, row.text])

  const deferHtml =
    !player &&
    !htmlExpanded &&
    typeof row.floorNo === 'number' &&
    typeof floorCount === 'number' &&
    row.floorNo > 0 &&
    floorCount - row.floorNo >= 3

  const turnViews = !player && extensions?.turnViews ? extensions.turnViews() : []
  const beforeTurnViews = turnViews.filter((tv) => tv.placement === 'before')
  const afterTurnViews = turnViews.filter((tv) => tv.placement !== 'before')
  const markers = !player && extensions?.markers ? extensions.markers() : []
  const mediaRenderers = !player && extensions?.mediaRenderers ? extensions.mediaRenderers() : undefined
  const receipts =
    !player && extensions?.variableReceiptSummaries ? extensions.variableReceiptSummaries(sessionId) : []
  const turnNo = row.legacyTurn ?? row.message.turn

  const renderTurnView = (tv: ChatPluginTurnView) => (
    <React.Fragment key={tv.key ?? tv.id}>
      {tv.render({
        sessionId,
        gameId: sessionId,
        turn: turnNo,
        floorNo: row.floorNo,
        messageUid: row.messageUid,
        text: row.text,
        role: row.message.role,
        settled: !row.streaming,
        greeting: Boolean(row.greeting ?? row.message.greeting),
      })}
    </React.Fragment>
  )

  return (
    <article
      data-index={row.absoluteIndex}
      data-player={player || undefined}
      data-hidden={row.hidden || undefined}
      data-floor={row.floorNo || undefined}
    >
      {!player && row.floorNo ? (
        <Inline justify="between" gap={8}>
          <Text as="small" variant="caption" tone="secondary">
            第 {row.floorNo} 楼
          </Text>
          {receipts.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setReceiptOpen(true)}>
              变量回执 ({receipts.length})
            </Button>
          ) : null}
        </Inline>
      ) : null}

      {player ? (
        <div className="dt-chat-content"
          data-dsh-send-session={row.requestId ? sessionId : undefined}
          data-dsh-send-request={row.requestId || undefined}>
          {row.attachments?.map((file, index) => {
            if (!file.url || !/^(?:https?:|blob:|data:image\/|\/)/i.test(file.url)) return null
            const url = resolveMediaUrl(file.url)
            return file.mime?.startsWith('image/') || /^data:image\//i.test(url)
              ? <img key={index} src={url} alt={file.name || '附件'} />
              : <a key={index} href={url} target="_blank" rel="noopener noreferrer">{file.name || '附件'}</a>
          })}
          {row.text}
        </div>
      ) : (
        <Stack gap={8} className="dt-chat-content">
          {row.reasoningText ? (
            <StoryReasoningBox text={row.reasoningText} live={row.reasoningLive} />
          ) : null}

          {Array.isArray(row.toolCalls) && row.toolCalls.length > 0 ? (
            <StoryToolCallsView
              calls={row.toolCalls.map((call, idx) => ({
                id: call.id || String(idx),
                name: call.name || 'tool',
                status: call.status,
                arguments: typeof call.input === 'string' ? call.input : undefined,
                result: typeof call.output === 'string' ? call.output : call.summary,
              }))}
            />
          ) : null}

          {beforeTurnViews.map(renderTurnView)}

          {parts.map((part, idx) => {
            if (part.kind === 'html') {
              const html = String(
                ('html' in part ? part.html : undefined) ??
                  ('content' in part ? part.content : undefined) ??
                  part.text ??
                  '',
              )
              if (!html.trim()) return null
              if (deferHtml) {
                return (
                  <Button
                    key={`html-defer-${idx}`}
                    size="sm"
                    variant="soft"
                    onClick={() => setHtmlExpanded(true)}
                  >
                    展开第 {row.floorNo} 楼互动内容
                  </Button>
                )
              }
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
            const renderPlain = (segment: string) =>
              markdown ? markdown(segment) : renderStoryMarkdown(segment)
            return (
              <div className="dt-prose" key={`md-${idx}`}>
                {renderTextWithMarkers(text, markers, renderPlain, {
                  sessionId,
                  floorNo: row.floorNo,
                  turn: turnNo,
                  streaming: row.streaming,
                })}
              </div>
            )
          })}

          {Array.isArray(row.message.media) && row.message.media.length > 0 ? (
            <Stack gap={8}>
              {row.message.media.map((item, idx) => {
                const custom = item?.kind && mediaRenderers?.get(item.kind)
                if (custom) {
                  return (
                    <React.Fragment key={`media-${idx}`}>
                      {custom.render({ item, sessionId, gameId: sessionId, turn: turnNo, floorNo: row.floorNo })}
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
          ) : null}

          {afterTurnViews.map(renderTurnView)}
        </Stack>
      )}
      {footer}

      {receiptOpen ? (
        <Dialog open title="变量回执" closeLabel="关闭" onClose={() => setReceiptOpen(false)}>
          <Stack gap={8}>
            {receipts.map((item, i) => (
              <Stack key={item.id || i} gap={4}>
                <Inline gap={8}>
                  <Badge tone={item.tone || 'neutral'}>{item.label}</Badge>
                </Inline>
                {item.detail ? (
                  <Text variant="caption" tone="secondary">
                    {item.detail}
                  </Text>
                ) : null}
              </Stack>
            ))}
          </Stack>
        </Dialog>
      ) : null}
    </article>
  )
}
