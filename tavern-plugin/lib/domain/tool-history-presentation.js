import { isDeepStrictEqual } from 'node:util'
import { hasProviderContent } from './provider-message-content.js'

export function omitToolCalls(messages, shouldOmit, replaceCall) {
  if (!Array.isArray(messages)) return messages
  const blocked = new Set()
  for (const message of messages) {
    if (message?.role !== 'assistant') continue
    for (const block of message.content || []) {
      if (block?.type === 'tool-call' && shouldOmit(block)) blocked.add(block.id)
    }
  }
  if (!blocked.size) return messages
  return messages.flatMap(message => {
    if (message?.role === 'tool' && blocked.has(message.toolCallId)) return []
    const replaceToolReply = replaceCall && message?.role === 'assistant' && message.content?.some(block => block?.type === 'tool-call' && blocked.has(block.id))
    const content = message?.content?.flatMap(block => {
      if (block?.type === 'tool-call' && blocked.has(block.id)) {
        const text = replaceCall?.(block)
        return text ? [{ type: 'text', text }] : []
      }
      if ((block?.type === 'tool-result' && blocked.has(block.toolCallId)) || (replaceToolReply && block?.type === 'reasoning')) return []
      return [block]
    })
    if (!content || (content.length === message.content.length && content.every((block, index) => block === message.content[index]))) return [message]
    const { replayState, ...source } = message.source || {}
    const result = { ...message, content, ...(message.source ? { source } : {}) }
    return content.length && hasProviderContent(result) ? [result] : []
  })
}

export function omitUnusedToolHistory(request) {
  const history = request?.toolHistory
  if (request?.purpose !== undefined || !history || !Array.isArray(request.tools)) return request

  // The adapter can reconstruct old declarations from toolHistory. Replay it only
  // when its updates survived projection and its schemas match the admitted tools.
  if (Array.isArray(history.tools) && Array.isArray(history.updates) && history.updates.length) {
    const developerIds = new Set(request.messages.filter(message => message.role === 'developer').map(message => message.id))
    if (history.updates.every(update => developerIds.has(update.messageId) && Array.isArray(update.additions))) {
      const declared = [...history.tools, ...history.updates.flatMap(update => update.additions)]
      const allowed = new Map(request.tools.map(tool => [tool.name, tool]))
      if (new Set(declared.map(tool => tool.name)).size === allowed.size &&
        declared.every(tool => isDeepStrictEqual(tool, allowed.get(tool.name)))) return request
    }
  }
  const { toolHistory, ...current } = request
  return current
}
