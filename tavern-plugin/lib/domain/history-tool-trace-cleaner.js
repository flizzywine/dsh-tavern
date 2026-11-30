import { USE_SKILL_TOOL } from './foreground-tools.js'
import { isPluginSource } from './message-source.js'
import { isTurnInput } from './session-turn-input.js'
import { canonicalTavernSkillName } from './tavern-skills.js'

const READ_VARIABLES_TOOLS = Object.freeze(new Set([
  'tavern_read_variables'
]))

const SKILL_TOOLS = Object.freeze(new Set([
  USE_SKILL_TOOL,
  'skill',
  'tavern_read_skill_reference'
]))

const WORLDBOOK_TOOLS = Object.freeze(new Set([
  'query_lorebook',
  'read_lorebook',
  'list_lorebook',
  'grep_lorebook',
  'worldbook_list',
  'worldbook_grep'
]))

const RECALL_HISTORY_TOOLS = Object.freeze(new Set([
  'tavern_recall_history'
]))

const SYNTHETIC_HISTORY_PREFIXES = Object.freeze(['tvh_', 'tvc_'])
const SKILL_CONTENT_NAME_RE = /<skill_content\b[^>]*\bname=(?:\\?"([^"\\]+)\\?"|'([^']+)')/gi

function isSyntheticHistoryCallId(callId) {
  if (typeof callId !== 'string' || !callId) return false
  return SYNTHETIC_HISTORY_PREFIXES.some(prefix => callId.startsWith(prefix))
}

function classifyToolName(name) {
  if (typeof name !== 'string' || !name) return null
  if (READ_VARIABLES_TOOLS.has(name)) return 'readVariables'
  if (SKILL_TOOLS.has(name)) return 'skill'
  if (WORLDBOOK_TOOLS.has(name)) return 'worldbook'
  if (RECALL_HISTORY_TOOLS.has(name)) return 'recallHistory'
  return null
}

function toolCallIdOf(block) {
  if (!block || typeof block !== 'object') return ''
  if (typeof block.id === 'string' && block.id) return block.id
  if (typeof block.callId === 'string' && block.callId) return block.callId
  return ''
}

function toolResultCallIdOf(message) {
  if (!message || typeof message !== 'object') return ''
  if (typeof message.toolCallId === 'string' && message.toolCallId) return message.toolCallId
  if (typeof message.source?.callId === 'string' && message.source.callId) return message.source.callId
  return ''
}

function extractTextFromMessage(message) {
  if (!message || typeof message !== 'object') return ''
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return ''
  return message.content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function extractSkillNameFromCall(block) {
  if (!block || typeof block !== 'object') return ''
  let args = block.arguments
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { return '' }
  }
  if (!args || typeof args !== 'object') return ''
  const candidate = args.name ?? args.skill ?? args.skillName ?? ''
  return typeof candidate === 'string' && candidate.trim() ? canonicalTavernSkillName(candidate.trim()) : ''
}

function isSkillInjectionMessage(message) {
  if (!message || typeof message !== 'object') return false
  if (message.source?.kind === 'skill-invocation') return true
  if (message.role === 'user') {
    const text = extractTextFromMessage(message)
    if (/<skill_content\b/i.test(text)) return true
  }
  return false
}

function extractSkillNameFromMessage(message) {
  if (typeof message?.source?.name === 'string' && message.source.name.trim()) {
    return canonicalTavernSkillName(message.source.name.trim())
  }
  const text = extractTextFromMessage(message)
  if (!text.includes('skill_content')) return ''
  SKILL_CONTENT_NAME_RE.lastIndex = 0
  const match = SKILL_CONTENT_NAME_RE.exec(text)
  const raw = (match?.[1] || match?.[2] || '').trim()
  return raw ? canonicalTavernSkillName(raw) : ''
}

function isToolResultOnlyUserMessage(message) {
  if (!message || message.role !== 'user' || !Array.isArray(message.content) || message.content.length === 0) return false
  return message.content.every(block => block && block.type === 'tool-result')
}

function isFallbackPlayerUserMessage(message) {
  if (!message || message.role !== 'user') return false
  if (isSkillInjectionMessage(message)) return false
  if (isToolResultOnlyUserMessage(message)) return false
  if (message.source && isPluginSource(message.source)) return false
  return true
}

function findCurrentTurnStartIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isTurnInput(messages[index])) return index
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isFallbackPlayerUserMessage(messages[index])) return index
  }
  return 0
}

function hasRemainingAssistantPayload(content) {
  if (typeof content === 'string') return content.trim() !== ''
  if (!Array.isArray(content) || content.length === 0) return false
  return content.some(block => {
    if (!block) return false
    if (block.type === 'text') return typeof block.text === 'string' && block.text.trim() !== ''
    if (block.type === 'reasoning') return false
    return true
  })
}

/**
 * 清理已完成历史轮次中 4 类前台工具（读变量、查世界书、召回历史、使用 Skill）的
 * tool-call / tool-result 与旧版 skill 注入痕迹。
 * - 不修改当前正在执行的轮次（index >= currentTurnStart）
 * - 不触碰 tvh_/tvc_ 合成历史调用与 submit_story 等非目标工具
 * - Skill 默认仅保留每个 Skill 全会话最近一次加载（keep-latest）
 * - 严格按 callId 成对剥离，并在修改 assistant 内容时移除失效的 replayState
 * - 非破坏式：无改动时直接返回原 messages 引用
 */
export function projectCleanHistoryToolTraces(messages, { skillPolicy = 'keep-latest' } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return messages

  const cutoff = findCurrentTurnStartIndex(messages)
  if (cutoff <= 0) return messages

  const latestSkillCallPos = new Map()
  const latestSkillInjectPos = new Map()
  if (skillPolicy === 'keep-latest') {
    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i]
      if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
        for (let b = 0; b < msg.content.length; b += 1) {
          const block = msg.content[b]
          if (block?.type !== 'tool-call') continue
          if (isSyntheticHistoryCallId(toolCallIdOf(block))) continue
          if (classifyToolName(block.name) !== 'skill') continue
          const key = extractSkillNameFromCall(block) || `__anon_${block.name}`
          latestSkillCallPos.set(key, `${i}:${b}`)
        }
      } else if (isSkillInjectionMessage(msg)) {
        const key = extractSkillNameFromMessage(msg) || '__anon_inject'
        latestSkillInjectPos.set(key, i)
      }
    }
  }

  const strippedCallIds = new Set()
  const strippedBlockKeys = new Set()
  const strippedMessageIndices = new Set()

  for (let i = 0; i < cutoff; i += 1) {
    const msg = messages[i]
    if (!msg || typeof msg !== 'object') continue

    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      for (let b = 0; b < msg.content.length; b += 1) {
        const block = msg.content[b]
        if (block?.type !== 'tool-call') continue
        const callId = toolCallIdOf(block)
        if (isSyntheticHistoryCallId(callId)) continue

        const category = classifyToolName(block.name)
        if (!category) continue

        let shouldStrip = false
        if (category === 'skill') {
          if (skillPolicy === 'all') {
            shouldStrip = true
          } else if (skillPolicy === 'keep-latest') {
            const key = extractSkillNameFromCall(block) || `__anon_${block.name}`
            shouldStrip = latestSkillCallPos.get(key) !== `${i}:${b}`
          }
        } else {
          shouldStrip = true
        }

        if (shouldStrip) {
          strippedBlockKeys.add(`${i}:${b}`)
          if (callId) strippedCallIds.add(callId)
        }
      }
    } else if (isSkillInjectionMessage(msg)) {
      let shouldStrip = false
      if (skillPolicy === 'all') {
        shouldStrip = true
      } else if (skillPolicy === 'keep-latest') {
        const key = extractSkillNameFromMessage(msg) || '__anon_inject'
        shouldStrip = latestSkillInjectPos.get(key) !== i
      }
      if (shouldStrip) strippedMessageIndices.add(i)
    }
  }

  if (strippedBlockKeys.size === 0 && strippedMessageIndices.size === 0) return messages

  const nextMessages = []
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]
    if (i >= cutoff) {
      nextMessages.push(msg)
      continue
    }

    if (strippedMessageIndices.has(i)) continue

    if (msg?.role === 'tool') {
      const resultCallId = toolResultCallIdOf(msg)
      if (resultCallId && strippedCallIds.has(resultCallId)) continue
      nextMessages.push(msg)
      continue
    }

    if (msg?.role === 'user' && Array.isArray(msg.content) && strippedCallIds.size > 0) {
      let removedHere = 0
      const filtered = msg.content.filter(block => {
        if (block?.type === 'tool-result' && typeof block.toolCallId === 'string' && strippedCallIds.has(block.toolCallId)) {
          removedHere += 1
          return false
        }
        return true
      })
      if (removedHere > 0) {
        if (filtered.length === 0) continue
        nextMessages.push({ ...msg, content: filtered })
        continue
      }
    }

    if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
      let touched = false
      const filtered = msg.content.filter((_block, b) => {
        if (strippedBlockKeys.has(`${i}:${b}`)) {
          touched = true
          return false
        }
        return true
      })
      if (touched) {
        if (!hasRemainingAssistantPayload(filtered)) continue
        const { replayState, ...projectedSource } = msg.source || {}
        nextMessages.push({
          ...msg,
          content: filtered,
          ...(msg.source ? { source: projectedSource } : {})
        })
        continue
      }
    }

    nextMessages.push(msg)
  }

  return nextMessages
}
