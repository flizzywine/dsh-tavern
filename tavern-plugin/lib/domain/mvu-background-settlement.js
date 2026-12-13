import { promptSection } from './prompt-section.js'
import { openingSettlementContext } from './settlement-turn.js'
import { keyForms } from './encoded-keys.js'
import { createBackgroundTaskFrame } from './agent-input-frame.js'
import { variableDiagnosticSummary } from './mvu-diagnostics.js'
import { normalizeBackgroundTasks } from './tavern-settings.js'
import { resolveRuntimeMacroText } from './runtime-content-projection.js'
import { createMvuWriteGate, operationPointers, pathsOverlap, pointerSegments, variablesPointer } from './mvu-write-gate.js'
import { clampMvuSubmissionOperationsWithReport } from './narrative-damper.js'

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
    '最多提交三次。若 ok=false 且 segmented=true：kept 里的改动已经留下，不要再交；只重交 rejected 里改好的几条（对照 current、allowed、reason），放弃它们就提交空 operations。',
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
function promptVariables(value) {
  const variables = clone(object(value))
  if (variables.stat_data !== null && typeof variables.stat_data === 'object' && !Array.isArray(variables.stat_data)) {
    delete variables.schema
    delete variables.display_data
    delete variables.delta_data
    withoutMetadataKeys(variables.stat_data)
  }
  return variables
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

function retryPromptState(variables, initialSchema) {
  const schema = object(variables && variables.schema)
  return {
    currentVariables: promptVariables(variables),
    // Initial schema is already in context. If validation produced a new one,
    // retain it for correction rather than silently applying the old contract.
    ...(Object.keys(schema).length > 0 && !sameValue(schema, initialSchema) ? { variableSchema: clone(schema) } : {})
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

// A rejection the background can fix piecewise: every failure lies in one of its own segments. Failures in the rule
// tools' segment or outside every operation (the card's scripts) fail the batch as before.
function segmentedRejection(audit) {
  const failing = (audit.segments || []).filter(segment => segment.failures.length)
  if (!failing.length || failing.some(segment => segment.id === 'side' || segment.id === 'rules') || audit.failures.some(failure => !failure.segment)) return null
  return { kept: audit.segments.filter(segment => segment.id !== 'side' && segment.id !== 'rules' && !segment.failures.length).flatMap(segment => segment.operations), rejected: failing }
}

// What goes back for each rejected operation: what it sent, the value now, what is allowed and why; nothing else of the state.
function rejectionRows(segments, baseline) {
  return segments.flatMap(segment => segment.operations.map(operation => {
    const failure = segment.failures.find(item => item.operation === operation.op && item.path === operation.path)
      || segment.failures.find(item => operationPointers(operation).some(pointer => pathsOverlap(item.path, pointer)))
    const current = valueAtPointer(baseline, variablesPointer(operation.path))
    return { path: operation.path, op: operation.op, ...(Object.hasOwn(operation, 'value') ? { submitted: clone(operation.value) } : {}),
      ...(current.exists ? { current: clone(current.value) } : {}), ...(failure?.allowed ? { allowed: failure.allowed } : {}),
      reason: failure ? failure.message : '同一段里的另一条改动没通过，这一条和它一起退回',
      ...(failure?.existingKeys ? { existingKeys: failure.existingKeys } : {}) }
  })).slice(0, 40)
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

function diffValues(before, after, path = '', result = []) {
  if (before === after || result.length >= 200) return result
  const beforeObject = before !== null && typeof before === 'object'
  const afterObject = after !== null && typeof after === 'object'
  if (beforeObject && afterObject && Array.isArray(before) === Array.isArray(after)) {
    if (Array.isArray(before)) {
      const length = Math.max(before.length, after.length)
      for (let i = 0; i < length && result.length < 200; i++) {
        diffValues(before[i], after[i], path + '/' + i, result)
      }
      return result
    }
    for (const key in before) {
      if (result.length >= 200) break
      if (!Object.prototype.hasOwnProperty.call(before, key)) continue
      diffValues(before[key], after[key], path + '/' + pointerSegment(key), result)
    }
    for (const key in after) {
      if (result.length >= 200) break
      if (!Object.prototype.hasOwnProperty.call(after, key) || Object.prototype.hasOwnProperty.call(before, key)) continue
      diffValues(undefined, after[key], path + '/' + pointerSegment(key), result)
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

/** Attribute final state changes to submitted operations and expose silent runtime rejection
 * and values outside the card's declared limits. */
// `operations` are the background's, `ruleOperations` the rule tools' (written ahead of them, one segment). The gate's
// segments say which of the background's operations failed; a failure outside them (the card's own scripts) fails the batch.
function auditMvuSettlement(before, after, operations, gate, target, ruleOperations, unchanged) {
  const allChanges = diffValues(before, after)
  const claimed = new Set()
  const checked = gate.check({ source: 'settlement', before, after, operations, ruleOperations })
  const failures = [...checked.failures]
  for (const operation of [...ruleOperations, ...operations]) {
    const eventCommits = shenghaoEventCommits(before, after, operation, target)
    const pointers = [...operationPointers(operation), ...eventCommits]
    const matches = []
    for (let index = 0; index < allChanges.length; index++) {
      if (pointers.some(function (pointer) { return pathsOverlap(allChanges[index].path, pointer) })) {
        matches.push(index)
        claimed.add(index)
      }
    }
    // A numeric batch can intentionally end where it started, including after a maxStep clamp.
    const keepsValue = ['replace', 'delta', 'add', 'insert'].includes(operation.op) && unchanged.has(variablesPointer(operation.path))
    if (matches.length === 0 && eventCommits.length === 0 && !keepsValue && operationNeedsMutation(operation, before)) {
      const segment = checked.segments.find(item => item.operations.includes(operation))
      const failure = { operation: operation.op, path: operation.path, rule: 'no-effect',
        message: '提交后该路径没有变化：路径不存在，或卡的脚本拒收了它。路径写错就照 existingKeys 改正后重交；路径和值都对却被拒收，说明卡不接受这次改动，原样重交不会有用，不交它即可',
        ...siblingKeys(before, operation.path), ...(segment ? { segment: segment.id } : {}) }
      failures.push(failure)
      segment?.failures.push(failure)
    }
  }
  return {
    changes: allChanges.filter(function (_change, index) { return claimed.has(index) }),
    sideEffects: allChanges.filter(function (_change, index) { return !claimed.has(index) }),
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

export function createMvuBackgroundTaskFrame(input = {}) {
  const currentVariables = clone(object(input.currentVariables))
  const variableSchema = clone(object(input.variableSchema || currentVariables.schema))
  const storyText = extractMvuStoryText(input.storyText)
  const messageId = Number(input.messageId)
  const swipeId = Number(input.swipeId)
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
    foregroundOutput: { storyText },
    authoritativeState: { currentVariables, variableSchema, variableLimits: Array.isArray(input.variableLimits) ? clone(input.variableLimits) : [],
      // The write gate's words for the prompt (the card's limits and the rules' constraints), from the same gate that checks.
      variableRules: createMvuWriteGate({ limits: Array.isArray(input.variableLimits) ? input.variableLimits : [], constraints: input.variableConstraints || null }).describe() },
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
  return {
    messages: [{
      id: frame.frameId + ':story',
      role: 'assistant',
      regexPlacement: 2,
      content: [{ type: 'text', text: str(output.storyText) }],
      source: { kind: 'plugin:dsh-tavern', form: 'mvu-final-story' }
    }],
    // Stable schema and rules precede the per-turn snapshot so the shared background prefix stays cacheable.
    turnContext: promptSection('variable_state', [
      PROMPT_PROSE.p001,
      formatMvuSchemaForPrompt(state.variableSchema || {}),
      ...(state.variableRules ? [promptSection('variable_limits', ['写入后不在范围内的那几条会退回重交，其余照常留下；写明自动收回的由程序按边界收回。', state.variableRules].join('\n'))] : []),
      ...(updateRules.length === 0 ? [] : [PROMPT_PROSE.p002, updateRules.join('\n\n')]),
      PROMPT_PROSE.p003,
      JSON.stringify(promptVariables(withToolOperations(state.currentVariables, toolOperationsOf(rules.toolResults || [])))),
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
      ...(rules.guidance ? [PROMPT_PROSE.p008, str(rules.guidance)] : [])
    ].join('\n')),
    system: promptSection('variable_settlement', [
      PROMPT_PROSE.p011,
      PROMPT_PROSE.p016,
      PROMPT_PROSE.p017
    ].join('\n')),
    tools: [...(rules.backfillTools || []), MVU_SUBMIT_UPDATE_TOOL]
  }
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
    return createMvuWriteGate({ limits: frame.authoritativeState.variableLimits, ownedPaths: frame.taskRules.ownedPaths, constraints: input.variableConstraints || null })
  }

  // `kept`: the background's operations an earlier attempt of this settlement already passed (segmented validation). They run
  // again with this submission from the same baseline, so the result equals saving them first; an operation of this
  // submission that touches a kept path is ignored (a kept delta sent twice would add twice).
  async function applySubmission(input, frame, submission, diagnosticId, backfill = {}, kept = []) {
    const gate = gateOf(input, frame)
    const rows = toolRowsWith(input, frame.taskRules.toolResults, backfill)
    submission = resolveSubmissionPaths(submission, input.currentVariables)
    // The tools' values are the host's to write: the background's operations on those paths are dropped (its copy of
    // a tool value, or a guess at it, would only race the settled one) and recorded, the rest is written after them.
    const own = resolveSubmissionPaths({ operations: toolOperationsOf(rows) }, input.currentVariables).operations
    // A tool writing a whole new object (a rules party's new member page) claims only the rule-owned paths inside it
    // (ownedPaths): the rest of the page, like a colleague's name and ARC, is the background's to fill in after it.
    const ruled = frame.taskRules.ownedPaths.length > 0
    const claims = own.filter(item => !(ruled && item.value && typeof item.value === 'object' && !Array.isArray(item.value)))
    const owned = [...claims.map(item => variablesPointer(item.path)), ...frame.taskRules.ownedPaths.map(variablesPointer)]
    if (owned.length) {
      const dropped = []
      submission = { ...submission, operations: submission.operations.filter(operation => {
        const hit = operationPointers(operation).some(pointer => owned.some(item => pathsOverlap(pointer, item)))
        if (hit) dropped.push(operation)
        return !hit
      }) }
      if (dropped.length) {
        try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'tool-paths-dropped', operations: dropped }) } catch { /* Diagnostics must not change settlement behaviour. */ }
      }
    }
    let damper = null
    if (input.narrativeDamperRuling) {
      const clampedResult = clampMvuSubmissionOperationsWithReport(submission, input.currentVariables, input.narrativeDamperRuling)
      submission = clampedResult.submission
      damper = clampedResult.report
    }
    const keptPointers = kept.flatMap(operationPointers)
    const ignored = submission.operations.filter(operation => operationPointers(operation).some(pointer => keptPointers.some(item => pathsOverlap(pointer, item))))
    // The host computes the numbers from the same baseline, including when replaying kept operations.
    const prepared = gate.prepare([...kept, ...submission.operations.filter(operation => !ignored.includes(operation))],
      withToolOperations(input.currentVariables, own))
    submission = { ...submission, operations: prepared.operations }
    // The durable copy holds the background's share only: a redelivery adds the tools' operations again, from the same records.
    if (input.onSubmission) await input.onSubmission(clone(Object.keys(backfill).length ? { ...submission, toolBackfill: backfill } : submission))
    const background = submission.operations
    if (own.length) submission = { ...submission, operations: [...own, ...background] }
    const applied = await options.runtime.settleMvuUpdate({
      compactResult: true,
      durable: Boolean(input.onSubmission), signal: input.signal,
      operationId: input.operationId,
      chatId: input.chatId, branchId: input.branchId, basedOnRevision: input.basedOnRevision,
      sessionId: input.sessionId, messageId: input.messageId, swipeId: input.swipeId,
      expectedLifecycleRevision: input.expectedLifecycleRevision, diagnosticId,
      baselineVariables: input.currentVariables,
      // Card constraints must see the same setup/Helper facts as the model, including durable retries.
      storyText: [...frame.taskRules.helperContext, frame.foregroundOutput.storyText].filter(Boolean).join('\n\n'),
      command: formatMvuUpdateCommand(submission),
      validate: ({ before, after }) => auditMvuSettlement(before, after, background, gate, input, own, prepared.unchanged)
    })
    if (applied.deferred === true || applied.stale === true) return { applied, damper }
    const projected = applied.context?.messages?.[input.messageId]
    const after = clone(applied.variables || projected?.variables || {})
    const audit = applied.validation || auditMvuSettlement(input.currentVariables, after, background, gate, input, own, prepared.unchanged)
    const rolledBack = applied.rejected === true
    const changes = rolledBack ? [] : audit.changes
    const sideEffects = rolledBack ? [] : audit.sideEffects
    const status = audit.failures.length > 0
      ? (changes.length > 0 ? 'partial' : 'error')
      : (changes.length > 0 ? 'updated' : 'unchanged')
    if (audit.warnings?.length) {
      try { await options.diagnostics?.record(input.sessionId, { diagnosticId, operationId: input.operationId, chatId: input.chatId, branchId: input.branchId, messageId: input.messageId, swipeId: input.swipeId, stage: 'script-writes-out-of-limits', warnings: audit.warnings }) } catch { /* Diagnostics must not change settlement behaviour. */ }
    }
    return { applied, after, audit, rolledBack, changes, sideEffects, status, effect: applied.effect, damper, background, ignored, clamped: prepared.clamped }
  }

  function pendingReceipt(applied, diagnosticId, damper = null) {
    const reasons = {
      'claim-timeout': '任务领取超时，变量操作已保存，等待重新投递；无需反复重载 MVU。',
      'runtime-busy': '执行器正在处理其他任务，变量操作已保存，等待空闲后继续。',
      'runtime-not-ready': 'MVU 执行器尚未就绪，变量操作已保存，就绪后自动继续。',
      'delivery-interrupted': '任务投递中断，变量操作已保存，等待重新投递。'
    }
    const deferredReason = Object.hasOwn(reasons, applied.deferredReason) ? applied.deferredReason : 'runtime-not-ready'
    return { version: 1, status: 'pending', deferredReason, summary: reasons[deferredReason], diagnosticId, changes: [], sideEffects: [], failures: [], ...(damper ? { damper } : {}) }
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
      return { frame, submission, variables: clone(input.currentVariables),
        receipt: pendingReceipt(outcome.applied, diagnosticId, resolvedDamper) }
    }
    if (outcome.applied.stale === true) {
      return { frame, submission, receipt: { version: 1, status: 'stale', summary: '变量结算目标已经变化，迟到结果未写入。', diagnosticId, changes: [], sideEffects: [], failures: [], ...(resolvedDamper ? { damper: resolvedDamper } : {}) } }
    }
    const result = {
      frame, submission, variables: outcome.after, effect: outcome.effect,
      receipt: { version: 1, status: outcome.status, summary: '', diagnosticId,
        runtimeDiagnostics: outcome.applied.diagnostics || [], changes: outcome.changes,
        sideEffects: outcome.sideEffects, failures: outcome.audit.failures,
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
          ...(feedback?.segmented ? { segmented: true, kept: feedback.kept, rejected: feedback.rejected, note: feedback.note } : { currentVariables: promptVariables(withToolOperations(input.currentVariables, toolOperationsOf(toolRowsWith(input, frame.taskRules.toolResults, backfill)))) }),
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
      if (applied.applied.deferred === true) {
        await record('deferred')
        const receipt = pendingReceipt(applied.applied, diagnosticId, applied.damper)
        feedback = { ok: false, retryable: false, deferred: true, deferredReason: receipt.deferredReason, error: receipt.summary }
        result = { variables: clone(input.currentVariables), submission: { operations: applied.background || submission.operations },
          receipt }
        return feedback
      }
      if (applied.applied.stale === true) {
        await record('stale')
        feedback = { ok: false, retryable: false, error: '变量结算目标已经变化，迟到结果未写入。' }
        result = { receipt: { version: 1, status: 'stale', summary: feedback.error, changes: [], sideEffects: [], failures: [], ...(applied.damper ? { damper: applied.damper } : {}) } }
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
          ...(dropped.length ? { dropped } : {}),
          ...(applied.clamped.length ? { clamped: applied.clamped } : {}),
          ...(applied.damper ? { damper: applied.damper } : {}) }
      }
      if (input.onPrepared && audit.failures.length === 0) await input.onPrepared(clone(result))
      const segments = !final && rolledBack && applied.applied.retryable === true ? segmentedRejection(audit) : null
      if (segments) {
        kept = segments.kept
        rejectedRows = rejectionRows(segments.rejected, withToolOperations(input.currentVariables, toolOperationsOf(toolRowsWith(input, frame.taskRules.toolResults, backfill))))
        feedback = {
          ok: false, retryable: attempt < maxAttempts, rolledBack: true, segmented: true,
          kept: [...new Set(kept.map(operation => operation.path))],
          ...(applied.ignored.length ? { ignored: [...new Set(applied.ignored.map(operation => operation.path))] } : {}),
          rejected: rejectedRows,
          runtimeDiagnostics: applied.applied.diagnostics || [],
          note: 'kept 里的改动已经留下，不要再交（再交会被忽略）；只重交 rejected 里改好的几条，放弃它们就交空数组 operations: []。',
          attemptsRemaining: maxAttempts - attempt
        }
      } else feedback = {
        ok: audit.failures.length === 0,
        retryable: !final && rolledBack && applied.applied.retryable === true && attempt < maxAttempts,
        rolledBack, status, changes, failures: audit.failures,
        ...(applied.ignored.length ? { ignored: [...new Set(applied.ignored.map(operation => operation.path))] } : {}),
        ...(dropped.length ? { dropped } : {}),
        runtimeDiagnostics: applied.applied.diagnostics || [],
        ...(audit.failures.length === 0 ? {} : { error: '变量更新未通过校验：请对照 rejectedOperations 的提交值与执行后值检查人物卡约束，修正后提交完整 operations。原样重试会得到同样的结果。', rejectedOperations: rejectedOperations(applied.background, audit.failures, after), ...retryPromptState(after, frame.authoritativeState.variableSchema) }),
        attemptsRemaining: maxAttempts - attempt
      }
      await record('result', { status, rolledBack, retryable: feedback.retryable, segmented: Boolean(segments), variables: variableDiagnosticSummary(after), changes, sideEffects, failures: audit.failures, runtimeDiagnostics: applied.applied.diagnostics || [] })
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
