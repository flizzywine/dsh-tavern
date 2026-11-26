import { isCompactionCheckpointMessage } from './compaction-checkpoint.js'
import { isProducerSource } from './message-source.js'
import { hasProviderContent } from './provider-message-content.js'
import { STYLE_REFERENCE_SECTION, STYLE_REFERENCE_TOOL_NAME, stripStyleReferenceMarkup } from './style-reference-protocol.cjs'

function isStyleReferenceSection(section) {
  const source = section?.source
  return section?.name === STYLE_REFERENCE_SECTION
    || (source?.stage === 'plugin' && source.plugin === 'dsh-tavern' && source.name === 'style-reference')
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

/** Remove inactive style instructions and tool exchanges from a request copy. */
export function projectWithoutStyleReference(request) {
  const source = request.messages ?? []
  const styleCallIds = new Set()
  for (const message of source) {
    if (message.role !== 'assistant') continue
    for (const block of message.content ?? []) {
      if (isStyleCall(block)) styleCallIds.add(block.id)
    }
  }
  const messages = source.map(message => projectMessage(message, styleCallIds))
  const messagesChanged = messages.some((message, index) => message !== source[index])
  const system = typeof request.system === 'string' ? stripStyleReferenceMarkup(request.system) : request.system
  const tools = request.tools?.some(isStyleDeclaration)
    ? request.tools.filter(tool => !isStyleDeclaration(tool)) : request.tools
  const history = request.toolHistory
  const staleHistory = history?.tools?.some(isStyleDeclaration) ||
    history?.updates?.some(update => update.additions?.some(isStyleDeclaration))
  if (!messagesChanged && system === request.system && tools === request.tools && !staleHistory) return request

  const projected = { ...request }
  if (messagesChanged) projected.messages = messages.filter(Boolean)
  if (tools !== request.tools) projected.tools = tools
  if (system !== request.system) projected.system = system
  if (staleHistory) delete projected.toolHistory
  return projected
}
