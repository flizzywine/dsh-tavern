import { USE_SKILL_TOOL } from './foreground-tools.js'
import { omitToolCalls } from './tool-history-presentation.js'
import { canonicalTavernSkillName } from './tavern-skills.js'
import reminders from './system-reminders.cjs'

const catalogBlock = /<available_skills>\s*([\s\S]*?)\s*<\/available_skills>/i
const skillRow = /^- `([a-z0-9]+(?:-[a-z0-9]+)*)`:/gm
const skillTools = new Set(['skill', USE_SKILL_TOOL, 'tavern_read_skill_reference'])
const escapeText = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function textOf(message) {
  return (message.content || []).filter(block => block?.type === 'text').map(block => block.text).join('\n')
}

function skillMessageKind(message) {
  if (message?.role !== 'user' || !reminders.tavernIsSkillReminder(message.source)) return ''
  const kind = message.source.kind
  if (kind === 'skill-catalog' || kind === 'skill-invocation') return kind
  return catalogBlock.test(textOf(message)) ? 'skill-catalog' : 'skill-invocation'
}

export function hasPlaySkillContext(messages) {
  return Array.isArray(messages) && messages.some(message => skillMessageKind(message) || message?.role === 'assistant' &&
    message.content?.some(block => block?.type === 'tool-call' && skillTools.has(block.name)))
}

function catalogFor(message, skills, toolName) {
  const raw = catalogBlock.exec(textOf(message))?.[1] || ''
  const listed = Array.isArray(message.source.entries) ? message.source.entries.map(entry => entry?.name)
    : [...raw.matchAll(skillRow)].map(match => match[1])
  const entries = [...new Set(listed)].flatMap(name => {
    const skill = skills.get(name)
    if (!skill?.modelInvocable) return []
    const description = String(skill.description || '').replace(/\s+/g, ' ').trim()
    return [{ name, description: description.length <= 500 ? description : description.slice(0, 497) + '...' }]
  })
  if (!entries.length) return null
  const text = ['<system-reminder>', 'Available writing Skills for this game:', '<available_skills>',
    ...entries.map(entry => '- `' + entry.name + '`: ' + escapeText(entry.description)), '</available_skills>',
    toolName === USE_SKILL_TOOL
      ? 'For model-initiated loads, use only names in this catalog. Call the `' + USE_SKILL_TOOL + '` tool with the exact name and action `load`.'
      : 'For model-initiated loads, call `' + toolName + '` with an exact name from this catalog.',
    'Follow the Skill instructions already supplied when the player explicitly invokes an approved Skill.',
    '</system-reminder>'].join('\n')
  if (message.content.length === 1 && message.content[0].text === text &&
    JSON.stringify(message.source.entries) === JSON.stringify(entries)) return message
  return { ...message, content: [{ type: 'text', text }], source: { ...message.source, entries } }
}

// Older hosts check for their native loader in the scoped registry before
// publishing. Reuse an existing catalog's position or add one to the request.
export function publishPlaySkillCatalog(messages, allowed) {
  if (!Array.isArray(messages)) return messages
  const skills = new Map(allowed.filter(skill => skill.modelInvocable).map(skill => [skill.name, skill]))
  if (!skills.size) return messages
  const index = messages.findLastIndex(message => skillMessageKind(message) === 'skill-catalog')
  const entries = [...skills.keys()].map(name => ({ name }))
  if (index >= 0) {
    const message = messages[index]
    const listed = message.source.entries
    if (listed?.length === skills.size && listed.every(entry => skills.has(entry.name))) return messages
    const catalog = catalogFor({ ...message, source: { ...message.source, entries } }, skills, USE_SKILL_TOOL)
    return messages.with(index, catalog)
  }
  const catalog = catalogFor({ id: 'tavern:play-skill-catalog', role: 'user', content: [],
    source: { kind: 'skill-catalog', form: 'catalog', entries } }, skills, USE_SKILL_TOOL)
  const start = messages.findIndex(message => message.role !== 'system')
  return messages.toSpliced(start < 0 ? messages.length : start, 0, catalog)
}

function calledSkill(block) {
  let args = block.arguments
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { return '' }
  }
  return typeof args?.name === 'string' ? canonicalTavernSkillName(args.name) : ''
}

// Apply the current allowlist to resumed native catalogs, /skill instructions,
// and paired tool calls. Historical session events stay intact.
export function projectPlaySkillMessages(messages, allowed, toolEnabled, toolName = USE_SKILL_TOOL) {
  const skills = new Map(allowed.map(skill => [skill.name, skill]))
  const history = omitToolCalls(messages, block => skillTools.has(block.name) && !skills.get(calledSkill(block))?.modelInvocable)
  const projected = history.map(message => {
    const kind = skillMessageKind(message)
    if (kind === 'skill-catalog') return toolEnabled ? catalogFor(message, skills, toolName) : null
    if (kind === 'skill-invocation') {
      const name = message.source.name ?? /<skill_content name="([^"]+)"/.exec(textOf(message))?.[1]
      return typeof name === 'string' && skills.get(canonicalTavernSkillName(name))?.userInvocable ? message : null
    }
    return message
  })
  return projected.every((message, index) => message === history[index]) ? history : projected.filter(Boolean)
}
