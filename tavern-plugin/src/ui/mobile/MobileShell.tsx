import { PluginTools } from '../chat/PluginControls'
import { MobileDirectory } from './MobileDirectory'
import { Drafts } from './Drafts'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Dialog,
  Icon,
  IconButton,
  Sheet,
  Stack,
  closeTopOverlay,
  getOverlayCount,
} from '@dsh-tavern/ui'
import { Reader } from './Reader'
import { errorText, titleOf, type Game, type MobileAdapter, type Page } from './model'
import css from './mobile.css'

type Route =
  { kind: 'sessions'; cardPath?: string } | { kind: 'tools' } | { kind: 'page'; page: Page; meta?: unknown }
class PageBoundary extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' }
  static getDerivedStateFromError(error: unknown) {
    return { error: errorText(error) }
  }
  render() {
    return this.state.error ? (
      <Alert tone="error">页面加载失败，请返回后重试。{this.state.error}</Alert>
    ) : (
      this.props.children
    )
  }
}

function useViewport(root: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!view) return
    function measure() {
      if (!root.current || !view || view.scale !== 1) return
      root.current.style.setProperty('--mobile-height', view.height + 'px')
      root.current.style.setProperty('--mobile-top', view.offsetTop + 'px')
    }
    measure()
    view.addEventListener('resize', measure)
    view.addEventListener('scroll', measure)
    return () => {
      view.removeEventListener('resize', measure)
      view.removeEventListener('scroll', measure)
    }
  }, [root])
}

export function MobileShell({ api }: { api: MobileAdapter }) {
  const root = useRef<HTMLDivElement>(null)
  useViewport(root)
  const [drafts] = useState(() => new Drafts())
  const [pluginVersion, invalidatePlugins] = React.useReducer(n => n + 1, 0)
  useEffect(() => api.extensions?.subscribe?.(invalidatePlugins), [api.extensions])
  const [games, setGames] = useState<Game[]>([])
  const [game, setGame] = useState<Game>()
  // Hosts without live unread metadata still publish the last settled floor.
  // Keep only floor numbers. Opening the directory never acknowledges a reply.
  const seen = useRef(new Map<string, number>())
  const onRead = useCallback((id: string, floor: number) => {
    if (seen.current.get(id) === floor) return
    seen.current.set(id, floor)
    try { localStorage.setItem('dsh.mobile.read.' + id, String(floor)) } catch { /* private browsing */ }
  }, [])
  const headers = React.useMemo(() => game && api.extensions?.headerTools?.().filter(
    tool => api.allowPlugin?.(tool.owner, game.sessionId) ?? true
  ), [game, api, pluginVersion])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [generating, setGenerating] = useState(false)
  const [task, setTask] = useState<{ item?: Game; mode?: string }>()
  const [leaving, setLeaving] = useState(false)
  const [handoffError, setHandoffError] = useState('')
  useEffect(() => {
    drafts.restore()
    const request = () => setLeaving(true)
    window.addEventListener('tavern-request-full', request)
    return () => window.removeEventListener('tavern-request-full', request)
  }, [drafts])
  function leave(target?: { item?: Game; mode?: string }) {
    try {
      drafts.saveForReturn()
      if (target) sessionStorage.setItem('tavern.directory.open',
        JSON.stringify({ sessionId: target.item?.sessionId, mode: target.mode }))
      api.exit?.()
    } catch (error) {
      setHandoffError('无法安全切换。' + errorText(error))
    }
  }
  const [stack, setStack] = useState<Route[]>([])
  const [, refreshPages] = useState(0)
  useEffect(() => api.subscribePages?.(() => {
    refreshPages(n => n + 1)
    const current = new Map(api.pages().map(page => [page.id, page]))
    setStack(previous => previous.flatMap<Route>(entry => {
      if (entry.kind !== 'page') return [entry]
      const page = current.get(entry.page.id)
      return page ? [{ ...entry, page }] : []
    }))
  }), [api])
  useEffect(() => { setHandoffError('') }, [task, leaving])
  const route = stack.at(-1)
  const active = useRef<AbortController | undefined>(undefined)
  const opening = useRef(false)
  const list = useCallback(
    async (target?: string) => {
      active.current?.abort()
      const controller = (active.current = new AbortController())
      setBusy(true)
      setError('')
      try {
        const result = await api.rpc('listSessions', {}, undefined, { signal: controller.signal })
        if (controller.signal.aborted) return
        const rows = (result.sessions as Game[]).filter(
          (item) =>
            item.sessionId &&
            item.requestMode !== 'sillytavern' &&
            (!item.mode || ['story', 'script', 'card'].includes(item.mode)),
        )
        setGames(rows.map(item => {
          if (item.completionUnread !== undefined) return item
          const preview = item.preview as { floorNo?: number; lastRole?: string; replyText?: string } | undefined
          const floor = preview?.floorNo
          if (floor == null || !Number.isSafeInteger(floor) || floor < 0) return item
          const id = item.sessionId
          let read = seen.current.get(id)
          if (read === undefined) {
            try { read = Number(localStorage.getItem('dsh.mobile.read.' + id) ?? floor) } catch { read = floor }
            if (!Number.isSafeInteger(read) || read < 0) read = floor
            onRead(id, read)
          }
          if (read > floor) onRead(id, floor)
          if (floor <= read || preview?.lastRole !== 'assistant' || !preview.replyText) return item
          return { ...item, completionUnread:true, completedTurn:floor, readTurn:read }
        }))
        if (!rows.length)
          setStack((prev) => prev.filter((entry) => entry.kind !== 'sessions' || entry.cardPath))
        if (target && rows.some((item) => item.sessionId === target)) setStack([])
        setGame(
          (previous) =>
            rows.find(
              (item) =>
                !item.task && item.sessionId === (target || previous?.sessionId || api.current?.()),
            ) ?? (target ? previous : undefined),
        )
      } catch (err) {
        if (!controller.signal.aborted) setError(errorText(err))
      } finally {
        if (!controller.signal.aborted) setBusy(false)
      }
    },
    [api, onRead],
  )
  useEffect(() => {
    void list()
    return () => active.current?.abort()
  }, [list])
  useEffect(
    () =>
      api.onSession?.((id) => {
        if (!opening.current) void list(id)
      }),
    [api, list],
  )
  useEffect(() => {
    function unavailable(event: Event) {
      const ids = (event as CustomEvent).detail.sessionIds
      if (game && ids.includes(game.sessionId)) setStack([])
      void list()
    }
    window.addEventListener('dsh-tavern-sessions-unavailable', unavailable)
    return () => window.removeEventListener('dsh-tavern-sessions-unavailable', unavailable)
  }, [game, list])
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), [])
  const open = useCallback(
    (id: string, meta?: unknown, sessionId?: string) => {
      // Delayed navigation from another session must never edit the current one.
      if (sessionId && sessionId !== game?.sessionId) return false
      const page = api.pages().find((item) => item.id === id)
      if (!page || page.disabled) return false
      setStack((s) => [...s.filter((r) => r.kind === 'page'), { kind: 'page', page, meta }])
      return true
    },
    [api, game?.sessionId],
  )
  useEffect(
    () =>
      api.route?.(open, (id, meta) =>
        setStack((stack) =>
          stack.map((entry, index) =>
            index === stack.length - 1 && entry.kind === 'page' && entry.page.id === id
              ? { ...entry, meta }
              : entry,
          ),
        ),
      ),
    [api, open],
  )
  useEffect(() => {
    if (!route) return
    function key(e: KeyboardEvent) {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !getOverlayCount() &&
        route?.kind === 'page'
      ) {
        e.preventDefault()
        back()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [route, back])
  const [tool, setTool] = useState(false)
  const [reading, read] = useState(false)
  const [immersive, immerse] = useState(false)
  const readerBack = useRef<(() => void)[]>([])
  const display = useRef({ reading, immersive })
  display.current = { reading, immersive }
  const hasRoute = !!route || tool || !!task || leaving || reading || immersive
  useEffect(() => { read(false); immerse(false) }, [game?.sessionId])
  useEffect(() => {
    if (!hasRoute) return
    const marker = crypto.getRandomValues(new Uint32Array(1))[0]
    const push = () => history.pushState({ ...history.state, tavernMobile: marker }, '')
    push()

    function dismiss() {
      if (getOverlayCount()) closeTopOverlay('escape')
      else if (display.current.reading) (readerBack.current.at(-1) ?? (() => read(false)))()
      else if (display.current.immersive) immerse(false)
      else back()
      return true
    }
    // WebView can skip pushState entries made during touchmove. The APK
    // asks this hook when it has no traversable browser history.
    const host = window as Window & { __dshTavernHandleBack?: () => boolean }
    const previous = host.__dshTavernHandleBack
    host.__dshTavernHandleBack = dismiss
    function exitFullscreen(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing &&
          display.current.immersive && !getOverlayCount()) immerse(false)
    }
    window.addEventListener('keydown', exitFullscreen)
    function pop() {
      dismiss()
      if (history.state?.tavernMobile !== marker) push()
    }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('keydown', exitFullscreen)
      window.removeEventListener('popstate', pop)
      if (host.__dshTavernHandleBack === dismiss) {
        if (previous) host.__dshTavernHandleBack = previous
        else delete host.__dshTavernHandleBack
      }
      if (history.state?.tavernMobile === marker) history.back()
    }
  }, [hasRoute, back])
  const swipe = useRef<{ x: number; y: number } | null>(null)
  function startSwipe(e: React.TouchEvent) {
    if (reading || immersive) return
    const point = e.touches[0]
    swipe.current =
      game &&
      !hasRoute &&
      !getOverlayCount() &&
      e.touches.length === 1 &&
      point.clientX <= 40 &&
      !(e.target as Element).closest('input, textarea, button, [contenteditable], [role="slider"], [data-trajectory-scroll], [data-conversation-composer-overlay]')
        ? { x: point.clientX, y: point.clientY }
        : null
  }
  function moveSwipe(e: React.TouchEvent) {
    if (!swipe.current) return
    const { x, y } = swipe.current
    const dx = e.touches[0].clientX - x,
      dy = Math.abs(e.touches[0].clientY - y)
    if (e.touches.length !== 1 || hasRoute || dy > 24 || dx < -8) swipe.current = null
    else if (dx > 56 && !getOverlayCount()) {
      swipe.current = null
      setStack([{ kind: 'sessions' }])
      void list()
    }
  }
  async function choose(item: Game) {
    if (opening.current) return
    if (game?.sessionId === item.sessionId) {
      setStack([])
      return
    }
    opening.current = true
    active.current?.abort()
    setBusy(true)
    setError('')
    try {
      await api.select?.(item.sessionId)
      setGame(item)
      setStack([])
    } catch (err) {
      setError(errorText(err))
    } finally {
      opening.current = false
      setBusy(false)
    }
  }
  const issue = error && (
    <Alert
      tone="error"
      action={
        <Button size="sm" onClick={() => list()}>
          重试
        </Button>
      }
    >
      {error}
    </Alert>
  )
  useEffect(() => {
    if (!api.poll) return
    function manageSaves(event: Event) {
      const cardPath = (event as CustomEvent).detail?.path
      if (!cardPath) return

      setStack((previous) => [...previous, { kind: 'sessions', cardPath }])
      void list()
    }
    window.addEventListener('dsh-tavern-manage-saves', manageSaves)
    return () => window.removeEventListener('dsh-tavern-manage-saves', manageSaves)
  }, [api, list])
  const cardPath = route?.kind === 'sessions' ? route.cardPath : undefined
  const visibleGames = React.useMemo(
    () => (cardPath ? games.filter((item) => item.cardPath === cardPath) : games),
    [games, cardPath],
  )
  const sessions = (
    <Stack>
      {issue}
      {busy && <div className="dt-mobile-hint">正在连接…</div>}
      <MobileDirectory
        openTask={(item, mode) => {
          if (item && !item.task && item.mode === 'card') {
            void choose(item)
            return
          }
          setTask({ item, mode })
        }}
        openCard={(path) => open('dsh-tavern:cards', path ? { cardPath: path } : undefined)}
        generating={generating}
        filtered={!!cardPath}
        api={api}
        games={visibleGames}
        current={game?.sessionId}
        busy={busy}
        choose={choose}
        reload={list}
      />
    </Stack>
  )
  return (
    <div className="dt-mobile dt-scope" ref={root} aria-label="移动酒馆" role="main">
      <style>{css}</style>
      <div
        className="dt-mobile-stage" data-immersive={immersive || undefined}
        onTouchStart={startSwipe}
        onTouchMove={moveSwipe}
        onTouchCancel={() => {
          swipe.current = null
        }}
        inert={route?.kind === 'page' ? true : undefined}
      >
        <header className="dt-mobile-bar">
          <IconButton
            name={game ? 'sidebar' : 'refresh'}
            label={game ? '切换会话' : '刷新会话'}
            onClick={() => {
              if (game) setStack([{ kind: 'sessions' }])
              void list()
            }}
          />
          <strong>{game ? titleOf(game) : '会话'}</strong>
          {game && api.HeaderShortcuts && <api.HeaderShortcuts sessionId={game.sessionId} title={titleOf(game)} pages={api.pages()} onOpen={open} />}
          {game && <PluginTools entries={headers} id={game.sessionId} busy={busy} />}
          {game && <>
            <IconButton name="expand" label="全屏" onClick={() => immerse(true)} />
            {api.StoryReader && <IconButton name="book" label="阅读模式" onClick={() => read(true)} />}
          </>}
          {api.pages().some(page => page.id === 'appearance') && (
            <IconButton name="sun" label="切换外观" onClick={() => open('appearance')} />
          )}
          <IconButton name="layers" label="工作台" onClick={() => setStack([{ kind: 'tools' }])} />
        </header>
        {immersive && <div className="dt-mobile-wake">
          <Button size="sm" variant="ghost" onClick={() => immerse(false)}>退出全屏</Button>
        </div>}
        {game ? (
          <Reader
            key={game.sessionId}
            api={api}
            game={game}
            drafts={drafts}
            openPage={open}
            openTools={() => setStack([{ kind: 'tools' }])}
            hidden={!!route}
            reading={reading}
            closeReader={() => read(false)}
            readerBack={readerBack}
            onTool={setTool}
            onRead={onRead}
            onGenerating={setGenerating}
          />
        ) : (
          <div className="dt-mobile-reader">
            <div className="dt-mobile-copy">{route?.kind !== 'sessions' && sessions}</div>
          </div>
        )}
      </div>
      <Sheet
        className="dt-mobile-drawer"
        side="left"
        open={route?.kind === 'sessions'}
        title={cardPath ? '人物卡存档' : '会话'}
        closeLabel="关闭"
        onClose={back}
      >
        {sessions}
      </Sheet>
      <Sheet
        className="dt-mobile-drawer"
        side="right"
        open={route?.kind === 'tools'}
        title="工作台"
        closeLabel="关闭"
        onClose={back}
      >
        <api.StartMenu
          pages={api.pages().filter(p => game || p.withoutSession || p.id === 'dsh-tavern:cards')}
          groups={api.extensions?.startGroups?.()}
          onOpen={open}
        />
        {api.exit && (
          <Button block variant="ghost" onClick={() => setLeaving(true)}>
            切回完整界面
          </Button>
        )}
      </Sheet>
      {task && (
        <Dialog open title="切换到完整界面？" closeLabel="关闭" onClose={() => setTask(undefined)}>
          <Stack>
            <p>卡片与插件任务使用完整界面。返回此标签页的移动界面时会恢复草稿。</p>
            <Button onClick={() => setTask(undefined)}>取消</Button>
            {handoffError && <Alert tone="error">{handoffError}</Alert>}
            <Button onClick={() => leave(task)}>
              切换
            </Button>
          </Stack>
        </Dialog>
      )}
      {api.exit && (
        <Dialog
          open={leaving}
          title="切回完整界面？"
          onClose={() => setLeaving(false)}
          closeLabel="关闭"
          footer={
            <>
              <Button onClick={() => setLeaving(false)}>取消</Button>
              <Button variant="primary" onClick={() => leave()}>
                切换
              </Button>
            </>
          }
        >
          {handoffError && <Alert tone="error">{handoffError}</Alert>}
          {drafts.size ? '返回此标签页的移动界面时会恢复未发送的草稿。' : '页面将重新加载，已保存的进度会保留。'}
        </Dialog>
      )}
      {stack.map(
        (entry, i) =>
          entry.kind === 'page' && (
            <div key={entry.page.id + i} className="dt-mobile-page" hidden={route !== entry}>
              <div className="dt-mobile-bar">
                <Button variant="ghost" icon={<Icon name="arrowLeft" />} onClick={back}>
                  {stack.length > 1 ? '返回上页' : game ? '返回对话' : '返回会话'}
                </Button>
              </div>
              <div className="dt-mobile-body">
                <PageBoundary>
                  {entry.page.render(game?.sessionId || '', entry.meta, route === entry)}
                </PageBoundary>
              </div>
            </div>
          ),
      )}
    </div>
  )
}
