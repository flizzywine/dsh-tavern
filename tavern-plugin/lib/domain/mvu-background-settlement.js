import { generateSchema } from './mvu-schema.generated.js'
import { promptSection } from './prompt-section.js'
import { openingSettlementContext } from './settlement-turn.js'
import { keyForms } from './encoded-keys.js'
import { createBackgroundTaskFrame } from './agent-input-frame.js'
import { variableDiagnosticSummary } from './mvu-diagnostics.js'
import { normalizeBackgroundTasks } from './tavern-settings.js'
import { resolveRuntimeMacroText } from './runtime-content-projection.js'
import { createMvuWriteGate, operationPointers, pathsOverlap, pointerSegments, segmentMvuOperations, variablesPointer } from './mvu-write-gate.js'
import { clampMvuSubmissionOperationsWithReport } from './narrative-damper.js'
import { formatSettlementDebugDirective, normalizeDebugDirective } from './debug-prefix.js'
import {
  createSeededRandom,
  getHybridMode,
  isCodeOwnedPath,
  normalizeMvuClassification,
  pruneSchemaForSettlement,
  pruneVariablesForSettlement
} from './mvu-classification.js'
import { compileMergedMvuDerivedGraph, extractDerivedOnlyClassification, mergeDerivedAutoClassification } from './mvu-derived-graph.js'
import { isMvuPathRevealed, normalizeMvuVisibility } from './mvu-visibility.js'

// Prompt prose source. Keys are stable; interpolation arguments are data.
export const PROMPT_PROSE = Object.freeze({
  p001: "Variable schema:",
  p002: "Card variable update rules:",
  p003: "Current variable snapshot:",
  p004: "Card Helper handoff for this turn:",
  p005: "Data and requests from the card's scripts before this turn's story. Confirmed character-creation settings and explicit variable-initialization requests may initialize this turn; other story intentions and choice actions yield to facts the story has shown. Obey read-only variable rules; leave script-derived fields to the scripts.",
  p006: "Player Guide (ongoing):",
  p007: "The player's standing requests for this game. Follow what they say about variable direction, numeric scale and state changes, but create no events the story hasn't shown.",
  p008: "Guidance for this re-settlement (this run only):",
  p011: "Use facts confirmed in this turn's story and explicit initialization facts from its opening setup or Card Helper handoff. Ignore older turns, hidden reasoning and unrealized events, intentions and choices. If this turn's story is a model refusal, error notice, or contains no new narrative facts, submit an empty operations list immediately and ignore prose-writing length or format instructions.",
  p016: "Call mvu_submit_update with this turn's variable changes or an empty operations list.",
  p017: "If a number is uncertain, a reasonable value is enough; exactness isn't required."
})


export const MVU_SUBMIT_UPDATE_TOOL_NAME = 'mvu_submit_update'

// Keep the provider-facing schema flat: some OpenAI-compatible gateways narrow
// arbitrary JSON unions to a single primitive type. Decode values at our boundary.
const operationSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    op: { type: 'string', enum: ['replace', 'insert', 'add', 'delta', 'remove', 'move'] },
    path: { type: 'string' },
    valueJson: { type: 'string', description: 'replace/insert/add/delta 必填：实际值的 JSON 编码字符串。例如数字写 "999995"，布尔写 "false"，对象写 "{\\"名称\\":\\"长剑\\"}"，文本值须包含 JSON 双引号（如 "\\"城市街道\\""）。delta 必须编码有限数字。remove/move 不需要此字段。' },
    from: { type: 'string', description: '仅 move 必填：来源绝对路径。' }
  },
  required: ['op', 'path']
}

// The submission keeps its own attempts (maxAttempts) outside the round's lookup budget: rule queries that ran the budget
// out never lock out the one call that saves the variables.
export const MVU_SUBMIT_UPDATE_TOOL = Object.freeze({
  name: MVU_SUBMIT_UPDATE_TOOL_NAME,
  countsTowardLimit: false,
  description: [
    '提交本轮正文确认的变量变化，以返回的实际执行校验结果为准。变量通过本工具提交，不在回复中输出 XML 变量协议；人物卡中的变量含义、更新条件和校验规则仍须遵守。',
    '所有写入值使用 valueJson 提交 JSON 编码字符串，不使用 value；对象必须编码完整对象，数字不能用布尔值代替。',
    '最多提交三次。若 ok=false 且 segmented=true：kept 中的改动会随补交一起执行，请按 rejected 的顺序重交修正后的改动（对照 current、allowed、reason），放弃它们就提交空 operations。',
    '若 ok=false、retryable=true 且没有 segmented：整批修改未保存，读取 error、failures 和 runtimeDiagnostics，根据 currentVariables 与变量结构修正完整 operations 后重试；这时提交空 operations 等于放弃这些变化，所以先修好失败项再提交。不要原样反复提交。',
    '返回 ok=true 或 retryable=false 后停止调用本工具，不能重复执行已成功的变量更新，也不能绕过人物卡校验。'
  ].join('\n'),
  parameters: Object.freeze({
    type: 'object',
    additionalProperties: false,
    properties: {
      operations: {
        type: 'array',
        description: '官方 MVU JSON Patch 方言。path/from 使用完整变量快照中的绝对路径（例如 /stat_data/角色/好感度）；有变化时提交完整 operations，没有变化时提交空数组。',
        items: operationSchema
      }
    },
    required: ['operations']
  })
})

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function sameValue(left, right) {
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return typeof left === 'number' && typeof right === 'number' && Number.isNaN(left) && Number.isNaN(right)
  }
  const leftArray = Array.isArray(left)
  if (leftArray !== Array.isArray(right)) return false
  if (leftArray) {
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) if (!sameValue(left[i], right[i])) return false
    return true
  }
  let leftDefined = 0
  for (const key in left) {
    if (!Object.prototype.hasOwnProperty.call(left, key) || left[key] === undefined) continue
    leftDefined++
    if (!Object.prototype.hasOwnProperty.call(right, key) || !sameValue(left[key], right[key])) return false
  }
  let rightDefined = 0
  for (const key in right) {
    if (Object.prototype.hasOwnProperty.call(right, key) && right[key] !== undefined) rightDefined++
  }
  return leftDefined === rightDefined
}

// Prompt-only projection. Never strip the authoritative Frame or the runtime's
// validation/persistence data. MVU's display/delta roots are derived mirrors;
// its schema is sent once in the dedicated structure section instead.
function promptVariables(value, classification = null) {
  const variables = clone(object(value))
  if (variables.stat_data !== null && typeof variables.stat_data === 'object' && !Array.isArray(variables.stat_data)) {
    delete variables.schema
    delete variables.display_data
    delete variables.delta_data
    withoutMetadataKeys(variables.stat_data)
  }
  return classification ? pruneVariablesForSettlement(variables, classification) : variables
}

// MVU reads `$meta` (strictSet, extensible, templates) into the schema and the
// structure section already states it; left in the snapshot it reads as one more
// state field the model may try to update (#153). Only object keys are hidden:
// dropping an array element would shift every index the model writes back.
// The variables as they are once the host has written its tool operations (tool-settlement-context.js), for the prompt:
// the background settlement reads the values the tools settled, not the ones before them.
function withToolOperations(value, operations) {
  if (!operations.length) return value
  const variables = clone(object(value))
  for (const operation of operations) {
    const keys = pointerSegments(variablesPointer(operation.path))
    let parent = variables
    for (const key of keys.slice(0, -1)) parent = parent[key] = parent[key] !== null && typeof parent[key] === 'object' ? parent[key] : {}
    if (operation.op === 'remove') delete parent[keys.at(-1)]
    else parent[keys.at(-1)] = clone(operation.value)
  }
  return variables
}

function toolOperationsOf(rows) {
  return rows.flatMap(row => row.operations)
}

// The tools' rows once the background has backfilled: a tool with backfilled results settles all of them again
// (`backfill`: {tool name: [result text]}, kept with the durable submission so a redelivery writes the same).
function toolRowsWith(input, rows, backfill) {
  const settled = (input.backfillTools || []).filter(tool => backfill[tool.definition.name]?.length)
    .map(tool => tool.settle([...tool.results, ...backfill[tool.definition.name]]))
  if (!settled.length) return rows
  const again = new Set(settled.map(row => row.tool))
  return [...rows.filter(row => !again.has(row.tool)), ...normalizeToolResults(settled)]
}

// The tools' rows enter here once: their operations take the provider path contract (absolute /stat_data paths).
function normalizeToolResults(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => ({ tool: str(row?.tool), note: str(row?.note).trim(),
    operations: normalizeMvuProviderSubmission({ operations: Array.isArray(row?.operations) ? row.operations : [] }).operations }))
    .filter(row => row.tool && row.operations.length)
}

function toolResultText(row) {
  return ['[' + row.tool + ']', ...(row.note ? [row.note] : []),
    ...row.operations.map(operation => operation.path + (operation.op === 'remove' ? ' 删除' : ' = ' + JSON.stringify(operation.value)))].join('\n')
}

function withoutMetadataKeys(value) {
  if (Array.isArray(value)) { value.forEach(withoutMetadataKeys); return }
  if (value === null || typeof value !== 'object') return
  for (const key of Object.keys(value)) {
    if (key === '$meta') delete value[key]
    else withoutMetadataKeys(value[key])
  }
}

function retryPromptState(variables, initialSchema, classification = null) {
  const rawSchema = object(variables && variables.schema)
  const schema = classification && Object.keys(rawSchema).length > 0 ? pruneSchemaForSettlement(rawSchema, classification) : rawSchema
  const baseInitialSchema = classification && Object.keys(object(initialSchema)).length > 0
    ? pruneSchemaForSettlement(initialSchema, classification)
    : initialSchema
  return {
    currentVariables: promptVariables(variables, classification),
    // Initial schema is already in context. If validation produced a new one,
    // retain it for correction rather than silently applying the old contract.
    ...(Object.keys(schema).length > 0 && !sameValue(schema, baseInitialSchema) ? { variableSchema: clone(schema) } : {})
  }
}

// Bounded per-failure evidence avoids forcing another lookup merely to discover
// which submitted value the card discarded. Never infer the card's allowed set.
function rejectedOperations(operations, failures, after) {
  const json = value => {
    const text = JSON.stringify(value)
    return text === undefined ? '(missing)' : text.length > 1024 ? text.slice(0, 1024) + '…(truncated)' : text
  }
  return operations.filter(operation => failures.some(failure => failure.path === operation.path && failure.operation === operation.op)).slice(0, 20).map(operation => ({
    operation: operation.op, path: operation.path,
    ...(Object.hasOwn(operation, 'value') ? {submittedJson:json(operation.value)} : {}),
    observedJson: json(valueAtPointer(after, variablesPointer(operation.path)).value)
  }))
}

function sameOperationTargets(before, after) {
  return before.length === after.length && before.every((operation, index) =>
    variablesPointer(operation.path) === variablesPointer(after[index].path)
    && sameValue(operationPointers(operation), operationPointers(after[index])))
}

// Only failures in the model's own segments can be fixed piecewise. If a controller rewrote
// the targets we cannot tell which proposals should be resubmitted.
function segmentedRejection(audit, retryInputs) {
  if (!retryInputs) return null
  const failing = (audit.segments || []).filter(segment => segment.failures.length)
  if (!failing.length || failing.some(segment => segment.id === 'side' || segment.id === 'rules') || audit.failures.some(failure => !failure.segment)) return null
  // Replay the model's proposals, including deltas folded into a rule or cancelled to zero.
  const rejected = failing.map(segment => ({ ...segment, operations: [] }))
  const kept = []
  for (const operation of retryInputs) {
    const pointers = operationPointers(operation)
    const segment = rejected.find(item => item.pointers.some(path => pointers.some(pointer => pathsOverlap(pointer, path))))
    if (segment) segment.operations.push(operation)
    else kept.push(operation)
  }
  return rejected.every(segment => segment.operations.length) ? { kept, rejected } : null
}

const MAX_SEGMENT_REJECTION_ROWS = 40

// What goes back for each rejected operation: what it sent, the value now, what is allowed and why; nothing else of the state.
function rejectionRows(segments, baseline) {
  return segments.flatMap(segment => segment.operations.map(operation => {
    const failure = segment.failures.find(item => item.operation === operation.op && item.path === operation.path)
      || segment.failures.find(item => operationPointers(operation).some(pointer => pathsOverlap(item.path, pointer)))
    const current = valueAtPointer(baseline, variablesPointer(operation.path))
    return { path: operation.path, op: operation.op, ...(operation.op === 'move' ? { from: operation.from } : {}),
      ...(Object.hasOwn(operation, 'value') ? { submitted: clone(operation.value) } : {}),
      ...(current.exists ? { current: clone(current.value) } : {}), ...(failure?.allowed ? { allowed: failure.allowed } : {}),
      reason: failure ? failure.message : '同一段里的另一条改动没通过，这一条和它一起退回',
      ...(failure?.existingKeys ? { existingKeys: failure.existingKeys } : {}) }
  }))
}

function pointerSegment(value) {
  return str(value).replaceAll('~', '~0').replaceAll('/', '~1')
}

function displayValue(value) {
  if (value === undefined) return '（不存在）'
  if (typeof value === 'string') return value
  const text = JSON.stringify(value)
  return text === undefined ? str(value) : text
}

const MAX_RECEIPT_CHANGES = 200

function diffValues(before, after, path = '', result = [], limit = MAX_RECEIPT_CHANGES) {
  if (before === after || result.length >= limit) return result
  const beforeObject = before !== null && typeof before === 'object'
  const afterObject = after !== null && typeof after === 'object'
  if (beforeObject && afterObject && Array.isArray(before) === Array.isArray(after)) {
    if (Array.isArray(before)) {
      const length = Math.max(before.length, after.length)
      for (let i = 0; i < length && result.length < limit; i++) {
        diffValues(before[i], after[i], path + '/' + i, result, limit)
      }
      return result
    }
    for (const key in before) {
      if (result.length >= limit) break
      if (!Object.prototype.hasOwnProperty.call(before, key)) continue
      diffValues(before[key], after[key], path + '/' + pointerSegment(key), result, limit)
    }
    for (const key in after) {
      if (result.length >= limit) break
      if (!Object.prototype.hasOwnProperty.call(after, key) || Object.prototype.hasOwnProperty.call(before, key)) continue
      diffValues(undefined, after[key], path + '/' + pointerSegment(key), result, limit)
    }
    return result
  }
  if (typeof before === 'number' && typeof after === 'number' && Number.isNaN(before) && Number.isNaN(after)) return result
  result.push({
    operation: before === undefined ? 'insert' : (after === undefined ? 'delete' : 'set'),
    path: path || '/',
    before: displayValue(before),
    after: displayValue(after)
  })
  return result
}

function valueAtPointer(value, pointer) {
  let current = value
  for (const segment of pointerSegments(pointer)) {
    if (current === null || current === undefined || !Object.prototype.hasOwnProperty.call(Object(current), segment)) {
      return { exists: false, value: undefined }
    }
    current = current[segment]
  }
  return { exists: true, value: current }
}

// Each pointer segment takes the form the variables actually have (encoded-keys.js: as written,
// decoded once, twice); a key that does not exist yet (being created) gets its plain name.
function resolveVariablePointer(pointer, variables) {
  const segments = pointerSegments(pointer)
  const rooted = segments[0] === 'stat_data'
  let current = variables && typeof variables === 'object' ? variables.stat_data : undefined
  const resolved = segments.slice(rooted ? 1 : 0).map(function (segment) {
    const forms = keyForms(segment)
    const found = current !== null && typeof current === 'object' ? forms.find(form => Object.prototype.hasOwnProperty.call(current, form)) : undefined
    const key = found ?? forms.at(-1)
    current = found === undefined ? undefined : current[found]
    return key
  })
  return '/' + (rooted ? ['stat_data', ...resolved] : resolved).map(pointerSegment).join('/')
}

/** The submission with each path in the form the current variables have it. */
export function resolveSubmissionPaths(submission, variables) {
  return { ...submission, operations: submission.operations.map(function (operation) {
    return { ...operation, path: resolveVariablePointer(operation.path, variables),
      ...(operation.from === undefined ? {} : { from: resolveVariablePointer(operation.from, variables) }) }
  }) }
}

function operationNeedsMutation(operation, before) {
  const target = valueAtPointer(before, variablesPointer(operation.path))
  if (operation.op === 'remove') return target.exists
  if (operation.op === 'move') return valueAtPointer(before, variablesPointer(operation.from)).exists
  if (operation.op === 'delta') return operation.value !== 0
  return !target.exists || !sameValue(target.value, operation.value)
}

function shenghaoEventCommits(before, after, operation, target) {
  if (!['add', 'replace'].includes(operation.op) || variablesPointer(operation.path) !== '/stat_data/shenghao/pendingEvents'
    || !Array.isArray(operation.value) || operation.value.length === 0) return []
  const previous = before?.stat_data?.shenghao
  const state = after?.stat_data?.shenghao
  const anchor = state?.meta?.sourceAnchor
  const revision = state?.meta?.revision
  if (previous?.schemaVersion !== 3 || state?.schemaVersion !== 3 || !anchor
    || anchor.messageId !== target.messageId || anchor.swipeId !== target.swipeId
    || typeof anchor.fingerprint !== 'string' || !anchor.fingerprint
    || typeof anchor.branchKey !== 'string' || !anchor.branchKey
    || !Number.isSafeInteger(previous.meta?.revision) || !Number.isSafeInteger(revision) || revision <= previous.meta.revision
    || !Array.isArray(state.pendingEvents) || state.pendingEvents.length !== 0) return []
  // The terminal consumes pendingEvents and writes a commit per event. Only a
  // commit for the operation's ordinal, type and source proves it was accepted.
  const commits = []
  for (const [ordinal, event] of operation.value.entries()) {
    if (typeof event?.type !== 'string' || !event.type) return []
    const types = event.type === 'BEHAVIOR' ? ['SIGNIFICANT_BEHAVIOR_SCORE']
      : ['ASSET', 'PURCHASE', 'ASSET_PURCHASE', 'PROPERTY_PURCHASE', 'VEHICLE_PURCHASE', 'CASH_TRANSACTION'].includes(event.type)
        ? ['CASH_TRANSACTION', 'ASSET_GRANT']
        : ['ASSET_REGISTER', 'FREE_ASSET', 'ASSET_RECEIVE'].includes(event.type) ? ['ASSET_GRANT'] : [event.type]
    const key = types.map(type =>
      JSON.stringify([anchor.branchKey, anchor.messageId, anchor.swipeId, anchor.fingerprint, ordinal, type, event.personRef || ''])
    ).find(key => {
      const entry = state.operationHistory?.[key]
      return !Object.hasOwn(previous.operationHistory || {}, key) && entry?.status === 'COMMITTED' && entry.revision === revision
    })
    if (!key) return []
    commits.push('/stat_data/shenghao/operationHistory/' + pointerSegment(key))
  }
  return commits
}

// Follow slots in wire order. A later indexed insert can shift an earlier move
// or occupy the slot a rejected move would have used. Never change gate paths.
function receiptPointers(before, after, operations) {
  const pointers = operations.map(operationPointers)
  const lists = new Map()
  const parentOf = path => path.slice(0, path.lastIndexOf('/'))
  const slotsFor = values => values.map((value, original) => ({ value, original }))
  for (const [i, operation] of operations.entries()) {
    for (const path of pointers[i]) {
      const parent = parentOf(path)
      if (lists.has(parent)) continue
      const initial = valueAtPointer(before, parent).value
      const saved = valueAtPointer(after, parent).value
      if (!Array.isArray(initial) || !Array.isArray(saved)) continue
      const key = path.slice(parent.length + 1)
      const index = /^\d+$/.test(key) ? Number(key) : -1
      const equalRemoval = operation.op === 'remove' && index >= 0 && saved.length < initial.length
        && sameValue(initial[index], saved[index])
      // The official runtime can append an indexed insertion past the end.
      const pastEndInsert = ['add', 'insert'].includes(operation.op) && index >= saved.length
      if (!equalRemoval && !pastEndInsert && operation.op !== 'move') continue
      lists.set(parent, { initial, saved, slots: slotsFor(initial), removals: [] })
    }
  }
  if (!lists.size) return pointers

  for (const [i, operation] of operations.entries()) {
    const { op } = operation
    let value = operation.value
    if (op === 'remove' || op === 'move') {
      const from = pointers[i][0]
      const source = lists.get(parentOf(from))
      const key = from.slice(from.lastIndexOf('/') + 1)
      if (source && /^\d+$/.test(key)) {
        const removed = source.slots.splice(Number(key), 1)[0]
        value = removed?.value
        if (op === 'remove' && removed) source.removals.push(i)
      } else if (op === 'move') value = valueAtPointer(before, from).value
    }
    const path = variablesPointer(operation.path)
    const replacedList = lists.get(path)
    if (replacedList && Array.isArray(value)) {
      replacedList.slots = slotsFor(value)
      replacedList.removals.length = 0
    }
    const list = lists.get(parentOf(path))
    if (!list || op === 'remove') continue
    const key = path.slice(path.lastIndexOf('/') + 1)
    const requested = key === '-' ? list.slots.length : Number(key)
    if (!Number.isInteger(requested) || requested < 0) continue
    const clamped = ['add', 'insert'].includes(op) && requested > list.slots.length
    const index = clamped ? list.slots.length : requested
    if (index > list.slots.length) continue
    if (op === 'replace' && index < list.slots.length) list.slots[index].value = value
    if (op === 'add' || op === 'insert' || op === 'move') {
      list.slots.splice(index, 0, { value, writer: i, clamped })
      if (op === 'move') {
        const from = pointers[i][0]
        pointers[i] = valueAtPointer(after, from).exists ? [] : [from]
      }
    }
  }

  for (const [parent, { initial, slots, saved, removals }] of lists) {
    const needsReplayMatch = removals.length || slots.some(slot => slot.clamped)
    const matchesReplay = needsReplayMatch && sameValue(slots.map(slot => slot.value), saved)
    // A removal can leave its original index reading the same value. The
    // missing tail confirms the splice when the saved list matches the replay.
    if (matchesReplay && saved.length < initial.length) {
      for (const writer of removals) pointers[writer].push(parent + '/' + saved.length)
    }
    slots.forEach(({ writer, value, clamped }, index) => {
      if (writer === undefined) return
      const destination = parent + '/' + index
      if (operations[writer].op !== 'move') {
        if (!clamped || matchesReplay) pointers[writer] = [destination]
        return
      }
      const from = variablesPointer(operations[writer].from)
      const source = lists.get(parentOf(from))
      const changed = !sameValue(valueAtPointer(before, from).value, valueAtPointer(after, from).value)
      // Equal neighbours can mask a removal at the source index. Only a
      // shifted source list and the value from this step can then prove it.
      const shifted = !changed && source && source.slots.length === source.saved.length &&
        !sameValue(source.initial, source.saved) && sameValue(value, saved[index])
      pointers[writer] = index < saved.length && (changed || shifted) ? [from, destination] : []
      // A rotation with equal ends may only change an interior slot.
      if (shifted && source.saved === saved && sameValue(source.initial[index], saved[index])) {
        const start = Number(from.slice(from.lastIndexOf('/') + 1))
        const step = Math.sign(index - start)
        const displaced = slots.findIndex(({ original }, at) =>
          at > Math.min(start, index) && at < Math.max(start, index) && original === at + step &&
          sameValue(source.initial[original], saved[at]) && !sameValue(source.initial[at], saved[at]))
        if (displaced >= 0) pointers[writer].push(parent + '/' + displaced)
      }
    })
  }
  return pointers
}

// Only a complete sequence of real numeric writes to the same scalar can explain
// a missing final diff. Keep normal receipt attribution and all gate rules.
function provenNetZeroPaths(before, after, operations, executedRows) {
  const proven = new Set()
  if (!executedRows?.length || executedRows.length > operations.length) return proven
  const rowsByIndex = new Map()
  for (const [order, row] of executedRows.entries()) {
    if (!Number.isInteger(row?.index) || row.index < 0 || row.index >= operations.length || rowsByIndex.has(row.index)) return proven
    rowsByIndex.set(row.index, { ...row, order })
  }
  const paths = operations.map(operationPointers)
  for (const [index, row] of rowsByIndex) {
    const path = variablesPointer(operations[index].path)
    if (proven.has(path) || !Number.isFinite(row.before)) continue
    const initial = valueAtPointer(before, path).value
    if (!Number.isFinite(initial) || initial !== valueAtPointer(after, path).value) continue
    const expectedPath = pointerSegments(path).slice(1)
    let value = initial, count = 0, lastOrder = -1, valid = true
    for (const [step, operation] of operations.entries()) {
      if (!paths[step].some(pointer => pathsOverlap(pointer, path))) continue
      const executed = rowsByIndex.get(step)
      if (paths[step].length !== 1 || paths[step][0] !== path || !executed || executed.order <= lastOrder || executed.before !== value
        || !sameValue(executed.path, expectedPath) || !Number.isFinite(operation.value)
        || !['replace', 'delta'].includes(operation.op)) {
        valid = false
        break
      }
      const expected = operation.op === 'delta' ? Number((value + operation.value).toPrecision(12)) : operation.value
      if (!Number.isFinite(executed.after) || executed.after !== expected || executed.after === value) {
        valid = false
        break
      }
      value = executed.after
      lastOrder = executed.order
      count++
    }
    if (valid && count > 1 && value === initial) proven.add(path)
  }
  return proven
}

/** Attribute final state changes to submitted operations and expose silent runtime rejection
 * and values outside the card's declared limits. */
// The gate groups model and program operations separately. Audit them in the order sent to MVU. The gate's
// segments say which of the background's operations failed; a failure outside them (the card's own scripts) fails the batch.
function auditMvuSettlement(before, after, operations, gate, target, ruleOperations, unchanged, { forceBypass, wireOperations, executedRows }) {
  const allChanges = diffValues(before, after)
  const claimed = new Set()
  const additional = new Map()
  function claim(pointer) {
    let found = false
    for (let index = 0; index < allChanges.length; index++) {
      if (!pathsOverlap(allChanges[index].path, pointer)) continue
      claimed.add(index)
      found = true
    }
    // A list shift can fill the receipt before we reach a submitted path.
    // Check missing targets against the actual result, even with no space left to display them.
    if (found || allChanges.length < MAX_RECEIPT_CHANGES) return found
    const from = valueAtPointer(before, pointer).value
    const to = valueAtPointer(after, pointer).value
    const remaining = MAX_RECEIPT_CHANGES - claimed.size - additional.size
    if (remaining <= 0) return !sameValue(from, to)
    const changes = diffValues(from, to, pointer, [], remaining)
    for (const change of changes) additional.set(change.path, change)
    return changes.length > 0
  }
  const checked = forceBypass
    ? { failures: [], segments: [], side: { warnings: [] } }
    : gate.check({ source: 'settlement', before, after, operations, ruleOperations })
  const failures = [...checked.failures]
  const targets = receiptPointers(before, after, wireOperations)
  const netZeroPaths = provenNetZeroPaths(before, after, wireOperations, executedRows)
  for (const [index, operation] of wireOperations.entries()) {
    const eventCommits = shenghaoEventCommits(before, after, operation, target)
    const pointers = [...targets[index], ...eventCommits]
    let matched = false
    for (const pointer of pointers) if (claim(pointer)) matched = true
    // A numeric batch can intentionally end where it started, including after a maxStep clamp.
    const keepsValue = ['replace', 'delta', 'add', 'insert'].includes(operation.op) && unchanged.has(variablesPointer(operation.path))
    if (!matched && eventCommits.length === 0 && !keepsValue && !netZeroPaths.has(variablesPointer(operation.path)) && operationNeedsMutation(operation, before)) {
      const segment = checked.segments.find(item => item.operations.includes(operation))
      const failure = { operation: operation.op, path: operation.path, rule: 'no-effect',
        message: '提交后该路径没有变化：路径不存在，或卡的脚本拒收了它。路径写错就照 existingKeys 改正后重交；路径和值都对却被拒收，说明卡不接受这次改动，原样重交不会有用，不交它即可',
        ...siblingKeys(before, operation.path), ...(segment ? { segment: segment.id } : {}) }
      failures.push(failure)
      segment?.failures.push(failure)
    }
  }
  const changes = allChanges.filter((_change, index) => claimed.has(index))
  changes.push(...Array.from(additional.values()).slice(0, MAX_RECEIPT_CHANGES - changes.length))
  return {
    changes,
    sideEffects: allChanges.filter((_change, index) => !claimed.has(index)).slice(0, MAX_RECEIPT_CHANGES - changes.length),
    failures, segments: checked.segments, warnings: checked.side.warnings
  }
}

// A path with a name that does not exist: the names the level where it breaks has, so a misspelt key is fixed, not guessed.
function siblingKeys(variables, path) {
  const segments = pointerSegments(variablesPointer(path))
  let node = variables
  for (const segment of segments) {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return {}
    if (!Object.hasOwn(node, segment)) {
      const keys = Object.keys(node).filter(key => key !== '$meta')
      return keys.length ? { existingKeys: keys.slice(0, 20) } : {}
    }
    node = node[segment]
  }
  return {}
}

function assertPointer(value, label) {
  const pointer = str(value)
  if (pointer === '' || pointer[0] !== '/') throw new Error(label + ' 必须是 JSON Pointer')
  return pointer
}

function stripTaggedBlock(value, name) {
  return value.replace(new RegExp('<' + name + '\\b[^>]*>[\\s\\S]*?<\\/' + name + '\\s*>', 'gi'), '')
}

function stripMvuRuntimeBlocks(value) {
  return str(value).replace(/<(UpdateVariable|initvar|JSONPatch)\b[^>]*?(?:\/\s*>|>[\s\S]*?<\/\1\s*>)/gi, '')
}

function stripHtmlFences(value) {
  return value.replace(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*(?:html?|xhtml)(?:[ \t][^\r\n]*)?\r?\n[\s\S]*?^[ \t]{0,3}\1[ \t]*$/gim, '')
}

/** Extract only confirmed story prose from one final foreground response. */
export function extractMvuStoryText(value, { allowEmpty = false } = {}) {
  let text = stripMvuRuntimeBlocks(value)
  text = stripTaggedBlock(text, 'visual_cards')
  text = stripHtmlFences(text)
  text = text.replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '')
  text = text.replace(/<StatusPlaceholder\s*\/?>/gi, '')
  text = text.replace(/(?:[ \t]*\r?\n){3,}/g, '\n\n').trim()
  if (!text && !allowEmpty) throw new Error('本轮最终回复剔除控制协议后没有可用于变量结算的剧情正文')
  return text
}

function assertFiniteJsonValue(value, label, path) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(label + '（' + path + '）的 valueJson 不是有效 JSON：数字必须有限')
    return value
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (Array.isArray(value)) {
    for (const item of value) assertFiniteJsonValue(item, label, path)
    return value
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) {
      if (item !== undefined) assertFiniteJsonValue(item, label, path)
    }
    return value
  }
  throw new Error(label + '（' + path + '）的 valueJson 必须是 JSON 编码字符串（例如数字写 "12"、布尔写 "false"、文本写 "\\"城市街道\\""）')
}

const MAX_EXTRA_QUOTE_LAYERS = 3
const FINITE_JSON_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/

function parseJsonStringLayer(text) {
  if (typeof text !== 'string' || text.length < 2 || text[0] !== '"' || text[text.length - 1] !== '"') {
    return { ok: false, value: text }
  }
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed === 'string') return { ok: true, value: parsed }
  } catch { /* Not a JSON-encoded string literal; keep legitimate quoted prose intact. */ }
  return { ok: false, value: text }
}

// Persistent background sessions can fall into a positive-feedback loop where the model
// double- or triple-encodes valueJson strings (e.g. "\"清晨 约06:00\"", "\"\""). Unwrap
// up to MAX_EXTRA_QUOTE_LAYERS nested JSON string literals without touching normal prose
// that contains interior or unmatched quotes.
function unwrapExtraJsonStringLayers(text, maxLayers = MAX_EXTRA_QUOTE_LAYERS) {
  let current = text
  let layers = 0
  while (layers < maxLayers) {
    const next = parseJsonStringLayer(current)
    if (!next.ok) break
    current = next.value
    layers++
  }
  return { value: current, layers, hasMoreLayers: parseJsonStringLayer(current).ok }
}

function parseFiniteNumericString(text) {
  if (typeof text !== 'string' || !FINITE_JSON_NUMBER_RE.test(text)) return { ok: false, nonFinite: false }
  const number = Number(text)
  if (!Number.isFinite(number)) return { ok: false, nonFinite: true }
  return { ok: true, value: number }
}

// A numeric field receiving a string from valueJson already carries 1 extra quote layer on
// top of any nested JSON string layers unwrapped earlier. Accept 1..MAX_EXTRA_QUOTE_LAYERS
// total extra quote layers; reject deeper nesting or non-numeric content with an explicit hint.
function coerceQuotedFiniteNumber(text, priorLayers = 0, hasMoreLayers = false) {
  if (hasMoreLayers || priorLayers + 1 > MAX_EXTRA_QUOTE_LAYERS) {
    return { ok: false, nonFinite: false, hasExtraQuotes: true }
  }
  const parsed = parseFiniteNumericString(text)
  if (parsed.ok) return { ok: true, value: parsed.value, extraLayers: priorLayers + 1 }
  return { ok: false, nonFinite: parsed.nonFinite, hasExtraQuotes: priorLayers > 0 }
}

function normalizeOperationWithMeta(raw, index) {
  const operation = object(raw)
  const op = str(operation.op).trim().toLowerCase()
  const label = '变量操作 #' + (index + 1)
  if (!['replace', 'insert', 'add', 'delta', 'remove', 'move'].includes(op)) throw new Error(label + ' 的 op 不受支持')
  const normalized = { op, path: assertPointer(operation.path, label + ' path') }
  const meta = { fromValueJson: false, unwrappedQuoteLayers: 0, hasMoreQuoteLayers: false, elementMetas: null }
  if (op === 'move') {
    normalized.from = assertPointer(operation.from, label + ' from')
    return { operation: normalized, meta }
  }
  if (op === 'remove') return { operation: normalized, meta }
  let value
  if (Object.hasOwn(operation, 'valueJson')) {
    if (Object.hasOwn(operation, 'value')) throw new Error(label + '（' + normalized.path + '）不得同时提交 valueJson 和 value')
    if (typeof operation.valueJson === 'string') {
      meta.fromValueJson = true
      try {
        value = JSON.parse(operation.valueJson, (_key, item) => {
          if (typeof item === 'number' && !Number.isFinite(item)) throw new RangeError('数字必须有限')
          return item
        })
      } catch (error) {
        // Models often send a text value bare (得意 for "得意"). Text that starts like neither JSON
        // nor a number can only mean that text; a broken object, list or number still goes back.
        const bare = operation.valueJson.trim()
        // A bare 51/100 is no JSON and no number: it can only be the text of a "current/cap" meter.
        if (error instanceof RangeError || !bare || (/^[[{"\d+\-.]/.test(bare) && !/^-?\d+\/-?\d+$/.test(bare))) {
          // Name the path and the cause so the retry fixes this operation, not guesses. A broken object or list says
          // where it broke (11-25: three retries sent the same extra closing brace after a quote-only hint).
          const at = /position (\d+)/.exec(String(error?.message))?.[1]
          const cause = error instanceof RangeError ? error.message
            : /^[[{]/.test(bare) ? '第 ' + (at === undefined ? '?' : Number(at) + 1) + ' 个字符处解析失败' + (at === undefined ? '' : '（前后：「' + operation.valueJson.slice(Math.max(0, at - 20), Number(at) + 20) + '」）') + '；对象和列表的 {} [] 要成对，不要多出或漏掉括号，键和文本值都带双引号'
            : '无法解析；文本值须带 JSON 双引号，例如 "城市街道"'
          throw new Error(label + '（' + normalized.path + '）的 valueJson 不是有效 JSON：' + cause)
        }
        value = bare
      }
      if (typeof value === 'string') {
        const unwrapped = unwrapExtraJsonStringLayers(value)
        value = unwrapped.value
        meta.unwrappedQuoteLayers = unwrapped.layers
        meta.hasMoreQuoteLayers = unwrapped.hasMoreLayers
        if (op !== 'delta' && unwrapped.hasMoreLayers) {
          throw new Error(label + '（' + normalized.path + '）的 valueJson 检测到过多外层引号（多重 JSON 编码）；文本值只需一层 JSON 双引号，例如 "城市街道"')
        }
      } else if (Array.isArray(value)) {
        meta.elementMetas = value.map((item, itemIndex) => {
          if (typeof item !== 'string') return null
          const unwrapped = unwrapExtraJsonStringLayers(item)
          if (unwrapped.hasMoreLayers) {
            throw new Error(label + '（' + normalized.path + '）的列表元素检测到过多外层引号（多重 JSON 编码）；文本值只需一层 JSON 双引号，例如 "城市街道"')
          }
          value[itemIndex] = unwrapped.value
          return { fromValueJson: true, unwrappedQuoteLayers: unwrapped.layers, hasMoreQuoteLayers: false }
        })
      }
    } else {
      // Models sometimes pass bare JSON values (e.g. 12, false, {...}) instead of a JSON-encoded string.
      value = assertFiniteJsonValue(operation.valueJson, label, normalized.path)
    }
  } else {
    // Pending deliveries and older in-flight callers already store decoded values.
    if (!Object.hasOwn(operation, 'value')) throw new Error(label + '（' + normalized.path + '）缺少 valueJson（旧格式 value）')
    value = operation.value
  }
  if (op === 'delta') {
    if (typeof value === 'string' && meta.fromValueJson) {
      const numeric = coerceQuotedFiniteNumber(value, meta.unwrappedQuoteLayers, meta.hasMoreQuoteLayers)
      if (numeric.ok) {
        value = numeric.value
      } else if (numeric.hasExtraQuotes) {
        throw new Error(label + '（' + normalized.path + '）的 delta value 必须是有限数字（检测到多余外层引号/多重 JSON 编码；数字不带引号，valueJson 直接写如 "3"）')
      }
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(label + '（' + normalized.path + '）的 delta value 必须是有限数字')
    }
  }
  normalized.value = clone(value)
  return { operation: normalized, meta }
}

function collectNormalizedOperations(rawOperations) {
  const operations = []
  const errors = []
  for (const [index, raw] of rawOperations.entries()) {
    try {
      const { operation, meta } = normalizeOperationWithMeta(raw, index)
      operations.push({ index, operation, meta })
    } catch (error) {
      errors.push(error.message)
    }
  }
  return { operations, errors }
}

/** Validate and normalize the single tool submission before any runtime effect. */
export function normalizeMvuToolSubmission(value) {
  const input = object(value)
  if (!Array.isArray(input.operations)) throw new Error('mvu_submit_update 缺少 operations 数组')
  // Older callers may still include `analysis`; it is intentionally ignored.
  const { operations, errors } = collectNormalizedOperations(input.operations)
  if (errors.length) throw new Error(errors.join('\n'))
  return {
    operations: operations.map(item => item.operation)
  }
}

function assertProviderPointer(pointer, label) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/stat_data/')) throw new Error(label + ' 必须是 /stat_data/ 下的完整变量路径')
  const raw = pointer.slice(1).split('/')
  const segments = raw.map(segment => {
    if (/~(?![01])/.test(segment)) throw new Error(label + ' 不是有效 JSON Pointer')
    return segment.replace(/~1/g, '/').replace(/~0/g, '~')
  })
  const forbidden = new Set(['schema', 'display_data', 'delta_data', '$meta', '__proto__', 'prototype', 'constructor'])
  if (segments.some(segment => forbidden.has(segment))) throw new Error(label + ' 不能访问 MVU schema、元数据或原型路径')
}

function normalizeMvuProviderSubmissionWithMeta(value) {
  const input = object(value)
  if (!Array.isArray(input.operations)) throw new Error('mvu_submit_update 缺少 operations 数组')
  const { operations: parsed, errors } = collectNormalizedOperations(input.operations)
  if (errors.length) throw new Error(errors.join('\n'))
  const pathErrors = []
  for (const [index, item] of parsed.entries()) {
    try {
      assertProviderPointer(item.operation.path, '变量操作 #' + (index + 1) + ' path')
      if (item.operation.op === 'move') assertProviderPointer(item.operation.from, '变量操作 #' + (index + 1) + ' from')
    } catch (error) {
      pathErrors.push(error.message)
    }
  }
  if (pathErrors.length) throw new Error(pathErrors.join('\n'))
  return {
    submission: { operations: parsed.map(item => item.operation) },
    metas: parsed.map(item => item.meta)
  }
}

/** Provider patches have a narrower path contract than persisted legacy submissions. */
export function normalizeMvuProviderSubmission(value) {
  return normalizeMvuProviderSubmissionWithMeta(value).submission
}

function valueKind(value) {
  return Array.isArray(value) ? '列表' : value !== null && typeof value === 'object' ? '对象' : typeof value === 'number' ? '数字' : typeof value === 'boolean' ? '布尔值' : value === null ? '空值' : '文本'
}
const SCHEMA_KINDS = { string: '文本', number: '数字', boolean: '布尔值' }
// A write that changes a field's type makes MVU's schema diverge and the card's view
// mis-render; number <-> text too: a text 1999 sent without quotes would be stored as a
// number, and MVU turns text sent to a number field into Number(text) (NaN for 12%).
// Let the agent fix it and retry. The stored value is the type (MVU regenerates its
// schema from the values); the schema only speaks where no value is stored yet.
function assertMvuValueKinds(operations, variables, indices = null, metas = null) {
  const root = object(variables)
  const elementKind = list => {
    const kinds = [...new Set(list.map(valueKind))]
    return kinds.length === 1 ? kinds[0] : null
  }
  function lookup(keys) {
    let target = keys[0] === 'stat_data' ? root : object(root.stat_data)
    for (const key of keys) {
      if (target === null || typeof target !== 'object' || !Object.hasOwn(target, key)) return { found: false }
      target = target[key]
    }
    return { found: true, target }
  }
  function schemaKind(keys) {
    let node = object(root.schema)
    for (const key of keys[0] === 'stat_data' ? keys.slice(1) : keys) {
      node = node.type === 'object' ? object(node.properties)[key] : node.type === 'array' && (key === '-' || /^\d+$/.test(key)) ? node.elementType : undefined
      if (!node) return null
    }
    return SCHEMA_KINDS[node.type] || null
  }
  const hint = (before, value, hasExtraQuotes = false) => before === '文本' && typeof value === 'number' ? '文本值要带 JSON 双引号，valueJson 写 ' + JSON.stringify(String(value))
    : before === '数字' && typeof value === 'string'
      ? (hasExtraQuotes ? '检测到多余外层引号（多重 JSON 编码）；' : '') + '数字不带引号也不带单位，valueJson 写 JSON 数字字符串（如 "12"）；正文没有给出数字就不改这一项'
    : '请按原类型提交（列表用 JSON 数组，元素与已有元素同形）'
  const errors = []
  const check = (index, path, before, value, element, meta = null, assign = null) => {
    let candidate = value
    let hasExtraQuotes = false
    if (before === '数字' && typeof candidate === 'string' && meta?.fromValueJson) {
      const numeric = coerceQuotedFiniteNumber(candidate, meta.unwrappedQuoteLayers || 0, Boolean(meta.hasMoreQuoteLayers))
      if (numeric.ok) {
        candidate = numeric.value
        if (assign) assign(candidate)
      } else {
        hasExtraQuotes = numeric.hasExtraQuotes
      }
    }
    const after = valueKind(candidate)
    if (before && before !== after) errors.push('变量操作 #' + (index + 1) + ' 类型不一致：' + path + (element ? ' 的列表元素' : '') + ' 当前是' + before + '，提交的是' + after + '；' + hint(before, candidate, hasExtraQuotes))
  }
  for (const [pos, operation] of operations.entries()) {
    const index = indices ? indices[pos] : pos
    const meta = metas ? metas[pos] : null
    if (!['replace', 'insert', 'add'].includes(operation.op)) continue
    const keys = operation.path.split('/').slice(1).map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'))
    const self = lookup(keys)
    const parent = lookup(keys.slice(0, -1))
    const isArrayElementWrite = parent.found && Array.isArray(parent.target) && (keys.at(-1) === '-' || /^\d+$/.test(keys.at(-1)))
    // Inserting into a list: the new element matches its siblings.
    if (operation.op !== 'replace' && isArrayElementWrite) {
      check(index, operation.path, parent.target.length ? elementKind(parent.target) : schemaKind(keys), operation.value, true, meta, next => { operation.value = next })
      continue
    }
    if (self.found && self.target !== null) {
      check(index, operation.path, valueKind(self.target), operation.value, isArrayElementWrite, meta, next => { operation.value = next })
      // Elements of a list keep the shape of the existing ones (MVU infers the element schema).
      if (Array.isArray(self.target) && Array.isArray(operation.value)) {
        const kind = self.target.length ? elementKind(self.target) : schemaKind([...keys, '-'])
        if (kind) {
          const beforeCount = errors.length
          for (let itemIndex = 0; itemIndex < operation.value.length; itemIndex++) {
            check(index, operation.path, kind, operation.value[itemIndex], true, meta?.elementMetas?.[itemIndex] || null, next => { operation.value[itemIndex] = next })
            if (errors.length > beforeCount) break
          }
        }
      }
      continue
    }
    if (isArrayElementWrite) {
      check(index, operation.path, parent.target.length ? elementKind(parent.target) : schemaKind(keys), operation.value, true, meta, next => { operation.value = next })
      continue
    }
    check(index, operation.path, schemaKind(keys), operation.value, false, meta, next => { operation.value = next })
  }
  if (errors.length) throw new Error(errors.join('\n'))
}

function resolveMvuValueMacros(value, input) {
  if (typeof value === 'string') {
    return resolveRuntimeMacroText(value, {
      charName: input.charName,
      macroState: input.macroState
    }).text
  }
  if (Array.isArray(value)) return value.map(item => resolveMvuValueMacros(item, input))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveMvuValueMacros(item, input)]))
  }
  return value
}

function resolveMvuSubmissionMacros(submission, input) {
  return {
    operations: submission.operations.map(operation => Object.hasOwn(operation, 'value')
      ? { ...operation, value: resolveMvuValueMacros(operation.value, input) }
      : operation)
  }
}

// DSH exposes paths against the complete variable snapshot so Agent input,
// diagnostics, and receipts share one unambiguous namespace. Official MVU
// already applies JSON Patch commands to `variables.stat_data`, so its wire
// protocol must not receive that root a second time. Keep accepting legacy
// relative paths because persisted pending submissions may still contain them.
function officialMvuPointer(pointer) {
  if (pointer === '/stat_data') return ''
  return pointer.startsWith('/stat_data/') ? pointer.slice('/stat_data'.length) : pointer
}

function officialMvuOperations(operations) {
  return operations.map(function (operation) {
    const wire = { ...operation, path: officialMvuPointer(operation.path) }
    if (operation.op === 'move') wire.from = officialMvuPointer(operation.from)
    return wire
  })
}

/** Convert a validated tool call into the canonical protocol understood by official MVU. */
export function formatMvuUpdateCommand(value) {
  const submission = normalizeMvuToolSubmission(value)
  return [
    '<UpdateVariable>',
    '<JSONPatch>',
    JSON.stringify(officialMvuOperations(submission.operations), null, 2).replace(/[<>&]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')),
    '</JSONPatch>',
    '</UpdateVariable>'
  ].join('\n')
}

// Helper-created messages belong to the next foreground reply. Bound the handoff
// by that reply, so retries are stable and later turns cannot replay setup rules.
export function collectMvuHelperContext(messages, messageId) {
  if (!Array.isArray(messages) || !Number.isInteger(messageId) || messageId < 0 || messageId >= messages.length) return []
  let start = messageId - 1
  while (start >= 0 && messages[start]?.role !== 'assistant') start--
  return [openingSettlementContext(messages, messageId), ...messages.slice(start + 1, messageId)
    .filter(message => message?.role === 'tavern-helper')
    .map(message => str(message.text).trim())].filter(Boolean)
}

function extractUnlistedForceClassification(mvuVisibility, statData = null) {
  const rules = normalizeMvuVisibility(mvuVisibility)
  if (!rules) return null
  const out = {}
  for (const [pattern, rule] of Object.entries(rules)) {
    if (!rule || rule.mode !== 'unlisted') continue
    if (statData && isMvuPathRevealed(rule, statData)) continue
    out[pattern] = { llm: false, code: true }
  }
  return Object.keys(out).length ? out : null
}

export function createMvuBackgroundTaskFrame(input = {}) {
  const currentVariables = clone(object(input.currentVariables))
  const variableSchema = clone(object(input.variableSchema || currentVariables.schema))
  const baseClassification = normalizeMvuClassification(input.variableClassification)
  const variableClassification = Array.isArray(input.mvuControllers) && input.mvuControllers.length
    ? mergeDerivedAutoClassification(baseClassification, input.mvuControllers)
    : baseClassification
  const derivedClassification = extractDerivedOnlyClassification(variableClassification, input.mvuControllers)
  const unlistedForceClassification = extractUnlistedForceClassification(input.mvuVisibility, currentVariables.stat_data)
  const forceHiddenClassification = (derivedClassification || unlistedForceClassification)
    ? { ...(unlistedForceClassification || {}), ...(derivedClassification || {}) }
    : null
  const storyText = extractMvuStoryText(input.storyText)
  const messageId = Number(input.messageId)
  const swipeId = Number(input.swipeId)
  const normalizedDebug = normalizeDebugDirective(input.debugDirective)
  const debugInstruction = normalizedDebug?.instruction || ''
  const forceBypass = input.forceBypass === true || normalizedDebug?.forceBypass === true
  if (!Number.isInteger(messageId) || messageId < 0) throw new Error('变量结算 messageId 无效')
  if (!Number.isInteger(swipeId) || swipeId < 0) throw new Error('变量结算 swipeId 无效')
  return createBackgroundTaskFrame({
    frameId: str(input.operationId),
    chatId: input.chatId,
    branchId: input.branchId,
    basedOnRevision: input.basedOnRevision,
    taskType: 'mvu-variable-settlement',
    trigger: {
      operationId: str(input.operationId),
      messageId,
      swipeId,
      storyDigest: str(input.storyDigest)
    },
    foregroundOutput: {
      storyText,
      ...(input.playerInputs?.length ? { playerInputs: input.playerInputs.map(text => stripMvuRuntimeBlocks(text).trim()).filter(Boolean) } : {})
    },
    authoritativeState: { currentVariables, variableSchema, variableLimits: Array.isArray(input.variableLimits) ? clone(input.variableLimits) : [],
      ...(variableClassification ? { variableClassification: clone(variableClassification) } : {}),
      ...(derivedClassification ? { derivedClassification: clone(derivedClassification) } : {}),
      ...(forceHiddenClassification ? { forceHiddenClassification: clone(forceHiddenClassification) } : {}),
      // The write gate's words for the prompt (the card's limits and the rules' constraints), from the same gate that checks.
      variableRules: createMvuWriteGate({
        limits: Array.isArray(input.variableLimits) ? input.variableLimits : [],
        constraints: input.variableConstraints || null,
        classification: forceBypass ? forceHiddenClassification : variableClassification
      }).describe() },
    taskRules: {
      updateRules: Array.isArray(input.updateRules) ? input.updateRules.map(str).filter(Boolean) : [],
      backgroundTasks: normalizeBackgroundTasks(input.backgroundTasks),
      // The runtime already owns initialization. Both the model and the next
      // runtime transaction receive the setup prose without replaying its commands.
      helperContext: Array.isArray(input.helperContext)
        ? input.helperContext.map(text => stripMvuRuntimeBlocks(text).trim()).filter(Boolean) : [],
      // What this reply's tools settled (tool-settlement-context.js): the host writes these operations ahead of the
      // background's, and the background is told so.
      toolResults: normalizeToolResults(input.toolResults),
      // The tools the background may use to backfill (lib/mod-tools.js): their definitions, offered with mvu_submit_update.
      backfillTools: (input.backfillTools || []).map(tool => clone(tool.definition)),
      // The /stat_data paths those tools own: the background's writes there are dropped like its copies of tool values.
      ownedPaths: (input.backfillTools || []).flatMap(tool => Array.isArray(tool.owns) ? tool.owns.map(str) : []),
      guides: Array.isArray(input.guides) ? input.guides.map(item => str(item?.text ?? item).trim()).filter(Boolean) : [],
      guidance: str(input.guidance).trim(),
      ...(debugInstruction ? { debugDirective: debugInstruction } : {}),
      ...(forceBypass ? { forceBypass: true } : {}),
      updateOnlyFromStory: true
    },
    outputContract: { tool: MVU_SUBMIT_UPDATE_TOOL_NAME, required: true, singleCommit: true, maxToolCalls: 3 }
  })
}

const DEFAULT_FALSE_SCHEMA_KEYS = new Set([
  'extensible', 'recursiveExtensible', 'required', 'strictSet', 'strictTemplate', 'concatTemplateArray'
])
const SCHEMA_META_KEY_ORDER = [
  'type', 'extensible', 'recursiveExtensible', 'required', 'strictSet', 'strictTemplate', 'concatTemplateArray', 'elementType', 'template'
]
const SCHEMA_SHORTHAND_LEGEND = 'Schema shorthand: omitted flags default to false; "T" = {"type":"T"}; $group:[{keys,schema}] = listed keys share one schema.'

function canonicalizeJsonValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeJsonValue)
  if (value === null || typeof value !== 'object') return value
  const out = {}
  for (const key of Object.keys(value).sort()) out[key] = canonicalizeJsonValue(value[key])
  return out
}

/**
 * Losslessly compact an MVU variable schema for prompt injection:
 * - omits default-false boolean flags
 * - shorthands single-key {"type":"X"} to "X"
 * - groups homomorphic sibling properties under $group when it saves characters
 * - sorts keys deterministically for Prompt Cache stability
 */
export function compactMvuSchema(node) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node
  const keys = Object.keys(node)
  if (keys.length === 0) return {}
  const out = {}
  const extraKeys = keys.filter(key => !SCHEMA_META_KEY_ORDER.includes(key) && key !== 'properties' && key !== '$group').sort()
  for (const key of [...SCHEMA_META_KEY_ORDER, ...extraKeys]) {
    if (!Object.hasOwn(node, key) || node[key] === undefined) continue
    const value = node[key]
    if (DEFAULT_FALSE_SCHEMA_KEYS.has(key) && value === false) continue
    if (key === 'elementType') out[key] = compactMvuSchema(value)
    else if (key === 'template') out[key] = canonicalizeJsonValue(value)
    else out[key] = value
  }
  if (node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties)) {
    const propKeys = Object.keys(node.properties).sort()
    const compactedByKey = new Map()
    const groupsBySignature = new Map()
    for (const key of propKeys) {
      const compacted = compactMvuSchema(node.properties[key])
      compactedByKey.set(key, compacted)
      const sig = JSON.stringify(compacted)
      let bucket = groupsBySignature.get(sig)
      if (!bucket) { bucket = { schema: compacted, sig, keys: [] }; groupsBySignature.set(sig, bucket) }
      bucket.keys.push(key)
    }
    const groupedKeySet = new Set()
    const groups = []
    for (const bucket of groupsBySignature.values()) {
      if (bucket.keys.length < 2) continue
      const keyChars = bucket.keys.reduce((sum, key) => sum + JSON.stringify(key).length + 1, 0)
      const ungroupedChars = keyChars + bucket.keys.length * (bucket.sig.length + 1)
      const groupedChars = 22 + keyChars + bucket.sig.length
      if (groupedChars < ungroupedChars) {
        groups.push({ keys: bucket.keys, schema: bucket.schema })
        for (const key of bucket.keys) groupedKeySet.add(key)
      }
    }
    const remainingProps = {}
    for (const key of propKeys) {
      if (!groupedKeySet.has(key)) remainingProps[key] = compactedByKey.get(key)
    }
    if (Object.keys(remainingProps).length > 0) out.properties = remainingProps
    if (groups.length > 0) {
      groups.sort((a, b) => (a.keys[0] < b.keys[0] ? -1 : a.keys[0] > b.keys[0] ? 1 : 0))
      out.$group = groups
    }
  }
  const outKeys = Object.keys(out)
  if (outKeys.length === 1 && outKeys[0] === 'type' && typeof out.type === 'string') return out.type
  return out
}

export function formatMvuSchemaForPrompt(schema) {
  const source = object(schema)
  if (Object.keys(source).length === 0) return '{}'
  return SCHEMA_SHORTHAND_LEGEND + '\n' + JSON.stringify(compactMvuSchema(source))
}

/** Stable, isolated input for one background provider request. */
export function projectMvuBackgroundRequest(frame) {
  if (!frame || frame.taskType !== 'mvu-variable-settlement') throw new Error('不是 MVU 变量结算 Frame')
  const state = object(frame.authoritativeState)
  const output = object(frame.foregroundOutput)
  const rules = object(frame.taskRules)
  const updateRules = Array.isArray(rules.updateRules) ? rules.updateRules : []
  const forceBypass = rules.forceBypass === true
  const classification = normalizeMvuClassification(state.variableClassification)
  const forceHiddenClassification = normalizeMvuClassification(state.forceHiddenClassification || state.derivedClassification)
  const projectionClassification = forceBypass ? forceHiddenClassification : classification
  const projectedSchema = projectionClassification ? pruneSchemaForSettlement(state.variableSchema || {}, projectionClassification) : (state.variableSchema || {})
  const projectedSnapshot = promptVariables(withToolOperations(state.currentVariables, toolOperationsOf(rules.toolResults || [])), projectionClassification)
  return {
    messages: [...(output.playerInputs || []).map((text, index) => ({
      id: frame.frameId + ':input:' + index,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'plugin:dsh-tavern', form: 'mvu-player-input' }
    })), {
      id: frame.frameId + ':story',
      role: 'assistant',
      regexPlacement: 2,
      content: [{ type: 'text', text: str(output.storyText) }],
      source: { kind: 'plugin:dsh-tavern', form: 'mvu-final-story' }
    }],
    // Stable schema and rules precede the per-turn snapshot so the shared background prefix stays cacheable.
    turnContext: promptSection('variable_state', [
      PROMPT_PROSE.p001,
      formatMvuSchemaForPrompt(projectedSchema),
      ...(state.variableRules ? [promptSection('variable_limits', ['写入后不在范围内的那几条会退回重交，其余照常留下；写明自动收回的由程序按边界收回。', state.variableRules].join('\n'))] : []),
      ...(updateRules.length === 0 ? [] : [PROMPT_PROSE.p002, updateRules.join('\n\n')]),
      PROMPT_PROSE.p003,
      JSON.stringify(projectedSnapshot),
      ...(rules.toolResults?.length ? [promptSection('turn_tool_results', [
        '下面这些变量由正文里的工具算定，程序会原样写入；上面的当前变量快照已经是写入后的值。这些路径不用再提交（提交了也不会保存），正文里写到同一件事时也不要再记一次。',
        ...rules.toolResults.map(toolResultText)].join('\n'))] : []),
      ...(rules.backfillTools?.length ? [promptSection('rule_backfill', [
        '这些变量归规则管，只能经规则工具（' + rules.backfillTools.map(tool => '`' + tool.name + '`').join('、') + '）改，用 mvu_submit_update 写它们不会保存：' + (rules.ownedPaths || []).join('、'),
        '规则管的事正文里发生了、上面的工具结果里却没有时，先用规则工具补记，再提交 mvu_submit_update：补记算出的值由程序和工具结果一起写入。正文里没有发生的不补；被拒绝就不要再试，程序会记下这处不一致。'].join('\n'))] : []),
      ...(rules.helperContext?.length ? [PROMPT_PROSE.p004,
        PROMPT_PROSE.p005,
        ...rules.helperContext] : []),
      ...(rules.guides?.length ? [PROMPT_PROSE.p006,
        PROMPT_PROSE.p007,
        ...rules.guides.map((text, index) => (index + 1) + '. ' + text)] : []),
      ...(rules.guidance ? [PROMPT_PROSE.p008, str(rules.guidance)] : []),
      ...(rules.debugDirective ? [formatSettlementDebugDirective(rules.debugDirective, { forceBypass })] : [])
    ].join('\n')),
    system: promptSection('variable_settlement', [
      PROMPT_PROSE.p011,
      PROMPT_PROSE.p016,
      PROMPT_PROSE.p017
    ].join('\n')),
    tools: [...(rules.backfillTools || []), MVU_SUBMIT_UPDATE_TOOL]
  }
}

function applyOperationsToVariables(value, operations) {
  if (!Array.isArray(operations) || !operations.length) return clone(object(value))
  const variables = clone(object(value))
  for (const operation of operations) {
    if (!operation || !operation.path) continue
    if (operation.op === 'move' && operation.from) {
      const fromKeys = pointerSegments(variablesPointer(operation.from))
      const toKeys = pointerSegments(variablesPointer(operation.path))
      const found = valueAtPointer(variables, variablesPointer(operation.from))
      if (!found.exists) continue
      const moved = clone(found.value)
      let fromParent = variables
      for (const key of fromKeys.slice(0, -1)) fromParent = fromParent?.[key]
      if (Array.isArray(fromParent)) fromParent.splice(Number(fromKeys.at(-1)), 1)
      else if (fromParent && typeof fromParent === 'object') delete fromParent[fromKeys.at(-1)]
      let toParent = variables
      for (const key of toKeys.slice(0, -1)) toParent = toParent[key] = toParent[key] !== null && typeof toParent[key] === 'object' ? toParent[key] : {}
      if (Array.isArray(toParent) && toKeys.at(-1) === '-') toParent.push(moved)
      else toParent[toKeys.at(-1)] = moved
      continue
    }
    const keys = pointerSegments(variablesPointer(operation.path))
    if (!keys.length) continue
    let parent = variables
    for (const key of keys.slice(0, -1)) {
      parent = parent[key] = parent[key] !== null && typeof parent[key] === 'object' ? parent[key] : {}
    }
    const last = keys.at(-1)
    if (operation.op === 'remove') {
      if (Array.isArray(parent) && /^\d+$/.test(last)) parent.splice(Number(last), 1)
      else if (parent && typeof parent === 'object') delete parent[last]
    } else if (operation.op === 'delta') {
      const current = parent?.[last]
      if (typeof current === 'number' && Number.isFinite(current) && typeof operation.value === 'number' && Number.isFinite(operation.value)) {
        parent[last] = Number((current + operation.value).toPrecision(12))
      } else if (typeof current === 'string' && /^-?\d+\/-?\d+$/.test(current) && typeof operation.value === 'number') {
        const [cur, cap] = current.split('/').map(Number)
        parent[last] = (cur + operation.value) + '/' + cap
      }
    } else if ((operation.op === 'add' || operation.op === 'insert') && Array.isArray(parent) && last === '-') {
      parent.push(clone(operation.value))
    } else {
      parent[last] = clone(operation.value)
    }
  }
  return variables
}

// A ruling's `from` may be a calculated default, not a saved key. Resolve this after
// merging the records (including old ones and backfills), against the retry baseline.
function resolveToolWrites(rows, { currentVariables, backfillTools }) {
  let baseline = currentVariables
  // Only track key presence in this ordered patch. MVU still applies every value.
  const presence = new Map()
  const operations = rows.flatMap(row => {
    const resolved = resolveSubmissionPaths(row, currentVariables).operations
    const owned = backfillTools?.find(tool => tool.definition.name === row.tool)?.owns
    for (const operation of resolved) {
      const { op, path, value } = operation
      if (op === 'insert' || op === 'add' || op === 'remove') {
        presence.set(path, op !== 'remove')
        continue
      }
      if (!owned?.length || op !== 'replace' || !['number', 'string', 'boolean'].includes(typeof value)) continue
      const parts = pointerSegments(path), key = parts.at(-1)
      const parent = valueAtPointer(currentVariables, path.slice(0, path.lastIndexOf('/'))).value
      if (!parent || typeof parent !== 'object' || Array.isArray(parent)) continue
      // Ownership of a container or a descendant is not a declaration of this field.
      if (parts.some(part => part.startsWith('$')) || !owned.some(pattern => pathsOverlap(path, pattern) && pointerSegments(pattern).length === parts.length)) continue
      const saved = Object.hasOwn(parent, key)
      if (!(presence.get(path) ?? saved)) {
        operation.op = 'insert'
        presence.set(path, true)
      }
      if (saved) continue
      // Official MVU accepts a named key in a closed object. Declare only that key
      // on the draft, leaving the value to MVU, the card hooks and the write gate.
      const parents = parts.slice(1, -1)
      const parentSchema = root => parents.reduce((node, part) => node?.properties?.[part], root)
      const schema = parentSchema(baseline.schema)
      if (schema?.type !== 'object' || schema.extensible !== false || Object.hasOwn(schema.properties || {}, key)) continue
      if (baseline === currentVariables) baseline = { ...currentVariables, schema: clone(currentVariables.schema) }
      const target = parentSchema(baseline.schema)
      target.properties ??= {}
      target.properties[key] = generateSchema({ [key]: value }).properties[key]
    }
    return resolved
  })
  return { operations, baseline }
}

// An old closed schema may predate a controller's new top-level field.
// Admit only that controller's explicit code-only add on the transaction copy.
// MVU still applies and validates the value, and the saved retry baseline stays intact.
function tickBaseline(baseline, controller, classification, operations) {
  const schema = baseline?.schema
  if (schema?.type !== 'object' || schema.extensible !== false) return baseline
  let next = baseline
  for (const op of operations) {
    if (op.op !== 'add') continue
    const segments = pointerSegments(op.path)
    const key = segments[1]
    if (segments.length !== 2 || !key || ['__proto__', 'constructor', 'prototype', '$meta', '*'].includes(key)
      || Object.hasOwn(baseline.stat_data || {}, key) || Object.hasOwn(next.schema.properties || {}, key)) continue
    const rule = controller.classification?.[op.path.slice('/stat_data'.length)]
    if (rule?.code !== true || rule.llm !== false || !isCodeOwnedPath(classification, op.path)) continue
    if (next === baseline) next = clone(baseline)
    next.schema.properties ??= {}
    next.schema.properties[key] = generateSchema({ [key]: clone(op.value) }).properties[key]
  }
  return next
}

function normalizeControllerOperations(raw) {
  if (!raw) return { operations: [], signals: [] }
  const ops = []
  const signals = []
  const pushOp = op => {
    if (!op || typeof op !== 'object' || !op.op || !op.path) return
    const normalized = { ...clone(op), path: variablesPointer(op.path) }
    if (normalized.op === 'move' && normalized.from) normalized.from = variablesPointer(normalized.from)
    ops.push(normalized)
  }
  if (Array.isArray(raw)) {
    raw.forEach(pushOp)
    return { operations: ops, signals }
  }
  if (typeof raw === 'object') {
    if (Array.isArray(raw.operations)) raw.operations.forEach(pushOp)
    if (Array.isArray(raw.patch)) raw.patch.forEach(pushOp)
    if (raw.set && typeof raw.set === 'object' && !Array.isArray(raw.set)) {
      for (const [k, v] of Object.entries(raw.set)) {
        pushOp({ op: 'replace', path: k, value: v })
      }
    }
    if (Array.isArray(raw.signals)) {
      for (const item of raw.signals) {
        if (item !== undefined && item !== null && item !== '') signals.push(clone(item))
      }
    }
  }
  return { operations: ops, signals }
}

function annotateChangesWithSource(changes, sourceMap) {
  if (!sourceMap || !sourceMap.size || !Array.isArray(changes) || !changes.length) return changes
  return changes.map(change => {
    if (!change || typeof change !== 'object') return change
    const pointer = variablesPointer(change.path)
    let source = sourceMap.get(pointer)
    if (!source) {
      for (const [key, tag] of sourceMap.entries()) {
        if (pathsOverlap(pointer, key)) { source = tag; break }
      }
    }
    return source ? { ...change, source } : change
  })
}

/** Own model/tool/runtime details behind one variable-settlement action. */
export function createMvuSettlementModule(options = {}) {
  if (!options.model || typeof options.model.run !== 'function') throw new Error('MVU Settlement 缺少后台模型 adapter')
  if (!options.runtime || typeof options.runtime.settleMvuUpdate !== 'function') throw new Error('MVU Settlement 缺少官方 Runtime adapter')
  const maxAttempts = Math.max(1, Math.min(3, Math.floor(Number(options.maxAttempts) || 3)))
  function taskFrame(input) {
    return createMvuBackgroundTaskFrame(input)
  }

  function gateOf(input, frame) {
    return createMvuWriteGate({
      limits: frame.authoritativeState.variableLimits,
      ownedPaths: frame.taskRules.ownedPaths,
      constraints: input.variableConstraints || null,
      classification: frame.authoritativeState.variableClassification || null
    })
  }

  // `kept`: the background's operations an earlier attempt of this settlement already passed (segmented validation). They run
  // again with this submission from the same baseline. A new dependency needs an explicitly ordered full batch.
  async function applySubmission(input, frame, submission, diagnosticId, backfill = {}, kept = []) {
    const forceBypass = frame.taskRules.forceBypass === true
    const gate = gateOf(input, frame)
    const classification = normalizeMvuClassification(frame.authoritativeState.variableClassification)
    const derivedClassification = normalizeMvuClassification(frame.authoritativeState.derivedClassification)
    const forceHiddenClassification = normalizeMvuClassification(frame.authoritativeState.forceHiddenClassification || frame.authoritativeState.derivedClassification)
    const controllers = Array.isArray(input.mvuControllers) ? input.mvuControllers : []
    const hasPipeline = Boolean(classification || derivedClassification || controllers.length > 0)
    const rows = toolRowsWith(input, frame.taskRules.toolResults, backfill)
    submission = resolveSubmissionPaths(submission, input.currentVariables)
    // The tools' values are the host's to write: the background's operations on those paths are dropped (its copy of
    // a tool value, or a guess at it, would only race the settled one) and recorded, the rest is written after them.
    const { operations: own, baseline: toolBaseline } = resolveToolWrites(rows, input)
    // A tool writing a whole new object (a rules party's new member page) claims only the rule-owned paths inside it
    // (ownedPaths): the rest of the page, like a colleague's name and ARC, is the background's to fill in after it.
    const ruled = frame.taskRules.ownedPaths.length > 0
    const claims = own.filter(item => !(ruled && item.value && typeof item.value === 'object' && !Array.isArray(item.value)))
    const owned = [...claims.map(item => variablesPointer(item.path)), ...frame.taskRules.ownedPaths.map(variablesPointer)]
    if (owned.length) {
      const dropped = []
      const unclaimed = operation => {
        const hit = operationPointers(operation).some(pointer => owned.some(item => pathsOverlap(pointer, item)))
        if (hit) dropped.push(operation)
        return !hit
      }
      // Backfill between attempts can claim paths that were still the model's on the first pass.
      kept = kept.filter(unclaimed)
      submission = { ...submission, operations: submission.operations.filter(unclaimed) }
      if (dropped.length) {
        try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'tool-paths-dropped', operations: dropped }) } catch { /* Diagnostics must not change settlement behaviour. */ }
      }
    }
    const writeStripClassification = forceBypass ? forceHiddenClassification : classification
    if (writeStripClassification && submission.operations.length) {
      const codeDropped = []
      submission = { ...submission, operations: submission.operations.filter(operation => {
        const hit = operationPointers(operation).some(pointer => isCodeOwnedPath(writeStripClassification, pointer))
        if (hit) codeDropped.push(operation)
        return !hit
      }) }
      if (codeDropped.length) {
        try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: forceBypass ? 'derived-paths-dropped' : 'code-owned-paths-dropped', operations: codeDropped }) } catch { /* Diagnostics must not change settlement behaviour. */ }
      }
    }
    const baseAfterTools = withToolOperations(input.currentVariables, own)
    const ignored = []
    if (kept.length && submission.operations.length) {
      const keptSet = new Set(kept)
      const isRepeated = operation => kept.some(previous => previous.op === operation.op
        && variablesPointer(previous.path) === variablesPointer(operation.path)
        && (operation.op !== 'move' || variablesPointer(previous.from) === variablesPointer(operation.from))
        && sameValue(previous.value, operation.value))
      const newOperations = new Set(submission.operations.filter(operation => !isRepeated(operation)))
      const conflict = segmentMvuOperations([...kept, ...submission.operations], baseAfterTools)
        .find(segment => segment.operations.some(operation => keptSet.has(operation))
          && segment.operations.some(operation => newOperations.has(operation)))
      if (conflict) return { retryOrderConflict: conflict.operations.map(operation => operation.path), baseAfterTools }
      ignored.push(...submission.operations.filter(operation => !newOperations.has(operation)))
    }
    const activeLlmOps = [...kept, ...submission.operations.filter(operation => !ignored.includes(operation))]
    const explicitPaths = forceBypass ? [...new Set(activeLlmOps.flatMap(operationPointers))] : []
    const isExplicitlyProtected = op => {
      if (!explicitPaths.length) return false
      return operationPointers(op).some(ptr => explicitPaths.some(explicit => pathsOverlap(ptr, explicit)))
    }
    const protectedDerivePaths = []
    const protectedDeriveSet = new Set()

    // Stage 1 Hybrid contract pre-check: reject Hybrid(split) whole-object replace/remove and Hybrid(additive) replace via segmentedRejection before Stage 2/3.
    if (classification && !forceBypass && activeLlmOps.length) {
      const contracts = gate.checkOperationContracts(activeLlmOps, { source: 'settlement', before: baseAfterTools })
      if (contracts.failures.length) {
        const audit = {
          changes: [],
          sideEffects: [],
          failures: contracts.failures,
          segments: [...contracts.segments, { id: 'side', operations: [], pointers: [], failures: [], warnings: [] }],
          warnings: []
        }
        return {
          applied: { rejected: true, retryable: true, diagnostics: [] },
          after: clone(input.currentVariables),
          audit,
          rolledBack: true,
          changes: [],
          sideEffects: [],
          status: 'error',
          effect: null,
          damper: null,
          background: activeLlmOps,
          retryInputs: activeLlmOps,
          ignored,
          clamped: []
        }
      }
    }

    // The engine's onSubmission checkpoint marks these proposals as raw. Keep the same inputs
    // for deferral so recovery reruns limits and controllers from the last committed baseline.
    const delivery = { operations: activeLlmOps, ...(Object.keys(backfill).length ? { toolBackfill: backfill } : {}) }
    let damper = null
    let background
    let retryInputs = activeLlmOps
    let allRuleOps = own
    let wireOperations
    let baselineVariables = toolBaseline
    let preparedClamped = []
    let preparedUnchanged = new Set()
    let sourceMap = null
    const narrativeSignals = []
    const modulatedReport = []
    let derivedGraphEval = null

    if (!hasPipeline) {
      // Fast path for legacy cards without classification or MVU controllers.
      let damperSubmission = { ...submission, operations: activeLlmOps }
      if (!forceBypass && input.narrativeDamperRuling) {
        const clampedResult = clampMvuSubmissionOperationsWithReport(damperSubmission, input.currentVariables, input.narrativeDamperRuling)
        damperSubmission = clampedResult.submission
        damper = clampedResult.report
      }
      const prepared = forceBypass
        ? { operations: damperSubmission.operations, clamped: [], unchanged: new Set() }
        : gate.prepare(damperSubmission.operations, baseAfterTools)
      background = prepared.operations
      preparedClamped = prepared.clamped
      preparedUnchanged = prepared.unchanged
      if (input.onSubmission) await input.onSubmission(clone(delivery))
      wireOperations = own.length ? [...own, ...background] : background
    } else {
      const durableLlmOps = delivery.operations
      if (input.onSubmission) await input.onSubmission(clone(delivery))

      sourceMap = new Map()
      for (const op of own) for (const ptr of operationPointers(op)) sourceMap.set(ptr, 'tool')
      for (const op of activeLlmOps) {
        for (const ptr of operationPointers(op)) {
          const mode = classification ? getHybridMode(classification, ptr) : null
          sourceMap.set(ptr, mode === 'auto-default' ? 'hybrid-override' : 'llm')
        }
      }

      const seededRandom = (ruleId = 'default') => createSeededRandom([
        str(input.chatId || input.sessionId),
        str(input.branchId || 'main'),
        String(input.turn ?? 0),
        str(ruleId)
      ])
      const toolTouched = new Set(own.flatMap(operationPointers))
      const llmTouched = new Set(activeLlmOps.flatMap(operationPointers))
      const isTouched = (set, targetPath) => {
        const ptr = variablesPointer(targetPath)
        for (const item of set) if (pathsOverlap(item, ptr)) return true
        return false
      }

      let preparedLlm
      let preparedAdditive
      let preparedAutoDefaults
      let workingVariables
      const tickOps = []

      if (forceBypass) {
        // /force bypass: skip Stage 2 (modulate, damper, static $meta.limits clamp) and Stage 3 (tick).
        preparedLlm = clone(activeLlmOps)
        preparedAdditive = []
        preparedAutoDefaults = []
        preparedClamped = []
        workingVariables = applyOperationsToVariables(baseAfterTools, preparedLlm)
      } else {
        // Stage 2a: Hybrid modulation, additive codeDelta composition, and auto-default injection.
        let currentLlmOps = clone(activeLlmOps)
        const codeDeltas = []
        const autoDefaultCandidates = []
        for (const controller of controllers) {
          if (typeof controller?.modulate !== 'function') continue
          try {
            const out = await controller.modulate({
              baseline: clone(object(input.currentVariables.stat_data)),
              state: clone(object(baseAfterTools.stat_data)),
              llmOperations: clone(currentLlmOps),
              toolOperations: clone(own),
              classification: clone(classification),
              turn: input.turn,
              chatId: input.chatId,
              branchId: input.branchId,
              storyText: frame.foregroundOutput.storyText,
              seededRandom,
              isToolTouched: p => isTouched(toolTouched, p),
              isLlmTouched: p => isTouched(llmTouched, p),
              getOperation: p => {
                const ptr = variablesPointer(p)
                return currentLlmOps.find(op => variablesPointer(op.path) === ptr) || null
              },
              getValue: p => valueAtPointer(baseAfterTools, variablesPointer(p)).value
            })
            if (out && typeof out === 'object') {
              if (Array.isArray(out.operations)) {
                const nextOps = out.operations.map(op => ({ ...clone(op), path: variablesPointer(op.path), ...(op.op === 'move' && op.from ? { from: variablesPointer(op.from) } : {}) }))
                for (const op of nextOps) {
                  const ptr = variablesPointer(op.path)
                  const prev = currentLlmOps.find(item => variablesPointer(item.path) === ptr)
                  if (!prev || !sameValue(prev, op)) sourceMap.set(ptr, 'hybrid-modulated')
                }
                currentLlmOps = nextOps
              }
              if (Array.isArray(out.codeDeltas)) {
                for (const entry of out.codeDeltas) {
                  if (entry && entry.path && typeof entry.delta === 'number' && Number.isFinite(entry.delta)) {
                    codeDeltas.push({ path: variablesPointer(entry.path), delta: entry.delta })
                  }
                }
              } else if (out.codeDeltas && typeof out.codeDeltas === 'object') {
                for (const [k, delta] of Object.entries(out.codeDeltas)) {
                  if (typeof delta === 'number' && Number.isFinite(delta)) codeDeltas.push({ path: variablesPointer(k), delta })
                }
              }
              if (Array.isArray(out.autoDefaults)) {
                for (const entry of out.autoDefaults) {
                  if (entry && entry.path && Object.hasOwn(entry, 'value')) {
                    autoDefaultCandidates.push({ op: entry.op || 'replace', path: variablesPointer(entry.path), value: clone(entry.value) })
                  }
                }
              } else if (out.autoDefaults && typeof out.autoDefaults === 'object') {
                for (const [k, val] of Object.entries(out.autoDefaults)) {
                  autoDefaultCandidates.push({ op: 'replace', path: variablesPointer(k), value: clone(val) })
                }
              }
              if (Array.isArray(out.modulated)) {
                for (const item of out.modulated) {
                  modulatedReport.push(clone(item))
                  if (item?.path) sourceMap.set(variablesPointer(item.path), 'hybrid-modulated')
                }
              }
              if (Array.isArray(out.signals)) {
                for (const item of out.signals) if (item !== undefined && item !== null && item !== '') narrativeSignals.push(clone(item))
              }
            }
            if (retryInputs && !sameOperationTargets(retryInputs, currentLlmOps)) retryInputs = null
          } catch (error) {
            try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'mvu-controller-error', controller: controller.owner + ':' + controller.name, hook: 'modulate', error: str(error?.message || error) }) } catch { /* ignore */ }
            throw error
          }
        }

        // Compose Hybrid(additive): baseline + toolDelta + codeDelta + llmDelta.
        const additiveOps = []
        if (codeDeltas.length) {
          const groupedCode = new Map()
          for (const item of codeDeltas) groupedCode.set(item.path, (groupedCode.get(item.path) || 0) + item.delta)
          for (const [ptr, codeDelta] of groupedCode.entries()) {
            let llmDelta = 0
            const remaining = []
            for (const op of currentLlmOps) {
              if (op.op === 'delta' && variablesPointer(op.path) === ptr && typeof op.value === 'number') {
                llmDelta += op.value
              } else {
                remaining.push(op)
              }
            }
            currentLlmOps = remaining
            const netDelta = Number((codeDelta + llmDelta).toPrecision(12))
            sourceMap.set(ptr, 'hybrid-additive')
            if (netDelta !== 0) additiveOps.push({ op: 'delta', path: ptr, value: netDelta })
            else preparedUnchanged.add(ptr)
          }
        }

        // Inject Hybrid(auto-default) only when neither tool nor LLM touched the path.
        const autoDefaultOps = []
        for (const candidate of autoDefaultCandidates) {
          if (isTouched(toolTouched, candidate.path) || isTouched(llmTouched, candidate.path)) continue
          autoDefaultOps.push(candidate)
          sourceMap.set(candidate.path, 'hybrid-auto-default')
        }

        // Narrative damper on LLM operations (after business modulation, before static $meta.limits).
        if (input.narrativeDamperRuling && currentLlmOps.length) {
          const clampedResult = clampMvuSubmissionOperationsWithReport({ operations: currentLlmOps }, baseAfterTools, input.narrativeDamperRuling)
          currentLlmOps = clampedResult.submission.operations
          damper = clampedResult.report
        }

        // Static $meta.limits clamp on all Stage 2a operations against baseAfterTools.
        const stage2aRaw = [...currentLlmOps, ...additiveOps, ...autoDefaultOps]
        const prepared = gate.prepare(stage2aRaw, baseAfterTools)
        preparedLlm = prepared.operations.slice(0, currentLlmOps.length)
        preparedAdditive = prepared.operations.slice(currentLlmOps.length, currentLlmOps.length + additiveOps.length)
        preparedAutoDefaults = prepared.operations.slice(currentLlmOps.length + additiveOps.length)
        preparedClamped = prepared.clamped
        for (const path of prepared.unchanged) preparedUnchanged.add(path)

        workingVariables = applyOperationsToVariables(baseAfterTools, prepared.operations)

        // Stage 2b: Code-owned Stateful Tick (deterministic, with seededRandom).
        for (const controller of controllers) {
          if (typeof controller?.tick !== 'function') continue
          try {
            const out = await controller.tick({
              ...(input.playerAction && input.playerAction.owner === controller.owner ? { playerAction: clone(input.playerAction) } : {}),
              ...(Array.isArray(input.toolSettlementResults) ? {
                toolSettlementResults: input.toolSettlementResults.filter(item => item?.owner === controller.owner)
                  .map(({ owner, ...item }) => clone(item))
              } : {}),
              baseline: clone(object(input.currentVariables.stat_data)),
              state: clone(object(workingVariables.stat_data)),
              llmOperations: clone(durableLlmOps),
              toolOperations: clone(own),
              appliedOperations: clone(prepared.operations),
              classification: clone(classification),
              turn: input.turn,
              chatId: input.chatId,
              branchId: input.branchId,
              storyText: frame.foregroundOutput.storyText,
              seededRandom
            })
            const normalized = normalizeControllerOperations(out)
            for (const sig of normalized.signals) narrativeSignals.push(sig)
            const effective = normalized.operations.filter(op => {
              if (op.op !== 'replace') return true
              const cur = valueAtPointer(workingVariables, op.path)
              return !cur.exists || !sameValue(cur.value, op.value)
            })
            if (effective.length) {
              baselineVariables = tickBaseline(baselineVariables, controller, classification, effective)
              workingVariables = applyOperationsToVariables(workingVariables, effective)
              for (const op of effective) {
                tickOps.push(op)
                for (const ptr of operationPointers(op)) sourceMap.set(ptr, 'code-tick')
              }
            }
          } catch (error) {
            try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'mvu-controller-error', controller: controller.owner + ':' + controller.name, hook: 'tick', error: str(error?.message || error) }) } catch { /* ignore */ }
            throw error
          }
        }
      }

      // Stage 3: Pure Derived Recomputation.
      // Stage 3a: Declarative Derived DAG is the single source of truth for all derived paths —
      // always evaluated in topological order (including under /force) from updated base variables.
      const derivedOps = []
      const mergedDerived = compileMergedMvuDerivedGraph(controllers, { classification })
      if (mergedDerived.evaluators.length) {
        derivedGraphEval = {
          order: [...mergedDerived.order],
          evaluatedNodes: [],
          changedPaths: [],
          skippedGuardPaths: []
        }
        for (const node of mergedDerived.evaluators) {
          const targetPointer = variablesPointer(node.path)
          const evalCtx = {
            get: p => valueAtPointer(workingVariables, variablesPointer(p)).value,
            has: p => valueAtPointer(workingVariables, variablesPointer(p)).exists,
            getPrevious: p => valueAtPointer(input.currentVariables, variablesPointer(p)).value,
            state: clone(object(workingVariables.stat_data)),
            previousState: clone(object(input.currentVariables.stat_data)),
            baseline: clone(object(input.currentVariables.stat_data)),
            classification: clone(classification),
            turn: input.turn,
            chatId: input.chatId,
            branchId: input.branchId,
            seededRandom,
            forceBypass,
            explicitPaths: forceBypass ? [...explicitPaths] : []
          }
          try {
            if (typeof node.when === 'function') {
              const allowed = await node.when(evalCtx)
              if (!allowed) {
                derivedGraphEval.skippedGuardPaths.push(node.path)
                continue
              }
            }
            derivedGraphEval.evaluatedNodes.push(node.path)
            const nextValue = await node.compute(evalCtx)
            if (nextValue === undefined) continue
            const cur = valueAtPointer(workingVariables, targetPointer)
            if (cur.exists && sameValue(cur.value, nextValue)) continue
            const op = { op: 'replace', path: targetPointer, value: clone(nextValue) }
            workingVariables = applyOperationsToVariables(workingVariables, [op])
            derivedOps.push(op)
            sourceMap.set(targetPointer, 'code-derived')
            derivedGraphEval.changedPaths.push(node.path)
          } catch (error) {
            try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'mvu-controller-error', controller: (node.owner || '') + ':' + (node.controller || 'default'), hook: 'derived', path: node.path, error: str(error?.message || error) }) } catch { /* ignore */ }
            throw error
          }
        }
      }

      // Stage 3b: Handwritten controller.derive(ctx) (runs after DAG for 100% backward compatibility).
      for (const controller of controllers) {
        if (typeof controller?.derive !== 'function') continue
        try {
          const out = await controller.derive({
            baseline: clone(object(input.currentVariables.stat_data)),
            state: clone(object(workingVariables.stat_data)),
            classification: clone(classification),
            turn: input.turn,
            chatId: input.chatId,
            branchId: input.branchId,
            seededRandom,
            ...(forceBypass ? { forceBypass: true, explicitPaths: [...explicitPaths] } : {})
          })
          const normalized = normalizeControllerOperations(out)
          for (const sig of normalized.signals) narrativeSignals.push(sig)
          const effective = normalized.operations.filter(op => {
            if (op.op === 'replace') {
              const cur = valueAtPointer(workingVariables, op.path)
              if (cur.exists && sameValue(cur.value, op.value)) return false
            }
            if (forceBypass && isExplicitlyProtected(op)) {
              for (const ptr of operationPointers(op)) {
                if (!protectedDeriveSet.has(ptr)) {
                  protectedDeriveSet.add(ptr)
                  protectedDerivePaths.push(ptr)
                }
              }
              return false
            }
            return true
          })
          if (effective.length) {
            workingVariables = applyOperationsToVariables(workingVariables, effective)
            for (const op of effective) {
              derivedOps.push(op)
              for (const ptr of operationPointers(op)) sourceMap.set(ptr, 'code-derived')
            }
          }
        } catch (error) {
          try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'mvu-controller-error', controller: controller.owner + ':' + controller.name, hook: 'derive', error: str(error?.message || error) }) } catch { /* ignore */ }
          throw error
        }
      }

      if (forceBypass && protectedDerivePaths.length) {
        try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'force-bypass-derive-protected', explicitPaths, protectedDerivePaths }) } catch { /* Diagnostics must not change settlement behaviour. */ }
      }

      background = preparedLlm
      const programOps = [...preparedAdditive, ...preparedAutoDefaults, ...tickOps, ...derivedOps]
      allRuleOps = [...own, ...programOps]
      wireOperations = [...own, ...preparedLlm, ...programOps]
    }

    const applied = await options.runtime.settleMvuUpdate({
      compactResult: true,
      durable: Boolean(input.onSubmission), signal: input.signal,
      operationId: input.operationId,
      chatId: input.chatId, branchId: input.branchId, basedOnRevision: input.basedOnRevision,
      sessionId: input.sessionId, messageId: input.messageId, swipeId: input.swipeId,
      expectedLifecycleRevision: input.expectedLifecycleRevision, diagnosticId,
      baselineVariables,
      // Card constraints must see the same setup/Helper facts as the model, including durable retries.
      storyText: [...frame.taskRules.helperContext, frame.foregroundOutput.storyText].filter(Boolean).join('\n\n'),
      command: formatMvuUpdateCommand({ operations: wireOperations }),
      validate: ({ before, after, executedRows }) => auditMvuSettlement(before, after, background, gate, input, allRuleOps, preparedUnchanged, { forceBypass, wireOperations, executedRows })
    })
    if (applied.deferred === true || applied.stale === true) return { applied, damper, forceBypass, protectedDerivePaths, delivery }
    const projected = applied.context?.messages?.[input.messageId]
    const after = clone(applied.variables || projected?.variables || {})
    const audit = applied.validation || auditMvuSettlement(input.currentVariables, after, background, gate, input, allRuleOps, preparedUnchanged, { forceBypass, wireOperations })
    const rolledBack = applied.rejected === true
    const changes = rolledBack ? [] : (sourceMap ? annotateChangesWithSource(audit.changes, sourceMap) : audit.changes)
    const sideEffects = rolledBack ? [] : audit.sideEffects
    const status = audit.failures.length > 0
      ? (changes.length > 0 ? 'partial' : 'error')
      : (changes.length > 0 ? 'updated' : 'unchanged')
    if (audit.warnings?.length) {
      try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'script-writes-out-of-limits', warnings: audit.warnings }) } catch { /* Diagnostics must not change settlement behaviour. */ }
    }
    return { applied, after, audit, rolledBack, changes, sideEffects, status, effect: applied.effect, damper, background, retryInputs, ignored, clamped: preparedClamped, narrativeSignals, modulated: modulatedReport, forceBypass, protectedDerivePaths, derivedGraphEval }
  }

  function pendingReceipt(applied, diagnosticId, damper = null, forceBypass = false) {
    const reasons = {
      'claim-timeout': '任务领取超时，变量操作已保存，等待重新投递；无需反复重载 MVU。',
      'runtime-busy': '执行器正在处理其他任务，变量操作已保存，等待空闲后继续。',
      'runtime-not-ready': 'MVU 执行器尚未就绪，变量操作已保存，就绪后自动继续。',
      'delivery-interrupted': '任务投递中断，变量操作已保存，等待重新投递。'
    }
    const deferredReason = Object.hasOwn(reasons, applied.deferredReason) ? applied.deferredReason : 'runtime-not-ready'
    return { version: 1, status: 'pending', deferredReason, summary: reasons[deferredReason], diagnosticId, changes: [], sideEffects: [], failures: [], ...(forceBypass ? { forceBypass: true } : {}), ...(damper ? { damper } : {}) }
  }

  async function resumeVariables(input = {}) {
    const frame = taskFrame(input)
    const submission = resolveMvuSubmissionMacros(normalizeMvuToolSubmission(input.submission), input)
    const diagnosticId = frame.frameId + ':resume'
    const outcome = await applySubmission(input, frame, submission, diagnosticId, object(object(input.submission).toolBackfill))
    const resolvedDamper = input.previousDamperReport?.clampedCount > 0 && !(outcome.damper?.clampedCount > 0)
      ? clone(input.previousDamperReport)
      : outcome.damper
    if (outcome.applied.deferred === true) {
      return { frame, submission: outcome.delivery, variables: clone(input.currentVariables),
        receipt: pendingReceipt(outcome.applied, diagnosticId, resolvedDamper, outcome.forceBypass) }
    }
    if (outcome.applied.stale === true) {
      return { frame, submission, receipt: { version: 1, status: 'stale', summary: '变量结算目标已经变化，迟到结果未写入。', diagnosticId, changes: [], sideEffects: [], failures: [], ...(outcome.forceBypass ? { forceBypass: true } : {}), ...(resolvedDamper ? { damper: resolvedDamper } : {}) } }
    }
    const result = {
      frame, submission, variables: outcome.after, effect: outcome.effect,
      receipt: { version: 1, status: outcome.status, summary: '', diagnosticId,
        runtimeDiagnostics: outcome.applied.diagnostics || [], changes: outcome.changes,
        sideEffects: outcome.sideEffects, failures: outcome.audit.failures,
        ...(outcome.forceBypass ? { forceBypass: true } : {}),
        ...(outcome.protectedDerivePaths?.length ? { protectedDerivePaths: outcome.protectedDerivePaths } : {}),
        ...(outcome.derivedGraphEval ? { derivedGraphEval: outcome.derivedGraphEval } : {}),
        ...(outcome.clamped?.length ? { clamped: outcome.clamped } : {}),
        ...(outcome.narrativeSignals?.length ? { narrativeSignals: outcome.narrativeSignals } : {}),
        ...(outcome.modulated?.length ? { modulated: outcome.modulated } : {}),
        ...(resolvedDamper ? { damper: resolvedDamper } : {}) }
    }
    if (input.onPrepared && outcome.audit.failures.length === 0) await input.onPrepared(clone(result))
    return result
  }

  async function resumeProviderVariables(input = {}) {
    const { submission, metas } = normalizeMvuProviderSubmissionWithMeta(input.submission)
    assertMvuValueKinds(submission.operations, input.currentVariables, null, metas)
    return await resumeVariables({ ...input, submission })
  }

  async function settleVariables(input = {}) {
    const frame = taskFrame(input)
    const request = projectMvuBackgroundRequest(frame)
    const tasks = normalizeBackgroundTasks(input.backgroundTasks)
    let attempt = 0
    let result = null
    let feedback = null
    let traceSessionId = str(input.persistentSessionId)
    let traceBoundary = null
    let diagnosticId = frame.frameId + ':attempt-1'
    let toolTail = Promise.resolve()
    let retryNotBefore = 0
    // What the background backfilled with the rule tools ({tool name: [result text]}) and what they refused.
    let backfill = {}
    const refusals = []
    async function record(stage, details = {}) {
      try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, basedOnRevision: input.basedOnRevision, messageId: input.messageId, swipeId: input.swipeId, attempt, traceSessionId, stage, ...details }) } catch { /* Diagnostics must not change settlement behaviour. */ }
    }
    async function executeTool(call) {
      const backfillTool = (input.backfillTools || []).find(tool => tool.definition.name === call?.name)
      if (backfillTool) {
        if (feedback?.ok) return JSON.stringify({ ok: false, error: '变量已经提交：补记要在 mvu_submit_update 之前。' })
        const name = backfillTool.definition.name
        try {
          const ruling = await backfillTool.run(object(call.arguments), [...backfillTool.results, ...(backfill[name] || [])])
          if (ruling.backfill) backfill = { ...backfill, [name]: [...(backfill[name] || []), JSON.stringify(ruling)] }
          return JSON.stringify(ruling)
        } catch (error) {
          refusals.push(str(error?.message || error))
          await record('backfill-refused', { tool: name, error: refusals.at(-1), arguments: call.arguments })
          return JSON.stringify({ ok: false, error: refusals.at(-1) })
        }
      }
      if (call?.name !== MVU_SUBMIT_UPDATE_TOOL_NAME) return JSON.stringify({ ok: false, error: '后台 Agent 调用了未授权的变量工具' })
      // Serialize parallel calls too. Success or an unsafe-to-retry failure is terminal.
      if (feedback && (feedback.ok || !feedback.retryable)) return JSON.stringify(feedback)
      if (attempt >= maxAttempts) return JSON.stringify({ ...feedback, ok: false, retryable: false })
      attempt++
      diagnosticId = frame.frameId + ':attempt-' + attempt
      await record('start', { variables: variableDiagnosticSummary(input.currentVariables) })
      let submission
      try {
        const rawInput = object(call.arguments)
        if (!Array.isArray(rawInput.operations)) throw new Error('mvu_submit_update 缺少 operations 数组')
        const { operations: parsed, errors } = collectNormalizedOperations(rawInput.operations)
        const resolved = parsed.map(item => ({
          index: item.index,
          meta: item.meta,
          operation: Object.hasOwn(item.operation, 'value')
            ? { ...item.operation, value: resolveMvuValueMacros(item.operation.value, input) }
            : item.operation
        }))
        try {
          assertMvuValueKinds(
            resolved.map(item => item.operation),
            input.currentVariables,
            resolved.map(item => item.index),
            resolved.map(item => item.meta)
          )
        } catch (kindError) {
          errors.push(kindError.message)
        }
        if (errors.length) throw new Error(errors.join('\n'))
        submission = { operations: resolved.map(item => item.operation) }
        if (feedback && !feedback.segmented && submission.operations.length === 0) throw new Error('上一批更新未通过校验，请修正完整 operations，不能用空数组跳过失败')
      } catch (error) {
        await record('submission-rejected', { error: error.message, argumentKeys: Object.keys(object(call?.arguments)), operations: object(call?.arguments).operations })
        feedback = { ok: false, retryable: attempt < maxAttempts, rolledBack: true, error: error.message,
          ...(feedback?.segmented ? { segmented: true, kept: feedback.kept, rejected: feedback.rejected, note: feedback.note } : { currentVariables: promptVariables(withToolOperations(input.currentVariables, toolOperationsOf(toolRowsWith(input, frame.taskRules.toolResults, backfill))), frame.taskRules.forceBypass ? (frame.authoritativeState.forceHiddenClassification || frame.authoritativeState.derivedClassification) : frame.authoritativeState.variableClassification) }),
          attemptsRemaining: maxAttempts - attempt }
        result = { variables: clone(input.currentVariables), receipt: { version: 1, status: 'error',
          summary: feedback.error, diagnosticId, changes: [], sideEffects: [], failures: [{ message: feedback.error }] } }
        return JSON.stringify(feedback)
      }
      // An empty submission after a segmented rejection gives the rejected operations up: the kept ones are saved.
      if (feedback?.segmented && submission.operations.length === 0) return JSON.stringify(await submit(submission, { final: true }))
      return JSON.stringify(await submit(submission))
    }
    // Segmented validation (mvu-write-gate.js): the background's operations that passed are kept, the
    // segments that failed go back with their reasons; once the attempts run out (or the background gives them up) the kept
    // operations are saved alone and the rest is dropped with a diagnostic, not the whole reply.
    let kept = []
    let rejectedRows = []
    async function submit(submission, { final = false } = {}) {
      if (final) diagnosticId = frame.frameId + ':kept'
      await record(final ? 'submitted-kept' : 'submitted', { operations: submission.operations, kept: kept.length })
      let applied
      try {
        const waitMs = retryNotBefore - Date.now()
        if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
        applied = await applySubmission(input, frame, submission, diagnosticId, backfill, kept)
      } catch (error) {
        // A timeout or disk error may have an uncertain outcome; do not replay a delta.
        await record('failed', { error: str(error.message || error) })
        feedback = { ok: false, retryable: false, error: str(error.message || error), note: '执行或保存结果无法确认，停止自动重试以避免重复更新。' }
        result = { submission, receipt: { version: 1, status: 'error', summary: feedback.error, diagnosticId, changes: [], sideEffects: [], failures: [{ message: feedback.error }] } }
        return feedback
      }
      if (applied.retryOrderConflict) {
        kept = []
        rejectedRows = []
        const error = '补交与之前保留的改动存在路径或数组下标的顺序依赖。本轮改动尚未保存，请把之前保留的改动和本次修正一起按执行顺序提交完整 operations。'
        const failures = [...new Set(applied.retryOrderConflict)].map(path => ({ path, rule: 'retry-order', message: error }))
        feedback = { ok: false, retryable: attempt < maxAttempts, rolledBack: true, error, failures,
          ...retryPromptState(applied.baseAfterTools, frame.authoritativeState.variableSchema, frame.authoritativeState.variableClassification),
          attemptsRemaining: maxAttempts - attempt }
        result = { variables: clone(input.currentVariables), receipt: { version: 1, status: 'error', summary: error,
          diagnosticId, changes: [], sideEffects: [], failures } }
        await record('retry-order-conflict', { paths: applied.retryOrderConflict })
        return feedback
      }
      if (applied.applied.deferred === true) {
        await record('deferred')
        const receipt = pendingReceipt(applied.applied, diagnosticId, applied.damper, applied.forceBypass)
        feedback = { ok: false, retryable: false, deferred: true, deferredReason: receipt.deferredReason, error: receipt.summary }
        result = { variables: clone(input.currentVariables), submission: applied.delivery,
          receipt }
        return feedback
      }
      if (applied.applied.stale === true) {
        await record('stale')
        feedback = { ok: false, retryable: false, error: '变量结算目标已经变化，迟到结果未写入。' }
        result = { receipt: { version: 1, status: 'stale', summary: feedback.error, changes: [], sideEffects: [], failures: [], ...(applied.forceBypass ? { forceBypass: true } : {}), ...(applied.damper ? { damper: applied.damper } : {}) } }
        return feedback
      }
      const after = applied.after
      const audit = applied.audit
      const rolledBack = applied.rolledBack
      retryNotBefore = rolledBack ? Date.now() + Math.max(0, Math.min(3100, Number(applied.applied.retryAfterMs) || 0)) : 0
      const changes = applied.changes
      const sideEffects = applied.sideEffects
      const status = applied.status
      const saved = { operations: applied.background }
      // Rejected operations this submission did not send again are given up: the receipt names them.
      const dropped = audit.failures.length ? [] : rejectedRows.filter(row => !submission.operations.some(operation => operation.path === row.path)).map(row => ({ path: row.path, op: row.op, reason: row.reason }))
      if (dropped.length) await record('segments-dropped', { dropped })
      result = {
        variables: after, submission: saved, effect: applied.effect,
        receipt: { version: 1, status, summary: dropped.length ? dropped.length + ' 条变量改动没通过检查，已丢弃；其余已保存。' : '', diagnosticId,
          runtimeDiagnostics: applied.applied.diagnostics || [], changes, sideEffects, failures: audit.failures,
          ...(applied.forceBypass ? { forceBypass: true } : {}),
          ...(applied.protectedDerivePaths?.length ? { protectedDerivePaths: applied.protectedDerivePaths } : {}),
          ...(applied.derivedGraphEval ? { derivedGraphEval: applied.derivedGraphEval } : {}),
          ...(dropped.length ? { dropped } : {}),
          ...(applied.clamped.length ? { clamped: applied.clamped } : {}),
          ...(applied.narrativeSignals?.length ? { narrativeSignals: applied.narrativeSignals } : {}),
          ...(applied.modulated?.length ? { modulated: applied.modulated } : {}),
          ...(applied.damper ? { damper: applied.damper } : {}) }
      }
      if (input.onPrepared && audit.failures.length === 0) await input.onPrepared(clone(result))
      const retrySegments = !final && rolledBack && applied.applied.retryable === true ? segmentedRejection(audit, applied.retryInputs) : null
      const rejectionCount = retrySegments?.rejected.reduce((count, segment) => count + segment.operations.length, 0) ?? 0
      // A partial list of rejected operations can leave later array indexes pointing at the wrong elements.
      const segments = rejectionCount > MAX_SEGMENT_REJECTION_ROWS ? null : retrySegments
      if (!segments && rolledBack) {
        kept = []
        rejectedRows = []
      }
      if (segments) {
        kept = segments.kept
        rejectedRows = rejectionRows(segments.rejected, withToolOperations(input.currentVariables, toolOperationsOf(toolRowsWith(input, frame.taskRules.toolResults, backfill))))
        feedback = {
          ok: false, retryable: attempt < maxAttempts, rolledBack: true, segmented: true,
          kept: [...new Set(kept.map(operation => operation.path))],
          ...(applied.ignored.length ? { ignored: [...new Set(applied.ignored.map(operation => operation.path))] } : {}),
          rejected: rejectedRows,
          runtimeDiagnostics: applied.applied.diagnostics || [],
          note: 'kept 中的改动会随补交一起执行。请按 rejected 中的顺序重交修正后的改动，放弃它们就交空数组 operations: []。重复的改动会被忽略。',
          attemptsRemaining: maxAttempts - attempt
        }
      } else feedback = {
        ok: audit.failures.length === 0,
        retryable: !final && rolledBack && applied.applied.retryable === true && attempt < maxAttempts,
        rolledBack, status, changes, failures: audit.failures,
        ...(applied.ignored.length ? { ignored: [...new Set(applied.ignored.map(operation => operation.path))] } : {}),
        ...(dropped.length ? { dropped } : {}),
        runtimeDiagnostics: applied.applied.diagnostics || [],
        ...(audit.failures.length === 0 ? {} : applied.retryInputs === null
          ? { error: '程序调整了操作目标或数量，无法分段保留。请根据 failures 修正后重新提交完整 operations。' }
          : { error: '变量更新未通过校验：请对照 rejectedOperations 的提交值与执行后值检查人物卡约束，修正后提交完整 operations。原样重试会得到同样的结果。', rejectedOperations: rejectedOperations(applied.retryInputs, audit.failures, after), ...retryPromptState(after, frame.authoritativeState.variableSchema, frame.taskRules.forceBypass ? (frame.authoritativeState.forceHiddenClassification || frame.authoritativeState.derivedClassification) : frame.authoritativeState.variableClassification) }),
        attemptsRemaining: maxAttempts - attempt
      }
      await record('result', {
        status, rolledBack, retryable: feedback.retryable, segmented: Boolean(segments),
        ...(applied.forceBypass ? { forceBypass: true } : {}),
        ...(applied.protectedDerivePaths?.length ? { protectedDerivePaths: applied.protectedDerivePaths } : {}),
        ...(applied.derivedGraphEval ? { derivedGraphEval: applied.derivedGraphEval } : {}),
        variables: variableDiagnosticSummary(after), changes, sideEffects, failures: audit.failures, runtimeDiagnostics: applied.applied.diagnostics || []
      })
      return feedback
    }    let run = {}
    try {
      run = await options.model.run({
        task: 'settlement', operationId: input.operationId, backgroundTasks: tasks, persistent: true, persistentSessionId: traceSessionId, rewindTo: -1,
        onPersistentSessionReady: input.onPersistentSessionReady,
        selection: input.selection, messages: request.messages, turnContext: request.turnContext,
        system: [str(input.system).trim(), request.system].filter(Boolean).join('\n\n'),
        tools: request.tools, maxToolCalls: 12,
        toolLimitMessage: '本轮规则查询和补记次数已用完，这个工具不能再调用；mvu_submit_update 不受影响，现在用已有材料提交变量（提交仍会校验）。',
        stopToolsWhen: () => feedback !== null && (feedback.ok || !feedback.retryable),
        acceptWithoutText: () => result !== null,
        sessionId: input.sessionId, turn: Math.max(0, Number(input.turn) || 0), signal: input.signal,
        webSearchEnabled: input.webSearchEnabled === true,
        onToolCall(call) {
          const pending = toolTail.then(() => executeTool(call))
          toolTail = pending.catch(() => {})
          return pending
        }
      })
      traceSessionId = str(run.traceSessionId) || traceSessionId
      traceBoundary = Number.isSafeInteger(run.traceBoundary) ? run.traceBoundary : null
    } catch (error) {
      traceSessionId = str(error.traceSessionId) || traceSessionId
      await record('model-failed', { error: str(error.message || error) })
      // Never re-run the entire model task after a possible commit.
      if (!result || (error.cause?.code === 'BACKGROUND_MODEL_IDLE_TIMEOUT' && !['updated', 'unchanged'].includes(result.receipt?.status))) {
        error.traceSessionId = traceSessionId
        throw error
      }
    }
    await toolTail
    // The attempts ran out, or the background stopped, with segments still rejected: save what passed, drop the rest.
    if (feedback?.segmented && !feedback.ok) await submit({ operations: [] }, { final: true })
    if (!result) {
      const error = new Error(feedback?.error || '后台 Agent 未调用 mvu_submit_update')
      error.traceSessionId = traceSessionId
      error.traceBoundary = traceBoundary
      throw error
    }
    const missingRequiredTools = Array.isArray(run.missingRequiredTools) ? run.missingRequiredTools.map(str).filter(Boolean) : []
    // A backfill the rules refused: the story and the rules disagree, which the receipt shows.
    if (refusals.length && result.receipt) result.receipt = { ...result.receipt, backfillRefused: refusals }
    if (missingRequiredTools.length && result.receipt) {
      result.receipt = { ...result.receipt, missingRequiredTools }
      await record('missing-required-tools', { tools: missingRequiredTools })
    }
    await record('finished', { status: result.receipt.status })
    return {
      frame,
      text: str(run.text),
      traceSessionId,
      traceBoundary,
      ...(missingRequiredTools.length ? { missingRequiredTools } : {}),
      ...result
    }
  }

  return Object.freeze({ settleVariables, resumeVariables, resumeProviderVariables })
}
