import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const ANTIGRAVITY_PROVIDER_ID = 'antigravity'
export const ANTIGRAVITY_ADAPTED_REQUEST = 'antigravity-adapted'

export const ANTIGRAVITY_STORY_TOOL_GUARDS = Object.freeze([
  'isolated-workspace',
  'soft-sandbox',
  'deny-settings',
])
export const DEFAULT_ANTIGRAVITY_STORY_TOOL_GUARD = 'isolated-workspace'

export const STORY_DENY_ALL_TOOLS_SETTINGS = Object.freeze({
  permissions: Object.freeze({
    allow: Object.freeze([]),
    deny: Object.freeze([
      'run_command(*)',
      'send_command_input(*)',
      'read_file(*)',
      'view_file(*)',
      'view_file_outline(*)',
      'view_code_item(*)',
      'write_file(*)',
      'write_to_file(*)',
      'edit_file(*)',
      'replace_file_content(*)',
      'multi_replace_file_content(*)',
      'sed_file(*)',
      'list_dir(*)',
      'grep_search(*)',
      'find_by_name(*)',
      'notebook_edit(*)',
      'notebook_execution(*)',
      'delete_knowledge(*)',
      'generate_image(*)',
      'invoke_subagent(*)',
      'define_subagent(*)',
      'manage_subagents(*)',
      'send_message(*)',
      'run_workflow(*)',
      'schedule(*)',
      'swarm(*)',
      'search_web(*)',
      'read_url_content(*)',
      'list_resources(*)',
      'read_resource(*)',
    ]),
  }),
})

export const STORY_SOFT_TOOL_CONSTRAINT =
  '【纯故事模式约束】本回合未开放任何本地文件、终端、搜索、生图或子代理工具；严禁调用 read_file、write_file、edit_file、run_command、list_dir、grep_search、search_web、generate_image、invoke_subagent 等内置工具，请直接输出故事正文回复。'

const MAX_TRACKED_SESSIONS = 256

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

const VOLATILE_SYSTEM_SECTION_PREFIXES = [
  'tavern:runtime-preset-middle',
  'tavern:runtime-preset-back',
  'tavern:worldbook',
  'tavern:foreground',
  'tavern:macro',
]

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

export function normalizeAntigravityStoryToolGuard(value) {
  return ANTIGRAVITY_STORY_TOOL_GUARDS.includes(value) ? value : DEFAULT_ANTIGRAVITY_STORY_TOOL_GUARD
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

export function ensureIsolatedStoryWorkspace(dir) {
  if (typeof dir !== 'string' || dir.trim() === '') return ''
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // Best-effort creation; callers handle missing dir gracefully.
  }
  return dir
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

function isVolatileSystemMessage(message) {
  const sections = message?.source?.sections
  if (!Array.isArray(sections) || sections.length === 0) return false
  return sections.every(section => section && isVolatileSystemSectionName(section.name))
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

function readCordisPatchEntries(dshHome) {
  const candidates = [
    join(dshHome, 'profiles', 'tavern', 'node_modules', 'dsh-agy-link', 'cordis.patch.yml'),
    join(dshHome, 'profiles', 'desktop', 'node_modules', 'dsh-agy-link', 'cordis.patch.yml'),
  ]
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
      return out
    } catch {
      // Ignore unreadable candidates.
    }
  }
  return { _found: false }
}

function readCordisRuntimeConfig(ctx) {
  const registry = ctx?.root?.registry || ctx?.registry
  if (!registry || typeof registry.values !== 'function') return null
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
  const overrides = readJson(join(resolvedHome, 'agy-link', 'runtime-overrides.json'))
  const runtime = readCordisRuntimeConfig(ctx)
  const patch = readCordisPatchEntries(resolvedHome)
  return resolveAgyConfigKey('forwardSystemPrompt', false, {
    overrides,
    runtime,
    patch,
    parser: parseBoolSetting,
  })
}

export function inspectAntigravityConfig({
  ctx,
  dshHome,
  host = 'cli',
  storyToolGuard = DEFAULT_ANTIGRAVITY_STORY_TOOL_GUARD,
  isolatedWorkspaceDir = '',
  disableCompaction = true,
  readJson = readJsonFile,
  env = process.env,
} = {}) {
  const resolvedHome = resolveDshHome(dshHome)
  const overridesPath = join(resolvedHome, 'agy-link', 'runtime-overrides.json')
  const overrides = readJson(overridesPath)
  const runtime = readCordisRuntimeConfig(ctx)
  const patch = readCordisPatchEntries(resolvedHome)
  const installed = Boolean(runtime || patch._found || overrides || existsSync(join(resolvedHome, 'agy-link')))

  const effective = {
    transport: resolveAgyConfigKey('transport', 'acp', {
      overrides, runtime, patch, envValue: env.DSH_AGY_TRANSPORT,
      parser: v => (v === 'cli' || v === 'acp' ? v : undefined),
    }),
    forwardSystemPrompt: resolveAgyConfigKey('forwardSystemPrompt', false, {
      overrides, runtime, patch, parser: parseBoolSetting,
    }),
    mcpBridge: resolveAgyConfigKey('mcpBridge', false, {
      overrides, runtime, patch, envValue: env.DSH_AGY_MCP_BRIDGE, parser: parseBoolSetting,
    }),
    allowAuxiliary: resolveAgyConfigKey('allowAuxiliary', true, {
      overrides, runtime, patch, parser: parseBoolSetting,
    }),
    cloakSystemPrompt: resolveAgyConfigKey('cloakSystemPrompt', true, {
      overrides, runtime, patch, envValue: env.DSH_AGY_CLOAK_SYSTEM_PROMPT, parser: parseBoolSetting,
    }),
    autoCompactOverride: str(resolveAgyConfigKey('autoCompactOverride', '', {
      overrides, runtime, patch, envValue: env.DSH_AGY_AUTO_COMPACT_OVERRIDE,
    })).trim(),
    workspaceRoot: str(resolveAgyConfigKey('workspaceRoot', '', {
      overrides, runtime, patch, envValue: env.DSH_AGY_WORKSPACE_ROOT,
    })).trim(),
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
      message: 'dsh-agy-link 尚未关闭 agy 内部自动压缩（建议设 autoCompactOverride=100%，由酒馆统一管理压缩）',
    })
  }
  if (storyToolGuard === 'isolated-workspace' && isolatedWorkspaceDir && effective.workspaceRoot !== isolatedWorkspaceDir) {
    warnings.push({
      code: 'workspaceRoot',
      message: '隔离空工作目录尚未写入 dsh-agy-link workspaceRoot（可点击一键同步）',
    })
  }

  return {
    installed,
    host,
    storyToolGuard: normalizeAntigravityStoryToolGuard(storyToolGuard),
    disableCompaction: disableCompaction !== false,
    effective,
    warnings,
    needsRecommendedFix: warnings.length > 0,
  }
}

export function syncAntigravityOverrides({
  dshHome,
  storyToolGuard = DEFAULT_ANTIGRAVITY_STORY_TOOL_GUARD,
  isolatedWorkspaceDir = '',
  disableCompaction = true,
  forceRecommended = false,
} = {}) {
  const resolvedHome = resolveDshHome(dshHome)
  const overridesPath = join(resolvedHome, 'agy-link', 'runtime-overrides.json')
  const current = readJsonFile(overridesPath) || {}
  const next = { ...current }
  const mode = normalizeAntigravityStoryToolGuard(storyToolGuard)

  if (isolatedWorkspaceDir) {
    if (mode === 'isolated-workspace') {
      ensureIsolatedStoryWorkspace(isolatedWorkspaceDir)
      const curRoot = str(current.workspaceRoot).trim()
      if (curRoot === '' || curRoot === isolatedWorkspaceDir || forceRecommended) {
        next.workspaceRoot = isolatedWorkspaceDir
      }
    } else if (str(current.workspaceRoot).trim() === isolatedWorkspaceDir) {
      next.workspaceRoot = ''
    }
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

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function pruneStaleAgySessionBindings(dshHome, rawSessionId, activeGen) {
  if (!rawSessionId || activeGen <= 0) return 0
  const sessionsPath = join(resolveDshHome(dshHome), 'agy-link', 'sessions.json')
  const current = readJsonFile(sessionsPath)
  if (!current) return 0
  const genRe = new RegExp(`^${escapeRegExp(rawSessionId)}:agy-g(\\d+)(?::|$)`)
  let removed = 0
  const next = {}
  for (const [key, value] of Object.entries(current)) {
    const m = genRe.exec(key)
    const isOldGen = m !== null && Number(m[1]) < activeGen
    const isBaseBinding = key === rawSessionId || (key.startsWith(`${rawSessionId}:`) && m === null)
    if (isOldGen || isBaseBinding) {
      removed += 1
      continue
    }
    next[key] = value
  }
  if (removed > 0) {
    try {
      writeJsonAtomicSync(sessionsPath, next)
    } catch {
      return 0
    }
  }
  return removed
}

function hydrateLineageMap(lineageFile) {
  const sessions = new Map()
  if (!lineageFile) return sessions
  const saved = readJsonFile(lineageFile)
  const records = saved && saved.sessions && typeof saved.sessions === 'object' ? saved.sessions : null
  if (!records) return sessions
  for (const [key, entry] of Object.entries(records)) {
    if (!entry || typeof entry !== 'object') continue
    const gen = Number.isInteger(entry.gen) && entry.gen >= 0 ? entry.gen : 0
    const historyHashes = Array.isArray(entry.historyHashes)
      ? entry.historyHashes.filter(h => typeof h === 'string')
      : []
    const lastSystemHash = typeof entry.lastSystemHash === 'string' ? entry.lastSystemHash : undefined
    sessions.set(key, { gen, historyHashes, lastSystemHash })
  }
  return sessions
}

function serializeLineageMap(sessions) {
  const out = {}
  for (const [key, entry] of sessions.entries()) {
    out[key] = {
      gen: entry.gen,
      historyHashes: entry.historyHashes,
      ...(entry.lastSystemHash ? { lastSystemHash: entry.lastSystemHash } : {}),
    }
  }
  return { version: 1, updatedAt: Date.now(), sessions: out }
}

export function createAntigravityAdapterState({
  isForwardSystemPromptEnabled,
  lineageFile = '',
  dshHome = '',
} = {}) {
  const sessions = hydrateLineageMap(lineageFile)
  return {
    sessions,
    lineageFile: str(lineageFile),
    dshHome: str(dshHome),
    isForwardSystemPromptEnabled: typeof isForwardSystemPromptEnabled === 'function'
      ? isForwardSystemPromptEnabled
      : null,
  }
}

function persistLineageState(state) {
  if (!state?.lineageFile) return
  try {
    writeJsonAtomicSync(state.lineageFile, serializeLineageMap(state.sessions))
  } catch {
    // Persistence is best-effort; never interrupt a live model request.
  }
}

function rememberSession(state, key, entry) {
  const sessions = state.sessions
  if (sessions.has(key)) sessions.delete(key)
  sessions.set(key, entry)
  while (sessions.size > MAX_TRACKED_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    sessions.delete(oldest)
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
        text: `[续写请求]${snippet} 请直接紧接上一条助手回复的末尾继续写作，不要重复已有文本，也不要重新回答之前的用户输入。`,
      }],
      source: { kind: 'user' },
    },
  ]
}

/**
 * Adapt a DSHT model request for the `antigravity` (`dsh-agy-link`) provider:
 * 1. Rewrite DSHT / game compaction (`purpose: 'compaction'`) to custom auxiliary
 *    `purpose: 'tavern-compaction'` so dsh-agy-link skips its English coding summarizer
 *    and preserves DSHT's Chinese compaction contract and reasoning effort.
 * 2. Separate static vs volatile `role: 'system'` sections: keep static persona/rules in
 *    `options.system` (preventing per-turn macro churn from re-injecting System instructions),
 *    and move volatile per-turn sections into the turn's merged user message.
 * 3. Drop empty tombstones and fold trailing `plugin:dsh-tavern` dynamic context blocks into a
 *    single `source: { kind: 'user' }` turn message so dsh-agy-link never strips them as synthetic
 *    noise and `lastMessageCount` stays monotonic.
 * 4. Apply pure-story tool guard (`isolated-workspace` / `soft-sandbox` / `deny-settings`) when
 *    no host tools are declared (`tools: []` or omitted).
 * 5. Append a continuation cue when the prompt ends with an assistant message (continue/prefill)
 *    so dsh-agy-link never falls back to repeating the previous user input.
 * 6. Persist per-session committed history hashes (`0..lastAssistantIdx`) so normal turns and
 *    tool loops reuse the same `sessionId` (preserving implicit prompt caching), while edits,
 *    deletions, opening switches, regenerations, rollbacks, and compactions bump `<id>:agy-g<N>`
 *    and prune older stale keys from `sessions.json`.
 * 7. Fall back to prepending changed system instructions once per lineage when `dsh-agy-link`
 *    has `forwardSystemPrompt` disabled.
 */
export function projectAntigravityRequest(
  options,
  state = null,
  {
    ctx,
    dshHome,
    isTavernGame = false,
    storyToolGuard = DEFAULT_ANTIGRAVITY_STORY_TOOL_GUARD,
    disableCompaction = true,
    isolatedWorkspaceDir = '',
  } = {},
) {
  if (!options || typeof options !== 'object' || options.provider !== ANTIGRAVITY_PROVIDER_ID) {
    return options
  }

  const resolvedHome = resolveDshHome(dshHome || state?.dshHome)
  const rawSessionId = str(options.sessionId)
  let purpose = options.purpose
  if (
    purpose === 'compaction'
    && (rawSessionId.startsWith('tavern-compaction') || (isTavernGame && disableCompaction !== false))
  ) {
    purpose = 'tavern-compaction'
  }

  // 1) Collect role:'system' messages, separating static persona/rules from volatile sections.
  const sourceMessages = Array.isArray(options.messages) ? options.messages : []
  const staticSystemParts = []
  const volatileDynamicTexts = []
  const nonSystem = []
  for (const message of sourceMessages) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'system') {
      if (message.source?.reset === true) staticSystemParts.length = 0
      const text = extractText(message).trim()
      if (text === '') continue
      if (isVolatileSystemMessage(message)) {
        volatileDynamicTexts.push(text)
      } else {
        staticSystemParts.push(text)
      }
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

  // 2) Pure-story tool guard (only when no tools are exposed to the model).
  const isPureStoryTurn = purpose === undefined
    && (!Array.isArray(options.tools) || options.tools.length === 0)
  const guardMode = normalizeAntigravityStoryToolGuard(storyToolGuard)
  let agySettingsOverride
  let agySandboxOverride
  if (isPureStoryTurn && isTavernGame) {
    if (!effectiveSystem.includes('【纯故事模式约束】')) {
      effectiveSystem = effectiveSystem
        ? `${effectiveSystem}\n\n${STORY_SOFT_TOOL_CONSTRAINT}`
        : STORY_SOFT_TOOL_CONSTRAINT
    }
    if (guardMode === 'deny-settings') {
      agySettingsOverride = STORY_DENY_ALL_TOOLS_SETTINGS
    } else if (guardMode === 'soft-sandbox') {
      agySandboxOverride = true
    } else if (guardMode === 'isolated-workspace' && isolatedWorkspaceDir) {
      ensureIsolatedStoryWorkspace(isolatedWorkspaceDir)
    }
  }

  // 3) Merge consecutive user messages whenever a dsh-tavern dynamic block is part of the run,
  //    and normalize standalone dsh-tavern user blocks to source:{kind:'user'}.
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

  // 4) Handle trailing assistant message (continue / prefill) before volatile merge & lineage.
  if (
    purpose === undefined
    && normalizedMessages.length > 0
    && normalizedMessages[normalizedMessages.length - 1]?.role === 'assistant'
    && !hasToolCallBlocks(normalizedMessages[normalizedMessages.length - 1])
  ) {
    normalizedMessages = appendContinuationUserMessage(normalizedMessages)
  }

  if (volatileDynamicTexts.length > 0) {
    normalizedMessages = appendDynamicTextsToTrailingUser(normalizedMessages, volatileDynamicTexts)
  }

  // 5) Persistent lineage tracking for main foreground chat sessions (purpose === undefined).
  let effectiveSessionId = options.sessionId
  let lineageEntry = null
  if (purpose === undefined && rawSessionId !== '' && state && state.sessions instanceof Map) {
    let lastAssistantIdx = -1
    for (let i = normalizedMessages.length - 1; i >= 0; i -= 1) {
      if (normalizedMessages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    const isToolLoopStep = lastAssistantIdx >= 0
      && normalizedMessages.slice(lastAssistantIdx + 1).some(isToolResultMessage)
    const existing = state.sessions.get(rawSessionId)
    if (isToolLoopStep && existing) {
      lineageEntry = existing
      rememberSession(state, rawSessionId, existing)
    } else {
      const historyHashes = []
      for (let i = 0; i <= lastAssistantIdx; i += 1) {
        historyHashes.push(hashMessage(normalizedMessages[i]))
      }
      if (!existing) {
        lineageEntry = { gen: 0, historyHashes, lastSystemHash: undefined }
      } else if (isMonotonicExtension(existing.historyHashes, historyHashes)) {
        lineageEntry = {
          gen: existing.gen,
          historyHashes,
          lastSystemHash: existing.lastSystemHash,
        }
      } else {
        lineageEntry = {
          gen: existing.gen + 1,
          historyHashes,
          lastSystemHash: undefined,
        }
        pruneStaleAgySessionBindings(resolvedHome, rawSessionId, lineageEntry.gen)
      }
      rememberSession(state, rawSessionId, lineageEntry)
    }
    effectiveSessionId = lineageEntry.gen > 0 ? `${rawSessionId}:agy-g${lineageEntry.gen}` : rawSessionId
  }

  // 6) Fallback system forwarding when dsh-agy-link has forwardSystemPrompt disabled.
  let finalMessages = normalizedMessages
  const forwardSystemPrompt = state?.isForwardSystemPromptEnabled
    ? Boolean(state.isForwardSystemPromptEnabled({ ctx, dshHome: resolvedHome }))
    : detectAgyForwardSystemPrompt({ ctx, dshHome: resolvedHome })

  if (purpose === undefined && effectiveSystem !== '' && !forwardSystemPrompt) {
    const sysHash = sha256(effectiveSystem)
    if (!lineageEntry || lineageEntry.lastSystemHash !== sysHash) {
      finalMessages = prependSystemToTrailingUser(normalizedMessages, effectiveSystem)
      if (lineageEntry) {
        lineageEntry.lastSystemHash = sysHash
        persistLineageState(state)
      }
    }
  }

  const nextOptions = {
    ...options,
    messages: finalMessages,
    ...(purpose !== undefined ? { purpose } : {}),
    ...(effectiveSessionId !== undefined ? { sessionId: effectiveSessionId } : {}),
    ...(agySettingsOverride !== undefined ? { agySettings: agySettingsOverride } : {}),
    ...(agySandboxOverride !== undefined ? { agySandbox: agySandboxOverride } : {}),
  }
  if (effectiveSystem !== '') {
    nextOptions.system = effectiveSystem
  } else {
    delete nextOptions.system
  }
  return nextOptions
}
