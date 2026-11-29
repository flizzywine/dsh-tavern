import { markRequestHandled, requestHandledBy } from './request-lineage.js'

// Provider-signed reasoning (Anthropic thinking signatures, OpenAI encrypted reasoning
// items, and relays that carry either over another wire) is valid only after the exact
// conversation it was produced after; Anthropic rejects it anywhere else with 400
// "Invalid signature in thinking block … bound to a different conversation".
// Unsigned reasoning (DeepSeek's reasoning_content) is bound to nothing.

const MARK = 'prefix-bound-reasoning'

/**
 * What a resend after a signature rejection dropped, carried on the resent request
 * (an enumerable symbol: copies keep it, JSON and providers never see it) so the
 * request log can record it beside the request it explains.
 */
export const SIGNED_REASONING_RETRY = Symbol.for('dsh-tavern.signed-reasoning-retry')

// Anthropic's rejection of a replayed signature, whatever wire or relay carried it:
// "Invalid `signature` in `thinking` block. The block is bound to a different conversation."
const SIGNATURE_REJECTION = /invalid\W{0,3}signature\W{0,3}in\W{0,3}thinking\W{0,3}block/i

/** Whether a provider failure is Claude refusing a replayed thinking signature. */
export function isSignatureRejection(text) {
  return SIGNATURE_REJECTION.test(typeof text === 'string' ? text : '')
}

/** Whether the adapter's replay metadata carries a signature for one of the message's reasoning blocks. */
export function hasSignedReasoning(message) {
  const blocks = message?.role === 'assistant' ? message.source?.replayState?.blocks : undefined
  return Array.isArray(blocks) && blocks.some(block => block?.type === 'reasoning' && (block.thinkingSignature !== undefined || block.redacted === true))
}

/**
 * The one way a reasoning block leaves a replayed message whose prefix changed.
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
 * Assistant messages whose prefix a surface replacement rewrote after they were produced.
 * A replacement (compaction checkpoint, edited or restored message, trimmed import)
 * keeps the position of what it replaces but takes a new, higher seq, so every older
 * node after it now follows a prefix it was not produced after.
 */
export function rebasedMessageIds(session) {
  const ids = new Set()
  let newest = -1
  for (const seq of session?.surface?.nodes || []) {
    if (seq > newest) { newest = seq; continue }
    const event = session.eventAt(seq)
    if (event?.type === 'assistant/message' && event.data?.message?.id) ids.add(event.data.message.id)
  }
  return ids
}

/** The request without the reasoning of the signed replies `drop` picks, and what went; null when nothing did. */
function withoutSignedReasoningOf(request, drop) {
  let blocks = 0
  const ids = []
  const messages = request.messages.flatMap((message, index) => {
    if (!hasSignedReasoning(message) || !drop(message, index)) return [message]
    const rest = withoutReplayReasoning(message)
    if (rest === message) return [message]
    blocks += message.content.filter(block => block.type === 'reasoning').length
    if (message.id) ids.push(message.id)
    return rest ? [rest] : []
  })
  return blocks ? { request: { ...request, messages }, blocks, ids } : null
}

/** The request with signed reasoning removed from rebased messages; the request itself when there is none. */
export function projectRebasedReasoning(request, session) {
  const rebased = rebasedMessageIds(session)
  if (!rebased.size) return request
  return withoutSignedReasoningOf(request, message => rebased.has(message?.id))?.request || request
}

/**
 * The request without the signed reasoning of earlier turns, and what went. The turn in
 * progress (replies after the last user message: its tool loop) keeps its own, which was
 * signed against this very request; Claude requires the last reply of a tool loop to keep
 * its thinking.
 * @returns null when no earlier turn carries signed reasoning.
 */
export function withoutEarlierSignedReasoning(request) {
  const messages = request.messages
  let current = messages.length
  for (let index = messages.length - 1; index >= 0; index--) if (messages[index]?.role === 'user') { current = index; break }
  return withoutSignedReasoningOf(request, (_, index) => index < current)
}

const CONTENT_CHUNKS = new Set(['block-start', 'block-end', 'text-delta', 'reasoning-delta', 'tool-call-delta'])

/**
 * Claude's rejection of a replayed signature is authoritative: the conditions a signature
 * is bound to (tools list, conversation prefix) are Claude's to define, and any change to
 * them (a tool description edited in an update, a tool set that differs) makes old blocks
 * invalid. So a request it rejects that way, before anything streamed, is sent once more
 * without the earlier turns' signed reasoning: that reasoning is old turns' thinking, not
 * story content, and nothing the player sees changes. A second rejection is reported as
 * usual. Every resend is left on the record (request log, console) so a game that keeps
 * hitting it, or hits it with unchanged tools, shows there is another cause to find.
 */
function resendWithoutRejectedReasoning(ctx, request, stream, rejected) {
  return (async function * () {
    const held = []
    let streaming = false, rejection = '', thrown = null
    try {
      for await (const chunk of stream) {
        if (streaming) { yield chunk; continue }
        if (CONTENT_CHUNKS.has(chunk?.type)) { streaming = true; yield * held.splice(0); yield chunk; continue }
        held.push(chunk)
        if (chunk?.type !== 'finish') continue
        const reason = chunk.reason === undefined ? chunk : chunk.reason
        const message = reason?.kind === 'error' ? String(reason.failure?.message ?? reason.error?.message ?? '') : ''
        if (isSignatureRejection(message)) { rejection = message; break }
      }
    } catch (error) {
      if (streaming || !isSignatureRejection(String(error?.message ?? error))) throw error
      rejection = String(error.message)
      thrown = error
    }
    const resend = rejection ? withoutEarlierSignedReasoning(request) : null
    if (!resend) {
      yield * held
      if (thrown) throw thrown
      return
    }
    // Claude's verdict on these replies holds for the rest of the session: later requests
    // (the next step of this tool loop, the next turns) send them without it at once, the
    // same bytes as this resend, so neither the 400 nor the cache miss comes back.
    rejected(resend.ids)
    const trace = { droppedBlocks: resend.blocks, droppedReplies: resend.ids.length, rejection: rejection.slice(0, 2000) }
    console.warn('dsh-tavern: Claude 拒绝了历史推理签名，去掉更早轮次的 ' + trace.droppedBlocks + ' 块推理后重发一次', JSON.stringify({ sessionId: request.sessionId, ...trace }))
    // The resend carries this hook's mark, so it is not resent again.
    yield * ctx.llm.stream({ ...resend.request, [SIGNED_REASONING_RETRY]: trace })
  })()
}

/**
 * Every model request of a Tavern session, whatever its wire API, drops signed reasoning
 * its prefix no longer matches. The projection is a pure function of the surface, so each
 * later request sends the same bytes and the prompt cache holds. Summary requests drop all
 * reasoning in their own projection (compaction-request.js). Whatever else Claude finds
 * stale it says so, and the request is resent once without it (above); the replies it
 * rejected go without it in every later request of the session.
 */
export function installPrefixBoundReasoningProjection(ctx, { ownsSession, session }) {
  // Session id -> ids of replies whose signed reasoning Claude rejected; kept for the
  // sessions in play (a restart forgets them and the first request asks Claude again).
  const rejected = new Map()
  const remember = (sessionId, ids) => {
    const known = rejected.get(sessionId) || new Set()
    for (const id of ids) known.add(id)
    rejected.delete(sessionId)
    rejected.set(sessionId, known)
    if (rejected.size > 64) rejected.delete(rejected.keys().next().value)
  }
  ctx.on('llm/stream', (request, next) => {
    if (request?.purpose === 'compaction' || !request?.sessionId || requestHandledBy(request, MARK) ||
      !Array.isArray(request.messages) || !request.messages.some(hasSignedReasoning)) return next()
    const rebased = projectRebasedReasoning(request, session(request.sessionId))
    const known = rejected.get(request.sessionId)
    const projected = known ? withoutSignedReasoningOf(rebased, message => known.has(message?.id))?.request || rebased : rebased
    return (async function * () {
      if (!(await ownsSession(request.sessionId))) { yield * next(); return }
      const marked = markRequestHandled(projected, MARK)
      yield * resendWithoutRejectedReasoning(ctx, marked, projected === request ? next() : ctx.llm.stream(marked), ids => remember(request.sessionId, ids))
    })()
  })
}
