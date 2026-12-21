import { mergeJsonField } from './merge-json-field.js'
import { normalizeJsonCopy } from './copy-json-tree.js'
import { exportCharacterBook } from './worldbook-resource.js'

export function worldbookSourceKey(source) {
  if (!source) return ''
  return source.kind === 'card' ? 'card:' + source.cardPath : 'standalone:' + source.path
}

export function worldbookWriteKey(record) {
  return record.localChatId ? 'chat:' + record.localChatId : worldbookSourceKey(record.source)
}

// The last receipt is the persisted base. ST can keep editing the same
// browser object, which still contains its previous submission's values.
export function worldbookWriteIntent(submitted, baseline, lastSubmitted) {
  if (lastSubmitted === undefined) return submitted
  return mergeWorldbookWrite(lastSubmitted, baseline, submitted)
}

export function mergeWorldbookWrite(baseline, current, intended) {
  const merged = mergeJsonField(baseline, current, intended)
  if (!merged.ok) throw Object.assign(new Error('世界书已被其他操作修改，请重新读取后重试'), { status: 409 })
  return merged.value
}

export function assertNativeWorldbook(document) {
  const entries = document?.entries
  if (!document || typeof document !== 'object' || Array.isArray(document)
    || !entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('原生世界书需要 entries 对象')
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Number.isSafeInteger(entry.uid)
      || entry.uid < 0 || String(entry.uid) !== key) throw new Error('世界书条目编号无效或重复')
  }
}

export function nativeWorldbookChange(record, document) {
  assertNativeWorldbook(document)
  const native = normalizeJsonCopy(document)
  // originalData records conversion provenance and is excluded from writes.
  delete native.originalData
  return { document: record.source.kind === 'card' ? exportCharacterBook(native, { replace: true }) : native }
}
