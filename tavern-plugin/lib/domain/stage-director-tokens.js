import { estimateRequestTokens } from './request-cache-diff.js'

// Keep alias export for stage package consumers without an extra wrapper function.
export { estimateRequestTokens as estimateDirectorTokens }

// DSH usage buckets are disjoint: inputTokens excludes cache reads AND cache writes.
export function lastDirectorProviderUsage(events, startAt = 0) {
  for (let i = events.length - 1; i >= startAt; i--) {
    const event = events[i]
    if (!['assistant/message', 'assistant/attempt'].includes(event?.type)) continue
    const data = event.data || {}
    const usage = data.usage ?? data.stream?.findLast(record => record.type === 'chunk' && record.chunk?.type === 'usage')?.chunk.usage
    if (!usage) return undefined
    const valid = value => Number.isSafeInteger(value) && value >= 0
    if (!valid(usage.inputTokens) || (usage.cacheReadTokens !== undefined && !valid(usage.cacheReadTokens)) || (usage.cacheWriteTokens !== undefined && !valid(usage.cacheWriteTokens))) return undefined
    return { inputTokens: usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0), cacheHitTokens: usage.cacheReadTokens ?? 0 }
  }
  return undefined
}
