import { randomUUID } from 'node:crypto'
import { storyEventTurn } from './session-upgrade-references.js'
import { isCompactionCheckpoint } from './compaction-checkpoint.js'
import { inputAttachments } from './player-input-content.js'
import { isRescuedHistoryMessage } from './chat-history-rescue.js'
import { createSessionSurfaceMutator, replaceSessionSurface } from './session-surface-mutations.js'
import { restoredSurfaceSeqs } from './surface-restoration.js'
import { sessionEvents, surfaceReplacementRange } from './session-events.js'
import { createSurfaceOwnership, planSurfaceRecovery, planSurfaceRange, SurfaceRecoveryError, OWNED } from './surface-recovery.js'
import { inputEventsForTurn, inputKind, isTurnInput, isNewTurnInput, isNewPlayerInput, isFailedTurnEnd } from './session-turn-input.js'
import { resolveRoundAnchor } from './round-anchor.js'
import { isProducerSource, sourceProducerName } from './message-source.js'

const FOREGROUND_FORMS = new Set(['foreground-frame', 'worldbook-snapshot', 'snapshot', 'variable-changes'])
const TOMBSTONE_PRODUCERS = new Set([
  'dsh-tavern-failed-turn-cleanup',
  'dsh-tavern-regeneration-abort',
  'dsh-tavern-context-window'
])

const obj = value => (value !== null && typeof value === 'object' ? value : null)
const arr = value => (Array.isArray(value) ? value : [])
const posInt = value => Number.isSafeInteger(value) && value > 0
const nonNegInt = value => Number.isSafeInteger(value) && value >= 0
const trimStr = value => (typeof value === 'string' ? value.trim() : '')
const sortedNums = values => [...new Set(values)].sort((a, b) => a - b)
const seqOf = entry => (typeof entry === 'number' ? entry : Number(entry?.seq))

function eventAt(events, seq) {
  const direct = events[seq]
  if (direct && Number(direct.seq) === Number(seq)) return direct
  return events.find(event => event && Number(event.seq) === Number(seq)) || null
}

function bySeqMap(events) {
  const map = new Map()
  for (const event of events) {
    if (event && Number.isFinite(Number(event.seq))) map.set(Number(event.seq), event)
  }
  return map
}

function splitRuns(items, isBreak) {
  const runs = []
  for (const item of items) {
    if (isBreak(item)) {
      if (runs.at(-1)?.length) runs.push([])
      continue
    }
    if (!runs.length) runs.push([])
    runs.at(-1).push(item)
  }
  return runs.filter(run => run.length)
}

// The native turn whose row a surface node draws (decoupled from story turn).
export function surfaceTurnOfSeq(events, seq) {
  const turn = Number(eventAt(events, seq)?.data?.turn)
  return posInt(turn) ? turn : null
}

function contentText(value) {
  const content = obj(value)?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => obj(block)?.type === 'text' && typeof block.text === 'string' && block.text)
    .map(block => block.text)
    .join('\n')
    .trim()
}

// Failed-turn replay resends native player/replay inputs; synthetic regen inputs belong to regenerate recovery.
const isReplayableInputSource = source => ['player', 'replay'].includes(inputKind({ source: obj(source) }))

// Resend replay input with kind='user' so the host renders an input row while preserving request identity.
function replayInputSource(source) {
  const value = obj(source) || {}
  const next = { kind: 'user' }
  const rpcId = trimStr(value.rpcId)
  if (rpcId) next.rpcId = rpcId
  if (trimStr(value.clientTimeZone)) next.clientTimeZone = value.clientTimeZone
  return next
}

function modelSourceOf(event) {
  const source = obj(obj(obj(event?.data)?.message)?.source)
  return source?.kind === 'model' ? source : null
}

const isModelAssistant = event => event?.type === 'assistant/message' && modelSourceOf(event) !== null

const isForegroundContext = event =>
  event?.type === 'user/message' &&
  isProducerSource(event.data?.source, 'dsh-tavern') &&
  FOREGROUND_FORMS.has(event.data?.source?.form)

const isRollbackUserTombstone = event =>
  event?.type === 'user/message' && TOMBSTONE_PRODUCERS.has(sourceProducerName(event.data?.source))

function isRollbackAssistantTombstone(event, events) {
  if (!isModelAssistant(event)) return false
  const content = event.data?.message?.content
  if (!Array.isArray(content) || content.length !== 0 || event.surfaceOp?.op !== 'replace') return false
  return arr(event.sourceEventSeqs).some(seq => eventAt(events, seq)?.type === 'user/message')
}

const isActiveModelAssistant = (event, events) => isModelAssistant(event) && !isRollbackAssistantTombstone(event, events)
const isIgnoredTailNode = (event, events) => isRollbackAssistantTombstone(event, events) || isRollbackUserTombstone(event) || isForegroundContext(event)
const isStoryBoundary = (event, events) =>
  isCompactionCheckpoint(event) ||
  (event?.type === 'user/message' && (isTurnInput(event.data) || !event.data?.source)) ||
  isActiveModelAssistant(event, events)

function modelTurns(events, seqs) {
  const turns = new Set()
  for (const seq of seqs) {
    const event = eventAt(events, seq)
    const turn = storyEventTurn(event)
    if (isModelAssistant(event) && posInt(turn)) turns.add(turn)
  }
  return sortedNums(turns)
}

export function regenerationAttemptTurns(input) {
  const events = arr(input?.events)
  const eventStart = Math.max(0, Number(input?.eventStart) || 0)
  const end = regenerationAttemptEnd(events, eventStart)
  const belongs = createSurfaceOwnership(events).classify(event => event.seq >= eventStart && event.seq < end)
  return modelTurns(events, events.filter(event => event && belongs(event.seq) === OWNED).map(event => event.seq))
}

// Durable list of native turns whose previous body was replaced by a visible regeneration projection.
export function supersededRegenerationTurns({ events = [], nodes = [], keepTurns = [] } = {}) {
  const visible = new Set(nodes.map(Number))
  const turns = new Set()
  const rounds = []
  for (const event of events) {
    if (event?.type !== 'assistant/message' || event.surfaceOp?.op !== 'replace') continue
    if (visible.size && !visible.has(Number(event.seq))) continue
    const story = Number(event.data?.message?.source?.tavernStoryTurn)
    if (!(story > 0)) continue
    const currentTurn = Number(event.data?.turn)
    const round = { body: contentText(event.data?.message), turns: new Set() }
    const seen = new Set()
    const collect = sourceSeqs => {
      for (const seq of arr(sourceSeqs)) {
        if (seen.has(seq)) continue
        seen.add(seq)
        const original = eventAt(events, seq)
        if (original?.type !== 'assistant/message') continue
        const turn = Number(original.data?.turn)
        if (!posInt(turn) || turn === currentTurn) continue
        if (contentText(original.data?.message) !== '') { turns.add(turn); round.turns.add(turn) }
        if (original.surfaceOp?.op === 'replace' && Number(original.data?.message?.source?.tavernStoryTurn) === story) {
          collect(original.sourceEventSeqs)
        }
      }
    }
    collect(event.sourceEventSeqs)
    if (round.body && round.turns.size) rounds.push(round)
  }
  if (!turns.size || !rounds.length) return sortedNums(turns)
  // Keep one drawable append copy per regenerated round if hiding all superseded turns would leave it blank.
  const drawable = new Map()
  for (const event of events) {
    if (event?.type !== 'assistant/message' || event.surfaceOp !== 'append') continue
    const turn = Number(event.data?.turn)
    if (!posInt(turn)) continue
    const body = contentText(event.data?.message)
    if (!drawable.has(body)) drawable.set(body, new Set())
    drawable.get(body).add(turn)
  }
  const mapped = arr(keepTurns).map(Number)
  const keep = []
  for (const round of rounds) {
    const copies = [...(drawable.get(round.body) || [])]
    if (copies.some(turn => !turns.has(turn))) continue
    const turn = mapped.find(v => round.turns.has(v)) ?? copies.find(v => round.turns.has(v))
    if (turn !== undefined) keep.push(turn)
  }
  for (const turn of keep) turns.delete(turn)
  return sortedNums(turns)
}

// Maps story turn -> native turn where the committed body is drawable in the transcript (#283).
export function projectedReplyTurns({ events = [], nodes = [] } = {}) {
  const visible = new Set(nodes.map(Number))
  const bySeq = bySeqMap(events)
  const turns = new Map()
  for (const event of events) {
    if (event?.type !== 'assistant/message') continue
    if (visible.size && !visible.has(Number(event.seq))) continue
    const source = event.data?.message?.source
    const story = Number(source?.tavernStoryTurn)
    if (!posInt(story)) continue
    if (event.surfaceOp === 'append') { turns.set(story, Number(event.data.turn)); continue }
    if (source?.provider === 'dsh-tavern' && source?.model === 'native-repair') continue
    if (event.surfaceOp?.op !== 'replace') continue
    const range = surfaceReplacementRange(event.surfaceOp)
    const end = bySeq.get(Number(range.end))
    const drawn = end?.type === 'assistant/message' && end.surfaceOp === 'append' ? Number(end.data?.turn) : NaN
    if (posInt(drawn)) { turns.set(story, drawn); continue }
    const copy = events.findLast(src =>
      src?.type === 'assistant/message' && src.surfaceOp === 'append' &&
      Number(src.seq) >= Number(range.start) && Number(src.seq) <= Number(range.end) &&
      contentText(src.data?.message) !== '' && Number(src.data?.turn) > 0 && Number(src.data?.turn) !== story
    )
    turns.set(story, copy ? Number(copy.data.turn) : Number(event.data?.turn))
  }
  return turns
}

export function abortedRegenerationTurns(input) {
  const events = arr(input?.events)
  const seqs = []
  for (const event of events) {
    if (event?.type === 'user/message' && isProducerSource(event.data?.source, 'dsh-tavern-regeneration-abort')) {
      seqs.push(...arr(event.sourceEventSeqs))
    }
  }
  return modelTurns(events, seqs)
}

// Follows provenance through rollback assistant tombstones (including consumed failed-turn cleanups).
export function rolledBackSurfaceTurns(events) {
  const restored = restoredSurfaceSeqs(events)
  const bySeq = bySeqMap(events)
  const turns = new Set()
  const visited = new Set()
  const visit = seq => {
    if (visited.has(seq)) return
    visited.add(seq)
    const event = bySeq.get(Number(seq))
    if (!event) return
    const turn = storyEventTurn(event)
    if (isModelAssistant(event) && posInt(turn)) turns.add(turn)
    if (event.surfaceOp?.op === 'replace') for (const src of arr(event.sourceEventSeqs)) visit(src)
  }
  for (const event of events) {
    if (restored.has(event.seq) || !isRollbackAssistantTombstone(event, events)) continue
    for (const seq of arr(event.sourceEventSeqs)) visit(seq)
  }
  return sortedNums(turns)
}

export function regenerationInputTurns(events) {
  const turns = new Set()
  let open = null, opened = false
  for (const event of arr(events)) {
    if (event?.type === 'turn/start') { open = Number(event.data?.turn); opened = false }
    else if (event?.type === 'turn/end') { if (opened && posInt(open)) turns.add(open); open = null }
    else if (open !== null && event?.type === 'user/message' && event.surfaceOp === 'append' &&
      isProducerSource(event.data?.source, 'dsh-tavern-regen')) opened = true
  }
  return sortedNums(turns)
}

// Keep a suppressed turn's player input visible when a drawn or active reply adopted it.
export function keptPlayerInputTurns(input = {}) {
  const events = arr(input.events)
  const replyTurns = new Set(arr(input.replyTurns).map(Number).filter(posInt))
  const suppressed = new Set(arr(input.suppressed).map(Number).filter(posInt))
  if (!replyTurns.size || !suppressed.size) return []
  const openTurn = Number(input.openTurn)
  const bodies = new Map()
  let turn = null, lastInput = null, queued = []
  for (const event of events) {
    if (!event) continue
    if (event.type === 'turn/start') {
      turn = Number(event.data?.turn)
      for (const item of queued) item.turn = turn
      queued = []
    } else if (event.type === 'turn/end') {
      turn = null
    } else if (event.type === 'user/message' && event.surfaceOp === 'append' && event.data?.source?.kind === 'user') {
      if (!contentText(event.data)) continue
      const item = { seq: Number(event.seq), turn }
      if (turn === null) queued.push(item)
      lastInput = item
    } else if (event.type === 'assistant/message' && event.surfaceOp === 'append' && contentText(event.data?.message)) {
      const owner = Number(event.data?.turn)
      if (posInt(owner)) bodies.set(owner, { seq: Number(event.seq), input: lastInput })
    }
  }
  const kept = new Set()
  for (const reply of replyTurns) {
    const source = bodies.get(reply)?.input ?? (posInt(openTurn) && reply === openTurn ? lastInput : null)
    if (source && suppressed.has(Number(source.turn))) kept.add(Number(source.turn))
  }
  return sortedNums(kept)
}

export function foregroundSuppressedTurns(chat, events) {
  return sortedNums(
    arr(chat?.suppressedDshTurns)
      .concat(abortedRegenerationTurns({ events }), rolledBackSurfaceTurns(events))
      .map(Number)
      .filter(posInt)
  )
}

// Derive display suppression for turn/end error nodes superseded by legacy empty regeneration replacements.
export function supersededRegenerationErrorTurns(input) {
  const events = arr(input?.events)
  const syntheticTurns = new Set(arr(input?.suppressedDshTurns).map(Number))
  if (!syntheticTurns.size) return []
  const bySeq = new Map(), endings = new Map(), failures = [], hidden = new Set()
  for (const event of events) {
    if (!event || !Number.isSafeInteger(event.seq)) continue
    bySeq.set(event.seq, event)
    if (event.type === 'turn/end') {
      endings.set(Number(event.data.turn), event)
      if (event.data.reason?.kind === 'error') failures.push(event)
    }
    const op = event.surfaceOp
    const content = event.data?.message?.content
    if (!isModelAssistant(event) || op?.op !== 'replace' || !Array.isArray(content) || content.length !== 0) continue
    const range = surfaceReplacementRange(op)
    const body = bySeq.get(range.end)
    const turn = storyEventTurn(body)
    const end = endings.get(turn)
    if (!isModelAssistant(body) || !syntheticTurns.has(turn) || turn === Number(event.data.turn)) continue
    if (!end || end.seq <= body.seq || end.seq >= event.seq || end.data.reason.kind !== 'completed') continue
    if (!arr(body.data.message.content).some(b => b.type === 'text' && trimStr(b.text))) continue
    for (const failure of failures) {
      if (failure.seq >= range.start && failure.seq <= range.end) hidden.add(Number(failure.data.turn))
    }
  }
  return sortedNums(hidden)
}

export function locateRegenerationSurface(input) {
  const events = arr(input?.events)
  const nodes = arr(input?.nodes)
  const storedSeq = Number(input?.seq)
  if (nonNegInt(storedSeq)) {
    const index = nodes.findIndex(node => Number(node) === storedSeq)
    const event = index >= 0 ? eventAt(events, storedSeq) : null
    if (isActiveModelAssistant(event, events)) {
      const turn = Number(input?.turn)
      return Object.freeze({
        assistantSeq: Number(nodes[index]),
        source: modelSourceOf(event),
        turn: posInt(turn) ? turn : storyEventTurn(event)
      })
    }
  }
  const findLastAssistant = (predicate, resolveTurn) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const event = eventAt(events, nodes[i])
      if (!isModelAssistant(event) || !predicate(event)) continue
      return Object.freeze({ assistantSeq: Number(nodes[i]), turn: resolveTurn(event), source: modelSourceOf(event) })
    }
    return null
  }
  const messageId = typeof input?.messageId === 'string' ? input.messageId : ''
  if (messageId) return findLastAssistant(event => event.data?.message?.id === messageId, storyEventTurn)
  const turn = Number(input?.turn)
  if (!posInt(turn)) return null
  const byTurn = findLastAssistant(event => Number(event.data?.turn) === turn || storyEventTurn(event) === turn, () => turn)
  if (byTurn) return byTurn
  const wanted = arr(input?.texts).filter(v => typeof v === 'string').map(v => v.trim()).filter(Boolean)
  if (!wanted.length) return null
  const compact = v => v.replace(/\s+/g, '')
  const matches = v => v !== '' && (wanted.includes(v) || wanted.some(text => compact(text) === compact(v)))
  return findLastAssistant(event => matches(contentText(event.data?.message)), () => turn)
}

/** Native bodies no saved row accounts for, in message order. */
export function unclaimedRegenerationSurfaces(input) {
  const events = arr(input?.events), nodes = arr(input?.nodes), messages = arr(input?.messages)
  const targetIndex = Number(input?.assistantIndex)
  const claimed = new Set()
  for (let i = 0; i < messages.length; i++) {
    const row = messages[i]
    if (i === targetIndex || row?.role !== 'assistant') continue
    const storedSeq = Number(row.nativeAnchor?.reply)
    const match = locateRegenerationSurface({
      events, nodes,
      seq: nonNegInt(storedSeq) ? storedSeq : undefined,
      turn: row.turn,
      texts: [row.text, row.sourceText, row.projectionText]
    })
    if (match) claimed.add(Number(match.assistantSeq))
  }
  const orphans = []
  for (const seq of nodes) {
    if (claimed.has(Number(seq))) continue
    const event = eventAt(events, seq)
    if (isActiveModelAssistant(event, events)) {
      orphans.push(Object.freeze({ assistantSeq: Number(seq), source: modelSourceOf(event), turn: storyEventTurn(event) }))
    }
  }
  return orphans
}

// Failed turns that left the model surface via cleanup tombstones, still visible until cleared.
export function pendingFailedSurfaceTurns({ events = [], nodes = [], suppressed = [] }) {
  const hidden = new Set(suppressed.map(Number))
  let ownership, failures
  const turns = new Set()
  for (let i = nodes.length - 1; i >= 0; i--) {
    const event = eventAt(events, nodes[i])
    if (isRollbackAssistantTombstone(event, events) || isForegroundContext(event)) continue
    if (!isRollbackUserTombstone(event)) break
    if (sourceProducerName(event.data.source) !== 'dsh-tavern-failed-turn-cleanup') continue
    ownership ??= createSurfaceOwnership(events)
    failures ??= turnIntervals(events).filter(interval => interval.failed && !hidden.has(interval.turn))
    const failed = new Set(modelTurns(events, arr(event.sourceEventSeqs)))
    const origin = ownership.firstOrigin(event.seq)
    const interval = failures.find(item => origin > item.start && origin < item.end)
    if (interval && ownership.classify(c => c.seq > interval.start && c.seq < interval.end)(event.seq) === OWNED) {
      failed.add(interval.turn)
    }
    for (const turn of failed) if (posInt(turn) && !hidden.has(turn)) turns.add(turn)
  }
  return sortedNums(turns)
}

export function replayableFailedTurn(input) {
  const events = arr(input?.events)
  let lastEnd = null
  for (const event of events) {
    if (event?.type !== 'turn/end' || !Number.isSafeInteger(Number(event.seq)) || !posInt(storyEventTurn(event))) continue
    if (!lastEnd || Number(event.seq) > Number(lastEnd.seq)) lastEnd = event
  }
  if (!lastEnd || !isFailedTurnEnd(lastEnd.data?.reason?.kind || '')) return null
  const turn = Number(lastEnd.data.turn)
  const endSeq = Number(lastEnd.seq)
  let startSeq = -1
  for (const event of events) {
    if (event?.type !== 'turn/start' || !Number.isSafeInteger(Number(event.seq))) continue
    if (Number(event.seq) > endSeq) return null
    if (storyEventTurn(event) === turn) startSeq = Math.max(startSeq, Number(event.seq) || 0)
  }
  if (startSeq < 0) return null
  for (const event of events) {
    if (event?.type !== 'user/message') continue
    const seq = Number(event.seq)
    if (!Number.isSafeInteger(seq) || seq <= startSeq || seq >= endSeq) continue
    if (!isReplayableInputSource(event.data?.source) || !isNewTurnInput(event)) continue
    const userText = contentText(event.data)
    const attachments = inputAttachments(event.data?.content)
    if (!userText && !attachments.length) continue
    return Object.freeze({
      turn, startSeq, endSeq, userText,
      ...(attachments.length ? { inputAttachments: attachments } : {}),
      source: replayInputSource(event.data?.source)
    })
  }
  return null
}

/** Index of a player row the story never answered, or -1. */
export function unansweredTailIndex(chat) {
  const messages = arr(chat?.messages)
  const index = messages.length - 1
  const message = obj(messages[index])
  if (!message || message.role !== 'user' || message.greeting === true || message.source?.kind === 'import') return -1
  return index
}

// Native tail user with no assistant after it is an unfinished story input.
export function replayablePersistedTurn(chat, { events = [], nodes = [] } = {}) {
  if (!['story', 'script'].includes(chat?.mode || 'story')) return null
  const messages = arr(chat?.messages)
  const message = obj(messages.at(-1))
  if (message?.role !== 'user' || message.native !== true) return null
  const hasText = typeof message.sourceText === 'string' || typeof message.text === 'string'
  const userText = typeof message.sourceText === 'string' ? message.sourceText : (typeof message.text === 'string' ? message.text : '')
  const attachments = Array.isArray(message.inputAttachments) ? structuredClone(message.inputAttachments) : []
  if (hasText && userText.trim() === '' && !attachments.length) return null
  const failedTurn = Number(obj(chat?.foregroundError)?.turn)
  const source = replayInputSource(message.source)
  if (!source.rpcId) source.rpcId = randomUUID()
  const target = {
    persisted: true,
    messageIndex: messages.length - 1,
    turn: posInt(failedTurn) ? failedTurn : 0,
    userText,
    ...(message.placeholder === true ? { placeholder: true } : {}),
    ...(attachments.length ? { inputAttachments: attachments } : {}),
    source
  }
  if (target.turn > 0) return Object.freeze(target)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const seq = Number(nodes[i])
    const event = eventAt(events, seq)
    if (isModelAssistant(event)) break
    if (!isNewPlayerInput(event)) continue
    const eventRequest = trimStr(event.data?.source?.rpcId)
    const matches = eventRequest && source.rpcId ? eventRequest === source.rpcId
      : userText.trim() !== '' && contentText(event.data) === userText.trim()
    if (!matches) break
    const start = events.findLast(item => item?.type === 'turn/start' && Number(item.seq) < seq)
    const turn = surfaceTurnOfSeq(events, seq) || Number(start?.data?.turn) || 0
    if (posInt(turn)) target.turn = turn
    break
  }
  return Object.freeze(target)
}

function activeTailPlayerInputs({ events = [], nodes = [], currentRequestId = '' } = {}) {
  const activeRpcIds = new Set()
  const submittedRpcIds = new Set()
  const unkeyedTexts = new Map()
  const reqId = trimStr(currentRequestId)
  if (reqId) activeRpcIds.add(reqId)
  const track = (source, container) => {
    const rpcId = trimStr(source?.rpcId)
    if (rpcId) activeRpcIds.add(rpcId)
    else if (source?.kind === 'user') {
      const trimmed = trimStr(contentText(container))
      if (trimmed) unkeyedTexts.set(trimmed, (unkeyedTexts.get(trimmed) || 0) + 1)
    }
  }
  for (let i = nodes.length - 1; i >= 0; i--) {
    const event = eventAt(events, Number(nodes[i]))
    if (isActiveModelAssistant(event, events)) break
    if (event?.type === 'user/message' && !isRollbackUserTombstone(event)) track(event.data?.source, event.data)
  }
  const queues = new Map()
  for (const event of arr(events)) {
    // Actual player messages remain story history even when failure cleanup
    // shadows their native model surface. An inbox insertion alone is not proof.
    if (isNewPlayerInput(event) && !isRollbackUserTombstone(event)) {
      const rpcId = trimStr(event.data?.source?.rpcId)
      if (rpcId) submittedRpcIds.add(rpcId)
    }
    if (event?.type !== 'agent/inbox/spliced') continue
    const target = typeof event.data?.target === 'string' && event.data.target ? event.data.target : 'next-turn'
    const queue = queues.get(target) || []
    queue.splice(Math.max(0, Number(event.data?.start) || 0), Math.max(0, Number(event.data?.removedCount) || 0), ...arr(event.data?.inserted))
    queues.set(target, queue)
  }
  for (const queue of queues.values()) for (const item of queue) track(item?.source, item)
  return { activeRpcIds, submittedRpcIds, unkeyedTexts }
}

// Prune only orphaned, unsubmitted placeholders. A durable player message is
// independent of whether the model produced a reply or the native surface retained it.
export function supersededTailPlayerInputIndices(messages, options = {}) {
  const length = Number(messages?.length)
  if (!posInt(length)) return []
  const { activeRpcIds, submittedRpcIds, unkeyedTexts } = activeTailPlayerInputs(options)
  const indices = []
  for (let i = length - 1; i >= 0; i--) {
    const row = obj(messages[i])
    if (!row) break
    if (row.role === 'assistant') { if (row.placeholder !== true) break; continue }
    if (row.role !== 'user' || row.native !== true || row.greeting === true || posInt(Number(row.turn)) || row.placeholder !== true) continue
    const rpcId = trimStr(row.source?.rpcId)
    if (rpcId && (activeRpcIds.has(rpcId) || submittedRpcIds.has(rpcId))) continue
    const text = String(row.sourceText ?? row.text ?? '').trim()
    const remaining = text ? (unkeyedTexts.get(text) || 0) : 0
    if (remaining > 0) { unkeyedTexts.set(text, remaining - 1); continue }
    indices.push(i)
  }
  return indices.sort((a, b) => a - b)
}

export function pruneSupersededTailPlayerInputs(chat, options = {}) {
  if (!chat || !Array.isArray(chat.messages)) return 0
  const indices = supersededTailPlayerInputIndices(chat.messages, options)
  if (!indices.length) return 0
  const next = [...chat.messages]
  for (let i = indices.length - 1; i >= 0; i--) next.splice(indices[i], 1)
  chat.messages = next
  return indices.length
}

/** 存档行记着的原生位置就是这一条：投影/修复换了轮号也仍然是这一轮。 */
export function anchoredToSaveRow(target, row) {
  const reply = Number(row?.nativeAnchor?.reply ?? NaN)
  return nonNegInt(reply) && reply === Number(target?.assistantSeq)
}

export function locateRollbackSurface(input) {
  const events = arr(input?.events), nodes = arr(input?.nodes)
  let userIndex = -1
  const anchored = resolveRoundAnchor({ events, nodes }, input?.anchor)
  const anchoredInput = anchored?.input !== null && anchored?.input !== undefined ? eventAt(events, anchored.input) : null
  if (anchoredInput?.type === 'user/message' && isTurnInput(anchoredInput.data)) userIndex = nodes.indexOf(anchored.input)
  for (let i = nodes.length - 1; userIndex < 0 && i >= 0; i--) {
    const event = eventAt(events, nodes[i])
    if (isCompactionCheckpoint(event)) return null
    if (event?.type === 'user/message' && (isTurnInput(event.data) || !event.data?.source)) { userIndex = i; break }
  }
  if (userIndex < 0) return null

  let assistantIndex = -1, assistantEvent = null, source = null
  for (let i = nodes.length - 1; i > userIndex; i--) {
    const event = eventAt(events, nodes[i])
    if (isActiveModelAssistant(event, events)) {
      assistantIndex = i
      assistantEvent = event
      source = modelSourceOf(event)
      break
    }
  }
  if (assistantIndex < 0) return null

  const eventsBySeq = bySeqMap(events)
  const admitted = inputEventsForTurn(events, storyEventTurn(assistantEvent))
  const roundInputs = new Set(admitted.map(event => Number(event.seq)))
  if (roundInputs.has(Number(nodes[userIndex]))) {
    // Old saves may lack an anchor. Recover the first visible input from
    // the reply's own turn before shadowing any part of the surface.
    if (!anchoredInput) {
      const first = nodes.findIndex(seq => roundInputs.has(Number(seq)))
      if (first >= 0) userIndex = first
    }
  } else {
    roundInputs.clear()
    roundInputs.add(Number(nodes[userIndex]))
  }
  const { shadowedSeqs } = planSurfaceRange({
    nodes, start: nodes[userIndex], end: nodes.at(-1),
    accepts: seq => {
      const event = eventsBySeq.get(Number(seq))
      if (isRollbackUserTombstone(event) || isRollbackAssistantTombstone(event, events)) return true
      if (event?.type === 'user/message' && isNewTurnInput(event)) return roundInputs.has(Number(seq))
      return true
    },
    message: '回退消息归属不一致，无法安全清理'
  })
  return Object.freeze({
    userSeq: Number(nodes[userIndex]),
    assistantSeq: Number(nodes[assistantIndex]),
    endSeq: Number(shadowedSeqs.at(-1)),
    turn: Math.max(0, storyEventTurn(assistantEvent) || 0),
    step: Math.max(1, Number(assistantEvent.data?.step) || 1),
    source,
    shadowedSeqs: Object.freeze(shadowedSeqs.slice())
  })
}

/** Re-shadow rounds the save already rolled back when the native shadow was lost before saving. */
export function reshadowRolledBackRounds(session, turns) {
  const done = []
  for (;;) {
    let target
    try { target = locateRollbackSurface({ events: sessionEvents(session), nodes: session.surface?.nodes || [] }) }
    catch (error) { if (error instanceof SurfaceRecoveryError) break; throw error }
    if (!target || !turns.has(target.turn) || done.includes(target.turn)) break
    const { toolReplay: _toolReplay, replayState: _replayState, ...source } = target.source
    replaceSessionSurface(session, 'assistant/message', {
      turn: target.turn, step: target.step,
      message: { id: `tavern-rollback-repair:${target.turn}:${target.assistantSeq}`, role: 'assistant', content: [], source }
    }, { start: target.userSeq, end: target.endSeq, sourceEventSeqs: [...target.shadowedSeqs] })
    done.push(target.turn)
  }
  return done
}

export function planRegenerationSurface(input) {
  const events = arr(input?.events), nodes = arr(input?.nodes)
  const oldAssistantSeq = Number(input?.oldAssistantSeq)
  const eventStart = Math.max(0, Number(input?.eventStart) || 0)
  const oldAssistantIndex = nodes.indexOf(oldAssistantSeq)
  if (oldAssistantIndex < 0) throw new Error('旧正文已经不在当前模型消息面中')

  const ownership = createSurfaceOwnership(events)
  const end = regenerationAttemptEnd(events, eventStart)
  const inAttempt = seq => Number(seq) >= eventStart && Number(seq) < end
  let finalAssistantSeq = null
  for (let i = nodes.length - 1; i > oldAssistantIndex; i--) {
    const seq = Number(nodes[i])
    if (inAttempt(seq) && isModelAssistant(ownership.eventAt(seq))) { finalAssistantSeq = seq; break }
  }
  if (finalAssistantSeq === null && input?.allowStreamedAttempt === true) {
    // Streamed-abort rescue writes assistant/attempt without assistant/message; sweep attempt nodes with old body.
    for (let i = nodes.length - 1; i > oldAssistantIndex; i--) {
      if (inAttempt(Number(nodes[i]))) { finalAssistantSeq = Number(nodes[i]); break }
    }
    if (finalAssistantSeq === null) finalAssistantSeq = oldAssistantSeq
  }
  if (finalAssistantSeq === null) throw new SurfaceRecoveryError('重新生成流程未在当前模型消息面中产生正文')

  const failed = turnIntervals(events).filter(interval => interval.failed && interval.end < eventStart)
  const residue = ownership.classify(event => failed.some(interval => event.seq > interval.start && event.seq < interval.end))
  const accepts = seq => seq === oldAssistantSeq || inAttempt(seq) || residue(seq) === OWNED ||
    isRollbackUserTombstone(ownership.eventAt(seq)) || isRollbackAssistantTombstone(ownership.eventAt(seq), events)
  const between = nodes.slice(oldAssistantIndex, nodes.indexOf(finalAssistantSeq) + 1).map(Number)
  const foreign = new Set(between.filter(seq => !accepts(seq)))
  const story = [...foreign].find(seq => isModelAssistant(ownership.eventAt(seq)))
  if (story !== undefined) throw new SurfaceRecoveryError('重新生成消息归属不一致，无法安全清理', story)

  const [main, ...rest] = splitRuns(between, seq => foreign.has(seq)).map(run =>
    planSurfaceRange({ nodes, start: run[0], end: run.at(-1), accepts, message: '重新生成消息归属不一致，无法安全清理' })
  )
  if (nodes.slice(nodes.indexOf(finalAssistantSeq) + 1).some(seq =>
    !isRollbackUserTombstone(ownership.eventAt(seq)) && !isRollbackAssistantTombstone(ownership.eventAt(seq), events)
  )) {
    throw new SurfaceRecoveryError('重新生成后已有新的消息，无法安全清理')
  }
  return Object.freeze({ ...main, finalAssistantSeq, cleanups: Object.freeze(rest) })
}

/** The committed body replaces the old reply; later runs of the attempt become empty markers. */
export function regenerationProjection(replacement, data, operationId) {
  return {
    data,
    range: { start: replacement.start, end: replacement.end, sourceEventSeqs: [...replacement.shadowedSeqs] },
    cleanups: arr(replacement.cleanups).map((run, index) => ({
      data: { id: `tavern-regen-cleanup:${operationId}:${index}`, role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-regeneration-abort' } },
      range: { start: run.start, end: run.end, sourceEventSeqs: [...run.shadowedSeqs] }
    }))
  }
}

function collapseAppendedRegenerationInput(session, projection) {
  if (projection.native === null) return null
  const anchor = { ...projection.native }
  const inputSeq = Number(anchor.input)
  if (!nonNegInt(inputSeq)) return { nativeAnchor: anchor }
  const events = sessionEvents(session)
  const nodes = arr(session?.surface?.nodes).map(Number)
  const baseId = 'tavern-regen-append-input:' + (projection.operationId || `${projection.storyTurn || 0}:${inputSeq}`)
  const rIdx = nodes.indexOf(inputSeq)
  if (rIdx < 0) {
    const existing = events.find(e => e?.type === 'user/message' && e.data?.id === baseId)
    if (existing && nodes.includes(Number(existing.seq))) anchor.input = Number(existing.seq)
    return { nativeAnchor: anchor }
  }
  const regenEvent = eventAt(events, inputSeq)
  if (regenEvent?.type !== 'user/message' || inputKind(regenEvent.data) !== 'regenerate') return { nativeAnchor: anchor }
  let pIdx = -1
  for (let i = rIdx - 1; i >= 0; i--) {
    const ev = eventAt(events, nodes[i])
    if (isCompactionCheckpoint(ev) || isActiveModelAssistant(ev, events)) break
    if (ev?.type === 'user/message' && inputKind(ev.data) === 'player') pIdx = i
  }
  const replySeq = Number(anchor.reply)
  const replyIdx = Number.isSafeInteger(replySeq) ? nodes.indexOf(replySeq) : -1
  const tailEvents = (replyIdx > rIdx ? nodes.slice(rIdx + 1, replyIdx) : nodes.slice(rIdx + 1)).map(s => eventAt(events, s))
  const isRulesUpdate = ev => ev?.type === 'user/message' &&
    isProducerSource(ev.data?.source, 'dsh-tavern') && ev.data.source.trace?.writingRulesSnapshot?.schemaVersion === 1
  try {
    if (pIdx >= 0) {
      const keepIndices = new Set()
      if (!tailEvents.some(isRulesUpdate)) {
        for (let i = rIdx - 1; i > pIdx; i--) {
          if (isRulesUpdate(eventAt(events, nodes[i]))) { keepIndices.add(i); break }
        }
      }
      if (!keepIndices.size) {
        const replaced = replaceSessionSurface(session, 'user/message', {
          ...structuredClone(eventAt(events, nodes[pIdx]).data), id: baseId
        }, { start: nodes[pIdx], end: nodes[rIdx], sourceEventSeqs: nodes.slice(pIdx, rIdx + 1) })
        const seq = seqOf(replaced)
        if (Number.isSafeInteger(seq)) anchor.input = seq
      } else {
        const rangeIndices = Array.from({ length: rIdx - pIdx }, (_, k) => pIdx + 1 + k)
        splitRuns(rangeIndices, i => keepIndices.has(i)).forEach((run, runIndex) => {
          const seqs = run.map(i => nodes[i])
          replaceSessionSurface(session, 'user/message', {
            id: `${baseId}:cleanup:${runIndex}`, role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-regeneration-abort' }
          }, { start: seqs[0], end: seqs.at(-1), sourceEventSeqs: seqs })
        })
        anchor.input = nodes[pIdx]
      }
    } else {
      const replaced = replaceSessionSurface(session, 'user/message', {
        ...structuredClone(regenEvent.data), id: baseId, source: { kind: 'user' }
      }, { start: inputSeq, end: inputSeq, sourceEventSeqs: [inputSeq] })
      const seq = seqOf(replaced)
      if (Number.isSafeInteger(seq)) anchor.input = seq
    }
  } catch { /* 宿主不支持替换时保持原锚点，由请求期投影兜底折叠 */ }
  return { nativeAnchor: anchor }
}

/** Idempotent surface projection; ensures a drawable append copy when replacing a non-append tail. */
export function applyRegenerationProjection(session, projection) {
  if (projection.kind === 'append-round' && projection.native !== undefined) {
    return collapseAppendedRegenerationInput(session, projection)
  }
  if (projection.kind === 'append-round') return applyIndependentRoundProjection(session, projection)
  const events = sessionEvents(session)
  const body = arr(projection.data?.message?.content).filter(b => b?.type === 'text').map(b => b.text).join('')
  const endEvent = events.find(e => Number(e?.seq) === Number(projection.range?.end))
  const needsTranscriptCopy = body !== '' && endEvent?.type === 'assistant/message' && endEvent.surfaceOp !== 'append'
  const replaceCleanups = () => {
    for (const cleanup of arr(projection.cleanups)) replaceSessionSurface(session, 'user/message', cleanup.data, cleanup.range)
  }
  if (!needsTranscriptCopy) {
    replaceSessionSurface(session, 'assistant/message', projection.data, projection.range)
    replaceCleanups()
    return
  }
  const shown = events.find(e =>
    e?.type === 'assistant/message' && e.surfaceOp === 'append' &&
    Number(e.seq) > Number(projection.range?.end) &&
    arr(e.data?.message?.content).some(b => b?.type === 'text' && b.text === body)
  )
  const copySeq = shown ? Number(shown.seq) : -1
  const from = arr(session?.surface?.nodes).map(Number).indexOf(Number(projection.range?.start))
  if (from < 0) {
    if (copySeq < 0) replaceSessionSurface(session, 'assistant/message', projection.data, projection.range)
    replaceCleanups()
    return
  }
  const surface = createSessionSurfaceMutator(session)
  surface.editStep(() => {
    const shownSeq = copySeq >= 0 ? copySeq : seqOf(surface.append('assistant/message', projection.data, { surfaceOp: 'append' }))
    const to = session.surface.nodes.map(Number).indexOf(shownSeq)
    if (to < from) return
    surface.replace('assistant/message', projection.data, {
      start: projection.range.start,
      end: shownSeq,
      sourceEventSeqs: session.surface.nodes.slice(from, to + 1).map(Number)
    })
  })
  replaceCleanups()
}

function applyIndependentRoundProjection(session, projection) {
  const needsInput = Boolean(projection.input?.id)
  const storedInputSeq = Number(projection.inputSeq)
  const hasStoredInput = nonNegInt(storedInputSeq)
  const locate = () => {
    const events = sessionEvents(session)
    return {
      input: needsInput
        ? events.find(e => e.type === 'user/message' && e.data?.id === projection.input.id)
        : hasStoredInput
          ? events.find(e => Number(e.seq) === storedInputSeq && e.type === 'user/message') || null
          : null,
      reply: events.find(e => e.type === 'assistant/message' && e.data?.message?.id === projection.data?.message?.id)
    }
  }
  let found = locate()
  if (!found.reply) {
    const surface = createSessionSurfaceMutator(session)
    surface.editStep((turn, step) => {
      if (Number.isSafeInteger(projection.attemptEventStart)) {
        clearRegenerationAttemptSurface({
          session,
          eventStart: projection.attemptEventStart,
          id: () => `${projection.input?.id || projection.data?.message?.id || randomUUID()}:attempt-cleanup`
        })
      }
      if (needsInput && projection.failedTurn) {
        clearFailedTurnSurface({ session, turn: projection.failedTurn, id: () => `${projection.input.id}:cleanup` })
      }
      if (needsInput && !found.input) surface.append('user/message', { ...projection.input, turn }, { surfaceOp: 'append' })
      surface.append('assistant/message', { ...projection.data, turn, step }, { surfaceOp: 'append', sourceEventSeqs: [] })
    })
    found = locate()
  }
  if (((needsInput || hasStoredInput) && !found.input) || !found.reply) throw new Error('补写正文缺少已提交的原生消息')
  const anchor = { formatVersion: 4, turn: Number(found.reply.data.turn), reply: Number(found.reply.seq) }
  if (found.input) anchor.input = Number(found.input.seq)
  return { nativeAnchor: anchor }
}

/** 查找 eventStart 之前仍残留在 surface 上、最近一次失败轮的原生轮号（用于失败尾重生成清理原失败轮）。 */
export function lastFailedTurnBefore({ events = [], nodes = [], eventStart = Infinity } = {}) {
  const visible = arr(nodes).map(Number)
  if (!visible.length) return null
  const boundary = Number.isFinite(Number(eventStart)) ? Number(eventStart) : Infinity
  const intervals = turnIntervals(arr(events))
  for (let i = intervals.length - 1; i >= 0; i--) {
    const interval = intervals[i]
    if (interval.failed && interval.start < boundary && visible.some(seq => seq > interval.start && seq < interval.end)) {
      return interval.turn
    }
  }
  return null
}

/** Turns cut off without ending (the server stopped mid-reply) whose nodes the model still sees. */
export function interruptedSurfaceTurns({ events = [], nodes = [] }) {
  const visible = nodes.map(Number)
  return turnIntervals(events)
    .filter(interval => interval.interrupted && visible.some(seq => seq > interval.start && seq < interval.end))
    .map(interval => interval.turn)
}

function turnIntervals(events) {
  const starts = new Map(), intervals = []
  for (const event of events) {
    if (!event) continue
    const turn = storyEventTurn(event)
    if (event.type === 'turn/start') {
      for (const [open, start] of [...starts]) {
        if (open !== turn) {
          intervals.push({ turn: open, start, end: event.seq, failed: true, interrupted: true })
          starts.delete(open)
        }
      }
      starts.set(turn, event.seq)
    } else if (event.type === 'turn/end' && starts.has(turn)) {
      intervals.push({ turn, start: starts.get(turn), end: event.seq, failed: isFailedTurnEnd(event.data?.reason?.kind) })
      starts.delete(turn)
    }
  }
  return intervals
}

function regenerationAttemptEnd(events, eventStart) {
  let started = false
  for (const event of events) {
    if (!event || event.seq < eventStart) continue
    if (event.type === 'turn/end' || isNewPlayerInput(event)) return event.seq
    if (event.type === 'turn/start') { if (started) return event.seq; started = true }
    else if (event.surfaceOp === 'append' && ['user/message', 'assistant/message', 'tool/result'].includes(event.type)) started = true
  }
  return Infinity
}

function planTurnTailCut({ nodes, startSeq, endSeq }) {
  const seqs = nodes.map(Number)
  let index = seqs.length
  while (index > 0 && seqs[index - 1] > startSeq && seqs[index - 1] < endSeq) index -= 1
  if (index === seqs.length) return null
  return Object.freeze({ start: seqs[index], end: seqs.at(-1), shadowedSeqs: Object.freeze(seqs.slice(index)) })
}

export function planFailedTurnSurface(input) {
  const events = arr(input?.events), nodes = arr(input?.nodes)
  const turn = Math.max(0, Number(input?.turn) || 0)
  const interval = turnIntervals(events).findLast(item => item.turn === turn)
  if (!interval) return null
  const { start: startSeq, end: endSeq } = interval
  try {
    return planSurfaceRecovery({
      nodes,
      ownership: input.ownership || createSurfaceOwnership(events),
      selectOrigin: event => event.seq > startSeq && event.seq < endSeq,
      inScope: event => event.seq > startSeq,
      ignore: isRollbackUserTombstone,
      message: '失败回合的模型消息面不是连续区间，无法安全清理'
    })
  } catch (error) {
    if (!(error instanceof SurfaceRecoveryError)) throw error
    return planTurnTailCut({ nodes, startSeq, endSeq })
  }
}

function writePluginTombstone(session, cleanup, kind, makeId) {
  if (!cleanup) return 0
  replaceSessionSurface(session, 'user/message', {
    id: (typeof makeId === 'function' ? makeId : randomUUID)(),
    role: 'user',
    content: [],
    source: { kind }
  }, { start: cleanup.start, end: cleanup.end, sourceEventSeqs: cleanup.shadowedSeqs })
  return cleanup.shadowedSeqs.length
}

export function clearFailedTurnSurface(input) {
  const session = input?.session
  if (!session || typeof session.append !== 'function') return 0
  const cleanup = planFailedTurnSurface({ events: sessionEvents(session), nodes: session.surface?.nodes, turn: input.turn })
  return writePluginTombstone(session, cleanup, 'plugin:dsh-tavern-failed-turn-cleanup', input.id)
}

/** Remove only the temporary DSH surface nodes appended by a regeneration attempt. */
export function clearRegenerationAttemptSurface(input) {
  const session = input?.session
  if (!session || typeof session.append !== 'function') return 0
  const nodes = arr(session.surface?.nodes)
  const eventStart = Math.max(0, Number(input?.eventStart) || 0)
  const events = sessionEvents(session)
  const end = regenerationAttemptEnd(events, eventStart)
  let cleanup
  try {
    cleanup = planSurfaceRecovery({
      nodes, ownership: createSurfaceOwnership(events),
      selectOrigin: event => event.seq >= eventStart && event.seq < end,
      inScope: event => event.seq >= eventStart,
      ignore: event => sourceProducerName(event?.data?.source) === 'dsh-tavern-regeneration-abort',
      message: '重新生成临时消息不是连续区间，无法安全清理'
    })
  } catch (error) {
    if (!(error instanceof SurfaceRecoveryError)) throw error
    cleanup = planTurnTailCut({ nodes, startSeq: eventStart - 1, endSeq: end === Infinity ? Number.MAX_SAFE_INTEGER : end })
  }
  return writePluginTombstone(session, cleanup, 'plugin:dsh-tavern-regeneration-abort', input.id)
}

export function hasRollbackMessages(messages) {
  const list = arr(messages)
  for (let i = list.length - 1; i >= 0; i--) {
    const message = obj(list[i])
    if (!message || message.role !== 'assistant' || message.greeting === true ||
      (message.placeholder === true && message.regenerationDiscarded !== true)) continue
    return obj(list[i - 1])?.role === 'user'
  }
  return false
}

// Recover only ended, uncommitted failures still present at the surface tail.
function unclearedFailedTail(chat, events, nodes) {
  const tail = nodes.findLast(seq => !isIgnoredTailNode(eventAt(events, seq), events))
  if (tail === undefined) return []
  const assistantRows = arr(chat.messages).filter(m => m?.role === 'assistant' && m.placeholder !== true)
  const latest = assistantRows.at(-1)
  const lastEvent = eventAt(events, tail)
  if (lastEvent?.type === 'assistant/message' &&
    (storyEventTurn(lastEvent) === Number(latest?.turn) || storyEventTurn(lastEvent) === Number(chat.regeneratedDshTurns?.[String(latest?.turn)]))) {
    return []
  }
  const committed = new Set([...assistantRows.map(m => Number(m.turn)), ...Object.values(chat.regeneratedDshTurns || {}).map(Number)])
  const intervals = turnIntervals(events)
  const ownership = createSurfaceOwnership(events)
  let remaining = [...nodes]
  const result = []
  while (remaining.length) {
    const event = eventAt(events, remaining.at(-1))
    if (isIgnoredTailNode(event, events)) { remaining.pop(); continue }
    const origin = ownership.firstOrigin(event?.seq)
    const interval = intervals.findLast(item =>
      (event?.type === 'assistant/message' && storyEventTurn(event) === item.turn) || (origin > item.start && origin < item.end)
    )
    if (!interval?.failed || committed.has(interval.turn)) break
    const plan = planFailedTurnSurface({ events, nodes, turn: interval.turn, ownership })
    if (!plan) break
    result.push(interval.turn)
    const removed = new Set(plan.shadowedSeqs)
    remaining = remaining.filter(seq => !removed.has(seq))
  }
  return result
}

function hasFailedBodyPlaceholder(chat) {
  const reply = chat.messages?.at(-1)
  if (reply?.role !== 'assistant' || reply.greeting === true || reply.placeholder !== true || reply.regenerationDiscarded === true) return false
  const turn = Number(reply.turn) || 0
  return turn > 0 && Object.values(chat.timeline?.operations || {}).some(op =>
    op?.kind === 'body' && Number(op.turn) === turn &&
    (op.status === 'failed' || op.status === 'cancelled' || op.bodyGeneration?.status === 'failed')
  )
}

function incompleteReplyTarget(chat, failedTurns) {
  const failedTurn = failedTurns.at(-1)
  const reply = chat.messages?.at(-1)
  if (reply?.role === 'assistant' && reply.greeting !== true) {
    const turn = Number(reply.turn) || 0
    const nativeTurn = Number(chat.regeneratedDshTurns?.[String(turn)]) || Number(reply.nativeAnchor?.turn) || turn
    if ((failedTurn === undefined || nativeTurn === failedTurn) &&
      (reply.incomplete === true || hasFailedBodyPlaceholder(chat) || (reply.placeholder === true && nativeTurn === failedTurn))) {
      return { kind: 'reply', turn, messageUid: reply.messageUid || null }
    }
  }
  return failedTurn === undefined ? null : { kind: 'failed-tail', turn: failedTurn }
}

function alreadyShadowedRollbackTarget(chat, latest, events, nodes) {
  const turn = Number(latest?.turn)
  const checkpoint = chat.timeline?.checkpoints?.at(-1)
  if (!Number.isSafeInteger(turn) || turn <= 1 || Number(checkpoint?.turn) !== turn || latest.placeholder || latest.incomplete) return null
  const resolved = resolveRoundAnchor({ events, nodes }, latest.nativeAnchor)
  if (!resolved || resolved.input === null || resolved.reply === null) return null
  const reply = eventAt(events, resolved.reply)
  const replyIndex = nodes.indexOf(resolved.reply)
  const boundary = seq => isStoryBoundary(eventAt(events, seq), events)
  if (replyIndex < 0 || !isRollbackAssistantTombstone(reply, events) || nodes.slice(replyIndex + 1).some(boundary)) return null
  if (resolved.input === resolved.reply) return { turn, alreadyShadowed: true }
  const input = eventAt(events, resolved.input)
  const inputIndex = nodes.indexOf(resolved.input)
  if (inputIndex < 0 || inputIndex >= replyIndex || input?.type !== 'user/message' || !isTurnInput(input.data) ||
    nodes.slice(inputIndex + 1, replyIndex).some(boundary)) return null
  return {
    turn, alreadyShadowed: true,
    cleanup: { userSeq: resolved.input, endSeq: resolved.reply, shadowedSeqs: nodes.slice(inputIndex, replyIndex + 1), source: modelSourceOf(reply) }
  }
}

function planRollbackAvailability(chat, { events = [], nodes = [] } = {}) {
  const unclearedTurns = unclearedFailedTail(chat, events, nodes)
  const failedTurns = sortedNums([...pendingFailedSurfaceTurns({ events, nodes, suppressed: chat.suppressedDshTurns || [] }), ...unclearedTurns])
  const clearIncompleteReplyTarget = incompleteReplyTarget(chat, failedTurns)
  if (failedTurns.length || hasFailedBodyPlaceholder(chat)) {
    return { canRollback: true, canClearIncompleteReply: true, clearIncompleteReplyTarget, failedTurns, unclearedTurns, target: null, reason: '' }
  }
  const messages = arr(chat.messages)
  const latest = messages.findLast(m => m?.role === 'assistant' && m.greeting !== true && !(m.placeholder === true && m.regenerationDiscarded !== true))
  if (isRescuedHistoryMessage(chat, latest)) {
    return { canRollback: false, canClearIncompleteReply: false, failedTurns, target: null, reason: '存档救援导入的历史不可回退，请发送新消息继续' }
  }
  const hasMessages = hasRollbackMessages(messages)
  const target = locateRollbackSurface({ events, nodes, anchor: latest?.nativeAnchor })
  const turn = Number(latest?.turn)
  const matchesTurn = Boolean(target && (!(turn > 0) || target.turn === turn || target.turn === Number(chat.regeneratedDshTurns?.[String(turn)])))
  const matchesAnchor = Boolean(target && !matchesTurn && anchoredToSaveRow(target, latest))
  const rollbackTarget = !hasMessages ? null : matchesTurn || matchesAnchor ? target : alreadyShadowedRollbackTarget(chat, latest, events, nodes)
  const canRollback = rollbackTarget !== null
  return {
    canRollback, canClearIncompleteReply: clearIncompleteReplyTarget !== null, clearIncompleteReplyTarget, failedTurns,
    target: rollbackTarget,
    reason: canRollback ? '' : hasMessages ? '当前轮次已不在可回退的消息流中，请继续发送新消息；历史正文仍保留。' : '当前没有可回退的已提交轮次'
  }
}

export function rollbackAvailability(chat, input = {}) {
  try { return planRollbackAvailability(chat, input) }
  catch (error) {
    if (!(error instanceof SurfaceRecoveryError)) throw error
    return { canRollback: false, canClearIncompleteReply: false, failedTurns: [], unclearedTurns: [], target: null, reason: error.message }
  }
}

export function failedTurnReplayAvailability({ chat = null, events = [], nodes = [], cleared = [], running = false } = {}) {
  const target = replayablePersistedTurn(chat, { events, nodes }) || replayableFailedTurn({ events })
  if (!target) return { target: null, reason: '当前没有待处理的失败回合' }
  if (target.persisted && target.placeholder === true && running === true) return { target: null, reason: '正在生成，请等待完成或停止后再撤回' }
  if (!target.persisted && cleared.map(Number).includes(target.turn)) return { target: null, reason: '这次失败已清除，请重新发送' }
  try {
    planFailedTurnSurface({ events, nodes, turn: target.turn })
    return { target, reason: '' }
  } catch (error) {
    if (!(error instanceof SurfaceRecoveryError)) throw error
    return { target: null, reason: error.message }
  }
}
