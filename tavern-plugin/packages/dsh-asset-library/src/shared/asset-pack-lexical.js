// Generated from domain/asset-pack-lexical.js by build.mjs; do not edit.
// Node and browser use the same exact name normalization.
import figureResolution from './figure-resolution.cjs'
const {normalizeCatalogueText, codepointCompare} = figureResolution
const length = value => [...value].length

const timeOnly = /^(?:清晨|早晨|早上|上午|中午|午后|下午|傍晚|黄昏|夜晚|夜间|深夜|凌晨|白天|日间|早|晚|夜|day|night|morning|noon|afternoon|evening|dawn|dusk)$/u
function matchAllOffsets(text, word) {
  const spans = []
  let offset = text.indexOf(word)
  const han = /\p{Script=Han}/u.test(word)
  while (offset >= 0) {
    if (han || (!/[\p{Script=Latin}\p{N}]/u.test(text[offset - 1] || '') && !/[\p{Script=Latin}\p{N}]/u.test(text[offset + word.length] || ''))) {
      spans.push({ start: offset, end: offset + word.length })
    }
    offset = text.indexOf(word, offset + 1)
  }
  return spans
}
function matchOffset(text, word) {
  const spans = matchAllOffsets(text, word)
  return spans.length ? spans[0].start : -1
}
function candidateWords(item, { excludeTimeWords = true, minLength = 2 } = {}) {
  const candidates = new Map()
  for (const raw of [item.name, item.label, ...(item.keywords || [])].filter(Boolean)) {
    const canonical = normalizeCatalogueText(raw)
    for (const surface of [raw, ...(item.synonyms?.[raw] || [])]) {
      const word = surface === raw ? canonical : normalizeCatalogueText(surface)
      if (length(word) >= minLength && !(excludeTimeWords && timeOnly.test(word))) candidates.set(word, canonical)
    }
  }
  return candidates
}
// Resolve non-overlapping longest-first hits across a shared vocabulary so a full name
// (e.g. 周晴雪) covers another entity's shorter alias (e.g. 晴雪 / 小雪) at the same span.
function matchNonOverlappingWords(units, words) {
  const unique = [...new Set(words)].filter(Boolean)
  const matched = new Set()
  if (!unique.length) return matched
  for (const unit of units) {
    if (!unit) continue
    const candidates = []
    for (const word of unique) {
      for (const span of matchAllOffsets(unit, word)) {
        candidates.push({ start: span.start, end: span.end, length: span.end - span.start, word })
      }
    }
    if (!candidates.length) continue
    candidates.sort((a, b) => b.length - a.length || a.start - b.start || codepointCompare(a.word, b.word))
    const accepted = []
    for (const candidate of candidates) {
      if (accepted.some(span => candidate.start < span.end && span.start < candidate.end)) continue
      accepted.push(candidate)
      matched.add(candidate.word)
    }
  }
  return matched
}
// Names and author words are equally hard triggers; no lexical score or soft ranking.
function triggerEvidence(item, units, options = {}) {
  const candidates = candidateWords(item, options)
  const groups = new Map()
  for (const [word, canonical] of candidates) for (let i = 0; i < units.length; i++) {
    const offset = matchOffset(units[i], word)
    if (offset < 0) continue
    if (!groups.has(canonical)) groups.set(canonical, {word, canonical, paragraph:i + 1, offset})
    break
  }
  const evidence = [...groups.values()].sort((a,b) => codepointCompare(a.canonical,b.canonical))
  return {matched:evidence.length > 0, evidence}
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze) }
  return value
}

export { normalizeCatalogueText, triggerEvidence, candidateWords, matchNonOverlappingWords, codepointCompare, deepFreeze }
