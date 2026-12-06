import { randomUUID } from 'node:crypto'
import { isCompactionCheckpoint } from './compaction-checkpoint.js'
import { mobileScaled } from './mobile-runtime.js'
import { upgradeReferences } from './session-upgrade-references.js'
import {
  appendSessionEvent,
  ensureSessionSystemHead,
  releaseOpeningTurn,
  sessionEvents,
  sessionScanState,
  sessionSurfaceEvents
} from './session-events.js'

// 后台常驻 Session 的物理换轨阈值：超过总事件数上限，或发生过原生压缩且事件数已膨胀时，
// 将有效 Surface 迁移到全新短 Session 并退休旧 Session，避免单条 JSONL 无限增长。
export const DEFAULT_BACKGROUND_ROTATION_EVENTS = mobileScaled(3000, 1500)
export const DEFAULT_COMPACTED_ROTATION_EVENTS = mobileScaled(800, 400)
export const DEFAULT_CARRYOVER_MAX_MESSAGES = 24

function textBlocksOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

function isCarryoverCompactionCheckpoint(event) {
  return isCompactionCheckpoint(event) || (event?.type === 'user/message' && event.data?.source?.form === 'compaction-carryover')
}

function isStablePrefixEvent(event) {
  return event?.type === 'user/message' && String(event.data?.id || '').startsWith('tavern-session-prefix:')
}

/**
 * 判断常驻后台 Session 是否应换轨到新 Session。
 * 只要事件数达到上限，或已做过原生压缩且累计事件数超过压缩后阈值即触发。
 */
export function shouldRotateBackgroundSession(session, options = {}) {
  if (!session) return false
  const maxEvents = options.maxEvents ?? DEFAULT_BACKGROUND_ROTATION_EVENTS
  if (!Number.isFinite(maxEvents) || maxEvents <= 0) return false
  const events = sessionEvents(session)
  if (events.length >= maxEvents) return true
  const compactThreshold = options.compactThreshold ?? Math.min(maxEvents, DEFAULT_COMPACTED_ROTATION_EVENTS)
  if (Number.isFinite(compactThreshold) && compactThreshold > 0 && events.length >= compactThreshold) {
    return sessionScanState(session, events).compactionSummaries.length > 0
  }
  return false
}

/**
 * 从旧后台 Session 当前模型可见的 Surface（O(S)）提取可迁移到新 Session 的精简上下文。
 * - 自动过滤 system head、回退空占位与孤立 tool/result；
 * - 若传入 rewindTo boundary，只保留 boundary 及之前的有效消息；
 * - 优先从最后一次压缩摘要起保留，并对尾部消息数设上限，确保新轨迹精干。
 */
export function extractBackgroundCarryover(session, { boundary, formatVersion = 4, maxMessages = DEFAULT_CARRYOVER_MAX_MESSAGES } = {}) {
  const hasBoundary = Number.isSafeInteger(boundary)
  const effectiveBoundary = hasBoundary
    ? upgradeReferences(sessionEvents(session)).sequence(boundary, formatVersion)
    : null
  let prefixEvent = null
  const items = []
  for (const event of sessionSurfaceEvents(session)) {
    if (!event) continue
    if (isStablePrefixEvent(event)) {
      prefixEvent = event
      continue
    }
    if (event.type === 'system/message' || event.type === 'tool/result') continue
    if (effectiveBoundary !== null && Number(event.seq) > effectiveBoundary) continue
    if (event.type === 'user/message') {
      const text = textBlocksOf(event.data?.content)
      if (!text) continue
      const compaction = isCarryoverCompactionCheckpoint(event)
      items.push({
        role: 'user',
        text,
        compaction,
        ...(compaction && event.data?.source?.compactionId ? { compactionId: event.data.source.compactionId } : {})
      })
    } else if (event.type === 'assistant/message') {
      const text = textBlocksOf(event.data?.message?.content)
      if (!text) continue
      items.push({ role: 'assistant', text })
    }
  }
  if (effectiveBoundary !== null && effectiveBoundary < 0) {
    return { prefixEvent, messages: [] }
  }
  let trimmed = items
  const lastCheckpoint = trimmed.findLastIndex(item => item.compaction === true)
  if (lastCheckpoint > 0) trimmed = trimmed.slice(lastCheckpoint)
  const limit = Number.isSafeInteger(maxMessages) && maxMessages > 0 ? maxMessages : DEFAULT_CARRYOVER_MAX_MESSAGES
  if (trimmed.length > limit) {
    if (trimmed[0]?.compaction === true && limit > 1) {
      trimmed = [trimmed[0], ...trimmed.slice(-(limit - 1))]
    } else {
      trimmed = trimmed.slice(-limit)
    }
  }
  // 保证迁移后的首条历史消息为 user，避免部分提供商拒绝以 assistant 开头的历史。
  const firstUser = trimmed.findIndex(item => item.role === 'user')
  if (firstUser > 0) trimmed = trimmed.slice(firstUser)
  else if (firstUser < 0) trimmed = []
  return { prefixEvent, messages: trimmed }
}

/**
 * 将提取出的精简上下文作为合法 V4 种子轨迹写入全新后台 Session，
 * 随后闭合开局占位回合（turn 1），使下一次真实后台任务从 turn 2 自然开始。
 */
export function seedRotatedBackgroundSession(session, agent, carryover = {}) {
  if (!session || typeof session.append !== 'function') return 0
  ensureSessionSystemHead(session)
  let written = 0
  if (carryover.prefixEvent?.data) {
    const clonedPrefix = structuredClone(carryover.prefixEvent.data)
    appendSessionEvent(session, 'user/message', clonedPrefix, { surfaceOp: 'append' })
    written++
  }
  for (const item of carryover.messages || []) {
    if (!item?.text) continue
    if (item.role === 'user') {
      appendSessionEvent(session, 'user/message', {
        id: 'tavern-rotation-carryover:' + randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: item.text }],
        source: item.compaction
          ? { kind: 'plugin:dsh-tavern', form: 'compaction-carryover', ...(item.compactionId ? { compactionId: item.compactionId } : {}) }
          : { kind: 'plugin:dsh-tavern', form: 'rotation-carryover' }
      }, { surfaceOp: 'append' })
      written++
    } else if (item.role === 'assistant') {
      appendSessionEvent(session, 'assistant/message', {
        turn: 1,
        step: 1,
        stream: [],
        message: {
          id: 'tavern-seed-trajectory:rotate:' + randomUUID(),
          role: 'assistant',
          content: [{ type: 'text', text: item.text }],
          source: { kind: 'model', provider: 'dsh-tavern', model: 'synthetic-trajectory' }
        }
      }, { surfaceOp: 'append' })
      written++
    }
  }
  releaseOpeningTurn(session, agent)
  return written
}
