// Prefix-based prompt cache analysis between the latest request and its
// immediate predecessor in the same session. Pure functions only.
import systemPromptSections from './system-prompt-sections.cjs'

const { describeTavernSystemSection, splitSystemPromptParts } = systemPromptSections

const CATALOG_PATTERN = /<system-reminder>\n(?:A skill is a reusable set of task-specific instructions\. The following skills are available in this session:|The available skill catalog changed\. This complete catalog replaces every earlier available-skills list in this session:)[\s\S]*?<\/system-reminder>/g

const PRESET_PHASE_LABELS = {
  'tavern:runtime-preset-front': '预设前段',
  'tavern:runtime-preset-middle': '预设中段',
  'tavern:runtime-preset-back': '预设后段'
}

const MAX_DIFF_LINES = 80
const MAX_LCS_CELLS = 250000

const RARE_CJK_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u
const RARE_SPACE_RE = /^\s$/u
const RARE_PUNCT_RE = /^[^\p{L}\p{N}\s]$/u

function isFastCjk(code) {
  return (code >= 0x4E00 && code <= 0x9FFF)
    || (code >= 0x3400 && code <= 0x4DBF)
    || (code >= 0xAC00 && code <= 0xD7A3)
    || (code >= 0x3041 && code <= 0x3096)
    || (code >= 0x30A1 && code <= 0x30FA)
}

function isFastPunct(code) {
  if (code < 128) {
    return (code >= 33 && code <= 47) || (code >= 58 && code <= 64)
      || (code >= 91 && code <= 96) || (code >= 123 && code <= 126)
  }
  return (code >= 0x3001 && code <= 0x3002) || (code >= 0x3008 && code <= 0x3011)
    || (code >= 0x3014 && code <= 0x301F) || (code >= 0xFF01 && code <= 0xFF0F)
    || (code >= 0xFF1A && code <= 0xFF20) || (code >= 0xFF3B && code <= 0xFF40)
    || (code >= 0xFF5B && code <= 0xFF65) || (code >= 0x2010 && code <= 0x2027)
}

function isNonLetterNumSpace(s, i, code) {
  if (isFastPunct(code)) return true
  if (code < 128 || code === 0x3000 || isFastCjk(code)) return false
  const ch = (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF)
    ? s.slice(i, i + 2) : s[i]
  return RARE_PUNCT_RE.test(ch)
}

// Matches the client's offline heuristic (estimateTavernTokens) with zero array/substring allocations.
export function estimateRequestTokens(text) {
  const s = String(text ?? '')
  const len = s.length
  let halfTokens = 0
  let i = 0
  while (i < len) {
    const code = s.charCodeAt(i)
    if (code === 32 || code === 9 || code === 11 || code === 12 || code === 0x3000) { i++; continue }
    if (code === 10) { halfTokens += 2; i++; continue }
    if (code === 13) {
      if (i + 1 < len && s.charCodeAt(i + 1) === 10) { halfTokens += 2; i += 2 }
      else i++
      continue
    }
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      let j = i + 1
      while (j < len) {
        const c = s.charCodeAt(j)
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) j++
        else break
      }
      halfTokens += 2 * (((j - i) + 3) >> 2)
      i = j
      continue
    }
    if (code >= 48 && code <= 57) {
      let j = i + 1
      while (j < len) {
        const c = s.charCodeAt(j)
        if (c >= 48 && c <= 57) j++
        else break
      }
      halfTokens += 2 * Math.ceil((j - i) / 3)
      i = j
      continue
    }
    if (isFastCjk(code)) { halfTokens += 3; i++; continue }
    if (isFastPunct(code)) {
      let count = 1
      i++
      while (i < len) {
        const c = s.charCodeAt(i)
        if (!isNonLetterNumSpace(s, i, c)) break
        count++
        i += (c >= 0xD800 && c <= 0xDBFF && i + 1 < len && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) ? 2 : 1
      }
      halfTokens += 2 * ((count + 1) >> 1)
      continue
    }
    // Rare Unicode codepoint fallback
    const step = (code >= 0xD800 && code <= 0xDBFF && i + 1 < len && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) ? 2 : 1
    const ch = step === 2 ? s.slice(i, i + 2) : s[i]
    if (RARE_SPACE_RE.test(ch)) { i += step; continue }
    if (RARE_CJK_RE.test(ch)) { halfTokens += 3; i += step; continue }
    if (RARE_PUNCT_RE.test(ch)) {
      let count = 1
      i += step
      while (i < len) {
        const c = s.charCodeAt(i)
        if (!isNonLetterNumSpace(s, i, c)) break
        count++
        i += (c >= 0xD800 && c <= 0xDBFF && i + 1 < len && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) ? 2 : 1
      }
      halfTokens += 2 * ((count + 1) >> 1)
      continue
    }
    halfTokens += 2
    i += step
  }
  return Math.ceil(halfTokens / 2)
}

function sectionLabel(name, rest) {
  if (name === 'tavern:dsh-system' || name === 'tavern:turn') return rest
  if (!name) return '附加上下文'
  return describeTavernSystemSection(name, rest).label || '附加上下文'
}

function extractMessageDisplayParts(message) {
  let displayParts = []
  for (const block of (Array.isArray(message?.content) ? message.content : [message?.content])) {
    const plain = typeof block === 'string'
      ? block
      : block?.type === 'text' && Object.keys(block).every(key => key === 'type' || key === 'text')
        ? block.text
        : undefined
    if (typeof plain !== 'string') {
      const text = JSON.stringify(block, null, 2)
      if (text !== undefined) displayParts.push({ text })
      continue
    }
    let cursor = 0
    for (const match of plain.matchAll(CATALOG_PATTERN)) {
      if (match.index > cursor) displayParts.push({ text: plain.slice(cursor, match.index), label: message?.role === 'user' ? '消息正文' : undefined })
      displayParts.push({ text: match[0], label: '系统附加 · Skill 目录', catalog: true })
      cursor = match.index + match[0].length
    }
    if (cursor < plain.length || !plain.length) displayParts.push({ text: plain.slice(cursor), label: cursor ? '消息正文' : undefined })
  }

  const sourceSections = (message?.source?.sections || []).filter(section => typeof section?.text === 'string' && section.text.length)
  if (sourceSections.length && displayParts.length === 1 && !displayParts[0].catalog) {
    const text = displayParts[0].text
    const rest = message?.role === 'system' ? '系统提示词' : '消息正文'
    const parts = []
    let cursor = 0
    let aligned = true
    for (const section of sourceSections) {
      const start = text.indexOf(section.text, cursor)
      if (start < 0 || text.indexOf(section.text, start + section.text.length) >= 0) {
        aligned = false
        break
      }
      if (start > cursor) parts.push({ text: text.slice(cursor, start), label: text.slice(cursor, start).trim() ? rest : undefined })
      const name = section.name || ''
      parts.push({
        text: section.text,
        label: sectionLabel(name, rest),
        presetPhase: PRESET_PHASE_LABELS[name] ? name : undefined
      })
      cursor = start + section.text.length
    }
    if (aligned) {
      if (cursor < text.length) parts.push({ text: text.slice(cursor), label: text.slice(cursor).trim() ? rest : undefined })
      displayParts = parts
    }
  }
  return displayParts
}

// Produces the exact ordered prompt prefix units matching FullRequestContextView's
// section layout (excluding non-prefix metadata): system -> leading system messages
// -> tools -> remaining messages, with presetPhase splits preserved.
export function extractPrefixSlots(request, options = {}) {
  if (!request || typeof request !== 'object') return []
  const raw = []

  function pushField(key, label) {
    if (!Object.hasOwn(request, key)) return
    const value = request[key]
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    let parts = [{ text, label }]
    if (key === 'system' && typeof value === 'string') {
      const splitParts = splitSystemPromptParts(value, options?.systemSections)
      if (splitParts.length > 0 && !(splitParts.length === 1 && splitParts[0].isPlainSystem)) {
        parts = splitParts.map(part => ({ text: part.text, label: part.label || label }))
      }
    }
    raw.push({
      key: 'field:' + key,
      kind: key,
      title: key + ' · ' + label,
      canonical: key + '\u0000' + (typeof value === 'string' ? value : JSON.stringify(value)),
      text,
      parts
    })
  }

  function pushMessage(message, index) {
    const role = message?.role || '消息'
    const displayParts = extractMessageDisplayParts(message)
    const baseTitle = 'messages[' + index + '] · ' + role
    const hasPresetPhase = displayParts.some(part => part.presetPhase)
    if (!hasPresetPhase) {
      const text = displayParts.map(part => part.text).join('\n\n')
      // Use raw message content/role/tool_calls for canonical equality so non-text
      // fields (like tool_calls / tool_call_id) also detect prefix breaks.
      const canonicalPayload = { role: message?.role ?? null, content: message?.content ?? null }
      if (message?.tool_calls !== undefined) canonicalPayload.tool_calls = message.tool_calls
      if (message?.tool_call_id !== undefined) canonicalPayload.tool_call_id = message.tool_call_id
      if (message?.name !== undefined) canonicalPayload.name = message.name
      raw.push({
        key: 'msg:' + index,
        kind: 'message',
        messageIndex: index,
        role,
        title: baseTitle,
        canonical: 'msg\u0000' + JSON.stringify(canonicalPayload),
        text,
        parts: displayParts
      })
      return
    }
    const groups = []
    for (const part of displayParts) {
      const previous = groups[groups.length - 1]
      const phase = part.text.trim() ? (part.presetPhase || '') : (previous?.phase || '')
      if (previous && previous.phase === phase) previous.parts.push(part)
      else groups.push({ phase, parts: [part] })
    }
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
      const group = groups[groupIndex]
      const text = group.parts.map(part => part.text).join('\n\n')
      const phaseTitle = group.phase ? (PRESET_PHASE_LABELS[group.phase] || '预设中段') : '消息正文'
      raw.push({
        key: 'msg:' + index + ':' + groupIndex,
        kind: 'message',
        messageIndex: index,
        groupIndex,
        role,
        title: baseTitle + ' · ' + phaseTitle,
        canonical: 'msg-group\u0000' + role + '\u0000' + group.phase + '\u0000' + text,
        text,
        parts: group.parts
      })
    }
  }

  pushField('system', '系统提示词')
  const messages = request.messages
  let firstOrdinary = 0
  if (Array.isArray(messages)) {
    while (firstOrdinary < messages.length && messages[firstOrdinary]?.role === 'system') {
      pushMessage(messages[firstOrdinary], firstOrdinary)
      firstOrdinary++
    }
  }
  pushField('tools', '工具定义')
  if (Array.isArray(messages) && messages.length) {
    for (let index = firstOrdinary; index < messages.length; index++) pushMessage(messages[index], index)
  } else if (Object.hasOwn(request, 'messages')) {
    pushField('messages', '消息')
  }

  if (options?.estimateTokens === false) return raw
  return raw.map(slot => ({
    ...slot,
    tokens: estimateRequestTokens(slot.text)
  }))
}

function splitLines(text) {
  if (!text) return []
  return String(text).replace(/\r\n?/g, '\n').split('\n')
}

// Fast bounded line diff: strips common prefix/suffix lines first, runs LCS
// when the differing core is small, and degrades cleanly on huge rewrites.
export function computeLineDiff(beforeText, afterText, maxLines = MAX_DIFF_LINES) {
  const before = splitLines(beforeText)
  const after = splitLines(afterText)

  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++

  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) suffix++

  const midBefore = before.slice(prefix, before.length - suffix)
  const midAfter = after.slice(prefix, after.length - suffix)

  const ops = []
  let addedLines = 0
  let removedLines = 0
  let addedChars = 0
  let removedChars = 0

  if (midBefore.length === 0 && midAfter.length === 0) {
    return { lines: [], addedLines: 0, removedLines: 0, addedChars: 0, removedChars: 0, truncated: false, firstChangedLine: 0 }
  }

  // Leading context (up to 2 lines)
  const contextBeforeStart = Math.max(0, prefix - 2)
  for (let i = contextBeforeStart; i < prefix; i++) {
    ops.push({ type: 'ctx', text: before[i], oldLine: i + 1, newLine: i + 1 })
  }

  if (midBefore.length * midAfter.length <= MAX_LCS_CELLS) {
    const m = midBefore.length
    const n = midAfter.length
    // Flat Uint32Array DP table for speed and low GC pressure
    const dp = new Uint32Array((m + 1) * (n + 1))
    const stride = n + 1
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midBefore[i] === midAfter[j]) dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1
        else dp[i * stride + j] = Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        ops.push({ type: 'ctx', text: midBefore[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: 'del', text: midBefore[i], oldLine: prefix + i + 1 })
        removedLines++
        removedChars += midBefore[i].length
        i++
      } else {
        ops.push({ type: 'add', text: midAfter[j], newLine: prefix + j + 1 })
        addedLines++
        addedChars += midAfter[j].length
        j++
      }
    }
    while (i < m) {
      ops.push({ type: 'del', text: midBefore[i], oldLine: prefix + i + 1 })
      removedLines++
      removedChars += midBefore[i].length
      i++
    }
    while (j < n) {
      ops.push({ type: 'add', text: midAfter[j], newLine: prefix + j + 1 })
      addedLines++
      addedChars += midAfter[j].length
      j++
    }
  } else {
    // Large rewrite fallback: count all lines/chars and emit compact head preview
    for (const line of midBefore) { removedLines++; removedChars += line.length }
    for (const line of midAfter) { addedLines++; addedChars += line.length }
    const previewCap = Math.max(6, Math.floor((maxLines - 6) / 2))
    for (let i = 0; i < Math.min(midBefore.length, previewCap); i++) {
      ops.push({ type: 'del', text: midBefore[i], oldLine: prefix + i + 1 })
    }
    if (midBefore.length > previewCap) {
      ops.push({ type: 'omit', text: '… 省略其余 ' + (midBefore.length - previewCap) + ' 行删除内容 …' })
    }
    for (let j = 0; j < Math.min(midAfter.length, previewCap); j++) {
      ops.push({ type: 'add', text: midAfter[j], newLine: prefix + j + 1 })
    }
    if (midAfter.length > previewCap) {
      ops.push({ type: 'omit', text: '… 省略其余 ' + (midAfter.length - previewCap) + ' 行新增内容 …' })
    }
  }

  // Trailing context (up to 2 lines)
  const suffixStartBefore = before.length - suffix
  const suffixStartAfter = after.length - suffix
  for (let k = 0; k < Math.min(2, suffix); k++) {
    ops.push({ type: 'ctx', text: before[suffixStartBefore + k], oldLine: suffixStartBefore + k + 1, newLine: suffixStartAfter + k + 1 })
  }

  // Collapse long unchanged context runs inside the middle
  const compacted = []
  let ctxRun = []
  function flushCtx() {
    if (ctxRun.length <= 5) {
      compacted.push(...ctxRun)
    } else {
      compacted.push(ctxRun[0], ctxRun[1])
      compacted.push({ type: 'omit', text: '… 省略 ' + (ctxRun.length - 4) + ' 行未变动内容 …' })
      compacted.push(ctxRun[ctxRun.length - 2], ctxRun[ctxRun.length - 1])
    }
    ctxRun = []
  }
  for (const op of ops) {
    if (op.type === 'ctx') ctxRun.push(op)
    else { flushCtx(); compacted.push(op) }
  }
  flushCtx()

  const truncated = compacted.length > maxLines
  const lines = (truncated ? compacted.slice(0, maxLines) : compacted).map(item => ({
    ...item,
    text: item.text.length > 400 ? item.text.slice(0, 400) + '…' : item.text
  }))

  return {
    lines,
    addedLines,
    removedLines,
    addedChars,
    removedChars,
    truncated,
    firstChangedLine: prefix + 1
  }
}

function findDifferingPartLabel(prevSlot, curSlot) {
  const prevParts = (prevSlot?.parts || []).filter(p => p?.text?.trim())
  const curParts = (curSlot?.parts || []).filter(p => p?.text?.trim())
  if (!curParts.length) return null
  const limit = Math.min(prevParts.length, curParts.length)
  for (let i = 0; i < limit; i++) {
    if (prevParts[i].text !== curParts[i].text || prevParts[i].label !== curParts[i].label) {
      return {
        label: curParts[i].label || prevParts[i].label || null,
        beforeText: prevParts[i].text,
        afterText: curParts[i].text,
        partIndex: i
      }
    }
  }
  if (curParts.length > prevParts.length) {
    const added = curParts[limit]
    return { label: added.label || null, beforeText: '', afterText: added.text, partIndex: limit }
  }
  if (prevParts.length > curParts.length) {
    const removed = prevParts[limit]
    return { label: removed.label || null, beforeText: removed.text, afterText: '', partIndex: limit }
  }
  return null
}

function summarizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const hasAny = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens'].some(key => Number.isSafeInteger(usage[key]))
  if (!hasAny) return null
  const inputTokens = Number.isSafeInteger(usage.inputTokens) ? usage.inputTokens : 0
  const cacheReadTokens = Number.isSafeInteger(usage.cacheReadTokens) ? usage.cacheReadTokens : 0
  const cacheWriteTokens = Number.isSafeInteger(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0
  const outputTokens = Number.isSafeInteger(usage.outputTokens) ? usage.outputTokens : 0
  const totalInputTokens = inputTokens + cacheReadTokens + cacheWriteTokens
  return {
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    ...(Number.isSafeInteger(usage.cacheWrite1hTokens) ? { cacheWrite1hTokens: usage.cacheWrite1hTokens } : {}),
    ...(Number.isSafeInteger(usage.cacheWrite5mTokens) ? { cacheWrite5mTokens: usage.cacheWrite5mTokens } : {}),
    totalInputTokens,
    hitRate: totalInputTokens > 0 ? cacheReadTokens / totalInputTokens : null
  }
}

export function computeRequestCacheDiff(currentRecord, previousRecord, previousEntry) {
  return withRequestCacheUsage(compareRequestCachePrefix(currentRecord, previousRecord, previousEntry), currentRecord?.usage)
}

export function withRequestCacheUsage(prefix, currentUsage) {
  const usage = summarizeUsage(currentUsage)
  let zeroReadReason = null
  if (usage && usage.totalInputTokens > 0 && usage.cacheReadTokens === 0) {
    if (prefix.compareStatus === 'no-previous') zeroReadReason = 'first-request'
    else if (prefix.compareStatus === 'compared') {
      if (prefix.modelChanged) zeroReadReason = 'model-changed'
      else if (!prefix.breakPoint) zeroReadReason = 'ttl-or-provider'
      else if (prefix.estimated.hitTokens < 1024) zeroReadReason = 'prefix-too-short'
      else zeroReadReason = 'prefix-broken'
    }
  }
  return { ...prefix, usage, zeroReadReason }
}

export function compareRequestCachePrefix(currentRecord, previousRecord, previousEntry) {
  const curRequest = currentRecord?.request
  const curSlots = extractPrefixSlots(curRequest, { systemSections: currentRecord?.systemSections })
  const estimatedTotalTokens = curSlots.reduce((sum, slot) => sum + slot.tokens, 0)

  if (!previousEntry) {
    return {
      compareStatus: 'no-previous',
      baseline: null,
      modelChanged: false,
      sectionStatus: {},
      breakPoint: null,
      estimated: {
        totalTokens: estimatedTotalTokens,
        hitTokens: 0,
        breakTokens: 0,
        cascadeTokens: 0,
        appendedTokens: estimatedTotalTokens,
        prefixHitRate: null
      }
    }
  }

  const baselineMeta = {
    id: previousEntry.id || previousRecord?.id || '',
    turn: previousEntry.turn ?? previousRecord?.turn ?? 0,
    step: previousEntry.step ?? previousRecord?.step ?? 1,
    createdAt: previousEntry.createdAt ?? previousRecord?.createdAt ?? 0,
    model: previousRecord?.request?.model || ''
  }

  if (!previousRecord?.request) {
    return {
      compareStatus: 'baseline-pruned',
      baseline: { ...baselineMeta, pruned: true },
      modelChanged: false,
      sectionStatus: {},
      breakPoint: null,
      estimated: {
        totalTokens: estimatedTotalTokens,
        hitTokens: 0,
        breakTokens: 0,
        cascadeTokens: 0,
        appendedTokens: 0,
        prefixHitRate: null
      }
    }
  }

  const prevRequest = previousRecord.request
  const prevSlots = extractPrefixSlots(prevRequest, { systemSections: previousRecord?.systemSections, estimateTokens: false })
  const prevModel = String(prevRequest.model || '')
  const curModel = String(curRequest?.model || '')
  const modelChanged = Boolean(prevModel && curModel && prevModel !== curModel)

  const sectionStatus = {}
  let breakPoint = null
  let hitTokens = 0
  let breakTokens = 0
  let cascadeTokens = 0
  let appendedTokens = 0

  if (modelChanged) {
    sectionStatus['field:metadata'] = 'break'
    const prevCanonicals = new Set(prevSlots.map(slot => slot.canonical))
    let cascadeCount = 0
    for (let i = 0; i < curSlots.length; i++) {
      const slot = curSlots[i]
      if (i < prevSlots.length || prevCanonicals.has(slot.canonical)) {
        sectionStatus[slot.key] = 'cascade'
        cascadeTokens += slot.tokens
        cascadeCount++
      } else {
        sectionStatus[slot.key] = 'appended'
        appendedTokens += slot.tokens
      }
    }
    breakPoint = {
      kind: 'model',
      key: 'field:metadata',
      title: '调用参数 · 模型变更',
      previousModel: prevModel,
      currentModel: curModel,
      affectedSections: cascadeCount,
      affectedTokens: cascadeTokens,
      diff: null
    }
  } else {
    let breakIndex = -1
    const overlap = Math.min(curSlots.length, prevSlots.length)
    for (let i = 0; i < overlap; i++) {
      if (curSlots[i].canonical === prevSlots[i].canonical) {
        sectionStatus[curSlots[i].key] = 'hit'
        hitTokens += curSlots[i].tokens
      } else {
        breakIndex = i
        break
      }
    }

    if (breakIndex >= 0) {
      const curBreak = curSlots[breakIndex]
      const prevBreak = prevSlots[breakIndex]
      sectionStatus[curBreak.key] = 'break'
      const roleChanged = curBreak.kind === 'message' && prevBreak.kind === 'message' && curBreak.role !== prevBreak.role

      const remainingPrevCanonicals = new Set(prevSlots.slice(breakIndex + 1).map(slot => slot.canonical))
      let cascadeCount = 0
      for (let j = breakIndex + 1; j < curSlots.length; j++) {
        const slot = curSlots[j]
        if (j < prevSlots.length || remainingPrevCanonicals.has(slot.canonical)) {
          sectionStatus[slot.key] = 'cascade'
          cascadeTokens += slot.tokens
          cascadeCount++
        } else {
          sectionStatus[slot.key] = 'appended'
          appendedTokens += slot.tokens
        }
      }

      const partDiff = roleChanged ? null : findDifferingPartLabel(prevBreak, curBreak)
      const curParts = (curBreak.parts || []).filter(p => p?.text?.trim())
      if (partDiff && Number.isInteger(partDiff.partIndex) && curParts.length > 0) {
        const idx = partDiff.partIndex
        if (idx >= curParts.length) {
          hitTokens += curBreak.tokens
          breakTokens = 0
        } else {
          const prefixHitTokens = curParts.slice(0, idx).reduce((sum, p) => sum + estimateRequestTokens(p.text), 0)
          const partHit = Math.min(curBreak.tokens, prefixHitTokens)
          const remaining = curBreak.tokens - partHit
          if (idx === curParts.length - 1) {
            hitTokens += partHit
            breakTokens = remaining
          } else {
            const partBreak = Math.min(remaining, estimateRequestTokens(curParts[idx].text))
            hitTokens += partHit
            breakTokens = partBreak
            cascadeTokens += remaining - partBreak
          }
        }
      } else {
        breakTokens = curBreak.tokens
      }

      const diff = partDiff
        ? computeLineDiff(partDiff.beforeText, partDiff.afterText)
        : computeLineDiff(prevBreak.text, curBreak.text)

      breakPoint = {
        kind: curBreak.kind,
        key: curBreak.key,
        title: curBreak.title,
        partLabel: partDiff?.label || null,
        partIndex: partDiff?.partIndex ?? null,
        previousTitle: prevBreak.title,
        roleChanged,
        affectedSections: cascadeCount,
        affectedTokens: cascadeTokens,
        breakTokens,
        diff
      }
    } else {
      // No prefix break: all overlapping slots hit; extra tail slots are appended.
      for (let j = overlap; j < curSlots.length; j++) {
        sectionStatus[curSlots[j].key] = 'appended'
        appendedTokens += curSlots[j].tokens
      }
    }
  }

  const prefixHitRate = estimatedTotalTokens > 0 ? hitTokens / estimatedTotalTokens : null
  return {
    compareStatus: 'compared',
    baseline: baselineMeta,
    modelChanged,
    sectionStatus,
    breakPoint,
    estimated: {
      totalTokens: estimatedTotalTokens,
      hitTokens,
      breakTokens,
      cascadeTokens,
      appendedTokens,
      prefixHitRate
    }
  }
}
