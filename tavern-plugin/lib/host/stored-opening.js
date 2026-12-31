import { nativeOpeningStages, openingFrame } from '../domain/native-opening.js'
import { readSessionStablePrefix } from '../domain/session-stable-prefix.js'
import { restoreSessionLog } from '../domain/session-upgrade.js'
import { sessionEventData } from '../domain/session-events.js'

async function openingBatch(handle, chatId, text) {
  const { header, inheritedEventCount } = handle
  if (header.version !== 4 || header.isSeeded || inheritedEventCount !== 0) return
  const { events } = await handle.read(0)
  if (openingFrame(events) !== 2) return
  const prefix = readSessionStablePrefix({ events })?.event
  if (prefix?.data.id !== 'tavern-session-prefix:' + header.id) return
  const surface = events.filter(event => event.surfaceOp !== undefined)
  if (surface.length !== 2 || surface[1] !== prefix || prefix.surfaceOp !== 'append') return
  const head = surface[0]
  if (head.type !== 'system/message' || head.surfaceOp !== 'append'
    || head.data?.message?.id !== 'tavern-system-head:' + header.id) return
  if (events.some(event => event.type === 'assistant/message'
    || (event.type === 'user/message' && event !== prefix))) return

  const seq = events.at(-1).seq + 1
  const time = Math.max(Date.now(), events.at(-1).time)
  const suffix = nativeOpeningStages(chatId, text).map(([type, data, intent], index) => ({
    type, seq: seq + index, time, data: sessionEventData({ header }, type, data),
    ...(intent ? { surfaceOp: intent.surfaceOp } : {})
  }))
  return { events, suffix }
}

/** Append through the host writer before SessionData opens and seals the interrupted turn. */
export async function recoverStoredOpening({ persistence, loadCatalog, sessionId, chatId, text }) {
  if (typeof persistence?.stat !== 'function' || typeof loadCatalog !== 'function') return
  try {
    const stored = await persistence.stat(sessionId)
    if (stored?.formatStatus !== 'current' || stored.header.version !== 4 || stored.header.isSeeded) return
    const reader = await persistence.open(sessionId, 'read')
    try {
      if (!await openingBatch(reader, chatId, text)) return
    } finally {
      await reader.close()
    }
    const catalog = await loadCatalog()
    if (catalog.currentVersion !== 4) return
    const writer = await persistence.open(sessionId, 'write')
    try {
      // A host or another window may have changed the log since the read.
      const batch = await openingBatch(writer, chatId, text)
      if (!batch) return
      restoreSessionLog({
        header: catalog.encodeCurrentHeader(writer.header, writer.inheritedEventCount),
        events: [...batch.events, ...batch.suffix].map(event => catalog.encodeCurrentEvent(event))
      }, catalog)
      await writer.append(batch.suffix)
      await writer.flush()
      return true
    } finally {
      await writer.close()
    }
  } catch (error) {
    if (error?.name !== 'SessionAlreadyOwnedError' && error?.name !== 'SessionPersistenceNotFoundError') throw error
  }
}
