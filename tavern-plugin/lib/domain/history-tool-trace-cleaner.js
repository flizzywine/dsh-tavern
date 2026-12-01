import { isPluginSource } from './message-source.js'
import { hasSignedReasoning, withoutReplayReasoning } from './prefix-bound-reasoning.js'
import { isTurnInput } from './session-turn-input.js'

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

function isSkillInjectionMessage(message) {
  if (!message || typeof message !== 'object') return false
  if (message.source?.kind === 'skill-invocation') return true
  if (message.role === 'user') {
    const text = extractTextFromMessage(message)
    if (/<skill_content\b/i.test(text)) return true
  }
  return false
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
 * 清理已完成历史轮次中所有前台工具调用（tool-call / tool-result）及历史 Skill 注入痕迹。
 * - 仅作用于当前轮次之前的历史（index < currentTurnStart），不修改当前正在执行的轮次
 * - 位于 projectHistoryAsToolCalls / projectEnvelopeRequest 之前，不会影响后续生成的合成工具回放
 * - 严格按 callId 成对剥离，并在修改 assistant 内容时移除失效的 replayState
 * - 前缀被清理改动后，顺带剥离其后更早轮次回复中受影响的签名推理块（保留当前轮次工具循环思考），避免 Claude 因签名绑定旧前缀每轮报 400
 * - 非破坏式：无改动时直接返回原 messages 引用
 */
export function projectCleanHistoryToolTraces(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages

  const cutoff = findCurrentTurnStartIndex(messages)
  if (cutoff <= 0) return messages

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
        strippedBlockKeys.add(`${i}:${b}`)
        if (callId) strippedCallIds.add(callId)
      }
    } else if (isSkillInjectionMessage(msg)) {
      strippedMessageIndices.add(i)
    }
  }

  if (strippedBlockKeys.size === 0 && strippedMessageIndices.size === 0) return messages

  const nextMessages = []
  let prefixModified = false
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]
    if (i >= cutoff) {
      nextMessages.push(msg)
      continue
    }

    if (strippedMessageIndices.has(i)) {
      prefixModified = true
      continue
    }

    if (msg?.role === 'tool') {
      const resultCallId = toolResultCallIdOf(msg)
      if (resultCallId && strippedCallIds.has(resultCallId)) {
        prefixModified = true
        continue
      }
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
        prefixModified = true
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
        prefixModified = true
        if (!hasRemainingAssistantPayload(filtered)) continue
        const content = hasSignedReasoning(msg)
          ? filtered.filter(block => block?.type !== 'reasoning')
          : filtered
        if (!hasRemainingAssistantPayload(content)) continue
        const { replayState, ...projectedSource } = msg.source || {}
        nextMessages.push({
          ...msg,
          content,
          ...(msg.source ? { source: projectedSource } : {})
        })
        continue
      }
      if (prefixModified && hasSignedReasoning(msg)) {
        const stripped = withoutReplayReasoning(msg)
        if (stripped) nextMessages.push(stripped)
        continue
      }
    }

    nextMessages.push(msg)
  }

  return nextMessages
}
