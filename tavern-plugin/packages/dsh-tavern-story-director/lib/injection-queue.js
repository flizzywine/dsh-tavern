export async function readStoryRange(tavern, gameId, from, to) {
  const rows = []
  for (let first = from; first <= to; first += 50) {
    rows.push(...await tavern.getHistory({ gameId, from: first, to: Math.min(first + 49, to) }))
  }
  return rows.sort((a, b) => a.turn - b.turn)
}

// Count saved replies rather than native turn numbers, which skip failed attempts.
// The latest reply counts as soon as it has a saved version, even during settlement.
export async function queueProgress(tavern, gameId, queue, latest, through = latest.turn) {
  if (!queue?.items.length) return 0
  const end = Math.min(through, latest.turn)
  const saved = new Set()
  for (let first = queue.afterTurn + 1; first <= end && saved.size < queue.items.length; first += 50) {
    const to = Math.min(first + 49, end)
    for (const row of await tavern.getHistory({ gameId, from: first, to })) {
      if (row.turn >= first && row.turn <= to && !(latest.greeting && row.turn === latest.turn)) saved.add(row.turn)
    }
  }
  if (latest.turn === end && latest.turn > queue.afterTurn && latest.textVersion && !latest.greeting) saved.add(latest.turn)
  return Math.min(saved.size, queue.items.length)
}
