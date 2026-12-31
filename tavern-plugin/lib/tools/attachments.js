import { Buffer } from 'node:buffer'
import path from 'node:path'
import { READ_ATTACHMENT_TOOL } from '../domain/foreground-tools.js'
import { isPlayMode } from '../domain/play-request-policy.js'
import { sessionEvents } from '../domain/session-events.js'
import { detectAndDecodeTextResource, hasKnownTextResourceBinaryMagic } from '../domain/text-encoding.js'

const DEFAULT_READ_LIMIT = 12000
const MAX_READ_LIMIT = 40000
const MAX_FILE_READ_BYTES = 2 * 1024 * 1024
const MAX_SEARCH_FILE_BYTES = 32 * 1024 * 1024
const LARGE_ATTACHMENT_BYTES = 8 * 1024 * 1024
const MAX_LARGE_ATTACHMENT_READS = 2
const waitingLargeReads = new Set()
let activeLargeReads = 0
const DEFAULT_SEARCH_MAX_RESULTS = 10
const MAX_SEARCH_MAX_RESULTS = 30
const DEFAULT_SEARCH_CONTEXT_CHARS = 120
const MAX_SEARCH_CONTEXT_CHARS = 300
const ALLOWED_ATTACHMENT_TOOL_ARGS = new Set([
  'action',
  'name',
  'attachmentId',
  'path',
  'offset',
  'limit',
  'query',
  'maxResults',
  'contextChars'
])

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

const DIRTY_TEXT_MAX_CONTROL_RATIO = 0.01
const DIRTY_TEXT_MAX_REPLACEMENT_RATIO = 0.01
const DIRTY_TEXT_MIN_READABLE_RATIO = 0.9
const DIRTY_TEXT_SAMPLE_CHARS = 65536
const DIRTY_TEXT_CONTROL_RE = /[\u0000-\u0008\u000E-\u001F\u0080-\u009F]/g

function isAsciiControlByte(b) {
  return b <= 0x08 || (b >= 0x0e && b <= 0x1f)
}

function isReadableTextCode(code) {
  return code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d
    || (code >= 0x20 && code <= 0x7e)
    || (code >= 0x3000 && code <= 0x303f)
    || (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0xff00 && code <= 0xffef)
    || (code >= 0x2000 && code <= 0x206f)
    || (code >= 0x00a0 && code <= 0x024f)
}

function stripLowControlBytes(buffer) {
  let ctrlCount = 0
  for (let i = 0; i < buffer.length; i += 1) {
    if (isAsciiControlByte(buffer[i])) ctrlCount += 1
  }
  if (ctrlCount === 0) return { cleaned: buffer, ctrlCount: 0 }
  if (ctrlCount / buffer.length > DIRTY_TEXT_MAX_CONTROL_RATIO) return null
  const out = Buffer.allocUnsafe(buffer.length - ctrlCount)
  let pos = 0
  for (let i = 0; i < buffer.length; i += 1) {
    const b = buffer[i]
    if (!isAsciiControlByte(b)) out[pos++] = b
  }
  return { cleaned: out, ctrlCount }
}

function decodeDirtyTextFallback(buffer, byteTruncated) {
  const stripped = stripLowControlBytes(buffer)
  if (!stripped || stripped.cleaned.length === 0) return null
  if (stripped.ctrlCount > 0) {
    try {
      const decoded = detectAndDecodeTextResource(stripped.cleaned, undefined, { allowTruncatedTail: byteTruncated })
      let text = decoded.text
      if (text.startsWith('\uFEFF')) text = text.slice(1)
      return { binary: false, encoding: decoded.encoding, text }
    } catch {}
  }

  let best = null
  for (const encoding of ['utf-8', 'gb18030', 'big5']) {
    let raw
    try {
      raw = new TextDecoder(encoding, { fatal: false }).decode(stripped.cleaned)
    } catch {
      continue
    }
    const text = raw.replace(DIRTY_TEXT_CONTROL_RE, '')
    if (!text) continue
    if ((raw.length - text.length) / raw.length > DIRTY_TEXT_MAX_CONTROL_RATIO) continue
    let replacements = 0
    for (let i = 0; i < text.length; i += 1) {
      if (text.charCodeAt(i) === 0xfffd) replacements += 1
    }
    const replacementRatio = replacements / text.length
    if (replacementRatio > DIRTY_TEXT_MAX_REPLACEMENT_RATIO) continue

    const step = text.length > DIRTY_TEXT_SAMPLE_CHARS ? Math.floor(text.length / DIRTY_TEXT_SAMPLE_CHARS) : 1
    let sampled = 0
    let readable = 0
    for (let i = 0; i < text.length; i += step) {
      sampled += 1
      if (isReadableTextCode(text.charCodeAt(i))) readable += 1
    }
    const readableRatio = sampled > 0 ? readable / sampled : 0
    if (readableRatio < DIRTY_TEXT_MIN_READABLE_RATIO) continue

    const score = readableRatio * 100 - replacementRatio * 1000
    if (!best || score > best.score) {
      best = { encoding, text: text.startsWith('\uFEFF') ? text.slice(1) : text, score }
    }
  }
  return best ? { binary: false, encoding: best.encoding, text: best.text } : null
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
    const fallback = decodeDirtyTextFallback(buffer, byteTruncated)
    if (fallback) return fallback
    return { binary: true, encoding: '', text: '' }
  }
}

function acquireLargeRead(signal) {
  signal?.throwIfAborted()
  if (activeLargeReads < MAX_LARGE_ATTACHMENT_READS) {
    activeLargeReads += 1
    return
  }
  return new Promise((resolve, reject) => {
    function resume() {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    function abort() {
      waitingLargeReads.delete(resume)
      reject(signal.reason)
    }
    waitingLargeReads.add(resume)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function releaseLargeRead() {
  const next = waitingLargeReads.values().next().value
  if (next === undefined) {
    activeLargeReads -= 1
    return
  }
  waitingLargeReads.delete(next)
  next()
}

async function readStreamUpTo(service, target, maxBytes, signal) {
  signal?.throwIfAborted()
  // The persisted size lets ordinary attachments fill one bounded buffer
  // directly. Fall back to collecting chunks if the stream outgrows that size.
  const capacity = Number.isSafeInteger(target.bytes) && target.bytes > 0 ? Math.min(target.bytes, maxBytes) : 0
  // Delay the large allocation until the stream has delivered substantial
  // data so an early cancellation only pays for the chunks already read.
  let tryPreallocate = capacity > LARGE_ATTACHMENT_BYTES
  let buffer = null
  const chunks = []
  let total = 0
  let truncated = false
  for await (const raw of service.readFileStream(target.ref, signal)) {
    signal?.throwIfAborted()
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
    const size = Math.min(chunk.byteLength, maxBytes - total)
    if (size > 0) {
      if (tryPreallocate && total + size >= LARGE_ATTACHMENT_BYTES) {
        tryPreallocate = false
        if (total + size <= capacity) {
          buffer = Buffer.allocUnsafe(capacity)
          let offset = 0
          for (const part of chunks) {
            buffer.set(part, offset)
            offset += part.length
          }
          chunks.length = 0
        }
      }
      if (buffer && size <= buffer.length - total) {
        buffer.set(chunk.subarray(0, size), total)
      } else {
        if (buffer) {
          chunks.push(buffer.subarray(0, total))
          buffer = null
        }
        chunks.push(chunk.subarray(0, size))
      }
      total += size
    }
    if (size < chunk.byteLength) {
      truncated = true
      break
    }
  }
  signal?.throwIfAborted()
  return { buffer: buffer ? buffer.subarray(0, total) : Buffer.concat(chunks, total), truncated }
}

async function readAttachmentText(service, target, maxBytes, signal) {
  const knownSize = Number.isSafeInteger(target.bytes) && target.bytes > 0
  const large = maxBytes >= LARGE_ATTACHMENT_BYTES && (!knownSize || target.bytes >= LARGE_ATTACHMENT_BYTES)
  if (large) await acquireLargeRead(signal)
  try {
    const { buffer, truncated } = await readStreamUpTo(service, target, maxBytes, signal)
    return { ...decodeAttachmentText(buffer, truncated), truncated }
  } finally {
    if (large) releaseLargeRead()
  }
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
  recoverableFile,
  name,
  path: rawPath,
  offset: rawOffset,
  limit: rawLimit,
  maxBytes = MAX_FILE_READ_BYTES,
  signal
} = {}) {
  const service = typeof attachments === 'function' ? attachments() : attachments
  const entries = collectSessionFileAttachments({ chat, session, attachments: service })
  if (recoverableFile?.attachmentId === attachmentId && attachmentId && !entries.some(entry => entry.attachmentId === attachmentId)) {
    const recovery = new Map()
    pushFileRef(recovery, [], recoverableFile, service)
    entries.push(...recovery.values())
  }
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

  const effectiveMaxBytes = Math.max(1024, Math.min(MAX_SEARCH_FILE_BYTES, Number.isFinite(Number(maxBytes)) ? Math.floor(Number(maxBytes)) : MAX_FILE_READ_BYTES))
  const decoded = await readAttachmentText(service, target, effectiveMaxBytes, signal)
  const byteTruncated = decoded.truncated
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
  const hasMore = nextOffset < fullText.length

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

function countLineBreaks(text, start, end) {
  let breaks = 0
  for (let i = start; i < end; i += 1) {
    if (text.charCodeAt(i) === 10) breaks += 1
  }
  return breaks
}

/**
 * 在当前会话白名单内指定文件附件的文本内容中按关键词检索（大小写不敏感字面匹配）。
 * 检索预算独立于 2MB 分页读取上限，支持长文本全文定位命中偏移与短上下文片段。
 */
export async function searchSessionAttachmentContent({
  chat,
  session,
  attachments,
  attachmentId,
  name,
  path: rawPath,
  query: rawQuery,
  offset: rawOffset,
  maxResults: rawMaxResults,
  contextChars: rawContextChars,
  signal
} = {}) {
  const query = str(rawQuery).trim()
  if (!query) {
    throw new Error('action="search" 需要传入非空 query 关键词。')
  }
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

  const decoded = await readAttachmentText(service, target, MAX_SEARCH_FILE_BYTES, signal)
  const byteTruncated = decoded.truncated
  if (decoded.binary) {
    return {
      name: target.name,
      attachmentId: target.attachmentId,
      bytes: target.bytes,
      binary: true,
      encoding: '',
      totalChars: 0,
      truncated: false,
      query,
      totalMatches: 0,
      matches: [],
      nextSearchOffset: null
    }
  }

  const fullText = decoded.text
  const startOffset = Math.max(0, Number.isFinite(Number(rawOffset)) ? Math.floor(Number(rawOffset)) : 0)
  const maxResults = Math.max(1, Math.min(MAX_SEARCH_MAX_RESULTS, Number.isFinite(Number(rawMaxResults)) ? Math.floor(Number(rawMaxResults)) : DEFAULT_SEARCH_MAX_RESULTS))
  const contextChars = Math.max(20, Math.min(MAX_SEARCH_CONTEXT_CHARS, Number.isFinite(Number(rawContextChars)) ? Math.floor(Number(rawContextChars)) : DEFAULT_SEARCH_CONTEXT_CHARS))
  const haystack = fullText.toLowerCase()
  const needle = query.toLowerCase()

  const matches = []
  let totalMatches = 0
  let cursor = startOffset
  let lastLine = 1
  let lastLinePos = 0
  while (cursor < haystack.length) {
    const idx = haystack.indexOf(needle, cursor)
    if (idx < 0) break
    totalMatches += 1
    if (matches.length < maxResults) {
      if (idx >= lastLinePos) {
        lastLine += countLineBreaks(fullText, lastLinePos, idx)
        lastLinePos = idx
      }
      const snippetStart = Math.max(0, idx - contextChars)
      const snippetEnd = Math.min(fullText.length, idx + query.length + contextChars)
      matches.push({
        offset: idx,
        line: lastLine,
        readOffset: Math.max(0, idx - contextChars),
        snippet: fullText.slice(snippetStart, snippetEnd)
      })
    }
    cursor = idx + Math.max(1, needle.length)
  }

  const hasMoreMatches = matches.length < totalMatches
  const nextSearchOffset = hasMoreMatches && matches.length > 0
    ? matches[matches.length - 1].offset + Math.max(1, needle.length)
    : null

  return {
    name: target.name,
    attachmentId: target.attachmentId,
    bytes: target.bytes,
    binary: false,
    encoding: decoded.encoding,
    totalChars: fullText.length,
    truncated: byteTruncated,
    query,
    totalMatches,
    matches,
    nextSearchOffset
  }
}

export function registerAttachmentTools({
  tools,
  defineTool,
  chatForSession,
  sessionFor,
  attachments,
  isBackgroundSession = () => false
}) {
  tools.register(defineTool({
    name: READ_ATTACHMENT_TOOL,
    description: '读取或检索本会话中用户已上传的文件附件。仅允许访问当前会话内已上传的附件，不能读取其他会话或宿主机任意路径。action="list"（或省略目标参数）列出附件；action="search" 配合 query 在全文中检索关键词并返回命中偏移与短片段（大文件优先使用 search 定位，避免盲猜 offset）；action="read"（默认）按 offset/limit 分页读取文本内容。',
    parameters: {
      action: { type: 'string', enum: ['read', 'list', 'search'], description: '操作类型：list 列出附件，search 按关键词检索全文并返回命中位置与片段，read 按偏移分页读取（默认 read；传 query 且未指定 action 时自动执行 search）' },
      name: { type: 'string', description: '本会话已上传的文件名，例如 见山盯盘自建指南.md' },
      attachmentId: { type: 'string', description: '附件 ID 或 sha256 前缀（可选，用于区分同名文件）' },
      path: { type: 'string', description: '消息提示中给出的只读路径（仅用于匹配本会话已上传附件，不会直接读取任意本地路径）' },
      query: { type: 'string', description: '关键词检索词（大小写不敏感字面匹配），仅用于 action="search"（或自动触发 search）' },
      offset: { type: 'integer', description: '起始字符偏移（从 0 开始，默认 0）：read 为读取起点，search 为向后检索起点' },
      limit: { type: 'integer', description: `read 单次最多返回的字符数（默认 ${DEFAULT_READ_LIMIT}，最大 ${MAX_READ_LIMIT}）` },
      maxResults: { type: 'integer', description: `search 单次最多返回的命中条数（默认 ${DEFAULT_SEARCH_MAX_RESULTS}，最大 ${MAX_SEARCH_MAX_RESULTS}）` },
      contextChars: { type: 'integer', description: `search 每条命中前后保留的上下文字符数（默认 ${DEFAULT_SEARCH_CONTEXT_CHARS}，最大 ${MAX_SEARCH_CONTEXT_CHARS}）` }
    },
    output: textOutput,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const unknownKeys = args && typeof args === 'object'
        ? Object.keys(args).filter(key => args[key] !== undefined && !ALLOWED_ATTACHMENT_TOOL_ARGS.has(key))
        : []
      if (unknownKeys.length > 0) {
        throw new Error(`不支持的参数：${unknownKeys.join(', ')}。${READ_ATTACHMENT_TOOL} 仅支持 action（list/read/search）、name、attachmentId、path、query、offset、limit、maxResults、contextChars。`)
      }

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

      const rawAction = str(args?.action).trim()
      const query = str(args?.query).trim()
      const effectiveAction = rawAction || (query ? 'search' : 'read')
      const hasTarget = Boolean(str(args?.attachmentId).trim() || str(args?.name).trim() || str(args?.path).trim())
      if (effectiveAction === 'list' || (!hasTarget && !(effectiveAction === 'search' && entries.length === 1))) {
        return { content: formatAttachmentList(entries) }
      }

      const fallbackEntry = !hasTarget && entries.length === 1 ? entries[0] : null
      if (effectiveAction === 'search') {
        const result = await searchSessionAttachmentContent({
          chat,
          session,
          attachments: service,
          attachmentId: args?.attachmentId ?? fallbackEntry?.attachmentId,
          name: args?.name,
          path: args?.path,
          query,
          offset: args?.offset,
          maxResults: args?.maxResults,
          contextChars: args?.contextChars,
          signal: exec?.signal
        })
        if (result.binary) {
          return {
            content: `附件「${result.name}」（${formatBytes(result.bytes)}）为二进制文件，当前无法作为纯文本检索。`
          }
        }
        const truncNote = result.truncated ? `（仅扫描前 ${formatBytes(MAX_SEARCH_FILE_BYTES)}）` : ''
        if (result.totalMatches === 0) {
          return {
            content: `附件检索：${result.name}（${formatBytes(result.bytes)}，共 ${result.totalChars} 字符${result.truncated ? '以上' : ''}）\n未找到关键词「${result.query}」${truncNote}。可尝试更换或缩短关键词。`
          }
        }
        const header = `附件检索：${result.name}（${formatBytes(result.bytes)}，共 ${result.totalChars} 字符${result.truncated ? '以上' : ''}，关键词「${result.query}」共命中 ${result.totalMatches} 处，展示 ${result.matches.length} 处）${truncNote}`
        const lines = result.matches.map((item, idx) => (
          `${idx + 1}. [offset=${item.offset}, line=${item.line}]\n${item.snippet}`
        ))
        const tailParts = []
        if (result.nextSearchOffset !== null) {
          tailParts.push(`还有更多命中，可传入 action="search", query=${JSON.stringify(result.query)}, offset=${result.nextSearchOffset} 继续检索。`)
        }
        tailParts.push('如需更多原文，可按命中的 offset 传入 action="read", offset=..., limit=... 读取。')
        return { content: `${header}\n\n${lines.join('\n\n')}\n\n[${tailParts.join(' ')}]` }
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
        maxBytes: MAX_SEARCH_FILE_BYTES,
        signal: exec?.signal
      })

      if (result.binary) {
        return {
          content: `附件「${result.name}」（${formatBytes(result.bytes)}）为二进制文件，当前无法作为纯文本直接读取。`
        }
      }

      const header = `附件：${result.name}（${formatBytes(result.bytes)}，共 ${result.totalChars} 字符${result.truncated ? '以上' : ''}，当前展示 ${result.offset}–${result.nextOffset}）`
      let footer = ''
      if (result.hasMore) {
        footer = `\n\n[还有更多内容，可传入 offset=${result.nextOffset} 继续读取]`
      } else if (result.offset >= result.totalChars) {
        const maxOffset = Math.max(0, result.totalChars - 1)
        footer = result.truncated
          ? `\n\n[已超出当前已解码前缀范围（仅加载前 ${formatBytes(MAX_SEARCH_FILE_BYTES)} 共 ${result.totalChars} 字符，offset=${result.offset} 超出上限）。请传入 0–${maxOffset} 范围内的 offset。]`
          : `\n\n[已超出文件末尾（共 ${result.totalChars} 字符，offset=${result.offset} 超出上限）。请传入 0–${maxOffset} 范围内的 offset。]`
      } else if (result.truncated) {
        footer = `\n\n[已到达已解码前缀末尾（文件共 ${formatBytes(result.bytes)}，仅加载前 ${formatBytes(MAX_SEARCH_FILE_BYTES)} 共 ${result.totalChars} 字符）。]`
      }
      return { content: `${header}\n\n${result.text}${footer}` }
    }
  }))
}
