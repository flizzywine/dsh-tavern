import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyJsonTree } from './copy-json-tree.js'

// parse5 is jsdom's own HTML parser, so the reply render path keeps jsdom's exact
// offsets and serialization without loading the browser-DOM graph.
// Plain replies and host startup do not need the DOM parser's dependency graph.
const require = createRequire(import.meta.url)
let cachedParse5 = null
function getParse5() {
  if (!cachedParse5) cachedParse5 = require('parse5')
  return cachedParse5
}
const cache = new Map()
let cacheBytes = 0
const skipTags = new Set(['pre', 'code', 'textarea', 'template'])
function collectVariableRanges(node, skipped, nested, ranges) {
  const children = node.childNodes
  if (!children) return
  for (const child of children) {
    const tagName = child.tagName
    if (tagName === 'initvar' || tagName === 'updatevariable') {
      const location = child.sourceCodeLocation
      if (!skipped && !nested && location && typeof location.startOffset === 'number') {
        ranges.push([location.startOffset, location.endOffset])
      }
      collectVariableRanges(child, skipped, true, ranges)
      continue
    }
    const childSkipped = skipped || skipTags.has(tagName)
    collectVariableRanges(child, childSkipped, nested, ranges)
    // Template contents live off the element tree; walk them only to keep them skipped.
    if (tagName === 'template' && child.content) collectVariableRanges(child.content, true, nested, ranges)
  }
}
function hideVariableBlocks(html) {
  if (typeof html !== 'string' || !/<(?:initvar|updatevariable)\b/i.test(html)) return html
  if (cache.has(html)) return cache.get(html)
  const source = html
  // Template HTML has already passed through Markdown and may wrap the protocol
  // in paragraphs. Parse without executing scripts; remove exact source ranges
  // rather than serializing the DOM and changing author markup or status keys.
  const { parse } = getParse5()
  const document = parse(html, { sourceCodeLocationInfo: true })
  const ranges = []
  collectVariableRanges(document, false, false, ranges)
  for (const [start, end] of ranges.sort((a,b)=>b[0]-a[0])) html = html.slice(0,start) + html.slice(end)
  const bytes = (source.length + html.length) * 2
  if (bytes <= 4 * 1024 * 1024) {
    while (cache.size >= 64 || cacheBytes + bytes > 4 * 1024 * 1024) {
      const key = cache.keys().next().value
      cacheBytes -= (key.length + cache.get(key).length) * 2
      cache.delete(key)
    }
    cache.set(source,html); cacheBytes += bytes
  }
  return html
}

// Apply at the consumption boundary too: previously persisted render snapshots
// must become safe to display without replaying EJS or modifying MVU source data.
export function visibleTemplateDisplay(display) {
  const result = { ...display, html: hideVariableBlocks(display.html) }
  if (Array.isArray(display.parts)) result.parts = display.parts.map(part => part.kind === 'html'
    ? { ...part, content: hideVariableBlocks(part.content) }
    : part)
  return result
}

// Ordinary Markdown stays native, but its declared status fragments still need
// stable identities so a newer card template can replace an older captured one.
const statusPartsCache = new Map()
let statusPartsCacheBytes = 0
const MAX_STATUS_PARTS_CACHE_BYTES = 8 * 1024 * 1024
function collectStatusDeclarations(node, declarations, serialize) {
  const children = node.childNodes
  if (!children) return declarations
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const attrs = child.attrs
    if (attrs) {
      for (let j = 0; j < attrs.length; j++) {
        if (attrs[j].name === 'data-dsh-status-key') {
          const content = serialize(child).trim()
          if (!declarations.has(content)) declarations.set(content, decodeURIComponent(attrs[j].value))
          break
        }
      }
    }
    // Matches document order, and like querySelectorAll it does not descend into template contents.
    collectStatusDeclarations(child, declarations, serialize)
  }
  return declarations
}
export function annotateTemplateStatusParts(parts, html) {
  const htmlStr = String(html)
  if (!htmlStr.includes('data-dsh-status-key')) return copyJsonTree(parts)
  const hasher = createHash('sha256').update(htmlStr).update('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    hasher.update(String(p?.kind ?? '')).update('\0')
    if (p?.kind === 'html') hasher.update(p.content === undefined ? '\u0001u' : (p.content === null ? '\u0001n' : String(p.content))).update('\0')
    else hasher.update(String(p?.text ?? '')).update('\0')
  }
  const key = hasher.digest('hex')
  const cached = statusPartsCache.get(key)
  if (cached) {
    statusPartsCache.delete(key)
    statusPartsCache.set(key, cached)
    return copyJsonTree(cached.value)
  }
  const { parse, parseFragment, serialize } = getParse5()
  const declarations = collectStatusDeclarations(parse(htmlStr), new Map(), serialize)
  const fragmentContext = { nodeName: 'div', tagName: 'div', attrs: [], namespaceURI: 'http://www.w3.org/1999/xhtml', childNodes: [] }
  const result = parts.map(part => {
    if (part.kind !== 'html') return copyJsonTree(part)
    const markup = part.content === undefined ? 'undefined' : (part.content === null ? '' : String(part.content))
    const content = serialize(parseFragment(fragmentContext, markup)).trim()
    const statusKey = declarations.get(content)
    return statusKey !== undefined ? { ...copyJsonTree(part), statusKey } : copyJsonTree(part)
  })
  const bytes = htmlStr.length * 2 + 512
  if (bytes <= 2 * 1024 * 1024) {
    while (statusPartsCache.size >= 64 || (statusPartsCache.size > 0 && statusPartsCacheBytes + bytes > MAX_STATUS_PARTS_CACHE_BYTES)) {
      const oldest = statusPartsCache.keys().next().value
      statusPartsCacheBytes -= statusPartsCache.get(oldest).bytes
      statusPartsCache.delete(oldest)
    }
    statusPartsCache.set(key, { value: copyJsonTree(result), bytes })
    statusPartsCacheBytes += bytes
  }
  return result
}
