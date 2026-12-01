// 后台任务最小字数限制：开启后，仅当本轮正文字数严格大于设定阈值时才自动继续后台任务。

export const DEFAULT_BACKGROUND_TASK_MIN_CHARS = 50
export const MIN_BACKGROUND_TASK_MIN_CHARS = 1
export const MAX_BACKGROUND_TASK_MIN_CHARS = 100000

export function normalizeBackgroundTaskMinChars(value) {
  return Number.isSafeInteger(value) && value >= MIN_BACKGROUND_TASK_MIN_CHARS && value <= MAX_BACKGROUND_TASK_MIN_CHARS
    ? value
    : DEFAULT_BACKGROUND_TASK_MIN_CHARS
}

export function replyCharCount(replyOrText) {
  let raw = ''
  if (typeof replyOrText === 'string') {
    raw = replyOrText
  } else if (replyOrText && typeof replyOrText === 'object') {
    const text = replyOrText.text !== undefined && replyOrText.text !== null ? String(replyOrText.text) : ''
    raw = text.trim() !== '' ? text : String(replyOrText.sourceText ?? text)
  }
  return [...raw.trim()].length
}

export function latestAssistantReply(chat) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === 'assistant') return message
  }
  return null
}

/**
 * 检查本轮回复是否达到后台任务触发的最小字数要求（需严格大于阈值）。
 * 未开启开关或属于开场白（greeting）时放行。
 */
export function checkBackgroundTaskMinChars(settings, replyOrText) {
  const minChars = normalizeBackgroundTaskMinChars(settings?.backgroundTaskMinChars)
  if (settings?.backgroundTaskMinCharsEnabled !== true) {
    return { allowed: true, enabled: false, minChars, chars: null }
  }
  if (replyOrText && typeof replyOrText === 'object' && replyOrText.greeting === true) {
    return { allowed: true, enabled: true, minChars, chars: replyCharCount(replyOrText), greeting: true }
  }
  const chars = replyCharCount(replyOrText)
  return { allowed: chars > minChars, enabled: true, minChars, chars }
}
