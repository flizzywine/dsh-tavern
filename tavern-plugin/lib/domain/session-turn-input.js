import { sessionEvents, sessionScanState } from './session-events.js'
import { isPluginSource, sourceProducerName } from './message-source.js'

// The one place that decides which message is a turn's input. Readers that
// guessed this separately drifted apart, and one of them took a template edit
// of an earlier input for a new turn's input (#196).

function str(value) { return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)) }

/** A turn that ended without a committed reply: an error, a stop, or a crash the
 * host closed on recovery ('interrupted'). Its input and partial reply are residue. */
export function isFailedTurnEnd(kind) { return kind === 'error' || kind === 'aborted' || kind === 'interrupted' }

/** Who sent an input: the player, a regenerate attempt, a legacy failed-turn replay, or nobody. */
export function inputKind(message) {
  const source = message && message.source
  if (!source) return null
  if (source.kind === 'user') return 'player'
  if (!isPluginSource(source)) return null
  const producer = sourceProducerName(source)
  return producer === 'dsh-tavern-regen' ? 'regenerate' : producer === 'dsh-tavern-replay' ? 'replay' : null
}

export function isTurnInput(message) { return inputKind(message) !== null }

/** A message the player (or a regenerate/replay) sent. Replacements rewrite an
 * earlier message in place — a template edit keeps the original source and
 * request id — and are never the input of the turn they happen to land in. */
export function isNewTurnInput(event) {
  return Boolean(event && event.type === 'user/message' && isTurnInput(event.data) && !(event.surfaceOp && typeof event.surfaceOp === 'object'))
}

/** A new message typed by the player, which ends any earlier regenerate attempt. */
export function isNewPlayerInput(event) {
  return isNewTurnInput(event) && inputKind(event.data) === 'player'
}

/** The DSH request id of a player's message; synthetic inputs have none. */
export function requestIdOf(message) {
  return inputKind(message) === 'player' ? str(message.source.rpcId).trim() : ''
}

/** Pre-step inputs are in host admission order. The first owns the round. */
export function requestIdForMessages(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (const message of list) {
    if (isTurnInput(message)) return requestIdOf(message)
  }
  return ''
}

/** Index of the latest turn/start event of this turn, or -1. */
export function turnStartIndex(events, turn) {
  const target = Number(turn)
  if (!Number.isFinite(target)) return -1
  const found = sessionScanState(events).turnStartIndexByTurn.get(target)
  return found === undefined ? -1 : found
}

/** Actual surface appends in this turn, including inputs admitted on later steps. */
export function inputEventsForTurn(session, turn, { firstStepOnly = false } = {}) {
  const events = Array.isArray(session) ? session : sessionEvents(session)
  const start = turnStartIndex(events, turn)
  const inputs = []
  if (start < 0) return inputs
  for (let index = start + 1; index < events.length; index++) {
    const event = events[index]
    if (event?.type === 'turn/end' || event?.type === 'turn/start') break
    if (firstStepOnly && event?.type === 'step/start' && Number(event.data?.step) > 1) break
    if (isNewTurnInput(event) && !event.data.source.repair) inputs.push(event)
  }
  return inputs
}

export function inputEventForTurn(session, turn) {
  return inputEventsForTurn(session, turn)[0] ?? null
}

/** The inbox is the host's durable staging area. A surface append proves
 * admission, and the latest insertion for its id supplies the original
 * content, before Tavern's prompt transforms. Edits and moves retain the id. */
export function playerInputsForTurn(session, turn) {
  const events = sessionEvents(session)
  const admitted = inputEventsForTurn(events, turn)
  if (inputKind(admitted[0]?.data) !== 'player') return []
  const playerEvents = admitted.filter(isNewPlayerInput)
  const inputs = playerEvents.map(event => event.data)
  if (!sessionScanState(events).eventTypes.has('agent/inbox/spliced')) return inputs
  const unresolved = new Map(inputs.flatMap((message, index) => message.id ? [[message.id, index]] : []))
  for (let index = events.length - 1; index >= 0 && unresolved.size; index--) {
    const event = events[index]
    if (event?.type !== 'agent/inbox/spliced') continue
    for (const message of event.data?.inserted || []) {
      const offset = unresolved.get(message?.id)
      const current = inputs[offset]
      if (!current || event.seq >= playerEvents[offset].seq || inputKind(message) !== 'player' || requestIdOf(message) !== requestIdOf(current)) continue
      inputs[offset] = message
      unresolved.delete(message.id)
    }
  }
  return inputs
}

export function userMessageForTurn(session, turn) {
  return inputEventForTurn(session, turn)?.data || ''
}

export function requestIdForTurn(session, turn) {
  return requestIdOf(userMessageForTurn(session, turn))
}

/** Player inputs that are still story: those of a failed or rejected turn are
 * residue the failed-turn cleanup removes, and never block recovery. */
export function storyPlayerInputs(events, from = 0) {
  const failed = new Set(events.filter(event => event?.type === 'turn/end' && isFailedTurnEnd(event.data?.reason?.kind)).map(event => Number(event.data.turn)))
  const found = []
  let turn = 0
  for (const event of events) {
    if (event?.type === 'turn/start') turn = Number(event.data?.turn) || 0
    // An input after a turn ended belongs to the next turn, not the failed one.
    else if (event?.type === 'turn/end') turn = 0
    else if (event && event.seq >= from && isNewPlayerInput(event) && !failed.has(turn)) found.push(event)
  }
  return found
}
