import { createImmutableTurnFields } from './freeze-json.js'
import { createMvuReceiptIndex } from './mvu-receipt-index.js'
import { copyJsonTree } from './copy-json-tree.js'
import { copyLazyHistoryHeader } from './lazy-history-read.js'
import { rollbackAvailability, failedTurnReplayAvailability, foregroundSuppressedTurns, supersededRegenerationErrorTurns, supersededRegenerationTurns, projectedReplyTurns, regenerationInputTurns, keptPlayerInputTurns } from './rollback-surface.js'
import { canUndoRollback, canUndoRollbackForChat } from './surface-restoration.js'
import { failedErrorTurnStates } from './failed-error-visibility.js'
import { surfaceTurns } from './host-turn-rail.js'

export function pendingMvuSettlementState(chat) {
  if (Object.hasOwn(chat, 'pendingMvuSettlement')) return chat.pendingMvuSettlement
  // Retry eligibility needs only the newest pending assistant and two flags,
  // never the saved command, prepared effect, or historical variable snapshots.
  const pending = (Array.isArray(chat.messages) ? chat.messages : []).findLast(message =>
    message?.role === 'assistant' && message.mvu?.pending === true)
  return pending ? {
    hasSubmission: Boolean(pending.mvu.pendingSubmission),
    prepared: Boolean(pending.mvu.delivery?.prepared)
  } : null
}

const SESSION_STATE_DIRECT_FIELDS = Object.freeze([
  'id', 'sessionId', '_storageRevision', 'mode', 'cardPath', 'cardContextRevision',
  'backgroundConfigVersion', 'conversationFeaturesVersion', 'modelSetVersion', 'backgroundTasks', 'disabledWritingSkills',
  'contextCompaction', 'updatedAt', 'timeline', 'candidateAgent', 'cardName', 'requestMode',
  'statusBarPlacement', 'statusSections', 'webSearchEnabled', 'whiteGloveEnabled', 'candidates', 'taskMailbox',
  'regenInProgress', 'settleStatus', 'settleError', 'scriptState', 'ledger', 'ledgerTask',
  'hiddenDshErrorTurns', 'suppressedDshTurns', 'replacingDshTurns', 'failedRegenerationTarget',
  'regeneratedDshTurns', 'userInputEdits', 'lastCardSave', 'tavernHelperLifecycleRevision'
])

// Single source of truth for header fields needed by projectChatSessionState
// so native cold reads and warm journal reads produce identical session state.
export const sessionStateHeaderFields = Object.freeze([
  ...SESSION_STATE_DIRECT_FIELDS,
  'foregroundError',
  'mvu.enabled', 'mvu.owner', 'mvu.openingInitialization',
  'regenRecovery.targetMessageUid', 'regenRecovery.unansweredTail', 'regenRecovery.storyTurn',
  'regenRecovery.temporaryReplacingTurn', 'regenRecovery.damperOutcome', 'regenRecovery.candidateFrame.source.narrativeDamperOutcome',
  'compaction.throughTurn', 'compaction.throughMessageUid', 'compaction.updatedAt',
  'importHistory', 'rollbackUndo', 'pendingMvuSettlement', 'nativeCommits'
])

// Detached inputs for session activity, retry eligibility and cache-hit view fields.
// detach:false is an internal ownership transfer for native's already-detached read;
// journal/cache callers keep the default copy boundary.
// This is not a writable Chat or a source for rebuilding history projections.
export function projectChatSessionState(chat, options = {}) {
  const detach = options.detach !== false
  const pendingMvuSettlement = Object.hasOwn(options,"pendingMvuSettlement") ? options.pendingMvuSettlement : pendingMvuSettlementState(chat)
  // Legacy timeline inspection migrates a foreground body using its full text.
  if (Object.values(chat.timeline?.operations || {}).some(operation =>
    operation?.kind === 'body' && operation.status === 'foreground-completed')) {
    const complete = { ...(detach ? copyJsonTree(chat) : chat), pendingMvuSettlement }
    // An internal, non-serialized hint: this legacy projection already owns the
    // complete history. Cloning strips the hint and safely restores a full read.
    Object.defineProperty(complete, '_sessionStateHistoryComplete', { value: true })
    return complete
  }
  const selected = { pendingMvuSettlement }
  if (chat.foregroundError) selected.foregroundError = {
    turn: chat.foregroundError.turn, requestId: chat.foregroundError.requestId,
    code: chat.foregroundError.code, message: chat.foregroundError.message
  }
  for (const key of SESSION_STATE_DIRECT_FIELDS) {
    if (Object.hasOwn(chat, key)) selected[key] = chat[key]
  }
  if (chat.mvu && typeof chat.mvu === 'object') {
    selected.mvu = {
      ...(Object.hasOwn(chat.mvu, 'enabled') ? { enabled: chat.mvu.enabled } : {}),
      ...(Object.hasOwn(chat.mvu, 'owner') ? { owner: chat.mvu.owner } : {}),
      ...(chat.mvu.openingInitialization ? { openingInitialization: chat.mvu.openingInitialization } : {})
    }
  }
  if (chat.regenInProgress === true && chat.regenRecovery && typeof chat.regenRecovery === 'object') {
    const damperOutcome = chat.regenRecovery.candidateFrame?.source?.narrativeDamperOutcome ?? chat.regenRecovery.damperOutcome
    selected.regenRecovery = {
      ...(typeof chat.regenRecovery.targetMessageUid === 'string' && chat.regenRecovery.targetMessageUid !== ''
        ? { targetMessageUid: chat.regenRecovery.targetMessageUid } : {}),
      ...(chat.regenRecovery.unansweredTail === true ? { unansweredTail: true } : {}),
      ...(Number.isSafeInteger(Number(chat.regenRecovery.storyTurn)) && Number(chat.regenRecovery.storyTurn) > 0
        ? { storyTurn: Number(chat.regenRecovery.storyTurn) } : {}),
      ...(Number.isSafeInteger(Number(chat.regenRecovery.temporaryReplacingTurn)) && Number(chat.regenRecovery.temporaryReplacingTurn) > 0
        ? { temporaryReplacingTurn: Number(chat.regenRecovery.temporaryReplacingTurn) } : {}),
      ...(damperOutcome && typeof damperOutcome === 'object' ? { damperOutcome } : {}),
    }
  }
  if (chat.importHistory) selected.importHistory = {
    rescue: Boolean(chat.importHistory.rescue), operationId: chat.importHistory.operationId
  }
  if (chat.compaction && typeof chat.compaction === 'object') {
    selected.compaction = {
      ...(Number.isSafeInteger(Number(chat.compaction.throughTurn)) ? { throughTurn: Number(chat.compaction.throughTurn) } : {}),
      ...(typeof chat.compaction.throughMessageUid === 'string' ? { throughMessageUid: chat.compaction.throughMessageUid } : {}),
      ...(Number.isFinite(Number(chat.compaction.updatedAt)) ? { updatedAt: Number(chat.compaction.updatedAt) } : {})
    }
  }
  if (chat.rollbackUndo) {
    const saved = chat.rollbackUndo
    selected.rollbackUndo = {
      version: saved.version, ready: saved.ready, branchId: saved.branchId, revision: saved.revision,
      lifecycleRevision: saved.lifecycleRevision, storageRevision: saved.storageRevision,
      turn: saved.turn, foreground: { afterCount: saved.foreground?.afterCount,
        ...(saved.foreground?.formatVersion ? { formatVersion: saved.foreground.formatVersion } : {}),
        ...(saved.foreground?.sessionId ? { sessionId: saved.foreground.sessionId } : {}) },
      ...(saved.background ? { background: saved.background.map(checkpoint => ({ sessionId: checkpoint.sessionId, formatVersion: checkpoint.formatVersion })) } : {})
    }
  }
  // 缓存命中的视图只拿这份会话状态重算可见性字段：卡片模式的回合归属要靠提交记录，
  // 楼层摘要只留 role/turn、不留正文，所以没有它就修不回旧存档楼层缺的回合号。
  if ((chat.mode || 'story') === 'card' && chat.nativeCommits && typeof chat.nativeCommits === 'object') {
    selected.nativeCommits = chat.nativeCommits
  }
  if (options.messages) return {...copyLazyHistoryHeader(selected,{detach}),messages:options.messages}
  selected.messages = (Array.isArray(chat.messages) ? chat.messages : []).map(projectSessionMessage)
  return detach ? copyJsonTree(selected) : selected
}

export function projectSessionMessage(message) {
  if (!message || typeof message !== 'object') return message
  return {
    role: copyJsonTree(message.role), turn: copyJsonTree(message.turn), greeting: copyJsonTree(message.greeting),
    ...(message.native === true ? { native: true } : {}),
    ...(message.placeholder === true ? { placeholder: true } : {}),
    ...(message.role === 'assistant' && message.greeting !== true ? {
      incomplete: message.incomplete === true,
      ...(message.incomplete === true || message.placeholder === true ? {
        ...(message.messageUid ? { messageUid: copyJsonTree(message.messageUid) } : {}),
        ...(message.nativeAnchor?.turn !== undefined ? { nativeAnchor: { turn: copyJsonTree(message.nativeAnchor.turn) } } : {})
      } : {})
    } : {}),
    ...(message.source?.rpcId ? { source: { rpcId: copyJsonTree(message.source.rpcId) } } : {}),
    ...(message.importSource ? {importSource:{operationId:copyJsonTree(message.importSource.operationId)}} : {}),
    ...(message.mvu ? {mvu:{receipt:copyJsonTree(message.mvu.receipt),diagnostics:copyJsonTree(message.mvu.diagnostics),
      pending:copyJsonTree(message.mvu.pending),modified:copyJsonTree(message.mvu.modified)}} : {})
  }
}

export function settlementTurn(chat) {
    const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index]
      if (message && message.role === 'assistant'
        && !(message.placeholder === true && message.regenerationDiscarded !== true)
        && Number.isFinite(Number(message.turn))) return Number(message.turn)
    }
    return 0
  }

/**
 * 游玩模式（story/script）纯基于权威 Chat 派生回退、重生成、失败尾与撤销回退状态，
 * 零依赖 session.surface.nodes 与原生事件流。
 */
export function chatBackedRollbackViewFields(chat, { running = false, regeneratedDshTurns = {}, replacingDshTurns = [] } = {}) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  let hasRound = false
  let latestCommittedAssistantTurn = 0
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || message.role !== 'assistant' || message.greeting === true) continue
    if (message.placeholder === true && message.regenerationDiscarded !== true) continue
    hasRound = true
    const turn = Number(message.turn)
    if (Number.isSafeInteger(turn) && turn > 0) latestCommittedAssistantTurn = turn
    break
  }
  const tail = messages.at(-1)
  const canClearIncompleteReply = Boolean(
    !running && tail?.role === 'assistant' && tail.greeting !== true && tail.incomplete === true
  )
  const clearIncompleteReplyTarget = canClearIncompleteReply ? {
    turn: Number(tail.turn) || 0,
    ...(typeof tail.messageUid === 'string' && tail.messageUid !== '' ? { messageUid: tail.messageUid } : {}),
    ...(Number.isSafeInteger(Number(tail.nativeAnchor?.turn)) && Number(tail.nativeAnchor.turn) > 0
      ? { nativeTurn: Number(tail.nativeAnchor.turn) } : {})
  } : null

  let failedTailTurn = null
  let failedTailPersisted = false
  if (!running) {
    if (tail?.role === 'user' && tail.greeting !== true && tail.placeholder === true) {
      failedTailTurn = Number.isSafeInteger(Number(tail.turn)) && Number(tail.turn) > 0 ? Number(tail.turn) : 0
      failedTailPersisted = true
    } else if (chat?.foregroundError && Number.isSafeInteger(Number(chat.foregroundError.turn)) && Number(chat.foregroundError.turn) > 0) {
      const errorTurn = Number(chat.foregroundError.turn)
      const suppressed = new Set((Array.isArray(chat.suppressedDshTurns) ? chat.suppressedDshTurns : []).map(Number))
      if (!suppressed.has(errorTurn) && errorTurn > latestCommittedAssistantTurn) {
        failedTailTurn = errorTurn
        failedTailPersisted = false
      }
    }
  }

  return {
    hiddenDshErrorTurns: chat?.hiddenDshErrorTurns || [],
    suppressedDshTurns: [],
    keptInputTurns: [],
    replacingDshTurns,
    supersededDshTurns: [],
    regeneratedDshTurns,
    suppressedDshErrorTurns: [],
    staleDshErrorTurns: [],
    filteredFailureStreak: 0,
    canRegenerate: true,
    canEditBody: hasRound,
    rollbackTargetTurn: settlementTurn(chat),
    failedTailTurn,
    failedTailPersisted,
    canRollback: hasRound,
    canClearIncompleteReply,
    clearIncompleteReplyTarget,
    undoRollbackTurn: canUndoRollbackForChat(chat) ? chat.rollbackUndo.turn : null,
    rollbackUnavailableReason: hasRound ? '' : '当前还没有可回退的剧情正文。'
  }
}

export function createSessionStateView({ activity: activityOf, evidence: evidenceOf, visibility: visibilityOf,
  foregroundRunning = () => false, sharedReceipts = false, sharedMappings = false, chatBackedPlay = false }) {
  const receiptIndex = createMvuReceiptIndex({shared:sharedReceipts, visibilityOf})
  const rollbackCache = new Map()
  const mappingCache = new Map(), mappingIds = new WeakMap(), mappingFields = createImmutableTurnFields()
  let mappingSequence = 0
  function normalizedMappings(chat, changes) {
    const previous = sharedMappings && mappingCache.get(chat.id)
    const revision = chat._storageRevision
    if (previous && Number.isSafeInteger(revision) && (previous.revision === revision
      || previous.revision === changes?.baseRevision && Array.isArray(changes?.changedHeaderFields)
        && !changes.changedHeaderFields.includes('regeneratedDshTurns'))) {
      if (revision >= previous.revision) previous.revision = revision
      return previous.value
    }
    const source = chat.regeneratedDshTurns
    const normalized = Object.fromEntries(Object.entries(source && typeof source === 'object' && !Array.isArray(source) ? source : {})
      .map(([turn, visibleTurn]) => [String(Number(turn)), Number(visibleTurn)])
      .filter(([turn, visibleTurn]) => Number.isSafeInteger(Number(turn)) && Number(turn) > 0 && Number.isSafeInteger(visibleTurn) && visibleTurn > 0))
    const value = sharedMappings ? mappingFields.from(normalized) : normalized
    if (sharedMappings && chat.id && Number.isSafeInteger(revision) && mappingFields.bytes(value) <= 8*1024*1024
      && (!previous || revision >= previous.revision)) {
      mappingCache.delete(chat.id); mappingCache.set(chat.id, { revision, value })
      while (mappingCache.size > 8) mappingCache.delete(mappingCache.keys().next().value)
    }
    return value
  }
  function copyRollback(value) {
    return sharedMappings ? { ...copyJsonTree({...value,regeneratedDshTurns:undefined}), regeneratedDshTurns:value.regeneratedDshTurns } : copyJsonTree(value)
  }

  function mvuReceiptsOf(chat, changes) { return receiptIndex(chat,activityOf(chat),changes) }
  // Rounds whose old reply is being replaced right now. Only the reply is hidden;
  // the player's own input stays visible, otherwise the page reads as if the
  // message he just sent was deleted. `suppressedDshTurns` is the other thing:
  // a whole turn that is void (failed residue, rolled-back surface).
  function replacingDshTurnsOf(chat) {
    const turns = new Set((Array.isArray(chat.replacingDshTurns) ? chat.replacingDshTurns : [])
      .map(Number).filter(turn => Number.isSafeInteger(turn) && turn > 0))
    // A save interrupted mid-regeneration keeps the marker in its recovery record.
    if (chat.regenInProgress === true) {
      const temporary = Number(chat.regenRecovery?.temporaryReplacingTurn)
      if (Number.isSafeInteger(temporary) && temporary > 0) turns.add(temporary)
    }
    const failed = Number(chat.failedRegenerationTarget?.dshTurn)
    if (Number.isSafeInteger(failed) && failed > 0) turns.add(failed)
    return [...turns].sort((left, right) => left - right)
  }
  // The mapping feeds the cache key below, so it runs on every read: remember it per
  // immutable log and surface, or a variable-only revision rescans the whole history.
  const projectedCache = new WeakMap()
  function projectedOf(events, nodes, generation) {
    if (!Array.isArray(nodes) || !Array.isArray(events)) return new Map()
    const frozen = Object.isFrozen(events) && Number.isSafeInteger(generation)
    const stamp = frozen ? JSON.stringify([nodes.length, nodes[0], nodes.at(-1), generation]) : null
    const known = frozen ? projectedCache.get(events) : undefined
    if (known && known.stamp === stamp) return known.value
    const value = projectedReplyTurns({ events, nodes })
    if (frozen) projectedCache.set(events, { stamp, value })
    return value
  }
  function rollbackViewFields(chat, evidence, changes) {
    if (chatBackedPlay && ['story', 'script'].includes(chat?.mode || 'story')) {
      return chatBackedRollbackViewFields(chat, {
        running: foregroundRunning(chat.sessionId) === true,
        regeneratedDshTurns: normalizedMappings(chat, changes),
        replacingDshTurns: replacingDshTurnsOf(chat)
      })
    }
    evidence = evidence || evidenceOf(chat.sessionId)
    const session = evidence.session, events = evidence.events
    const nodes = session?.surface?.nodes
    // The save records the synthetic generation turn, but the committed body is
    // projected AFTER the commit, into an edit turn of its own. Hiding by the
    // saved number therefore leaves the obsolete turn on screen next to the new
    // body — two replies for one round, and a reload cannot help because both
    // numbers are in the log. The projection event knows where the body really
    // is (it carries the story turn), so the log wins over the header here.
    const projected = projectedOf(events, nodes, session?.surface?.replaceGeneration)
    const savedMappings = normalizedMappings(chat, changes)
    // Reuse the shared object whenever the log agrees with the header: building a
    // fresh map on every read would defeat the shared-mapping cache.
    const stale = [...projected].some(([story, turn]) => Number(savedMappings[String(story)]) !== Number(turn))
    const mappings = stale ? { ...savedMappings, ...Object.fromEntries(projected) } : savedMappings
    if (sharedMappings && !mappingIds.has(mappings)) mappingIds.set(mappings, ++mappingSequence)
    // Only the native immutable-log contract supplies a reliable O(1) stamp.
    // Legacy mutable evidence always runs the original inspection.
    const generation = session?.surface?.replaceGeneration
    const native = session?.header?.version >= 3 && typeof session.snapshotEvents === 'function'
      && Array.isArray(events) && Object.isFrozen(events) && Array.isArray(nodes) && Number.isSafeInteger(generation)
    const tail = chat.messages?.at(-1)
    const running = foregroundRunning(chat.sessionId) === true
    const key = native ? JSON.stringify([chat.sessionId,chat.messages?.length,chat.tavernHelperLifecycleRevision,
      chat.foregroundError?.turn,chat.foregroundError?.requestId,tail?.source?.rpcId,tail?.placeholder,
      tail?.role,tail?.turn,tail?.incomplete,tail?.messageUid,tail?.nativeAnchor?.turn,
      chat.importHistory?.rescue,chat.importHistory?.operationId,chat.hiddenDshErrorTurns,chat.suppressedDshTurns,
      chat.replacingDshTurns, chat.failedRegenerationTarget, chat.regenInProgress, chat.regenRecovery?.temporaryReplacingTurn,
      sharedMappings ? mappingIds.get(mappings) : chat.regeneratedDshTurns,
      nodes.length,nodes[0],nodes.at(-1),generation,running]) : null
    const previous = rollbackCache.get(chat.id)
    if (native && changes?.layoutChanged === false && previous?.session.deref() === session
      && previous.events.deref() === events && previous.key === key
      && (previous.revision === chat._storageRevision || previous.revision === changes.baseRevision)) {
      previous.revision = chat._storageRevision
      return {...copyRollback(previous.value),undoRollbackTurn:canUndoRollback(chat,session) ? chat.rollbackUndo.turn : null}
    }
    const rollbackState = Array.isArray(nodes) ? rollbackAvailability(chat, { events: evidence.events, nodes }) : {
      canRollback: false, canClearIncompleteReply: false,
      reason: '当前会话的消息流尚未加载，请重新打开对话后重试；历史正文仍保留。'
    }
    // The failed tail a player can still withdraw or refresh; nothing here re-sends its input.
    const failedTail = Array.isArray(nodes) ? failedTurnReplayAvailability({ chat, events: evidence.events || [], nodes, cleared: chat.suppressedDshTurns || [], running }).target : null
    // Does the save hold a reply at all? Whether it sits next to a player input is a
    // round-shape guess, not a fact about the message: a tail may end [assistant, assistant].
    const hasRound = Boolean((chat.messages || []).findLast(message => message?.role === 'assistant' && message.greeting !== true))
    const failures = failedErrorTurnStates(evidence.events || [], chat.suppressedDshTurns)
    const replacingTurns = replacingDshTurnsOf(chat)
    // Native turns whose body was replaced by a projection. The host keeps painting
    // the rows it already built for them, so the page shows the old body next to
    // the new one until these turns are hidden. Read from the log, not from a
    // transient marker: a reload must hide them too.
    const supersededTurns = Array.isArray(nodes) ? supersededRegenerationTurns({ events: evidence.events || [], nodes, keepTurns: Object.values(mappings || {}) }) : []
    // Regeneration attempts, found by their input rather than by the number the save
    // stored (a renumbering turn repair shifts that number onto the next turn). One
    // still settling stays visible until its body is mapped: hiding it earlier would
    // blank the round between generation and commit.
    const shownTurns = new Set(Object.values(mappings || {}).map(Number))
    const attemptTurns = regenerationInputTurns(evidence.events || [])
      .filter(turn => shownTurns.has(turn) || chat.regenInProgress !== true)
    const suppressedDshTurns = [...new Set([...foregroundSuppressedTurns(chat, evidence.events || []), ...attemptTurns])]
      .filter(turn => !replacingTurns.includes(turn)).sort((left, right) => left - right)
    // A failed input can be adopted by a retry: its native turn stays suppressed while
    // the drawn body lives in another turn. Keep the player's nearest message visible
    // for the last reply and for the attempt now running, so the page still shows what
    // the round is answering. Older failed residue keeps the existing hiding rules.
    const replyTurns = new Set(shownTurns)
    for (const message of chat.messages || []) {
      if (message?.role === 'assistant' && message.greeting !== true && Number(message.turn) > 0) replyTurns.add(Number(message.turn))
    }
    for (const turn of supersededTurns) replyTurns.delete(Number(turn))
    for (const turn of replacingTurns) replyTurns.delete(Number(turn))
    let openTurn = null
    if (chat.regenInProgress === true) {
      for (const event of evidence.events || []) if (event?.type === 'turn/start') openTurn = Number(event.data?.turn)
    }
    if (openTurn > 0) replyTurns.add(openTurn)
    const keptInputTurns = keptPlayerInputTurns({ events: evidence.events || [], replyTurns: [...replyTurns], suppressed: suppressedDshTurns, openTurn })
    const result = {
      hiddenDshErrorTurns: chat.hiddenDshErrorTurns || [],
      suppressedDshTurns,
      keptInputTurns,
      replacingDshTurns: replacingTurns,
      supersededDshTurns: supersededTurns,
      regeneratedDshTurns: mappings,
      suppressedDshErrorTurns: supersededRegenerationErrorTurns({ events: evidence.events || [], suppressedDshTurns: chat.suppressedDshTurns }),
      staleDshErrorTurns: failures.staleTurns,
      filteredFailureStreak: failures.filteredStreak,
      // 对话右侧的轮次导航按轮次画刻度：正文表面里还有内容的那几轮才该出现（重试留下的空轮不算）。
      // 会话还没挂上（读不到表面）时不写这一栏：不知道就别筛，免得把能跳的轮次一起藏掉。
      ...(Array.isArray(nodes) && Array.isArray(events) ? { railTurns: surfaceTurns({ events, nodes }) } : {}),
      // Keep the entry available regardless of the current story shape. Target
      // selection belongs to regeneration; busy/compaction locks stay separate.
      canRegenerate: true,
      canEditBody: hasRound,
      rollbackTargetTurn: settlementTurn(chat),
      failedTailTurn: failedTail === null ? null : failedTail.turn,
      failedTailPersisted: failedTail?.persisted === true,
      // The save decides: a round the native surface lost is repaired, not refused.
      canRollback: rollbackState.canRollback || hasRound,
      canClearIncompleteReply: rollbackState.canClearIncompleteReply,
      clearIncompleteReplyTarget: rollbackState.clearIncompleteReplyTarget || null,
      undoRollbackTurn: canUndoRollback(chat, evidence.session) ? chat.rollbackUndo.turn : null,
      rollbackUnavailableReason: rollbackState.canRollback || hasRound ? '' : rollbackState.reason
    }
    if (native && chat.id && Number.isSafeInteger(chat._storageRevision)
      && key.length + (sharedMappings ? JSON.stringify({...result,regeneratedDshTurns:undefined}).length + mappingFields.bytes(mappings) : JSON.stringify(result).length) < 1024*1024) {
      rollbackCache.delete(chat.id)
      rollbackCache.set(chat.id,{key,revision:chat._storageRevision,session:new WeakRef(session),events:new WeakRef(events),value:copyRollback(result)})
      while(rollbackCache.size>8)rollbackCache.delete(rollbackCache.keys().next().value)
    }
    return result
  }

  // Cache hits receive projectChatSessionState; keep its inputs in sync with
  // these readers (including rollback and MVU receipts), not full history.
  function volatileSessionViewFields(chat, activity, changes) {
    let scriptProgress = null
    const rollback = rollbackViewFields(chat,undefined,changes)
    return {
      ...rollback,
      activity,
      settleStatus: activity.busy ? 'running' : (activity.phase === 'failed' && activity.role === 'settlement' ? 'error' : 'done'),
      settleError: activity.reason === 'interrupted' ? '后台结算已中断，请重试结算。' : (chat.settleError || null),
      settlementTurn: rollback.rollbackTargetTurn,
      scriptProgress,
      statusBarPlacement: chat.statusBarPlacement === 'body' ? 'body' : 'sidebar',
      updatedAt: chat.updatedAt || 0,
      // Compaction writes only this header field; cached views must not keep a stale notice.
      contextCompaction: chat.contextCompaction || null,
      mvuReceipts: mvuReceiptsOf(chat, changes)
    }
  }

  function status(chat) {
    if (!chat) return null
    const activity = activityOf(chat)
    return {
      chatId: chat.id,
      phase: activity.phase,
      busy: activity.busy,
      role: activity.role,
      operationId: activity.operationId,
      basedOn: activity.basedOn,
      updatedAt: activity.updatedAt || chat.updatedAt || 0
    }
  }
  return Object.freeze({ status, receipts: mvuReceiptsOf, rollback: rollbackViewFields, volatile: volatileSessionViewFields })
}

export const displayRuntimeHeaderFields = Object.freeze([
  'id', 'sessionId', '_storageRevision', 'mode', 'backgroundConfigVersion',
  'conversationFeaturesVersion', 'updatedAt', 'rollbackUndo'
])

// Read-only capture input. Infer legacy turns from user messages and detach
// only the selected diagnostic payload.
export function projectDisplayRuntimeState(chat, requestedTurn) {
  let inferred = 1, messageIndex = -1, latestTurn = 1
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    if (message?.role === 'user') inferred++
    if (message?.role !== 'assistant') continue
    latestTurn = Math.max(latestTurn, Math.max(1, Number(message.turn) || 1))
    if (messageIndex < 0 && Math.max(1, Number(message.turn) || (message.greeting === true ? 1 : inferred)) === requestedTurn) messageIndex = index
  }
  return copyJsonTree({
    id: chat.id, sessionId: chat.sessionId, mode: chat.mode, _storageRevision: chat._storageRevision,
    backgroundConfigVersion: chat.backgroundConfigVersion, conversationFeaturesVersion: chat.conversationFeaturesVersion,
    updatedAt: chat.updatedAt, messageIndex, latestTurn,
    displayRuntime: messageIndex < 0 ? undefined : messages[messageIndex].displayRuntime,
    rollbackUndo: chat.rollbackUndo ? { ready: chat.rollbackUndo.ready, storageRevision: chat.rollbackUndo.storageRevision } : undefined
  })
}

const BACKGROUND_CONFIG_DIRECT_FIELDS = Object.freeze([
  'id', 'sessionId', 'mode', 'backgroundConfigVersion', 'conversationFeaturesVersion',
  'modModels', 'backgroundModelSelection', 'backgroundModelRevision', 'modelSetVersion', 'backgroundTasks',
  'candidateTabs', 'webSearchEnabled', 'whiteGloveEnabled', 'storyOutputToolCall', 'disabledForegroundTools', 'cardContextRevision'
])

export const backgroundConfigHeaderFields = Object.freeze([
  ...BACKGROUND_CONFIG_DIRECT_FIELDS,
  'timeline.participants.background.status', 'mvu.enabled', 'mvu.owner'
])

// Task startup configuration is independent of message and operation history.
export function projectChatBackgroundConfig(chat) {
  const selected = {}
  for (const key of BACKGROUND_CONFIG_DIRECT_FIELDS) {
    if (Object.hasOwn(chat, key)) selected[key] = chat[key]
  }
  selected.backgroundSessionStatus = chat.timeline?.participants?.background?.status
  if (chat.mvu) selected.mvu = { enabled: chat.mvu.enabled, owner: chat.mvu.owner }
  return copyJsonTree(selected)
}

export const settlementCheckpointHeaderFields = Object.freeze([
  'id', 'sessionId', '_storageRevision', 'tavernHelperLifecycleRevision',
  'timeline.schemaVersion', 'timeline.branchId', 'timeline.revision', 'timeline.operations'
])

// A checkpoint callback may edit its target message, never unrelated history.
// Legacy foreground migration requires the full Chat and uses the old path.
export function projectSettlementCheckpoint(chat, messageId, operationId) {
  if (chat.timeline?.schemaVersion !== 1 || !Number.isSafeInteger(messageId) || messageId < 0
    || !chat.messages?.[messageId] || Object.values(chat.timeline.operations || {}).some(operation =>
      operation?.kind === 'body' && operation.status === 'foreground-completed')) return undefined
  const operation = chat.timeline.operations?.[operationId]
  return { chat: copyJsonTree({
    id: chat.id, sessionId: chat.sessionId, _storageRevision: chat._storageRevision,
    tavernHelperLifecycleRevision: chat.tavernHelperLifecycleRevision,
    timeline: { schemaVersion: 1, branchId: chat.timeline.branchId, revision: chat.timeline.revision,
      operations: operation ? { [operationId]: operation } : {} },
    messages: [chat.messages[messageId]]
  }) }
}

export const sceneImageHeaderFields = Object.freeze([
  'id', 'sessionId', 'mode', 'backgroundConfigVersion', 'conversationFeaturesVersion', 'modelSetVersion'
])

// Scene identity needs story text, but never MVU snapshots, card data or display artifacts.
export function projectSceneImageState(chat) {
  return copyJsonTree({
    id: chat.id, sessionId: chat.sessionId, mode: chat.mode,
    backgroundConfigVersion: chat.backgroundConfigVersion,
    conversationFeaturesVersion: chat.conversationFeaturesVersion,
    ...(Object.hasOwn(chat, 'modelSetVersion') ? { modelSetVersion: chat.modelSetVersion } : {}),
    messages: (chat.messages || []).map(message => ({
      role: message.role, turn: message.turn, greeting: message.greeting,
      text: message.text, sourceText: message.sourceText, swipeId: message.swipeId, messageUid: message.messageUid,
      // Keep indices stable: only the active swipe participates in scene identity.
      swipes: Array.isArray(message.swipes) ? message.swipes.map((text, index) =>
        index === Math.max(0, Number(message.swipeId) || 0) ? text : null) : undefined
    }))
  })
}
