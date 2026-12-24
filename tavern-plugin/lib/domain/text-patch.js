export const TEXT_PATCH_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    paragraph: { type: 'integer', description: '按单个段号替换（1-based，对应带 [Pn] 段号的读取结果）。' },
    startParagraph: { type: 'integer', description: '按段号范围替换的起始段号（1-based）。' },
    endParagraph: { type: 'integer', description: '按段号范围替换的结束段号（1-based）。' },
    insertAfterParagraph: { type: 'integer', description: '在指定段号之后插入新段落（0 表示插到最开头，填末段号表示追加到末尾），不覆盖已有段落。' },
    startText: { type: 'string', description: '首尾锚点替换的开头十余字（须全局唯一）。' },
    endText: { type: 'string', description: '首尾锚点替换的结尾十余字（须在 startText 之后唯一命中）。' },
    oldText: { type: 'string', description: '短句精确替换的原文片段（须全局唯一；自动容错中文侧多余空格与换行，保护英文词边界）。' },
    newText: { type: 'string', required: true, description: '替换或插入的新文本（替换模式下传空字符串可删除目标段落/片段）。' }
  }
})

export function parseEditableParagraphs(text) {
  const raw = String(text || '')
  if (!raw.trim()) {
    return { leadingSep: raw, paragraphs: [], trailingSep: '' }
  }
  const leadMatch = raw.match(/^(?:[ \t]*\r?\n)+/)
  const leadingSep = leadMatch ? leadMatch[0] : ''
  const afterLead = raw.slice(leadingSep.length)
  const trailMatch = afterLead.match(/(?:\r?\n[ \t]*)+$/)
  const trailingSep = trailMatch ? trailMatch[0] : ''
  const core = trailingSep ? afterLead.slice(0, afterLead.length - trailingSep.length) : afterLead
  const parts = core.split(/(\r?\n(?:[ \t]*\r?\n)*)/)
  const paragraphs = []
  for (let i = 0; i < parts.length; i += 2) {
    paragraphs.push({
      index: paragraphs.length + 1,
      text: parts[i],
      sepAfter: parts[i + 1] ?? ''
    })
  }
  return { leadingSep, paragraphs, trailingSep }
}

export function splitEditableParagraphs(text) {
  return parseEditableParagraphs(text).paragraphs
}

export function joinEditableParagraphs(parsed) {
  const { leadingSep = '', paragraphs = [], trailingSep = '' } = Array.isArray(parsed)
    ? { leadingSep: '', paragraphs: parsed, trailingSep: '' }
    : (parsed || {})
  if (!paragraphs.length) return leadingSep + trailingSep
  const body = paragraphs
    .map((p, idx) => p.text + (idx < paragraphs.length - 1 ? (p.sepAfter || '\n\n') : ''))
    .join('')
  return leadingSep + body + trailingSep
}

function isAsciiWordChar(ch) {
  return Boolean(ch) && /^[A-Za-z0-9_]$/.test(ch)
}

function normalizeWithOrigMap(text) {
  const normChars = []
  const origIndices = []
  const s = String(text || '')
  let i = 0
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      const spaceStart = i
      while (i < s.length && /\s/.test(s[i])) i += 1
      const prev = normChars.length > 0 ? normChars[normChars.length - 1] : ''
      const next = i < s.length ? s[i] : ''
      if (isAsciiWordChar(prev) && isAsciiWordChar(next)) {
        normChars.push(' ')
        origIndices.push(spaceStart)
      }
      continue
    }
    normChars.push(s[i])
    origIndices.push(i)
    i += 1
  }
  return { norm: normChars.join(''), origIndices }
}

export function normalizedFindSpans(haystack, needle) {
  const hay = normalizeWithOrigMap(haystack)
  const ndl = normalizeWithOrigMap(needle).norm
  if (!ndl) return []
  const spans = []
  let from = 0
  while (true) {
    const at = hay.norm.indexOf(ndl, from)
    if (at < 0) break
    const startOrig = hay.origIndices[at]
    const lastNormIdx = at + ndl.length - 1
    const endOrig = hay.origIndices[lastNormIdx] + 1
    spans.push({ start: startOrig, end: endOrig })
    from = at + ndl.length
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

function countTotalParagraphs(parts) {
  return parts.reduce((sum, part) => sum + splitEditableParagraphs(part).length, 0)
}

export function applyTextPatches(textParts, replacements, options = {}) {
  const isSingleString = typeof textParts === 'string'
  const next = isSingleString ? [textParts] : textParts.slice()
  const spanBoundaryError = options.spanBoundaryError || '跨越了不可合并的区块边界，请拆分成前后分别修订。'
  const readHint = options.readHint || '请先读取带段号的原文。'
  const totalBefore = countTotalParagraphs(next)

  const paraOps = []
  const textEntries = []
  for (let i = 0; i < replacements.length; i += 1) {
    const entry = replacements[i]
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `第 ${i + 1} 条替换格式无效。` }
    }
    const isInsert = entry.insertAfterParagraph !== undefined
    const isReplacePara = entry.paragraph !== undefined || entry.startParagraph !== undefined || entry.endParagraph !== undefined
    if (isInsert && isReplacePara) {
      return { ok: false, error: `第 ${i + 1} 条操作不能同时指定 insertAfterParagraph 与 paragraph/startParagraph。` }
    }
    if (isInsert) {
      const afterP = Number(entry.insertAfterParagraph)
      if (!Number.isSafeInteger(afterP) || afterP < 0) {
        return { ok: false, error: `第 ${i + 1} 条插入的 insertAfterParagraph 须为 >= 0 的整数。` }
      }
      if (typeof entry.newText !== 'string' || !entry.newText.trim()) {
        return { ok: false, error: `第 ${i + 1} 条插入的 newText 不能为空。` }
      }
      paraOps.push({ kind: 'insert', entry, idx: i, sortKey: afterP, afterP })
    } else if (isReplacePara) {
      const startP = Number(entry.startParagraph ?? entry.paragraph)
      const endP = Number(entry.endParagraph ?? entry.paragraph ?? startP)
      if (!Number.isSafeInteger(startP) || !Number.isSafeInteger(endP) || startP < 1 || endP < startP) {
        return { ok: false, error: `第 ${i + 1} 条替换的段号范围无效（startParagraph/endParagraph 须为递增正整数）。` }
      }
      paraOps.push({ kind: 'replace', entry, idx: i, sortKey: startP, startP, endP })
    } else {
      textEntries.push({ entry, idx: i })
    }
  }

  // Sort paragraph operations descending (inserts after the same paragraph run before replacing that paragraph)
  paraOps.sort((a, b) => b.sortKey - a.sortKey || (a.kind === 'insert' ? -1 : 1))
  const replaceOpsOnly = paraOps.filter(op => op.kind === 'replace')
  for (let i = 1; i < replaceOpsOnly.length; i += 1) {
    if (replaceOpsOnly[i].endP >= replaceOpsOnly[i - 1].startP) {
      return { ok: false, error: `段号替换范围存在重叠（[P${replaceOpsOnly[i].startP}-P${replaceOpsOnly[i].endP}] 与 [P${replaceOpsOnly[i - 1].startP}-P${replaceOpsOnly[i - 1].endP}]），请合并后重试。` }
    }
  }

  const diffs = []
  let appliedCount = 0

  for (const op of paraOps) {
    const parsedParts = next.map(t => parseEditableParagraphs(t))
    if (op.kind === 'insert') {
      const newText = op.entry.newText
      if (op.afterP === 0) {
        const parsed = parsedParts[0]
        const sep = parsed.paragraphs[0]?.sepAfter || '\n\n'
        parsed.paragraphs.unshift({ index: 1, text: newText, sepAfter: sep })
        next[0] = joinEditableParagraphs(parsed)
        diffs.push(`[插于开头] +「${previewSnippet(newText)}」`)
        appliedCount += 1
        continue
      }
      let cursor = 0
      let located = null
      for (let partIdx = 0; partIdx < parsedParts.length; partIdx += 1) {
        const paras = parsedParts[partIdx].paragraphs
        for (let localIdx = 0; localIdx < paras.length; localIdx += 1) {
          cursor += 1
          if (cursor === op.afterP) { located = { partIdx, localIdx }; break }
        }
        if (located) break
      }
      if (!located) {
        return { ok: false, error: `第 ${op.idx + 1} 条插入的 insertAfterParagraph=${op.afterP} 超出范围（当前共 ${cursor} 段）。` }
      }
      const parsed = parsedParts[located.partIdx]
      const paras = parsed.paragraphs
      const prevSep = paras[located.localIdx].sepAfter || (located.localIdx > 0 ? paras[located.localIdx - 1].sepAfter : '') || '\n\n'
      const nextSep = paras[located.localIdx].sepAfter
      paras[located.localIdx].sepAfter = prevSep
      paras.splice(located.localIdx + 1, 0, { index: located.localIdx + 2, text: newText, sepAfter: nextSep })
      next[located.partIdx] = joinEditableParagraphs(parsed)
      diffs.push(`[插于 P${op.afterP} 后] +「${previewSnippet(newText)}」`)
      appliedCount += 1
      continue
    }

    const { entry, idx, startP, endP } = op
    const newText = typeof entry.newText === 'string' ? entry.newText : ''
    let cursor = 0
    const targets = []
    for (let partIdx = 0; partIdx < parsedParts.length; partIdx += 1) {
      const paras = parsedParts[partIdx].paragraphs
      for (let localIdx = 0; localIdx < paras.length; localIdx += 1) {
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
    const parsed = parsedParts[partIdx]
    const paras = parsed.paragraphs
    const firstLocal = targets[0].localIdx
    const lastLocal = targets[targets.length - 1].localIdx
    const beforeSlice = paras.slice(firstLocal, lastLocal + 1).map(p => p.text).join('\n')
    if (newText === '') {
      paras.splice(firstLocal, lastLocal - firstLocal + 1)
    } else {
      const sepAfter = paras[lastLocal].sepAfter
      paras.splice(firstLocal, lastLocal - firstLocal + 1, { index: firstLocal + 1, text: newText, sepAfter })
    }
    next[partIdx] = joinEditableParagraphs(parsed)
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
      const startHits = []
      for (let p = 0; p < next.length; p += 1) {
        let from = 0
        while (true) {
          const s = next[p].indexOf(startNeedle, from)
          if (s < 0) break
          startHits.push({ part: p, start: s })
          from = s + startNeedle.length
        }
      }
      if (startHits.length === 0) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换未找到 startText，${readHint}` }
      }
      if (startHits.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换的 startText 命中了 ${startHits.length} 处，请加长 startText 或改用段号替换。` }
      }
      const { part, start } = startHits[0]
      const endHits = []
      let endFrom = start + startNeedle.length
      while (true) {
        const e = next[part].indexOf(endNeedle, endFrom)
        if (e < 0) break
        endHits.push(e + endNeedle.length)
        endFrom = e + endNeedle.length
      }
      if (endHits.length === 0) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换未在 startText 之后找到 endText，${readHint}` }
      }
      if (endHits.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换在 startText 之后命中了 ${endHits.length} 处 endText（存在歧义），请加长 endText 或改用段号替换。` }
      }
      const end = endHits[0]
      const beforeSlice = next[part].slice(start, end)
      next[part] = next[part].slice(0, start) + newText + next[part].slice(end)
      diffs.push(`[锚点] 「${previewSnippet(beforeSlice)}」→「${previewSnippet(newText)}」`)
      appliedCount += 1
      continue
    }

    const oldText = typeof entry.oldText === 'string' ? entry.oldText : ''
    if (!oldText) {
      return { ok: false, error: `第 ${idx + 1} 条替换缺少定位条件（请提供 paragraph / startParagraph+endParagraph / insertAfterParagraph / startText+endText / oldText 之一）。` }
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

  const totalAfter = countTotalParagraphs(next)
  if (totalAfter !== totalBefore) {
    diffs.push(`注意：总段数已从 ${totalBefore} 段变为 ${totalAfter} 段，后续若继续按段号修订请先重新 read 获取最新段号。`)
  }

  return isSingleString
    ? { ok: true, text: next[0], texts: next, appliedCount, diffs, totalParagraphsBefore: totalBefore, totalParagraphsAfter: totalAfter }
    : { ok: true, texts: next, appliedCount, diffs, totalParagraphsBefore: totalBefore, totalParagraphsAfter: totalAfter }
}

export function formatPatchDiffs(diffs) {
  return Array.isArray(diffs) && diffs.length ? ('\n\n改动对照：\n' + diffs.map(line => '- ' + line).join('\n')) : ''
}
