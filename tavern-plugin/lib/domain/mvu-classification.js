import { parse as parseYaml } from 'yaml'

// MVU variable ownership model: two orthogonal dimensions — LLM-managed (`llm`) and Code-managed (`code`).
//   1. LLM-only (default: { llm: true, code: false }): visible & writable by background LLM ([mvu_update]).
//   2. Code-only ({ llm: false, code: true }): hidden from background LLM (schema/snapshot/limits),
//      unauthorized LLM writes stripped, managed by program hooks ([mvu_code] + tick/derive).
//   3. Co-managed ({ llm: true, code: true, deltaOnly?, hint? }): visible to background LLM AND
//      processed by program hooks (modulate/tick/derive); optional `deltaOnly: true` enforces op="delta".
//
// Three-layer resolution priority:
//   Plugin registration > External `extensions.dsh_tavern.mvuClassification` > Inline `$meta.classification`.
// Legacy/draft `{ tier: 'llm' | 'code' | 'hybrid', kind?, mode? }` syntax is also accepted as sugar.
// Pure domain module: never mutates authoritative state or schema.

const CODE_KINDS = new Set(['derived', 'stateful'])
const LEGACY_HYBRID_MODES = new Set(['split', 'additive', 'propose-modulate', 'auto-default'])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  if (value === undefined) return undefined
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value))
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function decodeSegment(segment) {
  return str(segment).replace(/~1/g, '/').replace(/~0/g, '~')
}

function encodeSegment(segment) {
  return str(segment).replace(/~/g, '~0').replace(/\//g, '~1')
}

export function classificationPointerSegments(pointerOrSegments) {
  if (Array.isArray(pointerOrSegments)) {
    const list = pointerOrSegments.map(item => str(item)).filter(item => item !== '')
    return list[0] === 'stat_data' ? list.slice(1) : list
  }
  const text = str(pointerOrSegments).trim()
  if (!text) return []
  const raw = (text.startsWith('/') ? text.slice(1) : text).split('/').map(decodeSegment).filter(item => item !== '')
  return raw[0] === 'stat_data' ? raw.slice(1) : raw
}

export function formatClassificationPointer(segments, rooted = false) {
  const list = rooted ? ['stat_data', ...segments] : segments
  return list.length ? '/' + list.map(encodeSegment).join('/') : '/'
}

export function normalizeMvuClassificationPointer(pointer) {
  const segments = classificationPointerSegments(pointer)
  return segments.length ? formatClassificationPointer(segments, false) : ''
}

function normalizeSingleRule(rawRule, rulePath, error) {
  if (typeof rawRule === 'string') {
    const token = rawRule.trim().toLowerCase()
    if (token === 'llm' || token === 'llm-owned') return { llm: true, code: false }
    if (token === 'code' || token === 'code-owned' || token === 'code:derived' || token === 'derived') {
      return { llm: false, code: true, ...(token.includes('derived') ? { kind: 'derived' } : {}) }
    }
    if (token === 'code:stateful' || token === 'stateful') {
      return { llm: false, code: true, kind: 'stateful' }
    }
    if (token === 'both' || token === 'co-managed' || token === 'llm+code' || token === 'code+llm') {
      return { llm: true, code: true }
    }
    if (token === 'delta' || token === 'delta-only' || token === 'hybrid:additive') {
      return { llm: true, code: true, deltaOnly: true, ...(token === 'hybrid:additive' ? { mode: 'additive' } : {}) }
    }
    if (token.startsWith('hybrid:')) {
      const mode = token.slice('hybrid:'.length)
      if (LEGACY_HYBRID_MODES.has(mode)) {
        return { llm: true, code: true, ...(mode === 'additive' ? { deltaOnly: true } : {}), mode }
      }
    }
    if (error) error(rulePath, '分类简写仅支持 "llm"、"code"、"both"（或 "llm+code"）、"delta-only" 等有效标识')
    return null
  }
  if (!isPlainObject(rawRule)) {
    if (error) error(rulePath, '变量分类规则必须是对象或简写字符串，如 { "llm": false, "code": true } 或 { "llm": true, "code": true, "deltaOnly": true }')
    return null
  }

  let llm, code, kind, mode, deltaOnly
  const hasDim = Object.hasOwn(rawRule, 'llm') || Object.hasOwn(rawRule, 'code')
  if (hasDim) {
    if (rawRule.llm !== undefined && typeof rawRule.llm !== 'boolean') {
      if (error) error(rulePath + '/llm', 'llm 必须是 true 或 false')
      return null
    }
    if (rawRule.code !== undefined && typeof rawRule.code !== 'boolean') {
      if (error) error(rulePath + '/code', 'code 必须是 true 或 false')
      return null
    }
    code = rawRule.code === true
    // If only `{ code: true }` is specified, default `llm` to false (pure code-managed).
    // If `{ code: false }` is specified without `llm`, default `llm` to true.
    llm = rawRule.llm !== undefined ? rawRule.llm : !code
    if (!llm && !code) {
      if (error) error(rulePath, 'llm 与 code 不能同时为 false')
      return null
    }
  } else if (rawRule.tier !== undefined) {
    // Compatibility sugar for `{ tier: 'llm' | 'code' | 'hybrid', kind?, mode? }`.
    const rawTier = str(rawRule.tier).trim().toLowerCase()
    const tier = rawTier === 'llm-owned' ? 'llm' : rawTier === 'code-owned' ? 'code' : rawTier
    if (tier === 'llm') {
      llm = true
      code = false
    } else if (tier === 'code') {
      llm = false
      code = true
    } else if (tier === 'hybrid') {
      llm = true
      code = true
      if (rawRule.mode !== undefined) {
        const rawMode = str(rawRule.mode).trim().toLowerCase()
        if (!LEGACY_HYBRID_MODES.has(rawMode)) {
          if (error) error(rulePath + '/mode', 'mode 必须是 split、additive、propose-modulate 或 auto-default')
          return null
        }
        mode = rawMode
        if (mode === 'additive') deltaOnly = true
      }
    } else {
      if (error) error(rulePath + '/tier', '请使用 { llm, code } 或有效的 tier（llm、code、hybrid）')
      return null
    }
  } else if (rawRule.deltaOnly === true) {
    llm = true
    code = true
    deltaOnly = true
  } else {
    if (error) error(rulePath, '变量分类规则必须声明 llm / code（例如 { "llm": false, "code": true }）')
    return null
  }

  if (rawRule.kind !== undefined) {
    const rawKind = str(rawRule.kind).trim().toLowerCase()
    if (!CODE_KINDS.has(rawKind)) {
      if (error) error(rulePath + '/kind', 'kind 必须是 derived 或 stateful')
      return null
    }
    kind = rawKind
  }
  if (rawRule.deltaOnly !== undefined) {
    if (typeof rawRule.deltaOnly !== 'boolean') {
      if (error) error(rulePath + '/deltaOnly', 'deltaOnly 必须是 true 或 false')
      return null
    }
    deltaOnly = rawRule.deltaOnly
  }
  if (rawRule.mode !== undefined && mode === undefined) {
    const rawMode = str(rawRule.mode).trim().toLowerCase()
    if (!LEGACY_HYBRID_MODES.has(rawMode)) {
      if (error) error(rulePath + '/mode', 'mode 必须是 split、additive、propose-modulate 或 auto-default')
      return null
    }
    mode = rawMode
    if (mode === 'additive' && deltaOnly === undefined) deltaOnly = true
  }

  const normalized = { llm, code }
  if (kind) normalized.kind = kind
  if (deltaOnly === true) normalized.deltaOnly = true
  if (mode) normalized.mode = mode

  if (rawRule.deps !== undefined) {
    if (!Array.isArray(rawRule.deps) || rawRule.deps.some(item => typeof item !== 'string' || !item.trim())) {
      if (error) error(rulePath + '/deps', 'deps 必须是非空字符串数组')
      return null
    }
    normalized.deps = rawRule.deps.map(item => item.trim())
  }
  if (rawRule.foreground !== undefined && rawRule.foreground !== null) {
    if (!isPlainObject(rawRule.foreground)) {
      if (error) error(rulePath + '/foreground', 'foreground 必须是对象')
      return null
    }
    normalized.foreground = clone(rawRule.foreground)
  }
  if (rawRule.hint !== undefined && rawRule.hint !== null) {
    if (typeof rawRule.hint !== 'string') {
      if (error) error(rulePath + '/hint', 'hint 必须是字符串')
      return null
    }
    const hint = rawRule.hint.trim()
    if (hint) normalized.hint = hint
  }
  return normalized
}

function isDualListForm(input) {
  return isPlainObject(input) && (
    Array.isArray(input.codeOnly) || Array.isArray(input.coManaged) || Array.isArray(input.deltaOnly) || Array.isArray(input.llmOnly)
  ) && Object.keys(input).every(k => k === 'codeOnly' || k === 'coManaged' || k === 'deltaOnly' || k === 'llmOnly')
}

/** Validate an external or plugin classification map `{ "/path": rule }` (or dual-list `{ codeOnly, coManaged, deltaOnly }`). */
export function validateMvuClassification(input, prefix = '/extensions/dsh_tavern/mvuClassification') {
  const errors = [], warnings = []
  const error = (path, message) => errors.push({ path, message })
  if (input === undefined || input === null) return { errors, warnings, normalized: null }
  if (!isPlainObject(input)) {
    error(prefix, 'mvuClassification 必须是路径到分类规则的对象映射')
    return { errors, warnings, normalized: null }
  }
  if (isDualListForm(input)) {
    const out = {}
    const ingest = (list, rule, field) => {
      if (!Array.isArray(list)) return
      list.forEach((rawKey, idx) => {
        const canonical = normalizeMvuClassificationPointer(rawKey)
        const rulePath = prefix + '/' + field + '/' + idx
        if (!canonical || canonical === '/') {
          error(rulePath, '变量分类路径不能为空或根路径：' + str(rawKey))
          return
        }
        if (classificationPointerSegments(canonical).some(seg => seg === '$meta')) {
          error(rulePath, '变量分类路径不能包含 $meta：' + str(rawKey))
          return
        }
        out[canonical] = { ...rule }
      })
    }
    ingest(input.llmOnly, { llm: true, code: false }, 'llmOnly')
    ingest(input.coManaged, { llm: true, code: true }, 'coManaged')
    ingest(input.deltaOnly, { llm: true, code: true, deltaOnly: true }, 'deltaOnly')
    ingest(input.codeOnly, { llm: false, code: true }, 'codeOnly')
    return { errors, warnings, normalized: Object.keys(out).length ? out : null }
  }
  const out = {}
  for (const [rawKey, rawRule] of Object.entries(input)) {
    if (rawRule === null || rawRule === false || rawRule === undefined) continue
    const canonical = normalizeMvuClassificationPointer(rawKey)
    const rulePath = prefix + '/' + encodeSegment(rawKey)
    if (!canonical || canonical === '/') {
      error(rulePath, '变量分类路径不能为空或根路径：' + str(rawKey))
      continue
    }
    const segments = classificationPointerSegments(canonical)
    if (segments.some(seg => seg === '$meta')) {
      error(rulePath, '变量分类路径不能包含 $meta：' + str(rawKey))
      continue
    }
    const rule = normalizeSingleRule(rawRule, rulePath, error)
    if (rule) out[canonical] = rule
  }
  return { errors, warnings, normalized: Object.keys(out).length ? out : null }
}

/** Validate inline `$meta.classification` declarations inside an `<initvar>` / `[initvar]` object tree. */
export function validateInlineMvuClassification(state, prefix = '') {
  const errors = [], warnings = []
  const error = (path, message) => errors.push({ path, message })
  const out = {}
  if (!isPlainObject(state)) return { errors, warnings, normalized: null }

  function walk(node, segments) {
    if (!isPlainObject(node)) return
    const rawMap = isPlainObject(node.$meta) ? node.$meta.classification : undefined
    const at = prefix + segments.map(seg => '/' + encodeSegment(seg)).join('') + '/$meta/classification'
    if (rawMap !== undefined && rawMap !== null) {
      if (!isPlainObject(rawMap)) {
        error(at, 'classification 必须是「子项路径 → 分类规则」的对象')
      } else {
        for (const [rawKey, rawRule] of Object.entries(rawMap)) {
          if (rawRule === null || rawRule === false || rawRule === undefined) continue
          const rulePath = at + '/' + encodeSegment(rawKey)
          const trimmedKey = str(rawKey).trim()
          if (!trimmedKey || trimmedKey === '/') {
            error(rulePath, '分类路径不能为空或根路径')
            continue
          }
          const isRooted = trimmedKey.startsWith('/')
          const relSegs = classificationPointerSegments(trimmedKey)
          if (!relSegs.length || relSegs.some(seg => seg === '$meta')) {
            error(rulePath, '分类路径的每一段必须是非空键名、* 或 **，且不能含 $meta')
            continue
          }
          const fullSegs = isRooted ? relSegs : [...segments, ...relSegs]
          const canonical = formatClassificationPointer(fullSegs, false)
          const rule = normalizeSingleRule(rawRule, rulePath, error)
          if (rule) out[canonical] = rule
        }
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== '$meta') walk(child, [...segments, key])
    }
  }

  walk(state, [])
  return { errors, warnings, normalized: Object.keys(out).length ? out : null }
}

export function normalizeMvuClassification(input) {
  if (!isPlainObject(input)) return null
  if (input.__mvuClassificationNormalized === true) return input.rules
  return validateMvuClassification(input).normalized
}

export function hasMvuClassification(classification) {
  const rules = normalizeMvuClassification(classification)
  return Boolean(rules && Object.keys(rules).length > 0)
}

function initialValuesFromCard(data) {
  if (!isPlainObject(data)) return null
  const block = /<initvar>([\s\S]*?)<\/initvar>/i.exec(str(data.first_mes))
  const entries = Array.isArray(data.character_book?.entries) ? data.character_book.entries : []
  const sources = block
    ? [block[1]]
    : entries.filter(entry => /^\s*\[initvar\]/i.test(str(entry?.comment || entry?.name))).map(entry => str(entry.content))
  let state = {}
  let found = false
  for (const source of sources) {
    let text = source.trim()
    text = text.replace(/^\s*```[^\n]*\r?\n([\s\S]*?)\r?\n```\s*$/, '$1').trim()
    const tagged = /^\s*<initvar\b[^>]*>([\s\S]*?)<\/initvar>\s*$/i.exec(text)
    if (tagged) text = tagged[1].trim()
    text = text.replace(/^\s*```[^\n]*\r?\n([\s\S]*?)\r?\n```\s*$/, '$1').trim()
    if (!text || text.includes('<%')) continue
    try {
      const parsed = parseYaml(text, { maxAliasCount: 50 })
      if (isPlainObject(parsed)) {
        state = { ...state, ...parsed }
        found = true
      }
    } catch { /* reported by card check */ }
  }
  return found ? state : null
}

/** Extract merged card-level classification (external extensions.dsh_tavern.mvuClassification > inline $meta.classification). */
export function extractCardMvuClassification(cardData) {
  if (!isPlainObject(cardData)) return null
  const data = (cardData.spec === 'chara_card_v2' || cardData.spec === 'chara_card_v3') && isPlainObject(cardData.data)
    ? cardData.data
    : (isPlainObject(cardData.raw?.data) ? cardData.raw.data : cardData)
  const inlineState = initialValuesFromCard(data)
  const inlineRules = inlineState ? validateInlineMvuClassification(inlineState).normalized : null
  const extRules = normalizeMvuClassification(data.extensions?.dsh_tavern?.mvuClassification)
  if (!inlineRules && !extRules) return null
  return { ...(inlineRules || {}), ...(extRules || {}) }
}

/**
 * Three-layer priority merge:
 *   Plugin registration > External extensions.dsh_tavern.mvuClassification > Inline $meta.classification.
 * Undeclared paths default to LLM-only ({ llm: true, code: false }). Returns null when no rules are declared anywhere.
 */
export function resolveMvuClassification({ card = null, inlineState = null, externalClassification = null, pluginClassification = null } = {}) {
  const fromCard = card ? extractCardMvuClassification(card) : null
  const fromInline = inlineState ? validateInlineMvuClassification(inlineState).normalized : null
  const fromExternal = normalizeMvuClassification(externalClassification)
  const fromPlugin = Array.isArray(pluginClassification)
    ? pluginClassification.reduce((acc, item) => {
        const normalized = normalizeMvuClassification(item)
        return normalized ? { ...acc, ...normalized } : acc
      }, {})
    : normalizeMvuClassification(pluginClassification)
  const merged = {
    ...(fromInline || {}),
    ...(fromCard || {}),
    ...(fromExternal || {}),
    ...(fromPlugin && Object.keys(fromPlugin).length ? fromPlugin : {})
  }
  return Object.keys(merged).length ? merged : null
}

export function segmentsMatch(patternSegs, targetSegs, pIdx = 0, tIdx = 0) {
  while (pIdx < patternSegs.length && tIdx < targetSegs.length) {
    const pat = patternSegs[pIdx]
    if (pat === '**') {
      if (pIdx === patternSegs.length - 1) return true
      for (let skip = tIdx + 1; skip <= targetSegs.length; skip += 1) {
        if (segmentsMatch(patternSegs, targetSegs, pIdx + 1, skip)) return true
      }
      return false
    }
    if (pat !== '*' && pat !== targetSegs[tIdx]) return false
    pIdx += 1
    tIdx += 1
  }
  return pIdx === patternSegs.length && tIdx === targetSegs.length
}

function patternScore(patternSegs) {
  let exact = 0, singleWild = 0, multiWild = 0
  for (const seg of patternSegs) {
    if (seg === '**') multiWild += 1
    else if (seg === '*') singleWild += 1
    else exact += 1
  }
  const noWild = singleWild === 0 && multiWild === 0 ? 1 : 0
  return noWild * 1000000 + exact * 1000 - singleWild * 10 - multiWild * 100
}

const compiledCache = new WeakMap()

function compileRules(rules) {
  let compiled = compiledCache.get(rules)
  if (compiled) return compiled
  const entries = []
  const exactMap = new Map()
  const wildcards = []
  let order = 0
  for (const pattern in rules) {
    if (!Object.hasOwn(rules, pattern)) continue
    order += 1
    const rule = rules[pattern]
    const pSegs = classificationPointerSegments(pattern)
    const hasWild = pSegs.some(s => s === '*' || s === '**')
    const score = patternScore(pSegs) * 1000 + order
    const exactKey = hasWild ? null : pSegs.join('\0')
    const entry = { pattern, rule, pSegs, hasWild, score, exactKey }
    entries.push(entry)
    if (hasWild) {
      wildcards.push(entry)
    } else {
      const prev = exactMap.get(exactKey)
      if (!prev || entry.score >= prev.score) exactMap.set(exactKey, entry)
    }
  }
  compiled = { entries, exactMap, wildcards }
  compiledCache.set(rules, compiled)
  return compiled
}

function findDirect(compiled, targetSegs) {
  let best = compiled.exactMap.get(targetSegs.join('\0')) || null
  for (let i = 0; i < compiled.wildcards.length; i += 1) {
    const entry = compiled.wildcards[i]
    if (best && entry.score < best.score) continue
    if (segmentsMatch(entry.pSegs, targetSegs)) {
      if (!best || entry.score >= best.score) best = entry
    }
  }
  return best
}

/**
 * Match a stat_data path against a classification map.
 * Direct rule wins; otherwise inherits nearest Code-only (`llm: false, code: true`) ancestor.
 * Undeclared paths return null (implicitly LLM-only: `{ llm: true, code: false }`).
 */
export function matchMvuClassification(classification, pathOrSegments) {
  const rules = normalizeMvuClassification(classification)
  if (!rules) return null
  const segments = classificationPointerSegments(pathOrSegments)
  if (!segments.length) return null
  const compiled = compileRules(rules)
  const direct = findDirect(compiled, segments)
  if (direct) return { pattern: direct.pattern, rule: direct.rule, matchedSegments: segments, inherited: false }
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const ancSegs = segments.slice(0, length)
    const ancestor = findDirect(compiled, ancSegs)
    if (ancestor) {
      if (ancestor.rule.llm === false && ancestor.rule.code === true) {
        return { pattern: ancestor.pattern, rule: ancestor.rule, matchedSegments: ancSegs, inherited: true }
      }
      return null
    }
  }
  return null
}

/** True when a path is exclusively Code-managed (`llm: false, code: true`) and hidden from background LLM. */
export function isCodeOwnedPath(classification, pathOrSegments) {
  const matched = matchMvuClassification(classification, pathOrSegments)
  return Boolean(matched && matched.rule.llm === false && matched.rule.code === true)
}

/** True when a path is co-managed by both LLM and Code (`llm: true, code: true`). */
export function isCoManagedPath(classification, pathOrSegments) {
  const matched = matchMvuClassification(classification, pathOrSegments)
  return Boolean(matched && matched.rule.llm === true && matched.rule.code === true)
}

/** True when a co-managed path requires `op: "delta"` (forbids absolute `replace` from background LLM). */
export function isDeltaOnlyPath(classification, pathOrSegments) {
  const matched = matchMvuClassification(classification, pathOrSegments)
  return Boolean(matched && matched.rule.llm === true && matched.rule.code === true && matched.rule.deltaOnly === true)
}

/** Legacy helper: returns the hybrid mode if set, or `'additive'` when `deltaOnly: true`. */
export function getHybridMode(classification, pathOrSegments) {
  const matched = matchMvuClassification(classification, pathOrSegments)
  if (!matched || !(matched.rule.llm === true && matched.rule.code === true)) return null
  if (matched.rule.mode) return matched.rule.mode
  if (matched.rule.deltaOnly === true) return 'additive'
  return null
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

/**
 * True if `pathOrSegments` is a non-Code-only container that contains at least one Code-only
 * (`llm: false, code: true`) descendant rule (or is explicitly marked `mode: 'split'`),
 * so whole-object `replace` / `remove` / `move` from LLM would clobber program-managed subfields.
 */
export function isProtectedMixedContainer(classification, pathOrSegments) {
  const rules = normalizeMvuClassification(classification)
  if (!rules) return false
  const segments = classificationPointerSegments(pathOrSegments)
  if (!segments.length) return false
  const matched = matchMvuClassification(rules, segments)
  if (matched && matched.rule.llm === false && matched.rule.code === true) return false
  if (matched && matched.rule.mode === 'split') return true
  const compiled = compileRules(rules)
  return compiled.entries.some(entry => entry.rule.llm === false && entry.rule.code === true && prefixCouldMatchPattern(segments, entry.pSegs))
}

export const isHybridSplitContainer = isProtectedMixedContainer

/**
 * Deterministic PRNG seeded by `seedParts` (string or array of strings/numbers).
 * Uses xmur3 hash + mulberry32; 100% pure JS, reproducible across replay/rewind/fork.
 * Returns a callable `rng()` yielding float in [0, 1), with `.next()`, `.int(min, max)`, and `.pick(list)`.
 */
export function createSeededRandom(seedParts) {
  const parts = Array.isArray(seedParts) ? seedParts : [seedParts]
  const seedStr = parts.map(part => str(part)).join('\u0000')
  let h = 1779033703 ^ seedStr.length
  for (let i = 0; i < seedStr.length; i += 1) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  let state = (h ^ (h >>> 16)) >>> 0

  function next() {
    state = (state + 0x6D2B79F5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  next.next = next
  next.int = function int(min, max) {
    const low = Math.ceil(Number(min))
    const high = Math.floor(Number(max))
    if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return low
    return low + Math.floor(next() * (high - low + 1))
  }
  next.pick = function pick(list) {
    if (!Array.isArray(list) || list.length === 0) return undefined
    return list[Math.floor(next() * list.length)]
  }
  return next
}

/**
 * Prompt-only projection: deep-clone `variables` and strip all Code-only (`llm: false, code: true`) paths from `stat_data`.
 * Never mutates the input; never drops array elements (only strips Code-only fields inside object elements).
 */
export function pruneVariablesForSettlement(variables, classification) {
  const rules = normalizeMvuClassification(classification)
  if (!rules || !isPlainObject(variables)) return variables
  const copy = clone(variables)
  if (!isPlainObject(copy.stat_data)) return copy
  const wrapped = { __mvuClassificationNormalized: true, rules }

  function pruneNode(node, segments) {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        if (isPlainObject(node[i]) || Array.isArray(node[i])) {
          pruneNode(node[i], [...segments, String(i)])
        }
      }
      return false
    }
    if (!isPlainObject(node)) return false
    const keys = Object.keys(node).filter(key => key !== '$meta')
    if (keys.length === 0) return false
    let removedCount = 0
    for (const key of keys) {
      const childSegs = [...segments, key]
      if (isCodeOwnedPath(wrapped, childSegs)) {
        delete node[key]
        removedCount += 1
        continue
      }
      const child = node[key]
      if (isPlainObject(child)) {
        const emptied = pruneNode(child, childSegs)
        if (emptied) {
          delete node[key]
          removedCount += 1
        }
      } else if (Array.isArray(child)) {
        pruneNode(child, childSegs)
      }
    }
    return segments.length > 0 && removedCount === keys.length
  }

  pruneNode(copy.stat_data, [])
  return copy
}

/**
 * Prompt-only projection: deep-clone `schema` and remove properties matching Code-only (`llm: false, code: true`) paths.
 * Objects whose properties all become empty are pruned to avoid empty shells.
 */
export function pruneSchemaForSettlement(schema, classification) {
  const rules = normalizeMvuClassification(classification)
  if (!rules || !isPlainObject(schema)) return schema
  const copy = clone(schema)
  const wrapped = { __mvuClassificationNormalized: true, rules }

  function pruneSchemaNode(node, segments) {
    if (!isPlainObject(node)) return false
    if (node.type === 'array') {
      if (isPlainObject(node.elementType)) pruneSchemaNode(node.elementType, [...segments, '*'])
      if (isPlainObject(node.items)) pruneSchemaNode(node.items, [...segments, '*'])
      return false
    }
    if (!isPlainObject(node.properties)) return false
    const keys = Object.keys(node.properties)
    if (keys.length === 0) return false
    let removedCount = 0
    for (const key of keys) {
      const childSegs = [...segments, key]
      if (isCodeOwnedPath(wrapped, childSegs)) {
        delete node.properties[key]
        removedCount += 1
        continue
      }
      const child = node.properties[key]
      if (isPlainObject(child)) {
        const emptied = pruneSchemaNode(child, childSegs)
        if (emptied) {
          delete node.properties[key]
          removedCount += 1
        }
      }
    }
    if (Array.isArray(node.required) && removedCount > 0) {
      node.required = node.required.filter(reqKey => Object.hasOwn(node.properties, reqKey))
    }
    return segments.length > 0 && removedCount === keys.length
  }

  pruneSchemaNode(copy, [])
  return copy
}

function describeCoManagedRule(pattern, rule) {
  const fullPath = '/stat_data' + pattern
  let base = ''
  if (rule.deltaOnly === true) {
    base = fullPath + '：LLM 与程序共同增减字段，仅用 op="delta" 提交本轮剧情净变化，禁止用 replace 覆写程序项'
  } else if (rule.mode === 'propose-modulate') {
    base = fullPath + '：LLM 与程序共同管理字段，按正文直接提交变化提案（优先 op="delta"），倍率、阻尼与动态上限由程序自动换算'
  } else if (rule.mode === 'auto-default') {
    base = fullPath + '：程序默认自动推进字段；若本轮正文无明确跳变请留空不提交，仅正文明确改变时提交新值'
  } else if (rule.mode === 'split') {
    base = fullPath + '：容器内包含程序管理子字段，仅可修改具体子路径，禁止对整个对象执行 replace 或 remove'
  } else if (rule.hint) {
    base = fullPath + '：' + rule.hint
    return base
  }
  return rule.hint ? (base ? base + '；' + rule.hint : fullPath + '：' + rule.hint) : base
}

/**
 * Filter out Code-only (`llm: false, code: true`) limits for the settlement prompt
 * and generate concise write-mode hints for co-managed (`llm: true, code: true`) fields.
 * Authoritative limits remain untouched for Stage 4 gate enforcement.
 */
export function filterLimitsForSettlement(limits, classification) {
  const list = Array.isArray(limits) ? limits : []
  const rules = normalizeMvuClassification(classification)
  if (!rules) return { limits: list, hints: [] }
  const wrapped = { __mvuClassificationNormalized: true, rules }
  const filteredLimits = list.filter(limit => {
    const segs = Array.isArray(limit?.segments) ? limit.segments : classificationPointerSegments(limit?.path || '')
    return !isCodeOwnedPath(wrapped, segs)
  })
  const hints = []
  for (const [pattern, rule] of Object.entries(rules)) {
    if (rule.llm === true && rule.code === true) {
      const line = describeCoManagedRule(pattern, rule)
      if (line) hints.push(line)
    }
  }
  return { limits: filteredLimits, hints }
}
