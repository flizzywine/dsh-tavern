import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  applyTextPatches,
  formatPatchDiffs,
  readEditableParagraphs,
  TEXT_PATCH_ITEM_SCHEMA,
} from '../domain/text-patch.js'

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
  return applyTextPatches(textParts, replacements, {
    spanBoundaryError: '跨越了内嵌 HTML/状态栏边界，请拆分成状态栏前后分别修订。',
    readHint: '请先用 action="read" 查看带段号的可编辑原文。'
  })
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
  const observedQueues = new WeakMap()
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
      if (exec?.agent) observedQueues.set(exec.agent, { sessionId: linked.sessionId, queue: resolved })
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
      const observed = exec?.agent && observedQueues.get(exec.agent)
      if (args?.action !== 'append' && observed && observed.sessionId !== linked.sessionId) {
        return { ok: false, text: '关联的游玩对话已变化，请重新查看 Guide 队列后再编辑。' }
      }
      const expectedQueue = args?.action === 'append' ? undefined : observed?.queue ?? await getGuideQueue(linked.sessionId)
      const result = await editGuideQueue(linked.sessionId, args || {}, undefined, { expectedQueue, signal: exec?.signal })
      if (!result.ok) {
        return { ok: false, text: result.error || '更新 Guide 队列失败。' }
      }
      if (exec?.agent) observedQueues.set(exec.agent, { sessionId: linked.sessionId,
        queue: { pending: result.pending, currentTurn: result.currentTurn } })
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
    description: '读取或事后修订关联游玩对话中指定轮次的正文（保留内嵌 HTML/状态栏并同步投影）。修订长正文先用 action="read"（支持 query/分页）取带 [P1] 段号原文，再用 action="edit" 配合 replacements 按段号/锚点/oldText 局部替换；整轮重写用 text。仅讨论时不调用。',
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
        items: TEXT_PATCH_ITEM_SCHEMA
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
        return {
          ok: true,
          text: `已修订第 ${target.turn} 轮正文（${modeSummary}，字数 ${beforeChars} → ${afterChars}），并已同步到关联对局。` + formatPatchDiffs(diffs)
        }
      } catch (error) {
        return { ok: false, text: `修订第 ${target.turn} 轮正文失败：${String(error?.message || error)}` }
      }
    }
  }))
}
