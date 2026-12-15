import { nativeNetworkCapability } from './network-tools.js'
import { promptSection } from './prompt-section.js'
import { sessionScanState } from './session-events.js'
import { toolResultsOf } from './tool-result-message.js'

export const MAX_TOOL_RESULT_ITEM_CHARS = 2500
export const MAX_TOOL_RESULT_TURN_CHARS = 6000
export const MAX_TOOL_QUERY_CHARS = 300

const MIN_REMAINING_BUDGET_CHARS = 200
const BLOCK_HEADER = '【本轮联网/工具检索记录】'
const SECTION_SEPARATOR = '\n\n'
const TURN_TOOL_RESULTS_TAG_RE = /<(\s*\/?\s*turn_tool_results\b[^<>]*)>/gi

const EXCLUDED_FOREGROUND_TOOLS = new Set([
  'tavern_read_variables',
  'submit_story',
  'read_story_context',
  'tavern_generate_body',
  'tavern_roll',
  'tavern_check',
  'fate_dice_roll',
  'query_lorebook',
  'read_lorebook',
  'list_lorebook',
  'grep_lorebook',
  'tavern_use_skill',
  'tavern_recall_history',
  'tavern_read_script'
])

const PREFERRED_QUERY_KEYS = ['query', 'q', 'search_query', 'url', 'urls', 'topic', 'prompt', 'keyword', 'keywords']

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function normalizeText(value) {
  return str(value).replace(/\r\n?/g, '\n').trim()
}

function truncateText(text, limit) {
  const cap = Math.floor(limit)
  if (!Number.isFinite(cap) || cap <= 0) return { text: '', truncated: text.length > 0 }
  if (text.length <= cap) return { text, truncated: false }
  const suffix = `\n…（已截断，原文共 ${text.length} 字）`
  if (cap <= suffix.length) {
    const hard = cap > 1 ? text.slice(0, cap - 1).trimEnd() + '…' : text.slice(0, cap)
    return { text: hard.slice(0, cap), truncated: true }
  }
  const headLimit = cap - suffix.length
  return {
    text: text.slice(0, headLimit).trimEnd() + suffix,
    truncated: true
  }
}

function neutralizeTurnToolResultsTags(text) {
  return str(text).replace(TURN_TOOL_RESULTS_TAG_RE, '＜$1＞')
}

/**
 * 判定某个前台工具的结果是否应轻量沉淀到权威消息流（首批覆盖 web_search / web_fetch 及声明 network 能力的插件工具）。
 */
export function isRetainedForegroundTool(name, { capabilityFor } = {}) {
  const toolName = str(name).trim()
  if (!toolName || EXCLUDED_FOREGROUND_TOOLS.has(toolName)) return false
  if (nativeNetworkCapability(toolName)) return true
  return Boolean(typeof capabilityFor === 'function' && capabilityFor(toolName))
}

/**
 * 从工具调用入参中提取简短的关键查询/URL 摘要。
 */
export function summarizeToolQuery(rawArgs, maxChars = MAX_TOOL_QUERY_CHARS) {
  if (rawArgs === undefined || rawArgs === null) return ''
  let parsed = rawArgs
  if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim()
    if (!trimmed) return ''
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return trimmed.length <= maxChars ? trimmed : trimmed.slice(0, Math.max(0, maxChars - 1)) + '…'
    }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const parts = []
    for (const key of PREFERRED_QUERY_KEYS) {
      if (!Object.hasOwn(parsed, key)) continue
      const val = parsed[key]
      if (val === undefined || val === null || val === '') continue
      const rendered = Array.isArray(val)
        ? val.map(item => str(item).trim()).filter(Boolean).join(', ')
        : (typeof val === 'object' ? JSON.stringify(val) : str(val).trim())
      if (rendered) parts.push(`${key}=${rendered}`)
    }
    const summary = (parts.length > 0 ? parts.join(' | ') : JSON.stringify(parsed)).replace(/\s+/g, ' ').trim()
    if (!summary || summary === '{}') return ''
    return summary.length <= maxChars ? summary : summary.slice(0, Math.max(0, maxChars - 1)) + '…'
  }
  const fallback = str(parsed).replace(/\s+/g, ' ').trim()
  return fallback.length <= maxChars ? fallback : fallback.slice(0, Math.max(0, maxChars - 1)) + '…'
}

/**
 * 规范化并按单条/单轮字符上限裁剪前台工具结果记录。
 */
export function normalizeForegroundToolResults(value, {
  maxItemChars = MAX_TOOL_RESULT_ITEM_CHARS,
  maxTurnChars = MAX_TOOL_RESULT_TURN_CHARS
} = {}) {
  if (!Array.isArray(value) || value.length === 0) return []
  const items = []
  const turnCap = Math.max(0, Math.floor(Number(maxTurnChars) || 0))
  const itemCap = Math.max(0, Math.floor(Number(maxItemChars) || 0))
  if (turnCap <= 0 || itemCap <= 0) return []
  const minRemaining = Math.min(MIN_REMAINING_BUDGET_CHARS, itemCap)
  let remaining = turnCap

  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const tool = str(raw.tool).trim()
    const rawText = normalizeText(raw.text)
    if (!tool || !rawText) continue
    const query = summarizeToolQuery(raw.query)
    const headerOverhead = tool.length + 2 + (query ? query.length + 1 : 0) + 1
    const prefixOverhead = (items.length === 0 ? BLOCK_HEADER.length : 0) + SECTION_SEPARATOR.length + headerOverhead
    const availableForText = remaining - prefixOverhead
    if (availableForText <= 0) {
      if (items.length > 0) break
      continue
    }
    if (items.length > 0 && availableForText < minRemaining) break
    const budget = Math.min(itemCap, availableForText)
    const { text, truncated } = truncateText(rawText, budget)
    if (!text) continue
    const wasTruncated = truncated || raw.truncated === true
    items.push({
      tool,
      ...(query ? { query } : {}),
      text,
      ...(wasTruncated ? { truncated: true } : {})
    })
    remaining -= prefixOverhead + text.length
    if (remaining <= 0) break
  }
  return items
}

/**
 * 从原生 session 的当轮事件中提取符合条件的前台工具成功结果（做有界截断，准备落盘 chat.messages[i]）。
 */
export function extractTurnForegroundToolResults(session, turn, {
  capabilityFor,
  maxItemChars = MAX_TOOL_RESULT_ITEM_CHARS,
  maxTurnChars = MAX_TOOL_RESULT_TURN_CHARS
} = {}) {
  const turnNumber = Number(turn)
  if (!session || !Number.isSafeInteger(turnNumber) || turnNumber <= 0) return []
  const byTurn = sessionScanState(session).toolCallsByTurn
  const turnEvents = byTurn.get(turnNumber)
  if (!Array.isArray(turnEvents) || turnEvents.length === 0) return []

  const calls = new Map()
  for (const event of turnEvents) {
    if (event?.type !== 'tool/call') continue
    const data = event.data
    if (!data) continue
    const callId = str(data.callId).trim()
    const name = str(data.name).trim()
    if (!callId || !name || calls.has(callId)) continue
    calls.set(callId, { name, arguments: data.arguments })
  }
  if (calls.size === 0) return []

  const collected = []
  const seenCallIds = new Set()
  for (const event of turnEvents) {
    if (event?.type !== 'tool/result') continue
    const data = event.data
    if (!data || data.error) continue
    for (const result of toolResultsOf(data.message)) {
      const callId = str(result.toolCallId).trim()
      if (!callId || seenCallIds.has(callId) || result.isError) continue
      const call = calls.get(callId)
      if (!call || !isRetainedForegroundTool(call.name, { capabilityFor })) continue
      seenCallIds.add(callId)
      const text = (Array.isArray(result.content) ? result.content : [])
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
      const cleaned = normalizeText(text)
      if (!cleaned) continue
      collected.push({
        tool: call.name,
        query: summarizeToolQuery(call.arguments),
        text: cleaned
      })
    }
  }

  return normalizeForegroundToolResults(collected, { maxItemChars, maxTurnChars })
}

function renderItemLines(items) {
  return items.map(item => {
    const header = item.query ? `[${item.tool}] ${item.query}` : `[${item.tool}]`
    return `${header}\n${item.text}`
  })
}

/**
 * 将持久化在 chat.messages[i].foregroundToolResults 的记录确定性渲染为历史投影只读参考块。
 */
export function formatForegroundToolResultsBlock(items) {
  const normalized = normalizeForegroundToolResults(items)
  if (normalized.length === 0) return ''
  const body = neutralizeTurnToolResultsTags([BLOCK_HEADER, ...renderItemLines(normalized)].join(SECTION_SEPARATOR))
  return promptSection('turn_tool_results', body)
}

/**
 * 将持久化在 chat.messages[i].foregroundToolResults 的记录格式化为剧情压缩摘要输入文本。
 */
export function formatForegroundToolResultsForCompaction(items) {
  const normalized = normalizeForegroundToolResults(items)
  if (normalized.length === 0) return ''
  return '[资料检索记录]\n' + renderItemLines(normalized).join('\n\n')
}
