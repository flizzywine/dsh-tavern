import React, { useCallback, useEffect, useRef } from 'react'
import { Badge, Inline, Stack, Text } from '@dsh-tavern/ui'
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
