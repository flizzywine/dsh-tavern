/**
 * Longest-match-first non-overlapping character/entity name token matching.
 * Pure CJK matches anywhere (no word boundaries); Latin/digit edges enforce word boundaries
 * so short names/aliases cannot match inside longer words or inside another character's full name.
 */
const WORD_BOUNDARY_CHAR = /[A-Za-z0-9_-]/
const HAN_CHAR = /[\u3400-\u9fff]/
// 单词和多词作品名都必须位于标签末尾，允许 SD 和 NovelAI 的外层权重。
const WORK_SUFFIX = /(?<=[a-z0-9][ \t])\([a-z0-9'_-]+(?:[ \t]+[a-z0-9'_-]+)*\)(?=(?::[+-]?\d+(?:\.\d+)?\)|::|[)}\]]+)?[ \t]*(?:[,;\r\n]|$))/gi

function prepareNameSearch(source) {
  // Danbooru 标签的作品名里也可能有人名。只排除从后缀内开始的命中，保留完整标签匹配。
  const suffixes = []
  for (const match of source.matchAll(WORK_SUFFIX)) {
    suffixes.push({ start: match.index, end: match.index + match[0].length })
  }
  return { source, haystack: source.toLowerCase(), suffixes }
}

function findNameTokenSpans({ source, haystack, suffixes }, needle, needleLower) {
  const hasHan = HAN_CHAR.test(needle)
  const checkBefore = !hasHan || WORD_BOUNDARY_CHAR.test(needle[0])
  const checkAfter = !hasHan || WORD_BOUNDARY_CHAR.test(needle[needle.length - 1])
  const spans = []
  let from = haystack.indexOf(needleLower)
  while (from >= 0) {
    const afterAt = from + needleLower.length
    const beforeOk = !checkBefore || from === 0 || !WORD_BOUNDARY_CHAR.test(source[from - 1])
    const afterOk = !checkAfter || afterAt >= source.length || !WORD_BOUNDARY_CHAR.test(source[afterAt])
    if (beforeOk && afterOk && !suffixes.some(span => from >= span.start && from < span.end)) {
      spans.push({ start: from, end: afterAt })
    }
    from = haystack.indexOf(needleLower, from + 1)
  }
  return spans
}

export function containsNameToken(text, key) {
  const needle = String(key || '').trim()
  if (!needle || !text) return false
  return findNameTokenSpans(prepareNameSearch(String(text)), needle, needle.toLowerCase()).length > 0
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
  const search = prepareNameSearch(source)
  const candidates = []
  for (const [lower, key] of uniqueKeys) {
    for (const span of findNameTokenSpans(search, key, lower)) {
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
