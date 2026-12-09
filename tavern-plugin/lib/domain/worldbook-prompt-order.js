// Selection priority and prompt order are different in SillyTavern. Dependency-free so the
// world book editor's 注入顺序 sort reads the same order (`@include-domain worldbook-prompt-order.js`).

function priorityOrder(entries) {
  return entries.map((entry, index) => ({ entry, index })).sort((a, b) =>
    (Number(b.entry.order ?? 100) - Number(a.entry.order ?? 100)) ||
    (Number(a.entry.displayIndex ?? a.index) - Number(b.entry.displayIndex ?? b.index)) || a.index - b.index
  ).map(item => item.entry)
}

function promptOrder(entries) {
  const buckets = new Map()
  for (const entry of priorityOrder(entries)) {
    const key = placementKey(entry)
    let bucket = buckets.get(key)
    if (!bucket) { bucket = []; buckets.set(key, bucket) }
    bucket.push(entry)
  }
  for (const bucket of buckets.values()) bucket.reverse()
  return [...buckets].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).flatMap(([, entries]) => entries)
}

// Preserve author-defined position boundaries without pretending to implement
// all ST message/depth anchors in the DSH adapter.
function placementKey(entry) {
  const position = entry.position === 'before_char' ? 0 : entry.position === 'after_char' ? 1 : Number(entry.position ?? 0)
  return position === 4 ? `4:${entry.depth ?? 4}:${entry.role ?? 0}` : String(position)
}

export { priorityOrder, promptOrder, placementKey }
