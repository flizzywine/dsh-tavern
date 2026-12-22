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

// The world book editor's drag in 注入顺序: `group` is one entry group as shown (prompt order), `moved` goes in front of
// `before` (null = last). Returns the fewest [{entry, patch}] that make promptOrder read the new order: the moved entry's
// order between its new neighbours, or, without room between them, the entries after it raised just enough. Dropped
// next to entries of another placement it takes theirs (position, and depth / role for an in-chat depth).
function planPromptOrderMove(group, moved, before) {
  const list = group.filter(entry => entry !== moved)
  const at = before ? list.indexOf(before) : list.length
  if (at < 0 || group.indexOf(moved) === -1) return []
  const current = group.indexOf(moved)
  if (before === moved || current === at) return []
  list.splice(at, 0, moved)
  const prev = list[at - 1], next = list[at + 1]
  const own = placementKey(moved)
  const target = [prev, next].some(entry => entry && placementKey(entry) === own) ? own : placementKey(prev || next)
  const patches = new Map()
  const patch = (entry, values) => patches.set(entry, Object.assign(patches.get(entry) || {}, values))
  if (target !== own) {
    const model = prev && placementKey(prev) === target ? prev : next
    patch(moved, model.position === 4 || Number(model.position) === 4
      ? { position: model.position, depth: model.depth ?? 4, role: model.role ?? 0 }
      : { position: model.position })
  }
  const sequence = list.filter(entry => entry === moved ? true : placementKey(entry) === target)
  const index = sequence.indexOf(moved)
  const value = entry => Number(entry.order ?? 100)
  const low = sequence[index - 1], high = sequence[index + 1]
  if (!low && !high) return [...patches].map(([entry, values]) => ({ entry, patch: values }))
  if (!low) patch(moved, { order: value(moved) < value(high) ? value(moved) : value(high) - 10 })
  else if (!high) patch(moved, { order: value(moved) > value(low) ? value(moved) : value(low) + 10 })
  else if (value(high) - value(low) >= 2) patch(moved, { order: value(moved) > value(low) && value(moved) < value(high) ? value(moved) : Math.floor((value(low) + value(high)) / 2) })
  else {
    let last = value(low) + 1
    patch(moved, { order: last })
    for (const entry of sequence.slice(index + 1)) {
      if (value(entry) > last) break
      last += 1
      patch(entry, { order: last })
    }
  }
  // An order that did not change is no write.
  for (const [entry, values] of patches) {
    if ('order' in values && values.order === value(entry)) delete values.order
    if (!Object.keys(values).length) patches.delete(entry)
  }
  return [...patches].map(([entry, values]) => ({ entry, patch: values }))
}

export { priorityOrder, promptOrder, placementKey, planPromptOrderMove }
