import { turnStartIndex } from './session-turn-input.js'

/**
 * When a foreground turn is aborted by the user before `step/start`, DSH's
 * `ReactLoopInbox.returnClaims()` prepends the claimed user message(s) back to
 * `next-turn` right before `turn/end`. Because the UI shows the turn as aborted,
 * those ghost messages stay invisible in the queue and cause the next send to
 * fire two turns back-to-back.
 *
 * Returns the exact message IDs that existed in `next-turn` prior to `turn/start`
 * and were re-inserted at `next-turn[0]` during the unopened, user-aborted turn.
 */
export function abortedTurnReturnedInboxIds(events, turn) {
  if (!Array.isArray(events) || !Number.isFinite(Number(turn))) return []
  const targetTurn = Number(turn)
  const start = turnStartIndex(events, targetTurn)
  if (start < 0) return []

  const priorIds = new Set()
  for (let i = 0; i < start; i++) {
    const event = events[i]
    if (event?.type !== 'agent/inbox/spliced') continue
    const target = event.data?.target || 'next-turn'
    if (target !== 'next-turn' || !Array.isArray(event.data?.inserted)) continue
    for (const message of event.data.inserted) {
      if (typeof message?.id === 'string' && message.id) priorIds.add(message.id)
    }
  }
  if (priorIds.size === 0) return []

  const returned = new Set()
  for (let i = start + 1; i < events.length; i++) {
    const event = events[i]
    if (!event) continue
    if (event.type === 'turn/start' && Number(event.data?.turn) !== targetTurn) break
    if (event.type === 'step/start' && Number(event.data?.turn) === targetTurn) return []
    if (event.type === 'turn/end' && Number(event.data?.turn) === targetTurn) {
      const reason = event.data?.reason
      if (reason?.kind !== 'aborted' || reason?.reason?.kind !== 'user') return []
      break
    }
    if (event.type !== 'agent/inbox/spliced') continue
    const target = event.data?.target || 'next-turn'
    const removedCount = Number(event.data?.removedCount) || 0
    if (target !== 'next-turn' || Number(event.data?.start) !== 0 || removedCount > 0) continue
    if (!Array.isArray(event.data?.inserted)) continue
    for (const message of event.data.inserted) {
      if (typeof message?.id === 'string' && priorIds.has(message.id)) returned.add(message.id)
    }
  }
  return [...returned]
}

export function discardAbortedTurnReturnedInbox(agent, events, turn) {
  const ids = abortedTurnReturnedInboxIds(events, turn)
  if (ids.length === 0 || !agent?.inbox || typeof agent.inbox.remove !== 'function') return []
  const removed = []
  for (const id of ids) {
    try {
      if (agent.inbox.remove(id)) removed.push(id)
    } catch (_error) { /* session or inbox already closed */ }
  }
  return removed
}
