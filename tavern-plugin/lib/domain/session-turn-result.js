import { storyEventTurn } from './session-upgrade-references.js'
import { sessionEvents } from './session-events.js'
import { turnStartIndex } from './session-turn-input.js'
import { storySubmissionForTurn } from './story-tool-submission.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

const OVERLAP_MIN_CHARS = 40
const REWRITE_PREFIX_MIN_RATIO = 0.6
const LOOSE_STRIP_RE = /[\s，。！？、；：“”‘’「」『』（）()【】\[\]—…·\-,.!?;:'"`~]+/g

function normalizeWhitespace(value) {
  return str(value).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function normalizeLoose(value) {
  return str(value).replace(LOOSE_STRIP_RE, '')
}

function commonPrefixLength(a, b) {
  const limit = Math.min(a.length, b.length)
  let index = 0
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1
  return index
}

function splitParagraphBlocks(value) {
  const normalized = str(value).replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const raw = normalized.split(/\n+/)
  const blocks = []
  let offset = 0
  for (const line of raw) {
    const start = normalized.indexOf(line, offset)
    const end = start + line.length
    offset = end
    const trimmed = line.trim()
    if (trimmed) blocks.push({ text: trimmed, loose: normalizeLoose(trimmed), start, end })
  }
  return blocks
}

function isExactOrWsPrefix(full, prefix) {
  const normFull = normalizeWhitespace(full)
  const normPrefix = normalizeWhitespace(prefix)
  if (!normPrefix || !normFull.startsWith(normPrefix)) return false
  if (normFull.length === normPrefix.length) return true
  const looseLen = normalizeLoose(normPrefix).length
  if (looseLen >= 12) return true
  const nextChar = normFull.charAt(normPrefix.length)
  return /\s/.test(nextChar)
}

function replaceTrailingSegment(accumulated, trailing, replacement) {
  if (!trailing) return replacement
  if (accumulated === trailing) return replacement
  const idx = accumulated.lastIndexOf(trailing)
  if (idx >= 0 && accumulated.slice(idx + trailing.length).trim() === '') {
    const head = accumulated.slice(0, idx).trimEnd()
    return head ? `${head}\n\n${replacement}` : replacement
  }
  return `${accumulated}\n\n${replacement}`
}

function findExactSuffixPrefixOverlap(accumulated, next) {
  const normAcc = normalizeWhitespace(accumulated)
  const normNext = normalizeWhitespace(next)
  const maxLen = Math.min(normAcc.length, normNext.length)
  for (let len = maxLen; len >= OVERLAP_MIN_CHARS; len -= 1) {
    const candidate = normNext.slice(0, len)
    if (!normAcc.endsWith(candidate)) continue
    if (normalizeLoose(candidate).length < OVERLAP_MIN_CHARS) continue
    return normNext.slice(len).trim()
  }
  return null
}

function stripLeadingParagraphOverlap(accumulated, next) {
  const accBlocks = splitParagraphBlocks(accumulated)
  const nextBlocks = splitParagraphBlocks(next)
  if (!accBlocks.length || !nextBlocks.length) return null
  const maxCount = Math.min(accBlocks.length, nextBlocks.length)
  for (let count = maxCount; count >= 1; count -= 1) {
    let matched = true
    let looseChars = 0
    for (let i = 0; i < count; i += 1) {
      const accBlock = accBlocks[accBlocks.length - count + i]
      const nextBlock = nextBlocks[i]
      if (!accBlock.loose || accBlock.loose !== nextBlock.loose) {
        matched = false
        break
      }
      looseChars += accBlock.loose.length
    }
    if (!matched || looseChars < OVERLAP_MIN_CHARS) continue
    if (count === nextBlocks.length) return ''
    const normNext = str(next).replace(/\r\n?/g, '\n').trim()
    return normNext.slice(nextBlocks[count].start).trim()
  }
  return null
}

/**
 * Merge prose texts emitted across multiple tool-calling steps within a single turn.
 * Avoids duplicating prose when a model repeats/rewrites an earlier step's text after
 * a tool call or tool error, while preserving normal non-overlapping continuations.
 */
export function mergeMultiStepTexts(texts) {
  if (!Array.isArray(texts) || texts.length === 0) return ''
  const cleaned = texts.map(item => str(item).trim()).filter(Boolean)
  if (cleaned.length === 0) return ''
  if (cleaned.length === 1) return cleaned[0]

  let accumulated = cleaned[0]
  let prev = cleaned[0]

  for (let i = 1; i < cleaned.length; i += 1) {
    const next = cleaned[i]
    const normAcc = normalizeWhitespace(accumulated)
    const normPrev = normalizeWhitespace(prev)
    const normNext = normalizeWhitespace(next)

    // 1. Exact (or whitespace-equivalent) duplicate of accumulated text or previous step -> skip.
    if (normNext === normAcc || normNext === normPrev) {
      continue
    }

    // 2. Next step starts with the full accumulated text -> replace accumulated with next.
    if (isExactOrWsPrefix(next, accumulated)) {
      accumulated = next
      prev = next
      continue
    }

    // 3. Next step starts with the previous step's full text -> replace trailing previous step.
    if (prev !== accumulated && isExactOrWsPrefix(next, prev)) {
      accumulated = replaceTrailingSegment(accumulated, prev, next)
      prev = next
      continue
    }

    // 4. Punctuation-tolerant full rewrite or near-full prefix rewrite of accumulated / previous step.
    const looseAcc = normalizeLoose(accumulated)
    const loosePrev = normalizeLoose(prev)
    const looseNext = normalizeLoose(next)

    if (looseAcc.length >= OVERLAP_MIN_CHARS) {
      if (looseNext === looseAcc) continue
      if (looseNext.startsWith(looseAcc)) {
        accumulated = next
        prev = next
        continue
      }
      const accPrefix = commonPrefixLength(looseAcc, looseNext)
      if (accPrefix >= OVERLAP_MIN_CHARS && accPrefix / looseAcc.length >= REWRITE_PREFIX_MIN_RATIO) {
        accumulated = next
        prev = next
        continue
      }
    }

    if (prev !== accumulated && loosePrev.length >= OVERLAP_MIN_CHARS) {
      if (looseNext === loosePrev) continue
      if (looseNext.startsWith(loosePrev)) {
        accumulated = replaceTrailingSegment(accumulated, prev, next)
        prev = next
        continue
      }
      const prevPrefix = commonPrefixLength(loosePrev, looseNext)
      if (prevPrefix >= OVERLAP_MIN_CHARS && prevPrefix / loosePrev.length >= REWRITE_PREFIX_MIN_RATIO) {
        accumulated = replaceTrailingSegment(accumulated, prev, next)
        prev = next
        continue
      }
    }

    // 5. Paragraph-level suffix/prefix overlap (tolerant to minor punctuation/whitespace tweaks).
    const afterParaOverlap = stripLeadingParagraphOverlap(accumulated, next)
    if (afterParaOverlap !== null) {
      if (afterParaOverlap) {
        accumulated = `${accumulated}\n\n${afterParaOverlap}`
        prev = afterParaOverlap
      }
      continue
    }

    // 6. Long verbatim suffix/prefix overlap across step boundary.
    const afterSuffixOverlap = findExactSuffixPrefixOverlap(accumulated, next)
    if (afterSuffixOverlap !== null) {
      if (afterSuffixOverlap) {
        accumulated = `${accumulated}\n\n${afterSuffixOverlap}`
        prev = afterSuffixOverlap
      }
      continue
    }

    // 7. Normal non-overlapping continuation.
    accumulated = `${accumulated}\n\n${next}`
    prev = next
  }

  return accumulated
}

function blockText(message, type) {
  if (!message || !Array.isArray(message.content)) return ''
  return message.content
    .filter(function (block) { return block && block.type === type })
    .map(function (block) { return str(block.text) })
    .filter(Boolean)
    .join('\n')
    .trim()
}

/** Preserve the distinction between model reasoning and user-visible reply text. */
export function assistantResultForTurn(session, turn) {
  const submitted = storySubmissionForTurn(session, turn)
  if (submitted !== null) {
    const nativeReasoning = blockText(submitted.event?.data?.message, 'reasoning')
    const toolThink = str(submitted.toolThinkText).trim()
    const reasoningText = [nativeReasoning, toolThink].filter(Boolean).join('\n').trim()
    return { ...submitted, reasoningText, reasoningOnly: false }
  }
  const events = sessionEvents(session)
  const start = turnStartIndex(events, turn)
  const texts = [], textEvents = []
  let latest = null
  const visible = Array.isArray(session?.surface?.nodes) ? new Set(session.surface.nodes.map(Number)) : null
  for (let index = start + 1; index < events.length; index += 1) {
    const event = events[index]
    if (!event || event.type !== 'assistant/message') continue
    if (Number(event.data?.turn) !== Number(turn) && storyEventTurn(event) !== Number(turn)) continue
    const message = event.data && event.data.message
    const source = message && message.source
    if (!source || source.kind !== 'model' || visible && !visible.has(Number(event.seq ?? index))) continue
    const text = blockText(message, 'text')
    const reasoningText = blockText(message, 'reasoning')
    // A projected reply already contains the whole round, not just the last step.
    if (source.provider === 'dsh-tavern' && source.model === 'reply-projection') {texts.length = 0; textEvents.length = 0}
    if (text) {texts.push(text);textEvents.push({index,event})}
    latest = {index, event, reasoningText}
  }
  if (!latest) return null
  const text = mergeMultiStepTexts(texts)
  return {...latest, text, textEvents, reasoningOnly:text === '' && latest.reasoningText !== ''}
}
