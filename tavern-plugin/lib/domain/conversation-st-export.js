import { isMessageHidden } from './message-visibility.js'

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function safeClone(value, fallback = undefined) {
  try {
    return structuredClone(value)
  } catch {
    try {
      return JSON.parse(JSON.stringify(value))
    } catch {
      return fallback
    }
  }
}

function safeIsoTimestamp(value, fallback = '') {
  if (value === undefined || value === null || value === '') return fallback
  const ms = typeof value === 'number' ? value : Date.parse(String(value))
  if (!Number.isFinite(ms)) return fallback
  try {
    return new Date(ms).toISOString()
  } catch {
    return fallback
  }
}

function safeFilename(value) {
  const name = str(value)
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 100)
  return name || '对话记录'
}

/**
 * Convert an authoritative DSH Tavern chat object into SillyTavern `.jsonl` rows
 * (header + message rows), preserving timestamps, active swipes, helper roles,
 * chat metadata, and per-swipe MVU `variables`.
 */
export function dshChatToStJsonl(chat, optionsOrUserName = undefined) {
  if (!chat || typeof chat !== 'object') return []
  const explicitUser = typeof optionsOrUserName === 'string'
    ? optionsOrUserName.trim()
    : str(optionsOrUserName?.userName).trim()
  const fallbackUser = typeof optionsOrUserName === 'object' && optionsOrUserName
    ? str(optionsOrUserName.fallbackUserName).trim()
    : ''
  const userName = explicitUser
    || str(chat.macroState?.userName).trim()
    || str(chat.playerPersona?.name).trim()
    || fallbackUser
    || 'User'
  const charName = str(chat.cardName || chat.cardDefinitionSnapshot?.name).trim() || 'Character'

  const chatMetadata = {
    dsh_session_id: str(chat.sessionId || chat.id),
    note_prompt: '',
    ...(isPlainObject(chat.tavernPluginMetadata) ? safeClone(chat.tavernPluginMetadata, {}) : {}),
    ...(isPlainObject(chat.chatMetadata) ? safeClone(chat.chatMetadata, {}) : {}),
  }
  if (isPlainObject(chat.variables) && Object.keys(chat.variables).length > 0 && !Object.hasOwn(chatMetadata, 'variables')) {
    chatMetadata.variables = safeClone(chat.variables, {})
  }

  const header = {
    user_name: userName,
    character_name: charName,
    create_date: safeIsoTimestamp(chat.createdAt, new Date().toISOString()),
    chat_metadata: chatMetadata,
  }

  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const rows = [header]
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue
    if (msg.placeholder === true || msg.stub === true || msg.regenerationDiscarded === true) continue

    let effectiveRole = msg.role
    if (msg.role === 'tavern-helper') {
      effectiveRole = msg.tavernRole === 'user' || msg.tavernRole === 'system' ? msg.tavernRole : 'assistant'
    }
    const isUser = effectiveRole === 'user'

    const rawSwipeId = Number.isInteger(msg.swipeId)
      ? msg.swipeId
      : (Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0)
    const rawSwipes = Array.isArray(msg.swipes)
      ? msg.swipes.map(item => (typeof item === 'string' ? item : ''))
      : []
    const clampedSwipeId = rawSwipes.length > 0
      ? Math.max(0, Math.min(rawSwipeId, rawSwipes.length - 1))
      : 0

    let text = ''
    if (isUser) {
      text = typeof msg.text === 'string'
        ? msg.text
        : (typeof msg.content === 'string' ? msg.content : (typeof msg.sourceText === 'string' ? msg.sourceText : ''))
    } else {
      const swipeText = rawSwipes.length > 0 ? rawSwipes[clampedSwipeId] : ''
      // The saved projection freezes macro results, including an intentionally empty result.
      if (typeof msg.projectionText === 'string') text = msg.projectionText
      // Legacy edits updated sourceText but not necessarily the cached swipe.
      else if (!msg.bodyEdit && swipeText && /\{\{|<(?:user|char|bot)>/i.test(msg.sourceText) && !/\{\{|<(?:user|char|bot)>/i.test(swipeText)) text = swipeText
      else if (typeof msg.sourceText === 'string' && msg.sourceText !== '') text = msg.sourceText
      else if (swipeText) text = swipeText
      else if (typeof msg.content === 'string' && msg.content !== '') text = msg.content
      else if (typeof msg.text === 'string') text = msg.text
    }

    const swipes = rawSwipes.length > 0 ? rawSwipes : [text]
    swipes[clampedSwipeId] = text

    const row = {
      name: isUser ? (explicitUser || str(msg.name).trim() || userName) : (str(msg.name).trim() || charName),
      is_user: isUser,
      is_system: effectiveRole === 'system' || isMessageHidden(msg),
      send_date: safeIsoTimestamp(msg.ts ?? msg.createdAt, ''),
      mes: text,
      swipes,
      swipe_id: clampedSwipeId,
      extra: isPlainObject(msg.extra) ? safeClone(msg.extra, {}) : {},
    }
    if (Array.isArray(msg.variables) && msg.variables.length > 0) {
      const clonedVars = safeClone(msg.variables)
      if (Array.isArray(clonedVars) && clonedVars.length > 0) {
        if (rawSwipes.length === 0 && rawSwipeId > 0) {
          if (clonedVars[rawSwipeId] !== undefined) row.variables = [clonedVars[rawSwipeId]]
        } else {
          row.variables = clonedVars
        }
      }
    }
    rows.push(row)
  }
  return rows
}

/** Export a DSH Tavern conversation as SillyTavern-compatible `.jsonl` text. */
export function createConversationStJsonlExport(chat, options = {}) {
  const source = chat && typeof chat === 'object' ? chat : {}
  const title = safeFilename(options.title || source.title || (source.cardName ? source.cardName + '的对话' : '对话记录'))
  const rows = dshChatToStJsonl(source, { userName: options.userName })
  const messageCount = Math.max(0, rows.length - 1)
  return {
    title,
    filename: title + '.jsonl',
    text: messageCount > 0 ? rows.map(row => JSON.stringify(row)).join('\n') + '\n' : '',
    messageCount,
  }
}
