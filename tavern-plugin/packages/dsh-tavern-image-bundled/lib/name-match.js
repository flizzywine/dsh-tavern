/**
 * Longest-match-first non-overlapping character/entity name token matching.
 * Pure CJK matches anywhere (no word boundaries); Latin/digit edges enforce word boundaries
 * so short names/aliases cannot match inside longer words or inside another character's full name.
 */
const WORD_BOUNDARY_CHAR = /[A-Za-z0-9_]/
const HAN_CHAR = /[\u3400-\u9fff]/

function findNameTokenSpans(text, key) {
  const needle = String(key || '').trim()
  if (!needle) return []
  const source = String(text || '')
  if (!source) return []
  const hasHan = HAN_CHAR.test(needle)
  const checkBefore = !hasHan || WORD_BOUNDARY_CHAR.test(needle[0])
  const checkAfter = !hasHan || WORD_BOUNDARY_CHAR.test(needle[needle.length - 1])
  const haystack = source.toLowerCase()
  const needleLower = needle.toLowerCase()
  const spans = []
  let from = haystack.indexOf(needleLower)
  while (from >= 0) {
    const afterAt = from + needleLower.length
    const beforeOk = !checkBefore || from === 0 || !WORD_BOUNDARY_CHAR.test(source[from - 1])
    const afterOk = !checkAfter || afterAt >= source.length || !WORD_BOUNDARY_CHAR.test(source[afterAt])
    if (beforeOk && afterOk) spans.push({ start: from, end: afterAt })
    from = haystack.indexOf(needleLower, from + 1)
  }
  return spans
}

export function containsNameToken(text, key) {
  return findNameTokenSpans(text, key).length > 0
}

/**
 * 在文本中解析所有候选用名的非重叠命中：同一位置优先最长名字，忽略被更长名字覆盖的短称，
 * 同时保留文本其他位置独立出现的短称，且结果与候选列表顺序无关。
 */
export function resolveNameTokenMatches(text, keys) {
  const source = String(text ?? '')
  if (!source) return []
  const uniqueKeys = new Map()
  for (const raw of keys ?? []) {
    const key = String(raw ?? '').trim()
    if (!key) continue
    const lower = key.toLowerCase()
    if (!uniqueKeys.has(lower)) uniqueKeys.set(lower, key)
  }
  if (!uniqueKeys.size) return []
  const candidates = []
  for (const [lower, key] of uniqueKeys) {
    for (const span of findNameTokenSpans(source, key)) {
      candidates.push({ start: span.start, end: span.end, length: span.end - span.start, lower, key })
    }
  }
  if (!candidates.length) return []
  candidates.sort((a, b) => b.length - a.length || a.start - b.start || (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0))
  const accepted = []
  for (const candidate of candidates) {
    if (accepted.some(span => candidate.start < span.end && span.start < candidate.end)) continue
    accepted.push(candidate)
  }
  accepted.sort((a, b) => a.start - b.start)
  return accepted
}
