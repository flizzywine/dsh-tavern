import { defineTool } from '@deepseek-ai/dsh-tools'
import { preserveRuntimeSource, projectAgentContent } from '../domain/runtime-content-projection.js'
import { scriptExcerptText, scriptPassagesText } from '../domain/script-read-text.js'

export function registerScriptTool({
  chatForSession,
  readScript,
  scriptContinuity,
  str,
  tools,
}) {
  const scriptOutput = {
    type: 'object', additionalProperties: false,
    properties: {
      found: { type: 'boolean', required: true },
      message: { type: 'string', required: true },
      title: { type: 'string', required: true },
      totalChunks: { type: 'integer', required: true },
      from: { type: 'integer', required: true },
      to: { type: 'integer', required: true },
      cursor: { type: 'integer', required: true },
      chunks: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            number: { type: 'integer', required: true },
            text: { type: 'string', required: true }
          }
        }
      }
    }
  }
  tools.register(defineTool({
    name: 'tavern_read_script',
    description: '按段号读取剧本原文。',
    parameters: {
      path: { type: 'string', description: '工作台可指定剧本相对路径' },
      position: { type: 'integer', description: '从第几段开始，从 1 编号。例如第 3 段填 3。' },
      limit: { type: 'integer', description: '连续读几段，游玩最多 21 段，工作台最多 6 段' }
    },
    output: {
      schema: scriptOutput,
      render: (_args, value) => [{ type: 'text', text: !value.found ? value.message
        : value.cursor ? scriptPassagesText(value.chunks) : scriptExcerptText(value) }]
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined) return { found: false, message: '尚未选择人物卡。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const mode = chat.mode || 'story'
      if (mode !== 'script' && mode !== 'card') throw new Error('当前模式不能读取剧本')
      if (Object.hasOwn(args, 'query') || Object.hasOwn(args, 'offset') ||
          (args.position !== undefined && (!Number.isSafeInteger(args.position) || args.position < 1))) {
        throw new Error('请用 position 指定从 1 开始的段号，例如第 3 段填 3。')
      }
      const requestedPath = str(args.path).trim()
      const resourcePath = mode === 'card' && requestedPath !== '' ? requestedPath : str(chat.cardPath)
      if (resourcePath === '') return { found: false, message: '当前工作台尚未指定人物卡或剧本。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const script = await readScript(resourcePath)
      if (script === undefined || !Array.isArray(script.chunks) || script.chunks.length === 0) return { found: false, message: '当前人物卡没有绑定剧本。', title: '', totalChunks: 0, from: 0, to: 0, cursor: 0, chunks: [] }
      const windowResult = scriptContinuity.inspect({
        script,
        state: chat.scriptState,
        request: { kind: mode === 'script' ? 'play' : 'read', offset: args.position, limit: args.limit }
      })
      if (windowResult.chunks.length === 0) {
        return {
          found: false,
          message: windowResult.pastEnd === true ? '剧本到这里结束。' : '这份剧本没有可读的正文。',
          title: str(windowResult.title), totalChunks: Number(windowResult.total) || 0,
          from: 0, to: 0, cursor: Number(windowResult.cursor) || 0, chunks: []
        }
      }
      const project = mode === 'card' ? preserveRuntimeSource : projectAgentContent
      return {
        found: true, message: '', title: str(windowResult.title), totalChunks: Number(windowResult.total) || 0,
        from: Number(windowResult.from) || 0, to: Number(windowResult.to) || 0, cursor: Number(windowResult.cursor) || 0,
        chunks: windowResult.chunks.map(function (chunk) {
          const projected = project(chunk.text, { charName: str(chat.cardName), macroState: chat.macroState })
          return { id: str(chunk.id), number: Number(chunk.order) + 1, text: projected.agentText }
        })
      }
    }
  }))
}
