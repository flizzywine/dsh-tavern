import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { computeSceneTarget } from './scene-illustration.js'

export const GUIDE_LIMIT = 1600
export const QUEUE_LIMIT = 24
export const QUEUE_HISTORY_LIMIT = 48
export const GUIDE_PREFIX = '【侧边导演方向参考（仅作本轮大致走向参考；具体场景衔接、节奏、台词、角色反应与细节请结合当前剧情和人物性格自由发挥，不必机械照搬）】\n'

const EMBEDDED_DIRECTIVE = /<%|%>|{{|(?:^|\n)\s*@@|@INJECT|\[(?:GENERATE:|RENDER:)/i
const EXCERPT_LENGTH = 6000
const PROSE_BUDGET = 12000
const MIN_EXCERPT_LENGTH = 400
const RECENT_STORY_BUDGET = 20000
const MAX_GUIDE_SECTION_LENGTH = 16000
const MAX_CONTEXT_LENGTH = 40000

const clean = value => typeof value === 'string' ? value.trim() : ''
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const section = (name, text) => `<${name}>\n${text}\n</${name}>`

export function allowedGuideText(text) {
  return text.length > 0 && text.length <= GUIDE_LIMIT && !EMBEDDED_DIRECTIVE.test(text)
}

export function validateGuideQueueItems(items) {
  if (!Array.isArray(items) || items.length > QUEUE_LIMIT || items.some(item => typeof item !== 'string' || !allowedGuideText(clean(item)))) {
    throw new Error(`请提供最多 ${QUEUE_LIMIT} 条纯文本 Guide，每条 1 至 ${GUIDE_LIMIT} 字。`)
  }
  return items.map(clean)
}

export function normalizeGuideQueue(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (Array.isArray(raw.pending)) {
    return {
      used: Array.isArray(raw.used)
        ? raw.used.filter(entry => Number.isSafeInteger(entry?.turn) && typeof entry.text === 'string')
        : [],
      afterTurn: Number.isSafeInteger(raw.afterTurn) ? raw.afterTurn : 0,
      pending: raw.pending.filter(item => typeof item === 'string')
    }
  }
  if (Array.isArray(raw.items)) {
    return {
      used: [],
      afterTurn: Number.isSafeInteger(raw.afterTurn) ? raw.afterTurn : 0,
      pending: raw.items.filter(item => typeof item === 'string')
    }
  }
  return null
}

function messageTextVersion(message) {
  const text = clean(message?.text)
  if (!text) return ''
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function createTurnState() {
  return { inferredTurn: 1, pendingUser: false }
}

function resolvePendingUserTurn(messages, index) {
  if (!Array.isArray(messages)) return 0
  let sawAssistant = false
  for (let i = index + 1; i < messages.length; i++) {
    const next = messages[i]
    if (!next || typeof next !== 'object') continue
    if (next.role === 'user') {
      if (sawAssistant) return 0
      const explicit = Number(next.turn)
      if (explicit > 0) return explicit
      continue
    }
    if (next.role !== 'assistant') continue
    sawAssistant = true
    const explicit = Number(next.turn)
    if (explicit > 0) return explicit
    if (next.greeting === true) return 1
    if (next.regenerationDiscarded || next.stub || next.placeholder || next.incomplete || !clean(next.text)) {
      continue
    }
    return 0
  }
  return 0
}

function stepMessageTurn(state, message, messages, index = -1) {
  if (!message || typeof message !== 'object') return null
  if (message.role === 'user') {
    const wasPending = state.pendingUser
    const explicit = Number(message.turn)
    if (!wasPending) {
      const inferred = explicit > 0 ? explicit : resolvePendingUserTurn(messages, index)
      state.inferredTurn = inferred > 0 ? inferred : state.inferredTurn + 1
      state.pendingUser = true
    } else {
      const inferred = explicit > 0 ? explicit : resolvePendingUserTurn(messages, index)
      if (inferred > 0) state.inferredTurn = inferred
    }
    return state.inferredTurn
  }
  if (message.role !== 'assistant') return null
  state.pendingUser = false
  const explicit = Number(message.turn)
  const turn = Math.max(1, explicit > 0 ? explicit : (message.greeting === true ? 1 : state.inferredTurn))
  state.inferredTurn = turn
  return turn
}

export function committedStoryTurns(chat, { includeHidden = false } = {}) {
  const rows = []
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  let pendingUser = ''
  let pendingUserTurn = null
  let pendingUserExplicit = false
  const state = createTurnState()
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    const awaitingReply = state.pendingUser
    const turn = stepMessageTurn(state, message, messages, index)
    if (turn === null) continue
    if (message.role === 'assistant' && awaitingReply && !pendingUserExplicit) {
      pendingUserTurn = turn
    }
    const hidden = message.tavernHidden === true || message.is_hidden === true || message.hidden === true
    if (pendingUserTurn !== null && pendingUserTurn !== turn) {
      pendingUser = ''
      pendingUserTurn = null
      pendingUserExplicit = false
    }
    if (message.role === 'user') {
      if (hidden || !awaitingReply) {
        pendingUser = ''
        pendingUserTurn = null
        pendingUserExplicit = false
      }
      if (!hidden) {
        const text = clean(message.text)
        if (text) {
          pendingUser = text
          pendingUserTurn = turn
          pendingUserExplicit = Number(message.turn) > 0
        } else if (pendingUser && pendingUserTurn === turn && Number(message.turn) > 0) {
          pendingUserExplicit = true
        }
      }
      continue
    }
    if (message.regenerationDiscarded || message.stub || message.placeholder || message.incomplete) continue
    const text = clean(message.text)
    if (!text) continue
    if (!includeHidden && hidden) {
      pendingUser = ''
      pendingUserTurn = null
      pendingUserExplicit = false
      continue
    }
    rows.push({
      turn,
      input: pendingUserTurn === turn ? pendingUser : '',
      text,
      greeting: message.greeting === true,
      textVersion: messageTextVersion(message)
    })
    pendingUser = ''
    pendingUserTurn = null
    pendingUserExplicit = false
  }
  return rows.sort((a, b) => a.turn - b.turn)
}

function latestStartedTurn(chat) {
  const state = createTurnState()
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  let latest = 0
  for (let index = 0; index < messages.length; index++) {
    const turn = stepMessageTurn(state, messages[index], messages, index)
    if (turn !== null) latest = Math.max(latest, turn)
  }
  return latest
}

export function latestPlayTurnState(chat, { generating = false } = {}) {
  const rows = committedStoryTurns(chat)
  const last = rows.at(-1)
  if (!last) {
    return { turn: 0, textVersion: '', greeting: false, generating: Boolean(generating) }
  }
  return {
    turn: last.turn,
    textVersion: last.textVersion,
    greeting: last.greeting,
    generating: Boolean(generating)
  }
}

function analyzeGuideQueue(chat, rawQueue = chat?.directorGuideQueue, { generating = false, targetTurn: requestedTurn } = {}) {
  // Visibility affects excerpts, not whether a saved reply consumed a guide.
  const rows = committedStoryTurns(chat, { includeHidden: true })
  const currentTurn = rows.at(-1)?.turn ?? 0
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  const hasGreeting = messages.some(message => message && typeof message === 'object' && message.greeting === true)
  const hasExplicitTurn = messages.some(message => message && typeof message === 'object' && Number(message.turn) > 0)
  const hasHigherTurn = messages.some(message => message && typeof message === 'object' && Number(message.turn) > 1)
  const queue = normalizeGuideQueue(rawQueue)
  const rawStartedTurn = latestStartedTurn(chat)
  const firstStepped = messages.find(message => message && typeof message === 'object' && (message.role === 'user' || message.role === 'assistant'))
  const implicitNoGreeting = !hasGreeting && !hasExplicitTurn && firstStepped?.role === 'user'
  const unshiftedQueue = Boolean(queue && queue.used.length > 0 && !queue.used.some(entry => entry.turn === 1))
  const minUsedTurn = unshiftedQueue ? Math.min(...queue.used.map(entry => entry.turn)) : Infinity
  const shiftNoGreeting = currentTurn === 0 && implicitNoGreeting &&
    rawStartedTurn >= 2 && (requestedTurn === undefined || requestedTurn < rawStartedTurn) &&
    !(unshiftedQueue && rawStartedTurn <= minUsedTurn)
  const startedTurn = shiftNoGreeting ? rawStartedTurn - 1 : rawStartedTurn
  const effectiveAfterTurn = queue && implicitNoGreeting && !unshiftedQueue && currentTurn > 0 && queue.afterTurn > 0
    ? queue.afterTurn + 1
    : (queue?.afterTurn ?? currentTurn)
  const result = { used: [], pending: [], afterTurn: currentTurn, currentTurn, generating: Boolean(generating) }
  if (!queue) return { result, queueAfterTurn: currentTurn, startedTurn, implicitNoGreeting, unshiftedQueue, remainingRolled: [], remainingFresh: [] }

  const saved = new Set()
  for (const row of rows) if (!row.greeting) saved.add(row.turn)
  const lastSavedTurn = rows.findLast(row => !row.greeting)?.turn ?? 0
  const historyCeiling = lastSavedTurn === 0 && !hasHigherTurn ? 0 : Math.max(lastSavedTurn, startedTurn - 1)
  const usedTurns = new Set(queue.used.map(entry => entry.turn))
  let reopenedFrom = Infinity
  let sawStepped = false
  const state = createTurnState()
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    const turn = stepMessageTurn(state, message, messages, index)
    if (turn === null) continue
    if (!sawStepped && message.role === 'user' && !hasGreeting && !saved.has(1) && usedTurns.has(1) &&
        !(Number(message.turn) > 0) && resolvePendingUserTurn(messages, index) === 0) {
      reopenedFrom = 1
    }
    sawStepped = true
    if (!saved.has(turn) && (usedTurns.has(turn) || turn > historyCeiling)) {
      reopenedFrom = Math.min(reopenedFrom, turn)
    }
  }
  // Only a removed tail or an uncommitted used/tail turn reopens recorded turns.
  const rolledBack = []
  for (const entry of queue.used) {
    if (entry.turn <= historyCeiling && entry.turn < reopenedFrom) {
      result.used.push(entry)
      saved.delete(entry.turn)
    } else {
      rolledBack.push(entry)
    }
  }
  // Consume unrecorded historical turns from queue.pending before prepending rolled-back future guides.
  const orderedSaved = [...saved].sort((a, b) => a - b)
  let consumed = 0
  for (const turn of orderedSaved) {
    if (consumed === queue.pending.length) break
    if (turn > effectiveAfterTurn && turn < reopenedFrom) result.used.push({ turn, text: queue.pending[consumed++] })
  }
  rolledBack.sort((a, b) => a.turn - b.turn)
  const freshPending = queue.pending.slice(consumed)
  let rolledUsed = 0
  let freshUsed = 0
  for (const turn of orderedSaved) {
    if (turn < reopenedFrom) continue
    if (rolledUsed < rolledBack.length && turn >= rolledBack[rolledUsed].turn) {
      result.used.push({ turn, text: rolledBack[rolledUsed++].text })
    } else if (turn > effectiveAfterTurn && freshUsed < freshPending.length) {
      // Never let newly queued guides (pending after queue.afterTurn) be consumed by older saved turns.
      result.used.push({ turn, text: freshPending[freshUsed++] })
    }
  }
  const rolledSlice = rolledBack.slice(rolledUsed)
  let remainingFresh = freshPending.slice(freshUsed)
  let remainingRolled = rolledSlice
  if (rolledSlice.length > 0 && remainingFresh.length > 0) {
    let slotCursor = Math.max(currentTurn, startedTurn - 1)
    const filled = []
    for (const entry of rolledSlice) {
      let fillCursor = Math.max(slotCursor, effectiveAfterTurn)
      while (fillCursor + 1 < entry.turn && remainingFresh.length > 0) {
        slotCursor = ++fillCursor
        filled.push({ turn: slotCursor, text: remainingFresh.shift() })
      }
      slotCursor = Math.max(slotCursor + 1, entry.turn)
      filled.push(entry)
    }
    remainingRolled = filled
  }
  result.used.sort((a, b) => a.turn - b.turn)
  const floorTurn = Math.max(currentTurn, result.used.at(-1)?.turn ?? 0)
  result.afterTurn = remainingRolled.length ? Math.max(floorTurn, remainingRolled[0].turn - 1) : Math.max(floorTurn, effectiveAfterTurn)
  result.pending = [...remainingRolled.map(entry => entry.text), ...remainingFresh]
  return { result, queueAfterTurn: effectiveAfterTurn, startedTurn, implicitNoGreeting, unshiftedQueue, remainingRolled, remainingFresh }
}

export function inspectGuideQueue(chat, rawQueue = chat?.directorGuideQueue, options = {}) {
  return analyzeGuideQueue(chat, rawQueue, options).result
}

export function guideTextForChatTurn(chat, rawQueue = chat?.directorGuideQueue, storyTurn, options = {}) {
  const targetHint = Number.isSafeInteger(storyTurn) ? storyTurn : undefined
  const { result: { afterTurn, currentTurn, used }, queueAfterTurn, startedTurn, implicitNoGreeting, unshiftedQueue, remainingRolled, remainingFresh } =
    analyzeGuideQueue(chat, rawQueue, { ...options, targetTurn: targetHint })
  const targetTurn = (unshiftedQueue && implicitNoGreeting && targetHint === 1 && startedTurn === 2)
    ? 2
    : (targetHint ?? Math.max(currentTurn + 1, startedTurn))
  if (targetTurn <= afterTurn) return used.findLast(entry => entry.turn === targetTurn)?.text ?? ''
  let cursor = Math.max(afterTurn, startedTurn - 1)
  for (const entry of remainingRolled) {
    const slot = Math.max(cursor + 1, entry.turn)
    if (targetTurn < slot) return ''
    if (targetTurn === slot) return entry.text
    cursor = slot
  }
  const barrier = Math.max(currentTurn, queueAfterTurn, cursor)
  if (targetTurn <= barrier) return ''
  return remainingFresh[Math.max(0, targetTurn - barrier - 1)] ?? ''
}

export function guideSectionForChatTurn(chat, rawQueue = chat?.directorGuideQueue, storyTurn, options = {}) {
  const entry = guideTextForChatTurn(chat, rawQueue, storyTurn, options)
  return entry ? GUIDE_PREFIX + entry : ''
}

function matchesPendingQueue(queue, expected) {
  return expected === undefined || (isDeepStrictEqual(queue.pending, expected?.pending)
    && (expected.currentTurn === undefined || queue.currentTurn === expected.currentTurn))
}

const QUEUE_CHANGED = '待用 Guide 队列已变化，请查看最新列表后重试'

export function buildUpdatedGuideQueue(chat, rawQueue, items, { generating = false, expectedUsed, expectedQueue } = {}) {
  if (generating) throw new Error('请等当前正文保存后再修改 Guide 队列')
  const entries = validateGuideQueueItems(items)
  const resolved = inspectGuideQueue(chat, rawQueue, { generating })
  if (expectedUsed !== undefined && resolved.used.length !== expectedUsed) {
    throw new Error('正文已推进，请确认最新 Guide 队列后再保存')
  }
  if (!matchesPendingQueue(resolved, expectedQueue)) throw new GuideQueueEditError(QUEUE_CHANGED)
  return {
    used: resolved.used.slice(-QUEUE_HISTORY_LIMIT),
    afterTurn: resolved.currentTurn,
    pending: entries
  }
}

export function applyGuideQueueAction(chat, rawQueue, { action, position, text, items } = {}, { generating = false, expectedQueue } = {}) {
  const op = clean(action)
  if (!['append', 'insert', 'update', 'remove', 'replace'].includes(op)) {
    return { ok: false, error: '请明确指定 action："append"、"insert"、"update"、"remove" 或 "replace"。' }
  }
  if (generating) {
    return { ok: false, error: '请等当前正文保存后再修改 Guide 队列' }
  }
  const existing = inspectGuideQueue(chat, rawQueue, { generating })
  if (op !== 'append' && !matchesPendingQueue(existing, expectedQueue)) return { ok: false, error: QUEUE_CHANGED }
  const currentPending = existing.pending.slice()
  const rawItems = items !== undefined ? items : (typeof text === 'string' ? [text] : undefined)
  let nextPending, summary
  try {
    if (op === 'append') {
      const added = validateGuideQueueItems(rawItems)
      if (!added.length) return { ok: false, error: 'append 至少需要 1 条 Guide；如需清空请使用 action: "replace" 且 items: []。' }
      nextPending = validateGuideQueueItems([...currentPending, ...added])
      summary = `已追加到 Guide 队列（当前待用 ${nextPending.length} 条）`
    } else if (op === 'insert') {
      const maxPos = currentPending.length + 1
      if (!Number.isSafeInteger(position) || position < 1 || position > maxPos) {
        return { ok: false, error: `insert 的 position 须为 1 至 ${maxPos} 之间的整数。` }
      }
      const inserted = validateGuideQueueItems(rawItems)
      if (!inserted.length) return { ok: false, error: 'insert 至少需要 1 条 Guide。' }
      currentPending.splice(position - 1, 0, ...inserted)
      nextPending = validateGuideQueueItems(currentPending)
      summary = `已在第 ${position} 位插入 Guide（当前待用 ${nextPending.length} 条）`
    } else if (op === 'update') {
      if (!currentPending.length) return { ok: false, error: '当前待用队列为空，无法修改；请使用 append 或 insert 添加。' }
      if (!Number.isSafeInteger(position) || position < 1 || position > currentPending.length) {
        return { ok: false, error: `update 的 position 须为 1 至 ${currentPending.length} 之间的整数。` }
      }
      const rawText = typeof text === 'string' ? text : (Array.isArray(items) && items.length === 1 ? items[0] : undefined)
      const [updatedText] = validateGuideQueueItems([rawText])
      currentPending[position - 1] = updatedText
      nextPending = validateGuideQueueItems(currentPending)
      summary = `已修改第 ${position} 条 Guide（当前待用 ${nextPending.length} 条）`
    } else if (op === 'remove') {
      if (!currentPending.length) return { ok: false, error: '当前待用队列为空，没有可删除的条目。' }
      if (!Number.isSafeInteger(position) || position < 1 || position > currentPending.length) {
        return { ok: false, error: `remove 的 position 须为 1 至 ${currentPending.length} 之间的整数。` }
      }
      currentPending.splice(position - 1, 1)
      nextPending = currentPending
      summary = nextPending.length ? `已删除第 ${position} 条 Guide（当前待用 ${nextPending.length} 条）` : '已清空待用 Guide'
    } else {
      nextPending = validateGuideQueueItems(items)
      summary = nextPending.length ? `已更新 Guide 队列（待用 ${nextPending.length} 条）` : '已清空待用 Guide'
    }
  } catch (error) {
    return { ok: false, error: error.message }
  }
  const queue = buildUpdatedGuideQueue(chat, rawQueue, nextPending, { generating })
  return {
    ok: true,
    queue,
    pending: nextPending,
    summary,
    currentTurn: existing.currentTurn
  }
}

class GuideQueueEditError extends Error {}

function matchesDirectorAnchor(chat, { turn, textVersion }) {
  // getTurnState identifies the active story branch by its scene key, not the Guide excerpt hash.
  const latest = chat.messages?.findLast(message => message?.role === 'assistant')
  if (!latest) return turn === 0 && textVersion === null
  const currentTurn = Number(latest.turn || (latest.greeting ? 1 : 0))
  return currentTurn === turn && turn > 0 && computeSceneTarget(chat, turn).key === textVersion
}

export function createDirectorGuideQueues({ headerForSession, updateChat, pluginData, isGenerating }) {
  async function readQueue(chat) {
    if (!chat) return null
    // A saved empty queue is authoritative even if the old plugin still has pending items.
    if (Object.hasOwn(chat, 'directorGuideQueue')) return chat.directorGuideQueue
    const legacy = await pluginData.readGame({ chatId: chat.id, owner: 'dsh-tavern-story-director' })
    return normalizeGuideQueue(legacy?.queue)
  }

  async function change(gameId, build, signal) {
    signal?.throwIfAborted()
    const header = await headerForSession(gameId, [])
    if (!header) throw new GuideQueueEditError('游玩对话不存在')
    // Only the binding comes from the header. The queue and story turn can both
    // change while this request waits for an earlier writer.
    const saved = await updateChat(header.id, async current => {
      if (current.sessionId !== header.sessionId) throw new GuideQueueEditError('会话已变化，请刷新后重试')
      const queue = await readQueue(current)
      signal?.throwIfAborted()
      current.directorGuideQueue = build(current, queue, isGenerating(current))
      return current
    }, { source: 'director-guide-queue', touchUpdatedAt: false,
      ...(signal && { assertCurrent: () => signal.throwIfAborted() }) })
    if (!saved) throw new GuideQueueEditError('游玩对话不存在')
    return saved
  }

  return {
    // Reads are best effort. Writes must never replace an unreadable legacy queue.
    read: chat => readQueue(chat).catch(() => null),
    async set(gameId, items, { expectedUsed, expectedQueue, signal } = {}) {
      const saved = await change(gameId, (current, queue, generating) =>
        buildUpdatedGuideQueue(current, queue, items, { generating, expectedUsed, expectedQueue }), signal)
      return inspectGuideQueue(saved, saved.directorGuideQueue, { generating: isGenerating(saved) })
    },
    async edit(gameId, actionArgs, directorAnchor, { expectedQueue, signal } = {}) {
      let result
      try {
        await change(gameId, (current, queue, generating) => {
          if (directorAnchor && !matchesDirectorAnchor(current, directorAnchor)) {
            throw new GuideQueueEditError('讨论期间剧情已推进，请按最新进度重新安排')
          }
          result = applyGuideQueueAction(current, queue, actionArgs, { generating, expectedQueue })
          if (!result.ok) throw new GuideQueueEditError(result.error)
          return result.queue
        }, signal)
      } catch (error) {
        if (error instanceof GuideQueueEditError) return { ok: false, error: error.message }
        throw error
      }
      return result
    }
  }
}

function describeTurn(turn, text, note) {
  const input = clean(turn.input).slice(0, 400)
  return [`第 ${turn.turn} 轮`, input && '玩家的行动：' + escape(input),
    text && section('正文', escape(text)), note].filter(Boolean).join('\n\n')
}

function excerptOf(row, limit = EXCERPT_LENGTH) {
  const prose = clean(row.text)
  if (prose.length <= limit) return describeTurn(row, prose)
  const safeLimit = Math.max(0, limit)
  const head = Math.floor(safeLimit / 3)
  const tail = safeLimit - head
  const body = safeLimit > 0
    ? prose.slice(0, head) + '\n\n（中段略）\n\n' + (tail > 0 ? prose.slice(-tail) : '')
    : '（正文略）'
  return describeTurn(row, body, '需要完整正文时，可以用 tavern_recall_history 查阅这一轮。')
}

function omittedNotice(firstTurn, lastTurn, count) {
  return count === 1
    ? `更早的正文（第 ${firstTurn} 轮）因篇幅限制已省略，需要查阅时请用 tavern_recall_history 查阅。`
    : `更早的正文（第 ${firstTurn} 至第 ${lastTurn} 轮，共 ${count} 轮）因篇幅限制已省略，需要查阅时请用 tavern_recall_history 按轮次或关键词检索。`
}

function formatRecentStories(stories, budget) {
  if (!stories?.length || budget <= 0) return ''
  const proseLimit = Math.min(EXCERPT_LENGTH, Math.max(MIN_EXCERPT_LENGTH, Math.floor(PROSE_BUDGET / stories.length)))
  const kept = []
  let keptLength = 0
  for (let i = stories.length - 1; i >= 0; i--) {
    const entry = excerptOf(stories[i], proseLimit)
    const nextKeptLength = keptLength + (kept.length ? 2 : 0) + entry.length
    const noticeLength = i > 0 ? omittedNotice(stories[0].turn, stories[i - 1].turn, i).length + 2 : 0
    if (nextKeptLength + noticeLength > budget) break
    kept.push(entry)
    keptLength = nextKeptLength
  }
  if (!kept.length) {
    const last = stories.at(-1)
    const fallback = excerptOf(last, Math.min(proseLimit, Math.max(200, budget - 200)))
    return fallback.slice(0, budget)
  }
  kept.reverse()
  const omittedCount = stories.length - kept.length
  if (omittedCount > 0) {
    kept.unshift(omittedNotice(stories[0].turn, stories[omittedCount - 1].turn, omittedCount))
  }
  return kept.join('\n\n')
}

export function formatGuideQueueSummary(turn, queue, budget = MAX_GUIDE_SECTION_LENGTH) {
  if (!queue?.length) return '目前没有待用的 Guide。'
  const header = `当前待用 ${queue.length} 条（按 1-based 序号依次注入后续轮次；可用 tavern_get_guide 查看，用 tavern_set_guide 执行 append / insert / update / remove / replace）：`
  const lines = [header]
  let used = header.length
  for (let index = 0; index < queue.length; index++) {
    const line = `${index + 1}. [预计第 ${turn + index + 1} 轮] ${escape(queue[index])}`
    const remaining = queue.length - index
    const tailNotice = `（其余 ${remaining} 条已省略，请用 tavern_get_guide 查看完整待用队列。）`
    const nextLength = used + 1 + line.length + (remaining > 1 ? 1 + tailNotice.length : 0)
    if (nextLength > budget) {
      lines.push(tailNotice)
      break
    }
    lines.push(line)
    used += 1 + line.length
  }
  return lines.join('\n')
}

export function formatLinkedPlayChatContext({ sourceChat, editorChat, rawQueue, sessionTitle = '' } = {}) {
  const rows = committedStoryTurns(sourceChat)
  const latest = latestPlayTurnState(sourceChat)
  const resolvedQueue = inspectGuideQueue(sourceChat, rawQueue ?? sourceChat?.directorGuideQueue)
  const sourceCardName = clean(sourceChat?.cardName) || clean(sourceChat?.cardPath) || '未命名人物卡'
  const sourceCardPath = clean(sourceChat?.cardPath)
  const editorCardPath = clean(editorChat?.cardPath)
  const sameCard = Boolean(editorCardPath && sourceCardPath && editorCardPath === sourceCardPath)
  const title = clean(sessionTitle) || clean(sourceChat?.title) || sourceCardName

  const metaLines = [
    `当前工作台已关联游玩对话：「${escape(title)}」（ref: play-chat:${escape(clean(sourceChat?.id))}）`,
    `该对局所属人物卡：${escape(sourceCardName)}${sourceCardPath ? `（${escape(sourceCardPath)}）` : ''}`,
    latest.turn > 0 ? `当前进度：第 ${latest.turn} 轮（共 ${rows.length} 轮已保存正文）。` : '当前进度：尚未产生正文。',
    sameCard
      ? '该对局与当前工作台编辑的是同一张人物卡。'
      : (editorCardPath
        ? `注意：该对局属于「${escape(sourceCardName)}」，与当前工作台正在编辑的人物卡（${escape(clean(editorChat?.cardName) || editorCardPath)}）不同。分析剧情、提炼设定或修改当前人物卡/世界书时请分清来源与目标。`
        : '当前为空白工作台，可基于关联对局的剧情分析、演化并创建新的人物卡或世界书。')
  ]

  const guidance = [
    '你可以像侧边导演一样结合这份关联对局资料与玩家自然交流：分析剧情、探讨人物弧光与伏笔、规划后续走向并调整该局 Guide 队列、事后修订任意一轮正文，或提炼设定修改世界书与人物卡。',
    '- 查更早剧情或核对细节：用 `tavern_recall_history`（按关键词搜索或按轮次 `turn` 读取，核对单轮原文时 `radius` 设为 0）。',
    '- 查该局面板变量/数值状态：用 `tavern_read_variables`（以已保存值为准）。',
    '- 查看/编辑该局待用 Guide 队列：用 `tavern_get_guide` / `tavern_set_guide`（每条保持简短笼统 1～2 句，只定大致方向或基调，不替正文写分镜与台词；只讨论时不擅自修改，等玩家确认后再写入）。',
    '- 事后修订关联对局的任意一轮正文：用 `tavern_edit_play_story`（长正文先用 `action="read"` 查带 `[P1][P2]` 段号的同源原文，再用 `action="edit"` 配合 `replacements` 按段号 `paragraph`/`startParagraph..endParagraph`、首尾锚点 `startText..endText` 或 `oldText` 精准局部修订；只讨论时不擅自修订正文，等玩家明确要求或确认后再落盘）。',
    '- 修改人物卡或世界书前先确认目标；只讨论时不擅自落盘，等玩家明确要求或确认后再修改。'
  ].join('\n')

  const guideSection = section('Guide队列', formatGuideQueueSummary(latest.turn, resolvedQueue.pending, MAX_GUIDE_SECTION_LENGTH))
  const fixedLength = section('关联游玩对话', [...metaLines, guidance, guideSection].join('\n\n')).length
  const storyWrapperLength = '\n\n'.length + section('最近正文', '').length
  const storyBudget = Math.min(RECENT_STORY_BUDGET, Math.max(0, MAX_CONTEXT_LENGTH - fixedLength - storyWrapperLength))
  // Always include the latest 6 turns within budget so the workbench has immediate plot awareness.
  const recentRows = rows.slice(-6)
  const omittedEarlier = rows.length - recentRows.length
  let recentStories = formatRecentStories(recentRows, storyBudget)
  if (omittedEarlier > 0 && recentStories) {
    recentStories = omittedNotice(rows[0].turn, rows[omittedEarlier - 1].turn, omittedEarlier) + '\n\n' + recentStories
  }

  return section('关联游玩对话', [
    metaLines.join('\n'),
    guidance,
    recentStories && section('最近正文', recentStories),
    guideSection
  ].filter(Boolean).join('\n\n'))
}
