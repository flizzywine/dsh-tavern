/** Count enabled-state transitions without retaining resource content or identifiers. */
export function resourceSaveSummary(target, scope, before, after, native = false) {
  const rows = value => Array.isArray(value) ? value : Object.values(value || {})
  const key = row => row.uid ?? row.id ?? row.name
  const enabled = row => native ? row.disabled !== true && row.disable !== true : row.enabled !== false
  const prior = new Map(rows(before).map(row => [key(row), enabled(row)]))
  let enabledCount = 0, disabledCount = 0
  for (const row of rows(after)) {
    const next = enabled(row)
    if (prior.get(key(row)) === next) continue
    if (next) enabledCount++; else disabledCount++
  }
  return enabledCount || disabledCount ? { target, scope, enabledCount, disabledCount } : null
}

export async function observeResourceSave(summary, save, record) {
  const report = async status => {
    try {
      const details = typeof summary === 'function' ? summary() : summary
      if (details) await record?.({ ...details, status })
    } catch {}
  }
  try {
    const result = await save()
    await report('success')
    return result
  } catch (error) {
    await report('failed')
    throw error
  }
}
