import { isCompactionCheckpoint, isCompactionCheckpointMessage } from './compaction-checkpoint.js'
import { cardSystemPromptSnapshot, CARD_SYSTEM_PROMPT_SECTION } from './card-system-prompt.js'
import { isProducerSource, sourceProducerName } from './message-source.js'
import { legacyMessageUid } from './message-uid.js'
import { projectPlayerContent } from './player-input-content.js'
import { promptSection, promptSectionBody } from './prompt-section.js'
import { hasProviderContent } from './provider-message-content.js'
import { sessionEventAt, sessionEvents, sessionScanState } from './session-events.js'
import { sessionStablePrefixSections, stableSectionBody } from './session-stable-prefix.js'
import { inputKind, isTurnInput } from './session-turn-input.js'
import { STORY_SUMMARY_NOTE, storySummaryVolumes } from './story-compaction.js'
import { formatForegroundToolResultsBlock } from './foreground-tool-results.js'
import { formatWorldbookHistoryBlock } from './worldbook-auto-injection.js'
import { isWithdrawnEntryText } from './worldbook-virtual-state.js'
import { hasUnloadedMessages, isUnloadedMessage } from './scoped-messages.js'
import { stripInitVarBlocks } from './reply-presentation.js'
import { selectRecentHistoryRounds } from './history-window.js'

export { hasUnloadedMessages as hasUnloadedChatRows, isUnloadedMessage as isUnloadedChatRow }

const TRANSCRIPT_HEADER = /^(?:<recent_transcript>\n最近 \d+ 轮原文（未压缩，按时间顺序）|【最近 \d+ 轮原文（未压缩，按时间顺序）】)\n\n/
const TOMBSTONE_PRODUCERS = new Set([
  'dsh-tavern-regeneration-abort',
  'dsh-tavern-failed-turn-cleanup',
  'dsh-tavern-context-window'
])
const HISTORY_TRANSIENT_FORMS = new Set([
  'foreground-frame',
  'worldbook-snapshot',
  'worldbook-recovery',
  'variable-changes',
  'message-deletion',
  'snapshot',
  'session-prefix'
])

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function contentText(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

function isHiddenRow(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

function storyTurnOf(row) {
  const turn = Number(row?.turn || (row?.greeting ? 1 : 0))
  return Number.isSafeInteger(turn) && turn > 0 ? turn : null
}

function roleOfRow(row) {
  if (row?.role === 'user' || row?.role === 'assistant') return row.role
  if (row?.role === 'tavern-helper' && (row.tavernRole === 'user' || row.tavernRole === 'assistant')) {
    return row.tavernRole
  }
  return null
}

function isNativeStablePrefix(message) {
  const source = message?.source
  return str(message?.id).startsWith('tavern-session-prefix:') && message?.role === 'user'
    && isProducerSource(source, 'dsh-tavern')
    && (source.form === 'snapshot' || source.form === 'session-prefix')
}

function isTransientTombstone(message) {
  const source = message?.source
  const producer = sourceProducerName(source)
  if (TOMBSTONE_PRODUCERS.has(producer)) return true
  if (isProducerSource(source, 'dsh-tavern') && source?.form === 'message-deletion') return true
  return false
}

/**
 * 读取历史楼层冻结的模型视角正文，不重新执行历史宏或正则。
 * 优先使用写入时已经过提示词正则（promptOnly）投影的 row.text（开场白与普通回合语义一致）；
 * 仅在缺失 text 时回退到 projectionText / swipes / sourceText。
 * 无论来源是新存档还是旧存档，统一剥离 MVU `<initvar>...</initvar>` 初始化块。
 */
export function frozenHistoryProse(row) {
  if (!row || typeof row !== 'object') return ''
  if (typeof row.text === 'string') return stripInitVarBlocks(row.text)
  if (typeof row.projectionText === 'string') return stripInitVarBlocks(row.projectionText)
  const selected = Math.max(0, Number(row.swipeId) || 0)
  const source = row.swipes?.[selected] ?? row.sourceText
  return typeof source === 'string' ? stripInitVarBlocks(source) : ''
}

function stripInitVarFromMessage(message) {
  if (!message || message.role !== 'assistant') return message
  if (typeof message.content === 'string') {
    const cleaned = stripInitVarBlocks(message.content)
    return cleaned === message.content ? message : { ...message, content: cleaned }
  }
  if (!Array.isArray(message.content)) return message
  let modified = false
  const nextContent = message.content.map(block => {
    if (block?.type !== 'text' || typeof block.text !== 'string') return block
    const cleaned = stripInitVarBlocks(block.text)
    if (cleaned === block.text) return block
    modified = true
    return { ...block, text: cleaned }
  })
  return modified ? { ...message, content: nextContent } : message
}

function rowUidOf(row, index) {
  if (typeof row?.messageUid === 'string' && row.messageUid.trim() !== '') return row.messageUid.trim()
  try { return legacyMessageUid(row, index) } catch { return '' }
}

function buildVolumeSummaryMessage(volumes, compactionId = 'chat-compaction') {
  const texts = (Array.isArray(volumes) ? volumes : [])
    .map(volume => str(typeof volume === 'string' ? volume : volume?.text).trim())
    .filter(Boolean)
  if (texts.length === 0) return null
  return {
    id: `tavern-compaction:${compactionId}`,
    role: 'user',
    content: [
      { type: 'text', text: '<compacted-summary>' },
      { type: 'text', text: STORY_SUMMARY_NOTE },
      ...texts.map(text => ({ type: 'text', text })),
      { type: 'text', text: '</compacted-summary>' }
    ],
    source: { kind: 'compact-checkpoint', compactionId }
  }
}

const isCheckpointTranscript = item => item?.type === 'text' && typeof item.text === 'string' && TRANSCRIPT_HEADER.test(item.text)

function countTranscriptRounds(checkpointMessage) {
  const blocks = Array.isArray(checkpointMessage?.content) ? checkpointMessage.content : []
  const block = blocks.find(isCheckpointTranscript)
  if (!block) return 0
  const body = block.text.replace(TRANSCRIPT_HEADER, '').replace(/\n<\/recent_transcript>$/, '')
  return body.split(/\n\n(?=\[玩家\]\n)/).filter(text => text.trim() !== '').length
}

function findAssistantIndexByTurn(messages, turn) {
  if (!Number.isSafeInteger(turn) || turn <= 0) return -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (!row || row.stub || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
    if (row.role === 'assistant' && storyTurnOf(row) === turn) return i
  }
  return -1
}

function findCompactionCutoffIndexByTurn(messages, throughTurn) {
  if (!Number.isSafeInteger(throughTurn) || throughTurn <= 0) return -1
  let lastCoveredIndex = -1
  for (let i = 0; i < messages.length; i += 1) {
    const row = messages[i]
    if (isUnloadedMessage(row)) return -1
    if (isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
    if (row.role !== 'user' && row.role !== 'assistant') continue
    const turn = storyTurnOf(row)
    if (turn === null) continue
    if (turn > throughTurn) break
    lastCoveredIndex = i
  }
  return lastCoveredIndex
}

function findRowIndexByUid(messages, uid) {
  const target = str(uid).trim()
  if (!target) return -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (!row || row.stub) continue
    if (row.messageUid === target || rowUidOf(row, i) === target) return i
  }
  return -1
}

function stepBackAssistantRounds(messages, assistantIndex, rounds) {
  let cursor = assistantIndex
  let remaining = Math.max(0, Number(rounds) || 0)
  while (remaining > 0 && cursor >= 0) {
    cursor -= 1
    while (cursor >= 0) {
      const row = messages[cursor]
      if (isUnloadedMessage(row)) return -1
      if (!isHiddenRow(row) && row.placeholder !== true && row.regenerationDiscarded !== true && row.role === 'assistant' && row.greeting !== true) {
        break
      }
      cursor -= 1
    }
    remaining -= 1
  }
  return cursor
}

function findAssistantIndexByText(messages, text) {
  const normalized = str(text).trim()
  if (!normalized) return -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (!row || row.stub || isHiddenRow(row) || row.placeholder === true || row.role !== 'assistant') continue
    if (frozenHistoryProse(row).trim() === normalized || str(row.text).trim() === normalized) return i
  }
  return -1
}

/**
 * 确定当前对话的压缩摘要前缀与 Chat.messages 截断起点。
 * 优先使用权威 chat.compaction；老存档缺失时只读兼容 session 最后一个压缩检查点（含 <recent_transcript> 退位修正）。
 */
export function resolveHistoryCompactionBoundary({ chat, session } = {}) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []

  // 1. 权威 Chat 压缩记录
  const authoritative = chat?.compaction
  if (authoritative?.version === 1 && Array.isArray(authoritative.volumes) && authoritative.volumes.length > 0) {
    const throughTurn = Number.isSafeInteger(authoritative.throughTurn) && authoritative.throughTurn > 0
      ? authoritative.throughTurn
      : (Number.isSafeInteger(authoritative.volumes.at(-1)?.throughTurn) && authoritative.volumes.at(-1).throughTurn > 0
          ? authoritative.volumes.at(-1).throughTurn
          : null)
    let cutIndex = findRowIndexByUid(messages, authoritative.throughMessageUid)
    if (cutIndex < 0 && throughTurn !== null) {
      cutIndex = findAssistantIndexByTurn(messages, throughTurn)
    }
    if (cutIndex < 0 && throughTurn !== null && !hasUnloadedMessages(messages, 0)) {
      cutIndex = findCompactionCutoffIndexByTurn(messages, throughTurn)
    }
    const summaryMessage = buildVolumeSummaryMessage(
      authoritative.volumes,
      str(authoritative.volumes.at(-1)?.sourceCompactionId || authoritative.updatedAt || 'v1')
    )
    return {
      source: 'chat',
      summaryMessage,
      startIndex: cutIndex >= 0 ? cutIndex + 1 : 0,
      cutIndex,
      throughTurn
    }
  }

  // 2. 老存档只读兼容：从 session.surface.nodes 读取最后一个压缩检查点
  const nodes = Array.isArray(session?.surface?.nodes) ? session.surface.nodes : []
  if (nodes.length === 0 || !sessionScanState(session).hasCompactionCheckpoint) {
    return { source: 'none', summaryMessage: null, startIndex: 0, cutIndex: -1, throughTurn: null }
  }
  let checkpointEvent = null
  let checkpointNodeIdx = -1
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const event = sessionEventAt(session, nodes[i])
    if (isCompactionCheckpoint(event)) {
      checkpointEvent = event
      checkpointNodeIdx = i
      break
    }
  }
  if (!checkpointEvent) {
    return { source: 'none', summaryMessage: null, startIndex: 0, cutIndex: -1, throughTurn: null }
  }

  const checkpointData = checkpointEvent.data
  const compactionId = str(checkpointData?.source?.compactionId || checkpointData?.id || checkpointEvent.seq)
  const volumes = storySummaryVolumes([checkpointData])
  const lastThrough = volumes.at(-1)?.through
  let cutIndex = -1

  // 路径 A：分卷带明确截止轮号
  if (Number.isSafeInteger(lastThrough) && lastThrough > 0) {
    cutIndex = findAssistantIndexByTurn(messages, lastThrough)
  }

  // 路径 B：无轮号旧总览，从 compaction/summary 的 shadowedSeqs 定位并扣减 <recent_transcript> 原文轮数
  const carriedRounds = countTranscriptRounds(checkpointData)
  if (cutIndex < 0) {
    const events = sessionEvents(session)
    const summaryEvent = events.findLast(event =>
      event?.type === 'compaction/summary' &&
      str(event.data?.compactionId) === str(checkpointData?.source?.compactionId)
    )
    const shadowedSeqs = Array.isArray(summaryEvent?.data?.shadowedSeqs)
      ? summaryEvent.data.shadowedSeqs
      : (Array.isArray(checkpointEvent.sourceEventSeqs) ? checkpointEvent.sourceEventSeqs : [])
    let lastShadowedAssistantIdx = -1
    for (let i = shadowedSeqs.length - 1; i >= 0; i -= 1) {
      const ev = sessionEventAt(session, shadowedSeqs[i])
      if (ev?.type !== 'assistant/message') continue
      const evStoryTurn = Number(ev.data?.message?.source?.tavernStoryTurn || ev.data?.turn)
      lastShadowedAssistantIdx = findAssistantIndexByTurn(messages, evStoryTurn)
      if (lastShadowedAssistantIdx < 0) {
        lastShadowedAssistantIdx = findAssistantIndexByText(messages, contentText(ev.data?.message))
      }
      if (lastShadowedAssistantIdx >= 0) break
    }
    if (lastShadowedAssistantIdx >= 0) {
      cutIndex = stepBackAssistantRounds(messages, lastShadowedAssistantIdx, carriedRounds)
    }
  }

  // 路径 C：兜底从 checkpoint 之后首条未压缩玩家消息反推
  if (cutIndex < 0 && checkpointNodeIdx >= 0) {
    for (let i = checkpointNodeIdx + 1; i < nodes.length; i -= -1) {
      const ev = sessionEventAt(session, nodes[i])
      if (ev?.type === 'user/message' && inputKind(ev.data) === 'player') {
        const text = contentText(ev.data)
        const userIdx = messages.findIndex(row => row && !row.stub && row.role === 'user' &&
          (frozenHistoryProse(row).trim() === text || str(row.text).trim() === text))
        if (userIdx > 0) {
          let prevAssistant = userIdx - 1
          while (prevAssistant >= 0) {
            const prevRow = messages[prevAssistant]
            if (isUnloadedMessage(prevRow)) { prevAssistant = -1; break }
            if (prevRow.role === 'assistant') break
            prevAssistant -= 1
          }
          if (prevAssistant >= 0) cutIndex = stepBackAssistantRounds(messages, prevAssistant, carriedRounds)
        }
        break
      }
    }
  }

  const summaryMessage = volumes.length > 0
    ? buildVolumeSummaryMessage(volumes, compactionId)
    : checkpointData

  // 如果实在无法在 chat.messages 中找到截断点，跳过未定位到的前缀会重复发送全部旧楼层，
  // 此时仅返回摘要消息 + 不截断（仅当 chat.messages 为空时）或尽量安全截断到已知轮次。
  if (cutIndex < 0) {
    return {
      source: 'legacy-session-unanchored',
      summaryMessage,
      startIndex: messages.length,
      cutIndex: -1,
      throughTurn: Number.isSafeInteger(lastThrough) ? lastThrough : null
    }
  }

  return {
    source: 'legacy-session',
    summaryMessage,
    startIndex: cutIndex + 1,
    cutIndex,
    throughTurn: Number.isSafeInteger(lastThrough) ? lastThrough : storyTurnOf(messages[cutIndex])
  }
}

/**
 * 从权威 Chat.messages 确定性投影出当前输入之前的已提交历史消息。
 * - 不包含历史 foreground-frame / worldbook-snapshot / variable-changes / 失败重生成残余
 * - 历史 assistant 不携带过期签名推理块
 * - 若 chat 含未加载的 stub 行，返回 null 交由调用方回退
 */
export function projectChatHistoryMessages({
  chat,
  session,
  currentTurn = null,
  currentInputMessage = null,
  rawUserText = '',
  historyPolicy = null
} = {}) {
  if (!chat || !Array.isArray(chat.messages)) return null
  const messages = chat.messages

  const boundary = resolveHistoryCompactionBoundary({ chat, session })
  const startIndex = Math.max(0, Math.min(messages.length, boundary.startIndex))
  const summary = historyPolicy?.includeSummary === false ? null : boundary.summaryMessage
  // An empty original-history window needs no authoritative rows. This matters
  // when the current input is available but historical pages failed to load.
  if (historyPolicy?.rounds === 0) {
    const summaryOnly = summary && projectCheckpointHistory(summary, false)
    return summaryOnly ? [summaryOnly] : []
  }

  // 若存在压缩摘要但未能锚定截断点，且前置消息含未加载的稀疏空洞或分页 stub，不可静默丢失未压缩历史
  if (boundary.cutIndex < 0 && boundary.summaryMessage && hasUnloadedMessages(messages, 0)) {
    return null
  }

  // 若截断点之后存在未加载的分页 stub 或稀疏空洞，避免静默漏楼层
  if (hasUnloadedMessages(messages, startIndex)) {
    return null
  }

  const excludedIndices = new Set()
  const isRegenerating = chat.regenInProgress === true && chat.regenRecovery && typeof chat.regenRecovery === 'object'

  // 1. 正在重生成：排除目标正文及其配对玩家输入（失败尾重生成则排除末尾未回答玩家输入）
  if (isRegenerating) {
    const recovery = chat.regenRecovery
    if (recovery.unansweredTail === true) {
      for (let i = messages.length - 1; i >= startIndex; i -= 1) {
        const row = messages[i]
        if (!row || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
        if (row.role === 'user') excludedIndices.add(i)
        break
      }
    } else {
      let targetIdx = findRowIndexByUid(messages, recovery.targetMessageUid)
      if (targetIdx < 0) {
        targetIdx = messages.findLastIndex(row => row?.regenerationDiscarded === true)
      }
      if (targetIdx >= 0) {
        excludedIndices.add(targetIdx)
        // 同时排除与该重生成正文配对的玩家输入行
        for (let i = targetIdx - 1; i >= startIndex; i -= 1) {
          const row = messages[i]
          if (!row || isHiddenRow(row)) continue
          if (row.role === 'user') {
            excludedIndices.add(i)
            break
          }
          if (row.role === 'assistant') break
        }
      }
    }
  }

  const entries = []
  for (let i = startIndex; i < messages.length; i += 1) {
    if (excludedIndices.has(i)) continue
    const row = messages[i]
    if (!row || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
    const role = roleOfRow(row)
    if (!role) continue
    const text = frozenHistoryProse(row)
    entries.push({ index: i, row, role, text })
  }

  // 2. 普通新回合的未完成玩家输入在落盘时统一带 placeholder: true，已在上方循环过滤；
  // 此处仅保留按精确 rpcId 的幂等去重，不用文本、轮号或后方占位行做猜测，避免误删连续玩家历史消息。
  if (!isRegenerating && entries.length > 0 && entries.at(-1).role === 'user' && entries.at(-1).row.role === 'user') {
    const tailRpcId = str(entries.at(-1).row.source?.rpcId || entries.at(-1).row.rpcId).trim()
    const inputRpcId = str(currentInputMessage?.source?.rpcId).trim()
    if (tailRpcId && inputRpcId && tailRpcId === inputRpcId) {
      entries.pop()
    }
  }

  const projected = []
  if (summary) projected.push(summary)

  const windowRounds = historyPolicy && Number.isSafeInteger(historyPolicy.rounds) && historyPolicy.rounds >= 0
    ? historyPolicy.rounds : null
  const visibleEntries = windowRounds === null ? entries : selectRecentHistoryRounds(entries, windowRounds)
  for (const { index, row, role, text } of visibleEntries) {
    const stableId = row.messageUid || (
      role === 'assistant'
        ? (row.greeting ? `tavern-opening:${index}` : `tavern-chat-assistant:${index}`)
        : `tavern-chat-user:${index}`
    )
    if (role === 'user') {
      const content = projectPlayerContent(row.inputAttachments, text, { fallback: false })
      if (!content.length) continue
      projected.push({
        id: stableId,
        role: 'user',
        content,
        source: { kind: 'user', ...(row.storyEdited ? { storyEdited: true } : {}) }
      })
    } else {
      if (!text.trim()) continue
      const worldbookText = formatWorldbookHistoryBlock(row.worldbookEntries)
      if (worldbookText) {
        projected.push({
          id: `${stableId}:worldbook-entries`,
          role: 'user',
          content: [{ type: 'text', text: worldbookText }],
          source: {
            kind: 'plugin:dsh-tavern',
            form: 'turn-worldbook-entries'
          }
        })
      }
      const toolResultsText = formatForegroundToolResultsBlock(row.foregroundToolResults)
      if (toolResultsText) {
        projected.push({
          id: `${stableId}:tool-results`,
          role: 'user',
          content: [{ type: 'text', text: toolResultsText }],
          source: {
            kind: 'plugin:dsh-tavern',
            form: 'turn-tool-results'
          }
        })
      }
      projected.push({
        id: stableId,
        role: 'assistant',
        content: [{ type: 'text', text }],
        source: {
          kind: 'model',
          provider: 'dsh-tavern',
          ...(row.storyEdited ? { storyEdited: true } : {}),
          model: row.greeting ? 'character-card' : 'chat-history'
        }
      })
    }
  }

  return projected
}

function normalizeWorldbookText(value) {
  return str(value).replace(/\r\n?/g, '\n').trim()
}

function isParagraphBoundaryBefore(text, index) {
  if (index === 0) return true
  let cursor = index - 1
  while (cursor >= 0 && (text[cursor] === ' ' || text[cursor] === '\t')) cursor -= 1
  if (cursor < 0) return true
  if (text[cursor] !== '\n') return false
  cursor -= 1
  while (cursor >= 0 && (text[cursor] === ' ' || text[cursor] === '\t')) cursor -= 1
  if (cursor < 0) return true
  return text[cursor] === '\n'
}

function isParagraphBoundaryAfter(text, endIndex) {
  if (endIndex >= text.length) return true
  let cursor = endIndex
  while (cursor < text.length && (text[cursor] === ' ' || text[cursor] === '\t')) cursor += 1
  if (cursor >= text.length) return true
  if (text[cursor] !== '\n') return false
  cursor += 1
  while (cursor < text.length && (text[cursor] === ' ' || text[cursor] === '\t')) cursor += 1
  if (cursor >= text.length) return true
  return text[cursor] === '\n'
}

function containsWorldbookSegment(block, segment) {
  if (!block || !segment) return false
  if (block === segment) return true
  if (segment.length > block.length) return false
  let from = 0
  while (from <= block.length - segment.length) {
    const idx = block.indexOf(segment, from)
    if (idx < 0) return false
    if (isParagraphBoundaryBefore(block, idx) && isParagraphBoundaryAfter(block, idx + segment.length)) {
      return true
    }
    from = idx + 1
  }
  return false
}

/**
 * 从当前轮的 frame 构建全量、自包含的生效世界书条目列表（不依赖历史轮次的 worldbook-snapshot）。
 * 同时保留结构化的有序 entries，供 Antigravity 等有状态会话适配器按条目做水印去重。
 */
function buildSelfContainedWorldbook(frame) {
  if (!frame || frame.kind !== 'foreground') return { text: '', entries: [] }
  const seenRefs = new Set()
  const seenTexts = new Set()
  const mergedBlocks = []
  const entries = []

  const addEntry = (ref, rawText, { isMergedBlock = false } = {}) => {
    const body = str(rawText).trim()
    const normalized = normalizeWorldbookText(body)
    if (!normalized || isWithdrawnEntryText(normalized)) return
    if (ref && seenRefs.has(ref)) return
    if (seenTexts.has(normalized) || mergedBlocks.some(block => containsWorldbookSegment(block, normalized))) {
      if (ref) seenRefs.add(ref)
      return
    }
    if (ref) seenRefs.add(ref)
    seenTexts.add(normalized)
    if (isMergedBlock) mergedBlocks.push(normalized)
    entries.push({ ref: ref || '', text: body })
  }

  // 1. 优先保留 contributions 中 activeWorldbook 的精确顺序（含插件世界书段落）
  for (const item of Array.isArray(frame.contributions) ? frame.contributions : []) {
    if (item?.slot !== 'activeWorldbook') continue
    if (Array.isArray(item.entries) && item.entries.length > 0) {
      for (const entry of item.entries) {
        addEntry(str(entry?.ref), entry?.text)
      }
    } else {
      const normalizedItemText = normalizeWorldbookText(item.text)
      const unwrapped = promptSectionBody('lorebook_activated', promptSectionBody('lorebook_constant', normalizedItemText))
      addEntry('', unwrapped, { isMergedBlock: true })
    }
  }

  // 2. 补全当前所有可见、未撤回的虚拟世界书条目（避免“未变更条目因旧快照被剥离而丢失”）
  const virtualEntries = frame.source?.regenerationMaterials?.worldbookEntries
  if (Array.isArray(virtualEntries)) {
    for (const entry of virtualEntries) {
      addEntry(str(entry?.ref), entry?.text)
    }
  }

  if (entries.length === 0) return { text: '', entries: [] }
  return {
    text: promptSection('lorebook_activated', entries.map(entry => entry.text).join('\n\n')),
    entries
  }
}

/**
 * 保证当轮的动态上下文注入（尾部注入）100% 自包含：
 * 剥离历史轮次快照后，当前轮必须独立携带全部生效的世界书、正文固定规则与卡系统提示词更新。
 */
export function projectSelfContainedTurnContext({ frame, session, systemMessages = [], turnContextMessages = [] } = {}) {
  const cleaned = (Array.isArray(turnContextMessages) ? turnContextMessages : [])
    .filter(message => message && !isNativeStablePrefix(message) && !isTransientTombstone(message) && hasProviderContent(message))

  if (!frame || frame.kind !== 'foreground') return cleaned

  const result = []
  let replacedWorldbook = false
  let hasWritingRules = false
  let hasCardSystemUpdate = false

  const hasCardPrompt = typeof frame.source?.card?.systemPromptText === 'string'
  const currentCardPrompt = hasCardPrompt ? frame.source.card.systemPromptText.trim() : ''
  const fixedCardPromptSection = hasCardPrompt && session
    ? sessionStablePrefixSections(session).find(section => section.name === CARD_SYSTEM_PROMPT_SECTION)
    : null
  const fixedCardPromptText = fixedCardPromptSection ? str(fixedCardPromptSection.text).trim() : ''
  const fixedCardPromptBody = fixedCardPromptSection
    ? (stableSectionBody(CARD_SYSTEM_PROMPT_SECTION, fixedCardPromptSection.text) ?? '').trim()
    : ''
  const systemContainsFixedCardPrompt = fixedCardPromptText !== '' && (Array.isArray(systemMessages) ? systemMessages : []).some(message => {
    if (!message || message.role !== 'system') return false
    return contentText(message).includes(fixedCardPromptText)
  })

  const fullWorldbook = buildSelfContainedWorldbook(frame)
  const fullWorldbookText = fullWorldbook.text

  for (const message of cleaned) {
    const source = message.source
    const isTavern = isProducerSource(source, 'dsh-tavern')
    if (isTavern && source.form === 'worldbook-recovery') {
      // 全量生效世界书已由单一 worldbook-snapshot 提供，丢弃冗余恢复块
      continue
    }
    if (isTavern && source.form === 'worldbook-snapshot') {
      if (replacedWorldbook) continue
      replacedWorldbook = true
      if (fullWorldbookText) {
        result.push({
          ...message,
          content: [{ type: 'text', text: fullWorldbookText }],
          source: {
            ...source,
            ...(fullWorldbook.entries.length > 0 ? { worldbookEntries: fullWorldbook.entries } : {})
          }
        })
      }
      continue
    }
    if (isTavern && source.form === 'writing-rules') hasWritingRules = true
    if (isTavern && source.form === 'card-system-prompt-update') {
      const record = source?.trace?.cardSystemPromptSnapshot
      const matchesCurrentAndFixed = hasCardPrompt &&
        fixedCardPromptBody !== '' &&
        currentCardPrompt === fixedCardPromptBody &&
        systemContainsFixedCardPrompt &&
        record?.schemaVersion === 1 &&
        typeof record.text === 'string' &&
        record.text.trim() === currentCardPrompt &&
        typeof record.rendered === 'string' &&
        contentText(message) === record.rendered.trim()
      if (matchesCurrentAndFixed) continue
      hasCardSystemUpdate = true
    }
    result.push(message)
  }

  // 若本轮没有产生 worldbook-snapshot（例如所有虚拟世界书条目本轮未变），补上全量生效世界书
  const prepend = []
  if (!replacedWorldbook && fullWorldbookText) {
    prepend.push({
      id: `${str(frame.frameId || frame.operationId || 'turn')}:worldbook`,
      role: 'user',
      content: [{ type: 'text', text: fullWorldbookText }],
      source: {
        kind: 'plugin:dsh-tavern',
        form: 'worldbook-snapshot',
        ...(fullWorldbook.entries.length > 0 ? { worldbookEntries: fullWorldbook.entries } : {}),
        trace: { frameId: frame.frameId, turn: frame.turn, operationId: frame.operationId }
      }
    })
  }

  // 若本轮未附带 writing-rules（因早期轮次已发送过而被增量跳过），补上当前有效正文固定规则
  if (!hasWritingRules) {
    const isFixedRule = item => item?.source?.stage === 'mvu-background-owner' ||
      (item?.source?.stage === 'context-plan' && item?.source?.sectionKind === 'base')
    const fixedRules = (Array.isArray(frame.contributions) ? frame.contributions : [])
      .filter(isFixedRule)
      .map(item => str(item.text).trim())
      .filter(Boolean)
      .join('\n\n')
    if (fixedRules) {
      const rendered = '【正文固定规则】\n' + fixedRules
      prepend.push({
        id: `${str(frame.frameId || frame.operationId || 'turn')}:writing-rules`,
        role: 'user',
        content: [{ type: 'text', text: rendered }],
        source: {
          kind: 'plugin:dsh-tavern',
          form: 'writing-rules',
          trace: {
            frameId: frame.frameId,
            writingRulesSnapshot: { schemaVersion: 1, text: fixedRules, rendered }
          }
        }
      })
    }
  }

  // 若卡系统提示词与系统前缀中的固定版本不一致，补上最新更新（不查旧 surface 增量）
  if (!hasCardSystemUpdate && hasCardPrompt) {
    if (currentCardPrompt !== fixedCardPromptBody) {
      const update = cardSystemPromptSnapshot(null, currentCardPrompt, [], fixedCardPromptSection ? fixedCardPromptSection.text : '')
      if (update) {
        prepend.push({
          id: `${str(frame.frameId || frame.operationId || 'turn')}:card-system-prompt`,
          role: 'user',
          content: [{ type: 'text', text: update.rendered }],
          source: {
            kind: 'plugin:dsh-tavern',
            form: 'card-system-prompt-update',
            trace: {
              frameId: frame.frameId,
              turn: frame.turn,
              operationId: frame.operationId,
              cardSystemPromptSnapshot: update
            }
          }
        })
      }
    }
  }

  return prepend.length > 0 ? [...prepend, ...result] : result
}

/**
 * 从 DSH 传入的 request.messages 尾部拆出：
 * - systemMessages（最新系统提示词）
 * - currentInput（规范化后的本轮玩家输入）
 * - turnContext（本轮输入之后、首个 assistant/tool 之前的动态注入消息）
 * - activeToolLoop（step > 1 时本轮产生的 assistant(tool-call + 保留 reasoning/replayState) 与 tool 消息）
 */
export function splitCurrentTurnFromRequestMessages(messages = [], firstInputIds = []) {
  const source = Array.isArray(messages) ? messages : []

  const firstIds = new Set(firstInputIds)
  let inputIndex = firstIds.size ? source.findIndex(message => firstIds.has(message?.id) && isTurnInput(message)) : -1
  for (let i = source.length - 1; inputIndex < 0 && i >= 0; i -= 1) {
    if (isTurnInput(source[i])) {
      inputIndex = i
      break
    }
  }
  if (inputIndex < 0) return null

  const systemMessages = source.slice(0, inputIndex).filter(message => message?.role === 'system')

  const rawInput = source[inputIndex]
  const currentInput = inputKind(rawInput) === 'regenerate'
    ? { ...rawInput, source: { kind: 'user' } }
    : rawInput

  const tail = source.slice(inputIndex + 1)
  const firstLoopIdx = tail.findIndex(message => message?.role === 'assistant' || message?.role === 'tool'
    || (firstIds.size > 0 && isTurnInput(message) && !firstIds.has(message.id)))
  const beforeLoop = firstLoopIdx < 0 ? tail : tail.slice(0, firstLoopIdx)
  const additionalInputs = beforeLoop.filter(message => firstIds.has(message?.id) && isTurnInput(message) && hasProviderContent(message))
  const rawTurnContext = beforeLoop.filter(message => !firstIds.has(message?.id))
  const activeToolLoop = firstLoopIdx < 0 ? [] : tail.slice(firstLoopIdx).filter(message => !isTransientTombstone(message)
    && (!isTurnInput(message) || hasProviderContent(message)))

  return {
    systemMessages,
    currentInput,
    additionalInputs,
    rawTurnContext,
    activeToolLoop,
    inputIndex
  }
}

// A legacy native checkpoint can carry separate summary and recent-transcript
// blocks. Keep the requested part without interpreting the transcript as rows.
function projectCheckpointHistory(message, transcriptOnly) {
  if (!Array.isArray(message.content)) return transcriptOnly ? null : message
  const content = message.content.filter(block => isCheckpointTranscript(block) === transcriptOnly)
  if (content.length === message.content.length) return message
  return content.length > 0 ? { ...message, content } : null
}

export function projectFallbackHistoryPolicy(messages, policy, firstInputIds) {
  if (policy?.rounds !== 0 && policy?.includeSummary !== false) return messages
  const split = splitCurrentTurnFromRequestMessages(messages, firstInputIds)
  if (!split) return messages
  const history = messages.slice(0, split.inputIndex).flatMap(message => {
    if (isCompactionCheckpointMessage(message)) {
      if (policy.rounds === 0 && policy.includeSummary === false) return []
      const projected = projectCheckpointHistory(message, policy.includeSummary === false)
      return projected ? [projected] : []
    }
    return policy.rounds !== 0 || message.role === 'system' ? [message] : []
  })
  return [...history, ...messages.slice(split.inputIndex)]
}

/**
 * 基于权威 Chat 组装完整的游玩模式模型请求 messages：
 * - step 1：构建并冻结 [system, ...chatHistory, currentInput, ...selfContainedTurnContext]
 * - step > 1：逐字节复用同一轮冻结前缀，尾部追加本轮 activeToolLoop（保留当轮 Anthropic 思考签名与工具调用）
 */
export function projectChatBackedPlayMessages({
  messages,
  chat,
  session,
  frame,
  staged,
  turn,
  rawUserText = '',
  stagedTurnContext = [],
  fallbackMessages
} = {}) {
  let split = splitCurrentTurnFromRequestMessages(messages, staged?.firstInputIds)
  if (!split) return null

  const turnNumber = Math.max(0, Number(turn) || 0)

  // 同轮 step > 1：严格复用 step 1 冻结的前缀，保证 Prompt Cache 与当轮思考签名 100% 稳定
  if (staged?.projectedTurn && staged.projectedTurn.turn === turnNumber && Array.isArray(staged.projectedTurn.prefixMessages)) {
    return [...staged.projectedTurn.prefixMessages, ...split.activeToolLoop]
  }

  const historyMessages = projectChatHistoryMessages({
    chat,
    session,
    currentTurn: turnNumber,
    currentInputMessage: split.currentInput,
    rawUserText,
    historyPolicy: staged?.historyPolicy || null
  })
  let historyPrefix
  if (historyMessages !== null) {
    historyPrefix = [...split.systemMessages, ...historyMessages]
  } else {
    // Keep the off-surface turn frame even when a positive window cannot be
    // counted. Only the historical portion falls back to the native surface.
    if (!staged?.historyPolicy || !fallbackMessages) return null
    const fallback = fallbackMessages()
    split = splitCurrentTurnFromRequestMessages(fallback, staged?.firstInputIds)
    if (!split) return null
    historyPrefix = fallback.slice(0, split.inputIndex)
  }

  const combinedTurnContext = Array.isArray(stagedTurnContext) && stagedTurnContext.length > 0
    ? [...stagedTurnContext, ...split.rawTurnContext]
    : split.rawTurnContext

  const turnContext = projectSelfContainedTurnContext({
    frame,
    session,
    systemMessages: split.systemMessages,
    turnContextMessages: combinedTurnContext
  })

  const prefixMessages = [
    ...historyPrefix,
    split.currentInput,
    ...split.additionalInputs,
    ...turnContext
  ]

  if (staged && typeof staged === 'object') {
    staged.projectedTurn = { turn: turnNumber, prefixMessages }
  }

  return [...prefixMessages, ...split.activeToolLoop]
}

/**
 * 权威投影不可用（如稀疏分页读失败或无 chat 覆盖）而回落到原生 DSH surface 时，
 * 对历史消息做兜底净洗：剔除历史瞬态帧、墓碑、残留重生成标记，以及在已知 chat
 * 中已被隐藏、丢弃、抑制/重生成覆盖的旧楼层，防止旧记录经回落分支泄漏给模型。
 */
export function sanitizeFallbackPlayMessages(messages = [], chat = null, firstInputIds) {
  const list = Array.isArray(messages) ? messages : []
  if (list.length === 0) return list

  const cutoff = splitCurrentTurnFromRequestMessages(list, firstInputIds)?.inputIndex ?? list.length

  const chatRows = Array.isArray(chat?.messages) ? chat.messages : []
  const hiddenUids = new Set()
  const hiddenAssistantTurns = new Set()
  const hiddenUserTexts = new Set()
  const hiddenAssistantTexts = new Set()
  const visibleUserTexts = new Set()
  const visibleAssistantTexts = new Set()
  const visibleAssistantTurns = new Set()
  let hasUnloaded = false

  for (let i = 0; i < chatRows.length; i += 1) {
    const row = chatRows[i]
    if (isUnloadedMessage(row)) {
      hasUnloaded = true
      continue
    }
    const role = roleOfRow(row)
    if (!role) continue
    const hiddenOrDiscarded = isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true
    const uid = rowUidOf(row, i)
    const turn = storyTurnOf(row)
    const prose = frozenHistoryProse(row).trim()
    const rawText = str(row.text).trim()
    if (hiddenOrDiscarded) {
      if (uid) hiddenUids.add(uid)
      if (role === 'assistant') {
        if (turn !== null) hiddenAssistantTurns.add(turn)
        if (prose) hiddenAssistantTexts.add(prose)
        if (rawText) hiddenAssistantTexts.add(rawText)
      } else if (role === 'user') {
        if (prose) hiddenUserTexts.add(prose)
        if (rawText) hiddenUserTexts.add(rawText)
      }
    } else {
      if (role === 'assistant') {
        if (turn !== null) visibleAssistantTurns.add(turn)
        if (prose) visibleAssistantTexts.add(prose)
        if (rawText) visibleAssistantTexts.add(rawText)
      } else if (role === 'user') {
        if (prose) visibleUserTexts.add(prose)
        if (rawText) visibleUserTexts.add(rawText)
      }
    }
  }

  // 若同一文本同时出现在可见楼层与隐藏楼层（如短指令「继续」），不按文本误删可见楼层。
  for (const text of visibleUserTexts) hiddenUserTexts.delete(text)
  for (const text of visibleAssistantTexts) hiddenAssistantTexts.delete(text)
  for (const turn of visibleAssistantTurns) hiddenAssistantTurns.delete(turn)

  const suppressedAssistantTurns = new Set()
  for (const listField of [chat?.suppressedDshTurns, chat?.regeneratedDshTurns, chat?.hiddenDshErrorTurns]) {
    if (!Array.isArray(listField)) continue
    for (const rawTurn of listField) {
      const turn = Number(rawTurn)
      if (Number.isSafeInteger(turn) && turn > 0 && !visibleAssistantTurns.has(turn)) {
        suppressedAssistantTurns.add(turn)
      }
    }
  }

  const hasAuthoritativeVisibleAssistants = chatRows.length > 0 && !hasUnloaded
  const result = []
  let changed = false

  for (let i = 0; i < list.length; i += 1) {
    const message = list[i]
    if (!message || isTransientTombstone(message)) {
      changed = true
      continue
    }
    if (i < cutoff) {
      const source = message.source
      const producer = sourceProducerName(source)
      if (producer === 'dsh-tavern-regen') {
        changed = true
        continue
      }
      if (message.role === 'assistant' || message.role === 'user') {
        const msgId = str(message.id).trim()
        if (msgId && hiddenUids.has(msgId)) {
          changed = true
          continue
        }
        const msgText = contentText(message)
        if (message.role === 'assistant') {
          const msgTurn = Number(source?.tavernStoryTurn || message.turn)
          const hasValidTurn = Number.isSafeInteger(msgTurn) && msgTurn > 0
          if (hasValidTurn && (hiddenAssistantTurns.has(msgTurn) || suppressedAssistantTurns.has(msgTurn))) {
            changed = true
            continue
          }
          if (msgText && hiddenAssistantTexts.has(msgText)) {
            changed = true
            continue
          }
          if (hasAuthoritativeVisibleAssistants && hasValidTurn && !str(message.id).startsWith('tavern-opening:') && !visibleAssistantTurns.has(msgTurn)) {
            changed = true
            continue
          }
          const cleaned = stripInitVarFromMessage(message)
          if (cleaned !== message) {
            changed = true
            if (contentText(cleaned)) result.push(cleaned)
            continue
          }
        } else if (message.role === 'user') {
          if (msgText && hiddenUserTexts.has(msgText)) {
            changed = true
            continue
          }
        }
      }
    }
    result.push(message)
  }

  return changed ? result : list
}

/**
 * 白名单不变量检查：验证最终发往 provider 的游玩消息列表无历史瞬态帧和重生成残留。
 */
export function checkCleanPlayRequestInvariants(messages = []) {
  const list = Array.isArray(messages) ? messages : []
  const violations = []
  let lastInputIndex = -1
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (isTurnInput(list[i])) {
      lastInputIndex = i
      break
    }
  }
  const cutoff = lastInputIndex >= 0 ? lastInputIndex : list.length

  let worldbookSnapshots = 0
  let foregroundFrames = 0
  for (let i = 0; i < list.length; i += 1) {
    const message = list[i]
    const source = message?.source
    const producer = sourceProducerName(source)
    const isTavern = isProducerSource(source, 'dsh-tavern')
    if (isTavern && source?.form === 'worldbook-snapshot') worldbookSnapshots += 1
    if (isTavern && source?.form === 'foreground-frame') foregroundFrames += 1
    if (producer === 'dsh-tavern-regen') violations.push(`residual-regen-marker@${i}`)
    if (isTransientTombstone(message)) violations.push(`residual-tombstone:${producer || source?.form}@${i}`)
    if (i < cutoff && isTavern && HISTORY_TRANSIENT_FORMS.has(source?.form)) {
      violations.push(`historical-transient:${source.form}@${i}`)
    }
  }
  if (worldbookSnapshots > 1) violations.push(`multiple-worldbook-snapshots:${worldbookSnapshots}`)
  if (foregroundFrames > 1) violations.push(`multiple-foreground-frames:${foregroundFrames}`)

  return { ok: violations.length === 0, violations }
}
