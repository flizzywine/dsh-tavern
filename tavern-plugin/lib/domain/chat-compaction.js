import { createHash, randomUUID } from 'node:crypto'
import { ensureMessageUid, legacyMessageUid } from './message-uid.js'
import {
  frozenHistoryProse,
  projectChatHistoryMessages,
  resolveHistoryCompactionBoundary
} from './chat-request-projection.js'
import {
  estimateStoryTokens,
  RETAINED_STORY_ROUNDS,
  STORY_SUMMARY_NOTE,
  storySummaryVolumes,
  storyVolumeMerge,
  storyVolumePlan
} from './story-compaction.js'
import { isCompactionCheckpoint } from './compaction-checkpoint.js'
import { sessionEventAt } from './session-events.js'
import { promptSection } from './prompt-section.js'
import { formatForegroundToolResultsForCompaction } from './foreground-tool-results.js'
import { hasUnloadedMessages, isUnloadedMessage } from './scoped-messages.js'

const COMPACTION_VERSION = 1

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isHiddenRow(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

function storyTurnOf(row) {
  const turn = Number(row?.turn || (row?.greeting ? 1 : 0))
  return Number.isSafeInteger(turn) && turn > 0 ? turn : null
}

function rowUid(row, index) {
  if (typeof row?.messageUid === 'string' && row.messageUid.trim() !== '') return row.messageUid.trim()
  try { return legacyMessageUid(row, index) } catch { return '' }
}

// An older summary's boundary UID identifies the last floor, but does not change
// when an earlier floor is edited. Bind public coverage to the complete input prefix.
export function compactionSourceDigests(chat, turns) {
  const throughTurn = Math.max(0, ...turns)
  const hash = createHash('sha256'), digests = new Map()
  for (const [index, row] of chat.messages.entries()) {
    if (isUnloadedMessage(row)) break
    const turn = storyTurnOf(row)
    if (row?.role === 'assistant' && turn > throughTurn) break
    const excluded = !row || row.stub || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true
    hash.update(JSON.stringify(excluded ? null : [row.role, row.tavernRole, turn, row.greeting === true,
      frozenHistoryProse(row), row.projectionText, row.sourceText, Boolean(row.inputAttachments?.length),
      formatForegroundToolResultsForCompaction(row.foregroundToolResults)]) + '\n')
    if (!excluded && row.role === 'assistant' && turns.has(turn)) digests.set(turn, { digest: hash.copy().digest('hex'), uid: rowUid(row, index) })
  }
  return digests
}

function verifiedSource(volume, digests) {
  const source = volume.sourceRange, endpoint = digests.get(volume.throughTurn)
  return source && endpoint && source.digest === endpoint.digest && volume.throughMessageUid === endpoint.uid
    && source.fromTurn <= volume.throughTurn ? source : null
}

export function readVerifiedStorySummaries(chat, throughTurn) {
  const compaction = normalizeChatCompaction(chat?.compaction)
  if (!compaction || !Array.isArray(chat.messages)) return []
  const limit = Math.min(throughTurn, compaction.throughTurn ?? 0)
  const volumes = compaction.volumes.filter(volume => volume.sourceRange && volume.throughTurn <= limit)
  if (!volumes.length) return []
  const digests = compactionSourceDigests(chat, new Set(volumes.map(volume => volume.throughTurn)))
  return volumes.flatMap(volume => {
    const source = verifiedSource(volume, digests)
    return source ? [{
      id: volume.id, kind: source.kind, header: volume.header, text: volume.text,
      fromTurn: source.fromTurn, throughTurn: volume.throughTurn,
      source: 'story-compaction', visibility: 'may-include-private-context'
    }] : []
  })
}

/** Volumes whose stored source digest verifies against the current chat. */
export function verifiedCompactionVolumes(chat) {
  if (!Array.isArray(chat?.compaction?.volumes) || !Array.isArray(chat?.messages)) return []
  const normalized = normalizeChatCompaction(chat.compaction)
  if (!normalized) return []
  // normalizeChatCompaction drops empty volumes and coerces turn numbers; keep
  // the raw references aligned with the normalized list so the caller can
  // refresh the persisted objects without relying on ids.
  const rawVolumes = chat.compaction.volumes.filter(volume => {
    if (!volume || typeof volume !== 'object') return false
    return Boolean(str(volume.text).trim())
  })
  const volumes = normalized.volumes.filter(volume => volume.sourceRange && Number.isSafeInteger(volume.throughTurn))
  if (!volumes.length) return []
  const digests = compactionSourceDigests(chat, new Set(volumes.map(volume => volume.throughTurn)))
  return normalized.volumes.flatMap((volume, index) => {
    if (!volume?.sourceRange || !Number.isSafeInteger(volume.throughTurn) || !verifiedSource(volume, digests)) return []
    const raw = rawVolumes[index]
    return raw ? [raw] : []
  })
}

/** Rebind previously verified source digests after a turn-number repair. */
export function refreshCompactionSourceDigests(chat, volumes) {
  if (!Array.isArray(chat?.compaction?.volumes) || !Array.isArray(chat?.messages)) return false
  const targets = (Array.isArray(volumes) ? volumes : [])
    .filter(volume => volume?.sourceRange && chat.compaction.volumes.includes(volume))
  if (!targets.length) return false
  const digests = compactionSourceDigests(chat, new Set(targets.map(volume => Number(volume.throughTurn))))
  let changed = false
  for (const volume of targets) {
    const digest = digests.get(Number(volume.throughTurn))?.digest
    if (digest && volume.sourceRange.digest !== digest) {
      volume.sourceRange.digest = digest
      changed = true
    }
  }
  return changed
}

/** 保守 CJK Token 估算（与 model-stream.js 准入估算同口径）。 */
export function estimateCjkMessageTokens(message, nativeEstimate = null) {
  const native = typeof nativeEstimate === 'function' ? Number(nativeEstimate(message)) || 0 : 0
  const blocks = Array.isArray(message?.content) ? message.content : []
  const text = blocks.map(block => {
    if (block?.type === 'text') return str(block.text)
    if (block?.type === 'reasoning') return str(block.text)
    try { return JSON.stringify(block) } catch { return '' }
  }).join('')
  let nonAscii = 0
  for (const ch of text) if (ch.codePointAt(0) > 127) nonAscii += 1
  const cjkFloor = Math.ceil((text.length - nonAscii) / 4) + nonAscii * 2 + 8
  return Math.max(native, cjkFloor)
}

/** 校验并规范化 chat.compaction 顶层结构。 */
export function normalizeChatCompaction(value) {
  if (!value || typeof value !== 'object') return null
  const volumes = (Array.isArray(value.volumes) ? value.volumes : [])
    .map(vol => {
      if (!vol || typeof vol !== 'object') return null
      const text = str(vol.text).trim()
      if (!text) return null
      const headerMatch = text.match(/^【[^】\n]+】/)
      const source = vol.sourceRange
      return {
        id: str(vol.id) || randomUUID(),
        kind: vol.kind === 'overview' || /^【前情总览/.test(text) ? 'overview' : 'volume',
        header: str(vol.header) || (headerMatch ? headerMatch[0] : '【剧情摘要】'),
        text,
        fromTurn: Number.isSafeInteger(Number(vol.fromTurn)) && Number(vol.fromTurn) > 0 ? Number(vol.fromTurn) : null,
        throughTurn: Number.isSafeInteger(Number(vol.throughTurn)) && Number(vol.throughTurn) > 0 ? Number(vol.throughTurn) : null,
        throughMessageUid: typeof vol.throughMessageUid === 'string' && vol.throughMessageUid.trim() ? vol.throughMessageUid.trim() : null,
        createdAt: Number(vol.createdAt) || Date.now(),
        ...(Number.isSafeInteger(source?.fromTurn) && source.fromTurn > 0 && /^[a-f0-9]{64}$/.test(source.digest)
          && ['volume', 'overview'].includes(source.kind) ? { sourceRange: { fromTurn: source.fromTurn, digest: source.digest, kind: source.kind } } : {}),
        ...(vol.sourceCompactionId ? { sourceCompactionId: str(vol.sourceCompactionId) } : {})
      }
    })
    .filter(Boolean)
  if (volumes.length === 0) return null
  const throughTurn = Number.isSafeInteger(Number(value.throughTurn)) && Number(value.throughTurn) > 0
    ? Number(value.throughTurn)
    : (volumes.at(-1)?.throughTurn ?? null)
  const throughMessageUid = typeof value.throughMessageUid === 'string' && value.throughMessageUid.trim()
    ? value.throughMessageUid.trim()
    : (volumes.at(-1)?.throughMessageUid ?? null)
  return {
    version: COMPACTION_VERSION,
    throughMessageUid,
    throughTurn,
    volumes,
    ...(value.migratedFromSession ? { migratedFromSession: structuredClone(value.migratedFromSession) } : {}),
    updatedAt: Number(value.updatedAt) || Date.now()
  }
}

/**
 * 老存档懒迁移：当 chat.compaction 缺失但原生 session.surface 存在压缩检查点时，
 * 精确解析分卷和截止位置（含 <recent_transcript> 退位修正），返回权威 chat.compaction。
 */
export function migrateSessionCompactionToChat(chat, session) {
  if (!chat || typeof chat !== 'object') return { compaction: null, migrated: false }
  const existing = normalizeChatCompaction(chat.compaction)
  if (existing) return { compaction: existing, migrated: false }

  const boundary = resolveHistoryCompactionBoundary({ chat, session })
  if (boundary.source !== 'legacy-session' || !boundary.summaryMessage) {
    return { compaction: null, migrated: false }
  }

  const nodes = Array.isArray(session?.surface?.nodes) ? session.surface.nodes : []
  let checkpointEvent = null
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const ev = sessionEventAt(session, nodes[i])
    if (isCompactionCheckpoint(ev)) { checkpointEvent = ev; break }
  }
  const checkpointData = checkpointEvent?.data || boundary.summaryMessage
  const rawVolumes = storySummaryVolumes([checkpointData])
  if (rawVolumes.length === 0) return { compaction: null, migrated: false }

  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const cutRow = boundary.cutIndex >= 0 && boundary.cutIndex < messages.length ? messages[boundary.cutIndex] : null
  const ensured = cutRow ? ensureMessageUid(cutRow, boundary.cutIndex) : null
  const throughMessageUid = typeof ensured === 'string' ? ensured : (ensured?.messageUid || null)
  const throughTurn = Number.isSafeInteger(boundary.throughTurn) ? boundary.throughTurn : (cutRow ? storyTurnOf(cutRow) : null)
  const compactionId = str(checkpointData?.source?.compactionId || checkpointData?.id || checkpointEvent?.seq || 'legacy')
  const now = Date.now()

  const volumes = rawVolumes.map((vol, idx) => {
    const isLast = idx === rawVolumes.length - 1
    const vThrough = Number.isSafeInteger(vol.through) ? vol.through : (isLast ? throughTurn : null)
    const headerMatch = vol.text.match(/^【[^】\n]+】/)
    return {
      id: randomUUID(),
      kind: /^【前情总览/.test(vol.text) ? 'overview' : 'volume',
      header: headerMatch ? headerMatch[0] : '【前情总览】',
      text: vol.text,
      fromTurn: null,
      throughTurn: vThrough,
      throughMessageUid: isLast ? throughMessageUid : null,
      createdAt: now,
      sourceCompactionId: compactionId
    }
  })

  const compaction = normalizeChatCompaction({
    version: COMPACTION_VERSION,
    throughMessageUid,
    throughTurn,
    volumes,
    migratedFromSession: {
      sessionId: str(session?.id || chat.sessionId),
      compactionId,
      checkpointSeq: Number.isSafeInteger(Number(checkpointEvent?.seq)) ? Number(checkpointEvent.seq) : -1,
      checkpointMessageId: str(checkpointData?.id),
      migratedAt: now
    },
    updatedAt: now
  })
  return { compaction, migrated: Boolean(compaction) }
}

/**
 * 回滚、分叉或删除消息时，裁剪掉覆盖范围超出剩余楼层的过期摘要卷。
 */
export function trimChatCompactionForTurn(compaction, maxTurn = null, remainingMessages = null) {
  const current = normalizeChatCompaction(compaction)
  if (!current) return null

  const parsedMaxTurn = maxTurn === null || maxTurn === undefined || maxTurn === '' ? null : Number(maxTurn)
  let effectiveMaxTurn = parsedMaxTurn !== null && Number.isSafeInteger(parsedMaxTurn) && parsedMaxTurn >= 0
    ? parsedMaxTurn
    : null
  const remainingUids = new Set()
  const hasCompleteRemaining = Array.isArray(remainingMessages) && !hasUnloadedMessages(remainingMessages, 0)
  if (hasCompleteRemaining) {
    let highestAssistantTurn = 0
    for (let i = 0; i < remainingMessages.length; i += 1) {
      const row = remainingMessages[i]
      if (isUnloadedMessage(row) || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
      const uid = rowUid(row, i)
      if (uid) remainingUids.add(uid)
      if (row.role === 'assistant' && !row.greeting) {
        const turn = storyTurnOf(row)
        if (turn && turn > highestAssistantTurn) highestAssistantTurn = turn
      }
    }
    if (effectiveMaxTurn === null || highestAssistantTurn < effectiveMaxTurn) {
      effectiveMaxTurn = highestAssistantTurn
    }
  }

  if (effectiveMaxTurn === null) return current
  if (effectiveMaxTurn <= 0) return null

  // 若当前截止点未超过有效轮次且截止 UID 未被删除（或未提供完整消息列表），保持原样
  const uidStillPresent = !hasCompleteRemaining || !current.throughMessageUid || remainingUids.has(current.throughMessageUid)
  if (Number.isSafeInteger(current.throughTurn) && current.throughTurn <= effectiveMaxTurn && uidStillPresent) {
    return current
  }

  // 逐卷筛选：仅保留明确截止在 effectiveMaxTurn 之内且截止 UID 仍在的卷
  const kept = current.volumes.filter(vol => {
    if (!Number.isSafeInteger(vol.throughTurn) || vol.throughTurn > effectiveMaxTurn) return false
    if (hasCompleteRemaining && vol.throughMessageUid && !remainingUids.has(vol.throughMessageUid)) return false
    return true
  })

  if (kept.length === 0) return null
  const last = kept.at(-1)
  return normalizeChatCompaction({
    ...current,
    volumes: kept,
    throughTurn: last.throughTurn,
    throughMessageUid: last.throughMessageUid,
    updatedAt: Date.now()
  })
}

/**
 * 将 chat.messages[startIndex..] 拆分为按整轮分组的已提交剧情单元。
 * 每一轮记录其起止下标、对应的最后 assistant 轮号与消息对象。
 */
export function collectUncompactedStoryRounds(chat, startIndex = 0) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  const rounds = []
  let current = null

  for (let i = Math.max(0, startIndex); i < messages.length; i += 1) {
    const row = messages[i]
    if (!row || row.stub || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
    if (row.role === 'user' || (row.role === 'tavern-helper' && row.tavernRole === 'user')) {
      const text = frozenHistoryProse(row).trim()
      if (!text && !(Array.isArray(row.inputAttachments) && row.inputAttachments.length)) continue
      if (current && current.hasAssistant) {
        rounds.push(current)
        current = null
      }
      if (!current) current = { startIndex: i, endIndex: i, turn: null, assistantIndex: -1, hasAssistant: false, entries: [] }
      current.endIndex = i
      current.entries.push({ index: i, role: 'user', text, row })
    } else if (row.role === 'assistant' || (row.role === 'tavern-helper' && row.tavernRole === 'assistant')) {
      const text = frozenHistoryProse(row).trim()
      if (!text) continue
      if (!current) current = { startIndex: i, endIndex: i, turn: null, assistantIndex: -1, hasAssistant: false, entries: [] }
      current.endIndex = i
      current.entries.push({ index: i, role: 'assistant', text, row })
      if (row.role === 'assistant') {
        const turn = storyTurnOf(row)
        if (turn) current.turn = turn
        current.assistantIndex = i
        current.hasAssistant = true
      }
    }
  }
  // 仅纳入已提交（含 assistant）的完整轮次，避免把正在发送的末尾孤立玩家输入折叠掉
  if (current && current.hasAssistant) rounds.push(current)
  return rounds
}

function roundTranscriptText(round) {
  return round.entries
    .flatMap(entry => {
      const parts = []
      if (entry.role === 'assistant') {
        const toolText = formatForegroundToolResultsForCompaction(entry.row?.foregroundToolResults)
        if (toolText) parts.push(toolText)
      }
      parts.push(`${entry.role === 'user' ? '[玩家]' : '[正文]'}\n${entry.text}`)
      return parts
    })
    .join('\n\n')
}

/**
 * 判断 Chat 中未压缩的完整轮次是否全部落在保留轮数/预算内（无需压缩）。
 */
export function chatHistoryFullyRetained({
  chat,
  session = null,
  retainRounds = RETAINED_STORY_ROUNDS,
  budget = Infinity,
  estimate = estimateStoryTokens
} = {}) {
  if (!(retainRounds > 0)) return false
  const boundary = resolveHistoryCompactionBoundary({ chat, session })
  if ((boundary.cutIndex < 0 && boundary.summaryMessage && hasUnloadedMessages(chat?.messages, 0))
    || hasUnloadedMessages(chat?.messages, boundary.startIndex)) {
    return false
  }
  const rounds = collectUncompactedStoryRounds(chat, boundary.startIndex)
  if (rounds.length === 0) return true
  if (rounds.length > retainRounds) return false
  let used = 0
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    used += estimate(roundTranscriptText(rounds[i]))
    if (used > budget) return false
  }
  return true
}

/**
 * 基于权威 Chat 投影后的实际请求内容，计算前台上下文压力与占用比例（彻底摆脱膨胀的 session.surface）。
 */
export function measureChatContextPressure({
  chat,
  session = null,
  system = '',
  tools = [],
  pendingMessages = [],
  estimateMessage = null,
  modelWindow = 0
} = {}) {
  const windowSize = Number(modelWindow) || 0
  if (!(windowSize > 0)) return null
  const history = projectChatHistoryMessages({ chat, session })
  if (history === null) return null

  let totalTokens = 0
  if (typeof system === 'string' && system.trim()) {
    totalTokens += estimateCjkMessageTokens({ role: 'system', content: [{ type: 'text', text: system }] }, estimateMessage)
  }
  if (Array.isArray(tools) && tools.length > 0) {
    totalTokens += estimateCjkMessageTokens({ role: 'system', content: [{ type: 'text', text: JSON.stringify(tools) }] }, estimateMessage)
  }
  for (const message of history) {
    totalTokens += estimateCjkMessageTokens(message, estimateMessage)
  }
  for (const message of Array.isArray(pendingMessages) ? pendingMessages : []) {
    totalTokens += estimateCjkMessageTokens(message, estimateMessage)
  }

  const percent = (totalTokens / windowSize) * 100
  return { totalTokens, modelWindow: windowSize, percent }
}

/**
 * 直接在权威 Chat 上执行分卷剧情压缩，产出新的 chat.compaction（不修改 DSH Session Surface）。
 */
export async function compactChatHistory({
  chat,
  session = null,
  retainRounds = RETAINED_STORY_ROUNDS,
  retainBudget = Infinity,
  volumeBudget = 30000,
  estimate = estimateStoryTokens,
  baseInstruction = '',
  notes = [],
  streamSummary,
  mergeVolumes = null
} = {}) {
  if (!chat || !Array.isArray(chat.messages)) {
    return { changed: false, compaction: null, message: '没有可压缩的历史' }
  }
  if (typeof streamSummary !== 'function') {
    throw new Error('缺少剧情压缩流执行器')
  }

  const { compaction: initialCompaction, migrated } = migrateSessionCompactionToChat(chat, session)
  const workingChat = migrated ? { ...chat, compaction: initialCompaction } : chat
  const boundary = resolveHistoryCompactionBoundary({ chat: workingChat, session })
  if ((boundary.cutIndex < 0 && boundary.summaryMessage && hasUnloadedMessages(workingChat.messages, 0))
    || hasUnloadedMessages(workingChat.messages, boundary.startIndex)) {
    throw new Error('历史消息尚未完整加载，无法执行剧情压缩')
  }
  const uncompactedRounds = collectUncompactedStoryRounds(workingChat, boundary.startIndex)

  // 计算尾部保留轮数（受 retainRounds 与 retainBudget 双重约束）
  let keptCount = 0
  if (retainRounds > 0 && uncompactedRounds.length > 1) {
    let used = 0
    const maxKeep = Math.min(retainRounds, uncompactedRounds.length - 1)
    while (keptCount < maxKeep) {
      const round = uncompactedRounds[uncompactedRounds.length - 1 - keptCount]
      used += estimate(roundTranscriptText(round))
      if (used > retainBudget) break
      keptCount += 1
    }
  }

  const foldCount = uncompactedRounds.length - keptCount
  const existingVolumes = initialCompaction?.volumes || []

  // 若保留后没有新轮次需要折叠，且旧卷也未超预算，直接跳过
  const existingVolumeTokens = estimate(existingVolumes.map(v => v.text).join('\n\n'))
  if (foldCount <= 0 && (existingVolumes.length <= 1 || existingVolumeTokens <= volumeBudget)) {
    return {
      changed: migrated,
      compaction: initialCompaction,
      foldedRounds: 0,
      message: retainRounds > 0
        ? `最近 ${retainRounds} 轮剧情保留原文，暂无更早的历史需要压缩`
        : '没有可压缩的历史'
    }
  }

  const toFold = uncompactedRounds.slice(0, Math.max(0, foldCount))
  const lastFoldedRound = toFold.at(-1) || null
  const throughTurn = lastFoldedRound?.turn ?? initialCompaction?.throughTurn ?? null
  const sourceTurns = existingVolumes.filter(volume => volume.sourceRange).map(volume => volume.throughTurn)
  if (lastFoldedRound && sourceTurns.length === existingVolumes.length) sourceTurns.push(throughTurn)
  const digests = sourceTurns.length ? compactionSourceDigests(chat, new Set(sourceTurns)) : new Map()

  // 利用 storyVolumePlan 计算新卷标题、指令与超预算合并计划
  const fakeHistory = existingVolumes.length > 0
    ? [{
        id: 'tavern-compaction:plan',
        role: 'user',
        source: { kind: 'compact-checkpoint', compactionId: 'plan' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          ...existingVolumes.map(v => ({ type: 'text', text: v.text })),
          { type: 'text', text: '</compacted-summary>' }
        ]
      }]
    : []

  const plan = storyVolumePlan({ messages: [...fakeHistory, { role: 'user', content: [] }] }, {
    through: throughTurn,
    budget: volumeBudget,
    estimate
  })

  // 1. 如旧卷超预算，先合并最老的若干卷为一份前情总览
  let carriedVolumes = existingVolumes.slice()
  let mergedOld = false
  if (plan.merge && typeof mergeVolumes === 'function') {
    const mergeSpec = storyVolumeMerge(plan.merge)
    try {
      const mergedText = str(await mergeVolumes(mergeSpec)).trim()
      if (mergedText) {
        const finalMergedText = mergedText.startsWith('【前情总览') ? mergedText : `${mergeSpec.header}\n${mergedText}`
        const mergedCount = plan.merge.volumes.length
        const mergedThrough = plan.merge.through ?? carriedVolumes[mergedCount - 1]?.throughTurn ?? null
        const mergedUid = carriedVolumes[mergedCount - 1]?.throughMessageUid ?? null
        const mergedInputs = carriedVolumes.slice(0, mergedCount)
        const mergedSource = mergedInputs.length === mergedCount && mergedInputs.every((volume, index) =>
          volume.text === plan.merge.volumes[index].text && verifiedSource(volume, digests))
          && mergedThrough === mergedInputs.at(-1)?.throughTurn ? verifiedSource(mergedInputs.at(-1), digests) : null
        const overviewVol = {
          id: randomUUID(),
          kind: 'overview',
          header: mergeSpec.header,
          text: finalMergedText,
          fromTurn: carriedVolumes[0]?.fromTurn ?? 1,
          throughTurn: mergedThrough,
          throughMessageUid: mergedUid,
          ...(mergedSource ? { sourceRange: { kind: 'overview', fromTurn: mergedInputs[0].sourceRange.fromTurn, digest: mergedSource.digest } } : {}),
          createdAt: Date.now()
        }
        carriedVolumes = [overviewVol, ...carriedVolumes.slice(mergedCount)]
        mergedOld = true
      }
    } catch {
      // 合并旧卷失败时按既有契约降级原样保留旧卷
    }
  }

  // 如果只是超预算合并旧卷且没有新轮次需要折叠，直接提交合并后的卷
  if (toFold.length === 0) {
    if (!mergedOld) {
      return { changed: migrated, compaction: initialCompaction, foldedRounds: 0, message: '没有可压缩的历史' }
    }
    const nextCompaction = normalizeChatCompaction({
      ...(initialCompaction || {}),
      version: COMPACTION_VERSION,
      volumes: carriedVolumes,
      updatedAt: Date.now()
    })
    return { changed: true, compaction: nextCompaction, foldedRounds: 0, message: '已合并旧剧情摘要卷' }
  }

  // 2. 构造纯剧情摘要请求消息（只含已有旧卷 + 待折叠纯对话 + 压缩指令，不含 system/世界书/预设/工具）
  const summaryMessages = []
  if (carriedVolumes.length > 0) {
    summaryMessages.push({
      id: 'tavern-compaction:prior',
      role: 'user',
      source: { kind: 'compact-checkpoint', compactionId: 'prior' },
      content: [
        { type: 'text', text: '<compacted-summary>' },
        { type: 'text', text: STORY_SUMMARY_NOTE },
        ...carriedVolumes.map(v => ({ type: 'text', text: v.text })),
        { type: 'text', text: '</compacted-summary>' }
      ]
    })
  }
  for (const round of toFold) {
    for (const entry of round.entries) {
      if (entry.role === 'assistant') {
        const toolText = formatForegroundToolResultsForCompaction(entry.row?.foregroundToolResults)
        if (toolText) {
          summaryMessages.push({
            id: `compact-row-${entry.index}:tool-results`,
            role: 'user',
            content: [{ type: 'text', text: toolText }],
            source: { kind: 'plugin:dsh-tavern', form: 'turn-tool-results' }
          })
        }
      }
      summaryMessages.push({
        id: `compact-row-${entry.index}`,
        role: entry.role,
        content: [{ type: 'text', text: entry.text }],
        source: entry.role === 'user' ? { kind: 'user' } : { kind: 'model', provider: 'dsh-tavern', model: 'chat-history' }
      })
    }
  }

  const pluginNoteBlock = Array.isArray(notes) && notes.length > 0
    ? promptSection('plugin_compaction', ['Plugin summary requirements:', ...notes.map(n => str(n?.text || n)).filter(Boolean)].join('\n\n'))
    : ''
  const directiveText = [str(baseInstruction).trim(), plan.instruction, pluginNoteBlock].filter(Boolean).join('\n\n')
  summaryMessages.push({
    id: 'tavern-compaction:directive',
    role: 'user',
    content: [{ type: 'text', text: directiveText }]
  })

  const rawNewVolume = str(await streamSummary(summaryMessages)).trim()
  if (!rawNewVolume) {
    throw new Error('剧情压缩未返回有效摘要内容')
  }

  const cutAssistantIndex = lastFoldedRound.assistantIndex >= 0 ? lastFoldedRound.assistantIndex : lastFoldedRound.endIndex
  const cutRow = chat.messages[cutAssistantIndex]
  const ensured = cutRow ? ensureMessageUid(cutRow, cutAssistantIndex) : null
  const throughMessageUid = typeof ensured === 'string' ? ensured : (ensured?.messageUid || null)
  const compactionId = randomUUID()
  const prevThrough = carriedVolumes.at(-1)?.throughTurn
  const fromTurn = Number.isSafeInteger(prevThrough) ? prevThrough + 1 : (carriedVolumes.length === 0 ? 1 : null)
  const expectedRange = Number.isSafeInteger(throughTurn)
    ? (fromTurn !== null && fromTurn <= throughTurn ? `第 ${fromTurn}–${throughTurn} 轮` : `截至第 ${throughTurn} 轮`)
    : '新一卷'
  const fallbackHeader = `【${expectedRange}剧情摘要】`
  const volumeText = /^【[^】\n]*(?:剧情摘要|前情总览)[^】\n]*】/.test(rawNewVolume)
    ? rawNewVolume
    : `${fallbackHeader}\n${rawNewVolume}`
  const headerMatch = volumeText.match(/^【[^】\n]+】/)
  const firstFoldedTurn = storyTurnOf(toFold[0].entries.find(entry => entry.row.role === 'assistant')?.row)
  const endpoint = digests.get(throughTurn)
  const verifiedRange = firstFoldedTurn && firstFoldedTurn <= throughTurn && endpoint?.uid === throughMessageUid
    && lastFoldedRound.endIndex === cutAssistantIndex && carriedVolumes.every(volume => verifiedSource(volume, digests))

  const newVolume = {
    id: randomUUID(),
    kind: 'volume',
    header: headerMatch ? headerMatch[0] : fallbackHeader,
    text: volumeText,
    fromTurn,
    throughTurn,
    throughMessageUid,
    createdAt: Date.now(),
    sourceCompactionId: compactionId,
    ...(verifiedRange ? { sourceRange: { kind: 'volume', fromTurn: firstFoldedTurn, digest: endpoint.digest } } : {})
  }

  const nextCompaction = normalizeChatCompaction({
    ...(initialCompaction ? { migratedFromSession: initialCompaction.migratedFromSession } : {}),
    version: COMPACTION_VERSION,
    throughMessageUid,
    throughTurn,
    volumes: [...carriedVolumes, newVolume],
    updatedAt: Date.now()
  })

  return {
    changed: true,
    compaction: nextCompaction,
    foldedRounds: toFold.length,
    throughTurn,
    throughMessageUid,
    summaryText: volumeText,
    message: `已压缩 ${toFold.length} 轮剧情（截至第 ${throughTurn ?? '?'} 轮）`
  }
}
