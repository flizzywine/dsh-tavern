import { createPlayerInboxWriter, preservePlayerInboxOnDispose } from '../host/agent-inbox.js'
import { isPlayMode } from '../domain/play-request-policy.js'
import { createHostToolPolicy } from '../host/tools.js'
import { randomUUID } from 'node:crypto'
import { assistantResultForTurn } from '../domain/session-turn-result.js'
import { inputEventForTurn, playerInputsForTurn, turnStartIndex } from '../domain/session-turn-input.js'
import { roundAnchor } from '../domain/round-anchor.js'
import { inputAttachments } from '../domain/player-input-content.js'
import { prependSystemInstruction } from '../domain/system-append.js'
import { markTavernSectionsLiteral, stableTavernSectionOrder } from '../domain/literal-sections.js'
import { sessionStablePrefixSections, withCurrentWorldbook } from '../domain/session-stable-prefix.js'
import { variableDirectoryOpen } from '../domain/session-variable-directory.js'
import { synchronizeBodyEdits } from '../domain/body-editor.js'
import { synchronizeTemplateHistory } from '../domain/template-history.js'
import { turnRepliedByModel } from '../domain/story-alignment.js'
import { isReservingStoryTurns, isSurfaceEditTurn, sessionEvents } from '../domain/session-events.js'
import { agentForSession } from '../domain/agent-lookup.js'
import { abortedTurnReturnedInboxIds } from '../domain/aborted-inbox-cleanup.js'
import { VIRTUAL_WORLDBOOK_SECTION, withVirtualWorldbook } from '../domain/worldbook-virtual-surface.js'
import { appendStorySubmissionReminder, STORY_SUBMIT_TOOL_NAME } from '../domain/story-tool-submission.js'
import { extractStreamedToolReplyContent, parsePartialToolReplyJson } from '../domain/tool-reply-stream-parser.js'
import { extractTurnForegroundToolResults } from '../domain/foreground-tool-results.js'

// A provider can stop mid-stream (SAFETY, an idle timeout) and DSH then keeps only the
// attempt's stream, never an assistant/message: the turn looks empty even though the
// player watched the body arrive. The prose is still inside that stream — a finished
// submit_story document, its cut argument text, or a text block — so the round is kept
// as an incomplete body instead of rolling back to the previous one.
function contentOfArguments(raw) {
  if (typeof raw !== 'string' || raw === '') return ''
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed?.content === 'string') return parsed.content
  } catch (_error) { /* cut mid-document */ }
  return parsePartialToolReplyJson(raw).content
}

export function recoveredSubmissionBody(session, turn) {
  let best = ''
  const consider = text => {
    if (typeof text === 'string' && text.length > best.length) best = text
  }
  const events = sessionEvents(session)
  const start = turnStartIndex(events, turn)
  for (let i = start >= 0 ? start + 1 : 0; i < events.length; i++) {
    const event = events[i]
    if (start >= 0 && event?.type === 'turn/start' && Number(event.data?.turn) !== Number(turn)) break
    if (Number(event?.data?.turn) !== Number(turn)) continue
    if (event.type === 'assistant/message') {
      for (const block of event.data.message?.content || []) {
        if (block?.type === 'tool-call' && block.name === STORY_SUBMIT_TOOL_NAME) consider(contentOfArguments(block.arguments))
        else if (block?.type === 'text') consider(block.text)
      }
      if (Array.isArray(event.data.stream)) consider(extractStreamedToolReplyContent(event.data.stream, STORY_SUBMIT_TOOL_NAME))
    } else if (event.type === 'assistant/attempt') {
      consider(extractStreamedToolReplyContent(event.data.stream, STORY_SUBMIT_TOOL_NAME))
      let streamedText = ''
      for (const entry of event.data.stream || []) {
        if (entry?.type === 'text-chunks' && Array.isArray(entry.texts)) {
          streamedText += entry.texts.filter(part => typeof part === 'string').join('')
        } else if (entry?.type === 'chunk' && entry.chunk?.type === 'text-delta' && typeof entry.chunk.text === 'string') {
          streamedText += entry.chunk.text
        } else if (entry?.type === 'chunk' && entry.chunk?.type === 'block-end' && entry.chunk.block?.type === 'text') {
          consider(entry.chunk.block.text)
        }
      }
      consider(streamedText)
    }
  }
  return best.trim()
}

function reachedOutputLimit(assistant) {
  const stream = Array.isArray(assistant?.event?.data?.stream) ? assistant.event.data.stream : []
  return stream.some(entry => {
    const chunk = entry?.type === 'chunk' ? entry.chunk : entry
    if (chunk?.type !== 'finish') return false
    const reason = chunk.reason === undefined ? chunk : chunk.reason
    return reason?.kind === 'max-tokens'
  })
}

// DSH 0.2.3 commits incremental system/message updates with contentIndex/state and keeps any omitted
// section active forever. Emit explicit empty-text withdrawals for committed Tavern sections that dropped out.
function activeCommittedIndexedSections(session) {
  const events = sessionEvents(session)
  let indexed = false
  const committed = new Map()
  for (const event of events) {
    if (event?.type === 'compaction/summary') {
      if (indexed) committed.clear()
      continue
    }
    if (event?.type !== 'system/message') continue
    const message = event.data?.message
    const source = message?.source
    const sections = source?.sections
    if (sections === undefined) {
      if (indexed) committed.clear()
      continue
    }
    if (!Array.isArray(sections)) continue
    const messageIndexed = sections.some(section =>
      typeof section?.contentIndex === 'number'
      || Array.isArray(section?.noticeIndex)
      || section?.state === 'active'
      || section?.state === 'retired')
    if (source.reset && indexed) committed.clear()
    if (!messageIndexed) continue
    indexed = true
    if (source.reset) committed.clear()
    for (const section of sections) {
      if (!section?.name) continue
      if (section.state === 'retired') {
        committed.delete(section.name)
      } else if (Number.isInteger(section.contentIndex)) {
        const text = String(message.content?.[section.contentIndex]?.text ?? '')
        if (text.length > 0) {
          committed.set(section.name, {
            name: section.name,
            order: typeof section.order === 'number' && Number.isFinite(section.order) ? section.order : stableTavernSectionOrder(section),
          })
        } else {
          committed.delete(section.name)
        }
      }
    }
  }
  return indexed ? committed : new Map()
}

function appendWithdrawnCommittedSections(assembly, session) {
  const committed = activeCommittedIndexedSections(session)
  if (committed.size === 0) return assembly
  const sections = Array.isArray(assembly.sections) ? assembly.sections.slice() : []
  const present = new Set(sections.map(section => section?.name))
  let changed = false
  for (const [name, meta] of committed) {
    if (!(name.startsWith('tavern:') || name.startsWith('tavern-plugin:')) || present.has(name)) continue
    sections.push({ name, order: meta.order, text: '', interpolate: false })
    changed = true
  }
  return changed ? { ...assembly, sections } : assembly
}

// A new game or fork can bind a story after agent/created. Install the guard
// synchronously, before publishing the binding back to the sender.
export function bindPlayerInbox(chat, agents, isBackgroundSession) {
  if (!isPlayMode(chat.mode || 'story') || isBackgroundSession(chat.sessionId)) return
  preservePlayerInboxOnDispose(agents.get(chat.sessionId))
}

export function registerTurnLifecycleHooks({
  appendReading,
  autoChoices,
  pluginBodyGeneration,
  reconcileWhenIdle,
  backgroundAgentRunner,
  hookChatForSession,
  chatHeaderForSession,
  clearRuntimePresetRequestState,
  contentText,
  ctx,
  ensureNativeSystemPrefix,
  followScriptBinding,
  foregroundHandoff,
  foregroundStrategies,
  flushQueuedBodyEdits,
  mvuForegroundPolicyFor,
  nativeWorldBookTemplateContext,
  persistClearedBodyEdits,
  pluginPromptSections,
  workbenchTaskForChat,
  publishResourceWorkspace,
  readChatCard,
  replaceAssistantReply,
  requestIdForTurn,
  requestPerformance,
  runtimePrompt,
  systemAppend,
  sessionStore,
  storyOutputToolCall,
  writingPreparation,
  turnOrchestrator,
  turnStarted,
  userMessageForTurn,
  toolNetworkFor,
  collectPluginResults,
  extractWorldbookReadEntries,
  foregroundWorldbookLimit,
  chatBackedPlay = false,
}) {
  const hostTools = createHostToolPolicy(ctx, { reserveCall: foregroundWorldbookLimit?.reserve })
  if (foregroundWorldbookLimit) ctx.on('agent/pre-step', (payload, next) => {
    foregroundWorldbookLimit.beforeStep(payload)
    return next()
  }, { prepend: true })

  // Reply rewrites that reached the save while a turn ran wait for the Agent to go
  // idle (template-history.js); this writes them once it has.
  async function synchronizeTemplateHistoryWhenIdle(session) {
    await agentForSession(session)?.whenIdle()
    const chat = await hookChatForSession(session.id)
    if (chat && !['story', 'script'].includes(chat.mode || 'story')) {
      await synchronizeTemplateHistory(session, chat, value => sessionStore.flush(value))
    }
  }

  // An agent can predate its chat binding. Remember positive matches by live
  // session only, so a queued input need not wait for a save read before flush.
  const playerSessions = new WeakSet()
  async function isPlayerSession(session, agent) {
    if (!session?.id || !chatHeaderForSession || backgroundAgentRunner.owns(session.id)) return false
    if (playerSessions.has(session)) return true
    const chat = await chatHeaderForSession(session.id, ['mode'])
    if (!chat || !isPlayMode(chat.mode || 'story')) return false
    // A restored link can first be discovered by an inbox event while the
    // first system prompt is still assembling. Protect that exact live Agent.
    const live = agent ?? ctx.get?.('agents')?.get(session.id)
    if (live?.session === session) preservePlayerInboxOnDispose(live)
    playerSessions.add(session)
    return true
  }
  const inboxChanged = createPlayerInboxWriter({ sessionStore, isPlayerSession })
  if (chatHeaderForSession) ctx.on('agent/created', async ({ agent }) => {
    // Newly created agents start with an empty inbox but may queue input later.
    if (agent?.inbox) await isPlayerSession(agent.session, agent)
  })

  ctx.on('agent/turn-stopping', async function (payload) {
    const session = payload.agent && payload.agent.session
    if (session === undefined) return
    const sessionId = session.id
    // No template cancellation here: this hook runs when any Agent's turn ends normally,
    // and the game's template process is shared, so cancelling it killed whatever another
    // task (settlement beside the director or 自动精修) was still rendering.
    clearRuntimePresetRequestState(payload.agent)
    if (backgroundAgentRunner.owns(sessionId)) return
    const [admittedInput, ...additionalUserInputs] = playerInputsForTurn(session, payload.turn)
    const projectedInput = userMessageForTurn(session, payload.turn)
    const userMessage = admittedInput ?? projectedInput
    const userText = contentText(userMessage)
    const userContent = userMessage?.content || []
    if (userText === '' && !inputAttachments(userContent).length) return
    const requestId = requestIdForTurn(session, payload.turn)
    let assistant = assistantResultForTurn(session, payload.turn)
    let interrupted = false
    try { await pluginBodyGeneration?.validateResult(session, payload.turn, assistant) }
    catch (error) {
      await turnOrchestrator.recordFailure({ sessionId, turn: payload.turn, requestId, code: 'plugin-generation', message: error.message, failure: error.failure })
      throw error
    }
    if (assistant === null || assistant.text === '') {
      // A stream that stopped at the output limit is not an empty answer: the model
      // wrote a body (or a submit_story argument) that never completed. Reporting it
      // as empty-response hid the real cause, and a cut submission looks exactly like
      // a model that returned nothing.
      const rescued = recoveredSubmissionBody(session, payload.turn)
      if (rescued !== '') {
        // Half a round beats no round: the player already read this text.
        assistant = { ...(assistant || {}), text: rescued, reasoningText: '', reasoningOnly: false }
        interrupted = true
      } else {
        const truncated = assistant !== null && reachedOutputLimit(assistant)
        const reasoningOnly = !truncated && assistant !== null && assistant.reasoningOnly === true
        const message = truncated
          ? '本轮输出达到上限被截断，正文没有完整提交；请重新生成本轮正文。'
          : reasoningOnly
            ? '模型本轮只返回了思考过程，没有返回正文；请重新生成本轮正文。'
            : '模型本轮没有返回正文；请重新生成本轮正文。'
        await turnOrchestrator.recordFailure({
          sessionId,
          turn: payload.turn,
          requestId,
          code: truncated ? 'output-limit' : (reasoningOnly ? 'reasoning-only' : 'empty-response'),
          message
        })
        throw new Error(message)
      }
    }
    const projectedMessageId = assistant.storyToolSubmission ? 'tavern-tool-reply:' + randomUUID() : randomUUID()
    const incomplete = interrupted || reachedOutputLimit(assistant)
    const pluginResults = incomplete || payload.signal?.aborted ? [] : collectPluginResults?.(session, payload.turn, {
      replySeq: assistant.receiptIndex ?? assistant.event?.seq, requestId
    })
    let replyMessageId = String(assistant.event?.data?.message?.id || '')
    let foregroundToolResults = []
    try {
      foregroundToolResults = extractTurnForegroundToolResults(session, payload.turn, { capabilityFor: toolNetworkFor })
    } catch (error) {
      console.warn('dsh-tavern: 提取本轮前台工具结果失败，已降级忽略', sessionId, payload.turn, error?.message || error)
      foregroundToolResults = []
    }
    let worldbookReadEntries = []
    if (typeof extractWorldbookReadEntries === 'function') {
      try {
        worldbookReadEntries = extractWorldbookReadEntries(session, payload.turn)
      } catch (error) {
        console.warn('dsh-tavern: 提取本轮世界书主动读取记录失败，已降级忽略', sessionId, payload.turn, error?.message || error)
        worldbookReadEntries = []
      }
    }
    const finalize = () => foregroundHandoff.finalize({
      sessionId,
      turn: payload.turn,
      requestId,
      userText,
      userContent,
      additionalUserInputs,
      projectedUserText: contentText(projectedInput),
      pluginBodyGeneration: assistant?.pluginBodyGeneration === true,
      assistantText: assistant === null ? '' : assistant.text,
      replyMessageId: projectedMessageId,
      foregroundToolResults,
      pluginResults,
      worldbookReadEntries,
      incomplete,
      incompleteReason: '这次生成达到输出上限或被中断，保留了已生成的部分正文',
      nativeAnchor: roundAnchor(payload.turn, inputEventForTurn(session, payload.turn), assistant.event)
    })
    const saved = requestPerformance ? await requestPerformance.run('generateCommit', sessionId, finalize) : await finalize()
    // A submit_story call and its receipt both carry the body; fold them into one
    // plain reply so context, regeneration and rollback see an ordinary round.
    // 游玩模式（chatBackedPlay）下权威正文与投影文本已落盘 Chat，普通回复不再往原生 session.surface 双写一份替换正文。
    if (assistant.storyToolSubmission) {
      replaceAssistantReply(session, assistant, saved.reply ? saved.reply.sessionText : assistant.content, projectedMessageId)
      replyMessageId = projectedMessageId
    } else if (saved.reply && !chatBackedPlay) {
      if (assistant.text !== saved.reply.sessionText) replyMessageId = projectedMessageId
      replaceAssistantReply(session, assistant, saved.reply.sessionText, projectedMessageId)
    }
    if (saved?.candidates && saved.candidates.messageId !== replyMessageId && replyMessageId !== '') {
      await foregroundHandoff.syncCandidateMessageId?.(sessionId, saved.candidates.requestId, replyMessageId)
    }
  })

  ctx.on('agent/error', function (payload) {
    clearRuntimePresetRequestState(payload.agent)
  })

  ctx.on('session/event', function (session, event) {
    if (isReservingStoryTurns(session)) return
    if (event?.type === 'agent/inbox/spliced') return inboxChanged(session, event.data)
    // A new foreground request drops the previous reply's waiting automatic candidates.
    // A Tavern edit (精修 write-back, body edit) opens a turn of its own: not 玩家发送.
    const edit = isSurfaceEditTurn(session, event?.data?.turn)
    if (event?.type === 'turn/start' && !backgroundAgentRunner.owns(session.id)) {
      autoChoices.cancel(session.id)
      if (!edit) turnStarted?.(session.id, event.data?.turn)
    }
    if (!event || event.type !== 'turn/end') return
    if (backgroundAgentRunner.owns(session.id)) return
    const reason = event.data && event.data.reason ? event.data.reason.kind : ''
    if (!edit && reason === 'aborted' && event.data?.reason?.reason?.kind === 'user') {
      const returnedIds = abortedTurnReturnedInboxIds(sessionEvents(session), event.data?.turn)
      if (returnedIds.length > 0) {
        queueMicrotask(() => {
          const agent = agentForSession(ctx, session.id)
          if (!agent?.inbox || typeof agent.inbox.remove !== 'function') return
          for (const id of returnedIds) {
            try { agent.inbox.remove(id) } catch (_error) { /* session or inbox closed */ }
          }
        })
      }
    }
    const committed = foregroundHandoff.end({ sessionId: session.id, turn: event.data && event.data.turn, reason, error: event.data?.reason?.error, edit })
    // Edits submitted while this turn ran are replayed now that the round cannot
    // move any more; a target that changed in between drops its text instead.
    if (typeof flushQueuedBodyEdits === 'function') void flushQueuedBodyEdits(session.id)
    if (!edit) setTimeout(() => {
      synchronizeTemplateHistoryWhenIdle(session).catch(error => console.warn('dsh-tavern: 模板改写同步失败', session.id, error?.message || error))
    }, 0)
    const reply = assistantResultForTurn(session, event.data && event.data.turn)
    if (committed && reply?.text) {
      void autoChoices.completed({ sessionId: session.id, turn: event.data && event.data.turn, messageId: String(reply?.event?.data?.message?.id || ''), reason })
    }
    // A turn whose record went missing (#196) is adopted before the player's next
    // message, once the agent has gone idle; reconcile never blocks this hook. Only after
    // a model's reply: Tavern's own turns (rollback, undo, edit, repair) end between their
    // native write and their save write, and reconciling there undoes them.
    if (turnRepliedByModel(sessionEvents(session), event.data && event.data.turn)) setTimeout(() => { void reconcileWhenIdle?.(session.id) }, 0)
  })

  ctx.on('system-prompt/assemble', async function (_assembly, context, next) {
    const assembly = await next()
    const agent = context && context.agent
    if (agent === undefined || agent.session === undefined) return assembly
    if (backgroundAgentRunner.owns(agent.session.id)) return assembly
    const startedAt = Date.now()
    const timings = {}
    const timed = async (key, fn) => {
      const t0 = Date.now()
      try { return await fn() }
      finally { timings[key] = Date.now() - t0 }
    }
    // DSH assembles the system prompt before agent/pre-step. The first request freezes the
    // variable directory into it, so the opening's MVU variables must be saved before that.
    if (variableDirectoryOpen(agent.session)) await timed('opening', () => foregroundHandoff.awaitOpening(agent.session.id))
    let chat = await hookChatForSession(agent.session.id)
    const playChat = Boolean(chat && ['story', 'script'].includes(chat.mode || 'story'))
    await timed('sync', async () => {
      if (chat && !playChat) await synchronizeTemplateHistory(agent.session, chat, session => sessionStore.flush(session))
      if (chat && !playChat) await synchronizeBodyEdits(agent.session, chat, session => sessionStore.flush(session), persistClearedBodyEdits)
    })
    // Before the first request, so its tools, frame and settlement all use the same mode.
    if (context.signal && agent.phase?.kind === 'running') {
      const activated = await followScriptBinding?.(chat, Number(agent.phase.turn))
      if (activated) chat = { ...chat, ...activated }
    }
    const mode = chat && chat.requestMode !== 'sillytavern' ? await turnOrchestrator.modeFor(agent.session.id) : ''
    const workbenchTask = mode === 'card' ? await workbenchTaskForChat?.(chat) : null
    if (chat && chat.requestMode !== 'sillytavern' && ['story', 'script', 'card'].includes(mode)) {
      await timed('prefix', () => ensureNativeSystemPrefix(agent.session, chat))
    }
    const foregroundPolicy = chat && ['story', 'script'].includes(mode) && typeof mvuForegroundPolicyFor === 'function'
      ? await mvuForegroundPolicyFor(chat, agent.session.id).catch(() => null)
      : null
    const pureWriter = ['story', 'script'].includes(mode) ? await writingPreparation?.forGame(agent.session.id) : null
    if (pureWriter) {
      const pureAssembled = await hostTools.assemble(assembly, context, (value, tools) => foregroundStrategies.assembleSystemPrompt(value, {
        sessionId: agent.session.id, toolDefinitions: tools, chat, pureWriter,
        fixedSystemSections: sessionStablePrefixSections(agent.session, '', chat, foregroundPolicy)
      }))
      await appendReading?.(pureAssembled, chat.cardPath)
      const appendText = typeof systemAppend === 'function' ? systemAppend(agent.session.id) : (typeof runtimePrompt === 'function' ? runtimePrompt('system-append') : '')
      return appendWithdrawnCommittedSections(
        markTavernSectionsLiteral(prependSystemInstruction(pureAssembled, chat ? appendText : '')),
        agent.session)
    }
    // Resolve before assembly filters tool schemas. The first pre-step uses this same signal and decision.
    const firstPlayAssembly = ['story', 'script'].includes(mode) && context.signal
      && agent.phase?.kind === 'running' && Number(agent.phase.step ?? 0) <= 1
    const bodyGeneration = firstPlayAssembly
      ? await pluginBodyGeneration?.select(agent.session.id, context.signal) : undefined
    const needWorldbook = Boolean(chat && ['story', 'script'].includes(chat.mode || 'story'))
    const nativeWorldbook = needWorldbook && chat.requestMode !== 'sillytavern'
    const needPlugins = Boolean(pluginPromptSections && chat && chat.requestMode !== 'sillytavern' && ['story', 'script'].includes(mode))
    const pluginTimings = new Map()
    const [workspaceProjection, projectedWorldbook, extraPluginSections] = await Promise.all([
      timed('workspace', async () => {
        try { return await publishResourceWorkspace(agent.session.id, chat) }
        catch { console.error('dsh-tavern: 资源工作区投影刷新失败，继续使用现有资源文件'); return null }
      }),
      needWorldbook
        ? timed('worldbook', async () => nativeWorldBookTemplateContext(chat, await readChatCard(chat), nativeWorldbook ? { restore: false } : undefined))
        : Promise.resolve(null),
      needPlugins
        ? timed('plugins', () => pluginPromptSections({
          gameId: agent.session.id,
          onTiming: ({ owner, durationMs }) => {
            const key = String(owner || 'unknown')
            pluginTimings.set(key, Math.max(pluginTimings.get(key) || 0, durationMs))
          }
        }))
        : Promise.resolve([])
    ])
    let fixedSystemSections = sessionStablePrefixSections(agent.session, '', chat, foregroundPolicy)
    let deferWorldbook = false
    if (needWorldbook && projectedWorldbook) {
      deferWorldbook = nativeWorldbook && !!context.signal && projectedWorldbook.visibilityPending === true
      fixedSystemSections = nativeWorldbook
        ? withVirtualWorldbook(fixedSystemSections, projectedWorldbook.prefixContext ?? '', chat.disabledForegroundTools, { defer: deferWorldbook })
        : withCurrentWorldbook(fixedSystemSections, projectedWorldbook.prefixContext ?? '', chat.disabledForegroundTools)
    }
    const assembled = await timed('assemble', () => hostTools.assemble(assembly, context, (value, tools) => foregroundStrategies.assembleSystemPrompt(value, {
      sessionId: agent.session.id,
      toolDefinitions: tools,
      chat,
      bodyGeneration,
      workbenchTask,
      cwd: agent.session.header && agent.session.header.cwd,
      workspaceProjection,
      fixedSystemSections
    })))
    if (nativeWorldbook) foregroundWorldbookLimit?.track(context, assembled.tools)
    if (['story', 'script'].includes(mode)) await appendReading?.(assembled, chat.cardPath)
    // Third-party plugin sections join the play prompt only, after Tavern's own.
    if (extraPluginSections && extraPluginSections.length) {
      assembled.sections = [...(assembled.sections || []), ...extraPluginSections]
    }
    // The final reminder goes after those sections, so their length cannot bury
    // the one contract that must be the last thing the model reads.
    const pluginContract = assembled.sections?.find(section => section.name === 'tavern:plugin-body-generation')
    if (pluginContract) {
      const { order: _order, ...reminderBase } = pluginContract
      assembled.sections = [...assembled.sections, { ...reminderBase, name: 'tavern:plugin-body-generation-reminder' }]
    }
    const hasSubmission = (assembled.sections || []).some(section => section.name === 'tavern:story-tool-submission')
    const outputToolCall = hasSubmission && typeof storyOutputToolCall === 'function' ? (await storyOutputToolCall(chat)) === true : false
    const appendText = typeof systemAppend === 'function' ? systemAppend(agent.session.id) : runtimePrompt('system-append')
    const result = appendWithdrawnCommittedSections(
      markTavernSectionsLiteral(prependSystemInstruction(appendStorySubmissionReminder(assembled, outputToolCall), chat ? appendText : '')),
      agent.session)
    if (deferWorldbook) foregroundStrategies.stageWorldbookSection(context, result.sections.find(section => section.name === VIRTUAL_WORLDBOOK_SECTION))
    foregroundStrategies.recordSystemSections?.(agent.session.id, result.sections)
    const totalMs = Date.now() - startedAt
    if (totalMs >= 3000) {
      const slowPlugins = [...pluginTimings.entries()].filter(([, ms]) => ms >= 100).sort((a, b) => b[1] - a[1]).slice(0, 3)
      const pluginDetail = slowPlugins.length ? `[${slowPlugins.map(([owner, ms]) => `${owner}:${ms}ms`).join(',')}]` : ''
      const breakdown = Object.entries(timings).filter(([, ms]) => ms >= 100).map(([k, ms]) => `${k}=${ms}ms${k === 'plugins' ? pluginDetail : ''}`).join(' ')
      console.warn(`dsh-tavern: 本轮前置系统提示装配耗时 ${totalMs}ms (${breakdown || 'total'}) session=${agent.session.id}`)
    }
    return result
  })
}
