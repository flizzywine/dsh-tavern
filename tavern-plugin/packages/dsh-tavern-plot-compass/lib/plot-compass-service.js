import {
  PLOT_COMPASS_BRAINSTORM_SYSTEM,
  PLOT_COMPASS_DEFAULT_MAX_ROUTES,
  PLOT_COMPASS_GOAL_HORIZON_LABELS,
  PLOT_COMPASS_HORIZONS,
  PLOT_COMPASS_MAX_GOAL_LENGTH,
  PLOT_COMPASS_MAX_GUIDANCE_LENGTH,
  PLOT_COMPASS_PROGRESS_SYSTEM,
  PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH,
  PLOT_COMPASS_SCOPES,
  PLOT_COMPASS_SUBMIT_TOOL_NAME,
  PLOT_COMPASS_SUGGESTIONS_SYSTEM,
  activePlotCompassGoal,
  appendPlotCompassChat,
  applyPlotCompassAutoProgress,
  applyPlotCompassCustomArchetypes,
  applyPlotCompassGoal,
  applyPlotCompassNovelRef,
  applyPlotCompassPin,
  applyPlotCompassPreferences,
  applyPlotCompassStepToggle,
  buildBrainstormSuggestionContextKey,
  buildPlotCompassBrainstormPrompt,
  buildPlotCompassChatSubmitTool,
  buildPlotCompassMaterial,
  buildPlotCompassProgressPrompt,
  buildPlotCompassSubmitTool,
  buildPlotCompassSuggestionsPrompt,
  cleanBrainstormReplyText,
  clearPlotCompassChat,
  collectAssistantProseForGrounding,
  collectPendingCompassSteps,
  collectTrackableCompassRoutes,
  emptyPlotCompass,
  extractBrainstormSuggestionsFromReply,
  isPlotCompassEnabled,
  mergePlotCompassUpdate,
  normalizePlotCompassAttachPreset,
  normalizePlotCompassGoalText,
  normalizePlotCompassMaxRoutes,
  parseBrainstormSuggestionsResponse,
  parsePlotCompassProgressOutcome,
  parsePlotCompassSubmission,
  readPlotCompass,
  setPlotCompassPin
} from './plot-compass.js'
import {
  DEFAULT_ANALYZE_BATCH_CHUNKS,
  MAX_ANALYZE_BATCH_CHUNKS,
  MAX_BLUEPRINT_UNITS,
  MAX_CONTINUOUS_ANALYZE_BATCHES,
  MAX_PASTE_TEXT_CHARS,
  MIN_PASTE_TEXT_CHARS,
  NOVEL_BLUEPRINT_ANALYZE_SYSTEM,
  NOVEL_BLUEPRINT_SUBMIT_TOOL,
  NOVEL_BLUEPRINT_SUBMIT_TOOL_NAME,
  NOVEL_EXCERPT_TOOL_NAME,
  NOVEL_INSPECT_TOOL_NAME,
  advanceNovelCursorOnComplete,
  buildNovelAnalyzePrompt,
  buildNovelExcerptTool,
  buildNovelInspectTool,
  computeTextHash,
  executeNovelToolCall,
  mergeNovelBlueprintBatch,
  normalizeNovelBlueprint,
  parseNovelBlueprintSubmission,
  projectBlueprintForClient,
  splitPasteTextToChunks
} from './novel-reference.js'

const str = value => (typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)))
const nonNeg = value => Math.max(0, Number(value) || 0)

const TASK_FAILURE_KINDS = new Set([
  'empty_response',
  'reasoning_only',
  'text_without_tool',
  'tool_validation',
  'incomplete_tool_call',
  'missing_submit_tool'
])
const TASK_RAW_OUTPUT_KINDS = new Set(['text', 'reasoning', 'tool_args'])
const FAILURE_EXCERPT_LIMIT = 200

function formatFailureExcerpt(raw, maxChars = FAILURE_EXCERPT_LIMIT) {
  const normalized = str(raw).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!normalized) return ''
  if (normalized.length <= maxChars) return normalized
  return normalized.slice(0, maxChars).trimEnd() + '…'
}

function makeClassifiedFailureError(message, { failureKind = '', rawOutput = '', rawOutputKind = '' } = {}) {
  const err = new Error(message)
  if (failureKind) err.failureKind = failureKind
  if (rawOutput) err.rawOutput = str(rawOutput)
  if (rawOutputKind) err.rawOutputKind = rawOutputKind
  return err
}

function normalizeTaskFailureMeta(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const failureKind = TASK_FAILURE_KINDS.has(raw.failureKind) ? raw.failureKind : ''
  const rawOutputText = str(raw.rawOutput).trim()
  const rawOutput = rawOutputText ? clipDebugText(rawOutputText, DEBUG_PERSIST_TEXT_LIMIT).text : ''
  const rawOutputKind = rawOutput && TASK_RAW_OUTPUT_KINDS.has(raw.rawOutputKind) ? raw.rawOutputKind : (rawOutput ? 'text' : '')
  return {
    ...(failureKind ? { failureKind } : {}),
    ...(rawOutput ? { rawOutput } : {}),
    ...(rawOutputKind ? { rawOutputKind } : {})
  }
}

export function classifyMissingToolSubmission({
  toolName = PLOT_COMPASS_SUBMIT_TOOL_NAME,
  taskLabel = '剧情规划',
  submissionError = null,
  runResult = null,
  debugSnapshot = null
} = {}) {
  const rawText = str(runResult?.text || debugSnapshot?.text || '').trim()
  const rawReasoning = str(debugSnapshot?.reasoning || '').trim()
  const toolCalls = Array.isArray(debugSnapshot?.toolCalls) ? debugSnapshot.toolCalls : []
  const partialToolCalls = Array.isArray(debugSnapshot?.partialToolCalls) ? debugSnapshot.partialToolCalls : []
  const rejectedTargetCall = [...toolCalls].reverse().find(tc => tc && tc.name === toolName && !tc.ok) || null

  if (submissionError) {
    const rawMsg = str(submissionError?.message || submissionError).trim()
    const message = rawMsg.includes('校验失败') ? rawMsg : `${toolName} 字段校验失败：${rawMsg || '提交参数不符合格式要求'}`
    const rawArgs = str(rejectedTargetCall?.argsPreview).trim()
    return makeClassifiedFailureError(message, {
      failureKind: 'tool_validation',
      rawOutput: rawArgs || rawText,
      rawOutputKind: rawArgs ? 'tool_args' : (rawText ? 'text' : '')
    })
  }

  if (partialToolCalls.length > 0) {
    const partial = partialToolCalls.find(item => item && item.name === toolName) || partialToolCalls[0]
    const partialName = str(partial?.name).trim() || toolName
    const partialArgs = str(partial?.argumentsText).trim()
    return makeClassifiedFailureError(
      `模型开始调用 ${partialName}，但工具参数未完整闭合（可能触发输出长度上限或连接提前中断），请重试`,
      {
        failureKind: 'incomplete_tool_call',
        rawOutput: partialArgs || rawText,
        rawOutputKind: partialArgs ? 'tool_args' : (rawText ? 'text' : '')
      }
    )
  }

  if (rawText) {
    const otherTools = [...new Set(toolCalls.map(tc => str(tc?.name).trim()).filter(name => name && name !== toolName))]
    const head = otherTools.length > 0
      ? `模型仅调用了 ${otherTools.join('、')} 并返回文本，未按格式调用 ${toolName} 提交（疑似拒答或跑偏）`
      : '模型未按格式提交（疑似拒答或跑偏）'
    const excerpt = formatFailureExcerpt(rawText)
    return makeClassifiedFailureError(`${head}\n模型原话摘要：${excerpt}`, {
      failureKind: 'text_without_tool',
      rawOutput: rawText,
      rawOutputKind: 'text'
    })
  }

  if (toolCalls.length > 0) {
    const calledNames = [...new Set(toolCalls.map(tc => str(tc?.name).trim()).filter(Boolean))]
    return makeClassifiedFailureError(
      `模型仅调用了 ${calledNames.join('、')}，未调用 ${toolName} 提交${taskLabel}，请重试`,
      {
        failureKind: 'missing_submit_tool',
        rawOutput: rawReasoning,
        rawOutputKind: rawReasoning ? 'reasoning' : ''
      }
    )
  }

  if (rawReasoning) {
    const excerpt = formatFailureExcerpt(rawReasoning)
    return makeClassifiedFailureError(
      `模型仅输出了思考过程，未返回正文或调用 ${toolName}，请检查输出上限或切换模型后重试\n思考摘要：${excerpt}`,
      {
        failureKind: 'reasoning_only',
        rawOutput: rawReasoning,
        rawOutputKind: 'reasoning'
      }
    )
  }

  return makeClassifiedFailureError('模型未返回任何内容，请检查后台模型/连接', {
    failureKind: 'empty_response'
  })
}

function formatTaskFailure(error, fallback, abortedFallback = fallback) {
  const raw = str(error?.message || (typeof error === 'string' ? error : '')).trim()
  const isGenericAbort = error?.name === 'AbortError'
    && (!raw || /^(?:this operation was aborted|the operation was aborted|aborted|aborterror)\.?$/i.test(raw))
  return isGenericAbort ? (abortedFallback || fallback) : (raw || fallback)
}

export const PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC = 300
export const PLOT_COMPASS_MIN_IDLE_TIMEOUT_SEC = 60
export const PLOT_COMPASS_MAX_IDLE_TIMEOUT_SEC = 600

const MAX_DEBUG_LOGS_PER_GAME = 8
const DEBUG_PERSIST_TEXT_LIMIT = 4000
const DEBUG_MEMORY_TEXT_LIMIT = 16000
const DEBUG_PERSIST_ARGS_LIMIT = 2000
const DEBUG_MEMORY_ARGS_LIMIT = 8000
const DEBUG_PERSIST_RESULT_LIMIT = 800
const DEBUG_MEMORY_RESULT_LIMIT = 2000
const DEBUG_MAX_TOOL_CALLS = 8
const DEBUG_MAX_PARTIAL_TOOLS = 4
const DEBUG_MAX_EVENTS = 32
const DEBUG_STAT_KEYS = [
  'attempts', 'frameCount', 'validChunks', 'emptyChunks', 'textChunks',
  'reasoningChunks', 'toolCallDeltas', 'textChars', 'reasoningChars', 'toolCallDeltaChars', 'toolCallsCount'
]

export function normalizePlotCompassIdleTimeoutSec(value) {
  if (value === undefined || value === null || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return null
  return Math.max(PLOT_COMPASS_MIN_IDLE_TIMEOUT_SEC, Math.min(PLOT_COMPASS_MAX_IDLE_TIMEOUT_SEC, Math.round(num)))
}

function clipDebugText(value, limit) {
  const text = str(value)
  if (!text || text.length <= limit) return { text, truncated: false, totalChars: text.length }
  const headLen = Math.max(80, Math.floor(limit * 0.4))
  const tailLen = Math.max(80, limit - headLen - 40)
  const omitted = Math.max(0, text.length - headLen - tailLen)
  return { text: text.slice(0, headLen) + `\n…[已截断 ${omitted} 字符]…\n` + text.slice(text.length - tailLen), truncated: true, totalChars: text.length }
}

function safeSerializePreview(value, limit) {
  let raw = ''
  if (typeof value === 'string') raw = value
  else if (value !== undefined && value !== null) {
    try { raw = JSON.stringify(value, null, 2) } catch { raw = str(value) }
  }
  return clipDebugText(raw, limit).text
}

function normalizeDebugModel(raw) {
  if (!raw || typeof raw !== 'object') return null
  const provider = str(raw.provider).trim()
  const model = str(raw.model).trim()
  if (!provider && !model) return null
  const reasoningEffort = str(raw.reasoningEffort).trim()
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}), ...(reasoningEffort ? { reasoningEffort } : {}) }
}

function normalizeDebugStats(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const key of DEBUG_STAT_KEYS) out[key] = nonNeg(src[key])
  return out
}

function normalizeDebugLogEntry(raw, { persisted = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = str(raw.id).trim()
  if (!id) return null
  const textLimit = persisted ? DEBUG_PERSIST_TEXT_LIMIT : DEBUG_MEMORY_TEXT_LIMIT
  const argsLimit = persisted ? DEBUG_PERSIST_ARGS_LIMIT : DEBUG_MEMORY_ARGS_LIMIT
  const resLimit = persisted ? DEBUG_PERSIST_RESULT_LIMIT : DEBUG_MEMORY_RESULT_LIMIT
  const reasoningClip = clipDebugText(raw.reasoning, textLimit)
  const textClip = clipDebugText(raw.text, textLimit)
  const toolCalls = (Array.isArray(raw.toolCalls) ? raw.toolCalls : []).slice(0, DEBUG_MAX_TOOL_CALLS).map(item => ({
    name: str(item?.name),
    ok: item?.ok === true,
    durationMs: nonNeg(item?.durationMs),
    argsPreview: clipDebugText(item?.argsPreview, argsLimit).text,
    ...(item?.resultPreview ? { resultPreview: clipDebugText(item.resultPreview, resLimit).text } : {}),
    ...(item?.error ? { error: clipDebugText(item.error, resLimit).text } : {})
  })).filter(item => item.name)
  const partialToolCalls = (Array.isArray(raw.partialToolCalls) ? raw.partialToolCalls : []).slice(0, DEBUG_MAX_PARTIAL_TOOLS).map(item => ({
    name: str(item?.name) || '(未知工具)',
    argumentsText: clipDebugText(item?.argumentsText, argsLimit).text,
    totalChars: Math.max(0, Number(item?.totalChars) || str(item?.argumentsText).length)
  })).filter(item => item.argumentsText || item.name)
  const events = (Array.isArray(raw.events) ? raw.events : []).slice(-DEBUG_MAX_EVENTS).map(ev => ({
    offsetMs: nonNeg(ev?.offsetMs),
    kind: str(ev?.kind),
    detail: clipDebugText(ev?.detail, 300).text
  })).filter(ev => ev.kind || ev.detail)
  const d = raw.diagnostics && typeof raw.diagnostics === 'object' ? raw.diagnostics : null
  const diagnostics = d ? {
    phase: str(d.phase), elapsedMs: nonNeg(d.elapsedMs), idleMs: nonNeg(d.idleMs), idleTimeoutMs: nonNeg(d.idleTimeoutMs),
    attempts: nonNeg(d.attempts), frameCount: nonNeg(d.frameCount), validChunkCount: nonNeg(d.validChunkCount),
    emptyChunkCount: nonNeg(d.emptyChunkCount), lastChunkType: str(d.lastChunkType)
  } : null
  return {
    id,
    scope: str(raw.scope) || 'all',
    status: ['done', 'failed', 'cancelled', 'running'].includes(raw.status) ? raw.status : 'failed',
    startedAt: nonNeg(raw.startedAt),
    endedAt: nonNeg(raw.endedAt),
    durationMs: nonNeg(raw.durationMs),
    firstFrameMs: raw.firstFrameMs === null || raw.firstFrameMs === undefined ? null : nonNeg(raw.firstFrameMs),
    firstOutputMs: raw.firstOutputMs === null || raw.firstOutputMs === undefined ? null : nonNeg(raw.firstOutputMs),
    idleTimeoutMs: nonNeg(raw.idleTimeoutMs),
    model: normalizeDebugModel(raw.model),
    ...(raw.preset ? { preset: str(raw.preset) } : {}),
    ...(raw.traceSessionId ? { traceSessionId: str(raw.traceSessionId) } : {}),
    ...(raw.error ? { error: clipDebugText(raw.error, 800).text } : {}),
    ...(raw.errorCode ? { errorCode: str(raw.errorCode) } : {}),
    stats: normalizeDebugStats(raw.stats),
    ...(diagnostics ? { diagnostics } : {}),
    reasoning: reasoningClip.text,
    reasoningTruncated: Boolean(raw.reasoningTruncated || reasoningClip.truncated),
    text: textClip.text,
    textTruncated: Boolean(raw.textTruncated || textClip.truncated),
    toolCalls,
    partialToolCalls,
    finishReasons: (Array.isArray(raw.finishReasons) ? raw.finishReasons : []).map(item => str(item).trim()).filter(Boolean).slice(0, 8),
    events
  }
}

export function normalizePlotCompassDebugLogs(list, { persisted = true } = {}) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const item of list) {
    const normalized = normalizeDebugLogEntry(item, { persisted })
    if (!normalized || seen.has(normalized.id)) continue
    seen.add(normalized.id)
    out.push(normalized)
    if (out.length >= MAX_DEBUG_LOGS_PER_GAME) break
  }
  return out
}

function summarizePresetForDebug(preset) {
  if (!preset || preset === 'off') return ''
  if (preset === 'game') return '跟随本局预设'
  return typeof preset === 'object' && preset.path ? str(preset.path) : str(preset)
}

function summarizeFinishReason(reason) {
  if (!reason) return ''
  if (typeof reason === 'string') return reason
  if (typeof reason === 'object') {
    return [str(reason.kind), str(reason.stopReason || reason.finishReason), str(reason.failure?.message || reason.error?.message || reason.message)].filter(Boolean).join(': ')
  }
  return str(reason)
}

function createRunDebugCollector({ scope, model, preset, idleTimeoutMs, now = Date.now }) {
  const startedAt = now()
  const id = `pcrun-${startedAt}-${Math.random().toString(36).slice(2, 7)}`
  let resolvedModel = normalizeDebugModel(model)
  let traceSessionId = ''
  let firstFrameAt = 0
  let firstOutputAt = 0
  let currentAttempt = ''
  const stats = normalizeDebugStats()
  const buffers = { reasoning: { text: '', truncated: false }, text: { text: '', truncated: false } }
  const partialTools = new Map()
  const completedToolNames = new Set()
  const toolCalls = []
  const finishReasons = []
  const events = []

  function pushEvent(kind, detail) {
    if (events.length >= DEBUG_MAX_EVENTS) return
    events.push({ offsetMs: Math.max(0, now() - startedAt), kind: str(kind), detail: clipDebugText(detail, 300).text })
  }

  function appendCapped(kind, delta) {
    if (!delta) return
    const key = kind === 'reasoning' ? 'reasoning' : 'text'
    stats[key === 'reasoning' ? 'reasoningChars' : 'textChars'] += delta.length
    if (buffers[key].text.length < DEBUG_MEMORY_TEXT_LIMIT * 2) buffers[key].text += delta
    else buffers[key].truncated = true
  }

  function markOutput(kind) {
    if (!firstOutputAt) {
      firstOutputAt = now()
      pushEvent('first-output', `收到首个有效输出 (${kind})`)
    }
  }

  function recordDelta(kind, chunkText) {
    if (chunkText.trim()) {
      stats.validChunks++
      stats[kind === 'reasoning' ? 'reasoningChunks' : 'textChunks']++
      markOutput(kind)
    } else {
      stats.emptyChunks++
    }
    appendCapped(kind, chunkText)
  }

  function onProgress(event) {
    if (!event || typeof event !== 'object') return
    if (event.type === 'session') {
      if (event.traceSessionId) traceSessionId = str(event.traceSessionId).trim()
      if (event.selection) resolvedModel = normalizeDebugModel(event.selection) || resolvedModel
      pushEvent('session', `模型=${resolvedModel ? [resolvedModel.provider, resolvedModel.model].filter(Boolean).join('/') : '未知'}` + (traceSessionId ? ` trace=${traceSessionId}` : ''))
      return
    }
    if (event.type !== 'frame') return
    const frame = event.frame
    if (!frame || typeof frame !== 'object') return
    if (!firstFrameAt) firstFrameAt = now()
    if (frame.type === 'start') {
      currentAttempt = str(frame.attemptId)
      stats.attempts++
      pushEvent('attempt-start', `第 ${stats.attempts} 轮请求开始${currentAttempt ? ' (' + currentAttempt + ')' : ''}`)
      return
    }
    if (frame.type === 'end') {
      pushEvent('attempt-end', `第 ${stats.attempts} 轮流结束`)
      return
    }
    if (frame.type !== 'chunk' || !frame.chunk) return
    const chunk = frame.chunk
    stats.frameCount++
    if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') return recordDelta('reasoning', chunk.text)
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') return recordDelta('text', chunk.text)
    if (chunk.type === 'tool-call-delta') {
      const delta = typeof chunk.argumentsDelta === 'string' ? chunk.argumentsDelta : ''
      if (delta.trim()) {
        stats.validChunks++
        stats.toolCallDeltas++
        stats.toolCallDeltaChars += delta.length
        markOutput('tool-call:' + str(chunk.name || chunk.index))
      } else if (delta) {
        stats.emptyChunks++
      }
      const key = `${str(frame.attemptId || currentAttempt)}:${chunk.index ?? 0}`
      const prev = partialTools.get(key) || { name: '', argumentsText: '', totalChars: 0 }
      if (chunk.name) prev.name = str(chunk.name)
      if (delta) {
        prev.totalChars += delta.length
        if (prev.argumentsText.length < DEBUG_MEMORY_ARGS_LIMIT * 2) prev.argumentsText += delta
      }
      partialTools.set(key, prev)
      return
    }
    if (chunk.type === 'block-end' && chunk.block) {
      const block = chunk.block
      if ((block.type === 'text' || block.type === 'reasoning') && typeof block.text === 'string' && block.text.trim()) {
        stats.validChunks++
        if (!buffers[block.type].text) appendCapped(block.type, block.text)
        markOutput(block.type + '-block')
      } else if (block.type === 'tool-call') {
        stats.validChunks++
        markOutput('tool-call-block:' + str(block.name))
        pushEvent('tool-call-ready', `模型输出完整工具调用：${str(block.name || '未知')}`)
      }
      return
    }
    if (chunk.type === 'finish') {
      const summary = summarizeFinishReason(chunk.reason)
      if (summary) finishReasons.push(summary)
      pushEvent('finish', summary || 'finish')
    } else if (chunk.type === 'error') {
      pushEvent('stream-error', str(chunk.error?.message || chunk.message || chunk.error) || 'stream error')
    }
  }

  function wrapToolCall(handler) {
    return async call => {
      const callStart = now()
      const name = str(call?.name) || '(未知工具)'
      stats.toolCallsCount++
      completedToolNames.add(name)
      const argsPreview = safeSerializePreview(call?.arguments, DEBUG_MEMORY_ARGS_LIMIT)
      pushEvent('tool-exec', `执行工具 ${name}`)
      const recordCall = (ok, durationMs, extra) => {
        if (toolCalls.length < DEBUG_MAX_TOOL_CALLS) toolCalls.push({ name, ok, durationMs, argsPreview, ...extra })
      }
      try {
        const result = await handler(call)
        const durationMs = Math.max(0, now() - callStart)
        let ok = true
        let errMsg = ''
        if (typeof result === 'string') {
          try {
            const parsed = JSON.parse(result)
            if (parsed && typeof parsed === 'object' && parsed.ok === false) {
              ok = false
              errMsg = str(parsed.error)
            }
          } catch {}
        }
        recordCall(ok, durationMs, { resultPreview: safeSerializePreview(result, DEBUG_MEMORY_RESULT_LIMIT), ...(errMsg ? { error: errMsg } : {}) })
        pushEvent(ok ? 'tool-ok' : 'tool-reject', `${name} (${durationMs}ms)${errMsg ? '：' + errMsg : ''}`)
        return result
      } catch (err) {
        const durationMs = Math.max(0, now() - callStart)
        const errMsg = str(err?.message || err)
        recordCall(false, durationMs, { error: errMsg })
        pushEvent('tool-error', `${name} 异常：${errMsg}`)
        throw err
      }
    }
  }

  function finalize({ status, error = null, runResult = null } = {}) {
    const endedAt = now()
    const finalTraceId = str(runResult?.traceSessionId || error?.traceSessionId || error?.cause?.traceSessionId || traceSessionId).trim()
    const errorCode = str(error?.code || error?.cause?.code).trim()
    const errorMsg = error ? formatTaskFailure(error, str(error?.message || error)) : ''
    if (!buffers.text.text && runResult?.text) appendCapped('text', str(runResult.text))
    pushEvent(errorMsg ? 'error' : 'done', errorMsg ? (errorCode ? `[${errorCode}] ` : '') + errorMsg : `任务结束 (${status})`)
    const partialToolCalls = []
    for (const item of partialTools.values()) {
      if ((item.argumentsText || item.name) && (status !== 'done' || !completedToolNames.has(item.name))) {
        partialToolCalls.push({ name: item.name || '(未知工具)', argumentsText: item.argumentsText, totalChars: item.totalChars })
      }
    }
    const base = {
      id, scope: str(scope) || 'all', status, startedAt, endedAt,
      durationMs: Math.max(0, endedAt - startedAt),
      firstFrameMs: firstFrameAt ? Math.max(0, firstFrameAt - startedAt) : null,
      firstOutputMs: firstOutputAt ? Math.max(0, firstOutputAt - startedAt) : null,
      idleTimeoutMs: nonNeg(idleTimeoutMs),
      model: resolvedModel,
      preset: summarizePresetForDebug(preset),
      traceSessionId: finalTraceId,
      error: errorMsg, errorCode, stats,
      diagnostics: error?.diagnostics || error?.cause?.diagnostics || null,
      reasoning: buffers.reasoning.text, reasoningTruncated: buffers.reasoning.truncated,
      text: buffers.text.text, textTruncated: buffers.text.truncated,
      toolCalls, partialToolCalls, finishReasons, events
    }
    return {
      traceSessionId: finalTraceId,
      fullEntry: normalizeDebugLogEntry(base, { persisted: false }),
      persistedEntry: normalizeDebugLogEntry(base, { persisted: true })
    }
  }

  function snapshot() {
    const unclosedPartialTools = []
    for (const item of partialTools.values()) {
      if ((item.argumentsText || item.name) && !completedToolNames.has(item.name)) {
        unclosedPartialTools.push({ name: item.name || '(未知工具)', argumentsText: item.argumentsText, totalChars: item.totalChars })
      }
    }
    return {
      text: buffers.text.text,
      reasoning: buffers.reasoning.text,
      toolCalls: toolCalls.map(item => ({ ...item })),
      partialToolCalls: unclosedPartialTools,
      finishReasons: [...finishReasons]
    }
  }

  return { get traceSessionId() { return traceSessionId }, onProgress, wrapToolCall, snapshot, finalize }
}

export function normalizePlotCompassModel(value) {
  if (value === 'background' || value === 'foreground') return value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const provider = str(value.provider).trim()
    const model = str(value.model).trim()
    if (!provider || !model) return null
    const reasoningEffort = str(value.reasoningEffort).trim()
    return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
  }
  return null
}

export function defaultGameRecord(defaults = {}) {
  const interval = Number.isSafeInteger(Number(defaults.autoUpdateInterval))
    ? Math.max(0, Math.min(100, Number(defaults.autoUpdateInterval))) : 0
  const baseCompass = emptyPlotCompass()
  if (interval > 0) baseCompass.autoUpdateInterval = interval
  baseCompass.maxRoutes = normalizePlotCompassMaxRoutes(defaults.maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  if (typeof defaults.strength === 'string' && ['soft', 'guided', 'strict'].includes(defaults.strength)) baseCompass.strength = defaults.strength
  const defaultPreset = normalizePlotCompassAttachPreset(defaults.attachPreset)
  if (defaultPreset) baseCompass.attachPreset = defaultPreset
  return { version: 1, enabled: Boolean(defaults.enabled), compass: baseCompass, task: { status: 'idle', scope: 'all', error: '', updatedAt: 0 }, debugLogs: [] }
}

export function normalizeGameRecord(raw, defaults = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  if (!src) return defaultGameRecord(defaults)
  const taskRaw = src.task && typeof src.task === 'object' ? src.task : {}
  return {
    version: 1,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : Boolean(defaults.enabled),
    compass: readPlotCompass(src.compass),
    task: {
      status: str(taskRaw.status) || 'idle',
      scope: str(taskRaw.scope) || 'all',
      error: str(taskRaw.error),
      updatedAt: nonNeg(taskRaw.updatedAt),
      ...(taskRaw.traceSessionId ? { traceSessionId: str(taskRaw.traceSessionId) } : {}),
      ...(str(taskRaw.status) === 'failed' ? normalizeTaskFailureMeta(taskRaw) : {})
    },
    debugLogs: normalizePlotCompassDebugLogs(src.debugLogs, { persisted: true })
  }
}

function latestTurnFromHistory(turns, turnState) {
  let latest = nonNeg(turnState?.turn)
  for (const item of Array.isArray(turns) ? turns : []) latest = Math.max(latest, Number(item?.turn) || 0)
  return latest
}

function historyToMessages(turns = [], latestTurnObj = null) {
  const messages = []
  for (const row of Array.isArray(turns) ? turns : []) {
    if (!row) continue
    const turn = Number(row.turn) || 0
    const userText = str(row.input).trim()
    const assistantText = str(row.rawText ?? row.text).trim()
    if (userText) messages.push({ role: 'user', turn, text: userText, sourceText: userText })
    if (assistantText) messages.push({ role: 'assistant', turn, text: assistantText, sourceText: assistantText })
  }
  if (messages.length === 0 && latestTurnObj) {
    const text = str(latestTurnObj.rawText ?? latestTurnObj.text).trim()
    if (text) messages.push({ role: 'assistant', turn: Number(latestTurnObj.turn) || 0, text, sourceText: text })
  }
  return messages
}

function extractSectionsFallback(requestContext) {
  let posture = ''
  const guides = []
  let scriptText = ''
  for (const item of Array.isArray(requestContext?.sections) ? requestContext.sections : []) {
    if (!item?.text) continue
    if (item.origin === 'tavern:posture') posture = str(item.text)
    else if (item.origin === 'tavern:guide') guides.push(str(item.text))
    else if (item.origin === 'tavern:script') scriptText = str(item.text)
  }
  return { posture, guides, scriptText }
}

const CHAT_STREAM_PUBLISH_INTERVAL_MS = 60
const CHAT_STREAM_TEXT_LIMIT = 4000
const MAX_SUGGESTION_CACHE_PER_GAME = 8
const CLOSED_INTERNAL_TAG_RE = /<(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)\b[^>]*>[\s\S]*?<\/(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)>|<!--[\s\S]*?-->/gi
const UNCLOSED_INTERNAL_TAG_RE = /<(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)\b[^>]*>[\s\S]*$/i
const STREAM_INTERNAL_TAG_NAMES = Object.freeze([
  'thinking', 'thought', 'konatan_planning', 'draft_notes', 'logic_check',
  'updatevariable', 'jsonpatch', 'mvu_update', 'analysis', 'brainstorm_suggestions'
])

function sanitizeBrainstormStreamText(raw) {
  let text = str(raw).replace(CLOSED_INTERNAL_TAG_RE, '\n').replace(UNCLOSED_INTERNAL_TAG_RE, '')
  const lt = text.lastIndexOf('<')
  if (lt >= 0) {
    const tail = text.slice(lt)
    const lower = !tail.includes('>') ? tail.slice(1).toLowerCase() : ''
    if (lower && STREAM_INTERNAL_TAG_NAMES.some(name => name.startsWith(lower))) text = text.slice(0, lt)
  }
  return cleanBrainstormReplyText(text).slice(0, CHAT_STREAM_TEXT_LIMIT)
}

function resolveFocusedRouteForCompass(compass, focusedRoute) {
  if (!focusedRoute || typeof focusedRoute !== 'object') return null
  const horizon = PLOT_COMPASS_HORIZONS.includes(focusedRoute.horizon) ? focusedRoute.horizon : ''
  const routeId = horizon ? str(focusedRoute.routeId).trim() : ''
  if (!horizon || !routeId) return null
  return (Array.isArray(compass?.[horizon]) ? compass[horizon] : []).some(item => item && item.id === routeId) ? { horizon, routeId } : null
}

const resolveTaskPreset = compass => (compass?.attachPreset && compass.attachPreset !== 'off' ? compass.attachPreset : undefined)

export function createPlotCompassService({
  store, contextReader, promptText, resolveModel, runAgent,
  callModel = null, blueprintStore = null, scriptLibrary = null,
  onGlobalChange = () => {}, onStatus = () => {}, onChatStream = () => {},
  onError = error => console.error('dsh-tavern-plot-compass: 后台任务异常', error),
  now = Date.now
}) {
  const jobs = new Map()
  const chatStreams = new Map()
  const progressJobs = new Set()
  const suggestionJobs = new Map()
  const suggestionCache = new Map()
  const debugLogsMemory = new Map()
  let fallbackModelSelection = 'background'
  let fallbackIdleTimeoutSec = PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC
  let blueprintJob = null
  let blueprintTaskState = { status: 'idle', blueprintId: '', title: '', progressText: '', error: '', updatedAt: 0 }

  async function resolveIdleTimeoutMs() {
    if (typeof store?.readIdleTimeoutSec === 'function') {
      try {
        const readVal = normalizePlotCompassIdleTimeoutSec(await store.readIdleTimeoutSec())
        if (readVal) return readVal * 1000
      } catch {}
    }
    return fallbackIdleTimeoutSec * 1000
  }

  function pushMemoryDebugLog(gameId, fullEntry) {
    const id = str(gameId)
    if (!id || !fullEntry) return
    debugLogsMemory.set(id, [fullEntry, ...(debugLogsMemory.get(id) || []).filter(item => item.id !== fullEntry.id)].slice(0, MAX_DEBUG_LOGS_PER_GAME))
  }

  function mergePersistedDebugLogs(existing, persistedEntry) {
    const prev = normalizePlotCompassDebugLogs(existing, { persisted: true })
    return persistedEntry ? [persistedEntry, ...prev.filter(item => item.id !== persistedEntry.id)].slice(0, MAX_DEBUG_LOGS_PER_GAME) : prev
  }

  function logFailureSummary(gameId, entry) {
    if (!entry || entry.status !== 'failed') return
    try {
      const modelTag = entry.model ? [entry.model.provider, entry.model.model].filter(Boolean).join('/') : 'unknown'
      onError(new Error(
        `[plot-compass] ${entry.scope} 失败 (game=${str(gameId)}, model=${modelTag}, duration=${entry.durationMs}ms`
        + `, trace=${entry.traceSessionId || 'none'}`
        + `, frames=${entry.stats.frameCount}, valid=${entry.stats.validChunks}, empty=${entry.stats.emptyChunks}`
        + `, reasoningChars=${entry.stats.reasoningChars}, textChars=${entry.stats.textChars}, tools=${entry.stats.toolCallsCount}`
        + `): ${entry.error}`
      ))
    } catch {}
  }

  async function appendGameDebugLog(gameId, fullEntry, persistedEntry) {
    const id = str(gameId)
    if (!id || !persistedEntry) return
    pushMemoryDebugLog(id, fullEntry)
    await store.updateGame(id, draft => {
      draft.debugLogs = mergePersistedDebugLogs(draft.debugLogs, persistedEntry)
      return draft
    }).catch(() => {})
  }

  function getCachedSuggestions(gameId, contextKey) {
    const hit = contextKey ? suggestionCache.get(str(gameId))?.get(contextKey) : null
    return hit?.items?.length > 0 ? structuredClone(hit) : null
  }

  function rememberSuggestions(gameId, payload) {
    const id = str(gameId)
    if (!id || !payload?.contextKey || !payload.items?.length) return
    let bucket = suggestionCache.get(id)
    if (!bucket) suggestionCache.set(id, (bucket = new Map()))
    bucket.delete(payload.contextKey)
    bucket.set(payload.contextKey, structuredClone(payload))
    while (bucket.size > MAX_SUGGESTION_CACHE_PER_GAME) bucket.delete(bucket.keys().next().value)
  }

  function abortSuggestionJob(gameId, reason = '脑暴建议预测已取消') {
    const id = str(gameId)
    const active = suggestionJobs.get(id)
    if (active) {
      active.controller.abort(new Error(reason))
      suggestionJobs.delete(id)
    }
  }

  function abortActiveJob(gameId, reason) {
    const id = str(gameId)
    const active = jobs.get(id)
    if (active) {
      active.controller.abort(new Error(reason))
      jobs.delete(id)
    }
  }

  function projectBlueprintTask() {
    if (blueprintTaskState.status === 'running' && !blueprintJob) {
      return { ...blueprintTaskState, status: 'failed', error: blueprintTaskState.error || '小说拆书任务已中断，请重试。' }
    }
    return { ...blueprintTaskState }
  }

  function setBlueprintTask(patch) {
    const next = { ...blueprintTaskState, ...patch, updatedAt: now() }
    if (next.status !== 'failed') {
      delete next.failureKind
      delete next.rawOutput
      delete next.rawOutputKind
    } else {
      const meta = normalizeTaskFailureMeta(patch)
      delete next.failureKind
      delete next.rawOutput
      delete next.rawOutputKind
      Object.assign(next, meta)
    }
    blueprintTaskState = next
    onGlobalChange()
  }

  async function resolveActiveNovelContext(compass) {
    const ref = compass?.novelRef
    if (!ref?.enabled || !ref?.blueprintId || !blueprintStore) return null
    const list = await blueprintStore.list().catch(() => [])
    const found = (Array.isArray(list) ? list : []).find(item => item && item.id === ref.blueprintId)
    const blueprint = found ? normalizeNovelBlueprint(found) : null
    return blueprint ? { blueprint, novelRef: ref } : null
  }

  function projectChatStream(gameId) {
    const id = str(gameId)
    if (!id || !jobs.has(id)) return null
    const snapshot = chatStreams.get(id)
    return snapshot ? { ...snapshot } : null
  }

  function clearChatStream(gameId) {
    const id = str(gameId)
    if (!id) return
    chatStreams.delete(id)
    onChatStream(id, null)
  }

  function createChatStreamTracker(gameId, signal) {
    const id = str(gameId)
    const state = { text: '', toolStatus: '', updatedAt: now() }
    const blocks = new Map()
    let attempt
    let timer = null
    let closed = false
    let dirty = false
    let lastEmitAt = 0

    function emitNow() {
      if (closed || signal?.aborted) return
      dirty = false
      lastEmitAt = now()
      const snapshot = { text: state.text, toolStatus: state.toolStatus, updatedAt: lastEmitAt }
      chatStreams.set(id, snapshot)
      onChatStream(id, snapshot)
    }

    function schedule() {
      if (closed || signal?.aborted || !dirty) return
      const elapsed = now() - lastEmitAt
      if (lastEmitAt === 0 || elapsed >= CHAT_STREAM_PUBLISH_INTERVAL_MS) {
        if (timer) { clearTimeout(timer); timer = null }
        return emitNow()
      }
      if (timer) return
      timer = setTimeout(() => { timer = null; if (dirty) emitNow() }, Math.max(10, CHAT_STREAM_PUBLISH_INTERVAL_MS - elapsed))
      timer.unref?.()
    }

    function onProgress(event) {
      if (closed || signal?.aborted || event?.type !== 'frame') return
      const { frame } = event
      if (!frame || typeof frame !== 'object') return
      if (frame.type === 'start') { attempt = frame.attemptId; blocks.clear(); return }
      if (frame.type !== 'chunk' || frame.attemptId !== attempt || !frame.chunk) return
      const { type, index, text, block, name } = frame.chunk
      if (type === 'tool-call-delta' || (type === 'block-end' && block?.type === 'tool-call')) {
        const toolName = str(name || block?.name)
        const nextStatus = toolName === PLOT_COMPASS_SUBMIT_TOOL_NAME
          ? '正在更新路线卡片…'
          : (toolName === NOVEL_INSPECT_TOOL_NAME || toolName === NOVEL_EXCERPT_TOOL_NAME ? '正在查阅参考小说…' : '')
        if (nextStatus && state.toolStatus !== nextStatus) { state.toolStatus = nextStatus; dirty = true; schedule() }
        return
      }
      const isTextDelta = type === 'text-delta'
      const isTextEnd = type === 'block-end' && block?.type === 'text'
      if (!isTextDelta && !isTextEnd) return
      const key = String(index ?? 0)
      blocks.set(key, isTextEnd ? str(block?.text) : (blocks.get(key) || '') + str(text))
      const cleaned = sanitizeBrainstormStreamText([...blocks.values()].join('\n\n'))
      if (cleaned !== state.text || (cleaned && state.toolStatus)) {
        state.text = cleaned
        if (cleaned) state.toolStatus = ''
        dirty = true
        schedule()
      }
    }

    function close() {
      if (closed) return
      closed = true
      if (timer) { clearTimeout(timer); timer = null }
      dirty = false
      clearChatStream(id)
    }
    return { onProgress, close }
  }

  function projectTask(record, gameId) {
    const raw = record?.task && typeof record.task === 'object' ? record.task : { status: 'idle', scope: 'all', error: '' }
    if (raw.status === 'running' && !jobs.has(str(gameId))) {
      return { status: 'failed', scope: str(raw.scope) || 'all', error: '剧情罗盘推演已中断，请点击重试。', updatedAt: Number(raw.updatedAt) || 0 }
    }
    const status = str(raw.status) || 'idle'
    return {
      status,
      scope: str(raw.scope) || 'all',
      error: str(raw.error),
      updatedAt: Number(raw.updatedAt) || 0,
      ...(raw.traceSessionId ? { traceSessionId: str(raw.traceSessionId) } : {}),
      ...(status === 'failed' ? normalizeTaskFailureMeta(raw) : {})
    }
  }

  async function setTaskState(gameId, patch, { persistedDebug = null } = {}) {
    await store.updateGame(gameId, draft => {
      const merged = { status: 'idle', scope: 'all', error: '', ...(draft.task || {}), ...patch, updatedAt: now() }
      if (merged.status !== 'failed') {
        delete merged.failureKind
        delete merged.rawOutput
        delete merged.rawOutputKind
      } else {
        const meta = normalizeTaskFailureMeta(patch)
        delete merged.failureKind
        delete merged.rawOutput
        delete merged.rawOutputKind
        Object.assign(merged, meta)
      }
      draft.task = merged
      if (persistedDebug) draft.debugLogs = mergePersistedDebugLogs(draft.debugLogs, persistedDebug)
      return draft
    })
    onStatus(str(gameId))
  }

  async function loadGenerationContext(gameId, record) {
    const raw = await contextReader.load(gameId, record)
    if (!raw?.card) throw new Error('当前对局缺少人物卡信息')
    return raw
  }

  function buildMaterialContext(ctxData, compass, novelCtx) {
    return {
      card: ctxData.card, messages: ctxData.messages, variables: ctxData.variables,
      posture: ctxData.posture, ledger: ctxData.ledger, guides: ctxData.guides, compass,
      worldbookEntries: ctxData.worldbookEntries, constantWorldbookText: ctxData.constantWorldbookText,
      activatedWorldbookTitles: ctxData.activatedWorldbookTitles, scriptWindow: ctxData.scriptWindow,
      novelContext: novelCtx
    }
  }

  function createCompassToolHandler({ scope, ctxData, maxRoutes, novelCtx, invalidPrefix, includeTargetScope, onSubmitted }) {
    return async call => {
      if (call && (call.name === NOVEL_INSPECT_TOOL_NAME || call.name === NOVEL_EXCERPT_TOOL_NAME) && novelCtx) {
        return await executeNovelToolCall({ call, blueprint: novelCtx.blueprint, readScriptRange: scriptLibrary?.readRange })
      }
      if (!call || call.name !== PLOT_COMPASS_SUBMIT_TOOL_NAME) {
        return JSON.stringify({ ok: false, retryable: true, error: invalidPrefix + PLOT_COMPASS_SUBMIT_TOOL_NAME })
      }
      try {
        const parsed = parsePlotCompassSubmission(call.arguments, { scope, card: ctxData.card, playerName: ctxData.playerName, maxRoutes })
        onSubmitted(parsed, null)
        return JSON.stringify({
          ok: true,
          ...(includeTargetScope ? { targetScope: parsed.targetScope } : {}),
          shortTerm: parsed.shortTerm.length, midTerm: parsed.midTerm.length, longTerm: parsed.longTerm.length
        })
      } catch (err) {
        onSubmitted(null, err)
        return JSON.stringify({ ok: false, retryable: true, error: str(err?.message || err) })
      }
    }
  }

  async function finalizeTaskError({ gameId, scope, controller, debugCollector, error, runResult, fallback, abortedFallback }) {
    const aborted = controller.signal.aborted
    const finalized = debugCollector.finalize({ status: aborted ? 'cancelled' : 'failed', error, runResult })
    pushMemoryDebugLog(gameId, finalized.fullEntry)
    if (!aborted) logFailureSummary(gameId, finalized.fullEntry)
    const failureMeta = aborted ? {} : normalizeTaskFailureMeta(error)
    await setTaskState(gameId, {
      status: aborted ? 'idle' : 'failed',
      scope,
      error: aborted ? '' : formatTaskFailure(error, fallback, abortedFallback),
      ...(finalized.traceSessionId ? { traceSessionId: finalized.traceSessionId } : {}),
      ...failureMeta
    }, { persistedDebug: finalized.persistedEntry }).catch(onError)
  }

  async function executeGeneration({ gameId, scope, guidance, model, controller, fresh = false }) {
    let submitted = null
    let submissionError = null
    let runResult = null
    const idleTimeoutMs = await resolveIdleTimeoutMs()
    let debugCollector = createRunDebugCollector({ scope, model, preset: undefined, idleTimeoutMs, now })
    try {
      const freshRecord = await store.readGame(gameId)
      if (!isPlotCompassEnabled(freshRecord)) throw new Error('剧情罗盘已关闭')
      const ctxData = await loadGenerationContext(gameId, freshRecord)
      const compassConfig = readPlotCompass(freshRecord.compass)
      const novelCtx = await resolveActiveNovelContext(compassConfig)
      const trackArc = Boolean(novelCtx && compassConfig.novelRef?.mode === 'track_arc')
      const material = buildPlotCompassMaterial({ ...buildMaterialContext(ctxData, compassConfig, novelCtx), scope, guidance, fresh })
      const tools = [
        buildPlotCompassSubmitTool(compassConfig.maxRoutes, { includeNovelCursorUpdate: trackArc }),
        ...(novelCtx ? [buildNovelInspectTool(novelCtx.blueprint), buildNovelExcerptTool(novelCtx.blueprint)] : [])
      ]
      const taskPreset = resolveTaskPreset(compassConfig)
      debugCollector = createRunDebugCollector({ scope, model, preset: taskPreset, idleTimeoutMs, now })

      controller.signal.throwIfAborted()
      runResult = await runAgent({
        gameId: str(gameId), selection: model, ...(taskPreset !== undefined ? { preset: taskPreset } : {}),
        idleTimeoutMs, temperature: 0.85, signal: controller.signal,
        system: typeof promptText === 'function' ? promptText() : str(promptText),
        prompt: material, tools, maxToolCalls: novelCtx ? 7 : 4,
        stopToolsWhen: () => submitted !== null,
        acceptWithoutText: () => submitted !== null,
        onProgress: debugCollector.onProgress,
        onToolCall: debugCollector.wrapToolCall(createCompassToolHandler({
          scope, ctxData, maxRoutes: compassConfig.maxRoutes, novelCtx, invalidPrefix: '当前任务只允许调用 ',
          includeTargetScope: false, onSubmitted: (s, e) => { submitted = s; submissionError = e }
        }))
      })

      controller.signal.throwIfAborted()
      if (!submitted) {
        throw classifyMissingToolSubmission({
          toolName: PLOT_COMPASS_SUBMIT_TOOL_NAME,
          taskLabel: '剧情规划',
          submissionError,
          runResult,
          debugSnapshot: debugCollector.snapshot()
        })
      }

      const finalized = debugCollector.finalize({ status: 'done', runResult })
      pushMemoryDebugLog(gameId, finalized.fullEntry)
      const latestTurn = await contextReader.latestTurn(gameId).catch(() => ctxData.basedOnTurn)
      await store.updateGame(gameId, current => {
        if (!isPlotCompassEnabled(current)) return undefined
        current.compass = mergePlotCompassUpdate(current.compass, submitted, {
          scope, turn: latestTurn || ctxData.basedOnTurn, now: now(), fresh, novelTotalUnits: novelCtx?.blueprint?.units?.length || 0
        })
        current.task = { status: 'done', scope, error: '', updatedAt: now(), ...(finalized.traceSessionId ? { traceSessionId: finalized.traceSessionId } : {}) }
        current.debugLogs = mergePersistedDebugLogs(current.debugLogs, finalized.persistedEntry)
        return current
      })
      onStatus(str(gameId))
    } catch (error) {
      await finalizeTaskError({
        gameId, scope, controller, debugCollector, error, runResult,
        fallback: '剧情罗盘推演失败', abortedFallback: '剧情罗盘推演请求被中断或超时，请重试'
      })
    }
  }

  async function executeBrainstormChat({ gameId, userMsgId, message, focusedRoute = null, model, controller }) {
    let submitted = null
    let submissionError = null
    let runResult = null
    const streamTracker = createChatStreamTracker(gameId, controller.signal)
    const idleTimeoutMs = await resolveIdleTimeoutMs()
    let debugCollector = createRunDebugCollector({ scope: 'chat', model, preset: undefined, idleTimeoutMs, now })
    try {
      const freshRecord = await store.readGame(gameId)
      if (!isPlotCompassEnabled(freshRecord)) throw new Error('剧情罗盘已关闭')
      const ctxData = await loadGenerationContext(gameId, freshRecord)
      const compassNow = readPlotCompass(freshRecord.compass)
      const novelCtx = await resolveActiveNovelContext(compassNow)
      const trackArc = Boolean(novelCtx && compassNow.novelRef?.mode === 'track_arc')
      const brainstormPrompt = buildPlotCompassBrainstormPrompt({
        ...buildMaterialContext(ctxData, { ...compassNow, chatHistory: compassNow.chatHistory.filter(item => item.id !== userMsgId) }, novelCtx),
        message
      })
      const tools = [
        buildPlotCompassChatSubmitTool(compassNow.maxRoutes, { includeNovelCursorUpdate: trackArc }),
        ...(novelCtx ? [buildNovelInspectTool(novelCtx.blueprint)] : [])
      ]
      const taskPreset = resolveTaskPreset(compassNow)
      debugCollector = createRunDebugCollector({ scope: 'chat', model, preset: taskPreset, idleTimeoutMs, now })

      controller.signal.throwIfAborted()
      runResult = await runAgent({
        gameId: str(gameId), selection: model, ...(taskPreset !== undefined ? { preset: taskPreset } : {}),
        idleTimeoutMs, temperature: 0.85, signal: controller.signal,
        system: PLOT_COMPASS_BRAINSTORM_SYSTEM, prompt: brainstormPrompt, tools,
        maxToolCalls: novelCtx ? 4 : 2,
        acceptWithoutText: () => submitted !== null,
        onProgress: event => { debugCollector.onProgress(event); streamTracker.onProgress(event) },
        onToolCall: debugCollector.wrapToolCall(createCompassToolHandler({
          scope: 'chat', ctxData, maxRoutes: compassNow.maxRoutes, novelCtx, invalidPrefix: '只允许调用 ',
          includeTargetScope: true, onSubmitted: (s, e) => { submitted = s; submissionError = e }
        }))
      })

      controller.signal.throwIfAborted()
      const rawModelText = str(runResult?.text || '')
      const extractedSuggestions = extractBrainstormSuggestionsFromReply(rawModelText, { card: ctxData.card, playerName: ctxData.playerName })
      const scopeApplied = submitted ? submitted.targetScope : ''
      const scopeLabel = scopeApplied === 'shortTerm' ? '今期' : scopeApplied === 'midTerm' ? '中期' : scopeApplied === 'longTerm' ? '长期' : '全部层级'
      const assistantText = cleanBrainstormReplyText(rawModelText)
        || (submitted ? `已根据我们的讨论为你更新「${scopeLabel}」路线卡片，你可以在下方查看或直接点亮使用。` : '')
      if (!assistantText) {
        if (submissionError) {
          throw classifyMissingToolSubmission({
            toolName: PLOT_COMPASS_SUBMIT_TOOL_NAME,
            taskLabel: '剧情规划',
            submissionError,
            runResult,
            debugSnapshot: debugCollector.snapshot()
          })
        }
        const snap = debugCollector.snapshot()
        const rawReasoning = str(snap.reasoning).trim()
        if (rawReasoning) {
          throw makeClassifiedFailureError(
            `模型仅输出了思考过程，未返回脑暴回复正文，请检查输出上限或重试\n思考摘要：${formatFailureExcerpt(rawReasoning)}`,
            { failureKind: 'reasoning_only', rawOutput: rawReasoning, rawOutputKind: 'reasoning' }
          )
        }
        throw makeClassifiedFailureError('模型未返回任何内容，请检查后台模型/连接', { failureKind: 'empty_response' })
      }

      const finalized = debugCollector.finalize({ status: 'done', runResult })
      pushMemoryDebugLog(gameId, finalized.fullEntry)
      const latestTurn = await contextReader.latestTurn(gameId).catch(() => ctxData.basedOnTurn)
      const assistantMsgId = `compass-a-${now()}-${Math.random().toString(36).slice(2, 6)}`
      await store.updateGame(gameId, current => {
        if (!isPlotCompassEnabled(current)) return undefined
        let nextCompass = readPlotCompass(current.compass)
        if (submitted) {
          nextCompass = mergePlotCompassUpdate(nextCompass, submitted, {
            scope: submitted.targetScope, turn: latestTurn || ctxData.basedOnTurn, now: now(), novelTotalUnits: novelCtx?.blueprint?.units?.length || 0
          })
        }
        nextCompass = appendPlotCompassChat(nextCompass, {
          id: assistantMsgId, role: 'assistant', text: assistantText, scopeApplied, turn: latestTurn || ctxData.basedOnTurn, createdAt: now()
        }, { now: now() })
        if (extractedSuggestions.length > 0) {
          const suggestionState = {
            items: extractedSuggestions,
            contextKey: buildBrainstormSuggestionContextKey(nextCompass, {
              latestTurn: latestTurn || ctxData.basedOnTurn,
              focusedRoute: resolveFocusedRouteForCompass(nextCompass, focusedRoute)
            }),
            updatedAt: now()
          }
          nextCompass.brainstormSuggestions = suggestionState
          rememberSuggestions(gameId, suggestionState)
        }
        current.compass = nextCompass
        current.task = { status: 'done', scope: 'chat', error: '', updatedAt: now(), ...(finalized.traceSessionId ? { traceSessionId: finalized.traceSessionId } : {}) }
        current.debugLogs = mergePersistedDebugLogs(current.debugLogs, finalized.persistedEntry)
        return current
      })
      streamTracker.close()
      onStatus(str(gameId))
    } catch (error) {
      streamTracker.close()
      await finalizeTaskError({
        gameId, scope: 'chat', controller, debugCollector, error, runResult,
        fallback: '剧情罗盘对话失败', abortedFallback: '剧情罗盘脑暴请求被中断或超时，请重试'
      })
    } finally {
      streamTracker.close()
    }
  }

  async function launchGameJob({ gameId, scope, wait, prepare, execute }) {
    const controller = new AbortController()
    const entry = { controller, promise: null }
    jobs.set(gameId, entry)
    try {
      await prepare()
    } catch (err) {
      jobs.delete(gameId)
      throw err
    }
    entry.promise = execute(controller).catch(onError).finally(() => {
      if (jobs.get(gameId) === entry) jobs.delete(gameId)
    })
    if (wait === true) {
      await entry.promise
      const updated = await store.readGame(gameId)
      return { status: updated?.task?.status || 'done', scope, plotCompass: readPlotCompass(updated?.compass), plotCompassTask: projectTask(updated, gameId) }
    }
    return { status: 'running', scope }
  }

  async function generate({ gameId, scope = 'all', guidance = '', wait = false, fresh = false } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    const normalizedScope = PLOT_COMPASS_SCOPES.includes(scope) ? scope : 'all'
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) throw new Error('剧情罗盘已关闭，请先开启后再推演')
    if (jobs.has(id)) throw new Error('剧情罗盘正在推演中，请稍候或先取消当前推演')
    const model = await resolveModel(id, record)
    if (!model) throw new Error('请先配置可用的剧情罗盘模型（或前台/后台模型）')
    return await launchGameJob({
      gameId: id, scope: normalizedScope, wait,
      prepare: () => setTaskState(id, { status: 'running', scope: normalizedScope, error: '' }),
      execute: controller => executeGeneration({ gameId: id, scope: normalizedScope, guidance: str(guidance).trim().slice(0, PLOT_COMPASS_MAX_GUIDANCE_LENGTH), model, controller, fresh: fresh === true })
    })
  }

  async function chat({ gameId, message, focusedRoute = null, wait = false } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    const trimmed = str(message).trim().slice(0, 800)
    if (!trimmed) throw new Error('请输入想讨论的剧情方向或点子')
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) throw new Error('剧情罗盘已关闭，请先开启后再使用脑暴对话')
    if (jobs.has(id)) throw new Error('剧情罗盘正在推演或回复中，请稍候或先取消')
    const model = await resolveModel(id, record)
    if (!model) throw new Error('请先配置可用的剧情罗盘模型（或前台/后台模型）')

    abortSuggestionJob(id, '已发起新脑暴对话')
    const userMsgId = `compass-u-${now()}-${Math.random().toString(36).slice(2, 6)}`
    const turn = await contextReader.latestTurn(id).catch(() => 0)
    return await launchGameJob({
      gameId: id, scope: 'chat', wait,
      prepare: async () => {
        await store.updateGame(id, current => {
          if (!isPlotCompassEnabled(current)) throw new Error('剧情罗盘已关闭，请先开启')
          current.compass = appendPlotCompassChat(current.compass, { id: userMsgId, role: 'user', text: trimmed, turn, createdAt: now() }, { now: now() })
          current.task = { ...(current.task || {}), status: 'running', scope: 'chat', error: '', updatedAt: now() }
          return current
        })
        onStatus(id)
      },
      execute: controller => executeBrainstormChat({ gameId: id, userMsgId, message: trimmed, focusedRoute, model, controller })
    })
  }

  async function predictBrainstormSuggestions({ gameId, focusedRoute = null, force = false } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) return { status: 'disabled', suggestions: null }
    const compass = readPlotCompass(record.compass)
    const resolvedFocus = resolveFocusedRouteForCompass(compass, focusedRoute)
    const latestTurn = await contextReader.latestTurn(id).catch(() => 0)
    const contextKey = buildBrainstormSuggestionContextKey(compass, { latestTurn, focusedRoute: resolvedFocus })

    if (!force) {
      const persisted = compass.brainstormSuggestions
      if (persisted?.items?.length > 0 && persisted.contextKey === contextKey) {
        rememberSuggestions(id, persisted)
        return { status: 'cached', suggestions: persisted }
      }
      const cached = getCachedSuggestions(id, contextKey)
      if (cached) return { status: 'cached', suggestions: cached }
      const existing = suggestionJobs.get(id)
      if (existing && existing.contextKey === contextKey) return await existing.promise
    }

    abortSuggestionJob(id, force ? '玩家主动刷新脑暴建议' : '脑暴上下文已变化')
    if (typeof callModel !== 'function') return { status: 'unavailable', error: '当前宿主环境不支持实时建议生成', suggestions: null }
    const model = await resolveModel(id, record)
    if (!model) return { status: 'unavailable', error: '请先配置可用的剧情罗盘模型（或前台/后台模型）', suggestions: null }

    const previousItems = force
      ? (getCachedSuggestions(id, contextKey)?.items || (compass.brainstormSuggestions?.contextKey === contextKey ? compass.brainstormSuggestions.items : []))
      : []
    const controller = new AbortController()
    const entry = { controller, contextKey, promise: null }
    const promise = (async () => {
      try {
        const ctxData = await loadGenerationContext(id, record)
        controller.signal.throwIfAborted()
        const prompt = buildPlotCompassSuggestionsPrompt({
          card: ctxData.card, messages: ctxData.messages, posture: ctxData.posture, ledger: ctxData.ledger,
          compass, worldbookEntries: ctxData.worldbookEntries, activatedWorldbookTitles: ctxData.activatedWorldbookTitles,
          focusedRoute: resolvedFocus, previousLabels: previousItems.map(item => item.label)
        })
        const taskPreset = resolveTaskPreset(compass)
        const rawReply = await callModel({
          gameId: id, selection: model, ...(taskPreset !== undefined ? { preset: taskPreset } : {}),
          temperature: force ? 0.85 : 0.7, maxTokens: 1024,
          system: PLOT_COMPASS_SUGGESTIONS_SYSTEM, messages: [{ role: 'user', content: prompt }], signal: controller.signal
        })
        controller.signal.throwIfAborted()
        const outputText = typeof rawReply === 'string' ? rawReply : str(rawReply?.output ?? rawReply?.text)
        const items = parseBrainstormSuggestionsResponse(outputText, { card: ctxData.card, playerName: ctxData.playerName })
        if (items.length === 0) return { status: 'empty', error: '模型未返回有效的快捷灵感建议，请重试', suggestions: null }
        const suggestionState = { items, contextKey, updatedAt: now() }
        rememberSuggestions(id, suggestionState)
        let persistedUpdated = false
        await store.updateGame(id, current => {
          if (!isPlotCompassEnabled(current)) return undefined
          const currentCompass = readPlotCompass(current.compass)
          if (buildBrainstormSuggestionContextKey(currentCompass, { latestTurn, focusedRoute: resolveFocusedRouteForCompass(currentCompass, resolvedFocus) }) !== contextKey) return undefined
          currentCompass.brainstormSuggestions = suggestionState
          current.compass = currentCompass
          persistedUpdated = true
          return current
        }).catch(() => {})
        if (persistedUpdated) onStatus(id)
        return { status: 'done', suggestions: suggestionState }
      } catch (err) {
        if (controller.signal.aborted) return { status: 'aborted', suggestions: null }
        return { status: 'failed', error: formatTaskFailure(err, '脑暴建议预测失败', '脑暴建议预测请求被中断或超时，请重试'), suggestions: null }
      } finally {
        if (suggestionJobs.get(id) === entry) suggestionJobs.delete(id)
      }
    })()
    entry.promise = promise
    suggestionJobs.set(id, entry)
    return await promise
  }

  async function clearChat({ gameId } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    abortSuggestionJob(id, '已清空脑暴记录')
    suggestionCache.delete(id)
    const saved = await store.updateGame(id, current => {
      current.compass = clearPlotCompassChat(current.compass, { now: now() })
      return current
    })
    onStatus(id)
    return readPlotCompass(saved?.compass)
  }

  async function cancel({ gameId } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    abortActiveJob(id, '玩家已取消剧情罗盘推演')
    clearChatStream(id)
    await setTaskState(id, { status: 'idle', error: '' })
    return { status: 'idle' }
  }

  async function dismissError({ gameId, kind = 'all' } = {}) {
    const id = str(gameId)
    const target = kind === 'task' || kind === 'novel' ? kind : 'all'
    if ((target === 'task' || target === 'all') && id && !jobs.has(id)) {
      const current = await store.readGame(id).catch(() => null)
      const projected = current ? projectTask(current, id) : null
      if (projected?.status === 'failed' || current?.task?.status === 'failed' || current?.task?.error) {
        await setTaskState(id, { status: 'idle', error: '' })
      }
    }
    if ((target === 'novel' || target === 'all') && !blueprintJob) {
      if (projectBlueprintTask().status === 'failed' || blueprintTaskState.status === 'failed' || blueprintTaskState.error) {
        setBlueprintTask({ status: 'idle', progressText: '', error: '' })
      }
    }
    const updated = id ? await store.readGame(id).catch(() => null) : null
    return {
      plotCompassTask: updated ? projectTask(updated, id) : { status: 'idle', scope: 'all', error: '', updatedAt: 0 },
      novelBlueprintTask: projectBlueprintTask()
    }
  }

  async function setEnabled({ gameId, enabled } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    if (typeof enabled !== 'boolean') throw new Error('剧情罗盘开关必须为布尔值')
    if (!enabled) {
      abortActiveJob(id, '玩家已关闭剧情罗盘')
      abortSuggestionJob(id, '玩家已关闭剧情罗盘')
      clearChatStream(id)
    }
    const saved = await store.updateGame(id, current => {
      current.enabled = enabled
      if (!enabled && current.task?.status === 'running') {
        current.task = { status: 'idle', scope: str(current.task.scope) || 'all', error: '', updatedAt: now() }
      }
      return current
    })
    onStatus(id)
    return { enabled: isPlotCompassEnabled(saved), plotCompass: readPlotCompass(saved?.compass), plotCompassTask: projectTask(saved, id) }
  }

  async function saveGlobalSetting(saveFn, normalizeFn, setFallback, value, gameId) {
    if (typeof saveFn === 'function') return normalizeFn(await saveFn(value, gameId)) || value
    setFallback(value)
    const id = str(gameId)
    if (id) onStatus(id)
    return value
  }

  async function setModel({ gameId, model } = {}) {
    const normalized = normalizePlotCompassModel(model)
    if (!normalized) throw new Error('剧情罗盘模型配置无效')
    const savedModel = await saveGlobalSetting(store?.saveModel, normalizePlotCompassModel, v => { fallbackModelSelection = v }, normalized, gameId)
    return { modelSelection: savedModel, plotCompassModel: savedModel }
  }

  async function setIdleTimeout({ gameId, idleTimeoutSec } = {}) {
    const normalized = normalizePlotCompassIdleTimeoutSec(idleTimeoutSec)
    if (!normalized) throw new Error(`剧情罗盘无输出超时须在 ${PLOT_COMPASS_MIN_IDLE_TIMEOUT_SEC}–${PLOT_COMPASS_MAX_IDLE_TIMEOUT_SEC} 秒之间`)
    const savedSec = await saveGlobalSetting(store?.saveIdleTimeoutSec, normalizePlotCompassIdleTimeoutSec, v => { fallbackIdleTimeoutSec = v }, normalized, gameId)
    return { idleTimeoutSec: savedSec }
  }

  async function getDebugLogs({ gameId } = {}) {
    const id = str(gameId)
    if (!id) return { debugLogs: [] }
    const memoryList = debugLogsMemory.get(id) || []
    const persistedList = normalizePlotCompassDebugLogs((await store.readGame(id).catch(() => null))?.debugLogs, { persisted: true })
    if (memoryList.length === 0) return { debugLogs: persistedList }
    const merged = []
    const seen = new Set()
    for (const [list, clone] of [[memoryList, true], [persistedList, false]]) {
      for (const item of list) {
        if (!item?.id || seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(clone ? structuredClone(item) : item)
      }
    }
    return { debugLogs: merged.slice(0, MAX_DEBUG_LOGS_PER_GAME) }
  }

  async function clearDebugLogs({ gameId } = {}) {
    const id = str(gameId)
    if (!id) return { debugLogs: [] }
    debugLogsMemory.delete(id)
    await store.updateGame(id, draft => { draft.debugLogs = []; return draft })
    onStatus(id)
    return { debugLogs: [] }
  }

  async function mutateEnabledCompass(gameId, transform) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) throw new Error('剧情罗盘已关闭，请先开启')
    const extra = typeof transform === 'function' ? undefined : await transform.prepare?.(record)
    const applyFn = typeof transform === 'function' ? transform : transform.apply
    const saved = await store.updateGame(id, current => {
      if (!isPlotCompassEnabled(current)) throw new Error('剧情罗盘已关闭，请先开启')
      current.compass = applyFn(current.compass, now(), extra)
      return current
    })
    onStatus(id)
    return readPlotCompass(saved?.compass)
  }

  const pin = ({ gameId, horizon, routeId, exact = false } = {}) =>
    mutateEnabledCompass(gameId, (c, ts) => (exact ? setPlotCompassPin : applyPlotCompassPin)(c, { horizon, routeId, now: ts }))
  const toggleStep = ({ gameId, horizon, routeId, stepIndex } = {}) =>
    mutateEnabledCompass(gameId, (c, ts) => applyPlotCompassStepToggle(c, { horizon, routeId, stepIndex, now: ts }))
  const setArchetypes = ({ gameId, archetypes } = {}) =>
    mutateEnabledCompass(gameId, (c, ts) => applyPlotCompassCustomArchetypes(c, archetypes, { now: ts }))
  function warnIfGoalTruncated(gameId, text) {
    if (text === undefined) return
    const meta = normalizePlotCompassGoalText(text)
    if (!meta.truncated) return
    try {
      console.warn(
        `dsh-tavern-plot-compass: 目标导向内容超长 (game=${str(gameId) || 'unknown'}, originalLength=${meta.originalLength}, savedLength=${meta.savedLength}, maxLength=${meta.maxLength})，已截断保存`
      )
    } catch {}
  }

  const setGoal = async ({ gameId, text, horizon, enabled } = {}) => {
    const saved = await mutateEnabledCompass(gameId, (c, ts) => applyPlotCompassGoal(c, { text, horizon, enabled, now: ts }))
    warnIfGoalTruncated(gameId, text)
    return saved
  }
  const setPreferences = async ({ gameId, strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal } = {}) => {
    const saved = await mutateEnabledCompass(gameId, (c, ts) => applyPlotCompassPreferences(c, { strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal, now: ts }))
    if (goal !== undefined) {
      const goalText = typeof goal === 'string' ? goal : (goal && typeof goal === 'object' && !Array.isArray(goal) ? goal.text : undefined)
      warnIfGoalTruncated(gameId, goalText)
    }
    return saved
  }

  function goalGuidanceSuffix(compass) {
    const activeGoal = activePlotCompassGoal(compass)
    if (!activeGoal) return ''
    return `同时必须严格保持目标导向收束：所有生成或演进的路线均须导向达成玩家设定的${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}目标结果「${activeGoal.text}」。`
  }

  async function recordAutoGenerationFailure(gameId, scope, error, fallback) {
    const id = str(gameId)
    if (!id || jobs.has(id)) return
    const current = await store.readGame(id).catch(() => null)
    if (!isPlotCompassEnabled(current)) return
    await setTaskState(id, {
      status: 'failed',
      scope: PLOT_COMPASS_SCOPES.includes(scope) ? scope : 'all',
      error: formatTaskFailure(error, fallback || '剧情罗盘自动推演失败')
    }).catch(onError)
  }

  async function autoEvolveAfterCompaction(gameId) {
    const id = str(gameId)
    try {
      if (!id || jobs.has(id)) return null
      const record = await store.readGame(id)
      if (!isPlotCompassEnabled(record)) return null
      const compass = readPlotCompass(record.compass)
      if (!compass.pinned.shortTerm && !compass.pinned.midTerm && !compass.pinned.longTerm && !activePlotCompassGoal(compass)) return null
      if ((await contextReader.latestTurn(id)) <= compass.basedOnTurn) return null
      return await generate({
        gameId: id, scope: 'all',
        guidance: '本次为上下文归卷后的增量演进：请对照最新剧情勾选已完成节拍/里程碑，延续玩家已点亮路线并补充新分支。' + goalGuidanceSuffix(compass)
      })
    } catch (error) {
      onError(error)
      await recordAutoGenerationFailure(id, 'all', error, '归卷后自动演进失败')
      return null
    }
  }

  function isAutoUpdateDue(record, latestTurn) {
    if (typeof runAgent !== 'function' || !isPlotCompassEnabled(record)) return false
    const compass = readPlotCompass(record.compass)
    return (compass.autoUpdateInterval || 0) > 0 && latestTurn > 0 && (latestTurn - compass.basedOnTurn) >= compass.autoUpdateInterval
  }

  async function autoUpdateOnTurn({ gameId, turn = 0, wait = true } = {}) {
    const id = str(gameId)
    if (!id || typeof runAgent !== 'function' || jobs.has(id)) return null
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) return null
    const latestTurn = Math.max(Number(turn) || 0, await contextReader.latestTurn(id).catch(() => 0))
    if (!isAutoUpdateDue(record, latestTurn)) return null
    if (!(await resolveModel(id, record))) {
      await recordAutoGenerationFailure(id, 'all', new Error('定时自动更新失败：请先配置可用的剧情罗盘模型（或前台/后台模型）'), '定时自动更新失败：缺少可用模型')
      return null
    }
    const compass = readPlotCompass(record.compass)
    const interval = compass.autoUpdateInterval || 0
    const hasExisting = compass.shortTerm.length > 0 || compass.midTerm.length > 0 || compass.longTerm.length > 0
    const guidance = (hasExisting
      ? `本次为每 ${interval} 楼定时自动演进刷新（当前第 ${latestTurn} 轮，距上次推演已过 ${latestTurn - compass.basedOnTurn} 轮）：请对照最新剧情勾选已完成节拍/里程碑，延续玩家已点亮路线并补充新分支。`
      : `本次为每 ${interval} 楼定时自动推演（当前第 ${latestTurn} 轮）：请结合当前剧情、人物卡与世界书暗线，生成今期、中期、长期的多路线剧情发展规划。`) + goalGuidanceSuffix(compass)
    return await generate({ gameId: id, scope: 'all', guidance, wait }).catch(async err => {
      onError(err)
      await recordAutoGenerationFailure(id, 'all', err, '定时自动演进失败')
      return null
    })
  }

  async function syncTurnProgress({ gameId, turn = 0 } = {}) {
    const id = str(gameId)
    if (!id || typeof callModel !== 'function' || progressJobs.has(id) || jobs.has(id)) return null
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) return null
    const compass = readPlotCompass(record.compass)
    const pending = collectPendingCompassSteps(compass)
    const trackableRoutes = collectTrackableCompassRoutes(compass)
    const latestTurn = Math.max(Number(turn) || 0, await contextReader.latestTurn(id).catch(() => 0))
    const checkedFloor = Math.max(compass.basedOnTurn, compass.lastCheckedTurn || 0)
    if (pending.length === 0 || latestTurn <= checkedFloor) return null
    const model = await resolveModel(id, record)
    if (!model) return null

    progressJobs.add(id)
    try {
      const messages = await contextReader.recentMessages(id, 6)
      const taskPreset = resolveTaskPreset(compass)
      const rawReply = await callModel({
        gameId: id, selection: model, ...(taskPreset !== undefined ? { preset: taskPreset } : {}),
        temperature: 0.1, maxTokens: 512,
        system: PLOT_COMPASS_PROGRESS_SYSTEM,
        messages: [{ role: 'user', content: buildPlotCompassProgressPrompt(messages, pending, { fromTurn: checkedFloor + 1, compass }) }]
      })
      const outputText = typeof rawReply === 'string' ? rawReply : str(rawReply?.output ?? rawReply?.text)
      const parsedProgress = parsePlotCompassProgressOutcome(outputText, pending.map(item => item.key), trackableRoutes, { proseText: collectAssistantProseForGrounding(messages) })

      let outcome = null
      let stillEnabled = true
      await store.updateGame(id, current => {
        if (!isPlotCompassEnabled(current)) { stillEnabled = false; return undefined }
        outcome = applyPlotCompassAutoProgress(current.compass, parsedProgress, { turn: latestTurn, now: now() })
        current.compass = outcome.compass
        return current
      })

      if (!stillEnabled) return null
      if (outcome && (outcome.newlyCompletedCount > 0 || outcome.newlyLapsedCount > 0)) onStatus(id)

      if (outcome?.pinnedShortCompleted && !jobs.has(id)) {
        let trackGuidance = ''
        const novelCtx = await resolveActiveNovelContext(outcome.compass)
        if (novelCtx && outcome.compass.novelRef?.mode === 'track_arc') {
          const units = novelCtx.blueprint.units || []
          const advancedRef = advanceNovelCursorOnComplete(outcome.compass.novelRef, units.length)
          await store.updateGame(id, current => {
            if (!isPlotCompassEnabled(current)) return undefined
            const c = readPlotCompass(current.compass)
            c.novelRef = advancedRef
            current.compass = c
            return current
          })
          onStatus(id)
          if (units.length > 0 && advancedRef.cursorUnit >= units.length - 2 && novelCtx.blueprint.indexedChunks < novelCtx.blueprint.totalChunks && !blueprintJob) {
            await continueNovel({ gameId: id, blueprintId: novelCtx.blueprint.id, wait: true }).catch(err => {
              onError(err)
              if (!blueprintJob) {
                setBlueprintTask({ status: 'failed', blueprintId: novelCtx.blueprint.id, title: novelCtx.blueprint.title, progressText: '', error: formatTaskFailure(err, '自动续拆参考小说失败') })
              }
              return null
            })
          }
          trackGuidance = `同时参考小说处于顺轨改编模式，游标已顺延至第 ${advancedRef.cursorUnit + 1} 单元，请自然嫁接当前局势并继续向下推演。`
        }
        await generate({
          gameId: id, scope: 'shortTerm',
          guidance: `上一幕点亮的近期路线「${outcome.completedPinnedShortTitle}」全部节拍已在剧情中达成，请紧承最新回合结尾与已点亮的中长期方向，推演下一幕新的今期（2-5轮）多路线节拍。` + trackGuidance + goalGuidanceSuffix(outcome.compass)
        }).catch(async err => {
          onError(err)
          await recordAutoGenerationFailure(id, 'shortTerm', err, '今期路线达成后自动续推失败')
        })
      } else if (outcome?.pinnedShortLapsed && !jobs.has(id)) {
        const novelCtx = await resolveActiveNovelContext(outcome.compass)
        const trackGuidance = novelCtx && outcome.compass.novelRef?.mode === 'track_arc'
          ? `同时参考小说处于顺轨改编模式（当前游标为第 ${outcome.compass.novelRef.cursorUnit + 1} 单元）：由于局势已发生偏离，请对照最新场面审查当前与后续 2–3 个单元，将新局势因果嫁接到最贴合的后续单元（或跳过已失效单元），并在 plot_compass_submit 的 novelCursorUpdate 中更新 nextCursorUnit 与 graftNote。`
          : ''
        await generate({
          gameId: id, scope: 'shortTerm',
          guidance: `原定近期路线「${outcome.lapsedPinnedShortTitle}」因玩家行动或局势变化已不再成立（${outcome.lapsedPinnedShortReason}），请严格依据最新场面定格与已有中长期基调，重新推演符合当前因果与处境的今期（2-5轮）新分支。` + trackGuidance + goalGuidanceSuffix(outcome.compass)
        }).catch(async err => {
          onError(err)
          await recordAutoGenerationFailure(id, 'shortTerm', err, '今期路线偏离后自动重推失败')
        })
      }
      return outcome
    } catch (err) {
      onError(err)
      return null
    } finally {
      progressJobs.delete(id)
    }
  }

  async function listScriptSources() {
    if (!scriptLibrary?.available || typeof scriptLibrary.listSources !== 'function') return { available: false, sources: [] }
    const sources = await scriptLibrary.listSources()
    return { available: true, sources: Array.isArray(sources) ? sources : [] }
  }

  async function setNovelRef({ gameId, enabled, blueprintId, mode, weight, cursorUnit, resetProgress } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) throw new Error('剧情罗盘已关闭，请先开启')

    let targetBlueprint = null
    if (blueprintId !== undefined) {
      const cleanId = str(blueprintId).trim()
      if (cleanId) {
        if (!blueprintStore) throw new Error('当前环境不支持全局小说骨架库')
        targetBlueprint = await blueprintStore.get(cleanId)
        if (!targetBlueprint) throw new Error('全局骨架库中已找不到该参考小说，请刷新列表')
      }
    } else {
      const currentBpId = readPlotCompass(record.compass).novelRef?.blueprintId
      if (currentBpId && blueprintStore) targetBlueprint = await blueprintStore.get(currentBpId)
    }
    const totalUnits = targetBlueprint?.units?.length || 0
    return await mutateEnabledCompass(id, (c, ts) => applyPlotCompassNovelRef(c, { enabled, blueprintId, mode, weight, cursorUnit, resetProgress }, { totalUnits, now: ts }))
  }

  function resolveBatchCount(raw, defaultValue = 1) {
    if (raw === 'all' || raw === true || raw === Infinity) return MAX_CONTINUOUS_ANALYZE_BATCHES
    if (raw === undefined || raw === null || raw === '') return defaultValue
    const n = Math.trunc(Number(raw))
    return Number.isFinite(n) && n >= 1 ? Math.min(MAX_CONTINUOUS_ANALYZE_BATCHES, n) : defaultValue
  }

  function resolveBatchSize(raw) {
    const n = Math.trunc(Number(raw))
    return Number.isFinite(n) && n >= 1 ? Math.min(MAX_ANALYZE_BATCH_CHUNKS, n) : DEFAULT_ANALYZE_BATCH_CHUNKS
  }

  async function readBlueprintRange({ sourceKind, sourcePath, pasteChunks, start, count, fallbackTotal, fallbackChars }) {
    if (sourceKind === 'script') {
      if (!scriptLibrary?.available) throw new Error('当前宿主版本暂不支持从剧本库顺序读取')
      const rangeRes = await scriptLibrary.readRange({ path: sourcePath, start, count })
      if (!rangeRes) throw new Error('参考小说源文件已从剧本库移除')
      return {
        chunks: Array.isArray(rangeRes.chunks) ? rangeRes.chunks : [],
        totalChunks: Math.max(1, Number(rangeRes.totalChunks) || fallbackTotal),
        sourceChars: Math.max(0, Number(rangeRes.sourceChars) || fallbackChars)
      }
    }
    const list = Array.isArray(pasteChunks) ? pasteChunks : []
    return { chunks: list.slice(start, start + count), totalChunks: Math.max(1, list.length || fallbackTotal), sourceChars: fallbackChars }
  }

  async function runBlueprintExtraction({
    gameId, model, targetId, title, sourceKind, sourcePath, sourceHash, totalChunks, sourceChars,
    pasteChunks, initialBatchChunks, sampledChunks, existingBlueprint,
    startChunk = 0, batchSize = DEFAULT_ANALYZE_BATCH_CHUNKS, maxBatches = 1, bindToGame = false, controller
  }) {
    let currentBp = existingBlueprint ? normalizeNovelBlueprint(existingBlueprint) : null
    let cursorChunk = Math.max(0, Math.trunc(Number(startChunk) || 0))
    let actualTotal = Math.max(1, Math.trunc(Number(totalChunks) || 1))
    let actualChars = Math.max(0, Math.trunc(Number(sourceChars) || 0))
    const totalPlannedBatches = Math.max(1, Math.min(resolveBatchCount(maxBatches, 1), Math.ceil(Math.max(1, actualTotal - cursorChunk) / Math.max(1, batchSize))))
    let boundDone = false
    let batchesCompleted = 0
    let hitUnitLimit = false

    try {
      const taskPreset = resolveTaskPreset(readPlotCompass((await store.readGame(gameId).catch(() => null))?.compass))
      for (let batchIdx = 0; batchIdx < totalPlannedBatches; batchIdx++) {
        controller.signal.throwIfAborted()
        if (cursorChunk >= actualTotal) break
        if ((currentBp?.units?.length || 0) >= MAX_BLUEPRINT_UNITS) { hitUnitLimit = true; break }

        let batchChunks = []
        if (batchIdx === 0 && Array.isArray(initialBatchChunks) && initialBatchChunks.length > 0) {
          batchChunks = initialBatchChunks
        } else {
          const range = await readBlueprintRange({ sourceKind, sourcePath, pasteChunks, start: cursorChunk, count: batchSize, fallbackTotal: actualTotal, fallbackChars: actualChars })
          batchChunks = range.chunks
          actualTotal = range.totalChunks
          actualChars = range.sourceChars
        }
        if (batchChunks.length === 0) break

        const firstOrder = Number(batchChunks[0]?.order ?? cursorChunk) || 0
        const lastOrder = Number(batchChunks[batchChunks.length - 1]?.order ?? firstOrder) || firstOrder
        const rangeEndHuman = Math.min(actualTotal, firstOrder + batchChunks.length)
        setBlueprintTask({
          status: 'running', blueprintId: targetId, title, error: '',
          progressText: `正在${currentBp ? '续拆' : '拆解'}「${title}」${totalPlannedBatches > 1 ? `第 ${batchIdx + 1}/${totalPlannedBatches} 批 · ` : ''}第 ${firstOrder + 1}–${rangeEndHuman}/${actualTotal} 块${currentBp?.units?.length ? `（已提炼 ${currentBp.units.length} 单元）` : ''}…`
        })

        let submitted = null
        let submissionError = null
        const startIndex = currentBp?.units?.length || 0
        const idleTimeoutMs = await resolveIdleTimeoutMs()
        const novelCollector = createRunDebugCollector({ scope: 'novel', model, preset: taskPreset, idleTimeoutMs, now })
        let novelRunResult = null
        controller.signal.throwIfAborted()
        try {
          novelRunResult = await runAgent({
            gameId: str(gameId), selection: model, ...(taskPreset !== undefined ? { preset: taskPreset } : {}),
            idleTimeoutMs, temperature: 0.35, signal: controller.signal,
            system: NOVEL_BLUEPRINT_ANALYZE_SYSTEM,
            prompt: buildNovelAnalyzePrompt({ title, chunks: batchChunks, totalChunks: actualTotal, startChunk: firstOrder, existingBlueprint: currentBp, sampledChunks: batchIdx === 0 && !currentBp ? sampledChunks : [] }),
            tools: [NOVEL_BLUEPRINT_SUBMIT_TOOL], maxToolCalls: 4,
            stopToolsWhen: () => submitted !== null, acceptWithoutText: () => submitted !== null,
            onProgress: novelCollector.onProgress,
            onToolCall: novelCollector.wrapToolCall(async call => {
              if (!call || call.name !== NOVEL_BLUEPRINT_SUBMIT_TOOL_NAME) {
                return JSON.stringify({ ok: false, retryable: true, error: '当前任务只允许调用 ' + NOVEL_BLUEPRINT_SUBMIT_TOOL_NAME })
              }
              try {
                submitted = parseNovelBlueprintSubmission(call.arguments, { startIndex, minChunkOrder: firstOrder, maxChunkOrder: lastOrder })
                submissionError = null
                return JSON.stringify({ ok: true, units: submitted.units.length, startIndex })
              } catch (err) {
                submitted = null
                submissionError = err
                return JSON.stringify({ ok: false, retryable: true, error: str(err?.message || err) })
              }
            })
          })
          controller.signal.throwIfAborted()
          if (!submitted) {
            throw classifyMissingToolSubmission({
              toolName: NOVEL_BLUEPRINT_SUBMIT_TOOL_NAME,
              taskLabel: '叙事骨架',
              submissionError,
              runResult: novelRunResult,
              debugSnapshot: novelCollector.snapshot()
            })
          }
          const finalized = novelCollector.finalize({ status: 'done', runResult: novelRunResult })
          await appendGameDebugLog(gameId, finalized.fullEntry, finalized.persistedEntry)
        } catch (batchErr) {
          const finalized = novelCollector.finalize({ status: controller.signal.aborted ? 'cancelled' : 'failed', error: batchErr, runResult: novelRunResult })
          await appendGameDebugLog(gameId, finalized.fullEntry, finalized.persistedEntry)
          if (!controller.signal.aborted) {
            logFailureSummary(gameId, finalized.fullEntry)
            if (finalized.traceSessionId && batchErr && typeof batchErr === 'object' && !batchErr.traceSessionId) {
              try { batchErr.traceSessionId = finalized.traceSessionId } catch {}
            }
          }
          throw batchErr
        }

        const nextIndexedChunks = Math.min(actualTotal, firstOrder + batchChunks.length)
        currentBp = await blueprintStore.upsert(mergeNovelBlueprintBatch(currentBp, submitted, {
          id: targetId, title, sourceKind, sourcePath, sourceHash, totalChunks: actualTotal, nextIndexedChunks, sourceChars: actualChars, pasteChunks, now: now()
        }))
        batchesCompleted++
        cursorChunk = nextIndexedChunks

        if (bindToGame && !boundDone) {
          boundDone = true
          if (isPlotCompassEnabled(await store.readGame(gameId).catch(() => null))) {
            await setNovelRef({ gameId, blueprintId: currentBp.id, enabled: true }).catch(() => {})
          }
        }
        onGlobalChange()
        if (currentBp.units.length >= MAX_BLUEPRINT_UNITS) { hitUnitLimit = true; break }
      }

      if (blueprintJob?.controller === controller) blueprintJob = null
      if (!currentBp) {
        setBlueprintTask({ status: 'idle', progressText: '', error: '' })
        return null
      }
      const limitNote = hitUnitLimit ? `，已达单书 ${MAX_BLUEPRINT_UNITS} 单元上限` : ''
      setBlueprintTask({
        status: 'done', blueprintId: currentBp.id, title: currentBp.title,
        progressText: `已拆解 ${currentBp.indexedChunks}/${currentBp.totalChunks} 块（共 ${currentBp.units.length} 个单元${limitNote}）`,
        error: ''
      })
      return currentBp
    } catch (error) {
      if (blueprintJob?.controller === controller) blueprintJob = null
      const keptSummary = batchesCompleted > 0 && currentBp
        ? `前 ${batchesCompleted} 批（${currentBp.indexedChunks}/${currentBp.totalChunks} 块，${currentBp.units.length} 单元）` : ''
      if (controller.signal.aborted) {
        setBlueprintTask({ status: 'idle', progressText: keptSummary ? `已取消，已保留${keptSummary}` : '', error: '' })
        return currentBp
      }
      const novelTraceId = str(error?.traceSessionId || error?.cause?.traceSessionId).trim()
      const novelFailureMeta = normalizeTaskFailureMeta(error)
      setBlueprintTask({
        status: 'failed', blueprintId: targetId, title,
        progressText: keptSummary ? `已保留${keptSummary}` : '',
        error: formatTaskFailure(error, '小说叙事骨架拆解失败', '小说拆书请求被中断或超时，请重试'),
        ...(novelTraceId ? { traceSessionId: novelTraceId } : {}),
        ...novelFailureMeta
      })
      return currentBp
    }
  }

  async function startBlueprintJob({ targetId, title, progressText, extractionArgs, wait }) {
    const controller = new AbortController()
    const entry = { controller, promise: null }
    blueprintJob = entry
    setBlueprintTask({ status: 'running', blueprintId: targetId, title, progressText, error: '' })
    entry.promise = runBlueprintExtraction({ ...extractionArgs, targetId, title, controller }).catch(onError).finally(() => {
      if (blueprintJob === entry) blueprintJob = null
    })
    if (wait === true) {
      await entry.promise
      const saved = await blueprintStore.get(targetId)
      return { status: blueprintTaskState.status, blueprint: saved ? projectBlueprintForClient(saved) : null, novelBlueprintTask: projectBlueprintTask() }
    }
    return { status: 'running', blueprintId: targetId, novelBlueprintTask: projectBlueprintTask() }
  }

  async function reuseDuplicateBlueprint({ gameId, record, duplicate, bindToGame }) {
    if (bindToGame && isPlotCompassEnabled(record)) {
      await setNovelRef({ gameId, blueprintId: duplicate.id, enabled: true })
    }
    return { status: 'done', reused: true, blueprint: projectBlueprintForClient(duplicate), novelBlueprintTask: projectBlueprintTask() }
  }

  async function analyzeNovel({
    gameId, sourceKind = 'script', sourcePath = '', title = '', text = '',
    startChunk = 0, batchChunks: requestedBatchSize = DEFAULT_ANALYZE_BATCH_CHUNKS,
    maxBatches, force = false, wait = false, bindToGame = false
  } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    if (!blueprintStore) throw new Error('当前环境未配置全局小说骨架存储')
    if (blueprintJob) throw new Error('正在拆解小说骨架中，请稍候或先取消当前拆书任务')
    const record = await store.readGame(id)
    const model = await resolveModel(id, record)
    if (!model) throw new Error('请先配置可用的剧情罗盘模型（或前台/后台模型）')

    const batchSize = resolveBatchSize(requestedBatchSize)
    const newBlueprintId = () => `bp-${now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

    if (sourceKind === 'script') {
      if (!scriptLibrary?.available) throw new Error('当前宿主版本暂不支持从剧本库顺序读取')
      const cleanPath = str(sourcePath).trim()
      if (!cleanPath) throw new Error('请先选择剧本库中的小说')
      const info = await scriptLibrary.getInfo(cleanPath)
      if (!info) throw new Error('剧本库中已找不到该小说，请刷新列表')
      const sourceHash = str(info.contentHash)
      const totalChunks = Math.max(1, Number(info.chunkCount) || 1)
      const sourceChars = nonNeg(info.sourceChars)
      const safeStart = Math.max(0, Math.min(totalChunks - 1, Math.trunc(Number(startChunk) || 0)))
      const defaultTitle = str(info.title) || cleanPath.split('/').pop() || '参考小说'
      const finalTitle = str(title).trim() || (safeStart > 0 ? `${defaultTitle}（自第${safeStart + 1}块起）` : defaultTitle)

      const duplicate = safeStart === 0
        ? (await blueprintStore.list()).find(item => item.sourceKind === 'script' && item.sourcePath === cleanPath && item.sourceHash === sourceHash) : null
      if (duplicate && !force) return await reuseDuplicateBlueprint({ gameId: id, record, duplicate, bindToGame })

      const rangeRes = await scriptLibrary.readRange({ path: cleanPath, start: safeStart, count: batchSize })
      const initialBatchChunks = Array.isArray(rangeRes?.chunks) ? rangeRes.chunks : []
      if (initialBatchChunks.length === 0) throw new Error('剧本文件为空，无法拆解')
      let sampledChunks = []
      if (totalChunks > 24 && typeof scriptLibrary.search === 'function') {
        const sampled = await scriptLibrary.search({ path: cleanPath, query: '', limit: 6 }).catch(() => null)
        const firstIds = new Set(initialBatchChunks.map(c => c.id))
        sampledChunks = (Array.isArray(sampled?.chunks) ? sampled.chunks : []).filter(c => c && !firstIds.has(c.id))
      }
      return await startBlueprintJob({
        targetId: duplicate && force ? duplicate.id : newBlueprintId(),
        title: finalTitle,
        progressText: `正在拆解「${finalTitle}」第 ${safeStart + 1}–${Math.min(totalChunks, safeStart + initialBatchChunks.length)}/${totalChunks} 块…`,
        extractionArgs: {
          gameId: id, model, sourceKind: 'script', sourcePath: cleanPath, sourceHash, totalChunks, sourceChars,
          initialBatchChunks, sampledChunks, existingBlueprint: null, startChunk: safeStart, batchSize, maxBatches: resolveBatchCount(maxBatches, 1), bindToGame
        },
        wait
      })
    }

    if (sourceKind === 'paste') {
      const cleaned = str(text).replace(/\r\n?/g, '\n').trim()
      if (cleaned.length < MIN_PASTE_TEXT_CHARS) throw new Error(`粘贴的小说片段至少需要 ${MIN_PASTE_TEXT_CHARS} 字`)
      if (cleaned.length > MAX_PASTE_TEXT_CHARS) throw new Error(`单次粘贴片段最多 ${MAX_PASTE_TEXT_CHARS} 字，更长小说请导入剧本库后拆书`)
      const pasteChunks = splitPasteTextToChunks(cleaned)
      if (pasteChunks.length === 0) throw new Error('未能切分出有效文本片段')
      const sourceHash = computeTextHash(cleaned)
      const totalChunks = pasteChunks.length
      const finalTitle = str(title).trim() || '粘贴小说片段'
      const duplicate = (await blueprintStore.list()).find(item => item.sourceKind === 'paste' && item.sourceHash === sourceHash)
      if (duplicate && !force) return await reuseDuplicateBlueprint({ gameId: id, record, duplicate, bindToGame })
      const initialBatchChunks = pasteChunks.slice(0, batchSize)
      return await startBlueprintJob({
        targetId: duplicate && force ? duplicate.id : newBlueprintId(),
        title: finalTitle,
        progressText: `正在拆解「${finalTitle}」第 1–${initialBatchChunks.length}/${totalChunks} 块…`,
        extractionArgs: {
          gameId: id, model, sourceKind: 'paste', sourcePath: '', sourceHash, totalChunks, sourceChars: cleaned.length,
          pasteChunks, initialBatchChunks, sampledChunks: [], existingBlueprint: null, startChunk: 0, batchSize,
          maxBatches: resolveBatchCount(maxBatches, MAX_CONTINUOUS_ANALYZE_BATCHES), bindToGame
        },
        wait
      })
    }
    throw new Error('无效的小说来源类型：' + str(sourceKind))
  }

  async function continueNovel({ gameId, blueprintId, batchChunks: requestedCount = DEFAULT_ANALYZE_BATCH_CHUNKS, maxBatches = 1, wait = false } = {}) {
    const id = str(gameId)
    if (!id) throw new Error('请先打开游玩会话')
    if (!blueprintStore) throw new Error('当前环境未配置全局小说骨架存储')
    const bpId = str(blueprintId).trim()
    if (!bpId) throw new Error('缺少参考小说骨架 ID')
    const existing = await blueprintStore.get(bpId)
    if (!existing) throw new Error('未找到指定的参考小说骨架')
    if (existing.indexedChunks >= existing.totalChunks || (existing.units?.length || 0) >= MAX_BLUEPRINT_UNITS) {
      return { status: 'done', alreadyComplete: true, blueprint: projectBlueprintForClient(existing), novelBlueprintTask: projectBlueprintTask() }
    }
    if (blueprintJob) throw new Error('正在拆解小说骨架中，请稍候或先取消当前拆书任务')
    const model = await resolveModel(id, await store.readGame(id))
    if (!model) throw new Error('请先配置可用的剧情罗盘模型（或前台/后台模型）')

    const batchSize = resolveBatchSize(requestedCount)
    const start = Math.max(0, existing.indexedChunks)
    const range = await readBlueprintRange({
      sourceKind: existing.sourceKind, sourcePath: existing.sourcePath, pasteChunks: existing.pasteChunks,
      start, count: batchSize, fallbackTotal: existing.totalChunks, fallbackChars: existing.sourceChars
    })
    if (range.chunks.length === 0) {
      const finished = await blueprintStore.upsert({ ...existing, indexedChunks: range.totalChunks, totalChunks: range.totalChunks, updatedAt: now() })
      onGlobalChange()
      return { status: 'done', alreadyComplete: true, blueprint: projectBlueprintForClient(finished), novelBlueprintTask: projectBlueprintTask() }
    }
    return await startBlueprintJob({
      targetId: existing.id,
      title: existing.title,
      progressText: `正在续拆「${existing.title}」第 ${start + 1}–${Math.min(range.totalChunks, start + range.chunks.length)}/${range.totalChunks} 块…`,
      extractionArgs: {
        gameId: id, model, sourceKind: existing.sourceKind, sourcePath: existing.sourcePath, sourceHash: existing.sourceHash,
        totalChunks: range.totalChunks, sourceChars: range.sourceChars, pasteChunks: existing.pasteChunks,
        initialBatchChunks: range.chunks, sampledChunks: [], existingBlueprint: existing, startChunk: start,
        batchSize, maxBatches: resolveBatchCount(maxBatches, 1), bindToGame: false
      },
      wait
    })
  }

  async function cancelNovel() {
    if (blueprintJob) {
      blueprintJob.controller.abort(new Error('玩家已取消小说拆书'))
      blueprintJob = null
    }
    setBlueprintTask({ status: 'idle', progressText: '', error: '' })
    return { status: 'idle', novelBlueprintTask: projectBlueprintTask() }
  }

  async function deleteNovel({ blueprintId } = {}) {
    const bpId = str(blueprintId).trim()
    if (!bpId) throw new Error('缺少参考小说骨架 ID')
    if (!blueprintStore) throw new Error('当前环境未配置全局小说骨架存储')
    if (blueprintJob && blueprintTaskState.blueprintId === bpId) await cancelNovel()
    const removed = await blueprintStore.remove(bpId)
    if (removed) onGlobalChange()
    return { removed }
  }

  async function onTurnSettled({ gameId, turn } = {}) {
    const id = str(gameId)
    if (!id) return null
    const record = await store.readGame(id)
    if (!isPlotCompassEnabled(record)) return null
    const latestTurn = Math.max(Number(turn) || 0, await contextReader.latestTurn(id).catch(() => 0))
    return isAutoUpdateDue(record, latestTurn)
      ? await autoUpdateOnTurn({ gameId: id, turn: latestTurn, wait: true })
      : await syncTurnProgress({ gameId: id, turn: latestTurn })
  }

  function viewState(record, gameId, latestTurn = 0, modelSelection, globalExtras = {}) {
    const rawList = Array.isArray(globalExtras?.novelBlueprints) ? globalExtras.novelBlueprints : []
    return {
      enabled: isPlotCompassEnabled(record),
      modelSelection: normalizePlotCompassModel(modelSelection) || normalizePlotCompassModel(record?.modelSelection) || normalizePlotCompassModel(fallbackModelSelection) || 'background',
      idleTimeoutSec: normalizePlotCompassIdleTimeoutSec(globalExtras?.idleTimeoutSec) || fallbackIdleTimeoutSec || PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC,
      plotCompass: readPlotCompass(record?.compass),
      goalLimits: {
        recommendedLength: PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH,
        maxLength: PLOT_COMPASS_MAX_GOAL_LENGTH
      },
      plotCompassTask: projectTask(record, gameId),
      debugLogs: normalizePlotCompassDebugLogs(record?.debugLogs, { persisted: true }),
      chatStream: projectChatStream(gameId),
      latestAssistantTurn: nonNeg(latestTurn),
      novelBlueprints: rawList.map(projectBlueprintForClient).filter(Boolean),
      novelBlueprintTask: projectBlueprintTask(),
      scriptLibraryAvailable: Boolean(scriptLibrary?.available)
    }
  }

  return Object.freeze({
    projectTask, viewState, generate, chat, predictBrainstormSuggestions, clearChat, cancel, dismissError,
    setEnabled, setModel, setIdleTimeout, getDebugLogs, clearDebugLogs,
    pin, toggleStep, setArchetypes, setGoal, setPreferences, setNovelRef,
    listScriptSources, analyzeNovel, continueNovel, cancelNovel, deleteNovel,
    isAutoUpdateDue, autoUpdateOnTurn, syncTurnProgress, onTurnSettled, autoEvolveAfterCompaction,
    wait: gameId => jobs.get(str(gameId))?.promise || null,
    waitNovel: () => blueprintJob?.promise || null,
    clearMemory(gameId) {
      const id = str(gameId)
      abortActiveJob(id, '会话已移除')
      chatStreams.delete(id)
      progressJobs.delete(id)
      abortSuggestionJob(id, '会话已移除')
      suggestionCache.delete(id)
      debugLogsMemory.delete(id)
    }
  })
}

export { historyToMessages, latestTurnFromHistory, extractSectionsFallback }
