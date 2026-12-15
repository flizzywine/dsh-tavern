function isAsciiAlpha(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isTagNameChar(code) {
  return isAsciiAlpha(code) || (code >= 48 && code <= 57) || code === 45 || code === 95 || code === 58 || code === 46
}

function isAttrStartChar(code) {
  return isAsciiAlpha(code) || code === 95 || code === 58 || code === 64
}

function isAttrNameChar(code) {
  return isTagNameChar(code) || code === 64
}

function isAsciiSpace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12
}

function parseHtmlTag(text, start, state, stripComments) {
  const len = text.length
  if (start + 1 >= len) return null
  const next = text.charCodeAt(start + 1)

  if (next === 33) { // '!'
    if (stripComments && text.startsWith('<!--', start)) {
      if (state.noCommentEnd) return null
      const end = text.indexOf('-->', start + 4)
      if (end === -1) {
        state.noCommentEnd = true
        return null
      }
      return { kind: 'comment', end: end + 3 }
    }
    if (start + 9 < len && text.slice(start + 2, start + 9).toLowerCase() === 'doctype' && isAsciiSpace(text.charCodeAt(start + 9))) {
      let j = start + 10
      while (j < len) {
        const c = text.charCodeAt(j)
        if (c === 62) return { kind: 'doctype', end: j + 1 }
        if (c === 60) return null
        j++
      }
    }
    return null
  }

  if (next === 47) { // '/' closing tag
    let j = start + 2
    if (j >= len || !isAsciiAlpha(text.charCodeAt(j))) return null
    const nameStart = j
    j++
    while (j < len && isTagNameChar(text.charCodeAt(j))) j++
    const name = text.slice(nameStart, j).toLowerCase()
    while (j < len && isAsciiSpace(text.charCodeAt(j))) j++
    if (j < len && text.charCodeAt(j) === 62) return { kind: 'close', name, end: j + 1 }
    return null
  }

  if (!isAsciiAlpha(next)) return null
  let j = start + 2
  while (j < len && isTagNameChar(text.charCodeAt(j))) j++
  if (j >= len) return null
  const name = text.slice(start + 1, j).toLowerCase()
  const afterName = text.charCodeAt(j)
  if (afterName === 62) return { kind: 'open', name, selfClosing: false, end: j + 1 }
  if (afterName === 47) {
    if (j + 1 < len && text.charCodeAt(j + 1) === 62) return { kind: 'open', name, selfClosing: true, end: j + 2 }
    return null
  }
  if (!isAsciiSpace(afterName)) return null

  while (j < len) {
    while (j < len && isAsciiSpace(text.charCodeAt(j))) j++
    if (j >= len) return null
    const c = text.charCodeAt(j)
    if (c === 62) return { kind: 'open', name, selfClosing: false, end: j + 1 }
    if (c === 47) {
      if (j + 1 < len && text.charCodeAt(j + 1) === 62) return { kind: 'open', name, selfClosing: true, end: j + 2 }
      return null
    }
    if (!isAttrStartChar(c)) return null
    j++
    while (j < len && isAttrNameChar(text.charCodeAt(j))) j++
    const attrEnd = j
    while (j < len && isAsciiSpace(text.charCodeAt(j))) j++
    if (j < len && text.charCodeAt(j) === 61) { // '='
      j++
      while (j < len && isAsciiSpace(text.charCodeAt(j))) j++
      if (j >= len) return null
      const q = text.charCodeAt(j)
      if (q === 34 || q === 39) { // '"' or "'"
        if (q === 34 ? state.noDoubleQuote : state.noSingleQuote) return null
        const closeQuote = text.indexOf(q === 34 ? '"' : "'", j + 1)
        if (closeQuote === -1) {
          if (q === 34) state.noDoubleQuote = true
          else state.noSingleQuote = true
          return null
        }
        j = closeQuote + 1
      } else {
        const valStart = j
        while (j < len) {
          const vc = text.charCodeAt(j)
          if (isAsciiSpace(vc) || vc === 62 || vc === 60 || vc === 34 || vc === 39 || vc === 96 || vc === 61) break
          if (vc === 47 && j + 1 < len && text.charCodeAt(j + 1) === 62) break
          j++
        }
        if (j === valStart) return null
      }
    } else if (j === attrEnd && j < len) {
      const delim = text.charCodeAt(j)
      if (delim !== 62 && delim !== 47) return null
    }
  }
  return null
}

function findClosingRawTag(text, from, tagName, state) {
  if (state.noCloseTag[tagName]) return -1
  const len = text.length
  const targetLen = tagName.length
  let pos = from
  while (pos < len) {
    const idx = text.indexOf('</', pos)
    if (idx === -1) {
      state.noCloseTag[tagName] = true
      return -1
    }
    const nameEnd = idx + 2 + targetLen
    if (nameEnd < len && text.slice(idx + 2, nameEnd).toLowerCase() === tagName) {
      let j = nameEnd
      while (j < len && isAsciiSpace(text.charCodeAt(j))) j++
      if (j < len && text.charCodeAt(j) === 62) return j + 1
    }
    pos = idx + 2
  }
  state.noCloseTag[tagName] = true
  return -1
}

/**
 * Strip valid HTML/XML tags, HTML comments, and `<script>`/`<style>` blocks in O(n) time
 * without swallowing literal angle brackets in plain prose (e.g. `a < b > c`, `<3`, `(>_<)`).
 */
export function stripHtmlMarkup(value, options = {}) {
  const text = typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
  if (!text || text.indexOf('<') === -1) return text
  const stripRawBlocks = options.stripRawBlocks !== false
  const stripComments = options.stripComments !== false
  const replacement = typeof options.replacement === 'string' ? options.replacement : ''
  const state = {
    noCommentEnd: false,
    noDoubleQuote: false,
    noSingleQuote: false,
    noCloseTag: { script: false, style: false }
  }
  let out = ''
  let lastEmit = 0
  let i = 0
  const len = text.length
  while (i < len) {
    const lt = text.indexOf('<', i)
    if (lt === -1) break
    const parsed = parseHtmlTag(text, lt, state, stripComments)
    if (!parsed) {
      i = lt + 1
      continue
    }
    let end = parsed.end
    if (stripRawBlocks && parsed.kind === 'open' && !parsed.selfClosing && (parsed.name === 'script' || parsed.name === 'style')) {
      const closeEnd = findClosingRawTag(text, end, parsed.name, state)
      if (closeEnd !== -1) end = closeEnd
    }
    if (lt > lastEmit) out += text.slice(lastEmit, lt)
    if (replacement) out += replacement
    lastEmit = end
    i = end
  }
  if (lastEmit === 0) return text
  if (lastEmit < len) out += text.slice(lastEmit)
  return out
}
