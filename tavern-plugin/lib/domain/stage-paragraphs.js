import { projectDisplayParts } from './reply-presentation.js'
import { stripBubbleCodeQuote } from '../../src/client/bubble-line.cjs'
import { stageDisplayUnits } from './stage-display-units.js'

// Keep the rendered Markdown part and its cut point for insertions between adjacent dialogue lines.
export function numberParagraphs(source) {
  const { parts } = projectDisplayParts(String(source || ''))
  const paragraphs = []
  for (const [partIndex, part] of parts.entries()) {
    if (part.kind !== 'markdown') continue
    let cursor = 0
    for (const { kind, text } of stageParagraphs('', [part])) {
      const para = paragraphs.length + 1
      const start = part.text.indexOf(text, cursor)
      const end = start + text.length
      const point = start >= 0 && /^[ \t]*(?:\r?\n|$)/.test(part.text.slice(end)) ? { part: partIndex, end } : null
      if (start >= 0) cursor = end
      paragraphs.push({ para, kind, text, ...(point ? { point } : {}) })
    }
  }
  return paragraphs
}

export function stageParagraphs(source, parts = projectDisplayParts(String(source || '')).parts, streaming = false) {
  return stageDisplayUnits(parts, stripBubbleCodeQuote, undefined, streaming)
}
