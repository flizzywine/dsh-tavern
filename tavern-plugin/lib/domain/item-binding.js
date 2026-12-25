// only pinned, committed MVU projections may supply item facts.
export const normalizeItemName = value => String(value).normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const text = value => typeof value === 'string' && normalizeItemName(value).length > 0
const count = value => Number.isSafeInteger(value) && value >= 0
const refusal = (code, retryable = false, candidates) => ({ok:false, error:{code, message:code, retryable, ...(candidates?.length ? {candidates:candidates.slice(0,3).map(item => item.name)} : {})}})

/** resolved is the existing variable registry's resolved inventory slot. */
export function projectItems(pinned, resolved, {scopeKey, fixedOwner = null, ownerMapped = false, counted = true} = {}) {
  const base = {revision:pinned?.revision ?? null, previousRevision:pinned?.previousRevision ?? null, mappingKey:pinned?.mappingKey ?? null,
    scopeKey:scopeKey ?? null, ownerMapped:ownerMapped || fixedOwner !== null, complete:false, items:[]}
  if (!pinned?.committed || !pinned.complete || pinned.revision == null || !text(pinned.mappingKey) || !text(scopeKey)
    || !resolved || resolved.status !== 'ready' || resolved.source === 'default'
    || resolved.variable && resolved.variable.source !== 'mvu' || !Array.isArray(resolved.value)) {
    return {...base, reason:'INVENTORY_UNAVAILABLE'}
  }
  const items = [], keys = new Set()
  for (const row of resolved.value) {
    if (!row || !text(row.name) || row.id !== undefined && !text(row.id)) return {...base, reason:'INVALID_INVENTORY'}
    const ownerKey = fixedOwner ?? (ownerMapped ? row.owner : null)
    if (base.ownerMapped && !text(ownerKey)) return {...base, reason:'HOLDER_UNRESOLVED'}
    if (fixedOwner !== null && row.owner !== undefined && row.owner !== fixedOwner) return {...base, reason:'HOLDER_UNRESOLVED'}
    const stableId = row.id ?? null
    const itemKey = JSON.stringify([scopeKey,ownerKey,stableId === null ? ['name',normalizeItemName(row.name)] : ['id',stableId]])
    if (keys.has(itemKey)) return {...base, reason:'AMBIGUOUS_ITEM'}
    keys.add(itemKey)
    items.push({itemKey, ownerKey, stableId, name:row.name, count:counted && count(row.count) ? row.count : null,
      counted, category:typeof row.category === 'string' ? row.category : null})
  }
  return {...base, complete:true, items}
}

export function diffItems(before, after) {
  if (!before?.complete || !after?.complete || before.revision == null || after.revision == null
    || before.revision === after.revision || after.previousRevision !== before.revision
    || before.mappingKey !== after.mappingKey || before.scopeKey !== after.scopeKey || before.ownerMapped !== after.ownerMapped) {
    return refusal('INVENTORY_UNAVAILABLE')
  }
  const old = new Map(before.items.map(item => [item.itemKey,item]))
  const next = new Map(after.items.map(item => [item.itemKey,item]))
  // Without stable IDs, a delete+insert in the same holder could be a rename.
  const renamedOwners = new Set(before.items.filter(item => item.stableId === null && !next.has(item.itemKey))
    .filter(item => after.items.some(other => other.stableId === null && other.ownerKey === item.ownerKey && !old.has(other.itemKey)))
    .map(item => item.ownerKey))
  const changes = []
  for (const key of new Set([...old.keys(),...next.keys()])) {
    const a = old.get(key), b = next.get(key), item = b || a
    if (item.stableId === null && renamedOwners.has(item.ownerKey) && (!a || !b)) continue
    if (a && b && a.counted !== b.counted) return refusal('INVENTORY_UNAVAILABLE')
    if (item.counted) {
      if (a && a.count === null || b && b.count === null) continue
      const delta = (b?.count ?? 0) - (a?.count ?? 0)
      if (!delta) continue
      changes.push({...structuredClone(delta > 0 ? b : a), action:delta > 0 ? 'gain' : 'lose', delta:Math.abs(delta), remaining:b?.count ?? 0})
    } else if (!a || !b) changes.push({...structuredClone(item), action:b ? 'gain' : 'lose', delta:null, remaining:null})
  }
  return {ok:true, beforeRevision:before.revision, afterRevision:after.revision, mappingKey:after.mappingKey,
    scopeKey:after.scopeKey, ownerMapped:after.ownerMapped, changes}
}
