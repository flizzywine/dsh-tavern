import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const ANTIGRAVITY_PROVIDER_ID = 'antigravity'
export const ANTIGRAVITY_ADAPTED_REQUEST = 'antigravity-adapted'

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

function readJsonFile(filePath) {
  try {
    if (!existsSync(filePath)) return null
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function readCordisPatchForwardSystemPrompt(dshHome) {
  const candidates = [
    join(dshHome, 'profiles', 'tavern', 'node_modules', 'dsh-agy-link', 'cordis.patch.yml'),
    join(dshHome, 'profiles', 'desktop', 'node_modules', 'dsh-agy-link', 'cordis.patch.yml'),
  ]
  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue
      const text = readFileSync(filePath, 'utf8')
      const match = /^\s*forwardSystemPrompt\s*:\s*(.+?)\s*$/m.exec(text)
      if (match) {
        const parsed = parseBoolSetting(match[1].replace(/^['"]|['"]$/g, ''))
        if (parsed !== undefined) return parsed
      }
    } catch {
      // Ignore unreadable candidates and continue checking.
    }
  }
  return undefined
}

function readCordisRuntimeForwardSystemPrompt(ctx) {
  const registry = ctx?.root?.registry || ctx?.registry
  if (!registry || typeof registry.values !== 'function') return undefined
  try {
    for (const state of registry.values()) {
      const name = str(state?.plugin?.name || state?.id || state?.runtime?.name)
      if (!name.includes('agy-link') && !name.includes('antigravity')) continue
      const val = parseBoolSetting(state?.config?.forwardSystemPrompt)
      if (val !== undefined) return val
    }
  } catch {
    return undefined
  }
  return undefined
}

export function detectAgyForwardSystemPrompt({ ctx, dshHome, readJson = readJsonFile } = {}) {
  const resolvedHome = dshHome || process.env.DSH_HOME || join(homedir(), '.dsh')
  const overrides = readJson(join(resolvedHome, 'agy-link', 'runtime-overrides.json'))
  const fromOverrides = parseBoolSetting(overrides?.forwardSystemPrompt)
  if (fromOverrides !== undefined) return fromOverrides
  const fromRuntime = readCordisRuntimeForwardSystemPrompt(ctx)
  if (fromRuntime !== undefined) return fromRuntime
  const fromPatch = readCordisPatchForwardSystemPrompt(resolvedHome)
  if (fromPatch !== undefined) return fromPatch
  return false
}

export function createAntigravityAdapterState({ isForwardSystemPromptEnabled } = {}) {
  return {
    sessions: new Map(),
    isForwardSystemPromptEnabled: typeof isForwardSystemPromptEnabled === 'function'
      ? isForwardSystemPromptEnabled
      : null,
  }
}

function rememberSession(sessions, key, entry) {
  if (sessions.has(key)) sessions.delete(key)
  sessions.set(key, entry)
  while (sessions.size > MAX_TRACKED_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    sessions.delete(oldest)
  }
}

/**
 * Adapt a DSHT model request for the `antigravity` (`dsh-agy-link`) provider:
 * 1. Rewrite DSHT story compaction (`purpose: 'compaction'` with `tavern-compaction*` sessionId)
 *    to custom auxiliary `purpose: 'tavern-compaction'` so dsh-agy-link preserves DSHT's Chinese
 *    compaction contract and reasoning effort instead of injecting its English coding summarizer.
 * 2. Fold `role: 'system'` messages (including `moveSystem` from runtime presets) + `options.system`
 *    into a single non-empty `options.system` so dsh-agy-link's `rawSystem === undefined` check
 *    never drops system instructions.
 * 3. Drop empty tombstones and fold trailing `plugin:dsh-tavern` dynamic context blocks
 *    (worldbook, writing rules, MVU foreground frame, card system prompt updates, preset back)
 *    into a single `source: { kind: 'user' }` turn message so dsh-agy-link never strips them as
 *    synthetic noise and `lastMessageCount` stays monotonic.
 * 4. Track per-session committed history hashes (`0..lastAssistantIdx`): normal append-only turns
 *    and in-turn tool loops keep the same `sessionId` (preserving implicit prompt caching), while
 *    edits, floor deletions, opening switches, regenerations, rollbacks, and compactions bump
 *    the lineage suffix (`<sessionId>:agy-g<N>`) so dsh-agy-link cleanly rebuilds from authoritative
 *    DSHT history instead of diverging inside a stale conversation.
 * 5. When `dsh-agy-link`'s `forwardSystemPrompt` is disabled (default on desktop/CLI), fall back
 *    to prepending changed system instructions into the user turn once per lineage/change.
 */
export function projectAntigravityRequest(options, state = null, { ctx, dshHome } = {}) {
  if (!options || typeof options !== 'object' || options.provider !== ANTIGRAVITY_PROVIDER_ID) {
    return options
  }

  const rawSessionId = str(options.sessionId)
  let purpose = options.purpose
  if (purpose === 'compaction' && rawSessionId.startsWith('tavern-compaction')) {
    purpose = 'tavern-compaction'
  }

  // 1) Collect role:'system' messages and fold with options.system.
  const sourceMessages = Array.isArray(options.messages) ? options.messages : []
  const systemParts = []
  const nonSystem = []
  for (const message of sourceMessages) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'system') {
      if (message.source?.reset === true) systemParts.length = 0
      const text = extractText(message).trim()
      if (text !== '') systemParts.push(text)
      continue
    }
    if (isEmptyTombstone(message)) continue
    nonSystem.push(message)
  }

  const rawSystem = str(options.system).trim()
  const foldedMessageSystem = systemParts.join('\n\n')
  let effectiveSystem = ''
  if (rawSystem !== '' && foldedMessageSystem !== '') {
    effectiveSystem = rawSystem === foldedMessageSystem
      ? rawSystem
      : `${foldedMessageSystem}\n\n${rawSystem}`
  } else {
    effectiveSystem = foldedMessageSystem || rawSystem
  }

  // 2) Merge consecutive user messages whenever a dsh-tavern dynamic block is part of the run,
  //    and normalize standalone dsh-tavern user blocks to source:{kind:'user'}.
  const normalizedMessages = []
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

  // 3) Lineage tracking for main foreground chat sessions (purpose === undefined).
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
      rememberSession(state.sessions, rawSessionId, existing)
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
      }
      rememberSession(state.sessions, rawSessionId, lineageEntry)
    }
    effectiveSessionId = lineageEntry.gen > 0 ? `${rawSessionId}:agy-g${lineageEntry.gen}` : rawSessionId
  }

  // 4) Fallback system forwarding when dsh-agy-link has forwardSystemPrompt disabled.
  let finalMessages = normalizedMessages
  const forwardSystemPrompt = state?.isForwardSystemPromptEnabled
    ? Boolean(state.isForwardSystemPromptEnabled({ ctx, dshHome }))
    : detectAgyForwardSystemPrompt({ ctx, dshHome })

  if (purpose === undefined && effectiveSystem !== '' && !forwardSystemPrompt) {
    const sysHash = sha256(effectiveSystem)
    if (!lineageEntry || lineageEntry.lastSystemHash !== sysHash) {
      finalMessages = prependSystemToTrailingUser(normalizedMessages, effectiveSystem)
      if (lineageEntry) lineageEntry.lastSystemHash = sysHash
    }
  }

  const nextOptions = {
    ...options,
    messages: finalMessages,
    ...(purpose !== undefined ? { purpose } : {}),
    ...(effectiveSessionId !== undefined ? { sessionId: effectiveSessionId } : {}),
  }
  if (effectiveSystem !== '') {
    nextOptions.system = effectiveSystem
  } else {
    delete nextOptions.system
  }
  return nextOptions
}
