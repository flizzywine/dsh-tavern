import { defineTool } from '@deepseek-ai/dsh-tools'

export const WORKBENCH_GUIDE_TOOLS = Object.freeze(['tavern_get_guide', 'tavern_set_guide'])

export function registerDirectorGuideTools({
  chatForSession,
  resolveLinkedPlayChat,
  getGuideQueue,
  editGuideQueue,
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
}
