import { markRequestHandled, requestHandledBy } from './request-lineage.js'

// Provider-signed reasoning (Anthropic thinking signatures, OpenAI encrypted reasoning
// items, and relays that carry either over another wire) is valid only after the exact
// conversation it was produced after; Anthropic rejects it anywhere else with 400
// "Invalid signature in thinking block … bound to a different conversation".
// Unsigned reasoning (DeepSeek's reasoning_content) is bound to nothing.

const MARK = 'prefix-bound-reasoning'

/** Whether the adapter's replay metadata carries a signature for one of the message's reasoning blocks. */
export function hasSignedReasoning(message) {
  const blocks = message?.role === 'assistant' ? message.source?.replayState?.blocks : undefined
  return Array.isArray(blocks) && blocks.some(block => block?.type === 'reasoning' && (block.thinkingSignature !== undefined || block.redacted === true))
}

/**
 * The one way a reasoning block leaves a replayed message.
 * Reasoning is not story content: whole blocks go, including redacted ones. The
 * adapter's replay metadata indexes the original block array and pairs reply items
 * with the dropped reasoning (OpenAI rejects a message item without its reasoning
 * item), so it goes too and the host sends the provider-neutral form.
 * @returns the message itself when it has no reasoning, a copy without it, or null when nothing is left.
 */
export function withoutReplayReasoning(message) {
  if (message?.role !== 'assistant' || !Array.isArray(message.content)) return message
  const content = message.content.filter(block => block.type !== 'reasoning')
  if (content.length === message.content.length) return message
  if (!content.length) return null
  const { replayState, ...source } = message.source || {}
  return { ...message, content, ...(message.source ? { source } : {}) }
}

/**
 * Ids of the replies whose signed reasoning still follows the prefix it was signed after:
 * those of the turn in progress (its tool loop, after the session's last turn/start)
 * that no surface replacement has since moved. A replacement (compaction checkpoint,
 * edited or restored message, trimmed import) keeps the position of what it replaces
 * but takes a new, higher seq, so every older node after it follows a new prefix.
 */
function replayableReplyIds(session) {
  const ids = new Set()
  for (let seq = (session?.seq ?? 0) - 1; seq >= 0; seq--) {
    const event = session.eventAt(seq)
    if (event?.type === 'turn/start') break
    if (event?.type === 'assistant/message' && event.data?.message?.id) ids.add(event.data.message.id)
  }
  let newest = -1
  for (const seq of session?.surface?.nodes || []) {
    if (seq > newest) { newest = seq; continue }
    ids.delete(session.eventAt(seq)?.data?.message?.id)
  }
  return ids
}

/**
 * The request with signed reasoning kept only on the replies of the turn in progress;
 * the request itself when nothing else carries any. Claude requires the last reply of a
 * tool loop to keep its thinking, and accepts history without earlier turns' thinking,
 * whatever changed since (an edit, a compaction, a regenerated turn, another tools list).
 */
export function projectPriorTurnReasoning(request, session) {
  const keep = replayableReplyIds(session)
  let changed = false
  const messages = request.messages.flatMap(message => {
    if (!hasSignedReasoning(message) || keep.has(message.id)) return [message]
    const rest = withoutReplayReasoning(message)
    if (rest === message) return [message]
    changed = true
    return rest ? [rest] : []
  })
  return changed ? { ...request, messages } : request
}

/**
 * Every model request of a Tavern session, whatever its wire API, sends signed reasoning
 * only for the turn in progress. The projection is a pure function of the session, so
 * each later request of a turn sends the same bytes and the prompt cache holds. Summary
 * requests drop all reasoning in their own projection (compaction-request.js).
 */
export function installPrefixBoundReasoningProjection(ctx, { ownsSession, session }) {
  ctx.on('llm/stream', (request, next) => {
    if (request?.purpose === 'compaction' || !request?.sessionId || requestHandledBy(request, MARK) ||
      !Array.isArray(request.messages) || !request.messages.some(hasSignedReasoning)) return next()
    const projected = projectPriorTurnReasoning(request, session(request.sessionId))
    if (projected === request) return next()
    return (async function * () {
      if (!(await ownsSession(request.sessionId))) { yield * next(); return }
      yield * ctx.llm.stream(markRequestHandled(projected, MARK))
    })()
  })
}
