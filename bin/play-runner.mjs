import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  extractStoryMessages,
  latestAssistantSignature,
  resolveCardArg,
  splitProviderModel,
  summarizeNativeTrace,
  waitForTurnCompletion,
} from './play-cli.mjs'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

const SUPPORTED_ACTIONS = new Set(['play', 'new', 'say', 'send', 'config', 'regen', 'rollback', 'trace'])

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
    overrideStrictMvu = false,
    out = '',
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

  const cardsRes = await client.rpc('gameplay.cards', {})
  const cards = Array.isArray(cardsRes.cards) ? cardsRes.cards : []

  // Pre-check all card references
  const resolvedCards = new Map()
  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i]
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
        const createArgs = {
          ...(matched ? { sourceCard: path.basename(matched.path) } : {}),
          mode: step.mode || 'story',
          model: stepModel,
          skipBrowserScripts: !strictMvu,
          ...(step.userName || scenario.userName ? { userName: step.userName || scenario.userName } : {}),
          ...(step.openingId || scenario.openingId ? { openingId: step.openingId || scenario.openingId } : {}),
          ...(Object.hasOwn(step, 'preset') ? { preset: str(step.preset) } : (Object.hasOwn(scenario, 'preset') ? { preset: str(scenario.preset) } : {})),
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
          const body = done.latest?.text || ''
          const needsTrace = Boolean(step.expect?.backgroundRunsMin !== undefined || step.expect?.toolCallsContains?.length)
          const trace = needsTrace ? await collectSessionTrace(client, sessionId, { scope: 'all', includeRequests: false }) : null
          entry.turn = done.latest?.turn ?? null
          entry.input = input
          entry.body = body
          entry.settleStatus = done.chat?.settleStatus || null
          entry.foregroundError = done.chat?.foregroundError || null
          entry.summary = `第 ${entry.turn ?? '?'} 轮，正文 ${body.length} 字`
          entry.assertions = evaluateStepExpectations(step.expect, { text: body, state: done.chat, trace })
          entry.passed = !done.chat?.foregroundError && entry.assertions.every(a => a.passed)
          if (done.chat?.foregroundError) entry.error = str(done.chat.foregroundError?.message || done.chat.foregroundError)
        } else if (step.action === 'config') {
          const patch = { sessionId }
          if (step.model !== undefined) patch.model = normalizeModelSpec(step.model, baseModel)
          if (Object.hasOwn(step, 'backgroundModel')) patch.backgroundModel = normalizeModelSpec(step.backgroundModel)
          if (Object.hasOwn(step, 'preset')) patch.preset = str(step.preset)
          if (step.userName) patch.userName = str(step.userName)
          const res = await client.rpc('gameplay.config', patch)
          entry.config = { model: res.model, backgroundModel: res.backgroundModel, preset: res.preset, userName: res.userName }
          entry.summary = `切换配置 ${res.model?.provider}/${res.model?.model}${res.model?.reasoningEffort ? `:${res.model.reasoningEffort}` : ''}`
          entry.passed = true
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
    summary: {
      total: scenario.steps.length,
      executed: stepReports.length,
      passed: passedCount,
      failed: stepReports.length - passedCount,
    },
    steps: stepReports,
    trace: finalTrace,
  }

  if (out) {
    const outPath = path.resolve(out)
    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    report.out = outPath
  }

  return report
}
