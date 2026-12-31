import { defineTool } from '@deepseek-ai/dsh-tools'
import { auditWidgetHtml } from '../paper-theater/widget-prompt.js'

function formatAudit(audit) {
  if (!audit) return '未执行体检'
  const lines = [`体检结果：${audit.ok ? '通过' : '存在需修复问题'}（${(audit.bytes / 1024).toFixed(1)} KiB）`]
  for (const c of audit.checks || []) {
    if (c.ok && c.level === 'info') continue
    const tag = c.ok ? '✓' : (c.level === 'error' ? '✗' : '!')
    lines.push(`${tag} [${c.level}] ${c.message}`)
  }
  return lines.join('\n')
}

export function registerPaperWidgetTools({ chatForSession, paperTheater, str, tools }) {
  async function assertCardMode(exec) {
    const chat = await chatForSession(exec?.agent?.session?.id || '')
    if (!chat || chat.mode !== 'card') throw new Error('纸上剧场小组件工具只能在卡片工作台中使用')
    return chat
  }

  tools.register(defineTool({
    name: 'tavern_paper_widget',
    description: '仅卡片模式（paper-widget Skill）：管理纸上剧场全局物理互动小组件库。支持 list（列出摘要）、get（读取详情与 HTML）、audit（静态体检 HTML）、generate_texture（调用 DSHT 配图渠道生成干净平面纹理并可选写入指定槽位）、save（新建或更新小组件并生成版本快照）。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['list', 'get', 'save', 'audit', 'generate_texture'],
        description: '操作类型'
      },
      id: { type: 'string', description: '小组件 ID（get/更新 save/generate_texture 绑定槽位时使用）' },
      html: { type: 'string', description: 'audit 时要体检的完整单文件 HTML' },
      summary: { type: 'string', description: 'save 时的版本变更说明' },
      widget: {
        type: 'json',
        description: 'save 时的小组件对象：包含 name, trigger, aliases, note, morph, interaction, fieldNames, minFields, sample, skinPresets, defaultSkin, defaultEmblem, labels, textureSlots, sampleTheme, html'
      },
      slotKey: { type: 'string', description: 'generate_texture 目标纹理槽位键名（如 body / face / emblem）' },
      texturePrompt: { type: 'string', description: '描述单张无字底图或独立部件的材质、构图、固定装饰和排字留白，勿传剧情文字。透明部件用 background=transparent' },
      width: { type: 'integer', description: 'generate_texture 图片宽度（默认 768）' },
      height: { type: 'integer', description: 'generate_texture 图片高度（默认 768）' },
      background: { type: 'string', enum: ['auto', 'opaque', 'transparent'], description: 'generate_texture 背景模式（默认 opaque）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: value?.message || JSON.stringify(value) }]
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await assertCardMode(exec)
      const action = str(args?.action).trim()
      const store = paperTheater?.widgetStore
      if (!store) throw new Error('纸上剧场小组件服务尚未就绪')

      if (action === 'list') {
        const items = await store.list()
        const lines = items.length
          ? items.map(i => `- ${i.name}（id: ${i.id}，触发词: ${i.trigger}，v${i.version}，${i.hasHtml ? (i.auditOk ? '已通过体检' : '待修复') : '草稿无 HTML'}）`)
          : ['全局小组件库为空']
        return { items, message: `共 ${items.length} 个自定义小组件：\n${lines.join('\n')}` }
      }

      if (action === 'get') {
        const id = str(args?.id).trim()
        if (!id) throw new Error('get 操作需要提供 id')
        const widget = await store.get(id)
        if (!widget) throw new Error('找不到小组件：' + id)
        const audit = auditWidgetHtml(widget.html || '', widget)
        return {
          widget,
          audit,
          message: `已读取小组件「${widget.name}」（id: ${widget.id}，v${widget.version}，触发词: ${widget.trigger}）\n${formatAudit(audit)}`
        }
      }

      if (action === 'audit') {
        const html = str(args?.html)
        const audit = auditWidgetHtml(html)
        return { audit, message: formatAudit(audit) }
      }

      if (action === 'generate_texture') {
        if (!paperTheater?.generateWidgetTexture) throw new Error('当前环境未配置生图渠道')
        const prompt = str(args?.texturePrompt).trim()
        if (!prompt) throw new Error('generate_texture 需要提供 texturePrompt')
        const slotKey = str(args?.slotKey).trim() || 'body'
        const generated = await paperTheater.generateWidgetTexture({
          prompt,
          width: args?.width,
          height: args?.height,
          background: args?.background || 'opaque',
          slotKey
        })
        const targetId = str(args?.id).trim()
        if (targetId) {
          const existing = await store.get(targetId)
          if (!existing) throw new Error('找不到目标小组件：' + targetId)
          const slots = Array.isArray(existing.textureSlots) ? existing.textureSlots.map(s => ({ ...s })) : []
          const idx = slots.findIndex(s => s.key === slotKey)
          if (idx >= 0) slots[idx].upload = generated.base64
          else slots.push({ key: slotKey, label: slotKey, description: '', upload: generated.base64 })
          const saved = await store.save({ ...existing, textureSlots: slots }, { summary: `生成纹理槽位 ${slotKey}` })
          return {
            id: saved.widget.id,
            slotKey,
            width: generated.width,
            height: generated.height,
            mime: generated.mime,
            version: saved.widget.version,
            message: `已为「${saved.widget.name}」的纹理槽位 ${slotKey} 生成并保存图片（${generated.width}×${generated.height}，${generated.mime}）。`
          }
        }
        return {
          slotKey,
          width: generated.width,
          height: generated.height,
          mime: generated.mime,
          base64Length: generated.base64.length,
          message: `已生成槽位 ${slotKey} 的平面纹理（${generated.width}×${generated.height}，${generated.mime}）。如需直接写入某小组件，请传入该小组件的 id 重新调用 generate_texture。`
        }
      }

      if (action === 'save') {
        const input = args?.widget && typeof args.widget === 'object' ? { ...args.widget } : null
        if (!input) throw new Error('save 操作需要提供 widget 对象')
        const explicitId = str(args?.id).trim()
        if (explicitId && !input.id) input.id = explicitId
        const summary = str(args?.summary).trim() || '卡片工作台保存'
        const result = await store.save(input, { summary })
        const auditMsg = formatAudit(result.audit)
        return {
          id: result.widget.id,
          name: result.widget.name,
          trigger: result.widget.trigger,
          version: result.widget.version,
          audit: result.audit,
          message: `已保存小组件「${result.widget.name}」（id: ${result.widget.id}，触发词: ${result.widget.trigger}，v${result.widget.version}）。\n${auditMsg}`
        }
      }

      throw new Error('未知 action：' + action)
    }
  }))
}
