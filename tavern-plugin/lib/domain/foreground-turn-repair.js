import { canFinishReservationTurn, sessionEvents, sessionScanState } from './session-events.js'
import { refreshCompactionSourceDigests, verifiedCompactionVolumes } from './chat-compaction.js'
import { ensureMessageUid } from './message-uid.js'
import { storyRoundInputIndex } from './player-input-content.js'
import { isScopedMessages } from './scoped-messages.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isPlay(chat) {
  return Boolean(chat) && ['story', 'script'].includes(chat.mode || 'story') && chat.requestMode !== 'sillytavern'
}

function assistantTurnOf(row) {
  if (!row || row.role !== 'assistant' || row.placeholder === true) return 0
  const turn = Number(row.turn)
  if (Number.isSafeInteger(turn) && turn > 0) return turn
  return row.greeting ? 1 : 0
}

/** The highest story turn carried by any visible assistant floor. */
export function maxVisibleAssistantTurn(chat) {
  let highest = 0
  for (const row of Array.isArray(chat?.messages) ? chat.messages : []) {
    const turn = assistantTurnOf(row)
    if (turn > highest) highest = turn
  }
  return highest
}

/** The max after the same normalization repairChatTurnOrder applies, without writing. */
export function normalizedMaxAssistantTurn(chat) {
  let highest = 0
  for (const row of Array.isArray(chat?.messages) ? chat.messages : []) {
    if (!row || row.role !== 'assistant' || row.placeholder === true) continue
    const before = assistantTurnOf(row)
    highest = before > highest ? before : highest + 1
  }
  return highest
}

/** Whether any committed assistant floor would need a fresh turn number. */
export function chatTurnOrderNeedsRepair(chat) {
  let highest = 0
  for (const row of Array.isArray(chat?.messages) ? chat.messages : []) {
    if (!row || row.role !== 'assistant' || row.placeholder === true) continue
    const before = assistantTurnOf(row)
    if (before <= highest) return true
    highest = before
  }
  return false
}

function canPlaceKeyedMove(map, entry, byOld, seenTargets = new Set()) {
  if (!Object.hasOwn(map, entry.newKey) || entry.newKey === entry.oldKey) return true
  if (seenTargets.has(entry.newKey)) return false
  const blocker = byOld.get(entry.newKey)
  if (!blocker) return false
  seenTargets.add(entry.newKey)
  return canPlaceKeyedMove(map, blocker, byOld, seenTargets)
}

function moveKeyedMap(map, moves) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false
  const staged = []
  for (const move of moves) {
    const oldKey = String(move.fromTurn)
    if (!Object.hasOwn(map, oldKey)) continue
    const newKey = String(move.toTurn)
    staged.push({ oldKey, newKey, value: map[oldKey] })
  }
  if (staged.length === 0) return false
  const byOld = new Map(staged.map(entry => [entry.oldKey, entry]))
  const movable = staged.filter(entry => canPlaceKeyedMove(map, entry, byOld))
  if (movable.length === 0) return false
  for (const move of movable) delete map[move.oldKey]
  for (const move of movable) map[move.newKey] = move.value
  return true
}

function resolveSharedLegacyCommitIndexes(chat, moves, ambiguousTurns) {
  if (ambiguousTurns.size === 0) return false
  const originalTurns = new Map(moves.map(move => [move.messageIndex, move.fromTurn]))
  const candidates = new Map()
  for (const [index, row] of chat.messages.entries()) {
    if (row?.role !== 'assistant' || row.placeholder === true) continue
    const turn = originalTurns.get(index) ?? assistantTurnOf(row)
    const entry = chat.nativeCommits[String(turn)]
    if (!ambiguousTurns.has(turn) || !entry || typeof entry !== 'object'
      || Number.isSafeInteger(entry.messageIndex) || entry.storyTurnOwnerUnknown === true) continue
    const user = chat.messages[storyRoundInputIndex(chat.messages, index)]
    if (user?.role !== 'user') continue
    const requestId = str(entry.requestId).trim(), userRequestId = str(user.source?.rpcId).trim()
    const text = str(entry.userText).trim()
    const matches = requestId && userRequestId
      ? requestId === userRequestId
      : text !== '' && [user.text, user.sourceText].some(value => str(value).trim() === text)
    if (!matches) continue
    const matchesTurn = candidates.get(turn) || []
    matchesTurn.push(index)
    candidates.set(turn, matchesTurn)
  }
  let changed = false
  for (const [turn, indexes] of candidates) {
    if (indexes.length !== 1) continue
    const key = String(turn)
    chat.nativeCommits[key] = { ...chat.nativeCommits[key], messageIndex: indexes[0] }
    changed = true
  }
  return changed
}

function moveNativeCommits(chat, moves, ambiguousTurns) {
  const commits = chat.nativeCommits
  if (!commits || typeof commits !== 'object' || Array.isArray(commits)) return false
  const staged = []
  for (const move of moves) {
    const oldKey = String(move.fromTurn)
    const entry = commits[oldKey]
    if (!entry || typeof entry !== 'object' || entry.storyTurnOwnerUnknown === true) continue
    if (!commitAllowsMove(chat, move, ambiguousTurns)) continue
    staged.push({ oldKey, newKey: String(move.toTurn), turn: move.toTurn, messageIndex: move.messageIndex, entry })
  }
  const byOld = new Map(staged.map(entry => [entry.oldKey, entry]))
  const movable = staged.filter(entry => canPlaceKeyedMove(commits, entry, byOld))
  const movedKeys = new Set(movable.map(move => move.oldKey))
  let changed = movable.length > 0
  // A reused key no longer proves ownership. Keep the old record and make
  // the uncertainty explicit for consumers after the floors have new turns.
  const reusedKeys = new Set([...Array.from(ambiguousTurns, String), ...moves.map(move => String(move.toTurn))])
  for (const key of reusedKeys) {
    const entry = commits[key]
    if (!entry || typeof entry !== 'object' || movedKeys.has(key) || Number.isSafeInteger(entry.messageIndex)) continue
    const owner = byOld.get(key)
    if (owner) {
      commits[key] = { ...entry, messageIndex: owner.messageIndex }
      changed = true
    } else if (entry.storyTurnOwnerUnknown !== true) {
      commits[key] = { ...entry, storyTurnOwnerUnknown: true }
      changed = true
    }
  }
  for (const move of movable) delete commits[move.oldKey]
  for (const move of movable) commits[move.newKey] = { ...move.entry, turn: move.turn, messageIndex: move.messageIndex }
  return changed
}

// A native commit can block attribution of the other per-turn records. When
// its floor cannot be identified, leave operations, checkpoints and inputs at
// the old turn instead of moving them onto a different floor.
function commitAllowsMove(chat, move, ambiguousTurns) {
  const entry = chat.nativeCommits?.[String(move.fromTurn)]
  if (!entry || typeof entry !== 'object') return true
  if (entry.storyTurnOwnerUnknown === true) return false
  if (Number.isSafeInteger(entry.messageIndex)) return entry.messageIndex === move.messageIndex
  return !ambiguousTurns.has(move.fromTurn) && Number(entry.turn) === move.fromTurn
}

function userTextForMove(messages, move) {
  for (let index = move.messageIndex - 1; index >= 0; index--) {
    const row = messages[index]
    if (!row) continue
    if (row.role === 'assistant') break
    if (row.role === 'user') return str(row.text ?? row.sourceText ?? '').trim()
  }
  return ''
}

function moveContext(chat, moves) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  const movedIndexes = new Set(moves.map(move => move.messageIndex))
  const keptTurns = new Set()
  const keptRowsByTurn = new Map()
  for (let index = 0; index < messages.length; index++) {
    const row = messages[index]
    if (!row || row.role !== 'assistant' || row.placeholder === true || movedIndexes.has(index)) continue
    const turn = assistantTurnOf(row)
    keptTurns.add(turn)
    const list = keptRowsByTurn.get(turn) || []
    list.push({ messageIndex: index, fromTurn: turn })
    keptRowsByTurn.set(turn, list)
  }
  const byFrom = new Map()
  for (const move of moves) {
    const list = byFrom.get(move.fromTurn) || []
    list.push(move)
    byFrom.set(move.fromTurn, list)
  }
  return { messages, moves, keptTurns, keptRowsByTurn, byFrom }
}

function matchMoveForTurn(context, oldTurn, valueText = '') {
  const turn = Number(oldTurn)
  const candidates = context.byFrom.get(turn) || []
  if (candidates.length === 0) return null
  const kept = context.keptTurns.has(turn)
  if (candidates.length === 1 && !kept) return candidates[0]
  const text = str(valueText).trim()
  if (!text) return null
  const matched = candidates.filter(move => userTextForMove(context.messages, move) === text)
  if (matched.length !== 1) return null
  if (kept) {
    const keptTexts = (context.keptRowsByTurn.get(turn) || []).map(move => userTextForMove(context.messages, move))
    if (keptTexts.includes(text)) return null
  }
  return matched[0]
}

// Turn-keyed maps whose single key belongs to the moved floor only. If the old
// turn is shared with a kept floor, text disambiguates; otherwise leave the old
// record for the kept floor. The target slot belongs to the moved floor; stage
// every move first so a floor that moves into another moved floor's old slot
// keeps both records (same as nativeCommits / regeneratedDshTurns).
function moveKeyedTurnMap(map, context, textOf) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false
  const staged = []
  const seen = new Set()
  for (const move of context.moves) {
    const oldKey = String(move.fromTurn)
    if (seen.has(oldKey) || !Object.hasOwn(map, oldKey)) continue
    const record = map[oldKey]
    const matched = matchMoveForTurn(context, move.fromTurn, textOf ? textOf(record) : '')
    if (!matched) continue
    seen.add(oldKey)
    staged.push({ oldKey, newKey: String(matched.toTurn), record })
  }
  if (staged.length === 0) return false
  // Only vacate a slot when the record that occupies it also moves to a free
  // slot. Otherwise keep both the old record and the occupied target; an
  // unclear ownership must not overwrite another floor's input state.
  const byOld = new Map(staged.map(entry => [entry.oldKey, entry]))
  const movable = staged.filter(entry => canPlaceKeyedMove(map, entry, byOld))
  if (movable.length === 0) return false
  for (const entry of movable) delete map[entry.oldKey]
  for (const entry of movable) map[entry.newKey] = entry.record
  return true
}

function operationBranchOf(operation) {
  return str(operation?.committedBranchId || operation?.basedOn?.branchId)
}

function frameUserTextOf(frame) {
  const input = frame?.userInput
  return input && typeof input === 'object' ? str(input.sourceText) : ''
}

function frameStoryTurnOf(frame) {
  const storyTurn = Number(frame?.storyTurn)
  return Number.isSafeInteger(storyTurn) && storyTurn > 0 ? storyTurn : Number(frame?.turn)
}

function moveTimelineState(chat, context) {
  const timeline = chat.timeline
  if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)) return false
  let changed = false
  const branchId = str(timeline.branchId)
  const operationMoves = new Map()
  const operations = timeline.operations
  const hasOperation = id => Boolean(id) && Boolean(operations) && typeof operations === 'object' && !Array.isArray(operations) && Object.hasOwn(operations, id)
  if (operations && typeof operations === 'object' && !Array.isArray(operations)) {
    const byTurn = new Map()
    let order = 0
    for (const [id, operation] of Object.entries(operations)) {
      order++
      if (!operation || typeof operation !== 'object' || operation.kind !== 'body' || operation.placeholder || operation.status === 'running') continue
      const turn = Number(operation.turn)
      if (!Number.isSafeInteger(turn) || turn <= 0) continue
      const list = byTurn.get(turn) || []
      list.push({ id, operation, order })
      byTurn.set(turn, list)
    }
    for (const [turn, list] of byTurn) {
      const turnMoves = (context.byFrom.get(turn) || []).slice().sort((a, b) => a.messageIndex - b.messageIndex)
      if (turnMoves.length === 0) continue
      const committed = list.filter(entry => ['completed', 'foreground-completed'].includes(entry.operation.status))
      const pool = committed.length ? committed : list
      const sorted = pool.slice().sort((a, b) => (Number(a.operation.createdAt) || 0) - (Number(b.operation.createdAt) || 0) || a.order - b.order)
      const keptRows = context.keptRowsByTurn.get(turn) || []
      // Operations left behind by a rolled-back branch stay in the timeline.
      // They can still own a kept floor (it came from that branch), but they can
      // never be claimed by a floor of the current branch.
      const claimable = entry => {
        const ownerBranch = operationBranchOf(entry.operation)
        return !ownerBranch || !branchId || ownerBranch === branchId
      }
      // Committed operations record the raw user input. Match that text first so
      // a kept floor without any operation (imported or trimmed history) cannot
      // reserve the slot the moved floor's own operation occupies.
      const opsByText = new Map()
      for (const entry of sorted) {
        const text = str(entry.operation.userText).trim()
        if (text === '') continue
        const group = opsByText.get(text) || []
        group.push(entry)
        opsByText.set(text, group)
      }
      const keptTextCounts = new Map()
      for (const row of keptRows) {
        const text = userTextForMove(context.messages, row)
        if (text === '') continue
        keptTextCounts.set(text, (keptTextCounts.get(text) || 0) + 1)
      }
      // The oldest operations matching a kept floor's own input stay with it.
      const reserved = new Set()
      for (const [text, count] of keptTextCounts) {
        for (const entry of (opsByText.get(text) || []).filter(claimable).slice(0, count)) reserved.add(entry.id)
      }
      const taken = new Set()
      const claimed = new Set()
      const claim = (move, entry) => {
        taken.add(entry.id)
        claimed.add(move)
        operationMoves.set(entry.id, move)
        if (Number(entry.operation.turn) !== move.toTurn) {
          entry.operation.turn = move.toTurn
          changed = true
        }
      }
      for (let index = turnMoves.length - 1; index >= 0; index--) {
        const move = turnMoves[index]
        const text = userTextForMove(context.messages, move)
        if (text === '') continue
        const available = (opsByText.get(text) || []).filter(entry => !reserved.has(entry.id) && !taken.has(entry.id) && claimable(entry))
        if (available.length === 0) continue
        claim(move, available[available.length - 1])
      }
      const restMoves = turnMoves.filter(move => !claimed.has(move))
      const restOps = sorted.filter(entry => !reserved.has(entry.id) && !taken.has(entry.id) && claimable(entry))
      if (restMoves.length > 0 && restOps.length > 0) {
        const keptRemaining = Math.max(0, keptRows.length - reserved.size)
        const count = Math.min(restMoves.length, Math.max(0, restOps.length - keptRemaining))
        for (let index = 0; index < count; index++) {
          claim(restMoves[restMoves.length - count + index], restOps[restOps.length - count + index])
        }
      }
    }
  }
  const checkpoints = Array.isArray(timeline.checkpoints) ? timeline.checkpoints : []
  for (const checkpoint of checkpoints) {
    if (!checkpoint || typeof checkpoint !== 'object') continue
    const oldTurn = Number(checkpoint.turn)
    if (!Number.isSafeInteger(oldTurn) || oldTurn <= 0) continue
    const operationId = str(checkpoint.operationId)
    const linked = operationId ? operationMoves.get(operationId) : null
    // A checkpoint whose operation still exists but was not moved belongs to a
    // kept floor (or another branch). Only a missing/trimmed operation falls
    // back to its user text.
    if (operationId && !linked && hasOperation(operationId)) continue
    const move = linked || matchMoveForTurn(context, oldTurn, checkpoint.userText)
    if (move && oldTurn === move.fromTurn) { checkpoint.turn = move.toTurn; changed = true }
  }
  const frames = chat.foregroundFrames
  if (frames && typeof frames === 'object' && !Array.isArray(frames)) {
    for (const frame of Object.values(frames)) {
      if (!frame || typeof frame !== 'object') continue
      if (frame.branchId && branchId && str(frame.branchId) !== branchId) continue
      const operationId = str(frame.operationId)
      let move = operationId ? operationMoves.get(operationId) : null
      if (!move) {
        if (operationId && hasOperation(operationId)) continue
        move = matchMoveForTurn(context, frameStoryTurnOf(frame), frameUserTextOf(frame))
      }
      if (move) {
        let touched = false
        if (Number(frame.turn) !== move.toTurn) { frame.turn = move.toTurn; touched = true }
        const storyTurn = Number(frame.storyTurn)
        if (Number.isSafeInteger(storyTurn) && storyTurn > 0 && storyTurn !== move.toTurn) { frame.storyTurn = move.toTurn; touched = true }
        if (touched) changed = true
      }
    }
  }
  return changed
}

function moveScriptState(chat, context) {
  const state = chat.scriptState
  const prepared = state && typeof state === 'object' ? state.prepared : null
  if (!prepared || typeof prepared !== 'object') return false
  const oldTurn = Number(prepared.nativeTurn)
  if (!Number.isSafeInteger(oldTurn) || oldTurn <= 0) return false
  const move = matchMoveForTurn(context, oldTurn, prepared.userText)
  if (!move || oldTurn !== move.fromTurn) return false
  prepared.nativeTurn = move.toTurn
  return true
}

function moveCompaction(chat, moves) {
  const compaction = chat.compaction
  if (!compaction || typeof compaction !== 'object' || Array.isArray(compaction)) return false
  let changed = false
  const volumes = Array.isArray(compaction.volumes) ? compaction.volumes : []
  for (const move of moves) {
    const messageUid = str(move.messageUid)
    if (!messageUid) continue
    for (const volume of volumes) {
      if (!volume || typeof volume !== 'object') continue
      if (str(volume.throughMessageUid) !== messageUid || Number(volume.throughTurn) !== move.fromTurn) continue
      const singleTurn = Number(volume.fromTurn) === move.fromTurn
        && (volume.sourceRange === undefined || Number(volume.sourceRange?.fromTurn) === move.fromTurn)
      volume.throughTurn = move.toTurn
      if (singleTurn) {
        volume.fromTurn = move.toTurn
        if (volume.sourceRange && typeof volume.sourceRange === 'object') volume.sourceRange.fromTurn = move.toTurn
      }
      changed = true
    }
    if (str(compaction.throughMessageUid) === messageUid && Number(compaction.throughTurn) === move.fromTurn) {
      compaction.throughTurn = move.toTurn
      changed = true
    }
  }
  return changed
}

/**
 * Make assistant story turns strictly increasing in visible message order.
 * The offending floor receives a fresh turn above everything before it; its
 * paired user rows follow. Host turn-keyed state follows the moved floor;
 * plugin per-turn data is intentionally left alone:
 * records written against a bad anchor must not be re-attached to a repaired
 * floor (that could expose a duplicate memory code made from a partial view).
 */
export function repairChatTurnOrder(chat) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  const verifiedCompaction = verifiedCompactionVolumes(chat)
  const moves = []
  let changed = false
  let highest = 0
  let previousAssistant = -1
  const sourceTurnCounts = new Map()
  for (const row of messages) {
    if (!row || row.role !== 'assistant' || row.placeholder === true) continue
    const turn = assistantTurnOf(row)
    sourceTurnCounts.set(turn, (sourceTurnCounts.get(turn) || 0) + 1)
  }
  for (let index = 0; index < messages.length; index++) {
    const row = messages[index]
    if (!row || row.role !== 'assistant' || row.placeholder === true) continue
    const before = assistantTurnOf(row)
    if (before > highest) {
      highest = before
      previousAssistant = index
      continue
    }
    const next = highest + 1
    highest = next
    const identity = ensureMessageUid(row, index)
    if (identity.created) changed = true
    moves.push({
      messageIndex: index,
      fromTurn: before,
      toTurn: next,
      messageUid: str(identity.messageUid)
    })
    if (row.turn !== next) { row.turn = next; changed = true }
    for (let userIndex = previousAssistant + 1; userIndex < index; userIndex++) {
      const user = messages[userIndex]
      if (user?.role !== 'user' || user.placeholder === true) continue
      if (user.turn !== next) { user.turn = next; changed = true }
      if (before > 0 && Number(user.inputTurn) === before) { user.inputTurn = next; changed = true }
    }
    previousAssistant = index
  }
  if (moves.length) {
    const ambiguousTurns = new Set(moves.map(move => move.fromTurn).filter(turn => (sourceTurnCounts.get(turn) || 0) > 1))
    if (chat.nativeCommits && resolveSharedLegacyCommitIndexes(chat, moves, ambiguousTurns)) changed = true
    const allowedMoves = moves.filter(move => commitAllowsMove(chat, move, ambiguousTurns))
    if (moveNativeCommits(chat, moves, ambiguousTurns)) changed = true
    const uniqueMoves = moves.filter(move => (sourceTurnCounts.get(move.fromTurn) || 0) === 1)
    if (moveKeyedMap(chat.regeneratedDshTurns, uniqueMoves)) changed = true
    const context = moveContext(chat, allowedMoves)
    if (moveTimelineState(chat, context)) changed = true
    if (moveKeyedTurnMap(chat.userInputEdits, context, record => record?.text)) changed = true
    if (moveKeyedTurnMap(chat.runtimeInputs, context, record => str(record?.source) || str(record?.text))) changed = true
    if (moveScriptState(chat, context)) changed = true
    if (moveCompaction(chat, moves)) changed = true
    if (refreshCompactionSourceDigests(chat, verifiedCompaction)) changed = true
  }
  return { changed, moves, maxTurn: highest }
}

/** The highest native DSH turn already started or ended in this session. */
export function sessionTurnFloor(events) {
  const scan = sessionScanState(Array.isArray(events) ? events : [])
  return Math.max(Number(scan.lastTurn) || 0, Number(scan.lastTurnEnd) || 0)
}

function isMissingNativeSessionError(error) {
  return error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
}

/**
 * Repairs persisted story turns and keeps the bound foreground session's native
 * counter ahead of them, so a later turn never reuses a story turn that is
 * already visible. When a session cannot be read, callers may supply a
 * rotateSession fallback to move the chat onto a freshly reserved track.
 */
export function createForegroundTurnRepair({
  readChat, readTurnSummaries, updateChat, readNativeEvents, reserveSessionTurns, rotateSession = null,
  isSessionBusy = () => false,
  requestSessionRepair = null,
  logger = console
} = {}) {
  async function reserveTurns(sessionId, maxTurn, reason) {
    let events
    try { events = await readNativeEvents(sessionId) } catch (error) {
      if (isMissingNativeSessionError(error) && typeof rotateSession === 'function') {
        const result = await rotateSession(sessionId, { purgeOld: false, reason })
        return { rotated: true, rotatedFrom: sessionId, sessionId: str(result?.sessionId), reserved: false, floor: 0 }
      }
      // A transient read failure (EIO/EACCES and similar) must keep the original
      // track and its native sync state. Retry on a later repair pass instead of
      // rotating the chat onto a fresh session.
      return { rotated: false, reserved: false, floor: 0, unavailable: true, retry: true }
    }
    if (!Array.isArray(events)) {
      return { rotated: false, reserved: false, floor: 0, unavailable: true, retry: true }
    }
    const scan = sessionScanState(events)
    const floor = sessionTurnFloor(events)
    const canFinish = canFinishReservationTurn(events)
    if (floor >= maxTurn && !(scan.openTurn !== null && canFinish)) return { rotated: false, reserved: false, floor }
    if (scan.compactionOpen || !canFinish) {
      return { rotated: false, reserved: false, floor, busy: true }
    }
    if (typeof reserveSessionTurns !== 'function') return { rotated: false, reserved: false, floor, unavailable: true }
    const outcome = await reserveSessionTurns(sessionId, maxTurn, { reason })
    if (outcome === false) return { rotated: false, reserved: false, floor, busy: true }
    return { rotated: false, reserved: true, floor: maxTurn, before: floor }
  }

  async function repairChat(chat, { reason = 'repair', allowSessionRepair = true, deferIfBusy = true } = {}) {
    if (!chat || !isPlay(chat) || typeof updateChat !== 'function') return { changed: false, moves: [], maxTurn: 0 }
    if (allowSessionRepair && isSessionBusy(str(chat.sessionId))) {
      if (deferIfBusy) {
        try { requestSessionRepair?.(str(chat.sessionId), str(chat.id)) }
        catch (error) { logger.warn?.('dsh-tavern: 安排延后轮次修复失败', str(chat.id), str(error?.message || error)) }
      }
      return { changed: false, moves: [], maxTurn: maxVisibleAssistantTurn(chat), skippedBusy: true, chat }
    }
    let changed = false
    let moves = []
    let latest = chat
    if (chatTurnOrderNeedsRepair(chat)) {
      await updateChat(chat.id, current => {
        const report = repairChatTurnOrder(current)
        changed = report.changed
        moves = report.moves
        return report.changed ? current : undefined
      }, { source: 'foreground.turn-repair', touchUpdatedAt: false })
      if (changed || moves.length) latest = (await readChat(chat.id)) || chat
    }
    const maxTurn = maxVisibleAssistantTurn(latest)
    let session = { rotated: false, reserved: false, floor: 0 }
    if (allowSessionRepair && maxTurn > 0 && str(latest.sessionId)) {
      session = await reserveTurns(str(latest.sessionId), maxTurn, reason)
    }
    return { changed, moves, maxTurn, session, chat: latest }
  }

  async function repairChatById(chatId, options) {
    const chat = typeof readChat === 'function' ? await readChat(chatId) : undefined
    if (!chat) return null
    return await repairChat(chat, options)
  }

  async function recoverAll(chats) {
    for (const row of Array.isArray(chats) ? chats : []) {
      const chatId = typeof row === 'string' ? row : row?.id
      if (!chatId) continue
      try { await repairChatById(chatId, { reason: 'startup' }) }
      catch (error) { logger.warn?.('dsh-tavern: 启动修复会话轮次失败', chatId, str(error?.message || error)) }
    }
  }

  async function assertTurnAlignment({ sessionId, turn, chat, messages } = {}) {
    const current = chat && Array.isArray(chat.messages) ? chat : null
    if (!current || !isPlay(current)) return
    const nativeTurn = Math.max(0, Number(turn) || 0)
    let latest = current
    let history = current
    if (isScopedMessages(current.messages)) {
      const summary = await readTurnSummaries?.(current.id)
      if (summary?.from === 0 && summary.messages?.length === summary.messageCount
        && summary.revision === current._storageRevision) {
        history = { messages: summary.messages }
      } else {
        latest = await readChat(current.id)
        if (!latest) throw new Error('找不到要校验轮次的酒馆对话')
        history = latest
      }
    }
    let maxTurn = normalizedMaxAssistantTurn(history)
    if (chatTurnOrderNeedsRepair(history)) {
      // Normalize committed floors even when nativeTurn already clears the old
      // max: bumping an out-of-order tail can raise the effective max to or
      // past the turn that is about to open.
      if (history !== latest) latest = await readChat(current.id)
      if (!latest) throw new Error('找不到要修复轮次的酒馆对话')
      const report = await repairChat(latest, { reason: 'guard', allowSessionRepair: false })
      maxTurn = Math.max(maxTurn, Number(report?.maxTurn) || 0)
      latest = report?.chat || latest
    }
    if (nativeTurn > maxTurn) return { chat: latest }
    // The current native turn is already open, so only persisted chat turns can
    // be normalized here; the owning runtime reserves boundary turns once the
    // agent is idle, after this rejected turn has ended.
    try { requestSessionRepair?.(str(sessionId), str(current.id), Array.isArray(messages) ? messages : []) }
    catch (error) { logger.warn?.('dsh-tavern: 安排轮次修复失败', str(current.id), str(error?.message || error)) }
    const error = new Error('会话轮次错位，本轮已取消；正在恢复会话轮次，恢复后会自动继续本轮输入，请勿重复发送。')
    error.code = 'TAVERN_TURN_OUT_OF_ORDER'
    error.details = { sessionId: str(sessionId), chatId: str(current.id), turn: nativeTurn, maxTurn }
    logger.warn?.('dsh-tavern: 阻止会话轮次回退', JSON.stringify(error.details))
    throw error
  }

  return { repairChat, repairChatById, recoverAll, assertTurnAlignment, reserveTurns }
}

function pendingAgentInputs(agent) {
  const inbox = agent?.inbox
  if (!inbox) return []
  const step = Array.isArray(inbox.nextStep) ? inbox.nextStep : []
  const turn = Array.isArray(inbox.nextTurn) ? inbox.nextTurn : []
  return [
    ...step.map(message => ({ message, target: 'next-step' })),
    ...turn.map(message => ({ message, target: 'next-turn' }))
  ]
}

function resumeAgentInput(agent, captured = []) {
  if (!agent || !agent.inbox) return false
  const capturedMessages = captured.filter(message => message && typeof message === 'object')
  if (capturedMessages.length === 0) return false
  const wanted = new Set(capturedMessages.map(message => String(message.id)))
  const pending = pendingAgentInputs(agent)
  const pendingIds = new Set(pending.map(item => String(item.message?.id)))
  const missing = []
  const seen = new Set()
  for (const message of capturedMessages) {
    const id = String(message.id)
    if (seen.has(id)) continue
    seen.add(id)
    if (!pendingIds.has(id)) missing.push(message)
  }
  const retained = pending.some(item => wanted.has(String(item.message?.id)))
  if (typeof agent.wakeDriver === 'function') {
    // Host-retained input is already in its original queue position. Put only
    // missing input at the head of next-turn, then wake without moving the
    // retained message or touching unrelated entries.
    if (missing.length) {
      if (typeof agent.inbox.prepend === 'function') {
        for (let index = missing.length - 1; index >= 0; index--) agent.inbox.prepend('next-turn', missing[index])
      } else if (typeof agent.send === 'function') {
        for (const message of missing) agent.send(message, 'next-turn', false)
      } else return false
    }
    agent.wakeDriver()
    return true
  }
  // Without an in-place wake, keep retained messages on their original
  // boundaries. Sending a retained message requires removing durable input.
  if (retained || typeof agent.send !== 'function') return false
  for (const [index, message] of missing.entries()) {
    agent.send(message, 'next-turn', index === missing.length - 1)
  }
  return missing.length > 0
}

function agentIsIdle(agent) {
  if (!agent) return false
  if (agent.phase?.kind) return agent.phase.kind === 'idle'
  return agent.status !== 'running'
}

function repairCompleted(report) {
  const session = report?.session
  if (!report || report.skippedBusy || !session || session.busy || session.unavailable) return false
  if (session.reserved || session.rotated) return true
  return Number(session.floor) >= Number(report.maxTurn || 0)
}

/** Wait for the running agent to go idle, then reserve the session's missing turns. */
export function createTurnRepairScheduler({ getAgent, repair, logger = console } = {}) {
  const pending = new Map()
  const inputs = new Map()
  const MAX_ATTEMPTS = 3
  function scheduleTurnRepair(sessionId, chatId, inputMessages) {
    const sid = str(sessionId), cid = str(chatId)
    if (!sid || !cid || typeof repair !== 'function') return Promise.resolve()
    const key = sid + '\n' + cid
    if (Array.isArray(inputMessages) && inputMessages.length) inputs.set(key, inputMessages)
    if (pending.has(key)) return pending.get(key).promise
    const discarded = new Set()
    let captured = []
    let attempts = 0
    const task = (async () => {
      let report
      while (true) {
        let agent
        try { agent = typeof getAgent === 'function' ? getAgent(sid) : undefined } catch {}
        if (typeof agent?.whenIdle === 'function') {
          try { await agent.whenIdle() } catch {}
        }
        const currentInput = inputs.get(key)
        if (Array.isArray(currentInput) && currentInput.length) captured = currentInput
        // The capture belongs to this attempt only; a later unrelated repair
        // must never pick up a stale input from a previous attempt.
        inputs.delete(key)
        try {
          report = await repair(cid, sid)
        } catch (error) {
          logger.warn?.('dsh-tavern: 延后修复会话轮次失败', cid, str(error?.message || error))
          report = null
        }
        captured = captured.filter(message => !discarded.has(message?.id))
        if (captured.length === 0 && !report?.session?.retry && !report?.session?.busy && !report?.skippedBusy) return report
        if (repairCompleted(report)) {
          const targetId = str(report.session?.sessionId) || sid
          let targetAgent = targetId === sid ? agent : undefined
          if (!targetAgent) {
            try { targetAgent = typeof getAgent === 'function' ? getAgent(targetId) : undefined } catch {}
          }
          if (targetAgent && agentIsIdle(targetAgent)) {
            try {
              if (resumeAgentInput(targetAgent, captured)) {
                captured = []
                return report
              }
            } catch (error) {
              logger.warn?.('dsh-tavern: 恢复待处理输入失败', cid, str(error?.message || error))
            }
          }
        }
        if (attempts >= MAX_ATTEMPTS - 1) {
          logger.warn?.('dsh-tavern: 延后修复仍未完成，放弃恢复待处理输入', cid)
          return report
        }
        attempts += 1
        await new Promise(resolve => setTimeout(resolve, 50))
        const nextInput = inputs.get(key)
        if (Array.isArray(nextInput) && nextInput.length) captured = nextInput
      }
    })()
    const tracked = task.finally(() => { if (pending.get(key)?.promise === tracked) pending.delete(key) })
    pending.set(key, { sessionId: sid, promise: tracked, discarded })
    return tracked
  }
  scheduleTurnRepair.discardInput = (sessionId, messageId) => {
    if (!messageId) return
    for (const [key, task] of pending) {
      if (task.sessionId !== sessionId) continue
      task.discarded.add(messageId)
      const queued = inputs.get(key)
      if (queued) inputs.set(key, queued.filter(message => message?.id !== messageId))
    }
  }
  return scheduleTurnRepair
}
