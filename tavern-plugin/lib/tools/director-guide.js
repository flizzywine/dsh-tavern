import { defineTool } from '@deepseek-ai/dsh-tools'

export const WORKBENCH_GUIDE_TOOLS = Object.freeze(['tavern_get_guide', 'tavern_set_guide', 'tavern_edit_play_story'])

function findAssistantMessageIndexForTurn(chat, requestedTurn) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  let inferred = 1
  let latestIndex = -1
  let latestTurn = 0
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (!message || typeof message !== 'object') continue
    if (message.role === 'user') {
      inferred += 1
      continue
    }
    if (message.role !== 'assistant' || message.placeholder) continue
    const turn = Math.max(1, Number(message.turn) || (message.greeting === true ? 1 : inferred))
    if (requestedTurn !== undefined && requestedTurn !== null) {
      if (turn === requestedTurn) return { index, turn }
    }
    if (turn >= latestTurn) {
      latestTurn = turn
      latestIndex = index
    }
  }
  if (requestedTurn !== undefined && requestedTurn !== null) return null
  return latestIndex >= 0 ? { index: latestIndex, turn: latestTurn } : null
}

function splitEditableParagraphs(text) {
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

function joinEditableParagraphs(paragraphs) {
  return paragraphs.map((p, idx) => p.text + (idx < paragraphs.length - 1 ? (p.sepAfter || '\n\n') : '')).join('')
}

function normalizedFindSpans(haystack, needle) {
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

function readEditableParagraphs(textParts, { query = '', fromParagraph, toParagraph } = {}) {
  const all = []
  for (let partIdx = 0; partIdx < textParts.length; partIdx += 1) {
    const paras = splitEditableParagraphs(textParts[partIdx])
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

function previewSnippet(text, maxLen = 60) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return '（已删除）'
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean
}

function applyPlayStoryReplacements(textParts, replacements) {
  const next = textParts.slice()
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

  // Validate and apply paragraph-range edits from bottom to top so earlier edits never shift later [Pn] numbers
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
      return { ok: false, error: `第 ${idx + 1} 条替换的段号超出范围（当前轮次共 ${cursor} 段）。` }
    }
    const distinctParts = new Set(targets.map(t => t.partIdx))
    if (distinctParts.size > 1) {
      return { ok: false, error: `第 ${idx + 1} 条替换跨越了内嵌 HTML/状态栏边界，请拆分成状态栏前后分别修订。` }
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
    diffs.push(`[${label}] 「${previewSnippet(beforeSlice, 36)}」→「${previewSnippet(newText, 36)}」`)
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
        return { ok: false, error: `第 ${idx + 1} 条锚点替换未找到由 startText 到 endText 的区间，请先用 action="read" 查看带段号原文。` }
      }
      if (spans.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条锚点替换命中了 ${spans.length} 处区间，请加长 startText/endText 或改用段号替换。` }
      }
      const hit = spans[0]
      const beforeSlice = next[hit.part].slice(hit.start, hit.end)
      next[hit.part] = next[hit.part].slice(0, hit.start) + newText + next[hit.part].slice(hit.end)
      diffs.push(`[锚点] 「${previewSnippet(beforeSlice, 36)}」→「${previewSnippet(newText, 36)}」`)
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
      return { ok: false, error: `第 ${idx + 1} 条替换在正文中命中了 ${literalHits.length} 处，请提供更长上下文或先用 action="read" 获取段号后按段号替换。` }
    } else {
      const normHits = []
      for (let p = 0; p < next.length; p += 1) {
        for (const span of normalizedFindSpans(next[p], oldText)) {
          normHits.push({ part: p, ...span })
        }
      }
      if (normHits.length === 0) {
        return { ok: false, error: `第 ${idx + 1} 条替换未在目标轮次正文中找到匹配片段，请先用 action="read" 查看带段号的可编辑原文。` }
      }
      if (normHits.length > 1) {
        return { ok: false, error: `第 ${idx + 1} 条替换在忽略空白后命中了 ${normHits.length} 处，请提供更长上下文或改用段号替换。` }
      }
      hit = normHits[0]
    }
    const beforeSlice = next[hit.part].slice(hit.start, hit.end)
    next[hit.part] = next[hit.part].slice(0, hit.start) + newText + next[hit.part].slice(hit.end)
    diffs.push(`[片段] 「${previewSnippet(beforeSlice, 36)}」→「${previewSnippet(newText, 36)}」`)
    appliedCount += 1
  }
  return { ok: true, texts: next, appliedCount, diffs }
}

export function registerDirectorGuideTools({
  chatForSession,
  resolveLinkedPlayChat,
  getGuideQueue,
  editGuideQueue,
  bodyEditor,
  notifyPluginTimeline,
  tools,
}) {
  tools.register(defineTool({
    name: 'tavern_get_guide',
    description: '查看当前工作台关联游玩对话的待用 Guide 队列。传入 1-based position 时只返回对应那一条，不传则返回全部待用项（只读）。',
    parameters: {
      position: {
        type: 'integer',
        description: '可选，要查看的待用 Guide 的 1-based 位置序号；不传则返回全部待用项。'
      }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true }
        }
      },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const editorChat = await chatForSession(sessionId)
      if (!editorChat || (editorChat.mode || 'story') !== 'card') {
        throw new Error('tavern_get_guide 只能在卡片工作台中使用')
      }
      const linked = await resolveLinkedPlayChat(editorChat)
      if (!linked) {
        return { ok: false, text: '当前卡片工作台尚未关联游玩对话。' }
      }
      const resolved = await getGuideQueue(linked.sessionId)
      const pending = resolved.pending || []
      const currentTurn = resolved.currentTurn || 0
      if (args?.position !== undefined && args?.position !== null) {
        const position = Number(args.position)
        if (!pending.length) return { ok: false, text: '当前没有待用的 Guide。' }
        if (!Number.isSafeInteger(position) || position < 1 || position > pending.length) {
          return { ok: false, text: `position 须为 1 至 ${pending.length} 之间的整数。` }
        }
        return {
          ok: true,
          text: JSON.stringify({
            currentTurn,
            pendingCount: pending.length,
            item: { position, turn: currentTurn + position, text: pending[position - 1] }
          }, null, 2)
        }
      }
      return {
        ok: true,
        text: JSON.stringify({
          currentTurn,
          pendingCount: pending.length,
          usedCount: (resolved.used || []).length,
          pending: pending.map((entry, idx) => ({ position: idx + 1, turn: currentTurn + idx + 1, text: entry }))
        }, null, 2)
      }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_set_guide',
    description: '编辑当前工作台关联游玩对话的待用 Guide 队列（1-based 序号数组，与侧边导演共享同一份队列，下一轮正文直接生效）。支持：append（追加到队尾）、insert（在 position 之前插入）、update（修改第 position 条）、remove（删除第 position 条）、replace（整体替换，items: [] 清空）。每条保持简短笼统（1～2 句，只定大致走向或基调，不写台词、分镜和具体描写要求）。',
    parameters: {
      action: {
        type: 'string',
        enum: ['append', 'insert', 'update', 'remove', 'replace'],
        required: true,
        description: '操作类型：append / insert / update / remove / replace。'
      },
      position: {
        type: 'integer',
        description: '1-based 位置序号。insert 时可为 1 至 现有条数+1；update 和 remove 时须为 1 至 现有条数。'
      },
      text: {
        type: 'string',
        description: 'update 时的单条新内容（1～2 句概括该轮大致方向与基调）。'
      },
      items: {
        type: 'array',
        items: { type: 'string' },
        description: 'append、insert 或 replace 时的 Guide 条目列表。'
      }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true }
        }
      },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const editorChat = await chatForSession(sessionId)
      if (!editorChat || (editorChat.mode || 'story') !== 'card') {
        throw new Error('tavern_set_guide 只能在卡片工作台中使用')
      }
      const linked = await resolveLinkedPlayChat(editorChat)
      if (!linked) {
        return { ok: false, text: '当前卡片工作台尚未关联游玩对话。' }
      }
      const result = await editGuideQueue(linked.sessionId, args || {})
      if (!result.ok) {
        return { ok: false, text: result.error || '更新 Guide 队列失败。' }
      }
      return {
        ok: true,
        text: JSON.stringify({
          summary: result.summary,
          currentTurn: result.currentTurn,
          pendingCount: result.pending.length,
          queue: result.pending.map((entry, idx) => ({ position: idx + 1, turn: result.currentTurn + idx + 1, text: entry }))
        }, null, 2)
      }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_edit_play_story',
    description: '读取或事后修订当前工作台关联游玩对话中某一轮的可编辑正文（自动保留内嵌 HTML/状态栏并同步投影与会话）。修订长正文时建议先用 action="read"（可传 query 按关键词定位，或 fromParagraph/toParagraph 分页）查看带 [P1][P2]… 段号的同源原文，再用 action="edit" 配合 replacements 做局部修订：支持按段号（paragraph 或 startParagraph+endParagraph，改长段零抄写误差）、首尾锚点（startText+endText）、或短句替换（oldText，支持唯一空白容错）；整轮重写才用 text。只讨论时不擅自修订，等玩家明确要求或确认后再调用。',
    parameters: {
      action: {
        type: 'string',
        enum: ['read', 'edit'],
        description: '操作类型：read 读取带 [P1][P2]… 段号的可编辑原文；edit 写入修订。省略时按是否提供 replacements/text 自动判断。'
      },
      turn: {
        type: 'integer',
        description: '目标剧情轮次（1-based）；省略时默认最新一轮。'
      },
      query: {
        type: 'string',
        description: 'action="read" 可选：按关键词定位匹配段落及前后各 1 段。'
      },
      fromParagraph: {
        type: 'integer',
        description: 'action="read" 可选：起始段号（1-based）。'
      },
      toParagraph: {
        type: 'integer',
        description: 'action="read" 可选：结束段号（1-based）。'
      },
      replacements: {
        type: 'array',
        description: 'action="edit" 局部替换列表（推荐），每项用以下方式之一精准定位并替换为 newText：1) paragraph 或 startParagraph+endParagraph（按段号）；2) startText+endText（首尾锚点区间）；3) oldText（唯一片段，支持空白/换行容错）。与 text 二选一。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            paragraph: { type: 'integer', description: '按单个段号替换（1-based，对应 read 返回的 [Pn]）。' },
            startParagraph: { type: 'integer', description: '按段号范围替换的起始段号（1-based）。' },
            endParagraph: { type: 'integer', description: '按段号范围替换的结束段号（1-based）。' },
            startText: { type: 'string', description: '首尾锚点替换的开头十余字（须唯一命中区间）。' },
            endText: { type: 'string', description: '首尾锚点替换的结尾十余字（须唯一命中区间）。' },
            oldText: { type: 'string', description: '短句精确替换的原文片段（须全局唯一；自动容错多余空格与换行）。' },
            newText: { type: 'string', required: true, description: '替换后的新文本（传空字符串可删除目标段落/片段）。' }
          }
        }
      },
      text: {
        type: 'string',
        description: 'action="edit" 整轮重写后的完整正文文本。与 replacements 二选一。'
      }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true }
        }
      },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    isConcurrencySafe: ({ action, replacements, text } = {}) => action === 'read' || (action !== 'edit' && !replacements && !text),
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const editorChat = await chatForSession(sessionId)
      if (!editorChat || (editorChat.mode || 'story') !== 'card') {
        throw new Error('tavern_edit_play_story 只能在卡片工作台中使用')
      }
      if (!bodyEditor || typeof bodyEditor.read !== 'function' || typeof bodyEditor.save !== 'function') {
        return { ok: false, text: '当前版本不支持正文修订。' }
      }
      const linked = await resolveLinkedPlayChat(editorChat)
      if (!linked) {
        return { ok: false, text: '当前卡片工作台尚未关联游玩对话。' }
      }
      const hasReplacements = Array.isArray(args?.replacements) && args.replacements.length > 0
      const hasFullText = typeof args?.text === 'string' && args.text.trim() !== ''
      const action = args?.action === 'read' || args?.action === 'edit'
        ? args.action
        : (hasReplacements || hasFullText ? 'edit' : 'read')
      const requestedTurn = args?.turn !== undefined && args?.turn !== null ? Number(args.turn) : undefined
      if (requestedTurn !== undefined && (!Number.isSafeInteger(requestedTurn) || requestedTurn < 1)) {
        return { ok: false, text: 'turn 必须是大于 0 的整数。' }
      }
      const target = findAssistantMessageIndexForTurn(linked, requestedTurn)
      if (!target) {
        return { ok: false, text: requestedTurn ? `关联对局中不存在第 ${requestedTurn} 轮可修订正文。` : '关联对局尚无可修订正文。' }
      }
      try {
        const revision = Math.max(0, Number(linked._storageRevision) || 0)
        const edit = await bodyEditor.read(linked.sessionId, { messageIndex: target.index, revision })
        const textParts = (edit.parts || []).filter(part => part && part.kind === 'text').map(part => String(part.text || ''))
        if (!textParts.length) {
          return { ok: false, text: `第 ${target.turn} 轮没有可编辑的正文段落。` }
        }
        if (action === 'read') {
          const read = readEditableParagraphs(textParts, {
            query: args?.query,
            fromParagraph: args?.fromParagraph,
            toParagraph: args?.toParagraph
          })
          if (!read.returnedCount) {
            return { ok: true, text: `第 ${target.turn} 轮共 ${read.totalParagraphs} 段，未找到匹配「${String(args?.query || '').trim()}」的段落。` }
          }
          const header = `第 ${target.turn} 轮可编辑正文（共 ${read.totalParagraphs} 段，当前返回 ${read.returnedCount} 段${read.truncated ? '；可用 fromParagraph/toParagraph 或 query 继续查看' : ''}）：`
          return { ok: true, text: header + '\n\n' + read.text }
        }
        if (Number(hasReplacements) + Number(hasFullText) !== 1) {
          return { ok: false, text: 'action="edit" 必须提供 replacements（局部替换）或 text（整轮重写）二者之一。' }
        }
        const beforeChars = textParts.reduce((sum, item) => sum + item.length, 0)
        let nextTexts
        let modeSummary
        let diffs = []
        if (hasReplacements) {
          const applied = applyPlayStoryReplacements(textParts, args.replacements)
          if (!applied.ok) return { ok: false, text: applied.error }
          nextTexts = applied.texts
          modeSummary = `局部修订 ${applied.appliedCount} 处`
          diffs = applied.diffs || []
        } else {
          if (textParts.length > 1) {
            return { ok: false, text: `第 ${target.turn} 轮正文中间包含嵌入式 HTML/状态块（共 ${textParts.length} 段正文），为避免破坏排版，请改用 replacements 按段号或片段局部修订。` }
          }
          nextTexts = [args.text]
          modeSummary = '整轮重写'
        }
        if (nextTexts.every((item, idx) => item === textParts[idx])) {
          return { ok: true, text: `第 ${target.turn} 轮正文与原文一致，未产生改动。` }
        }
        const result = await bodyEditor.save(linked.sessionId, {
          messageIndex: edit.messageIndex,
          revision: edit.revision ?? revision,
          ...(edit.messageUid ? { messageUid: edit.messageUid } : {}),
          token: edit.token,
          texts: nextTexts
        })
        if (result?.queued === true) {
          return { ok: true, text: `关联对局正在生成中，第 ${target.turn} 轮修订（${modeSummary}）已加入队列，将在本轮生成结束后自动应用。` }
        }
        if (typeof notifyPluginTimeline === 'function') {
          notifyPluginTimeline(linked.sessionId, 'edit', { turn: target.turn })
        }
        const afterChars = nextTexts.reduce((sum, item) => sum + item.length, 0)
        const diffLines = diffs.length ? ('\n\n改动对照：\n' + diffs.map(line => '- ' + line).join('\n')) : ''
        return {
          ok: true,
          text: `已修订第 ${target.turn} 轮正文（${modeSummary}，字数 ${beforeChars} → ${afterChars}），并已同步到关联对局。` + diffLines
        }
      } catch (error) {
        return { ok: false, text: `修订第 ${target.turn} 轮正文失败：${String(error?.message || error)}` }
      }
    }
  }))
}
