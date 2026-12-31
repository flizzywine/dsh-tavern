import { preservePlayerInboxOnDispose } from '../host/agent-inbox.js'
import { virtualWorldbookRestoreRefs } from '../domain/worldbook-virtual-surface.js'
import { isWorldbookSkillNotice } from '../domain/worldbook-skill-changes.js'
import { worldbookContextDelta } from '../domain/worldbook-context-delta.js'
import { isContextOverflow, normalizeProviderOverflow, requestFailureOf } from '../domain/provider-overflow.js'
import { synchronizeBodyEdits } from '../domain/body-editor.js'
import { randomUUID } from 'node:crypto'
import { promptSection } from '../domain/prompt-section.js'
import { lastRoundVariableChanges } from '../domain/foreground-variable-changes.js'
import { synchronizeTemplateHistory } from '../domain/template-history.js'
import { isWritingHostReminder } from '../domain/writing-system-reminders.js'
import { isTimeContextMessage } from '../domain/message-source.js'
import { blockedTurnRepairIds } from '../domain/turn-repair-inputs.js'
import { isTurnInput } from '../domain/session-turn-input.js'
import { isPlayMode } from '../domain/play-request-policy.js'
import { isPreviewHost } from '../domain/host-compatibility.js'

// Appended once at the start of a reply, so it joins the history after the cached prefix.
export function appendVariableChanges({ chat, payload, decision, foregroundPolicy = null }) {
  if (!chat || decision.kind !== 'enter' || Number(payload.step) !== 1) return decision
  // The frozen regeneration frame already contains the target round's input
  // state. Live post-round variable changes belong to the old body, not this try.
  if (chat.regenInProgress === true || chat.regenRecovery?.candidateFrame?.kind === 'foreground') return decision
  if (decision.messages.some(message => message.source?.form === 'variable-changes')) return decision
  const text = lastRoundVariableChanges(chat, foregroundPolicy)
  if (!text) return decision
  return { ...decision, messages: [...decision.messages, { id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'plugin:dsh-tavern', form: 'variable-changes' } }] }
}

export async function appendWorldbookRecovery({ chat, payload, decision, project }) {
  if (!chat || !['story', 'script'].includes(chat.mode || 'story') || chat.requestMode === 'sillytavern' || decision.kind !== 'enter' || !project) return decision
  const state = chat.worldBookVirtualState
  const refs = virtualWorldbookRestoreRefs(payload.agent.session, state, decision.messages)
  if (!refs.length) return decision
  const projected = await project(chat, { restoreRefs: refs })
  const text = projected?.snapshots
  if (!text) return decision
  const texts = Object.fromEntries(refs.map(ref => [ref, state.entries[ref]?.contextText ?? state.entries[ref]?.text])
    .filter(([, body]) => body && text.includes(body)))
  const marker = { scope: state.scope, entries: Object.fromEntries(Object.keys(texts).map(ref => [ref, state.entries[ref].renderHash])), texts }
  // Missing chains get a full baseline, appended after pending input; never edit system/history.
  const full = worldbookContextDelta(null, marker, text)
  return { ...decision, messages: [...decision.messages, { id: randomUUID(), role: 'user',
    content: [{ type: 'text', text: promptSection('lorebook_restore', full.text) }],
    source: { kind: 'plugin:dsh-tavern', form: 'worldbook-recovery', virtualWorldbook: marker, worldbookEntrySnapshots: full.records } }] }
}

export function registerRequestHooks({
  backgroundAgentRunner,
  gameModes,
  cardMemory,
  workbenchTaskForChat,
  projectWorldbookRecovery,
  chatForSession,
  chatHeaderForSession = chatForSession,
  chatOverflowCompaction,
  ctx,
  foregroundStrategies,
  hostCompatibility,
  mvuForegroundPolicyFor,
  openingRequest,
  persistClearedBodyEdits,
  requestCoordinates,
  requestIdForMessages,
  requestPerformance,
  sessionStore,
  tavernRetryLimiter,
}) {
  ctx.on('agent/request', async function (payload, next) {
    const sessionId = payload.agent && payload.agent.session ? payload.agent.session.id : ''
    if (sessionId !== '') requestCoordinates.set(sessionId, { turn: payload.turn, step: payload.step })
    if (!requestPerformance || sessionId === '' || backgroundAgentRunner.owns(sessionId)) return await next()
    return await requestPerformance.run('generateRequest', sessionId, () => next())
  })

  // The supported host lines dispatch different terminal events. Use only the
  // native event to avoid running the same recovery twice on bridged hosts.
  const preview = isPreviewHost(hostCompatibility)
  const finishEvents = hostCompatibility
    ? [preview ? 'agent/request-finish' : 'agent/request-error']
    : ['agent/request-finish', 'agent/request-error']
  // 前台 story/script 上下文溢出时，在 Chat 侧直接执行强制压缩并触发重试，
  // 不依赖 DSH 宿主检查 session.surface.replaceGeneration。
  if (typeof chatOverflowCompaction === 'function') {
    const overflowAttempts = new Map()
    const handleOverflow = async function (payload, next) {
      const sessionId = payload?.agent?.session?.id
      const failure = requestFailureOf(payload)
      if (!sessionId || backgroundAgentRunner.owns(sessionId) || !isContextOverflow(failure)) return await next()
      if (payload?.signal?.aborted) return undefined
      const head = await chatHeaderForSession(sessionId, ['mode'])
      if (payload?.signal?.aborted) return undefined
      if (!head || !isPlayMode(head.mode)) return await next()
      const key = `${sessionId}:${Number(payload.turn) || 0}`
      const used = overflowAttempts.get(key) || 0
      if (used >= (preview ? 1 : 2)) return preview ? undefined : await next()
      overflowAttempts.set(key, used + 1)
      if (overflowAttempts.size > 64) overflowAttempts.delete(overflowAttempts.keys().next().value)
      try {
        const result = await chatOverflowCompaction(sessionId, { agent: payload.agent, signal: payload.signal })
        if (payload?.signal?.aborted) return undefined
        if (result?.changed) return { kind: 'retry' }
      } catch (error) {
        console.warn('dsh-tavern: Chat 侧溢出强制压缩失败', sessionId, error?.message || error)
      }
      // Only this hook can acknowledge a new Chat checkpoint with a resend.
      // DSH 0.4 preview native recovery measures Session surface progress instead.
      return preview ? undefined : await next()
    }
    for (const event of finishEvents) ctx.on(event, handleOverflow, { prepend: true })
  }

  for (const event of finishEvents) ctx.on(event, tavernRetryLimiter.handle, { prepend: true })

  // DSH 0.4.0+ dsh-compaction-basic intercepts `max-tokens` (with `maxTokens !== undefined`)
  // and returns `{ kind: 'retry', beforeResend }`, discarding streamed partial prose / submit_story
  // and resending the turn. Block that resend for Tavern foreground play and background agents;
  // non-Tavern and `card` workbench sessions continue to the host handler.
  ctx.on('agent/request-finish', async function (payload, next) {
    if (payload?.reason?.kind !== 'max-tokens') return await next()
    const sessionId = payload?.agent?.session?.id
    if (!sessionId) return await next()
    if (backgroundAgentRunner.owns(sessionId)) return undefined
    const head = typeof chatHeaderForSession === 'function' ? await chatHeaderForSession(sessionId, ['mode']) : null
    if (head && isPlayMode(head.mode)) return undefined
    return await next()
  }, { prepend: true })

  // Registered last with prepend, so it runs first: the retry limiter and DSH's
  // overflow compaction both see the normalized code.
  for (const event of finishEvents) ctx.on(event, normalizeProviderOverflow, { prepend: true })

  // Native clock and Skill hooks can append messages after the Tavern decision.
  // Filter the clock before DSH commits the step to the session history.
  ctx.on('agent/pre-step', async function (payload, next) {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const sessionId = payload.agent?.session?.id
    const pureWriting = foregroundStrategies.pureWritingTurn?.(sessionId)
    const chat = decision.messages.some(isTimeContextMessage)
      ? await chatHeaderForSession(backgroundAgentRunner.requestContext?.(sessionId)?.parentSessionId || sessionId, ['mode'])
      : undefined
    const omitClock = chat && isPlayMode(chat.mode || 'story')
    if (!pureWriting && !omitClock) return decision
    return { ...decision, messages: decision.messages.filter(message =>
      !(omitClock && isTimeContextMessage(message)) && !(pureWriting && isWritingHostReminder(message))) }
  }, { prepend: true })

  const stage = (name, operation) => requestPerformance ? requestPerformance.stage(name, operation) : operation()
  const prepareStep = async function (payload, next) {
    const sessionId = payload.agent && payload.agent.session ? payload.agent.session.id : ''
    // Tavern drives only game sessions; child agents (its own background
    // agents, plugin agents, DSH subagents) never get a turn frame or status.
    // parentSession alone does not mark a child: a native fork of a game also
    // carries it, but has its own Tavern chat.
    if (backgroundAgentRunner.owns(sessionId)) return next()
    const hasParent = Boolean(payload.agent.session.header?.parentSession)
    const initialChat = (hasParent || gameModes) ? await chatHeaderForSession(sessionId, ['mode']) : null
    if (hasParent && !initialChat) return next()
    if (gameModes && ['story', 'script'].includes(initialChat?.mode) && await gameModes.active(sessionId)) throw new Error('本局由玩法插件接管，请在玩法面板中行动')
    if (Number(payload.step) === 1) await openingRequest?.beforeFirstStep(sessionId)
    let decision = await next()
    if (decision.kind === 'reject') return decision
    const chat = await stage('prep.chatRead', () => chatForSession(sessionId))
    const playChat = Boolean(chat && isPlayMode(chat.mode || 'story'))
    if (playChat) {
      preservePlayerInboxOnDispose(payload.agent)
      const blocked = blockedTurnRepairIds(chat, sessionId, payload.messages || [])
      if (blocked.size) {
        const keep = message => !blocked.has(message.id)
        const messages = payload.messages.filter(keep)
        if (!messages.some(isTurnInput)) return { kind: 'reject' }
        payload = { ...payload, messages }
        decision = { ...decision, messages: decision.messages.filter(keep) }
      }
    }
    if (chat && !playChat) await stage('prep.variables', () => synchronizeTemplateHistory(payload.agent.session, chat, session => sessionStore.flush(session)))
    if (chat && !playChat) await stage('prep.bodyEdits', () => synchronizeBodyEdits(payload.agent.session, chat, session => sessionStore.flush(session), persistClearedBodyEdits))
    let prepared
    try {
      prepared = await foregroundStrategies.prepareStep({
        sessionId,
        payload,
        decision: openingRequest?.project(payload.agent.session, chat, decision) ?? decision,
        chat,
        requestId: requestIdForMessages(payload.messages)
      })
    } catch (error) {
      // The host settles rejected claims in place. A worldbook notice is
      // reconstructed from its last committed snapshot on the next real send.
      if (error?.code === 'TAVERN_TURN_OUT_OF_ORDER' && error.capturedIds?.length
        && payload.messages.every(message => error.capturedIds.includes(message.id) || isWorldbookSkillNotice(message))) {
        return { kind: 'reject' }
      }
      throw error
    }
    if (foregroundStrategies.pureWritingTurn?.(sessionId)) return prepared
    // Turn preparation waits for the preceding settlement and may also persist
    // a new worldbook state. Both projections need the post-preparation snapshot.
    const firstMvuStep = Number(payload.step) === 1 && chat?.mvu?.enabled === true
    const offSurface = foregroundStrategies.keepsTransientFramesOffSurface?.(sessionId) === true
    const currentChat = (!offSurface && projectWorldbookRecovery) || firstMvuStep ? await stage('prep.chatRead', () => chatForSession(sessionId)) : chat
    // 前台游玩启用 off-surface 投影时，全量生效世界书已由当轮自包含投影提供，无需从旧 surface 恢复；
    // variable-changes 同样暂存至当轮内存尾部注入，不写入原生 session.surface。
    const recovered = offSurface
      ? prepared
      : await stage('prep.worldbookRecovery', () => appendWorldbookRecovery({ chat: currentChat, payload, decision: prepared, project: projectWorldbookRecovery }))
    const foregroundPolicy = firstMvuStep && typeof mvuForegroundPolicyFor === 'function'
      ? await mvuForegroundPolicyFor(currentChat, sessionId).catch(() => null)
      : null
    let withChanges = recovered
    if (offSurface) {
      const stagedVar = appendVariableChanges({ chat: currentChat, payload, decision: { kind: 'enter', messages: [] }, foregroundPolicy })
      if (stagedVar.messages.length > 0) foregroundStrategies.stageTurnContext?.(sessionId, stagedVar.messages)
    } else {
      withChanges = appendVariableChanges({ chat: currentChat, payload, decision: recovered, foregroundPolicy })
    }
    if (chat?.mode === 'card' && Number(payload.step) === 1 &&
        (await workbenchTaskForChat?.(chat))?.inherit.memory === false) return withChanges
    try { return await stage('prep.cardMemory', () => cardMemory.appendRecall({ chat, payload, decision: withChanges })) }
    catch (error) { console.warn('[Tavern card memory] recall unavailable:', error.message); return withChanges }
  }
  ctx.on('agent/pre-step', async function (payload, next) {
    const sessionId = payload.agent && payload.agent.session ? payload.agent.session.id : ''
    if (!requestPerformance || sessionId === '' || backgroundAgentRunner.owns(sessionId)) return await prepareStep(payload, next)
    return await requestPerformance.run('generatePrepare', sessionId, () => prepareStep(payload, next))
  })
}
