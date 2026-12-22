import { isScopedMessages } from './scoped-messages.js'
import { isMvuCodeEntry, isMvuUpdateEntry } from './worldbook-mvu-entry.js'

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function safeClone(value) {
  if (value === undefined || value === null) return value
  try {
    return structuredClone(value)
  } catch {
    try {
      return JSON.parse(JSON.stringify(value))
    } catch {
      return null
    }
  }
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function entryCandidateKeys(entry) {
  const keys = []
  const push = value => {
    if (value === undefined || value === null) return
    const text = String(value)
    if (text && !keys.includes(text)) keys.push(text)
    const trimmed = text.trim()
    if (trimmed && trimmed !== text && !keys.includes(trimmed)) keys.push(trimmed)
  }
  push(entry?.uid)
  if (entry?.sourceUid !== undefined && entry?.sourceUid !== null) {
    push(entry.sourceUid)
    const rawSourceUid = String(entry.sourceUid)
    if (rawSourceUid.startsWith('card-mvu:')) push(rawSourceUid.slice('card-mvu:'.length))
  }
  push(entry?.rawEntry?.uid)
  push(entry?.rawEntry?.id)
  push(entry?.ref)
  push(entry?.comment)
  push(entry?.title)
  push(entry?.name)
  return keys
}

export function matchWorldbookGateOverride(entry, overrides) {
  if (!entry || !isPlainObject(overrides)) return undefined
  for (const key of entryCandidateKeys(entry)) {
    if (hasOwn(overrides, key)) return overrides[key]
  }
  return undefined
}

export function applyWorldbookGateOverrides(entries, overrides) {
  if (!Array.isArray(entries) || !entries.length || !isPlainObject(overrides)) {
    return { entries, changed: false }
  }
  if (!Object.keys(overrides).length) return { entries, changed: false }

  let changed = false
  const nextEntries = entries.map(entry => {
    if (!entry || typeof entry !== 'object') return entry
    // [mvu_code] entries are strictly 0-Token blocked in both foreground and settlement;
    // gates are never permitted to override or force-enable them.
    if (isMvuCodeEntry(entry)) return entry

    const override = matchWorldbookGateOverride(entry, overrides)
    if (override === undefined || override === null) return entry

    let patch = null
    if (typeof override === 'boolean') {
      patch = { enabled: override }
    } else if (isPlainObject(override)) {
      patch = {}
      if (typeof override.enabled === 'boolean') patch.enabled = override.enabled
      if (typeof override.content === 'string') patch.content = override.content
      if (typeof override.constant === 'boolean') patch.constant = override.constant
      if (Array.isArray(override.primaryKeys)) patch.primaryKeys = override.primaryKeys.map(str)
      if (!Object.keys(patch).length) return entry
    } else {
      return entry
    }

    changed = true
    const cloned = { ...entry, gateControlled: true }
    if (hasOwn(patch, 'enabled')) cloned.enabled = patch.enabled
    if (hasOwn(patch, 'content')) cloned.content = patch.content
    if (hasOwn(patch, 'constant')) cloned.constant = patch.constant
    if (hasOwn(patch, 'primaryKeys')) cloned.primaryKeys = [...patch.primaryKeys]
    return cloned
  })

  return changed ? { entries: nextEntries, changed: true } : { entries, changed: false }
}

function readOnlyEntryCopy(entry) {
  if (!entry || typeof entry !== 'object') return entry
  const { rawEntry: _raw, ...rest } = entry
  const copy = safeClone(rest)
  if (copy && typeof copy === 'object' && copy.uid === undefined && copy.sourceUid !== undefined) {
    copy.uid = copy.sourceUid
  }
  return copy
}

const managed = raw => raw?.extensions != null && Object.hasOwn(raw.extensions, 'dsh_read_gate')
export const isReadGated = entry => managed(entry?.rawEntry)

// Card and opening snapshots can duplicate an entry outside the projected list.
export function withoutReadGatedBook(document) {
  if (!document) return document
  if (document.data?.character_book) document = { ...document, data: withoutReadGatedBook(document.data) }
  if (document.character_book) document = { ...document, character_book: withoutReadGatedBook(document.character_book) }
  const entries = document.entries
  if (!entries || !Object.values(entries).some(managed)) return document
  return { ...document, entries: Array.isArray(entries) ? entries.filter(entry => !managed(entry))
    : Object.fromEntries(Object.entries(entries).filter(([, entry]) => !managed(entry))) }
}

function gateChat(chat) {
  const copy = safeClone(chat ?? null)
  if (copy?.cardDefinitionSnapshot) copy.cardDefinitionSnapshot = withoutReadGatedBook(copy.cardDefinitionSnapshot)
  const snapshot = copy?.openingWorldbookSnapshot
  if (snapshot?.document) snapshot.document = withoutReadGatedBook(snapshot.document)
  return copy
}

// Read backward so a pair split across pages needs only one pending request id.
const actionFields = ['role', 'playerActionId', 'playerAction.owner', 'playerAction.requestId',
  'playerAction.name', 'playerAction.data', 'mvu.pending', 'mvu.receipt.status', 'incomplete', 'regenerationDiscarded']

async function committedActions(chat, owners, readWindow) {
  const messages = chat?.messages
  if (!Array.isArray(messages)) return null
  const actions = new Map([...owners].map(owner => [owner, []]))
  const seen = new Map()
  let before = messages.length, expected, stamp
  while (before > 0) {
    let rows
    if (isScopedMessages(messages)) {
      const revision = chat._storageRevision
      if (!readWindow || !Number.isSafeInteger(revision)) return null
      const page = await readWindow(chat.id, { revision, stamp, before, limit: 500,
        fields: ['sessionId', 'timeline.branchId'], messageFields: actionFields })
      if (!page || page.revision !== revision || (stamp !== undefined && page.stamp !== stamp) ||
        page.chat.sessionId !== chat.sessionId || page.chat.timeline?.branchId !== chat.timeline?.branchId ||
        page.messageCount !== messages.length || page.to !== before - 1 || page.from >= before ||
        page.chat.messages.length !== before - page.from) return null
      stamp = page.stamp
      rows = page.chat.messages
      before = page.from
    } else {
      rows = messages
      before = 0
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]
      if (!row || row.stub) return null
      if (expected) {
        if (row.role !== 'user' || row.playerActionId !== expected.requestId || row.regenerationDiscarded) {
          actions.set(expected.owner, null)
        }
        expected = undefined
        if (row.role === 'user') continue
      }
      // A detached user marker has no owner; unlike a mismatched pair it cannot be attributed.
      if (row.playerActionId !== undefined) return null
      const action = row.playerAction
      if (!action) continue
      const { owner, requestId, name, data } = action
      if (typeof owner !== 'string' || !owner) return null
      expected = { owner, requestId }
      if (seen.has(requestId)) {
        actions.set(seen.get(requestId), null)
        actions.set(owner, null)
      }
      seen.set(requestId, owner)
      const chain = actions.get(owner)
      if (!chain) continue
      if (row.role !== 'assistant' || typeof requestId !== 'string' || !requestId ||
        row.incomplete || row.regenerationDiscarded || row.mvu?.pending !== false ||
        !['updated', 'unchanged'].includes(row.mvu?.receipt?.status) || typeof name !== 'string' || !name || data === undefined) {
        actions.set(owner, null)
      } else chain.push({ name, requestId, data })
    }
  }
  if (expected) actions.set(expected.owner, null)
  for (const chain of actions.values()) chain?.reverse()
  return actions
}

export async function projectWorldbookEntriesWithGates({ entries, gates, context, onError, lookup = false, readWindow } = {}) {
  if (!Array.isArray(entries) || !entries.length) return { entries, changed: false }
  const protectedEntries = entries.filter(isReadGated)
  let current = protectedEntries.length ? entries.filter(entry => !isReadGated(entry)) : entries
  if (!gates?.length) return { entries: current, changed: current !== entries }
  // A read policy uses a bounded header and its own evidence, not historical chat bodies.
  const { id, sessionId, cardPath, cardName, mode } = context?.chat ?? {}
  const header = { id, sessionId, cardPath, cardName, mode }
  let baseChat
  const baseCard = withoutReadGatedBook(safeClone(context?.card ?? null))
  const baseStatData = safeClone(context?.statData ?? null)
  const gameId = str(context?.gameId)
  const stage = context?.stage === 'settlement' ? 'settlement' : 'foreground'
  const allowed = new Map()
  // Share only within one projection. Every delivery check must read the current snapshot again.
  const owners = new Set(protectedEntries.map(entry => entry.rawEntry.extensions.dsh_read_gate))
  let evidence
  for (const gate of gates) {
    const fn = typeof gate === 'function' ? gate : gate?.fn
    if (typeof fn !== 'function') continue
    const responsible = gate.owner && owners.has(gate.owner)
    const owned = lookup && gameId && responsible ? protectedEntries.filter(entry =>
      entry.rawEntry.extensions.dsh_read_gate === gate.owner && entry.enabled !== false && !isMvuCodeEntry(entry) && !isMvuUpdateEntry(entry)) : []
    try {
      if (responsible) evidence ??= committedActions(context.chat, owners, readWindow)
      const overrides = await fn({
        ...(responsible ? { chat: { ...header }, committedActions: safeClone((await evidence)?.get(gate.owner) ?? null) }
          : { chat: safeClone(baseChat ??= gateChat(context?.chat)) }),
        gameId, card: safeClone(baseCard), stage, statData: safeClone(baseStatData),
        entries: current.map(readOnlyEntryCopy).concat(owned.map(({ ref, sourceUid, title, comment }) =>
          ({ ref, uid: sourceUid, sourceUid, title, comment, readGated: true })))
      })
      if (!isPlainObject(overrides)) continue
      current = applyWorldbookGateOverrides(current, overrides).entries
      // Only the exact projected ref can grant access, never a title, uid or enabled patch.
      const granted = owned.filter(({ ref }) => hasOwn(overrides, ref) && overrides[ref]?.read === true)
      for (const entry of granted) allowed.set(entry, { ...entry, readGateId: gate.id })
    } catch (error) {
      onError?.(gate, error, gameId)
    }
  }
  return { entries: current, readable: [...allowed.values()], changed: current !== entries }
}

/**
 * Read-only gate evaluation for in-game worldbook inspection.
 * Evaluates ordinary entries under `stage: 'foreground'` and `[mvu_update]`
 * entries under `stage: 'settlement'`, while leaving `[mvu_code]` untouched.
 * Preserves each entry's static fields (including `enabled` and `content`) and
 * only attaches `gateControlled: true` + `gateEffectiveEnabled: boolean` on
 * entries matched by a gate.
 */
export async function annotateWorldbookEntriesWithGates({ entries, gates, context, onError } = {}) {
  if (!Array.isArray(entries) || !entries.length || !Array.isArray(gates) || !gates.length) {
    return { entries, changed: false }
  }
  // Inspector annotations keep their original indices even though play omits managed entries.
  const ordinary = entries.filter(entry => !isReadGated(entry))
  const hasForeground = ordinary.some(entry => entry && typeof entry === 'object' && !isMvuUpdateEntry(entry) && !isMvuCodeEntry(entry))
  const hasSettlement = ordinary.some(entry => entry && typeof entry === 'object' && isMvuUpdateEntry(entry))

  const foregroundResult = hasForeground
    ? await projectWorldbookEntriesWithGates({
        entries: ordinary,
        gates,
        context: { ...context, stage: 'foreground' },
        onError
      })
    : { entries: ordinary, changed: false }

  const settlementResult = hasSettlement
    ? await projectWorldbookEntriesWithGates({
        entries: ordinary,
        gates,
        context: { ...context, stage: 'settlement' },
        onError
      })
    : { entries: ordinary, changed: false }

  if (!foregroundResult.changed && !settlementResult.changed) {
    return { entries, changed: false }
  }

  let changed = false
  let index = -1
  const annotated = entries.map(entry => {
    if (isReadGated(entry)) return entry
    index++
    if (!entry || typeof entry !== 'object' || isMvuCodeEntry(entry)) return entry
    const projected = isMvuUpdateEntry(entry)
      ? settlementResult.entries[index]
      : foregroundResult.entries[index]
    if (!projected || projected.gateControlled !== true) return entry
    changed = true
    return {
      ...entry,
      gateControlled: true,
      gateEffectiveEnabled: projected.enabled !== false
    }
  })

  return changed ? { entries: annotated, changed: true } : { entries, changed: false }
}

export function matchWorldbookEntrySelector(entry, selector) {
  if (!entry || typeof entry !== 'object') return false
  if (typeof selector === 'number' && Number.isFinite(selector)) {
    const needle = String(selector)
    return String(entry.uid ?? '') === needle || String(entry.sourceUid ?? '') === needle
  }
  if (typeof selector === 'string') {
    const raw = selector
    const trimmed = raw.trim()
    if (!trimmed) return false
    const candidates = entryCandidateKeys(entry)
    return candidates.includes(raw) || candidates.includes(trimmed)
  }
  if (isPlainObject(selector)) {
    let matchedAny = false
    if (selector.uid !== undefined && selector.uid !== null) {
      const needle = String(selector.uid)
      if (String(entry.uid ?? '') !== needle && String(entry.sourceUid ?? '') !== needle) return false
      matchedAny = true
    }
    if (selector.sourceUid !== undefined && selector.sourceUid !== null) {
      if (String(entry.sourceUid ?? '') !== String(selector.sourceUid)) return false
      matchedAny = true
    }
    if (selector.ref !== undefined && selector.ref !== null) {
      if (String(entry.ref ?? '') !== String(selector.ref)) return false
      matchedAny = true
    }
    for (const field of ['comment', 'title', 'name']) {
      if (typeof selector[field] === 'string' && selector[field].trim()) {
        const needle = selector[field].trim()
        const entryVal = str(entry[field] ?? (field === 'name' ? entry.comment || entry.title : '')).trim()
        if (entryVal !== needle && str(entry.comment).trim() !== needle && str(entry.title).trim() !== needle) return false
        matchedAny = true
      }
    }
    return matchedAny
  }
  return false
}

const SAFE_PERSISTENT_PATCH_FIELDS = new Set([
  'enabled', 'content', 'comment', 'title', 'constant', 'primaryKeys', 'secondaryKeys',
  'selective', 'order', 'depth', 'probability', 'probabilityEnabled'
])

export function normalizeWorldbookEntryPatch(patch) {
  if (!isPlainObject(patch)) throw new TypeError('patch 必须是对象')
  const normalized = {}
  for (const key of Object.keys(patch)) {
    if (!SAFE_PERSISTENT_PATCH_FIELDS.has(key)) {
      throw new TypeError('不支持修改世界书条目字段：' + key)
    }
    const value = patch[key]
    if (value === undefined) continue
    if (key === 'enabled' || key === 'constant' || key === 'selective' || key === 'probabilityEnabled') {
      if (typeof value !== 'boolean') throw new TypeError(key + ' 必须是布尔值')
      normalized[key] = value
    } else if (key === 'content' || key === 'comment' || key === 'title') {
      if (typeof value !== 'string') throw new TypeError(key + ' 必须是字符串')
      if (key === 'title') {
        if (!hasOwn(patch, 'comment') || patch.comment === undefined) normalized.comment = value
      } else {
        normalized[key] = value
      }
    } else if (key === 'primaryKeys' || key === 'secondaryKeys') {
      if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
        throw new TypeError(key + ' 必须是字符串数组')
      }
      normalized[key] = [...value]
    } else if (key === 'order' || key === 'depth' || key === 'probability') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(key + ' 必须是有限数值')
      }
      normalized[key] = value
    }
  }
  if (!Object.keys(normalized).length) {
    throw new TypeError('patch 至少需要提供一个可修改字段')
  }
  return normalized
}
