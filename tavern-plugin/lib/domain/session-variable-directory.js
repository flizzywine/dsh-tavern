import { promptSection, promptSectionBody } from './prompt-section.js'
import { appendSessionEvent, sessionScanState } from './session-events.js'
import { legacyMessageUid } from './message-uid.js'
import { isUnloadedMessage } from './scoped-messages.js'
import {
  filterDirectoryEntriesForForeground,
  hasForegroundHiddenRules,
  isSubtreeHiddenFromForeground
} from './mvu-foreground-visibility.js'

// Prompt prose source. Keys are stable; interpolation arguments are data.
export const PROMPT_PROSE = Object.freeze({
  p001: "A one-time index of variable paths and types, taken after initialization. It holds no current values and may be incomplete; arrays list only the container. For latest values or more paths, call tavern_read_variables with list, search or read; paths are relative to stat_data.\n"
})


const name = 'tavern:variable-directory'
export function sessionVariableDirectorySection(session) {
  if (!session) return null
  const event = sessionScanState(session).variableDirectoryById.get('tavern-variable-directory:' + session.id)
  return event?.data?.source?.sections?.find(section => section.name === name) || null
}

function isHiddenRow(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

function findRegenerationTargetIndex(chat, messages) {
  if (chat?.regenInProgress !== true || !chat?.regenRecovery || typeof chat.regenRecovery !== 'object') return -1
  if (chat.regenRecovery.unansweredTail === true) return -1
  const targetUid = typeof chat.regenRecovery.targetMessageUid === 'string' ? chat.regenRecovery.targetMessageUid.trim() : ''
  if (targetUid) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const row = messages[i]
      if (!row || row.stub) continue
      if (row.messageUid === targetUid) return i
      try {
        if (legacyMessageUid(row, i) === targetUid) return i
      } catch { /* ignore */ }
    }
  }
  return messages.findLastIndex(row => row?.regenerationDiscarded === true)
}

/**
 * 解析当前回合之前权威有效的 stat_data（重生成时自动排除目标楼层及其之后，
 * 同时跳过占位行、丢弃行与隐藏行）。
 */
export function currentVariableDirectoryState(chat) {
  if (!chat || typeof chat !== 'object' || !Array.isArray(chat.messages)) {
    return { known: false, statData: null }
  }
  const messages = chat.messages
  const targetIdx = findRegenerationTargetIndex(chat, messages)
  const end = targetIdx >= 0 ? targetIdx : messages.length
  for (let i = end - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (isUnloadedMessage(message)) return { known: false, statData: null }
    if (!message || message.role === 'tavern-helper' || message.placeholder === true || message.regenerationDiscarded === true || isHiddenRow(message)) {
      continue
    }
    const value = message.variables?.[message.swipeId || 0]?.stat_data
    if (value && typeof value === 'object') return { known: true, statData: value }
  }
  if (end === 0 && chat.variables?.stat_data && typeof chat.variables.stat_data === 'object') {
    return { known: true, statData: chat.variables.stat_data }
  }
  return { known: true, statData: null }
}

function pathExistsInStatData(statData, pointer) {
  if (!statData || typeof statData !== 'object' || typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return false
  }
  const segments = pointer.slice(1).split('/').map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
  let current = statData
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') return false
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return false
      const index = Number(segment)
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length) return false
      current = current[index]
    } else {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return false
      current = current[segment]
    }
  }
  return true
}

/**
 * 将已冻结的 <variable_directory> 投影到当前权威有效历史状态：
 * - 若所有路径在当前有效 stat_data 中均存在，原样返回原对象（逐字节不变，保持 Prompt Cache）；
 * - 若因删楼、回滚或重生成导致部分路径已不存在（幽灵路径），剔除这些废弃路径；
 * - 若当前有效历史中已无任何 stat_data，省略该目录段。
 */
export function projectVariableDirectorySection(section, chat, foregroundPolicy = null) {
  if (!section || typeof section.text !== 'string' || !chat || !['story', 'script'].includes(chat?.mode || 'story')) {
    return section || null
  }
  if (foregroundPolicy?.hideDirectory === true) return null
  const { known, statData } = currentVariableDirectoryState(chat)
  if (!known) return section
  if (!statData) return null

  const body = promptSectionBody('variable_directory', section.text)
  const listStart = body.indexOf('[')
  if (listStart < 0) return section
  const prefix = body.slice(0, listStart)
  const jsonText = body.slice(listStart).trim()
  let entries
  try {
    entries = JSON.parse(jsonText)
  } catch {
    return section
  }
  if (!Array.isArray(entries)) return section

  let kept = entries.filter(entry => typeof entry?.path === 'string' && pathExistsInStatData(statData, entry.path))
  if (hasForegroundHiddenRules(foregroundPolicy)) {
    kept = filterDirectoryEntriesForForeground(kept, foregroundPolicy, statData)
  }
  if (kept.length === entries.length) return section
  if (kept.length === 0) return null
  return {
    ...section,
    text: promptSection('variable_directory', prefix + JSON.stringify(kept))
  }
}

/**
 * The directory sits in the system prompt, which must stay byte-identical once a
 * model has answered under it (prompt cache, reasoning signatures). So it can only
 * be frozen before the session's first request; later stat_data never adds it.
 */
export function variableDirectoryOpen(session) {
  if (!session) return true
  const scan = sessionScanState(session)
  return !sessionVariableDirectorySection(session) && !scan.hasRequestHeader
}

/** Freeze discovery once; current values remain available through the read tool. */
export function ensureSessionVariableDirectory(session, chat, foregroundPolicy = null) {
  if (foregroundPolicy?.hideDirectory === true) return null
  if (!['story', 'script'].includes(chat?.mode || 'story') || !variableDirectoryOpen(session)) return null
  const { statData: state } = currentVariableDirectoryState(chat)
  if (!state) return null
  const filterHidden = hasForegroundHiddenRules(foregroundPolicy)
  const entries = []
  let bytes = 0
  const escape = key => key.replace(/~/g, '~0').replace(/\//g, '~1')
  function visit(value, path, depth) {
    if (entries.length >= 100 || depth > 8) return
    for (const key of Object.keys(value)) {
      if (key.startsWith('$') || key.startsWith('__') || key === 'constructor') continue
      const child = value[key], pointer = path + '/' + escape(key)
      if (filterHidden && isSubtreeHiddenFromForeground(foregroundPolicy, pointer, child, state)) continue
      if (entries.length >= 100) break
      const type = child === null ? 'null' : Array.isArray(child) ? 'array' : typeof child
      const entry = { path: pointer, type }
      const size = JSON.stringify(entry).length
      if (pointer.length > 1024 || bytes + size > 6000) continue
      bytes += size
      entries.push(entry)
      if (child && type === 'object') visit(child, pointer, depth + 1)
    }
  }
  visit(state, '', 0)
  if (!entries.length) return null
  return appendSessionEvent(session, 'user/message', {
    id: 'tavern-variable-directory:' + session.id, role: 'user', content: [],
    source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name,
      text: promptSection('variable_directory', PROMPT_PROSE.p001 + JSON.stringify(entries)) }] }
  }, { surfaceOp: 'append' })
}
