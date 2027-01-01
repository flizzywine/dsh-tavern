import { inputKind } from './session-turn-input.js'
import { sessionEvents } from './session-events.js'
import { ownedRetiredForegroundSessions } from './game-footprint.js'

export const turnRepairInputFields = ['id', 'sessionId', 'turnRepairInputs',
  'retiredForegroundSessionIds', 'retiredForegroundOwner', 'forkedFrom', 'importedSave']
const metadata = { source: 'foreground.turn-repair-input', touchUpdatedAt: false }
const records = chat => Array.isArray(chat?.turnRepairInputs) ? chat.turnRepairInputs : []
const attachmentsOf = row => (Array.isArray(row.content) ? row.content : [])
  .filter(part => ['image', 'file'].includes(part.type) && part.attachment?.attachmentId)
function canDetach(row) {
  if (row.content === undefined) return Boolean(row.text)
  if (!Array.isArray(row.content)) return false
  const count = attachmentsOf(row).length
  return count > 0 && row.content.filter(part => part.type !== 'text').length === count
}

function draftScope(chat, sessionId) {
  const owned = new Set([sessionId, ...ownedRetiredForegroundSessions(chat)])
  return {
    ready: row => owned.has(row.sessionId) && row.state === 'ready' && canDetach(row),
    restored: row => owned.has(row.sessionId) && row.state === 'restored',
    claimed: row => owned.has(row.sessionId) && row.state === 'claimed' && canDetach(row) &&
      (row.claimSessionId ?? row.sessionId) === sessionId
  }
}

export function turnRepairFileForPreview(chat, sessionId, attachmentId) {
  return turnRepairAttachment(chat, sessionId, attachmentId, { type: 'file' })
}

export function turnRepairAttachment(chat, sessionId, attachmentId, { type, inputId, name } = {}) {
  if (!attachmentId || chat?.sessionId !== sessionId) return
  const scope = draftScope(chat, sessionId)
  for (const row of records(chat)) {
    if (inputId && row.id !== inputId) continue
    const current = row.sessionId === sessionId && row.state !== 'closed'
    if (!current && !scope.ready(row) && !scope.restored(row) && !scope.claimed(row)) continue
    const part = attachmentsOf(row).find(block => (!type || block.type === type) &&
      block.attachment.attachmentId === attachmentId && (name === undefined || (block.attachment.name || '') === name))
    if (part) return part.attachment
  }
}

export function blockedTurnRepairIds(chat, sessionId, messages) {
  const entries = records(chat)
  if (!entries.length) return new Set()
  const ids = new Set(messages.map(message => message.id))
  return new Set(entries.filter(row => row.sessionId === sessionId && ids.has(row.id)).map(row => row.id))
}

// Older and newer hosts both expose the durable splice log. Replaying the
// affected identities distinguishes an ended claim from an explicit removal.
function inputDisposition(events, row) {
  const queues = { 'next-step': [], 'next-turn': [] }
  let ended = false, canceled = false
  for (const { type, data } of events) {
    if (type === 'user/message' && data?.id === row.id) return 'executed'
    if (type === 'turn/end' && data?.turn === row.turn) {
      ended = true
      if (data.reason?.kind === 'aborted' && data.reason.reason?.kind === 'user') return 'canceled'
    }
    if (type !== 'agent/inbox/spliced') continue
    const queue = queues[data.target || 'next-turn']
    if (!queue) continue
    const inserted = (data.inserted || []).map(message => message.id)
    const removed = queue.splice(data.start, data.removedCount || 0, ...inserted)
    if (removed.includes(row.id) && data.outcome === 'canceled') canceled = true
    if (inserted.includes(row.id)) canceled = false
  }
  if (canceled) return 'canceled'
  return ended ? 'ended' : 'unknown'
}

export function createTurnRepairInputs({ updateHeader, readHeader, withAgent, flush, publish }) {
  const detachingHere = new Set()
  const removedHere = new Set()
  const keyOf = row => JSON.stringify([row.sessionId, row.id])
  const update = (chatId, fn) => updateHeader(chatId, turnRepairInputFields, head => {
    const entries = fn(records(head), head)
    return entries ? { turnRepairInputs: entries } : undefined
  }, metadata)

  async function capture(chatId, sessionId, turn, messages) {
    const rows = messages.filter(message => inputKind(message) === 'player' && typeof message.id === 'string' && message.id)
      .map(message => {
        const parts = message.content || []
        const text = parts.filter(part => part.type === 'text').map(part => part.text).join('\n')
        const content = parts.some(part => part.type !== 'text') ? structuredClone(parts) : undefined
        return { sessionId, id: message.id, turn, text, state: 'pending', ...(content ? { content } : {}) }
      })
    if (!rows.length) return
    const saved = await update(chatId, (existing, head) => {
      if (head.sessionId !== sessionId) return
      const ids = new Set(existing.map(keyOf))
      return [...existing, ...rows.filter(row => {
        const key = keyOf(row)
        if (ids.has(key)) return false
        ids.add(key)
        return true
      })]
    })
    if (saved?.sessionId === sessionId) {
      const persisted = new Set(records(saved).filter(row => row.text && !row.content).map(keyOf))
      return rows.filter(row => persisted.has(keyOf(row))).map(row => row.id)
    }
  }

  async function settle(chat, report) {
    const targetId = report.session.sessionId || chat?.sessionId
    const originalId = report.session.rotatedFrom || targetId
    const active = records(chat).filter(row => row.sessionId === originalId &&
      (row.state === 'pending' || row.state === 'detaching'))
    if (!active.length || report.session.rotated) return true
    const results = new Map()
    const change = (states) => update(chat.id, (rows, head) => {
      if (head.sessionId !== targetId) return
      return rows.map(row => {
        const state = states.get(keyOf(row))
        if (!state || !['pending', 'detaching'].includes(row.state)) return row
        if (state === 'closed') {
          const { content: _content, ...identity } = row
          return { ...identity, state, text: '' }
        }
        return { ...row, state }
      })
    })
    await withAgent(originalId, async agent => {
      const idle = () => agent && (!agent.phase?.kind || agent.phase.kind === 'idle') && agent.status !== 'running'
      const inbox = agent?.inbox
      if (!idle() || !Array.isArray(inbox?.nextTurn) || !Array.isArray(inbox.nextStep)) return
      const queued = id => [...inbox.nextTurn, ...inbox.nextStep].some(message => message.id === id)
      const detach = new Map()
      let events = sessionEvents(agent.session)
      for (const row of active) {
        if (!canDetach(row) || !queued(row.id) || inputDisposition(events, row) !== 'ended') continue
        if (row.state === 'pending') detach.set(keyOf(row), 'detaching')
      }
      if (detach.size) {
        if (typeof inbox.remove !== 'function') return
        for (const key of detach.keys()) detachingHere.add(key)
        const saved = await change(detach)
        if (saved?.sessionId !== targetId || !idle()) return
        events = sessionEvents(agent.session)
      }
      for (const row of active) {
        const key = keyOf(row)
        const disposition = inputDisposition(events, row)
        if (queued(row.id)) {
          if (!idle() || !canDetach(row) || disposition !== 'ended' || typeof inbox.remove !== 'function') continue
          if (!inbox.remove(row.id)) continue
          removedHere.add(key)
          if (queued(row.id)) continue
        } else if (disposition === 'executed') {
          results.set(key, 'closed')
          continue
        } else if (disposition === 'canceled' && !removedHere.has(key)) {
          // Across a process failure, the host log has no actor for inbox.remove.
          // Preserve an ambiguous transfer with its original content.
          const interrupted = row.state === 'detaching' && !detachingHere.has(key)
          results.set(key, interrupted ? 'uncertain' : 'closed')
          continue
        } else if (disposition !== 'ended' && !removedHere.has(key)) continue
        if (canDetach(row)) results.set(key, 'ready')
      }
      if (results.size) await flush(agent.session)
    })
    if (results.size) {
      await change(results)
      for (const key of results.keys()) {
        detachingHere.delete(key)
        removedHere.delete(key)
      }
      publish(targetId)
    }
    return active.every(row => !canDetach(row) || results.has(keyOf(row)))
  }

  async function draft(sessionId, { action, id, client }) {
    const chat = await readHeader(sessionId, turnRepairInputFields)
    if (!chat || chat.sessionId !== sessionId) return {}
    if (typeof client !== 'string' || client.length !== 36) return {}
    if (action === 'list') {
      const scope = draftScope(chat, sessionId)
      const available = row => scope.ready(row) || (scope.claimed(row) && row.client === client)
      return { rows: records(chat).filter(row => available(row) || scope.restored(row))
        .map(row => ({ id: row.id, text: row.text, attachments: attachmentsOf(row),
          canRestore: available(row) && Boolean(row.text) })) }
    }
    if (!['claim', 'release', 'received'].includes(action) || typeof id !== 'string') return {}
    const saved = await update(chat.id, (rows, head) => {
      if (head.sessionId !== sessionId) return
      const scope = draftScope(head, sessionId)
      return rows.map(row => {
        if (row.id !== id) return row
        // Keep the native input identity. Only the browser claim belongs to the current track.
        if (action === 'claim' && scope.ready(row) && row.text) return { ...row, state: 'claimed', client, claimSessionId: sessionId }
        if (!scope.claimed(row) || row.client !== client) return row
        const { claimSessionId: _claim, ...released } = row
        if (action === 'received') return { ...released, state: attachmentsOf(row).length ? 'restored' : 'closed', text: '', client: '' }
        if (action === 'release') return { ...released, state: 'ready', client: '' }
        return row
      })
    })
    if (action !== 'claim') publish(sessionId)
    if (saved?.sessionId !== sessionId) return {}
    const scope = draftScope(saved, sessionId)
    const row = records(saved).find(row => row.id === id && scope.claimed(row) && row.client === client)
    return { text: row?.text }
  }

  return { capture, settle, draft }
}
