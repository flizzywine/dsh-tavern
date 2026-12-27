import React, { useEffect, useState } from 'react'
import { Alert, Button, PanelHeader, PanelPage, Section, TavernUIProvider } from '@dsh-tavern/ui'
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
  pages: () => [{ id: 'player', title: '本局设置', render: (id) => <Player key={id} id={id} /> }],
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
      .rpc('getSession', { openingWindow: 1, viewSync: 1 }, id, { signal: controller.signal })
      .then((result) => {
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
      await command(api, id, 'setPlayerName', { userName })
      reload((n) => n + 1)
    } catch (err) {
      setBusy(false)
      setError('保存结果待确认，请重新读取后核对。' + errorText(err))
    }
  }
  return (
    <PanelPage>
      <PanelHeader title="本局设置" />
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
      <Section title="玩法" variant="settings">
        <PlayerNameField key={version} name={name} pending={busy || !!error} save={save} />
      </Section>
    </PanelPage>
  )
}

export function Standalone(props: Pick<MobileAdapter, 'project' | 'formatChoice'>) {
  return (
    <TavernUIProvider renderOverlayHost>
      <MobileShell api={{ ...api, ...props }} />
    </TavernUIProvider>
  )
}
