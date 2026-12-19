import { Buffer } from 'node:buffer'
import path from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { READ_ATTACHMENT_TOOL } from '../domain/foreground-tools.js'
import { isPlayMode } from '../domain/play-request-policy.js'
import { sessionEvents } from '../domain/session-events.js'
import { detectAndDecodeTextResource, hasKnownTextResourceBinaryMagic } from '../domain/text-encoding.js'

const DEFAULT_READ_LIMIT = 12000
const MAX_READ_LIMIT = 40000
const MAX_FILE_READ_BYTES = 2 * 1024 * 1024

const textOutput = {
  schema: { type: 'object', additionalProperties: false, properties: { content: { type: 'string', required: true } } },
  render: (_args, value) => [{ type: 'text', text: value.content }]
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n < 0) return '未知大小'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function isFileBlock(block) {
  return Boolean(block && typeof block === 'object' && block.type === 'file' && block.attachment && typeof block.attachment === 'object')
}

function pushFileRef(map, order, ref, attachmentsService) {
  const attachmentId = str(ref?.attachmentId).trim()
  const name = str(ref?.name).trim() || '未命名文件'
  if (!attachmentId) return
  let readonlyPath = ''
  if (attachmentsService && typeof attachmentsService.fileHostPath === 'function') {
    try { readonlyPath = str(attachmentsService.fileHostPath(ref)).trim() } catch { readonlyPath = '' }
  }
  const entry = {
    attachmentId,
    name,
    bytes: Number.isFinite(Number(ref.bytes)) ? Number(ref.bytes) : null,
    ref: { ...ref, attachmentId, name },
    readonlyPath
  }
  const existingIdx = order.indexOf(attachmentId)
  if (existingIdx >= 0) order.splice(existingIdx, 1)
  order.push(attachmentId)
  map.set(attachmentId, entry)
}

/**
 * 收集当前会话（chat 持久消息 + 内存 session 事件）中所有已上传的文件附件。
 * 按上传顺序去重排列，最新上传的位于末尾。
 */
export function collectSessionFileAttachments({ chat, session, attachments } = {}) {
  const byId = new Map()
  const order = []

  if (Array.isArray(chat?.messages)) {
    for (const row of chat.messages) {
      if (!row || typeof row !== 'object') continue
      if (Array.isArray(row.inputAttachments)) {
        for (const block of row.inputAttachments) {
          if (isFileBlock(block)) pushFileRef(byId, order, block.attachment, attachments)
        }
      }
      if (Array.isArray(row.content)) {
        for (const block of row.content) {
          if (isFileBlock(block)) pushFileRef(byId, order, block.attachment, attachments)
        }
      }
    }
  }

  if (session) {
    for (const event of sessionEvents(session)) {
      if (event?.type !== 'user/message') continue
      const content = event.data?.content
      if (!Array.isArray(content)) continue
      for (const block of content) {
        if (isFileBlock(block)) pushFileRef(byId, order, block.attachment, attachments)
      }
    }
  }

  return order.map(id => byId.get(id)).filter(Boolean)
}

/** 快速判断当前会话是否包含至少一个已上传的文件附件。 */
export function hasSessionFileAttachments({ chat, session } = {}) {
  if (session) {
    for (const event of sessionEvents(session)) {
      if (event?.type !== 'user/message') continue
      const content = event.data?.content
      if (Array.isArray(content) && content.some(isFileBlock)) return true
    }
  }
  if (Array.isArray(chat?.messages)) {
    for (const row of chat.messages) {
      if (!row || typeof row !== 'object') continue
      if (Array.isArray(row.inputAttachments) && row.inputAttachments.some(isFileBlock)) return true
      if (Array.isArray(row.content) && row.content.some(isFileBlock)) return true
    }
  }
  return false
}

function decodeAttachmentText(buffer, byteTruncated) {
  if (!buffer || buffer.length === 0) {
    return { binary: false, encoding: 'utf-8', text: '' }
  }
  if (hasKnownTextResourceBinaryMagic(buffer)) {
    return { binary: true, encoding: '', text: '' }
  }
  try {
    const decoded = detectAndDecodeTextResource(buffer, undefined, { allowTruncatedTail: byteTruncated })
    let text = decoded.text
    if (text.startsWith('\uFEFF')) text = text.slice(1)
    return { binary: false, encoding: decoded.encoding, text }
  } catch {
    return { binary: true, encoding: '', text: '' }
  }
}

async function readStreamUpTo(iterable, maxBytes) {
  const chunks = []
  let total = 0
  let truncated = false
  for await (const raw of iterable) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
    if (total + chunk.length > maxBytes) {
      const remain = maxBytes - total
      if (remain > 0) {
        chunks.push(chunk.subarray(0, remain))
        total += remain
      }
      truncated = true
      break
    }
    chunks.push(chunk)
    total += chunk.length
  }
  return { buffer: Buffer.concat(chunks, total), truncated }
}

function formatAttachmentList(entries) {
  if (entries.length === 0) return '本会话没有已上传的文件附件。'
  const lines = entries.map((entry, index) => {
    const digest = entry.attachmentId.startsWith('sha256:') ? entry.attachmentId.slice(0, 15) : entry.attachmentId.slice(0, 15)
    return `${index + 1}. ${entry.name}（${formatBytes(entry.bytes)}，attachmentId: ${digest}）`
  })
  return '本会话已上传的文件附件：\n' + lines.join('\n')
}

function resolveSessionAttachment(entries, args) {
  const attachmentId = str(args?.attachmentId).trim()
  const name = str(args?.name).trim()
  const rawPath = str(args?.path).trim()

  if (attachmentId) {
    const exact = entries.findLast(e => e.attachmentId === attachmentId)
    if (exact) return exact
    const normalized = attachmentId.startsWith('sha256:') ? attachmentId : `sha256:${attachmentId}`
    const byPrefix = entries.findLast(e => e.attachmentId.startsWith(attachmentId) || e.attachmentId.startsWith(normalized))
    if (byPrefix) return byPrefix
    return null
  }

  if (rawPath) {
    const normalizedPath = rawPath.replace(/\\/g, '/')
    const exactPath = entries.findLast(e => e.readonlyPath && e.readonlyPath.replace(/\\/g, '/') === normalizedPath)
    if (exactPath) return exactPath
    const base = path.basename(normalizedPath)
    if (base) {
      const byBase = entries.findLast(e => e.name === base || path.basename(e.name) === base)
      if (byBase) return byBase
    }
    return null
  }

  if (name) {
    const exactName = entries.findLast(e => e.name === name)
    if (exactName) return exactName
    const base = path.basename(name.replace(/\\/g, '/'))
    const byBase = entries.findLast(e => path.basename(e.name.replace(/\\/g, '/')) === base)
    if (byBase) return byBase
    return null
  }

  return null
}

/**
 * 读取当前会话白名单内指定文件附件的文本内容（支持分页）。
 * 供 `tavern_read_attachment` 工具与前端附件预览 RPC 共用，确保安全边界一致。
 */
export async function readSessionAttachmentContent({
  chat,
  session,
  attachments,
  attachmentId,
  name,
  path: rawPath,
  offset: rawOffset,
  limit: rawLimit,
  signal
} = {}) {
  const service = typeof attachments === 'function' ? attachments() : attachments
  const entries = collectSessionFileAttachments({ chat, session, attachments: service })
  if (entries.length === 0) {
    throw new Error('本会话没有已上传的文件附件')
  }
  const target = resolveSessionAttachment(entries, { attachmentId, name, path: rawPath })
  if (!target) {
    throw new Error('未在本会话已上传附件中找到匹配文件（仅允许读取本会话已上传的附件）。\n' + formatAttachmentList(entries))
  }
  if (!service || typeof service.readFileStream !== 'function') {
    throw new Error('当前运行环境未挂载附件读取服务，无法读取附件内容')
  }

  const { buffer, truncated: byteTruncated } = await readStreamUpTo(service.readFileStream(target.ref, signal), MAX_FILE_READ_BYTES)
  const decoded = decodeAttachmentText(buffer, byteTruncated)
  if (decoded.binary) {
    return {
      name: target.name,
      attachmentId: target.attachmentId,
      bytes: target.bytes,
      binary: true,
      encoding: '',
      totalChars: 0,
      offset: 0,
      nextOffset: 0,
      hasMore: false,
      truncated: false,
      text: ''
    }
  }

  const fullText = decoded.text

  const offset = Math.max(0, Number.isFinite(Number(rawOffset)) ? Math.floor(Number(rawOffset)) : 0)
  const limit = Math.max(200, Math.min(MAX_READ_LIMIT, Number.isFinite(Number(rawLimit)) ? Math.floor(Number(rawLimit)) : DEFAULT_READ_LIMIT))
  const slice = fullText.slice(offset, offset + limit)
  const nextOffset = offset + slice.length
  const hasMore = nextOffset < fullText.length || byteTruncated

  return {
    name: target.name,
    attachmentId: target.attachmentId,
    bytes: target.bytes,
    binary: false,
    encoding: decoded.encoding,
    totalChars: fullText.length,
    offset,
    nextOffset,
    hasMore,
    truncated: byteTruncated,
    text: slice
  }
}

export function registerAttachmentTools({
  tools,
  chatForSession,
  sessionFor,
  attachments,
  isBackgroundSession = () => false
}) {
  tools.register(defineTool({
    name: READ_ATTACHMENT_TOOL,
    description: '读取本会话中用户已上传的文件附件。仅允许读取当前会话内已上传的附件，不能读取其他会话或宿主机任意路径。传 action="list" 或省略目标参数可列出本会话附件；传 action="read"（默认）并指定 name、attachmentId 或消息提示中的 path 可按偏移分页读取文本内容。',
    parameters: {
      action: { type: 'string', enum: ['read', 'list'], description: '操作类型：list 列出本会话已上传的文件附件，read 读取指定附件内容（默认 read）' },
      name: { type: 'string', description: '本会话已上传的文件名，例如 见山盯盘自建指南.md' },
      attachmentId: { type: 'string', description: '附件 ID 或 sha256 前缀（可选，用于区分同名文件）' },
      path: { type: 'string', description: '消息提示中给出的只读路径（仅用于匹配本会话已上传附件，不会直接读取任意本地路径）' },
      offset: { type: 'integer', description: '读取起始字符偏移（从 0 开始，默认 0）' },
      limit: { type: 'integer', description: `单次最多返回的字符数（默认 ${DEFAULT_READ_LIMIT}，最大 ${MAX_READ_LIMIT}）` }
    },
    output: textOutput,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = str(exec?.agent?.session?.id).trim()
      if (!sessionId || isBackgroundSession(sessionId)) {
        throw new Error('附件读取工具仅在游玩模式前台会话中可用')
      }
      const chat = await chatForSession(sessionId)
      if (!chat || !isPlayMode(chat.mode || 'story')) {
        throw new Error('附件读取工具仅在游玩模式下可用')
      }
      const session = exec?.agent?.session || sessionFor?.(sessionId) || null
      const service = typeof attachments === 'function' ? attachments() : attachments
      const entries = collectSessionFileAttachments({ chat, session, attachments: service })
      if (entries.length === 0) {
        throw new Error('本会话没有已上传的文件附件')
      }

      const hasTarget = Boolean(str(args?.attachmentId).trim() || str(args?.name).trim() || str(args?.path).trim())
      if (args?.action === 'list' || !hasTarget) {
        return { content: formatAttachmentList(entries) }
      }

      const result = await readSessionAttachmentContent({
        chat,
        session,
        attachments: service,
        attachmentId: args?.attachmentId,
        name: args?.name,
        path: args?.path,
        offset: args?.offset,
        limit: args?.limit,
        signal: exec?.signal
      })

      if (result.binary) {
        return {
          content: `附件「${result.name}」（${formatBytes(result.bytes)}）为二进制文件，当前无法作为纯文本直接读取。`
        }
      }

      const header = `附件：${result.name}（${formatBytes(result.bytes)}，共 ${result.totalChars} 字符${result.truncated ? '以上' : ''}，当前展示 ${result.offset}–${result.nextOffset}）`
      const footer = result.hasMore
        ? `\n\n[还有更多内容，可传入 offset=${result.nextOffset} 继续读取]`
        : ''
      return { content: `${header}\n\n${result.text}${footer}` }
    }
  }))
}
