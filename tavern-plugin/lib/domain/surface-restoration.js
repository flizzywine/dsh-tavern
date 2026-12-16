import { upgradeReferences, SESSION_UPGRADE_EVENT } from './session-upgrade-references.js'
import { createSessionSurfaceMutator } from './session-surface-mutations.js'
import { randomUUID } from 'node:crypto'
import { createDetachedSessionPreview, sessionEvents } from './session-events.js'

export function restoredSurfaceSeqs(events) {
  return new Set(events.flatMap(event => Array.isArray(event.data?.tavernRestoredSurfaceSeqs) ? event.data.tavernRestoredSurfaceSeqs : []))
}

/**
 * Number of leading surface nodes a restore keeps. A system head is the fixed
 * background, not story history: DSH rewrites it in place when the prompt
 * changes (a card update) and allows no other edit of node 0, so the current
 * head stands in for whichever head the saved surface had.
 */
export function sharedSurfacePrefix(events, nodes, targetNodes) {
  const systemHead = list => events[list[0]]?.type === 'system/message'
  let prefix = nodes.length > 0 && systemHead(nodes) && systemHead(targetNodes) ? 1 : 0
  while (prefix < nodes.length && prefix < targetNodes.length && nodes[prefix] === targetNodes[prefix]) prefix++
  return prefix
}

/** Restore a saved surface through new events; never mutate the append-only log. */
export function restoreSurface(session, targetNodes, formatVersion = 4) {
  const events = sessionEvents(session)
  const references = upgradeReferences(events)
  targetNodes = targetNodes.map(seq => references.sequence(seq, formatVersion))
  const nodes = [...session.surface.nodes]
  let prefix = sharedSurfacePrefix(events, nodes, targetNodes)
  // Tool-result replacements must target a tool result. Start at an earlier
  // user/assistant node when a checkpoint splits a tool interaction.
  while (prefix > 0 && events[targetNodes[prefix]]?.type === 'tool/result') prefix--
  const sources = targetNodes.slice(prefix).map(seq => events[seq])
  if (!sources.length) {
    if (prefix === nodes.length) return
    throw new Error('保存的上下文为空，无法撤销回退')
  }
  if (sources.some(event => !event || !['user/message', 'assistant/message', 'system/message', 'tool/result'].includes(event.type))) throw new Error('保存的原生上下文已不可用')
  const markerIndex = sources.findLastIndex(event => event.type !== 'tool/result')
  const shadowed = nodes.slice(prefix)
  const mutations = createSessionSurfaceMutator(session, events)
  // One edit step for the whole restore: a tool-result placeholder and its
  // replacement must land in the same turn/step, or the host rejects the
  // replacement ("tool/result surface replacement may change only content").
  mutations.editStep(() => {
  for (let i = 0; i < sources.length; i++) {
    const original = sources[i]
    const data = structuredClone(original.data)
    let replaced = i === 0 ? shadowed : []
    if (!replaced.length) {
      // Empty append-origin placeholders keep restored copies out of the human
      // transcript; replacements restore the exact model-visible messages.
      const placeholder = original.type === 'tool/result' ? structuredClone(original.data) : {
        turn: Number(original.data.turn) || 0, step: Number(original.data.step) || 1,
        id: randomUUID(), role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-surface-restore' }
      }
      if (original.type === 'tool/result') placeholder.message.content[0].content = []
      const placeholderEvent = mutations.append(original.type === 'tool/result' ? original.type : 'user/message', placeholder, { surfaceOp: 'append' })
      replaced = [typeof placeholderEvent === 'number' ? placeholderEvent : placeholderEvent.seq]
    }
    if (i === markerIndex) data.tavernRestoredSurfaceSeqs = shadowed
    mutations.replace(original.type, data, { start: replaced[0], end: replaced.at(-1), sourceEventSeqs: [...new Set([...replaced, original.seq])] })
  }
  })
}

export function preflightSurfaceRestore(session, nodes, formatVersion = 4) {
  const preview = createDetachedSessionPreview(session)
  if (!preview) return
  restoreSurface(preview, nodes, formatVersion)
}

/** Resuming a persisted session appends a seed marker, not a context edit. */
export function unchangedSinceRollback(session, afterCount, formatVersion = 4) {
  const events = sessionEvents(session)
  afterCount = upgradeReferences(events).count(afterCount, formatVersion)
  return Number.isSafeInteger(afterCount) && afterCount >= 0 && afterCount <= events.length
    && events.slice(afterCount).every(event => (event.type === 'session/end-seed' || event.type === SESSION_UPGRADE_EVENT) && event.surfaceOp === undefined)
}

export function canUndoRollbackForChat(chat) {
  const saved = chat?.rollbackUndo
  return Boolean(saved?.version === 1 && saved.ready === true
    && saved.branchId === chat.timeline?.branchId && saved.revision === chat.timeline?.revision
    && saved.lifecycleRevision === Number(chat.tavernHelperLifecycleRevision || 0))
}

export function canUndoRollback(chat, session) {
  const saved = chat?.rollbackUndo
  // The storage counter is not part of the undo contract: settlements, display
  // captures and worldbook syncs bump it on their own schedule without touching
  // the story, and requiring it to match froze the undo button for good. Branch,
  // timeline revision, lifecycle and the native surface carry the real state.
  return Boolean(canUndoRollbackForChat(chat) && session
    && unchangedSinceRollback(session, saved.foreground.afterCount, saved.foreground.formatVersion || 3))
}
