import { createSession, followSession } from './transport'
import React, { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  List,
  ListItem,
  SearchInput,
  PanelHeader,
  PanelPage,
  Section,
  TavernUIProvider,
} from '@dsh-tavern/ui'
import { PlayerNameField } from '../settings/ConversationSettings'
import { MobileShell } from './MobileShell'
import { command, errorText, type MobileAdapter } from './model'

// No credentials, storage or alternate API origin. The authenticated server
// serving this document owns the session, just as for the normal Tavern client.
const api: Omit<MobileAdapter, 'project'> = {
  async rpc(method, args, id, options) {
    const response = await fetch('/api/dsh-tavern/' + encodeURIComponent(method), {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      signal: options && 'signal' in options ? options.signal : undefined,
      body: JSON.stringify({ ...args, sessionId: id }),
    })
    if (response.status === 401) throw new Error('登录已失效，请从原分享入口重新连接。')
    if (!response.ok) throw new Error('无法确认请求结果（HTTP ' + response.status + '）')
    const result = await response.json()
    if (result.ok !== true) throw new Error(result.error?.message || result.error || '操作失败')
    return result
  },
  poll: true,
  current: () => {
    try {
      return sessionStorage.getItem('tavern.mobile.current') || ''
    } catch {
      return ''
    }
  },
  select: async (id) => {
    try {
      sessionStorage.setItem('tavern.mobile.current', id)
    } catch {}
  },
  onSession: (notify) => {
    const opened = (event: Event) => notify((event as CustomEvent<string>).detail)
    window.addEventListener('tavern-mobile-open', opened)
    return () => window.removeEventListener('tavern-mobile-open', opened)
  },
  exit: () => location.replace('/'),
  pages: () => [
    { id: 'player', title: '本局设置', render: (id) => <Player key={id} id={id} /> },
    { id: 'dsh-tavern:cards', title: '人物卡库', render: () => <Cards /> },
    { id: 'global', title: '全局设置', render: () => <Player id="" /> },
  ],
}

type Card = { path: string; name: string }
function Cards() {
  const [cards, setCards] = useState<Card[]>()
  const [selected, pick] = useState<Card>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = React.useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    api
      .rpc('listCards', {}, undefined, { signal: controller.signal })
      .then((result) => setCards(result.cards))
      .catch((err) => {
        if (!controller.signal.aborted) fail(errorText(err))
      })
    return () => controller.abort()
  }, [])
  async function start(card: Card) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    fail('')
    try {
      const id = await createSession()
      await command(api, id, 'startChat', { path: card.path, mode: 'story', requestMode: 'dsh' })
      await api.select?.(id)
      window.dispatchEvent(new CustomEvent('tavern-mobile-open', { detail: id }))
    } catch (err) {
      fail('请先核对会话列表。' + errorText(err))
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <PanelPage>
      <PanelHeader title="人物卡库" />
      {error && <Alert tone="error">{error}</Alert>}
      {selected ? (
        <Section title={selected.name}>
          <p>按默认开场新建一局。互动卡片和舞台请在完整界面游玩。</p>
          <Button disabled={busy} onClick={() => pick(undefined)}>
            重新选择
          </Button>
          <Button variant="primary" loading={busy} onClick={() => start(selected)}>
            开始游玩
          </Button>
        </Section>
      ) : (
        <>
          <SearchInput
            label="搜索人物卡"
            placeholder="搜索人物卡"
            value={query}
            onChange={(e) => search(e.target.value)}
            onClear={() => search('')}
          />
          {cards?.length === 0 && <p>请先在完整界面导入人物卡。</p>}
          <List>
            {cards
              ?.filter((card) => card.name?.toLowerCase().includes(query.trim().toLowerCase()))
              .map((card) => (
                <ListItem key={card.path} title={card.name} onClick={() => pick(card)} />
              ))}
          </List>
        </>
      )}
    </PanelPage>
  )
}

function Player({ id }: { id: string }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [version, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setError('')
    api
      .rpc(
        id ? 'getSession' : 'getTavernSettings',
        id ? { openingWindow: 1, viewSync: 1 } : {},
        id || undefined,
        { signal: controller.signal },
      )
      .then((result) => {
        if (!id) {
          setName(result.settings.defaultPlaySettings?.playerName || '你')
          return
        }
        if (!result.view) throw new Error('此会话不可用')
        setName(result.view.playerName || '你')
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(errorText(err))
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [id, version])
  async function save(userName: string) {
    if (userName === name || busy) return
    setBusy(true)
    try {
      if (id) await command(api, id, 'setPlayerName', { userName })
      else
        await api.rpc(
          'updateTavernSettings',
          { patch: { defaultPlaySettings: { playerName: userName } } },
          undefined,
          { singleAttempt: true },
        )
      reload((n) => n + 1)
    } catch (err) {
      setBusy(false)
      setError('保存结果待确认，请重新读取后核对。' + errorText(err))
    }
  }
  return (
    <PanelPage>
      <PanelHeader title={id ? '本局设置' : '全局设置'} />
      {error && (
        <Alert
          tone="error"
          action={
            <Button size="sm" onClick={() => reload((n) => n + 1)}>
              重新读取
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      <Section title={id ? '玩法' : '新开局默认值'} variant="settings">
        <PlayerNameField key={version} name={name} pending={busy || !!error} save={save} />
      </Section>
    </PanelPage>
  )
}

export function Standalone(
  props: Pick<MobileAdapter, 'project' | 'formatChoice'> & { clean: (source: string) => string },
) {
  return (
    <TavernUIProvider renderOverlayHost>
      <MobileShell api={{ ...api, ...props, watch: followSession(props.clean) }} />
    </TavernUIProvider>
  )
}
