import { randomUUID, createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { computeSceneTarget } from './scene-illustration.js'
import { createDetachedSessionPreview, sessionEvents, sessionScanState } from './session-events.js'
import { isNewPlayerInput } from './session-turn-input.js'
import { regenerationProjection, applyRegenerationProjection, failedTurnReplayAvailability, surfaceTurnOfSeq } from './rollback-surface.js'
import { assertPluginRegenerationTarget } from './last-round-replacement.js'
import { plainReplyProse, replyProse } from './reply-prose.js'
import { bodyRegenerationVariableSource, lastTavernHelperVariables } from './tavern-helper-context.js'
import { consumeScriptPrompts } from './tavern-script-prompts.js'
import { compactionBeforeBodyReplacement, findBodyRegenerationFrame } from './body-regeneration-materials.js'
import { untilAborted } from './plugin-callback.js'
import { projectPlayerContent } from './player-input-content.js'
import { restoreDiscardedRegeneration } from './regeneration-discard.js'
import { commitRegeneratedRound } from './regenerated-round.js'
import { frameUserInput } from './agent-input-frame.js'

const text = value => typeof value === 'string' ? value : ''
const clone = value => value === undefined ? undefined : structuredClone(value)
const error = (code, message) => Object.assign(new Error(message), { code })
const INPUT_STATE_FIELDS = ['macroState', 'variables', 'tavernHelperScriptVariables', 'tavernScriptPrompts',
  'promptTemplateInput', 'runtimeInputs', 'scriptState', 'preparedWorldBookContext', 'preparedWorldBook',
  'worldBookReads', 'worldBookVirtualState', 'worldBookRandomState', 'promptTemplateInitialVariables']

function pendingSettlement(chat) {
  const operations = Object.values(chat?.timeline?.operations || {})
  const body = operations.filter(operation => operation.kind === 'body' && operation.status === 'completed'
    && operation.committedBranchId === chat.timeline.branchId)
    .sort((left, right) => Number(right.committedRevision) - Number(left.committedRevision))[0]
  return Boolean(body && body.background?.role === 'settlement' && ['pending', 'running'].includes(body.background.phase))
}

// Background settlement, candidates and world bookkeeping rewrite these four on
// their own schedule. While a regeneration is generating they must not cancel it;
// they only have to be kept out of the commit's write-back.
const BACKGROUND_WRITE_KEYS = ['macroState', 'variables', 'posture', 'scriptState']

/**
 * A provider only supplies a candidate. The old prose is discarded with the
 * durable busy marker; retry material stays outside visible story rows. The
 * checkpoint rollback, replacement and new body checkpoint commit after validation.
 */
export function createPluginBodyRegeneration(deps) {
  const { chats, sessions, timeline, queueSettlement, finishRegeneratedRound, cancelSettlement,
    sessionPatch, readRegenerationMaterials, prepareRegenerationReply, prepareRegenerationFrame, notifyRegeneration,
    recovery, acquireAgent, pendingRegenerations, pendingRollbacks, selectTarget } = deps

  return async function regenerateWithProvider({ gameId, sessionId = gameId, turn, textVersion, expectedReply, generate, prepare, providerId, hostRegex = false, validateProvider, guidance = '', signal, onPhase } = {}) {
    if (typeof generate !== 'function') throw new TypeError('generate 必须是函数')
    if (typeof readRegenerationMaterials !== 'function') throw new Error('当前宿主未提供正文重生成材料接口')
    if (sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
    signal?.throwIfAborted()
    let original = await chats.forSession(sessionId)
    if (!original || !['story', 'script'].includes(original.mode || 'story')) throw new Error('请先打开游玩对话')
    const chatId = original.id
    if (pendingRegenerations.has(chatId) || pendingRollbacks.has(chatId)) throw error('TAVERN_PLUGIN_BUSY', '当前对话正在重新生成或回退')
    await recovery.recover(chatId)
    if (pendingRegenerations.has(chatId) || pendingRollbacks.has(chatId)) throw error('TAVERN_PLUGIN_BUSY', '当前对话正在重新生成或回退')
    pendingRegenerations.add(chatId)
    const operationId = randomUUID()
    let committed = false, startedAttempt, interruptedSettlement = null, handle
    const phase = async value => { try { if (typeof onPhase === 'function') await onPhase(value) } catch { /* Observers never change commit semantics. */ } }
    try {
      handle = await acquireAgent(sessionId)
      const agent = handle.agent
      if (!agent?.session) throw new Error('无法访问当前 DSH 会话')
      if (agent.phase?.kind === 'running') throw error('TAVERN_PLUGIN_BUSY', '前台正在生成，请先停止')
      original = await chats.read(chatId)
      if (!original || original.regenInProgress) throw error('TAVERN_PLUGIN_BUSY', '当前对话正忙')
      assertPluginRegenerationTarget(original, expectedReply)
      const shouldResumeSettlement = typeof cancelSettlement === 'function' && pendingSettlement(original)
      if (typeof cancelSettlement === 'function') await cancelSettlement(chatId)
      original = restoreDiscardedRegeneration(await chats.read(chatId))
      if (shouldResumeSettlement && pendingSettlement(original)) interruptedSettlement = {
        chat: clone(original), session: agent.session, eventCount: sessionEvents(agent.session).length
      }
      signal?.throwIfAborted()
      if (!original || original.regenInProgress || agent.phase?.kind === 'running') throw error('TAVERN_PLUGIN_BUSY', '当前对话正忙')
      assertPluginRegenerationTarget(original, expectedReply)
      const session = agent.session
      const failed = failedTurnReplayAvailability({ events: sessionEvents(session), nodes: session.surface?.nodes || [], cleared: original.suppressedDshTurns || [] }).target
      const failedMode = Boolean(failed && !original.messages?.some(row => row?.role === 'assistant' && Number(row.turn) === failed.turn))
      const target = failedMode ? { oldAssistantIndex: null, oldTurn: failed.turn,
        oldSource: { kind: 'model', provider: 'dsh-tavern', model: 'plugin-regeneration' } } : await selectTarget(original, session)
      const { oldAssistantIndex: index, oldTurn, oldSeq, oldSource, saveOnly = false } = target
      if (expectedReply && (failedMode || Number(oldTurn) !== expectedReply.turn)) {
        throw error('TAVERN_PLUGIN_TURN_UNAVAILABLE', '当前没有可重新生成的最新正文')
      }
      const inputIndex = failedMode ? -1 : Number.isSafeInteger(target.inputIndex) ? target.inputIndex : index - 1
      const inputRow = !failedMode && inputIndex >= 0 ? original.messages[inputIndex] : null
      const targetRow = index === null ? null : original.messages[index]
      // 消息面上没有这一轮的正文（旧正文节点已经不在，或者这轮从未落地）：没有可替换
      // 的对象，这一轮改成“补写”，和失败轮一样走 append。
      const appendRound = failedMode || saveOnly || oldSeq == null
      const targetSource = oldSource || { kind: 'model', provider: 'dsh-tavern', model: 'plugin-regeneration' }
      const candidateInputSeq = Number(targetRow?.nativeAnchor?.input ?? inputRow?.nativeAnchor?.input)
      const inputSeq = saveOnly && Number.isSafeInteger(candidateInputSeq) && candidateInputSeq >= 0 &&
        (session.surface?.nodes || []).some(seq => Number(seq) === candidateInputSeq) &&
        sessionEvents(session).some(event => Number(event.seq) === candidateInputSeq && event.type === 'user/message')
        ? candidateInputSeq : undefined
      if (turn !== undefined && Number(turn) !== Number(oldTurn)) throw error('TAVERN_PLUGIN_STALE_VERSION', '只能重新生成当前最新一轮正文')
      const version = failedMode ? null : computeSceneTarget(original, oldTurn).key
      if (!failedMode && textVersion !== undefined && textVersion !== version) throw error('TAVERN_PLUGIN_STALE_VERSION', '正文版本已经变化')
      const failedOperation = failedMode ? Object.values(original.timeline?.operations || {}).reverse().find(item => item.kind === 'body' && Number(item.turn) === oldTurn) : null
      const checkpoint = failedMode ? failedOperation && { turn: oldTurn, beforeRevision: failedOperation.beforeRevision, participants: failedOperation.beforeParticipants }
        : timeline.inspect({ chat: original }).checkpointCount ? original.timeline?.checkpoints?.at(-1) : null
      if (!checkpoint || Number(checkpoint.turn) !== Number(oldTurn)) throw error('TAVERN_PLUGIN_MATERIALS_UNAVAILABLE', '找不到本轮开始前的可靠状态快照')
      const beforeChat = checkpoint.before !== undefined ? { ...clone(original), ...clone(checkpoint.before) }
        : checkpoint.beforeRevision > 0
          ? await chats.readRevision(chatId, checkpoint.beforeRevision).catch(cause => {
              if (cause?.code === 'DSH_TAVERN_REVISION_NOT_FOUND') return undefined
              throw cause
            })
          : undefined
      if (!beforeChat || beforeChat.id !== chatId) throw error('TAVERN_PLUGIN_MATERIALS_UNAVAILABLE', '本轮起点快照已不可读取')
      const card = await chats.readCard(original)
      if (!card) throw new Error('人物卡不可读取')
      if (failedMode && failed.inputAttachments?.length || inputRow?.inputAttachments?.length) throw error('TAVERN_PLUGIN_INPUT_UNSUPPORTED', '插件正文生成目前只支持文本输入')
      let frame = findBodyRegenerationFrame(original, oldTurn)
      const officialReplacement = !failedMode && original.mvu?.enabled && original.mvu.owner === 'official'
      const regenerationChat = officialReplacement
        ? bodyRegenerationVariableSource(original, index, beforeChat, inputIndex)
        : undefined
      const messageVariablesBefore = regenerationChat && lastTavernHelperVariables(regenerationChat.messages, regenerationChat.variables)
      const editedInput = inputRow?.bodyEdit?.role === 'user' && text(inputRow.text) !== frameUserInput(frame).sourceText
      // A frame frozen by the old native preview can contain rendered text from the replaced swipe.
      const legacyNativeFrame = !frame?.source?.regenerationMaterials?.targetBefore &&
        (original.regeneratedDshTurns?.[String(oldTurn)] || (targetRow?.swipes?.length > 1 && !targetRow.bodyRegenerationProcessed))
      if (officialReplacement && frame && (legacyNativeFrame || editedInput)) {
        if (!prepareRegenerationFrame) throw error("TAVERN_PLUGIN_MATERIALS_UNAVAILABLE", "无法从目标前状态重建正文材料")
        const userText = inputRow ? text(inputRow.bodyEdit?.role === 'user' ? inputRow.text : inputRow.templateInputSource ?? inputRow.sourceText ?? inputRow.text) : ""
        const refreshed = await prepareRegenerationFrame({ sessionId, storyTurn: oldTurn, turn: oldTurn,
          requestId: 'regeneration:' + operationId, regenerationChat, userText, signal })
        if (refreshed?.frame?.kind !== 'foreground') throw error("TAVERN_PLUGIN_MATERIALS_UNAVAILABLE", "无法从目标前状态重建正文材料")
        frame = refreshed.frame
      }
      if (!frame?.source?.regenerationState && ((original.mode || 'story') === 'script'
        || /{{|<%/.test(frameUserInput(frame).sourceText) || frameUserInput(frame).sourceText !== frameUserInput(frame).projectedText
        || inputRow?.templateInputSource)) {
        throw error('TAVERN_PLUGIN_MATERIALS_UNAVAILABLE', '这条旧存档缺少本轮输入处理后的快照，无法安全重生成')
      }
      const failedInput = failedMode ? text(original.userInputEdits?.[String(oldTurn)]?.text) || failed.userText : ''
      let materials = await readRegenerationMaterials({ chat: original, beforeChat, card, turn: oldTurn, assistantIndex: index, inputIndex, operationId, frame,
        ...(officialReplacement ? { messageVariablesBefore: messageVariablesBefore ?? null } : {}),
        ...(failedMode ? { kind: 'failed', targetInput: { raw: failedInput } } : {}) })
      materials = { ...materials, guidance: String(guidance).trim(), outputProcessing: { hostRegex } }
      delete materials.digest
      materials.digest = createHash('sha256').update(JSON.stringify(materials)).digest('hex')
      if (failedMode && textVersion !== undefined && textVersion !== materials.target?.textVersion) throw error('TAVERN_PLUGIN_STALE_VERSION', '失败输入版本已经变化')
      const bodyTurn = failedMode ? sessionScanState(session).lastTurn + 1 : oldTurn
      signal?.throwIfAborted()
      // Validate native replacement support before a paid request, on an isolated session.
      const projectionData = { turn: bodyTurn, step: 1, message: { id: 'tavern-plugin-regen:' + operationId, role: 'assistant',
        content: [{ type: 'text', text: failedMode || saveOnly ? '待生成正文' : text(original.messages[index].text) }],
        source: { ...targetSource, tavernStoryTurn: bodyTurn } } }
      const projection = failedMode ? { kind: 'append-round', failedTurn: oldTurn, storyTurn: bodyTurn, data: projectionData,
        input: { id: 'tavern-plugin-regen-input:' + operationId, role: 'user', content: projectPlayerContent(failed.inputAttachments, failedInput), source: { kind: 'user' } } }
        : saveOnly ? { kind: 'append-round', storyTurn: bodyTurn, data: projectionData, ...(inputSeq !== undefined ? { inputSeq } : {}) }
        : regenerationProjection({ start: oldSeq, end: oldSeq, shadowedSeqs: [oldSeq] }, projectionData, operationId)
      const preview = createDetachedSessionPreview(session)
      if (preview) applyRegenerationProjection(preview, projection)
      const eventStart = sessionEvents(session).length
      // The old prose is removed with the busy marker. Only an empty streaming
      // placeholder remains until the validated replacement commits.
      const replacingTurn = appendRound ? null : surfaceTurnOfSeq(sessionEvents(session), oldSeq)
      const attempt = recovery.attempt({
        originalChat: original, session, sessionId, operationId, eventStart, replacingTurn,
        assistantIndex: failedMode ? null : index, inputIndex, provider: true
      })
      const { targetMessageUid: replacedUid } = attempt
      await attempt.begin(current => {
        assertPluginRegenerationTarget(current, expectedReply)
        if (agent.phase?.kind === 'running' || current.regenInProgress) throw error('TAVERN_PLUGIN_BUSY', '当前对话正忙')
      })
      startedAttempt = attempt
      await phase('generating')
      signal?.throwIfAborted()
      // A candidate produced before target scoping may already embed the old state.
      const fingerprint = createHash('sha256').update(JSON.stringify({
        ...(officialReplacement ? { targetBefore: true } : {}), ...materials, digest: undefined, modelHistory: undefined,
        outputProcessing: hostRegex ? materials.outputProcessing : undefined,
        target: { ...materials.target, operationId: undefined }, providerId })).digest('hex')
      const reusable = original.bodyGenerationCandidate?.fingerprint === fingerprint && original.bodyGenerationCandidate?.providerId === providerId
        ? original.bodyGenerationCandidate : null
      const snapshot = reusable?.snapshot || await prepare?.({ gameId: sessionId, reason: failedMode ? 'retry' : 'regenerate', signal })
      await attempt.updatePrepared('config', marker => {
        marker.generation = { provider: providerId, snapshot: clone(snapshot), materialsDigest: materials.digest, status: 'running' }
      })
      const generation = Promise.resolve().then(() => reusable ? { text: reusable.text, regexScripts: reusable.regexScripts, projectionWarning: reusable.projectionWarning } : generate({ materials: clone(materials), snapshot, signal }))
      const candidate = await (signal ? untilAborted(generation, signal) : generation)
      signal?.throwIfAborted()
      const body = typeof candidate === 'string' ? candidate : candidate?.text
      if (typeof body !== 'string' || !body.trim() || body.length > 200000) throw error('TAVERN_PLUGIN_INVALID_BODY', '插件必须返回非空正文，且不能超过 200000 字符')
      await validateProvider?.()
      await attempt.updatePrepared('candidate', marker => {
        signal?.throwIfAborted()
        marker.candidate = { fingerprint, providerId, snapshot: clone(snapshot), text: body,
          ...(candidate?.regexScripts !== undefined ? { regexScripts: clone(candidate.regexScripts) } : {}),
          ...(candidate?.projectionWarning ? { projectionWarning: candidate.projectionWarning } : {}) }
      })
      await phase('validating')
      signal?.throwIfAborted()
      // Input macros and template side effects have already run in the original
      // preparation. Restore their frozen result; never replay historical scripts.
      let draft = timeline.apply({ chat: original, intent: failedMode ? { kind: 'replacement.abort', restoreChat: beforeChat }
        : { kind: 'turn.rollback', turn: oldTurn, beforeChat } }).chat
      const inputState = frame?.source?.regenerationState
      if (inputState?.version === 1) {
        for (const key of INPUT_STATE_FIELDS) {
          if (Object.hasOwn(inputState, key)) draft[key] = clone(inputState[key])
          else delete draft[key]
        }
        consumeScriptPrompts(draft)
        delete draft.ledgerInjection
      }
      const projected = typeof prepareRegenerationReply === 'function'
        ? await prepareRegenerationReply({ chat: draft, card, turn: bodyTurn, text: body, hostRegex, regexChat: original, pluginRegexScripts: candidate?.regexScripts, projectionWarning: candidate?.projectionWarning }) : null
      const prose = projected ? replyProse(projected.sourceText ?? body, projected) : plainReplyProse(body)
      if (!text(prose.text).trim()) throw error('TAVERN_PLUGIN_INVALID_BODY', '插件正文处理后为空')
      const originalUser = failedMode ? { role: 'user', text: failedInput, native: true,
        ...(failed.inputAttachments?.length ? { inputAttachments: clone(failed.inputAttachments) } : {}) }
        : inputRow ? clone(inputRow) : null
      const priorOriginalMessages = !failedMode && index >= 0 ? original.messages.slice(0, index) : []
      const hasPriorStub = priorOriginalMessages.some(row => !row || row.stub === true)
      const beforeMessages = !hasPriorStub && priorOriginalMessages.length > 0 ? priorOriginalMessages : beforeChat.messages
      const previousVariables = officialReplacement ? messageVariablesBefore
        : lastTavernHelperVariables(originalUser ? [originalUser] : []) ?? lastTavernHelperVariables(beforeMessages)
      const oldRow = failedMode ? {} : original.messages[index]
      const row = { role: 'assistant', ...prose, native: true, turn: bodyTurn, ts: Date.now(), swipeId: 0, bodyRegenerationProcessed: true,
        ...(failedMode ? { messageUid: operationId } : {}),
        ...(hostRegex ? { bodyHostRegexApplied: true } : {}),
        ...(candidate?.regexScripts !== undefined || candidate?.projectionWarning ? { bodyPluginProjection: true } : {}),
        swipes: [prose.projectionText], ...(oldRow.nativeAnchor ? { nativeAnchor: clone(oldRow.nativeAnchor) } : {}),
        ...(oldRow.stagePageVersion ? { stagePageVersion: oldRow.stagePageVersion } : {}) }
      if (previousVariables !== undefined) row.variables = [clone(previousVariables)]
      if (draft.mvu?.enabled && draft.mvu.owner === 'official') {
        row.variables = [clone(previousVariables || {})]
        row.mvu = { pending: true, modified: false, diagnostics: [], events: [] }
      }
      // Script progression has already been prepared with this exact input.
      if ((draft.mode || 'story') === 'script') {
        const script = await deps.scripts.read(draft.cardPath)
        if (!script) throw new Error('剧本文件不可读取')
        const progressed = deps.scripts.continuity.transition({ script, state: draft.scriptState,
          event: { kind: 'commit', userText: text(originalUser?.text), nativeTurn: failedMode ? oldTurn : bodyTurn } })
        draft.scriptState = progressed.state
      }
      const baseline = {
        revision: checkpoint.beforeRevision || 0,
        participants: checkpoint.participants || beforeChat.timeline?.participants || {},
        checkpointBefore: checkpoint.before
      }
      // A failed attempt can leave its input as the last row. Only append that input if it is missing.
      const tail = Array.isArray(original.messages) ? original.messages.at(-1) : null
      const tailIsInput = tail?.role === 'user' && text(tail.text) === text(failedInput)
      const replacement = failedMode
        ? { appendMessages: clone(original.messages).concat(tailIsInput ? [row] : [originalUser, row]) }
        : { originalChat: original, row, assistantIndex: index, inputIndex, messageUid: replacedUid, dropNativeAnchor: saveOnly, guidance }
      draft = commitRegeneratedRound({
        timeline, chat: draft, turn: bodyTurn, userText: text(originalUser?.text), baseline,
        frame: frame ? clone(frame) : null, frameTurn: failedMode ? bodyTurn : undefined, replacement,
        projectionWarnings: prose.projectionWarnings,
        conflict: () => error('TAVERN_PLUGIN_STALE_VERSION', '正文提交条件已失效')
      }).chat
      if (failedMode) {
        draft.suppressedDshTurns = [...new Set([...(original.suppressedDshTurns || []), oldTurn])].sort((a, b) => a - b)
        draft.nativeCommits = { ...draft.nativeCommits, [String(bodyTurn)]: { turn: bodyTurn, userText: failedInput, committedAt: Date.now() } }
        if (draft.userInputEdits?.[String(oldTurn)]) { draft.userInputEdits = { ...draft.userInputEdits }; delete draft.userInputEdits[String(oldTurn)] }
      }
      projection.data.message.content = [{ type: 'text', text: prose.text }]
      signal?.throwIfAborted()
      const saved = await attempt.commit({
        projection,
        validate: validateProvider,
        apply(current) {
          signal?.throwIfAborted()
          if (agent.phase?.kind === 'running') throw error('TAVERN_PLUGIN_STALE_VERSION', '前台已开始新一轮')
          // Background context can grow while the provider runs. Only a new
          // player input or missing target invalidates the native projection.
          if (playerInputSince(session, eventStart) || (!appendRound && !bodyStillOnSurface(session, oldSeq, oldTurn))) throw error('TAVERN_PLUGIN_STALE_VERSION', '模型会话已经变化')
          if (!failedMode && current.compaction) {
            const compaction = compactionBeforeBodyReplacement({ ...original, compaction: current.compaction }, oldTurn, index, inputIndex)
            if (compaction) current.compaction = compaction
            else delete current.compaction
          }
          for (const key of ['messages', 'timeline', 'foregroundFrames', ...INPUT_STATE_FIELDS, 'posture', 'ledger', 'candidates',
            'settleStatus', 'settleError', 'lastSettle', 'foregroundError', 'presentationWarnings', 'candidateAgent',
            ...(failedMode ? ['suppressedDshTurns', 'nativeCommits', 'userInputEdits'] : [])]) {
            // The detached draft is stale for fields advanced by background work.
            if (BACKGROUND_WRITE_KEYS.includes(key) && !isDeepStrictEqual(current[key], original[key])) continue
            if (Object.hasOwn(draft, key)) current[key] = clone(draft[key])
            else delete current[key]
          }
        }
      })
      committed = true
      const committedVersion = computeSceneTarget(saved, bodyTurn).key
      await phase('committed')
      const latest = await finishRegeneratedRound({
        attempt, committed: saved, notify: () => notifyRegeneration?.(sessionId, { turn: bodyTurn }),
        beforeSettlement: () => phase('settling'),
        failureSource: 'settlement.plugin-regen-failed', failureMessage: cause => String(cause?.message || cause)
      })
      return { gameId: sessionId, turn: bodyTurn, textVersion: committedVersion,
        text: prose.text, settlement: latest.settleStatus, ...(latest.settleError ? { settlementError: latest.settleError } : {}) }
    } catch (cause) {
      if (!committed) await startedAttempt?.abandon()
      // A rejected candidate must not leave the old body's interrupted
      // settlement holding a permanent running slot. Never recover unrelated
      // tasks or resume after a user edit, stop, new turn or branch change.
      if (!committed && interruptedSettlement) {
        try {
          const base = interruptedSettlement.chat
          let resume = false
          await chats.update(chatId, current => {
            if (!current || current.regenInProgress || sessions.get(sessionId)?.phase?.kind === 'running'
              || sessionEvents(interruptedSettlement.session).length !== interruptedSettlement.eventCount
              || !isDeepStrictEqual(current.timeline, base.timeline)
              || !isDeepStrictEqual(current.messages, base.messages)
              || [...INPUT_STATE_FIELDS, 'posture', 'settleStatus', 'settleError'].some(key => !isDeepStrictEqual(current[key], base[key]))) return current
            let next = current
            for (const operation of Object.values(base.timeline.operations || {})) {
              if (operation.kind !== 'agent' || operation.role !== 'settlement' || operation.status !== 'running') continue
              next = timeline.complete({ chat: next, operationId: operation.id, basedOn: operation.basedOn,
                outcome: { status: 'failed', stateChanged: false } }).chat
            }
            next.settleStatus = 'pending'
            next.settleError = null
            resume = true
            return next
          }, { source: 'settlement.plugin-regen-resume' })
          if (resume) void Promise.resolve(queueSettlement(chatId)).catch(failure =>
            console.warn('dsh-tavern: 原正文后台结算恢复失败:', String(failure?.message || failure)))
        } catch (failure) {
          console.warn('dsh-tavern: 原正文后台结算恢复失败:', String(failure?.message || failure))
        }
      }
      throw cause
    } finally {
      try { await handle?.dispose() }
      catch (error) { console.warn('dsh-tavern: 释放插件重新生成会话句柄失败:', sessionId, String(error?.message || error)) }
      finally { pendingRegenerations.delete(chatId) }
    }
  }
}

// The session grows while a provider streams (context frames, tool results). Only a
// new player input means the round this generation belongs to is gone.
function playerInputSince(session, eventStart) {
  return sessionEvents(session).slice(eventStart).some(event => isNewPlayerInput(event))
}

// 被替换的那一行可能已经被投影/修复换了 seq：认轮，不认 seq。
function bodyStillOnSurface(session, oldSeq, oldTurn) {
  const nodes = session.surface?.nodes || []
  if (nodes.includes(oldSeq)) return true
  const events = sessionEvents(session)
  return nodes.some(seq => {
    const event = events.find(item => Number(item.seq) === Number(seq))
    if (!event || event.type !== 'assistant/message') return false
    const declared = Number(event.data?.message?.source?.tavernStoryTurn)
    return Number(event.data?.turn) === Number(oldTurn) || (Number.isSafeInteger(oldTurn) && oldTurn > 0 && declared === Number(oldTurn))
  })
}
