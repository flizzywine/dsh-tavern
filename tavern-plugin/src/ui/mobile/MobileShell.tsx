import { History } from './History'
import { Drafts } from './Drafts'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  List,
  ListItem,
  SearchInput,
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
  const [games, setGames] = useState<Game[]>([])
  const [game, setGame] = useState<Game>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [stack, setStack] = useState<Route[]>([])
  const [, refreshPages] = useState(0)
  useEffect(() => api.subscribePages?.(() => refreshPages((n) => n + 1)), [api])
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
          (item) => item.sessionId && (!item.mode || ['story', 'script'].includes(item.mode)),
        )
        setGames(rows)
        if (!rows.length)
          setStack((prev) => prev.filter((entry) => entry.kind !== 'sessions' || entry.cardPath))
        if (target && rows.some((item) => item.sessionId === target)) setStack([])
        setGame(
          (previous) =>
            rows.find((item) => item.sessionId === (target || previous?.sessionId || api.current?.())) ??
            (target ? previous : undefined),
        )
      } catch (err) {
        if (!controller.signal.aborted) setError(errorText(err))
      } finally {
        if (!controller.signal.aborted) setBusy(false)
      }
    },
    [api],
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
      if (!page) return false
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
  const [leaving, setLeaving] = useState(false)
  const [tool, setTool] = useState(false)
  const hasRoute = !!route || tool
  useEffect(() => {
    if (!hasRoute) return
    const marker = crypto.getRandomValues(new Uint32Array(1))[0]
    const push = () => history.pushState({ ...history.state, tavernMobile: marker }, '')
    push()

    function pop() {
      if (getOverlayCount()) closeTopOverlay('escape')
      else back()
      if (history.state?.tavernMobile !== marker) push()
    }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      if (history.state?.tavernMobile === marker) history.back()
    }
  }, [hasRoute, back])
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
      setFilter('')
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
      <SearchInput
        label="搜索会话"
        placeholder="搜索会话"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        onClear={() => setFilter('')}
      />
      {issue}
      {busy && <div className="dt-mobile-hint">正在连接…</div>}
      {!busy && !error && !visibleGames.length && (
        <EmptyState
          title={cardPath ? '这张人物卡还没有存档' : filter ? '没有匹配的会话' : '还没有游玩会话'}
          description={
            filter ? '换个关键词试试。' : api.exit ? '从人物卡库开始游玩。' : '请先在完整界面新建会话。'
          }
        />
      )}
      <History
        api={api}
        games={visibleGames}
        current={game?.sessionId}
        busy={busy}
        choose={choose}
        reload={list}
        query={filter}
      />
    </Stack>
  )
  return (
    <div className="dt-mobile dt-scope" ref={root} aria-label="移动酒馆" role="main">
      <style>{css}</style>
      <div className="dt-mobile-stage" inert={route?.kind === 'page' ? true : undefined}>
        <header className="dt-mobile-bar">
          <IconButton
            name={game ? 'sidebar' : 'refresh'}
            label={game ? '切换会话' : '刷新会话'}
            onClick={() => {
              setFilter('')
              if (game) setStack([{ kind: 'sessions' }])
              void list()
            }}
          />
          <strong>{game ? titleOf(game) : '会话'}</strong>
          <IconButton name="layers" label="工作台" onClick={() => setStack([{ kind: 'tools' }])} />
        </header>
        {game ? (
          <Reader
            key={game.sessionId}
            api={api}
            game={game}
            drafts={drafts}
            hidden={!!route}
            onTool={setTool}
          />
        ) : (
          <div className="dt-mobile-reader">
            <div className="dt-mobile-copy">{!cardPath && sessions}</div>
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
        <List>
          {api
            .pages()
            .filter((p) => game || p.withoutSession || ['global', 'dsh-tavern:cards'].includes(p.id))
            .map((p) => (
              <ListItem key={p.id} title={p.title} onClick={() => open(p.id)}>
                <Icon name="right" />
              </ListItem>
            ))}
        </List>
        {api.exit && (
          <Button block variant="ghost" onClick={() => setLeaving(true)}>
            切回完整界面
          </Button>
        )}
      </Sheet>
      {api.exit && (
        <Dialog
          open={leaving}
          title="切回完整界面？"
          onClose={() => setLeaving(false)}
          closeLabel="关闭"
          footer={
            <>
              <Button onClick={() => setLeaving(false)}>取消</Button>
              <Button variant="primary" onClick={api.exit}>
                切换
              </Button>
            </>
          }
        >
          {drafts.size ? '页面将重新加载，未发送的草稿会丢失。' : '页面将重新加载，已保存的进度会保留。'}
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
