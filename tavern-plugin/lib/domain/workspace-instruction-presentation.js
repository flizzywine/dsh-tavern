import { markRequestHandled, requestHandledBy } from './request-lineage.js'
import { isPluginSource, sourceProducerName, isSystemPromptSource, isTimeContextMessage, systemPromptSectionText } from './message-source.js'
import reminders from './system-reminders.cjs'

const { tavernIsSkillReminder, tavernIsRuntimeReminder, tavernStripSystemReminders } = reminders

// Request-only filtering: preserve files and durable Session reconciliation state.
const blockedSections = new Set([
  'approval:policy',
  'deployment:persona-prefix',
  'sandbox:policy',
  'working-directory:current',
  'plan:policy',
  'subagent:delegation',
  'harness:source',
  'app:web-surface',
  'team:identity',
  'team:policy',
  'tool:jobs',
  'cordis-dynamic',
])
const isBlockedSection = name => blockedSections.has(name) || /^tool:[^:]+:depth$/.test(name || '')

const blockedUserKinds = new Set([
  'agent-instructions',
  'user-approval',
  'model-selection',
  'working-directory',
  'plan-mode',
  'repeat-tool-reminder',
  'tmux-context',
  'cordis-host-runner',
  'tool-jobs',
  'action-cards',
  'subagent-settled',
  'todo-reminder',
  'plugin-reference',
])
const blockedUserPlugins = new Set([...blockedUserKinds].flatMap(name => [name, '@deepseek-ai/dsh-' + name]))

const blockedDeveloperKinds = new Set(['tool-registry'])
const blockedDeveloperPlugins = new Set(['tool-registry', '@deepseek-ai/dsh-tool-registry'])

const officeSkillName = /^office(?:-docx|-pptx|-xlsx)?$/
const officeCatalogLine = /^- `office(?:-docx|-pptx|-xlsx)?`: [^\n]*\n/gm

// The Tavern profile disables the provider. Old sessions can still replay its catalog.
function presentSkillCatalog(message) {
  const { source } = message
  let changed = false
  const content = message.content.map(block => {
    if (block?.type !== 'text' || typeof block.text !== 'string') return block
    const text = block.text.replace(officeCatalogLine, '')
    if (text === block.text) return block
    changed = true
    return { ...block, text }
  })
  if (!changed) return message
  if (!source.update && !source.incomplete && content.length === 1 &&
    /<available_skills>\s*<\/available_skills>/.test(content[0].text)) return null
  const entries = Array.isArray(source.entries) ? source.entries.filter(entry => !officeSkillName.test(entry?.name)) : undefined
  return { ...message, content, source: entries ? { ...source, entries } : source }
}

function isBlockedHostMessage(message) {
  const source = message?.source
  if (!source || typeof source !== 'object') return false
  if (message.role === 'user') {
    return isTimeContextMessage(message) || blockedUserKinds.has(source.kind) ||
      (isPluginSource(source) && blockedUserPlugins.has(sourceProducerName(source)))
  }
  if (message.role === 'developer') {
    return blockedDeveloperKinds.has(source.kind) ||
      (isPluginSource(source) && blockedDeveloperPlugins.has(sourceProducerName(source)))
  }
  return false
}

function isIndexedSections(sections) {
  return Array.isArray(sections) && sections.some(section =>
    typeof section?.contentIndex === 'number'
    || Number.isInteger(section?.noticeIndex)
    || Array.isArray(section?.noticeIndex)
    || section?.state === 'active'
    || section?.state === 'retired')
}

function remapIndexedSections(sections, indexMap) {
  return sections.flatMap(section => {
    if (!section || typeof section !== 'object') return []
    const next = { ...section }
    if (Number.isInteger(next.contentIndex)) {
      const mapped = indexMap.get(next.contentIndex)
      if (mapped === undefined) return []
      next.contentIndex = mapped
    }
    if (Number.isInteger(next.noticeIndex)) {
      const mapped = indexMap.get(next.noticeIndex)
      if (mapped !== undefined) next.noticeIndex = mapped
      else delete next.noticeIndex
    } else if (Array.isArray(next.noticeIndex)) {
      const mappedNotices = next.noticeIndex.map(idx => indexMap.get(idx)).filter(idx => idx !== undefined)
      if (mappedNotices.length > 0) next.noticeIndex = mappedNotices
      else delete next.noticeIndex
    }
    return [next]
  })
}

function hasNonBlankContent(content) {
  return content.length > 0 && content.some(block => block?.type !== 'text' || String(block.text || '').trim() !== '')
}

function stripContentReminders(rawContent, blockedBlocks = null) {
  const content = []
  const indexMap = new Map()
  let stripped = false
  for (let index = 0; index < rawContent.length; index++) {
    if (blockedBlocks?.has(index)) continue
    const block = rawContent[index]
    if (block?.type === 'text' && typeof block.text === 'string') {
      const text = tavernStripSystemReminders(block.text)
      if (text !== block.text) {
        stripped = true
        if (!text.trim()) continue
        indexMap.set(index, content.length)
        content.push({ ...block, text })
        continue
      }
    }
    indexMap.set(index, content.length)
    content.push(block)
  }
  return { content, indexMap, stripped }
}

export function presentWorkspaceInstructions(request) {
  if (!Array.isArray(request?.messages)) return request
  let changed = false
  const messages = request.messages.flatMap(message => {
    const source = message?.source
    if (message?.role === 'user' && source?.kind === 'skill-catalog' && Array.isArray(message.content)) {
      const catalog = presentSkillCatalog(message)
      changed ||= catalog !== message
      return catalog ? [catalog] : []
    }
    if (isBlockedHostMessage(message) || (message?.role === 'user' && tavernIsRuntimeReminder(source))) {
      changed = true
      return []
    }
    const isRuntimeContext = message?.role === 'user' &&
      (source?.kind === 'runtime-context' || isSystemPromptSource(source))
    const isSystemPrompt = message?.role === 'system' && isSystemPromptSource(source)
    if (isRuntimeContext || isSystemPrompt) {
      if (!Array.isArray(source.sections)) {
        if (isRuntimeContext) {
          changed = true
          return []
        }
      } else {
        const sections = source.sections.filter(section => !isBlockedSection(section?.name))
        if (sections.length !== source.sections.length) {
          changed = true
          if (!isIndexedSections(source.sections)) {
            const normalized = sections.map(section => ({ ...section, text: systemPromptSectionText(section, message.content) }))
            const body = tavernStripSystemReminders(normalized.map(section => section.text).filter(Boolean).join('\n\n'))
            if (!body.trim()) return []
            const text = message.role === 'user'
              ? 'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\n' + body : body
            return [{ ...message, source: { ...source, sections: normalized }, content: [{ type: 'text', text }] }]
          }
          if (sections.length === 0) return []
          const blockedBlocks = new Set()
          for (const section of source.sections) {
            if (!isBlockedSection(section?.name)) continue
            if (Number.isInteger(section.contentIndex)) blockedBlocks.add(section.contentIndex)
            if (Number.isInteger(section.noticeIndex)) blockedBlocks.add(section.noticeIndex)
            else if (Array.isArray(section.noticeIndex)) {
              for (const index of section.noticeIndex) {
                if (Number.isInteger(index)) blockedBlocks.add(index)
              }
            }
          }
          const rawContent = Array.isArray(message.content) ? message.content : []
          const { content: nextContent, indexMap } = stripContentReminders(rawContent, blockedBlocks)
          const remappedSections = remapIndexedSections(sections, indexMap)
          if (remappedSections.length === 0 || !hasNonBlankContent(nextContent)) return []
          return [{ ...message, source: { ...source, sections: remappedSections }, content: nextContent }]
        }
      }
    }
    const synthetic = ['system', 'developer'].includes(message?.role) || (message?.role === 'user' && source && source.kind !== 'user')
    if (synthetic &&
      !tavernIsSkillReminder(source) && Array.isArray(message.content)) {
      const { content, indexMap, stripped } = stripContentReminders(message.content)
      if (stripped) {
        changed = true
        if (isSystemPrompt && isIndexedSections(source.sections)) {
          if (!hasNonBlankContent(content)) return []
          const remappedSections = remapIndexedSections(source.sections, indexMap)
          if (remappedSections.length === 0) return []
          return [{ ...message, source: { ...source, sections: remappedSections }, content }]
        }
        return content.length ? [{ ...message, content }] : []
      }
    }
    return [message]
  })
  const system = typeof request.system === 'string' ? tavernStripSystemReminders(request.system) : request.system
  if (system !== request.system) return { ...request, system, messages }
  return changed ? { ...request, messages } : request
}

const PRESENTED = 'workspace-instructions'

export function installWorkspaceInstructionPresentation(ctx, ownsSession) {
  ctx.on('llm/stream', (request, next) => (async function * () {
    if (request?.sessionId && !requestHandledBy(request, PRESENTED) && await ownsSession(request.sessionId)) {
      const presented = presentWorkspaceInstructions(request)
      if (presented !== request) {
        yield * ctx.llm.stream(markRequestHandled(presented, PRESENTED))
        return
      }
    }
    yield * next()
  })())
}
