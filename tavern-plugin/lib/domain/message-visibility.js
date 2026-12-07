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

  return Object.freeze({ setHidden })
}
