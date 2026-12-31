import { storyRoundInputIndex, projectPlayerContent } from './player-input-content.js'
import { HOST_BODY_ROUTE } from './body-generation-providers.js'
import { replaceSessionSurface } from './session-surface-mutations.js'
import { canUndoRollback, canUndoRollbackForChat, restoreSurface, preflightSurfaceRestore, unchangedSinceRollback } from './surface-restoration.js'
import { createRollbackProjection } from './rollback-projection.js'
import { closeBodyOperationAsTerminal, isUncommittedBodyPlaceholder, retireUncommittedBodyPlaceholders } from './story-timeline.js'
import { createDetachedSessionPreview, releaseOpeningTurn, sessionEvents } from './session-events.js'
import { randomUUID } from 'node:crypto'
import { createRegenerationRecovery } from './regeneration-recovery.js'
import { isDeepStrictEqual } from 'node:util'
import { createScopedMessages, hasUnloadedMessages, isScopedMessages } from './scoped-messages.js'
import { diffJson } from './json-mutation.js'
import { cloneJsonLike } from './copy-json-tree.js'
import { promptSection } from './prompt-section.js'
import { rollbackAvailability, clearFailedTurnSurface, locateRegenerationSurface, unclaimedRegenerationSurfaces, planRegenerationSurface, regenerationProjection, replayableFailedTurn, replayablePersistedTurn, anchoredToSaveRow, unansweredTailIndex, surfaceTurnOfSeq, lastFailedTurnBefore } from './rollback-surface.js'
import { assertPluginRegenerationTarget, assertRegenerationSourceCurrent } from './last-round-replacement.js'
import { diagnosticIdentity, regenerationTargetDiagnostic } from './regeneration-diagnostics.js'
import { extractForegroundStoryChoices } from './candidate-generation.js'
import { stripStyleReferenceMarkup } from './style-reference-protocol.cjs'
import { assistantResultForTurn } from './session-turn-result.js'
import { STORY_SUBMIT_TOOL_NAME } from './story-tool-submission.js'
import { extractStreamedToolReplyContent, parsePartialToolReplyJson } from './tool-reply-stream-parser.js'
import { plainReplyProse, replyProse } from './reply-prose.js'
import { computeSceneTarget } from './scene-illustration.js'
import { createPluginBodyRegeneration } from './plugin-body-regeneration.js'
import { bodyRegenerationVariableSource, lastTavernHelperVariables } from './tavern-helper-context.js'
import { consumeScriptPrompts } from './tavern-script-prompts.js'
import { restoreDiscardedRegeneration } from './regeneration-discard.js'
import { commitRegeneratedRound, createRegeneratedRoundHandoff } from './regenerated-round.js'
import { compactUserInput, frameUserInput } from './agent-input-frame.js'
import { legacyMessageUid } from './message-uid.js'
import { nextPlainDamperState, readDamperStateSnapshot, summarizeDamperRulingOutcome } from './narrative-damper.js'
import { trimChatCompactionForTurn } from './chat-compaction.js'
import { extractTurnForegroundToolResults } from './foreground-tool-results.js'
import { bindForegroundPluginResults } from './foreground-plugin-results.js'
import { activeHistoryWorldbookEntries, mergeWorldbookHistoryEntries } from './worldbook-auto-injection.js'

// Both regeneration paths (native and plugin) read the same tail rule.
export { unansweredTailIndex }

const str = value => typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
const isObj = value => value !== null && typeof value === 'object'
const plainObj = value => isObj(value) && !Array.isArray(value) ? value : {}
const sortedUnique = list => [...new Set(list)].sort((a, b) => a - b)
const sessionNodes = session => Array.isArray(session?.surface?.nodes) ? session.surface.nodes : []
const replyTextOf = message => str(message && (message.projectionText ?? message.sourceText ?? message.text))
const headerDiff = (before, after) => diffJson(before, after).filter(change => !['_storageRevision', 'updatedAt'].includes(change.path[0]))

function isRollbackInputPlaceholder(row, committedInput) {
  const requestId = str(committedInput?.source?.rpcId).trim()
  return requestId !== '' && row?.role === 'user' && row.placeholder === true && str(row.source?.rpcId).trim() === requestId
}

const REGEN_SETTLEMENT_WAIT_MS = 8000
const REGENERATION_FRAME_CACHE_LIMIT = 8
const INPUT_STATE_FIELDS = ['macroState', 'variables', 'tavernHelperScriptVariables', 'tavernScriptPrompts',
  'promptTemplateInput', 'runtimeInputs', 'scriptState', 'preparedWorldBookContext', 'preparedWorldBook',
  'worldBookReads', 'worldBookVirtualState', 'worldBookRandomState', 'promptTemplateInitialVariables']
const COMMIT_SYNC_FIELDS = ['messages', 'timeline', 'foregroundFrames', ...INPUT_STATE_FIELDS, 'tavernPluginMetadata',
  'posture', 'ledger', 'candidates', 'settleStatus', 'settleError', 'lastSettle', 'foregroundError',
  'presentationWarnings', 'candidateAgent', 'nativeCommits', 'suppressedDshTurns', 'regeneratedDshTurns']

const replacementVerified = new WeakSet()

function cloneChat(value) {
  if (!isObj(value)) return value
  return cloneJsonLike(isScopedMessages(value.messages) ? { ...value, messages: Array.from(value.messages) } : value)
}

function cloneFrame(value) {
  try { return structuredClone(value) }
  catch { return JSON.parse(JSON.stringify(value === undefined ? null : value)) }
}

export function regenerationInputText(userText, guidance, rewriteBody) {
  const input = str(userText).trim(), guide = str(guidance).trim(), draft = stripStyleReferenceMarkup(str(rewriteBody)).trim()
  if (draft !== '' && guide !== '') return input + '\n\n' + promptSection('current_body', draft) + '\n\n' + promptSection('rewrite_request', '在当前正文基础上改写本轮正文：' + guide)
  return input + (guide !== '' ? '\n\n' + promptSection('turn_extra_request', guide) : '')
}

async function candidateRegenerationFrame(chat, operationId, nativeTurn, storyTurn, inputText, prepareFrame, reuse = null, priorScriptReference = null, scriptUserText = '', replayAction = null) {
  if (typeof prepareFrame !== 'function') throw new Error('当前宿主未提供正文重新生成准备接口')
  const prepared = reuse?.frame
    ? { frame: reuse.frame, userText: str(frameUserInput(reuse.frame).projectedText) }
    : await prepareFrame({
      ...(replayAction ? { replayAction } : {}),
      ...(isObj(reuse?.arguments) ? reuse.arguments : {}),
      bodyGeneration: HOST_BODY_ROUTE,
      sessionId: chat.sessionId, turn: nativeTurn, storyTurn, requestId: 'regeneration:' + operationId,
      userText: inputText, userContent: { role: 'user', content: [{ type: 'text', text: inputText }] },
      ...(priorScriptReference ? { priorScriptReference } : {}),
      ...(scriptUserText ? { scriptUserText } : {})
    })
  const built = prepared?.frame
  if (!built || built.kind !== 'foreground' || !Array.isArray(built.contributions)) throw new Error('重新生成没有取得当前请求材料')
  const frame = cloneFrame(built)
  const branchId = str(chat.timeline?.branchId || frame.branchId) || 'main'
  const basedOnRevision = Math.max(0, Number(chat.timeline?.revision) || 0)
  Object.assign(frame, { frameId: 'foreground:' + chat.id + ':' + branchId + ':' + operationId, chatId: chat.id, branchId, basedOnRevision, operationId, turn: nativeTurn })
  if (isObj(frame.source)) {
    frame.source = {
      ...frame.source,
      state: { ...(isObj(frame.source.state) ? frame.source.state : {}), branchId, revision: basedOnRevision },
      ...(isObj(frame.source.worldBook) ? { worldBook: { ...frame.source.worldBook, branchId, revision: basedOnRevision } } : {})
    }
  }
  frame.userInput = compactUserInput({ sourceText: inputText, projectedText: str(prepared.userText) || inputText, source: { stage: 'player-input' } })
  return frame
}

function plainStreamText(stream) {
  if (!Array.isArray(stream) || !stream.length) return ''
  const blocks = new Map(), order = []
  const bucket = index => {
    const key = String(index ?? 0)
    if (!blocks.has(key)) { blocks.set(key, { kind: 'text', text: '', closed: '' }); order.push(key) }
    return blocks.get(key)
  }
  for (const entry of stream) {
    if (!isObj(entry)) continue
    if (entry.type === 'chunk' && isObj(entry.chunk)) {
      const c = entry.chunk
      if (c.type === 'block-start') { const item = bucket(c.index); if (typeof c.blockType === 'string') item.kind = c.blockType }
      else if (c.type === 'text-delta') { const item = bucket(c.index); if (item.closed === '') item.text += str(c.text) }
      else if (c.type === 'reasoning-delta') bucket(c.index).kind = 'reasoning'
      else if (c.type === 'block-end' && c.block?.type === 'text') bucket(c.index).closed = str(c.block.text)
    } else if (entry.type === 'text-chunks' && Array.isArray(entry.texts)) {
      const item = bucket(entry.index); if (item.closed === '') item.text += entry.texts.map(str).join('')
    } else if (entry.type === 'text-delta') {
      const item = bucket(entry.index); if (item.closed === '') item.text += str(entry.text)
    }
  }
  return order.map(k => blocks.get(k)).filter(i => i.kind !== 'reasoning').map(i => i.closed !== '' ? i.closed : i.text).join('').trim()
}

function eventStreamedBody(event) {
  const content = Array.isArray(event?.data?.message?.content) ? event.data.message.content : []
  let toolText = ''
  for (const block of content) {
    if (block?.type === 'tool-call' && block.name === STORY_SUBMIT_TOOL_NAME) {
      const candidate = parsePartialToolReplyJson(str(block.arguments)).content.trim()
      if (candidate.length > toolText.length) toolText = candidate
    }
  }
  const streamedToolText = extractStreamedToolReplyContent(event?.data?.stream, STORY_SUBMIT_TOOL_NAME)
  if (streamedToolText.length > toolText.length) toolText = streamedToolText
  if (toolText !== '') return toolText
  return plainStreamText(event?.data?.stream) || content.filter(b => b?.type === 'text').map(b => str(b.text)).filter(Boolean).join('\n').trim()
}

const matchesAttemptEvent = (event, eventStart, turn) =>
  Boolean(event) && Number(event.seq) >= Number(eventStart) && (!Number.isSafeInteger(turn) || turn <= 0 || Number(event.data?.turn) === turn)

export function attemptStreamText(events, eventStart, turn) {
  let latest = ''
  for (const event of Array.isArray(events) ? events : []) {
    if (!matchesAttemptEvent(event, eventStart, turn)) continue
    if (event.type !== 'assistant/attempt' && event.type !== 'assistant/message') continue
    if (event.type === 'assistant/message' && event.data?.message?.source && event.data.message.source.kind !== 'model') continue
    const candidate = eventStreamedBody(event)
    if (candidate !== '') latest = candidate
  }
  return latest
}

function streamedAttemptText(session, turn, eventStart) {
  if (!Number.isSafeInteger(turn) || turn <= 0) return ''
  try {
    const events = sessionEvents(session), result = assistantResultForTurn(session, turn)
    if (result !== null && str(result.text).trim() !== '' && Number(result.event?.seq) >= Number(eventStart)) return result.text.trim()
    return attemptStreamText(events, eventStart, turn) || attemptStreamText(events, eventStart, 0)
  } catch { return '' }
}

function attemptHasReasoning(events, eventStart, turn) {
  for (const event of Array.isArray(events) ? events : []) {
    if (!matchesAttemptEvent(event, eventStart, turn)) continue
    if (event.type === 'assistant/message' && (event.data?.message?.content || []).some(b => b?.type === 'reasoning' && str(b.text).trim() !== '')) return true
    if (Array.isArray(event.data?.stream) && event.data.stream.some(e =>
      (e?.type === 'reasoning-chunks' && Array.isArray(e.texts) && e.texts.some(i => str(i).trim() !== '')) ||
      (e?.type === 'chunk' && e.chunk?.type === 'reasoning-delta' && str(e.chunk.text).trim() !== ''))) return true
  }
  return false
}

function attemptEmptyBodyError(events, eventStart, turn, endReason, directResult) {
  if (endReason?.kind === 'error') {
    const message = str(endReason.error?.message ?? endReason.message).trim()
    if (message !== '') return new Error(message)
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (!event || Number(event.seq) < Number(eventStart)) break
    if (!matchesAttemptEvent(event, eventStart, turn) || !Array.isArray(event.data?.stream)) continue
    for (let j = event.data.stream.length - 1; j >= 0; j--) {
      const entry = event.data.stream[j], chunk = entry?.type === 'chunk' ? entry.chunk : entry
      if (chunk?.type !== 'finish') continue
      const reason = chunk.reason === undefined ? chunk : chunk.reason
      const message = str(reason?.failure?.message ?? reason?.error?.message).trim()
      if (message !== '') return new Error(message)
    }
  }
  if (endReason?.kind === 'max-tokens') return new Error('本轮输出达到上限被截断，正文没有完整提交；请重新生成本轮正文。')
  if (directResult?.reasoningOnly || attemptHasReasoning(events, eventStart, turn)) return new Error('模型本轮只返回了思考过程，没有返回正文；请重新生成本轮正文。')
  return new Error('模型本轮没有返回正文；请重新生成本轮正文。')
}

function attemptModelSource(session, eventStart) {
  for (const event of sessionEvents(session)) {
    if (!event || Number(event.seq) < Number(eventStart)) continue
    if (event.type === 'assistant/message' && event.data?.message?.source?.kind === 'model') {
      const { provider, model } = event.data.message.source
      return { kind: 'model', ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
    }
  }
  return { kind: 'model', provider: 'dsh-tavern', model: 'plugin-regeneration' }
}

export function attemptNativeAnchor(session, eventStart, turn) {
  let input = null, reply = null
  for (const event of sessionEvents(session)) {
    if (!event || Number(event.seq) < Number(eventStart)) continue
    if (event.type === 'user/message' && input === null) input = event
    else if (event.type === 'assistant/message' && event.data?.message?.source?.kind === 'model') reply = event
  }
  if (reply === null) return null
  return { formatVersion: 4, turn: Number(turn) || Number(reply.data?.turn) || 0, reply: Number(reply.seq), ...(input !== null ? { input: Number(input.seq) } : {}) }
}

export function selectRegenerationTarget(chat, session, observe) {
  const nodes = sessionNodes(session), events = sessionEvents(session), eventStart = events.length, msgs0 = chat.messages || []
  const oldAssistantIndex = msgs0.findLastIndex(m => isObj(m) && m.role === 'assistant' && m.greeting !== true && m.placeholder !== true)
  const report = (reason, selected, resolvedInputIndex) => {
    if (typeof observe !== 'function') return
    try { observe(regenerationTargetDiagnostic(chat, session, { reason, assistantIndex: oldAssistantIndex, inputIndex: resolvedInputIndex, target: selected })) } catch {}
  }
  if (oldAssistantIndex < 0) { report('no-non-greeting-assistant'); throw new Error('没有可重新生成的正文') }
  let inputIndex = oldAssistantIndex - 1
  while (inputIndex >= 0 && !(isObj(msgs0[inputIndex]) && msgs0[inputIndex].role === 'user')) inputIndex -= 1
  if (inputIndex < 0) report('input-missing')
  else if (inputIndex !== oldAssistantIndex - 1) report('input-recovered')

  const row = msgs0[oldAssistantIndex], storedSeq = Number(row?.nativeAnchor?.reply)
  const target = locateRegenerationSurface({
    events, nodes, seq: Number.isSafeInteger(storedSeq) && storedSeq >= 0 ? storedSeq : undefined,
    turn: row.turn, texts: [row.text, row.sourceText, row.projectionText]
  })
  const adopted = target ?? unclaimedRegenerationSurfaces({ events, nodes, messages: msgs0, assistantIndex: oldAssistantIndex }).at(-1) ?? null
  const oldTurn = target && Number.isSafeInteger(Number(target.turn)) && Number(target.turn) > 0 ? Number(target.turn) : Number(row.turn) || 0
  const oldSource = adopted ? adopted.source : { kind: 'model', provider: 'dsh-tavern', model: 'plugin-regeneration' }
  const saveOnly = adopted === null
  report(target !== null ? 'selected' : saveOnly ? 'save-only' : 'native-orphan-replaced', saveOnly ? null : adopted, inputIndex)
  return { nodes, eventStart, msgs0, oldAssistantIndex, inputIndex, oldSeq: saveOnly ? null : adopted.assistantSeq, oldTurn, oldSource, saveOnly }
}

function commitKeyOfRound(commits, messages, assistantIndex, inputIndex, turnRows = messages) {
  if (!isObj(commits)) return ''
  const turn = Number(messages[assistantIndex]?.turn)
  const user = messages[inputIndex]
  const requestId = str(user?.source?.rpcId).trim()
  const inputTexts = new Set([user?.text, user?.sourceText].map(value => str(value).trim()))
  const entries = Object.entries(commits).filter(([key, entry]) => Number(key) > 0 && Number.isSafeInteger(Number(key)) && isObj(entry))
  const requestMatches = requestId ? entries.filter(([, entry]) => str(entry.requestId).trim() === requestId) : []
  if (requestMatches.length) return requestMatches.length === 1 ? requestMatches[0][0] : ''

  const matchesInput = entry => (!requestId || !entry.requestId)
    && (!str(entry.userText).trim() || inputTexts.has(str(entry.userText).trim()))
  const positioned = entries.filter(([, entry]) => entry.messageIndex === assistantIndex && matchesInput(entry))
  if (positioned.length) return positioned.length === 1 ? positioned[0][0] : ''

  const key = String(turn)
  const legacy = commits[key]
  if (!(turn > 0) || !isObj(legacy) || Number.isSafeInteger(legacy.messageIndex)
    || legacy.storyTurnOwnerUnknown === true || !matchesInput(legacy)) return ''
  // For legacy records the key is usable only if no other floor has that turn.
  // The bounded reader cannot prove this across omitted history.
  if (hasUnloadedMessages(turnRows)) return undefined
  return turnRows.some((row, index) => index !== assistantIndex && row?.role === 'assistant'
    && row.placeholder !== true && Number(row.turn) === turn) ? '' : key
}

export function createRoundHistory({
  chats, sessions, scripts, timeline, queueSettlement, replyCommitted, cancelSettlement, present, diagnostics, sessionPatch,
  readRegenerationMaterials, prepareRegenerationFrame, prepareRegenerationFrameCache, prepareRegenerationReply,
  extractForegroundChoices = extractForegroundStoryChoices, notifyRegeneration, trace, chatBackedPlay = false,
  toolNetworkFor, extractWorldbookReadEntries, collectPluginResults
}) {
  const isChatBackedPlay = chat => Boolean(chatBackedPlay && ['story', 'script'].includes(chat?.mode || 'story'))
  const { read: readChat, forSession: chatForSession, readCard: readChatCard, readState: readChatState, readRevision: readChatRevision, update: updateChat } = chats
  const stage = (name, task) => trace?.stage ? trace.stage(name, task) : task()
  const { read: readScript, continuity: scriptContinuity } = scripts
  const storyTimeline = timeline, view = present
  const pendingRollbacks = new Set(), pendingRegenerations = new Set(), regenerationFrames = new Map()
  const regenerationRecovery = createRegenerationRecovery({ chats, sessions, timeline, isActive: id => pendingRegenerations.has(id), chatBackedPlay })
  const acquireBackgroundSession = sessions.acquireBackground || sessions.acquire
  const projectRollback = createRollbackProjection({ sessions, timeline, dispatchEvent: event => scripts.dispatchEvent(event), chatBackedPlay })
  const finishRegeneratedRound = createRegeneratedRoundHandoff({ queueSettlement, readChat, updateChat, replyCommitted })
  const regenerateWithProvider = createPluginBodyRegeneration({
    chats, sessions, scripts, timeline, queueSettlement, finishRegeneratedRound, cancelSettlement, sessionPatch,
    readRegenerationMaterials, prepareRegenerationReply, prepareRegenerationFrame, notifyRegeneration,
    recovery: regenerationRecovery, acquireAgent: acquireRegenerationAgent, pendingRegenerations, pendingRollbacks, selectTarget: selectRegenerationTarget
  })

  const loadStateChat = (sessionId, chatId) => str(chatId) === '' ? (chats.stateForSession || chatForSession)(sessionId) : (readChatState || readChat)(chatId)
  const loadFullChat = (sessionId, chatId) => str(chatId) === '' ? chatForSession(sessionId) : readChat(chatId)
  const assertReplacementAllowed = chat => { if (!isChatBackedPlay(chat) && sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason()) }
  const resolveSessionAgent = (chat, restoredAgent) => sessions.get(chat.sessionId) || (restoredAgent?.session?.id === chat.sessionId ? restoredAgent : undefined)

  async function maybeAcquireSession(chat) {
    if (isChatBackedPlay(chat)) return undefined
    if (sessions.acquire || (!sessions.get(chat.sessionId)?.session && !sessions.getSession?.(chat.sessionId) && typeof sessions.resume === 'function')) {
      return await (sessions.acquire || sessions.resume)(chat.sessionId)
    }
    return undefined
  }

  async function acquireRegenerationAgent(sessionId) {
    if (sessions.acquire) return sessions.acquire(sessionId, { requireAgent: true })
    const agent = sessions.get(sessionId)
    if (!agent?.session && typeof sessions.resume === 'function') return sessions.resume(sessionId)
    return { agent, async dispose() {} }
  }

  function placeRegeneration(session, oldAssistantSeq, eventStart, data, operationId, { allowStreamedAttempt = false } = {}) {
    try {
      const replacement = planRegenerationSurface({ events: sessionEvents(session), nodes: session.surface.nodes, oldAssistantSeq, eventStart, allowStreamedAttempt })
      return regenerationProjection(replacement, data, operationId)
    } catch (error) { return { unplaced: str(error?.message || error) || '原生位置对不上' } }
  }

  async function regenerate(chatId, guidance, sessionId, options = {}) {
    const chat = await stage('regen.load', () => loadFullChat(sessionId, chatId))
    if (!chat) throw new Error('聊天不存在: ' + chatId)
    assertReplacementAllowed(chat)
    if (pendingRegenerations.has(chat.id) || pendingRollbacks.has(chat.id)) throw new Error('正文正在重新生成，请等待完成')
    const reusable = chat.regenInProgress ? null : chat
    await stage('regen.recover', () => regenerationRecovery.recover(chat.id, chat))
    if (pendingRegenerations.has(chat.id) || pendingRollbacks.has(chat.id)) throw new Error('正文正在重新生成，请等待完成')
    pendingRegenerations.add(chat.id)
    try { return await regenBody(chat.id, guidance, sessionId, reusable, options) }
    finally { pendingRegenerations.delete(chat.id) }
  }

  async function stopRollbackGeneration(chat) {
    const agent = sessions.get(chat.sessionId)
    if (agent?.phase?.kind !== 'running') return
    if (typeof agent.cancel !== 'function') throw new Error('当前宿主不支持停止生成，请先停止后再回退')
    agent.cancel({ kind: 'user' })
    await agent.whenIdle()
  }

  async function stopRollbackBackground(chat, agent, warning = '') {
    if (typeof cancelSettlement === 'function') {
      try { await cancelSettlement(chat.id, { wait: false }) }
      catch (error) { warning = '正文已回退，后台停止请求失败：' + str(error?.message || error) }
    }
    for (const participant of Object.values(storyTimeline.inspect({ chat }).participants || {})) {
      const worker = sessions.get(participant.sessionId)
      if (worker && worker !== agent && typeof worker.cancel === 'function') {
        try { worker.cancel({ kind: 'parent' }) } catch {}
      }
    }
    return warning
  }

  function rollbackUndoRecord(chat, session, nodes, turn, beforeRevision) {
    return {
      version: 1, id: randomUUID(), ready: false, turn, beforeRevision,
      foreground: { formatVersion: 4, sessionId: session?.id || chat.sessionId, nodes: [...(nodes || [])] }, background: []
    }
  }

  function applyRollbackHeader(chat, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey }) {
    chat.rollbackUndo = undo
    chat.regenInProgress = false
    delete chat.regenRecovery
    if (rollbackCommitKey !== '') delete chat.nativeCommits[rollbackCommitKey]
    chat.tavernHelperLifecycleRevision = Math.max(0, Number(chat.tavernHelperLifecycleRevision) || 0) + 1
    const suppressed = [...(Array.isArray(chat.suppressedDshTurns) ? chat.suppressedDshTurns : []), hiddenTurn]
    if (Number.isSafeInteger(regeneratedVisibleTurn) && regeneratedVisibleTurn > 0) suppressed.push(regeneratedVisibleTurn)
    chat.suppressedDshTurns = sortedUnique(suppressed)
    if (chat.compaction) {
      const remaining = Array.isArray(chat.messages) && chat.messages.length > 0 ? chat.messages : null
      const maxTurn = Number.isSafeInteger(Number(undo?.turn)) && Number(undo.turn) > 0 ? Number(undo.turn) - 1 : null
      const trimmed = trimChatCompactionForTurn(chat.compaction, maxTurn, remaining)
      if (trimmed) chat.compaction = trimmed; else delete chat.compaction
    }
  }

  function readyRollbackUndo(undo, chat, session, storageRevision) {
    return {
      ...undo, ready: true, branchId: chat.timeline.branchId, revision: chat.timeline.revision,
      lifecycleRevision: Number(chat.tavernHelperLifecycleRevision || 0), storageRevision,
      foreground: { ...undo.foreground, afterCount: sessionEvents(session).length }
    }
  }

  function assertRollbackSnapshot(current, expected, { revision = true } = {}) {
    const state = chat => ({
      branch: chat?.timeline?.branchId,
      body: (chat.messages || []).map(({ role, turn, text, sourceText }) => ({ role, turn, text, sourceText })),
      ...(revision ? { revision: Math.max(0, Number(chat?.timeline?.revision) || 0) } : {})
    })
    if (!isDeepStrictEqual(state(current), state(expected))) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
  }

  async function prepareRollbackIntent(chat, intent) {
    const target = storyTimeline.rollbackTarget({ chat })
    if (target === null) return intent
    const beforeChat = target.beforeRevision > 0 ? await readChatRevision(chat.id, target.beforeRevision) : undefined
    if (beforeChat === undefined) {
      throw Object.assign(new Error('找不到剧情 checkpoint 对应的历史 Chat revision: ' + target.beforeRevision), {
        code: 'DSH_TAVERN_REVISION_NOT_FOUND', beforeRevision: target.beforeRevision
      })
    }
    return { ...intent, beforeChat }
  }

  async function buildRegenerationLegacyBefore(chat, msgs, oldAssistantIndex, inputIndex, { preserveCurrentState = false } = {}) {
    const key = commitKeyOfRound(chat.nativeCommits, msgs, oldAssistantIndex, inputIndex)
    const rollbackCommit = key ? chat.nativeCommits[key] : null
    const before = isObj(rollbackCommit?.before) ? rollbackCommit.before : {}
    const legacyBefore = {
      ...(preserveCurrentState ? {
        presentation: chat.presentation === undefined ? null : chat.presentation,
        presentationWarnings: Array.isArray(chat.presentationWarnings) ? chat.presentationWarnings : [],
        macroState: chat.macroState === undefined ? null : chat.macroState,
        ...(Object.hasOwn(chat, 'variables') ? { variables: chat.variables } : {}),
        ...(Object.hasOwn(chat, 'tavernPluginMetadata') ? { tavernPluginMetadata: chat.tavernPluginMetadata } : {}),
        ...(Object.hasOwn(chat, 'tavernHelperScriptVariables') ? { tavernHelperScriptVariables: chat.tavernHelperScriptVariables } : {}),
        tavernScriptPrompts: chat.tavernScriptPrompts || [],
        runtimeInputs: chat.runtimeInputs === undefined ? null : chat.runtimeInputs,
        worldBookReads: chat.worldBookReads === undefined ? null : chat.worldBookReads,
        ...(Object.hasOwn(chat, 'worldBookVirtualState') ? { worldBookVirtualState: chat.worldBookVirtualState } : {})
      } : {}),
      messages: msgs.slice(0, inputIndex >= 0 ? inputIndex : oldAssistantIndex),
      posture: str(before.posture) || (preserveCurrentState ? str(chat.posture) : ''),
      ledger: before.ledger || (preserveCurrentState ? (chat.ledger || null) : null),
      scriptState: chat.scriptState, candidates: null, settleStatus: 'idle', settleError: null, lastSettle: null,
      preparedWorldBookContext: str(before.preparedWorldBookContext) || (preserveCurrentState ? str(chat.preparedWorldBookContext) : ''),
      preparedWorldBook: before.preparedWorldBook || (preserveCurrentState ? (chat.preparedWorldBook || null) : null),
      participants: {}
    }
    if ((chat.mode || 'story') === 'script') {
      const script = await readScript(chat.cardPath)
      if (!script || !Array.isArray(script.chunks)) throw new Error('剧本文件不存在，无法重新生成正文')
      legacyBefore.scriptState = scriptContinuity.transition({
        script, state: chat.scriptState,
        event: { kind: 'restore', revision: isObj(before.scriptRevision) ? before.scriptRevision : null, reference: isObj(rollbackCommit?.scriptReference) ? rollbackCommit.scriptReference : null }
      }).state
    }
    return legacyBefore
  }

  async function readRegenerationTail(chatId) {
    if (typeof chats.readRecent === 'function') {
      try { const recent = await chats.readRecent(chatId); if (recent?.id === chatId) return recent } catch {}
    }
    return await readChat(chatId)
  }

  async function regenBody(chatId, guidance, sessionId, initialChat, options = {}) {
    let chat = initialChat || await stage('regen.load-body', () => loadFullChat(sessionId, chatId))
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    assertReplacementAllowed(chat)
    chat = restoreDiscardedRegeneration(chat)
    const activeRound = Object.values(storyTimeline.inspect({ chat }).operations || {}).find(op =>
      op?.kind === 'body' && op.status === 'completed' && op.background && ['pending', 'running'].includes(str(op.background.phase)))
    if (chat.regenInProgress === true) throw new Error('正文正在重新生成，请等待完成')
    const card = await readChatCard(chat), storedSessionId = chat.sessionId
    if (typeof sessionId === 'string' && sessionId !== '') chat.sessionId = sessionId
    if (typeof chat.sessionId !== 'string' || chat.sessionId === '') throw new Error('会话未绑定 DSH 会话')
    const handle = await acquireRegenerationAgent(chat.sessionId)
    try { return await regenerateInSession(chat, card, storedSessionId, sessionId, activeRound, guidance, options, handle.agent) }
    finally { await handle.dispose() }
  }

  async function regenerateInSession(chat, card, storedSessionId, sessionId, activeRound, guidance, options, agent) {
    const chatId = chat.id
    const effectiveSessionId = chat.sessionId
    if (!agent?.session) throw new Error('无法访问 DSH 会话: ' + effectiveSessionId)
    if (agent.phase?.kind === 'running') throw new Error('前台正在生成，请完成或停止后再重新生成')
    const session = agent.session, expectedReply = options.expectedReply
    assertPluginRegenerationTarget(chat, expectedReply)
    const unansweredIndex = unansweredTailIndex(chat)
    let selection, evidence
    try {
      if (unansweredIndex >= 0) {
        selection = { failedTail: true, eventStart: sessionEvents(session).length, msgs0: Array.isArray(chat.messages) ? chat.messages : [], oldAssistantIndex: -1, inputIndex: unansweredIndex, oldSeq: null, oldTurn: 0, oldSource: null }
        if (diagnostics) evidence = regenerationTargetDiagnostic(chat, session, { reason: 'unanswered-tail', assistantIndex: -1, inputIndex: unansweredIndex, target: null })
      } else selection = await selectRegenerationTarget(chat, session, diagnostics ? v => { evidence = v } : undefined)
    } finally {
      if (evidence) {
        try {
          await diagnostics.record(effectiveSessionId, {
            stage: 'regeneration-target', diagnosticId: randomUUID(),
            outcome: ['selected', 'native-orphan-replaced', 'unanswered-tail'].includes(evidence.reason) ? 'selected' : 'rejected', ...evidence,
            guidanceProvided: typeof guidance === 'string' && guidance.trim().length > 0,
            binding: { requested: diagnosticIdentity(sessionId), stored: diagnosticIdentity(storedSessionId), effective: diagnosticIdentity(effectiveSessionId), overridden: Boolean(sessionId && sessionId !== storedSessionId) },
            agent: { phase: ['running', 'idle'].includes(agent.phase?.kind) ? agent.phase.kind : 'other', lastTurn: Number.isFinite(agent.phase?.lastTurn) ? agent.phase.lastTurn : null }
          })
        } catch {}
      }
    }
    const { eventStart, msgs0, oldAssistantIndex, inputIndex, oldSeq, oldTurn, oldSource, failedTail = false, saveOnly = false } = selection
    if (expectedReply && (failedTail || Number(oldTurn) !== expectedReply.turn)) throw Object.assign(new Error('当前没有可重新生成的最新正文'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
    const appending = failedTail || saveOnly, chatOnlyPlay = isChatBackedPlay(chat)
    if (!chatOnlyPlay && !appending && session.header?.version >= 3 && !replacementVerified.has(session)) {
      const preview = createDetachedSessionPreview(session)
      if (preview) try {
        replaceSessionSurface(preview, 'assistant/message', {
          turn: oldTurn, step: 1,
          message: { id: randomUUID(), role: 'assistant', content: [{ type: 'text', text: msgs0[oldAssistantIndex].text }], source: oldSource }
        }, { start: oldSeq, end: oldSeq, sourceEventSeqs: [oldSeq] })
      } catch (error) {
        if (sessionPatch?.status === 'failed') throw new Error(sessionPatch.reason, { cause: error })
        if (sessionPatch?.serverReady) throw error
        throw new Error('当前 DSH 不支持正文替换，未启动重新生成。' + str(error?.message || error), { cause: error })
      }
      replacementVerified.add(session)
    }

    if (activeRound !== undefined && typeof cancelSettlement === 'function') await cancelSettlement(chat.id)
    const sourceState = activeRound === undefined && typeof readChatState === 'function' ? await stage('regen.source-state', () => readChatState(chat.id)) : null
    const sourceUnchanged = activeRound === undefined && sourceState && Number.isSafeInteger(sourceState._storageRevision) && Number.isSafeInteger(chat._storageRevision) && sourceState._storageRevision === chat._storageRevision
    if (!sourceUnchanged) chat = await stage('regen.source', () => readChat(chatId))
    chat = restoreDiscardedRegeneration(chat)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    chat.sessionId = effectiveSessionId
    assertPluginRegenerationTarget(chat, expectedReply)
    if (agent.phase?.kind === 'running' || chat.regenInProgress) throw new Error('前台正在生成，请完成或停止后再重新生成')
    if (!failedTail) assertRegenerationSourceCurrent({ originalChat: { ...chat, messages: msgs0 }, currentChat: chat, assistantIndex: oldAssistantIndex, inputIndex })

    const inputRow = inputIndex >= 0 ? (chat.messages[inputIndex] ?? msgs0[inputIndex]) : null
    const originalUserText = str(inputRow?.text).trim(), originalChat = cloneChat(chat)
    const commitKey = failedTail ? '' : commitKeyOfRound(originalChat.nativeCommits, msgs0, oldAssistantIndex, inputIndex)
    const rollbackCommit = commitKey ? originalChat.nativeCommits[commitKey] : null
    const priorScriptReference = isObj(rollbackCommit?.scriptReference) ? rollbackCommit.scriptReference : null
    const operationId = randomUUID(), guide = str(guidance).trim()
    const syntheticText = regenerationInputText(originalUserText, guide, options.fresh === true || failedTail ? '' : replyTextOf(msgs0[oldAssistantIndex]))
    const candidateTurn = (Number.isFinite(Number(agent.phase?.lastTurn)) ? Number(agent.phase.lastTurn) : 0) + 1
    const legacyBefore = !failedTail && storyTimeline.inspect({ chat: originalChat }).checkpointCount === 0
      ? await buildRegenerationLegacyBefore(originalChat, msgs0, oldAssistantIndex, inputIndex) : null
    let rollbackIntent = null, missingHistoryFallback = false
    if (!failedTail) {
      try { rollbackIntent = await prepareRollbackIntent(originalChat, { kind: 'turn.rollback', turn: oldTurn, legacyBefore }) }
      catch (error) {
        if (error?.code !== 'DSH_TAVERN_REVISION_NOT_FOUND') throw error
        missingHistoryFallback = true
        rollbackIntent = { kind: 'turn.rollback', turn: oldTurn, legacyBefore: await buildRegenerationLegacyBefore(originalChat, msgs0, oldAssistantIndex, inputIndex, { preserveCurrentState: true }), allowMissingHistory: true }
      }
    }
    const targetBefore = rollbackIntent?.beforeChat ?? rollbackIntent?.legacyBefore ?? originalChat.timeline?.checkpoints?.at(-1)?.before ?? legacyBefore
    const officialReplacement = !failedTail && originalChat.mvu?.enabled && originalChat.mvu.owner === 'official'
    const regenerationChat = officialReplacement
      ? bodyRegenerationVariableSource(originalChat, oldAssistantIndex, targetBefore, inputIndex)
      : undefined
    const cacheProbe = typeof prepareRegenerationFrameCache === 'function'
      ? await stage('regen.frame-key', async () => {
        try { return await prepareRegenerationFrameCache({ chat: originalChat, card, turn: candidateTurn, userText: syntheticText, target: failedTail ? null : msgs0[oldAssistantIndex], targetAssistantIndex: oldAssistantIndex, regenerationChat }) }
        catch { return null }
      }) : null
    const cacheKey = typeof cacheProbe?.key === 'string' ? cacheProbe.key : ''
    const cached = cacheKey !== '' ? regenerationFrames.get(chat.id) : null
    const storyTurn = failedTail ? Math.max(0, ...msgs0.map(m => Number(m?.turn) || 0)) + 1 : oldTurn
    const candidateFrame = await stage('regen.prepare-frame', () => candidateRegenerationFrame(
      originalChat, operationId, candidateTurn, storyTurn, syntheticText, prepareRegenerationFrame,
      cached?.key === cacheKey ? cached : { arguments: { ...cacheProbe?.arguments, regenerationChat } },
      priorScriptReference, originalUserText, msgs0[oldAssistantIndex]?.playerAction
    ))
    const previewScriptState = candidateFrame?.source?.regenerationState?.scriptState
    const previewPrepared = previewScriptState?.prepared
    const rewoundScriptState = !failedTail && previewPrepared && previewPrepared.ended !== true
      && Number(previewPrepared.nativeTurn) === storyTurn
      && Number.isSafeInteger(Number(previewScriptState.cursor))
      && Number(previewScriptState.cursor) + 1 === Number(originalChat.scriptState?.cursor)
      ? { ...cloneJsonLike(previewScriptState), prepared: null }
      : null
    if (cacheKey !== '') {
      regenerationFrames.delete(chat.id)
      regenerationFrames.set(chat.id, { key: cacheKey, frame: cloneFrame(candidateFrame) })
      while (regenerationFrames.size > REGENERATION_FRAME_CACHE_LIMIT) regenerationFrames.delete(regenerationFrames.keys().next().value)
    } else regenerationFrames.delete(chat.id)

    const roundBaselineRevision = Number(originalChat._storageRevision || 0)
    const replacingTurn = appending ? null : surfaceTurnOfSeq(sessionEvents(session), oldSeq)
    const attempt = regenerationRecovery.attempt({ originalChat, session, sessionId: effectiveSessionId, operationId, eventStart, replacingTurn, assistantIndex: failedTail ? null : oldAssistantIndex, inputIndex })
    const { targetMessageUid } = attempt
    let committed = false
    await stage('regen.begin', () => attempt.begin(current => {
      assertPluginRegenerationTarget(current, expectedReply)
      if (agent.phase?.kind === 'running' || current.regenInProgress) throw new Error('前台正在生成，请完成或停止后再重新生成')
    }, { candidateTurn, candidateFrame, ...(rewoundScriptState ? { rewoundScriptState } : {}), ...(failedTail ? { unansweredTail: true, storyTurn } : {}) }))

    let committedChat, body = '', syntheticTurn = candidateTurn, keptStreamed = false, stopped = false
    try {
      releaseOpeningTurn(agent.session, agent)
      attempt.checkPrepared(await stage('regen.ready', () => readRegenerationTail(chat.id)))
      if (agent.phase?.kind === 'running') throw new Error('重新生成操作已失效或前台正在生成')
      let generationError = null
      await stage('regen.generate', async () => {
        agent.followup({ id: randomUUID(), role: 'user', content: projectPlayerContent(inputRow?.inputAttachments, syntheticText), source: { kind: 'plugin:dsh-tavern-regen', regenerationId: operationId } })
        try { await agent.whenIdle() } catch (error) { generationError = error }
      })
      const eventsAfter = sessionEvents(session), sliceAfter = eventsAfter.slice(eventStart)
      const ownStart = sliceAfter.find(e => e?.type === 'turn/start')
      if (ownStart) syntheticTurn = Number(ownStart.data?.turn) || syntheticTurn
      else if (Number.isFinite(Number(agent.phase?.lastTurn))) syntheticTurn = Number(agent.phase.lastTurn)
      const turnEnd = sliceAfter.findLast(e => e?.type === 'turn/end' && (!syntheticTurn || Number(e.data?.turn) === Number(syntheticTurn))) || sliceAfter.findLast(e => e?.type === 'turn/end')
      const endReason = turnEnd?.data?.reason
      stopped = endReason?.kind === 'aborted'
      const directResult = Number.isSafeInteger(syntheticTurn) && syntheticTurn > 0 ? assistantResultForTurn(session, syntheticTurn) : null
      const hasDirectBody = directResult !== null && str(directResult.text).trim() !== '' && Number(directResult.event?.seq) >= Number(eventStart)
      body = (hasDirectBody ? directResult.text : streamedAttemptText(session, syntheticTurn, eventStart)).trim()
      const finishSilentAbort = async () => {
        const abortedChat = await attempt.abandon() || await readChat(chat.id)
        committed = true
        if (expectedReply) return { aborted: true }
        return Object.assign(await stage('regen.present', () => view(abortedChat, card)), { aborted: true })
      }
      if (body === '') {
        if (expectedReply && stopped) return await finishSilentAbort()
        if (generationError !== null) throw generationError
        if (stopped) return await finishSilentAbort()
        throw attemptEmptyBodyError(eventsAfter, eventStart, syntheticTurn, endReason, directResult)
      }
      keptStreamed = generationError !== null || !hasDirectBody || Boolean(directResult?.event?.data?.interrupted) || Boolean(endReason?.kind && endReason.kind !== 'completed')
      if (typeof sessions.flush === 'function') await stage('regen.flush-native', () => sessions.flush(session))
      const storedCandidate = await stage('regen.read-candidate', () => readRegenerationTail(chat.id))
      const nativeCandidateRow = storedCandidate?.messages?.at(-1)?.role === 'assistant' && Number(storedCandidate.messages.at(-1).turn) === Number(syntheticTurn) ? storedCandidate.messages.at(-1) : null

      const draft = failedTail ? cloneChat(originalChat) : storyTimeline.apply({ chat: cloneChat(originalChat), detach: false, intent: rollbackIntent }).chat
      const inputState = candidateFrame.source?.regenerationState
      if (inputState?.version === 1) {
        for (const key of INPUT_STATE_FIELDS) if (Object.hasOwn(inputState, key)) draft[key] = structuredClone(inputState[key]); else delete draft[key]
        consumeScriptPrompts(draft)
        delete draft.ledgerInjection
      }
      const extractedForegroundChoices = (draft.mode || 'story') === 'story' ? await extractForegroundChoices(stripStyleReferenceMarkup(body), { card, chat: draft }) : { proseText: body, choices: null, hadTag: false }
      body = str(extractedForegroundChoices.proseText).trim()
      const projectedReply = typeof prepareRegenerationReply === 'function' ? await prepareRegenerationReply({ chat: draft, card, turn: storyTurn, text: body, hostRegex: true, regexChat: originalChat }) : null
      const prose = projectedReply ? replyProse(projectedReply.sourceText ?? body, projectedReply) : plainReplyProse(body)
      if (!str(prose.text).trim()) {
        if (stopped) return await finishSilentAbort()
        throw new Error('重新生成失败：模型返回空文本')
      }
      const originalUser = inputRow ? cloneJsonLike(originalChat.messages[inputIndex]) : null
      // 替换重生成时优先从当前权威存档中被替换楼层之前的前序消息取 MVU 起点，
      // 避免删楼后仍从过时的历史 beforeChat revision 中读回已删除楼层的废弃变量。
      const priorOriginalMessages = !failedTail && oldAssistantIndex >= 0
        ? originalChat.messages.slice(0, oldAssistantIndex)
        : (failedTail ? originalChat.messages : [])
      const beforeMessages = !hasUnloadedMessages(priorOriginalMessages) && priorOriginalMessages.length > 0
        ? priorOriginalMessages
        : (rollbackIntent?.beforeChat?.messages || legacyBefore?.messages || [])
      const previousVariables = regenerationChat
        ? lastTavernHelperVariables(regenerationChat.messages, regenerationChat.variables)
        : lastTavernHelperVariables(originalUser ? [originalUser] : []) ?? lastTavernHelperVariables(beforeMessages)
      const oldRow = oldAssistantIndex >= 0 ? originalChat.messages[oldAssistantIndex] : null
      let regenToolResults = []
      try {
        regenToolResults = extractTurnForegroundToolResults(session, syntheticTurn, { capabilityFor: toolNetworkFor })
      } catch (error) {
        console.warn('dsh-tavern: 提取重生成前台工具结果失败，已降级忽略', session?.id, syntheticTurn, error?.message || error)
        regenToolResults = []
      }
      let regenReadEntries = []
      if (typeof extractWorldbookReadEntries === 'function') {
        try {
          regenReadEntries = extractWorldbookReadEntries(session, syntheticTurn)
        } catch (error) {
          console.warn('dsh-tavern: 提取重生成世界书主动读取记录失败，已降级忽略', session?.id, syntheticTurn, error?.message || error)
          regenReadEntries = []
        }
      }
      const regenWorldbookEntries = mergeWorldbookHistoryEntries(
        candidateFrame?.source?.worldBook?.automaticEntries,
        regenReadEntries,
        activeHistoryWorldbookEntries(draft)
      )
      const pluginResults = keptStreamed ? [] : bindForegroundPluginResults(collectPluginResults?.(session, syntheticTurn, {
        replySeq: directResult?.receiptIndex ?? directResult?.event?.seq,
        requestId: 'regeneration:' + operationId,
      }), originalChat)
      const row = {
        role: 'assistant', ...prose, native: true, turn: storyTurn, ts: Date.now(), swipeId: 0, swipes: [prose.projectionText],
        ...(failedTail ? { messageUid: operationId } : {}),
        ...(oldRow?.nativeAnchor ? { nativeAnchor: cloneJsonLike(oldRow.nativeAnchor) } : {}),
        ...(Array.isArray(oldRow?.modToolResults) && oldRow.modToolResults.length ? { modToolResults: cloneJsonLike(oldRow.modToolResults) } : {}),
        ...(oldRow?.worldbookLookups ? { worldbookLookups: cloneJsonLike(oldRow.worldbookLookups) } : {}),
        ...(regenToolResults.length > 0 ? { foregroundToolResults: regenToolResults } : {}),
        ...(pluginResults.length > 0 ? { toolSettlementResults: pluginResults } : {}),
        ...(regenWorldbookEntries.length > 0 ? { worldbookEntries: regenWorldbookEntries } : {}),
        ...(keptStreamed ? { incomplete: true, incompleteReason: '这次重新生成被中断，保留了已生成的部分正文' } : {})
      }
      const officialMvu = draft.mvu?.enabled && draft.mvu.owner === 'official'
      const candidateVariables = officialMvu && !failedTail
        ? previousVariables
        : (Array.isArray(nativeCandidateRow?.variables) ? nativeCandidateRow.variables[0] : previousVariables)
      if (candidateVariables !== undefined) row.variables = [cloneJsonLike(candidateVariables)]
      if (officialMvu) {
        row.variables = [cloneJsonLike(candidateVariables || {})]
        row.mvu = { pending: true, modified: false, diagnostics: [], events: [] }
      }
      const candidateDamper = candidateFrame?.source?.narrativeDamper || null
      let candidateDamperOutcome = candidateFrame?.source?.narrativeDamperOutcome || (candidateDamper ? summarizeDamperRulingOutcome(candidateDamper) : null)
      if (!(draft.mvu?.enabled && draft.mvu.owner === 'official') && candidateDamper && candidateDamper.fallbackStateForPlainCards !== false) {
        const priorPlain = readDamperStateSnapshot(originalChat, { excludeAssistantIndex: oldAssistantIndex, fallbackForPlain: true })
        if (priorPlain.kind === 'plain-fallback') {
          const nextPlain = nextPlainDamperState(priorPlain.data, candidateDamper)
          row.damperState = [nextPlain]
          if (candidateDamperOutcome) candidateDamperOutcome = { ...structuredClone(candidateDamperOutcome), plainState: { before: structuredClone(priorPlain.data), after: structuredClone(nextPlain) } }
        }
      }
      if (candidateDamperOutcome) row.narrativeDamper = [structuredClone(candidateDamperOutcome)]
      if ((draft.mode || 'story') === 'script') {
        const script = await readScript(draft.cardPath)
        if (!script) throw new Error('剧本文件不可读取')
        draft.scriptState = scriptContinuity.transition({ script, state: draft.scriptState, event: { kind: 'commit', userText: str(originalUser?.text), nativeTurn: storyTurn } }).state
      }
      const checkpoint = !failedTail && storyTimeline.inspect({ chat: originalChat }).checkpointCount ? originalChat.timeline?.checkpoints?.at(-1) : null
      const oldOperation = Object.values(originalChat.timeline?.operations || {}).find(op => op?.kind === 'body' && Number(op.turn) === Number(oldTurn))
      const baselineRevision = failedTail ? roundBaselineRevision : missingHistoryFallback ? 0 : (checkpoint?.beforeRevision ?? oldOperation?.beforeRevision ?? 0)
      const checkpointBefore = failedTail ? undefined : checkpoint?.before !== undefined ? checkpoint.before : missingHistoryFallback ? rollbackIntent.legacyBefore : (!(baselineRevision > 0) && legacyBefore !== null ? legacyBefore : undefined)
      const baseline = {
        revision: baselineRevision,
        participants: failedTail ? originalChat.timeline?.participants || {} : checkpoint?.participants || oldOperation?.beforeParticipants || rollbackIntent?.beforeChat?.timeline?.participants || {},
        ...(checkpointBefore !== undefined ? { checkpointBefore } : {})
      }
      const failedTailMessages = failedTail ? cloneJsonLike(originalChat.messages) : null
      if (failedTailMessages && inputIndex >= 0 && failedTailMessages[inputIndex]?.placeholder === true) delete failedTailMessages[inputIndex].placeholder
      const { chat: next, operationId: bodyOperationId } = commitRegeneratedRound({
        timeline: storyTimeline, chat: draft, turn: storyTurn, userText: str(originalUser?.text), baseline,
        frame: cloneFrame(candidateFrame), frameTurn: storyTurn, projectionWarnings: prose.projectionWarnings,
        replacement: failedTail ? { appendMessages: [...failedTailMessages, row] } : { originalChat, row, assistantIndex: oldAssistantIndex, inputIndex, messageUid: targetMessageUid, guidance: guide }
      })
      const appendAnchor = appending ? attemptNativeAnchor(session, eventStart, syntheticTurn) : null
      const rewriteFailedTail = failedTail && (keptStreamed || appendAnchor === null)
      next.nativeCommits = isObj(originalChat.nativeCommits) ? structuredClone(originalChat.nativeCommits) : {}
      next.suppressedDshTurns = Array.isArray(originalChat.suppressedDshTurns) ? [...originalChat.suppressedDshTurns] : []
      next.regeneratedDshTurns = structuredClone(plainObj(originalChat.regeneratedDshTurns))
      if (saveOnly) {
        if (next.messages?.[oldAssistantIndex]) delete next.messages[oldAssistantIndex].nativeAnchor
        if (appendAnchor) next.regeneratedDshTurns[String(oldTurn)] = syntheticTurn
        else delete next.regeneratedDshTurns[String(oldTurn)]
      } else if (!failedTail) {
        delete next.nativeCommits[String(syntheticTurn)]
        next.suppressedDshTurns = sortedUnique([...next.suppressedDshTurns, syntheticTurn])
        next.regeneratedDshTurns[String(oldTurn)] = syntheticTurn
      } else if (rewriteFailedTail) {
        delete next.nativeCommits[String(syntheticTurn)]
        next.suppressedDshTurns = sortedUnique([...next.suppressedDshTurns, syntheticTurn])
      }
      const priorFailedTurn = !chatOnlyPlay && rewriteFailedTail ? lastFailedTurnBefore({ events: sessionEvents(session), nodes: sessionNodes(session), eventStart }) : null
      const replyData = { turn: storyTurn, step: 1, message: { id: 'tavern-regen:' + operationId, role: 'assistant', content: [{ type: 'text', text: prose.text }], source: { ...(oldSource || attemptModelSource(session, eventStart)), tavernStoryTurn: storyTurn } } }
      const projection = chatOnlyPlay
        ? { kind: 'chat-only', storyTurn, native: appendAnchor, operationId }
        : rewriteFailedTail
          ? { kind: 'append-round', attemptEventStart: eventStart, failedTurn: priorFailedTurn || syntheticTurn, storyTurn, input: { id: 'tavern-regen-input:' + operationId, role: 'user', content: projectPlayerContent(inputRow?.inputAttachments, originalUserText), source: { kind: 'user' } }, data: replyData }
          : appending
            ? { kind: 'append-round', storyTurn, native: appendAnchor, operationId }
            : placeRegeneration(session, oldSeq, eventStart, replyData, operationId, { allowStreamedAttempt: keptStreamed })
      if (extractedForegroundChoices.choices) {
        // chatBackedPlay（chatOnlyPlay）下不往原生 session.surface 写入 tavern-regen 替换事件，
        // 宿主视图与最新消息 ID 仍指向本次生成轮（syntheticTurn）的真实消息。
        const regenMessageId = (chatOnlyPlay || (appending && !rewriteFailedTail))
          ? (str(assistantResultForTurn(session, syntheticTurn)?.event?.data?.message?.id) || ('tavern-regen:' + operationId))
          : 'tavern-regen:' + operationId
        if (regenMessageId !== '') {
          next.candidates = {
            messageId: regenMessageId, choices: extractedForegroundChoices.choices, generatedAt: Date.now(), script: undefined,
            requestId: 'fg-choices-regen-' + operationId, operationId: bodyOperationId,
            traceSessionId: effectiveSessionId, traceSessionIds: effectiveSessionId ? [effectiveSessionId] : [],
            traceMode: 'one-shot', basedOn: { branchId: next.timeline.branchId, revision: next.timeline.revision }
          }
        }
      } else if (next.candidates) {
        delete next.candidates
      }

      committedChat = await stage('regen.commit', () => attempt.commit({
        projection,
        apply(current) {
          if (agent.phase?.kind === 'running') throw new Error('前台已开始新一轮，本次候选已作废')
          for (const key of COMMIT_SYNC_FIELDS) if (Object.hasOwn(next, key)) current[key] = structuredClone(next[key]); else delete current[key]
        }
      }))
      committed = true
      body = str(committedChat.messages?.[failedTail ? (committedChat.messages?.length || 1) - 1 : oldAssistantIndex]?.text || prose.text).trim()
    } catch (error) {
      if (!committed) await attempt.abandon()
      throw error
    }
    const pluginRegeneration = expectedReply && (stopped ? { aborted: true } : { turn: storyTurn, textVersion: computeSceneTarget(committedChat, storyTurn).key })
    const settledChat = await finishRegeneratedRound({
      attempt, committed: committedChat,
      notify: () => notifyRegeneration?.(effectiveSessionId, { turn: storyTurn }),
      waitForSettlement: settlement => stage('regen.settlement', () => Promise.race([settlement.then(() => true), new Promise(resolve => setTimeout(resolve, REGEN_SETTLEMENT_WAIT_MS, false))])),
      readSettled: id => stage('regen.settled-read', () => readChat(id)),
      failureSource: 'settlement.regen-failed',
      failureMessage: error => str(error?.message || error) || '后台结算失败'
    })
    if (pluginRegeneration) return { pluginRegeneration }
    const result = await stage('regen.present', () => view(settledChat, card))
    result.adopted = { text: body, guidance: guide, hiddenTurn: failedTail ? storyTurn : oldTurn, syntheticTurn }
    return result
  }

  const latestStoryRow = chat => (chat.messages || []).findLast(m => isObj(m) && m.role === 'assistant' && m.greeting !== true && !isUncommittedBodyPlaceholder(m))
  const latestStoryTurn = chat => Number(latestStoryRow(chat)?.turn) || 0
  function hasRollbackRound(chat) {
    const msgs = chat.messages || []
    const index = msgs.findLastIndex(m => isObj(m) && m.role === 'assistant' && m.greeting !== true && !isUncommittedBodyPlaceholder(m))
    return index > 0 && msgs[index - 1]?.role === 'user'
  }
  function surfaceShowsLatest(chat, availability) {
    const target = availability.target
    if (!target) return false
    const turn = latestStoryTurn(chat)
    return !(turn > 0) || target.turn === turn || target.turn === Number(chat.regeneratedDshTurns?.[String(turn)]) || anchoredToSaveRow(target, latestStoryRow(chat))
  }

  async function settleStaleRegeneration(chat) {
    if (pendingRegenerations.has(chat.id)) throw new Error('正文正在重新生成，请先完成恢复或生成')
    if (!chat.regenInProgress) return
    await regenerationRecovery.recover(chat.id)
    const state = readChatState ? await readChatState(chat.id) : await readChat(chat.id)
    if (state?.regenInProgress) throw new Error('正文正在重新生成，请先完成恢复或生成')
  }

  async function withRollbackSessionLock(chat, work) {
    if (pendingRegenerations.has(chat.id)) throw new Error('正文正在重新生成，请先完成恢复或生成')
    if (pendingRollbacks.has(chat.id)) throw new Error('正在回退本轮，请等待完成')
    pendingRollbacks.add(chat.id)
    let handle
    try {
      handle = await maybeAcquireSession(chat)
      return await work(handle?.agent)
    } finally {
      try { await handle?.dispose?.() }
      finally { pendingRollbacks.delete(chat.id) }
    }
  }

  async function rollbackTurn(sessionId, chatId, expectedTurn, { failedTailOnly = false } = {}) {
    const chat = await loadStateChat(sessionId, chatId)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    assertReplacementAllowed(chat)
    if (!failedTailOnly) await settleStaleRegeneration(chat)
    return withRollbackSessionLock(chat, agent => rollbackChat(chat, expectedTurn, agent, failedTailOnly))
  }

  async function interruptTurn(sessionId, chatId) {
    const chat = await loadStateChat(sessionId, chatId)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    if (pendingRegenerations.has(chat.id) || chat.regenInProgress) {
      await stopRollbackGeneration(chat)
      const latest = await readChat(chat.id)
      return Object.assign(await view(latest, await readChatCard(latest)), { withdrawn: false })
    }
    if (pendingRollbacks.has(chat.id)) throw new Error('正在回退本轮，请等待完成')
    pendingRollbacks.add(chat.id)
    try {
      await stopRollbackGeneration(chat)
      const latest = await readChat(chat.id)
      const session = sessions.get(latest.sessionId)?.session || sessions.getSession?.(latest.sessionId)
      const failed = session ? rollbackAvailability(latest, { events: sessionEvents(session), nodes: sessionNodes(session) }).failedTurns : []
      if (!failed.length) return Object.assign(await view(latest, await readChatCard(latest)), { withdrawn: false })
      return Object.assign(await rollbackChat(latest, null), { withdrawn: true })
    } finally { pendingRollbacks.delete(chat.id) }
  }

  async function rollbackToTurn(sessionId, chatId, targetTurn, messageUid) {
    const target = Number(targetTurn)
    if (!Number.isSafeInteger(target) || target < 1) throw new Error('回退目标轮次无效')
    const state = await loadStateChat(sessionId, chatId)
    if (state === undefined) throw new Error('聊天不存在: ' + chatId)
    assertReplacementAllowed(state)
    await settleStaleRegeneration(state)
    return withRollbackSessionLock(state, async agent => {
      if (messageUid !== undefined) {
        const messages = (await readChat(state.id)).messages || []
        const matches = messages.filter(row => row?.role === 'assistant' && Number(row.turn) === target)
        const index = messages.indexOf(matches[0])
        if (matches.length !== 1 || legacyMessageUid(matches[0], index) !== messageUid) throw new Error('回退目标楼层已变化，请刷新后重试')
        let previous = target
        for (const row of messages.slice(index + 1)) {
          if (row?.role !== 'assistant' || row.greeting === true) continue
          const turn = Number(row.turn)
          if (row.placeholder === true || !Number.isSafeInteger(turn) || turn <= previous) throw new Error('此楼之后的剧情轮次无法安全回退，请使用「从这一轮分叉」')
          previous = turn
        }
      }
      const recent = () => chats.readRecent ? chats.readRecent(state.id) : readChat(state.id)
      const latestOf = async () => latestStoryTurn(await recent())
      let latest = await latestOf()
      if (!(latest > target)) throw new Error('第 ' + target + ' 轮已经是最新一轮')
      let result, first, removed = 0, stopped = ''
      while (latest > target) {
        try { result = await rollbackChat(state, null, agent) }
        catch (error) { if (!removed) throw error; stopped = str(error?.message || error); break }
        const next = await latestOf()
        if (!result.clearedIncompleteTurns && !(next < latest)) { stopped = '回退没有前进'; break }
        if (result.rolledBack) removed += 1
        first ||= (await recent())?.rollbackUndo
        latest = next
      }
      if (removed > 1 && first) result = await mergeRollbackUndo(state.id, first, recent) || result
      if (stopped) result.rollbackWarning = [result.rollbackWarning, '已回退 ' + removed + ' 轮，停在第 ' + latest + ' 轮。' + stopped + '。想回到第 ' + target + ' 轮，可以在那一轮的消息上点「从这一轮分叉」。'].filter(Boolean).join('；')
      result.rolledBackTo = { target, latest, removed }
      return result
    })
  }

  async function mergeRollbackUndo(chatId, first, recent) {
    const chat = await recent(), last = chat?.rollbackUndo
    if (!first?.ready || !last?.ready) return undefined
    const background = new Map()
    for (const cp of [...first.background, ...last.background]) {
      const earlier = background.get(cp.sessionId)
      background.set(cp.sessionId, earlier ? { ...earlier, afterCount: cp.afterCount } : cp)
    }
    const merged = { ...last, turn: first.turn, beforeRevision: first.beforeRevision, foreground: { ...last.foreground, nodes: first.foreground.nodes }, background: [...background.values()] }
    if (first.before) merged.before = first.before; else delete merged.before
    const revision = Number(chat._storageRevision || 0)
    const head = typeof chats.patch === 'function' ? await chats.patch(chatId, revision, [{ op: 'set', path: ['rollbackUndo'], value: { ...merged, storageRevision: revision + 1 } }], { source: 'rollback.undo-point', returnProjection: ['id', '_storageRevision', 'updatedAt', 'rollbackUndo'] }) : undefined
    const saved = head ? { ...chat, ...head, messages: chat.messages } : await updateChat(chatId, current => {
      if (!isDeepStrictEqual(current.rollbackUndo, last)) return current
      current.rollbackUndo = { ...merged, storageRevision: Number(current._storageRevision || 0) + 1 }
      return current
    }, { source: 'rollback.undo-point' })
    return await view(saved, await readChatCard(saved))
  }

  async function rollbackChat(chat, requestedTurn, restoredAgent, failedTailOnly = false) {
    assertReplacementAllowed(chat)
    if (!failedTailOnly) {
      await stopRollbackGeneration(chat)
      const bounded = await rollbackRecent(chat, requestedTurn, restoredAgent)
      if (bounded !== undefined) return bounded
    }
    chat = await readChat(chat.id)
    const originalChat = cloneChat(chat), mode = chat.mode || 'story'
    if (mode !== 'story' && mode !== 'script') throw new Error('仅游玩模式支持回退本轮')
    const card = await readChatCard(chat), agent = resolveSessionAgent(chat, restoredAgent)
    const session = agent?.session || sessions.getSession?.(chat.sessionId) || null
    if (!isChatBackedPlay(chat) && !session) throw new Error('无法访问 DSH 会话: ' + chat.sessionId)
    const events = session ? sessionEvents(session) : [], nodes = sessionNodes(session)
    const availability = rollbackAvailability(chat, { events, nodes })
    if (failedTailOnly) {
      const started = events.findLastIndex(e => e?.type === 'turn/start'), ended = events.findLastIndex(e => e?.type === 'turn/end')
      if (agent?.phase?.kind === 'running' || started > ended || chat.regenInProgress || ['pending', 'running', 'waiting-runtime'].includes(chat.settleStatus)) {
        throw new Error('请等待当前生成或后台处理完成后再清除未完成回复')
      }
      if (availability.clearIncompleteReplyTarget?.kind !== 'failed-tail' || availability.clearIncompleteReplyTarget.turn !== requestedTurn) {
        throw new Error('清理目标已经变化，请刷新后重试')
      }
    }
    const persistedTail = replayablePersistedTurn(chat, { events, nodes })
    const orphanPlaceholders = agent?.phase?.kind === 'running' ? [] : (chat.messages || []).filter(isUncommittedBodyPlaceholder)
    const failedTurns = sortedUnique([
      ...availability.failedTurns, ...(persistedTail?.turn > 0 ? [persistedTail.turn] : []),
      ...orphanPlaceholders.map(r => Number(r.turn)).filter(t => Number.isSafeInteger(t) && t > 0)
    ])
    const unclearedTurns = persistedTail?.turn > 0 ? sortedUnique([...(availability.unclearedTurns || []), persistedTail.turn]) : (availability.unclearedTurns || [])
    if (failedTurns.length || persistedTail || orphanPlaceholders.length) {
      if (!isChatBackedPlay(chat)) for (const turn of unclearedTurns) clearFailedTurnSurface({ session, turn })
      let withdrawnTail = persistedTail
      chat = await updateChat(chat.id, current => {
        assertRollbackSnapshot(current, originalChat, { revision: false })
        const next = {
          ...current, messages: [...(current.messages || [])],
          ...(current.timeline ? { timeline: structuredClone(current.timeline) } : {}),
          suppressedDshTurns: sortedUnique([...(current.suppressedDshTurns || []), ...failedTurns]),
          foregroundError: null, updatedAt: Date.now()
        }
        if (agent?.phase?.kind !== 'running') {
          const staleBodies = []
          for (const op of Object.values(next.timeline?.operations || {})) {
            if (op?.kind === 'body' && op.status === 'running' && closeBodyOperationAsTerminal(op, { fallbackStatus: 'cancelled', interruptError: '回退清理未完成正文操作' })) staleBodies.push(op)
          }
          if (staleBodies.length || orphanPlaceholders.length) retireUncommittedBodyPlaceholders(next, staleBodies, { pruneOrphanAssistants: true })
        }
        if (persistedTail) {
          const currentTail = replayablePersistedTurn(next)
          const originalRequestId = str(originalChat.messages[persistedTail.messageIndex]?.source?.rpcId)
          if (!currentTail || currentTail.messageIndex !== persistedTail.messageIndex || currentTail.userText !== persistedTail.userText
            || (originalRequestId && str(next.messages[persistedTail.messageIndex]?.source?.rpcId) !== originalRequestId)) throw new Error('待撤回输入已变化，请刷新后重试')
          next.messages.splice(persistedTail.messageIndex, 1)
        } else if (orphanPlaceholders.length) {
          const exposedTail = replayablePersistedTurn(next, { events, nodes })
          if (exposedTail) { next.messages.splice(exposedTail.messageIndex, 1); withdrawnTail = exposedTail }
        }
        if (isObj(current.userInputEdits) && !Array.isArray(current.userInputEdits)) {
          const edits = { ...current.userInputEdits }
          let changed = false
          for (const turn of failedTurns) if (Object.hasOwn(edits, String(turn))) { delete edits[String(turn)]; changed = true }
          if (changed) next.userInputEdits = edits
        }
        return next
      }, { source: 'rollback.interrupted' })
      const result = await view(chat, card)
      result.clearedIncompleteTurns = failedTurns
      if (withdrawnTail) result.clearedInput = withdrawnTail.userText
      else {
        const tail = replayableFailedTurn({ events })
        if (tail && failedTurns.includes(tail.turn)) {
          const edit = chat.userInputEdits?.[String(tail.turn)]
          result.clearedInput = typeof edit?.text === 'string' ? edit.text : tail.userText
        }
      }
      return result
    }
    if (!hasRollbackRound(chat)) throw new Error(availability.reason || '当前没有可回退的已提交轮次')
    const chatOnlyRollback = isChatBackedPlay(chat)
    const fallbackStoryTurn = Number((chat.messages || []).findLast(m => m?.role === 'assistant' && m.greeting !== true)?.turn) || 1
    const rollbackSurface = surfaceShowsLatest(chat, availability) ? availability.target : (chatOnlyRollback ? { turn: fallbackStoryTurn, alreadyShadowed: false, chatOnly: true } : null)
    if (rollbackSurface === null) throw new Error(availability.target ? '该轮已不在当前模型上下文中，不能直接回退；历史正文仍可通过 history_recall 检索' : availability.reason)
    const hiddenTurn = rollbackSurface.turn
    const regeneratedVisibleTurn = Number(plainObj(originalChat.regeneratedDshTurns)[String(hiddenTurn)])

    const msgs = chat.messages || []
    const assistantIndex = msgs.findLastIndex(m => isObj(m) && m.role === 'assistant' && m.greeting !== true)
    if (assistantIndex < 1) throw new Error('没有可回退的用户输入与正文组合')
    if (!isObj(msgs[assistantIndex - 1]) || msgs[assistantIndex - 1].role !== 'user') throw new Error('最后一组消息不是用户输入 + 正文')
    const expectedTurn = Number(msgs[assistantIndex].turn)
    if (Number(requestedTurn) > 0 && Number(requestedTurn) !== expectedTurn) throw new Error('回退目标已经变化，请刷新后确认实际轮次')
    const inputIndex = storyRoundInputIndex(msgs, assistantIndex)
    const checkpointTurn = Number(chat.timeline?.checkpoints?.at(-1)?.turn)
    if (checkpointTurn > 0 && checkpointTurn !== expectedTurn
      && msgs.slice(0, inputIndex).some(row => row?.role === 'assistant' && Number(row.turn) === checkpointTurn)) {
      throw new Error('最近的回退快照属于前一楼，无法安全回退当前正文')
    }
    const removedUserText = str(msgs[inputIndex].text).trim(), removedAssistantText = str(msgs[assistantIndex].text).trim()
    const rollbackCommitKey = commitKeyOfRound(chat.nativeCommits, msgs, assistantIndex, inputIndex) || ''
    const rollbackCommit = rollbackCommitKey ? chat.nativeCommits[rollbackCommitKey] : null
    const before = isObj(rollbackCommit?.before) ? rollbackCommit.before : null
    const legacyBefore = {
      messages: msgs.slice(0, inputIndex), posture: typeof before?.posture === 'string' ? before.posture : '',
      ledger: before?.ledger || null, scriptState: chat.scriptState, candidates: null, settleStatus: 'idle', settleError: null, lastSettle: null, participants: {}
    }
    if (mode === 'script' && storyTimeline.inspect({ chat }).checkpointCount === 0) {
      const script = await readScript(chat.cardPath)
      if (!script || !Array.isArray(script.chunks)) throw new Error('剧本文件不存在，无法回退剧本状态')
      const revision = isObj(before?.scriptRevision) ? before.scriptRevision : (isObj(before?.scriptState) ? before.scriptState : null)
      legacyBefore.scriptState = scriptContinuity.transition({ script, state: chat.scriptState, event: { kind: 'restore', revision, reference: isObj(rollbackCommit?.scriptReference) ? rollbackCommit.scriptReference : null } }).state
    }
    let rollbackWarning = '', rollbackIntent
    try { rollbackIntent = await prepareRollbackIntent(chat, { kind: 'turn.rollback', turn: hiddenTurn, legacyBefore }) }
    catch (error) {
      if (rollbackSurface.alreadyShadowed) throw error
      rollbackWarning = '正文已回退，后台历史快照不可用，保留当前状态：' + str(error?.message || error)
      rollbackIntent = { kind: 'turn.rollback', turn: hiddenTurn, legacyBefore: { ...chat, messages: msgs.slice(0, inputIndex), candidates: null, settleStatus: 'idle', settleError: null }, allowMissingHistory: true }
    }
    await stopRollbackGeneration(chat)
    rollbackWarning = await stopRollbackBackground(chat, agent, rollbackWarning)
    const beforeRevision = Number(originalChat._storageRevision || 0)
    const undo = rollbackUndoRecord(chat, session, nodes, expectedTurn || hiddenTurn, beforeRevision)
    if (!beforeRevision) { undo.before = cloneChat(originalChat); delete undo.before.rollbackUndo }
    chat = storyTimeline.apply({ chat, intent: rollbackIntent }).chat
    if (chat.messages.length === inputIndex + 1 && isRollbackInputPlaceholder(chat.messages.at(-1), msgs[inputIndex])) chat.messages.pop()
    if (rollbackSurface.alreadyShadowed && (chat.messages.length !== inputIndex || latestStoryTurn(chat) !== latestStoryTurn({ messages: msgs.slice(0, inputIndex) }))) {
      throw new Error('回退快照与当前剧情不一致，请使用分叉保留原存档')
    }
    applyRollbackHeader(chat, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey })
    chat.regeneratedDshTurns = structuredClone(plainObj(chat.regeneratedDshTurns))
    delete chat.regeneratedDshTurns[String(hiddenTurn)]
    for (const [key, value] of Object.entries(chat.regeneratedDshTurns)) if (Number(value) === Number(hiddenTurn)) delete chat.regeneratedDshTurns[key]
    chat.updatedAt = Date.now()
    chat = await updateChat(chat.id, current => { assertRollbackSnapshot(current, originalChat); return chat }, { source: 'rollback' })
    return await finishRollback({
      chat, card, agent, session, rollbackSurface, undo, rollbackWarning, removedUserText, removedAssistantText,
      messageCount: (chat.messages || []).length, dispatchChat: chat,
      abort: () => updateChat(chat.id, current => {
        assertRollbackSnapshot(current, chat)
        return storyTimeline.apply({ chat: current, intent: { kind: 'replacement.abort', restoreChat: originalChat } }).chat
      }, { source: 'rollback.abort' }),
      saveUndoPoint: () => updateChat(chat.id, current => {
        if (current.timeline?.branchId !== chat.timeline?.branchId || current.timeline?.revision !== chat.timeline?.revision) return current
        current.rollbackUndo = readyRollbackUndo(undo, current, session, Number(current._storageRevision || 0) + 1)
        return current
      }, { source: 'rollback.undo-point' })
    })
  }

  async function rollbackRecent(reference, requestedTurn, restoredAgent) {
    if (![chats.readRecent, chats.patch, chats.changedSince, chats.rowsAt].every(fn => typeof fn === 'function')) return undefined
    const chat = await chats.readRecent(reference.id)
    if (!chat || !isScopedMessages(chat.messages) || !['story', 'script'].includes(chat.mode || 'story') || replayablePersistedTurn(chat)) return undefined
    const agent = resolveSessionAgent(chat, restoredAgent), session = agent?.session || sessions.getSession?.(chat.sessionId)
    if (!session) return undefined
    const events = sessionEvents(session), nodes = sessionNodes(session)
    const availability = rollbackAvailability(chat, { events, nodes })
    if (availability.failedTurns.length || !availability.target || availability.target.alreadyShadowed) return undefined
    const { messages: msgs, ...header } = chat
    const target = storyTimeline.rollbackTarget({ chat: { ...header, messages: [] } })
    if (target === null || !(target.beforeRevision > 0)) return undefined
    const rollbackSurface = availability.target, hiddenTurn = rollbackSurface.turn
    const regeneratedDshTurns = plainObj(header.regeneratedDshTurns), regeneratedVisibleTurn = Number(regeneratedDshTurns[String(hiddenTurn)])
    const assistantIndex = msgs.findLastIndex(m => isObj(m) && m.role === 'assistant' && m.greeting !== true)
    const inputIndex = storyRoundInputIndex(msgs, assistantIndex)
    const user = inputIndex >= 0 ? msgs[inputIndex] : undefined
    if (assistantIndex < 0 || !Object.hasOwn(msgs, String(inputIndex))) return undefined
    if (user?.inputTurn && inputIndex > 0 && !Object.hasOwn(msgs, String(inputIndex - 1))) return undefined
    if (!isObj(user) || user.role !== 'user') throw new Error('最后一组消息不是用户输入 + 正文')
    const expectedTurn = Number(msgs[assistantIndex].turn)
    if (Number(requestedTurn) > 0 && Number(requestedTurn) !== expectedTurn) throw new Error('回退目标已经变化，请刷新后确认实际轮次')
    if (expectedTurn > 0 && hiddenTurn !== expectedTurn && hiddenTurn !== Number(regeneratedDshTurns[String(expectedTurn)]) && !anchoredToSaveRow(rollbackSurface, msgs[assistantIndex])) return undefined
    const removedUserText = str(user.text).trim(), removedAssistantText = str(msgs[assistantIndex].text).trim()
    const revision = chat._storageRevision, count = msgs.length
    const checkpointTurn = Number(chat.timeline?.checkpoints?.at(-1)?.turn)
    if (checkpointTurn > 0 && checkpointTurn !== expectedTurn) return undefined
    let rollbackCommitKey = commitKeyOfRound(header.nativeCommits, msgs, assistantIndex, inputIndex)
    if (rollbackCommitKey === undefined) {
      const summary = await chats.readTurnSummaries?.(chat.id, revision)
      if (!summary || summary.revision !== revision || summary.from !== 0 || summary.messages?.length !== count) return undefined
      rollbackCommitKey = commitKeyOfRound(header.nativeCommits, msgs, assistantIndex, inputIndex, summary.messages)
      if (rollbackCommitKey === undefined) return undefined
    }
    const changed = await chats.changedSince(chat.id, target.beforeRevision)
    if (!changed || changed.revision !== revision) return undefined
    const checkpointHead = await chats.rowsAt(chat.id, target.beforeRevision, [])
    if (!checkpointHead || checkpointHead.chat._storageRevision !== target.beforeRevision || checkpointHead.messageCount > count) return undefined
    const checkpointCount = checkpointHead.messageCount
    const checkInput = checkpointCount === inputIndex + 1 && str(user.source?.rpcId).trim() !== ''
    const restoredIndices = changed.indices.filter(i => i < checkpointCount)
    const readIndices = checkInput && !restoredIndices.includes(inputIndex) ? [...restoredIndices, inputIndex] : restoredIndices
    const restoredRows = readIndices.length ? await chats.rowsAt(chat.id, target.beforeRevision, readIndices) : { chat: checkpointHead.chat, denseMessages: true }
    if (!restoredRows?.denseMessages) return undefined
    const restoredCount = checkInput && isRollbackInputPlaceholder(restoredRows.chat.messages.at(-1), user) ? checkpointCount - 1 : checkpointCount
    const { messages: _checkpointRows, ...checkpointHeader } = checkpointHead.chat
    const card = await readChatCard(chat), rollbackWarning = await stopRollbackBackground(header, agent)
    const undo = rollbackUndoRecord(chat, session, nodes, expectedTurn || hiddenTurn, revision)
    const rolled = storyTimeline.apply({ chat: { ...header, messages: [] }, intent: { kind: 'turn.rollback', turn: hiddenTurn, beforeChat: { ...checkpointHeader, messages: [] } } }).chat
    applyRollbackHeader(rolled, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey })
    rolled.regeneratedDshTurns = structuredClone(regeneratedDshTurns)
    delete rolled.regeneratedDshTurns[String(hiddenTurn)]
    const changes = headerDiff({ ...header, messages: [] }, rolled)
    if (changes.some(c => c.path[0] === 'messages' || c.path[0] === 'id')) return undefined
    if (count > restoredCount) changes.push({ op: 'splice', path: ['messages'], index: restoredCount, deleteCount: count - restoredCount, items: [] })
    restoredIndices.forEach((index, offset) => { if (index < restoredCount) changes.push({ op: 'set', path: ['messages', index], value: restoredRows.chat.messages[offset] }) })
    const saved = await chats.patch(chat.id, revision, changes, { source: 'rollback', returnProjection: ['id', '_storageRevision', 'updatedAt'] })
    if (!saved) return undefined
    const committed = { ...rolled, _storageRevision: saved._storageRevision, updatedAt: saved.updatedAt, messages: createScopedMessages(restoredCount) }
    return await finishRollback({
      chat: committed, card, agent, session, rollbackSurface, undo, rollbackWarning, removedUserText, removedAssistantText, messageCount: restoredCount,
      abort: async () => {
        const original = await readChatRevision(chat.id, revision)
        await updateChat(chat.id, current => {
          if (current.timeline?.branchId !== committed.timeline?.branchId || Number(current.timeline?.revision) !== Number(committed.timeline?.revision)) {
            throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
          }
          return storyTimeline.apply({ chat: current, intent: { kind: 'replacement.abort', restoreChat: original } }).chat
        }, { source: 'rollback.abort' })
      },
      saveUndoPoint: async () => {
        const point = readyRollbackUndo(undo, committed, session, saved._storageRevision + 1)
        const head = await chats.patch(chat.id, saved._storageRevision, [{ op: 'set', path: ['rollbackUndo'], value: point }], { source: 'rollback.undo-point', returnProjection: ['id', '_storageRevision', 'updatedAt', 'rollbackUndo'] })
        if (head) return { ...committed, ...head, messages: committed.messages }
        return updateChat(chat.id, current => {
          if (current.timeline?.branchId !== committed.timeline.branchId || current.timeline?.revision !== committed.timeline.revision) return current
          current.rollbackUndo = { ...point, storageRevision: Number(current._storageRevision || 0) + 1 }
          return current
        }, { source: 'rollback.undo-point' })
      }
    })
  }

  async function undoPoint(chat, saved) {
    const count = chat.messages.length, changed = await chats.changedSince(chat.id, saved.beforeRevision)
    if (!changed || changed.revision !== chat._storageRevision) return undefined
    const head = await chats.rowsAt(chat.id, saved.beforeRevision, [])
    if (!head || head.chat._storageRevision !== saved.beforeRevision || head.messageCount < count) return undefined
    const indices = sortedUnique([...changed.indices.filter(i => i < count), ...Array.from({ length: head.messageCount - count }, (_, offset) => count + offset)])
    const rows = indices.length ? await chats.rowsAt(chat.id, saved.beforeRevision, indices) : { chat: head.chat, denseMessages: true }
    if (!rows?.denseMessages) return undefined
    const changes = [], restoredRows = indices.map((index, offset) => [index, rows.chat.messages[offset]])
    for (const [index, row] of restoredRows) if (index < count) changes.push({ op: 'set', path: ['messages', index], value: row })
    const appended = restoredRows.filter(([index]) => index >= count).map(([, row]) => row)
    if (appended.length) changes.push({ op: 'splice', path: ['messages'], index: count, deleteCount: 0, items: appended })
    const { messages: _rows, ...header } = head.chat
    return { header: { ...header, messages: [] }, changes, count: head.messageCount }
  }

  async function finishRollback({ card, removedUserText, removedAssistantText, ...input }) {
    const projected = await projectRollback(input), result = await view(projected.chat, card)
    if (projected.warning !== '') result.rollbackWarning = projected.warning
    result.rolledBack = { hiddenTurn: input.rollbackSurface.turn, removedUserText, removedAssistantText }
    return result
  }

  async function undoRollback(sessionId, chatId) {
    const id = str(chatId) || (chats.stateForSession ? (await chats.stateForSession(sessionId))?.id : '')
    let chat = id && chats.readRecent ? await chats.readRecent(id) : undefined
    const bounded = chat?.rollbackUndo?.version === 1 && chat.rollbackUndo.before === undefined
      && [chats.patch, chats.changedSince, chats.rowsAt].every(fn => typeof fn === 'function') ? await undoPoint(chat, chat.rollbackUndo) : undefined
    if (!bounded) chat = await loadFullChat(sessionId, chatId)
    if (!chat || pendingRollbacks.has(chat.id)) throw new Error('没有可撤销的回退，或正在处理回退')
    if (pendingRegenerations.has(chat.id)) throw new Error('正文正在重新生成，请先完成恢复或生成')
    pendingRollbacks.add(chat.id)
    const handles = [], changed = []
    let committed = false
    try {
      const chatOnlyUndo = isChatBackedPlay(chat)
      let agent = sessions.get(chat.sessionId), session = agent?.session || sessions.getSession?.(chat.sessionId)
      const fgHandle = await maybeAcquireSession(chat)
      if (fgHandle) { handles.push(fgHandle); agent = fgHandle.agent; session = agent?.session }
      const undoAllowed = chatOnlyUndo ? canUndoRollbackForChat(chat) : canUndoRollback(chat, session)
      if (agent?.phase?.kind === 'running' || !undoAllowed) throw new Error('撤销回退已失效：对话已有新操作，请刷新页面')
      const saved = chat.rollbackUndo
      const before = bounded ? bounded.header : saved.before || await readChatRevision(chat.id, saved.beforeRevision)
      if (!before || before.id !== chat.id) throw new Error('找不到回退前的恢复点')
      const targets = chatOnlyUndo ? [] : [{ session, saved: saved.foreground }]
      for (const checkpoint of saved.background || []) {
        let worker = sessions.get(checkpoint.sessionId), background = worker?.session || sessions.getSession?.(checkpoint.sessionId)
        if (acquireBackgroundSession || (!background && sessions.resume)) {
          const handle = await (acquireBackgroundSession || sessions.resume)(checkpoint.sessionId)
          handles.push(handle); worker = handle.agent; background = worker?.session
        }
        if (!background || worker?.phase?.kind === 'running' || !unchangedSinceRollback(background, checkpoint.afterCount, checkpoint.formatVersion || 3)) throw new Error('后台上下文已有变化，不能撤销回退')
        targets.push({ session: background, saved: checkpoint })
      }
      for (const target of targets) preflightSurfaceRestore(target.session, target.saved.nodes, target.saved.formatVersion || 3)
      for (const target of targets) {
        changed.push({ session: target.session, nodes: [...target.session.surface.nodes] })
        restoreSurface(target.session, target.saved.nodes, target.saved.formatVersion || 3)
        if (sessions.flush) await sessions.flush(target.session)
      }
      const undo = current => {
        const result = storyTimeline.apply({ chat: current, intent: { kind: 'replacement.abort', restoreChat: before } }).chat
        delete result.rollbackUndo
        result.tavernHelperLifecycleRevision = Number(current.tavernHelperLifecycleRevision || 0) + 1
        for (const participant of Object.values(result.timeline.participants)) {
          const target = targets.find(item => item.saved.sessionId === participant.sessionId)
          if (target) Object.assign(participant, { status: 'current', syncedRevision: result.timeline.revision, boundary: target.session.surface.nodes.at(-1) ?? -1, formatVersion: 4, rewindTo: null })
        }
        return result
      }
      let restored
      if (bounded) {
        const { messages: _rows, ...header } = chat
        const result = undo({ ...header, messages: [] }), changes = headerDiff({ ...header, messages: [] }, result)
        if (changes.some(c => c.path[0] === 'messages' || c.path[0] === 'id')) throw new Error('找不到回退前的恢复点')
        changes.push(...bounded.changes)
        let head = await chats.patch(chat.id, chat._storageRevision, changes, { source: 'rollback.undo', returnProjection: ['id', '_storageRevision', 'updatedAt'] })
        if (!head) {
          const latest = await chats.readRecent(chat.id), moved = await chats.changedSince(chat.id, chat._storageRevision)
          if (!latest || !moved || moved.indices.length !== 0 || latest.rollbackUndo?.id !== chat.rollbackUndo?.id
            || latest.timeline?.branchId !== chat.timeline?.branchId || Number(latest.timeline?.revision) !== Number(chat.timeline?.revision)
            || latest.messages.length !== chat.messages.length) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
          head = await chats.patch(chat.id, moved.revision, changes, { source: 'rollback.undo', returnProjection: ['id', '_storageRevision', 'updatedAt'] })
        }
        if (!head) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
        restored = { ...result, ...head, messages: createScopedMessages(bounded.count) }
      } else {
        restored = await updateChat(chat.id, current => { assertRollbackSnapshot(current, chat); return undo(current) }, { source: 'rollback.undo' })
      }
      committed = true
      const result = await view(restored, await readChatCard(restored))
      result.undoneRollback = { turn: saved.turn }
      return result
    } catch (error) {
      if (committed) throw new Error('已撤销回退，但界面刷新失败：' + str(error?.message || error), { cause: error })
      for (const target of changed.reverse()) {
        restoreSurface(target.session, target.nodes)
        if (sessions.flush) await sessions.flush(target.session)
      }
      throw error
    } finally {
      try {
        for (const handle of handles) {
          try { await handle.dispose() }
          catch (error) { console.warn('dsh-tavern: 释放撤销回退会话句柄失败:', handle.agent?.session?.id, str(error?.message || error)) }
        }
      } finally { pendingRollbacks.delete(chat.id) }
    }
  }

  async function switchReplyVersion(sessionId, options = {}) {
    const id = str(sessionId)
    const chat = await loadFullChat(id, options.chatId)
    if (!chat) throw new Error('聊天不存在')
    if (!['story', 'script'].includes(chat.mode || 'story')) throw new Error('当前对话不支持切换正文版本')
    if (pendingRegenerations.has(chat.id) || pendingRollbacks.has(chat.id)) {
      throw new Error('正文正在重新生成或回退，请等待完成后再切换版本')
    }
    const agent = sessions.get(chat.sessionId || id)
    if (agent?.phase?.kind === 'running' || chat.regenInProgress) {
      throw new Error('请等待当前正文生成完成后再切换版本')
    }
    const swipeId = Number(options.swipeId)
    if (!Number.isInteger(swipeId) || swipeId < 0) throw new Error('目标正文版本不合法')
    pendingRegenerations.add(chat.id)
    try {
      if (typeof cancelSettlement === 'function') {
        await cancelSettlement(chat.id, { wait: false }).catch(() => {})
      }
      let switched = null
      let activeTurn = 0
      const saved = await updateChat(chat.id, current => {
        if (sessions.get(current.sessionId || id)?.phase?.kind === 'running' || current.regenInProgress) {
          throw new Error('请等待当前正文生成完成后再切换版本')
        }
        const applied = storyTimeline.apply({
          chat: current,
          detach: false,
          intent: {
            kind: 'body.switch-version',
            swipeId,
            ...(options.turn !== undefined ? { turn: Number(options.turn) } : {}),
            ...(typeof options.messageUid === 'string' && options.messageUid ? { messageUid: options.messageUid } : {})
          }
        })
        switched = applied.value
        const latestRow = applied.chat.messages?.at(-1)
        activeTurn = Number(latestRow?.turn) || 0
        if (switched.status === 'switched') {
          applied.chat.tavernHelperLifecycleRevision = Math.max(0, Number(applied.chat.tavernHelperLifecycleRevision) || 0) + 1
          return applied.chat
        }
        return undefined
      }, { source: 'foreground.switch-reply-version' })
      const effectiveChat = saved || chat
      if (switched?.status === 'switched') {
        try { await notifyRegeneration?.(effectiveChat.sessionId || id, { turn: activeTurn }) } catch {}
        try { await replyCommitted?.(effectiveChat.sessionId || id, effectiveChat._storageRevision) } catch {}
        if (switched.needsSettlement && typeof queueSettlement === 'function') {
          void Promise.resolve().then(() => queueSettlement(effectiveChat.id)).catch(error => {
            console.warn('dsh-tavern: 切换正文版本后补结失败', String(error?.message || error))
          })
        }
      }
      const result = await view(effectiveChat, await readChatCard(effectiveChat))
      result.switchedVersion = {
        changed: switched?.status === 'switched',
        swipeId: switched?.swipeId ?? swipeId,
        count: switched?.count ?? 1,
        turn: activeTurn
      }
      return result
    } finally {
      pendingRegenerations.delete(chat.id)
    }
  }

  return Object.freeze({ regenerate, regenerateWithProvider, switchReplyVersion, recover: regenerationRecovery.recover, rollback: rollbackTurn, rollbackTo: rollbackToTurn, interrupt: interruptTurn, undoRollback })
}
