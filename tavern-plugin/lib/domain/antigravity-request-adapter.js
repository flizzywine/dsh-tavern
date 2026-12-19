import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const ANTIGRAVITY_PROVIDER_ID = 'antigravity'
export const ANTIGRAVITY_ADAPTED_REQUEST = 'antigravity-adapted'
export const ANTIGRAVITY_OVERFLOW_MODES = Object.freeze(['auto', 'chunked', 'archive', 'inline'])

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

function isTavernPluginUserMessage(message) {
  if (!message || message.role !== 'user' || isToolResultMessage(message)) return false
  const source = message.source
  if (!source || typeof source !== 'object') return false
  const kind = str(source.kind)
  const plugin = str(source.plugin)
  return kind === 'plugin:dsh-tavern' || kind.startsWith('plugin:dsh-tavern-') || plugin === 'dsh-tavern'
}

function isVolatileSystemSectionName(name) {
  const s = str(name)
  return VOLATILE_SYSTEM_SECTION_PREFIXES.some(prefix => s === prefix || s.startsWith(prefix + ':') || s.startsWith(prefix + '-'))
}

/**
 * Split one `role: 'system'` message into the part that must stay in `options.system`
 * and the per-turn part that belongs in the turn's user message.
 *
 * The host joins several labelled sections into one system message, so a message can mix
 * a static card persona with volatile worldbook / MVU sections. Splitting per section text
 * keeps the static prefix byte-identical across turns (provider prefix cache) while the
 * volatile tail still reaches the model. Name-only section metadata falls back to the whole
 * message, matching the previous all-or-nothing rule.
 */
function splitSystemMessageText(message) {
  const text = extractText(message).trim()
  const sections = message?.source?.sections
  if (!Array.isArray(sections) || sections.length === 0) return { staticText: text, volatileTexts: [] }
  const named = sections.filter(section => section && typeof section === 'object')
  if (named.length === 0) return { staticText: text, volatileTexts: [] }
  const volatileSections = named.filter(section => isVolatileSystemSectionName(section.name))
  if (volatileSections.length === 0) return { staticText: text, volatileTexts: [] }
  if (volatileSections.length === named.length) {
    return { staticText: '', volatileTexts: text === '' ? [] : [text] }
  }
  const sectionTexts = named.map(section => (typeof section.text === 'string' ? section.text.trim() : ''))
  if (sectionTexts.some(sectionText => sectionText === '')) return { staticText: text, volatileTexts: [] }
  let remainder = text
  const volatileTexts = []
  for (let index = 0; index < named.length; index += 1) {
    if (!isVolatileSystemSectionName(named[index].name)) continue
    volatileTexts.push(sectionTexts[index])
    remainder = remainder.replace(sectionTexts[index], '')
  }
  return { staticText: remainder.trim(), volatileTexts }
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
// `ctx.root` read, optional chaining included; the root now sits behind a symbol.
// Try each place the registry has lived and treat a refused read as absent.
function cordisRegistry(ctx) {
  if (!ctx) return null
  const reads = [() => ctx[Symbol.for('cordis.root')]?.registry, () => ctx.root?.registry, () => ctx.registry]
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
    const lastSystemHash = typeof entry.lastSystemHash === 'string' ? entry.lastSystemHash : undefined
    const lineageId = typeof entry.lineageId === 'string' && entry.lineageId !== '' ? entry.lineageId : undefined
    sessions.set(key, { gen, historyHashes, lastSystemHash, lineageId, explicitLineage: entry.explicitLineage === true })
  }
  return { sessions, seq }
}

function serializeLineageMap(state) {
  const out = {}
  for (const [key, entry] of state.sessions.entries()) {
    out[key] = {
      gen: entry.gen,
      historyHashes: entry.historyHashes,
      ...(entry.lastSystemHash ? { lastSystemHash: entry.lastSystemHash } : {}),
      ...(entry.lineageId ? { lineageId: entry.lineageId } : {}),
      ...(entry.explicitLineage ? { explicitLineage: true } : {}),
    }
  }
  return { version: 2, updatedAt: Date.now(), seq: state.seq, sessions: out }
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
  } = {},
) {
  if (!options || typeof options !== 'object' || options.provider !== ANTIGRAVITY_PROVIDER_ID) {
    return options
  }

  const resolvedHome = resolveDshHome(dshHome || state?.dshHome)
  const rawSessionId = str(options.sessionId)
  const purpose = options.purpose

  // 1) Collect role:'system' messages, separating static persona/rules from volatile sections.
  const sourceMessages = Array.isArray(options.messages) ? options.messages : []
  const staticSystemParts = []
  const volatileDynamicTexts = []
  const nonSystem = []
  for (const message of sourceMessages) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'system') {
      if (message.source?.reset === true) staticSystemParts.length = 0
      const split = splitSystemMessageText(message)
      if (split.staticText !== '') staticSystemParts.push(split.staticText)
      for (const text of split.volatileTexts) volatileDynamicTexts.push(text)
      continue
    }
    if (isEmptyTombstone(message)) continue
    nonSystem.push(message)
  }

  const rawSystem = str(options.system).trim()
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
    for (let i = 0; i < volatileDynamicTexts.length; i += 1) {
      volatileDynamicTexts[i] = relaxNoToolsPromptForArchive(volatileDynamicTexts[i])
    }
  }

  // 2) Merge consecutive user messages whenever a dsh-tavern dynamic block is part of the run,
  //    and normalize standalone dsh-tavern user blocks to source:{kind:'user'}.
  //    Detect explicit regeneration markers before `mergeUserMessages` normalizes `source`.
  let lastRawAssistantIdx = -1
  for (let i = nonSystem.length - 1; i >= 0; i -= 1) {
    if (nonSystem[i]?.role === 'assistant') {
      lastRawAssistantIdx = i
      break
    }
  }
  const hasExplicitRegenMarker = nonSystem.slice(lastRawAssistantIdx + 1).some(isExplicitRegenUserMessage)
  let normalizedMessages = []
  let idx = 0
  while (idx < nonSystem.length) {
    const current = nonSystem[idx]
    if (current.role !== 'user' || isToolResultMessage(current)) {
      normalizedMessages.push(current)
      idx += 1
      continue
    }
    let end = idx + 1
    let hasTavernBlock = isTavernPluginUserMessage(current)
    while (end < nonSystem.length && nonSystem[end].role === 'user' && !isToolResultMessage(nonSystem[end])) {
      if (isTavernPluginUserMessage(nonSystem[end])) hasTavernBlock = true
      end += 1
    }
    if (hasTavernBlock) {
      normalizedMessages.push(mergeUserMessages(nonSystem.slice(idx, end)))
    } else {
      for (let j = idx; j < end; j += 1) normalizedMessages.push(nonSystem[j])
    }
    idx = end
  }

  // 3) Handle trailing assistant message (continue / prefill) before volatile merge & lineage.
  const isContinuation = purpose === undefined
    && normalizedMessages.length > 0
    && normalizedMessages[normalizedMessages.length - 1]?.role === 'assistant'
    && !hasToolCallBlocks(normalizedMessages[normalizedMessages.length - 1])
  if (isContinuation) {
    normalizedMessages = appendContinuationUserMessage(normalizedMessages)
    normalizedMessages = prependDynamicTextsToTrailingUser(normalizedMessages, volatileDynamicTexts)
  } else if (volatileDynamicTexts.length > 0) {
    normalizedMessages = appendDynamicTextsToTrailingUser(normalizedMessages, volatileDynamicTexts)
  }

  // 4) Persistent lineage tracking for main foreground chat sessions (purpose === undefined).
  let lineageEntry = null
  let agySessionLineage
  let lastAssistantIdx = -1
  let isToolLoopStep = false
  let isFreshConversation = true
  let historyHashCount = 0
  if (purpose === undefined && rawSessionId !== '' && state && state.sessions instanceof Map) {
    for (let i = normalizedMessages.length - 1; i >= 0; i -= 1) {
      if (normalizedMessages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    isToolLoopStep = lastAssistantIdx >= 0
      && normalizedMessages.slice(lastAssistantIdx + 1).some(isToolResultMessage)
    const existing = state.sessions.get(rawSessionId)
    if (isToolLoopStep && existing) {
      lineageEntry = existing
      isFreshConversation = false
      historyHashCount = existing.historyHashes.length
      rememberSession(state, rawSessionId, existing)
    } else {
      const historyHashes = []
      for (let i = 0; i <= lastAssistantIdx; i += 1) {
        historyHashes.push(hashMessage(normalizedMessages[i]))
      }
      historyHashCount = historyHashes.length
      const hasPoisonedAssistant = lastAssistantIdx >= 0 && isAgySafetyBannerMessage(normalizedMessages[lastAssistantIdx])
      const forceNewLineage = hasExplicitRegenMarker || hasPoisonedAssistant
      if (!existing) {
        const afterEviction = state.evicted instanceof Set && state.evicted.has(rawSessionId)
        const gen = forceNewLineage ? 1 : 0
        lineageEntry = {
          gen,
          historyHashes,
          lastSystemHash: undefined,
          lineageId: mintLineageId(state, gen),
          explicitLineage: afterEviction || forceNewLineage,
        }
        isFreshConversation = true
      } else if (!forceNewLineage && isMonotonicExtension(existing.historyHashes, historyHashes)) {
        lineageEntry = {
          gen: existing.gen,
          historyHashes,
          lastSystemHash: existing.lastSystemHash,
          lineageId: existing.lineageId || mintLineageId(state, existing.gen),
          explicitLineage: existing.explicitLineage === true,
        }
        isFreshConversation = false
      } else {
        const gen = existing.gen + 1
        lineageEntry = {
          gen,
          historyHashes,
          lastSystemHash: undefined,
          lineageId: mintLineageId(state, gen),
          explicitLineage: true,
        }
        isFreshConversation = true
      }
      rememberSession(state, rawSessionId, lineageEntry)
    }
    if (lineageEntry.lineageId && (lineageEntry.gen > 0 || lineageEntry.explicitLineage)) {
      agySessionLineage = lineageEntry.lineageId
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

  if (!contextToolActive && purpose === undefined && effectiveSystem !== '' && !forwardSystemPrompt) {
    const sysHash = sha256(effectiveSystem)
    if (!lineageEntry || lineageEntry.lastSystemHash !== sysHash) {
      finalMessages = prependSystemToTrailingUser(normalizedMessages, effectiveSystem)
      if (lineageEntry) {
        lineageEntry.lastSystemHash = sysHash
        persistLineageState(state)
      }
    }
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
    ...(stepToolsOverride ? { hostStepTools: stepToolsOverride } : {}),
  }
  delete nextOptions.agyStoryContextTool
  if (effectiveSystem !== '') {
    nextOptions.system = effectiveSystem
  } else {
    delete nextOptions.system
  }
  return nextOptions
}
