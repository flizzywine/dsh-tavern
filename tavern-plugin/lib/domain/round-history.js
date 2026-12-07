import { projectPlayerContent } from './player-input-content.js'
import { replaceSessionSurface } from './session-surface-mutations.js'
import { canUndoRollback, canUndoRollbackForChat, restoreSurface, preflightSurfaceRestore, unchangedSinceRollback } from './surface-restoration.js'
import { createRollbackProjection } from './rollback-projection.js'
import { closeBodyOperationAsTerminal, isUncommittedBodyPlaceholder, retireUncommittedBodyPlaceholders } from './story-timeline.js'
import { createDetachedSessionPreview, releaseOpeningTurn, sessionEvents } from './session-events.js'
import { randomUUID } from 'node:crypto'
import { createRegenerationRecovery } from './regeneration-recovery.js'
import { isDeepStrictEqual } from 'node:util'
import { createScopedMessages, isScopedMessages } from './scoped-messages.js'
import { diffJson } from './json-mutation.js'
import { cloneJsonLike } from './copy-json-tree.js'
import { promptSection } from './prompt-section.js'
import { rollbackAvailability, clearFailedTurnSurface, locateRegenerationSurface, unclaimedRegenerationSurfaces, planRegenerationSurface, regenerationProjection, replayableFailedTurn, replayablePersistedTurn, anchoredToSaveRow, unansweredTailIndex, surfaceTurnOfSeq, lastFailedTurnBefore } from './rollback-surface.js'

// Both regeneration paths (native and plugin) read the same tail rule.
export { unansweredTailIndex }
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
import { lastTavernHelperVariables } from './tavern-helper-context.js'
import { consumeScriptPrompts } from './tavern-script-prompts.js'
import { restoreDiscardedRegeneration } from './regeneration-discard.js'
import { commitRegeneratedRound, createRegeneratedRoundHandoff } from './regenerated-round.js'
import { compactUserInput, frameUserInput } from './agent-input-frame.js'
import { legacyMessageUid } from './message-uid.js'
import { nextPlainDamperState, readDamperStateSnapshot, summarizeDamperRulingOutcome } from './narrative-damper.js'
import { trimChatCompactionForTurn } from './chat-compaction.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isRollbackInputPlaceholder(row, committedInput) {
  const requestId = str(committedInput?.source?.rpcId).trim()
  return requestId !== '' && row?.role === 'user' && row.placeholder === true && str(row.source?.rpcId).trim() === requestId
}

// 重新生成等结算的时长上限：超过就先交回已提交的正文。等待结算不该决定这轮
// 正文什么时候出现在页面上；结算完成/失败仍经存档与活动视图回来。
const REGEN_SETTLEMENT_WAIT_MS = 8000

const INPUT_STATE_FIELDS = ['macroState', 'variables', 'tavernHelperScriptVariables', 'tavernScriptPrompts',
  'promptTemplateInput', 'runtimeInputs', 'scriptState', 'preparedWorldBookContext', 'preparedWorldBook',
  'worldBookReads', 'worldBookVirtualState', 'worldBookRandomState', 'promptTemplateInitialVariables']

// Whether a host accepts replacing an existing assistant message is a property of
// the session, not of the round being regenerated: a host that refuses refuses
// every turn of it, and one that accepts accepts the next. Probe once per session.
// The probe clones the whole event log and folds its surface again, which on a
// long session costs more than the replacement it is checking for.
const replacementVerified = new WeakSet()

/**
 * The input of a regeneration attempt. The provider never sees the replaced body
 * (the request projection drops it), so without guidance this is a fresh sample
 * of the round. Guidance ("写得更长", "加快节奏") is relative to the current body,
 * so it comes with that body as the draft to revise.
 */
/**
 * A bounded window's `messages` is a Proxy facade (scoped-messages.js) and
 * structuredClone refuses any Proxy: materialize the visible rows first, then
 * clone the Chat like any other save.
 */
function cloneChat(value) {
  if (value === null || typeof value !== 'object') return value
  return cloneJsonLike(isScopedMessages(value.messages) ? { ...value, messages: Array.from(value.messages) } : value)
}

// Regeneration takes the round's old body off the native surface before the model
// runs, so a rewrite can only happen when the request itself carries the body. That
// body goes in exactly one case: the player wrote guidance and asked for a revision
// of what they are reading. Without guidance the request is a plain resample of the
// round — the old prose, an edited body included, is not sent back as a draft.
// (A round's projectionText differs from its sourceText whenever it carried macros,
// which made an earlier "was this edited?" check fire on every reroll; the player
// then got their discarded version rewritten instead of a fresh sample.)
export function regenerationInputText(userText, guidance, rewriteBody) {
  const input = str(userText).trim(), guide = str(guidance).trim(), draft = stripStyleReferenceMarkup(str(rewriteBody)).trim()
  if (draft !== '' && guide !== '') return input + '\n\n' + promptSection('current_body', draft) + '\n\n' + promptSection('rewrite_request', '在当前正文基础上改写本轮正文：' + guide)
  return input + (guide !== '' ? '\n\n' + promptSection('turn_extra_request', guide) : '')
}

/**
 * A regeneration frame is persisted as JSON, so a value `structuredClone` refuses
 * (a function a provider or plugin left in the request plan) must not abort the
 * regeneration: fall back to the JSON view the save keeps anyway.
 */
function cloneFrame(value) {
  try { return structuredClone(value) }
  catch { return JSON.parse(JSON.stringify(value === undefined ? null : value)) }
}

/**
 * Build the regeneration request from the live save at send time. The previous
 * body's frozen frame is not a request recipe: preset, worldbook, card and state
 * may all have changed since it was written.
 */
async function candidateRegenerationFrame(chat, operationId, nativeTurn, storyTurn, inputText, prepareFrame, reuse = null, priorScriptReference = null, scriptUserText = '') {
  if (typeof prepareFrame !== 'function') throw new Error('当前宿主未提供正文重新生成准备接口')
  let prepared
  if (reuse?.frame) {
    prepared = { frame: reuse.frame, userText: str(frameUserInput(reuse.frame).projectedText) }
  } else {
    prepared = await prepareFrame({
      ...(reuse?.arguments && typeof reuse.arguments === 'object' ? reuse.arguments : {}),
      sessionId: chat.sessionId,
      turn: nativeTurn,
      storyTurn,
      requestId: 'regeneration:' + operationId,
      userText: inputText,
      userContent: { role: 'user', content: [{ type: 'text', text: inputText }] },
      ...(priorScriptReference ? { priorScriptReference } : {}),
      ...(scriptUserText ? { scriptUserText } : {})
    })
  }
  const built = prepared?.frame
  if (!built || built.kind !== 'foreground' || !Array.isArray(built.contributions)) {
    throw new Error('重新生成没有取得当前请求材料')
  }
  const frame = cloneFrame(built)
  const branchId = str(chat.timeline?.branchId || frame.branchId) || 'main'
  const basedOnRevision = Math.max(0, Number(chat.timeline?.revision) || 0)
  frame.frameId = 'foreground:' + chat.id + ':' + branchId + ':' + operationId
  frame.chatId = chat.id
  frame.branchId = branchId
  frame.basedOnRevision = basedOnRevision
  frame.operationId = operationId
  frame.turn = nativeTurn
  // A reused frame still describes the same request; only this operation's
  // identity and base revision move with the save.
  if (frame.source && typeof frame.source === 'object') {
    frame.source = { ...frame.source,
      state: { ...(frame.source.state && typeof frame.source.state === 'object' ? frame.source.state : {}), branchId, revision: basedOnRevision },
      ...(frame.source.worldBook && typeof frame.source.worldBook === 'object'
        ? { worldBook: { ...frame.source.worldBook, branchId, revision: basedOnRevision } }
        : {}) }
  }
  frame.userInput = compactUserInput({ sourceText: inputText, projectedText: str(prepared.userText) || inputText, source: { stage: 'player-input' } })
  return frame
}

// What the model saw of a stored reply (same precedence as the body editor).
function replyTextOf(message) { return str(message && (message.projectionText ?? message.sourceText ?? message.text)) }

/**
 * Text a streamed attempt had written when its turn ended badly. A turn the
 * provider failed, the player stopped or content moderation cut short often
 * never writes an `assistant/message` at all — but the durable
 * `assistant/attempt` record keeps its chunks, which is exactly what the player
 * watched arrive. Rebuild the text blocks from those chunks.
 */
function plainStreamText(stream) {
  if (!Array.isArray(stream) || stream.length === 0) return ''
  const blocks = new Map(), order = []
  function bucket(index) {
    const key = String(index ?? 0)
    if (!blocks.has(key)) { blocks.set(key, { kind: 'text', text: '', closed: '' }); order.push(key) }
    return blocks.get(key)
  }
  for (const entry of stream) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.type === 'chunk') {
      const chunk = entry.chunk
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'block-start') { const item = bucket(chunk.index); if (typeof chunk.blockType === 'string') item.kind = chunk.blockType }
      else if (chunk.type === 'text-delta') { const item = bucket(chunk.index); if (item.closed === '') item.text += str(chunk.text) }
      else if (chunk.type === 'reasoning-delta') bucket(chunk.index).kind = 'reasoning'
      else if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'text') { const item = bucket(chunk.index); item.closed = str(chunk.block.text) }
    } else if (entry.type === 'text-chunks') {
      const item = bucket(entry.index)
      if (item.closed === '' && Array.isArray(entry.texts)) item.text += entry.texts.map(str).join('')
    } else if (entry.type === 'text-delta') {
      const item = bucket(entry.index)
      if (item.closed === '') item.text += str(entry.text)
    }
  }
  return order.map(key => blocks.get(key)).filter(item => item.kind !== 'reasoning').map(item => item.closed !== '' ? item.closed : item.text).join('').trim()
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
  const streamedPlain = plainStreamText(event?.data?.stream)
  if (streamedPlain !== '') return streamedPlain
  return content.filter(block => block?.type === 'text').map(block => str(block.text)).filter(Boolean).join('\n').trim()
}

/**
 * Text a streamed attempt had written when its turn ended badly. A turn the
 * provider failed, the player stopped or content moderation cut short may settle
 * as `assistant/attempt` or as an `interrupted` `assistant/message` (e.g. when
 * reasoning blocks arrived before `submit_story`). Rebuild the visible prose
 * from either durable record, including partial `submit_story` JSON arguments.
 */
export function attemptStreamText(events, eventStart, turn) {
  let latest = ''
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || Number(event.seq) < Number(eventStart)) continue
    if (event.type !== 'assistant/attempt' && event.type !== 'assistant/message') continue
    if (event.type === 'assistant/message' && event.data?.message?.source && event.data.message.source.kind !== 'model') continue
    if (Number.isSafeInteger(turn) && turn > 0 && Number(event.data?.turn) !== turn) continue
    const candidate = eventStreamedBody(event)
    if (candidate !== '') latest = candidate
  }
  return latest
}

/**
 * A regeneration the host never finished still streams its reply into the log
 * before the turn ends (stop, provider error, safety block, truncation). The
 * save only receives a round once the host commits it, so read the streamed text
 * back here and keep it instead of dropping a body the player already saw.
 */
function streamedAttemptText(session, turn, eventStart) {
  if (!Number.isSafeInteger(turn) || turn <= 0) return ''
  try {
    const events = sessionEvents(session)
    const result = assistantResultForTurn(session, turn)
    // The attempt owns its own events: a reply already in the log belongs to the
    // round being replaced, never to this try.
    if (result !== null && str(result.text).trim() !== '' && Number(result.event?.seq) >= Number(eventStart)) return result.text.trim()
    // A failed turn may have numbered its own turn (or not advanced the phase):
    // the stream that started with this attempt is still the one to keep.
    return attemptStreamText(events, eventStart, turn) || attemptStreamText(events, eventStart, 0)
  } catch { return '' }
}

function attemptHasReasoning(events, eventStart, turn) {
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || Number(event.seq) < Number(eventStart)) continue
    if (Number.isSafeInteger(turn) && turn > 0 && Number(event.data?.turn) !== turn) continue
    if (event.type === 'assistant/message') {
      if ((event.data?.message?.content || []).some(block => block?.type === 'reasoning' && str(block.text).trim() !== '')) return true
    }
    if (Array.isArray(event.data?.stream)) {
      for (const entry of event.data.stream) {
        if (entry?.type === 'reasoning-chunks' && Array.isArray(entry.texts) && entry.texts.some(item => str(item).trim() !== '')) return true
        if (entry?.type === 'chunk' && entry.chunk?.type === 'reasoning-delta' && str(entry.chunk.text).trim() !== '') return true
      }
    }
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
    if (Number.isSafeInteger(turn) && turn > 0 && Number(event.data?.turn) !== turn) continue
    if (!Array.isArray(event.data?.stream)) continue
    for (let j = event.data.stream.length - 1; j >= 0; j--) {
      const entry = event.data.stream[j]
      const chunk = entry?.type === 'chunk' ? entry.chunk : entry
      if (chunk?.type !== 'finish') continue
      const reason = chunk.reason === undefined ? chunk : chunk.reason
      const message = str(reason?.failure?.message ?? reason?.error?.message).trim()
      if (message !== '') return new Error(message)
    }
  }
  if (endReason?.kind === 'max-tokens') {
    return new Error('本轮输出达到上限被截断，正文没有完整提交；请重新生成本轮正文。')
  }
  if (directResult?.reasoningOnly || attemptHasReasoning(events, eventStart, turn)) {
    return new Error('模型本轮只返回了思考过程，没有返回正文；请重新生成本轮正文。')
  }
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

function failedTailSelection(chat, session, inputIndex) {
  return { failedTail: true, eventStart: sessionEvents(session).length, msgs0: Array.isArray(chat.messages) ? chat.messages : [],
    oldAssistantIndex: -1, inputIndex, oldSeq: null, oldTurn: 0, oldSource: null }
}


/**
 * Where an answered tail's reply already sits in the native log. Nothing is
 * replaced there, so the round only needs its anchors: the input the attempt was
 * sent as and the reply the model produced for it.
 */
export function attemptNativeAnchor(session, eventStart, turn) {
  const events = sessionEvents(session)
  let input = null, reply = null
  for (const event of events) {
    if (!event || Number(event.seq) < Number(eventStart)) continue
    if (event.type === 'user/message' && input === null) input = event
    else if (event.type === 'assistant/message' && event.data?.message?.source?.kind === 'model') reply = event
  }
  if (reply === null) return null
  const anchor = { formatVersion: 4, turn: Number(turn) || Number(reply.data?.turn) || 0, reply: Number(reply.seq) }
  if (input !== null) anchor.input = Number(input.seq)
  return anchor
}

export function selectRegenerationTarget(chat, session, observe) {
  const nodes = (session.surface !== undefined && Array.isArray(session.surface.nodes)) ? session.surface.nodes : []
  const events = sessionEvents(session)
  const eventStart = events.length
  const msgs0 = chat.messages || []
  let oldAssistantIndex = -1
  function report(reason, selected, resolvedInputIndex) {
    if (typeof observe !== 'function') return
    try { observe(regenerationTargetDiagnostic(chat, session, { reason, assistantIndex: oldAssistantIndex, inputIndex: resolvedInputIndex, target: selected })) } catch { /* Diagnostics never change selection. */ }
  }
  // The save owns the target: regeneration always means its latest committed
  // assistant body. A page id cannot name another row, and native turns cannot
  // move the target when the two numberings differ.
  for (let i = msgs0.length - 1; i >= 0; i--) {
    const message = msgs0[i]
    if (message === null || typeof message !== 'object' || message.role !== 'assistant' || message.greeting === true) continue
    // A placeholder row is a round that never committed a body (a failed turn):
    // there is nothing to replace, so regeneration falls through to the last real reply.
    if (message.placeholder === true) continue
    oldAssistantIndex = i
    break
  }
  if (oldAssistantIndex < 0) {
    report('no-non-greeting-assistant')
    throw new Error('没有可重新生成的正文')
  }
  // The round's input is the nearest earlier player row. A save may end with two
  // assistant rows (a repair, or an input the player cleared): that shape must not
  // hide or refuse regeneration — the body is still the thing being replaced.
  let inputIndex = oldAssistantIndex - 1
  while (inputIndex >= 0 && !(msgs0[inputIndex] !== null && typeof msgs0[inputIndex] === 'object' && msgs0[inputIndex].role === 'user')) inputIndex -= 1
  if (inputIndex < 0) report('input-missing')
  else if (inputIndex !== oldAssistantIndex - 1) report('input-recovered')
  // 存档行自己记着这一轮正文在消息面上的事件号；只有它过期了才退回去扫。
  // 轮号只是保存下来的编号，命中与否都不该决定能不能重新生成。
  const row = msgs0[oldAssistantIndex]
  const storedSeq = Number(row?.nativeAnchor?.reply)
  const target = locateRegenerationSurface({ events, nodes,
    seq: Number.isSafeInteger(storedSeq) && storedSeq >= 0 ? storedSeq : undefined, turn: row.turn,
    // A projected reply may store the edit turn; its body still identifies it.
    texts: [row.text, row.sourceText, row.projectionText] })
  // 这一轮的正文在消息面上找不到了。面上还留着、又没有别的存档行认领的正文，就是
  // 这一轮（或它上一次没落盘就被摘掉的尝试）留下的旧输出——重新生成要删掉的正是它。
  // 所以最后一条未被认领的正文直接当替换目标：原地换掉，既不拒绝，也不会在旁边
  // 再挂一份新正文。真正一条都不剩时才退回补写。
  const adopted = target !== null ? target
    : (unclaimedRegenerationSurfaces({ events, nodes, messages: msgs0, assistantIndex: oldAssistantIndex }).at(-1) ?? null)
  const oldTurn = target !== null && Number.isSafeInteger(Number(target.turn)) && Number(target.turn) > 0
    ? Number(target.turn) : Number(row.turn) || 0
  const oldSource = adopted !== null ? adopted.source
    : { kind: 'model', provider: 'dsh-tavern', model: 'plugin-regeneration' }
  // A genuinely missing body may be appended; a body still on the surface is
  // replaced in place, whoever wrote it and whether or not the save names it.
  const saveOnly = adopted === null
  report(target !== null ? 'selected' : saveOnly ? 'save-only' : 'native-orphan-replaced', saveOnly ? null : adopted, inputIndex)
  return { nodes, eventStart, msgs0, oldAssistantIndex, inputIndex, oldSeq: saveOnly ? null : adopted.assistantSeq,
    oldTurn, oldSource, saveOnly }
}

/**
 * Own replacement/rollback ordering across stored story, DSH surface and scripts.
 * Timeline owns revisions; this module owns the workflow, including aborts.
 * Callers supply host adapters, never intermediate rollback or swipe state.
 */
/** Key of a round's commit record: its turn, else (rows saved before turns were recorded) the newest commit with the same input text. */
function commitKeyOfRound(commits, assistant, userText) {
  if (!commits || typeof commits !== 'object') return ''
  const turn = Number(assistant?.turn)
  if (turn > 0 && commits[String(turn)] && typeof commits[String(turn)] === 'object') return String(turn)
  const keys = Object.keys(commits).map(Number).filter(Number.isFinite).sort((a, b) => b - a)
  const key = keys.find(key => str(commits[String(key)]?.userText).trim() === userText)
  return key === undefined ? '' : String(key)
}

function commitOfRound(commits, assistant, userText) {
  const key = commitKeyOfRound(commits, assistant, userText)
  return key ? commits[key] : null
}

export function createRoundHistory({ chats, sessions, scripts, timeline, queueSettlement, replyCommitted, cancelSettlement, present, diagnostics, sessionPatch,
  readRegenerationMaterials, prepareRegenerationFrame, prepareRegenerationFrameCache, prepareRegenerationReply, extractForegroundChoices = extractForegroundStoryChoices, notifyRegeneration, trace, chatBackedPlay = false }) {
  const isChatBackedPlay = chat => Boolean(chatBackedPlay && ['story', 'script'].includes(chat?.mode || 'story'))
  const { read: readChat, forSession: chatForSession, readCard: readChatCard, readState: readChatState,
    readRevision: readChatRevision, update: updateChat } = chats
  const stage = (name, task) => trace?.stage ? trace.stage(name, task) : task()
  const { read: readScript, continuity: scriptContinuity } = scripts
  const tavernScriptHostAdapter = scripts
  const storyTimeline = timeline
  const view = present
  const pendingRollbacks = new Set()
  const pendingRegenerations = new Set()
  // One prepared frame per save. It is only a request recipe: every hit is
  // keyed by the current materials and still goes through the model request.
  const regenerationFrames = new Map()
  const REGENERATION_FRAME_CACHE_LIMIT = 8
  const regenerationRecovery = createRegenerationRecovery({ chats, sessions, timeline, isActive: id => pendingRegenerations.has(id), chatBackedPlay })
  const acquireBackgroundSession = sessions.acquireBackground || sessions.acquire
  const projectRollback = createRollbackProjection({ sessions, timeline, dispatchEvent: event => scripts.dispatchEvent(event), chatBackedPlay })
  const finishRegeneratedRound = createRegeneratedRoundHandoff({ queueSettlement, readChat, updateChat, replyCommitted })
  const regenerateWithProvider = createPluginBodyRegeneration({ chats, sessions, scripts, timeline, queueSettlement, finishRegeneratedRound, cancelSettlement,
    sessionPatch, readRegenerationMaterials, prepareRegenerationReply, notifyRegeneration,
    recovery: regenerationRecovery, acquireAgent: acquireRegenerationAgent, pendingRegenerations, pendingRollbacks, selectTarget: selectRegenerationTarget })

  async function acquireRegenerationAgent(sessionId) {
    if (sessions.acquire) return sessions.acquire(sessionId, { requireAgent: true })
    const agent = sessions.get(sessionId)
    if (!agent?.session && typeof sessions.resume === 'function') return sessions.resume(sessionId)
    return { agent, async dispose() {} }
  }

  // The save adopts the new body even when the native surface cannot place it
  // (ownership mismatch, old body gone): completion then repairs the native tail
  // from the save instead of refusing the regeneration.
  function placeRegeneration(session, oldAssistantSeq, eventStart, data, operationId, { allowStreamedAttempt = false } = {}) {
    try {
      const replacement = planRegenerationSurface({ events: sessionEvents(session), nodes: session.surface.nodes, oldAssistantSeq, eventStart, allowStreamedAttempt })
      return regenerationProjection(replacement, data, operationId)
    } catch (error) { return { unplaced: str(error?.message || error) || '原生位置对不上' } }
  }

  async function regenerate(chatId, guidance, sessionId, options = {}) {
    if (sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    // Regeneration replaces one stored body: it needs the story rows, including the
    // turn the caller picked, not the header-only activity view. Reuse this complete
    // snapshot for recovery and the pre-generation plan when recovery has no marker.
    const chat = await stage('regen.load', () => str(chatId) === '' ? chatForSession(sessionId) : readChat(chatId))
    if (!chat) throw new Error('聊天不存在: ' + chatId)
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
        try { worker.cancel({ kind: 'parent' }) } catch { /* Old results are rejected by the new branch. */ }
      }
    }
    return warning
  }

  function rollbackUndoRecord(chat, session, nodes, turn, beforeRevision) {
    return { version: 1, id: randomUUID(), ready: false, turn, beforeRevision,
      foreground: { formatVersion: 4, sessionId: session?.id || chat.sessionId, nodes: [...(nodes || [])] }, background: [] }
  }

  function applyRollbackHeader(chat, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey }) {
    chat.rollbackUndo = undo
    chat.regenInProgress = false
    delete chat.regenRecovery
    if (rollbackCommitKey !== '') delete chat.nativeCommits[rollbackCommitKey]
    chat.tavernHelperLifecycleRevision = Math.max(0, Number(chat.tavernHelperLifecycleRevision) || 0) + 1
    const suppressed = Array.isArray(chat.suppressedDshTurns) ? [...chat.suppressedDshTurns, hiddenTurn] : [hiddenTurn]
    if (Number.isSafeInteger(regeneratedVisibleTurn) && regeneratedVisibleTurn > 0) suppressed.push(regeneratedVisibleTurn)
    chat.suppressedDshTurns = [...new Set(suppressed)].sort((left, right) => left - right)
    if (chat.compaction) {
      const remaining = Array.isArray(chat.messages) && chat.messages.length > 0 ? chat.messages : null
      const maxTurn = Number.isSafeInteger(Number(undo?.turn)) && Number(undo.turn) > 0 ? Number(undo.turn) - 1 : null
      const trimmed = trimChatCompactionForTurn(chat.compaction, maxTurn, remaining)
      if (trimmed) chat.compaction = trimmed
      else delete chat.compaction
    }
  }

  function readyRollbackUndo(undo, chat, session, storageRevision) {
    return { ...undo, ready: true, branchId: chat.timeline.branchId, revision: chat.timeline.revision,
      lifecycleRevision: Number(chat.tavernHelperLifecycleRevision || 0), storageRevision,
      foreground: { ...undo.foreground, afterCount: sessionEvents(session).length } }
  }

  // 回退守卫只认「正文身份 + 分支 + 剧情版本」。正文身份是行位置与文本：content/
  // inputAttachments/swipes/swipeId 是同一行的展示投影与备选稿，投影写回、换剑、
  // 重新生成追加 swipe 都会动它们却没换这一轮正文，算进来只会误判并发。
  function rollbackBodyMessages(chat) {
    return (chat.messages || []).map(({ role, turn, text, sourceText }) => ({ role, turn, text, sourceText }))
  }

  // 三个调用点都会把读到的整份快照写回（正文 / 整个头 / 历史 Chat），剧情版本只能
  // 严格相等：向前推进意味着别人刚提交了新剧情，写回就会把它吞掉。存储计数
  // （storageRevision/updatedAt）与后台自有字段不在比较范围内。
  // revision:false 给失败轮清理用：那一轮自己的延迟记账仍会推进剧情版本。
  function assertRollbackSnapshot(current, expected, { revision = true } = {}) {
    const state = chat => ({ branch: chat?.timeline?.branchId, body: rollbackBodyMessages(chat),
      ...(revision ? { revision: Math.max(0, Number(chat?.timeline?.revision) || 0) } : {}) })
    if (!isDeepStrictEqual(state(current), state(expected))) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
  }

  async function prepareRollbackIntent(chat, intent) {
    const target = storyTimeline.rollbackTarget({ chat })
    if (target === null) return intent
    const beforeChat = target.beforeRevision > 0 ? await readChatRevision(chat.id, target.beforeRevision) : undefined
    if (beforeChat === undefined) {
      throw Object.assign(new Error('找不到剧情 checkpoint 对应的历史 Chat revision: ' + target.beforeRevision), {
        code: 'DSH_TAVERN_REVISION_NOT_FOUND',
        beforeRevision: target.beforeRevision
      })
    }
    return Object.assign({}, intent, { beforeChat })
  }

  async function buildRegenerationLegacyBefore(chat, msgs, oldAssistantIndex, inputIndex, originalUserText, { preserveCurrentState = false } = {}) {
    let rollbackCommit = null
    if (chat.nativeCommits !== null && typeof chat.nativeCommits === 'object') {
      rollbackCommit = commitOfRound(chat.nativeCommits, msgs[oldAssistantIndex], originalUserText)
    }
    const before = rollbackCommit && rollbackCommit.before && typeof rollbackCommit.before === 'object' ? rollbackCommit.before : {}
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
      scriptState: chat.scriptState,
      candidates: null, settleStatus: 'idle', settleError: null, lastSettle: null,
      preparedWorldBookContext: str(before.preparedWorldBookContext) || (preserveCurrentState ? str(chat.preparedWorldBookContext) : ''),
      preparedWorldBook: before.preparedWorldBook || (preserveCurrentState ? (chat.preparedWorldBook || null) : null),
      participants: {}
    }
    if ((chat.mode || 'story') === 'script') {
      const script = await readScript(chat.cardPath)
      if (script === undefined || !Array.isArray(script.chunks)) throw new Error('剧本文件不存在，无法重新生成正文')
      const revision = before.scriptRevision && typeof before.scriptRevision === 'object' ? before.scriptRevision : null
      const reference = rollbackCommit && rollbackCommit.scriptReference && typeof rollbackCommit.scriptReference === 'object' ? rollbackCommit.scriptReference : null
      legacyBefore.scriptState = scriptContinuity.transition({ script, state: chat.scriptState, event: { kind: 'restore', revision, reference } }).state
    }
    return legacyBefore
  }
  // The two reads between the begin marker and the commit only ask the save two
  // questions: which regeneration marker it holds, and what its last floor is.
  // Native saves answer both from their bounded tail window; a legacy save, a
  // non-native store, a host without that reader or a failed window read keeps
  // the complete read, which is what every host had before.
  async function readRegenerationTail(chatId) {
    if (typeof chats.readRecent === 'function') {
      try {
        const recent = await chats.readRecent(chatId)
        if (recent && recent.id === chatId) return recent
      } catch { /* The complete read below reports the same storage failure. */ }
    }
    return await readChat(chatId)
  }
  async function regenBody(chatId, guidance, sessionId, initialChat, options = {}) {
    if (sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    let chat = initialChat || await stage('regen.load-body', () => str(chatId) === '' ? chatForSession(sessionId) : readChat(chatId))
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    chat = restoreDiscardedRegeneration(chat)
    // Regeneration replaces the last reply, so a rescued save may redo the newest
    // imported row: the new body is written here and the row stops being import-only.
    // Rollback still refuses imported rows (see rollbackAvailability).
    const activeRound = Object.values(storyTimeline.inspect({ chat }).operations || {}).find(function (operation) {
      return operation && operation.kind === 'body' && operation.status === 'completed' &&
        operation.background && ['pending', 'running'].includes(str(operation.background.phase))
    })
    if (chat.regenInProgress === true) throw new Error('正文正在重新生成，请等待完成')
    const card = await readChatCard(chat)
    const storedSessionId = chat.sessionId
    if (typeof sessionId === 'string' && sessionId !== '') chat.sessionId = sessionId
    if (typeof chat.sessionId !== 'string' || chat.sessionId === '') throw new Error('会话未绑定 DSH 会话')
    const handle = await acquireRegenerationAgent(chat.sessionId)
    try {
      return await regenerateInSession(chat, card, storedSessionId, sessionId, activeRound, guidance, options, handle.agent)
    } finally {
      await handle.dispose()
    }
  }

  async function regenerateInSession(chat, card, storedSessionId, sessionId, activeRound, guidance, options, agent) {
    const effectiveSessionId = chat.sessionId
    if (!agent?.session) throw new Error('无法访问 DSH 会话: ' + effectiveSessionId)
    if (agent.phase?.kind === 'running') throw new Error('前台正在生成，请完成或停止后再重新生成')
    const session = agent.session
    // A tail the round never answered is a failed turn, not a round: there is no
    // body to replace there, so regenerating it must produce the missing body.
    // Selecting the previous reply instead replays an older input and leaves the
    // newest one unanswered — the reply the player asked to redo never happens.
    const expectedReply = options.expectedReply
    assertPluginRegenerationTarget(chat, expectedReply)
    const unansweredIndex = unansweredTailIndex(chat)
    let selection, evidence
    try {
      if (unansweredIndex >= 0) {
        selection = failedTailSelection(chat, session, unansweredIndex)
        if (diagnostics) evidence = regenerationTargetDiagnostic(chat, session, { reason: 'unanswered-tail', assistantIndex: -1, inputIndex: unansweredIndex, target: null })
      } else selection = await selectRegenerationTarget(chat, session, diagnostics ? value => { evidence = value } : undefined)
    }
    finally {
      if (evidence) {
        try { await diagnostics.record(effectiveSessionId, { stage: 'regeneration-target', diagnosticId: randomUUID(),
          outcome: ['selected', 'native-orphan-replaced', 'unanswered-tail'].includes(evidence.reason) ? 'selected' : 'rejected', ...evidence,
          guidanceProvided: typeof guidance === 'string' && guidance.trim().length > 0,
          binding: { requested: diagnosticIdentity(sessionId), stored: diagnosticIdentity(storedSessionId), effective: diagnosticIdentity(effectiveSessionId),
            overridden: Boolean(sessionId && sessionId !== storedSessionId) },
          agent: { phase: ['running', 'idle'].includes(agent.phase?.kind) ? agent.phase.kind : 'other', lastTurn: Number.isFinite(agent.phase?.lastTurn) ? agent.phase.lastTurn : null } }) }
        catch { /* Recording failure must not affect regeneration or replace its error. */ }
      }
    }
    const { eventStart, msgs0, oldAssistantIndex, inputIndex, oldSeq, oldTurn, oldSource, failedTail = false, saveOnly = false } = selection
    if (expectedReply && (failedTail || Number(oldTurn) !== expectedReply.turn)) {
      throw Object.assign(new Error('当前没有可重新生成的最新正文'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
    }
    // 面上没有这一轮的正文：没有可替换的位置，这一轮按「补写」处理，和失败尾一样是普通 append。
    const appending = failedTail || saveOnly
    // 游玩模式走权威 Chat 投影，不再对原生 session.surface 做 replace 预演。
    const chatOnlyPlay = isChatBackedPlay(chat)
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

    // Stop settlement before the immutable source snapshot. The begin update
    // replaces the old prose with an empty placeholder; failure never restores it.
    // With no settlement to cancel, reuse the complete snapshot only when the
    // cheap persisted revision proves that a concurrent story edit did not land.
    if (activeRound !== undefined && typeof cancelSettlement === 'function') await cancelSettlement(chat.id)
    let sourceState = null
    if (activeRound === undefined && typeof readChatState === 'function') {
      sourceState = await stage('regen.source-state', () => readChatState(chat.id))
    }
    const sourceUnchanged = activeRound === undefined && sourceState &&
      Number.isSafeInteger(sourceState._storageRevision) && Number.isSafeInteger(chat._storageRevision) &&
      sourceState._storageRevision === chat._storageRevision
    if (!sourceUnchanged) chat = await stage('regen.source', () => readChat(chat.id))
    chat = restoreDiscardedRegeneration(chat)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    chat.sessionId = effectiveSessionId
    assertPluginRegenerationTarget(chat, expectedReply)
    if (agent.phase?.kind === 'running' || chat.regenInProgress) throw new Error('前台正在生成，请完成或停止后再重新生成')
    // An unanswered tail is a round whose reply is missing, not a save that must
    // be frozen: background settlement, candidates and world bookkeeping keep
    // writing while the panel opens, and none of it moves this round. Compare
    // nothing and use the row the save shows now.
    if (!failedTail) assertRegenerationSourceCurrent({ originalChat: { ...chat, messages: msgs0 }, currentChat: chat, assistantIndex: oldAssistantIndex, inputIndex })

    const inputRow = inputIndex >= 0 ? (chat.messages[inputIndex] ?? msgs0[inputIndex]) : null
    const originalUserText = str(inputRow?.text).trim()
    const originalChat = cloneChat(chat)
    // 被替换的那一轮在存档里可能用剧情轮号而非原生轮号记账；按消息与输入文本
    // 找到它的提交，才能把它消费过的剧本分块同时交给预览和提交两侧。
    const rollbackCommit = !failedTail && originalChat.nativeCommits && typeof originalChat.nativeCommits === 'object'
      ? commitOfRound(originalChat.nativeCommits, msgs0[oldAssistantIndex], originalUserText) : null
    const priorScriptReference = rollbackCommit?.scriptReference && typeof rollbackCommit.scriptReference === 'object'
      ? rollbackCommit.scriptReference : null
    const operationId = randomUUID()
    const guide = str(guidance).trim()
    // There is no body to revise on an unanswered tail, so guidance is only an
    // extra instruction on the same input.
    // The body is carried only when guidance asks for a revision of it. Without
    // guidance this is a plain resample of the round, whatever the round's edit
    // marker says: a reroll the player asked for must not come back rewritten.
    const currentBody = failedTail ? '' : replyTextOf(msgs0[oldAssistantIndex])
    // A fresh request (长按发送键 1 秒重新生成) never carries the body either, even
    // if it ever comes with guidance.
    const draft = options.fresh === true ? '' : currentBody
    const syntheticText = regenerationInputText(originalUserText, guide, draft)
    // Only a body that the regeneration request actually carries can change the
    // prepared frame, so a plain reroll keeps the old prose out of the cache key.
    const cacheText = syntheticText
    const beforeLastTurn = agent.phase !== undefined && agent.phase !== null && Number.isFinite(Number(agent.phase.lastTurn)) ? Number(agent.phase.lastTurn) : 0
    const candidateTurn = beforeLastTurn + 1
    // A fresh sample of the same round removes its old reply before the model
    // request. When every other material is identical, the prepared frame is
    // still the recipe for this request and the expensive preparation can be
    // skipped; the model request itself is never skipped or cached.
    const cacheProbe = typeof prepareRegenerationFrameCache === 'function'
      ? await stage('regen.frame-key', async () => {
          try {
            return await prepareRegenerationFrameCache({ chat: originalChat, card, turn: candidateTurn, userText: cacheText,
              target: failedTail ? null : msgs0[oldAssistantIndex], targetAssistantIndex: oldAssistantIndex })
          } catch { return null }
        })
      : null
    const cacheKey = typeof cacheProbe?.key === 'string' ? cacheProbe.key : ''
    const cached = cacheKey !== '' ? regenerationFrames.get(chat.id) : null
    const reusable = cached && cached.key === cacheKey ? cached : null
    // 重新生成改写的是 oldTurn（失败尾则为新的剧情轮），准备侧据此复用那一轮已提交的剧本分块。
    const storyTurn = failedTail ? Math.max(0, ...msgs0.map(message => Number(message?.turn) || 0)) + 1 : oldTurn
    const candidateFrame = await stage('regen.prepare-frame', () => candidateRegenerationFrame(originalChat, operationId, candidateTurn, storyTurn,
      syntheticText, prepareRegenerationFrame, reusable || (cacheProbe?.arguments ? { arguments: cacheProbe.arguments } : null), priorScriptReference, originalUserText))
    // 预览把剧本退回到被替换轮的起点并重新准备同一块，这一步只发生在内存里。
    // 重新生成期间存档也应停在上轮末尾，等提交再恢复：否则界面上看不到回退。
    const previewScriptState = candidateFrame?.source?.regenerationState?.scriptState
    const previewPrepared = previewScriptState?.prepared
    const rewoundScriptState = !failedTail && previewPrepared && previewPrepared.ended !== true
      && Number(previewPrepared.nativeTurn) === storyTurn
      && Number.isSafeInteger(Number(previewScriptState.cursor))
      && Number(previewScriptState.cursor) + 1 === Number(originalChat.scriptState && originalChat.scriptState.cursor)
      ? { ...cloneJsonLike(previewScriptState), prepared: null }
      : null
    if (cacheKey !== '') {
      regenerationFrames.delete(chat.id)
      regenerationFrames.set(chat.id, { key: cacheKey, frame: cloneFrame(candidateFrame) })
      while (regenerationFrames.size > REGENERATION_FRAME_CACHE_LIMIT) regenerationFrames.delete(regenerationFrames.keys().next().value)
    } else {
      regenerationFrames.delete(chat.id)
    }
    let legacyBefore = null
    if (!failedTail && storyTimeline.inspect({ chat: originalChat }).checkpointCount === 0) {
      legacyBefore = await buildRegenerationLegacyBefore(originalChat, msgs0, oldAssistantIndex, inputIndex, originalUserText)
    }
    let rollbackIntent = null
    let missingHistoryFallback = false
    if (!failedTail) {
      try {
        rollbackIntent = await prepareRollbackIntent(originalChat, { kind: 'turn.rollback', turn: oldTurn, legacyBefore })
      } catch (error) {
        if (error?.code !== 'DSH_TAVERN_REVISION_NOT_FOUND') throw error
        // 存量存档若曾写入 beforeRevision=0 或历史版本已被压缩，降级用当前前缀与紧凑状态回退，
        // 提交新正文时写入内联 checkpoint.before 使其自愈，避免无限报错。
        missingHistoryFallback = true
        const fallbackBefore = await buildRegenerationLegacyBefore(originalChat, msgs0, oldAssistantIndex, inputIndex, originalUserText, { preserveCurrentState: true })
        rollbackIntent = { kind: 'turn.rollback', turn: oldTurn, legacyBefore: fallbackBefore, allowMissingHistory: true }
      }
    }
    // The unanswered input never became a round, so this round starts from the
    // state the generation begins on: that revision is the rollback baseline.
    const roundBaselineRevision = Number(originalChat._storageRevision || 0)
    // The native row whose body this attempt rewrites stays hidden while the
    // story row contains only an empty placeholder. Hiding by story turn would
    // miss it whenever the two
    // numberings differ.
    const replacingTurn = appending ? null : surfaceTurnOfSeq(sessionEvents(session), oldSeq)
    const attempt = regenerationRecovery.attempt({
      originalChat, session, sessionId: effectiveSessionId, operationId, eventStart, replacingTurn,
      assistantIndex: failedTail ? null : oldAssistantIndex, inputIndex
    })
    const { targetMessageUid } = attempt
    let committed = false
    await stage('regen.begin', () => attempt.begin(current => {
      assertPluginRegenerationTarget(current, expectedReply)
      if (agent.phase?.kind === 'running' || current.regenInProgress) throw new Error('前台正在生成，请完成或停止后再重新生成')
    }, { candidateTurn, candidateFrame, ...(rewoundScriptState ? { rewoundScriptState } : {}),
      ...(failedTail ? { unansweredTail: true, storyTurn } : {}) }))

    let committedChat, body = '', syntheticTurn = candidateTurn, keptStreamed = false, stopped = false
    try {
      releaseOpeningTurn(agent.session, agent)
      const ready = await stage('regen.ready', () => readRegenerationTail(chat.id))
      attempt.checkPrepared(ready)
      if (agent.phase?.kind === 'running') throw new Error('重新生成操作已失效或前台正在生成')
      let generationError = null
      await stage('regen.generate', async function () {
        agent.followup({
          id: randomUUID(),
          role: 'user',
          content: projectPlayerContent(inputRow?.inputAttachments, syntheticText),
          source: { kind: 'plugin:dsh-tavern-regen', regenerationId: operationId }
        })
        try { await agent.whenIdle() } catch (error) { generationError = error }
      })
      const eventsAfter = sessionEvents(session)
      const ownStart = eventsAfter.slice(eventStart).find(event => event?.type === 'turn/start')
      if (ownStart) syntheticTurn = Number(ownStart.data?.turn) || syntheticTurn
      else if (Number.isFinite(Number(agent.phase?.lastTurn))) syntheticTurn = Number(agent.phase.lastTurn)
      const turnEnd = eventsAfter.slice(eventStart).findLast(event =>
        event?.type === 'turn/end' && (!syntheticTurn || Number(event.data?.turn) === Number(syntheticTurn)))
        || eventsAfter.slice(eventStart).findLast(event => event?.type === 'turn/end')
      const endReason = turnEnd?.data?.reason
      stopped = endReason?.kind === 'aborted'
      const directResult = Number.isSafeInteger(syntheticTurn) && syntheticTurn > 0 ? assistantResultForTurn(session, syntheticTurn) : null
      const hasDirectBody = directResult !== null && str(directResult.text).trim() !== '' && Number(directResult.event?.seq) >= Number(eventStart)
      body = (hasDirectBody ? directResult.text : streamedAttemptText(session, syntheticTurn, eventStart)).trim()
      const finishSilentAbort = async () => {
        const abortedChat = await attempt.abandon() || await readChat(chat.id)
        committed = true
        if (expectedReply) return { aborted: true }
        const abortedResult = await stage('regen.present', () => view(abortedChat, card))
        abortedResult.aborted = true
        return abortedResult
      }
      if (body === '') {
        if (expectedReply && stopped) return await finishSilentAbort()
        if (generationError !== null) throw generationError
        if (endReason?.kind === 'aborted') return await finishSilentAbort()
        throw attemptEmptyBodyError(eventsAfter, eventStart, syntheticTurn, endReason, directResult)
      }
      keptStreamed = generationError !== null
        || !hasDirectBody
        || Boolean(directResult?.event?.data?.interrupted)
        || Boolean(endReason?.kind && endReason.kind !== 'completed')
      if (typeof sessions.flush === 'function') await stage('regen.flush-native', () => sessions.flush(session))
      const storedCandidate = await stage('regen.read-candidate', () => readRegenerationTail(chat.id))
      const nativeCandidateRow = storedCandidate?.messages?.at(-1)?.role === 'assistant' &&
        Number(storedCandidate.messages.at(-1).turn) === Number(syntheticTurn) ? storedCandidate.messages.at(-1) : null

      // The checkpoint rollback exists only on this detached draft. It becomes
      // visible together with the validated replacement in one commit below.
      let draft = failedTail ? cloneChat(originalChat)
        : storyTimeline.apply({ chat: cloneChat(originalChat), detach: false, intent: rollbackIntent }).chat
      const inputState = candidateFrame.source?.regenerationState
      if (inputState?.version === 1) {
        for (const key of INPUT_STATE_FIELDS) {
          if (Object.hasOwn(inputState, key)) draft[key] = structuredClone(inputState[key])
          else delete draft[key]
        }
        consumeScriptPrompts(draft)
        delete draft.ledgerInjection
      }
      const extractedForegroundChoices = (draft.mode || 'story') === 'story'
        ? await extractForegroundChoices(stripStyleReferenceMarkup(body), { card, chat: draft })
        : { proseText: body, choices: null, hadTag: false }
      body = str(extractedForegroundChoices.proseText).trim()
      const projectedReply = typeof prepareRegenerationReply === 'function'
        ? await prepareRegenerationReply({ chat: draft, card, turn: storyTurn, text: body, hostRegex: true, regexChat: originalChat }) : null
      const prose = projectedReply ? replyProse(projectedReply.sourceText ?? body, projectedReply) : plainReplyProse(body)
      if (!str(prose.text).trim()) {
        if (endReason?.kind === 'aborted') return await finishSilentAbort()
        throw new Error('重新生成失败：模型返回空文本')
      }
      const originalUser = inputRow ? cloneJsonLike(originalChat.messages[inputIndex]) : null
      const beforeMessages = rollbackIntent?.beforeChat?.messages || legacyBefore?.messages || []
      const previousVariables = lastTavernHelperVariables(originalUser ? [originalUser] : []) ?? lastTavernHelperVariables(beforeMessages)
      const oldRow = oldAssistantIndex >= 0 ? originalChat.messages[oldAssistantIndex] : null
      const row = { role: 'assistant', ...prose, native: true, turn: storyTurn, ts: Date.now(), swipeId: 0,
        swipes: [prose.projectionText],
        ...(oldRow?.nativeAnchor ? { nativeAnchor: cloneJsonLike(oldRow.nativeAnchor) } : {}),
        ...(Array.isArray(oldRow?.modToolResults) && oldRow.modToolResults.length ? { modToolResults: cloneJsonLike(oldRow.modToolResults) } : {}),
        ...(oldRow?.worldbookLookups ? { worldbookLookups: cloneJsonLike(oldRow.worldbookLookups) } : {}),
        ...(keptStreamed ? { incomplete: true, incompleteReason: '这次重新生成被中断，保留了已生成的部分正文' } : {}) }
      const officialMvu = draft.mvu?.enabled && draft.mvu.owner === 'official'
      // 官方 MVU 替换重生成时以回滚点之前的变量快照为起点，避免从运行期间 preserveWorld 保留的旧回复中继承已废弃状态。
      const candidateVariables = officialMvu && !failedTail
        ? previousVariables
        : (Array.isArray(nativeCandidateRow?.variables) ? nativeCandidateRow.variables[0] : previousVariables)
      if (candidateVariables !== undefined) row.variables = [cloneJsonLike(candidateVariables)]
      if (officialMvu) {
        row.variables = [cloneJsonLike(candidateVariables || {})]
        row.mvu = { pending: true, modified: false, diagnostics: [], events: [] }
      }
      const candidateDamper = candidateFrame?.source?.narrativeDamper || null
      let candidateDamperOutcome = candidateFrame?.source?.narrativeDamperOutcome
        || (candidateDamper ? summarizeDamperRulingOutcome(candidateDamper) : null)
      if (!(draft.mvu?.enabled && draft.mvu.owner === 'official') && candidateDamper && candidateDamper.fallbackStateForPlainCards !== false) {
        const priorPlain = readDamperStateSnapshot(originalChat, {
          excludeAssistantIndex: oldAssistantIndex,
          fallbackForPlain: true
        })
        if (priorPlain.kind === 'plain-fallback') {
          const nextPlain = nextPlainDamperState(priorPlain.data, candidateDamper)
          row.damperState = [nextPlain]
          if (candidateDamperOutcome) {
            candidateDamperOutcome = {
              ...structuredClone(candidateDamperOutcome),
              plainState: { before: structuredClone(priorPlain.data), after: structuredClone(nextPlain) }
            }
          }
        }
      }
      if (candidateDamperOutcome) {
        row.narrativeDamper = [structuredClone(candidateDamperOutcome)]
      }
      if ((draft.mode || 'story') === 'script') {
        const script = await readScript(draft.cardPath)
        if (!script) throw new Error('剧本文件不可读取')
        // 预览已在内存里退回被替换轮的那一块并重新准备；这里照常提交，进度回到
        // 原值。不能在这里再 restore：那会得到 -1，且浪费预览准备的分块。
        draft.scriptState = scriptContinuity.transition({ script, state: draft.scriptState,
          event: { kind: 'commit', userText: str(originalUser?.text), nativeTurn: storyTurn } }).state
      }
      const checkpoint = !failedTail && storyTimeline.inspect({ chat: originalChat }).checkpointCount ? originalChat.timeline?.checkpoints?.at(-1) : null
      const oldOperation = Object.values(originalChat.timeline?.operations || {}).find(operation =>
        operation?.kind === 'body' && Number(operation.turn) === Number(oldTurn))
      const baselineRevision = failedTail
        ? roundBaselineRevision
        : missingHistoryFallback
          ? 0
          : (checkpoint?.beforeRevision ?? oldOperation?.beforeRevision ?? 0)
      // 无有效历史 revision（如分支/旧存档首次重生成或历史版本已丢失）时，保留内联 before 快照，
      // 避免写入 beforeRevision=0 的悬空 checkpoint 导致后续重生成持续失败。
      const checkpointBefore = failedTail
        ? undefined
        : checkpoint?.before !== undefined
          ? checkpoint.before
          : missingHistoryFallback
            ? rollbackIntent.legacyBefore
            : !(baselineRevision > 0) && legacyBefore !== null
              ? legacyBefore
              : undefined
      const baseline = {
        revision: baselineRevision,
        participants: failedTail ? originalChat.timeline?.participants || {}
          : checkpoint?.participants || oldOperation?.beforeParticipants || rollbackIntent?.beforeChat?.timeline?.participants || {},
        ...(checkpointBefore !== undefined ? { checkpointBefore } : {})
      }
      // A failed tail already holds the player's input. Only append its missing reply.
      const failedTailMessages = failedTail ? cloneJsonLike(originalChat.messages) : null
      if (failedTailMessages && inputIndex >= 0 && failedTailMessages[inputIndex]?.placeholder === true) {
        delete failedTailMessages[inputIndex].placeholder
      }
      const { chat: next, operationId: bodyOperationId } = commitRegeneratedRound({
        timeline: storyTimeline, chat: draft, turn: storyTurn, userText: str(originalUser?.text), baseline,
        frame: cloneFrame(candidateFrame), frameTurn: storyTurn, projectionWarnings: prose.projectionWarnings,
        replacement: failedTail ? { appendMessages: [...failedTailMessages, row] }
          : { originalChat, row, assistantIndex: oldAssistantIndex, inputIndex, messageUid: targetMessageUid }
      })
      const appendAnchor = appending ? attemptNativeAnchor(session, eventStart, syntheticTurn) : null
      const rewriteFailedTail = failedTail && (keptStreamed || appendAnchor === null)
      next.nativeCommits = originalChat.nativeCommits && typeof originalChat.nativeCommits === 'object' ? structuredClone(originalChat.nativeCommits) : {}
      next.suppressedDshTurns = Array.isArray(originalChat.suppressedDshTurns) ? [...originalChat.suppressedDshTurns] : []
      next.regeneratedDshTurns = originalChat.regeneratedDshTurns && typeof originalChat.regeneratedDshTurns === 'object' && !Array.isArray(originalChat.regeneratedDshTurns)
        ? structuredClone(originalChat.regeneratedDshTurns) : {}
      if (saveOnly) {
        // Recovery anchors the new native reply, if one landed. Discard the
        // vanished reply's anchor and any mapping we cannot replace.
        if (next.messages?.[oldAssistantIndex]) delete next.messages[oldAssistantIndex].nativeAnchor
        if (appendAnchor) next.regeneratedDshTurns[String(oldTurn)] = syntheticTurn
        else delete next.regeneratedDshTurns[String(oldTurn)]
      } else if (!failedTail) {
        // Only an in-place replacement hides the separate attempt's turn.
        delete next.nativeCommits[String(syntheticTurn)]
        next.suppressedDshTurns = [...new Set([...next.suppressedDshTurns, syntheticTurn])].sort((left, right) => left - right)
        next.regeneratedDshTurns[String(oldTurn)] = syntheticTurn
      } else if (rewriteFailedTail) {
        delete next.nativeCommits[String(syntheticTurn)]
        next.suppressedDshTurns = [...new Set([...next.suppressedDshTurns, syntheticTurn])].sort((left, right) => left - right)
      }
      // A replacement rewrites the old reply in place; the answered tail only has
      // to record where its reply already landed, unless an interrupted attempt
      // left no committed reply on the surface and needs an explicit append.
      const priorFailedTurn = !chatOnlyPlay && rewriteFailedTail
        ? lastFailedTurnBefore({ events: sessionEvents(session), nodes: session.surface?.nodes || [], eventStart })
        : null
      const projection = chatOnlyPlay
        ? { kind: 'chat-only', storyTurn, native: appendAnchor, operationId }
        : rewriteFailedTail
          ? {
              kind: 'append-round',
              attemptEventStart: eventStart,
              failedTurn: priorFailedTurn || syntheticTurn,
              storyTurn,
              input: {
                id: 'tavern-regen-input:' + operationId,
                role: 'user',
                content: projectPlayerContent(inputRow?.inputAttachments, originalUserText),
                source: { kind: 'user' }
              },
              data: {
                turn: storyTurn,
                step: 1,
                message: {
                  id: 'tavern-regen:' + operationId,
                  role: 'assistant',
                  content: [{ type: 'text', text: prose.text }],
                  source: { ...(oldSource || attemptModelSource(session, eventStart)), tavernStoryTurn: storyTurn }
                }
              }
            }
          : appending
            ? { kind: 'append-round', storyTurn, native: appendAnchor, operationId }
            : placeRegeneration(session, oldSeq, eventStart, { turn: storyTurn, step: 1,
              message: { id: 'tavern-regen:' + operationId, role: 'assistant', content: [{ type: 'text', text: prose.text }],
                source: { ...oldSource, tavernStoryTurn: storyTurn } } }, operationId, { allowStreamedAttempt: keptStreamed })
      if (extractedForegroundChoices.choices) {
        const regenMessageId = appending && !rewriteFailedTail
          ? str(assistantResultForTurn(session, syntheticTurn)?.event?.data?.message?.id) || ('tavern-regen:' + operationId)
          : 'tavern-regen:' + operationId
        if (regenMessageId !== '') {
          next.candidates = {
            messageId: regenMessageId,
            choices: extractedForegroundChoices.choices,
            generatedAt: Date.now(),
            script: undefined,
            requestId: 'fg-choices-regen-' + operationId,
            operationId: bodyOperationId,
            traceSessionId: effectiveSessionId,
            traceSessionIds: effectiveSessionId ? [effectiveSessionId] : [],
            traceMode: 'one-shot',
            basedOn: { branchId: next.timeline.branchId, revision: next.timeline.revision }
          }
        }
      }

      committedChat = await stage('regen.commit', () => attempt.commit({ projection, apply(current) {
        if (agent.phase?.kind === 'running') throw new Error('前台已开始新一轮，本次候选已作废')
        for (const key of ['messages', 'timeline', 'foregroundFrames', ...INPUT_STATE_FIELDS, 'tavernPluginMetadata', 'posture', 'ledger', 'candidates',
          'settleStatus', 'settleError', 'lastSettle', 'foregroundError', 'presentationWarnings', 'candidateAgent',
          'nativeCommits', 'suppressedDshTurns', 'regeneratedDshTurns']) {
          if (Object.hasOwn(next, key)) current[key] = structuredClone(next[key])
          else delete current[key]
        }
      } }))
      committed = true
      const bodyIndex = failedTail ? (committedChat.messages?.length || 1) - 1 : oldAssistantIndex
      body = str(committedChat.messages?.[bodyIndex]?.text || prose.text).trim()
    } catch (error) {
      if (!committed) await attempt.abandon()
      throw error
    }
    const pluginRegeneration = expectedReply && (stopped ? { aborted: true }
      : { turn: storyTurn, textVersion: computeSceneTarget(committedChat, storyTurn).key })
    const settledChat = await finishRegeneratedRound({
      attempt, committed: committedChat,
      waitForSettlement: settlement => stage('regen.settlement', () => Promise.race([
        settlement.then(() => true),
        new Promise(resolve => setTimeout(resolve, REGEN_SETTLEMENT_WAIT_MS, false))
      ])),
      readSettled: chatId => stage('regen.settled-read', () => readChat(chatId)),
      failureSource: 'settlement.regen-failed',
      failureMessage: error => str(error?.message || error) || '后台结算失败'
    })
    if (pluginRegeneration) return { pluginRegeneration }
    const result = await stage('regen.present', () => view(settledChat, card))
    result.adopted = { text: body, guidance: guide, hiddenTurn: failedTail ? storyTurn : oldTurn, syntheticTurn }
    return result
  }

  // ---------- 回退本轮（删除最近一次用户输入 + LLM 输出） ----------
  function latestStoryRow(chat) {
    return (chat.messages || []).findLast(m => m !== null && typeof m === 'object' && m.role === 'assistant' && m.greeting !== true && !isUncommittedBodyPlaceholder(m))
  }
  function latestStoryTurn(chat) { return Number(latestStoryRow(chat)?.turn) || 0 }
  function hasRollbackRound(chat) {
    const msgs = chat.messages || []
    const index = msgs.findLastIndex(m => m !== null && typeof m === 'object' && m.role === 'assistant' && m.greeting !== true && !isUncommittedBodyPlaceholder(m))
    return index > 0 && msgs[index - 1]?.role === 'user'
  }
  // The native target is the save's latest round (directly or as its regenerated turn).
  // 投影/修复写回的正文会带着别的剧情轮号，轮号对不上就改按正文认。
  function surfaceShowsLatest(chat, availability, events) {
    const target = availability.target
    if (!target) return false
    const turn = latestStoryTurn(chat)
    if (!(turn > 0) || target.turn === turn || target.turn === Number(chat.regeneratedDshTurns?.[String(turn)])) return true
    return anchoredToSaveRow(target, latestStoryRow(chat))
  }

  async function rollbackTurn(sessionId, chatId, expectedTurn, { failedTailOnly = false } = {}) {
    // Identity and task flags only; rollbackChat reads the story it changes.
    const chat = str(chatId) === '' ? await (chats.stateForSession || chatForSession)(sessionId) : await (chats.readState || readChat)(chatId)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    if (!isChatBackedPlay(chat) && sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    if (!failedTailOnly) await settleStaleRegeneration(chat)
    if (pendingRollbacks.has(chat.id)) throw new Error('正在回退本轮，请等待完成')
    pendingRollbacks.add(chat.id)
    let restoredHandle
    try {
      if (!isChatBackedPlay(chat) && (sessions.acquire || (!sessions.get(chat.sessionId)?.session && !sessions.getSession?.(chat.sessionId) && typeof sessions.resume === 'function'))) {
        restoredHandle = await (sessions.acquire || sessions.resume)(chat.sessionId)
      }
      return await rollbackChat(chat, expectedTurn, restoredHandle?.agent, failedTailOnly)
    } finally {
      try { await restoredHandle?.dispose?.() }
      finally { pendingRollbacks.delete(chat.id) }
    }
  }

  // 回退到某一轮：逐轮执行与「回退本轮」相同的回退，直到该轮成为最新一轮。
  // 中途无法继续（如更早的轮次已被上下文压缩）时保留已退回的轮次并提示用分叉。
  // 一次撤销恢复全部轮次：撤销点取第一步的回退前状态与最后一步的回退后状态。
  // ---------- 打断本轮（舞台的「停止」）：停止前台生成，正文未提交时撤回本轮输入 ----------
  // A stopped reply never committed, so it is a failed tail: the rollback's own clearing hides its residue and hands
  // the input back; Story Timeline, checkpoints and the previous round's candidates stay. A body that committed before
  // the stop took effect is a Round, and an interruption never undoes a Round: the result then says `withdrawn: false`.
  async function interruptTurn(sessionId, chatId) {
    const chat = str(chatId) === '' ? await (chats.stateForSession || chatForSession)(sessionId) : await (chats.readState || readChat)(chatId)
    if (chat === undefined) throw new Error('聊天不存在: ' + chatId)
    // A regeneration in flight only has its run stopped; its discarded source stays discarded.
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
      const failed = session ? rollbackAvailability(latest, { events: sessionEvents(session), nodes: session.surface?.nodes || [] }).failedTurns : []
      if (!failed.length) return Object.assign(await view(latest, await readChatCard(latest)), { withdrawn: false })
      return Object.assign(await rollbackChat(latest, null), { withdrawn: true })
    } finally {
      pendingRollbacks.delete(chat.id)
    }
  }

  // A marker no live regeneration owns is a leftover: recovery always ends it, so
  // it can never keep rollback away. Only a regeneration still running refuses.
  async function settleStaleRegeneration(chat) {
    if (pendingRegenerations.has(chat.id)) throw new Error('正文正在重新生成，请先完成恢复或生成')
    if (!chat.regenInProgress) return
    await regenerationRecovery.recover(chat.id)
    const state = chats.readState ? await chats.readState(chat.id) : await readChat(chat.id)
    if (state?.regenInProgress) throw new Error('正文正在重新生成，请先完成恢复或生成')
  }

  async function rollbackToTurn(sessionId, chatId, targetTurn, messageUid) {
    const target = Number(targetTurn)
    if (!Number.isSafeInteger(target) || target < 1) throw new Error('回退目标轮次无效')
    const state = str(chatId) === '' ? await (chats.stateForSession || chatForSession)(sessionId) : await (chats.readState || readChat)(chatId)
    if (state === undefined) throw new Error('聊天不存在: ' + chatId)
    if (!isChatBackedPlay(state) && sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    await settleStaleRegeneration(state)
    if (pendingRollbacks.has(state.id)) throw new Error('正在回退本轮，请等待完成')
    pendingRollbacks.add(state.id)
    let restoredHandle
    try {
      if (!isChatBackedPlay(state) && (sessions.acquire || (!sessions.get(state.sessionId)?.session && !sessions.getSession?.(state.sessionId) && typeof sessions.resume === 'function'))) {
        restoredHandle = await (sessions.acquire || sessions.resume)(state.sessionId)
      }
      if (messageUid !== undefined) {
        const chat = await readChat(state.id)
        const messages = chat.messages || []
        const matches = messages.filter(row => row?.role === 'assistant' && Number(row.turn) === target)
        const index = messages.indexOf(matches[0])
        if (matches.length !== 1 || legacyMessageUid(matches[0], index) !== messageUid) {
          throw new Error('回退目标楼层已变化，请刷新后重试')
        }
        // The rollback loop steps down by story turn. Reject ambiguous imported
        // sequences before it removes anything.
        let previous = target
        for (const row of messages.slice(index + 1)) {
          if (row?.role !== 'assistant' || row.greeting === true) continue
          const turn = Number(row.turn)
          if (row.placeholder === true || !Number.isSafeInteger(turn) || turn <= previous) {
            throw new Error('此楼之后的剧情轮次无法安全回退，请使用「从这一轮分叉」')
          }
          previous = turn
        }
      }
      const recent = async () => chats.readRecent ? await chats.readRecent(state.id) : await readChat(state.id)
      const latestOf = async () => latestStoryTurn(await recent())
      let latest = await latestOf()
      if (!(latest > target)) throw new Error('第 ' + target + ' 轮已经是最新一轮')
      let result, first, removed = 0, stopped = ''
      while (latest > target) {
        try { result = await rollbackChat(state, null, restoredHandle?.agent) }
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
    } finally {
      try { await restoredHandle?.dispose?.() }
      finally { pendingRollbacks.delete(state.id) }
    }
  }

  // The last step's undo point, widened to the state before the first step.
  async function mergeRollbackUndo(chatId, first, recent) {
    const chat = await recent()
    const last = chat?.rollbackUndo
    if (!first?.ready || !last?.ready) return undefined
    const background = new Map()
    for (const checkpoint of [...first.background, ...last.background]) {
      const earlier = background.get(checkpoint.sessionId)
      background.set(checkpoint.sessionId, earlier ? { ...earlier, afterCount: checkpoint.afterCount } : checkpoint)
    }
    const merged = { ...last, turn: first.turn, beforeRevision: first.beforeRevision,
      foreground: { ...last.foreground, nodes: first.foreground.nodes }, background: [...background.values()] }
    if (first.before) merged.before = first.before
    else delete merged.before
    const revision = Number(chat._storageRevision || 0)
    const head = typeof chats.patch === 'function'
      ? await chats.patch(chatId, revision, [{ op: 'set', path: ['rollbackUndo'], value: { ...merged, storageRevision: revision + 1 } }], { source: 'rollback.undo-point' })
      : undefined
    const saved = head ? { ...chat, ...head, messages: chat.messages } : await updateChat(chatId, current => {
      if (!isDeepStrictEqual(current.rollbackUndo, last)) return current
      current.rollbackUndo = { ...merged, storageRevision: Number(current._storageRevision || 0) + 1 }
      return current
    }, { source: 'rollback.undo-point' })
    return await view(saved, await readChatCard(saved))
  }

  async function rollbackChat(chat, requestedTurn, restoredAgent, failedTailOnly = false) {
    if (!isChatBackedPlay(chat) && sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    if (!failedTailOnly) {
      await stopRollbackGeneration(chat)
      const bounded = await rollbackRecent(chat, requestedTurn, restoredAgent)
      if (bounded !== undefined) return bounded
    }
    chat = await readChat(chat.id)
    const originalChat = cloneChat(chat)
    const mode = chat.mode || 'story'
    if (mode !== 'story' && mode !== 'script') throw new Error('仅游玩模式支持回退本轮')
    const card = await readChatCard(chat)
    const agent = sessions.get(chat.sessionId) || (restoredAgent?.session?.id === chat.sessionId ? restoredAgent : undefined)
    const session = agent?.session || sessions.getSession?.(chat.sessionId) || null
    if (!isChatBackedPlay(chat) && !session) throw new Error('无法访问 DSH 会话: ' + chat.sessionId)
    const events = session ? sessionEvents(session) : []
    const nodes = session?.surface !== undefined && Array.isArray(session.surface.nodes) ? session.surface.nodes : []
    const availability = rollbackAvailability(chat, { events, nodes })
    if (failedTailOnly) {
      const started = events.findLastIndex(event => event?.type === 'turn/start')
      const ended = events.findLastIndex(event => event?.type === 'turn/end')
      if (agent?.phase?.kind === 'running' || started > ended || chat.regenInProgress ||
        ['pending', 'running', 'waiting-runtime'].includes(chat.settleStatus)) {
        throw new Error('请等待当前生成或后台处理完成后再清除未完成回复')
      }
      const target = availability.clearIncompleteReplyTarget
      if (target?.kind !== 'failed-tail' || target.turn !== requestedTurn) {
        throw new Error('清理目标已经变化，请刷新后重试')
      }
    }
    // Player input is persisted before Session acceptance. Withdrawing that tail must
    // remove its story row as well as any native failure, never roll back the previous
    // completed round merely because it is the latest assistant/user pair.
    const persistedTail = replayablePersistedTurn(chat, { events, nodes })
    const orphanPlaceholders = agent?.phase?.kind === 'running' ? [] : (chat.messages || []).filter(isUncommittedBodyPlaceholder)
    const orphanPlaceholderTurns = orphanPlaceholders.map(row => Number(row.turn)).filter(turn => Number.isSafeInteger(turn) && turn > 0)
    const failedTurns = [...new Set([
      ...availability.failedTurns,
      ...(persistedTail?.turn > 0 ? [persistedTail.turn] : []),
      ...orphanPlaceholderTurns
    ])].sort((a, b) => a - b)
    const unclearedTurns = persistedTail?.turn > 0
      ? [...new Set([...(availability.unclearedTurns || []), persistedTail.turn])].sort((a, b) => a - b)
      : (availability.unclearedTurns || [])
    if (failedTurns.length || persistedTail || orphanPlaceholders.length) {
      if (!isChatBackedPlay(chat)) {
        for (const turn of unclearedTurns) clearFailedTurnSurface({ session, turn })
      }
      let withdrawnTail = persistedTail
      chat = await updateChat(chat.id, current => {
        // Clearing only hides uncommitted residue. The failed turn's own deferred
        // bookkeeping may still be landing in the timeline; only story text must hold.
        // 失败轮自己的延迟记账还会推进剧情版本；这里只要求正文与分支没变。
        assertRollbackSnapshot(current, originalChat, { revision: false })
        const next = {
          ...current,
          messages: [...(current.messages || [])],
          ...(current.timeline ? { timeline: structuredClone(current.timeline) } : {}),
          suppressedDshTurns: [...new Set([...(current.suppressedDshTurns || []), ...failedTurns])].sort((a, b) => a - b),
          foregroundError: null,
          updatedAt: Date.now()
        }
        const staleBodies = []
        if (agent?.phase?.kind !== 'running') {
          for (const op of Object.values(next.timeline?.operations || {})) {
            if (op?.kind === 'body' && op.status === 'running') {
              if (closeBodyOperationAsTerminal(op, { fallbackStatus: 'cancelled', interruptError: '回退清理未完成正文操作' })) {
                staleBodies.push(op)
              }
            }
          }
          if (staleBodies.length > 0 || orphanPlaceholders.length > 0) {
            retireUncommittedBodyPlaceholders(next, staleBodies, { pruneOrphanAssistants: true })
          }
        }
        if (persistedTail) {
          const currentTail = replayablePersistedTurn(next)
          const originalRequestId = str(originalChat.messages[persistedTail.messageIndex]?.source?.rpcId)
          if (!currentTail || currentTail.messageIndex !== persistedTail.messageIndex || currentTail.userText !== persistedTail.userText
            || (originalRequestId && str(next.messages[persistedTail.messageIndex]?.source?.rpcId) !== originalRequestId)) {
            throw new Error('待撤回输入已变化，请刷新后重试')
          }
          next.messages.splice(persistedTail.messageIndex, 1)
        } else if (orphanPlaceholders.length > 0) {
          const exposedTail = replayablePersistedTurn(next, { events, nodes })
          if (exposedTail) {
            next.messages.splice(exposedTail.messageIndex, 1)
            withdrawnTail = exposedTail
          }
        }
        if (current.userInputEdits && typeof current.userInputEdits === 'object' && !Array.isArray(current.userInputEdits)) {
          const edits = { ...current.userInputEdits }
          let changed = false
          for (const turn of failedTurns) if (Object.hasOwn(edits, String(turn))) { delete edits[String(turn)]; changed = true }
          if (changed) next.userInputEdits = edits
        }
        return next
      }, { source: 'rollback.interrupted' })
      const result = await view(chat, card)
      result.clearedIncompleteTurns = failedTurns
      // A persisted row is authoritative when both representations exist: an older
      // native failure must not put the wrong text back into the composer.
      if (withdrawnTail) result.clearedInput = withdrawnTail.userText
      else {
        // The failed input never reached the story; hand it back so the player can edit and resend it.
        // A failed-turn edit is stored as a Chat overlay; return that text when present.
        const tail = replayableFailedTurn({ events })
        if (tail && failedTurns.includes(tail.turn)) result.clearedInput = chat.userInputEdits && typeof chat.userInputEdits === 'object'
          && chat.userInputEdits[String(tail.turn)] && typeof chat.userInputEdits[String(tail.turn)].text === 'string'
          ? chat.userInputEdits[String(tail.turn)].text : tail.userText
      }
      return result
    }
    if (!hasRollbackRound(chat)) throw new Error(availability.reason || '当前没有可回退的已提交轮次')
    // 游玩模式权威历史在 Chat，即使原生 surface 已找不到该轮也允许直接回退 Chat。
    const chatOnlyRollback = isChatBackedPlay(chat)
    const fallbackStoryTurn = Number((chat.messages || []).findLast(m => m?.role === 'assistant' && m.greeting !== true)?.turn) || 1
    const rollbackSurface = chatOnlyRollback
      ? (surfaceShowsLatest(chat, availability, events) ? availability.target : { turn: fallbackStoryTurn, alreadyShadowed: false, chatOnly: true })
      : (surfaceShowsLatest(chat, availability, events) ? availability.target : null)
    if (rollbackSurface === null) throw new Error(availability.target ? '该轮已不在当前模型上下文中，不能直接回退；历史正文仍可通过 history_recall 检索' : availability.reason)
    const hiddenTurn = rollbackSurface.turn
    const regeneratedDshTurns = originalChat.regeneratedDshTurns && typeof originalChat.regeneratedDshTurns === 'object' && !Array.isArray(originalChat.regeneratedDshTurns)
      ? originalChat.regeneratedDshTurns : {}
    const regeneratedVisibleTurn = Number(regeneratedDshTurns[String(hiddenTurn)])

    // 1) 定位要回退的最后一组 user + assistant
    const msgs = chat.messages || []
    let assistantIndex = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m !== null && typeof m === 'object' && m.role === 'assistant' && m.greeting !== true) {
        assistantIndex = i
        break
      }
    }
    if (assistantIndex < 0 || assistantIndex - 1 < 0) throw new Error('没有可回退的用户输入与正文组合')
    if (msgs[assistantIndex - 1] === null || typeof msgs[assistantIndex - 1] !== 'object' || msgs[assistantIndex - 1].role !== 'user') throw new Error('最后一组消息不是用户输入 + 正文')
    const expectedTurn = Number(msgs[assistantIndex].turn)
    if (Number(requestedTurn) > 0 && Number(requestedTurn) !== expectedTurn) throw new Error('回退目标已经变化，请刷新后确认实际轮次')
    const removedUserText = str(msgs[assistantIndex - 1].text).trim()
    const removedAssistantText = str(msgs[assistantIndex].text).trim()
    // 2) 旧对话从 native commit 生成一次性迁移 checkpoint；新对话直接使用权威 checkpoint
    let rollbackCommit = null
    let rollbackCommitKey = ''
    if (chat.nativeCommits !== null && typeof chat.nativeCommits === 'object') {
      rollbackCommitKey = commitKeyOfRound(chat.nativeCommits, msgs[assistantIndex], removedUserText)
      rollbackCommit = rollbackCommitKey ? chat.nativeCommits[rollbackCommitKey] : null
    }
    const before = rollbackCommit !== null && rollbackCommit.before !== null && typeof rollbackCommit.before === 'object' ? rollbackCommit.before : null
    const legacyBefore = {
      messages: msgs.slice(0, assistantIndex - 1),
      posture: before !== null && typeof before.posture === 'string' ? before.posture : '',
      ledger: before?.ledger || null,
      scriptState: chat.scriptState,
      candidates: null,
      settleStatus: 'idle',
      settleError: null,
      lastSettle: null,
      participants: {}
    }
    if (mode === 'script' && storyTimeline.inspect({ chat }).checkpointCount === 0) {
      const script = await readScript(chat.cardPath)
      if (script === undefined || !Array.isArray(script.chunks)) throw new Error('剧本文件不存在，无法回退剧本状态')
      const revision = before !== null && before.scriptRevision !== null && typeof before.scriptRevision === 'object'
        ? before.scriptRevision
        : (before !== null && before.scriptState !== null && typeof before.scriptState === 'object' ? before.scriptState : null)
      const reference = rollbackCommit !== null && rollbackCommit.scriptReference !== null && typeof rollbackCommit.scriptReference === 'object' ? rollbackCommit.scriptReference : null
      legacyBefore.scriptState = scriptContinuity.transition({ script: script, state: chat.scriptState, event: { kind: 'restore', revision: revision, reference: reference } }).state
    }
    let rollbackWarning = ''
    let rollbackIntent
    try {
      rollbackIntent = await prepareRollbackIntent(chat, { kind: 'turn.rollback', turn: hiddenTurn, legacyBefore })
    } catch (error) {
      if (rollbackSurface.alreadyShadowed) throw error
      rollbackWarning = '正文已回退，后台历史快照不可用，保留当前状态：' + str(error?.message || error)
      rollbackIntent = { kind: 'turn.rollback', turn: hiddenTurn, legacyBefore: { ...chat, messages: msgs.slice(0, assistantIndex - 1), candidates: null, settleStatus: 'idle', settleError: null }, allowMissingHistory: true }
    }
    await stopRollbackGeneration(chat)
    rollbackWarning = await stopRollbackBackground(chat, agent, rollbackWarning)
    const beforeRevision = Number(originalChat._storageRevision || 0)
    const undo = rollbackUndoRecord(chat, session, nodes, expectedTurn || hiddenTurn, beforeRevision)
    if (!beforeRevision) {
      undo.before = cloneChat(originalChat)
      delete undo.before.rollbackUndo
    }
    const rolled = storyTimeline.apply({ chat, intent: rollbackIntent })
    chat = rolled.chat
    // Player input can be saved before body.begin takes its checkpoint.
    // Remove that request's pending row along with the completed round.
    if (chat.messages.length === assistantIndex && isRollbackInputPlaceholder(chat.messages.at(-1), msgs[assistantIndex - 1])) {
      chat.messages.pop()
    }
    if (rollbackSurface.alreadyShadowed && (chat.messages.length !== assistantIndex - 1
      || latestStoryTurn(chat) !== latestStoryTurn({ messages: msgs.slice(0, assistantIndex - 1) }))) {
      throw new Error('回退快照与当前剧情不一致，请使用分叉保留原存档')
    }
    applyRollbackHeader(chat, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey })
    chat.regeneratedDshTurns = chat.regeneratedDshTurns && typeof chat.regeneratedDshTurns === 'object' && !Array.isArray(chat.regeneratedDshTurns)
      ? structuredClone(chat.regeneratedDshTurns) : {}
    delete chat.regeneratedDshTurns[String(hiddenTurn)]
    // 写入方有两种口径（剧情轮号 / 原生轮号）；删的时候两种都清，免得留下过期映射把别的轮认成本轮。
    for (const [key, value] of Object.entries(chat.regeneratedDshTurns)) {
      if (Number(value) === Number(hiddenTurn)) delete chat.regeneratedDshTurns[key]
    }
    chat.updatedAt = Date.now()
    chat = await updateChat(chat.id, current => {
      // 下面写回的是这一刻读到的整份头：正文没变也可能有结算刚写下变量/模板数据，
      // 只比正文和分支会把那份提交覆盖掉，所以剧情版本也必须相等。
      assertRollbackSnapshot(current, originalChat)
      return chat
    }, { source: 'rollback' })
    return await finishRollback({ chat, card, agent, session, rollbackSurface, undo, rollbackWarning, removedUserText, removedAssistantText,
      messageCount: (chat.messages || []).length, dispatchChat: chat,
      abort: () => updateChat(chat.id, current => {
        // 判据：正文 + 分支 + 剧情版本严格相等（存储计数与后台自有字段不参与）。
        assertRollbackSnapshot(current, chat)
        return storyTimeline.apply({ chat: current, intent: { kind: 'replacement.abort', restoreChat: originalChat } }).chat
      }, { source: 'rollback.abort' }),
      saveUndoPoint: () => updateChat(chat.id, current => {
        if (current.timeline?.branchId !== chat.timeline?.branchId || current.timeline?.revision !== chat.timeline?.revision) return current
        current.rollbackUndo = readyRollbackUndo(undo, current, session, Number(current._storageRevision || 0) + 1)
        return current
      }, { source: 'rollback.undo-point' }) })
  }

  // Native saves roll back the latest round from their recent floors: the floors
  // changed since the checkpoint are restored as they were then and the floors
  // added after it are dropped, in one revision-checked patch. Undefined hands the
  // decision to the complete path before any visible effect: failed turns, legacy
  // checkpoints, unreadable revisions or change records, or a moved revision.
  async function rollbackRecent(reference, requestedTurn, restoredAgent) {
    if (![chats.readRecent, chats.patch, chats.changedSince, chats.rowsAt].every(fn => typeof fn === 'function')) return undefined
    const chat = await chats.readRecent(reference.id)
    if (!chat || !isScopedMessages(chat.messages) || !['story', 'script'].includes(chat.mode || 'story')) return undefined
    // A persisted unanswered tail owns the withdrawal. Let the complete path remove
    // that row; the bounded round rollback would otherwise target the previous pair.
    if (replayablePersistedTurn(chat)) return undefined
    const agent = sessions.get(chat.sessionId) || (restoredAgent?.session?.id === chat.sessionId ? restoredAgent : undefined)
    const session = agent?.session || sessions.getSession?.(chat.sessionId)
    if (!session) return undefined
    const events = sessionEvents(session)
    const nodes = session.surface !== undefined && Array.isArray(session.surface.nodes) ? session.surface.nodes : []
    const availability = rollbackAvailability(chat, { events, nodes })
    if (availability.failedTurns.length || availability.target === null) return undefined
    if (availability.target.alreadyShadowed) return undefined
    const { messages: msgs, ...header } = chat
    const target = storyTimeline.rollbackTarget({ chat: { ...header, messages: [] } })
    if (target === null || !(target.beforeRevision > 0)) return undefined
    const rollbackSurface = availability.target
    const hiddenTurn = rollbackSurface.turn
    const regeneratedDshTurns = header.regeneratedDshTurns && typeof header.regeneratedDshTurns === 'object' && !Array.isArray(header.regeneratedDshTurns) ? header.regeneratedDshTurns : {}
    const regeneratedVisibleTurn = Number(regeneratedDshTurns[String(hiddenTurn)])
    const assistantIndex = msgs.findLastIndex(m => m !== null && typeof m === 'object' && m.role === 'assistant' && m.greeting !== true)
    const user = assistantIndex > 0 ? msgs[assistantIndex - 1] : undefined
    if (assistantIndex < 0 || !Object.hasOwn(msgs, String(assistantIndex - 1))) return undefined
    if (user === null || typeof user !== 'object' || user.role !== 'user') throw new Error('最后一组消息不是用户输入 + 正文')
    const expectedTurn = Number(msgs[assistantIndex].turn)
    if (Number(requestedTurn) > 0 && Number(requestedTurn) !== expectedTurn) throw new Error('回退目标已经变化，请刷新后确认实际轮次')
    // The complete path repairs a surface that shows another round. 正文相同就还是这一轮：
    // 投影/修复写回的条目可能带着别的剧情轮号。
    if (expectedTurn > 0 && hiddenTurn !== expectedTurn && hiddenTurn !== Number(regeneratedDshTurns[String(expectedTurn)])
      && !anchoredToSaveRow(rollbackSurface, msgs[assistantIndex])) return undefined
    const removedUserText = str(user.text).trim()
    const removedAssistantText = str(msgs[assistantIndex].text).trim()
    let rollbackCommitKey = ''
    if (header.nativeCommits !== null && typeof header.nativeCommits === 'object') {
      rollbackCommitKey = commitKeyOfRound(header.nativeCommits, msgs[assistantIndex], removedUserText)
    }
    // The checkpoint state: its header, its floor count, and the floors changed since.
    const revision = chat._storageRevision, count = msgs.length
    const changed = await chats.changedSince(chat.id, target.beforeRevision)
    if (!changed || changed.revision !== revision) return undefined
    const checkpointHead = await chats.rowsAt(chat.id, target.beforeRevision, [])
    if (!checkpointHead || checkpointHead.chat._storageRevision !== target.beforeRevision || checkpointHead.messageCount > count) return undefined
    const checkpointCount = checkpointHead.messageCount
    const inputIndex = assistantIndex - 1
    const checkInput = checkpointCount === assistantIndex && str(user.source?.rpcId).trim() !== ''
    const restoredIndices = changed.indices.filter(index => index < checkpointCount)
    // The input, if present, is the checkpoint's last row and sorts after the other reads.
    const readIndices = checkInput && !restoredIndices.includes(inputIndex) ? [...restoredIndices, inputIndex] : restoredIndices
    const restoredRows = readIndices.length ? await chats.rowsAt(chat.id, target.beforeRevision, readIndices) : { chat: checkpointHead.chat, denseMessages: true }
    if (!restoredRows?.denseMessages) return undefined
    const restoredCount = checkInput && isRollbackInputPlaceholder(restoredRows.chat.messages.at(-1), user) ? checkpointCount - 1 : checkpointCount
    const { messages: _checkpointRows, ...checkpointHeader } = checkpointHead.chat
    const card = await readChatCard(chat)
    const rollbackWarning = await stopRollbackBackground(header, agent)
    const undo = rollbackUndoRecord(chat, session, nodes, expectedTurn || hiddenTurn, revision)
    const rolled = storyTimeline.apply({ chat: { ...header, messages: [] }, intent: { kind: 'turn.rollback', turn: hiddenTurn, beforeChat: { ...checkpointHeader, messages: [] } } }).chat
    applyRollbackHeader(rolled, { undo, hiddenTurn, regeneratedVisibleTurn, rollbackCommitKey })
    rolled.regeneratedDshTurns = structuredClone(regeneratedDshTurns)
    delete rolled.regeneratedDshTurns[String(hiddenTurn)]
    const changes = diffJson({ ...header, messages: [] }, rolled).filter(change => !['_storageRevision', 'updatedAt'].includes(change.path[0]))
    if (changes.some(change => change.path[0] === 'messages' || change.path[0] === 'id')) return undefined
    if (count > restoredCount) changes.push({ op: 'splice', path: ['messages'], index: restoredCount, deleteCount: count - restoredCount, items: [] })
    restoredIndices.forEach((index, offset) => {
      if (index < restoredCount) changes.push({ op: 'set', path: ['messages', index], value: restoredRows.chat.messages[offset] })
    })
    const saved = await chats.patch(chat.id, revision, changes, { source: 'rollback' })
    if (!saved) return undefined
    // Header only: rows stay unread holes so presentation reads its own window.
    const committed = { ...rolled, _storageRevision: saved._storageRevision, updatedAt: saved.updatedAt, messages: createScopedMessages(restoredCount) }
    return await finishRollback({ chat: committed, card, agent, session, rollbackSurface, undo, rollbackWarning,
      removedUserText, removedAssistantText, messageCount: restoredCount,
      abort: async () => {
        // Rare error path: restore the exact pre-rollback Chat as the complete path does.
        const original = await readChatRevision(chat.id, revision)
        await updateChat(chat.id, current => {
          // The story is what must not have moved. A settlement, a display capture
          // or a worldbook sync bumps the storage counter without touching the
          // rollback, and refusing the repair on those left the rollback half applied.
          if (current.timeline?.branchId !== committed.timeline?.branchId
            || Number(current.timeline?.revision) !== Number(committed.timeline?.revision)) {
            throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
          }
          return storyTimeline.apply({ chat: current, intent: { kind: 'replacement.abort', restoreChat: original } }).chat
        }, { source: 'rollback.abort' })
      },
      saveUndoPoint: async () => {
        const point = readyRollbackUndo(undo, committed, session, saved._storageRevision + 1)
        const head = await chats.patch(chat.id, saved._storageRevision, [{ op: 'set', path: ['rollbackUndo'], value: point }], { source: 'rollback.undo-point' })
        if (head) return { ...committed, ...head, messages: committed.messages }
        return updateChat(chat.id, current => {
          if (current.timeline?.branchId !== committed.timeline.branchId || current.timeline?.revision !== committed.timeline.revision) return current
          current.rollbackUndo = { ...point, storageRevision: Number(current._storageRevision || 0) + 1 }
          return current
        }, { source: 'rollback.undo-point' })
      } })
  }

  // The pre-rollback state for a bounded undo: its header, and the row changes
  // that bring the current floors back to it. Undefined reads everything instead.
  async function undoPoint(chat, saved) {
    const count = chat.messages.length
    const changed = await chats.changedSince(chat.id, saved.beforeRevision)
    if (!changed || changed.revision !== chat._storageRevision) return undefined
    const head = await chats.rowsAt(chat.id, saved.beforeRevision, [])
    if (!head || head.chat._storageRevision !== saved.beforeRevision || head.messageCount < count) return undefined
    const indices = [...new Set([...changed.indices.filter(index => index < count), ...Array.from({ length: head.messageCount - count }, (_, offset) => count + offset)])].sort((a, b) => a - b)
    const rows = indices.length ? await chats.rowsAt(chat.id, saved.beforeRevision, indices) : { chat: head.chat, denseMessages: true }
    if (!rows?.denseMessages) return undefined
    const changes = []
    const restoredRows = indices.map((index, offset) => [index, rows.chat.messages[offset]])
    for (const [index, row] of restoredRows) if (index < count) changes.push({ op: 'set', path: ['messages', index], value: row })
    const appended = restoredRows.filter(([index]) => index >= count).map(([, row]) => row)
    if (appended.length) changes.push({ op: 'splice', path: ['messages'], index: count, deleteCount: 0, items: appended })
    const { messages: _rows, ...header } = head.chat
    return { header: { ...header, messages: [] }, changes, count: head.messageCount }
  }

  async function finishRollback({ card, removedUserText, removedAssistantText, ...input }) {
    const projected = await projectRollback(input)
    const result = await view(projected.chat, card)
    if (projected.warning !== '') result.rollbackWarning = projected.warning
    result.rolledBack = { hiddenTurn: input.rollbackSurface.turn, removedUserText, removedAssistantText }
    return result
  }

  async function undoRollback(sessionId, chatId) {
    const id = str(chatId) || (chats.stateForSession ? (await chats.stateForSession(sessionId))?.id : '')
    // Recent floors carry the undo point; old saves and legacy points read everything.
    let chat = id && chats.readRecent ? await chats.readRecent(id) : undefined
    const bounded = chat?.rollbackUndo?.version === 1 && chat.rollbackUndo.before === undefined
      && [chats.patch, chats.changedSince, chats.rowsAt].every(fn => typeof fn === 'function') ? await undoPoint(chat, chat.rollbackUndo) : undefined
    if (!bounded) chat = str(chatId) === '' ? await chatForSession(sessionId) : await readChat(chatId)
    if (!chat || pendingRollbacks.has(chat.id)) throw new Error('没有可撤销的回退，或正在处理回退')
    pendingRollbacks.add(chat.id)
    const handles = []
    const changed = []
    let committed = false
    try {
      const chatOnlyUndo = isChatBackedPlay(chat)
      let agent = sessions.get(chat.sessionId)
      let session = agent?.session || sessions.getSession?.(chat.sessionId)
      if (!chatOnlyUndo && (sessions.acquire || (!session && typeof sessions.resume === 'function'))) {
        const handle = await (sessions.acquire || sessions.resume)(chat.sessionId)
        handles.push(handle)
        agent = handle.agent
        session = agent?.session
      }
      const undoAllowed = chatOnlyUndo ? canUndoRollbackForChat(chat) : canUndoRollback(chat, session)
      if (agent?.phase?.kind === 'running' || !undoAllowed) throw new Error('撤销回退已失效：对话已有新操作，请刷新页面')
      const saved = chat.rollbackUndo
      const before = bounded ? bounded.header : saved.before || await readChatRevision(chat.id, saved.beforeRevision)
      if (!before || before.id !== chat.id) throw new Error('找不到回退前的恢复点')
      const targets = chatOnlyUndo ? [] : [{ session, saved: saved.foreground }]
      for (const checkpoint of saved.background || []) {
        let worker = sessions.get(checkpoint.sessionId)
        let background = worker?.session || sessions.getSession?.(checkpoint.sessionId)
        if (acquireBackgroundSession || (!background && sessions.resume)) {
          const handle = await (acquireBackgroundSession || sessions.resume)(checkpoint.sessionId)
          handles.push(handle); worker = handle.agent; background = worker?.session
        }
        if (!background || worker?.phase?.kind === 'running' || !unchangedSinceRollback(background, checkpoint.afterCount, checkpoint.formatVersion || 3)) throw new Error('后台上下文已有变化，不能撤销回退')
        targets.push({ session: background, saved: checkpoint })
      }
      // 游玩模式撤销回退只恢复权威 Chat（及仍挂接原生 surface 的后台 Agent），不再改写前台 surface。
      if (!chatOnlyUndo) {
        try { preflightSurfaceRestore(session, saved.foreground.nodes, saved.foreground.formatVersion || 3) }
        catch (error) { throw error }
      }
      for (const target of targets) if (target.session !== session) preflightSurfaceRestore(target.session, target.saved.nodes, target.saved.formatVersion || 3)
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
          if (target) Object.assign(participant, { status: 'current', syncedRevision: result.timeline.revision,
            boundary: target.session.surface.nodes.at(-1) ?? -1, formatVersion: 4, rewindTo: null })
        }
        return result
      }
      let restored
      if (bounded) {
        // Same story intent on the header; the rows the rollback replaced or
        // dropped come back from the undo point's revision. Any concurrent change
        // fails the revision check, as the complete path's snapshot check would.
        const { messages: _rows, ...header } = chat
        const result = undo({ ...header, messages: [] })
        const changes = diffJson({ ...header, messages: [] }, result).filter(change => !['_storageRevision', 'updatedAt'].includes(change.path[0]))
        if (changes.some(change => change.path[0] === 'messages' || change.path[0] === 'id')) throw new Error('找不到回退前的恢复点')
        changes.push(...bounded.changes)
        let head = await chats.patch(chat.id, chat._storageRevision, changes, { source: 'rollback.undo' })
        if (!head) {
          // CAS 落空只说明存储计数动了：结算、显示捕获、世界书同步都会推进它。
          // 重读一次，确认没有行被改、这次撤销点也没被花掉，才按新 revision 重放
          // 同一份补丁（补丁是 journal 操作，只碰表头与被回退的行，重放安全）；
          // 撤销点已花（rollbackUndo 没了或换了 id）就绝不把正文再写一遍。
          const latest = await chats.readRecent(chat.id)
          const moved = await chats.changedSince(chat.id, chat._storageRevision)
          if (!latest || !moved || moved.indices.length !== 0
            || latest.rollbackUndo?.id !== chat.rollbackUndo?.id
            || latest.timeline?.branchId !== chat.timeline?.branchId
            || Number(latest.timeline?.revision) !== Number(chat.timeline?.revision)
            || latest.messages.length !== chat.messages.length) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
          head = await chats.patch(chat.id, moved.revision, changes, { source: 'rollback.undo' })
        }
        if (!head) throw new Error('回退期间聊天已被其他操作修改，请刷新后重试')
        restored = { ...result, ...head, messages: createScopedMessages(bounded.count) }
      } else {
        restored = await updateChat(chat.id, current => {
          assertRollbackSnapshot(current, chat)
          return undo(current)
        }, { source: 'rollback.undo' })
      }
      committed = true
      const result = await view(restored, await readChatCard(restored))
      result.undoneRollback = { turn: saved.turn }
      return result
    } catch (error) {
      if (committed) throw new Error('已撤销回退，但界面刷新失败：' + str(error?.message || error), { cause: error })
      // A rejected Chat write must not leave the model on the restored branch.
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

  return Object.freeze({ regenerate, regenerateWithProvider, recover: regenerationRecovery.recover, rollback: rollbackTurn, rollbackTo: rollbackToTurn, interrupt: interruptTurn, undoRollback })
}
