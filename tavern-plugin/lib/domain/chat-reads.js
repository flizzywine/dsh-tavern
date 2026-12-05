import { createSessionSliceReader } from './session-view-reader.js'

const partialTrees = new WeakMap()

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function partialTreeFor(fields) {
  if (!Array.isArray(fields)) return null
  const cached = partialTrees.get(fields)
  if (cached) return cached
  const explicit = new Set(fields.map(field => String(field).split('.').filter(Boolean).join('.')))
  const root = {}
  for (const field of fields) {
    const parts = String(field).split('.').filter(Boolean)
    if (parts.length < 2) continue
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      if (explicit.has(parts.slice(0, i + 1).join('.'))) break
      node = node[parts[i]] ??= {}
    }
  }
  partialTrees.set(fields, root)
  return root
}

function mergeWithTree(source, header, partial, isRoot) {
  const merged = { ...source }
  for (const [key, value] of Object.entries(header)) {
    if (isRoot && key === 'messages') continue
    const nested = partial && Object.hasOwn(partial, key) ? partial[key] : null
    merged[key] = nested && isPlainRecord(merged[key]) && isPlainRecord(value)
      ? mergeWithTree(merged[key], value, nested, false)
      : value
  }
  return merged
}

/**
 * Merge a field-projected header back into a fuller snapshot along `fields` boundaries:
 * dotted partial containers (`mvu.enabled`, `timeline.operations`) merge into existing
 * objects so unprojected siblings survive; whole fields and leaves replace wholesale so
 * keys deleted by concurrent writers are never resurrected. Root `messages` is skipped.
 */
export function mergeProjectedHeader(source, header, fields) {
  if (!header || typeof header !== 'object') return source
  return mergeWithTree(source, header, partialTreeFor(fields), true)
}

/**
 * Reading a game's save by what the caller needs. Cost grows with what is read, so a
 * per-turn path picks the narrowest reader; whole-guard reports a whole read there.
 *
 *   header(sessionId, fields)        a few header fields (mode, settings, task state)
 *   recentSummaries(sessionId, n)    identity fields + the latest n floors' summaries
 *                                    (role, turn, greeting, MVU flags), no bodies
 *   latestFloors(sessionId, n)       the complete header + the latest n floors
 *   floors(sessionId, indices, f)    the header (fields f) + the floors at `indices`
 *   whole(sessionId)                 the whole save: rare operations only (edit,
 *                                    rollback, import, card workspace, legacy saves)
 *
 * Each narrow reader falls back to the whole save where storage cannot read floors alone
 * (legacy saves, small by construction) or the header still needs adoption.
 */
export function createChatReads({ links, persistence, whole, allow = (_reason, operation) => operation() }) {
  const chatIdOf = async sessionId => (await links())[String(sessionId ?? '')]
  async function header(sessionId, fields) {
    const requested = Array.isArray(fields) ? fields : []
    const chatId = await chatIdOf(sessionId)
    const chat = chatId && (await persistence.readSlice(chatId, [], [
      'id', 'sessionId', 'mode', 'backgroundConfigVersion', 'conversationFeaturesVersion', ...requested
    ]))?.chat
    if (chat && chat.sessionId === sessionId) {
      if (chat.backgroundConfigVersion === 1 && chat.conversationFeaturesVersion === 1) return chat
      // A caller naming its fields wants header fields only: a legacy save without the
      // configuration markers must not pull the whole history back through the full reader.
      if (requested.length > 0) return chat
    }
    // Alias recovery and configuration adoption still require the original reader.
    return allow('存档配置升级', () => whole(sessionId))
  }
  // `messagesFrom` is the first summary's absolute index. Null where storage cannot read
  // the latest floors alone (callers use the session state then).
  async function recentSummaries(sessionId, count) {
    const chatId = await chatIdOf(sessionId)
    const recent = chatId && await persistence.readRecentSummaries(chatId, count)
    if (!recent) return null
    const head = (await persistence.readSlice(chatId, [], ['id', 'sessionId', 'mode', 'requestMode']))?.chat
    if (!head || head.sessionId !== String(sessionId ?? '')) return null
    return { ...head, messages: recent.messages, messagesFrom: recent.from, messageCount: recent.messageCount }
  }
  async function latestFloors(sessionId, count = 1, { includePosition = false } = {}) {
    const chatId = await chatIdOf(sessionId)
    const head = chatId && await persistence.readSlice(chatId, [], ['id', 'sessionId'])
    if (!head?.chat || head.chat.sessionId !== sessionId || !Number.isSafeInteger(head.messageCount)) return whole(sessionId)
    if (head.messageCount === 0) {
      const fullHead = await persistence.readSlice(chatId, [])
      if (!fullHead?.chat) return whole(sessionId)
      return includePosition ? { ...fullHead.chat, messageCount: 0, messagesFrom: 0 } : fullHead.chat
    }
    const from = Math.max(0, head.messageCount - count)
    const latest = await persistence.readSlice(chatId, Array.from({ length: head.messageCount - from }, (_, index) => from + index))
    if (!latest?.chat) return whole(sessionId)
    // Native slices are dense: their length is the window size, not the story's length.
    return includePosition ? { ...latest.chat, messageCount: latest.messageCount, messagesFrom: from } : latest.chat
  }
  const floors = createSessionSliceReader({ links, readSlice: persistence.readSlice })
  return Object.freeze({ header, recentSummaries, latestFloors, floors, whole })
}
