import type { MobileAdapter } from './model'

// DSH gateway protocol. No host UI runtime, loader or persisted token.
export async function post(method: string, args: object) {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const rpcId = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const response = await fetch('/api/' + method, {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }),
  })
  if (!response.ok) throw Error('工作区请求失败（HTTP ' + response.status + '）')
  const envelope = await response.json()
  if (envelope.rpcId !== rpcId || !envelope.result?.ok)
    throw Error(envelope.result?.error?.message || '无法确认会话，请先查看会话列表。')
  return envelope.result.value
}
export async function createSession() {
  const { workspace } = await post('workspace/initializeDefault', {})
  if (!workspace?.workspaceId) throw Error('没有可用的工作区')
  const { sessionId } = await post('session/create', {
    request: { workspaceId: workspace.workspaceId, agentPreset: 'tavern' },
  })
  if (!sessionId) throw Error('没有收到会话编号')
  await post('agentPresets/select', { agentId: sessionId, agentPreset: 'tavern' })
  return sessionId as string
}

type Chunk = { type: string; index: number; blockType?: string; text?: string }
export function followSession(clean: (source: string) => string): NonNullable<MobileAdapter['watch']> {
  return (sessionId, update, refresh) => {
    let socket: WebSocket | undefined,
      retry: number | undefined,
      delay = 1000
    let disposed = false
    const idle = () => update({ running: false, partial: '' })
    function reconnect() {
      if (disposed || document.hidden || retry !== undefined) return
      retry = window.setTimeout(() => {
        retry = undefined
        connect()
      }, delay)
      delay = Math.min(delay * 2, 30000)
    }
    function connect() {
      if (disposed || socket || document.hidden) return
      const url = new URL('/api/remote.mux', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      let ws: WebSocket
      try {
        ws = socket = new WebSocket(url)
      } catch {
        reconnect()
        return
      }
      let attempt = '',
        next = 0,
        text = ''
      const visible = new Set<number>()
      function append(chunk: Chunk) {
        if (chunk.type === 'block-start' && chunk.blockType === 'text') visible.add(chunk.index)
        if (chunk.type === 'text-delta' && visible.has(chunk.index) && typeof chunk.text === 'string')
          text += chunk.text
        if (chunk.type === 'block-end') visible.delete(chunk.index)
      }
      function emit() {
        update({ running: true, partial: clean(text).replace(/<StatusPlaceHolderImpl\s*\/>/gi, '') })
      }
      ws.onopen = () => {
        if (socket === ws)
          ws.send(
            JSON.stringify({
              type: 'open',
              streamId: 'story',
              endpoint: 'session/follow',
              payload: {
                args: {
                  request: {
                    address: { kind: 'session', sessionId },
                    activate: true,
                    assistantStream: true,
                    maxMessages: 1,
                  },
                },
              },
            }),
          )
      }
      ws.onmessage = (event) => {
        if (socket !== ws) return
        try {
          const packet = JSON.parse(event.data)
          if (packet.streamId !== 'story') return
          if (packet.type === 'error' || packet.type === 'end') {
            ws.close()
            return
          }
          const value = packet.value
          if (value?.type === 'snapshot') {
            delay = 1000
            const active = value.assistantStream?.activeAttempt
            if (active) {
              attempt = active.attemptId
              next = active.nextIndex
              for (const record of active.stream) {
                if (record.type === 'chunk') append(record.chunk)
                if (record.type === 'text-chunks' && visible.has(record.index)) text += record.texts.join('')
              }
              emit()
            } else idle()
            refresh()
          } else if (value?.type === 'event') {
            if (value.event.type === 'turn/start') {
              text = ''
              emit()
            }
            if (value.event.type === 'turn/end') {
              idle()
              refresh()
            }
          } else if (value?.type === 'assistant-stream') {
            const f = value.frame
            if (f.type === 'start') {
              attempt = f.attemptId
              next = 0
              text = ''
              visible.clear()
              emit()
            } else if (f.attemptId !== attempt || f.index !== next) ws.close()
            else if (f.type === 'chunk') {
              next++
              append(f.chunk)
              emit()
            } else if (f.type === 'end') {
              attempt = ''
              text = ''
              emit()
              refresh()
            }
          }
        } catch {
          ws.close()
        }
      }
      ws.onclose = () => {
        if (socket === ws) {
          socket = undefined
          idle()
          refresh()
          reconnect()
        }
      }
    }
    function disconnect() {
      clearTimeout(retry)
      retry = undefined
      const old = socket
      socket = undefined
      old?.close()
    }
    function resume() {
      disconnect()
      if (!document.hidden) connect()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    connect()
    return () => {
      disposed = true
      disconnect()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }
}

// Read the workspace baseline on each list mount. Do not activate any session.
export function archives(update: (ids: string[]) => void) {
  const ws = new WebSocket(new URL('/api/remote.mux', location.href).href.replace(/^http/, 'ws'))
  const timeout = setTimeout(() => ws.close(), 8000)
  ws.onopen = () =>
    ws.send(
      JSON.stringify({
        type: 'open',
        streamId: 'archives',
        endpoint: 'workspace/follow',
        payload: { args: {} },
      }),
    )
  ws.onmessage = (e) => {
    const frame = JSON.parse(e.data)
    if (frame.value?.type === 'baseline') {
      update(frame.value.value.archivedSessionIds)
      ws.close()
    }
  }
  return () => {
    clearTimeout(timeout)
    ws.close()
  }
}
