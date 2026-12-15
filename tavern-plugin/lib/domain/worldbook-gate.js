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

export async function projectWorldbookEntriesWithGates({ entries, gates, context, onError } = {}) {
  if (!Array.isArray(entries) || !entries.length || !Array.isArray(gates) || !gates.length) {
    return { entries, changed: false }
  }

  let current = entries
  let anyChanged = false
  const baseChat = safeClone(context?.chat ?? null)
  const baseCard = safeClone(context?.card ?? null)
  const baseStatData = safeClone(context?.statData ?? null)
  const gameId = str(context?.gameId)
  const stage = context?.stage === 'settlement' ? 'settlement' : 'foreground'

  for (const gate of gates) {
    const fn = typeof gate === 'function' ? gate : gate?.fn
    if (typeof fn !== 'function') continue
    let overrides
    try {
      const gateContext = {
        gameId,
        chat: safeClone(baseChat),
        card: safeClone(baseCard),
        stage,
        statData: safeClone(baseStatData),
        entries: current.map(readOnlyEntryCopy)
      }
      overrides = await fn(gateContext)
    } catch (error) {
      onError?.(gate, error, gameId)
      continue
    }
    if (!isPlainObject(overrides)) continue
    const applied = applyWorldbookGateOverrides(current, overrides)
    if (applied.changed) {
      current = applied.entries
      anyChanged = true
    }
  }

  return anyChanged ? { entries: current, changed: true } : { entries, changed: false }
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
  const hasForeground = entries.some(entry => entry && typeof entry === 'object' && !isMvuUpdateEntry(entry) && !isMvuCodeEntry(entry))
  const hasSettlement = entries.some(entry => entry && typeof entry === 'object' && isMvuUpdateEntry(entry))

  const foregroundResult = hasForeground
    ? await projectWorldbookEntriesWithGates({
        entries,
        gates,
        context: { ...context, stage: 'foreground' },
        onError
      })
    : { entries, changed: false }

  const settlementResult = hasSettlement
    ? await projectWorldbookEntriesWithGates({
        entries,
        gates,
        context: { ...context, stage: 'settlement' },
        onError
      })
    : { entries, changed: false }

  if (!foregroundResult.changed && !settlementResult.changed) {
    return { entries, changed: false }
  }

  let changed = false
  const annotated = entries.map((entry, index) => {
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
