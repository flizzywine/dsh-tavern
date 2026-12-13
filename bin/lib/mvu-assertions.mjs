import { isDeepStrictEqual } from 'node:util'
import { initialMvuLimitViolations, limitFailuresAt, validateMvuLimits } from '../../tavern-plugin/lib/domain/mvu-limits.js'
import { encodePointerSegment, pathsOverlap, pointerSegments, variablesPointer } from '../../tavern-plugin/lib/domain/mvu-write-gate.js'

const FLOAT_EPSILON = 1e-9

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

/**
 * Normalize a variable path to segments relative to stat_data.
 * Accepts:
 *   "/stat_data/角色/好感度" -> ["角色", "好感度"]
 *   "/角色/好感度"           -> ["角色", "好感度"]
 *   "stat_data.角色.好感度"  -> ["角色", "好感度"]
 *   "角色.好感度"            -> ["角色", "好感度"]
 */
export function normalizeStatSegments(rawPath) {
  const text = str(rawPath).trim()
  if (!text) return []
  let segments
  if (text.startsWith('/')) {
    segments = pointerSegments(text)
  } else {
    segments = text.split('.').map(part => part.trim()).filter(Boolean)
  }
  if (segments[0] === 'stat_data') return segments.slice(1)
  return segments
}

/** Format stat_data relative segments as canonical /stat_data/... JSON Pointer. */
export function statPointer(segments) {
  if (!segments.length) return '/stat_data'
  return '/stat_data/' + segments.map(encodePointerSegment).join('/')
}

/** Normalize any user/fixture path string into canonical /stat_data/... pointer. */
export function normalizeStatPointer(rawPath) {
  return statPointer(normalizeStatSegments(rawPath))
}

/** Read a value from stat_data (or { stat_data } wrapper) at the given path. */
export function readStatPath(root, rawPath) {
  const base = isPlainObject(root) && isPlainObject(root.stat_data) && !str(rawPath).trim().startsWith('/stat_data/stat_data')
    ? root.stat_data
    : root
  const segments = normalizeStatSegments(rawPath)
  let current = base
  for (const segment of segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return { exists: false, value: undefined, segments, pointer: statPointer(segments) }
    }
    if (Array.isArray(current)) {
      const idx = Number(segment)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return { exists: false, value: undefined, segments, pointer: statPointer(segments) }
      }
      current = current[idx]
      continue
    }
    if (!Object.hasOwn(current, segment)) {
      return { exists: false, value: undefined, segments, pointer: statPointer(segments) }
    }
    current = current[segment]
  }
  return { exists: true, value: current, segments, pointer: statPointer(segments) }
}

/**
 * Strip $meta keys recursively from a stat_data snapshot for clean diffing/display.
 */
export function stripMetaKeys(value) {
  if (Array.isArray(value)) return value.map(stripMetaKeys)
  if (!isPlainObject(value)) return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '$meta') continue
    out[key] = stripMetaKeys(item)
  }
  return out
}

/**
 * Compute structured leaf-level diff between two stat_data snapshots.
 * Returns [{ op: 'add'|'remove'|'replace', path: '/stat_data/...', before, after, delta? }].
 */
export function diffStatData(beforeStat, afterStat, { maxEntries = 500 } = {}) {
  const before = stripMetaKeys(isPlainObject(beforeStat) ? beforeStat : {})
  const after = stripMetaKeys(isPlainObject(afterStat) ? afterStat : {})
  const result = []

  function walk(left, right, segments) {
    if (result.length >= maxEntries) return
    if (Object.is(left, right)) return
    const leftObj = left !== null && typeof left === 'object'
    const rightObj = right !== null && typeof right === 'object'
    if (leftObj && rightObj && Array.isArray(left) === Array.isArray(right)) {
      if (Array.isArray(left)) {
        const len = Math.max(left.length, right.length)
        for (let i = 0; i < len && result.length < maxEntries; i++) {
          walk(left[i], right[i], [...segments, String(i)])
        }
        return
      }
      for (const key of Object.keys(left)) {
        if (result.length >= maxEntries) break
        walk(left[key], right[key], [...segments, key])
      }
      for (const key of Object.keys(right)) {
        if (result.length >= maxEntries) break
        if (Object.hasOwn(left, key)) continue
        walk(undefined, right[key], [...segments, key])
      }
      return
    }
    if (typeof left === 'number' && typeof right === 'number' && Number.isNaN(left) && Number.isNaN(right)) return
    const op = left === undefined ? 'add' : (right === undefined ? 'remove' : 'replace')
    const entry = {
      op,
      path: statPointer(segments),
      before: left,
      after: right,
    }
    if (typeof left === 'number' && Number.isFinite(left) && typeof right === 'number' && Number.isFinite(right)) {
      entry.delta = Number((right - left).toPrecision(12))
    }
    result.push(entry)
  }

  walk(before, after, [])
  return result
}

/**
 * Normalize limits from either an already-normalized array (from validateMvuLimits),
 * a card initialStatData object containing $meta.limits, or a flat path->rule map.
 */
export function normalizeEvalLimits(limitsInput, initialStatData = null) {
  const out = []
  if (isPlainObject(initialStatData)) {
    const fromMeta = validateMvuLimits(initialStatData).normalized
    if (Array.isArray(fromMeta)) out.push(...fromMeta)
  }
  if (Array.isArray(limitsInput)) {
    for (const item of limitsInput) {
      if (!isPlainObject(item)) continue
      if (Array.isArray(item.segments) && typeof item.path === 'string') {
        out.push(structuredClone(item))
      } else if (typeof item.path === 'string') {
        const segments = normalizeStatSegments(item.path)
        out.push({ ...structuredClone(item), path: '/' + segments.map(encodePointerSegment).join('/'), segments })
      }
    }
  } else if (isPlainObject(limitsInput)) {
    for (const [rawPath, rule] of Object.entries(limitsInput)) {
      if (!isPlainObject(rule)) continue
      const segments = normalizeStatSegments(rawPath)
      out.push({ ...structuredClone(rule), path: '/' + segments.map(encodePointerSegment).join('/'), segments })
    }
  }
  return out
}

/**
 * Validate stat_data against an MVU variableSchema tree.
 * Returns [{ path, message }].
 */
export function validateStatDataAgainstSchema(statData, schema, segments = []) {
  const errors = []
  if (!isPlainObject(schema) || !schema.type || schema.type === 'any') return errors
  const pointer = statPointer(segments)
  const value = statData

  if (schema.type === 'object') {
    if (!isPlainObject(value)) {
      errors.push({ path: pointer, message: `期望对象类型，实际为 ${Array.isArray(value) ? 'array' : typeof value}` })
      return errors
    }
    const props = isPlainObject(schema.properties) ? schema.properties : {}
    for (const [key, propSchema] of Object.entries(props)) {
      if (key === '$meta') continue
      if (!Object.hasOwn(value, key)) {
        if (propSchema?.required === true) {
          errors.push({ path: statPointer([...segments, key]), message: '缺少必需字段' })
        }
        continue
      }
      errors.push(...validateStatDataAgainstSchema(value[key], propSchema, [...segments, key]))
    }
    if (schema.extensible === false) {
      for (const key of Object.keys(value)) {
        if (key === '$meta') continue
        if (!Object.hasOwn(props, key)) {
          errors.push({ path: statPointer([...segments, key]), message: '对象不可扩展，出现未声明字段' })
        }
      }
    }
    return errors
  }

  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      errors.push({ path: pointer, message: `期望数组类型，实际为 ${typeof value}` })
      return errors
    }
    if (isPlainObject(schema.elementType) && schema.elementType.type && schema.elementType.type !== 'any') {
      for (let i = 0; i < value.length; i++) {
        errors.push(...validateStatDataAgainstSchema(value[i], schema.elementType, [...segments, String(i)]))
      }
    }
    return errors
  }

  if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push({ path: pointer, message: `期望有限数字，实际为 ${JSON.stringify(value)}` })
    }
    return errors
  }

  if (schema.type === 'string') {
    if (typeof value !== 'string') {
      errors.push({ path: pointer, message: `期望文本类型，实际为 ${typeof value}` })
    }
    return errors
  }

  if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push({ path: pointer, message: `期望布尔类型，实际为 ${typeof value}` })
    }
    return errors
  }

  return errors
}

/**
 * Validate all values and single-turn deltas against declared MVU limits.
 * Returns [{ path, message }].
 */
export function validateStatDataAgainstLimits(beforeStat, afterStat, limits) {
  if (!Array.isArray(limits) || limits.length === 0) return []
  const cleanAfter = stripMetaKeys(isPlainObject(afterStat) ? afterStat : {})
  const cleanBefore = stripMetaKeys(isPlainObject(beforeStat) ? beforeStat : {})
  const errors = []
  const seen = new Set()

  // 1. Check all current values against static bounds (min/max/values/integer/meter/cap)
  for (const item of initialMvuLimitViolations(cleanAfter, limits, '/stat_data')) {
    const key = `${item.path}|${item.message}`
    if (!seen.has(key)) {
      seen.add(key)
      errors.push(item)
    }
  }

  // 2. Check all changed leaves against maxStep as well
  const diffs = diffStatData(cleanBefore, cleanAfter)
  for (const d of diffs) {
    if (d.after === undefined) continue
    const segments = normalizeStatSegments(d.path)
    for (const failure of limitFailuresAt(limits, segments, d.after, d.before)) {
      const key = `${d.path}|${failure.message}`
      if (!seen.has(key)) {
        seen.add(key)
        errors.push({ path: d.path, message: failure.message })
      }
    }
  }

  return errors
}

function normalizeVarsExpectSpec(spec) {
  if (!spec) return { rules: [], forbidPaths: [], validateLimits: false, validateSchema: false }
  if (Array.isArray(spec)) {
    const rules = []
    const forbidPaths = []
    let validateLimits = false
    let validateSchema = false
    for (const item of spec) {
      if (!isPlainObject(item)) continue
      if (typeof item.forbid === 'string') { forbidPaths.push(item.forbid); continue }
      if (Array.isArray(item.forbidPaths)) { forbidPaths.push(...item.forbidPaths); continue }
      if (item.validateLimits === true) { validateLimits = true; if (!item.path) continue }
      if (item.validateSchema === true) { validateSchema = true; if (!item.path) continue }
      rules.push(item)
    }
    return { rules, forbidPaths, validateLimits, validateSchema }
  }
  if (isPlainObject(spec)) {
    const rules = Array.isArray(spec.rules) ? spec.rules : (Array.isArray(spec.assertions) ? spec.assertions : (spec.path ? [spec] : []))
    const forbidPaths = [
      ...(Array.isArray(spec.forbidPaths) ? spec.forbidPaths : []),
      ...(Array.isArray(spec.forbiddenPaths) ? spec.forbiddenPaths : []),
      ...(typeof spec.forbid === 'string' ? [spec.forbid] : []),
    ]
    return {
      rules,
      forbidPaths,
      validateLimits: spec.validateLimits === true,
      validateSchema: spec.validateSchema === true,
    }
  }
  return { rules: [], forbidPaths: [], validateLimits: false, validateSchema: false }
}

/**
 * Evaluate MVU variable assertions against before/after stat_data snapshots.
 * Compatible with both `play run` (expect.vars) and `mvu-eval` fixture assertions.
 *
 * Returns array of { check, expected, actual, passed, path?, detail? }.
 */
export function evaluateMvuVarAssertions(varsSpec, context = {}) {
  const {
    before = {},
    after = {},
    schema = null,
    limits = [],
    extraForbidPaths = [],
    validateLimits: ctxValidateLimits = false,
    validateSchema: ctxValidateSchema = false,
  } = context

  const normalized = normalizeVarsExpectSpec(varsSpec)
  const results = []
  const cleanBefore = stripMetaKeys(isPlainObject(before?.stat_data) ? before.stat_data : (isPlainObject(before) ? before : {}))
  const cleanAfter = stripMetaKeys(isPlainObject(after?.stat_data) ? after.stat_data : (isPlainObject(after) ? after : {}))
  const diffs = diffStatData(cleanBefore, cleanAfter)

  for (const rule of normalized.rules) {
    if (!isPlainObject(rule) || !rule.path) continue
    const pointer = normalizeStatPointer(rule.path)
    const beforeRead = readStatPath(cleanBefore, pointer)
    const afterRead = readStatPath(cleanAfter, pointer)
    const actual = afterRead.value

    if (Object.hasOwn(rule, 'exists')) {
      const expected = Boolean(rule.exists)
      results.push({
        check: `vars:${pointer}:exists`,
        path: pointer,
        expected,
        actual: afterRead.exists,
        passed: afterRead.exists === expected,
      })
    }

    if (Object.hasOwn(rule, 'equals')) {
      results.push({
        check: `vars:${pointer}:equals`,
        path: pointer,
        expected: rule.equals,
        actual,
        passed: afterRead.exists && isDeepStrictEqual(actual, rule.equals),
      })
    }

    if (Object.hasOwn(rule, 'notEquals')) {
      results.push({
        check: `vars:${pointer}:notEquals`,
        path: pointer,
        expected: { not: rule.notEquals },
        actual,
        passed: !afterRead.exists || !isDeepStrictEqual(actual, rule.notEquals),
      })
    }

    if (Object.hasOwn(rule, 'gt')) {
      const passed = typeof actual === 'number' && Number.isFinite(actual) && actual > rule.gt
      results.push({ check: `vars:${pointer}:gt`, path: pointer, expected: `> ${rule.gt}`, actual, passed })
    }
    if (Object.hasOwn(rule, 'gte')) {
      const passed = typeof actual === 'number' && Number.isFinite(actual) && actual >= rule.gte
      results.push({ check: `vars:${pointer}:gte`, path: pointer, expected: `>= ${rule.gte}`, actual, passed })
    }
    if (Object.hasOwn(rule, 'lt')) {
      const passed = typeof actual === 'number' && Number.isFinite(actual) && actual < rule.lt
      results.push({ check: `vars:${pointer}:lt`, path: pointer, expected: `< ${rule.lt}`, actual, passed })
    }
    if (Object.hasOwn(rule, 'lte')) {
      const passed = typeof actual === 'number' && Number.isFinite(actual) && actual <= rule.lte
      results.push({ check: `vars:${pointer}:lte`, path: pointer, expected: `<= ${rule.lte}`, actual, passed })
    }

    if (Object.hasOwn(rule, 'min') || Object.hasOwn(rule, 'max') || Array.isArray(rule.range)) {
      const minVal = Array.isArray(rule.range) ? rule.range[0] : rule.min
      const maxVal = Array.isArray(rule.range) ? rule.range[1] : rule.max
      const isNum = typeof actual === 'number' && Number.isFinite(actual)
      const okMin = minVal === undefined || (isNum && actual >= minVal)
      const okMax = maxVal === undefined || (isNum && actual <= maxVal)
      results.push({
        check: `vars:${pointer}:range`,
        path: pointer,
        expected: [minVal ?? null, maxVal ?? null],
        actual,
        passed: isNum && okMin && okMax,
      })
    }

    if (Object.hasOwn(rule, 'contains')) {
      const passed = typeof actual === 'string'
        ? actual.includes(str(rule.contains))
        : (Array.isArray(actual) ? actual.some(item => isDeepStrictEqual(item, rule.contains)) : false)
      results.push({ check: `vars:${pointer}:contains`, path: pointer, expected: rule.contains, actual, passed })
    }

    if (Object.hasOwn(rule, 'matches')) {
      let passed = false
      if (typeof actual === 'string') {
        const re = rule.matches instanceof RegExp ? rule.matches : new RegExp(str(rule.matches))
        passed = re.test(actual)
      }
      results.push({ check: `vars:${pointer}:matches`, path: pointer, expected: str(rule.matches), actual, passed })
    }

    const hasDeltaCheck = Object.hasOwn(rule, 'delta')
      || Object.hasOwn(rule, 'deltaMin')
      || Object.hasOwn(rule, 'deltaMax')
      || Array.isArray(rule.deltaRange)
      || Object.hasOwn(rule, 'deltaGt')
      || Object.hasOwn(rule, 'deltaGte')
      || Object.hasOwn(rule, 'deltaLt')
      || Object.hasOwn(rule, 'deltaLte')
    if (hasDeltaCheck) {
      const numeric = typeof beforeRead.value === 'number' && Number.isFinite(beforeRead.value)
        && typeof actual === 'number' && Number.isFinite(actual)
      const delta = numeric ? Number((actual - beforeRead.value).toPrecision(12)) : null
      if (Object.hasOwn(rule, 'delta')) {
        results.push({
          check: `vars:${pointer}:delta`,
          path: pointer,
          expected: rule.delta,
          actual: delta,
          passed: numeric && Math.abs(delta - rule.delta) <= FLOAT_EPSILON,
        })
      }
      if (Object.hasOwn(rule, 'deltaMin') || Object.hasOwn(rule, 'deltaMax') || Array.isArray(rule.deltaRange)) {
        const dMin = Array.isArray(rule.deltaRange) ? rule.deltaRange[0] : rule.deltaMin
        const dMax = Array.isArray(rule.deltaRange) ? rule.deltaRange[1] : rule.deltaMax
        const okMin = dMin === undefined || (numeric && delta >= dMin - FLOAT_EPSILON)
        const okMax = dMax === undefined || (numeric && delta <= dMax + FLOAT_EPSILON)
        results.push({
          check: `vars:${pointer}:deltaRange`,
          path: pointer,
          expected: [dMin ?? null, dMax ?? null],
          actual: delta,
          passed: numeric && okMin && okMax,
        })
      }
      if (Object.hasOwn(rule, 'deltaGt')) {
        results.push({ check: `vars:${pointer}:deltaGt`, path: pointer, expected: `> ${rule.deltaGt}`, actual: delta, passed: numeric && delta > rule.deltaGt })
      }
      if (Object.hasOwn(rule, 'deltaGte')) {
        results.push({ check: `vars:${pointer}:deltaGte`, path: pointer, expected: `>= ${rule.deltaGte}`, actual: delta, passed: numeric && delta >= rule.deltaGte - FLOAT_EPSILON })
      }
      if (Object.hasOwn(rule, 'deltaLt')) {
        results.push({ check: `vars:${pointer}:deltaLt`, path: pointer, expected: `< ${rule.deltaLt}`, actual: delta, passed: numeric && delta < rule.deltaLt })
      }
      if (Object.hasOwn(rule, 'deltaLte')) {
        results.push({ check: `vars:${pointer}:deltaLte`, path: pointer, expected: `<= ${rule.deltaLte}`, actual: delta, passed: numeric && delta <= rule.deltaLte + FLOAT_EPSILON })
      }
    }

    if (Object.hasOwn(rule, 'changed')) {
      const changed = !isDeepStrictEqual(beforeRead.value, actual) || beforeRead.exists !== afterRead.exists
      results.push({
        check: `vars:${pointer}:changed`,
        path: pointer,
        expected: Boolean(rule.changed),
        actual: changed,
        passed: changed === Boolean(rule.changed),
      })
    }

    if (rule.unchanged === true) {
      const unchanged = isDeepStrictEqual(beforeRead.value, actual) && beforeRead.exists === afterRead.exists
      results.push({
        check: `vars:${pointer}:unchanged`,
        path: pointer,
        expected: beforeRead.value,
        actual,
        passed: unchanged,
      })
    }
  }

  const allForbidden = [...normalized.forbidPaths, ...(Array.isArray(extraForbidPaths) ? extraForbidPaths : [])]
  for (const rawForbid of allForbidden) {
    const pattern = variablesPointer(normalizeStatPointer(rawForbid))
    const violations = diffs.filter(d => pathsOverlap(d.path, pattern))
    results.push({
      check: `vars:forbid:${pattern}`,
      path: pattern,
      expected: 'unchanged',
      actual: violations.length ? violations.map(v => `${v.path}: ${JSON.stringify(v.before)} -> ${JSON.stringify(v.after)}`) : 'unchanged',
      passed: violations.length === 0,
    })
  }

  if (normalized.validateLimits || ctxValidateLimits) {
    const limitErrors = validateStatDataAgainstLimits(cleanBefore, cleanAfter, limits)
    results.push({
      check: 'vars:limits',
      expected: 'valid',
      actual: limitErrors.length ? limitErrors : 'valid',
      passed: limitErrors.length === 0,
    })
  }

  if (normalized.validateSchema || ctxValidateSchema) {
    const effectiveSchema = schema || (isPlainObject(after?.schema) ? after.schema : null)
    const schemaErrors = effectiveSchema ? validateStatDataAgainstSchema(cleanAfter, effectiveSchema) : []
    results.push({
      check: 'vars:schema',
      expected: 'valid',
      actual: schemaErrors.length ? schemaErrors : 'valid',
      passed: schemaErrors.length === 0,
    })
  }

  return results
}

function messageVariablesOf(msg) {
  if (!msg || typeof msg !== 'object') return null
  const raw = msg.variables
  if (Array.isArray(raw)) {
    const swipeId = Math.max(0, Number(msg.swipeId ?? msg.swipe_id) || 0)
    const entry = raw[swipeId] ?? raw.find(item => isPlainObject(item) && isPlainObject(item.stat_data))
    return isPlainObject(entry) ? entry : null
  }
  return isPlainObject(raw) ? raw : null
}

/**
 * Extract per-turn MVU variable floors from a gameplay session state (chat + optional view).
 * Returns sorted array of { turn, messageIndex, swipeId, variables, statData, schema, receipt }.
 */
export function extractSessionVarFloors(chat = {}, view = null) {
  const floors = []
  const seenTurns = new Set()

  const chatMessages = Array.isArray(chat?.messages) ? chat.messages : []
  for (let i = 0; i < chatMessages.length; i++) {
    const msg = chatMessages[i]
    if (!msg || msg.role !== 'assistant' || msg.tavernHidden === true || msg.is_hidden === true || msg.hidden === true) continue
    const vars = messageVariablesOf(msg)
    if (!vars || !isPlainObject(vars.stat_data)) continue
    const turn = Number.isFinite(Number(msg.turn)) ? Number(msg.turn) : floors.length
    floors.push({
      turn,
      messageIndex: i,
      swipeId: Math.max(0, Number(msg.swipeId ?? msg.swipe_id) || 0),
      variables: vars,
      statData: stripMetaKeys(vars.stat_data),
      schema: isPlainObject(vars.schema) ? vars.schema : null,
      receipt: msg.mvu?.receipt || null,
    })
    seenTurns.add(turn)
  }

  const helper = view?.tavernHelper
  if (helper && Array.isArray(helper.messages)) {
    const turnMap = isPlainObject(helper.turnMessageIds) ? helper.turnMessageIds : {}
    const idToTurn = new Map()
    for (const [t, id] of Object.entries(turnMap)) {
      const numTurn = Number(t)
      const numId = Number(id)
      if (Number.isFinite(numTurn) && Number.isInteger(numId)) idToTurn.set(numId, numTurn)
    }
    for (let i = 0; i < helper.messages.length; i++) {
      const msg = helper.messages[i]
      if (!msg || msg.stub || msg.role !== 'assistant' || msg.is_hidden === true) continue
      const vars = messageVariablesOf(msg)
      if (!vars || !isPlainObject(vars.stat_data)) continue
      const turn = idToTurn.has(i) ? idToTurn.get(i) : (Number.isFinite(Number(msg.turn)) ? Number(msg.turn) : i)
      if (seenTurns.has(turn)) continue
      floors.push({
        turn,
        messageIndex: i,
        swipeId: Math.max(0, Number(msg.swipe_id ?? msg.swipeId) || 0),
        variables: vars,
        statData: stripMetaKeys(vars.stat_data),
        schema: isPlainObject(vars.schema) ? vars.schema : null,
        receipt: null,
      })
      seenTurns.add(turn)
    }
  }

  if (floors.length === 0 && isPlainObject(chat?.variables) && isPlainObject(chat.variables.stat_data)) {
    const latestTurn = chatMessages.filter(m => m?.role === 'assistant').reduce((max, m) => Math.max(max, Number(m.turn) || 0), 0)
    floors.push({
      turn: latestTurn,
      messageIndex: -1,
      swipeId: 0,
      variables: chat.variables,
      statData: stripMetaKeys(chat.variables.stat_data),
      schema: isPlainObject(chat.variables.schema) ? chat.variables.schema : null,
      receipt: null,
    })
  }

  floors.sort((a, b) => a.turn - b.turn || a.messageIndex - b.messageIndex)
  return floors
}
