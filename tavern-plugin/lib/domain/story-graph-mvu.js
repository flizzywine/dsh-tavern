import { parse as parseYaml } from 'yaml'
import { validateMvuLimits, initialMvuLimitViolations } from './mvu-limits.js'
import { promptSection } from './prompt-section.js'
import { filterDirectoryEntriesForForeground, hasForegroundHiddenRules } from './mvu-foreground-visibility.js'

const INITVAR_TITLE = /^\s*(?:\d+[a-z]?[_\s.-]*)?\[initvar\]/i

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isMvuTuple(value) {
  return Array.isArray(value) && value.length === 2 && typeof value[1] === 'string'
}

function escapePointerSegment(segment) {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1')
}

function worldbookEntryList(document) {
  if (!document || typeof document !== 'object') return []
  const raw = document.entries
  if (Array.isArray(raw)) return raw
  if (isPlainObject(raw)) return Object.values(raw)
  return []
}

function isEntryEnabled(entry) {
  if (!entry || typeof entry !== 'object') return false
  if (entry.disable === true || entry.enabled === false) return false
  return true
}

function stripCodeFence(text) {
  return String(text || '').replace(/^\s*```[^\n]*\n|\n```\s*$/g, '').trim()
}

function deepMergeRawInit(target, source) {
  const out = isPlainObject(target) ? structuredClone(target) : {}
  for (const [key, value] of Object.entries(source || {})) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMergeRawInit(out[key], value)
    } else {
      out[key] = structuredClone(value)
    }
  }
  return out
}

function stripMeta(value) {
  if (Array.isArray(value)) return value.map(stripMeta)
  if (!isPlainObject(value)) return value
  const out = {}
  for (const [key, child] of Object.entries(value)) {
    if (key === '$meta' || key === '$stageReset') continue
    out[key] = stripMeta(child)
  }
  return out
}

function toDisplayValue(value) {
  if (isMvuTuple(value)) return structuredClone(value[0])
  if (Array.isArray(value)) return value.map(toDisplayValue)
  if (!isPlainObject(value)) return structuredClone(value)
  const out = {}
  for (const [key, child] of Object.entries(value)) {
    if (key === '$meta' || key === '$stageReset') continue
    out[key] = toDisplayValue(child)
  }
  return out
}

function inferSchemaNode(value) {
  if (isMvuTuple(value)) return inferSchemaNode(value[0])
  if (value === null) return { type: 'any' }
  if (typeof value === 'string') return { type: 'string' }
  if (typeof value === 'number') return { type: 'number' }
  if (typeof value === 'boolean') return { type: 'boolean' }
  if (Array.isArray(value)) {
    const first = value.length ? inferSchemaNode(value[0]) : { type: 'any' }
    return { type: 'array', elementType: first, extensible: true }
  }
  if (isPlainObject(value)) {
    const properties = {}
    for (const [key, child] of Object.entries(value)) {
      if (key === '$meta' || key === '$stageReset') continue
      properties[key] = inferSchemaNode(child)
    }
    const extensible = value.$meta?.extensible === true
    return { type: 'object', properties, ...(extensible ? { extensible: true } : {}) }
  }
  return { type: 'any' }
}

/**
 * Extract enabled `[initvar]` entries from a traditional worldbook document.
 * Returns `{ raw, clean, limits, errors }`.
 */
export function extractInitVarFromWorldBook(document) {
  const entries = worldbookEntryList(document)
    .filter(entry => isEntryEnabled(entry) && INITVAR_TITLE.test(String(entry.comment || entry.title || entry.name || '')))
    .sort((a, b) => (Number(a.displayIndex ?? a.order ?? 0) - Number(b.displayIndex ?? b.order ?? 0)))

  if (!entries.length) return { hasInitVar: false, raw: {}, clean: {}, limits: [], errors: [] }

  let merged = {}
  const errors = []
  for (const entry of entries) {
    const text = stripCodeFence(entry.content)
    if (!text) continue
    if (text.includes('<%')) {
      errors.push('阶段世界书的 [initvar] 暂不支持动态 EJS 模板（<%），请使用静态 JSON 或 YAML')
      continue
    }
    let parsed
    try { parsed = parseYaml(text, { maxAliasCount: 50 }) }
    catch (err) { errors.push('[initvar] 解析失败：' + String(err?.message || err)); continue }
    if (!isPlainObject(parsed)) { errors.push('[initvar] 根节点必须是 JSON/YAML 对象'); continue }
    merged = deepMergeRawInit(merged, parsed)
  }

  const limitCheck = validateMvuLimits(merged)
  for (const e of limitCheck.errors) errors.push(`$meta.limits(${e.path}): ${e.message}`)
  const limits = limitCheck.normalized || []
  const violations = initialMvuLimitViolations(toDisplayValue(merged), limits)
  for (const v of violations) errors.push(`${v.path}: ${v.message}`)

  return { hasInitVar: Object.keys(merged).length > 0, raw: merged, clean: stripMeta(merged), limits, errors }
}

function collectAddedLeafPaths(value, prefix, out) {
  if (out.length >= 60) return
  if (!isPlainObject(value)) return
  for (const [key, child] of Object.entries(value)) {
    if (key === '$meta' || key === '$stageReset' || key.startsWith('__') || key === 'constructor') continue
    if (out.length >= 60) break
    const pointer = prefix + '/' + escapePointerSegment(key)
    const unwrapped = isMvuTuple(child) ? child[0] : child
    const type = unwrapped === null ? 'null' : Array.isArray(unwrapped) ? 'array' : typeof unwrapped
    out.push({ path: pointer, type })
    if (type === 'object' && unwrapped) collectAddedLeafPaths(unwrapped, pointer, out)
  }
}

/**
 * Non-destructive deep merge of a stage's `[initvar]` into an existing official MVU floor snapshot.
 * - Preserves all existing values unless a subtree explicitly sets `$stageReset: true`.
 * - Extends `schema` and `display_data` for newly added paths without overwriting existing schema nodes.
 */
export function mergePhasedMvuIntoVariables(currentVariables, rawNodeInit) {
  if (!isPlainObject(rawNodeInit) || !Object.keys(rawNodeInit).length) {
    return { variables: currentVariables, addedPaths: [], changed: false }
  }
  const base = isPlainObject(currentVariables) ? structuredClone(currentVariables) : {}
  if (!isPlainObject(base.stat_data)) base.stat_data = {}
  const hasSchema = isPlainObject(base.schema)
  if (!hasSchema) base.schema = { type: 'object', properties: {} }
  else if (!isPlainObject(base.schema.properties)) base.schema = { type: 'object', ...base.schema, properties: isPlainObject(base.schema.properties) ? base.schema.properties : {} }
  const hasDisplay = isPlainObject(base.display_data)
  if (hasDisplay && !isPlainObject(base.display_data)) base.display_data = {}

  const addedPaths = []
  let changed = false

  function mergeNode(targetStat, targetSchemaProps, targetDisplay, incoming, prefix) {
    for (const [key, rawChild] of Object.entries(incoming)) {
      if (key === '$meta' || key === '$stageReset' || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      const pointer = prefix + '/' + escapePointerSegment(key)
      const resetSubtree = isPlainObject(rawChild) && rawChild.$stageReset === true
      const cleanChild = stripMeta(rawChild)

      if (!Object.hasOwn(targetStat, key) || resetSubtree) {
        targetStat[key] = structuredClone(cleanChild)
        if (targetSchemaProps && (!Object.hasOwn(targetSchemaProps, key) || resetSubtree)) {
          targetSchemaProps[key] = inferSchemaNode(rawChild)
        }
        if (targetDisplay) targetDisplay[key] = toDisplayValue(rawChild)
        changed = true
        const unwrapped = isMvuTuple(cleanChild) ? cleanChild[0] : cleanChild
        const type = unwrapped === null ? 'null' : Array.isArray(unwrapped) ? 'array' : typeof unwrapped
        if (addedPaths.length < 60) addedPaths.push({ path: pointer, type })
        if (type === 'object' && unwrapped) collectAddedLeafPaths(unwrapped, pointer, addedPaths)
        continue
      }

      // Key already exists and not $stageReset: recurse only when both sides are plain objects (non-tuple, non-array).
      const existing = targetStat[key]
      if (isPlainObject(existing) && isPlainObject(rawChild)) {
        if (targetSchemaProps) {
          if (!isPlainObject(targetSchemaProps[key])) targetSchemaProps[key] = { type: 'object', properties: {} }
          if (!isPlainObject(targetSchemaProps[key].properties)) targetSchemaProps[key].properties = {}
        }
        const nextDisplay = targetDisplay
          ? (isPlainObject(targetDisplay[key]) ? targetDisplay[key] : (targetDisplay[key] = {}))
          : null
        mergeNode(existing, targetSchemaProps ? targetSchemaProps[key].properties : null, nextDisplay, rawChild, pointer)
      }
      // Otherwise: preserve existing scalar / array / MVU tuple value untouched.
    }
  }

  mergeNode(base.stat_data, base.schema.properties, hasDisplay ? base.display_data : null, rawNodeInit, '')
  return { variables: base, addedPaths, changed }
}

export function formatVariableDirectoryDelta(nodeTitle, addedPaths, foregroundPolicy = null) {
  if (!Array.isArray(addedPaths) || addedPaths.length === 0 || foregroundPolicy?.hideDirectory === true) return ''
  const visible = hasForegroundHiddenRules(foregroundPolicy)
    ? filterDirectoryEntriesForForeground(addedPaths, foregroundPolicy)
    : addedPaths
  if (visible.length === 0) return ''
  const header = `Story stage switched to "${nodeTitle}". Newly unlocked variable paths under stat_data (call tavern_read_variables with list, search, or read for live values):\n`
  return promptSection('variable_directory_delta', header + JSON.stringify(visible))
}

/**
 * Collect effective MVU `$meta.limits` from global worldbooks + initialized stage node worldbooks.
 */
export function collectStoryGraphMvuLimits(graph, readWorldBookDocument, initializedNodeIds = []) {
  if (!graph || typeof readWorldBookDocument !== 'function') return []
  const limits = []
  const seenPath = new Set()
  const addFromDoc = doc => {
    if (!doc) return
    const extracted = extractInitVarFromWorldBook(doc)
    for (const limit of extracted.limits) {
      if (seenPath.has(limit.path)) continue
      seenPath.add(limit.path)
      limits.push(limit)
    }
  }
  for (const rel of graph.globalWorldbooks || []) addFromDoc(readWorldBookDocument(rel))
  const nodeIds = Array.isArray(initializedNodeIds) && initializedNodeIds.length ? initializedNodeIds : [graph.entryNodeId]
  for (const nodeId of nodeIds) {
    const node = graph.nodes.find(n => n.id === nodeId)
    if (node?.worldbook) addFromDoc(readWorldBookDocument(node.worldbook))
  }
  return limits
}
