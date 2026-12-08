import { sessionScanState } from './session-events.js'

// Durable coordinate map carried by the upgraded Session, so journal revisions
// and old undo points need not be rewritten (or committed in a second store).
export const SESSION_UPGRADE_EVENT = 'dsh-tavern/session-upgrade-v1'

const NOOP_REFERENCES = Object.freeze({
  sequence(seq) { return seq },
  count(count) { return count },
  turn(event) { return Number(event?.data?.turn) }
})
const markerCache = new WeakMap()

export function upgradeReferences(events) {
  const marker = sessionScanState(events).lastUpgradeMarker
  if (!marker) return NOOP_REFERENCES
  const cached = markerCache.get(marker)
  if (cached) return cached
  const sequences = new Map(marker.data.seqMap || [])
  const turns = new Map(marker.data.storyTurns || [])
  const resolved = Object.freeze({
    sequence(seq, formatVersion) { return formatVersion >= 4 ? seq : sequences.get(seq) ?? seq },
    count(count, formatVersion) {
      if (formatVersion >= 4) return count
      return count === marker.data.sourceEventCount ? marker.seq : sequences.get(count) ?? count
    },
    turn(event) { return turns.get(event?.seq) ?? Number(event?.data?.turn) },
  })
  markerCache.set(marker, resolved)
  return resolved
}

/** A migrated administrative edit still belongs to its original story round. */
export function storyEventTurn(event) {
  const original = event?.type === 'assistant/message' ? event.data?.message?.source?.tavernStoryTurn : undefined
  return Number.isSafeInteger(original) ? original : Number(event?.data?.turn)
}

export function upgradedAnchor(anchor, references) {
  if (!anchor || anchor.formatVersion >= 4) return anchor
  return { ...anchor, input: references.sequence(anchor.input, anchor.formatVersion), reply: references.sequence(anchor.reply, anchor.formatVersion), formatVersion: 4 }
}
