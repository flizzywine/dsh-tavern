import { createHostToolPolicy, presentNativeTools } from './host/tools.js'
import { backgroundRequestTemperature } from './domain/background-request-temperature.js'
import { withWorldbookFileInstructions } from './domain/worldbook-virtual-surface.js'
import { QUERY_LOREBOOK_TOOL } from './domain/foreground-tools.js'
import { BackgroundSessionStop, createBackgroundProgress } from './domain/background-progress.js'
import { worldbookSnapshot } from './domain/worldbook-snapshot.js'
import { CARD_SYSTEM_PROMPT_SECTION, cardSystemPromptSnapshot, cardSystemPromptSource } from './domain/card-system-prompt.js'
import { projectCandidateScriptContext } from './domain/candidate-script-context.js'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import { prependSystemInstruction } from './domain/system-append.js'
import { backgroundSystemPrompt, backgroundTaskPrompt, backgroundWorldbookUpdate, usesSharedBackgroundContext, directorTaskTools, assertDirectorToolSurface } from './domain/background-task-prompt.js'
import { markTavernSectionsLiteral } from './domain/literal-sections.js'
import { rewindBackgroundSurface, surfaceNodesAt } from './domain/background-surface.js'
import { restoreSurface, sharedSurfacePrefix } from './domain/surface-restoration.js'
import { upgradeReferences } from './domain/session-upgrade-references.js'
import { appendSessionEvent, ensureSessionSystemHead, releaseOpeningTurn, sessionEventAt, sessionEvents, withSurfaceEditTurn } from './domain/session-events.js'
// expose provider-reported director usage before the temporary agent is disposed.
import { lastDirectorProviderUsage } from './domain/stage-director-tokens.js'
import { randomUUID } from 'node:crypto'
import { isPresetTurnBoundaryInput, runtimePresetPhaseMessages } from './domain/runtime-preset-lifecycle.js'
import { ensureSessionStablePrefix, readSessionStablePrefix, sessionStablePrefixSections, withCurrentWorldbook } from './domain/session-stable-prefix.js'
import { promptSection } from './domain/prompt-section.js'
import { markRequestHandled, requestHandledBy } from './domain/request-lineage.js'
import { isCompactionCheckpointMessage } from './domain/compaction-checkpoint.js'
import { sourceProducerName } from './domain/message-source.js'
import reminders from './domain/system-reminders.cjs'

const CANDIDATE_REQUEST_PROJECTED = 'tavern-candidate-request-projection'
const BACKGROUND_CONTEXT_POLICY = 'tavern-background-context-policy'
const MAX_SETTLEMENT_STEPS = 32
const BACKGROUND_TAVERN_PRODUCERS = new Set([
  'dsh-tavern', 'dsh-tavern-regen', 'dsh-tavern-replay', 'dsh-tavern-pure-writer', 'dsh-tavern-white-glove'
])

function isTavernBackgroundSource(source) {
  const producer = sourceProducerName(source)
  return BACKGROUND_TAVERN_PRODUCERS.has(producer) || producer.startsWith('dsh-tavern-')
}

function isAllowedBackgroundSection(section, allowedToolNames) {
  const name = str(section?.name)
  if (!name) return false
  if (name === 'deployment:persona' || /^tavern(?:-plugin)?:/.test(name)) return true
  if (name.startsWith('tool:')) return Boolean(allowedToolNames && allowedToolNames.has(name.slice(5)))
  return false
}

function isAllowedBackgroundContext(entry) {
  const name = str(entry?.name)
  return Boolean(name) && /^tavern(?:-plugin)?:/.test(name)
}

function stripDisallowedBackgroundSystemSections(message) {
  if (message?.role !== 'system' || !Array.isArray(message?.source?.sections) || message.source.sections.length === 0) {
    return message
  }
  const sections = message.source.sections
  const kept = sections.filter(section => {
    const name = str(section?.name)
    return name === 'deployment:persona' || /^tavern(?:-plugin)?:/.test(name) || name.startsWith('tool:')
  })
  if (kept.length === sections.length) return message
  if (kept.length === 0) return null
  const text = kept.map(section => str(section?.text)).filter(Boolean).join('\n\n')
  if (!text) return null
  return {
    ...message,
    source: { ...message.source, sections: kept },
    content: [{ type: 'text', text }]
  }
}

function isCompletePersona(message) {
  const { source, content } = message || {}
  return message?.role === 'system' && source?.kind === 'system-prompt' && source.complete === true &&
    Array.isArray(content) && content.every(block => block?.type === 'text') &&
    Array.isArray(source.sections) && source.sections.length > 0 &&
    source.sections.every(section => section.name === 'deployment:persona' && section.state === 'active' &&
      Number.isInteger(section.contentIndex) && content[section.contentIndex]?.type === 'text')
}

function projectSettlementPersona(messages) {
  const first = messages.findIndex(isCompletePersona)
  if (first === -1) return messages
  const last = messages.findLastIndex(isCompletePersona)
  const current = messages[last]
  if (first === last && current.content.length === 1) return messages

  // Keep the latest complete persona in the original system position. DSH
  // surface updates and their notices remain available for replay and rewind.
  const { noticeIndex: _notices, ...section } = current.source.sections.at(-1)
  const projected = {
    ...current,
    content: [current.content[section.contentIndex]],
    source: { ...current.source, sections: [{ ...section, contentIndex: 0 }] }
  }
  return messages.flatMap((message, index) =>
    index === first ? [projected] : isCompletePersona(message) ? [] : [message])
}

function filterBackgroundMessages(messages, input) {
  const result = []
  let changed = false
  for (const message of messages) {
    if (!isAllowedBackgroundMessage(message, input)) { changed = true; continue }
    const cleaned = stripDisallowedBackgroundSystemSections(message)
    if (cleaned !== message) changed = true
    if (cleaned) result.push(cleaned)
  }
  return changed ? result : messages
}

function isAllowedBackgroundMessage(message, input) {
  if (!message || typeof message !== 'object') return false
  const role = message.role
  const source = message.source
  if (role === 'tool') return true
  if (role === 'assistant') return !source || source.kind === 'model' || isTavernBackgroundSource(source)
  if (role === 'system') return true
  if (role !== 'user') return false
  if (isTavernBackgroundSource(source)) return true
  if (isCompactionCheckpointMessage(message)) return true
  if (reminders.tavernIsSkillReminder(source)) {
    const omitCatalog = allowsBackgroundSkillLoader(input) ? reminders.tavernIsEmptySkillCatalog : reminders.tavernIsSkillCatalog
    return !omitCatalog(message)
  }
  if (['user', 'human'].includes(source?.kind) && !reminders.tavernIsHostSystemReminder(message)) return true
  return false
}

// Prompt prose source. Keys are stable; interpolation arguments are data.
export const PROMPT_PROSE = Object.freeze({
  p002: "Complete the Tavern plugin task without continuing the story or changing game state.",
  p003: "Handle Tavern settlement and choices. Use the latest authoritative state and follow each task's instructions.",
  p004: "The card system prompt below applies only to choice text.",
  p005: "You are the Tavern character design agent. Use the current task's design instructions to create, revise or reuse character profiles."
})

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

// Tasks with a prefix of their own (its system prompt and tools only): 精修, a plugin member that
// defines one (tavern.member with `system`), and a director without the shared background context.
function ownsPrefix(input) {
  return input.task === 'polish' || input.ownPrefix === true || !usesSharedBackgroundContext(input)
}

function allowsBackgroundSkillLoader(input) {
  return input.task === 'plugin' && !ownsPrefix(input)
}

// 将中段预设固定插入在当前轮任务输入之前，使多步工具循环的每一步保持相同前缀而不退回到历史最顶部。
function withBackgroundMiddle(messages, middle) {
  if (!Array.isArray(middle) || middle.length === 0) return messages
  const list = Array.isArray(messages) ? messages : []
  for (let index = list.length - 1; index >= 0; index--) {
    if (isPresetTurnBoundaryInput(list[index], { scope: 'background' })) {
      return list.slice(0, index).concat(middle, list.slice(index))
    }
  }
  const afterSystem = list.findIndex(message => message?.role !== 'system')
  if (afterSystem <= 0) return middle.concat(list)
  return list.slice(0, afterSystem).concat(middle, list.slice(afterSystem))
}

function assistantText(event) {
  const content = event?.type === 'assistant/message' ? event.data?.message?.content : null
  return Array.isArray(content) ? content.filter(block => block?.type === 'text').map(block => str(block.text)).join('').trim() : ''
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content
  if (!Array.isArray(message?.content)) return ''
  return message.content.filter(block => block?.type === 'text').map(block => str(block.text)).join('')
}

function isSettlementTaskMessage(message) {
  if (message?.role !== 'user') return false
  if (str(message.id).startsWith('tavern-session-prefix:') || ['snapshot', 'session-prefix'].includes(message?.source?.form)) return false
  if (message?.source?.task === 'settlement') return true
  if (typeof message?.source?.task === 'string' && message.source.task !== '') return false
  const text = messageText(message)
  if (text.includes('<recent_task>\nTask type: state settlement\n') || text.includes('<recent_task>\nTask type: state settlement<')) return true
  return text.includes('<variable_state>') && (text.includes('mvu_submit_update') || text.includes('Task type: state settlement'))
}

/**
 * Filter prior settlement turns (request + tool call/result round-trips) out of a
 * candidate request at the LLM boundary without mutating the shared session trace.
 * Preserves the latest live background worldbook snapshot if a dropped settlement
 * turn was its only carrier.
 */
export function filterCandidateSettlementMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages
  let lastUserIndex = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') { lastUserIndex = i; break }
  }
  if (lastUserIndex <= 0) return messages
  let droppedAny = false
  let skippingSettlement = false
  let droppedWorldbookSnapshot = ''
  const kept = []
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    if (message?.role === 'system') {
      kept.push(message)
      continue
    }
    if (message?.role === 'user') {
      if (i < lastUserIndex && isSettlementTaskMessage(message)) {
        skippingSettlement = true
        droppedAny = true
        const rendered = message?.source?.trace?.backgroundWorldbookSnapshot?.rendered
        if (typeof rendered === 'string' && rendered) droppedWorldbookSnapshot = rendered
        continue
      }
      skippingSettlement = false
      if (typeof message?.source?.trace?.backgroundWorldbookSnapshot?.rendered === 'string'
        && message.source.trace.backgroundWorldbookSnapshot.rendered) {
        droppedWorldbookSnapshot = ''
      }
      kept.push(message)
      continue
    }
    if (skippingSettlement) {
      droppedAny = true
      continue
    }
    kept.push(message)
  }
  if (!droppedAny) return messages
  if (droppedWorldbookSnapshot) {
    const targetIdx = kept.findLastIndex(message => message?.role === 'user')
    if (targetIdx >= 0) {
      const target = kept[targetIdx]
      const currentText = messageText(target)
      if (!currentText.includes(droppedWorldbookSnapshot)) {
        const content = Array.isArray(target.content)
          ? [{ type: 'text', text: droppedWorldbookSnapshot + '\n\n' }, ...target.content]
          : droppedWorldbookSnapshot + '\n\n' + str(target.content)
        kept[targetIdx] = { ...target, content }
      }
    }
  }
  return kept
}

function finalMessage(events, startAt) {
  for (let index = (events || []).length - 1; index >= Math.max(0, Number(startAt) || 0); index--) {
    const event = events[index]
    const text = assistantText(event)
    if (text.trim() !== '') return { text, event, index: Number.isSafeInteger(event.seq) ? event.seq : index }
  }
  return null
}


function terminalError(events, startAt) {
  for (let index = (events || []).length - 1; index >= Math.max(0, Number(startAt) || 0); index--) {
    const event = events[index]
    if (event === null || typeof event !== 'object' || event.type !== 'turn/end') continue
    const reason = event.data && event.data.reason
    if (reason?.kind === 'aborted' || reason?.kind === 'interrupted') return new Error('后台 Agent 请求已中断，未完成结果不予提交')
    if (reason !== null && typeof reason === 'object' && reason.kind === 'max-tokens') {
      return new Error('后台 Agent 输出达到模型 token 上限，正式结果尚未生成')
    }
    if (reason === null || typeof reason !== 'object' || reason.kind !== 'error') continue
    const detail = reason.error
    const message = str(detail && detail.message || detail).trim()
    if (message !== '') return new Error(message)
  }
  return null
}

export function maximumBackgroundTokens(selection) {
  const provider = str(selection && selection.provider).trim().toLowerCase()
  const model = str(selection && selection.model).trim().toLowerCase()
  if (provider === 'deepseek-official' && (model === 'deepseek-v4-flash' || model === 'deepseek-v4-pro')) return 384000
  return undefined
}

export function traceError(error, traceSessionId, task) {
  const fallback = task === 'settlement' ? '后台状态结算失败' : task === 'plugin' ? '插件后台任务失败'
    : task === 'character-design' ? '人物设计失败' : '后台候选生成失败'
  const wrapped = new Error(str(error && error.message || error) || fallback, { cause: error })
  if (error instanceof BackgroundSessionStop) wrapped.name = error.name
  wrapped.traceSessionId = traceSessionId
  if (error && typeof error.code === 'string' && error.code) wrapped.code = error.code
  if (error && error.diagnostics && typeof error.diagnostics === 'object') wrapped.diagnostics = error.diagnostics
  return wrapped
}

// A task operates on a leased DSH Agent; it does not create or retain sessions.
export function createBackgroundAgentTask(options) {
  const setupAgent = typeof options.setupAgent === 'function' ? options.setupAgent : null
  const sharedBackgroundTools = Array.isArray(options.sharedTools) ? options.sharedTools.filter(function (item) {
    return item && item.tool && typeof item.tool.name === 'string' && typeof item.execute === 'function'
  }) : []
  const sharedByName = new Map(sharedBackgroundTools.map(function (item) { return [item.tool.name, item] }))
  const stableBackgroundTools = []
  const stableNames = new Set()
  const configuredBackgroundTools = Array.isArray(options.backgroundTools) ? options.backgroundTools : []
  const backgroundToolCatalog = configuredBackgroundTools.concat(sharedBackgroundTools.map(function (item) { return item.tool }))
  for (const tool of backgroundToolCatalog) {
    if (!tool || typeof tool.name !== 'string' || stableNames.has(tool.name)) continue
    stableNames.add(tool.name)
    stableBackgroundTools.push(tool)
  }
  // Host-owned capability: null when disabled; generation changes with settings,
  // authorization or sources. Readers receive a host anchor, never a model chat id.
  async function resolveReadCapability(input) {
    if (ownsPrefix(input) || input.task === 'stage-director' || !options.resolveSharedReadTools) return null
    const value = await options.resolveSharedReadTools({ sessionId: input.sessionId })
    if (!value) return null
    if (typeof value.generation !== 'string' || !value.generation || typeof value.readHistory !== 'function' ||
      !Array.isArray(value.sources) || value.sources.some(id => typeof id !== 'string' || !id) ||
      (value.sources.length > 0 && typeof value.readSource !== 'function')) throw new TypeError('共享只读工具需要代际、来源 ID 和绑定 reader')
    const sources = [...new Set(value.sources)].sort()
    const tool = sources.length ? {
      name: 'tavern_read_source',
      description: '只读查询当前会话声明来源的锚点原文。仅可读取宿主授权锚点及之前的内容；正文请用 tavern_recall_history。',
      parameters: { type: 'object', additionalProperties: false, required: ['sourceId', 'turn'], properties: {
        sourceId: { type: 'string', enum: sources },
        turn: { type: 'integer', minimum: 1, description: '原文所属剧情轮次，最晚到当前授权锚点那一轮。' },
        para: { type: 'integer', minimum: 0, description: '可选的段落锚点。' }
      } }
    } : null
    return Object.freeze({ key: JSON.stringify([value.generation, sources]), tool,
      readHistory: value.readHistory, readSource: value.readSource })
  }

  async function checkReadCapability(state) {
    const current = await resolveReadCapability(state.input)
    if ((current?.key ?? null) === (state.readCapability?.key ?? null)) return
    state.sharedRequest = null
    state.sharedAnchor = null
    throw Object.assign(new Error('共享只读工具代际已变化，请等待当前后台任务建立新快照'), { code: 'TAVERN_SHARED_SNAPSHOT_UNAVAILABLE' })
  }

  function readTool(state, name) {
    if (!state.readCapability) return null
    if (name === 'tavern_recall_history') return sharedByName.get(name)?.tool
    return state.readCapability.tool?.name === name ? state.readCapability.tool : null
  }

  async function executeReadTool(state, name, args, { anchor, signal, scope }) {
    signal?.throwIfAborted()
    await checkReadCapability(state)
    signal?.throwIfAborted()
    if (!anchor || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('请提供有效查询参数和当前原文锚点')
    const capability = state.readCapability
    const context = { sessionId: state.input.sessionId, anchor: structuredClone(anchor), args, signal, scope }
    if (name === 'tavern_recall_history') {
      if (Object.keys(args).some(key => !Object.hasOwn(sharedByName.get(name).tool.parameters.properties, key))) {
        throw new Error('正文召回仅接受当前会话的查询参数，不能指定外部会话或来源')
      }
      return capability.readHistory(context)
    }
    const sources = capability.tool.parameters.properties.sourceId.enum
    if (Object.keys(args).some(key => !['sourceId', 'turn', 'para'].includes(key)) || !sources.includes(args.sourceId) ||
      !Number.isInteger(args.turn) || args.turn < 1 || args.turn > anchor.turn ||
      (args.para !== undefined && (!Number.isInteger(args.para) || args.para < 0 ||
        args.turn === anchor.turn && anchor.para !== undefined && args.para > anchor.para))) {
      throw new Error('请只查询已声明来源及当前授权锚点以内的轮次、段落')
    }
    return capability.readSource(context)
  }

  // Settlement items (domain/background-pipeline.js): Tavern's optional items and the plugins' tools and notes.
  const settlementItems = () => typeof options.settlementItems === 'function' ? options.settlementItems() : null
  function completedBoundary(events) {
    for (let index = (events || []).length - 1; index >= 0; index--) {
      const event = events[index]
      if (event && event.type === 'turn/end' && Number.isSafeInteger(event.seq)) return event.seq
    }
    return null
  }

  function setupFor(state, descriptor, appendDescriptor) {
    const backgroundPersona = promptSection('background_role', state.input.task === 'plugin'
      ? PROMPT_PROSE.p002 : state.input.task === 'character-design' ? PROMPT_PROSE.p005 : PROMPT_PROSE.p003)
    let descriptorAppended = !appendDescriptor
    return async function (childCtx) {
      // Legacy directors retain their exact preview; shared-context directors keep scoped native tools.
      const director = state.input.task === 'stage-director'
      // The preset mount is still required (DSH agent wiring); tools and prompt are narrowed below.
      if (setupAgent !== null) await setupAgent(childCtx)
      if (director) presentNativeTools(childCtx)
      state.ctx = childCtx
      childCtx.on('llm/stream', function (request, next) {
        if (request?.sessionId === state.session?.id && state.input?.task === 'candidate'
          && !requestHandledBy(request, CANDIDATE_REQUEST_PROJECTED) && Array.isArray(request.messages)) {
          let messages = filterCandidateSettlementMessages(request.messages)
          const note = state.candidateRequestNote
          if (note) {
            // Only change the active task's input on the wire. The shared session
            // keeps no copy of this round's note for later tasks to inherit.
            messages = messages.map(message => message.id === note.messageId && Array.isArray(message.content)
              ? { ...message, content: [...message.content, { type: 'text', text: '\n\n' + note.text }] }
              : message)
          }
          if (messages !== request.messages) {
            const rewritten = markRequestHandled({ ...request, messages }, CANDIDATE_REQUEST_PROJECTED)
            if (typeof childCtx.llm?.stream === 'function') return childCtx.llm.stream(rewritten)
            request.messages = messages
          }
        }
        return next()
      }, { global: true, prepend: true })
      if (typeof options.resolveSharedTaskAnchor === 'function') {
        childCtx.on('llm/stream', function (request, next) {
          if (request.sessionId === state.session?.id && state.sharedAnchor && !state.runningSharedTask) {
            const { signal: _signal, ...snapshot } = request
            state.sharedRequest = { anchor: structuredClone(state.sharedAnchor), request: structuredClone(snapshot) }
          }
          return next()
        }, { global: true })
      }
      state.modelSelection = { current: { ...state.input.selection }, assembled: undefined }
      // 0.2.1 routes each request through this mutable selection. 0.2.2 ignores
      // the second argument and only adds the switch notice: the Agent's own
      // model/selection event decides the route (set at creation and on reuse
      // in background-agent-sessions.js). Passing it keeps both host lines.
      installModelSelection(childCtx, state.modelSelection)
      // DSH frames wrap native chunks; argumentsDelta is a fragment,
      // not a snapshot. Attempt + block index isolates retries and parallel calls.
      const directionCalls = new Map(), actorText = new Map()
      childCtx.on('agent/assistant-stream', ({frame}) => {
        if (state.input.onText && !state.input.signal?.aborted) {
          if (frame.type === 'start') actorText.clear()
          const chunk = frame.type === 'chunk' ? frame.chunk : null
          if (chunk?.type === 'text-delta' || chunk?.type === 'block-end' && chunk.block.type === 'text') {
            const text = chunk.type === 'text-delta' ? (actorText.get(chunk.index) || '') + chunk.text : chunk.block.text
            if (actorText.get(chunk.index) !== text) {
              actorText.set(chunk.index, text)
              state.input.onText([...actorText.keys()].sort((a, b) => a - b).map(index => actorText.get(index)).join(''))
            }
          }
        }
        state.progress?.frame(frame)
        if (state.progress) state.input.onProgress?.({ type: 'frame', frame })
        if (!director || typeof state.input.onToolCallDelta !== 'function') return
        if (frame.type === 'start') { directionCalls.clear(); return }
        const chunk = frame.type === 'chunk' ? frame.chunk : null
        if (chunk?.type !== 'tool-call-delta') return
        const call = directionCalls.get(chunk.index) || { name: '', argumentsText: '', streamId: frame.attemptId + ':' + chunk.index }
        if (chunk.name) call.name = chunk.name
        call.argumentsText += chunk.argumentsDelta || ''
        directionCalls.set(chunk.index, call)
        state.input.onToolCallDelta({ ...call })
      })
      // Allowlist background messages at pre-step: block unneeded skill catalogs and any
      // host-injected user/developer reminders (PTC, CUA, runtime-context, future DSH updates)
      // before DSH records them onto the background session surface.
      childCtx.on('agent/pre-step', async function ({ step }, next) {
        // Native lookups and plugin tools can continue the DSH loop without
        // passing through the settlement task's own tool-call budget.
        if (state.input.task === 'settlement' && step > MAX_SETTLEMENT_STEPS) {
          throw new Error(`后台结算已达 ${MAX_SETTLEMENT_STEPS} 步上限，任务已停止，可重新结算。`)
        }
        const decision = await next()
        if (decision.kind !== 'enter') return decision
        const allowed = decision.messages.filter(message => isAllowedBackgroundMessage(message, state.input))
        if (allowed.length === decision.messages.length) return decision
        return { ...decision, messages: allowed }
      }, { prepend: true })
      // A background agent can serve several tasks. Reuse a resolved snapshot
      // only during this particular task's tool loop; never retain chat rows.
      childCtx.on('agent/pre-step', async function ({ agent, turn, step }, next) {
        let decision = await next()
        if (!descriptorAppended && decision.kind === 'enter') {
          descriptorAppended = true
          appendSessionEvent(agent.session, 'subagent/descriptor', descriptor)
        }
        if (decision.kind !== 'enter') return decision
        const input = state.input || {}
        if (step === 1 && state.pendingTurnContext) {
          const text = state.pendingTurnContext
          state.pendingTurnContext = ''
          decision = {
            ...decision,
            messages: decision.messages.concat({
              id: randomUUID(),
              role: 'user',
              content: [{ type: 'text', text }],
              source: { kind: 'plugin:dsh-tavern', form: 'task-context' }
            })
          }
        }
        if (input.writingPreparation) {
          const hints = input.writingPreparation.worldbookTitleHints
          if (!hints || step !== 1) return decision
          const taskIndex = decision.messages.findIndex(message => message.source?.kind === 'plugin:dsh-tavern'
            && message.source.form === 'writing-preparation-task')
          if (taskIndex < 0) return decision
          // Keep the native trace in request order. The model projection reuses
          // these hints after shared history, before the current task.
          const messages = decision.messages.slice()
          messages.splice(taskIndex, 0, hints)
          return { ...decision, messages }
        }
        if (step === 1 || state.presetTurn?.turn !== turn || state.presetTurn?.input !== input) {
          const snapshot = typeof options.resolveRuntimePresetSnapshot === 'function' ? await options.resolveRuntimePresetSnapshot({
            sessionId: input.sessionId,
            agentSessionId: agent.session.id,
            selection: state.modelSelection.current, signal: input.signal,
            turn,
            step,
            operation: input.task || 'background',
            ...(input.preset !== undefined ? { preset: input.preset } : {})
          }) : null
          state.presetTurn = { turn, input, snapshot }
        }
        const snapshot = state.presetTurn.snapshot
        const messageOptions = { scope: 'background', turn, step }
        if (typeof options.stageRuntimePresetSnapshot === 'function') {
          options.stageRuntimePresetSnapshot({ sessionId: agent.session.id, turn, step, snapshot, scope: 'background' })
        }
        const middleMessages = runtimePresetPhaseMessages(snapshot, 'middle', messageOptions)
        return middleMessages.length === 0 ? decision : Object.assign({}, decision, {
          messages: withBackgroundMiddle(decision.messages, middleMessages)
        })
      })
      childCtx.systemPrompt.section({
        name: 'deployment:persona',
        order: 0,
        complete: true,
        // The assembled text carries card and worldbook snapshots verbatim, so a
        // literal {{name}} in them must not be interpolated by the host.
        interpolate: false,
        // DSH restores complete sections after the assembly waterfall, so the
        // additional instruction must be part of this authoritative text.
        text: () => {
          if (ownsPrefix(state.input)) return [str(state.input.system), state.conversationOpening].filter(Boolean).join('\n\n')
          // Settlement and candidates share a Session: scope the fixed writing
          // instruction without changing its system prefix when the task switches.
          const fixed = sessionStablePrefixSections(state.session).flatMap(section => {
            if (section.name !== CARD_SYSTEM_PROMPT_SECTION) return [section]
            return [{ ...section, text: promptSection('card_system_scope', PROMPT_PROSE.p004) + '\n\n' + section.text }]
          })
          let sections = state.currentWorldbook === undefined ? fixed : withCurrentWorldbook(fixed, state.currentWorldbook)
          if (state.input.worldbookSkillsEnabled) sections = withWorldbookFileInstructions(sections)
          else sections = sections.filter(section => section.name !== 'tavern:worldbook-skills')
          return backgroundSystemPrompt({ input: state.input, sections,
            persona: backgroundPersona,
            systemAppend: options.systemAppend?.(state.input?.sessionId) })
        }
      })
      childCtx.systemPrompt.suppressRuntimeContext()
      const hasWebFetch = () => {
        try {
          return Boolean(childCtx.tools.get?.('web_fetch'))
        } catch {
          return false
        }
      }
      const networkTools = ['web_search', ...(hasWebFetch() ? ['web_fetch'] : [])]
      const privatePrompt = ownsPrefix(state.input)
      const allow = privatePrompt ? [] : [QUERY_LOREBOOK_TOOL,
        ...(allowsBackgroundSkillLoader(state.input) ? ['skill', 'tavern_read_skill_reference'] : [])]
      if (!privatePrompt || state.input.task === 'plugin' && state.input.inheritWebSearch === true) allow.push(...networkTools)
      childCtx.tools.restrict({ allow: director ? [] : allow })
      const hostTools = createHostToolPolicy(childCtx)
      childCtx.on('system-prompt/assemble', async function (_assembly, context, next) {
        return hostTools.assemble(await next(), context, async (assembly, tools) => {
          if (tools) assembly.tools = tools
          if (Array.isArray(assembly.contexts)) {
            assembly.contexts = assembly.contexts.filter(isAllowedBackgroundContext)
          }
          if (director && !usesSharedBackgroundContext(state.input)) {
            assembly.sections = (assembly.sections || []).filter(section => isAllowedBackgroundSection(section, null))
            return markTavernSectionsLiteral(assembly)
          }
          const input = state.input
          const names = new Set(state.taskToolNames)
          if (!director && input.webSearchEnabled === true && (!ownsPrefix(input) || input.task === 'plugin' && input.inheritWebSearch === true)) {
            for (const name of networkTools) names.add(name)
          }
          if (!director && !ownsPrefix(input)) {
            if (input.worldbookSkillsEnabled) names.add(QUERY_LOREBOOK_TOOL)
            if (allowsBackgroundSkillLoader(input)) {
              names.add('skill')
              names.add('tavern_read_skill_reference')
            }
            for (const [name, shared] of sharedByName) {
              if (input.task !== 'character-design' || shared.allowDuringCharacterDesign === true || readTool(state, name)) names.add(name)
            }
            if (state.readCapability?.tool) names.add(state.readCapability.tool.name)
          }
          assembly.sections = (assembly.sections || []).filter(section => isAllowedBackgroundSection(section, names))
          assembly.tools = (assembly.tools || []).filter(tool => names.has(tool?.name))
          if (!ownsPrefix(input)) prependSystemInstruction(assembly, options.systemAppend?.(input?.sessionId))
          return markTavernSectionsLiteral(assembly)
        })
      }, { prepend: true })
      state.refreshConfiguredTools = function () {
        if (director || ownsPrefix(state.input) || state.stableToolDisposers) return
        // Reuse the built-in registrations. Assembly only exposes tools the task can use.
        state.baseToolCatalog ??= structuredClone(stableBackgroundTools)
        state.stableToolDisposers = state.baseToolCatalog.concat(state.readCapability?.tool || []).map(function (tool) {
          return childCtx.tools.register({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            output: {
              schema: { type: 'string' },
              render: function (_args, value) { return [{ type: 'text', text: value }] }
            },
            async execute(args, execution) {
              const active = state.activeToolTask
              if (active === null || active === undefined) {
                return JSON.stringify({ ok: false, retryable: true, error: '当前没有正在执行的后台任务，请等待下一条任务指令。' })
              }
              return active.execute(tool, args, execution)
            }
          })
        }).filter(function (dispose) { return typeof dispose === 'function' })
      }
      state.refreshConfiguredTools()
      // Project complete settlement snapshots before Tavern's preset and request-log hooks.
      childCtx.on('llm/stream', function (request, next) {
        if (request?.sessionId === state.session?.id && state.input.task === 'settlement' &&
            request.purpose === undefined && Array.isArray(request.messages)) {
          const messages = projectSettlementPersona(request.messages)
          if (messages !== request.messages) return childCtx.llm.stream({ ...request, messages })
        }
        return next()
      }, { global: true, prepend: true })
      // Enforce message allowlist at the LLM boundary as well so resumed resident background
      // sessions drop any legacy host-injected reminders (e.g., PTC notices or working-directory contexts).
      childCtx.on('llm/stream', function (request, next) {
        if (request?.sessionId === state.session?.id) {
          if (director) assertDirectorToolSurface(state.input, request.tools, state.directorTools)
          if (request.purpose === undefined && Array.isArray(request.messages) && !requestHandledBy(request, BACKGROUND_CONTEXT_POLICY)) {
            const allowed = filterBackgroundMessages(request.messages, state.input)
            if (allowed !== request.messages) {
              return childCtx.llm.stream(markRequestHandled({ ...request, messages: allowed }, BACKGROUND_CONTEXT_POLICY))
            }
          }
        }
        return next()
      }, { global: true })
      childCtx.on('agent/request', async function (_payload, next) {
        const input = state.input || {}
        const inherited = await next()
        const { maxTokens: _oldLimit, ...request } = inherited
        const limit = Number.isSafeInteger(input.maxTokens) && input.maxTokens > 0 ? input.maxTokens : maximumBackgroundTokens(input.selection)
        if (limit !== undefined) request.maxTokens = limit
        return backgroundRequestTemperature(request, input)
      })
    }
  }

  function withPendingRequiredToolsHint(rawResult, pending) {
    const text = str(rawResult)
    if (!pending.length) return text
    const hint = '主结算已结束，但本轮仍有必交插件结算工具尚未成功提交：' + pending.join('、') + '。请不要重复提交主结算，立即调用这些工具完成提交。'
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ ...parsed, pendingRequiredTools: pending, nextAction: hint })
      }
    } catch {}
    return text + '\n' + hint
  }

  function installTaskTools(state, input, session) {
    const tools = input.task === 'stage-director' ? directorTaskTools(input, sharedBackgroundTools) : (Array.isArray(input.tools) ? input.tools : [])
    if (input.task === 'stage-director') state.directorTools = tools
    // director turns end by transaction/model choice, not a call quota.
    const maxToolCalls = input.task === 'stage-director' ? Infinity : Number.isInteger(input.maxToolCalls) && input.maxToolCalls > 0 ? input.maxToolCalls : 8
    let toolCallCount = 0
    let refusedCount = 0
    const readScope = {}
    let removed = false
    const allowed = new Map(tools.map(function (tool) { return [tool.name, tool] }))
    state.taskToolNames = [...allowed.keys()]
    // reply-specific director schemas and own-prefix tasks cannot use the stable background catalogue.
    if ((stableBackgroundTools.length > 0 || state.readCapability) && !['stage-director', 'polish'].includes(input.task) && input.ownPrefix !== true) {
      state.activeToolTask = {
        async execute(tool, args, execution) {
          const registeredShared = sharedByName.get(tool.name)
          const shared = (input.task !== 'character-design' || registeredShared?.allowDuringCharacterDesign === true) ? registeredShared : undefined
          const readable = readTool(state, tool.name)
          const current = readable || allowed.get(tool.name) || (shared && shared.tool)
          if (current === undefined) {
            // Refused calls cost no budget, so a model repeating one must still be stopped.
            refusedCount++
            if (refusedCount > maxToolCalls) {
              execution?.concludeTurn?.()
              return JSON.stringify({ ok: false, retryable: false, message: '多次调用了当前任务不允许的工具，本轮结束。' })
            }
            return JSON.stringify({
              ok: false,
              retryable: true,
              error: '当前任务不允许调用 ' + tool.name + '；请改用：' + (Array.from(allowed.keys()).join('、') || '无工具')
            })
          }
          if (typeof input.stopToolsWhen === 'function' && input.stopToolsWhen()) {
            const pending = state.pendingRequiredTools?.() || []
            if (pending.length) {
              return JSON.stringify({ ok: false, retryable: false, pendingRequiredTools: pending, message: '主结算已经提交完成，请不要重复调用；请继续完成剩余必交插件工具：' + pending.join('、') })
            }
            execution?.concludeTurn?.()
            return JSON.stringify({ ok: false, retryable: false, message: '当前任务已经提交完成，请结束本轮。' })
          }
          if (current.countsTowardLimit !== false) {
            toolCallCount++
            if (toolCallCount > maxToolCalls) {
              return JSON.stringify({ ok: false, retryable: false, message: input.toolLimitMessage || '当前任务的工具调用次数已达上限，请结束本轮。' })
            }
          }
          input.signal?.throwIfAborted()
          const result = readable ? await executeReadTool(state, tool.name, args, {
            anchor: state.sharedAnchor, signal: input.signal, scope: readScope
          }) : shared ? await shared.execute({ input, args, execution })
            : await input.onToolCall({ name: tool.name, arguments: args })
          const mvuStopped = typeof input.stopToolsWhen === 'function' && input.stopToolsWhen()
          const pending = mvuStopped ? (state.pendingRequiredTools?.() || []) : []
          if (mvuStopped && pending.length === 0) execution?.concludeTurn?.()
          return pending.length ? withPendingRequiredToolsHint(result, pending) : str(result)
        }
      }
      // One-off tasks can bring tools that are absent from the resident catalog.
      const active = state.activeToolTask
      const hasTaskRegistrations = input.task === 'character-design' || (input.task === 'plugin' && !state.readCapability)
      const extraDisposers = hasTaskRegistrations ? tools.filter(tool => !stableNames.has(tool.name)).map(tool => state.ctx.tools.register({
        name: tool.name, description: tool.description, parameters: tool.parameters,
        output: { schema: { type: 'string' }, render: function (_args, value) { return [{ type: 'text', text: value }] } },
        execute: (args, execution) => active.execute(tool, args, execution)
      })).filter(dispose => typeof dispose === 'function') : []
      return async function () {
        for (const dispose of extraDisposers.reverse()) await dispose()
        if (state.activeToolTask !== null && state.activeToolTask !== undefined) state.activeToolTask = null
      }
    }
    const stopWhen = typeof input.stopToolsWhen === 'function' ? input.stopToolsWhen : null
    const closeAtLimit = stopWhen !== null || typeof input.writingPreparation?.receiveVariableReply === 'function'
    async function removeTools() {
      if (removed) return
      removed = true
      for (let index = disposers.length - 1; index >= 0; index--) await disposers[index].dispose()
    }
    // The budget closes the tools it counts; one outside it (a task's own submission, which keeps its own attempts) stays
    // callable, so lookups never lock out the call that saves the task's result.
    async function removeCountedTools() {
      for (let index = disposers.length - 1; index >= 0; index--) {
        if (disposers[index].counted) { await disposers[index].dispose(); disposers.splice(index, 1) }
      }
    }
    const disposers = tools.map(function (tool) {
      return { counted: tool.countsTowardLimit !== false, dispose: state.ctx.tools.register({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          output: {
            schema: { type: 'string' },
            render: function (_args, value) { return [{ type: 'text', text: value }] }
          },
          async execute(args, execution) {
            // ignore parallel/late submissions after terminal acceptance.
            if (input.task === 'stage-director' && input.stopToolsWhen?.()) {
              execution?.concludeTurn?.()
              return str(await input.onToolCall({name:tool.name,arguments:args}))
            }
            if (input.task === 'polish' && input.stopToolsWhen?.()) return JSON.stringify({ ok: false, error: '本次精修已完成。' })
            if (tool.countsTowardLimit !== false) {
              toolCallCount++
              if (toolCallCount > maxToolCalls) {
                if (input.task === 'polish') execution?.concludeTurn?.()
                return JSON.stringify({ message: input.toolLimitMessage || '已达到剧本查询上限，请停止查询，基于已有材料开始推理并输出最终候选。' })
              }
            }
            const call = { name: tool.name, arguments: args }
            const shared = input.task === 'stage-director' && usesSharedBackgroundContext(input) ? sharedByName.get(tool.name) : undefined
            input.signal?.throwIfAborted()
            const result = str(shared ? await shared.execute({ input, args, execution }) : await input.onToolCall(call, { signal: input.signal }))
            const complete = stopWhen?.()
            if (complete) execution?.concludeTurn?.()
            if (input.task !== 'polish' && complete) await removeTools()
            else if (input.task !== 'polish' && closeAtLimit && toolCallCount >= maxToolCalls) await removeCountedTools()
            // Rejections are native tool errors, not successful submissions. The
            // same session/step budget remains available for the model's repair.
            if (input.task === 'stage-director' && !shared) {
              const feedback = JSON.parse(result)
              if (feedback.retryable && feedback.errors?.length) throw new Error(result)
            }
            return result
          }
        }) }
    }).filter(function (entry) { return typeof entry.dispose === 'function' })
    return removeTools
  }

  // Hide the latest task (its request and everything after) from the model's
  // surface in the same Session; raw events stay for the trace. Fixed seeds remain.
  async function undoLastTask(session, traceSessionId, agent) {
    const nodes = Array.isArray(session?.surface?.nodes) ? session.surface.nodes : []
    const start = nodes.findLast(seq => {
      const event = sessionEventAt(session, seq)
      return event?.type === 'user/message' && !String(event.data?.id || '').startsWith('tavern-session-prefix:')
    })
    if (start === undefined) return { traceSessionId, undone: false }
    try { rewindBackgroundSurface(session, start - 1, agent) }
    catch (error) { throw new Error('撤销失败，对话未改变。原因：' + str(error?.message || error), { cause: error }) }
    if (typeof options.flushSession === 'function') await options.flushSession(session)
    return { traceSessionId, undone: true }
  }

  async function execute({ agent, state, traceSessionId, persistent }, input) {
    state.session = agent.session
    state.conversationOpening = ''
    state.sharedRequest = null
    state.sharedAnchor = null
    if (input.undoLastTask === true) return undoLastTask(agent.session, traceSessionId, agent)
    const runtimeInput = state.input
    state.sharedAnchor = persistent && !ownsPrefix(input) && typeof options.resolveSharedTaskAnchor === 'function'
      ? await options.resolveSharedTaskAnchor(input) : null
    try {
      if (input.actor && input.checkpoint?.traceSessionId === traceSessionId) {
        const session = agent.session
        const events = sessionEvents(session)
        const boundary = upgradeReferences(events).sequence(input.checkpoint.traceBoundary, 4)
        if (!events.some(event => event.seq === boundary && event.type === 'turn/end')) throw new Error('玩法会话边界不存在')
        if (session.surface.nodes.some(seq => seq > boundary)) {
          // A later summary can replace older messages as well as contain future
          // secrets. Restore the surface as it was at the accepted node.
          const nodes = surfaceNodesAt(events, boundary)
          if (sharedSurfacePrefix(events, session.surface.nodes, nodes) === nodes.length) rewindBackgroundSurface(session, boundary, agent)
          else withSurfaceEditTurn(session, agent, () => restoreSurface(session, nodes))
        }
      } else rewindBackgroundSurface(agent.session, input.actor ? -1 : input.rewindTo, agent, input.rewindFormatVersion || 3)
    }
    catch (error) {
      const failure = new Error('后台历史回退失败，本次任务已停止，未基于旧上下文继续执行。原因：' + str(error?.message || error), { cause: error })
      failure.code = 'BACKGROUND_REWIND_FAILED'
      throw failure
    }
    const idleMs = Number.isFinite(Number(input.idleTimeoutMs)) && Number(input.idleTimeoutMs) > 0
      ? Number(input.idleTimeoutMs)
      : options.modelIdleTimeoutMs
    let stoppingSession = false
    const progress = createBackgroundProgress({ idleMs, onCancel: () => {
      if (!stoppingSession) state.abandoned = true
      agent.cancel?.({ kind: 'user' })
    } })
    state.progress=progress
    runtimeInput.signal=input.signal ? AbortSignal.any([input.signal,progress.signal]) : progress.signal
    const removeTaskTools = installTaskTools(state, runtimeInput, agent.session)
    const items = input.task === 'settlement' && !ownsPrefix(input) ? settlementItems() : null
    const pluginContext = { gameId: str(input.sessionId), turn: Math.max(0, Number(input.turn) || 0) }
    const settlementToolDisposers = []
    let requiredPluginTools = []
    const completedRequiredTools = new Set()
    const pendingRequiredTools = () => requiredPluginTools.filter(name => !completedRequiredTools.has(name))
    const settlementComplete = () => typeof runtimeInput.stopToolsWhen === 'function' && runtimeInput.stopToolsWhen() && pendingRequiredTools().length === 0
    state.pendingRequiredTools = pendingRequiredTools
    const cancel = () => {
      stoppingSession = input.signal.reason instanceof BackgroundSessionStop
      progress.cancel()
    }
    input.signal?.addEventListener('abort', cancel, { once: true })
    let conversationBoundary, taskBoundary
    let firstTaskContext = ''

    try {
      input.signal?.throwIfAborted()
      input.onProgress?.({ type: 'session', traceSessionId, selection: input.selection })
      if (persistent && typeof input.onPersistentSessionReady === 'function') {
        // Persist the native session before publishing its identity, even if the first task fails.
        if (typeof options.flushSession === 'function') await options.flushSession(agent.session)
        await input.onPersistentSessionReady(traceSessionId)
      }
      // keep native tool-call/result history untouched between correction steps.
      const director = input.task === 'stage-director'
      const sharedContext = !ownsPrefix(input)
      if (sharedContext) {
        const existing = readSessionStablePrefix(agent.session)
        const revision = typeof options.resolveStablePrefixRevision === 'function' ? await options.resolveStablePrefixRevision(input) : 0
        const background = existing && revision <= existing.revision ? existing.text : typeof options.resolveStablePrefix === 'function'
          ? await options.resolveStablePrefix(input) : input.backgroundContext
        const prefix = await ensureSessionStablePrefix(agent.session, background, options.stablePrefixStorage, revision)
        // A background session never appends a greeting, so the turn reserved
        // with its system head must close before this task opens its own turn.
        releaseOpeningTurn(agent.session, agent)
        if (prefix && prefix.event !== existing?.event && typeof options.flushSession === 'function') await options.flushSession(agent.session)
      }
      else {
        if (input.task === 'polish' || input.ownPrefix === true) ensureSessionSystemHead(agent.session)
        if (input.conversationOpening) {
          const previous = readSessionStablePrefix(agent.session)
          const opening = previous ? null : await input.conversationOpening()
          const prefix = previous ?? await ensureSessionStablePrefix(agent.session, opening.prefix, options.stablePrefixStorage)
          state.conversationOpening = prefix?.text ?? ''
          firstTaskContext = opening?.context ?? ''
          if (prefix && !previous) await options.flushSession?.(agent.session)
        }
        releaseOpeningTurn(agent.session, agent)
      }
      const worldbook = sharedContext && typeof options.resolveCurrentWorldbook === 'function'
        ? await options.resolveCurrentWorldbook(input) : undefined
      if (sharedContext) state.currentWorldbook = worldbook && typeof worldbook === 'object'
        ? worldbook.staticPrefix ?? worldbook.prefixContext : worldbook
      const turnWorldbook = str(worldbook?.foregroundContext).trim()
      const eventStart = sessionEvents(agent.session).length
      const scriptContext = projectCandidateScriptContext(agent.session, input)
      // Append authoritative changes so prior requests keep a reusable system and history prefix.
      const worldbookUpdate = sharedContext ? backgroundWorldbookUpdate(agent.session, worldbook?.snapshots) : null
      const worldbookRecord = worldbookUpdate?.snapshot
      const snapshot = turnWorldbook
        ? worldbookSnapshot(agent.session, [{ ref: 'background:worldbook', text: turnWorldbook }]) : null
      const systemUpdate = input.task === 'candidate' && typeof input.systemPromptText === 'string'
        ? cardSystemPromptSnapshot(agent.session, input.systemPromptText) : null
      let settlementText = ''
      if (items) {
        // Bind the same per-run tool list to the native registry and the task text.
        const { tools, text, required } = await items.prepare(pluginContext)
        requiredPluginTools = required
        const call = items.calls(pluginContext, {
          stopped: settlementComplete,
          onResult(name, _result, ok) {
            if (ok && requiredPluginTools.includes(name)) completedRequiredTools.add(name)
          }
        })
        for (const { name, description, parameters } of tools) {
          const dispose = state.ctx.tools.register({
            name, description, parameters,
            output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
            async execute(args, execution) {
              runtimeInput.signal.throwIfAborted()
              const result = await call(name, args)
              if (settlementComplete()) execution?.concludeTurn?.()
              return result
            }
          })
          if (typeof dispose === 'function') settlementToolDisposers.push(dispose)
          state.taskToolNames.push(name)
        }
        settlementText = text
      }
      const candidateNotes = input.task === 'candidate' && input.candidateRequest?.transient !== true && typeof options.pluginCandidate === 'function'
        ? await options.pluginCandidate()?.sections({ ...pluginContext, source: 'background', settledReply: input.settledReply }).catch(() => []) || [] : []
      const requestOnlyText = candidateNotes.filter(note => note.requestOnly).map(note => note.text).join('\n\n')
      const persistentNotes = candidateNotes.filter(note => !note.requestOnly)
      const candidateText = persistentNotes.length ? promptSection('plugin_task', promptSection('plugin_choice_requirements', persistentNotes.map(note => note.text).join('\n\n'))) : ''
      const ownTaskText = input.task === 'polish' || input.ownPrefix === true
      const taskText = ownTaskText ? (typeof input.taskText === 'function' ? input.taskText() : input.taskText)
        : backgroundTaskPrompt({ input, turnContext: scriptContext?.turnContext ?? input.turnContext, worldbook: snapshot, worldbookUpdate, systemUpdate,
          pluginText: [settlementText, candidateText].filter(Boolean).join('\n\n') })
      runtimeInput.signal.throwIfAborted()
      taskBoundary = completedBoundary(sessionEvents(agent.session)) ?? -1
      if (input.continueOwnConversation || input.ephemeralTurn === true) conversationBoundary = taskBoundary
      if (!sharedContext && !ownTaskText) {
        for (const message of input.messages || []) agent.followup({ ...message, id: randomUUID(), source: message.source || { kind: 'plugin:dsh-tavern' } })
      } else if (input.fromUser === true) {
        state.pendingTurnContext = [firstTaskContext, typeof input.taskContext === 'string' ? input.taskContext.trim() : ''].filter(Boolean).join('\n\n')
        agent.followup({
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: taskText }],
          source: { kind: 'user' }
        })
      } else {
        const messageId = randomUUID()
        if (requestOnlyText) state.candidateRequestNote = { messageId, text: requestOnlyText }
        agent.followup({
          id: messageId,
          role: 'user',
          content: [{ type: 'text', text: [firstTaskContext, typeof input.taskContext === 'string' ? input.taskContext.trim() : '', taskText].filter(Boolean).join('\n\n') }],
          source: { kind: 'plugin:dsh-tavern', ...(input.task ? { task: input.task } : {}), ...(input.writingPreparation ? { form: 'writing-preparation-task' } : {}),
            ...(systemUpdate || worldbookRecord ? { trace: { ...cardSystemPromptSource(systemUpdate),
              ...(worldbookRecord ? { backgroundWorldbookSnapshot: worldbookRecord } : {}) } } : {}),
            ...(snapshot ? { worldbookSnapshot: snapshot } : {}), ...(scriptContext?.body ? {
            candidateScriptWindow: { version: 1, start: taskText.indexOf(scriptContext.body), length: scriptContext.body.length, digest: scriptContext.digest }
          } : {}) }
        })
      }
      await progress.wait(agent.whenIdle())
      input.signal?.throwIfAborted()
      // Transport failure must not become success after an earlier tool submission,
      // including settlement and candidate tasks, not only the director.
      if (director) {
        const usage = lastDirectorProviderUsage(sessionEvents(agent.session), eventStart)
        if (usage) input.onProviderUsage?.(usage)
      }
      const transportFailure = terminalError(sessionEvents(agent.session), eventStart)
      if (transportFailure !== null) throw transportFailure
      const rawResult = finalMessage(sessionEvents(agent.session), eventStart)
      if (rawResult === null) {
        if (typeof runtimeInput.acceptWithoutText !== 'function' || runtimeInput.acceptWithoutText() !== true) {
          if (director) throw new Error('导演模型没有调用工具，请换一个支持工具调用的模型')
          throw new Error(input.task === 'settlement' ? '后台 Agent 没有返回结算文本'
            : input.task === 'plugin' ? '后台 Agent 没有返回任务结果'
              : input.task === 'character-design' ? '人物设计任务没有返回结果' : '后台 Agent 没有返回候选文本')
        }
      }
      const text = rawResult === null ? '' : input.actor ? rawResult.text : rawResult.text.trim()
      const usage = input.actor ? rawResult?.event.data?.usage : undefined
      const events = sessionEvents(agent.session)
      const intermediateText = input.includeIntermediateText === true ? events.slice(eventStart).map(assistantText).filter(Boolean) : undefined
      let traceBoundary = completedBoundary(events)
      if (input.ephemeralTurn === true && conversationBoundary !== undefined && !state.abandoned) {
        rewindBackgroundSurface(agent.session, conversationBoundary, agent)
        await options.flushSession?.(agent.session)
        traceBoundary = conversationBoundary
      } else if (input.task === 'polish' || input.continueOwnConversation) {
        await options.flushSession?.(agent.session)
      }
      const missingRequiredTools = pendingRequiredTools()
      return { text, traceSessionId, persistent, traceBoundary, ...(usage ? { usage } : {}),
        ...(missingRequiredTools.length ? { missingRequiredTools } : {}),
        ...(intermediateText !== undefined ? { intermediateText } : {}) }
    } catch (error) {
      const rewindBoundary = stoppingSession ? taskBoundary : conversationBoundary
      if (rewindBoundary !== undefined && !state.abandoned) {
        try {
          if (stoppingSession) await agent.whenIdle()
          rewindBackgroundSurface(agent.session, rewindBoundary, agent)
          await options.flushSession?.(agent.session)
        } catch { state.abandoned = true }
      }
      throw traceError(stoppingSession ? input.signal.reason : error, traceSessionId, input.task)
    } finally {
      progress.dispose()
      state.progress=null
      input.signal?.removeEventListener('abort', cancel)
      state.pendingRequiredTools = null
      state.taskToolNames = undefined
      state.pendingTurnContext = ''
      state.presetTurn = null
      state.candidateRequestNote = null
      try {
        for (const dispose of settlementToolDisposers.reverse()) await dispose()
      } finally { await removeTaskTools() }
    }
  }

  async function runSharedTask(state, { instruction, signal }) {
    // Loaded only when a shared task runs, like model-calls' tool rounds: hosts without the SDK never import it.
    const { BlockAssembler, createToolResultMessage, createUserMessage } = await import('@deepseek-ai/dsh-llm')
    const snapshot = state.sharedRequest.request
    const request = { ...structuredClone(snapshot), signal,
      messages: [...structuredClone(snapshot.messages), createUserMessage({
        content: [{ type: 'text', text: instruction }], source: { kind: 'plugin:dsh-tavern' }
      })] }
    const bytes = value => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value ?? null), 'utf8')
    // JSON UTF-8 at llm/stream, before adapter projection; system is a subset
    // of messages, not an additional request field or an additive section.
    const measurement = { scope: 'pre-adapter', sections: {
      system: bytes(snapshot.messages.filter(message => message.role === 'system')),
      messages: bytes(snapshot.messages), instruction: bytes(instruction)
    }, toolSchemaBytes: bytes(request.tools ?? []) }
    const sharedIdleMs = Number.isFinite(Number(state.input?.idleTimeoutMs)) && Number(state.input.idleTimeoutMs) > 0
      ? Number(state.input.idleTimeoutMs)
      : options.modelIdleTimeoutMs
    const progress = createBackgroundProgress({ idleMs: sharedIdleMs, onCancel: () => {
      state.sharedRequest = null
      state.sharedAnchor = null
    } })
    state.progress = progress
    request.signal = signal ? AbortSignal.any([signal, progress.signal]) : progress.signal
    const cancel = () => progress.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    let usage
    let toolCalls = 0
    const readScope = {}
    const maxToolCalls = Number.isInteger(state.input.maxToolCalls) && state.input.maxToolCalls > 0 ? state.input.maxToolCalls : 8
    state.runningSharedTask = true
    try {
      request.signal.throwIfAborted()
      return await progress.wait((async () => {
        for (let step = 0; step <= maxToolCalls; step++) {
          request.signal.throwIfAborted()
          await checkReadCapability(state)
          request.signal.throwIfAborted()
          const attemptId = 'shared:' + step
          const assembled = new BlockAssembler()
          let finished = false
          progress.frame({ type: 'start', attemptId })
          for await (const chunk of state.ctx.llm.stream(request)) {
            progress.frame({ type: 'chunk', attemptId, chunk })
            request.signal.throwIfAborted()
            assembled.push(chunk)
            if (chunk.type === 'finish') finished = true
          }
          progress.frame({ type: 'end', attemptId })
          request.signal.throwIfAborted()
          await checkReadCapability(state)
          request.signal.throwIfAborted()
          if (!finished) throw new Error('共享后台任务缺少完成信号')
          if (assembled.finish.kind !== 'stop') throw new Error(assembled.finish.failure?.message || '共享后台任务未正常完成')
          if (assembled.usage) {
            usage ??= {}
            for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
              if (assembled.usage[key] !== undefined) usage[key] = (usage[key] || 0) + assembled.usage[key]
            }
          }
          const message = assembled.message({ provider: request.provider, model: request.model,
            ...(assembled.replayState === undefined ? {} : { replayState: assembled.replayState }) })
          const calls = message.content.filter(block => block.type === 'tool-call')
          if (!calls.length) return { output: message.content.filter(block => block.type === 'text').map(block => block.text).join(''), usage, measurement }
          if (step === maxToolCalls) throw new Error('共享后台任务工具调用已达上限，请使用已有资料完成任务')
          request.messages.push(message)
          for (const call of calls) {
            request.signal.throwIfAborted()
            let text, isError = false
            try {
              if (++toolCalls > maxToolCalls) throw new Error('工具调用已达上限，请使用已有资料完成任务')
              if (!request.tools?.some(tool => tool.name === call.name) || !readTool(state, call.name)) {
                throw new Error('本任务只允许已授权的只读原文查询，不能执行 ' + call.name + '；请改用只读工具或直接完成任务')
              }
              const args = call.arguments ? JSON.parse(call.arguments) : {}
              text = str(await executeReadTool(state, call.name, args, {
                anchor: state.sharedRequest.anchor, signal: request.signal, scope: readScope
              }))
              request.signal.throwIfAborted()
            } catch (error) {
              request.signal.throwIfAborted()
              if (error.code === 'TAVERN_SHARED_SNAPSHOT_UNAVAILABLE') throw error
              isError = true
              text = JSON.stringify({ ok: false, retryable: toolCalls < maxToolCalls, error: str(error.message) })
            }
            request.messages.push(createToolResultMessage({ callId: call.id, content: [{ type: 'text', text }], isError }))
          }
        }
      })())
    } finally {
      progress.dispose()
      state.progress = null
      signal?.removeEventListener('abort', cancel)
      state.runningSharedTask = false
    }
  }

  return Object.freeze({ setup: setupFor, execute, runSharedTask, resolveReadCapability, checkReadCapability })
}
