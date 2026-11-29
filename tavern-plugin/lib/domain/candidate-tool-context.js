import { isPresetTurnBoundaryInput } from './runtime-preset-lifecycle.js'
import { isProducerSource } from './message-source.js'
import { omitToolCalls } from './tool-history-presentation.js'
import { toolResultsOf } from './tool-result-message.js'

export const CANDIDATE_SUBMIT_TOOL_NAME = 'candidate_submit_choices'

const accepted = count => `已接收 ${count} 个候选项，供玩家选择。`

export function candidateSubmissionResult(choices) {
  const lines = choices.map(choice => choices.length === 1 ? choice.text : '- ' + choice.text)
  return [accepted(choices.length), ...lines].join('\n')
}

function historicalReceipt(result) {
  if (result.isError) return ''
  const text = result.content.filter(block => block?.type === 'text').map(block => block.text).join('\n')
  if (/^已接收 \d+ 个候选项，供玩家选择。(?:\n|$)/.test(text)) return text
  if (!text.startsWith('{')) return ''
  try {
    const receipt = JSON.parse(text)
    if (receipt?.ok === true && Number.isSafeInteger(receipt.accepted) && receipt.accepted > 0) return accepted(receipt.accepted)
  } catch {}
  return ''
}

export function projectCandidateToolHistory(messages) {
  if (!Array.isArray(messages)) return messages
  const current = messages.findLastIndex(message => isProducerSource(message?.source, 'dsh-tavern') &&
    isPresetTurnBoundaryInput(message, { scope: 'background' }))
  if (current <= 0) return messages
  const calls = new Map()
  for (let index = 0; index < current; index++) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    for (const block of message.content || []) {
      if (block?.type === 'tool-call' && block.name === CANDIDATE_SUBMIT_TOOL_NAME) calls.set(block.id, '')
    }
  }
  if (!calls.size) return messages
  const history = messages.slice(0, current)
  for (const message of history) {
    for (const result of toolResultsOf(message)) {
      if (calls.has(result.toolCallId)) calls.set(result.toolCallId, historicalReceipt(result))
    }
  }
  return omitToolCalls(history, block => block.name === CANDIDATE_SUBMIT_TOOL_NAME, block => calls.get(block.id)).concat(messages.slice(current))
}
