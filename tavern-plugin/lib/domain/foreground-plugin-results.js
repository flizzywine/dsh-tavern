import { randomUUID } from 'node:crypto'
import { sessionEvents, sessionScanState } from './session-events.js'
import { inputEventForTurn, inputKind, requestIdOf, turnStartIndex } from './session-turn-input.js'
import { toolResultsOf } from './tool-result-message.js'

const MAX_RESULTS = 64
const MAX_VALUE_BYTES = 32 * 1024
const MAX_REPLY_BYTES = 256 * 1024

function jsonValue(value) {
  const encoded = JSON.stringify(value, (_key, item) => {
    if (item === null || typeof item === 'boolean' || typeof item === 'string' || Number.isFinite(item)
      || Array.isArray(item) || (item && [Object.prototype, null].includes(Object.getPrototypeOf(item)))) return item
    throw new TypeError('settlementResult 必须返回 JSON 值')
  })
  if (Buffer.byteLength(encoded) > MAX_VALUE_BYTES) throw new RangeError('settlementResult 最多 32 KiB')
  return { value: JSON.parse(encoded), bytes: Buffer.byteLength(encoded) }
}

// The native tool result observer confirms acceptance by the DSH execution
// pipeline. The native result event separately confirms that this very call
// reached the round whose reply we are about to adopt.
export function createForegroundPluginResults({ readScope, report = () => {} }) {
  const sessions = new WeakMap()

  async function begin(exec, owner, project) {
    const agent = exec?.agent, session = agent?.session
    const turn = agent?.phase?.kind === 'running' ? Number(agent.phase.turn) : 0
    if (!turn || !session?.id || typeof exec.callId !== 'string' || !exec.token || exec.parent || exec.signal?.aborted) return
    const events = sessionEvents(session)
    const start = events[turnStartIndex(events, turn)]?.seq
    const input = inputEventForTurn(session, turn)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(input?.seq)) return
    const calls = sessionScanState(session).toolCallsByTurn.get(turn)?.filter(event =>
      event.type === 'tool/call' && event.seq > input.seq && event.data?.callId === exec.callId)
    const call = calls?.[0]
    if (calls?.length !== 1 || call.data.name !== exec.name || !Number.isSafeInteger(call.seq)) return
    let bucket = sessions.get(session)
    if (bucket?.start !== start) {
      bucket = { start, pending: new Map(), accepted: new Map(), bytes: 0 }
      sessions.set(session, bucket)
    }
    let scope
    try { scope = await readScope(session.id, owner) }
    catch (error) { report(owner, error); return }
    if (!scope?.chatId || !scope.branchId || exec.signal?.aborted || sessions.get(session) !== bucket) return
    const regenerationId = inputKind(input.data) === 'regenerate' ? input.data.source.regenerationId : undefined
    const requestId = requestIdOf(input.data) || (regenerationId ? 'regeneration:' + regenerationId : 'native-input:' + input.seq)
    const replacingTurn = regenerationId ? Number(scope.replacingTurn) : 0
    const entry = { scope, input: input.seq, call, requestId, owner, project, complete: false }
    if (bucket.pending.size >= MAX_RESULTS) return
    bucket.pending.set(exec.token, entry)
    return {
      context: Object.freeze({ requestId, ...(Number.isSafeInteger(replacingTurn) && replacingTurn > 0 ? { replacingTurn } : {}) }),
      complete() { entry.complete = true },
    }
  }

  function observe(exec, outcome) {
    const bucket = sessions.get(exec?.agent?.session)
    const entry = bucket?.pending.get(exec.token)
    if (!entry) return
    bucket.pending.delete(exec.token)
    if (!entry.complete || outcome?.isError !== false || exec.signal?.aborted) return
    try {
      const result = entry.project(outcome.value)
      if (result === undefined) return
      const { value, bytes } = jsonValue(result)
      if (bucket.accepted.size >= MAX_RESULTS || bucket.bytes + bytes > MAX_REPLY_BYTES) {
        throw new RangeError('本轮工具结算结果超过数量或大小上限')
      }
      bucket.accepted.set(entry.call.seq, { ...entry, value, id: randomUUID() })
      bucket.bytes += bytes
    } catch (error) { report(entry.owner, error) }
  }

  function collect(session, turn, { replySeq, requestId } = {}) {
    const bucket = sessions.get(session)
    if (!bucket?.accepted.size || !Number.isSafeInteger(replySeq)) return []
    const events = sessionEvents(session)
    const input = inputEventForTurn(session, turn)
    if (events[turnStartIndex(events, turn)]?.seq !== bucket.start || !Number.isSafeInteger(input?.seq)) return []
    const turnEvents = sessionScanState(session).toolCallsByTurn.get(turn) || []
    const callsById = new Map()
    for (const event of turnEvents) {
      if (event.type !== 'tool/call' || event.seq <= input.seq || event.seq >= replySeq) continue
      const id = event.data?.callId
      callsById.set(id, (callsById.get(id) || 0) + 1)
    }
    const resultEvents = turnEvents.filter(event => event.type === 'tool/result' && !event.data?.error && event.seq < replySeq)
    const surface = Array.isArray(session.surface?.nodes) ? new Set(session.surface.nodes) : null
    const result = []
    for (const event of resultEvents) {
      if (surface && !surface.has(event.seq)) continue
      for (const seq of event.sourceEventSeqs || []) {
        const record = bucket.accepted.get(seq)
        if (!record || callsById.get(record.call.data.callId) !== 1 || record.input !== input.seq || (requestId && requestId !== record.requestId)
          || !(event.seq > seq) || !toolResultsOf(event.data.message).some(block =>
            !block.isError && block.toolCallId === record.call.data.callId)) continue
        result.push({ scope: record.scope, owner: record.owner, id: record.id, tool: record.call.data.name,
          requestId: record.requestId, callId: record.call.data.callId, data: record.value })
      }
    }
    return [...new Map(result.map(item => [item.id, item])).values()]
  }

  return { begin, observe, collect }
}

export function bindForegroundPluginResults(results, chat) {
  if (!Array.isArray(results)) return []
  return results.filter(({ scope }) => scope?.chatId === chat.id && scope.branchId === chat.timeline?.branchId)
    .map(({ scope, ...result }) => ({ ...result, branchId: scope.branchId }))
}
