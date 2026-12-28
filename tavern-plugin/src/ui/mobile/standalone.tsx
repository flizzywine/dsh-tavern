import { AppearanceRuntime } from '../settings/Appearance'
import { Dialog } from '@dsh-tavern/ui'
import { createSession, followSession, post, archives } from './transport'
import React from 'react'
import { TavernUiRoot, type TavernClientBridge } from '../bridge'
import { MobileShell } from './MobileShell'
import { createPlatformBridge } from './platform'
import { command, errorText, type MobileAdapter } from './model'

// No credentials, storage or alternate API origin. The authenticated server
// serving this document owns the session, just as for the normal Tavern client.
const api: Omit<MobileAdapter, 'project' | 'candidateTabs' | 'StartMenu'> = {
  async rpc(method, args, id, options) {
    const response = await fetch('/api/dsh-tavern/' + encodeURIComponent(method), {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      signal: options && 'signal' in options ? options.signal : undefined,
      body: JSON.stringify({ ...args, sessionId: id ?? args?.sessionId }),
    })
    if (response.status === 401) throw new Error('登录已失效，请从原分享入口重新连接。')
    if (!response.ok) throw new Error('无法确认请求结果（HTTP ' + response.status + '）')
    const result = await response.json()
    if (result.ok !== true) throw new Error(result.error?.message || result.error || '操作失败')
    return result
  },
  async fork(game, target) {
    const source = game.sessionId
    const plan = await command(api, source, 'prepareConversationFork', { ...target, chatId: game.chatId })
    if (!plan.storyDirect || !Number.isSafeInteger(plan.messageIndex)) throw Error('请重新选择故事楼层')
    const targetSessionId = await createSession()
    try {
      await command(api, source, 'forkChat', {
        chatId: game.chatId, targetSessionId, sourceRevision: plan.sourceRevision, turn: plan.turn,
        messageIndex: plan.messageIndex, messageUid: plan.messageUid, atSeq: plan.atSeq,
      })
    } catch (error) {
      // Never replay a write or archive a possibly committed fork after a lost response.
      throw Error(errorText(error) + '。请先核对会话列表。')
    }
    await command(api, targetSessionId, 'renameConversation', {
      title: (game.title || game.cardName || '故事') + ' · 分支',
    }).catch(() => {})
    if (api.current?.() !== source) return
    await api.select?.(targetSessionId)
    window.dispatchEvent(new CustomEvent('tavern-mobile-open', { detail: targetSessionId }))
  },
  poll: true,
  archives,
  archive: async (sessionId, archive) =>
    (
      await post(archive ? 'workspace/archiveSession' : 'workspace/unarchiveSession', {
        request: { sessionId },
      })
    ).archivedSessionIds,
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
  exit: () => {
    try {
      sessionStorage.setItem('tavern.shell.full', '1')
    } catch {}
    location.replace('/?tavernShell=full')
  },
  pages: () => [],
}
export function Standalone(
  props: Pick<MobileAdapter, 'project' | 'candidateTabs' | 'groups' | 'preview'> & {
    clean: (text: string) => string
    workbenches: (
      base: typeof api,
    ) => Pick<MobileAdapter, 'StartMenu' | 'pages' | 'route' | 'subscribePages' | 'extensions'> & { bridge: TavernClientBridge }
  },
) {
  const [adapter] = React.useState(() => ({
    ...api,
    ...props,
    ...props.workbenches(api),
    platform: createPlatformBridge(),
    watch: followSession(props.clean),
  }))
  React.useEffect(() => adapter.platform?.attachAudioLifecycle(), [adapter])
  const [error, fail] = React.useState('')
  React.useEffect(() => {
    let starting = false
    async function start(event: Event) {
      const { path, mode } = (event as CustomEvent).detail || {}
      if (starting || !path) return
      starting = true
      try {
        const id = await createSession()
        await command(api, id, 'startChat', {
          path,
          mode: mode === 'script' ? 'script' : 'story',
          requestMode: 'dsh',
        })
        await api.select?.(id)
        window.dispatchEvent(new CustomEvent('tavern-mobile-open', { detail: id }))
      } catch (err) {
        fail('请先核对会话列表。' + errorText(err))
      } finally {
        starting = false
      }
    }
    window.addEventListener('dsh-tavern-play-card', start)
    return () => window.removeEventListener('dsh-tavern-play-card', start)
  }, [])
  return (
    <TavernUiRoot bridge={adapter.bridge} renderOverlayHost>
      <AppearanceRuntime standalone />
      <MobileShell api={adapter} />
      {error && (
        <Dialog open title="开局失败" closeLabel="关闭" onClose={() => fail('')}>
          {error}
        </Dialog>
      )}
    </TavernUiRoot>
  )
}
