// Add turn total duration and TTFT (首 token 延迟) rows to the `TurnUsagePanel` popover
// in `@deepseek-ai/dsh-client-ui-chat`.
// Keep `patchTurnUsageTimingChatSource` completely self-contained so `chat-answer-boot-patch.js`
// can embed `patchTurnUsageTimingChatSource.toString()` in read-only desktop `app.asar` builds.
export const CHAT_TURN_USAGE_TIMING_MARKER = '/* dsh-tavern:turn-usage-timing */'

export function patchTurnUsageTimingChatSource(text) {
  const MARKER = '/* dsh-tavern:turn-usage-timing */'
  if (typeof text !== 'string') return { status: 'unmatched', text: String(text ?? '') }
  // Upgrade hosts that already have the timing patch without injecting it twice.
  if (text.includes(MARKER)) {
    // rc.2 inlines the sorted steps into closing.findLast. Keep that same list
    // for TTFT, including on disk bundles patched before this change.
    const source = text.replace(
      /(function\s+tailData\s*\([^)]*\)\s*\{[^{}]*?)const\s+closing\s*=\s*(turn\.steps\.map\([^;{}]*?\.sort\([^;{}]*?\))\.findLast\(hasText\)/,
      '$1const finalized=$2;const closing=finalized.findLast(hasText)',
    )
    const gate = /usageAction:\s*detailed\s*&&\s*data\.tokenUsage\s*!==\s*void 0\s*\?\s*(\(0,\s*react_jsx_runtime\.jsx\)\(TurnUsagePanel,\s*\{\s*usage:\s*data\.tokenUsage)/
    const tail = /\.\.\.tokenUsage\s*===\s*void 0\s*\?\s*\{\}\s*:\s*\{\s*tokenUsage:tavernAttachTurnTiming\(tokenUsage,context,end,turn,finalized\)/
    const head = /function\s+TurnUsagePanel\s*\(\s*\{\s*usage\s*,\s*t\s*\}\s*\)\s*\{/
    const start = source.search(head)
    const end = source.indexOf('tavernRenderTurnTimingRows(usage,t)', start)
    if (start < 0 || end < start || !gate.test(source) || !tail.test(source)) {
      return { status: source === text ? 'patched' : 'applied', text: source }
    }

    // Keep missing counts out of the host's numeric formatters and tokenUsage model.
    const panel = source.slice(start, end)
      .replace(head, '$&const missing=t("message.turnUsage.title")==="本轮用量"?"数据不完整":"Incomplete data";')
      .replace(/format(?:Exact|Compact)Count\(usage\.(?:totalTokens|uncachedInputTokens|outputTokens),\s*t\)/g,
        '(usage.tavernMissingUsage?missing:$&)')
    const upgraded = (source.slice(0, start) + panel + source.slice(end))
      .replace(tail, '...tokenUsage===void 0?{tavernUsageTiming:tavernAttachTurnTiming({tavernMissingUsage:true},context,end,turn,finalized)}:{tokenUsage:tavernAttachTurnTiming(tokenUsage,context,end,turn,finalized)')
      .replace(gate, 'usageAction:detailed?$1??data.tavernUsageTiming??{tavernMissingUsage:true}')
    return { status: upgraded === text ? 'patched' : 'applied', text: upgraded }
  }

  const tailRe = /(\.\.\.tokenUsage\s*===\s*void\s*0\s*\?\s*\{\s*\}\s*:\s*\{\s*tokenUsage)(\s*\})/
  const tailMatch = tailRe.exec(text)
  if (!tailMatch) return { status: 'unmatched', text }

  const panelHeadRe = /function\s+TurnUsagePanel\s*\(\s*\{\s*usage\s*,\s*t\s*\}\s*\)\s*\{/
  const panelHeadMatch = panelHeadRe.exec(text)
  if (!panelHeadMatch) return { status: 'unmatched', text }

  const outputRe = /\(0,\s*react_jsx_runtime\.jsx\)\(\s*(["'`])dt\1\s*,\s*\{\s*children\s*:\s*t\(\s*(["'`])message\.turnUsage\.output\2\s*\)\s*\}\s*\)\s*,\s*\(0,\s*react_jsx_runtime\.jsxs\)\(\s*(["'`])dd\3\s*,\s*\{\s*children\s*:\s*\[\s*formatExactCount\(\s*usage\.outputTokens\s*,\s*t\s*\)\s*,\s*usage\.reasoningTokens\s*!==\s*void\s*0\s*&&\s*\(0,\s*react_jsx_runtime\.jsx\)\(\s*(["'`])span\4\s*,\s*\{\s*className\s*:\s*[\w$.]+\.reasoning\s*,\s*children\s*:\s*t\(\s*(["'`])message\.turnUsage\.reasoning\5\s*,\s*\{\s*tokens\s*:\s*formatExactCount\(\s*usage\.reasoningTokens\s*,\s*t\s*\)\s*\}\s*\)\s*\}\s*\)\s*\]\s*\}\s*\)/
  const panelSlice = text.slice(panelHeadMatch.index, panelHeadMatch.index + 5000)
  const outputMatch = outputRe.exec(panelSlice)
  if (!outputMatch) return { status: 'unmatched', text }

  const helpers = [
    MARKER,
    'function tavernAttachTurnTiming(tokenUsage, context, end, turn, finalized) {',
    '  if (!tokenUsage || typeof tokenUsage !== "object") return tokenUsage;',
    '  var startTime = typeof turn?.start?.time === "number" && Number.isFinite(turn.start.time) ? turn.start.time : (typeof context?.start?.event?.time === "number" && Number.isFinite(context.start.event.time) ? context.start.event.time : null);',
    '  var endTime = typeof turn?.end?.time === "number" && Number.isFinite(turn.end.time) ? turn.end.time : (typeof end?.event?.time === "number" && Number.isFinite(end.event.time) ? end.event.time : null);',
    '  var totalDurationMs = startTime !== null && endTime !== null ? Math.max(0, endTime - startTime) : void 0;',
    '  var ttftMs = void 0;',
    '  if (Array.isArray(finalized)) {',
    '    var minStart = null, maxCompleted = null;',
    '    for (var i = 0; i < finalized.length; i++) {',
    '      var timing = finalized[i]?.finalNode?.timing;',
    '      if (!timing) continue;',
    '      if (typeof timing.stepStartTime === "number" && Number.isFinite(timing.stepStartTime)) {',
    '        if (minStart === null || timing.stepStartTime < minStart) minStart = timing.stepStartTime;',
    '        if (ttftMs === void 0 && typeof timing.firstTokenTime === "number" && Number.isFinite(timing.firstTokenTime)) {',
    '          ttftMs = Math.max(0, timing.firstTokenTime - timing.stepStartTime);',
    '        }',
    '      }',
    '      if (typeof timing.completedTime === "number" && Number.isFinite(timing.completedTime)) {',
    '        if (maxCompleted === null || timing.completedTime > maxCompleted) maxCompleted = timing.completedTime;',
    '      }',
    '    }',
    '    if (totalDurationMs === void 0 && minStart !== null && maxCompleted !== null) totalDurationMs = Math.max(0, maxCompleted - minStart);',
    '  }',
    '  if (totalDurationMs === void 0 && ttftMs === void 0) return tokenUsage;',
    '  return Object.assign({}, tokenUsage, totalDurationMs !== void 0 ? { tavernTotalDurationMs: totalDurationMs } : {}, ttftMs !== void 0 ? { tavernTtftMs: ttftMs } : {});',
    '}',
    'function tavernTurnTimingLabels(t) {',
    '  var title = typeof t === "function" ? t("message.turnUsage.title") : "";',
    '  switch (title) {',
    '    case "本轮用量": return { total: "总时长", ttft: "首 token 延迟" };',
    '    case "ターンの使用量": return { total: "合計所要時間", ttft: "TTFT" };',
    '    case "Uso del turno": return { total: "Duración total", ttft: "TTFT" };',
    '    case "Consommation du tour": return { total: "Durée totale", ttft: "TTFT" };',
    '    case "Rundenverbrauch": return { total: "Gesamtdauer", ttft: "TTFT" };',
    '    case "Использование ресурсов за ход": return { total: "Общая продолжительность", ttft: "TTFT" };',
    '    case "Uso do turno": return { total: "Duração total", ttft: "TTFT" };',
    '    default: return { total: "Total duration", ttft: "TTFT" };',
    '  }',
    '}',
    'function tavernFormatTurnTimingMs(ms, t) {',
    '  var safe = Math.max(0, Number(ms) || 0);',
    '  if (safe < 1e3) {',
    '    var msText = typeof t === "function" ? t("duration.milliseconds", { milliseconds: Math.round(safe) }) : "duration.milliseconds";',
    '    return msText !== "duration.milliseconds" ? msText : (Math.round(safe) + " ms");',
    '  }',
    '  var s = safe / 1e3;',
    '  if (s < 60) {',
    '    var secVal = Math.round(s * 10) / 10;',
    '    var secText = typeof t === "function" ? t("duration.compactSeconds", { seconds: secVal }) : "duration.compactSeconds";',
    '    return secText !== "duration.compactSeconds" ? secText : (secVal + "s");',
    '  }',
    '  var whole = Math.round(s);',
    '  var minText = typeof t === "function" ? t("duration.compactMinutes", { minutes: Math.floor(whole / 60), seconds: whole % 60 }) : "duration.compactMinutes";',
    '  return minText !== "duration.compactMinutes" ? minText : (Math.floor(whole / 60) + "m" + (whole % 60) + "s");',
    '}',
    'function tavernRenderTurnTimingRows(usage, t) {',
    '  if (!usage || (usage.tavernTotalDurationMs === void 0 && usage.tavernTtftMs === void 0)) return null;',
    '  var labels = tavernTurnTimingLabels(t);',
    '  return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [',
    '    usage.tavernTotalDurationMs !== void 0 && (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [',
    '      (0, react_jsx_runtime.jsx)("dt", { children: labels.total }),',
    '      (0, react_jsx_runtime.jsx)("dd", { children: tavernFormatTurnTimingMs(usage.tavernTotalDurationMs, t) })',
    '    ] }),',
    '    usage.tavernTtftMs !== void 0 && (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [',
    '      (0, react_jsx_runtime.jsx)("dt", { children: labels.ttft }),',
    '      (0, react_jsx_runtime.jsx)("dd", { children: tavernFormatTurnTimingMs(usage.tavernTtftMs, t) })',
    '    ] })',
    '  ] });',
    '} '
  ].join(' ')

  const outputInsertAt = panelHeadMatch.index + outputMatch.index + outputMatch[0].length
  const tailReplacement = tailMatch[1] + ':tavernAttachTurnTiming(tokenUsage,context,end,turn,finalized)' + tailMatch[2]

  // Apply edits from back to front so earlier indices stay valid.
  const edits = [
    { start: panelHeadMatch.index, end: panelHeadMatch.index, replacement: helpers },
    { start: outputInsertAt, end: outputInsertAt, replacement: ',tavernRenderTurnTimingRows(usage,t)' },
    { start: tailMatch.index, end: tailMatch.index + tailMatch[0].length, replacement: tailReplacement }
  ].sort((a, b) => b.start - a.start)

  let patched = text
  for (const edit of edits) {
    patched = patched.slice(0, edit.start) + edit.replacement + patched.slice(edit.end)
  }
  return { status: 'applied', text: patchTurnUsageTimingChatSource(patched).text }
}
