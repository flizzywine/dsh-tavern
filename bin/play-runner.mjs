import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { polishSegments } from '../tavern-plugin/lib/domain/polish-records.js'
import { normalizeStyleReferenceInjection } from '../tavern-plugin/lib/domain/style-reference-recall.js'
import { detectAndDecodeTextResource } from '../tavern-plugin/lib/domain/text-encoding.js'
import { evaluateMvuVarAssertions, extractSessionVarFloors, normalizeEvalLimits } from './lib/mvu-assertions.mjs'
import {
  assertNoStyleReferenceConflict,
  extractStoryMessages,
  latestAssistantSignature,
  normalizePresetArg,
  resolveCardArg,
  resolvePresetArg,
  resolveScriptArg,
  splitProviderModel,
  summarizeNativeTrace,
  waitForTurnCompletion,
} from './play-cli.mjs'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

const SUPPORTED_ACTIONS = new Set(['play', 'new', 'say', 'send', 'config', 'regen', 'polish', 'rollback', 'trace'])
const POLISH_ALLOWED_KEYS = new Set(['enabled', 'mode', 'model', 'guidance', 'guidanceFile', 'timeoutMs'])

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function validateStyleReferenceInjection(value, context = '顶层') {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') {
    throw new Error(`${context} styleReferenceInjection 必须是字符串（支持：after、before、last）`)
  }
  const normalized = normalizeStyleReferenceInjection(value.trim())
  if (!normalized) {
    throw new Error(`${context} styleReferenceInjection 取值无效：${JSON.stringify(value)}（支持：after、before、last）`)
  }
  return normalized
}

function validatePolishShape(raw, context = '顶层') {
  if (raw === undefined || raw === null || raw === false) return
  if (raw === true) return
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase()
    if (['none', 'off', 'auto'].includes(trimmed)) return
    throw new Error(`${context} polish 取值无效：${JSON.stringify(raw)}（支持：none、auto、布尔值或配置对象）`)
  }
  if (!isPlainObject(raw)) {
    throw new Error(`${context} polish 取值无效：${JSON.stringify(raw)}（支持：none、auto、布尔值或配置对象）`)
  }
  const unknown = Object.keys(raw).filter(k => !POLISH_ALLOWED_KEYS.has(k))
  if (unknown.length > 0) {
    throw new Error(`${context} polish 包含不支持的字段：${unknown.join(', ')}（支持：${[...POLISH_ALLOWED_KEYS].join(', ')}）`)
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    throw new Error(`${context} polish.enabled 必须是布尔值`)
  }
  if (raw.mode !== undefined) {
    if (typeof raw.mode !== 'string' || !['auto', 'none', 'off'].includes(raw.mode.trim().toLowerCase())) {
      throw new Error(`${context} polish.mode 取值无效：${JSON.stringify(raw.mode)}（支持：auto、none）`)
    }
  }
  if (raw.guidance !== undefined && raw.guidance !== null && typeof raw.guidance !== 'string') {
    throw new Error(`${context} polish.guidance 必须是字符串`)
  }
  if (raw.guidanceFile !== undefined && raw.guidanceFile !== null && typeof raw.guidanceFile !== 'string') {
    throw new Error(`${context} polish.guidanceFile 必须是字符串（或 none）`)
  }
  const hasGuidance = typeof raw.guidance === 'string' && raw.guidance.trim() !== ''
  const hasGuidanceFile = typeof raw.guidanceFile === 'string' && !['', 'none', 'off'].includes(raw.guidanceFile.trim().toLowerCase())
  if (hasGuidance && hasGuidanceFile) {
    throw new Error(`${context} polish.guidance 与 polish.guidanceFile 不能同时配置`)
  }
  if (raw.timeoutMs !== undefined) {
    if (!Number.isSafeInteger(raw.timeoutMs) || raw.timeoutMs < 1000 || raw.timeoutMs > 1800000) {
      throw new Error(`${context} polish.timeoutMs 必须是 1000 到 1800000 之间的整数`)
    }
  }
}

function hasActiveStyleOrPolish(config) {
  const hasStyleRef = typeof config.styleReference === 'string' && !['', 'none', 'off'].includes(config.styleReference.trim().toLowerCase())
  const hasStyleFile = typeof config.styleReferenceFile === 'string' && !['', 'none', 'off'].includes(config.styleReferenceFile.trim().toLowerCase())
  const hasStyleInj = typeof config.styleReferenceInjection === 'string' && config.styleReferenceInjection.trim() !== ''
  const p = config.polish
  const hasPolish = p === true
    || (typeof p === 'string' && p.trim().toLowerCase() === 'auto')
    || (isPlainObject(p) && p.enabled !== false && !['none', 'off'].includes(str(p.mode).trim().toLowerCase()))
  return hasStyleRef || hasStyleFile || hasStyleInj || hasPolish
}

async function parseConfigText(filePath, text) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.json') return JSON.parse(text)
  const { parse } = await import('yaml')
  return parse(text)
}

export async function loadPlayScenarioConfig(targetPath) {
  let absolute = path.resolve(targetPath)
  const info = await stat(absolute).catch(() => null)
  if (!info) throw new Error('测试配置文件不存在：' + absolute)
  if (info.isDirectory()) {
    const yamlCandidate = path.join(absolute, 'scenario.yaml')
    const jsonCandidate = path.join(absolute, 'scenario.json')
    if (await stat(yamlCandidate).catch(() => null)) absolute = yamlCandidate
    else if (await stat(jsonCandidate).catch(() => null)) absolute = jsonCandidate
    else throw new Error('目录中未找到 scenario.yaml 或 scenario.json：' + absolute)
  }
  const raw = await readFile(absolute, 'utf8')
  const config = await parseConfigText(absolute, raw)
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('测试配置必须是 YAML 或 JSON 对象')
  }
  if (!Array.isArray(config.steps) || config.steps.length === 0) {
    throw new Error('测试配置必须包含非空的 steps 数组')
  }
  if (Object.hasOwn(config, 'styleReference') && config.styleReference !== null && typeof config.styleReference !== 'string') {
    throw new Error('顶层 styleReference 必须是字符串（剧本文件名/名称或 none）')
  }
  if (Object.hasOwn(config, 'styleReferenceFile') && config.styleReferenceFile !== null && typeof config.styleReferenceFile !== 'string') {
    throw new Error('顶层 styleReferenceFile 必须是字符串（文件路径或 none）')
  }
  if (Object.hasOwn(config, 'styleReference') && Object.hasOwn(config, 'styleReferenceFile')
    && config.styleReference !== null && config.styleReferenceFile !== null) {
    throw new Error('顶层 styleReference 与 styleReferenceFile 不能同时配置')
  }
  if (Object.hasOwn(config, 'styleReferenceInjection')) {
    validateStyleReferenceInjection(config.styleReferenceInjection, '顶层')
  }
  if (Object.hasOwn(config, 'polish')) {
    validatePolishShape(config.polish, '顶层')
  }
  const topActiveStyleOrPolish = hasActiveStyleOrPolish(config)
  for (let i = 0; i < config.steps.length; i++) {
    const step = config.steps[i]
    if (!step || typeof step !== 'object') {
      throw new Error(`第 ${i + 1} 步配置无效`)
    }
    if (step.action === 'card' && (topActiveStyleOrPolish || hasActiveStyleOrPolish(step))) {
      throw new Error(`第 ${i + 1} 步 action: card 不能与文风参考或精修配置并用`)
    }
    if (!SUPPORTED_ACTIONS.has(step.action)) {
      throw new Error(`第 ${i + 1} 步 action 不支持：${str(step?.action || '(空)')}（支持：${[...SUPPORTED_ACTIONS].join(', ')}）`)
    }
    if ((step.action === 'play' || step.action === 'new') && step.mode === 'card' && (topActiveStyleOrPolish || hasActiveStyleOrPolish(step))) {
      throw new Error(`第 ${i + 1} 步为卡片工作台（mode: card），不能与文风参考或精修配置并用`)
    }
    if (Object.hasOwn(step, 'styleReference') && step.styleReference !== null && typeof step.styleReference !== 'string') {
      throw new Error(`第 ${i + 1} 步 styleReference 必须是字符串（剧本文件名/名称或 none）`)
    }
    if (Object.hasOwn(step, 'styleReferenceFile') && step.styleReferenceFile !== null && typeof step.styleReferenceFile !== 'string') {
      throw new Error(`第 ${i + 1} 步 styleReferenceFile 必须是字符串（文件路径或 none）`)
    }
    if (Object.hasOwn(step, 'styleReference') && Object.hasOwn(step, 'styleReferenceFile')
      && step.styleReference !== null && step.styleReferenceFile !== null) {
      throw new Error(`第 ${i + 1} 步 styleReference 与 styleReferenceFile 不能同时配置`)
    }
    if (Object.hasOwn(step, 'styleReferenceInjection')) {
      validateStyleReferenceInjection(step.styleReferenceInjection, `第 ${i + 1} 步`)
    }
    if (Object.hasOwn(step, 'polish')) {
      validatePolishShape(step.polish, `第 ${i + 1} 步`)
    }
    if (step.action === 'polish') {
      if (step.guidance !== undefined && step.guidance !== null && typeof step.guidance !== 'string') {
        throw new Error(`第 ${i + 1} 步 polish.guidance 必须是字符串`)
      }
      if (step.guidanceFile !== undefined && step.guidanceFile !== null && typeof step.guidanceFile !== 'string') {
        throw new Error(`第 ${i + 1} 步 polish.guidanceFile 必须是字符串（或 none）`)
      }
      const hasG = typeof step.guidance === 'string' && step.guidance.trim() !== ''
      const hasGF = typeof step.guidanceFile === 'string' && !['', 'none', 'off'].includes(step.guidanceFile.trim().toLowerCase())
      if (hasG && hasGF) {
        throw new Error(`第 ${i + 1} 步 polish 的 guidance 与 guidanceFile 不能同时配置`)
      }
    }
  }
  return {
    ...config,
    name: str(config.name || path.basename(absolute)),
    file: absolute,
    timeoutMs: Number.isFinite(Number(config.timeoutMs)) && Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 180000,
    waitBg: config.waitBg !== false,
    strictMvu: config.strictMvu === true,
    continueOnFailure: config.continueOnFailure === true,
  }
}

export function evaluateStepExpectations(expect = {}, context = {}) {
  const { text = '', state = {}, trace = null, varsBefore = undefined, varsAfter = undefined, variableSchema = null, variableLimits = null } = context
  const results = []
  if (!expect || typeof expect !== 'object') return results

  if (expect.minChars !== undefined) {
    results.push({ check: 'minChars', expected: expect.minChars, actual: text.length, passed: text.length >= expect.minChars })
  }
  if (expect.maxChars !== undefined) {
    results.push({ check: 'maxChars', expected: expect.maxChars, actual: text.length, passed: text.length <= expect.maxChars })
  }
  for (const needle of Array.isArray(expect.contains) ? expect.contains : []) {
    results.push({ check: 'contains', expected: needle, actual: text.includes(needle), passed: text.includes(needle) })
  }
  for (const needle of Array.isArray(expect.notContains) ? expect.notContains : []) {
    results.push({ check: 'notContains', expected: needle, actual: !text.includes(needle), passed: !text.includes(needle) })
  }
  for (const item of Array.isArray(expect.state) ? expect.state : []) {
    const actual = str(item.path).split('.').reduce((acc, key) => acc?.[key], state)
    results.push({
      check: `state:${item.path}`,
      expected: item.equals,
      actual,
      passed: isDeepStrictEqual(actual, item.equals),
    })
  }
  if (expect.hasForegroundError !== undefined) {
    const actual = Boolean(state?.foregroundError)
    results.push({
      check: 'hasForegroundError',
      expected: Boolean(expect.hasForegroundError),
      actual,
      passed: actual === Boolean(expect.hasForegroundError),
    })
  }
  if (expect.backgroundRunsMin !== undefined) {
    const actual = Array.isArray(trace?.background?.runs) ? trace.background.runs.length : 0
    results.push({
      check: 'backgroundRunsMin',
      expected: expect.backgroundRunsMin,
      actual,
      passed: actual >= expect.backgroundRunsMin,
    })
  }
  if (Array.isArray(expect.toolCallsContains) && expect.toolCallsContains.length > 0) {
    const called = new Set()
    for (const turn of trace?.foreground?.trace?.turns || []) {
      for (const tc of turn.toolCalls || []) if (tc?.name) called.add(tc.name)
    }
    for (const agent of trace?.background?.agents || []) {
      for (const turn of agent?.trace?.turns || []) {
        for (const tc of turn.toolCalls || []) if (tc?.name) called.add(tc.name)
      }
    }
    for (const name of expect.toolCallsContains) {
      results.push({
        check: 'toolCallsContains',
        expected: name,
        actual: [...called],
        passed: called.has(name),
      })
    }
  }
  if (expect.vars !== undefined || expect.forbidPaths !== undefined || expect.validateLimits === true || expect.validateSchema === true) {
    let resolvedBefore = varsBefore
    let resolvedAfter = varsAfter
    let resolvedSchema = variableSchema
    if (resolvedAfter === undefined) {
      const floors = extractSessionVarFloors(state)
      if (floors.length > 0) {
        resolvedAfter = floors.at(-1).variables
        if (resolvedBefore === undefined && floors.length > 1) {
          resolvedBefore = floors.at(-2).variables
        }
        if (!resolvedSchema) resolvedSchema = floors.at(-1).schema
      }
    }
    const limits = normalizeEvalLimits(variableLimits, resolvedAfter?.stat_data || resolvedAfter)
    results.push(...evaluateMvuVarAssertions(expect.vars, {
      before: resolvedBefore || {},
      after: resolvedAfter || {},
      schema: resolvedSchema || resolvedAfter?.schema || null,
      limits,
      extraForbidPaths: Array.isArray(expect.forbidPaths) ? expect.forbidPaths : [],
      validateLimits: expect.validateLimits === true,
      validateSchema: expect.validateSchema === true,
    }))
  }
  return results
}

function normalizeModelSpec(spec, fallback = null) {
  if (spec === null) return null
  if (!spec && !fallback) return null
  if (typeof spec === 'string') {
    const pm = splitProviderModel('', spec)
    if (!pm.provider || !pm.model) throw new Error('模型格式无效（应为 provider/model）：' + spec)
    return pm
  }
  const merged = { ...(fallback || {}), ...(spec || {}) }
  if (!merged.provider || !merged.model) return null
  return {
    provider: str(merged.provider).trim(),
    model: str(merged.model).trim(),
    ...(merged.reasoningEffort ? { reasoningEffort: str(merged.reasoningEffort).trim() } : {}),
  }
}

async function collectSessionTrace(client, sessionId, { scope = 'all', includeRequests = false } = {}) {
  const wantFg = scope === 'fg' || scope === 'all'
  const wantBg = scope === 'bg' || scope === 'all'
  const [stateRes, requestsRes] = await Promise.all([
    client.rpc('gameplay.state', { sessionId }),
    client.rpc('gameplay.requests', { sessionId }).catch(() => ({ requests: [] })),
  ])
  const chat = stateRes?.chat || {}
  const allRequests = Array.isArray(requestsRes?.requests) ? requestsRes.requests : []
  const result = {}
  if (wantFg) {
    const fgNative = await client.rpc('gameplay.native', { sessionId })
    result.foreground = {
      nativeSessionId: sessionId,
      trace: summarizeNativeTrace(fgNative?.events || []),
      requests: allRequests
        .filter(r => r?.scope !== 'background')
        .map(r => (includeRequests ? r : { id: r.id, scope: r.scope, turn: r.turn, status: r.status, provider: r.request?.provider, model: r.request?.model, reasoningEffort: r.request?.reasoningEffort || null, usage: r.usage || null })),
    }
  }
  if (wantBg) {
    const bgRunsRes = await client.rpc('getBackgroundRuns', { sessionId }).catch(() => null)
    const runs = Array.isArray(bgRunsRes?.runs) ? bgRunsRes.runs : []
    const agentIds = new Set()
    if (typeof chat.backgroundSessionId === 'string' && chat.backgroundSessionId) agentIds.add(chat.backgroundSessionId)
    for (const run of runs) if (typeof run?.agentSessionId === 'string' && run.agentSessionId) agentIds.add(run.agentSessionId)
    const agents = []
    for (const nativeSessionId of agentIds) {
      const res = await client.rpc('gameplay.native', { sessionId, nativeSessionId }).catch(() => null)
      if (res && Array.isArray(res.events)) {
        agents.push({ nativeSessionId, trace: summarizeNativeTrace(res.events) })
      }
    }
    result.background = {
      activity: stateRes?.activity || null,
      runs,
      agents,
      requests: allRequests
        .filter(r => r?.scope === 'background')
        .map(r => (includeRequests ? r : { id: r.id, scope: r.scope, task: r.task, turn: r.turn, status: r.status, provider: r.request?.provider, model: r.request?.model, reasoningEffort: r.request?.reasoningEffort || null, usage: r.usage || null })),
    }
  }
  return result
}

async function loadTextFileWithLookup(fileQuery, baseDir = '', label = '文件') {
  if (fileQuery === undefined) return undefined
  if (fileQuery === null) return { path: null, text: null }
  if (typeof fileQuery !== 'string') throw new Error(`${label}路径必须是字符串（或 none）`)
  const trimmed = fileQuery.trim()
  if (!trimmed || trimmed === 'none' || trimmed === 'off') return { path: '', text: '' }
  const candidates = path.isAbsolute(trimmed)
    ? [trimmed]
    : [
        ...(baseDir ? [path.resolve(baseDir, trimmed)] : []),
        path.resolve(trimmed),
        path.resolve('testsets', trimmed),
      ]
  for (const candidate of new Set(candidates)) {
    const info = await stat(candidate).catch(() => null)
    if (info && info.isFile()) {
      return { path: candidate, text: detectAndDecodeTextResource(await readFile(candidate)).text }
    }
  }
  throw new Error(`未找到${label}：${trimmed}（已查找：${[...new Set(candidates)].join(', ')}）`)
}

export async function loadSystemAppendFromFile(fileQuery, baseDir = '') {
  return loadTextFileWithLookup(fileQuery, baseDir, 'system 附加指令文件')
}

export async function loadStyleReferenceFromFile(fileQuery, baseDir = '') {
  return loadTextFileWithLookup(fileQuery, baseDir, '文风参考文件')
}

export async function loadPolishGuidanceFromFile(fileQuery, baseDir = '') {
  return loadTextFileWithLookup(fileQuery, baseDir, '精修指导文件')
}

async function resolvePolishConfig(raw, baseDir, fallback = null, context = '顶层') {
  validatePolishShape(raw, context)
  if (raw === undefined) {
    return fallback ? { ...fallback } : { enabled: false, mode: 'none', model: undefined, guidance: '', guidanceFile: '', timeoutMs: undefined }
  }
  if (raw === null || raw === false) {
    return { enabled: false, mode: 'none', model: undefined, guidance: '', guidanceFile: '', timeoutMs: undefined }
  }
  if (raw === true) {
    return { enabled: true, mode: 'auto', model: fallback?.model, guidance: fallback?.guidance || '', guidanceFile: fallback?.guidanceFile || '', timeoutMs: fallback?.timeoutMs }
  }
  if (typeof raw === 'string') {
    const mode = raw.trim().toLowerCase()
    if (mode === 'none' || mode === 'off') {
      return { enabled: false, mode: 'none', model: undefined, guidance: '', guidanceFile: '', timeoutMs: undefined }
    }
    return { enabled: true, mode: 'auto', model: fallback?.model, guidance: fallback?.guidance || '', guidanceFile: fallback?.guidanceFile || '', timeoutMs: fallback?.timeoutMs }
  }
  const modeStr = raw.mode !== undefined ? str(raw.mode).trim().toLowerCase() : undefined
  const enabled = raw.enabled === false || modeStr === 'none' || modeStr === 'off' ? false : true
  let guidance = raw.guidance !== undefined ? (raw.guidance === null ? '' : str(raw.guidance)) : (fallback?.guidance || '')
  let guidanceFile = fallback?.guidanceFile || ''
  if (Object.hasOwn(raw, 'guidanceFile')) {
    const loaded = await loadPolishGuidanceFromFile(raw.guidanceFile, baseDir)
    guidance = loaded?.text || ''
    guidanceFile = loaded?.path || ''
  }
  const model = Object.hasOwn(raw, 'model') ? normalizeModelSpec(raw.model) : fallback?.model
  const timeoutMs = raw.timeoutMs !== undefined ? raw.timeoutMs : fallback?.timeoutMs
  return {
    enabled,
    mode: enabled ? 'auto' : 'none',
    model,
    guidance,
    guidanceFile,
    timeoutMs,
  }
}

async function callPolishWithTimeout(client, payload, timeoutMs) {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return await client.rpc('gameplay.polish', payload)
  }
  let timer = null
  try {
    return await Promise.race([
      client.rpc('gameplay.polish', payload),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`精修超时（超过 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`)
          err.code = 'POLISH_TIMEOUT'
          reject(err)
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function escapeHtml(value) {
  return str(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatTimestampForFilename(date = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function defaultHtmlReportPath(scenarioFile, jsonOut = '') {
  if (jsonOut) {
    const absJson = path.resolve(jsonOut)
    const parsed = path.parse(absJson)
    return path.join(parsed.dir, `${parsed.name}.html`)
  }
  const absFile = path.resolve(scenarioFile)
  const dir = path.dirname(absFile)
  const stem = path.basename(absFile, path.extname(absFile)) === 'scenario'
    ? path.basename(dir)
    : path.basename(absFile, path.extname(absFile))
  const stamp = formatTimestampForFilename()
  const parts = absFile.split(path.sep)
  const testsetsIdx = parts.lastIndexOf('testsets')
  if (testsetsIdx >= 0) {
    const testsetsRoot = parts.slice(0, testsetsIdx + 1).join(path.sep) || path.sep
    return path.join(testsetsRoot, 'results', `${stem}-${stamp}.html`)
  }
  return path.join(dir, 'reports', `${stem}-${stamp}.html`)
}

function renderPolishParagraphsHtml(segments, side, scopeId) {
  const paragraphs = [[]]
  function push(text, wrap) {
    String(text).split(/\n+/).forEach((piece, index) => {
      if (index > 0) paragraphs.push([])
      if (piece) paragraphs[paragraphs.length - 1].push(wrap ? wrap(piece) : escapeHtml(piece))
    })
  }
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (segment.kind === 'same') {
      push(segment.text)
      continue
    }
    const n = Number(segment.n) || 0
    const reasonAttr = escapeHtml(segment.reason || '修改')
    const dataAttrs = `data-polish-scope="${escapeHtml(scopeId)}" data-polish-n="${n}" data-polish-reason="${reasonAttr}"`
    if (side === 'before') {
      push(segment.find, piece => `<del class="dsh-polish-mark" ${dataAttrs}>${escapeHtml(piece)}</del>`)
    } else if (segment.replace) {
      push(segment.replace, piece => `<ins class="dsh-polish-mark" ${dataAttrs}>${escapeHtml(piece)}</ins>`)
    } else {
      paragraphs[paragraphs.length - 1].push(`<span class="dsh-polish-cut" ${dataAttrs}>（删去）</span>`)
    }
    paragraphs[paragraphs.length - 1].push(`<sup class="dsh-polish-badge dsh-polish-n${n % 8}" ${dataAttrs}>${n}</sup>`)
  }
  return paragraphs.filter(children => children.length > 0).map(children => `<p>${children.join('')}</p>`).join('')
}

function renderPolishBlockHtml(step) {
  const p = step.polish
  if (!p) return ''
  const okEdits = (Array.isArray(p.edits) ? p.edits : []).filter(e => e && (e.status === 'ok' || (e.status === undefined && e.find !== undefined && e.replace !== undefined)))
  const segments = Array.isArray(p.comparison?.segments) && p.comparison.segments.length
    ? p.comparison.segments
    : (p.changed && p.beforeText ? polishSegments(p.beforeText, okEdits) : [])
  const editSegments = segments.filter(s => s && s.kind === 'edit').sort((a, b) => a.n - b.n)
  const pModel = p.model ? `${p.model.provider}/${p.model.model}${p.model.reasoningEffort ? ` (${p.model.reasoningEffort})` : ''}` : ''
  const turnNum = p.turn ?? step.turn
  const seconds = p.comparison?.seconds ?? (p.durationMs ? Math.max(1, Math.round(p.durationMs / 1000)) : 0)
  const prefix = p.auto ? '自动精修 · ' : ''
  const isPassThrough = Boolean(p.passedThrough || p.error || p.status === 'timeout' || p.status === 'failed' || p.status === 'fallback')
  const count = p.comparison?.count ?? editSegments.length ?? okEdits.length

  let summaryTitle = ''
  if (p.status === 'timeout') {
    summaryTitle = `${prefix}精修超时（已放行原文）${pModel ? ` · ${pModel}` : ''}`
  } else if (p.status === 'failed' || p.error) {
    summaryTitle = `${prefix}精修失败（已放行原文）${pModel ? ` · ${pModel}` : ''}`
  } else if (p.status === 'fallback') {
    summaryTitle = `${prefix}精修降级（已放行原文）${pModel ? ` · ${pModel}` : ''}`
  } else if (p.changed) {
    summaryTitle = `${prefix}第 ${turnNum ?? '?'} 轮 · 改了 ${count} 处${seconds ? ` · 用时 ${seconds} 秒` : ''}${pModel ? ` · ${pModel}` : ''}`
  } else {
    summaryTitle = `${prefix}第 ${turnNum ?? '?'} 轮 · 无需修改${seconds ? ` · 用时 ${seconds} 秒` : ''}${pModel ? ` · ${pModel}` : ''}`
  }

  let undoBadgeHtml = ''
  if (p.undone) {
    undoBadgeHtml = '<span class="dsh-polish-status is-undone">已撤销</span>'
  } else if (p.undoable) {
    undoBadgeHtml = '<span class="dsh-polish-status is-undoable">可撤销</span>'
  } else if (p.changed) {
    undoBadgeHtml = `<span class="dsh-polish-status is-locked" title="${escapeHtml(p.undoStateNote || '当前轮次已非可撤销状态')}">不可撤销${p.undoStateNote ? `（${escapeHtml(p.undoStateNote)}）` : ''}</span>`
  } else if (isPassThrough) {
    undoBadgeHtml = '<span class="dsh-polish-status is-warn">已放行原文</span>'
  }

  const noticeText = p.reason || (p.error ? `精修失败，已放行原文：${p.error}` : '')
  const noticeHtml = noticeText
    ? `<div class="dsh-polish-notice${isPassThrough ? ' is-warn' : ''}">${escapeHtml(noticeText)}</div>`
    : ''

  const scopeId = `polish-step-${step.index}`
  let bodyHtml = ''
  if (p.changed && segments.length) {
    const beforeHtml = renderPolishParagraphsHtml(segments, 'before', scopeId)
    const afterHtml = renderPolishParagraphsHtml(segments, 'after', scopeId)
    const reasonsHtml = editSegments.length
      ? `<ol class="dsh-polish-reasons">${editSegments.map(seg => `<li><span class="dsh-polish-badge dsh-polish-n${seg.n % 8}">${seg.n}</span>${escapeHtml(seg.reason || '修改')}</li>`).join('')}</ol>`
      : ''
    bodyHtml = `
      <div class="dsh-polish-cols">
        <div class="dsh-polish-col"><h4>原文</h4>${beforeHtml}</div>
        <div class="dsh-polish-col"><h4>精修</h4>${afterHtml}</div>
      </div>
      ${reasonsHtml}`
  } else if (!isPassThrough) {
    bodyHtml = '<p class="dsh-polish-empty">本轮审稿未发现需要修改之处，保留原文。</p>'
  }

  return `
    <details class="dsh-tavern-polish-compare dsh-polish-fold"${p.changed || isPassThrough ? ' open' : ''}>
      <summary class="dsh-polish-summary">
        <span class="dsh-polish-summary-title">${escapeHtml(summaryTitle)}</span>
        ${undoBadgeHtml}
      </summary>
      <div class="dsh-polish-body">
        ${noticeHtml}
        ${bodyHtml}
      </div>
    </details>`
}

export function renderScenarioReportHtml(report) {
  const statusText = report.passed ? '通过' : '失败'
  const statusClass = report.passed ? 'pass' : 'fail'
  const modelLabel = report.model
    ? `${report.model.provider}/${report.model.model}${report.model.reasoningEffort ? ` (${report.model.reasoningEffort})` : ''}`
    : '-'
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })
  const hasAnyPolish = (report.steps || []).some(step => Boolean(step.polish))

  const stepCards = (report.steps || []).map(step => {
    const stepClass = step.passed ? 'pass' : 'fail'
    const stepBadge = step.passed ? '通过' : '失败'
    const assertionsHtml = (step.assertions || []).length
      ? `<ul class="assertions">${step.assertions.map(a => `<li class="${a.passed ? 'ok' : 'err'}">${a.passed ? '✔' : '✖'} <code>${escapeHtml(a.check)}</code>：期望 <code>${escapeHtml(JSON.stringify(a.expected))}</code>，实际 <code>${escapeHtml(JSON.stringify(a.actual))}</code></li>`).join('')}</ul>`
      : ''
    const inputHtml = step.input
      ? `<div class="block"><div class="label">玩家输入</div><div class="text input">${escapeHtml(step.input)}</div></div>`
      : ''
    const bodyHtml = step.body
      ? `<div class="block"><div class="label">产出正文${step.turn ? `（第 ${escapeHtml(step.turn)} 轮）` : ''}${step.polish?.changed ? (step.polish.auto ? ' · 已自动精修' : ' · 已精修') : ''}</div><div class="text body">${escapeHtml(step.body)}</div></div>`
      : ''
    const polishHtml = renderPolishBlockHtml(step)
    const errorHtml = step.error
      ? `<div class="error-box">错误：${escapeHtml(step.error)}</div>`
      : ''
    return `
    <section class="step ${stepClass}">
      <header class="step-head">
        <div><span class="badge ${stepClass}">${stepBadge}</span> <strong>#${escapeHtml(step.index)} ${escapeHtml(step.action)}</strong> <span class="muted">${escapeHtml(step.summary || '')}</span></div>
        <div class="muted">${escapeHtml(step.durationMs ?? 0)} ms</div>
      </header>
      ${inputHtml}
      ${bodyHtml}
      ${polishHtml}
      ${errorHtml}
      ${assertionsHtml}
    </section>`
  }).join('\n')

  const fgTurns = report.trace?.foreground?.trace?.turns || []
  const bgRuns = report.trace?.background?.runs || []
  const traceHtml = report.trace
    ? `
    <details class="trace-box">
      <summary>前后台轨迹摘要（前台 ${fgTurns.length} 轮 / 后台 ${bgRuns.length} 次运行）</summary>
      <pre>${escapeHtml(JSON.stringify({ foregroundTurns: fgTurns.length, backgroundRuns: bgRuns.map(r => ({ task: r.task, member: r.member, status: r.status, error: r.error || null })) }, null, 2))}</pre>
    </details>`
    : ''

  const polishScript = hasAnyPolish
    ? `<div id="dsh-polish-tip" class="dsh-polish-tip" role="tooltip" hidden></div>
<script>
(function(){
  const tip = document.getElementById('dsh-polish-tip');
  let activeKey = '';
  function clearLit() {
    document.querySelectorAll('.is-lit').forEach(el => el.classList.remove('is-lit'));
    if (tip) tip.hidden = true;
    activeKey = '';
  }
  function showFor(target, event) {
    const scope = target.getAttribute('data-polish-scope');
    const n = target.getAttribute('data-polish-n');
    const reason = target.getAttribute('data-polish-reason') || '修改';
    if (!scope || !n) return;
    document.querySelectorAll('.is-lit').forEach(el => el.classList.remove('is-lit'));
    document.querySelectorAll('[data-polish-scope="' + scope + '"][data-polish-n="' + n + '"]').forEach(el => el.classList.add('is-lit'));
    activeKey = scope + ':' + n;
    if (tip) {
      tip.innerHTML = '';
      const badge = document.createElement('span');
      badge.className = 'dsh-polish-badge dsh-polish-n' + (Number(n) % 8);
      badge.textContent = n;
      tip.appendChild(badge);
      tip.appendChild(document.createTextNode(reason));
      tip.style.left = Math.min(event.clientX + 14, window.innerWidth - 336) + 'px';
      tip.style.top = (event.clientY + 18) + 'px';
      tip.hidden = false;
    }
  }
  document.addEventListener('mouseover', e => {
    const t = e.target && e.target.closest ? e.target.closest('[data-polish-n]') : null;
    if (t) showFor(t, e);
  });
  document.addEventListener('mousemove', e => {
    if (!tip || tip.hidden) return;
    tip.style.left = Math.min(e.clientX + 14, window.innerWidth - 336) + 'px';
    tip.style.top = (e.clientY + 18) + 'px';
  });
  document.addEventListener('mouseout', e => {
    const t = e.target && e.target.closest ? e.target.closest('[data-polish-n]') : null;
    if (t) clearLit();
  });
  document.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target.closest('[data-polish-n]') : null;
    if (!t) { clearLit(); return; }
    const key = t.getAttribute('data-polish-scope') + ':' + t.getAttribute('data-polish-n');
    if (activeKey === key) clearLit(); else showFor(t, e);
  });
})();
</script>`
    : ''

  const styleRefLabel = report.styleReferenceFile
    ? path.basename(report.styleReferenceFile)
    : (report.styleReference ? path.basename(report.styleReference) : '')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(report.name || '自动化游玩测试报告')} - ${statusText}</title>
<style>
  :root { --bg:#f7f8fa; --card:#fff; --text:#1f2328; --muted:#656d76; --border:#d8dee4; --pass:#1a7f37; --pass-bg:#dafbe1; --fail:#cf222e; --fail-bg:#ffebe9; --warn:#9a6700; --warn-bg:#fff8c5; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--text); font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:1080px; margin:0 auto; }
  .summary { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:18px 20px; margin-bottom:16px; }
  .summary h1 { margin:0 0 10px; font-size:20px; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .meta { display:flex; flex-wrap:wrap; gap:8px 18px; color:var(--muted); font-size:13px; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:600; }
  .badge.pass { background:var(--pass-bg); color:var(--pass); }
  .badge.fail { background:var(--fail-bg); color:var(--fail); }
  .step { background:var(--card); border:1px solid var(--border); border-left:4px solid var(--border); border-radius:8px; padding:14px 16px; margin-bottom:12px; }
  .step.pass { border-left-color:var(--pass); }
  .step.fail { border-left-color:var(--fail); }
  .step-head { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:8px; }
  .muted { color:var(--muted); font-size:13px; }
  .block { margin-top:10px; }
  .label { font-size:12px; font-weight:600; color:var(--muted); margin-bottom:4px; }
  .text { white-space:pre-wrap; word-break:break-word; padding:10px 12px; border-radius:6px; border:1px solid var(--border); }
  .text.input { background:#f6f8fa; }
  .text.body { background:#fffdf7; line-height:1.75; }
  .error-box { margin-top:10px; padding:8px 12px; border-radius:6px; background:var(--fail-bg); color:var(--fail); font-weight:500; }
  .assertions { margin:10px 0 0; padding-left:18px; font-size:13px; }
  .assertions li.ok { color:var(--pass); }
  .assertions li.err { color:var(--fail); }
  .trace-box { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:12px 16px; margin-top:16px; }
  .trace-box summary { cursor:pointer; font-weight:600; color:var(--muted); }
  .trace-box pre { margin:10px 0 0; padding:10px; background:#f6f8fa; border-radius:6px; overflow:auto; font-size:12px; }
  /* Official 精修对比 styles from tavern-plugin/lib/client-assets/tavern.css */
  .dsh-polish-fold { margin-top:12px; border:1px solid var(--border); border-radius:10px; background:#fafbfc; }
  .dsh-polish-summary { cursor:pointer; padding:10px 14px; display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:13px; font-weight:600; color:#24292f; user-select:none; }
  .dsh-polish-summary-title { flex:1; }
  .dsh-polish-body { padding:0 14px 14px; }
  .dsh-polish-status { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; white-space:nowrap; }
  .dsh-polish-status.is-undoable { background:var(--pass-bg); color:var(--pass); }
  .dsh-polish-status.is-undone { background:#eaeef2; color:var(--muted); }
  .dsh-polish-status.is-locked { background:#eaeef2; color:var(--muted); }
  .dsh-polish-status.is-warn { background:var(--warn-bg); color:var(--warn); }
  .dsh-polish-notice { margin-bottom:10px; padding:8px 12px; border-radius:8px; background:#f6f8fa; color:var(--muted); font-size:13px; }
  .dsh-polish-notice.is-warn { background:var(--warn-bg); color:var(--warn); border:1px solid #d4a72c66; }
  .dsh-polish-empty { margin:4px 0 0; font-size:13px; color:var(--muted); }
  .dsh-polish-cols { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  .dsh-polish-col { min-width:0; padding:12px 16px; border:1px solid var(--border); border-radius:10px; background:#fff; font-size:15px; line-height:1.85; }
  .dsh-polish-col h4 { margin:0 0 6px; font-size:13px; font-weight:600; color:var(--muted); }
  .dsh-polish-col p { margin:0 0 .7em; text-indent:2em; white-space:pre-wrap; word-break:break-word; }
  .dsh-polish-mark { border-radius:3px; padding:0 1px; }
  del.dsh-polish-mark { text-decoration:line-through; text-decoration-color:rgba(214, 95, 95, .85); background:rgba(214, 95, 95, .08); }
  ins.dsh-polish-mark { text-decoration:none; background:rgba(76, 175, 125, .16); }
  .dsh-polish-cut { font-size:12px; color:rgba(214, 95, 95, .9); }
  .dsh-polish-mark, .dsh-polish-cut, .dsh-polish-col .dsh-polish-badge { cursor:help; }
  del.dsh-polish-mark.is-lit { background:rgba(214, 95, 95, .22); }
  ins.dsh-polish-mark.is-lit { background:rgba(76, 175, 125, .34); }
  .dsh-polish-cut.is-lit { background:rgba(214, 95, 95, .16); border-radius:3px; }
  .dsh-polish-tip { position:fixed; z-index:1000; max-width:320px; padding:8px 12px; border-radius:8px; background:#fff; color:#222; border:1px solid #ddd; box-shadow:0 6px 20px rgba(0, 0, 0, .14); font-size:13px; line-height:1.6; pointer-events:none; }
  .dsh-polish-tip .dsh-polish-badge { vertical-align:1px; margin:0 6px 0 0; }
  .dsh-polish-badge { display:inline-block; min-width:16px; height:16px; padding:0 3px; margin:0 2px; border-radius:8px; color:#fff; font:600 10px/16px system-ui, sans-serif; text-align:center; text-indent:0; vertical-align:super; }
  .dsh-polish-reasons { list-style:none; margin:14px 0 0; padding:0; font-size:13px; line-height:1.7; }
  .dsh-polish-reasons li { margin:0 0 6px; }
  .dsh-polish-reasons .dsh-polish-badge { vertical-align:1px; margin-right:6px; }
  .dsh-polish-n0 { background-color:#e8a33d; } .dsh-polish-n1 { background-color:#4f8fd6; } .dsh-polish-n2 { background-color:#d65f5f; } .dsh-polish-n3 { background-color:#4caf7d; }
  .dsh-polish-n4 { background-color:#9a6bd6; } .dsh-polish-n5 { background-color:#d6873d; } .dsh-polish-n6 { background-color:#3fb0b0; } .dsh-polish-n7 { background-color:#c25fa0; }
  @media (max-width:760px) { .dsh-polish-cols { grid-template-columns:1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <header class="summary">
    <h1><span class="badge ${statusClass}">${statusText}</span>${escapeHtml(report.name || '自动化游玩测试报告')}</h1>
    <div class="meta">
      <span>步骤：${escapeHtml(report.summary?.passed ?? 0)} / ${escapeHtml(report.summary?.total ?? 0)} 通过</span>
      <span>耗时：${escapeHtml(report.durationMs ?? 0)} ms</span>
      <span>模型：${escapeHtml(modelLabel)}</span>
      ${report.preset ? `<span>预设：<code>${escapeHtml(report.preset)}</code></span>` : ''}
      ${styleRefLabel ? `<span>文风参考：<code>${escapeHtml(styleRefLabel)}</code>${report.styleReferenceInjection ? ` (${escapeHtml(report.styleReferenceInjection)})` : ''}</span>` : ''}
      ${report.polish?.enabled ? `<span>每轮精修：<code>${escapeHtml(report.polish.model ? `${report.polish.model.provider}/${report.polish.model.model}${report.polish.model.reasoningEffort ? ` (${report.polish.model.reasoningEffort})` : ''}` : '跟随前台模型')}</code></span>` : ''}
      ${report.systemAppendFile ? `<span>system附加指令：<code>${escapeHtml(path.basename(report.systemAppendFile))}</code></span>` : ''}
      ${report.sessionId ? `<span>会话：<code>${escapeHtml(report.sessionId)}</code></span>` : ''}
      <span>时间：${escapeHtml(generatedAt)}</span>
    </div>
  </header>
  ${stepCards}
  ${traceHtml}
</div>
${polishScript}
</body>
</html>
`
}

export async function runPlayScenario(configPath, options = {}) {
  const {
    client,
    checkOnly = false,
    overrideProvider = '',
    overrideModel = '',
    overrideReasoning = '',
    overrideBgProvider = '',
    overrideBgModel = '',
    overrideBgReasoning = '',
    overridePreset = undefined,
    overrideStyleReference = undefined,
    overrideStyleReferenceFile = undefined,
    overrideStyleReferenceInjection = undefined,
    overridePolish = undefined,
    overridePolishProvider = '',
    overridePolishModel = '',
    overridePolishReasoning = '',
    overridePolishGuidance = '',
    overridePolishGuidanceFile = undefined,
    overrideSystemAppend = undefined,
    overrideSystemAppendFile = undefined,
    overrideStrictMvu = false,
    out = '',
    html = '',
    noHtml = false,
    includeRequests = false,
    pollMs = 500,
  } = options

  const startedAt = Date.now()
  const scenario = await loadPlayScenarioConfig(configPath)

  // Apply CLI model overrides if specified
  let baseModel = normalizeModelSpec(scenario.model)
  if (overrideProvider || overrideModel || overrideReasoning) {
    const pm = splitProviderModel(overrideProvider, overrideModel)
    baseModel = {
      provider: pm.provider || baseModel?.provider || '',
      model: pm.model || baseModel?.model || '',
      ...(overrideReasoning ? { reasoningEffort: overrideReasoning } : (baseModel?.reasoningEffort ? { reasoningEffort: baseModel.reasoningEffort } : {})),
    }
  }
  let baseBgModel = Object.hasOwn(scenario, 'backgroundModel') ? normalizeModelSpec(scenario.backgroundModel) : undefined
  if (overrideBgProvider || overrideBgModel || overrideBgReasoning) {
    const bgPm = splitProviderModel(overrideBgProvider, overrideBgModel)
    baseBgModel = {
      provider: bgPm.provider || baseBgModel?.provider || '',
      model: bgPm.model || baseBgModel?.model || '',
      ...(overrideBgReasoning ? { reasoningEffort: overrideBgReasoning } : (baseBgModel?.reasoningEffort ? { reasoningEffort: baseBgModel.reasoningEffort } : {})),
    }
  }

  const scenarioDir = path.dirname(scenario.file)
  const [cardsRes, presetsRes, resourcesRes] = await Promise.all([
    client.rpc('gameplay.cards', {}),
    client.rpc('listPresets', {}).catch(() => ({ presets: [] })),
    client.rpc('listResources', {}).catch(() => ({ resources: [] })),
  ])
  const cards = Array.isArray(cardsRes.cards) ? cardsRes.cards : []
  const presets = Array.isArray(presetsRes?.presets) ? presetsRes.presets : []
  const resources = Array.isArray(resourcesRes?.resources) ? resourcesRes.resources : []

  const resolveOptionalPreset = value => {
    const normalized = normalizePresetArg(value)
    if (normalized === undefined || normalized === '') return normalized
    return resolvePresetArg(presets, normalized)
  }
  const resolveOptionalStyleRef = value => {
    const normalized = normalizePresetArg(value)
    if (normalized === undefined || normalized === '') return normalized
    return resolveScriptArg(resources, normalized)
  }

  const basePreset = overridePreset !== undefined
    ? resolveOptionalPreset(overridePreset)
    : (Object.hasOwn(scenario, 'preset') ? resolveOptionalPreset(scenario.preset) : undefined)

  assertNoStyleReferenceConflict(overrideStyleReference !== undefined, overrideStyleReferenceFile !== undefined, '命令行参数')
  assertNoStyleReferenceConflict(Object.hasOwn(scenario, 'styleReference'), Object.hasOwn(scenario, 'styleReferenceFile'), '顶层配置')

  let baseStyleReference = undefined
  let baseStyleReferenceText = undefined
  let baseStyleReferenceFile = ''
  if (overrideStyleReference !== undefined) {
    baseStyleReference = resolveOptionalStyleRef(overrideStyleReference)
  } else if (overrideStyleReferenceFile !== undefined) {
    const loaded = await loadStyleReferenceFromFile(overrideStyleReferenceFile, process.cwd())
    baseStyleReferenceText = loaded.text
    baseStyleReferenceFile = loaded.path || ''
  } else if (Object.hasOwn(scenario, 'styleReference')) {
    baseStyleReference = resolveOptionalStyleRef(scenario.styleReference)
  } else if (Object.hasOwn(scenario, 'styleReferenceFile')) {
    const loaded = await loadStyleReferenceFromFile(scenario.styleReferenceFile, scenarioDir)
    baseStyleReferenceText = loaded.text
    baseStyleReferenceFile = loaded.path || ''
  }

  const baseStyleReferenceInjection = overrideStyleReferenceInjection !== undefined
    ? validateStyleReferenceInjection(overrideStyleReferenceInjection, 'CLI')
    : (Object.hasOwn(scenario, 'styleReferenceInjection')
        ? validateStyleReferenceInjection(scenario.styleReferenceInjection, '顶层')
        : undefined)

  // Parse polish config (top-level `polish: none | auto | true | false | { enabled, mode, model, guidance, guidanceFile, timeoutMs }` + CLI overrides)
  const polishConfig = await resolvePolishConfig(scenario.polish, scenarioDir, null, '顶层')
  if (overridePolish !== undefined) {
    polishConfig.enabled = Boolean(overridePolish)
    polishConfig.mode = polishConfig.enabled ? 'auto' : 'none'
  }
  if (overridePolishProvider || overridePolishModel || overridePolishReasoning) {
    const pPm = splitProviderModel(overridePolishProvider, overridePolishModel)
    polishConfig.model = {
      provider: pPm.provider || polishConfig.model?.provider || baseModel?.provider || '',
      model: pPm.model || polishConfig.model?.model || baseModel?.model || '',
      ...(overridePolishReasoning ? { reasoningEffort: overridePolishReasoning } : (polishConfig.model?.reasoningEffort ? { reasoningEffort: polishConfig.model.reasoningEffort } : {})),
    }
    if (overridePolish === undefined) {
      polishConfig.enabled = true
      polishConfig.mode = 'auto'
    }
  }
  if (overridePolishGuidanceFile !== undefined) {
    const loaded = await loadPolishGuidanceFromFile(overridePolishGuidanceFile, process.cwd())
    polishConfig.guidance = loaded.text || ''
    polishConfig.guidanceFile = loaded.path || ''
  } else if (overridePolishGuidance) {
    polishConfig.guidance = overridePolishGuidance
  }

  let baseSystemAppend = undefined
  let baseSystemAppendFile = ''
  if (overrideSystemAppendFile !== undefined) {
    const loaded = await loadSystemAppendFromFile(overrideSystemAppendFile, process.cwd())
    baseSystemAppend = loaded.text
    baseSystemAppendFile = loaded.path || ''
  } else if (overrideSystemAppend !== undefined) {
    baseSystemAppend = overrideSystemAppend === 'none' ? '' : str(overrideSystemAppend)
  } else if (Object.hasOwn(scenario, 'systemAppendFile')) {
    const loaded = await loadSystemAppendFromFile(scenario.systemAppendFile, scenarioDir)
    baseSystemAppend = loaded.text
    baseSystemAppendFile = loaded.path || ''
  } else if (Object.hasOwn(scenario, 'systemAppend')) {
    baseSystemAppend = scenario.systemAppend === null ? null : str(scenario.systemAppend)
  }

  // Pre-check all card, preset, styleReference, styleReferenceFile, polish, and systemAppendFile references
  const resolvedCards = new Map()
  const resolvedStepPresets = new Map()
  const resolvedStepStyleRefs = new Map()
  const resolvedStepStyleFiles = new Map()
  const resolvedStepStyleInjections = new Map()
  const resolvedStepPolish = new Map()
  const resolvedStepPolishGuidance = new Map()
  const resolvedStepSystemAppends = new Map()
  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i]
    if (Object.hasOwn(step, 'preset')) {
      resolvedStepPresets.set(i, resolveOptionalPreset(step.preset))
    }
    assertNoStyleReferenceConflict(
      Object.hasOwn(step, 'styleReference'),
      Object.hasOwn(step, 'styleReferenceFile'),
      `第 ${i + 1} 步`,
    )
    if (Object.hasOwn(step, 'styleReference')) {
      resolvedStepStyleRefs.set(i, resolveOptionalStyleRef(step.styleReference))
    } else if (Object.hasOwn(step, 'styleReferenceFile')) {
      resolvedStepStyleFiles.set(i, await loadStyleReferenceFromFile(step.styleReferenceFile, scenarioDir))
    }
    if (Object.hasOwn(step, 'styleReferenceInjection')) {
      resolvedStepStyleInjections.set(i, validateStyleReferenceInjection(step.styleReferenceInjection, `第 ${i + 1} 步`))
    }
    if (Object.hasOwn(step, 'polish')) {
      resolvedStepPolish.set(i, await resolvePolishConfig(step.polish, scenarioDir, polishConfig, `第 ${i + 1} 步`))
    }
    if (step.action === 'polish' && Object.hasOwn(step, 'guidanceFile')) {
      resolvedStepPolishGuidance.set(i, await loadPolishGuidanceFromFile(step.guidanceFile, scenarioDir))
    }
    if (Object.hasOwn(step, 'systemAppendFile')) {
      resolvedStepSystemAppends.set(i, await loadSystemAppendFromFile(step.systemAppendFile, scenarioDir))
    } else if (Object.hasOwn(step, 'systemAppend')) {
      resolvedStepSystemAppends.set(i, { path: '', text: step.systemAppend === null ? null : str(step.systemAppend) })
    }
    if (step.action === 'play' || step.action === 'new') {
      const cardQuery = step.sourceCard || step.cardName || step.card
      if (!cardQuery && (step.mode || 'story') !== 'card') {
        throw new Error(`第 ${i + 1} 步 ${step.action} 缺少 sourceCard / cardName / card`)
      }
      if (cardQuery) {
        const matched = resolveCardArg(cards, cardQuery)
        resolvedCards.set(i, matched)
      }
      const stepModel = normalizeModelSpec(step.model, baseModel)
      if (!stepModel?.provider || !stepModel?.model) {
        throw new Error(`第 ${i + 1} 步 ${step.action} 缺少 model.provider 或 model.model（可在配置或 CLI 中指定）`)
      }
    }
  }

  if (checkOnly) {
    const report = {
      name: scenario.name,
      file: scenario.file,
      checkOnly: true,
      passed: true,
      model: baseModel,
      backgroundModel: baseBgModel ?? null,
      preset: basePreset ?? null,
      styleReference: baseStyleReference ?? null,
      styleReferenceFile: baseStyleReferenceFile || null,
      styleReferenceInjection: baseStyleReferenceInjection ?? null,
      polish: polishConfig.enabled ? polishConfig : null,
      systemAppendFile: baseSystemAppendFile || null,
      durationMs: Date.now() - startedAt,
      summary: { total: scenario.steps.length, passed: scenario.steps.length, failed: 0 },
      steps: scenario.steps.map((step, i) => ({
        index: i + 1,
        action: step.action,
        passed: true,
        summary: resolvedCards.has(i) ? `人物卡就绪: ${resolvedCards.get(i).path}` : '配置有效',
        assertions: [],
      })),
    }
    return report
  }

  let sessionId = ''
  const stepReports = []
  let allPassed = true
  let lastPolishedEntry = null
  const invalidateLastPolishUndo = reason => {
    if (lastPolishedEntry?.polish?.undoable) {
      lastPolishedEntry.polish.undoable = false
      lastPolishedEntry.polish.undoStateNote = reason
    }
    lastPolishedEntry = null
  }
  const timeoutSec = Math.max(10, Math.ceil(scenario.timeoutMs / 1000))

  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i]
    const stepStart = Date.now()
    const entry = {
      index: i + 1,
      action: step.action,
      passed: false,
      durationMs: 0,
      summary: '',
      assertions: [],
    }
    try {
      if (step.action === 'play' || step.action === 'new') {
        const matched = resolvedCards.get(i)
        const stepModel = normalizeModelSpec(step.model, baseModel)
        const stepBgModel = Object.hasOwn(step, 'backgroundModel')
          ? normalizeModelSpec(step.backgroundModel)
          : baseBgModel
        const strictMvu = Boolean(overrideStrictMvu || step.strictMvu || scenario.strictMvu)
        const stepPreset = resolvedStepPresets.has(i) ? resolvedStepPresets.get(i) : basePreset
        const hasStepStyleRef = resolvedStepStyleRefs.has(i)
        const hasStepStyleRefFile = resolvedStepStyleFiles.has(i)
        const stepStyleRef = hasStepStyleRef ? resolvedStepStyleRefs.get(i) : (!hasStepStyleRefFile ? baseStyleReference : undefined)
        const stepStyleText = hasStepStyleRefFile ? resolvedStepStyleFiles.get(i).text : (!hasStepStyleRef ? baseStyleReferenceText : undefined)
        const stepStyleInjection = resolvedStepStyleInjections.has(i) ? resolvedStepStyleInjections.get(i) : baseStyleReferenceInjection
        const stepSystemAppend = resolvedStepSystemAppends.has(i) ? resolvedStepSystemAppends.get(i).text : baseSystemAppend
        const createArgs = {
          ...(matched ? { sourceCard: path.basename(matched.path) } : {}),
          mode: step.mode || 'story',
          model: stepModel,
          skipBrowserScripts: !strictMvu,
          ...(step.userName || scenario.userName ? { userName: step.userName || scenario.userName } : {}),
          ...(step.openingId || scenario.openingId ? { openingId: step.openingId || scenario.openingId } : {}),
          ...(stepPreset !== undefined ? { preset: stepPreset } : {}),
          ...(stepStyleText !== undefined ? { styleReferenceText: stepStyleText } : (stepStyleRef !== undefined ? { styleReference: stepStyleRef } : {})),
          ...(stepStyleInjection !== undefined ? { styleReferenceInjection: stepStyleInjection } : {}),
          ...(polishConfig.model !== undefined ? { polishModel: polishConfig.model } : {}),
          ...(stepSystemAppend !== undefined ? { systemAppend: stepSystemAppend } : {}),
          ...(stepBgModel !== undefined ? { backgroundModel: stepBgModel } : {}),
        }
        invalidateLastPolishUndo('已开启新对话，无法撤销')
        const res = await client.rpc('gameplay.create', createArgs)
        if (res.error) throw new Error(res.error)
        sessionId = res.sessionId
        const chat = res.chat || {}
        const messages = extractStoryMessages(chat)
        const opening = messages.find(m => m.role === 'assistant')?.text || ''
        entry.sessionId = sessionId
        entry.body = opening
        entry.mvuSkipped = Boolean(res.mvuSkipped)
        entry.summary = `开局 ${matched?.name || matched?.path || sessionId} (${stepModel.provider}/${stepModel.model}${stepModel.reasoningEffort ? `:${stepModel.reasoningEffort}` : ''})`
        entry.assertions = evaluateStepExpectations(step.expect, { text: opening, state: chat })
        entry.passed = entry.assertions.every(a => a.passed)
      } else {
        if (!sessionId) throw new Error(`第 ${i + 1} 步 ${step.action} 之前必须先有 play/new 开局步骤`)
        if (step.action === 'say' || step.action === 'send') {
          const input = str(step.input ?? step.text)
          if (!input.trim()) throw new Error(`第 ${i + 1} 步 ${step.action} 缺少 input`)
          const waitBg = step.waitBg !== undefined ? Boolean(step.waitBg) : scenario.waitBg
          const [stateBefore, nativeBefore] = await Promise.all([
            client.rpc('gameplay.state', { sessionId }),
            client.rpc('gameplay.native', { sessionId }),
          ])
          const baseline = {
            eventCount: Array.isArray(nativeBefore?.events) ? nativeBefore.events.length : 0,
            sig: latestAssistantSignature(stateBefore?.chat),
          }
          invalidateLastPolishUndo('后续轮次已推进，无法撤销')
          await client.rpc('gameplay.send', { sessionId, input })
          const done = await waitForTurnCompletion(client, sessionId, baseline, { waitBg, timeoutSec, pollMs, isRegen: false })
          let body = done.latest?.text || ''
          const stepPolish = resolvedStepPolish.has(i) ? resolvedStepPolish.get(i) : polishConfig
          const shouldPolish = stepPolish.enabled
          if (shouldPolish && !done.chat?.foregroundError && body.trim()) {
            const pStart = Date.now()
            const pTimeoutMs = stepPolish.timeoutMs ?? scenario.timeoutMs
            try {
              const pRes = await callPolishWithTimeout(client, {
                sessionId,
                ...(stepPolish.guidance ? { guidance: stepPolish.guidance } : {}),
                ...(stepPolish.model ? { model: stepPolish.model } : {}),
              }, pTimeoutMs)
              const changed = Boolean(pRes.changed)
              const hasFallback = !changed && Boolean(str(pRes.guidance).trim())
              const undoable = changed && (pRes.undoable !== undefined ? Boolean(pRes.undoable) : (pRes.comparison !== undefined ? Boolean(pRes.comparison) : true))
              entry.polish = {
                status: changed ? 'changed' : (hasFallback ? 'fallback' : 'unchanged'),
                auto: true,
                changed,
                passedThrough: hasFallback,
                reason: hasFallback ? `精修模型未返回结构化修改，已放行原文：${str(pRes.guidance).trim().slice(0, 200)}` : '',
                turn: pRes.turn ?? done.latest?.turn ?? null,
                model: pRes.model || stepPolish.model || null,
                beforeText: pRes.beforeText ?? body,
                afterText: pRes.afterText ?? body,
                edits: Array.isArray(pRes.edits) ? pRes.edits : [],
                comparison: pRes.comparison || null,
                undoable,
                undone: false,
                durationMs: Date.now() - pStart,
              }
              if (changed && pRes.afterText) body = pRes.afterText
              if (undoable) lastPolishedEntry = entry
            } catch (pErr) {
              const errMsg = str(pErr?.message || pErr)
              const isTimeout = pErr?.code === 'POLISH_TIMEOUT' || /timeout|超时|aborted/i.test(errMsg)
              entry.polish = {
                status: isTimeout ? 'timeout' : 'failed',
                auto: true,
                changed: false,
                passedThrough: true,
                undoable: false,
                undone: false,
                turn: done.latest?.turn ?? null,
                model: stepPolish.model || null,
                beforeText: body,
                afterText: body,
                edits: [],
                reason: isTimeout ? `精修超时，已放行原文：${errMsg}` : `精修失败，已放行原文：${errMsg}`,
                error: errMsg,
                durationMs: Date.now() - pStart,
              }
            }
          }
          const needsTrace = Boolean(step.expect?.backgroundRunsMin !== undefined || step.expect?.toolCallsContains?.length)
          const trace = needsTrace ? await collectSessionTrace(client, sessionId, { scope: 'all', includeRequests: false }) : null
          entry.turn = done.latest?.turn ?? null
          entry.input = input
          entry.body = body
          entry.settleStatus = done.chat?.settleStatus || null
          entry.foregroundError = done.chat?.foregroundError || null
          const okEditCount = (entry.polish?.edits || []).filter(e => e && e.status === 'ok').length
          const polishTag = !entry.polish ? ''
            : entry.polish.status === 'timeout' ? '（精修超时放行）'
            : entry.polish.status === 'failed' ? '（精修失败放行）'
            : entry.polish.status === 'fallback' ? '（精修降级放行）'
            : entry.polish.changed ? `（精修 ${okEditCount} 处）`
            : '（精修无改动）'
          entry.summary = `第 ${entry.turn ?? '?'} 轮，正文 ${body.length} 字${polishTag}`
          const beforeFloors = extractSessionVarFloors(stateBefore?.chat)
          const afterFloors = extractSessionVarFloors(done.chat)
          entry.assertions = evaluateStepExpectations(step.expect, {
            text: body,
            state: done.chat,
            trace,
            varsBefore: beforeFloors.at(-1)?.variables,
            varsAfter: afterFloors.at(-1)?.variables,
            variableSchema: afterFloors.at(-1)?.schema,
          })
          entry.passed = !done.chat?.foregroundError && entry.assertions.every(a => a.passed)
          if (done.chat?.foregroundError) entry.error = str(done.chat.foregroundError?.message || done.chat.foregroundError)
        } else if (step.action === 'config') {
          const patch = { sessionId }
          if (step.model !== undefined) patch.model = normalizeModelSpec(step.model, baseModel)
          if (Object.hasOwn(step, 'backgroundModel')) patch.backgroundModel = normalizeModelSpec(step.backgroundModel)
          if (resolvedStepPresets.has(i)) patch.preset = resolvedStepPresets.get(i)
          if (resolvedStepStyleFiles.has(i)) patch.styleReferenceText = resolvedStepStyleFiles.get(i).text
          else if (resolvedStepStyleRefs.has(i)) patch.styleReference = resolvedStepStyleRefs.get(i)
          if (resolvedStepStyleInjections.has(i)) patch.styleReferenceInjection = resolvedStepStyleInjections.get(i)
          if (Object.hasOwn(step, 'polishModel')) patch.polishModel = normalizeModelSpec(step.polishModel)
          if (resolvedStepSystemAppends.has(i)) patch.systemAppend = resolvedStepSystemAppends.get(i).text
          if (step.userName) patch.userName = str(step.userName)
          const res = await client.rpc('gameplay.config', patch)
          entry.config = { model: res.model, backgroundModel: res.backgroundModel, preset: res.preset, styleReference: res.styleReference, polishModel: res.polishModel, userName: res.userName }
          entry.summary = `切换配置 ${res.model?.provider}/${res.model?.model}${res.model?.reasoningEffort ? `:${res.model.reasoningEffort}` : ''}`
          entry.passed = true
        } else if (step.action === 'polish') {
          const pStart = Date.now()
          const stepPolishModel = step.model ? normalizeModelSpec(step.model) : polishConfig.model
          const stepGuidance = resolvedStepPolishGuidance.has(i)
            ? resolvedStepPolishGuidance.get(i).text
            : str(step.guidance || polishConfig.guidance)
          const pTimeoutMs = step.timeoutMs ?? polishConfig.timeoutMs ?? scenario.timeoutMs
          const pRes = await callPolishWithTimeout(client, {
            sessionId,
            ...(stepGuidance ? { guidance: stepGuidance } : {}),
            ...(stepPolishModel ? { model: stepPolishModel } : {}),
          }, pTimeoutMs)
          const okEdits = (Array.isArray(pRes.edits) ? pRes.edits : []).filter(e => e && e.status === 'ok')
          const changed = Boolean(pRes.changed)
          const hasFallback = !changed && Boolean(str(pRes.guidance).trim())
          const undoable = changed && (pRes.undoable !== undefined ? Boolean(pRes.undoable) : (pRes.comparison !== undefined ? Boolean(pRes.comparison) : true))
          invalidateLastPolishUndo('本轮已再次精修，旧记录无法撤销')
          entry.turn = pRes.turn ?? null
          entry.body = pRes.afterText || ''
          entry.polish = {
            status: changed ? 'changed' : (hasFallback ? 'fallback' : 'unchanged'),
            auto: false,
            changed,
            passedThrough: hasFallback,
            reason: hasFallback ? `精修模型未返回结构化修改，已保留原文：${str(pRes.guidance).trim().slice(0, 200)}` : '',
            turn: entry.turn,
            model: pRes.model || stepPolishModel || null,
            beforeText: pRes.beforeText || '',
            afterText: pRes.afterText || '',
            edits: Array.isArray(pRes.edits) ? pRes.edits : [],
            comparison: pRes.comparison || null,
            undoable,
            undone: false,
            durationMs: Date.now() - pStart,
          }
          if (undoable) lastPolishedEntry = entry
          entry.summary = changed ? `精修第 ${entry.turn ?? '?'} 轮，修改 ${okEdits.length} 处` : `精修第 ${entry.turn ?? '?'} 轮，无需修改`
          entry.assertions = evaluateStepExpectations(step.expect, { text: entry.body, state: {} })
          entry.passed = entry.assertions.every(a => a.passed)
        } else if (step.action === 'regen') {
          invalidateLastPolishUndo('本轮正文已重新生成，无法撤销')
          const waitBg = step.waitBg !== undefined ? Boolean(step.waitBg) : scenario.waitBg
          const [stateBefore, nativeBefore] = await Promise.all([
            client.rpc('gameplay.state', { sessionId }),
            client.rpc('gameplay.native', { sessionId }),
          ])
          const baseline = {
            eventCount: Array.isArray(nativeBefore?.events) ? nativeBefore.events.length : 0,
            sig: latestAssistantSignature(stateBefore?.chat),
          }
          await client.rpc('gameplay.regen', {
            sessionId,
            ...(step.guidance ? { guidance: str(step.guidance) } : {}),
            ...(step.fresh === true ? { fresh: true } : {}),
          })
          const done = await waitForTurnCompletion(client, sessionId, baseline, { waitBg, timeoutSec, pollMs, isRegen: true })
          const body = done.latest?.text || ''
          const needsTrace = Boolean(step.expect?.backgroundRunsMin !== undefined || step.expect?.toolCallsContains?.length)
          const trace = needsTrace ? await collectSessionTrace(client, sessionId, { scope: 'all', includeRequests: false }) : null
          entry.turn = done.latest?.turn ?? null
          entry.body = body
          entry.settleStatus = done.chat?.settleStatus || null
          entry.summary = `重生成第 ${entry.turn ?? '?'} 轮，正文 ${body.length} 字`
          const beforeFloors = extractSessionVarFloors(stateBefore?.chat)
          const afterFloors = extractSessionVarFloors(done.chat)
          entry.assertions = evaluateStepExpectations(step.expect, {
            text: body,
            state: done.chat,
            trace,
            varsBefore: beforeFloors.at(-1)?.variables,
            varsAfter: afterFloors.at(-1)?.variables,
            variableSchema: afterFloors.at(-1)?.schema,
          })
          entry.passed = !done.chat?.foregroundError && entry.assertions.every(a => a.passed)
          if (done.chat?.foregroundError) entry.error = str(done.chat.foregroundError?.message || done.chat.foregroundError)
        } else if (step.action === 'rollback') {
          invalidateLastPolishUndo('已回退轮次，无法撤销')
          const res = await client.rpc('gameplay.rollback', {
            sessionId,
            ...(Number.isInteger(step.turn) ? { turn: step.turn } : {}),
          })
          entry.rolledBack = Boolean(res.rolledBack)
          entry.summary = Number.isInteger(step.turn) ? `回退到第 ${step.turn} 轮` : '回退最新一轮'
          entry.passed = Boolean(res.rolledBack)
        } else if (step.action === 'trace') {
          const trace = await collectSessionTrace(client, sessionId, {
            scope: step.scope || 'all',
            includeRequests: Boolean(step.includeRequests || includeRequests),
          })
          entry.trace = trace
          entry.summary = `抓取轨迹 (fg turns=${trace.foreground?.trace?.turnCount ?? 0}, bg runs=${trace.background?.runs?.length ?? 0})`
          entry.passed = true
        }
      }
    } catch (error) {
      entry.passed = false
      entry.error = error?.message || String(error)
    }

    entry.durationMs = Date.now() - stepStart
    stepReports.push(entry)
    if (!entry.passed) {
      allPassed = false
      if (!scenario.continueOnFailure) break
    }
  }

  let finalTrace = null
  if (sessionId) {
    finalTrace = await collectSessionTrace(client, sessionId, { scope: 'all', includeRequests }).catch(() => null)
  }

  const passedCount = stepReports.filter(s => s.passed).length
  const report = {
    name: scenario.name,
    file: scenario.file,
    checkOnly: false,
    sessionId,
    passed: allPassed && stepReports.length === scenario.steps.length,
    durationMs: Date.now() - startedAt,
    model: baseModel,
    backgroundModel: baseBgModel ?? null,
    preset: basePreset ?? null,
    styleReference: baseStyleReference ?? null,
    styleReferenceFile: baseStyleReferenceFile || null,
    styleReferenceInjection: baseStyleReferenceInjection ?? null,
    polish: polishConfig.enabled ? polishConfig : null,
    systemAppendFile: baseSystemAppendFile || null,
    summary: {
      total: scenario.steps.length,
      executed: stepReports.length,
      passed: passedCount,
      failed: stepReports.length - passedCount,
    },
    steps: stepReports,
    trace: finalTrace,
  }

  if (!noHtml) {
    const htmlPath = html ? path.resolve(html) : defaultHtmlReportPath(scenario.file, out)
    await mkdir(path.dirname(htmlPath), { recursive: true })
    await writeFile(htmlPath, renderScenarioReportHtml(report), 'utf8')
    report.htmlOut = htmlPath
  }

  if (out) {
    const outPath = path.resolve(out)
    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    report.out = outPath
  }

  return report
}
