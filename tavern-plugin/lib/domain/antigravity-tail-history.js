// Keep only the previous values of changed watermarks. Neither the player's
// input nor the worldbook / preset bodies belong in the lineage file.
const MAX_TURNS = 512
const MAX_CHANGES = 4096

export function readSystemHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined
}

export function tailHistoryBefore(previous, nextEntries) {
  if (!previous?.storyTip) return []
  const before = previous.sentTailEntries
  const changes = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(nextEntries)])) {
    const value = before[key]
    if (value !== nextEntries[key]) {
      // Labels can contain a worldbook excerpt. The active unit supplies its own label.
      changes.push([key, value ? { hash: value.hash, sentTurn: value.sentTurn, kind: value.kind, chars: value.chars } : null])
    }
  }
  const history = [{
    id: previous.storyTip,
    turnSeq: previous.turnSeq,
    accumulatedTailChars: previous.accumulatedTailChars,
    ...(previous.lastSystemHash ? { lastSystemHash: previous.lastSystemHash } : {}),
    changes,
  }]
  let count = changes.length
  for (const entry of previous.tailHistory || []) {
    count += entry.changes.length
    if (count > MAX_CHANGES || history.length >= MAX_TURNS) break
    history.push(entry)
  }
  return history
}

export function readTailHistory(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_TURNS) return []
  let count = 0
  for (const entry of raw) {
    if (!entry || typeof entry.id !== 'string' || !Number.isSafeInteger(entry.turnSeq) || entry.turnSeq < 1
      || !Number.isSafeInteger(entry.accumulatedTailChars) || entry.accumulatedTailChars < 0
      || !Array.isArray(entry.changes)) return []
    // Older v3 snapshots can restore tail entries without proving system delivery.
    if (entry.lastSystemHash !== undefined && !readSystemHash(entry.lastSystemHash)) delete entry.lastSystemHash
    count += entry.changes.length
    if (count > MAX_CHANGES) return []
    for (const pair of entry.changes) {
      if (!Array.isArray(pair) || pair.length !== 2) return []
      const [key, value] = pair
      if (typeof key !== 'string' || !key || key === '__proto__') return []
      if (value !== null && (typeof value?.hash !== 'string' || !Number.isSafeInteger(value.sentTurn)
        || value.sentTurn < 1 || value.sentTurn > entry.turnSeq || typeof value.kind !== 'string')) return []
    }
  }
  return raw
}

export function tailStateAfter(previous, retainedId) {
  if (!previous || typeof retainedId !== 'string' || !retainedId) return null
  if (previous.storyTip === retainedId && Number.isSafeInteger(previous.turnSeq) && previous.turnSeq >= 1) {
    return {
      storyTip: retainedId,
      turnSeq: previous.turnSeq,
      accumulatedTailChars: previous.accumulatedTailChars || 0,
      lastSystemHash: previous.lastSystemHash,
      sentTailEntries: { ...previous.sentTailEntries },
      tailHistory: previous.tailHistory || [],
    }
  }
  const history = previous.tailHistory || []
  const index = history.findIndex(entry => entry.id === retainedId)
  if (index < 0) return null
  const sentTailEntries = { ...previous.sentTailEntries }
  for (let i = 0; i <= index; i++) {
    for (const [key, value] of history[i].changes) {
      if (value === null) delete sentTailEntries[key]
      else sentTailEntries[key] = value
    }
  }
  const { turnSeq, accumulatedTailChars, lastSystemHash } = history[index]
  return { storyTip: retainedId, turnSeq, accumulatedTailChars, lastSystemHash, sentTailEntries, tailHistory: history.slice(index + 1) }
}
