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

function applyPlayStoryReplacements(textParts, replacements) {
  const next = textParts.slice()
  let appliedCount = 0
  for (let i = 0; i < replacements.length; i += 1) {
    const entry = replacements[i]
    const oldText = typeof entry?.oldText === 'string' ? entry.oldText : ''
    const newText = typeof entry?.newText === 'string' ? entry.newText : ''
    if (!oldText) {
      return { ok: false, error: `第 ${i + 1} 条替换的 oldText 不能为空。` }
    }
    const hits = []
    for (let p = 0; p < next.length; p += 1) {
      let from = 0
      while (true) {
        const at = next[p].indexOf(oldText, from)
        if (at < 0) break
        hits.push({ part: p, at })
        from = at + oldText.length
      }
    }
    if (hits.length === 0) {
      return { ok: false, error: `第 ${i + 1} 条替换未在目标轮次正文中找到匹配片段，请先用 tavern_recall_history（radius=0）核对原文后再修订。` }
    }
    if (hits.length > 1) {
      return { ok: false, error: `第 ${i + 1} 条替换在正文中命中了 ${hits.length} 处，请提供更长的上下文使 oldText 唯一匹配。` }
    }
    const hit = hits[0]
    next[hit.part] = next[hit.part].slice(0, hit.at) + newText + next[hit.part].slice(hit.at + oldText.length)
    appliedCount += 1
  }
  return { ok: true, texts: next, appliedCount }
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
    description: '事后修订当前工作台关联游玩对话中某一轮的正文（像修订小说稿一样，自动保留内置 HTML/状态栏结构并同步正文投影与会话记录）。支持两种模式二选一：1) replacements 局部精确替换（推荐，只改需要润色/纠偏的片段，省篇幅且不误伤其他段落）；2) text 整轮重写。只讨论时不擅自修订，等玩家明确要求或确认后再调用。',
    parameters: {
      turn: {
        type: 'integer',
        description: '要修订的剧情轮次（1-based）；省略时默认修订最新一轮。'
      },
      replacements: {
        type: 'array',
        description: '局部精确替换列表，每项含 oldText（原文中唯一出现的片段）和 newText（替换后的文本）。与 text 二选一。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            oldText: { type: 'string', required: true, description: '原文中要替换的精确片段（须在目标轮次正文中唯一匹配）。' },
            newText: { type: 'string', required: true, description: '替换后的新文本（可为空字符串以删除该片段）。' }
          }
        }
      },
      text: {
        type: 'string',
        description: '整轮重写后的完整正文文本。与 replacements 二选一。'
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
      if (Number(hasReplacements) + Number(hasFullText) !== 1) {
        return { ok: false, text: '请提供 replacements（局部精确替换）或 text（整轮重写）二者之一。' }
      }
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
        const beforeChars = textParts.reduce((sum, item) => sum + item.length, 0)
        let nextTexts
        let modeSummary
        if (hasReplacements) {
          const applied = applyPlayStoryReplacements(textParts, args.replacements)
          if (!applied.ok) return { ok: false, text: applied.error }
          nextTexts = applied.texts
          modeSummary = `局部修订 ${applied.appliedCount} 处`
        } else {
          if (textParts.length > 1) {
            return { ok: false, text: `第 ${target.turn} 轮正文中间包含嵌入式 HTML/状态块（共 ${textParts.length} 段正文），为避免破坏排版，请改用 replacements 做局部修订。` }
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
        return {
          ok: true,
          text: `已修订第 ${target.turn} 轮正文（${modeSummary}，字数 ${beforeChars} → ${afterChars}），并已同步到关联对局。`
        }
      } catch (error) {
        return { ok: false, text: `修订第 ${target.turn} 轮正文失败：${String(error?.message || error)}` }
      }
    }
  }))
}
