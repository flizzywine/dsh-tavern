import { isDeepStrictEqual } from 'node:util'
import { mergeWorldBooks } from './worldbook-merge.js'
import { exportSillyTavernWorldBook } from './worldbook-resource.js'
import { worldbookContentDigest } from './worldbook-version.js'
import { worldbookSourceKey } from './worldbook-write.js'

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
    mergedSources = [...remaining, ...result.sources.slice(base.length)]
  }
  return { ...snapshot, libraryDigest, compatibilityRevision: revision, document: merged, mergedSources }
}
