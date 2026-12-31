// 独立纸上剧场插件服务端入口。
import { createTransport } from './transport.js'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditWidgetHtml } from '../../../../lib/paper-theater/widget-prompt.js'
import { PAPER_PACK_LIMITS } from '../../../../lib/paper-theater/pack.js'
import { createPluginDataAdapter } from './store.js'
import { createStandalonePaperTheater } from './service.js'

export const name = 'dsh-tavern-paper-theater'
export const inject = ['tavern']
export const PLUGIN_VERSION = '0.1.0'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS_DIR = path.join(PLUGIN_ROOT, 'assets')
const SKILLS_DIR = path.join(PLUGIN_ROOT, 'skills')
const MUTATING_OPS = new Set([
  'save',
  'applyImport',
  'widgetSave',
  'widgetRestoreVersion',
  'widgetDelete'
])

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

async function readBuiltinAssetSafe(relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '')
  if (!clean || clean.includes('..') || clean.includes('\\')) return null
  const resolved = path.resolve(ASSETS_DIR, clean)
  if (!resolved.startsWith(ASSETS_DIR + path.sep)) return null
  return await readFile(resolved).catch(() => null)
}

export function apply(ctx) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern !== 'object') return

  const disposers = []
  const keep = fn => {
    if (typeof fn === 'function') disposers.push(fn)
    return fn
  }

  const store = createPluginDataAdapter(tavern)
  const paper = createStandalonePaperTheater({
    store,
    cardFor: async sessionId => {
      if (!sessionId || typeof tavern.getGameCardId !== 'function') return ''
      return String((await tavern.getGameCardId({ gameId: sessionId })) || '')
    },
    cardInfoFor: async sessionId => {
      if (!sessionId || typeof tavern.getCard !== 'function') return null
      return await tavern.getCard({ gameId: sessionId })
    },
    generateImage: typeof tavern.generateImage === 'function'
      ? input => tavern.generateImage(input)
      : null,
    readBuiltinAsset: readBuiltinAssetSafe
  })

  async function notifyCatalogChanged(sessionId) {
    if (!sessionId || typeof tavern.publishState !== 'function') return
    try {
      await tavern.publishState({
        gameId: sessionId,
        name: 'catalog-rev',
        data: { rev: Date.now() }
      })
    } catch {}
  }

  // 1) 主 RPC：读写配置、导入确认、全局小组件库 CRUD 与纹理生图
  if (typeof tavern.handle === 'function') {
    const handle = createTransport(tavern, keep)
    keep(handle('paper-theater:rpc', async (args = {}) => {
      const result = await paper.request(args)
      if (MUTATING_OPS.has(args.op) && args.sessionId) {
        await notifyCatalogChanged(args.sessionId)
      }
      return result
    }))

    // 2) 导出 .dshpt（返回 base64 给前端生成 Blob 下载，不依赖主包 HTTP 路由）
    keep(handle('paper-theater:pack-export', async (args = {}) => {
      const packed = await paper.exportPack({
        sessionId: args.sessionId || '',
        scope: args.scope === 'selected' ? 'selected' : 'group',
        groupId: args.groupId || '',
        meta: args.meta && typeof args.meta === 'object' ? args.meta : {}
      })
      return {
        ok: true,
        filename: packed.filename,
        base64: packed.base64,
        size: packed.size
      }
    }))

    // 3) 校验导入 .dshpt（接收 base64 并在内存中完成安全校验）
    keep(handle('paper-theater:pack-inspect', async (args = {}) => {
      const b64 = typeof args.base64 === 'string' ? args.base64 : ''
      if (!b64) throw new Error('缺少素材包内容')
      const approxBytes = Math.floor(b64.length * 0.75) - 2
      if (approxBytes > PAPER_PACK_LIMITS.maxArchiveBytes) {
        throw new Error('素材包超过 64 MiB 上限')
      }
      const bytes = Buffer.from(b64, 'base64')
      if (bytes.length > PAPER_PACK_LIMITS.maxArchiveBytes) {
        throw new Error('素材包超过 64 MiB 上限')
      }
      const preview = await paper.inspectPack({
        sessionId: args.sessionId || '',
        bytes,
        filename: String(args.filename || 'pack.dshpt')
      })
      return { ok: true, preview }
    }))
  }

  // 4) 前台故事提示词注入（总开关关闭时返回空串）
  if (typeof tavern.turnSection === 'function') {
    try {
      keep(tavern.turnSection({
        name: 'paper-theater',
        position: 'after',
        target: 'story',
        text: async ({ gameId } = {}) => await paper.promptForGame(gameId)
      }))
    } catch (error) {
      console.warn('[dsh-tavern-paper-theater] turnSection 注册失败:', error?.message || error)
    }
  }

  // 5) 独立小组件设计 Skill（避免与主包内置 paper-widget 冲突）
  if (typeof tavern.skillSource === 'function') {
    try {
      keep(tavern.skillSource({ dir: SKILLS_DIR, role: 'card' }))
    } catch (error) {
      console.warn('[dsh-tavern-paper-theater] skillSource 注册失败:', error?.message || error)
    }
  }

  // 6) 独立门控工具 paper_theater_widget（仅卡片模式且加载 paper-theater-widget Skill 后可见）
  if (typeof tavern.registerTool === 'function') {
    try {
      keep(tavern.registerTool({
        name: 'paper_theater_widget',
        description: '仅卡片模式（paper-theater-widget Skill）：管理纸上剧场独立插件的全局物理互动小组件库。支持 list、get、audit、generate_texture、save。',
        modes: ['card'],
        skills: ['paper-theater-widget'],
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['action'],
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'get', 'save', 'audit', 'generate_texture'],
              description: '操作类型'
            },
            id: { type: 'string', description: '小组件 ID' },
            html: { type: 'string', description: 'audit 时要体检的完整单文件 HTML' },
            summary: { type: 'string', description: 'save 时的版本变更说明' },
            widget: {
              type: 'object',
              description: 'save 时的小组件对象'
            },
            slotKey: { type: 'string', description: 'generate_texture 目标纹理槽位键名' },
            texturePrompt: { type: 'string', description: '描述单张无字底图或独立部件的材质、构图、固定装饰和排字留白，勿传剧情文字。透明部件用 background=transparent' },
            width: { type: 'integer', description: '图片宽度（默认 768）' },
            height: { type: 'integer', description: '图片高度（默认 768）' },
            background: { type: 'string', enum: ['auto', 'opaque', 'transparent'], description: '背景模式（默认 opaque）' }
          }
        },
        async execute(args = {}) {
          const action = String(args.action || '').trim()
          const widgetStore = paper.widgetStore
          if (action === 'list') {
            const items = await widgetStore.list()
            const lines = items.length
              ? items.map(i => `- ${i.name}（id: ${i.id}，触发词: ${i.trigger}，v${i.version}，${i.hasHtml ? (i.auditOk ? '已通过体检' : '待修复') : '草稿无 HTML'}）`)
              : ['全局小组件库为空']
            return `共 ${items.length} 个自定义小组件：\n${lines.join('\n')}`
          }
          if (action === 'get') {
            const id = String(args.id || '').trim()
            if (!id) throw new Error('get 操作需要提供 id')
            const widget = await widgetStore.get(id)
            if (!widget) throw new Error('找不到小组件：' + id)
            const audit = auditWidgetHtml(widget.html || '', widget)
            return `已读取小组件「${widget.name}」（id: ${widget.id}，v${widget.version}，触发词: ${widget.trigger}）\n${formatAudit(audit)}\n\n${JSON.stringify({ id: widget.id, name: widget.name, trigger: widget.trigger, aliases: widget.aliases, fieldNames: widget.fieldNames, skinPresets: widget.skinPresets, textureSlots: widget.textureSlots, html: widget.html })}`
          }
          if (action === 'audit') {
            return formatAudit(auditWidgetHtml(String(args.html || '')))
          }
          if (action === 'generate_texture') {
            const prompt = String(args.texturePrompt || '').trim()
            if (!prompt) throw new Error('generate_texture 需要提供 texturePrompt')
            const slotKey = String(args.slotKey || 'body').trim() || 'body'
            const generated = await paper.generateWidgetTexture({
              prompt,
              width: args.width,
              height: args.height,
              background: args.background || 'opaque',
              slotKey
            })
            const targetId = String(args.id || '').trim()
            if (targetId) {
              const existing = await widgetStore.get(targetId)
              if (!existing) throw new Error('找不到目标小组件：' + targetId)
              const slots = Array.isArray(existing.textureSlots) ? existing.textureSlots.map(s => ({ ...s })) : []
              const idx = slots.findIndex(s => s.key === slotKey)
              if (idx >= 0) slots[idx].upload = generated.base64
              else slots.push({ key: slotKey, label: slotKey, description: '', upload: generated.base64 })
              const saved = await widgetStore.save({ ...existing, textureSlots: slots }, { summary: `生成纹理槽位 ${slotKey}` })
              return `已为「${saved.widget.name}」的纹理槽位 ${slotKey} 生成并保存图片（${generated.width}×${generated.height}，${generated.mime}）。`
            }
            return `已生成槽位 ${slotKey} 的平面纹理（${generated.width}×${generated.height}，${generated.mime}，base64 长度 ${generated.base64.length}）。`
          }
          if (action === 'save') {
            const input = args.widget && typeof args.widget === 'object' ? { ...args.widget } : null
            if (!input) throw new Error('save 操作需要提供 widget 对象')
            const explicitId = String(args.id || '').trim()
            if (explicitId && !input.id) input.id = explicitId
            const summary = String(args.summary || '卡片工作台保存').trim() || '卡片工作台保存'
            const result = await widgetStore.save(input, { summary })
            return `已保存小组件「${result.widget.name}」（id: ${result.widget.id}，触发词: ${result.widget.trigger}，v${result.widget.version}）。\n${formatAudit(result.audit)}`
          }
          throw new Error('未知 action：' + action)
        }
      }))
    } catch (error) {
      console.warn('[dsh-tavern-paper-theater] registerTool 注册失败:', error?.message || error)
    }
  }

  return () => {
    for (const dispose of disposers.splice(0)) {
      try { dispose() } catch {}
    }
  }
}

export default { name, inject, apply }
