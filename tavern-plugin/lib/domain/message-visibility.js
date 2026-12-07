import { legacyMessageUid, validMessageUid } from './message-uid.js'
import { sessionScanState } from './session-events.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function integer(value, minimum = 0) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= minimum ? number : null
}

function storageRevision(chat) {
  return integer(chat?._storageRevision) ?? integer(chat?.revision) ?? 0
}

export function isMessageHidden(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

export function normalizeMessageVisibilityTarget(input) {
  if (!input || typeof input !== 'object' || !['user', 'assistant'].includes(input.role)) {
    throw new Error('消息隐藏目标无效')
  }
  if (typeof input.hidden !== 'boolean') {
    throw new Error('隐藏状态必须是布尔值')
  }
  const messageIndex = integer(input.messageIndex)
  if (messageIndex === null) {
    throw new Error('消息隐藏目标缺少有效楼层位置')
  }
  const revision = input.revision === undefined || input.revision === null ? null : integer(input.revision)
  if (input.revision !== undefined && input.revision !== null && revision === null) {
    throw new Error('消息隐藏目标版本无效')
  }
  const messageUid = validMessageUid(input.messageUid) ? input.messageUid : null
  if (input.messageUid !== undefined && input.messageUid !== null && input.messageUid !== '' && !messageUid) {
    throw new Error('消息隐藏目标标识无效')
  }
  const text = typeof input.text === 'string' ? input.text : undefined
  return {
    role: input.role,
    messageIndex,
    revision,
    hidden: input.hidden,
    ...(messageUid ? { messageUid } : {}),
    ...(text !== undefined ? { text } : {})
  }
}

export function resolveMessageVisibilityRow(chat, target) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  if (target.messageUid) {
    const candidates = []
    for (let index = 0; index < messages.length; index += 1) {
      const row = messages[index]
      if (!row || typeof row !== 'object') continue
      if (legacyMessageUid(row, index) === target.messageUid) candidates.push({ row, index })
    }
    if (candidates.length !== 1 || candidates[0].row.role !== target.role || candidates[0].row.placeholder === true) {
      throw new Error('这条消息已变化，请刷新后重试')
    }
    return candidates[0]
  }
  const row = messages[target.messageIndex]
  if (!row || typeof row !== 'object' || row.role !== target.role || row.placeholder === true) {
    throw new Error('这条消息已变化，请刷新后重试')
  }
  if (typeof target.text === 'string') {
    if (target.text !== str(row.text)) throw new Error('剧情已变化，请刷新后重试')
  } else if (target.revision !== null && storageRevision(chat) !== target.revision) {
    throw new Error('剧情已变化，请刷新后重试')
  }
  return { row, index: target.messageIndex }
}

function applyHiddenState(row, hidden) {
  const before = isMessageHidden(row)
  if (hidden) {
    row.tavernHidden = true
  } else {
    delete row.tavernHidden
    delete row.is_hidden
    delete row.hidden
  }
  return before !== hidden
}

function hiddenPatchChanges(row, index, hidden, lifecycleRevision) {
  const changes = []
  if (hidden) {
    if (row.tavernHidden !== true) {
      changes.push({ op: 'set', path: ['messages', index, 'tavernHidden'], value: true })
    }
  } else {
    if (Object.hasOwn(row, 'tavernHidden')) changes.push({ op: 'delete', path: ['messages', index, 'tavernHidden'] })
    if (Object.hasOwn(row, 'is_hidden')) changes.push({ op: 'delete', path: ['messages', index, 'is_hidden'] })
    if (Object.hasOwn(row, 'hidden')) changes.push({ op: 'delete', path: ['messages', index, 'hidden'] })
  }
  if (changes.length > 0) {
    changes.push({ op: 'set', path: ['tavernHelperLifecycleRevision'], value: lifecycleRevision })
  }
  return changes
}

function lastSelectableIndex(messages, role = null) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const row = messages[index]
    if (!row || typeof row !== 'object' || row.placeholder === true) continue
    if (!['user', 'assistant'].includes(row.role)) continue
    if (role && row.role !== role) continue
    return index
  }
  return -1
}

function tokenizeSlashArgs(rawInput) {
  const source = str(rawInput).trim()
  if (!source) return []
  const tokens = []
  let current = ''
  let quote = ''
  let escaped = false
  let hasToken = false
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (escaped) {
      current += ch
      escaped = false
      hasToken = true
      continue
    }
    if (ch === '\\') {
      escaped = true
      hasToken = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ''
      else current += ch
      hasToken = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += ch
    hasToken = true
  }
  if (escaped) current += '\\'
  if (quote) throw new Error('命令引号未闭合')
  if (hasToken) tokens.push(current)
  return tokens
}

function expandIndexMacros(text, messages) {
  return text.replace(/\{\{\s*(lastMessageId|lastUserMessageId|lastCharMessageId)\s*\}\}/gi, (_match, macro) => {
    const key = macro.toLowerCase()
    if (key === 'lastusermessageid') return String(lastSelectableIndex(messages, 'user'))
    if (key === 'lastcharmessageid') return String(lastSelectableIndex(messages, 'assistant'))
    return String(lastSelectableIndex(messages))
  })
}

function parseBooleanFlag(raw, key) {
  const value = str(raw).trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(value)) return true
  if (['false', '0', 'no', 'off'].includes(value)) return false
  throw new Error(`参数 ${key} 需要布尔值（true/false）`)
}

function matchesSpeakerName(row, nameFilter, chat) {
  const target = str(nameFilter).trim().toLowerCase()
  if (!target) return true
  if (str(row?.name).trim().toLowerCase() === target) return true
  const userName = str(chat?.macroState?.userName).trim().toLowerCase()
  const charName = str(chat?.cardName || chat?.cardDefinitionSnapshot?.name).trim().toLowerCase()
  const userAliases = new Set(['user', 'you', '玩家', '你', ...(userName ? [userName] : [])])
  const charAliases = new Set(['char', 'assistant', 'ai', '角色', ...(charName ? [charName] : [])])
  if (row?.role === 'user' && userAliases.has(target)) return true
  if (row?.role === 'assistant' && charAliases.has(target)) return true
  return false
}

/**
 * 解析 SillyTavern 风格的 `/hide` 与 `/unhide` 参数。
 * 支持：单编号（5、-1）、闭区间（0-10、0-、0-last、0--2、-3--1）、all、
 * 常用宏（{{lastMessageId}}、{{lastUserMessageId}}、{{lastCharMessageId}}）
 * 以及命名参数 name=<名称>、unhide=true|false。
 */
export function parseMessageVisibilityCommand(rawInput, { defaultHidden = true, messages = [] } = {}) {
  const tokens = tokenizeSlashArgs(rawInput)
  let hidden = defaultHidden === true
  let nameFilter = ''
  const positional = []

  for (const token of tokens) {
    const named = /^([a-zA-Z_][\w-]*)=(.*)$/.exec(token)
    if (named) {
      const key = named[1].toLowerCase()
      const value = named[2]
      if (key === 'name') {
        nameFilter = value.trim()
        if (!nameFilter) throw new Error('参数 name 不能为空')
        continue
      }
      if (key === 'unhide') {
        hidden = !parseBooleanFlag(value, 'unhide')
        continue
      }
      throw new Error(`不支持的参数：${named[1]}`)
    }
    positional.push(token)
  }

  const commandName = defaultHidden ? '/hide' : '/unhide'
  const usage = `用法：${commandName} <编号|起始-结束|all> [name=名称]，例如 ${commandName} 5、${commandName} 0-10、${commandName} 0-{{lastMessageId}}`
  const list = Array.isArray(messages) ? messages : []
  const count = list.length

  if (positional.length === 0) {
    if (hidden && !nameFilter) throw new Error(usage)
    return {
      hidden,
      nameFilter,
      all: true,
      start: count > 0 ? 0 : -1,
      end: count - 1
    }
  }

  // 允许用户在范围连接符两侧敲空格（如 "0 - 10"）
  const combined = expandIndexMacros(positional.join(' '), list).replace(/\s*-\s*/g, '-').trim()
  if (/^(?:all|\*)$/i.test(combined)) {
    return {
      hidden,
      nameFilter,
      all: true,
      start: count > 0 ? 0 : -1,
      end: count - 1
    }
  }

  if (count === 0) {
    throw new Error('当前对话还没有可操作的消息')
  }

  const single = /^(-?\d+)$/.exec(combined)
  if (single) {
    const rawIndex = Number(single[1])
    const resolved = rawIndex < 0 ? count + rawIndex : rawIndex
    if (!Number.isSafeInteger(resolved) || resolved < 0 || resolved >= count) {
      throw new Error(`消息编号 ${rawIndex} 超出范围（当前有效编号：0–${count - 1}）`)
    }
    return { hidden, nameFilter, all: false, start: resolved, end: resolved }
  }

  const range = /^(-?\d+)-(-?\d+|last)?$/i.exec(combined)
  if (!range) {
    throw new Error(`无法识别消息范围「${positional.join(' ')}」。${usage}`)
  }

  const rawStart = Number(range[1])
  let start = rawStart < 0 ? count + rawStart : rawStart
  let end
  if (!range[2] || range[2].toLowerCase() === 'last') {
    end = count - 1
  } else {
    const rawEnd = Number(range[2])
    end = rawEnd < 0 ? count + rawEnd : rawEnd
  }
  if (start > end) [start, end] = [end, start]
  if (end < 0 || start >= count) {
    throw new Error(`消息范围 ${positional.join(' ')} 超出当前对话范围（当前有效编号：0–${count - 1}）`)
  }
  start = Math.max(0, start)
  end = Math.min(count - 1, end)
  return { hidden, nameFilter, all: false, start, end }
}

export function formatMessageVisibilityCommandResult(result) {
  const action = result.hidden ? '隐藏' : '取消隐藏'
  const stateLabel = result.hidden ? '隐藏' : '可见'
  const effect = result.hidden ? '不再发送给模型' : '已恢复发送给模型'
  if (result.matchedCount === 0) {
    return result.nameFilter
      ? `未找到匹配「${result.nameFilter}」的可操作消息`
      : '指定范围内没有可操作的消息'
  }
  const indices = Array.isArray(result.indices) ? result.indices : []
  if (result.changedCount === 0) {
    if (result.matchedCount === 1 && indices.length === 1) {
      return `第 #${indices[0]} 条消息已处于${stateLabel}状态`
    }
    return `匹配的 ${result.matchedCount} 条消息已全部处于${stateLabel}状态`
  }
  if (result.matchedCount === 1 && indices.length === 1) {
    return `已${action}第 #${indices[0]} 条消息（${effect}）`
  }
  const rangeText = indices.length > 0
    ? (indices[0] === indices.at(-1) ? `#${indices[0]}` : `#${indices[0]}–#${indices.at(-1)}`)
    : ''
  if (result.changedCount === result.matchedCount) {
    return `已${action} ${result.changedCount} 条消息${rangeText ? `（${rangeText}）` : ''}，${effect}`
  }
  return `已${action} ${result.changedCount} 条消息（共匹配 ${result.matchedCount} 条${rangeText ? `，范围 ${rangeText}` : ''}），${effect}`
}

export function createMessageVisibility({ chats, sessions, view }) {
  const pending = new Set()

  function assertForegroundIdle(chat, agent) {
    const scan = agent?.session ? sessionScanState(agent.session) : null
    const started = scan ? scan.lastTurnStartIndex : -1
    const ended = scan ? scan.lastTurnEndIndex : -1
    if ((agent?.phase?.kind && agent.phase.kind !== 'idle') || started > ended || chat?.regenInProgress === true) {
      throw new Error('请等待当前生成完成后再隐藏或取消隐藏消息')
    }
  }

  async function tryFastPatch(chatId, sessionId, agent, target) {
    if (typeof chats.readSlice !== 'function' || typeof chats.patch !== 'function') return null
    const slice = await chats.readSlice(chatId, [target.messageIndex], ['id', 'sessionId', 'mode', 'regenInProgress', 'tavernHelperLifecycleRevision', '_storageRevision'])
    if (!slice?.chat || slice.denseMessages !== true || slice.chat.sessionId !== sessionId) return null
    if (!['story', 'script'].includes(slice.chat.mode || 'story')) throw new Error('当前对话不支持隐藏消息')
    assertForegroundIdle(slice.chat, agent)
    const row = slice.chat.messages?.[0]
    if (!row || typeof row !== 'object' || row.role !== target.role || row.placeholder === true) return null
    if (target.messageUid && legacyMessageUid(row, target.messageIndex) !== target.messageUid) return null
    if (!target.messageUid) {
      if (typeof target.text === 'string' && target.text !== str(row.text)) return null
      if (typeof target.text !== 'string' && target.revision !== null && storageRevision(slice.chat) !== target.revision) return null
    }
    const uid = legacyMessageUid(row, target.messageIndex)
    const alreadySame = isMessageHidden(row) === target.hidden
    if (alreadySame) {
      return {
        hidden: target.hidden,
        changed: false,
        messageIndex: target.messageIndex,
        messageUid: uid,
        revision: storageRevision(slice.chat)
      }
    }
    const nextLifecycle = Math.max(0, Number(slice.chat.tavernHelperLifecycleRevision) || 0) + 1
    const changes = hiddenPatchChanges(row, target.messageIndex, target.hidden, nextLifecycle)
    const saved = await chats.patch(chatId, storageRevision(slice.chat), changes, {
      source: target.hidden ? 'foreground.message-hide' : 'foreground.message-unhide',
      returnProjection: ['id', '_storageRevision']
    })
    if (!saved) return null
    return {
      hidden: target.hidden,
      changed: true,
      messageIndex: target.messageIndex,
      messageUid: uid,
      revision: storageRevision(saved)
    }
  }

  async function setHidden(args) {
    const sessionId = str(args?.sessionId)
    if (!sessionId) throw new Error('缺少会话')
    if (pending.has(sessionId)) throw new Error('正在更新消息隐藏状态，请稍候')
    const target = normalizeMessageVisibilityTarget(args)
    pending.add(sessionId)
    try {
      const agent = sessions.get(sessionId)
      const head = typeof chats.headerForSession === 'function'
        ? await chats.headerForSession(sessionId, ['id', 'sessionId', 'mode', 'regenInProgress'])
        : await chats.forSession(sessionId)
      if (!head) throw new Error('会话不存在')
      if (!['story', 'script'].includes(head.mode || 'story')) throw new Error('当前对话不支持隐藏消息')
      assertForegroundIdle(head, agent)

      const fast = await tryFastPatch(head.id, sessionId, agent, target)
      if (fast) {
        return {
          ...fast,
          view: await view(sessionId)
        }
      }

      let outcome = null
      const saved = await chats.update(head.id, current => {
        if (current.sessionId !== sessionId) throw new Error('会话已切换，请刷新后重试')
        if (!['story', 'script'].includes(current.mode || 'story')) throw new Error('当前对话不支持隐藏消息')
        assertForegroundIdle(current, agent)
        const match = resolveMessageVisibilityRow(current, target)
        const uid = legacyMessageUid(match.row, match.index)
        const changed = applyHiddenState(match.row, target.hidden)
        if (!changed) {
          outcome = { hidden: target.hidden, changed: false, messageIndex: match.index, messageUid: uid, revision: storageRevision(current) }
          return undefined
        }
        current.tavernHelperLifecycleRevision = Math.max(0, Number(current.tavernHelperLifecycleRevision) || 0) + 1
        outcome = { hidden: target.hidden, changed: true, messageIndex: match.index, messageUid: uid, revision: storageRevision(current) + 1 }
        return current
      }, { source: target.hidden ? 'foreground.message-hide' : 'foreground.message-unhide' })

      if (!outcome) throw new Error('消息隐藏状态未提交，请刷新后重试')
      const revision = saved ? storageRevision(saved) : outcome.revision
      return {
        ...outcome,
        revision,
        view: await view(sessionId)
      }
    } finally {
      pending.delete(sessionId)
    }
  }

  async function setHiddenRange({ sessionId: rawSessionId, rawInput = '', hidden = true } = {}) {
    const sessionId = str(rawSessionId)
    if (!sessionId) throw new Error('缺少会话')
    if (pending.has(sessionId)) throw new Error('正在更新消息隐藏状态，请稍候')
    pending.add(sessionId)
    try {
      const agent = sessions.get(sessionId)
      const head = typeof chats.headerForSession === 'function'
        ? await chats.headerForSession(sessionId, ['id', 'sessionId', 'mode', 'regenInProgress'])
        : await chats.forSession(sessionId)
      if (!head) throw new Error('当前会话没有绑定酒馆对话')
      if (!['story', 'script'].includes(head.mode || 'story')) throw new Error('当前对话不支持隐藏消息')
      assertForegroundIdle(head, agent)

      let outcome = null
      const saved = await chats.update(head.id, current => {
        if (current.sessionId !== sessionId) throw new Error('会话已切换，请刷新后重试')
        if (!['story', 'script'].includes(current.mode || 'story')) throw new Error('当前对话不支持隐藏消息')
        assertForegroundIdle(current, agent)
        const messages = Array.isArray(current.messages) ? current.messages : []
        const parsed = parseMessageVisibilityCommand(rawInput, { defaultHidden: hidden, messages })
        const matched = []
        let changedCount = 0
        if (parsed.start >= 0 && parsed.end >= parsed.start) {
          for (let index = parsed.start; index <= parsed.end && index < messages.length; index += 1) {
            const row = messages[index]
            if (!row || typeof row !== 'object' || row.placeholder === true) continue
            if (!['user', 'assistant'].includes(row.role)) continue
            if (parsed.nameFilter && !matchesSpeakerName(row, parsed.nameFilter, current)) continue
            matched.push(index)
            if (applyHiddenState(row, parsed.hidden)) changedCount += 1
          }
        }
        outcome = {
          hidden: parsed.hidden,
          nameFilter: parsed.nameFilter,
          matchedCount: matched.length,
          changedCount,
          indices: matched,
          start: parsed.start,
          end: parsed.end,
          revision: storageRevision(current) + (changedCount > 0 ? 1 : 0)
        }
        if (changedCount === 0) return undefined
        current.tavernHelperLifecycleRevision = Math.max(0, Number(current.tavernHelperLifecycleRevision) || 0) + 1
        return current
      }, { source: hidden ? 'foreground.message-hide-command' : 'foreground.message-unhide-command' })

      if (!outcome) throw new Error('消息隐藏状态未提交，请刷新后重试')
      const revision = saved ? storageRevision(saved) : outcome.revision
      return {
        ...outcome,
        revision,
        text: formatMessageVisibilityCommandResult(outcome),
        view: typeof view === 'function' ? await view(sessionId) : null
      }
    } finally {
      pending.delete(sessionId)
    }
  }

  return Object.freeze({ setHidden, setHiddenRange })
}
