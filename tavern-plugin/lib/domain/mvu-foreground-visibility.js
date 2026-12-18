// Unified foreground MVU visibility policy.
// Merges plugin controller `foregroundHidden` / `foregroundVisible` /
// `hideCodeUpdatesFromForeground` / `hideAllUpdatesFromForeground` /
// `hideDirectoryFromForeground`,
// card `extensions.dsh_tavern.mvuVisibility` ("unlisted" / "hidden"), and
// code-only / derived variable classification for foreground LLM filtering.
// Pure domain module: never mutates authoritative stat_data, receipts, or status bars.

import {
  classificationPointerSegments,
  formatClassificationPointer,
  isCodeOwnedPath,
  normalizeMvuClassification,
  normalizeMvuClassificationPointer,
  segmentsMatch
} from './mvu-classification.js'
import { extractDerivedForegroundVisible, mergeDerivedAutoClassification } from './mvu-derived-graph.js'
import { matchMvuVisibilityRule, normalizeMvuVisibility } from './mvu-visibility.js'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isPublicKey(key) {
  return !key.startsWith('$') && !key.startsWith('__') && key !== 'constructor' && key !== 'prototype'
}


function validatePointerPatternList(input, prefix, fieldLabel) {
  const errors = []
  if (input === undefined || input === null) return { errors, normalized: null }
  if (!Array.isArray(input)) {
    errors.push({ path: prefix, message: fieldLabel + ' 必须是 JSON Pointer 字符串数组' })
    return { errors, normalized: null }
  }
  const seen = new Set()
  const out = []
  input.forEach((raw, idx) => {
    const itemPath = prefix + '/' + idx
    if (typeof raw !== 'string' || !raw.trim()) {
      errors.push({ path: itemPath, message: fieldLabel + ' 路径必须是非空字符串' })
      return
    }
    const canonical = normalizeMvuClassificationPointer(raw)
    if (!canonical || canonical === '/') {
      errors.push({ path: itemPath, message: fieldLabel + ' 路径不能为空或根路径：' + raw })
      return
    }
    const segs = classificationPointerSegments(canonical)
    if (segs.some(seg => seg === '$meta')) {
      errors.push({ path: itemPath, message: fieldLabel + ' 路径不能包含 $meta：' + raw })
      return
    }
    if (!seen.has(canonical)) {
      seen.add(canonical)
      out.push(canonical)
    }
  })
  return { errors, normalized: out }
}

/** Validate `foregroundHidden` path list (JSON Pointers relative to stat_data, optional * / ** wildcards). */
export function validateForegroundHidden(input, prefix = 'foregroundHidden') {
  return validatePointerPatternList(input, prefix, 'foregroundHidden')
}

export function normalizeForegroundHidden(input) {
  const checked = validateForegroundHidden(input)
  return checked.normalized && checked.normalized.length ? checked.normalized : null
}

/** Validate `foregroundVisible` whitelist (JSON Pointers relative to stat_data, optional * / ** wildcards). */
export function validateForegroundVisible(input, prefix = 'foregroundVisible') {
  return validatePointerPatternList(input, prefix, 'foregroundVisible')
}

export function normalizeForegroundVisible(input) {
  const checked = validateForegroundVisible(input)
  return checked.normalized && checked.normalized.length ? checked.normalized : null
}

function extractUnlistedVisibility(mvuVisibility) {
  const normalized = normalizeMvuVisibility(mvuVisibility)
  if (!normalized) return null
  const out = {}
  for (const [pattern, rule] of Object.entries(normalized)) {
    if (rule && (rule.mode === 'unlisted' || rule.mode === 'hidden')) {
      out[pattern] = rule
    }
  }
  return Object.keys(out).length ? { __mvuVisibilityNormalized: true, rules: out } : null
}

function hasCodeOnlyRules(classification) {
  const rules = normalizeMvuClassification(classification)
  if (!rules) return false
  return Object.values(rules).some(rule => rule && rule.llm === false && rule.code === true)
}

function mergeClassificationWithControllers(baseClassification, controllers) {
  let merged = normalizeMvuClassification(baseClassification)
  if (Array.isArray(controllers) && controllers.length) {
    for (const controller of controllers) {
      const ctrlCls = normalizeMvuClassification(controller?.classification)
      if (ctrlCls) merged = { ...(merged || {}), ...ctrlCls }
      if (controller?.derivedGraph) {
        merged = mergeDerivedAutoClassification(merged, controller.derivedGraph)
      } else if (isPlainObject(controller?.derived)) {
        const extra = {}
        for (const rawKey of Object.keys(controller.derived)) {
          const canonical = normalizeMvuClassificationPointer(rawKey)
          if (canonical && canonical !== '/') extra[canonical] = { llm: false, code: true, kind: 'derived' }
        }
        if (Object.keys(extra).length) merged = { ...(merged || {}), ...extra }
      }
    }
  }
  return merged && Object.keys(merged).length ? { __mvuClassificationNormalized: true, rules: merged } : null
}

/**
 * Build unified foreground MVU visibility policy.
 * Returns `null` when no foreground hiding or code-update filtering applies
 * (guaranteeing zero overhead and 100% legacy compatibility for traditional MVU cards).
 */
export function buildMvuForegroundPolicy({
  controllers = null,
  foregroundHidden = null,
  foregroundVisible = null,
  mvuVisibility = null,
  classification = null,
  hideCodeUpdatesFromForeground = undefined,
  hideAllUpdatesFromForeground = undefined,
  foregroundVariableUpdates = undefined,
  hideDirectoryFromForeground = undefined,
  foregroundVariableDirectory = undefined
} = {}) {
  const hiddenSet = new Set()
  const visibleSet = new Set()
  const addHidden = list => {
    const normalized = normalizeForegroundHidden(list)
    if (!normalized) return
    for (const item of normalized) hiddenSet.add(item)
  }
  const addVisible = list => {
    const normalized = normalizeForegroundVisible(list)
    if (!normalized) return
    for (const item of normalized) visibleSet.add(item)
  }
  if (Array.isArray(controllers)) {
    for (const controller of controllers) {
      addHidden(controller?.foregroundHidden)
      addVisible(controller?.foregroundVisible)
    }
    addVisible(extractDerivedForegroundVisible(controllers))
  }
  addHidden(foregroundHidden)
  addVisible(foregroundVisible)

  const hiddenPatterns = [...hiddenSet]
  const compiledHidden = hiddenPatterns.map(pattern => classificationPointerSegments(pattern)).filter(segs => segs.length > 0)
  const visiblePatterns = [...visibleSet]
  const compiledVisible = visiblePatterns.map(pattern => classificationPointerSegments(pattern)).filter(segs => segs.length > 0)
  const unlistedVisibility = extractUnlistedVisibility(mvuVisibility)
  const mergedClassification = mergeClassificationWithControllers(classification, controllers)

  let hideCodeUpdates = true
  let hideAllUpdates = false
  let hideDirectory = false
  if (Array.isArray(controllers)) {
    for (const controller of controllers) {
      if (typeof controller?.hideCodeUpdatesFromForeground === 'boolean') {
        hideCodeUpdates = controller.hideCodeUpdatesFromForeground
      }
      if (typeof controller?.hideAllUpdatesFromForeground === 'boolean') {
        hideAllUpdates = controller.hideAllUpdatesFromForeground
      } else if (typeof controller?.foregroundVariableUpdates === 'boolean') {
        hideAllUpdates = !controller.foregroundVariableUpdates
      }
      if (typeof controller?.hideDirectoryFromForeground === 'boolean') {
        hideDirectory = controller.hideDirectoryFromForeground
      } else if (typeof controller?.foregroundVariableDirectory === 'boolean') {
        hideDirectory = !controller.foregroundVariableDirectory
      }
    }
  }
  if (typeof hideCodeUpdatesFromForeground === 'boolean') {
    hideCodeUpdates = hideCodeUpdatesFromForeground
  }
  if (typeof foregroundVariableUpdates === 'boolean') {
    hideAllUpdates = !foregroundVariableUpdates
  }
  if (typeof hideAllUpdatesFromForeground === 'boolean') {
    hideAllUpdates = hideAllUpdatesFromForeground
  }
  if (typeof foregroundVariableDirectory === 'boolean') {
    hideDirectory = !foregroundVariableDirectory
  }
  if (typeof hideDirectoryFromForeground === 'boolean') {
    hideDirectory = hideDirectoryFromForeground
  }

  const hasCodeOnlyHidden = hasCodeOnlyRules(mergedClassification)
  const hasHidden = compiledHidden.length > 0 || Boolean(unlistedVisibility) || hasCodeOnlyHidden
  const hasCodeUpdateFilter = hideCodeUpdates && hasCodeOnlyHidden
  if (!hasHidden && !hasCodeUpdateFilter && !hideAllUpdates && !hideDirectory) return null

  return {
    __mvuForegroundPolicy: true,
    hiddenPatterns,
    compiledHidden,
    visiblePatterns,
    compiledVisible,
    unlistedVisibility,
    classification: mergedClassification,
    hideCodeUpdates,
    hideAllUpdates,
    hideDirectory,
    hasCodeOnlyHidden,
    hasHidden,
    hasCodeUpdateFilter
  }
}

export function hasForegroundHiddenRules(policy) {
  return Boolean(policy && policy.hasHidden)
}

export function hasForegroundUpdateFilterRules(policy) {
  return Boolean(policy && (policy.hideAllUpdates || policy.hasHidden || policy.hasCodeUpdateFilter))
}

export function isDirectoryHiddenFromForeground(policy) {
  return Boolean(policy && policy.hideDirectory === true)
}

function matchesPatternList(compiledPatterns, segments) {
  if (!compiledPatterns || !compiledPatterns.length || !segments.length) return false
  for (let i = 0; i < compiledPatterns.length; i += 1) {
    const pSegs = compiledPatterns[i]
    if (segmentsMatch(pSegs, segments)) return true
    for (let len = segments.length - 1; len > 0; len -= 1) {
      if (segmentsMatch(pSegs, segments.slice(0, len))) return true
    }
  }
  return false
}

function prefixCouldMatchPattern(containerSegs, patternSegs) {
  if (patternSegs.length <= containerSegs.length) {
    return patternSegs.includes('**') && segmentsMatch(patternSegs, [...containerSegs, '__descendant__'])
  }
  for (let i = 0; i < containerSegs.length; i += 1) {
    const pat = patternSegs[i]
    if (pat === '**') return true
    if (pat !== '*' && pat !== containerSegs[i]) return false
  }
  return true
}

function hasVisibleDescendant(compiledVisible, segments) {
  if (!compiledVisible || !compiledVisible.length || !segments.length) return false
  for (let i = 0; i < compiledVisible.length; i += 1) {
    if (prefixCouldMatchPattern(segments, compiledVisible[i])) return true
  }
  return false
}

/**
 * Returns true if the given stat_data path (or any of its ancestors) is hidden from the foreground LLM
 * via `foregroundHidden`, `mvuVisibility` ("unlisted" / "hidden"), or default-hidden `codeOnly`/`derived`
 * classification (unless whitelisted by `foregroundVisible`).
 */
export function isPathHiddenFromForeground(policy, pathOrSegments, statData = null) {
  if (!policy || !policy.hasHidden) return false
  const segments = classificationPointerSegments(pathOrSegments)
  if (!segments.length) return false
  if (matchesPatternList(policy.compiledHidden, segments)) return true
  if (policy.unlistedVisibility) {
    const matched = matchMvuVisibilityRule(policy.unlistedVisibility, segments, statData)
    if (matched && (matched.rule.mode === 'unlisted' || matched.rule.mode === 'hidden')) return true
  }
  if (policy.hasCodeOnlyHidden && policy.classification && isCodeOwnedPath(policy.classification, segments)) {
    if (matchesPatternList(policy.compiledVisible, segments)) return false
    if (hasVisibleDescendant(policy.compiledVisible, segments)) return false
    return true
  }
  return false
}

/**
 * Returns true if the path itself is hidden OR it is a non-empty plain object whose
 * public children are ALL hidden (so empty parent shells are pruned too).
 */
export function isSubtreeHiddenFromForeground(policy, pathOrSegments, value, statData = null) {
  if (!policy || !policy.hasHidden) return false
  const segments = classificationPointerSegments(pathOrSegments)
  if (!segments.length) return false
  if (isPathHiddenFromForeground(policy, segments, statData)) return true
  if (!isPlainObject(value)) return false
  const keys = Object.keys(value).filter(isPublicKey)
  if (keys.length === 0) return false
  return keys.every(key => isSubtreeHiddenFromForeground(policy, [...segments, key], value[key], statData))
}

/**
 * Returns true if a variable update at `pathOrSegments` should be omitted from foreground
 * variable-change injections (`hideAllUpdates`, hidden path, OR code-only/derived path when `hideCodeUpdates` is enabled).
 */
export function isUpdateHiddenFromForeground(policy, pathOrSegments, statData = null) {
  if (!policy) return false
  if (policy.hideAllUpdates === true) return true
  const segments = classificationPointerSegments(pathOrSegments)
  if (!segments.length) return false
  if (isPathHiddenFromForeground(policy, segments, statData)) return true
  if (policy.hideCodeUpdates && policy.classification && isCodeOwnedPath(policy.classification, segments)) {
    return true
  }
  return false
}

/**
 * Prune a changed value for foreground variable-change injection.
 * If the path is hidden or all public fields of an object value are hidden, returns `{ omitted: true }`.
 */
export function pruneValueForForegroundUpdate(policy, pathOrSegments, value, statData = null) {
  if (policy?.hideAllUpdates === true) return { omitted: true, value: undefined }
  if (!hasForegroundUpdateFilterRules(policy)) return { omitted: false, value }
  const segments = classificationPointerSegments(pathOrSegments)
  if (segments.length && isUpdateHiddenFromForeground(policy, segments, statData)) {
    return { omitted: true, value: undefined }
  }
  if (!isPlainObject(value)) return { omitted: false, value }
  const keys = Object.keys(value).filter(isPublicKey)
  if (keys.length === 0) return { omitted: false, value }
  let changed = false
  let keptCount = 0
  const out = {}
  for (const key of keys) {
    const childRes = pruneValueForForegroundUpdate(policy, [...segments, key], value[key], statData)
    if (childRes.omitted) {
      changed = true
      continue
    }
    if (childRes.value !== value[key]) changed = true
    out[key] = childRes.value
    keptCount += 1
  }
  if (keptCount === 0) return { omitted: true, value: undefined }
  return { omitted: false, value: changed ? out : value }
}

/** Filter directory entries `{ path, type }` against foreground hidden rules. */
export function filterDirectoryEntriesForForeground(entries, policy, statData = null) {
  if (!Array.isArray(entries)) return entries
  if (policy?.hideDirectory === true) return []
  if (!hasForegroundHiddenRules(policy)) return entries
  return entries.filter(entry => {
    if (typeof entry?.path !== 'string') return false
    if (isPathHiddenFromForeground(policy, entry.path, statData)) return false
    if (statData && isPlainObject(statData)) {
      const segs = classificationPointerSegments(entry.path)
      let node = statData
      for (const seg of segs) {
        if (node === null || typeof node !== 'object' || !Object.hasOwn(node, seg)) {
          node = undefined
          break
        }
        node = node[seg]
      }
      if (node !== undefined && isSubtreeHiddenFromForeground(policy, segs, node, statData)) return false
    }
    return true
  })
}

export { formatClassificationPointer }
