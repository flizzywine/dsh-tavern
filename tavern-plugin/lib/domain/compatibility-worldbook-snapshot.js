import { isDeepStrictEqual } from 'node:util'
import { mergeWorldBooks } from './worldbook-merge.js'
import { exportSillyTavernWorldBook } from './worldbook-resource.js'
import { worldbookContentDigest } from './worldbook-version.js'
import { worldbookSourceKey } from './worldbook-write.js'

function sourceEntries(document, mapping) {
  return mapping.entries.flatMap(({ uid, originalUid }, order) => {
    const entry = document?.entries?.[uid]
    return entry ? [{ ...entry, uid: originalUid, displayIndex: order }] : []
  })
}

function sourceEntriesDigest(document, mapping) {
  return worldbookContentDigest({ source: mapping.source, document: sourceEntries(document, mapping) })
}

/** Change only the affected sources inside a local copy, retaining its authored
 * and locally edited entries and the IDs already assigned to them. */
export function rebindCompatibilitySnapshot(snapshot, before, after, removed, added, revision, replacing = false) {
  const libraryDigest = worldbookContentDigest(after)
  const document = snapshot.document && exportSillyTavernWorldBook(snapshot.document)
  const canInferSources = snapshot.libraryDigest === worldbookContentDigest(before)
    || (document && before?.document && isDeepStrictEqual(document, exportSillyTavernWorldBook(before.document)))
  const mappings = snapshot.mergedSources ?? (canInferSources ? before?.mergedSources : undefined) ?? []
  const stillUsed = new Set((after?.mergedSources ?? [after]).map(record => worldbookSourceKey(record?.source)))
  const removedKeys = new Set(removed.map(worldbookSourceKey).filter(key => replacing || !stillUsed.has(key)))
  if (document) {
    for (const key of removedKeys) {
      const mapping = mappings.find(book => worldbookSourceKey(book.source) === key)
      if (!mapping) {
        throw Object.assign(new Error('旧存档无法确认辅助世界书条目的来源，解除绑定前请先在本局同步世界书'), { status: 409 })
      }
      for (const { uid } of mapping.entries) delete document.entries[uid]
    }
  }
  const previousSources = new Set((before?.mergedSources ?? [before]).map(record => worldbookSourceKey(record?.source)))
  const newBooks = added.filter(record => replacing || !document || !previousSources.has(worldbookSourceKey(record.source)))
  const remaining = mappings.filter(book => !removedKeys.has(worldbookSourceKey(book.source)))
  let merged = document
  let mergedSources = remaining
  if (newBooks.length > 0) {
    const base = document ? [{ source: snapshot.source, document, view: { displayName: document.name } }] : []
    const result = mergeWorldBooks([...base, ...newBooks])
    merged = result.document
    mergedSources = [...remaining, ...result.sources.slice(base.length).map(mapping => ({
      ...mapping, libraryEntriesDigest: sourceEntriesDigest(merged, mapping),
    }))]
  }
  return { ...snapshot, libraryDigest, compatibilityRevision: revision, document: merged, mergedSources }
}

/** Follow content edits within a Workshop binding while retaining local entries. */
export function refreshCompatibilitySnapshot(snapshot, live) {
  if (snapshot.compatibilityRevision !== live.compatibilityRevision
    || worldbookSourceKey(snapshot.source) !== worldbookSourceKey(live.source)) return null
  const mappings = live.mergedSources ?? []
  const sources = book => (book.mergedSources ?? []).map(mapping => worldbookSourceKey(mapping.source))
  // An untouched full copy can follow the library, including copies made before
  // Workshop snapshots tracked the baseline of individual auxiliary books.
  if (snapshot.libraryDigest === worldbookContentDigest(snapshot)
    && isDeepStrictEqual(sources(snapshot), sources(live))) return live

  const mergedSources = [...(snapshot.mergedSources ?? [])]
  const entries = { ...snapshot.document?.entries }
  let changed = false
  for (const [index, mapping] of mergedSources.entries()) {
    if (!mapping.libraryEntriesDigest) continue
    const next = mappings.find(book => worldbookSourceKey(book.source) === worldbookSourceKey(mapping.source))
    if (!next) return null
    const digest = sourceEntriesDigest(live.document, next)
    if (digest === mapping.libraryEntriesDigest) continue
    // A concurrent library edit and local edit to the same book need an explicit choice.
    if (sourceEntriesDigest(snapshot.document, mapping) !== mapping.libraryEntriesDigest) return null
    // Replace entry fields in place. A library-side addition, removal or reorder
    // needs explicit sync when this copy has its own layout.
    const nextEntries = sourceEntries(live.document, next)
    if (!isDeepStrictEqual(mapping.entries.map(entry => entry.originalUid), nextEntries.map(entry => entry.uid))) return null
    mapping.entries.forEach(({ uid }, position) => {
      entries[uid] = { ...nextEntries[position], uid, displayIndex: entries[uid].displayIndex }
    })
    mergedSources[index] = { ...mapping, libraryEntriesDigest: digest }
    changed = true
  }
  return changed ? { ...snapshot, libraryDigest: worldbookContentDigest(live),
    document: { ...snapshot.document, entries }, mergedSources } : null
}
