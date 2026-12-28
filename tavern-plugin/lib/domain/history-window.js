/**
 * Keep complete trailing rounds from already-filtered, chronological rows.
 * A round closes at each visible assistant body; pending player inputs before
 * it (including the opening greeting with none) belong to that round. Trailing
 * player rows without an assistant are incomplete and are omitted.
 */
export function selectRecentHistoryRounds(entries, rounds) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  if (rounds === null || rounds === undefined || rounds === Infinity) return entries
  if (typeof rounds !== 'number' || !Number.isSafeInteger(rounds) || rounds < 0) return entries
  if (rounds === 0) return []
  const groups = []
  let pending = []
  for (const entry of entries) {
    if (!entry) continue
    if (entry.role === 'user') {
      pending.push(entry)
      continue
    }
    if (entry.role !== 'assistant') continue
    groups.push(pending.length ? [...pending, entry] : [entry])
    pending = []
  }
  return groups.slice(Math.max(0, groups.length - rounds)).flat()
}
