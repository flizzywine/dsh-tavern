import { isCompactionCheckpointMessage } from './compaction-checkpoint.js'
import { inputKind } from './session-turn-input.js'
import { promptSection } from './prompt-section.js'
import { withCurrentWorldbook } from './session-stable-prefix.js'
import { normalizeRuntimeRequestRoles, runtimePresetPhaseMessages } from './runtime-preset-lifecycle.js'
import { STORY_SUBMIT_TOOL_NAME } from './story-tool-submission.js'
import { stripWritingSystemReminders, writingRequestMessages } from './writing-system-reminders.js'
import { stripInitVarBlocks } from './reply-presentation.js'
import receipts from './writing-material-receipts.cjs'

export const PURE_WRITING_REQUEST = 'pure-writing'
export const WRITING_PREPARATION_REQUEST = 'writing-preparation'
export const WRITING_SKILL_TOOL = 'load_writing_skill'

const KEEP_FIXED_SECTIONS = new Set([
  'tavern:system-append',
  'tavern:character-card',
  'tavern:player-persona',
  'tavern:card-system-prompt',
  'tavern:constant-worldbook',
  'tavern:session-context'
])
const SKIP_CONTEXT_PLAN_SECTIONS = new Set(['world-book-title-hints', 'variable-update'])
const { tavernIsWritingInjection, tavernWithoutPrivateWritingReceipts, tavernWritingReceiptSections } = receipts

export function pureWritingTools(tools, { allowSubmitStory = false } = {}) {
  if (!allowSubmitStory) return []
  return (tools || []).filter(tool => tool?.name === STORY_SUBMIT_TOOL_NAME)
}

export function pureWritingFixedSections(sections, frame) {
  const fixed = sections.filter(section => KEEP_FIXED_SECTIONS.has(section.name))
  const prefix = frame?.source?.regenerationMaterials?.worldbookPrefix
  // A prepared empty prefix also supersedes the opening snapshot.
  return typeof prefix === 'string' ? withCurrentWorldbook(fixed, prefix) : fixed
}

/** Keep only pure story history (player inputs, compaction summaries, assistant prose) so prior white-glove injections never break prefix cache. */
function writingConversation(messages) {
  return (messages || []).flatMap(message => {
    if (message?.role === 'user') {
      if (!inputKind(message) && !isCompactionCheckpointMessage(message)) return []
      return message?.content?.length ? [message] : []
    }
    if (message?.role !== 'assistant' || !(message.source?.kind === 'model' || !message.source)) return []
    const content = (message.content || [])
      .filter(block => block.type === 'text')
      .map(block => {
        const cleaned = stripInitVarBlocks(block.text)
        return cleaned === block.text ? block : { ...block, text: cleaned }
      })
    if (!content.some(block => block.text?.trim())) return []
    const { id, role } = message
    const source = message.source && { kind: 'model', provider: message.source.provider, model: message.source.model }
    return [{ id, role, ...(source ? { source } : {}), content }]
  })
}

const PURE_WRITING_SECTION_NAMES = Object.freeze({
  base: 'tavern:story-base',
  card: 'tavern:character-card',
  'card-instruction': 'tavern:card-post-history',
  script: 'tavern:script-reference',
  guide: 'tavern:user-guide'
})

export function pureWritingSystemSections(fixedSections, frame, back = []) {
  const sections = fixedSections
    .filter(section => section && typeof section.text === 'string' && section.text !== '')
    .map(section => ({ name: section.name || '', text: section.text }))
  const variableConstants = new Set(frame.source?.worldBook?.variableConstantRefs ?? frame.source?.worldBook?.messageVariableConstantRefs ?? [])
  const worldbook = (frame.source?.regenerationMaterials?.worldbookEntries || [])
    .filter(entry => variableConstants.has(entry.ref)).map(entry => entry.text).join('\n\n')
  if (worldbook) sections.push({ name: 'tavern:constant-worldbook', text: promptSection('lorebook_constant', worldbook), writingPreparationTail: true })
  const cardSystem = frame.source?.card?.systemPromptText
  if (cardSystem && !sections.some(section => section.name === 'tavern:card-system-prompt')) {
    sections.push({ name: 'tavern:card-system-prompt', text: promptSection('card_system', cardSystem) })
  }
  const hasAutomaticWorldbook = Boolean(frame.source?.worldBook?.automaticContext && String(frame.source.worldBook.automaticContext).trim())
  for (const item of frame.contributions || []) {
    const source = item?.source || {}
    if (!item?.text || source.writingReference === true || source.stage === 'debug-directive') continue
    if (source.stage === 'runtime-preset') {
      sections.push({
        name: 'tavern:runtime-preset-middle',
        text: item.text,
        ...(source.role ? { role: source.role } : {}),
        ...(source.entryId ? { entryId: source.entryId } : {}),
        ...(source.entryName ? { entryName: source.entryName } : {})
      })
    } else if (source.stage === 'context-plan') {
      if (SKIP_CONTEXT_PLAN_SECTIONS.has(source.sectionKind)) continue
      if (source.sectionKind === 'world-book' && hasAutomaticWorldbook) continue
      sections.push({ name: PURE_WRITING_SECTION_NAMES[source.sectionKind] || 'tavern:dsh-system', text: item.text })
    } else if (source.stage === 'plugin') {
      sections.push({ name: source.plugin ? 'tavern:plugin:' + source.plugin : 'tavern:plugin', text: item.text })
    } else if (source.stage && source.stage !== 'player-input') {
      sections.push({ name: 'tavern:' + source.stage, text: item.text })
    }
  }
  for (const entry of back) {
    if (entry?.content) {
      const entryId = entry.id || entry.entryKey || entry.identifier || ''
      const entryName = entry.name || ''
      sections.push({
        name: 'tavern:runtime-preset-back',
        text: entry.content,
        ...(entry.role ? { role: entry.role } : {}),
        ...(entryId ? { entryId } : {}),
        ...(entryName ? { entryName } : {})
      })
    }
  }
  return sections.filter(section => Boolean(section.text))
}

export function pureWritingSystem(fixedSections, frame, back = []) {
  return pureWritingSystemSections(fixedSections, frame, back).map(section => section.text).filter(Boolean).join('\n\n')
}

export function pureWritingContext(system, messages, sections) {
  const conversation = writingConversation(writingRequestMessages(messages || []))
  const inputAt = conversation.findLastIndex(message => message.role === 'user' && inputKind(message))
  if (inputAt < 0) throw new Error('纯净写作找不到本轮玩家输入')
  const context = { system: stripWritingSystemReminders(system), messages: structuredClone(conversation.slice(0, inputAt + 1)) }
  if (sections) {
    const join = entries => stripWritingSystemReminders(entries.map(section => section.text).filter(Boolean).join('\n\n'))
    context.preparation = {
      system: join(sections.filter(section => !section.writingPreparationTail)),
      snapshot: join(sections.filter(section => section.writingPreparationTail))
    }
    const middle = sections.filter(section => section.name === 'tavern:runtime-preset-middle')
    const back = sections.filter(section => section.name === 'tavern:runtime-preset-back')
    if (middle.length || back.length) {
      const presetPhase = entries => ({ entries: entries.map(({ text, role, entryId, entryName }) => ({
        role: role === 'system' || role === 'assistant' || role === 'user' ? role : 'user',
        content: stripWritingSystemReminders(text),
        ...(entryId ? { id: entryId } : {}),
        ...(entryName ? { name: entryName } : {})
      })) })
      context.foregroundPreset = {
        middle: presetPhase(middle),
        back: presetPhase(back),
        system: join(sections.filter(section => section.name !== 'tavern:runtime-preset-middle' && section.name !== 'tavern:runtime-preset-back'))
      }
    }
  }
  return context
}

function writingPreparationHistory(messages) {
  return messages.map(message => {
    if (!tavernIsWritingInjection(message)) return message
    const content = message.content.map(block => {
      if (block?.type !== 'text' || typeof block.text !== 'string') return block
      const references = []
      const kept = []
      for (const { kind, text } of tavernWritingReceiptSections(block.text)) {
        if (kind === '世界书' || kind === '剧情记忆') references.push(text.split(/\r?\n/, 1)[0])
        else kept.push(text)
      }
      if (!references.length) return block
      return { ...block, text: ['【已交接资料索引】\n以下资料的完整正文已在前台上下文中，前台可直接沿用，无需重复查询。\n' + references.join('\n'), ...kept].join('\n\n') }
    })
    return { ...message, content }
  })
}

export function projectWritingPreparationRequest(request, context) {
  // Native history keeps every task for the trace. The foreground conversation
  // already carries previous receipts, so replay only this task's native calls.
  const start = request.messages.findLastIndex(message => message.source?.kind === 'plugin:dsh-tavern'
    && message.source.form === 'writing-preparation-task')
  const current = request.messages.slice(Math.max(0, start)).filter(message => message.role !== 'system')
  const skillCalls = new Set(current.flatMap(message => (Array.isArray(message.content) ? message.content : []).flatMap(block =>
    block.type === 'tool-call' && block.name === WRITING_SKILL_TOOL ? [block.id] : [])))
  const task = current.flatMap(message => message.role === 'tool' && skillCalls.has(message.toolCallId ?? message.source?.callId)
    ? [message] : writingRequestMessages([message]))
  const preparation = start >= 0 && task[0]?.role === 'user' && Array.isArray(task[0].content) && context.preparation
  const messages = structuredClone(preparation ? writingPreparationHistory(context.messages) : context.messages)
  if (preparation?.snapshot) {
    const snapshot = promptSection('writing_current_worldbook', preparation.snapshot)
    task[0] = { ...task[0], content: [...task[0].content, { type: 'text', text: snapshot }] }
  }
  if (context.automaticWorldbook) messages.push(context.automaticWorldbook)
  if (context.worldbookTitleHints) messages.push(context.worldbookTitleHints)
  const skillMessage = writingSkillInjection(task[0]?.id, context.invokedSkills)
  if (skillMessage) messages.push(skillMessage)
  return { ...request, system: preparation ? preparation.system : context.system, messages: [...messages, ...task] }
}

export function writingSkillInjection(id, skills) {
  if (!skills?.length) return undefined
  return {
    id: id + ':writing-skills',
    role: 'user',
    content: skills.map(({ text }) => ({ type: 'text', text })),
    source: {
      kind: 'plugin:dsh-tavern-pure-writer', form: 'inject',
      trace: { writingSkills: skills.map(({ name, path }) => ({ name, path })) }
    }
  }
}

export function pureWritingInjection(frame, material) {
  const text = stripWritingSystemReminders(material || '')
  if (!text.trim()) return undefined
  return {
    id: frame.frameId + ':inject',
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject', trace: { turn: frame.turn } }
  }
}

export function projectPureWritingRequest(request, { context, injection, skillInjection, frame, allowSubmitStory = false }) {
  // Strip any historical white-glove injections from history so the current turn's injection
  // is always appended at the tail and never mutates or shifts cached history prefixes.
  const messages = structuredClone(context.messages).filter(message => !tavernIsWritingInjection(message))
  const preset = context.foregroundPreset
  if (preset) messages.push(...runtimePresetPhaseMessages(preset, 'middle'))
  if (injection) messages.push(injection)
  if (skillInjection) messages.push(skillInjection)
  const referenceText = (frame?.contributions || []).filter(item => item.source?.writingReference === true)
    .map(item => item.text).join('\n\n')
  if (referenceText) messages.push(pureWritingInjection({ ...frame, frameId: frame.frameId + ':reference' }, referenceText))
  if (preset) messages.push(...runtimePresetPhaseMessages(preset, 'back'))
  const debugDirectiveText = (frame?.contributions || []).filter(item => item.source?.stage === 'debug-directive')
    .map(item => item.text).join('\n\n')
  if (debugDirectiveText) messages.push(pureWritingInjection({ ...frame, frameId: frame.frameId + ':debug-directive' }, debugDirectiveText))
  // Existing host protocol choices refer to the tool list that was replaced.
  const { toolChoice, ...base } = request
  return { ...base, system: preset?.system ?? context.system, messages: normalizeRuntimeRequestRoles(messages), tools: pureWritingTools(request.tools, { allowSubmitStory }) }
}
