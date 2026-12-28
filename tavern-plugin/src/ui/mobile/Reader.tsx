import { StoryWindow } from '../chat/StoryWindow'
import { PluginTools, PluginActions } from '../chat/PluginControls'
import type { Drafts } from './Drafts'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, EmptyState, IconButton, Textarea } from '@dsh-tavern/ui'
import { StoryTurnBody } from '../chat/StoryTurnBody'
import { MobilePersistentStatusRuntime } from '../chat/CardRuntimePanels'
import { SharedTurnActionBar, type TurnAction } from '../chat/TurnActionBar'
import { useMessageSelection } from '../chat/MessageSelection'
import { ChatComposerDock, ChatJumpLatestUi } from '../chat/ComposerDock'
import { FloorJumpMenu } from '../chat/FloorJumpMenu'
import { MobileStageSurface } from './StageSurface'
import { command, errorText, type MobileAdapter, type Game, type Live, type Story } from './model'

type Props = {
  api: MobileAdapter
  game: Game
  drafts: Drafts
  hidden: boolean
  onGenerating: (v: boolean) => void
  onTool: (value: boolean) => void
}

export function Reader({ api, game, drafts, hidden, onTool, onGenerating }: Props) {
  const id = game.sessionId
  const [story, setStory] = useState<Story>()
  const [sessionView, setSessionView] = useState<any>(null)
  const [stageOpen, setStageOpen] = useState(false)
  const [extensionVersion, bumpExt] = useState(0)
  useEffect(() => api.extensions?.subscribe?.(() => bumpExt((n) => n + 1)), [api.extensions])
  const [live, setLive] = useState<Live>({ running: false, partial: '' })
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const generating = live.running || snapshotBusy
  useEffect(() => {
    onGenerating(generating)
    return () => onGenerating(false)
  }, [generating, onGenerating])
  const [delayed, setDelayed] = useState(false)
  const waiting = generating && !live.partial
  useEffect(() => {
    setDelayed(false)
    if (!waiting) return
    const timer = window.setTimeout(() => setDelayed(true), 20000)
    return () => window.clearTimeout(timer)
  }, [waiting])
  const [loading, setLoading] = useState(true)
  const [issue, setIssue] = useState('')
  const {
    text: draft,
    pending: outgoing,
    error: failure,
  } = React.useSyncExternalStore(drafts.subscribe, () => drafts.get(id))
  const [action, setAction] = useState<TurnAction>()
  const [compacting, setCompacting] = useState(false)
  const busy = !!outgoing || compacting
  const setFailure = useCallback((message: string) => drafts.report(id, message), [drafts, id])
  const [jump, setJump] = useState(false)
  const lastOutgoing = useRef(outgoing)
  const reader = useRef<HTMLDivElement>(null)
  const copy = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const anchor = useRef<{ index: number; top: number } | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const earliest = useRef(0)
  const first = useRef<number | undefined>(undefined)
  const stopping = useRef(false)
  const [stopBusy, setStopBusy] = useState(false)
  const mounted = useRef(false)
  const signature = useRef<string | undefined>(undefined)
  const queued = useRef(false)
  const refresh = useCallback(
    async function refresh(older = false) {
      if (!mounted.current) return
      // A burst of settlement signals must not starve the initial read.
      if (request.current) {
        queued.current = true
        return
      }
      const read = (request.current = new AbortController())
      setLoading(true)
      try {
        const from = older ? Math.max(0, earliest.current - 40) : first.current
        const result = await api.rpc(
          'getStoryTranscript',
          {
            historyFrom: from,
            knownStorySignature: older ? undefined : signature.current,
            resourceSync: 1,
            helperWorldbookSync: 1,
          },
          id,
          { signal: read.signal },
        )
        if (read.signal.aborted) return
        if (result.unchanged && signature.current) {
          setIssue('')
          return
        }
        const next: Story = result.storyTranscript
        if (!Array.isArray(next?.messages)) throw new Error('此会话暂无可用的故事记录，请切回完整界面。')
        if (older && reader.current) {
          const row = reader.current.querySelector<HTMLElement>('[data-index]')
          if (row) anchor.current = { index: Number(row.dataset.index), top: row.getBoundingClientRect().top }
        }
        signature.current = result.storySignature
        earliest.current = next.from
        if (older) first.current = next.from
        if (!api.watch || api.poll) {
          const tail = next.messages.at(-1)?.message
          setSnapshotBusy(
            !!result.view?.streamingMessageUid || (tail?.role === 'assistant' && tail.placeholder === true),
          )
        }
        if (result.view) setSessionView(result.view)
        setStory(next)
        setIssue('')
      } catch (error) {
        if (!read.signal.aborted) setIssue(errorText(error))
      } finally {
        if (request.current === read) {
          request.current = undefined
          setLoading(false)
          if (queued.current) {
            queued.current = false
            void refresh()
          }
        }
      }
    },
    [api, id],
  )
  useEffect(() => {
    mounted.current = true
    void refresh()
    let running = false
    const invalidate = () => {
      if (!document.hidden) void refresh()
    }
    const dispose = api.watch?.(
      id,
      (state) => {
        setLive(state)
        if (running && !state.running) invalidate()
        running = state.running
      },
      invalidate,
    )
    // Reconcile background settlement and recover when the stream is unavailable.
    const timer = api.watch && !api.poll ? undefined : window.setInterval(invalidate, 5000)
    window.addEventListener('online', invalidate)
    document.addEventListener('visibilitychange', invalidate)
    return () => {
      mounted.current = false
      clearInterval(timer)
      request.current?.abort()
      request.current = undefined
      queued.current = false
      dispose?.()
      window.removeEventListener('online', invalidate)
      document.removeEventListener('visibilitychange', invalidate)
    }
  }, [refresh, api, id])
  useEffect(() => {
    if (lastOutgoing.current && !outgoing) void refresh()
    lastOutgoing.current = outgoing
  }, [outgoing, refresh])
  function latest() {
    follow.current = true
    setJump(false)
    if (reader.current) reader.current.scrollTop = reader.current.scrollHeight
  }
  useLayoutEffect(() => {
    const box = reader.current
    if (!box || !copy.current) return
    const resize = new ResizeObserver(() => {
      if (follow.current) latest()
    })
    resize.observe(box)
    resize.observe(copy.current)
    return () => resize.disconnect()
  }, [])
  useLayoutEffect(() => {
    const old = anchor.current
    if (old && reader.current) {
      const row = reader.current.querySelector<HTMLElement>('[data-index="' + old.index + '"]')
      if (row) reader.current.scrollTop += row.getBoundingClientRect().top - old.top
      anchor.current = undefined
    } else if (follow.current && !hidden) latest()
  }, [story, hidden])
  const edit = (value: string) => drafts.edit(id, value)
  async function stop() {
    if (stopping.current) return
    stopping.current = true
    setStopBusy(true)
    try {
      await command(api, id, 'interruptTurn')
      await refresh()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      stopping.current = false
      setStopBusy(false)
    }
  }
  async function send() {
    if (!draft.trim() || busy || generating || !story || issue) return
    latest()
    await drafts.send(id, (text) => command(api, id, 'sendPlayerInput', { text }))
  }
  const rows = React.useMemo(
    () =>
      story
        ? api
            .project(story)
            .filter((row) => !row.streaming && ['user', 'assistant'].includes(row.message.role))
        : [],
    [api, story],
  )
  const executeSlash = useCallback(
    async (cmd: string) => {
      const trimmed = cmd.trim()
      if (!trimmed) return
      if (/^\/send\s+/i.test(trimmed)) {
        const text = trimmed.replace(/^\/send\s+/i, '').trim()
        if (text) await command(api, id, 'sendPlayerInput', { text })
        return
      }
      await command(api, id, 'sendPlayerInput', { text: trimmed })
    },
    [api, id],
  )
  const sessionVars = sessionView?.variables || sessionView?.mvuVariables
  // Read session-level plugin registries once per snapshot, even after paging back.
  const extensions = React.useMemo(() => {
    const source = api.extensions
    if (!source) return
    const allowed = (entry: { owner: string }) => api.allowPlugin?.(entry.owner, id) ?? true
    const views = source.turnViews?.() ?? []
    const markers = source.markers?.() ?? []
    const media = source.mediaRenderers?.() ?? new Map()
    const receipts = source.variableReceiptSummaries?.(id) ?? []
    return {
      messages: source.messageActions?.().filter(allowed),
      commands: source.composerActions?.().filter(allowed),
      slots: source.composerSlots?.().filter(allowed),
      tools: source.composerTools?.().filter(allowed),
      turnViews: () => views,
      markers: () => markers,
      mediaRenderers: () => media,
      variableReceiptSummaries: () => receipts,
    }
  }, [api.extensions, id, extensionVersion, story, sessionVars])
  const floorEntries = React.useMemo(
    () =>
      rows
        .filter(
          (row) => row.message.role === 'assistant' && typeof row.floorNo === 'number' && row.floorNo > 0,
        )
        .map((row) => ({
          key: row.messageUid || row.absoluteIndex,
          floorNo: row.floorNo as number,
          preview: String(row.text || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60),
        })),
    [rows],
  )
  const maxFloorNo = React.useMemo(() => {
    const windowMax = floorEntries.reduce((max, item) => Math.max(max, item.floorNo), 0)
    const serverCount = Number(story?.floorCount) || 0
    return Math.max(windowMax, serverCount)
  }, [floorEntries, story])
  const tail = rows.at(-1)
  const revision = story?.revision
  const disabled = !story || busy || !!issue || generating
  const actions = React.useMemo(
    () => ({
      api,
      sessionId: id,
      revision,
      disabled,
      refresh,
      report: setFailure,
      open: setAction,
    }),
    [api, id, revision, disabled, refresh, setFailure],
  )
  const mode: string = sessionView?.mode || game.mode || 'story'
  const fork = React.useMemo(() => {
    const run = api.fork
    return run && ['story','script'].includes(mode) && !game.task
      ? (target: Parameters<typeof run>[1]) => run(game, target) : undefined
  }, [api, game, mode])
  const { active, checkbox, enter, dock } = useMessageSelection({ ...actions, rows, onTool })
  // Draft and token changes must not reparse historical card markup.
  const articles = React.useMemo(
    () =>
      rows.map((row) => ({
        row,
        body: (
          <StoryTurnBody
            row={row}
            sessionId={id}
            floorCount={maxFloorNo}
            markdown={api.markdown}
            extensions={extensions}
            variables={sessionVars}
            executeSlash={executeSlash}
            footer={!active && <>
              <SharedTurnActionBar {...actions} row={row} isLatest={row === tail} onFork={fork} />
              {row.message.role === 'assistant' && !row.message.placeholder &&
                <PluginActions entries={extensions?.messages} gameId={id} report={setFailure}
                  turn={row.legacyTurn ?? row.message.turn} settled={!row.streaming} text={row.text} />}
            </>}
          />
        ),
      })),
    [rows, tail, id, maxFloorNo, api.markdown, extensions, sessionVars, executeSlash, active, actions, fork],
  )
  const transcript = React.useMemo(
    () => <StoryWindow items={articles} check={checkbox} follow={follow} />,
    [articles, checkbox],
  )
  const jumpToFloor = useCallback((floorNo: number) => {
    const target = reader.current?.querySelector<HTMLElement>(`[data-floor="${floorNo}"]`)
    if (!target) return
    follow.current = false
    setJump(true)
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])
  const hasStage = Boolean(sessionView?.stageEnabled || sessionView?.assetPack)
  return (
    <>
      <div
        className="dt-mobile-reader"
        ref={reader}
        role="region"
        aria-label="故事正文"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 52
          setJump(!follow.current)
        }}
      >
        <div className="dt-mobile-copy" ref={copy}>
          {issue && (
            <Alert
              tone="error"
              action={
                <Button size="sm" onClick={() => refresh()}>
                  重试
                </Button>
              }
            >
              {issue}
            </Alert>
          )}
          {!story && loading && <div className="dt-mobile-hint">正在读取故事…</div>}
          {story && story.from > 0 && (
            <Button variant="ghost" loading={loading} onClick={() => refresh(true)}>
              查看更早的剧情
            </Button>
          )}
          {story && !rows.length && !generating && (
            <EmptyState title="还没有故事记录" description="输入行动，开始这一局。" />
          )}
          {hasStage && !stageOpen && (
            <Button size="sm" variant="soft" onClick={() => setStageOpen(true)}>
              切换舞台演出视图
            </Button>
          )}
          {stageOpen && (
            <MobileStageSurface
              api={api}
              sessionId={id}
              latestLine={tail?.message.role === 'assistant' ? tail.text : undefined}
              onClose={() => setStageOpen(false)}
            />
          )}
          {sessionView?.statusBarPlacement === 'body' && (
            <MobilePersistentStatusRuntime sessionId={id} view={sessionView} executeSlash={executeSlash} />
          )}
          {transcript}
          {outgoing && !(tail?.message.role === 'user' && tail.text === outgoing) && (
            <article data-player="true">{outgoing}</article>
          )}
          {generating && (
            <article aria-busy="true">
              {live.partial ||
                (delayed
                  ? '仍在等待回复。若卡片依赖页面脚本，请从工作台切回完整界面核对进度，避免重复发送。'
                  : '正在生成…')}
            </article>
          )}
        </div>
      </div>
      <div className="dt-mobile-compose">
        {jump && (
          <div className="dt-mobile-jump">
            <FloorJumpMenu floors={floorEntries} onJump={jumpToFloor} />
            <ChatJumpLatestUi visible={jump} onJump={latest} />
          </div>
        )}
        {failure && (
          <Alert tone="warning" closable onClose={() => setFailure('')}>
            {failure}
          </Alert>
        )}
        {active ? (
          dock
        ) : (
          <>
            <PluginTools entries={extensions?.slots} id={id} busy={generating} mode={mode} />
            <PluginActions entries={extensions?.commands} gameId={id} busy={generating}
              turn={tail?.legacyTurn ?? tail?.message.turn} report={setFailure} />
            <ChatComposerDock
              {...actions}
              tail={tail}
              script={sessionView?.mode === 'script'}
              action={action}
              draft={draft}
              edit={edit}
              onDelete={enter}
              onTool={onTool}
              onCompacting={setCompacting}
            />
            <div className="dt-mobile-field">
              <PluginTools entries={extensions?.tools} id={id} busy={generating} mode={mode} />
              <Textarea
                aria-label="输入行动"
                placeholder="输入你的行动…"
                rows={1}
                autoSize
                value={draft}
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    (e.ctrlKey || e.metaKey) &&
                    !e.nativeEvent.isComposing &&
                    story &&
                    !issue
                  ) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              {generating ? (
                <IconButton
                  name="stop"
                  label="停止生成"
                  variant="primary"
                  disabled={stopBusy}
                  onClick={() => void stop()}
                />
              ) : (
                <IconButton
                  name="arrowUp"
                  label="发送"
                  variant="primary"
                  disabled={!story || !!issue || !draft.trim() || busy}
                  onClick={() => void send()}
                />
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}
