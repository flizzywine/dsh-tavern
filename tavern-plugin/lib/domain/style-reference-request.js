import { isCompactionCheckpointMessage } from './compaction-checkpoint.js'
import { isProducerSource } from './message-source.js'
import { hasProviderContent } from './provider-message-content.js'
import { isTurnInput } from './session-turn-input.js'
import { STYLE_REFERENCE_SECTION, STYLE_REFERENCE_TOOL_NAME, stripStyleReferenceMarkup } from './style-reference-protocol.cjs'

function isStyleReferenceSection(section) {
  const source = section?.source
  return section?.name === STYLE_REFERENCE_SECTION
    || (source?.stage === 'plugin' && source.plugin === 'dsh-tavern' && source.name === 'style-reference' && source.writingReference !== true)
    || (source?.stage === 'context-plan' && source.sectionKind === 'style-reference')
}

function isIndexedSystemSections(role, sections) {
  return role === 'system' && sections.some(section =>
    typeof section?.contentIndex === 'number'
    || Number.isInteger(section?.noticeIndex)
    || Array.isArray(section?.noticeIndex)
    || section?.state === 'active'
    || section?.state === 'retired')
}

function collectBlockedIndices(sections) {
  const blocked = new Set()
  for (const section of sections) {
    if (Number.isInteger(section?.contentIndex)) blocked.add(section.contentIndex)
    if (Number.isInteger(section?.noticeIndex)) blocked.add(section.noticeIndex)
    else if (Array.isArray(section?.noticeIndex)) {
      for (const index of section.noticeIndex) {
        if (Number.isInteger(index)) blocked.add(index)
      }
    }
  }
  return blocked
}

function remapIndexedSections(sections, indexMap) {
  return sections.flatMap(section => {
    if (!section || typeof section !== 'object' || isStyleReferenceSection(section)) return []
    const next = { ...section }
    if (typeof next.contentIndex === 'number') {
      const mapped = indexMap.get(next.contentIndex)
      if (mapped === undefined) return []
      next.contentIndex = mapped
    }
    if (Number.isInteger(next.noticeIndex)) {
      const mapped = indexMap.get(next.noticeIndex)
      if (mapped !== undefined) next.noticeIndex = mapped
      else delete next.noticeIndex
    } else if (Array.isArray(next.noticeIndex)) {
      const mappedNotices = next.noticeIndex.map(index => indexMap.get(index)).filter(index => index !== undefined)
      if (mappedNotices.length > 0) next.noticeIndex = mappedNotices
      else delete next.noticeIndex
    }
    return [next]
  })
}

function isStyleCall(block) {
  return block?.type === 'tool-call' && block.name === STYLE_REFERENCE_TOOL_NAME
}

const DROPPED_BLOCK = Symbol('dropped-block')

function projectBlock(block, { role, styleCallIds, hasStyleCall, stripText, legacyStyleSections }) {
  if (isStyleCall(block)) return DROPPED_BLOCK
  if (block?.type === 'tool-result' && styleCallIds.has(block.toolCallId)) return DROPPED_BLOCK
  if (role === 'developer' && block?.toolName === STYLE_REFERENCE_TOOL_NAME) return DROPPED_BLOCK
  if (role === 'assistant' && block?.type === 'reasoning') {
    const text = typeof block.text === 'string' ? block.text : ''
    if (hasStyleCall || text.includes(STYLE_REFERENCE_TOOL_NAME) || stripStyleReferenceMarkup(text) !== text) return DROPPED_BLOCK
  }
  if (!stripText || block?.type !== 'text' || typeof block.text !== 'string') return block
  let text = block.text
  for (const section of legacyStyleSections) {
    if (section.text) text = text.replace(section.text, '')
  }
  text = stripStyleReferenceMarkup(text)
  if (text === block.text) return block
  return text.trim() ? { ...block, text } : DROPPED_BLOCK
}

function projectMessage(message, styleCallIds) {
  const { role, source, content } = message
  if (role === 'tool' && styleCallIds.has(message.toolCallId)) return null
  if (!Array.isArray(content)) return message

  const frame = role === 'user' && isProducerSource(source, 'dsh-tavern') && source.form === 'foreground-frame'
  const sections = (frame || role === 'system') && Array.isArray(source?.sections) ? source.sections : []
  const indexed = isIndexedSystemSections(role, sections)
  const styleSections = sections.filter(isStyleReferenceSection)
  const blockedIndices = indexed ? collectBlockedIndices(styleSections) : null
  const hasStyleCall = role === 'assistant' && content.some(isStyleCall)
  const stripText = role === 'system' || role === 'assistant' || frame || isCompactionCheckpointMessage(message)
  const blocks = []
  const indexMap = indexed ? new Map() : null
  for (let index = 0; index < content.length; index++) {
    if (blockedIndices?.has(index)) continue
    const projectedBlock = projectBlock(content[index], {
      role,
      styleCallIds,
      hasStyleCall,
      stripText,
      legacyStyleSections: indexed ? [] : styleSections,
    })
    if (projectedBlock === DROPPED_BLOCK) continue
    if (indexMap) indexMap.set(index, blocks.length)
    blocks.push(projectedBlock)
  }
  const blocksChanged = blocks.length !== content.length || blocks.some((block, index) => block !== content[index])
  if (!styleSections.length && !blocksChanged) return message

  // Native replay metadata indexes the original response blocks.
  const { replayState, ...projectedSource } = source || {}
  if (indexed) {
    if (styleSections.length || blocksChanged) projectedSource.sections = remapIndexedSections(sections, indexMap)
  } else if (styleSections.length) {
    projectedSource.sections = sections.filter(section => !isStyleReferenceSection(section))
  }
  const projected = { ...message, content: blocks, ...(source ? { source: projectedSource } : {}) }
  if (!blocks.length || !hasProviderContent(projected)) return null
  if (indexed && sections.length && !projectedSource.sections?.length) return null
  return projected
}

function isStyleDeclaration(tool) {
  return tool?.name === STYLE_REFERENCE_TOOL_NAME
}

/** Retire the legacy system instructions and exchanges from earlier turns. */
export function projectWithoutStyleReference(request, { keepCurrentTools = false } = {}) {
  const source = request.messages ?? []
  const input = keepCurrentTools ? source.findLastIndex(isTurnInput) : -1
  const styleCallIds = new Set()
  for (const [index, message] of source.entries()) {
    if (input >= 0 && index >= input) break
    if (message.role !== 'assistant') continue
    for (const block of message.content ?? []) {
      if (isStyleCall(block)) styleCallIds.add(block.id)
    }
  }
  const messages = source.map((message, index) => input >= 0 && index >= input ? message : projectMessage(message, styleCallIds))
  const messagesChanged = messages.some((message, index) => message !== source[index])
  const system = typeof request.system === 'string' ? stripStyleReferenceMarkup(request.system) : request.system
  const tools = !keepCurrentTools && request.tools?.some(isStyleDeclaration)
    ? request.tools.filter(tool => !isStyleDeclaration(tool)) : request.tools
  const history = request.toolHistory
  const staleHistory = !keepCurrentTools && (history?.tools?.some(isStyleDeclaration) ||
    history?.updates?.some(update => update.additions?.some(isStyleDeclaration)))
  if (!messagesChanged && system === request.system && tools === request.tools && !staleHistory) return request

  const projected = { ...request }
  if (messagesChanged) projected.messages = messages.filter(Boolean)
  if (tools !== request.tools) projected.tools = tools
  if (system !== request.system) projected.system = system
  if (staleHistory) delete projected.toolHistory
  return projected
}

/** Writing references belong to the request that selected them. Keep the saved frame for inspection. */
export function projectPriorWritingReferences(messages) {
  const input = messages.findLastIndex(isTurnInput)
  if (input <= 0) return messages
  let changed = false
  const projected = messages.flatMap((message, index) => {
    const source = message?.source
    if (index >= input || message?.role !== 'user' || !isProducerSource(source, 'dsh-tavern') || source.form !== 'foreground-frame') return [message]
    const sections = Array.isArray(source.sections) ? source.sections : []
    const references = sections.filter(section => section?.source?.writingReference === true)
    if (!references.length) return [message]
    changed = true
    const content = (message.content || []).flatMap(block => {
      if (block?.type !== 'text' || typeof block.text !== 'string') return [block]
      const text = references.reduce((value, section) => value.replace(section.text, ''), block.text).trim()
      return text ? [{ ...block, text }] : []
    })
    if (!content.length) return []
    return [{ ...message, content, source: { ...source, sections: sections.filter(section => !references.includes(section)) } }]
  })
  return changed ? projected : messages
}
