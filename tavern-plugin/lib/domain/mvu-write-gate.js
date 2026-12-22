import { clampToLimit, describeMvuLimits, limitFailuresAt, limitsAt, parseMeter } from './mvu-limits.js'
import { isDeltaOnlyPath, isProtectedMixedContainer, normalizeMvuClassification } from './mvu-classification.js'

// The one check every write of MVU variables (stat_data) passes before it is saved:
// path → owner → type, range and integer (the card's $meta.limits) → the rules' relations (a mod's constraints). Only the
// values a write changed are checked, plus what the rules say depends on them. The gate reads; each write site saves.
//
// source: settlement (the background model) | rules (rule tool results) | panel | widget | script | plugin | opening | migration.
// Rule-owned paths: settlement drops them before it writes (mvu-background-settlement.js); script, widget and plugin are
// refused there; rules, panel, opening and migration may write them, through the same checks.

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right)
export const encodePointerSegment = segment => String(segment).replaceAll('~', '~0').replaceAll('/', '~1')
const OWNER_REFUSED = new Set(['script', 'widget', 'plugin'])

export function pointerSegments(pointer) {
  return String(pointer).split('/').slice(1).map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
}

/** An operation path as an absolute variables pointer (/stat_data/...; older relative paths are under stat_data). */
export function variablesPointer(pointer) {
  const segments = pointerSegments(pointer)
  return '/' + (segments[0] === 'stat_data' ? segments : ['stat_data', ...segments]).map(encodePointerSegment).join('/')
}

// A segment "*" in an owned path stands for any one name (a rules variable each party member keeps, /特工表/*/资质保证).
export function pathsOverlap(left, right) {
  if (left === right || left.startsWith(right + '/') || right.startsWith(left + '/')) return true
  if (!right.includes('/*')) return false
  const a = left.split('/'), b = right.split('/')
  return a.slice(0, Math.min(a.length, b.length)).every((segment, index) => b[index] === '*' || b[index] === segment)
}

/** The pointers one JSON Patch operation touches (a move both ends; an append to a list the list). */
export function operationPointers(operation) {
  if (operation.op === 'move') return [variablesPointer(operation.from), variablesPointer(operation.path)]
  const target = variablesPointer(operation.path)
  if ((operation.op === 'insert' || operation.op === 'add') && target.endsWith('/-')) return [target.slice(0, -2)]
  return [target]
}

// Every changed leaf of stat_data, in full (never truncated: a check that stops early lets the rest through). A value
// that appears or disappears with a whole object is walked into, so a new member's fields are checked too.
const container = value => object(value) || Array.isArray(value)
function changedLeaves(before, after, segments = [], out = []) {
  if (before === after || (Object.is(before, after))) return out
  const bCont = container(before), aCont = container(after)
  const walk = (bCont || before === undefined) && (aCont || after === undefined)
    && !(bCont && aCont && Array.isArray(before) !== Array.isArray(after))
  if (!walk) {
    // Only compare primitive JSON equality (handles NaN/Infinity -> null, -0 === +0 already caught above).
    if (!bCont && !aCont && JSON.stringify(before) === JSON.stringify(after)) return out
    out.push({ segments: segments.slice(), before, after })
    return out
  }
  if (Array.isArray(before) || Array.isArray(after)) {
    const bArr = Array.isArray(before) ? before : []
    const aArr = Array.isArray(after) ? after : []
    const len = Math.max(bArr.length, aArr.length)
    for (let i = 0; i < len; i++) {
      segments.push(String(i))
      changedLeaves(bArr[i], aArr[i], segments, out)
      segments.pop()
    }
    return out
  }
  if (before) {
    for (const key in before) {
      if (key === '$meta' || !Object.hasOwn(before, key)) continue
      segments.push(key)
      changedLeaves(before[key], after ? after[key] : undefined, segments, out)
      segments.pop()
    }
  }
  if (after) {
    for (const key in after) {
      if (key === '$meta' || !Object.hasOwn(after, key) || (before && Object.hasOwn(before, key))) continue
      segments.push(key)
      changedLeaves(undefined, after[key], segments, out)
      segments.pop()
    }
  }
  return out
}

const pointerOf = segments => '/stat_data/' + segments.map(encodePointerSegment).join('/')

function valueAt(root, segments) {
  let node = root
  for (const key of segments) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, key)) return undefined
    node = node[key]
  }
  return node
}

/** Array insertions and removals can shift any sibling, including nested paths. A move can shift both arrays. */
function shiftedArrayPointers(operation, before, after) {
  if (operation.op === 'replace' || operation.op === 'delta') return []
  const targets = operation.op === 'move' ? [operation.from, operation.path] : [operation.path]
  return targets.map(target => {
    const pointer = variablesPointer(target)
    return pointer.slice(0, pointer.lastIndexOf('/'))
  }).filter(parent => {
    const keys = pointerSegments(parent)
    return Array.isArray(valueAt(before, keys)) || Array.isArray(valueAt(after, keys))
  })
}

function setAt(root, segments, value) {
  let node = root
  for (const key of segments.slice(0, -1)) node = node[key]
  node[segments.at(-1)] = value
}

// Dependent operations stay in one segment, in submission order, so a retry cannot replay only part of the sequence.
export function segmentMvuOperations(operations, before, after) {
  const parent = operations.map((_operation, index) => index)
  const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]))
  const shifts = operations.map(operation => shiftedArrayPointers(operation, before, after))
  const pointers = operations.map((operation, index) => [...operationPointers(operation), ...shifts[index]])
  for (let i = 0; i < operations.length; i++) for (let j = i + 1; j < operations.length; j++) {
    if (pointers[i].some(left => pointers[j].some(right => pathsOverlap(left, right)))) parent[find(j)] = find(i)
  }
  const groups = new Map()
  operations.forEach((operation, index) => {
    const root = find(index)
    if (!groups.has(root)) groups.set(root, { id: 'segment-' + (groups.size + 1), operations: [], pointers: [], failures: [] })
    const group = groups.get(root)
    group.operations.push(operation)
    group.pointers.push(...pointers[index])
  })
  return [...groups.values()]
}

/** One gate per card: its limits, the rule-owned paths, optional variable classification and a mod's constraints ({ check, settle?, describe? }). */
export function createMvuWriteGate({ limits = [], ownedPaths = [], constraints = null, classification = null } = {}) {
  const owned = ownedPaths.map(variablesPointer)
  const isOwned = pointer => owned.some(path => pathsOverlap(pointer, path))
  const normalizedClassification = normalizeMvuClassification(classification)

  /**
   * Check co-managed write contracts on background settlement operations before applying them:
   * - Protected mixed container: reject whole-object replace/remove/move on containers with Code-only subpaths.
   * - Delta-only co-managed path: reject absolute replace (must use op: "delta").
   */
  function checkOperationContracts(operations = [], { source = 'settlement', before, after } = {}) {
    const segments = segmentMvuOperations(operations, before, after)
    if (source !== 'settlement' || !normalizedClassification || !Array.isArray(operations) || !operations.length) {
      return { failures: [], segments }
    }
    const failures = []
    for (const operation of operations) {
      const segment = segments.find(item => item.operations.includes(operation))
      const pointers = operationPointers(operation)
      let rejected = false
      for (const pointer of pointers) {
        if (['replace', 'remove', 'move'].includes(operation.op) && isProtectedMixedContainer(normalizedClassification, pointer)) {
          const row = {
            operation: operation.op,
            path: pointer,
            rule: 'code-container-split',
            allowed: '容器内包含程序管理的子字段，请改为提交具体子路径（如 ' + pointer + '/子字段），禁止整对象 ' + operation.op,
            message: pointer + ' 包含程序管理的子字段，禁止整对象 ' + operation.op + '；请改为提交需要修改的具体子路径',
            ...(segment ? { segment: segment.id } : {})
          }
          failures.push(row)
          segment?.failures.push(row)
          rejected = true
          break
        }
        if (operation.op === 'replace' && isDeltaOnlyPath(normalizedClassification, pointer)) {
          const row = {
            operation: operation.op,
            path: pointer,
            rule: 'delta-only',
            allowed: '该字段由程序与剧情共同增减，仅接受 op="delta" 提交本轮净变化量，禁止用 replace 提交绝对值',
            message: pointer + ' 由程序与剧情共同增减（deltaOnly），禁止用 replace 提交绝对值；请改用 op="delta" 提交本轮剧情净变化量',
            ...(segment ? { segment: segment.id } : {})
          }
          failures.push(row)
          segment?.failures.push(row)
          rejected = true
          break
        }
      }
      if (rejected) continue
    }
    return { failures, segments }
  }

  /**
   * before/after: variables ({ stat_data }). operations: the submitted operations, ruleOperations: the rule tools' (one
   * segment, settlement only). Returns the changed pointers, the failures (each with its segment), the segments, what
   * changed outside every operation (side: its limit breaks are warnings: nobody here can fix a card script's writes),
   * and for the host's own writes the state with the clamp limits applied (corrected) and what was clamped.
   */
  function check({ source, before, after: written, operations = [], ruleOperations = [] }) {
    const beforeData = object(before?.stat_data) ? before.stat_data : {}
    // A host write the rules did not make: the rules' derived values and caps are worked out again as an action leaves
    // them (constraints.settle), and that is what is checked and saved. The background's writes are settled by its run;
    // a script, widget or plugin may not write those paths at all.
    const settled = source !== 'settlement' && !OWNER_REFUSED.has(source) && constraints?.settle && object(written?.stat_data) ? constraints.settle(written.stat_data) : written?.stat_data
    const after = settled === written?.stat_data ? written : { ...written, stat_data: settled }
    const afterData = object(after?.stat_data) ? after.stat_data : {}
    const leaves = changedLeaves(beforeData, afterData)
    const segments = segmentMvuOperations(operations, before, after)
    const rules = ruleOperations.length ? { id: 'rules', operations: ruleOperations, pointers: ruleOperations.flatMap(operationPointers), failures: [] } : null
    const side = { id: 'side', operations: [], pointers: [], failures: [], warnings: [] }
    const owner = pointer => (rules && rules.pointers.some(item => pathsOverlap(pointer, item)) ? rules : null)
      || segments.find(segment => segment.pointers.some(item => pathsOverlap(pointer, item))) || (operations.length || rules ? side : null)
    const failures = [], clamped = []
    let corrected = null
    const fail = (pointer, failure) => {
      const segment = owner(pointer)
      const row = { path: pointer, ...failure, ...(segment ? { segment: segment.id } : {}) }
      if (segment === side && source === 'settlement') { side.warnings.push(row); return }
      failures.push(row)
      segment?.failures.push(row)
    }
    for (const leaf of leaves) {
      const pointer = pointerOf(leaf.segments)
      if (OWNER_REFUSED.has(source) && isOwned(pointer)) {
        fail(pointer, { rule: 'owner', current: leaf.before, value: leaf.after, allowed: '只能经规则动作改', message: pointer + ' 归规则管，只能经规则动作改' })
        continue
      }
      if (leaf.after === undefined) continue
      for (const broken of limitFailuresAt(limits, leaf.segments, leaf.after, leaf.before)) {
        const into = source === 'settlement' ? undefined : clampToLimit(broken.limit, leaf.after, leaf.before)
        if (into !== undefined) {
          corrected ??= structuredClone(after)
          setAt(corrected.stat_data, leaf.segments, into)
          clamped.push({ path: pointer, from: leaf.after, to: into })
          continue
        }
        fail(pointer, { rule: broken.rule, current: leaf.before, value: leaf.after, allowed: broken.allowed, message: broken.message })
        break
      }
    }
    if (source === 'settlement' && normalizedClassification && operations.length) {
      const contracts = checkOperationContracts(operations, { source, before, after })
      for (const failure of contracts.failures) {
        const segment = segments.find(item => item.pointers.some(pointer => pathsOverlap(failure.path, pointer)))
        const row = { ...failure, ...(segment ? { segment: segment.id } : {}) }
        failures.push(row)
        segment?.failures.push(row)
      }
    }
    const changed = leaves.map(leaf => pointerOf(leaf.segments))
    if (constraints && changed.length) {
      for (const failure of constraints.check({ before: beforeData, after: (corrected || after)?.stat_data || {}, changed, source }) || []) fail(failure.path, failure)
    }
    if (after !== written) for (const leaf of changedLeaves(written.stat_data, after.stat_data)) clamped.push({ path: pointerOf(leaf.segments), from: leaf.before, to: leaf.after })
    return { changed, failures, segments: [...(rules ? [rules] : []), ...segments, side], side, corrected: corrected || after, clamped }
  }

  /**
   * Before the background's operations run: a delta on a "current/cap" meter becomes the replace it computes (official
   * MVU cannot add to text), and a value a clamp limit names is brought into range. The numbers are the host's.
   */
  function prepare(operations, variables) {
    const baseline = object(variables?.stat_data) ? variables.stat_data : {}
    const draft = structuredClone(baseline)
    const pointers = operations.map(operation => operation.op === 'move' ? operationPointers(operation) : [variablesPointer(operation.path)])
    const clamped = [], unchanged = new Set()
    const clampLeaves = (segments, value, index) => {
      if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === '$meta' ? item : clampLeaves([...segments, key], item, index)]))
      const rules = limitsAt(limits, segments)
      const path = pointerOf(segments)
      // A later write can offset this one. Apply a maxStep rule only to the final write,
      // with the start of the turn as its baseline.
      const finalStep = rules.some(limit => limit.maxStep !== undefined)
        && !pointers.some((targets, later) => later > index && targets.some(target => path === target || path.startsWith(target + '/')))
      const before = finalStep ? valueAt(baseline, segments) : undefined
      let prepared = value
      for (const limit of rules) {
        const into = clampToLimit(limit, prepared, before)
        if (into !== undefined) prepared = into
      }
      if (!sameValue(prepared, value)) clamped.push({ path, from: value, to: prepared })
      if (typeof before === 'number' && prepared === before) unchanged.add(path)
      return prepared
    }
    const prepared = operations.map((operation, index) => {
      if (!['replace', 'delta', 'insert', 'add'].includes(operation.op)) return operation
      const segments = pointerSegments(variablesPointer(operation.path)).slice(1)
      if (segments.at(-1) === '-') return { ...operation, value: clampLeaves(segments, operation.value, index) }
      let next = operation
      if (operation.op === 'delta') {
        const current = valueAt(draft, segments)
        const rules = limitsAt(limits, segments)
        const meterLimit = rules.find(limit => limit.meter)
        const meter = meterLimit ? parseMeter(current) : null
        if (meter) next = { op: 'replace', path: operation.path, value: (meter.current + operation.value) + '/' + meter.cap }
        else {
          if (typeof current !== 'number') return operation
          const sum = current + operation.value
          // Official MVU rounds numeric deltas to 12 significant digits after each operation.
          const value = rules.some(limit => limit.maxStep !== undefined) ? Number(sum.toPrecision(12)) : sum
          const into = clampLeaves(segments, value, index)
          setAt(draft, segments, into)
          return sameValue(into, value) ? operation : { op: 'replace', path: operation.path, value: into }
        }
      }
      next = { ...next, value: clampLeaves(segments, next.value, index) }
      if (segments.length && container(valueAt(draft, segments.slice(0, -1)))) setAt(draft, segments, structuredClone(next.value))
      return next
    })
    return { operations: prepared, clamped, unchanged }
  }

  function describe() {
    return [describeMvuLimits(limits, normalizedClassification), ...(constraints?.describe?.() || [])].filter(Boolean).join('\n')
  }

  return Object.freeze({ check, checkOperationContracts, prepare, describe, owned: Object.freeze([...owned]) })
}

/**
 * A host write of whole variables (panel, page script, plugin, opening, widget, migration): all or nothing. Returns the
 * variables to save (with the clamp limits applied) and what was clamped; a write that breaks a rule throws one error
 * naming every broken value (code DSH_MVU_WRITE_REJECTED, failures on it), so nothing of it is saved.
 */
export function admitMvuWrite(gate, { source, before, after }) {
  if (!gate || !object(after?.stat_data)) return { variables: after, clamped: [] }
  const checked = gate.check({ source, before, after })
  if (checked.failures.length) {
    const lines = checked.failures.slice(0, 8).map(failure => failure.message || (failure.path + '：' + (failure.allowed || '不允许')))
    const more = checked.failures.length > lines.length ? '；另有 ' + (checked.failures.length - lines.length) + ' 处' : ''
    throw Object.assign(new Error('变量没有保存：' + lines.join('；') + more), {
      code: 'DSH_MVU_WRITE_REJECTED', source, failures: checked.failures.map(({ segment: _segment, ...failure }) => failure) })
  }
  return { variables: checked.corrected, clamped: checked.clamped }
}
