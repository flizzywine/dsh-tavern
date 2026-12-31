import { createHash } from 'node:crypto'

// Stable identity in the existing message.id field: a retry after flush/crash
// can recognize its own greeting without another save-format field or event.
export function nativeOpeningMessageId(chatId) {
  return 'tavern-opening:' + createHash('sha256').update(chatId == null ? '' : String(chatId)).digest('hex')
}

export function nativeOpeningStages(chatId, text) {
  return [
    ['assistant/message', { turn: 1, step: 1, message: {
      id: nativeOpeningMessageId(chatId), role: 'assistant', content: [{ type: 'text', text }],
      source: { kind: 'model', provider: 'dsh-tavern', model: 'character-card' }
    } }, { surfaceOp: 'append', sourceEventSeqs: [] }],
    ['step/end', { turn: 1, step: 1 }],
    ['turn/end', { turn: 1, reason: { kind: 'completed' } }]
  ]
}

const boundaries = ['turn/start', 'step/start', 'step/end', 'turn/end']

// Only the reserved opening frame may be extended. A last-open-step scan
// alone cannot distinguish a missing start from an orphaned end.
export function openingFrame(events) {
  let count = 0
  for (const event of events) {
    if (!boundaries.includes(event.type)) continue
    if (event.type !== boundaries[count] || event.data?.turn !== 1
      || (event.type.startsWith('step/') && event.data.step !== 1)) return -1
    count++
  }
  return count
}
