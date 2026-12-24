export const TEXT_PATCH_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    paragraph: { type: 'integer', description: '按单个段号替换（1-based，对应带 [Pn] 段号的读取结果）。' },
    startParagraph: { type: 'integer', description: '按段号范围替换的起始段号（1-based）。' },
    endParagraph: { type: 'integer', description: '按段号范围替换的结束段号（1-based）。' },
    startText: { type: 'string', description: '首尾锚点替换的开头十余字（须唯一命中区间）。' },
    endText: { type: 'string', description: '首尾锚点替换的结尾十余字（须唯一命中区间）。' },
    oldText: { type: 'string', description: '短句精确替换的原文片段（须全局唯一；自动容错多余空格与换行）。' },
    newText: { type: 'string', required: true, description: '替换后的新文本（传空字符串可删除目标段落/片段）。' }
  }
})

export function splitEditableParagraphs(text) {
  const parts = String(text || '').split(/(\r?\n(?:[ \t]*\r?\n)*)/)
  const paragraphs = []
  for (let i = 0; i < parts.length; i += 2) {
    paragraphs.push({
      index: paragraphs.length + 1,
      text: parts[i],
      sepAfter: parts[i + 1] ?? ''
    })
  }
  return paragraphs
}

export function joinEditableParagraphs(paragraphs) {
  return paragraphs.map((p, idx) => p.text + (idx < paragraphs.length - 1 ? (p.sepAfter || '\n\n') : '')).join('')
}

export function normalizedFindSpans(haystack, needle) {
  const normChars = []
  const origIndices = []
  for (let i = 0; i < haystack.length; i += 1) {
    const ch = haystack[i]
    if (/\s/.test(ch)) continue
    normChars.push(ch)
    origIndices.push(i)
  }
  const normHay = normChars.join('')
  const normNeedle = String(needle || '').replace(/\s+/g, '')
  if (!normNeedle) return []
  const spans = []
  let from = 0
  while (true) {
    const at = normHay.indexOf(normNeedle, from)
    if (at < 0) break
    const startOrig = origIndices[at]
    const lastNormIdx = at + normNeedle.length - 1
    const endOrig = origIndices[lastNormIdx] + 1
    spans.push({ start: startOrig, end: endOrig })
    from = at + normNeedle.length
  }
  return spans
}

export function readEditableParagraphs(textParts, { query = '', fromParagraph, toParagraph } = {}) {
  const parts = Array.isArray(textParts) ? textParts : [String(textParts || '')]
  const all = []
  for (let partIdx = 0; partIdx < parts.length; partIdx += 1) {
    const paras = splitEditableParagraphs(parts[partIdx])
    for (const p of paras) {
      all.push({ globalIndex: all.length + 1, partIdx, text: p.text })
    }
  }
  const needle = String(query || '').trim().toLowerCase()
  let selected
  if (needle) {
    const matched = new Set()
    all.forEach((p, idx) => {
      if (p.text.toLowerCase().includes(needle)) {
        for (let r = Math.max(0, idx - 1); r <= Math.min(all.length - 1, idx + 1); r += 1) matched.add(r)
      }
    })
    selected = [...matched].sort((a, b) => a - b).map(i => all[i])
  } else {
    const start = Math.max(1, Number(fromParagraph) || 1)
    const defaultEnd = fromParagraph !== undefined ? start + 29 : Math.min(all.length, 40)
    const end = Math.min(all.length, Number(toParagraph) || defaultEnd)
    selected = all.filter(p => p.globalIndex >= start && p.globalIndex <= end)
  }
  const rendered = selected.map(p => `[P${p.globalIndex}] ${p.text}`).join('\n\n')
  return {
    totalParagraphs: all.length,
    returnedCount: selected.length,
    truncated: !needle && selected.length < all.length,
    text: rendered
  }
}

function previewSnippet(text, maxLen = 36) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return '（已删除）'
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean
}

export function applyTextPatches(textParts, replacements, options = {}) {
  const isSingleString = typeof textParts === 'string'
  const next = isSingleString ? [textParts] : textParts.slice()
  const spanBoundaryError = options.spanBoundaryError || '跨越了不可合并的区块边界，请拆分成前后分别修订。'
  const readHint = options.readHint || '请先读取带段号的原文。'

  const paraEntries = []
  const textEntries = []
  for (let i = 0; i < replacements.length; i += 1) {
    const entry = replacements[i]
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `第 ${i + 1} 条替换格式无效。` }
    }
    const isPara = entry.paragraph !== undefined || entry.startParagraph !== undefined || entry.endParagraph !== undefined
    if (isPara) paraEntries.push({ entry, idx: i })
    else textEntries.push({ entry, idx: i })
  }

  const resolvedParas = []
  for (const { entry, idx } of paraEntries) {
    const startP = Number(entry.startParagraph ?? entry.paragraph)
    const endP = Number(entry.endParagraph ?? entry.paragraph ?? startP)
    if (!Number.isSafeInteger(startP) || !Number.isSafeInteger(endP) || startP < 1 || endP < startP) {
      return { ok: false, error: `第 ${idx + 1} 条替换的段号范围无效（startParagraph/endParagraph 须为递增正整数）。` }
    }
    resolvedParas.push({ entry, idx, startP, endP })
  }
  resolvedParas.sort((a, b) => b.startP - a.startP)
  for (let i = 1; i < resolvedParas.length; i += 1) {
    if (resolvedParas[i].endP >= resolvedParas[i - 1].startP) {
      return { ok: false, error: `段号替换范围存在重叠（[P${resolvedParas[i].startP}-P${resolvedParas[i].endP}] 与 [P${resolvedParas[i - 1].startP}-P${resolvedParas[i - 1].endP}]），请合并后重试。` }
    }
  }

  const diffs = []
  let appliedCount = 0

  for (const { entry, idx, startP, endP } of resolvedParas) {
    const newText = typeof entry.newText === 'string' ? entry.newText : ''
    const partParas = next.map(t => splitEditableParagraphs(t))
    let cursor = 0
    const targets = []
    for (let partIdx = 0; partIdx < partParas.length; partIdx += 1) {
      for (let localIdx = 0; localIdx < partParas[partIdx].length; localIdx += 1) {
        cursor += 1
        if (cursor >= startP && cursor <= endP) targets.push({ partIdx, localIdx })
      }
    }
    if (targets.length !== (endP - startP + 1)) {
      return { ok: false, error: `第 ${idx + 1} 条替换的段号超出范围（当前共 ${cursor} 段）。` }
    }
    const distinctParts = new Set(targets.map(t => t.partIdx))
    if (distinctParts.size > 1) {
      return { ok: false, error: `第 ${idx + 1} 条替换${spanBoundaryError}` }
    }
    const partIdx = targets[0].partIdx
    const paras = partParas[partIdx]
    const firstLocal = targets[0].localIdx
    const lastLocal = targets[targets.length - 1].localIdx
    const beforeSlice = paras.slice(firstLocal, lastLocal + 1).map(p => p.text).join('\n')
    if (newText === '') {
      paras.splice(firstLocal, lastLocal - firstLocal + 1)
    } else {
      const sepAfter = paras[lastLocal].sepAfter
      paras.splice(firstLocal, lastLocal - firstLocal + 1, { index: firstLocal + 1, text: newText, sepAfter })
    }
    next[partIdx] = joinEditableParagraphs(paras)
    const label = startP === endP ? `P${startP}` : `P${startP}-P${endP}`
    diffs.push(`[${label}] 「${previewSnippet(beforeSlice)}」→「${previewSnippet(newText)}」`)
    appliedCount += 1
  }

  for (const { entry, idx } of textEntries) {
    const newText = typeof entry.newText === 'string' ? entry.newText : ''
    if (entry.startText !== undefined || entry.endText !== undefined) {
      const startNeedle = typeof entry.startText === 'string' ? entry.startText : ''
      const endNeedle = typeof entry.endText === 'string' ? entry.endText : ''
      if (!startNeedle || !endNeedle) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换需要同时提供非空的 startText 和 endText。` }
      }
      const spans = []
      for (let p = 0; p < next.length; p += 1) {
        let from = 0
        while (true) {
          const s = next[p].indexOf(startNeedle, from)
          if (s < 0) break
          const e = next[p].indexOf(endNeedle, s + startNeedle.length)
          if (e < 0) break
          spans.push({ part: p, start: s, end: e + endNeedle.length })
          from = s + startNeedle.length
        }
      }
      if (spans.length === 0) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换未找到由 startText 到 endText 的区间，${readHint}` }
      }
      if (spans.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换命中了 ${spans.length} 处区间，请加长 startText/endText 或改用段号替换。` }
      }
      const hit = spans[0]
      const beforeSlice = next[hit.part].slice(hit.start, hit.end)
      next[hit.part] = next[hit.part].slice(0, hit.start) + newText + next[hit.part].slice(hit.end)
      diffs.push(`[锚点] 「${previewSnippet(beforeSlice)}」→「${previewSnippet(newText)}」`)
      appliedCount += 1
      continue
    }

    const oldText = typeof entry.oldText === 'string' ? entry.oldText : ''
    if (!oldText) {
      return { ok: false, error: `第 ${idx + 1} 条替换缺少定位条件（请提供 paragraph / startParagraph+endParagraph / startText+endText / oldText 之一）。` }
    }
    const literalHits = []
    for (let p = 0; p < next.length; p += 1) {
      let from = 0
      while (true) {
        const at = next[p].indexOf(oldText, from)
        if (at < 0) break
        literalHits.push({ part: p, start: at, end: at + oldText.length })
        from = at + oldText.length
      }
    }
    let hit = null
    if (literalHits.length === 1) {
      hit = literalHits[0]
    } else if (literalHits.length > 1) {
      return { ok: false, error: `第 ${idx + 1} 条替换命中了 ${literalHits.length} 处，请提供更长上下文或改用段号替换。` }
    } else {
      const normHits = []
      for (let p = 0; p < next.length; p += 1) {
        for (const span of normalizedFindSpans(next[p], oldText)) {
          normHits.push({ part: p, ...span })
        }
      }
      if (normHits.length === 0) {
        return { ok: false, error: `第 ${idx + 1} 条替换未找到匹配片段，${readHint}` }
      }
      if (normHits.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条替换在忽略空白后命中了 ${normHits.length} 处，请提供更长上下文或改用段号替换。` }
      }
      hit = normHits[0]
    }
    const beforeSlice = next[hit.part].slice(hit.start, hit.end)
    next[hit.part] = next[hit.part].slice(0, hit.start) + newText + next[hit.part].slice(hit.end)
    diffs.push(`[片段] 「${previewSnippet(beforeSlice)}」→「${previewSnippet(newText)}」`)
    appliedCount += 1
  }

  return isSingleString
    ? { ok: true, text: next[0], texts: next, appliedCount, diffs }
    : { ok: true, texts: next, appliedCount, diffs }
}

export function formatPatchDiffs(diffs) {
  return Array.isArray(diffs) && diffs.length ? ('\n\n改动对照：\n' + diffs.map(line => '- ' + line).join('\n')) : ''
}
