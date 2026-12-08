import { replaceSessionSurface } from './session-surface-mutations.js'
import { randomUUID } from 'node:crypto'
import { sessionEventAt } from './session-events.js'
import { isProducerSource } from './message-source.js'

/** Retire request scaffolding only; story and append-only evidence stay intact. */
export function retireForegroundFrames(session, { keepTurn } = {}) {
  let count = 0
  for (const seq of [...(session.surface?.nodes || [])]) {
    const event = sessionEventAt(session, seq), data = event?.data, source = data?.source
    if (event?.type !== 'user/message' || !isProducerSource(source, 'dsh-tavern') || source.form !== 'foreground-frame') continue
    if (Number.isSafeInteger(keepTurn) && Number(source.trace?.turn) === keepTurn) continue
    if (!Array.isArray(data.content) || !data.content.length) continue
    replaceSessionSurface(session, 'user/message', {
      id: randomUUID(), role: 'user', content: [],
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame', ...(source.trace === undefined ? {} : { trace: source.trace }) }
    }, { start: seq, end: seq, sourceEventSeqs: [seq] })
    count++
  }
  return count
}
