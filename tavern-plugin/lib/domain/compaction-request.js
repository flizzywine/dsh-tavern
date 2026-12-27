import { boundedCompaction, isNativeCompactionSegment } from './bounded-compaction.js'
import { markRequestHandled, requestHandledBy } from './request-lineage.js'
import { withoutReplayReasoning } from './prefix-bound-reasoning.js'
import { hasProviderContent } from './provider-message-content.js'

// Native compaction replays the Session surface independently of the normal
// request projection. Filter metadata-only events in the request copy too.
export function projectCompactionRequest(request) {
  if (request?.purpose !== 'compaction' || !Array.isArray(request.messages)) return request
  const messages = request.messages.flatMap(message => {
    // Summary projection changes the signed prefix, and the summary reads story, not
    // reasoning: every message drops it, only in this copy.
    const kept = withoutReplayReasoning(message)
    return kept && hasProviderContent(kept) ? [kept] : []
  })
  return messages.length === request.messages.length && messages.every((message, index) => message === request.messages[index])
    ? request : { ...request, messages }
}

/**
 * The single Tavern hook for summary requests. Every rewrite of the request
 * (metadata projection, then `prepare`, e.g. the story prompt) is applied here as
 * a plain transformation; only the final summarizer calls re-enter llm/stream.
 * `prepare` returns `{ request, prefix?, appendix? }`: on a successful summary the prefix
 * texts go before it and the appendix text after it, each as its own block (the native
 * engine keeps every text block).
 * Separate re-dispatching hooks previously re-processed each other's copies
 * (#146) and collided on their lineage marks (#148).
 */
export function installCompactionRequestProjection(ctx, ownsSession, prepare = async request => ({ request })) {
  // Segment requests re-enter llm/stream; copies other hooks make of them stay internal.
  const stream = request => ctx.llm.stream(markRequestHandled(request, 'compaction-projection'))
  ctx.on('llm/stream', (request, next) => {
    if (requestHandledBy(request, 'compaction-projection') || request?.purpose !== 'compaction' || !request.sessionId) return next()
    return (async function * () {
      if (!(await ownsSession(request.sessionId))) { yield* next(); return }
      const prepared = await prepare(projectCompactionRequest(request))
      const summary = isNativeCompactionSegment(request)
        ? completeNativeSegment(prepared.request, stream) : withTextFallback(ctx, prepared.request, stream)
      yield* withAppendix(withPrefix(summary, prepared.prefix), prepared.appendix)
    })()
  })
}

async function* completeNativeSegment(request, stream) {
  let finished = false
  for await (const event of stream(request)) {
    if (event.type === 'block-end' && event.block?.type === 'tool-call') {
      throw new Error('分段总结返回工具调用，未修改历史')
    }
    if (event.type === 'finish') {
      const kind = event.reason?.kind
      if (!['stop', 'error', 'aborted'].includes(kind)) throw new Error('分段总结未完整完成，未修改历史')
      finished = true
    }
    yield event
  }
  if (!finished) throw new Error('分段总结未完整完成，未修改历史')
}

// Blocks placed before the summarizer's output (carried story volumes). Emitted only once
// the summary succeeded, so a failed attempt leaves nothing behind.
async function* withPrefix(events, prefix) {
  if (!Array.isArray(prefix) || prefix.length === 0) { yield* events; return }
  const chunks = []
  for await (const event of events) chunks.push(event)
  if (!chunks.some(event => event?.type === 'finish' && event.reason?.kind === 'stop')) { yield* chunks; return }
  for (const [index, text] of prefix.entries()) {
    yield { type: 'block-start', index, blockType: 'text' }
    yield { type: 'block-end', index, block: { type: 'text', text } }
  }
  for (const event of chunks) yield Number.isInteger(event?.index) ? { ...event, index: event.index + prefix.length } : event
}

async function* withAppendix(events, appendix) {
  if (!appendix) { yield* events; return }
  let next = 0
  for await (const event of events) {
    if (Number.isInteger(event?.index)) next = Math.max(next, event.index + 1)
    if (event?.type === 'finish' && event.reason?.kind === 'stop') {
      yield { type: 'block-start', index: next, blockType: 'text' }
      yield { type: 'block-end', index: next, block: { type: 'text', text: appendix } }
    }
    yield event
  }
}

// Agents trained to answer through tools (the background Agent above all) can
// reply to the summary request with a tool call or nothing visible, and DSH then
// fails with "no text summary content". Retry once with the history quoted as
// plain data and no tools offered; the cache-friendly first attempt stays first.
async function* withTextFallback(ctx, request, stream) {
  const chunks = []
  for await (const chunk of boundedCompaction(ctx, request, stream)) chunks.push(chunk)
  const finish = chunks.find(chunk => chunk?.type === 'finish')?.reason?.kind
  const text = chunks.some(chunk => chunk?.type === 'block-end' && chunk.block?.type === 'text' && chunk.block.text.trim())
  // DSH reports a tool-call finish as 'tool-calls' (see plugin-body-generation and the e2e model); keep
  // 'tool' too. Missing 'tool-calls' meant a summarizer that obeyed the story's submit tool never got the
  // plain-text retry, and manual compaction failed with "no text summary content".
  if (text || !['stop', 'tool', 'tool-calls'].includes(finish)) { yield* chunks; return }
  ctx.logger?.info?.('Tavern compaction: summary had no text (' + finish + '), retrying as plain text without tools')
  yield* boundedCompaction(ctx, request, stream, { quoted: true })
}
