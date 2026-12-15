import { parse as parseYaml } from 'yaml'
import { filterLimitsForSettlement } from './mvu-classification.js'

// Value limits for MVU variables, declared where the card already describes its variables' structure: an object's
// `$meta` in the initial values (next to extensible / required / template) may carry `limits`, keyed by a path relative
// to that object (segments split by `/`, `*` for every child, `~1` for a `/` inside a name) with
// { min?, max?, values?, integer?, meter?, cap?, maxStep?, clamp? }:
//   "机构": { "混沌": 0, "$meta": { "limits": { "混沌": { "min": 0, "integer": true } } } }
//   "已标": { "职能": 0, "$meta": { "limits": { "*": { "min": 0, "max": 30 } } } }
//   "队伍": { "$meta": { "limits": { "*/生命": { "meter": true, "max": 999 }, "*/好感": { "min": 0, "max": 100, "clamp": true } } } }
// meter: the value is one text "current/cap" of integers with current <= cap; min bounds the current (default 0), cap
// fixes the cap, max bounds a cap that may change. maxStep bounds the absolute net change of a number in one turn.
// clamp: a value out of range is brought back into it instead of
// rejected (values and integer are never clamped). Official MVU keeps only the $meta fields it knows when it builds
// variables.schema, so the limits are read from the card's initial values. The write gate (mvu-write-gate.js) checks
// every changed value against them. Checked once when the card is written (the card check); reads keep only
// well-formed rules.

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const encode = segment => String(segment).replace(/~/g, '~0').replace(/\//g, '~1')
const decode = segment => segment.replace(/~1/g, '/').replace(/~0/g, '~')
const METER = /^(-?\d+)\/(-?\d+)$/

/** A "current/cap" meter text as integers, or null when it is not one. */
export function parseMeter(value) {
  const match = typeof value === 'string' ? METER.exec(value) : null
  return match ? { current: Number(match[1]), cap: Number(match[2]) } : null
}

function normalizeRule(rule, path, error) {
  if (!object(rule)) { error(path, '取值范围必须是对象，如 { "min": 0, "max": 30 } 或 { "values": [0, 1, 2] }'); return null }
  const out = {}
  if (rule.maxStep !== undefined) {
    if (typeof rule.maxStep !== 'number' || !Number.isFinite(rule.maxStep) || rule.maxStep < 0) { error(path + '/maxStep', 'maxStep 必须是非负有限数字'); return null }
    out.maxStep = rule.maxStep
  }
  for (const key of ['min', 'max', 'cap']) {
    if (rule[key] === undefined) continue
    if (typeof rule[key] !== 'number' || !Number.isFinite(rule[key])) { error(path + '/' + key, key + ' 必须是有限数字'); return null }
    out[key] = rule[key]
  }
  for (const key of ['integer', 'meter', 'clamp']) {
    if (rule[key] === undefined) continue
    if (typeof rule[key] !== 'boolean') { error(path + '/' + key, key + ' 必须是 true 或 false'); return null }
    if (rule[key]) out[key] = true
  }
  if (rule.values !== undefined) {
    if (!Array.isArray(rule.values) || !rule.values.length || rule.values.some(value => value === null || typeof value === 'object')) {
      error(path + '/values', 'values 必须是非空数组，元素是数字、文本或布尔值'); return null
    }
    out.values = [...rule.values]
  }
  if (out.meter) {
    if (out.values) { error(path, '「当前/上限」（meter）不能写 values'); return null }
    if (out.maxStep !== undefined) { error(path, '「当前/上限」（meter）不能写 maxStep'); return null }
    if (out.cap !== undefined && (!Number.isInteger(out.cap) || out.cap < 0)) { error(path + '/cap', 'cap 必须是非负整数'); return null }
    if (out.cap !== undefined && out.max !== undefined) { error(path, 'cap 固定了上限，不要再写 max'); return null }
    delete out.integer
  } else if (out.cap !== undefined) { error(path + '/cap', 'cap 只用于「当前/上限」（写 "meter": true）'); return null }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) { error(path, 'min 不能大于 max'); return null }
  if (out.clamp && out.min === undefined && out.max === undefined && out.maxStep === undefined && !out.meter) { error(path, 'clamp 要配 min、max 或 maxStep（values 不能收回）'); return null }
  if (!['min', 'max', 'values', 'integer', 'meter', 'maxStep'].some(key => out[key] !== undefined)) { error(path, '至少写 min、max、values、integer、meter、maxStep 中的一项'); return null }
  return out
}

/** The limits in one initial-values object: { errors, normalized: [{ path, segments, ...rule }] | null }. */
export function validateMvuLimits(state, prefix = '') {
  const errors = [], normalized = []
  const error = (path, message) => errors.push({ path, message })
  function walk(node, segments) {
    if (!object(node)) return
    const limits = object(node.$meta) ? node.$meta.limits : undefined
    const at = prefix + segments.map(segment => '/' + encode(segment)).join('') + '/$meta/limits'
    if (limits !== undefined && !object(limits)) error(at, 'limits 必须是「子项路径 → 取值范围」的对象，子项名可以写 * 表示每一项，多层用 / 连接（如 */生命）')
    else if (limits) {
      for (const [key, rule] of Object.entries(limits)) {
        const relative = key.split('/').map(decode)
        if (relative.some(segment => segment === '' || segment === '$meta')) { error(at + '/' + encode(key), '子项路径的每一段要是名字或 *'); continue }
        // Only the named segments before the first * have to exist: children added during play are not in the initial values.
        let reached = node, missing = null
        for (const segment of relative) {
          if (segment === '*') break
          if (!object(reached) || !Object.hasOwn(reached, segment)) { missing = segment; break }
          reached = reached[segment]
        }
        if (missing !== null) { error(at + '/' + encode(key), '这一层没有「' + missing + '」这一项（写 * 表示每一项）'); continue }
        const limit = normalizeRule(rule, at + '/' + encode(key), error)
        if (limit) normalized.push({ path: '/' + [...segments, ...relative].map(encode).join('/'), segments: [...segments, ...relative], ...limit })
      }
    }
    for (const [key, child] of Object.entries(node)) if (key !== '$meta') walk(child, [...segments, key])
  }
  walk(state, [])
  return { errors, normalized: normalized.length ? normalized : null }
}

/** The initial values that break their own limits (the card check: a card must start inside them). */
export function initialMvuLimitViolations(state, limits, prefix = '') {
  return (limits || []).flatMap(limit => matches(state, limit.segments)
    .filter(({ value }) => violation(limit, value))
    .map(({ path, value }) => ({ path: prefix + '/' + path.map(encode).join('/'), message: '初值 ' + JSON.stringify(value) + ' 不满足自己的范围：' + allowed(limit) })))
}

// The card's initial values: the first opening's <initvar>, else its [initvar] worldbook entries (JSON or YAML).
// A source that is a template (EJS) is not read: its structure is only known once rendered (the card check says so).
function initialValues(data) {
  const block = /<initvar>([\s\S]*?)<\/initvar>/i.exec(String(data?.first_mes || ''))
  const entries = Array.isArray(data?.character_book?.entries) ? data.character_book.entries : []
  const sources = block ? [block[1]] : entries.filter(entry => /^\s*\[initvar\]/i.test(String(entry?.comment || entry?.name || ''))).map(entry => String(entry.content || ''))
  let state = {}
  for (const source of sources) {
    let text = source.trim()
    text = text.replace(/^\s*```[^\n]*\r?\n([\s\S]*?)\r?\n```\s*$/, '$1').trim()
    const tagged = /^\s*<initvar\b[^>]*>([\s\S]*?)<\/initvar>\s*$/i.exec(text)
    if (tagged) text = tagged[1].trim()
    text = text.replace(/^\s*```[^\n]*\r?\n([\s\S]*?)\r?\n```\s*$/, '$1').trim()
    if (!text || text.includes('<%')) continue
    try { const parsed = parseYaml(text, { maxAliasCount: 50 }); if (object(parsed)) state = { ...state, ...parsed } } catch { /* the card check reports it */ }
  }
  return state
}

/** The limits a card declares in its initial values (card data or a v2/v3 wrapper); null when none. */
export function cardMvuLimits(card) {
  const data = object(card?.data) && (card.spec === 'chara_card_v2' || card.spec === 'chara_card_v3') ? card.data : card
  return validateMvuLimits(initialValues(data)).normalized
}

/** What a limit allows, in words. */
export function allowed(limit) {
  if (limit.meter) {
    const parts = ['写成 "当前/上限"（两边整数，当前不超过上限，如 "2/3"）']
    if (limit.cap !== undefined) parts.push('上限固定是 ' + limit.cap)
    else if (limit.max !== undefined) parts.push('上限不超过 ' + limit.max)
    parts.push('当前不小于 ' + (limit.min ?? 0))
    return parts.join('，')
  }
  const parts = []
  if (limit.values) parts.push('只能是 ' + limit.values.map(value => JSON.stringify(value)).join('、') + ' 之一')
  if (limit.integer) parts.push('是整数')
  if (limit.min !== undefined && limit.max !== undefined) parts.push('应在 ' + limit.min + ' 到 ' + limit.max + ' 之间')
  else if (limit.min !== undefined) parts.push('应不小于 ' + limit.min)
  else if (limit.max !== undefined) parts.push('应不大于 ' + limit.max)
  if (limit.maxStep !== undefined) parts.push('单轮净变化绝对值不超过 ' + limit.maxStep)
  return parts.join('，')
}

function describeLimitRule(limit) {
  return allowed(limit)
    + (limit.meter ? '；增减当前用 op="delta" 传整数（如 -1），不要自己拼字符串；只有改上限或两边一起改时才用 replace 写 "当前/上限"' : '')
    + (limit.clamp ? '；超出时自动按边界收回' : '')
}

/** One line per limit (merging sibling paths with identical constraints) for the background prompt. */
export function describeMvuLimits(limits, classification = null) {
  const { limits: visibleLimits, hints } = classification
    ? filterLimitsForSettlement(limits, classification)
    : { limits: limits || [], hints: [] }
  if (!visibleLimits.length) return hints.join('\n')
  // Pass 1: merge sibling leaves sharing the same parent path and identical constraint text.
  const byParent = new Map()
  const parentGroups = []
  for (const limit of visibleLimits) {
    const desc = describeLimitRule(limit)
    const full = '/stat_data' + limit.path
    const slash = full.lastIndexOf('/')
    const parent = full.slice(0, slash)
    const leaf = full.slice(slash + 1)
    const key = parent + '\0' + desc
    let group = byParent.get(key)
    if (!group) {
      group = { parent, leaves: [], desc }
      byParent.set(key, group)
      parentGroups.push(group)
    }
    if (!group.leaves.includes(leaf)) group.leaves.push(leaf)
  }
  const pass1 = parentGroups.map(group => ({
    parent: group.parent,
    tail: group.leaves.length > 1 ? '{' + group.leaves.join(', ') + '}' : group.leaves[0],
    desc: group.desc
  }))
  // Pass 2: merge sibling parent segments sharing the same grandparent, tail, and constraint text.
  const byGrandparent = new Map()
  const finalGroups = []
  for (const item of pass1) {
    const slash = item.parent.lastIndexOf('/')
    const canFold = slash > '/stat_data'.length - 1 && item.parent !== '/stat_data'
    const grandparent = canFold ? item.parent.slice(0, slash) : ''
    const middle = canFold ? item.parent.slice(slash + 1) : ''
    const key = canFold ? grandparent + '\0' + item.tail + '\0' + item.desc : Symbol()
    let group = canFold ? byGrandparent.get(key) : null
    if (!group) {
      group = canFold
        ? { canFold: true, grandparent, middles: [middle], tail: item.tail, desc: item.desc }
        : { canFold: false, path: item.parent + '/' + item.tail, desc: item.desc }
      if (canFold) byGrandparent.set(key, group)
      finalGroups.push(group)
    } else if (!group.middles.includes(middle)) {
      group.middles.push(middle)
    }
  }
  const lines = finalGroups.map(group => {
    const path = group.canFold
      ? group.grandparent + '/' + (group.middles.length > 1 ? '{' + group.middles.join(', ') + '}' : group.middles[0]) + '/' + group.tail
      : group.path
    return path + '：' + group.desc
  })
  return [...lines, ...hints].join('\n')
}

// The reason a value breaks a limit, or '' when it does not.
function violation(limit, value) {
  if (limit.meter) {
    const meter = parseMeter(value)
    if (!meter) return 'type'
    if (meter.current > meter.cap || meter.current < (limit.min ?? 0)) return 'range'
    if (limit.cap !== undefined ? meter.cap !== limit.cap : limit.max !== undefined && meter.cap > limit.max) return 'range'
    return ''
  }
  if (limit.values && !limit.values.some(item => item === value)) return 'range'
  if ((limit.min !== undefined || limit.max !== undefined || limit.integer || limit.maxStep !== undefined) && (typeof value !== 'number' || !Number.isFinite(value))) return 'type'
  if (limit.integer && !Number.isInteger(value)) return 'type'
  if ((limit.min !== undefined && value < limit.min) || (limit.max !== undefined && value > limit.max)) return 'range'
  return ''
}

/** The value a clamp limit brings `value` back to, or undefined when it cannot (a value of the wrong form, a listed value). */
export function clampToLimit(limit, value, before) {
  if (!limit.clamp) return undefined
  const into = (number, low, high) => Math.min(high ?? Infinity, Math.max(low ?? -Infinity, number))
  if (limit.meter) {
    const meter = parseMeter(value)
    if (!meter) return undefined
    const cap = limit.cap ?? into(meter.cap, 0, limit.max)
    return into(meter.current, limit.min ?? 0, cap) + '/' + cap
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || limit.values || (limit.integer && !Number.isInteger(value))) return undefined
  let low = limit.min ?? -Infinity
  let high = limit.max ?? Infinity
  if (limit.maxStep !== undefined && typeof before === 'number' && Number.isFinite(before)) {
    low = Math.max(low, before - limit.maxStep)
    high = Math.min(high, before + limit.maxStep)
  }
  if (limit.integer) {
    if (Number.isFinite(low)) low = Math.ceil(low)
    if (Number.isFinite(high)) high = Math.floor(high)
  }
  return low <= high ? into(value, low, high) : undefined
}

// Every concrete path under `node` the pattern names, with its value.
function matches(node, segments, path = []) {
  if (!segments.length) return [{ path, value: node }]
  if (!object(node) && !Array.isArray(node)) return []
  const [head, ...rest] = segments
  const keys = head === '*' ? Object.keys(node).filter(key => !key.startsWith('$')) : Object.hasOwn(node, head) ? [head] : []
  return keys.flatMap(key => matches(node[key], rest, [...path, key]))
}

/** The limits that name one concrete stat_data path (segments). */
export function limitsAt(limits, segments) {
  return (limits || []).filter(limit => limit.segments.length === segments.length
    && limit.segments.every((segment, index) => segment === '*' ? !String(segments[index]).startsWith('$') : segment === segments[index]))
}

/** Why a value at a concrete path breaks the limits naming it: [{ limit, rule: 'type'|'range', allowed, message }]. */
export function limitFailuresAt(limits, segments, value, before) {
  const pointer = '/stat_data/' + segments.map(encode).join('/')
  return limitsAt(limits, segments).flatMap(limit => {
    const typeOrRange = violation(limit, value)
    // Newly created dynamic keys (before === undefined) have no baseline yet, so maxStep only applies once a prior number exists.
    const exceedsStep = !typeOrRange && limit.maxStep !== undefined && typeof before === 'number' && Number.isFinite(before)
      && typeof value === 'number' && Number.isFinite(value) && Math.abs(value - before) - limit.maxStep > 1e-9
    const rule = typeOrRange || (exceedsStep ? 'range' : '')
    return rule ? [{ limit, rule, allowed: allowed(limit), message: pointer + ' ' + allowed(limit) + '；这批操作执行后是 ' + JSON.stringify(value)
      + (before === undefined ? '' : '（执行前 ' + JSON.stringify(before) + '）') + '。请按正文和当前值重新核对这一项，提交范围内的结果' }] : []
  })
}
