import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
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
  for (let i = 0; i < config.steps.length; i++) {
    const step = config.steps[i]
    if (!step || typeof step !== 'object' || !SUPPORTED_ACTIONS.has(step.action)) {
      throw new Error(`第 ${i + 1} 步 action 不支持：${str(step?.action || '(空)')}（支持：${[...SUPPORTED_ACTIONS].join(', ')}）`)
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
  const { text = '', state = {}, trace = null } = context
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

export async function loadSystemAppendFromFile(fileQuery, baseDir = '') {
  if (fileQuery === undefined) return undefined
  if (fileQuery === null) return { path: null, text: null }
  const trimmed = str(fileQuery).trim()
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
      return { path: candidate, text: await readFile(candidate, 'utf8') }
    }
  }
  throw new Error(`未找到 system 附加指令文件：${trimmed}（已查找：${[...new Set(candidates)].join(', ')}）`)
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

export function renderScenarioReportHtml(report) {
  const statusText = report.passed ? '通过' : '失败'
  const statusClass = report.passed ? 'pass' : 'fail'
  const modelLabel = report.model
    ? `${report.model.provider}/${report.model.model}${report.model.reasoningEffort ? ` (${report.model.reasoningEffort})` : ''}`
    : '-'
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })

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
      ? `<div class="block"><div class="label">产出正文${step.turn ? `（第 ${escapeHtml(step.turn)} 轮）` : ''}${step.polish?.changed ? ' · 已精修' : ''}</div><div class="text body">${escapeHtml(step.body)}</div></div>`
      : ''
    const polishHtml = step.polish
      ? (() => {
          const p = step.polish
          const okEdits = (Array.isArray(p.edits) ? p.edits : []).filter(e => e && (e.status === 'ok' || (e.find !== undefined && e.replace !== undefined)))
          const pModel = p.model ? `${p.model.provider}/${p.model.model}${p.model.reasoningEffort ? ` (${p.model.reasoningEffort})` : ''}` : ''
          const headerText = p.error
            ? `精修失败：${escapeHtml(p.error)}`
            : (p.changed
                ? `本轮精修对比：共修改 ${okEdits.length} 处${pModel ? ` · 模型 ${escapeHtml(pModel)}` : ''}${p.durationMs ? ` · ${escapeHtml(p.durationMs)} ms` : ''}`
                : `本轮精修：无需修改${pModel ? ` · 模型 ${escapeHtml(pModel)}` : ''}${p.durationMs ? ` · ${escapeHtml(p.durationMs)} ms` : ''}`)
          const diffItems = okEdits.map((e, idx) => `
            <div class="diff-item">
              <div class="diff-meta">#${idx + 1}${e.reason ? ` · ${escapeHtml(e.reason)}` : ''}</div>
              <div class="diff-del">- ${escapeHtml(e.find)}</div>
              <div class="diff-add">+ ${escapeHtml(e.replace)}</div>
            </div>`).join('')
          const beforeBox = p.changed && p.beforeText
            ? `<details class="polish-before"><summary>查看精修前原文</summary><div class="text input">${escapeHtml(p.beforeText)}</div></details>`
            : ''
          return `<div class="polish-box${p.error ? ' polish-err' : ''}"><div class="polish-head">${headerText}</div>${diffItems}${beforeBox}</div>`
        })()
      : ''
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

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(report.name || '自动化游玩测试报告')} - ${statusText}</title>
<style>
  :root { --bg:#f7f8fa; --card:#fff; --text:#1f2328; --muted:#656d76; --border:#d8dee4; --pass:#1a7f37; --pass-bg:#dafbe1; --fail:#cf222e; --fail-bg:#ffebe9; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--text); font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:920px; margin:0 auto; }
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
  .polish-box { margin-top:12px; border:1px solid #d0d7de; border-radius:8px; background:#fafbfc; padding:10px 12px; }
  .polish-box.polish-err { border-color:var(--fail); background:var(--fail-bg); color:var(--fail); }
  .polish-head { font-size:13px; font-weight:600; color:#24292f; margin-bottom:8px; }
  .diff-item { border:1px solid #e1e4e8; border-radius:6px; background:#fff; padding:8px 10px; margin-bottom:8px; font-size:13px; }
  .diff-item:last-of-type { margin-bottom:0; }
  .diff-meta { font-size:12px; color:var(--muted); margin-bottom:5px; }
  .diff-del { background:#ffebe9; color:#82071e; text-decoration:line-through; padding:4px 8px; border-radius:4px; white-space:pre-wrap; word-break:break-word; margin-bottom:4px; }
  .diff-add { background:#dafbe1; color:#116329; padding:4px 8px; border-radius:4px; white-space:pre-wrap; word-break:break-word; }
  .polish-before { margin-top:8px; font-size:12px; }
  .polish-before summary { cursor:pointer; color:var(--muted); margin-bottom:6px; }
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
      ${report.styleReference ? `<span>文风参考：<code>${escapeHtml(path.basename(report.styleReference))}</code></span>` : ''}
      ${report.polish?.enabled ? `<span>每轮精修：<code>${escapeHtml(report.polish.model ? `${report.polish.model.provider}/${report.polish.model.model}${report.polish.model.reasoningEffort ? ` (${report.polish.model.reasoningEffort})` : ''}` : '跟随前台模型')}</code></span>` : ''}
      ${report.systemAppendFile ? `<span>system附加指令：<code>${escapeHtml(path.basename(report.systemAppendFile))}</code></span>` : ''}
      ${report.sessionId ? `<span>会话：<code>${escapeHtml(report.sessionId)}</code></span>` : ''}
      <span>时间：${escapeHtml(generatedAt)}</span>
    </div>
  </header>
  ${stepCards}
  ${traceHtml}
</div>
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
    overridePolish = undefined,
    overridePolishProvider = '',
    overridePolishModel = '',
    overridePolishReasoning = '',
    overridePolishGuidance = '',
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

  const baseStyleReference = overrideStyleReference !== undefined
    ? resolveOptionalStyleRef(overrideStyleReference)
    : (Object.hasOwn(scenario, 'styleReference') ? resolveOptionalStyleRef(scenario.styleReference) : undefined)

  // Parse polish config (top-level `polish: true | { enabled, model, guidance }` + CLI overrides)
  const rawPolish = scenario.polish
  let polishConfig = {
    enabled: rawPolish === true || (rawPolish && typeof rawPolish === 'object' && rawPolish.enabled !== false),
    model: rawPolish && typeof rawPolish === 'object' && rawPolish.model ? normalizeModelSpec(rawPolish.model) : undefined,
    guidance: rawPolish && typeof rawPolish === 'object' && rawPolish.guidance ? str(rawPolish.guidance) : '',
  }
  if (overridePolish !== undefined) polishConfig.enabled = Boolean(overridePolish)
  if (overridePolishProvider || overridePolishModel || overridePolishReasoning) {
    const pPm = splitProviderModel(overridePolishProvider, overridePolishModel)
    polishConfig.model = {
      provider: pPm.provider || polishConfig.model?.provider || baseModel?.provider || '',
      model: pPm.model || polishConfig.model?.model || baseModel?.model || '',
      ...(overridePolishReasoning ? { reasoningEffort: overridePolishReasoning } : (polishConfig.model?.reasoningEffort ? { reasoningEffort: polishConfig.model.reasoningEffort } : {})),
    }
    if (overridePolish === undefined) polishConfig.enabled = true
  }
  if (overridePolishGuidance) polishConfig.guidance = overridePolishGuidance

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

  // Pre-check all card, preset, styleReference, and systemAppendFile references
  const resolvedCards = new Map()
  const resolvedStepPresets = new Map()
  const resolvedStepStyleRefs = new Map()
  const resolvedStepSystemAppends = new Map()
  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i]
    if (Object.hasOwn(step, 'preset')) {
      resolvedStepPresets.set(i, resolveOptionalPreset(step.preset))
    }
    if (Object.hasOwn(step, 'styleReference')) {
      resolvedStepStyleRefs.set(i, resolveOptionalStyleRef(step.styleReference))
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
        const stepStyleRef = resolvedStepStyleRefs.has(i) ? resolvedStepStyleRefs.get(i) : baseStyleReference
        const stepSystemAppend = resolvedStepSystemAppends.has(i) ? resolvedStepSystemAppends.get(i).text : baseSystemAppend
        const createArgs = {
          ...(matched ? { sourceCard: path.basename(matched.path) } : {}),
          mode: step.mode || 'story',
          model: stepModel,
          skipBrowserScripts: !strictMvu,
          ...(step.userName || scenario.userName ? { userName: step.userName || scenario.userName } : {}),
          ...(step.openingId || scenario.openingId ? { openingId: step.openingId || scenario.openingId } : {}),
          ...(stepPreset !== undefined ? { preset: stepPreset } : {}),
          ...(stepStyleRef !== undefined ? { styleReference: stepStyleRef } : {}),
          ...(polishConfig.model !== undefined ? { polishModel: polishConfig.model } : {}),
          ...(stepSystemAppend !== undefined ? { systemAppend: stepSystemAppend } : {}),
          ...(stepBgModel !== undefined ? { backgroundModel: stepBgModel } : {}),
        }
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
          await client.rpc('gameplay.send', { sessionId, input })
          const done = await waitForTurnCompletion(client, sessionId, baseline, { waitBg, timeoutSec, pollMs, isRegen: false })
          let body = done.latest?.text || ''
          const shouldPolish = step.polish !== undefined ? Boolean(step.polish) : polishConfig.enabled
          if (shouldPolish && !done.chat?.foregroundError && body.trim()) {
            const pStart = Date.now()
            try {
              const pRes = await client.rpc('gameplay.polish', {
                sessionId,
                ...(polishConfig.guidance ? { guidance: polishConfig.guidance } : {}),
                ...(polishConfig.model ? { model: polishConfig.model } : {}),
              })
              entry.polish = {
                changed: Boolean(pRes.changed),
                model: pRes.model || polishConfig.model || null,
                beforeText: pRes.beforeText ?? body,
                afterText: pRes.afterText ?? body,
                edits: Array.isArray(pRes.edits) ? pRes.edits : [],
                durationMs: Date.now() - pStart,
              }
              if (pRes.afterText) body = pRes.afterText
            } catch (pErr) {
              entry.polish = { changed: false, error: pErr?.message || String(pErr), durationMs: Date.now() - pStart }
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
          entry.summary = `第 ${entry.turn ?? '?'} 轮，正文 ${body.length} 字${entry.polish ? (entry.polish.error ? '（精修失败）' : (entry.polish.changed ? `（精修 ${okEditCount} 处）` : '（精修无改动）')) : ''}`
          entry.assertions = evaluateStepExpectations(step.expect, { text: body, state: done.chat, trace })
          entry.passed = !done.chat?.foregroundError && !entry.polish?.error && entry.assertions.every(a => a.passed)
          if (done.chat?.foregroundError) entry.error = str(done.chat.foregroundError?.message || done.chat.foregroundError)
          else if (entry.polish?.error) entry.error = `精修失败：${entry.polish.error}`
        } else if (step.action === 'config') {
          const patch = { sessionId }
          if (step.model !== undefined) patch.model = normalizeModelSpec(step.model, baseModel)
          if (Object.hasOwn(step, 'backgroundModel')) patch.backgroundModel = normalizeModelSpec(step.backgroundModel)
          if (resolvedStepPresets.has(i)) patch.preset = resolvedStepPresets.get(i)
          if (resolvedStepStyleRefs.has(i)) patch.styleReference = resolvedStepStyleRefs.get(i)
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
          const pRes = await client.rpc('gameplay.polish', {
            sessionId,
            ...(step.guidance || polishConfig.guidance ? { guidance: str(step.guidance || polishConfig.guidance) } : {}),
            ...(stepPolishModel ? { model: stepPolishModel } : {}),
          })
          const okEdits = (Array.isArray(pRes.edits) ? pRes.edits : []).filter(e => e && e.status === 'ok')
          entry.turn = pRes.turn ?? null
          entry.body = pRes.afterText || ''
          entry.polish = {
            changed: Boolean(pRes.changed),
            model: pRes.model || stepPolishModel || null,
            beforeText: pRes.beforeText || '',
            afterText: pRes.afterText || '',
            edits: Array.isArray(pRes.edits) ? pRes.edits : [],
            durationMs: Date.now() - pStart,
          }
          entry.summary = pRes.changed ? `精修第 ${entry.turn ?? '?'} 轮，修改 ${okEdits.length} 处` : `精修第 ${entry.turn ?? '?'} 轮，无需修改`
          entry.assertions = evaluateStepExpectations(step.expect, { text: entry.body, state: {} })
          entry.passed = entry.assertions.every(a => a.passed)
        } else if (step.action === 'regen') {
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
          entry.assertions = evaluateStepExpectations(step.expect, { text: body, state: done.chat, trace })
          entry.passed = !done.chat?.foregroundError && entry.assertions.every(a => a.passed)
          if (done.chat?.foregroundError) entry.error = str(done.chat.foregroundError?.message || done.chat.foregroundError)
        } else if (step.action === 'rollback') {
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
