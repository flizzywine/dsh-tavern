import { defineTool } from '@deepseek-ai/dsh-tools'
import { normalizeResourcePath } from '../domain/file-resources.js'

export function registerPresetTools({
  chatForSession,
  presetEditor,
  tools,
}) {
  tools.register(defineTool({
    name: 'tavern_preset',
    description: '在卡片工作台读取或修改预设（presets/...）的原始工作 JSON。action="read" 按 JSON Pointer 分段读取；action="update" 按 JSON Pointer 提交最小修改并校验。目标预设只用于编辑，不会应用或运行到当前 Agent。',
    parameters: {
      action: { type: 'string', enum: ['read', 'update'], required: true },
      path: { type: 'string', required: true, description: 'presets/... 相对路径' },
      pointer: { type: 'string', description: 'read 用：JSON Pointer，例如 /prompts/0；省略时读取根节点' },
      offset: { type: 'integer', description: 'read 用：可选的 1 起始字符位置' },
      limit: { type: 'integer', description: 'read 用：本次最多读取字符数，默认 6000，最大 12000' },
      operations: {
        type: 'array',
        description: 'update 必填：JSON Pointer 修改列表',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['set', 'delete'] },
            path: { type: 'string', required: true, description: 'JSON Pointer，例如 /prompts/0/content' },
            value: { type: 'json', description: 'set 操作的新值；delete 时省略' }
          }
        }
      }
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    isConcurrencySafe: ({ action } = {}) => action === 'read',
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      const action = String(args?.action || '').trim()
      if (action === 'read') {
        if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('预设只能在卡片工作台中读取')
        const normalized = normalizeResourcePath(args.path, 'preset')
        const value = await presetEditor.read(normalized, args)
        return { text: '预设 ' + value.path + ' · ' + (value.pointer || '/') + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }
      }
      if (action !== 'update') throw new Error('不支持的预设操作：' + action)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('预设只能在卡片工作台中修改')
      const normalized = normalizeResourcePath(args.path, 'preset')
      const value = await presetEditor.update(normalized, args.operations)
      return { text: '预设已修改并通过 JSON 校验；变更 ' + value.changed.length + ' 个路径。目标预设仍未应用。' + (value.warning ? '\n诊断：' + value.warning : '') }
    }
  }))
}
