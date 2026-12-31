import { promptSection } from './prompt-section.js'
import { sessionStablePrefixSections, stableCardName, stableSectionBody } from './session-stable-prefix.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { projectPlayerContent } from './player-input-content.js'
import { presetMacroContext, resolveRuntimePresetMacros } from './runtime-presets.js'
import { deriveMessageContext } from './tavern-macro-engine.js'
import { projectRuntimePresetRequest } from './runtime-preset-lifecycle.js'
import { BODY_GENERATION_PROMPT } from './plugin-body-generation.js'
import {
  STORY_CONTEXT_TOOL_NAME,
  STORY_GENERATE_TOOL_NAME,
  STORY_INPUT_ONLY_PROMPT,
  STORY_SUBMIT_PROMPT,
  STORY_SUBMIT_PROMPT_STRICT,
  STORY_SUBMIT_THINK_NOTE,
  STORY_SUBMIT_TOOL_NAME,
  buildStorySubmitWireSchema
} from './story-tool-submission.js'
import { NO_FOREGROUND_TOOLS_PROMPT, pluginToolModeAllows, READ_ATTACHMENT_TOOL } from './foreground-tools.js'
import { isPlayMode, selectPlayTools } from './play-request-policy.js'
import { projectEnvelopeRequest, projectHistoryAsToolCalls } from './history-tool-call.js'
import { projectCleanHistoryToolTraces } from './history-tool-trace-cleaner.js'
import { isAutoToolOnlyModel } from './tool-protocol-enforcement.js'
import { markRequestHandled, requestHandledBy } from './request-lineage.js'
import { inputEventsForTurn, inputKind } from './session-turn-input.js'
import { isProducerSource, isSystemPromptSource } from './message-source.js'
import { markTavernSectionsLiteral } from './literal-sections.js'
import { VIRTUAL_WORLDBOOK_SECTION, virtualWorldbookPromptText } from './worldbook-virtual-surface.js'
import { frameUserInput } from './agent-input-frame.js'
import { hasProviderContent } from './provider-message-content.js'
import { appendSessionEvent, openTurnStep, sessionEvents } from './session-events.js'
import { projectPureWritingRequest, pureWritingContext, pureWritingFixedSections, pureWritingInjection, pureWritingSystemSections, pureWritingTools, writingSkillInjection, PURE_WRITING_REQUEST } from './pure-writing-request.js'
import { projectChatBackedPlayMessages, projectChatHistoryMessages, projectFallbackHistoryPolicy, resolveHistoryCompactionBoundary, sanitizeFallbackPlayMessages, splitCurrentTurnFromRequestMessages } from './chat-request-projection.js'
import { hasUnloadedMessages } from './scoped-messages.js'
import { projectPriorWritingReferences, projectWithoutStyleReference } from './style-reference-request.js'
import { STYLE_REFERENCE_TOOL_NAME } from './style-reference-protocol.cjs'
import { canonicalTavernSkillName } from './tavern-skills.js'
import systemPromptSections from './system-prompt-sections.cjs'

const { buildSystemSectionSpans } = systemPromptSections

const CARD_REFERENCE_SECTIONS = new Set(['tavern:character-card', 'tavern:card-system-prompt', 'tavern:constant-worldbook'])
const CARD_REFERENCE_ORDERS = Object.freeze({
  'tavern:character-card': 112,
  'tavern:card-system-prompt': 114,
  'tavern:constant-worldbook': 116,
})
const deferredWorldbookRestores = new WeakMap()

function isIndexedPromptSource(source) {
  if (!isSystemPromptSource(source) || !Array.isArray(source.sections)) return false
  return source.sections.length === 0 || source.sections.some(section =>
    typeof section?.contentIndex === 'number'
    || Array.isArray(section?.noticeIndex)
    || section?.state === 'active'
    || section?.state === 'retired')
}

function committedIndexedWorldbookState(session) {
  const events = sessionEvents(session)
  let indexed = false
  let needsRebuild = false
  let text
  for (const event of events) {
    if (event?.type === 'compaction/summary') {
      if (indexed) needsRebuild = true
      continue
    }
    if (event?.type !== 'system/message') continue
    const message = event.data?.message
    const source = message?.source
    if (!isSystemPromptSource(source)) continue
    if (source.sections === undefined) {
      text = undefined
      needsRebuild = true
      continue
    }
    if (!Array.isArray(source.sections) || !isIndexedPromptSource(source)) continue
    indexed = true
    if (!source.reset && source.sections.length === 0) continue
    if (source.reset) {
      text = undefined
      needsRebuild = false
    }
    for (const entry of source.sections) {
      if (entry?.name !== VIRTUAL_WORLDBOOK_SECTION) continue
      if (entry.state === 'retired') text = undefined
      else if (Number.isInteger(entry.contentIndex)) {
        text = String(message.content?.[entry.contentIndex]?.text ?? '')
      }
    }
  }
  return { indexed, needsRebuild, hasCommitted: text !== undefined, text: text ?? '' }
}

function dropIndexedSection(message, nameOrSet, { keepUnattributed = false } = {}) {
  const source = message?.source
  const sections = Array.isArray(source?.sections) ? source.sections : []
  const rawContent = Array.isArray(message?.content) ? message.content : []
  const shouldDrop = nameOrSet instanceof Set
    ? name => nameOrSet.has(name)
    : name => name === nameOrSet
  const dropped = new Set()
  for (const entry of sections) {
    if (!shouldDrop(entry?.name)) continue
    if (Number.isInteger(entry.contentIndex)) dropped.add(entry.contentIndex)
    if (Array.isArray(entry.noticeIndex)) {
      for (const idx of entry.noticeIndex) {
        if (Number.isInteger(idx)) dropped.add(idx)
      }
    }
  }
  const content = []
  const indexMap = new Map()
  for (let idx = 0; idx < rawContent.length; idx++) {
    if (dropped.has(idx)) continue
    indexMap.set(idx, content.length)
    content.push(rawContent[idx])
  }
  const nextSections = sections
    .filter(entry => !shouldDrop(entry?.name))
    .map(entry => {
      const next = { ...entry }
      if (Number.isInteger(next.contentIndex)) {
        const mapped = indexMap.get(next.contentIndex)
        if (mapped !== undefined) next.contentIndex = mapped
        else delete next.contentIndex
      }
      if (Array.isArray(next.noticeIndex)) {
        const mapped = next.noticeIndex.map(idx => indexMap.get(idx)).filter(idx => idx !== undefined)
        if (mapped.length > 0) next.noticeIndex = mapped
        else delete next.noticeIndex
      }
      return next
    })
  if (nextSections.length === 0 && !(keepUnattributed && content.length > 0)) return null
  return { ...message, content, source: { ...source, sections: nextSections } }
}

function isMutableIndexedTavernSection(name) {
  return typeof name === 'string' && (name.startsWith('tavern:') || name.startsWith('tavern-plugin:'))
}

// DSH 0.3 records incremental instructions and later retirement notices.
// Tavern replays all system messages before the story, so omit superseded or
// retired mutable Tavern sections from the provider request without rewriting
// session history or touching non-indexed system messages.
export function projectCurrentIndexedSystemSections(messages) {
  const seenNames = new Set()
  let seenReset = false
  let projected
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role !== 'system' || !isIndexedPromptSource(message.source)) continue
    const toDrop = new Set()
    for (const entry of message.source.sections) {
      const name = entry?.name
      if (!isMutableIndexedTavernSection(name)) continue
      if (seenReset || seenNames.has(name) || entry.state === 'retired') {
        toDrop.add(name)
      }
      seenNames.add(name)
    }
    if (toDrop.size > 0) {
      projected ??= messages.slice()
      projected[i] = dropIndexedSection(message, toDrop)
    }
    if (message.source.reset) seenReset = true
  }
  return projected ? projected.filter(Boolean) : messages
}

export function projectCurrentPresetFront(messages) {
  return projectCurrentIndexedSystemSections(messages)
}

// DSH sorts each admission, then persists updates as separate system messages.
// Only the live system append has to lead the provider's assembled prefix.
// Earlier versions were already removed by projectCurrentIndexedSystemSections.
function prependIndexedSystemAppend(messages) {
  const name = 'tavern:system-append'
  let headIndex = -1
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    if (message?.role !== 'system' || !isIndexedPromptSource(message.source) || !message.content?.length) continue
    if (headIndex < 0) headIndex = index
    const entry = message.source.sections.find(section => section?.name === name && Number.isInteger(section.contentIndex))
    if (!entry) continue
    const block = message.content[entry.contentIndex]
    if (block?.type !== 'text' || typeof block.text !== 'string') return messages
    const head = messages[headIndex]
    // A whole-prompt reset may begin with an unattributed supersession notice.
    const insertAt = head.source.reset && !head.source.sections.some(section =>
      section?.contentIndex === 0 || section?.noticeIndex?.includes(0)) ? 1 : 0
    const hasText = block.text.trim() !== ''
    if (hasText && index === headIndex && entry.contentIndex === insertAt && !entry.noticeIndex?.length) return messages

    const projected = messages.slice()
    const rest = dropIndexedSection(message, name, { keepUnattributed: true })
    projected[index] = rest
    if (hasText) {
      const target = index === headIndex ? rest : head
      const content = (target?.content || []).slice()
      content.splice(insertAt, 0, block)
      const shift = i => i >= insertAt ? i + 1 : i
      const sections = (target?.source.sections || []).map(section => ({
        ...section,
        ...(Number.isInteger(section.contentIndex) ? { contentIndex: shift(section.contentIndex) } : {}),
        ...(section.noticeIndex ? { noticeIndex: section.noticeIndex.map(shift) } : {})
      }))
      const { noticeIndex: _noticeIndex, ...instruction } = entry
      projected[headIndex] = { ...head, content, source: {
        ...head.source, sections: [{ ...instruction, contentIndex: insertAt }, ...sections]
      } }
    }
    return projected.filter(Boolean)
  }
  return messages
}

function installDeferredWorldbookAppend(session, signal, section, resolvedText) {
  deferredWorldbookRestores.get(session)?.()
  const body = String(resolvedText ?? '').trim()
  if (!session || typeof session.append !== 'function' || body === '') return
  const targetOrder = typeof section?.order === 'number' && Number.isFinite(section.order) ? section.order : 30
  const hadOwn = Object.prototype.hasOwnProperty.call(session, 'append')
  const ownDescriptor = hadOwn ? Object.getOwnPropertyDescriptor(session, 'append') : null
  const originalAppend = session.append
  let disposed = false
  const restore = () => {
    if (disposed) return
    disposed = true
    deferredWorldbookRestores.delete(session)
    signal?.removeEventListener?.('abort', restore)
    if (session.append !== wrappedAppend) return
    if (hadOwn && ownDescriptor) Object.defineProperty(session, 'append', ownDescriptor)
    else delete session.append
  }
  if (signal) {
    if (signal.aborted) return
    signal.addEventListener('abort', restore, { once: true })
  }
  const wrappedAppend = function (type, data, ...rest) {
    if (type === 'assistant/message' || type === 'turn/end') {
      restore()
      return originalAppend.call(this, type, data, ...rest)
    }
    if (type === 'user/message') {
      const prior = committedIndexedWorldbookState(this)
      restore()
      if (prior.indexed && !prior.needsRebuild && (!prior.hasCommitted || prior.text !== body)) {
        const content = []
        let noticeIndex
        if (prior.hasCommitted) {
          noticeIndex = [content.length]
          content.push({ type: 'text', text: `The following replaces the earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION}.` })
        }
        const contentIndex = content.length
        content.push({ type: 'text', text: body })
        const { turn, step } = openTurnStep(sessionEvents(this))
        originalAppend.call(this, 'system/message', {
          turn: turn ?? 1,
          step: step ?? 1,
          message: {
            id: 'tavern-worldbook:' + randomUUID(),
            role: 'system',
            content,
            source: {
              kind: 'system-prompt',
              sections: [{
                name: VIRTUAL_WORLDBOOK_SECTION,
                order: targetOrder,
                state: 'active',
                contentIndex,
                ...(noticeIndex ? { noticeIndex } : {}),
              }],
            },
          },
        }, { surfaceOp: 'append' })
      }
      return originalAppend.call(this, type, data, ...rest)
    }
    if (type !== 'system/message') return originalAppend.call(this, type, data, ...rest)
    const intent = rest[0]
    const message = data?.message
    const source = message?.source
    // DSH 0.2.3 compaction rebuild clears prior addition nodes before appending the reset:true head.
    // Pass those clearing writes through without disarming the one-shot injector.
    const isAdditionClear = intent?.surfaceOp && typeof intent.surfaceOp === 'object'
      && intent.surfaceOp.op === 'replace'
      && !source?.reset
      && Array.isArray(source?.sections) && source.sections.length === 0
      && (!Array.isArray(message?.content) || message.content.length === 0)
    if (isAdditionClear) return originalAppend.call(this, type, data, ...rest)
    const prior = committedIndexedWorldbookState(this)
    restore()
    let nextData = data
    if (isIndexedPromptSource(source)) {
      if (!source?.reset && !prior.needsRebuild && prior.hasCommitted && prior.text === body) {
        const stripped = dropIndexedSection(message, VIRTUAL_WORLDBOOK_SECTION)
        if (!stripped) return undefined
        return originalAppend.call(this, type, { ...data, message: stripped }, ...rest)
      }
      const content = Array.isArray(message.content) ? message.content.slice() : []
      const sections = source.sections.slice()
      const existingIndex = sections.findIndex(entry => entry?.name === VIRTUAL_WORLDBOOK_SECTION)
      const existing = existingIndex >= 0 ? sections[existingIndex] : null
      const rewriteRetiredNotice = entry => {
        if (!Array.isArray(entry?.noticeIndex)) return
        for (const noticeIdx of entry.noticeIndex) {
          const notice = String(content[noticeIdx]?.text ?? '')
          if (notice.includes('no longer apply')) {
            content[noticeIdx] = { type: 'text', text: `The following replaces the earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION}.` }
          }
        }
      }
      if (existing && Number.isInteger(existing.contentIndex)) {
        if (String(content[existing.contentIndex]?.text ?? '') === '') {
          content[existing.contentIndex] = { type: 'text', text: body }
          rewriteRetiredNotice(existing)
          nextData = { ...data, message: { ...message, content } }
        }
      } else if (existing) {
        rewriteRetiredNotice(existing)
        const idx = content.length
        content.push({ type: 'text', text: body })
        sections[existingIndex] = {
          ...existing,
          order: targetOrder,
          state: 'active',
          contentIndex: idx,
        }
        nextData = { ...data, message: { ...message, content, source: { ...source, sections } } }
      } else {
        let noticeIndex
        if (!source?.reset && prior.hasCommitted) {
          noticeIndex = [content.length]
          content.push({ type: 'text', text: `The following replaces the earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION}.` })
        }
        const idx = content.length
        content.push({ type: 'text', text: body })
        sections.push({
          name: VIRTUAL_WORLDBOOK_SECTION,
          order: targetOrder,
          state: 'active',
          contentIndex: idx,
          ...(noticeIndex ? { noticeIndex } : {}),
        })
        nextData = { ...data, message: { ...message, content, source: { ...source, sections } } }
      }
    }
    return originalAppend.call(this, type, nextData, ...rest)
  }
  Object.defineProperty(session, 'append', { value: wrappedAppend, writable: true, configurable: true, enumerable: false })
  deferredWorldbookRestores.set(session, restore)
}

const RETIRED_PREFERENCE_TOOLS = new Set(['tavern_user_profile_read', 'tavern_user_profile_save', 'tavern_user_profile_save_draft', 'tavern_user_profile_confirm'])

function isRetiredPreferenceCall(block) {
  if (block?.type !== 'tool-call') return false
  if (RETIRED_PREFERENCE_TOOLS.has(block.name)) return true
  if (block.name !== 'skill') return false
  let args = block.arguments
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { return false }
  }
  return canonicalTavernSkillName(args?.name) === 'user-profile'
}

export function projectRetiredPreferenceHistory(messages = []) {
  const calls = new Set()
  for (const message of messages) {
    for (const block of Array.isArray(message.content) ? message.content : []) {
      if (isRetiredPreferenceCall(block)) calls.add(block)
    }
  }
  const callIds = new Set([...calls].map(block => block.id).filter(Boolean))
  let changed = false
  const projected = messages.flatMap(message => {
    const { role, source, content } = message
    if (source?.kind === 'dsh-user-profile' ||
      (source?.kind === 'skill-invocation' && canonicalTavernSkillName(source.name) === 'user-profile') ||
      (role === 'tool' && (callIds.has(message.toolCallId) || RETIRED_PREFERENCE_TOOLS.has(message.toolName)))) {
      changed = true
      return []
    }
    if (!Array.isArray(content)) return [message]
    const hasCall = role === 'assistant' && content.some(block => calls.has(block))
    const blocks = content.filter(block => !calls.has(block) &&
      !(block?.type === 'tool-result' && (callIds.has(block.toolCallId) || RETIRED_PREFERENCE_TOOLS.has(block.toolName))) &&
      !(hasCall && block?.type === 'reasoning'))
    if (blocks.length === content.length) return [message]
    changed = true
    const { replayState, ...projectedSource } = source || {}
    const next = { ...message, content: blocks, ...(source ? { source: projectedSource } : {}) }
    return hasProviderContent(next) ? [next] : []
  })
  return changed ? projected : messages
}
const CARD_PERSONA_SCOPE = '起始任务和 Skill 规定任务步骤、交付物与必要格式。人物卡的设定与提示词用于理解和编辑目标。向用户提问、介绍选项和汇报时，始终沿用以下身份、称呼和语气。回复语言优先遵循用户明确要求，其次沿用以下性格的语言约定。'
// The card Agent resends its system prompt on every tool step and reads live
// files anyway; a large card's reference material would dominate each request.
export const CARD_REFERENCE_WORLDBOOK_LIMIT = 8000
export const CARD_REFERENCE_SECTION_LIMIT = 8000
export const TOOL_PROTOCOL_DIRECTIVE = Symbol.for('dsh-tavern.tool-protocol-directive')

function projectToolsForAgentAdapter(tools, provider, { includeThink = false } = {}) {
  if (str(provider).trim().toLowerCase() !== 'antigravity' || !Array.isArray(tools)) return tools
  let changed = false
  const next = tools.map(tool => {
    if (!tool || tool.name !== STORY_SUBMIT_TOOL_NAME) return tool
    const spec = buildStorySubmitWireSchema({ includeThink, thinkField: 'analysis' })
    changed = true
    return {
      ...tool,
      parameters: {
        ...(tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : {}),
        type: 'object',
        properties: spec.properties,
        required: spec.required
      }
    }
  })
  return changed ? next : tools
}

function hostHandoffToolsFor(tools, storyOutputToolCall) {
  if (!Array.isArray(tools) || tools.length === 0) return []
  const names = new Set(tools.map(tool => str(tool?.name)).filter(Boolean))
  const out = []
  if (storyOutputToolCall === true && names.has(STORY_SUBMIT_TOOL_NAME)) out.push(STORY_SUBMIT_TOOL_NAME)
  if (names.has(STORY_GENERATE_TOOL_NAME)) out.push(STORY_GENERATE_TOOL_NAME)
  return out
}

function hostStepToolsFor(tools, { includeStoryContext = false } = {}) {
  if (!Array.isArray(tools) || tools.length === 0) return []
  const names = new Set(tools.map(tool => str(tool?.name)).filter(Boolean))
  const out = []
  if (includeStoryContext === true && names.has(STORY_CONTEXT_TOOL_NAME)) out.push(STORY_CONTEXT_TOOL_NAME)
  if (names.has(READ_ATTACHMENT_TOOL)) out.push(READ_ATTACHMENT_TOOL)
  return out
}

export function toolProtocolDirectiveOf(request) {
  return request && typeof request === 'object' ? request[TOOL_PROTOCOL_DIRECTIVE] || null : null
}

function cardReferenceSection(section) {
  const text = str(section.text)
  if (section.name === 'tavern:constant-worldbook') {
    const chars = Array.from((stableSectionBody(section.name, text) ?? text).trim()).length
    if (chars <= CARD_REFERENCE_WORLDBOOK_LIMIT) return section
    return { name: section.name, text: promptSection('lorebook_constant', 'About ' + chars + ' characters exceed the preload limit. Read relevant entries with tavern_read_lorebook by keyword or number when needed.') }
  }
  const chars = Array.from(text).length
  if (chars <= CARD_REFERENCE_SECTION_LIMIT) return section
  if (section.name === 'tavern:character-card') {
    const name = stableCardName(text)
    return { name: section.name, text: (name ? promptSection('character_card_name', name) + '\n' : '') + promptSection('character_description', 'About ' + chars + ' characters exceed the preload limit. Read card fields with tavern_read_card when needed.') }
  }
  return { name: section.name, text: promptSection('card_system', 'About ' + chars + ' characters exceed the preload limit. Read system_prompt with tavern_read_card when needed.') }
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function contentText(message) {
  return (Array.isArray(message && message.content) ? message.content : [])
    .filter(function (item) { return item && item.type === 'text' })
    .map(function (item) { return str(item.text) })
    .join('\n')
}

// A provider request carries the player's input or a regenerate attempt;
// legacy replay inputs are resent as the player's own message and never appear here.
function isTurnInput(message) {
  return ['player', 'regenerate'].includes(inputKind(message))
}

function replaceTurnInput(messages, text, { fallback = true } = {}) {
  const result = Array.isArray(messages) ? messages.slice() : []
  const index = result.findIndex(isTurnInput)
  if (index >= 0) {
    const message = result[index]
    result[index] = { ...message, content: projectPlayerContent(message.content, str(text).trim(), { fallback }) }
  }
  return result
}

function isRegenerationInput(message) {
  return inputKind(message) === 'regenerate'
}

function isOriginalPlayerInput(message) {
  return Boolean(message && message.role === 'user' && inputKind(message) === 'player')
}

/**
 * A body replacement is executed as a new append-only Agent turn, but the
 * provider request must look like a fresh sample of the replaced story turn.
 * Keep the original player-message identity, replace only its projected text,
 * and remove the old turn frame/assistant plus the internal retry carrier.
 */
export function projectRegenerationRequestMessages(messages) {
  const source = Array.isArray(messages) ? messages : []
  if (!source.some(isRegenerationInput)) return source
  // Each regeneration attempt re-samples the player input before it. Anchor on
  // each original player input and fold through the latest regeneration attempt
  // before the next player input, rather than only the final attempt in the log:
  // historical failed-tail or save-only regenerations can leave earlier retry
  // carriers on the surface, and folding every such span keeps old bodies,
  // refusals and superseded retry context out of the provider request.
  const spans = []
  let index = 0
  while (index < source.length) {
    if (!isOriginalPlayerInput(source[index])) { index += 1; continue }
    let nextPlayer = index + 1
    let lastRegen = -1
    while (nextPlayer < source.length && !isOriginalPlayerInput(source[nextPlayer])) {
      if (isRegenerationInput(source[nextPlayer])) lastRegen = nextPlayer
      nextPlayer += 1
    }
    if (lastRegen > index) spans.push({ playerIndex: index, regenerationIndex: lastRegen, endIndex: nextPlayer })
    index = nextPlayer
  }
  if (spans.length === 0) return source
  const result = []
  let cursor = 0
  for (const { playerIndex, regenerationIndex, endIndex } of spans) {
    if (playerIndex > cursor) result.push(...source.slice(cursor, playerIndex))
    const projectedPlayer = Object.assign({}, source[playerIndex], {
      content: Array.isArray(source[regenerationIndex].content) ? structuredClone(source[regenerationIndex].content) : []
    })
    // Keep the writing rules the frame adapter saw if the new frame did not supersede them.
    const replaced = source.slice(playerIndex + 1, regenerationIndex)
    const tail = source.slice(regenerationIndex + 1, endIndex)
    const isRulesUpdate = message => message?.role === 'user' &&
      isProducerSource(message.source, 'dsh-tavern') && message.source.trace?.writingRulesSnapshot?.schemaVersion === 1
    const retained = tail.some(isRulesUpdate) ? undefined : replaced.findLast(isRulesUpdate)
    result.push(projectedPlayer)
    if (retained) result.push(retained)
    result.push(...tail)
    cursor = endIndex
  }
  if (cursor < source.length) result.push(...source.slice(cursor))
  return result
}

function snapshotMessage(text) {
  return {
    id: crypto.randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: str(text) }],
    source: {
      kind: 'plugin:dsh-tavern', form: 'snapshot',
      sections: [{ name: 'tavern:turn', text: str(text) }]
    }
  }
}

function isNativeStablePrefix(message) {
  const source = message && message.source
  return str(message && message.id).startsWith('tavern-session-prefix:') && message.role === 'user'
    && isProducerSource(source, 'dsh-tavern')
    && (source.form === 'snapshot' || source.form === 'session-prefix')
}

function projectLegacyOpeningSources(messages) {
  let changed = false
  const projected = (Array.isArray(messages) ? messages : []).map(function (message) {
    const source = message && message.source
    const text = contentText(message)
    if (!str(message && message.id).startsWith('tavern-opening:') || message.role !== 'assistant'
      || !source || source.kind !== 'model' || text === '') return message
    changed = true
    return Object.assign({}, message, {
      source: { kind: 'model', provider: 'dsh-tavern', model: 'character-card' }
    })
  })
  return changed ? projected : messages
}

function legacyDeepSeekReplayBlocks(content) {
  if (!Array.isArray(content) || !content.some(function (block) { return block && block.type === 'reasoning' })) return null
  const blocks = []
  for (const block of content) {
    if (block && block.type === 'reasoning') blocks.push({ type: 'reasoning', thinkingSignature: 'reasoning_content' })
    else if (block && block.type === 'text') blocks.push({ type: 'text' })
    else if (block && block.type === 'tool-call') blocks.push({ type: 'tool-call' })
    else return null
  }
  return blocks
}

/** Restore the provider replay envelope that pre-0.1.2 DSH Sessions lack. */
function projectLegacyDeepSeekReasoningReplay(messages, request) {
  const provider = str(request && request.provider)
  const model = str(request && request.model)
  if (!/^deepseek(?:-|$)/i.test(provider) || str(request && request.reasoningEffort) === 'off') return messages
  let changed = false
  const projected = (Array.isArray(messages) ? messages : []).map(function (message) {
    const source = message && message.source
    if (!source || source.kind !== 'model' || source.replayState !== undefined || str(source.provider) !== provider || str(source.model) !== model) return message
    const blocks = legacyDeepSeekReplayBlocks(message.content)
    if (blocks === null) return message
    changed = true
    return Object.assign({}, message, {
      source: Object.assign({}, source, {
        replayState: {
          response: {
            kind: 'pi-ai', version: 2, api: 'openai-completions', provider, model,
            stopReason: blocks.some(function (block) { return block.type === 'tool-call' }) ? 'toolUse' : 'stop'
          },
          blocks
        }
      })
    })
  })
  return changed ? projected : messages
}

function projectDeepSeekThinkingPassback(messages, request) {
  const provider = str(request && request.provider)
  if (!/^deepseek(?:-|$)/i.test(provider) || str(request && request.reasoningEffort) === 'off') return messages
  let changed = false
  const projected = (Array.isArray(messages) ? messages : []).map(function (message) {
    if (!message || message.role !== 'assistant' || !Array.isArray(message.content)
      || message.content.some(function (block) { return block && block.type === 'reasoning' })) return message
    changed = true
    const source = message.source && message.source.kind === 'model' && message.source.replayState !== undefined
      ? Object.assign({}, message.source, { replayState: undefined }) : message.source
    // DeepSeek thinking requires reasoning_content on every assistant history
    // message. Synthetic Tavern context has no private reasoning to replay, so
    // use a whitespace carrier instead of inventing chain-of-thought content.
    return Object.assign({}, message, {
      content: [{ type: 'reasoning', text: ' ' }].concat(message.content),
      ...(source === message.source ? {} : { source })
    })
  })
  return changed ? projected : messages
}

// Copies made by later hooks (workspace presentation) must still count as projected.
const PROJECTED = 'foreground-projection'

// The preset front phase is part of the native system prompt, so it is recorded in
// the session trajectory like the fixed card background. Every replay of that
// trajectory (manual, scheduled and native compaction) then starts with exactly
// the bytes the foreground sent, and keeps the provider's prefix cache. Projecting
// it only at request time made every compaction request diverge from token one.
// Request evidence only: mark where the front phase sits inside the native system
// message so the request viewer can still label it. Message sources never reach
// the provider, and the trajectory keeps its own unannotated message.
function labelPresetFront(messages, texts) {
  if (!Array.isArray(messages) || !texts?.length) return messages
  const index = messages.findIndex(message => message?.role === 'system' && isSystemPromptSource(message.source))
  const message = messages[index]
  if (Array.isArray(message?.source?.sections) && message.source.sections.some(section => section?.name === 'tavern:runtime-preset-front')) {
    return messages
  }
  const body = (message?.content || []).map(block => block?.type === 'text' ? block.text : '').join('')
  if (index < 0 || !texts.every(text => body.includes(text))) return messages
  const copy = messages.slice()
  copy[index] = { ...message, source: { ...message.source, sections: texts.map(text => ({ name: 'tavern:runtime-preset-front', text })) } }
  return copy
}

function presetFrontSections(snapshot) {
  const entries = Array.isArray(snapshot?.front?.entries) ? snapshot.front.entries : []
  // The front phase is resolved by Tavern's own macro engine; unknown extension macros (for example
  // "{{压缩相邻消息::...}}" from ecosystem preset tools) intentionally stay literal. DSH's strict
  // system-prompt variable scanner would reject any residual {{...}} as a malformed variable, so the
  // section must be non-interpolating to keep those macros verbatim instead of failing the turn.
  // DSH 0.2.3 rejects duplicate assembled section names (`assertDistinctSections`), so combine multiple
  // active front entries into one named section.
  const texts = entries.map(entry => str(entry?.content)).filter(text => text.trim() !== '')
  return texts.length > 0 ? [{ name: 'tavern:runtime-preset-front', text: texts.join('\n\n') }] : []
}

export function createNativePlayOrchestrationStrategy(options) {
  const stagedRequests = options.stagedRequests instanceof Map ? options.stagedRequests : new Map()
  // DSH renders the assembled system sections after pre-step. Keep the empty
  // section for this signal only, so the turn can fill it from its own frame.
  const pendingWorldbookSections = new WeakMap()
  function stageWorldbookSection({ agent, signal }, section) {
    if (section && signal && !signal.aborted) pendingWorldbookSections.set(signal, { agent, section })
  }
  // Digest of system sections that should replace their prior versions when changed.
  const renderedSeriesPrompts = new Map()
  const enteredSeriesPrompts = new Map()
  // Front texts of the step being prepared, only to label the request evidence.
  const frontTexts = new Map()
  // System assembly normally precedes pre-step. Cache the front AND its local
  // writes, so the following phases use the same projection without replay.
  const presetFronts = new Map()
  // 单轮内跨 step 的权威 Chat 投影前缀缓存：
  // step 1 完成时 completeRequest 会清理 stagedRequests，但同一轮 step > 1 工具循环必须逐字节复用 step 1 的前缀，
  // 确保 Prompt Cache 命中与 Anthropic 当轮思考签名不被破坏；仅在轮次结束/报错（clearRequestState）或新轮首步覆盖时释放。
  const frozenTurnContexts = new Map()
  const assembledSystemSections = new Map()
  function recordSystemSections(sessionId, sections) {
    const key = str(sessionId)
    if (!key) return
    assembledSystemSections.delete(key)
    assembledSystemSections.set(key, Array.isArray(sections) ? sections.slice() : [])
    if (assembledSystemSections.size > 128) assembledSystemSections.delete(assembledSystemSections.keys().next().value)
  }
  function systemSectionsFor(sessionId, systemText) {
    const key = str(sessionId)
    if (!key || typeof systemText !== 'string' || !systemText) return []
    return buildSystemSectionSpans(systemText, assembledSystemSections.get(key))
  }
  function resolveFront(sessionId, raw, chat, context) {
    if (!raw) return null
    const card = context.card
    const key = createHash('sha256').update(JSON.stringify([
      chat?.id, chat?.timeline?.branchId, raw.front?.entries ?? (raw.middle || raw.back ? [] : raw.text),
      context.charName, context.persona, context.macroState, card?.description, card?.personality,
      card?.scenario, card?.mes_example, card?.system_prompt, card?.post_history_instructions
    ])).digest('hex')
    const previous = presetFronts.get(sessionId)
    if (previous?.key === key) return previous.result
    const { snapshot, macroState, diagnostics } = resolveRuntimePresetMacros(raw, { ...context, phases: ['front'] })
    const result = { snapshot: { front: snapshot.front }, macroState, diagnostics }
    presetFronts.set(sessionId, { key, result })
    if (presetFronts.size > 128) presetFronts.delete(presetFronts.keys().next().value)
    return result
  }

  async function assembleFront(input) {
    const raw = await options.resolvePreset?.(input.chat)
    const context = presetMacroContext(input.chat)
    return presetFrontSections(resolveFront(input.sessionId, raw, input.chat, context)?.snapshot)
  }

  async function prepareStep(input) {
    const sessionId = input.sessionId
    const payload = input.payload
    const pending = pendingWorldbookSections.get(payload.signal)
    const worldbookSection = pending && pending.agent === payload.agent ? pending.section : undefined
    if (worldbookSection) pendingWorldbookSections.delete(payload.signal)
    const mode = await options.modeFor(sessionId)
    const play = mode === 'story' || mode === 'script'
    const previous = stagedRequests.get(sessionId)
    const firstStep = Number(payload.step) === 1
    const turn = Math.max(0, Number(payload.turn) || 0)
    const branchId = input.chat?.timeline?.branchId
    if (play && !firstStep && previous?.pureWriter && previous.turn === turn &&
        previous.chat?.id === input.chat?.id && previous.chat?.timeline?.branchId === branchId) {
      return { kind: 'enter', messages: input.decision.messages }
    }
    const pureWriter = play && firstStep ? await options.writingPreparation?.forGame(sessionId) : null
    let agentMessages = pureWriter ? input.decision.messages : options.filterMessages(input.decision.messages, mode, {
      session: payload.agent?.session, disabledWritingSkills: input.chat?.disabledWritingSkills
    })
    const initialInputs = firstStep
      ? (payload.messages || []).filter(isTurnInput)
      : inputEventsForTurn(payload.agent?.session, turn, { firstStepOnly: true }).map(event => event.data)
    const primaryInput = initialInputs[0] ?? (payload.messages || []).find(isTurnInput)
    const rawUserText = contentText(primaryInput).trim()
    const firstInputIds = initialInputs.map(message => message.id).filter(Boolean)
    const previousTurn = frozenTurnContexts.get(sessionId)
    const sameTurn = play && !firstStep && previousTurn?.turn === turn && previousTurn.branchId === branchId && previousTurn.chat?.id === input.chat?.id
    if (play && firstStep && !sameTurn && typeof options.assertTurnAlignment === 'function') {
      const aligned = await options.assertTurnAlignment({ sessionId, turn, chat: input.chat, messages: initialInputs })
      if (aligned?.chat) input.chat = aligned.chat
    }
    const regenerate = payload.messages?.some(message => inputKind(message) === 'regenerate') || input.chat?.regenInProgress === true
    let historyPolicy = sameTurn ? previousTurn.historyPolicy : null
    if (play && !sameTurn && typeof options.resolveHistoryPolicy === 'function') {
      try {
        historyPolicy = await options.resolveHistoryPolicy({ gameId: sessionId, turn, mode, trigger: regenerate ? 'regenerate' : 'normal' })
      } catch (error) {
        console.warn('dsh-tavern: 读取上下文历史策略失败，本轮沿用宿主历史设置:', str(error?.message || error))
      }
      payload.signal?.throwIfAborted()
    }
    let historyStartIndex = 0
    const loadHistory = async () => {
      const current = input.chat
      if (!current || !Array.isArray(current.messages)) return current
      const boundary = resolveHistoryCompactionBoundary({ chat: current, session: payload.agent?.session })
      historyStartIndex = boundary.startIndex
      const needsFullAnchorScan = boundary.cutIndex < 0 && Boolean(boundary.summaryMessage)
      const startIndex = needsFullAnchorScan
        ? 0
        : Math.max(0, Math.min(current.messages.length, boundary.startIndex))
      if (!hasUnloadedMessages(current.messages, startIndex) || typeof options.readRequestHistoryChat !== 'function') {
        return current
      }
      try {
        const loaded = await options.readRequestHistoryChat(sessionId, current, payload.agent?.session, startIndex)
        if (loaded && needsFullAnchorScan) historyStartIndex = resolveHistoryCompactionBoundary({ chat: loaded, session: payload.agent?.session }).startIndex
        return loaded || current
      } catch {
        return current
      }
    }
    const authoritativeChat = !play ? input.chat : sameTurn ? previousTurn.chat : await loadHistory()
    let snapshot = sameTurn ? previousTurn.snapshot : null
    let turnMacros = sameTurn ? previousTurn.turnMacros : null
    if (play && !sameTurn) {
      const raw = await options.resolvePreset(input.chat)
      const messageContext = deriveMessageContext({ messages: authoritativeChat?.messages, historyStartIndex,
        regenerationTarget: regenerate ? input.chat?.regenRecovery?.targetMessageUid : undefined,
        currentInput: { text: rawUserText, requestId: input.requestId, regenerate } })
      turnMacros = { messageContext, now: Date.now(), lastGenerationType: regenerate ? 'regenerate' : 'normal',
        ...await options.resolveMacroModel?.(raw, input) }
      if (raw) {
        const context = presetMacroContext(input.chat)
        snapshot = resolveRuntimePresetMacros(raw, {
          ...context, ...turnMacros, resolvedFront: resolveFront(sessionId, raw, input.chat, context),
          randomSeed: randomBytes(16).toString('hex')
        }).snapshot
      }
    }
    let bodyGeneration
    const prepareTurn = () => options.prepareTurn({ sessionId, turn: payload.turn, requestId: input.requestId,
      userText: rawUserText, userContent: primaryInput?.content ?? [], runtimePresetSnapshot: snapshot, turnMacros, signal: payload.signal, bodyGeneration })
    if (pureWriter) {
      enteredSeriesPrompts.delete(sessionId)
      if (firstStep && typeof options.synchronizeTail === 'function') {
        await options.synchronizeTail({ sessionId, chat: input.chat, payload })
      }
      if (typeof options.ensureSessionPrefix === 'function') await options.ensureSessionPrefix(input)
      const prepared = await prepareTurn()
      if (prepared?.duplicate) throw new Error('该消息已由酒馆处理，请勿重复发送')
      const frame = prepared.frame
      agentMessages = replaceTurnInput(agentMessages, frameUserInput(frame).projectedText)
      const foregroundPolicy = typeof options.mvuForegroundPolicyFor === 'function'
        ? await options.mvuForegroundPolicyFor(authoritativeChat, sessionId).catch(() => null)
        : null
      const baseFixed = pureWritingFixedSections(sessionStablePrefixSections(payload.agent.session, '', authoritativeChat, foregroundPolicy), frame)
      const appendText = str(options.systemAppend?.(payload.agent?.session?.id || sessionId)).trim()
      const hasAppend = baseFixed.some(section => section.name === 'tavern:system-append')
      const fixed = [
        ...(appendText && !hasAppend ? [{ name: 'tavern:system-append', text: promptSection('system_append', appendText) }] : []),
        ...presetFrontSections(snapshot),
        ...baseFixed
      ]
      const writingSections = pureWritingSystemSections(fixed, frame, snapshot?.back?.entries)
      if (mode === 'story' && typeof options.foregroundCandidatePrompt === 'function') {
        const candidateText = await options.foregroundCandidatePrompt(input.chat)
        if (candidateText) writingSections.push({ name: 'tavern:foreground-candidates', text: candidateText })
      }
      recordSystemSections(sessionId, writingSections)
      const system = writingSections.map(section => section.text).filter(Boolean).join('\n\n')
      const cleanHistoryToolTraces = typeof options.cleanHistoryToolTraces === 'function' ? (await options.cleanHistoryToolTraces()) === true : false
      const storyOutputToolCall = typeof options.storyOutputToolCall === 'function' ? (await options.storyOutputToolCall(authoritativeChat)) === true : false
      const storyToolThinking = typeof options.storyToolThinking === 'function' ? (await options.storyToolThinking()) === true : false
      stagedRequests.set(sessionId, { pureWriter, frame, system, writingSections, chat: authoritativeChat, session: payload.agent.session, rawUserText, firstInputIds, turn: Math.max(0, Number(payload.turn) || 0), cleanHistoryToolTraces, storyOutputToolCall, storyToolThinking, historyPolicy })
      return { kind: 'enter', messages: agentMessages, startsRequestSeries: true }
    }
    if (play) {
      if (firstStep && typeof options.synchronizeTail === 'function') {
        await options.synchronizeTail({ sessionId, chat: input.chat, payload })
      }
      // Persist/migrate the fixed system snapshot before native request assembly.
      if (typeof options.ensureSessionPrefix === 'function') await options.ensureSessionPrefix(input)
      bodyGeneration = firstStep && options.selectBodyGeneration
        ? await options.selectBodyGeneration(sessionId, payload.signal)
        : await options.bodyGeneration?.(sessionId)
      // A replayed transcript calls a tool. Strict providers reject a call whose
      // declaration is missing, so replay only when this turn offers submit_story;
      // the per-game tool switch can still remove it after the global settings say on.
      const [
        historyWantedRaw,
        outputWantedRaw,
        thinkWantedRaw,
        cleanHistoryToolTracesRaw,
        visibleList,
        historyLayoutRaw
      ] = await Promise.all([
        typeof options.historyToolCall === 'function' ? options.historyToolCall() : false,
        typeof options.storyOutputToolCall === 'function' ? options.storyOutputToolCall(input.chat) : false,
        typeof options.storyToolThinking === 'function' ? options.storyToolThinking() : false,
        typeof options.cleanHistoryToolTraces === 'function' ? options.cleanHistoryToolTraces() : false,
        typeof options.visibleTools === 'function' ? options.visibleTools(sessionId, undefined, bodyGeneration) : null,
        typeof options.historyLayout === 'function' ? options.historyLayout() : 'story'
      ])
      const historyWanted = historyWantedRaw === true
      const pluginGeneration = bodyGeneration?.mode?.startsWith('plugin-')
      const outputWanted = !pluginGeneration && outputWantedRaw === true
      const thinkWanted = thinkWantedRaw === true
      const cleanHistoryToolTraces = cleanHistoryToolTracesRaw === true
      const submitVisible = visibleList === null || visibleList.includes(STORY_SUBMIT_TOOL_NAME)
      const contextToolVisible = visibleList === null || visibleList.includes(STORY_CONTEXT_TOOL_NAME)
      const callableToolNames = Array.isArray(visibleList)
        ? visibleList.filter(name => name !== STORY_CONTEXT_TOOL_NAME)
        : [STORY_SUBMIT_TOOL_NAME]
      const submitOffered = historyWanted && submitVisible
      stagedRequests.set(sessionId, {
        turn: Math.max(0, Number(payload.turn) || 0),
        step: Math.max(1, Number(payload.step) || 1),
        scope: 'foreground',
        snapshot: snapshot || null,
        // Resolved here because the request projection below is synchronous.
        historyToolCall: submitOffered,
        storyOutputToolCall: outputWanted && submitVisible,
        storyToolThinking: thinkWanted,
        cleanHistoryToolTraces,
        contextToolVisible,
        callableToolNames,
        historyLayout: String(historyLayoutRaw || 'story')
      })
    }
    if (firstStep) {
      const prepared = await prepareTurn()
      if (prepared && prepared.duplicate) throw new Error('该消息已由酒馆处理，请勿重复发送')
      if (play) {
        const source = prepared.frame.source
        const worldbookPrefix = source?.regenerationMaterials?.worldbookPrefix
        if (worldbookSection && !input.chat?.regenInProgress && source?.worldBook?.virtualWorldbook && typeof worldbookPrefix === 'string') {
          const resolved = virtualWorldbookPromptText(worldbookPrefix)
          worldbookSection.text = resolved
          installDeferredWorldbookAppend(payload.agent?.session, payload.signal, worldbookSection, resolved)
        }
        const hasPresetBack = Array.isArray(snapshot?.back?.entries) && snapshot.back.entries.some(entry => str(entry?.content).trim() !== '')
        agentMessages = replaceTurnInput(agentMessages, frameUserInput(prepared.frame).projectedText, { fallback: !hasPresetBack })
        const keepOffSurface = options.keepTransientFramesOffSurface === true && Array.isArray(authoritativeChat?.messages)
        const adapted = keepOffSurface
          ? options.appendFrame({ messages: [], frame: prepared.frame, step: payload.step, session: null })
          : options.appendFrame({ messages: agentMessages, frame: prepared.frame, step: payload.step, session: payload.agent?.session })
        if (!keepOffSurface) agentMessages = adapted.messages
        options.recordFrame(sessionId, prepared.frame, adapted.receipt)
        frozenTurnContexts.set(sessionId, {
          turn, branchId, snapshot, turnMacros,
          chat: authoritativeChat,
          session: payload.agent?.session,
          frame: prepared.frame,
          rawUserText, firstInputIds,
          keepOffSurface,
          stagedTurnContext: keepOffSurface ? (Array.isArray(adapted.messages) ? adapted.messages.slice() : []) : [],
          projectedTurn: null,
          historyPolicy
        })
      } else if (str(prepared.text).trim() !== '') {
        agentMessages = agentMessages.concat([snapshotMessage(prepared.text)])
      }
    } else if (play && !sameTurn) {
      const keepOffSurface = options.keepTransientFramesOffSurface === true && Array.isArray(authoritativeChat?.messages)
      frozenTurnContexts.set(sessionId, {
        turn, branchId, snapshot, turnMacros, chat: authoritativeChat, session: payload.agent?.session,
        frame: null, rawUserText, firstInputIds, keepOffSurface, stagedTurnContext: [], projectedTurn: null, historyPolicy
      })
    }
    if (!play) return { kind: 'enter', messages: agentMessages }
    // Models that update the system prompt in history would otherwise append the
    // new prompt after the old one, leaving a switched-out preset at the head.
    // A new request series makes DSH replace the head instead. Unknown history
    // (first step since startup) starts one too; it is a no-op when nothing changed.
    const seriesPrompt = renderedSeriesPrompts.get(sessionId) ?? ''
    const switched = enteredSeriesPrompts.get(sessionId) !== seriesPrompt
    enteredSeriesPrompts.set(sessionId, seriesPrompt)
    return { kind: 'enter', messages: agentMessages, ...(switched ? { startsRequestSeries: true } : {}) }
  }

  async function prepareWritingRequest(request) {
    const sessionId = str(request.sessionId)
    const staged = stagedRequests.get(sessionId)
    if (!staged?.pureWriter) throw new Error('本轮写作上下文已失效')
    const { frame } = staged
    const split = splitCurrentTurnFromRequestMessages(request.messages, staged.firstInputIds)
    const chatHistory = split && staged.chat
      ? projectChatHistoryMessages({
          chat: staged.chat,
          session: staged.session,
          currentTurn: staged.turn,
          currentInputMessage: split.currentInput,
          rawUserText: staged.rawUserText,
          historyPolicy: staged.historyPolicy || null
        })
      : null
    const rawMessages = chatHistory !== null && split
      ? [...chatHistory, split.currentInput, ...split.additionalInputs, ...split.activeToolLoop]
      : projectFallbackHistoryPolicy(
          sanitizeFallbackPlayMessages(
            projectPriorWritingReferences(projectLegacyOpeningSources(projectRegenerationRequestMessages(projectRetiredPreferenceHistory(request.messages)))),
            staged.chat, staged.firstInputIds
          ), staged.historyPolicy, staged.firstInputIds
        )
    const messages = staged.cleanHistoryToolTraces === true ? projectCleanHistoryToolTraces(rawMessages) : rawMessages
    const context = pureWritingContext(staged.system, projectWithoutStyleReference({ messages }).messages, staged.writingSections)
    if (!staged.preparation) {
      const { provider, model, reasoningEffort } = request
      const foregroundSelection = provider && model ? { provider, model, reasoningEffort } : undefined
      // Use the native /<skill-name> gesture on the original player input even
      // on hosts that omit the native Skill reminder from tool-free requests.
      const skillInvocations = [...staged.rawUserText.matchAll(/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g)].map(match => match[2])
      const nativeInvocations = split?.rawTurnContext.filter(message => message.role === 'user'
        && message.source?.kind === 'skill-invocation' && message.source.form === 'instructions')
        .map(message => message.source.name) ?? []
      staged.preparation = options.writingPreparation.prepare(staged.pureWriter, {
        gameId: sessionId, frame, chat: staged.chat, signal: request.signal, context,
        skillInvocations: [...skillInvocations, ...nativeInvocations], foregroundSelection
      }).then(({ material, skills }) => {
        request.signal?.throwIfAborted()
        const injection = pureWritingInjection(frame, [frame.source?.worldBook?.automaticContext, material].filter(Boolean).join('\n\n'))
        // The player input is already on the native surface. Append the
        // receipt before the reply so later requests and forks keep its place.
        if (injection) appendSessionEvent(staged.session, 'user/message', injection, { surfaceOp: 'append' })
        return { injection, skillInjection: writingSkillInjection(frame.frameId, skills) }
      })
    }
    const preparation = staged.preparation
    let handoff
    try {
      handoff = await preparation
    } catch (error) {
      if (staged.preparation === preparation) staged.preparation = undefined
      throw error
    }
    options.recordFrame(sessionId, frame, { appended: Boolean(handoff.injection || handoff.skillInjection), reason: PURE_WRITING_REQUEST, frameId: frame.frameId })
    const allowSubmitStory = staged.storyOutputToolCall === true || staged.pureWriter.keepSubmitStory === true
    let projected = projectPureWritingRequest(request, { context, ...handoff, frame, allowSubmitStory })
    const replayMessages = projectLegacyDeepSeekReasoningReplay(projected.messages, projected)
    if (replayMessages !== projected.messages) projected = Object.assign({}, projected, { messages: replayMessages })
    const passbackMessages = projectDeepSeekThinkingPassback(projected.messages, projected)
    if (passbackMessages !== projected.messages) projected = Object.assign({}, projected, { messages: passbackMessages })
    if (allowSubmitStory && staged.storyOutputToolCall === true && projected.tools?.some(tool => tool?.name === STORY_SUBMIT_TOOL_NAME)) {
      const submitPrompt = staged.storyToolThinking === true
        ? STORY_SUBMIT_PROMPT_STRICT.replace('</output_method>', STORY_SUBMIT_THINK_NOTE + '\n</output_method>')
        : STORY_SUBMIT_PROMPT_STRICT
      const targetProvider = str(request.provider)
      const targetModel = str(request.model)
      const forceToolChoice = !isAutoToolOnlyModel(targetModel)
      const directive = Object.freeze({
        provider: targetProvider,
        model: targetModel,
        forceToolChoice,
        storyOutputToolCall: true,
        storyToolThinking: staged.storyToolThinking === true,
        allowedToolNames: [STORY_SUBMIT_TOOL_NAME],
        signaturesByCallId: {},
        resolveToolSchema(toolName, ctx) {
          if (toolName !== STORY_SUBMIT_TOOL_NAME) return null
          const includeThink = ctx?.anthropicThinkingStripped === true || (staged.storyToolThinking === true && ctx?.hasNativeThinking !== true)
          const thinkField = ctx?.protocol === 'gemini-native' ? 'analysis' : 'think'
          return buildStorySubmitWireSchema({ includeThink, thinkField })
        }
      })
      const projectedTools = projectToolsForAgentAdapter(projected.tools, targetProvider, {
        includeThink: staged.storyToolThinking === true
      })
      const handoffTools = hostHandoffToolsFor(projectedTools, true)
      projected = Object.assign({}, projected, {
        ...(projectedTools !== projected.tools ? { tools: projectedTools } : {}),
        system: [projected.system, submitPrompt].filter(Boolean).join('\n\n'),
        ...(forceToolChoice ? { toolChoice: 'any' } : {}),
        ...(handoffTools.length > 0 ? { hostHandoffTools: handoffTools } : {}),
        [TOOL_PROTOCOL_DIRECTIVE]: directive
      })
    }
    return markRequestHandled(markRequestHandled(projected, PURE_WRITING_REQUEST), PROJECTED)
  }

  function projectRequest(optionsValue) {
    const sessionId = str(optionsValue && optionsValue.sessionId)
    const staged = stagedRequests.get(sessionId)
    if (optionsValue === null || typeof optionsValue !== 'object' || optionsValue.purpose !== undefined || requestHandledBy(optionsValue, PROJECTED)) return null
    if (staged?.pureWriter) return null
    // Empty surface tombstones preserve append-only history, but are not messages
    // for the provider. Remove them before choosing a regeneration target.
    const sourceMessages = optionsValue.messages || []
    const priorMessages = projectRetiredPreferenceHistory(staged?.scope === 'foreground'
      ? prependIndexedSystemAppend(projectCurrentIndexedSystemSections(sourceMessages))
      : sourceMessages)
    const visibleMessages = priorMessages.filter(hasProviderContent)
    if (staged === undefined) {
      // Card workbench turns are not staged, but they may still carry the empty
      // stable-prefix placeholder.
      // Strict providers reject an empty user message with HTTP 400.
      const messages = visibleMessages.filter(message => !isNativeStablePrefix(message))
      if (priorMessages === sourceMessages && messages.length === sourceMessages.length) return null
      return markRequestHandled(Object.assign({}, optionsValue, { messages }), PROJECTED)
    }
    const baseVisible = visibleMessages.length === priorMessages.length ? priorMessages : visibleMessages
    const frozen = staged.scope === 'foreground' ? frozenTurnContexts.get(sessionId) : null
    const turnContext = frozen?.turn === staged.turn ? frozen : null
    const fallbackMessages = () => projectFallbackHistoryPolicy(
      sanitizeFallbackPlayMessages(projectRegenerationRequestMessages(baseVisible), turnContext?.chat, turnContext?.firstInputIds),
      turnContext?.historyPolicy, turnContext?.firstInputIds
    )
    const chatProjected = turnContext
      ? projectChatBackedPlayMessages({
          messages: baseVisible,
          chat: turnContext.chat,
          session: turnContext.session,
          frame: turnContext.frame,
          staged: turnContext,
          turn: staged.turn,
          rawUserText: turnContext.rawUserText,
          stagedTurnContext: turnContext.stagedTurnContext || [],
          fallbackMessages
        })
      : null
    const regeneratedMessages = chatProjected ?? fallbackMessages()
    const currentMessages = staged.scope === 'foreground' ? projectPriorWritingReferences(regeneratedMessages) : regeneratedMessages
    const nativeMessages = currentMessages.some(isNativeStablePrefix) ? currentMessages.filter(message => !isNativeStablePrefix(message)) : currentMessages
    const nativeRequest = nativeMessages === optionsValue.messages
      ? optionsValue : Object.assign({}, optionsValue, { messages: nativeMessages })
    const baseWithoutStyle = staged.scope === 'foreground' ? projectWithoutStyleReference(nativeRequest, {
      keepCurrentTools: nativeRequest.tools?.some(tool => tool.name === STYLE_REFERENCE_TOOL_NAME)
    }) : nativeRequest
    const cleanedHistoryMessages = staged.scope === 'foreground' && staged.cleanHistoryToolTraces === true
      ? projectCleanHistoryToolTraces(baseWithoutStyle.messages)
      : baseWithoutStyle.messages
    const baseRequest = cleanedHistoryMessages === baseWithoutStyle.messages
      ? baseWithoutStyle
      : Object.assign({}, baseWithoutStyle, { messages: cleanedHistoryMessages })
    // 前台正文的 front 已由 assembleSystemPrompt 写入原生 system prompt；后台任务不走该钩子，须保留完整前／后段。
    const projectionSnapshot = staged.scope === 'background'
      ? staged.snapshot
      : (staged.snapshot ? { ...staged.snapshot, front: null } : null)
    let request = projectRuntimePresetRequest(baseRequest, projectionSnapshot, {
      systemAppend: options.systemAppend?.(sessionId),
      scope: staged.scope,
      turn: staged.turn,
      step: staged.step
    })
    const openingMessages = projectLegacyOpeningSources(request.messages)
    if (openingMessages !== request.messages) request = Object.assign({}, request, { messages: openingMessages })
    const replayMessages = projectLegacyDeepSeekReasoningReplay(request.messages, request)
    if (replayMessages !== request.messages) request = Object.assign({}, request, { messages: replayMessages })
    const passbackMessages = projectDeepSeekThinkingPassback(request.messages, request)
    if (passbackMessages !== request.messages) request = Object.assign({}, request, { messages: passbackMessages })
    const signaturesByCallId = {}
    const targetProvider = str(optionsValue.provider)
    const targetModel = str(optionsValue.model)
    const contextDeclared = !Array.isArray(request.tools)
      ? staged.contextToolVisible !== false
      : request.tools.some(tool => tool?.name === STORY_CONTEXT_TOOL_NAME)
    // Antigravity (dsh-agy-link) flattens synthetic tool-call/tool-result history into plain text,
    // so when `storyInputToolCall` is enabled on antigravity we skip synthetic history rewriting
    // and deliver the context via a real `read_story_context` MCP step tool instead.
    const useAgyContextTool = targetProvider === 'antigravity' && staged.historyToolCall === true && contextDeclared
    const useEnvelope = !useAgyContextTool && staged.historyToolCall === true && staged.historyLayout === 'envelope' && contextDeclared

    if (useEnvelope) {
      const labelledFirst = labelPresetFront(request.messages, frontTexts.get(sessionId))
      const source = labelledFirst
      const inputIndex = splitCurrentTurnFromRequestMessages(source, turnContext?.firstInputIds)?.inputIndex ?? -1
      const enveloped = projectEnvelopeRequest({
        system: str(request.system),
        messages: source,
        toolName: STORY_SUBMIT_TOOL_NAME,
        contextToolName: STORY_CONTEXT_TOOL_NAME,
        includeThink: staged.storyToolThinking === true,
        outputToolCall: staged.storyOutputToolCall === true,
        turn: staged.turn,
        inputIndex,
        targetProvider,
        targetModel,
        signaturesByCallId
      })
      request = Object.assign({}, request, {
        system: enveloped.system,
        messages: enveloped.messages
      })
    } else {
      if (staged.historyToolCall === true && !useAgyContextTool) {
        const source = request.messages
        const inputIndex = splitCurrentTurnFromRequestMessages(source, turnContext?.firstInputIds)?.inputIndex ?? source.length
        const historyMessages = projectHistoryAsToolCalls(source, {
          toolName: STORY_SUBMIT_TOOL_NAME,
          layout: staged.historyLayout,
          includeThink: staged.storyToolThinking === true,
          targetProvider,
          targetModel,
          signaturesByCallId,
          // `everything` deliberately replays the input too, leaving a receipt last.
          preserve: staged.historyLayout === 'everything' ? null : (message, index) => index >= inputIndex && isTurnInput(message)
        })
        if (historyMessages !== request.messages) request = Object.assign({}, request, { messages: historyMessages })
      }
      // DSH's renderer returns '' for no sections; adapters otherwise serialize
      // it as an empty system message. Preserve any explicit non-empty prompt.
      if (request.system === '') {
        request = Object.assign({}, request)
        delete request.system
      }
      const labelled = labelPresetFront(request.messages, frontTexts.get(sessionId))
      if (labelled !== request.messages) request = Object.assign({}, request, { messages: labelled })
    }

    if (staged.storyOutputToolCall === true || staged.historyToolCall === true) {
      const requestToolNames = Array.isArray(request.tools)
        ? request.tools.map(tool => str(tool?.name)).filter(name => name !== '' && name !== STORY_CONTEXT_TOOL_NAME)
        : staged.callableToolNames || [STORY_SUBMIT_TOOL_NAME]
      const forceToolChoice = staged.storyOutputToolCall === true && !isAutoToolOnlyModel(targetModel)
      const directive = Object.freeze({
        provider: targetProvider,
        model: targetModel,
        forceToolChoice,
        storyOutputToolCall: staged.storyOutputToolCall === true,
        storyToolThinking: staged.storyToolThinking === true,
        allowedToolNames: requestToolNames.length > 0 ? requestToolNames : [STORY_SUBMIT_TOOL_NAME],
        signaturesByCallId,
        resolveToolSchema(toolName, ctx) {
          if (toolName !== STORY_SUBMIT_TOOL_NAME) return null
          // 已开启原生思考（且未被强制工具剥离）时不再叠加工具内思考槽，避免双倍思考；
          // Gemini 原生接口按字段名字母序解码，思考字段使用 'analysis' 确保严格排在 'content' 之前。
          const includeThink = ctx?.anthropicThinkingStripped === true || (staged.storyToolThinking === true && ctx?.hasNativeThinking !== true)
          const thinkField = ctx?.protocol === 'gemini-native' ? 'analysis' : 'think'
          return buildStorySubmitWireSchema({ includeThink, thinkField })
        }
      })
      const projectedTools = staged.storyOutputToolCall === true
        ? projectToolsForAgentAdapter(request.tools, targetProvider, { includeThink: staged.storyToolThinking === true })
        : request.tools
      const handoffTools = hostHandoffToolsFor(projectedTools, staged.storyOutputToolCall === true)
      const stepTools = hostStepToolsFor(projectedTools, { includeStoryContext: useAgyContextTool })
      const agyFileAttachmentTool = targetProvider === 'antigravity' && stepTools.includes(READ_ATTACHMENT_TOOL)
        ? READ_ATTACHMENT_TOOL
        : undefined
      request = Object.assign({}, request, {
        ...(projectedTools !== request.tools ? { tools: projectedTools } : {}),
        ...(forceToolChoice ? { toolChoice: 'any' } : {}),
        ...(handoffTools.length > 0 ? { hostHandoffTools: handoffTools } : {}),
        ...(stepTools.length > 0 ? { hostStepTools: stepTools } : {}),
        ...(agyFileAttachmentTool ? { agyFileAttachmentTool } : {}),
        ...(useAgyContextTool ? { agyStoryContextTool: true } : {}),
        [TOOL_PROTOCOL_DIRECTIVE]: directive
      })
    } else {
      const handoffTools = hostHandoffToolsFor(request.tools, false)
      const stepTools = hostStepToolsFor(request.tools)
      const agyFileAttachmentTool = targetProvider === 'antigravity' && stepTools.includes(READ_ATTACHMENT_TOOL)
        ? READ_ATTACHMENT_TOOL
        : undefined
      if (handoffTools.length > 0 || stepTools.length > 0) {
        request = Object.assign({}, request, {
          ...(handoffTools.length > 0 ? { hostHandoffTools: handoffTools } : {}),
          ...(stepTools.length > 0 ? { hostStepTools: stepTools } : {}),
          ...(agyFileAttachmentTool ? { agyFileAttachmentTool } : {})
        })
      }
    }
    if (request === optionsValue) return null
    return markRequestHandled(request, PROJECTED)
  }

  function completeRequest(optionsValue, completed) {
    if (!completed || !requestHandledBy(optionsValue, PROJECTED)) return false
    if (requestHandledBy(optionsValue, PURE_WRITING_REQUEST)) return false
    stagedRequests.delete(str(optionsValue && optionsValue.sessionId))
    return true
  }

  function clearRequestState(sessionId) {
    stagedRequests.delete(str(sessionId))
    frozenTurnContexts.delete(str(sessionId))
    presetFronts.delete(str(sessionId))
    frontTexts.delete(str(sessionId))
    assembledSystemSections.delete(str(sessionId))
  }

  async function assembleSystemPrompt(assembly, input) {
    if (input.pureWriter) {
      const storyOutputToolCall = typeof options.storyOutputToolCall === 'function' ? (await options.storyOutputToolCall(input.chat)) === true : false
      const allowSubmitStory = storyOutputToolCall || input.pureWriter.keepSubmitStory === true
      const front = await assembleFront(input)
      frontTexts.set(input.sessionId, front.map(section => section.text))
      return markTavernSectionsLiteral({
        ...assembly,
        sections: [...front, ...pureWritingFixedSections(input.fixedSystemSections || [])],
        contexts: [],
        tools: pureWritingTools(input.toolDefinitions ?? assembly.tools, { allowSubmitStory })
      })
    }
    const mode = await options.modeFor(input.sessionId)
    const visible = new Set(await options.visibleTools(input.sessionId, input.chat, input.bodyGeneration))
    const playMode = isPlayMode(mode)
    // Play rules arrive in the foreground frame. Still replace the inherited
    // sections explicitly so removing play-mode cannot restore DSH's persona.
    const cardEdit = mode === 'card' && input.chat?.cardEditContext?.version === 1
    const workbenchTask = mode === 'card' ? input.workbenchTask : null
    const inherit = workbenchTask?.inherit
    const fixed = (input.fixedSystemSections || []).filter(section => section.name !== 'tavern:user-preference')
    const sections = mode === 'card' && !cardEdit ? [] : fixed.slice()
    if (mode === 'card' && inherit?.persona !== false) {
      const text = typeof options.cardPersonaText === 'function' ? options.cardPersonaText().trim() : ''
      if (text) sections.push({ name: 'tavern:card-system', text: promptSection('card_agent_persona', CARD_PERSONA_SCOPE + '\n\n' + text) })
    }
    if (mode === 'card' && !cardEdit) {
      // Card material is reference data for the card Agent, not its persona.
      if (inherit?.cardReference !== false) {
        const reference = fixed.filter(section => CARD_REFERENCE_SECTIONS.has(section.name))
        if (reference.length) {
          const note = typeof options.cardReferencePrompt === 'function' ? options.cardReferencePrompt().trim() : ''
          if (note) sections.push({ name: 'tavern:card-reference', text: note })
          sections.push(...reference.map(section => {
            const mapped = cardReferenceSection(section)
            return { ...mapped, order: CARD_REFERENCE_ORDERS[mapped.name] ?? 118 }
          }))
        }
      }
      if (inherit?.workspace !== false) {
        const workspace = options.workspaceContext(input.cwd, input.workspaceProjection)
        if (workspace !== '') sections.push({ name: 'tavern:resource-workspace', text: workspace })
      }
    }
    if (playMode) {
      const front = await assembleFront(input)
      sections.unshift(...front)
      frontTexts.set(input.sessionId, front.map(section => section.text))
    }
    if (playMode) assembly.contexts = []
    else if (Array.isArray(assembly.contexts)) assembly.contexts = assembly.contexts.filter(section => section.name !== 'approval:policy')
    // Some hosts supply tool schemas separately from the waterfall assembly.
    // Missing metadata must not assert that the host offers no tools.
    const knownTools = Array.isArray(assembly.tools) || Array.isArray(input.toolDefinitions)
    const tools = Array.isArray(input.toolDefinitions) ? input.toolDefinitions : assembly.tools || []
    const unlock = names => options.pluginToolsUnlocked ? options.pluginToolsUnlocked(input.sessionId, names) : names
    let finalTools
    if (playMode) {
      const declared = await options.playPluginToolNames?.(input.sessionId, mode) || new Set()
      const selection = await selectPlayTools({ tools, visible, declared, unlock, controlled: options.controlledToolNames,
        disabled: input.chat?.disabledForegroundTools })
      finalTools = selection.tools
      // The settings panel also lists explicitly scoped tools that the player switched off.
      try { options.recordTools?.(input.sessionId, selection.catalog) } catch { /* catalog failures leave the request intact */ }
    } else {
      const pluginNames = tools.map(schema => schema.name).filter(name => !options.controlledToolNames.has(name))
      const unlocked = new Set(await unlock(pluginNames))
      finalTools = tools.filter(schema => options.controlledToolNames.has(schema.name) ? visible.has(schema.name)
        : unlocked.has(schema.name) && pluginToolModeAllows(options.pluginToolModes?.(schema.name), mode))
    }
    const allowlist = await workbenchTask?.tools(finalTools)
    if (allowlist) finalTools = finalTools.filter(schema => allowlist.has(schema.name))
    if (knownTools || allowlist) {
      assembly.tools = finalTools
    }
    const mountedResources = input.chat?.workspace?.mountedResources
    const hasLinkedPlayChat = Array.isArray(mountedResources) && mountedResources.some(resource => resource?.kind === 'play-chat')
    if (mode === 'card' && inherit?.workspace !== false && hasLinkedPlayChat) {
      const linkedContext = typeof options.linkedPlayChatContext === 'function'
        ? await options.linkedPlayChatContext(input.sessionId, input.chat)
        : ''
      if (linkedContext) {
        sections.push({ name: 'tavern:linked-play-chat', text: linkedContext })
      } else if (finalTools.some(tool => tool.name === 'tavern_read_play_chat')) {
        sections.push({ name: 'tavern:play-chat-diagnostics',
          text: '排查已关联的游玩记录时，先调用 tavern_read_play_chat，参数 layer 填 overview。存在多个引用时填对应的 ref。' })
      }
    }
    // The submission contract follows the tools that actually survived the
    // per-game switches and the plugin scopes. When only input replay is on, the
    // tool is declared for the history but the model must write prose directly.
    // The strict wording is only true when submit_story is the single tool.
    if (playMode) {
      const toolNames = new Set(finalTools.map(schema => schema.name))
      const callableCount = [...toolNames].filter(name => name !== STORY_CONTEXT_TOOL_NAME).length
      const outputToolCall = typeof options.storyOutputToolCall === 'function' ? (await options.storyOutputToolCall(input.chat)) === true : false
      const toolThinking = typeof options.storyToolThinking === 'function' ? (await options.storyToolThinking()) === true : false
      const pluginGeneration = visible.has(STORY_GENERATE_TOOL_NAME)
      if (pluginGeneration) {
        sections.push({ name: 'tavern:plugin-body-generation', text: BODY_GENERATION_PROMPT })
      } else if (toolNames.has(STORY_SUBMIT_TOOL_NAME)) {
        if (outputToolCall) {
          const basePrompt = callableCount === 1 ? STORY_SUBMIT_PROMPT_STRICT : STORY_SUBMIT_PROMPT
          const text = toolThinking
            ? basePrompt.replace('</output_method>', STORY_SUBMIT_THINK_NOTE + '\n</output_method>')
            : basePrompt
          sections.push({ name: 'tavern:story-tool-submission', text })
        } else {
          sections.push({ name: 'tavern:story-tool-submission', text: STORY_INPUT_ONLY_PROMPT })
        }
      } else if (knownTools && toolNames.size === 0) {
        sections.push({ name: 'tavern:no-foreground-tools', text: NO_FOREGROUND_TOOLS_PROMPT })
      }
      if (toolNames.has(READ_ATTACHMENT_TOOL)) {
        sections.push({
          name: 'tavern:attachment-access',
          text: [
            '<attachment_access>',
            `本会话已上传文件附件。涉及附件内容时请使用 \`${READ_ATTACHMENT_TOOL}\` 工具：优先用 \`action="search"\` 配合 \`query\` 检索关键词定位，再按命中的 \`offset\` 用 \`action="read"\` 分页读取片段。`,
            '不要使用内置 `read_file` 或 `bash` 读取附件，也不要跳过查阅直接臆测原文内容。',
            '</attachment_access>'
          ].join('\n')
        })
      }
    }
    if (playMode) {
      const instructions = await options.pluginToolInstructions?.(input.sessionId, finalTools.map(tool => tool.name)) || []
      sections.push(...instructions)
      const seriesPrompt = JSON.stringify([frontTexts.get(input.sessionId), instructions])
      renderedSeriesPrompts.set(input.sessionId, createHash('sha256').update(seriesPrompt).digest('hex'))
    }
    if (mode === 'story' && options.foregroundCandidatePrompt) {
      const text = await options.foregroundCandidatePrompt(input.chat)
      if (text) sections.push({ name: 'tavern:foreground-candidates', text })
    }
    const workbenchSection = await workbenchTask?.system(finalTools)
    if (workbenchSection) sections.push(workbenchSection)
    assembly.sections = sections
    return assembly
  }

  function stageTurnContext(sessionId, extraMessages = []) {
    const entry = frozenTurnContexts.get(str(sessionId))
    if (!entry || !Array.isArray(extraMessages) || extraMessages.length === 0) return false
    entry.stagedTurnContext = [...(entry.stagedTurnContext || []), ...extraMessages]
    entry.projectedTurn = null
    return true
  }

  function keepsTransientFramesOffSurface(sessionId) {
    return frozenTurnContexts.get(str(sessionId))?.keepOffSurface === true
  }

  const pureWritingTurn = sessionId => Boolean(stagedRequests.get(sessionId)?.pureWriter)
  return Object.freeze({ kind: 'native-play', prepareStep, prepareWritingRequest, projectRequest, completeRequest, clearRequestState, assembleSystemPrompt, stageWorldbookSection, recordSystemSections, systemSectionsFor, pureWritingTurn, stageTurnContext, keepsTransientFramesOffSurface })
}

export function createForegroundOrchestrationStrategies(options) {
  const nativePlay = createNativePlayOrchestrationStrategy(options.nativePlay)
  async function prepareStep(input) {
    if (input.chat?.requestMode === 'sillytavern') throw new Error('silly 模式已停用')
    if (input.chat?.regenInProgress && Number(input.payload.step) === 1) {
      const inputs = (input.payload.messages || []).filter(isTurnInput)
      const saved = input.chat.regenRecovery
      if (saved?.phase === 'committed' || inputs.length !== 1 || !isRegenerationInput(inputs[0]) ||
          (saved?.id && inputs[0].source.regenerationId !== saved.id)) {
        throw new Error('上一次正文重新生成尚未完成：请点「重新生成正文」完成或恢复它，再发送消息')
      }
    }
    return await nativePlay.prepareStep(input)
  }

  function projectRequest(optionsValue, coordinates) {
    return nativePlay.projectRequest(optionsValue, coordinates)
  }

  function completeRequest(optionsValue, completed) {
    nativePlay.completeRequest(optionsValue, completed)
  }

  function clearRequestState(sessionId) {
    nativePlay.clearRequestState(sessionId)
  }

  async function assembleSystemPrompt(assembly, input) {
    if (input.chat?.requestMode === 'sillytavern') throw new Error('silly 模式已停用')
    return await nativePlay.assembleSystemPrompt(assembly, input)
  }

  return Object.freeze({ prepareStep, prepareWritingRequest: nativePlay.prepareWritingRequest, projectRequest, completeRequest, clearRequestState, assembleSystemPrompt, stageWorldbookSection: nativePlay.stageWorldbookSection, recordSystemSections: nativePlay.recordSystemSections, systemSectionsFor: nativePlay.systemSectionsFor, pureWritingTurn: nativePlay.pureWritingTurn, stageTurnContext: nativePlay.stageTurnContext, keepsTransientFramesOffSurface: nativePlay.keepsTransientFramesOffSurface })
}
