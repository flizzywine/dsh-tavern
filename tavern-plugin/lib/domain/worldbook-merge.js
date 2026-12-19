import { exportSillyTavernWorldBook } from './worldbook-resource.js'
import { worldBookDefaultChannel } from './worldbook-channel.js'
import { copyJsonTree } from './copy-json-tree.js'

/** An isolated playable copy: primary metadata/IDs win; content is never deduplicated. */
export function mergeWorldBooks(records) {
  if (!Array.isArray(records) || records.length === 0) return null
  // exportSillyTavernWorldBook already produces detached documents and entries; reuse them directly.
  const documents = records.map(record => exportSillyTavernWorldBook(record.document ?? record.view.raw))
  const reserved = new Set()
  for (const document of documents) {
    for (const [key, entry] of Object.entries(document.entries)) {
      entry.uid = Number(entry.uid ?? key)
      reserved.add(entry.uid)
    }
  }
  const merged = { ...documents[0] }
  merged.name = records[0].view?.displayName || merged.name || '世界书'
  delete merged.originalData
  // 各本书的有效默认通道先下沉到各自条目，再清掉合并根上的通道键，避免不同书互相覆盖。
  if (Object.hasOwn(merged, 'channel')) delete merged.channel
  if (merged.extensions && typeof merged.extensions === 'object' && Object.hasOwn(merged.extensions, 'tavern_channel')) {
    merged.extensions = { ...merged.extensions }
    delete merged.extensions.tavern_channel
  }
  merged.entries = {}
  const used = new Set()
  let next = 0
  let displayIndex = 0
  const sources = []
  documents.forEach((document, bookIndex) => {
    const bookChannel = worldBookDefaultChannel(document)
    const mapping = []
    // Keep each book's display order, then place supplementary books after it.
    const ordered = Object.values(document.entries).map((entry, index) => ({ entry, index }))
      .sort((a, b) => (Number(a.entry.displayIndex ?? a.index) - Number(b.entry.displayIndex ?? b.index)) || a.index - b.index)
    for (const { entry: original } of ordered) {
      if (!Number.isSafeInteger(original.uid) || original.uid < 0) throw new Error('世界书条目编号无效')
      const originalUid = original.uid
      let uid = originalUid
      if (used.has(uid)) {
        while (reserved.has(next) || used.has(next)) next++
        uid = next++
      }
      used.add(uid)
      const ownChannel = original.extensions && typeof original.extensions === 'object' ? original.extensions.tavern_channel : undefined
      const hasOwnChannel = ownChannel === 'prefix' || ownChannel === 'tail'
      if (!hasOwnChannel && bookChannel !== 'prefix') {
        original.extensions = { ...(original.extensions && typeof original.extensions === 'object' ? original.extensions : {}), tavern_channel: bookChannel }
      }
      original.uid = uid
      original.displayIndex = displayIndex++
      merged.entries[uid] = original
      mapping.push({ originalUid, uid })
    }
    sources.push({ source: copyJsonTree(records[bookIndex].source), name: document.name || records[bookIndex].view?.displayName || '', entries: mapping })
  })
  return { document: merged, sources }
}
