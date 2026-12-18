import { QUERY_LOREBOOK_TOOL, lorebookQueryAction } from './foreground-tools.js'
import { markRequestHandled, requestHandledBy } from './request-lineage.js'

const MAX_QUERIES = 20
const COMPLETION_STEPS = 2
const PROJECTED = 'tavern-worldbook-limit'
const LIMIT_MESSAGE = `本轮世界书查询已达上限（${MAX_QUERIES} 次）。请使用已获得的资料，按本轮要求完成正文。`
const isQuery = name => name === QUERY_LOREBOOK_TOOL || Boolean(lorebookQueryAction(name))

export function createForegroundWorldbookLimit() {
  // DSH shares the turn signal across model steps and their tool batches. A new
  // attempt gets a fresh signal even when it replaces the same story floor.
  const turns = new WeakMap()

  function track({ agent, signal }, tools) {
    if (signal && tools?.some(tool => isQuery(tool.name)) && !turns.has(signal)) {
      turns.set(signal, { sessionId: agent.session.id, step: 0, used: 0, exhaustedAt: 0 })
    }
  }

  function beforeStep({ signal, step }) {
    const turn = turns.get(signal)
    if (!turn) return
    if (turn.exhaustedAt && step > turn.exhaustedAt + COMPLETION_STEPS) {
      throw new Error('本轮世界书查询已达上限，模型没有完成正文。请重新生成本轮正文。')
    }
    turn.step = step
  }

  function reserve({ name, signal, agent }) {
    if (!isQuery(name)) return
    const turn = turns.get(signal)
    if (!turn?.step || turn.sessionId !== agent?.session?.id || signal.aborted) return
    if (turn.exhaustedAt) return LIMIT_MESSAGE
    // DSH admits each call in order before dispatching parallel-safe tool IO.
    if (++turn.used === MAX_QUERIES) turn.exhaustedAt = turn.step
  }

  function projectRequest(request) {
    if (request.purpose !== undefined || requestHandledBy(request, PROJECTED)) return
    const turn = turns.get(request.signal)
    if (!turn?.exhaustedAt || turn.sessionId !== request.sessionId) return
    const tools = request.tools?.filter(tool => !isQuery(tool.name))
    const hostHandoffTools = request.hostHandoffTools?.filter(name => !isQuery(name))
    // Keep completed call/result pairs and the cacheable history in place.
    // The reminder is appended only to the outgoing request.
    const message = {
      id: 'tavern-worldbook-limit:' + turn.sessionId,
      role: 'user',
      source: { kind: 'plugin:dsh-tavern', form: 'worldbook-limit' },
      content: [{ type: 'text', text: LIMIT_MESSAGE }]
    }
    return markRequestHandled({
      ...request,
      ...(tools ? { tools } : {}),
      ...(hostHandoffTools ? { hostHandoffTools } : {}),
      messages: [...request.messages, message]
    }, PROJECTED)
  }

  return { track, beforeStep, reserve, projectRequest }
}
