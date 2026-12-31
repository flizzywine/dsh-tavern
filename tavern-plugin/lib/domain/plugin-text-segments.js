// Split assistant text for third-party plugins: marker matches become plugin
// elements and anchored media is placed after the paragraph that holds its
// anchor sentence. Shared with the browser bundle (@include-domain): keep
// top-level names specific.
const pluginAnchorSkipped = /[\s*_~`#>|​]/
const pluginCardSlotExactRe = /^\[\[card:([a-zA-Z0-9_-]+)\]\]$/
const pluginCardSlotGlobalRe = /[ \t]*\[\[card:([a-zA-Z0-9_-]+)\]\][ \t]*/g

/** Extract explicit `[[card:slot]]` slot ids declared in an anchor string. */
function pluginCardSlotsFromAnchor(anchor) {
  const slots = []
  for (const part of String(anchor || '').split('|')) {
    const m = pluginCardSlotExactRe.exec(part.trim())
    if (m) slots.push(m[1])
  }
  return slots
}

/** Text without markup and spacing, with a map from each kept char back to the source. */
function pluginAnchorProjection(text) {
  let normalized = ''
  const positions = []
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '<') {
      const close = text.indexOf('>', index)
      if (close > index && /^<\/?[a-zA-Z][^<>]*>$/.test(text.slice(index, close + 1))) { index = close; continue }
    }
    if (pluginAnchorSkipped.test(char)) continue
    normalized += char
    positions.push(index)
  }
  return { normalized, positions }
}

/** Source index just after the paragraph containing `anchor` (supports `|`-separated candidate anchors), or -1. */
function pluginAnchorInsertion(text, anchor, projection = pluginAnchorProjection(text)) {
  const candidates = String(anchor || '').split('|').map(s => s.trim()).filter(Boolean)
  for (const candidate of candidates) {
    if (pluginCardSlotExactRe.test(candidate)) continue
    const needle = pluginAnchorProjection(candidate).normalized
    if (needle.length < 2) continue
    const found = projection.normalized.indexOf(needle)
    if (found < 0) continue
    const end = projection.positions[found + needle.length - 1] + 1
    return pluginParagraphEnd(text, end)
  }
  return -1
}

function pluginParagraphEnd(text, end) {
  // Card text often keeps Windows line endings: a blank line is then "\r\n\r\n".
  const paragraph = /\r?\n[ \t\r]*\n/g
  paragraph.lastIndex = end
  const next = paragraph.exec(text)
  return next ? next.index : text.length
}

function isPluginStartAnchorPoint(point) {
  return Boolean(point && point.para === 0 && (point.end === undefined || point.end === 0))
}

/** Reconcile saved coordinates against the Markdown parts actually shown. */
function resolvePluginTextAnchors(parts, anchors) {
  if (!anchors.some(item => item.anchorPoint?.part !== undefined || isPluginStartAnchorPoint(item.anchorPoint))) return anchors
  const prose = parts.flatMap((part, index) => {
    if (part?.kind !== 'markdown') return []
    const text = String(part.text || '')
    return [{ index, text, ...pluginAnchorProjection(text) }]
  })
  const byIndex = new Map(prose.map(part => [part.index, part]))
  return anchors.map(item => {
    const point = item.anchorPoint
    if (isPluginStartAnchorPoint(point)) {
      if (point.part !== undefined && byIndex.has(point.part)) return { ...item, anchorPoint: { ...point, para: 0, part: point.part, end: 0 } }
      if (prose.length > 0) return { ...item, anchorPoint: { ...point, para: 0, part: prose[0].index, end: 0 } }
      return { ...item, anchorPoint: null, anchor: '' }
    }
    if (point?.part === undefined) return item
    const needle = pluginAnchorProjection(String(item.anchor || '')).normalized
    const saved = byIndex.get(point.part)
    if (saved && needle && point.end > 0 && point.end <= saved.text.length && /^[ \t]*(?:\r?\n|$)/.test(saved.text.slice(point.end))) {
      const next = saved.positions.findIndex(position => position >= point.end)
      if (saved.normalized.slice(0, next < 0 ? saved.normalized.length : next).endsWith(needle)) return item
      // Stored full-paragraph anchors were capped at 500 characters.
      if (item.anchor.length === 500) {
        const end = pluginAnchorInsertion(saved.text, item.anchor, saved)
        if (end >= point.end && !saved.text.slice(point.end, end).trim()) return item
      }
    }
    if (!needle) return item
    let recovered = null
    for (const part of prose) {
      const found = part.normalized.indexOf(needle)
      if (found < 0) continue
      if (recovered || part.normalized.indexOf(needle, found + 1) >= 0) { recovered = null; break }
      const end = part.positions[found + needle.length - 1] + 1
      recovered = { part: part.index, end: /^[ \t]*(?:\r?\n|$)/.test(part.text.slice(end)) ? end : pluginParagraphEnd(part.text, end) }
    }
    return recovered ? { ...item, anchorPoint: { ...point, ...recovered } } : { ...item, anchorPoint: null, anchor: '' }
  })
}

const globalPatternCache = new WeakMap()

function pluginGlobalPattern(pattern) {
  if (!(pattern instanceof RegExp)) return null
  let cached = globalPatternCache.get(pattern)
  if (!cached) {
    const flags = pattern.flags.replace(/[gy]/g, '')
    cached = new RegExp(pattern.source, flags + 'g')
    globalPatternCache.set(pattern, cached)
  }
  cached.lastIndex = 0
  return cached
}

/**
 * @param text - assistant text as rendered
 * @param options.markers - RegExp list, in registration order
 * @param options.anchors - [{ id, anchor }] in display order
 * @returns {{ segments: Array, placed: string[] }} segments are
 *   { kind: 'text', text } | { kind: 'marker', marker, match } | { kind: 'media', ids }
 */
function findFencedCodeSpans(source) {
  if (!source.includes('```') && !source.includes('~~~')) return []
  const spans = []
  let pos = 0
  let open = null
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos)
    const lineEnd = nl < 0 ? source.length : nl
    const line = source.slice(pos, lineEnd).replace(/\r$/, '')
    if (!open) {
      const m = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line)
      if (m) open = { char: m[1][0], len: m[1].length, start: pos }
    } else {
      const m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (m && m[1][0] === open.char && m[1].length >= open.len) {
        spans.push([open.start, nl < 0 ? source.length : nl + 1])
        open = null
      }
    }
    if (nl < 0) break
    pos = nl + 1
  }
  if (open) spans.push([open.start, source.length])
  return spans
}

function segmentPluginText(text, { markers = [], anchors = [], part = 0 } = {}) {
  const source = String(text || '')
  const hasCardSlots = source.includes('[[card:')
  const codeSpans = (markers.length || hasCardSlots) ? findFencedCodeSpans(source) : []
  const matches = []
  markers.forEach((pattern, marker) => {
    const regex = pluginGlobalPattern(pattern)
    if (!regex) return
    let match
    while ((match = regex.exec(source)) !== null) {
      if (match[0] === '') { regex.lastIndex++; continue }
      const start = match.index
      const end = start + match[0].length
      if (codeSpans.some(([s, e]) => start < e && s < end)) continue
      matches.push({ start, end, marker, match: Array.from(match) })
    }
  })
  matches.sort((a, b) => a.start - b.start || a.marker - b.marker)
  const kept = []
  for (const item of matches) if (!kept.length || item.start >= kept[kept.length - 1].end) kept.push(item)
  const inserts = new Map()
  const placed = []
  const placedSet = new Set()

  // 1. Exact `[[card:slot]]` placeholder replacement: consumes the placeholder
  //    token from visible text and emits its bound media item(s) at that exact spot.
  //    Unmatched stray `[[card:...]]` placeholders are also stripped cleanly.
  const slotToIds = new Map()
  for (const item of anchors) {
    const point = item.anchorPoint
    if (point?.part !== undefined && point.part !== part) continue
    for (const slot of pluginCardSlotsFromAnchor(item.anchor)) {
      if (!slotToIds.has(slot)) slotToIds.set(slot, [])
      slotToIds.get(slot).push(item.id)
    }
  }
  const slotSpans = []
  if (hasCardSlots) {
    pluginCardSlotGlobalRe.lastIndex = 0
    let slotMatch
    while ((slotMatch = pluginCardSlotGlobalRe.exec(source)) !== null) {
      const start = slotMatch.index
      const end = start + slotMatch[0].length
      if (codeSpans.some(([s, e]) => start < e && s < end)) continue
      if (kept.some(m => m.start < end && start < m.end)) continue
      const slot = slotMatch[1]
      const bound = (slotToIds.get(slot) || []).filter(id => !placedSet.has(id))
      bound.forEach(id => { placedSet.add(id); placed.push(id) })
      slotSpans.push({ start, end, ids: bound })
    }
  }
  const consumed = [
    ...kept.map(m => ({ kind: 'marker', start: m.start, end: m.end, marker: m.marker, match: m.match })),
    ...slotSpans.map(s => ({ kind: 'slot', start: s.start, end: s.end, ids: s.ids })),
  ].sort((a, b) => a.start - b.start)

  // 2. Fallback anchorPoint / paragraph-keyword matching for items not placed via placeholder.
  const remainingAnchors = anchors.filter(item => !placedSet.has(item.id))
  const projection = remainingAnchors.length ? pluginAnchorProjection(source) : null
  for (const item of remainingAnchors) {
    const point = item.anchorPoint
    const isStart = isPluginStartAnchorPoint(point)
    if (point?.part !== undefined && point.part !== part) continue
    if (isStart && point.part === undefined && part !== 0) continue
    let at = isStart ? 0
      : point?.part === part && point.end > 0 && point.end <= source.length
        ? point.end : pluginAnchorInsertion(source, item.anchor, projection)
    if (at < 0) continue
    const inside = consumed.find(span => span.start < at && at < span.end)
    if (inside) at = inside.end
    if (!inserts.has(at)) inserts.set(at, [])
    inserts.get(at).push(item.id)
    placedSet.add(item.id)
    placed.push(item.id)
  }
  const cuts = [...new Set([...consumed.flatMap(item => [item.start, item.end]), ...inserts.keys()])].sort((a, b) => a - b)
  const segments = []
  let cursor = 0
  let spanIdx = 0
  const pushText = end => { if (end > cursor) segments.push({ kind: 'text', text: source.slice(cursor, end) }); cursor = Math.max(cursor, end) }
  for (const cut of cuts) {
    while (spanIdx < consumed.length && consumed[spanIdx].start < cut) spanIdx++
    const span = spanIdx < consumed.length && consumed[spanIdx].start === cut ? consumed[spanIdx] : undefined
    pushText(cut)
    if (inserts.has(cut)) segments.push({ kind: 'media', ids: inserts.get(cut) })
    if (span) {
      if (span.kind === 'marker') {
        segments.push({ kind: 'marker', marker: span.marker, match: span.match })
      } else if (span.ids.length > 0) {
        segments.push({ kind: 'media', ids: span.ids, sourceLength: span.end - span.start })
      }
      cursor = span.end
    }
  }
  pushText(source.length)
  return { segments, placed }
}

/** Remove marker matches from HTML that Tavern cannot split; return them in order. */
function extractPluginMarkers(html, markers = []) {
  const found = segmentPluginText(html, { markers }).segments
  return {
    html: found.filter(segment => segment.kind === 'text').map(segment => segment.text).join(''),
    markers: found.filter(segment => segment.kind === 'marker')
  }
}

/** Strip stray `[[card:slot]]` placeholders when no plugin text context runs. */
function stripPluginCardSlots(text) {
  const source = String(text || '')
  if (!source.includes('[[card:')) return source
  return segmentPluginText(source).segments.map(segment => segment.text || '').join('')
}

export { pluginAnchorInsertion, resolvePluginTextAnchors, segmentPluginText, extractPluginMarkers, stripPluginCardSlots }
