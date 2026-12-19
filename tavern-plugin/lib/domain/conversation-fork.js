import { randomUUID } from 'node:crypto'
import { isNewTurnInput } from './session-turn-input.js'

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function transientForkError(message) {
  const error = new Error(message)
  // Historical fork lookup may continue to a later snapshot in the same bounded
  // checkpoint interval. Other validation failures remain terminal.
  error.forkTransient = true
  return error
}

/** Acknowledge the committed fork without rebuilding its presentation view. */
export function conversationForkReceipt(chat, replayed = {}) {
  return {
    chatId: str(chat && chat.id),
    sessionId: str(chat && chat.sessionId),
    lastTurn: Math.max(0, Number(replayed.lastTurn) || 0),
    messageCount: Math.max(0, Number(replayed.messageCount) || 0)
  }
}

// Workbench replies live in the host log. Rebuild the Tavern preview from the
// same prefix, including for old workbench saves whose rows have no turn ID.
export function cardWorkbenchForkPoint(events, messageId) {
  const messages = []
  const text = message => (message.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
  let input = null, replies = []
  for (const event of events) {
    if (event.type === 'turn/start') { input = null; replies = [] }
    if (!input && isNewTurnInput(event)) input = event
    if (event.type === 'assistant/message' && event.data.message?.source?.kind === 'model') replies.push(event)
    if (event.type !== 'turn/end' || event.data.reason?.kind !== 'completed' || !replies.length) continue
    const closing = replies.at(-1)
    if (input) messages.push({ role: 'user', text: text(input.data), ts: input.time, native: true })
    messages.push({ role: 'assistant', text: replies.map(reply => text(reply.data.message)).filter(Boolean).join('\n\n'),
      ts: closing.time, native: true })
    if (closing.data.message.id === messageId) return { atSeq: event.seq, turn: event.data.turn, messages }
  }
  throw new Error('找不到可分支的已完成回复，请刷新后重试')
}

/** Create an independent game aggregate at the source Chat's committed head. */
export function forkConversationChat(source, options = {}) {
  if (!source || str(source.id) === '') throw new Error('找不到要分叉的源对话')
  const targetChatId = str(options.chatId)
  const targetSessionId = str(options.sessionId)
  if (targetChatId === '' || targetSessionId === '') throw new Error('分叉目标缺少 Chat 或 Session 标识')
  const now = typeof options.now === 'function' ? options.now() : Date.now()
  const makeId = typeof options.id === 'function' ? options.id : function (prefix) { return prefix + '-' + randomUUID() }
  const sourceTimeline = object(source.timeline)
  const checkpoints = Array.isArray(sourceTimeline.checkpoints) ? sourceTimeline.checkpoints : []
  const latestCheckpoint = checkpoints[checkpoints.length - 1]
  const chat = clone(source)

  delete chat._storageRevision
  delete chat.regenRecovery
  delete chat.regenInProgress
  delete chat.failedRegenerationTarget
  // Host session leases, maintenance receipts and pending work belong to the source.
  delete chat.backgroundHistoryIds
  delete chat.contextCompaction
  delete chat.rollbackUndo
  delete chat.taskMailbox
  delete chat.foregroundFrames
  delete chat.retiredForegroundSessionIds
  delete chat.retiredForegroundOwner
  // A fork never inherits a half-replaced round; its copy of the reply is final.
  delete chat.replacingDshTurns
  chat.id = targetChatId
  chat.sessionId = targetSessionId
  chat.createdAt = now
  chat.updatedAt = now
  chat.nativeOpeningAppended = true
  chat.nativeCommits = {}
  // The host forks the native event history with its original turn numbers.
  // Keep its rollback/regeneration projection alongside the copied game state,
  // but only up to the fork point: the fork numbers its next native turns from
  // there, and a hidden-turn entry left above it would hide a new reply.
  const lastNativeTurn = Number(options.lastNativeTurn)
  if (Number.isSafeInteger(lastNativeTurn) && lastNativeTurn >= 0) {
    const kept = turn => Number(turn) <= lastNativeTurn
    if (Array.isArray(chat.suppressedDshTurns)) chat.suppressedDshTurns = chat.suppressedDshTurns.filter(kept)
    if (Array.isArray(chat.hiddenDshErrorTurns)) chat.hiddenDshErrorTurns = chat.hiddenDshErrorTurns.filter(kept)
    if (chat.regeneratedDshTurns && typeof chat.regeneratedDshTurns === 'object') {
      chat.regeneratedDshTurns = Object.fromEntries(Object.entries(chat.regeneratedDshTurns).filter(([from, to]) => kept(from) && kept(to)))
    }
  }
  chat.candidates = null
  chat.candidateAgent = null
  chat.foregroundError = null
  chat.settleError = null
  chat.forkedFrom = {
    chatId: str(source.id),
    sessionId: str(source.sessionId),
    branchId: str(sourceTimeline.branchId),
    revision: Math.max(0, Number(sourceTimeline.revision) || 0),
    storageRevision: Math.max(0, Number(source._storageRevision) || 0),
    checkpointId: str(latestCheckpoint && latestCheckpoint.id),
    // Story forks are addressed by message, so the absolute index travels with the
    // origin record; native-turn forks leave it out.
    messageIndex: Number.isSafeInteger(options.messageIndex) && options.messageIndex >= 0 ? Number(options.messageIndex) : undefined,
    forkedAt: now
  }
  chat.timeline = {
    schemaVersion: 1,
    branchId: makeId('branch'),
    revision: 0,
    checkpoints: [],
    participants: {},
    operations: {},
    updatedAt: now
  }
  return chat
}

function assertConversationIdle(chat, options, action) {
  if (!chat) throw new Error('找不到要' + action + '的对话')
  if (!['story', 'script'].includes(str(chat.mode) || 'story')) throw new Error('只有游玩对话可以' + action)
  // A historical snapshot may have been saved while the source was regenerating a later
  // turn (its pre-regeneration checkpoint). Its content up to the fork turn is settled; only
  // the live source's in-flight work blocks forking.
  if (options.historical !== true && (options.agentRunning === true || chat.regenInProgress === true)) throw new Error('当前正文仍在生成，请等待完成后再' + action)
  const timeline = object(chat.timeline)
  // Only a live foreground Agent advances a body operation. A body still marked
  // 'running' while nothing runs is an aborted round (page reloaded, host
  // restarted, a discarded parallel variant): nothing will ever finish it, and
  // the save it belongs to must still be exportable. Settlement phases do block:
  // background work advances them on its own schedule.
  const live = options.agentRunning === true
  const unfinished = options.historical === true ? undefined : Object.values(object(timeline.operations)).find(function (operation) {
    if (!operation) return false
    if (operation.kind === 'body') {
      if (operation.status === 'running') return live && operation.bodyGeneration?.status !== 'failed'
      return operation.status === 'completed' && ['pending', 'running'].includes(str(object(operation.background).phase))
    }
    return operation.status === 'running'
  })
  if (unfinished) throw transientForkError('当前轮次尚未完成生成或状态结算，请等待完成后再' + action)
}

export function assertConversationExportable(chat, { agentRunning, settlementRunning } = {}) {
  // The save preserves deferred MVU opening initialization. A legacy settlement
  // status can outlive its job, so export checks the live job and timeline.
  assertConversationIdle(chat, { agentRunning }, '导出存档')
  if (settlementRunning) throw new Error('当前轮次尚未完成状态结算，请等待完成后再导出存档')
}

export function assertConversationForkable(chat, options = {}) {
  assertConversationIdle(chat, options, '分叉')
  if (['pending', 'running', 'waiting-runtime'].includes(str(chat.settleStatus))) {
    throw transientForkError('当前轮次尚未完成状态结算，请等待完成后再分叉')
  }
  if (options.historical !== true && chat.mvu?.enabled === true && chat.mvu?.openingInitialization?.status === 'pending') {
    throw transientForkError('MVU 开局状态尚未初始化完成，请等待完成后再分叉')
  }
  if (options.allowUnansweredTail !== true) {
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const last = messages[messages.length - 1]
    if (last && (last.role === 'user' || (last.role === 'assistant' && last.placeholder === true && last.regenerationDiscarded !== true))) {
      throw new Error('当前玩家输入尚未产生正文，不能分叉')
    }
  }
  return true
}
