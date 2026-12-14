export async function readStoryRange(tavern, gameId, from, to) {
  const rows = []
  for (let first = from; first <= to; first += 50) {
    rows.push(...await tavern.getHistory({ gameId, from: first, to: Math.min(first + 49, to) }))
  }
  return rows.sort((a, b) => a.turn - b.turn)
}

export function normalizeQueue(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (Array.isArray(raw.pending)) {
    return {
      used: Array.isArray(raw.used)
        ? raw.used.filter(entry => Number.isSafeInteger(entry?.turn) && typeof entry.text === 'string')
        : [],
      afterTurn: Number.isSafeInteger(raw.afterTurn) ? raw.afterTurn : 0,
      pending: raw.pending.filter(item => typeof item === 'string')
    }
  }
  if (Array.isArray(raw.items)) {
    return {
      used: [],
      afterTurn: Number.isSafeInteger(raw.afterTurn) ? raw.afterTurn : 0,
      pending: raw.items.filter(item => typeof item === 'string')
    }
  }
  return null
}

const latestCountsAsSavedAfter = (latest, afterTurn) =>
  Boolean(latest?.turn > afterTurn && latest.textVersion && !latest.greeting)

// Count saved replies rather than native turn numbers, which skip failed attempts.
// The latest reply counts as soon as it has a saved version, even during settlement.
async function savedTurnsAfter(tavern, gameId, afterTurn, latest, through = latest.turn, limit = Infinity) {
  if (limit <= 0) return []
  const end = Math.min(through, latest.turn)
  if (end <= afterTurn) return []
  const saved = new Set()
  for (let first = afterTurn + 1; first <= end && saved.size < limit; first += 50) {
    const to = Math.min(first + 49, end)
    for (const row of await tavern.getHistory({ gameId, from: first, to })) {
      if (row.turn >= first && row.turn <= to && !(latest.greeting && row.turn === latest.turn)) {
        saved.add(row.turn)
      }
    }
  }
  if (latest.turn === end && latestCountsAsSavedAfter(latest, afterTurn)) {
    saved.add(latest.turn)
  }
  return [...saved].sort((a, b) => a - b).slice(0, limit)
}

export async function inspectQueue(tavern, gameId, rawQueue, latest) {
  const queue = normalizeQueue(rawQueue)
  if (!queue) return { used: [], pending: [], afterTurn: latest.turn }
  const priorUsed = queue.used.filter(entry => entry.turn <= latest.turn && !(latest.greeting && entry.turn === latest.turn))
  const effectiveAfterTurn = Math.min(queue.afterTurn, latest.turn)
  const consumedTurns = await savedTurnsAfter(tavern, gameId, effectiveAfterTurn, latest, latest.turn, queue.pending.length)
  const newlyUsed = consumedTurns.map((turn, index) => ({ turn, text: queue.pending[index] }))
  return {
    used: [...priorUsed, ...newlyUsed],
    pending: queue.pending.slice(consumedTurns.length),
    afterTurn: latest.turn
  }
}

export async function guideForTurn(tavern, gameId, rawQueue, latest, storyTurn) {
  const queue = normalizeQueue(rawQueue)
  if (!queue) return ''
  const effectiveAfterTurn = Math.min(queue.afterTurn, latest.turn)
  if (!Number.isSafeInteger(storyTurn)) {
    if (!queue.pending.length) return ''
    if (queue.pending.length === 1 && latestCountsAsSavedAfter(latest, effectiveAfterTurn)) return ''
    const { pending } = await inspectQueue(tavern, gameId, queue, latest)
    return pending[0] ?? ''
  }
  const recorded = queue.used.findLast(entry => entry.turn === storyTurn && entry.turn <= latest.turn)
  if (recorded) return recorded.text
  if (!queue.pending.length) return ''
  if (storyTurn <= effectiveAfterTurn) return ''
  if (queue.pending.length === 1 && storyTurn - 1 >= latest.turn && latestCountsAsSavedAfter(latest, effectiveAfterTurn)) {
    return ''
  }
  const prior = await savedTurnsAfter(tavern, gameId, effectiveAfterTurn, latest, storyTurn - 1, queue.pending.length + 1)
  return queue.pending[prior.length] ?? ''
}
