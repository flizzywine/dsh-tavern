import { sessionEvents } from './session-events.js'
import { toolResultsOf } from './tool-result-message.js'

/**
 * 当轮未提交 mod 工具结果内存缓冲（按 sessionId + turn 隔离），避免依赖原生 session.surface。
 */
export function createActiveTurnToolResults() {
  const bySession = new Map()
  function bucket(sessionId, turn) {
    const sid = String(sessionId || '')
    const t = Number(turn) || 0
    if (!sid || t <= 0) return null
    let entry = bySession.get(sid)
    if (!entry || entry.turn !== t) {
      entry = { turn: t, items: [] }
      bySession.set(sid, entry)
    }
    return entry
  }
  return Object.freeze({
    record(sessionId, turn, tool, text) {
      if (typeof text !== 'string' || !text) return
      const b = bucket(sessionId, turn)
      if (b) b.items.push({ tool: String(tool || ''), text })
    },
    read(sessionId, turn, tool) {
      const entry = bySession.get(String(sessionId || ''))
      if (!entry || entry.turn !== (Number(turn) || 0)) return []
      return entry.items.filter(item => item.tool === tool).map(item => item.text)
    },
    take(sessionId, turn) {
      const sid = String(sessionId || '')
      const entry = bySession.get(sid)
      if (!entry || (turn !== undefined && entry.turn !== (Number(turn) || 0))) return []
      bySession.delete(sid)
      return entry.items.slice()
    },
    clear(sessionId) {
      bySession.delete(String(sessionId || ''))
    }
  })
}

/**
 * A foreground tool's earlier successful results in this game, oldest first, as their text:
 * 优先从权威 Chat.messages[i].modToolResults 与当轮内存缓冲读取；老存档无记录时兼容回退原生 session.surface。
 */
export function surfaceToolResults(session, name, turn, { chat = null, activeResults = null } = {}) {
  const texts = []
  let hasChatSource = false
  if (Array.isArray(chat?.messages)) {
    for (const row of chat.messages) {
      if (!row || row.role !== 'assistant' || row.placeholder === true || row.regenerationDiscarded === true) continue
      if (!Array.isArray(row.modToolResults) || row.modToolResults.length === 0) continue
      hasChatSource = true
      for (const entry of row.modToolResults) {
        if (entry?.tool === name && typeof entry.text === 'string' && entry.text) texts.push(entry.text)
      }
    }
  }
  const active = Array.isArray(activeResults) ? activeResults.filter(text => typeof text === 'string' && text) : []
  if (hasChatSource || active.length > 0 || !session) {
    return texts.concat(active)
  }

  const events = sessionEvents(session)
  const visible = Array.isArray(session?.surface?.nodes) ? new Set(session.surface.nodes.map(Number)) : null
  const calls = new Set()
  for (let index = 0; index < events.length; index++) {
    const event = events[index], data = event?.data
    if (event?.type === 'tool/call' && data?.name === name) calls.add(data.callId)
    if (event?.type !== 'tool/result' || data?.error) continue
    if (visible && !visible.has(Number(event.seq ?? index)) && Number(data?.turn) !== Number(turn)) continue
    for (const result of toolResultsOf(data?.message)) {
      if (!calls.has(result.toolCallId) || result.isError) continue
      const text = result.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('')
      if (text) texts.push(text)
    }
  }
  return texts
}
