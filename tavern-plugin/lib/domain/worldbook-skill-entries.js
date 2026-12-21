import { staticWorldbookContent } from './worldbook-entry-classification.js'

const SKILL_TAG_RE = /\[skill\]/i
const SKILL_REF_TAG_RE = /\[skill-(?:ref|reference|refernce)\s*[:：]\s*([^\]]+)\]/i
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const DESCRIPTION_LINE_RE = /^(?:description|desc|简介|触发|触发条件)\s*[:：]\s*(.+)$/i

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function cleanLabel(value) {
  return str(value).replace(/\s+/g, ' ').trim()
}

function normalizeMatchKey(value) {
  return cleanLabel(value).toLowerCase()
}

function entryLabel(entry = {}) {
  return str(entry?.comment ?? entry?.title ?? entry?.name ?? '').trim()
}

function firstKeyOf(entry = {}) {
  const lists = [entry?.primaryKeys, entry?.keys, entry?.rawEntry?.keys, entry?.rawEntry?.key]
  for (const list of lists) {
    if (Array.isArray(list)) {
      const hit = list.map(cleanLabel).find(Boolean)
      if (hit) return hit
    }
  }
  return ''
}

function allKeysOf(entry = {}) {
  const lists = [entry?.primaryKeys, entry?.keys, entry?.secondaryKeys, entry?.secondary_keys, entry?.rawEntry?.keys, entry?.rawEntry?.key, entry?.rawEntry?.secondary_keys, entry?.rawEntry?.keysecondary]
  const seen = new Set()
  const out = []
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const raw of list) {
      const item = cleanLabel(raw)
      if (!item || seen.has(item)) continue
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

/**
 * Parse a `[skill]` or `[skill-ref:<parent>]` / `[skill-reference:<parent>]` tag
 * from a worldbook entry's title/comment.
 * Returns null for ordinary worldbook entries.
 */
export function parseWorldbookSkillTag(entry = {}) {
  const label = entryLabel(entry)
  if (!label) return null

  const refMatch = SKILL_REF_TAG_RE.exec(label)
  if (refMatch) {
    const parent = cleanLabel(refMatch[1])
    if (!parent) return null
    const remainder = cleanLabel(label.replace(SKILL_REF_TAG_RE, '').replace(/^[\s·\-:：|/]+/, ''))
    const refName = remainder || firstKeyOf(entry) || cleanLabel(entry?.ref) || '参考资料'
    return { kind: 'reference', parent, refName }
  }

  if (SKILL_TAG_RE.test(label)) {
    const remainder = cleanLabel(label.replace(SKILL_TAG_RE, '').replace(/^[\s·\-:：|/]+/, ''))
    const name = remainder || firstKeyOf(entry) || cleanLabel(entry?.ref) || '未命名Skill'
    return { kind: 'skill', name }
  }

  return null
}

/** True when a worldbook entry is tagged as a card-bundled Skill or Skill reference. */
export function isWorldbookPromptSkillEntry(entry = {}) {
  return parseWorldbookSkillTag(entry) !== null
}

function resolveIdentityMacros(text, { userName = '你', charName = '' } = {}) {
  return str(text).replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, key) => key.toLowerCase() === 'char' ? str(charName) : str(userName))
}

function splitDescriptionAndBody(rawText, entry) {
  const text = str(rawText).trim()
  if (!text) return { description: '', body: '' }

  // 1. Optional YAML frontmatter with description:
  const fm = FRONTMATTER_RE.exec(text)
  if (fm) {
    const descMatch = /^description\s*:\s*(.+)$/im.exec(fm[1])
    const body = text.slice(fm[0].length).trim()
    if (descMatch) {
      const description = cleanLabel(descMatch[1].replace(/^["']|["']$/g, ''))
      if (description) return { description: description.slice(0, 500), body }
    }
    return { description: synthesizeDescription(body, entry), body }
  }

  // 2. Explicit first-line description/trigger directive
  const lines = text.split(/\r?\n/)
  const firstIdx = lines.findIndex(line => line.trim() !== '')
  if (firstIdx >= 0) {
    const lineMatch = DESCRIPTION_LINE_RE.exec(lines[firstIdx].trim())
    if (lineMatch) {
      const description = cleanLabel(lineMatch[1])
      const body = [...lines.slice(0, firstIdx), ...lines.slice(firstIdx + 1)].join('\n').trim()
      if (description) return { description: description.slice(0, 500), body }
    }
  }

  // 3. Auto-synthesized concise description from keys + opening text
  return { description: synthesizeDescription(text, entry), body: text }
}

function synthesizeDescription(body, entry) {
  const keys = allKeysOf(entry).slice(0, 8)
  const firstMeaningful = str(body)
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line && !/^#{1,6}\s/.test(line) && !/^---+$/.test(line)) || ''
  const snippet = cleanLabel(firstMeaningful).slice(0, 120)
  const parts = []
  if (keys.length) parts.push(`相关词：${keys.join('、')}`)
  if (snippet) parts.push(snippet)
  return (parts.join('；') || '按场景需要加载此设定').slice(0, 500)
}

function normalizeRefPath(value) {
  const cleaned = cleanLabel(value).replace(/\\/g, '/')
  return cleaned.replace(/^references\//i, '').replace(/\.md$/i, '').toLowerCase()
}

/**
 * Extract card/worldbook-bundled `[skill]` and `[skill-ref:<parent>]` entries
 * from a resolved play worldBook view.
 */
export function extractWorldbookSkills(worldBook, { userName = '你', charName = '' } = {}) {
  const entries = worldBook?.view?.entries || []
  const skills = []
  const byKey = new Map()
  const pendingRefs = []

  for (const entry of entries) {
    if (!entry || entry.enabled === false) continue
    const tag = parseWorldbookSkillTag(entry)
    if (!tag) continue
    const rawContent = resolveIdentityMacros(staticWorldbookContent(entry.content), { userName, charName })
    const { description, body } = splitDescriptionAndBody(rawContent, entry)
    if (!body) continue

    if (tag.kind === 'skill') {
      const key = normalizeMatchKey(tag.name)
      if (byKey.has(key)) continue
      const skill = {
        name: tag.name,
        description,
        content: body,
        modelInvocable: true,
        agents: ['foreground'],
        source: 'worldbook',
        ref: entry.ref,
        references: [],
      }
      skills.push(skill)
      byKey.set(key, skill)
    } else {
      pendingRefs.push({ parent: tag.parent, refName: tag.refName, description, content: body, ref: entry.ref })
    }
  }

  for (const item of pendingRefs) {
    const parent = byKey.get(normalizeMatchKey(item.parent))
    if (!parent) continue
    const used = new Set(parent.references.map(ref => normalizeRefPath(ref.path)))
    let path = item.refName
    let n = 2
    while (used.has(normalizeRefPath(path))) path = `${item.refName}-${n++}`
    parent.references.push({ path, description: item.description, content: item.content, ref: item.ref })
  }

  return skills
}

/** Resolve a reference entry on a worldbook skill by exact or normalized path. */
export function findWorldbookSkillReference(skill, requestedPath) {
  if (!skill || !Array.isArray(skill.references) || !skill.references.length) return null
  const exact = cleanLabel(requestedPath)
  const target = normalizeRefPath(exact)
  if (!target) return null
  return skill.references.find(ref => cleanLabel(ref.path) === exact || normalizeRefPath(ref.path) === target) || null
}

/** Format the `<skill_resources>` section for a worldbook skill when loaded. */
export function formatWorldbookSkillResources(skill) {
  if (!skill?.references?.length) return []
  return [
    '<skill_resources>',
    'Available references for this Skill (call `tavern_use_skill` with action `read_reference`, `name: "' + skill.name + '"`, and the exact `path` below when the scene needs it):',
    ...skill.references.map(ref => `- \`${ref.path}\`: ${ref.description}`),
    '</skill_resources>',
    '',
  ]
}
