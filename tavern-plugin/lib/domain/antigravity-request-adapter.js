import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { readSystemHash, readTailHistory, tailHistoryBefore, tailStateAfter } from './antigravity-tail-history.js'
import receipts from './writing-material-receipts.cjs'

const { tavernWritingReceiptSections } = receipts

export const ANTIGRAVITY_PROVIDER_ID = 'antigravity'
export const ANTIGRAVITY_ADAPTED_REQUEST = 'antigravity-adapted'
export const ANTIGRAVITY_OVERFLOW_MODES = Object.freeze(['auto', 'chunked', 'archive', 'inline'])
export const ANTIGRAVITY_CACHE_META = Symbol.for('dsh-tavern.antigravity-cache-meta')

export const AGY_TAIL_SHORT_KEEP_CHARS = 400
export const AGY_TAIL_SHORT_KEEP_BUDGET = 1_200
export const AGY_TAIL_REFRESH_INTERVAL = 6
export const AGY_IDLE_REBASE_MS = 15 * 60 * 1000
export const AGY_IDLE_REBASE_MIN_TURNS = 4
export const AGY_IDLE_REBASE_MIN_CHARS = 12_000
const MAX_SENT_TAIL_ENTRIES = 256

export function getAntigravityCacheMeta(request) {
  if (!request || typeof request !== 'object') return null
  return request[ANTIGRAVITY_CACHE_META] || null
}

function parseOverflowContextMode(value) {
  return typeof value === 'string' && ANTIGRAVITY_OVERFLOW_MODES.includes(value) ? value : undefined
}

const ARCHIVE_NO_TOOLS_ORIGINAL = '<output_method>本轮直接输出正文，不要调用任何工具。已提供的人物卡、世界书和历史就是全部资料。</output_method>'
const ARCHIVE_NO_TOOLS_RELAXED = '<output_method>本轮直接输出正文；仅当上下文中包含 [BACKGROUND CONTEXT] 历史归档 .txt 文件时，须先调用 read_file 分页完整读完该归档文件，除此之外不要调用任何其他工具。</output_method>'

function relaxNoToolsPromptForArchive(text) {
  return typeof text === 'string' && text.includes(ARCHIVE_NO_TOOLS_ORIGINAL)
    ? text.replaceAll(ARCHIVE_NO_TOOLS_ORIGINAL, ARCHIVE_NO_TOOLS_RELAXED)
    : text
}

// A game session rewrites history on every regenerate / edit / rollback, so its
// dsh-agy-link conversation lineage has to change while `options.sessionId` keeps the
// real DSH session id. `agySessionLineage` carries that per-generation label.
const MAX_TRACKED_SESSIONS = 1024

const AGY_SYNTHETIC_TEXT_PREFIXES = [
  'Time sampled while preparing',
  '<system-reminder>',
  'Current runtime context',
  '[model changed:',
  '[conversation so far]',
  '<goal_complete>',
  '<goal_blocked>',
  'A skill is a reusable set of task-specific instructions',
  '[Working Context:',
]

// System sections whose text changes every turn. Only these may move into the turn's
// user message; anything else stays in `options.system` so the provider prefix cache
// keeps hitting.
const VOLATILE_SYSTEM_SECTION_PREFIXES = [
  'tavern:runtime-preset-middle',
  'tavern:runtime-preset-back',
  'tavern:worldbook',
  'tavern:constant-worldbook',
  'tavern:foreground',
  'tavern:foreground-candidates',
  'tavern:macro',
]

// 对 DSH 0.2.3 indexed system 消息与顶层 options.system span 拆分：
// 纯静态 prefix 常驻世界书（tavern:constant-worldbook）默认留在系统前缀以长期复用缓存，
// 仅在显式标记 volatile: true（如纯净写作的动态变量常驻世界书 writingPreparationTail）时才剥离到尾部。
const STRICT_VOLATILE_SYSTEM_SECTION_PREFIXES = [
  'tavern:runtime-preset-middle',
  'tavern:runtime-preset-back',
  'tavern:worldbook',
  'tavern:foreground',
  'tavern:foreground-candidates',
  'tavern:macro',
]

const DYNAMIC_CONTEXT_HEADING = '[动态上下文]'
const CONTINUATION_LABEL = '[续写请求]'
const STORY_CONTEXT_TOOL_NAME = 'read_story_context'
const STORY_SUBMIT_TOOL_NAME = 'submit_story'
const STORY_CONTEXT_PAGE_MAX_CHARS = 24_000
const AGY_SAFETY_BANNER_RE =
  /⚠\uFE0F?\s*agent executor error:.*(?:blocked by content safety|content safety filters|Prohibited Use policy|PROHIBITED_CONTENT|FINISH_REASON_SAFETY)|A response attempt was blocked by content safety filters/i

function isAgySafetyBannerMessage(message) {
  if (!message || message.role !== 'assistant') return false
  return AGY_SAFETY_BANNER_RE.test(extractText(message))
}

function isExplicitRegenUserMessage(message) {
  if (!message || message.role !== 'user') return false
  const source = message.source
  if (!source || typeof source !== 'object') return false
  return str(source.kind) === 'plugin:dsh-tavern-regen' || str(source.regenerationId) !== ''
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

function parseBoolSetting(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase()
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true
    if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false
  }
  return undefined
}

function parseAgyCompactThreshold(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 0 ? String(Math.floor(value)) : ''
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) return undefined
  const text = value.trim()
  return text === '' || /^(?:\d+(?:\.\d+)?[KkMm%]|\d+)$/.test(text) ? text : undefined
}

function resolveDshHome(dshHome) {
  return dshHome || process.env.DSH_HOME || join(homedir(), '.dsh')
}

function writeJsonAtomicSync(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  renameSync(tmp, filePath)
}

function readJsonFile(filePath) {
  try {
    if (!existsSync(filePath)) return null
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readAgyOverrides(filePath) {
  let text
  try {
    text = readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('dsh-agy-link runtime-overrides.json must contain an object')
  }
  return value
}

// dsh-agy-link config is re-read on every model request. Stamp the parse with the file's
// mtime/size so a turn costs a stat() instead of a multi-file read.
const configStampCache = new Map()

function stampOf(filePath) {
  try {
    const stat = statSync(filePath)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return null
  }
}

function readJsonCached(filePath) {
  const stamp = stampOf(filePath)
  if (stamp === null) return null
  const cached = configStampCache.get(filePath)
  if (cached && cached.stamp === stamp) return cached.value
  const value = readJsonFile(filePath)
  configStampCache.set(filePath, { stamp, value })
  return value
}

function extractText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function hasNonTextBlocks(message) {
  const content = message?.content
  if (!Array.isArray(content)) return false
  return content.some(block => block && block.type !== 'text')
}

function hasToolCallBlocks(message) {
  const content = message?.content
  if (!Array.isArray(content)) return false
  return content.some(block => block && block.type === 'tool-call')
}

function isToolResultMessage(message) {
  if (!message || typeof message !== 'object') return false
  if (message.role === 'tool') return true
  if (Array.isArray(message.content) && message.content.some(block => block && block.type === 'tool-result')) return true
  return false
}

function isTavernSource(source) {
  if (!source || typeof source !== 'object') return false
  const kind = str(source.kind)
  const plugin = str(source.plugin)
  return kind === 'plugin:dsh-tavern' || kind.startsWith('plugin:dsh-tavern-') || plugin === 'dsh-tavern'
}

function isTavernPluginUserMessage(message) {
  if (!message || message.role !== 'user' || isToolResultMessage(message)) return false
  return isTavernSource(message.source)
}

function isTavernPresetTailAssistant(message) {
  if (!message || message.role !== 'assistant' || hasToolCallBlocks(message)) return false
  if (!isTavernSource(message.source)) return false
  const sections = message.source?.sections
  if (!Array.isArray(sections) || sections.length === 0) return false
  return sections.every(section => {
    const name = str(section?.name)
    return name === 'tavern:runtime-preset-middle' || name === 'tavern:runtime-preset-back'
  })
}

function foldPresetTailAssistantToUser(message) {
  const blocks = contentBlocksOf(message).map(block => {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') return block
    const trimmed = block.text.trim()
    if (!trimmed) return block
    const text = trimmed.startsWith('[预设引导]') ? block.text : `[预设引导]\n${block.text}`
    return { ...block, text }
  })
  const rawSections = Array.isArray(message.source?.sections) ? message.source.sections : []
  const sections = rawSections.map(section => {
    if (!section || typeof section !== 'object') return section
    const text = typeof section.text === 'string' && section.text.trim() !== ''
      ? (section.text.trim().startsWith('[预设引导]') ? section.text : `[预设引导]\n${section.text}`)
      : section.text
    return { ...section, text, presetAssistantPrefill: true }
  })
  return {
    ...message,
    role: 'user',
    content: blocks,
    source: {
      ...message.source,
      presetAssistantPrefill: true,
      sections,
    },
  }
}

function matchesSectionPrefixes(name, prefixes) {
  const s = str(name)
  return prefixes.some(prefix => s === prefix || s.startsWith(prefix + ':') || s.startsWith(prefix + '-'))
}

function isVolatileSystemSectionName(name) {
  return matchesSectionPrefixes(name, VOLATILE_SYSTEM_SECTION_PREFIXES)
}

function isStrictVolatileSystemSection(section) {
  if (!section || typeof section !== 'object') return false
  if (section.static === true) return false
  if (section.volatile === true || section.writingPreparationTail === true) return true
  return matchesSectionPrefixes(section.name, STRICT_VOLATILE_SYSTEM_SECTION_PREFIXES)
}

function isLegacyVolatileSystemSection(section) {
  if (!section || typeof section !== 'object') return false
  if (section.static === true) return false
  if (section.volatile === true || section.writingPreparationTail === true) return true
  return isVolatileSystemSectionName(section.name)
}

function makeVolatileSystemUnit(section, text, index) {
  const name = str(section?.name) || `volatile-system:${index}`
  const isPresetMiddle = name === 'tavern:runtime-preset-middle'
  const isPresetBack = name === 'tavern:runtime-preset-back'
  const kind = isPresetBack
    ? 'preset-back'
    : isPresetMiddle
      ? 'preset-middle'
      : (name.startsWith('tavern:worldbook') || name === 'tavern:constant-worldbook')
        ? 'worldbook'
        : 'volatile-system'
  return {
    key: `sys-volatile:${name}:${index}`,
    kind,
    label: str(section?.entryName) || name,
    text,
  }
}

/**
 * Split one `role: 'system'` message into the part that must stay in `options.system`
 * and the per-turn part that belongs in the turn's user message.
 *
 * Supports both DSH 0.2.3 indexed sections (`contentIndex` / `noticeIndex`, where static
 * `tavern:constant-worldbook` stays in `options.system`) and legacy `{ name, text }`
 * sections. Name-only section metadata falls back to the whole message.
 */
function splitSystemMessageText(message) {
  const text = extractText(message).trim()
  const sections = message?.source?.sections
  if (!Array.isArray(sections) || sections.length === 0) return { staticText: text, volatileUnits: [] }
  const named = sections.filter(section => section && typeof section === 'object')
  if (named.length === 0) return { staticText: text, volatileUnits: [] }

  // 1) DSH 0.2.3 indexed system sections (`contentIndex` pointing to message.content blocks).
  const isIndexed = Array.isArray(message.content) && named.some(section => Number.isInteger(section.contentIndex))
  if (isIndexed) {
    const volatileBlockIndices = new Set()
    const volatileUnits = []
    named.forEach((section, index) => {
      if (!isStrictVolatileSystemSection(section)) return
      if (Number.isInteger(section.contentIndex) && section.contentIndex >= 0 && section.contentIndex < message.content.length) {
        volatileBlockIndices.add(section.contentIndex)
        const block = message.content[section.contentIndex]
        const blockText = block && block.type === 'text' && typeof block.text === 'string' ? block.text.trim() : ''
        if (blockText !== '') volatileUnits.push(makeVolatileSystemUnit(section, blockText, index))
      }
      if (Array.isArray(section.noticeIndex)) {
        for (const noticeIdx of section.noticeIndex) {
          if (Number.isInteger(noticeIdx)) volatileBlockIndices.add(noticeIdx)
        }
      }
    })
    if (volatileBlockIndices.size === 0) return { staticText: text, volatileUnits: [] }
    const staticParts = []
    for (let i = 0; i < message.content.length; i += 1) {
      if (volatileBlockIndices.has(i)) continue
      const block = message.content[i]
      if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
        staticParts.push(block.text.trim())
      }
    }
    return { staticText: staticParts.join('\n\n'), volatileUnits }
  }

  // 2) Legacy `{ name, text }` sections.
  const volatileSections = named.filter(isLegacyVolatileSystemSection)
  if (volatileSections.length === 0) return { staticText: text, volatileUnits: [] }
  if (volatileSections.length === named.length) {
    return {
      staticText: '',
      volatileUnits: text === '' ? [] : [makeVolatileSystemUnit(named[0], text, 0)],
    }
  }
  const sectionTexts = named.map(section => (typeof section.text === 'string' ? section.text.trim() : ''))
  if (sectionTexts.some(sectionText => sectionText === '')) return { staticText: text, volatileUnits: [] }
  let remainder = text
  const volatileUnits = []
  for (let index = 0; index < named.length; index += 1) {
    if (!isLegacyVolatileSystemSection(named[index])) continue
    volatileUnits.push(makeVolatileSystemUnit(named[index], sectionTexts[index], index))
    remainder = remainder.replace(sectionTexts[index], '')
  }
  return { staticText: remainder.trim(), volatileUnits }
}

/**
 * 使用 systemSections span 从顶层 options.system 字符串中精确剥离易变段落
 * （例如纯净写作模式混入的 writingPreparationTail 动态常驻世界书、候选提示等），
 * 保留静态人物卡、前段预设和静态常驻世界书在 options.system 中实现跨轮前缀缓存复用。
 */
function splitRawSystemBySpans(rawSystem, systemSections) {
  if (typeof rawSystem !== 'string' || rawSystem === '' || !Array.isArray(systemSections) || systemSections.length === 0) {
    return { staticSystem: rawSystem, volatileUnits: [] }
  }
  const spans = systemSections
    .filter(item =>
      item && typeof item === 'object'
      && Number.isInteger(item.start) && Number.isInteger(item.end)
      && item.start >= 0 && item.end > item.start && item.end <= rawSystem.length
      && isStrictVolatileSystemSection(item)
    )
    .slice()
    .sort((a, b) => a.start - b.start || a.end - b.end)
  if (spans.length === 0) return { staticSystem: rawSystem, volatileUnits: [] }

  const staticChunks = []
  const volatileUnits = []
  let cursor = 0
  spans.forEach((span, index) => {
    if (span.start < cursor) return
    const before = rawSystem.slice(cursor, span.start).trim()
    if (before !== '') staticChunks.push(before)
    const slice = rawSystem.slice(span.start, span.end).trim()
    if (slice !== '') volatileUnits.push(makeVolatileSystemUnit(span, slice, index))
    cursor = span.end
  })
  const after = rawSystem.slice(cursor).trim()
  if (after !== '') staticChunks.push(after)
  return {
    staticSystem: staticChunks.join('\n\n'),
    volatileUnits,
  }
}

function isEmptyTombstone(message) {
  if (!message || typeof message !== 'object') return true
  if (hasNonTextBlocks(message)) return false
  const text = extractText(message).trim()
  if (text !== '') return false
  const form = str(message.source?.form)
  if (form === 'message-deletion' || form === 'regeneration-abort' || form === 'rollback') return true
  if (isTavernPluginUserMessage(message)) return true
  return Array.isArray(message.content) && message.content.length === 0
}

function contentBlocksOf(message) {
  const content = message?.content
  if (typeof content === 'string') return content === '' ? [] : [{ type: 'text', text: content }]
  if (!Array.isArray(content)) return []
  return content.filter(Boolean)
}

function guardSyntheticPrefix(blocks) {
  const firstTextIdx = blocks.findIndex(block => block && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '')
  if (firstTextIdx < 0) return blocks
  const trimmed = blocks[firstTextIdx].text.trimStart()
  if (!AGY_SYNTHETIC_TEXT_PREFIXES.some(prefix => trimmed.startsWith(prefix))) return blocks
  const next = blocks.slice()
  next[firstTextIdx] = { ...next[firstTextIdx], text: '[Tavern Context]\n' + next[firstTextIdx].text }
  return next
}

function normalizeUserSource(message) {
  const blocks = guardSyntheticPrefix(contentBlocksOf(message))
  return {
    ...message,
    role: 'user',
    content: blocks,
    source: { kind: 'user' },
  }
}

function mergeUserMessages(group) {
  if (group.length === 1) {
    const only = group[0]
    if (!isTavernPluginUserMessage(only)) return only
    return normalizeUserSource(only)
  }
  const mergedBlocks = []
  let pendingText = []
  const flushText = () => {
    if (pendingText.length === 0) return
    const combined = pendingText.join('\n\n')
    if (combined !== '') mergedBlocks.push({ type: 'text', text: combined })
    pendingText = []
  }
  for (const msg of group) {
    for (const block of contentBlocksOf(msg)) {
      if (block.type === 'text') {
        const text = str(block.text)
        if (text.trim() !== '') pendingText.push(text)
      } else {
        flushText()
        mergedBlocks.push(block)
      }
    }
  }
  flushText()
  const base = group.find(msg => !isTavernPluginUserMessage(msg)) || group[0]
  return normalizeUserSource({
    ...base,
    role: 'user',
    content: mergedBlocks,
  })
}

function canonicalBlockSummary(block) {
  if (!block || typeof block !== 'object') return ''
  if (block.type === 'text') return `t:${str(block.text)}`
  if (block.type === 'tool-call') return `tc:${str(block.id)}:${str(block.name)}:${str(block.arguments)}`
  if (block.type === 'tool-result') return `tr:${str(block.toolCallId)}:${str(block.name)}:${JSON.stringify(block.content ?? '')}`
  if (block.type === 'image') return `img:${str(block.mediaType)}:${sha256(str(block.data || block.url || block.path))}`
  return `${str(block.type)}:${JSON.stringify(block)}`
}

function hashMessage(message) {
  const role = str(message?.role)
  const content = message?.content
  const body = typeof content === 'string'
    ? `t:${content}`
    : Array.isArray(content)
      ? content.map(canonicalBlockSummary).join('\x1f')
      : ''
  return sha256(`${role}\x00${body}`)
}

function isMonotonicExtension(prevHashes, nextHashes) {
  if (nextHashes.length <= prevHashes.length) return false
  for (let i = 0; i < prevHashes.length; i += 1) {
    if (prevHashes[i] !== nextHashes[i]) return false
  }
  return true
}

function prependSystemToTrailingUser(messages, systemText) {
  const prefix = `System instructions:\n${systemText}`
  const list = messages.slice()
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i]
    if (msg && msg.role === 'user' && !isToolResultMessage(msg)) {
      const blocks = contentBlocksOf(msg)
      if (blocks.length > 0 && blocks[0].type === 'text') {
        list[i] = {
          ...msg,
          content: [{ ...blocks[0], text: `${prefix}\n\n${blocks[0].text}` }, ...blocks.slice(1)],
        }
      } else {
        list[i] = {
          ...msg,
          content: [{ type: 'text', text: prefix }, ...blocks],
        }
      }
      return list
    }
  }
  list.push({ role: 'user', content: [{ type: 'text', text: prefix }], source: { kind: 'user' } })
  return list
}

function appendDynamicTextsToTrailingUser(messages, texts) {
  const clean = texts.map(t => str(t).trim()).filter(Boolean)
  if (clean.length === 0) return messages
  const joined = clean.join('\n\n')
  const list = messages.slice()
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i]
    if (msg && msg.role === 'user' && !isToolResultMessage(msg)) {
      const blocks = contentBlocksOf(msg)
      const last = blocks[blocks.length - 1]
      if (last && last.type === 'text') {
        list[i] = {
          ...msg,
          content: [...blocks.slice(0, -1), { ...last, text: `${last.text}\n\n${joined}` }],
        }
      } else {
        list[i] = {
          ...msg,
          content: [...blocks, { type: 'text', text: joined }],
        }
      }
      return list
    }
  }
  list.push({ role: 'user', content: [{ type: 'text', text: joined }], source: { kind: 'user' } })
  return list
}

/**
 * In continuation (prefill) mode the trailing user turn is Tavern's own `[续写请求]`
 * instruction. Per-turn worldbook / MVU text goes in front of it as a separate
 * `[动态上下文]` block: appending after the cue would bury the dynamic state inside the
 * continuation sentence and change what "继续写作" means.
 */
function prependDynamicTextsToTrailingUser(messages, texts) {
  const clean = texts.map(t => str(t).trim()).filter(Boolean)
  if (clean.length === 0) return messages
  const block = { type: 'text', text: `${DYNAMIC_CONTEXT_HEADING}\n${clean.join('\n\n')}` }
  const list = messages.slice()
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i]
    if (msg && msg.role === 'user' && !isToolResultMessage(msg)) {
      list[i] = { ...msg, content: [block, ...contentBlocksOf(msg)] }
      return list
    }
  }
  list.push({ role: 'user', content: [block], source: { kind: 'user' } })
  return list
}

function profileRank(name) {
  if (name === 'tavern') return 0
  if (name === 'desktop') return 1
  return 2
}

/**
 * Where an installed dsh-agy-link may publish its cordis patch. Real `profiles/*`
 * directories are scanned, so a renamed or extra profile works without a release; the
 * historical `tavern` / `desktop` names stay as a fallback and keep ordering stable.
 */
function agyPatchCandidates(dshHome) {
  const profilesDir = join(dshHome, 'profiles')
  const candidates = []
  const seen = new Set()
  let entries = []
  try {
    entries = readdirSync(profilesDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort((left, right) => profileRank(left) - profileRank(right) || left.localeCompare(right))
  } catch {
    // No profiles directory yet (fresh install); the fixed names below still apply.
  }
  for (const name of entries.concat(['tavern', 'desktop'])) {
    const filePath = join(profilesDir, name, 'node_modules', 'dsh-agy-link', 'cordis.patch.yml')
    if (seen.has(filePath)) continue
    seen.add(filePath)
    candidates.push(filePath)
  }
  return candidates
}

function readCordisPatchEntries(dshHome) {
  const candidates = agyPatchCandidates(dshHome)
  const stamp = candidates.map(filePath => `${filePath}=${stampOf(filePath) ?? 'missing'}`).join('\n')
  const cacheKey = join(dshHome, 'profiles', '*')
  const cached = configStampCache.get(cacheKey)
  if (cached && cached.stamp === stamp) return cached.value
  let value = { _found: false }
  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue
      const text = readFileSync(filePath, 'utf8')
      const out = { _found: true }
      for (const line of text.split(/\r?\n/)) {
        const m = /^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/.exec(line)
        if (!m) continue
        const key = m[1]
        const raw = m[2]
        if (raw.startsWith('!!js')) continue
        out[key] = raw.replace(/^['"]|['"]$/g, '')
      }
      value = out
      break
    } catch {
      // Ignore unreadable candidates.
    }
  }
  configStampCache.set(cacheKey, { stamp, value })
  return value
}

// Newer Cordis throws "cannot get property \"root\" without inject" on a plain
// `ctx.root` read, optional chaining included; the root and component registry
// now sit behind symbols (`cordis.root`, `cordis.components`), with `.registry`
// kept only as a deprecated fallback. Try each place in preference order and
// treat a refused read as absent.
function cordisRegistry(ctx) {
  if (!ctx) return null
  const rootSymbol = Symbol.for('cordis.root')
  const componentsSymbol = Symbol.for('cordis.components')
  const reads = [
    () => ctx[rootSymbol]?.[componentsSymbol],
    () => ctx.root?.[componentsSymbol],
    () => ctx[componentsSymbol],
    () => ctx[rootSymbol]?.registry,
    () => ctx.root?.registry,
    () => ctx.registry,
  ]
  for (const read of reads) {
    try {
      const registry = read()
      if (registry && typeof registry.values === 'function') return registry
    } catch {}
  }
  return null
}

function readCordisRuntimeConfig(ctx) {
  const registry = cordisRegistry(ctx)
  if (!registry) return null
  try {
    for (const state of registry.values()) {
      const name = str(state?.plugin?.name || state?.id || state?.runtime?.name)
      if (!name.includes('agy-link') && !name.includes('antigravity')) continue
      if (state?.config && typeof state.config === 'object') return state.config
    }
  } catch {
    return null
  }
  return null
}

function inspectAgyRuntime(ctx) {
  const registry = cordisRegistry(ctx)
  if (!registry) return { status: 'unavailable' }
  // Only the current host's live registry can substantiate the settings control.
  // A profile patch or an overrides file can outlive a loaded installation.
  let status = 'not-loaded'
  for (const entry of registry.values()) {
    if (![entry?.name, entry?.plugin?.name, entry?.id, entry?.runtime?.name]
      .some(name => name === 'dsh-agy-link' || name === 'agy-link')) continue

    if (!entry.fibers && entry.config && typeof entry.config === 'object') {
      return { status: 'available', config: entry.config }
    }
    for (const fiber of entry.fibers ?? []) {
      // Cordis exposes the config on each Fiber. Its FiberState enum is erased
      // from the runtime exports (ACTIVE = 2, FAILED = 3).
      if (fiber.state === 2) return { status: 'available', config: fiber.config }
      if (fiber.state === 3) status = 'failed'
      else if (status !== 'failed') status = 'unavailable'
    }
  }
  return { status }
}

function resolveAgyConfigKey(key, fallback, { overrides, runtime, patch, envValue, parser }) {
  if (envValue !== undefined && envValue !== '') {
    const parsed = parser ? parser(envValue) : envValue
    if (parsed !== undefined) return parsed
  }
  if (overrides && Object.hasOwn(overrides, key) && overrides[key] !== undefined && overrides[key] !== null) {
    const parsed = parser ? parser(overrides[key]) : overrides[key]
    if (parsed !== undefined) return parsed
  }
  if (runtime && Object.hasOwn(runtime, key) && runtime[key] !== undefined && runtime[key] !== null && runtime[key] !== '') {
    const parsed = parser ? parser(runtime[key]) : runtime[key]
    if (parsed !== undefined) return parsed
  }
  if (patch && Object.hasOwn(patch, key) && patch[key] !== undefined && patch[key] !== '') {
    const parsed = parser ? parser(patch[key]) : patch[key]
    if (parsed !== undefined) return parsed
  }
  return fallback
}

export function detectAgyForwardSystemPrompt({ ctx, dshHome, readJson = readJsonFile } = {}) {
  const resolvedHome = resolveDshHome(dshHome)
  const overridesPath = join(resolvedHome, 'agy-link', 'runtime-overrides.json')
  const overrides = readJson === readJsonFile ? readJsonCached(overridesPath) : readJson(overridesPath)
  const runtime = readCordisRuntimeConfig(ctx)
  const patch = readCordisPatchEntries(resolvedHome)
  return resolveAgyConfigKey('forwardSystemPrompt', false, {
    overrides,
    runtime,
    patch,
    parser: parseBoolSetting,
  })
}

export function detectAgyOverflowContextMode({ ctx, dshHome, env = process.env, readJson = readJsonFile } = {}) {
  const resolvedHome = resolveDshHome(dshHome)
  const overridesPath = join(resolvedHome, 'agy-link', 'runtime-overrides.json')
  const overrides = readJson === readJsonFile ? readJsonCached(overridesPath) : readJson(overridesPath)
  const runtime = readCordisRuntimeConfig(ctx)
  const patch = readCordisPatchEntries(resolvedHome)
  return resolveAgyConfigKey('overflowContextMode', 'auto', {
    overrides,
    runtime,
    patch,
    envValue: env?.DSH_AGY_OVERFLOW_CONTEXT_MODE,
    parser: parseOverflowContextMode,
  })
}

export function inspectAntigravityConfig({
  ctx,
  dshHome,
  host = 'cli',
  disableCompaction = true,
  readJson = readAgyOverrides,
  env = process.env,
} = {}) {
  const inactive = status => ({ status, installed: false, host, warnings: [], needsRecommendedFix: false })
  if (parseBoolSetting(env.DSH_AGY_ENABLED) === false) return inactive('disabled')
  const probe = inspectAgyRuntime(ctx)
  if (probe.status !== 'available') return inactive(probe.status)

  const runtime = probe.config
  const overrides = readJson(join(resolveDshHome(dshHome), 'agy-link', 'runtime-overrides.json'))
  if (!resolveAgyConfigKey('enabled', true, {
    overrides, runtime, envValue: env.DSH_AGY_ENABLED, parser: parseBoolSetting,
  })) return inactive('disabled')

  const effective = {
    transport: resolveAgyConfigKey('transport', 'acp', {
      overrides, runtime, envValue: env.DSH_AGY_TRANSPORT,
      parser: v => (v === 'cli' || v === 'acp' ? v : undefined),
    }),
    forwardSystemPrompt: resolveAgyConfigKey('forwardSystemPrompt', false, {
      overrides, runtime, parser: parseBoolSetting,
    }),
    mcpBridge: resolveAgyConfigKey('mcpBridge', false, {
      overrides, runtime, envValue: env.DSH_AGY_MCP_BRIDGE, parser: parseBoolSetting,
    }),
    allowAuxiliary: resolveAgyConfigKey('allowAuxiliary', true, {
      overrides, runtime, parser: parseBoolSetting,
    }),
    cloakSystemPrompt: resolveAgyConfigKey('cloakSystemPrompt', true, {
      overrides, runtime, envValue: env.DSH_AGY_CLOAK_SYSTEM_PROMPT, parser: parseBoolSetting,
    }),
    autoCompactOverride: parseAgyCompactThreshold(env.DSH_AGY_AUTO_COMPACT_OVERRIDE)
      ?? parseAgyCompactThreshold(overrides?.autoCompactOverride ?? runtime?.autoCompactOverride)
      ?? '',
  }

  const warnings = []
  if (!effective.forwardSystemPrompt) {
    warnings.push({
      code: 'forwardSystemPrompt',
      message: 'dsh-agy-link 未开启 forwardSystemPrompt（当前由酒馆兜底前置，建议开启原生转发）',
    })
  }
  if (!effective.mcpBridge) {
    warnings.push({
      code: 'mcpBridge',
      message: 'dsh-agy-link 未开启 mcpBridge，酒馆工具模式（如 submit_story / 变量工具）将不可用',
    })
  }
  if (!effective.allowAuxiliary) {
    warnings.push({
      code: 'allowAuxiliary',
      message: 'dsh-agy-link 已关闭 allowAuxiliary，酒馆剧情压缩与后台辅助调用会报 AUX_DISABLED 失败',
    })
  }
  if (effective.cloakSystemPrompt) {
    warnings.push({
      code: 'cloakSystemPrompt',
      message: 'dsh-agy-link 开启了 cloakSystemPrompt，可能误改写含英文 @path/模板句的角色卡',
    })
  }
  if (disableCompaction && effective.autoCompactOverride !== '100%') {
    warnings.push({
      code: 'autoCompactOverride',
      message: '建议将 dsh-agy-link 的自动压缩阈值覆盖值设为 100%（autoCompactOverride）',
    })
  }

  return {
    status: 'available',
    installed: true,
    host,
    disableCompaction: disableCompaction !== false,
    effective,
    warnings,
    needsRecommendedFix: warnings.length > 0,
  }
}

export function syncAntigravityOverrides({
  dshHome,
  disableCompaction = true,
  forceRecommended = false,
  legacyIsolatedWorkspaceDir = '',
} = {}) {
  const resolvedHome = resolveDshHome(dshHome)
  const overridesPath = join(resolvedHome, 'agy-link', 'runtime-overrides.json')
  const current = readAgyOverrides(overridesPath) || {}
  const next = { ...current }

  // The retired "pure story" isolation mode used to point agy's workspaceRoot at an empty
  // directory. Older installs still carry it: release what Tavern itself wrote, and leave a
  // workspace the player chose by hand untouched.
  if (legacyIsolatedWorkspaceDir && str(current.workspaceRoot).trim() === legacyIsolatedWorkspaceDir) {
    next.workspaceRoot = ''
  }

  if (disableCompaction) {
    const curCompact = str(current.autoCompactOverride).trim()
    if (curCompact === '' || forceRecommended) {
      next.autoCompactOverride = '100%'
    }
  } else if (str(current.autoCompactOverride).trim() === '100%') {
    next.autoCompactOverride = ''
  }

  if (forceRecommended) {
    next.forwardSystemPrompt = true
    next.mcpBridge = true
    next.allowAuxiliary = true
    next.cloakSystemPrompt = false
  }

  const changed = JSON.stringify(next) !== JSON.stringify(current)
  if (changed) {
    writeJsonAtomicSync(overridesPath, next)
  }
  return { path: overridesPath, changed, overrides: next }
}

function hydrateSentTailEntries(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  let count = 0
  for (const [key, item] of Object.entries(raw)) {
    if (!key || !item || typeof item !== 'object') continue
    if (typeof item.hash !== 'string' || item.hash === '') continue
    out[key] = {
      hash: item.hash,
      sentTurn: Number.isInteger(item.sentTurn) && item.sentTurn >= 0 ? item.sentTurn : 0,
      chars: Number.isFinite(item.chars) && item.chars >= 0 ? Math.floor(item.chars) : 0,
      ...(typeof item.label === 'string' && item.label ? { label: item.label } : {}),
      ...(typeof item.kind === 'string' && item.kind ? { kind: item.kind } : {}),
    }
    count += 1
    if (count >= MAX_SENT_TAIL_ENTRIES) break
  }
  return out
}

function trimSentTailEntries(entries) {
  const keys = Object.keys(entries || {})
  if (keys.length <= MAX_SENT_TAIL_ENTRIES) return entries || {}
  const sorted = keys
    .map(key => [key, entries[key]])
    .sort((a, b) => (b[1]?.sentTurn || 0) - (a[1]?.sentTurn || 0))
    .slice(0, MAX_SENT_TAIL_ENTRIES)
  return Object.fromEntries(sorted)
}

function hydrateLineageMap(lineageFile) {
  const sessions = new Map()
  const empty = { sessions, seq: 0 }
  if (!lineageFile) return empty
  const saved = readJsonFile(lineageFile)
  if (!saved) return empty
  const seq = Number.isSafeInteger(saved.seq) && saved.seq > 0 ? saved.seq : 0
  const records = saved.sessions && typeof saved.sessions === 'object' ? saved.sessions : null
  if (!records) return { sessions, seq }
  for (const [key, entry] of Object.entries(records)) {
    if (!entry || typeof entry !== 'object') continue
    const gen = Number.isInteger(entry.gen) && entry.gen >= 0 ? entry.gen : 0
    const historyHashes = Array.isArray(entry.historyHashes)
      ? entry.historyHashes.filter(h => typeof h === 'string')
      : []
    const lastSystemHash = readSystemHash(entry.lastSystemHash)
    const lineageId = typeof entry.lineageId === 'string' && entry.lineageId !== '' ? entry.lineageId : undefined
    const turnSeq = Number.isInteger(entry.turnSeq) && entry.turnSeq >= 0 ? entry.turnSeq : 0
    const lastActivityAt = Number.isFinite(entry.lastActivityAt) && entry.lastActivityAt > 0 ? entry.lastActivityAt : 0
    const accumulatedTailChars = Number.isFinite(entry.accumulatedTailChars) && entry.accumulatedTailChars >= 0
      ? Math.floor(entry.accumulatedTailChars)
      : 0
    const sentTailEntries = hydrateSentTailEntries(entry.sentTailEntries)
    sessions.set(key, {
      gen,
      model: typeof entry.model === 'string' ? entry.model : '',
      historyHashes,
      ...(typeof entry.storyTip === 'string' ? { storyTip: entry.storyTip, tailHistory: readTailHistory(entry.tailHistory) } : {}),
      lastSystemHash,
      lineageId,
      explicitLineage: entry.explicitLineage === true,
      turnSeq,
      lastActivityAt,
      accumulatedTailChars,
      sentTailEntries,
    })
  }
  return { sessions, seq }
}

function serializeLineageMap(state) {
  const out = {}
  for (const [key, entry] of state.sessions.entries()) {
    const sentTailEntries = entry.sentTailEntries && Object.keys(entry.sentTailEntries).length > 0
      ? trimSentTailEntries(entry.sentTailEntries)
      : undefined
    out[key] = {
      gen: entry.gen,
      ...(entry.model ? { model: entry.model } : {}),
      historyHashes: entry.historyHashes,
      ...(entry.storyTip ? { storyTip: entry.storyTip } : {}),
      ...(entry.tailHistory?.length ? { tailHistory: entry.tailHistory } : {}),
      ...(entry.lastSystemHash ? { lastSystemHash: entry.lastSystemHash } : {}),
      ...(entry.lineageId ? { lineageId: entry.lineageId } : {}),
      ...(entry.explicitLineage ? { explicitLineage: true } : {}),
      ...(entry.turnSeq > 0 ? { turnSeq: entry.turnSeq } : {}),
      ...(entry.lastActivityAt > 0 ? { lastActivityAt: entry.lastActivityAt } : {}),
      ...(entry.accumulatedTailChars > 0 ? { accumulatedTailChars: entry.accumulatedTailChars } : {}),
      ...(sentTailEntries ? { sentTailEntries } : {}),
    }
  }
  return { version: 3, updatedAt: Date.now(), seq: state.seq, sessions: out }
}

export function createAntigravityAdapterState({
  isForwardSystemPromptEnabled,
  lineageFile = '',
  dshHome = '',
} = {}) {
  const hydrated = hydrateLineageMap(lineageFile)
  return {
    sessions: hydrated.sessions,
    seq: hydrated.seq,
    // Sessions whose lineage entry fell out of the LRU map. A re-created entry must not fall
    // back to generation 0 and silently reuse a dsh-agy-link conversation that already
    // advanced past it, so those entries get an explicit lineage id instead.
    evicted: new Set(),
    // Per-session live payloads delivered through the real `read_story_context` MCP step tool
    // when `storyInputToolCall` is enabled on the `antigravity` provider.
    storyContexts: new Map(),
    lineageFile: str(lineageFile),
    dshHome: str(dshHome),
    isForwardSystemPromptEnabled: typeof isForwardSystemPromptEnabled === 'function'
      ? isForwardSystemPromptEnabled
      : null,
  }
}

function storeStoryContext(state, sessionId, pages) {
  if (!(state?.storyContexts instanceof Map) || !sessionId) return
  const map = state.storyContexts
  if (map.has(sessionId)) map.delete(sessionId)
  map.set(sessionId, { pages, updatedAt: Date.now() })
  while (map.size > MAX_TRACKED_SESSIONS) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

export function clearAntigravityStoryContext(state, sessionId) {
  if (!(state?.storyContexts instanceof Map) || !sessionId) return
  state.storyContexts.delete(str(sessionId))
}

export function readAntigravityStoryContext(state, sessionId, args = {}) {
  if (!(state?.storyContexts instanceof Map) || !sessionId) return null
  const entry = state.storyContexts.get(str(sessionId))
  if (!entry || !Array.isArray(entry.pages) || entry.pages.length === 0) return null
  const rawPage = Number(args?.page)
  const pageIndex = Number.isFinite(rawPage) && rawPage >= 1
    ? Math.min(Math.floor(rawPage), entry.pages.length) - 1
    : 0
  return entry.pages[pageIndex] ?? null
}

function extractMessageTextForContextTool(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      parts.push(block.text.trim())
    } else if (block.type === 'tool-result') {
      const inner = Array.isArray(block.content)
        ? block.content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text.trim()).filter(Boolean).join('\n')
        : (typeof block.content === 'string' ? block.content.trim() : '')
      if (inner !== '') parts.push(inner)
    } else if (block.type === 'tool-call' && block.name === STORY_SUBMIT_TOOL_NAME) {
      try {
        const parsed = typeof block.arguments === 'string' ? JSON.parse(block.arguments) : block.arguments
        if (typeof parsed?.content === 'string' && parsed.content.trim() !== '') parts.push(parsed.content.trim())
      } catch {
        // Ignore unparseable partial arguments.
      }
    }
  }
  return parts.join('\n').trim()
}

function formatMessageForContextTool(message) {
  const body = extractMessageTextForContextTool(message)
  if (body === '') return ''
  if (isToolResultMessage(message)) return `[工具结果]\n${body}`
  if (message?.role === 'assistant') return `[助手]\n${body}`
  return `[玩家]\n${body}`
}

function paginateStoryContextText(text, maxChars = STORY_CONTEXT_PAGE_MAX_CHARS) {
  const clean = str(text).trim()
  if (clean === '') return []
  const limit = Math.max(1000, Number(maxChars) || STORY_CONTEXT_PAGE_MAX_CHARS)
  if (clean.length <= limit) {
    return [`${clean}\n\n（以上为本轮全部上下文，已读取完毕。）`]
  }
  const chunks = []
  let cursor = 0
  while (cursor < clean.length) {
    let end = Math.min(clean.length, cursor + limit)
    if (end < clean.length) {
      const paraBreak = clean.lastIndexOf('\n\n', end)
      if (paraBreak > cursor + Math.floor(limit * 0.5)) {
        end = paraBreak + 2
      } else {
        const lineBreak = clean.lastIndexOf('\n', end)
        if (lineBreak > cursor + Math.floor(limit * 0.5)) end = lineBreak + 1
      }
    }
    const slice = clean.slice(cursor, end).trim()
    if (slice !== '') chunks.push(slice)
    cursor = end
  }
  const total = chunks.length
  return chunks.map((chunk, idx) => {
    const page = idx + 1
    const footer = page < total
      ? `（第 ${page}/${total} 页，仍有后续内容；请继续调用 ${STORY_CONTEXT_TOOL_NAME}({ page: ${page + 1} }) 读取下一页。）`
      : `（第 ${page}/${total} 页，以上为最后一页，本轮上下文已全部读取完毕。）`
    return `[上下文第 ${page}/${total} 页]\n${chunk}\n\n${footer}`
  })
}

function buildStoryContextPages({
  isFreshConversation,
  effectiveSystem,
  systemChanged,
  historyMessages,
  trailingMessages,
  maxChars = STORY_CONTEXT_PAGE_MAX_CHARS,
}) {
  const sections = []
  if (effectiveSystem !== '' && (isFreshConversation || systemChanged)) {
    const heading = isFreshConversation ? '【世界设定与创作规范】' : '【更新后的设定与规范】'
    sections.push(`${heading}\n${effectiveSystem}`)
  }
  if (isFreshConversation && historyMessages.length > 0) {
    const formatted = historyMessages
      .filter(msg => !isAgySafetyBannerMessage(msg))
      .map(formatMessageForContextTool)
      .filter(Boolean)
    if (formatted.length > 0) sections.push(`【前文剧情记录】\n${formatted.join('\n\n')}`)
  }
  if (trailingMessages.length > 0) {
    const formatted = trailingMessages.map(formatMessageForContextTool).filter(Boolean)
    if (formatted.length > 0) sections.push(`【本轮输入与动态上下文】\n${formatted.join('\n\n')}`)
  }
  if (sections.length === 0) return []
  return paginateStoryContextText(sections.join('\n\n---\n\n'), maxChars)
}

function buildNeutralContextDispatchPrompt({ outputToolCall, pageCount }) {
  const readPart = pageCount > 1
    ? `请先调用 ${STORY_CONTEXT_TOOL_NAME} 工具读取本轮上下文与输入（共 ${pageCount} 页，请按 page 从 1 到 ${pageCount} 依次读完）`
    : `请先调用 ${STORY_CONTEXT_TOOL_NAME} 工具读取本轮上下文与输入`
  const finishPart = outputToolCall
    ? `全部读完后请调用 ${STORY_SUBMIT_TOOL_NAME} 提交本轮最终输出。`
    : '全部读完后请直接输出本轮内容。'
  return `${readPart}，${finishPart}`
}

function persistLineageState(state) {
  if (!state?.lineageFile) return
  try {
    writeJsonAtomicSync(state.lineageFile, serializeLineageMap(state))
  } catch {
    // Persistence is best-effort; never interrupt a live model request.
  }
}

function mintLineageId(state, gen) {
  const nextSeq = Number.isSafeInteger(state.seq) ? state.seq + 1 : 1
  state.seq = nextSeq
  return `g${gen}-${nextSeq}`
}

function rememberSession(state, key, entry) {
  const sessions = state.sessions
  if (sessions.has(key)) sessions.delete(key)
  sessions.set(key, entry)
  while (sessions.size > MAX_TRACKED_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    sessions.delete(oldest)
    if (state.evicted instanceof Set) {
      state.evicted.add(oldest)
      if (state.evicted.size > 4096) state.evicted.clear()
    }
  }
  persistLineageState(state)
}

function mergeConsecutiveTavernUsers(messages) {
  const normalized = []
  // Track edits in historyHashes coordinates without adding metadata to the wire.
  let lastEditedIndex = -1
  const push = (message, edited = message.source?.storyEdited === true) => {
    if (edited) lastEditedIndex = normalized.length
    normalized.push(message)
  }
  let idx = 0
  while (idx < messages.length) {
    const current = messages[idx]
    if (current.role !== 'user' || isToolResultMessage(current)) {
      push(current)
      idx += 1
      continue
    }
    let end = idx + 1
    let hasTavernBlock = isTavernPluginUserMessage(current)
    while (end < messages.length && messages[end].role === 'user' && !isToolResultMessage(messages[end])) {
      if (isTavernPluginUserMessage(messages[end])) hasTavernBlock = true
      end += 1
    }
    if (hasTavernBlock) {
      const group = messages.slice(idx, end)
      push(mergeUserMessages(group), group.some(m => m.source?.storyEdited === true))
    } else {
      for (let j = idx; j < end; j += 1) push(messages[j])
    }
    idx = end
  }
  return { messages: normalized, lastEditedIndex }
}

function extractShortLabel(text, fallback) {
  const firstLine = str(text).trim().split(/\r?\n/, 1)[0]?.trim() || ''
  const cleaned = firstLine.replace(/^#+\s*/, '').replace(/^【|】$/g, '').trim()
  if (cleaned !== '' && cleaned.length <= 36) return cleaned
  return fallback
}

function parseTavernTailPartToUnits(part, seqRef) {
  const text = str(part?.text).trim()
  if (text === '') return []
  const form = str(part?.form)
  const worldbookEntries = Array.isArray(part?.worldbookEntries) ? part.worldbookEntries : null
  if (form === 'worldbook-snapshot' && worldbookEntries && worldbookEntries.length > 0) {
    const units = []
    for (const entry of worldbookEntries) {
      const body = str(entry?.text).trim()
      if (body === '') continue
      const ref = str(entry?.ref).trim()
      const hash = sha256(body)
      units.push({
        key: ref !== '' ? `wb:${ref}` : `wb-hash:${hash.slice(0, 16)}`,
        kind: 'worldbook',
        label: extractShortLabel(body, ref || '世界书条目'),
        text: body,
        hash,
        wrapLorebook: true,
      })
    }
    if (units.length > 0) return units
  }
  if (form === 'worldbook-snapshot') {
    return [{
      key: 'wb-snapshot',
      kind: 'worldbook',
      label: '本轮世界书',
      text,
      hash: sha256(text),
    }]
  }
  if (form === 'writing-rules') {
    return [{
      key: 'writing-rules',
      kind: 'writing-rules',
      label: '正文固定规则',
      text,
      hash: sha256(text),
    }]
  }
  if (form === 'card-system-prompt-update') {
    return [{
      key: 'card-system-update',
      kind: 'card-system',
      label: '人物卡系统提示更新',
      text,
      hash: sha256(text),
    }]
  }
  if (form === 'foreground-capability-update') {
    return [{
      key: 'capability-update',
      kind: 'capability',
      label: '能力变更',
      text,
      hash: sha256(text),
    }]
  }

  const sections = Array.isArray(part?.sections) ? part.sections.filter(s => s && typeof s === 'object') : []
  if (sections.length > 0 && sections.every(s => typeof s.text === 'string' && s.text.trim() !== '')) {
    const units = []
    for (const section of sections) {
      const secText = section.text.trim()
      const secName = str(section.name)
      const hash = sha256(secText)
      if (secName === 'tavern:runtime-preset-middle' || secName === 'tavern:runtime-preset-back') {
        const phase = secName.endsWith('-back') ? 'back' : 'middle'
        const entryId = str(section.entryId || section.entryName)
        const key = entryId !== '' ? `preset:${phase}:${entryId}` : `preset:${phase}:h:${hash.slice(0, 16)}`
        const label = str(section.entryName || section.entryId) || extractShortLabel(secText, phase === 'back' ? '后段预设' : '中段预设')
        units.push({
          key,
          kind: `preset-${phase}`,
          label,
          text: secText,
          hash,
        })
      } else if (section.source?.stage === 'runtime-preset') {
        const phase = section.source?.phase === 'back' ? 'back' : 'middle'
        const entryId = str(section.source?.entryId || secName)
        const key = entryId !== '' ? `preset:${phase}:${entryId}` : `preset:${phase}:h:${hash.slice(0, 16)}`
        const label = str(section.source?.entryName || section.source?.entryId) || extractShortLabel(secText, '中段预设')
        units.push({
          key,
          kind: `preset-${phase}`,
          label,
          text: secText,
          hash,
        })
      } else {
        const idx = seqRef.value++
        units.push({
          key: secName !== '' ? `fg:${secName}` : `fg:${idx}`,
          kind: 'foreground',
          label: secName || '动态上下文',
          text: secText,
          hash,
        })
      }
    }
    if (units.length > 0) return units
  }

  if (form === 'inject') {
    const sections = tavernWritingReceiptSections(text)
    if (sections.length > 0 && sections.some(section => section.kind !== '')) {
      const units = []
      for (const section of sections) {
        const secText = str(section.text).trim()
        if (!secText) continue
        const firstLine = secText.split(/\r?\n/, 1)[0].trim()
        const secHash = sha256(secText)
        const key = firstLine
          ? `wg:${section.kind || 'section'}:${firstLine.slice(0, 80)}`
          : `wg:${section.kind || 'section'}:h:${secHash.slice(0, 16)}`
        units.push({
          key,
          kind: section.kind === '世界书' ? 'worldbook' : 'white-glove',
          label: firstLine || section.kind || '白手套注入',
          text: secText,
          hash: secHash,
        })
      }
      if (units.length > 0) return units
    }
  }

  const idx = seqRef.value++
  return [{
    key: `tail:${form || 'block'}:${idx}`,
    kind: 'other',
    label: form || '动态注入',
    text,
    hash: sha256(text),
  }]
}

function extractTrailingItems(trailingMessages, volatileUnits = []) {
  const items = []
  const seqRef = { value: 0 }
  for (const msg of trailingMessages) {
    if (!msg || msg.role !== 'user' || isToolResultMessage(msg)) continue
    const blocks = contentBlocksOf(msg)
    const source = msg.source && typeof msg.source === 'object' ? msg.source : null
    const hasNonText = blocks.some(block => block && block.type !== 'text')
    const hasTailParts = Array.isArray(source?.tailParts) && source.tailParts.length > 0
    if (!hasNonText && hasTailParts) {
      for (const part of source.tailParts) {
        if (!part || typeof part !== 'object') continue
        const text = str(part.text).trim()
        if (text === '') continue
        if (part.isTavern) {
          for (const unit of parseTavernTailPartToUnits(part, seqRef)) {
            items.push({ type: 'tail', unit })
          }
        } else {
          items.push({ type: 'player', text: str(part.text) })
        }
      }
      continue
    }
    if (!hasNonText && isTavernPluginUserMessage(msg)) {
      const fullText = extractText(msg)
      const part = {
        text: fullText,
        isTavern: true,
        ...(source?.form ? { form: source.form } : {}),
        ...(Array.isArray(source?.sections) ? { sections: source.sections } : {}),
        ...(Array.isArray(source?.worldbookEntries) ? { worldbookEntries: source.worldbookEntries } : {}),
      }
      for (const unit of parseTavernTailPartToUnits(part, seqRef)) {
        items.push({ type: 'tail', unit })
      }
      continue
    }
    for (const block of blocks) {
      if (!block) continue
      if (block.type === 'text') {
        const text = str(block.text)
        if (text.trim() === '') continue
        if (isTavernPluginUserMessage(msg)) {
          const part = {
            text,
            isTavern: true,
            ...(source?.form ? { form: source.form } : {}),
            ...(Array.isArray(source?.sections) ? { sections: source.sections } : {}),
            ...(Array.isArray(source?.worldbookEntries) ? { worldbookEntries: source.worldbookEntries } : {}),
          }
          for (const unit of parseTavernTailPartToUnits(part, seqRef)) {
            items.push({ type: 'tail', unit })
          }
        } else {
          items.push({ type: 'player', text })
        }
      } else {
        items.push({ type: 'non-text', block })
      }
    }
  }
  for (const unit of volatileUnits) {
    const clean = str(unit?.text).trim()
    if (clean === '') continue
    items.push({
      type: 'tail',
      unit: {
        key: str(unit.key) || `sys-volatile:${seqRef.value++}`,
        kind: str(unit.kind) || 'volatile-system',
        label: str(unit.label) || '动态上下文',
        text: clean,
        hash: sha256(clean),
      },
    })
  }
  return items
}

/**
 * 面向 Antigravity 有状态 Append-Only 会话的尾部条目水印去重策略：
 * - 首轮/新 lineage：100% 全量发送并记录初始水印；
 * - 复用同一会话时：
 *   - 玩家输入与非文本附件 100% 原样保留；
 *   - 新增或内容变更的尾部条目完整发送并刷新水印；
 *   - 未变的正文固定规则/卡系统更新/能力更新直接跳过；
 *   - 未变的预设中/后段：短强指令（<= shortKeepChars 且在总预算内）每轮保鲜，大段静态预设跳过全文并附极短锚点提醒，每 refreshInterval 轮重申一次；
 *   - 未变的尾部世界书：跳过全文，每 refreshInterval 轮重申一次；本轮失活的世界书从水印清除以便下次重新触发时全量发送。
 */
function applyTailWatermarkPolicy(
  items,
  prevSentTailEntries,
  {
    isFreshConversation,
    turnSeq,
    shortKeepChars = AGY_TAIL_SHORT_KEEP_CHARS,
    shortKeepBudget = AGY_TAIL_SHORT_KEEP_BUDGET,
    refreshInterval = AGY_TAIL_REFRESH_INTERVAL,
  },
) {
  const prevMap = isFreshConversation || !prevSentTailEntries ? {} : prevSentTailEntries
  const nextSent = isFreshConversation ? {} : { ...prevMap }
  const activeWorldbookKeys = new Set()
  const activePresetKeys = new Set()
  const emittedItems = []
  const anchoredPresetLabels = []
  let shortKeepUsed = 0
  let totalUnits = 0
  let skippedUnits = 0
  let savedChars = 0
  let refreshedUnits = 0
  let addedTailChars = 0

  for (const item of items) {
    if (item.type !== 'tail') {
      emittedItems.push(item)
      continue
    }
    const unit = item.unit
    totalUnits += 1
    if (unit.kind === 'worldbook') activeWorldbookKeys.add(unit.key)
    if (unit.kind === 'preset-middle' || unit.kind === 'preset-back') activePresetKeys.add(unit.key)

    const prev = prevMap[unit.key]
    const unchanged = !isFreshConversation && prev && prev.hash === unit.hash
    const recordSent = () => {
      nextSent[unit.key] = {
        hash: unit.hash,
        sentTurn: turnSeq,
        chars: unit.text.length,
        label: unit.label,
        kind: unit.kind,
      }
      addedTailChars += unit.text.length
      emittedItems.push(item)
    }

    if (!unchanged) {
      recordSent()
      continue
    }

    if (unit.kind === 'writing-rules' || unit.kind === 'card-system' || unit.kind === 'capability') {
      skippedUnits += 1
      savedChars += unit.text.length
      continue
    }

    const turnsSinceSent = turnSeq - (Number.isInteger(prev.sentTurn) ? prev.sentTurn : 0)
    const dueForRefresh = refreshInterval > 0 && turnsSinceSent >= refreshInterval

    if (unit.kind === 'preset-middle' || unit.kind === 'preset-back') {
      if (unit.text.length <= shortKeepChars && shortKeepUsed + unit.text.length <= shortKeepBudget) {
        shortKeepUsed += unit.text.length
        recordSent()
      } else if (dueForRefresh) {
        refreshedUnits += 1
        recordSent()
      } else {
        skippedUnits += 1
        savedChars += unit.text.length
        if (unit.label && !anchoredPresetLabels.includes(unit.label)) {
          anchoredPresetLabels.push(unit.label)
        }
      }
      continue
    }

    if (unit.kind === 'worldbook') {
      if (dueForRefresh) {
        refreshedUnits += 1
        recordSent()
      } else {
        skippedUnits += 1
        savedChars += unit.text.length
      }
      continue
    }

    // foreground / volatile-system / other
    if (unit.text.length <= shortKeepChars && shortKeepUsed + unit.text.length <= shortKeepBudget) {
      shortKeepUsed += unit.text.length
      recordSent()
    } else if (dueForRefresh) {
      refreshedUnits += 1
      recordSent()
    } else {
      skippedUnits += 1
      savedChars += unit.text.length
    }
  }

  // 本轮失活的世界书/预设条目从水印清除，确保未来再次激活时完整发送。
  for (const [key, entry] of Object.entries(nextSent)) {
    if (entry?.kind === 'worldbook' && !activeWorldbookKeys.has(key)) {
      delete nextSent[key]
    } else if ((entry?.kind === 'preset-middle' || entry?.kind === 'preset-back') && !activePresetKeys.has(key)) {
      delete nextSent[key]
    }
  }

  if (anchoredPresetLabels.length > 0) {
    const anchorText = `[沿用前文预设规范：${anchoredPresetLabels.join('、')}（内容未变，请继续严格遵循）]`
    emittedItems.push({ type: 'anchor', text: anchorText })
    addedTailChars += anchorText.length
  }

  // 组装最终 content blocks：连续的 wrapLorebook 世界书条目重新合入同一个 <lorebook_activated> 包裹块，
  // 玩家原文与其他文本块按原序用 \n\n 拼接，非文本附件（如图片）保持原位。
  const blocks = []
  let pendingTexts = []
  let pendingLorebooks = []
  const flushLorebooks = () => {
    if (pendingLorebooks.length === 0) return
    pendingTexts.push(`<lorebook_activated>\n${pendingLorebooks.join('\n\n')}\n</lorebook_activated>`)
    pendingLorebooks = []
  }
  const flushTexts = () => {
    flushLorebooks()
    if (pendingTexts.length === 0) return
    const combined = pendingTexts.join('\n\n')
    if (combined.trim() !== '') blocks.push({ type: 'text', text: combined })
    pendingTexts = []
  }
  for (const item of emittedItems) {
    if (item.type === 'non-text') {
      flushTexts()
      blocks.push(item.block)
    } else if (item.type === 'tail' && item.unit.wrapLorebook) {
      pendingLorebooks.push(item.unit.text)
    } else {
      flushLorebooks()
      const text = item.type === 'tail' ? item.unit.text : item.text
      if (str(text).trim() !== '') pendingTexts.push(str(text))
    }
  }
  flushTexts()

  // 兜底：避免极端情况下（无玩家原文且全部尾部块跳过）产生空消息。
  if (blocks.length === 0 && items.length > 0) {
    const fallback = '[沿用前文已提供的设定与规范继续本轮回复]'
    blocks.push({ type: 'text', text: fallback })
    addedTailChars += fallback.length
  }

  return {
    blocks: guardSyntheticPrefix(blocks),
    nextSentTailEntries: trimSentTailEntries(nextSent),
    addedTailChars,
    stats: {
      tailTotalUnits: totalUnits,
      tailSkippedUnits: skippedUnits,
      tailSavedChars: savedChars,
      tailRefreshedUnits: refreshedUnits,
      tailAnchoredLabels: anchoredPresetLabels,
    },
  }
}

function assembleTailMessages(history, trailing, continuation, blocks) {
  if (continuation) {
    const messages = appendContinuationUserMessage(history)
    const texts = blocks.filter(block => block?.type === 'text').map(block => block.text)
    return texts.length ? prependDynamicTextsToTrailingUser(messages, texts) : messages
  }
  if (!blocks.length) return history.slice()
  const baseUser = trailing.find(msg => msg?.role === 'user' && !isTavernPluginUserMessage(msg))
    || trailing.find(msg => msg?.role === 'user')
  return [...history, { ...baseUser, role: 'user', content: blocks, source: { kind: 'user' } }]
}

function attachAntigravityCacheMeta(target, meta) {
  Object.defineProperty(target, ANTIGRAVITY_CACHE_META, {
    value: Object.freeze(meta),
    enumerable: false,
    configurable: true,
    writable: false,
  })
  return target
}

function appendContinuationUserMessage(messages) {
  const last = messages[messages.length - 1]
  const tailText = extractText(last).trim()
  const snippet = tailText.length > 0 && tailText.length <= 120 ? `（接续片段：「${tailText}」）` : ''
  return [
    ...messages,
    {
      role: 'user',
      content: [{
        type: 'text',
        text: `${CONTINUATION_LABEL}${snippet} 请直接紧接上一条助手回复的末尾继续写作，不要重复已有文本，也不要重新回答之前的用户输入。`,
      }],
      source: { kind: 'user' },
    },
  ]
}

/**
 * Adapt a DSHT model request for the `antigravity` (`dsh-agy-link`) provider:
 * 1. Separate static vs volatile `role: 'system'` sections: keep static persona/rules in
 *    `options.system` (so per-turn macro churn never re-injects System instructions), and move
 *    volatile per-turn sections into the turn's user message. Mixed section metadata is split
 *    per section text instead of moving the whole message.
 * 2. Drop empty tombstones and fold trailing `plugin:dsh-tavern` dynamic context blocks into a
 *    single `source: { kind: 'user' }` turn message so dsh-agy-link never strips them as synthetic
 *    noise and `lastMessageCount` stays monotonic.
 * 3. Append a continuation cue when the prompt ends with an assistant message (continue/prefill)
 *    with per-turn context placed as a `[动态上下文]` prefix in front of the `[续写请求]` cue, so
 *    the cue stays the last thing the model reads.
 * 4. Keep the real DSH session id and the Tavern compaction purpose. The community
 *    fork understands the agy-prefixed lineage, detection, and prompt delivery hints.
 *    Its detection switch controls binding heuristics. The agy child-process
 *    compaction threshold is configured separately via autoCompactOverride.
 * 5. Fall back to prepending changed system instructions once per lineage when `dsh-agy-link`
 *    has `forwardSystemPrompt` disabled.
 */
export function projectAntigravityRequest(
  options,
  state = null,
  {
    ctx,
    dshHome,
    isTavernGame = false,
    isBackgroundAgent = false,
    disableCompaction = true,
    systemSections,
    now,
    idleRebaseMs = AGY_IDLE_REBASE_MS,
    idleRebaseMinTurns = AGY_IDLE_REBASE_MIN_TURNS,
    idleRebaseMinChars = AGY_IDLE_REBASE_MIN_CHARS,
    tailShortKeepChars = AGY_TAIL_SHORT_KEEP_CHARS,
    tailShortKeepBudget = AGY_TAIL_SHORT_KEEP_BUDGET,
    tailRefreshInterval = AGY_TAIL_REFRESH_INTERVAL,
  } = {},
) {
  if (!options || typeof options !== 'object' || options.provider !== ANTIGRAVITY_PROVIDER_ID) {
    return options
  }

  const resolvedHome = resolveDshHome(dshHome || state?.dshHome)
  const rawSessionId = str(options.sessionId)
  const currentModel = str(options.model)
  const purpose = options.purpose
  const nowMs = typeof now === 'function' ? Number(now()) || Date.now() : (Number.isFinite(now) ? now : Date.now())

  // 1) Collect role:'system' messages, separating static persona/rules from volatile sections.
  //    Also fold tavern preset `role: 'assistant'` tail entries into user-side guidance so they
  //    never hijack `lastAssistantIdx`, `historyHashes`, or dsh-agy-link's `detectHistoryMutation`.
  const sourceMessages = Array.isArray(options.messages) ? options.messages : []
  const staticSystemParts = []
  const volatileDynamicUnits = []
  const nonSystem = []
  let foldedPresetAssistants = 0
  for (const message of sourceMessages) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'system') {
      if (message.source?.reset === true) staticSystemParts.length = 0
      const split = splitSystemMessageText(message)
      if (split.staticText !== '') staticSystemParts.push(split.staticText)
      for (const unit of split.volatileUnits) volatileDynamicUnits.push(unit)
      continue
    }
    if (isEmptyTombstone(message)) continue
    if (isTavernPresetTailAssistant(message)) {
      foldedPresetAssistants += 1
      nonSystem.push(foldPresetTailAssistantToUser(message))
      continue
    }
    nonSystem.push(message)
  }

  // Split volatile spans (such as pure-writing's dynamic `writingPreparationTail`) out of raw
  // `options.system` while keeping static `tavern:constant-worldbook` in the reusable system prefix.
  const rawSystemSplit = splitRawSystemBySpans(str(options.system), systemSections)
  const rawSystem = rawSystemSplit.staticSystem.trim()
  const splitVolatileSystemSections = volatileDynamicUnits.length + rawSystemSplit.volatileUnits.length
  for (const unit of rawSystemSplit.volatileUnits) volatileDynamicUnits.push(unit)

  const foldedMessageSystem = staticSystemParts.join('\n\n')
  let effectiveSystem = ''
  if (rawSystem !== '' && foldedMessageSystem !== '') {
    effectiveSystem = rawSystem === foldedMessageSystem
      ? rawSystem
      : `${foldedMessageSystem}\n\n${rawSystem}`
  } else {
    effectiveSystem = foldedMessageSystem || rawSystem
  }

  const configuredOverflow = detectAgyOverflowContextMode({ ctx, dshHome: resolvedHome })
  const effectiveOverflowMode = configuredOverflow === 'auto' ? 'chunked' : configuredOverflow
  if (isTavernGame && (purpose === undefined || purpose === 'chat') && effectiveOverflowMode === 'archive') {
    effectiveSystem = relaxNoToolsPromptForArchive(effectiveSystem)
    for (let i = 0; i < volatileDynamicUnits.length; i += 1) {
      volatileDynamicUnits[i] = {
        ...volatileDynamicUnits[i],
        text: relaxNoToolsPromptForArchive(volatileDynamicUnits[i].text),
      }
    }
  }

  // 2) Separate committed history (0..lastRawAssistantIdx) from the live trailing turn span,
  //    detecting explicit regeneration markers before normalizing user sources.
  let lastRawAssistantIdx = -1
  for (let i = nonSystem.length - 1; i >= 0; i -= 1) {
    if (nonSystem[i]?.role === 'assistant') {
      lastRawAssistantIdx = i
      break
    }
  }
  const historyRaw = lastRawAssistantIdx >= 0 ? nonSystem.slice(0, lastRawAssistantIdx + 1) : []
  const trailingRaw = nonSystem.slice(lastRawAssistantIdx + 1)
  const hasExplicitRegenMarker = trailingRaw.some(isExplicitRegenUserMessage)
  const isToolLoopStepRaw = lastRawAssistantIdx >= 0 && trailingRaw.some(isToolResultMessage)
  const isContinuation = purpose === undefined
    && trailingRaw.length === 0
    && lastRawAssistantIdx >= 0
    && !hasToolCallBlocks(nonSystem[lastRawAssistantIdx])

  const { messages: normalizedHistory, lastEditedIndex } = mergeConsecutiveTavernUsers(historyRaw)
  const lastAssistantIdx = normalizedHistory.length - 1

  // 3) Persistent lineage tracking + Idle-Aware Epoch Rebase for main foreground chat sessions.
  let lineageEntry = null
  let agySessionLineage
  let agyStoryTurn
  let previousStory
  let isToolLoopStep = false
  let isFreshConversation = true
  let rebaseReason = null
  let historyHashCount = 0
  let prevSentTailEntries = null
  let turnSeq = 1
  if (purpose === undefined && rawSessionId !== '' && state && state.sessions instanceof Map) {
    isToolLoopStep = isToolLoopStepRaw
    const existing = state.sessions.get(rawSessionId)
    if (isToolLoopStep && existing) {
      lineageEntry = {
        ...existing,
        ...(currentModel ? { model: currentModel } : {}),
        lastActivityAt: nowMs,
      }
      isFreshConversation = false
      rebaseReason = null
      historyHashCount = existing.historyHashes.length
      turnSeq = existing.turnSeq || 1
      prevSentTailEntries = existing.sentTailEntries || {}
      rememberSession(state, rawSessionId, lineageEntry)
    } else {
      const historyHashes = normalizedHistory.map(hashMessage)
      historyHashCount = historyHashes.length
      const hasPoisonedAssistant = lastAssistantIdx >= 0 && isAgySafetyBannerMessage(normalizedHistory[lastAssistantIdx])
      // A provider switch can leave several completed pairs outside the hashed prefix.
      const editedSuffix = isTavernGame && existing && lastEditedIndex >= existing.historyHashes.length
      const forceNewLineage = hasExplicitRegenMarker || hasPoisonedAssistant || editedSuffix
      // Provider-side conversation state is model-scoped. Switching models must
      // mint a new lineage so the new model receives the full story history.
      const modelChanged = existing !== undefined
        && currentModel !== ''
        && str(existing.model) !== currentModel
      if (!existing) {
        const afterEviction = state.evicted instanceof Set && state.evicted.has(rawSessionId)
        const gen = forceNewLineage ? 1 : 0
        lineageEntry = {
          gen,
          model: currentModel,
          historyHashes,
          lastSystemHash: undefined,
          lineageId: mintLineageId(state, gen),
          explicitLineage: afterEviction || forceNewLineage,
          turnSeq: 1,
          lastActivityAt: nowMs,
          accumulatedTailChars: 0,
          sentTailEntries: {},
        }
        isFreshConversation = true
        rebaseReason = hasExplicitRegenMarker ? 'regen' : hasPoisonedAssistant ? 'poisoned' : 'first'
      } else if (!forceNewLineage && !modelChanged && isMonotonicExtension(existing.historyHashes, historyHashes)) {
        const idleMs = existing.lastActivityAt > 0 ? Math.max(0, nowMs - existing.lastActivityAt) : 0
        const shouldIdleRebase = isTavernGame
          && !isBackgroundAgent
          && idleRebaseMs > 0
          && existing.lastActivityAt > 0
          && idleMs >= idleRebaseMs
          && (existing.turnSeq || 0) >= idleRebaseMinTurns
          && (existing.accumulatedTailChars || 0) >= idleRebaseMinChars
        if (shouldIdleRebase) {
          // 借冷自动洗盘：空闲超过底层隐式缓存 TTL 且已累计大量过时尾部注入时，
          // 顺势开启干净 lineage 重新播种纯净历史 + 最新一份尾部注入，零额外缓存损失。
          const gen = existing.gen + 1
          lineageEntry = {
            gen,
            model: currentModel || str(existing.model),
            historyHashes,
            lastSystemHash: undefined,
            lineageId: mintLineageId(state, gen),
            explicitLineage: true,
            turnSeq: 1,
            lastActivityAt: nowMs,
            accumulatedTailChars: 0,
            sentTailEntries: {},
          }
          isFreshConversation = true
          rebaseReason = 'idle-rebase'
        } else {
          turnSeq = (existing.turnSeq || 1) + 1
          prevSentTailEntries = existing.sentTailEntries || {}
          lineageEntry = {
            gen: existing.gen,
            model: currentModel || str(existing.model),
            historyHashes,
            lastSystemHash: existing.lastSystemHash,
            lineageId: existing.lineageId || mintLineageId(state, existing.gen),
            explicitLineage: existing.explicitLineage === true,
            turnSeq,
            lastActivityAt: nowMs,
            accumulatedTailChars: existing.accumulatedTailChars || 0,
            sentTailEntries: prevSentTailEntries,
          }
          isFreshConversation = false
          rebaseReason = null
        }
      } else {
        const gen = existing.gen + 1
        lineageEntry = {
          gen,
          model: currentModel || str(existing.model),
          historyHashes,
          lastSystemHash: undefined,
          lineageId: mintLineageId(state, gen),
          explicitLineage: true,
          turnSeq: 1,
          lastActivityAt: nowMs,
          accumulatedTailChars: 0,
          sentTailEntries: {},
        }
        isFreshConversation = true
        rebaseReason = hasExplicitRegenMarker
          ? 'regen'
          : hasPoisonedAssistant
            ? 'poisoned'
            : modelChanged
              ? 'model-changed'
              : 'history-mutated'
      }
      // Carry a one-use reference to the last projected turn, never a native
      // session ID or a step index. Older bridges still see a fresh lineage
      // and a complete request. The new bridge validates the committed prefix.
      if (isTavernGame && !isBackgroundAgent && !hasPoisonedAssistant && options.agyStoryContextTool !== true) {
        previousStory = existing
        const id = randomUUID()
        const canRewind = existing?.storyTip && !modelChanged && (rebaseReason === 'regen' || rebaseReason === 'history-mutated')
        const lineage = existing?.explicitLineage || existing?.gen > 0 ? existing.lineageId : ''
        agyStoryTurn = { id, ...(canRewind ? { rewind: { lineage, tip: existing.storyTip } } : {}) }
        lineageEntry.storyTip = id
      }
      rememberSession(state, rawSessionId, lineageEntry)
    }
    if (lineageEntry.lineageId && (lineageEntry.gen > 0 || lineageEntry.explicitLineage)) {
      agySessionLineage = lineageEntry.lineageId
    }
  }

  // 4) Build the trailing turn messages. For reused Tavern game conversations, apply per-entry
  //    tail watermark deduplication so unchanged rules/worldbooks/long presets stop snowballing
  //    inside agy's append-only conversation history.
  let normalizedMessages
  let tailStats = {
    tailTotalUnits: 0,
    tailSkippedUnits: 0,
    tailSavedChars: 0,
    tailRefreshedUnits: 0,
    tailAnchoredLabels: [],
  }
  const useTailWatermark = isTavernGame
    && !isBackgroundAgent
    && purpose === undefined
    && !isToolLoopStep
    && lineageEntry !== null
    && options.agyStoryContextTool !== true

  if (useTailWatermark) {
    const trailingItems = extractTrailingItems(trailingRaw, volatileDynamicUnits)
    const projectTail = (entries, seq, fresh) => {
      const applied = applyTailWatermarkPolicy(trailingItems, entries, {
        isFreshConversation: fresh,
        turnSeq: seq,
        shortKeepChars: tailShortKeepChars,
        shortKeepBudget: tailShortKeepBudget,
        refreshInterval: tailRefreshInterval,
      })
      return { applied, messages: assembleTailMessages(normalizedHistory, trailingRaw, isContinuation, applied.blocks) }
    }
    const { applied, messages } = projectTail(prevSentTailEntries, turnSeq, isFreshConversation)
    normalizedMessages = messages
    tailStats = applied.stats
    lineageEntry.sentTailEntries = applied.nextSentTailEntries
    lineageEntry.accumulatedTailChars = (lineageEntry.accumulatedTailChars || 0) + applied.addedTailChars
    if (previousStory && !isFreshConversation) {
      lineageEntry.tailHistory = tailHistoryBefore(previousStory, applied.nextSentTailEntries)
    }
    persistLineageState(state)

    // Leave the full tail in the request for old providers and fresh retries.
    // The bridge supplies the actual retained turn only after a verified rewind.
    if (agyStoryTurn?.rewind) {
      // This local callback must stay out of request logs and structuredClone.
      const tailAfter = (retainedId, fullText) => {
        if (finalMessages.at(-1)?.content?.[0]?.text !== fullText) return
        if (state.sessions.get(rawSessionId) !== lineageEntry) return
        const retained = tailStateAfter(previousStory, retainedId)
        if (!retained) return
        const seq = retained.turnSeq + 1
        const projected = projectTail(retained.sentTailEntries, seq, false)
        const tail = fallbackSystemHash && retained.lastSystemHash !== fallbackSystemHash
          ? prependSystemToTrailingUser(projected.messages, effectiveSystem)
          : projected.messages
        const last = tail.at(-1)
        if (last?.role !== 'user' || last.content.length !== 1 || last.content[0].type !== 'text') return
        const { nextSentTailEntries, addedTailChars, stats } = projected.applied
        return {
          text: last.content[0].text,
          commit() {
            if (state.sessions.get(rawSessionId) !== lineageEntry) return
            lineageEntry.turnSeq = seq
            lineageEntry.lastSystemHash = forwardSystemPrompt ? undefined : fallbackSystemHash ?? retained.lastSystemHash
            lineageEntry.accumulatedTailChars = retained.accumulatedTailChars + addedTailChars
            lineageEntry.sentTailEntries = nextSentTailEntries
            lineageEntry.tailHistory = tailHistoryBefore(retained, nextSentTailEntries)
            persistLineageState(state)
            attachAntigravityCacheMeta(nextOptions, {
              ...getAntigravityCacheMeta(nextOptions), ...stats, reusedSession: true,
              turnSeq: seq, accumulatedTailChars: lineageEntry.accumulatedTailChars,
            })
          },
        }
      }
      Object.defineProperty(agyStoryTurn, 'tailAfter', { value: tailAfter })
    }
  } else {
    const { messages: normalizedTrailing } = mergeConsecutiveTavernUsers(trailingRaw)
    normalizedMessages = normalizedHistory.concat(normalizedTrailing)
    const volatileDynamicTexts = volatileDynamicUnits.map(unit => unit.text)
    if (isContinuation) {
      normalizedMessages = appendContinuationUserMessage(normalizedMessages)
      normalizedMessages = prependDynamicTextsToTrailingUser(normalizedMessages, volatileDynamicTexts)
    } else if (volatileDynamicTexts.length > 0) {
      normalizedMessages = appendDynamicTextsToTrailingUser(normalizedMessages, volatileDynamicTexts)
    }
  }

  // 4.5) Real `read_story_context` MCP step-tool delivery for Antigravity when `storyInputToolCall`
  //      is enabled. Keeps the top-level user prompt and system prompt completely neutral while
  //      delivering settings, history, and player input through a real MCP `tool_result`.
  let finalMessages = normalizedMessages
  let contextToolActive = false
  let stepToolsOverride
  const wantsStoryContextTool = isTavernGame
    && !isBackgroundAgent
    && purpose === undefined
    && options.agyStoryContextTool === true
    && !isToolLoopStep
    && rawSessionId !== ''
    && state?.storyContexts instanceof Map

  if (wantsStoryContextTool) {
    const sysHash = effectiveSystem !== '' ? sha256(effectiveSystem) : ''
    const systemChanged = sysHash !== '' && (!lineageEntry || lineageEntry.lastSystemHash !== sysHash)
    const historyMessages = lastAssistantIdx >= 0 ? normalizedMessages.slice(0, lastAssistantIdx + 1) : []
    const trailingMessages = normalizedMessages.slice(lastAssistantIdx + 1)
    const pages = buildStoryContextPages({
      isFreshConversation,
      effectiveSystem,
      systemChanged,
      historyMessages,
      trailingMessages,
    })
    if (pages.length > 0) {
      storeStoryContext(state, rawSessionId, pages)
      if (lineageEntry && sysHash !== '') {
        lineageEntry.lastSystemHash = sysHash
        persistLineageState(state)
      }
      const trailingNonTextBlocks = []
      for (const msg of trailingMessages) {
        for (const block of contentBlocksOf(msg)) {
          if (block && block.type !== 'text') trailingNonTextBlocks.push(block)
        }
      }
      const outputToolCall = Array.isArray(options.hostHandoffTools) && options.hostHandoffTools.includes(STORY_SUBMIT_TOOL_NAME)
      const neutralText = buildNeutralContextDispatchPrompt({ outputToolCall, pageCount: pages.length })
      finalMessages = [{
        id: `tavern-agy-context:${lineageEntry?.lineageId || 'g0'}:${historyHashCount}`,
        role: 'user',
        content: [{ type: 'text', text: neutralText }, ...trailingNonTextBlocks],
        source: { kind: 'user' },
      }]
      effectiveSystem = ''
      contextToolActive = true
      const existingStepTools = Array.isArray(options.hostStepTools) ? options.hostStepTools : []
      stepToolsOverride = existingStepTools.includes(STORY_CONTEXT_TOOL_NAME)
        ? existingStepTools
        : [STORY_CONTEXT_TOOL_NAME, ...existingStepTools]
    }
  } else if (!isToolLoopStep && purpose === undefined && rawSessionId !== '' && state?.storyContexts instanceof Map) {
    clearAntigravityStoryContext(state, rawSessionId)
  }

  // 5) Fallback system forwarding when dsh-agy-link has forwardSystemPrompt disabled.
  const forwardSystemPrompt = state?.isForwardSystemPromptEnabled
    ? Boolean(state.isForwardSystemPromptEnabled({ ctx, dshHome: resolvedHome }))
    : detectAgyForwardSystemPrompt({ ctx, dshHome: resolvedHome })

  const fallbackSystemHash = !contextToolActive && purpose === undefined && effectiveSystem !== '' && !forwardSystemPrompt
    ? sha256(effectiveSystem) : undefined
  if (fallbackSystemHash && lineageEntry?.lastSystemHash !== fallbackSystemHash) {
    finalMessages = prependSystemToTrailingUser(normalizedMessages, effectiveSystem)
    // Record the full retry by default. A confirmed rewind replaces it in commit().
    if (lineageEntry) {
      lineageEntry.lastSystemHash = fallbackSystemHash
      persistLineageState(state)
    }
  } else if (forwardSystemPrompt && !contextToolActive && !isToolLoopStep && lineageEntry?.lastSystemHash) {
    // Switching back from native forwarding must re-seed the fallback.
    lineageEntry.lastSystemHash = undefined
    persistLineageState(state)
  }

  // 6) Protocol switches for dsh-agy-link. Tavern compaction keeps the host's `compaction`
  //    purpose and asks dsh-agy-link to keep DSHT's Chinese summary prompt over a flat,
  //    inlined context; a game turn also disables the heuristic auto-compaction misfire.
  let agyScope = null
  if (purpose === 'compaction' && (rawSessionId.startsWith('tavern-compaction') || (isTavernGame && !isBackgroundAgent))) {
    agyScope = { agyPreserveCompactionPrompt: true, agyInlineContextOnly: true }
  } else if (isTavernGame && (purpose === undefined || purpose === 'chat')) {
    agyScope = {
      agyDisableCompactionDetection: disableCompaction !== false,
      agyOverflowContextMode: effectiveOverflowMode,
      ...(effectiveOverflowMode === 'inline' ? { agyInlineContextOnly: true } : {}),
    }
  }

  const nextOptions = {
    ...options,
    messages: finalMessages,
    ...(purpose !== undefined ? { purpose } : {}),
    ...(agyScope || {}),
    ...(agySessionLineage ? { agySessionLineage } : {}),
    ...(agyStoryTurn ? { agyStoryTurn } : {}),
    ...(stepToolsOverride ? { hostStepTools: stepToolsOverride } : {}),
  }
  delete nextOptions.agyStoryContextTool
  if (effectiveSystem !== '') {
    nextOptions.system = effectiveSystem
  } else {
    delete nextOptions.system
  }
  return attachAntigravityCacheMeta(nextOptions, {
    lineage: agySessionLineage || lineageEntry?.lineageId || 'g0',
    reusedSession: !isFreshConversation,
    rebaseReason,
    turnSeq: lineageEntry?.turnSeq || 1,
    accumulatedTailChars: lineageEntry?.accumulatedTailChars || 0,
    foldedPresetAssistants,
    splitVolatileSystemSections,
    ...tailStats,
  })
}
