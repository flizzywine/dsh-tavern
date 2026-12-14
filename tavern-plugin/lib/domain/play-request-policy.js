import { isCompactionCheckpointMessage } from './compaction-checkpoint.js'
import { normalizeDisabledForegroundTools, QUERY_LOREBOOK_TOOL, USE_SKILL_TOOL } from './foreground-tools.js'
import { isSystemPromptSource, sourceProducerName, systemPromptSectionText } from './message-source.js'
import { markRequestHandled, requestHandledBy } from './request-lineage.js'
import { hasPlaySkillContext, projectPlaySkillMessages } from './play-skill-context.js'
import { projectScriptRequestContext } from './script-request-context.js'
import reminders from './system-reminders.cjs'

export const isPlayMode = mode => mode === 'story' || mode === 'script'

export function playToolNames({ mode, webSearchEnabled, modTools, storyTools, hideVariableDirectory = false }) {
  return [...modTools, ...(hideVariableDirectory ? [] : ['tavern_read_variables']), USE_SKILL_TOOL,
    ...(mode === 'script' ? ['tavern_read_script'] : []), 'tavern_recall_history', QUERY_LOREBOOK_TOOL,
    ...(webSearchEnabled === true ? ['web_search', 'web_fetch'] : []), ...storyTools]
}

// Unscoped host tools never acquire play access through the registry or the settings menu.
export function playPluginTools(tools, declared, controlled) {
  return tools.filter(tool => typeof tool?.name === 'string' && declared.has(tool.name) && !controlled.has(tool.name))
}

// Single source of truth for play-eligible plugin tools (shared by foreground request
// assembly and the conversation settings catalog).
export async function resolvePlayPluginCatalog({ tools, declared, controlled, unlock }) {
  const plugins = playPluginTools(tools, declared, controlled)
  if (!plugins.length) return []
  const names = plugins.map(tool => tool.name)
  const unlocked = new Set(unlock ? await unlock(names) : names)
  return plugins.filter(tool => unlocked.has(tool.name))
}

export async function selectPlayTools({ tools, visible, declared, controlled, disabled, unlock }) {
  const catalog = await resolvePlayPluginCatalog({ tools, declared, controlled, unlock })
  const off = new Set(normalizeDisabledForegroundTools(disabled))
  const allowed = new Set(catalog.map(tool => tool.name).filter(name => !off.has(name)))
  return { catalog, tools: tools.filter(tool => visible.has(tool?.name) || allowed.has(tool?.name)) }
}

const tavernProducers = new Set(['dsh-tavern', 'dsh-tavern-regen', 'dsh-tavern-replay'])
const playSystemSection = section => /^tavern(?:-plugin)?:/.test(section?.name || '')
const legacyWritingRulesPreface = '【正文固定规则】\n以下规则持续有效，替代此前同名规则；直到另行更新。\n'

function projectWritingRules(message) {
  const block = message.content?.[0]
  const snapshot = message.source.trace?.writingRulesSnapshot
  if (snapshot?.schemaVersion !== 1 || block?.type !== 'text' || typeof block.text !== 'string' || !block.text.startsWith(legacyWritingRulesPreface)) return message
  const stripPreface = text => text.startsWith(legacyWritingRulesPreface) ? '【正文固定规则】\n' + text.slice(legacyWritingRulesPreface.length) : text
  return { ...message,
    content: [{ ...block, text: stripPreface(block.text) }, ...message.content.slice(1)],
    source: { ...message.source, trace: { ...message.source.trace, writingRulesSnapshot: {
      ...snapshot, rendered: typeof snapshot.rendered === 'string' ? stripPreface(snapshot.rendered) : snapshot.rendered
    } } }
  }
}

function labelledSystem(text, systemSections) {
  return (systemSections?.(text) || []).filter(playSystemSection)
    .map(section => ({ name: section.name, text: text.slice(section.start, section.end) }))
    .filter(section => section.text)
}

function playMessage(message, systemSections, writingPreparationActive) {
  const source = message?.source
  const producer = sourceProducerName(source)
  const tavernSource = tavernProducers.has(producer) || (writingPreparationActive && (producer === 'dsh-tavern-pure-writer' || producer === 'dsh-tavern-white-glove'))
  if (message?.role === 'system') {
    if (tavernSource) return message
    if (!isSystemPromptSource(source)) return null
    const body = (message.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n\n')
    const sections = Array.isArray(source.sections) ? source.sections.filter(playSystemSection) : labelledSystem(body, systemSections)
    if (!sections.length) return null
    const text = sections.map(section => systemPromptSectionText(section, message.content)).filter(Boolean).join('\n\n')
    if (!text) return null
    if (text === body && sections.length === source.sections?.length) return message
    const normalized = sections.map(section => ({ ...section, text: systemPromptSectionText(section, message.content) }))
    return { ...message, source: { ...source, sections: normalized }, content: [{ type: 'text', text }] }
  }
  if (message?.role === 'assistant') return !source || source.kind === 'model' || tavernSource ? message : null
  if (message?.role === 'tool') return message
  if (message?.role !== 'user') return null
  if (producer === 'dsh-tavern' && source.form === 'player-identity') return null
  if (producer === 'dsh-tavern' && source.form === 'writing-rules') return projectWritingRules(message)
  if (!source || ['user', 'human'].includes(source.kind) || tavernSource ||
    reminders.tavernIsSkillReminder(source) || isCompactionCheckpointMessage(message)) return message
  return null
}

export function filterPlayMessages(messages, systemSections, { skills, skillToolEnabled = false, writingPreparationActive = false } = {}) {
  if (!Array.isArray(messages)) return messages
  const history = projectScriptRequestContext(messages)
  const projected = skills ? projectPlaySkillMessages(history, skills, skillToolEnabled) : history
  const allowed = projected.map(message => playMessage(message, systemSections, writingPreparationActive))
  return allowed.every((message, index) => message === projected[index]) ? projected : allowed.filter(Boolean)
}

const PROJECTED = 'tavern-play-context'

// Also check at the model boundary. DSH can refresh required contexts after assembly,
// and resumed sessions may still carry previously accepted host messages.
export function installPlayContextPolicy(ctx, { stateFor, systemSectionsFor, skillsFor }) {
  ctx.on('llm/stream', (request, next) => (async function * () {
    const state = request?.sessionId && request.purpose === undefined && !requestHandledBy(request, PROJECTED)
      ? await stateFor(request.sessionId) : null
    if (isPlayMode(state?.mode)) {
      const systemSections = text => systemSectionsFor?.(request.sessionId, text)
      const skillToolEnabled = !normalizeDisabledForegroundTools(state.disabledForegroundTools).includes(USE_SKILL_TOOL)
      const skills = hasPlaySkillContext(request.messages) ? (await skillsFor?.(request.sessionId, state)) || [] : undefined
      const messages = filterPlayMessages(request.messages, systemSections, { skills, skillToolEnabled, writingPreparationActive: state.writingPreparationActive })
      const { toolHistory, system, ...current } = request
      if (typeof system === 'string' && system) {
        // Older hosts render plain `system` text instead of structured system messages.
        const text = labelledSystem(system, systemSections).map(section => section.text).join('\n\n')
        if (text) current.system = text
      }
      yield * ctx.llm.stream(markRequestHandled({ ...current, messages }, PROJECTED))
      return
    }
    yield * next()
  })(), { prepend: true })
}
