import { marked } from 'marked'
import { fencedSegments } from './html-fenced-segments.js'

function str(value) { return value == null ? '' : String(value) }

const RAW_HTML_QUICK_RE = /<!--[\s\S]*?-->|<\/?[a-z][\w:-]*(?:\s[^<>]*?)?\/?>/i
const VOID_TAGS = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const RAW_END_REGEXES = new Map(['script', 'style', 'textarea', 'title'].map(tag => [tag, new RegExp('</' + tag + '\\s*>', 'gi')]))

function tokensHaveHtml(tokens) {
  let found = false
  marked.walkTokens(tokens, function (token) {
    if (token.type === 'html') found = true
  })
  return found
}

// Markdown HTML blocks may extend past a closing tag until the next blank line.
// Recover element boundaries without parsing/re-serializing author scripts or markup.
// Bare non-HTML tags are narrative protocol delimiters. HTML elements and
// custom elements/attribute-bearing UI stay opaque, including everything inside.
const HTML_ELEMENTS = new Set(('html head body title base link meta style script noscript template slot ' +
  'address article aside footer header h1 h2 h3 h4 h5 h6 hgroup main nav search section ' +
  'blockquote dd div dl dt figcaption figure hr li menu ol p pre ul a abbr b bdi bdo br cite code data dfn em i kbd mark q rp rt ruby s samp small span strong sub sup time u var wbr ' +
  'area audio img map track video embed iframe object picture source canvas svg math portal ' +
  'del ins caption col colgroup table tbody td tfoot th thead tr button datalist fieldset form input label legend meter optgroup option output progress select textarea ' +
  'details dialog summary acronym applet big center dir font frame frameset marquee noframes param strike tt xmp').split(' '))
const HIDDEN_PROTOCOL_TAGS = new Set([
  'think', 'thinking', 'analysis', 'reasoning',
  'updatevariable', 'updatevariables', 'update_variable', 'update_variables', 'update-variable', 'update-variables',
  'initvar',
  'variable-update', 'variables-update', 'variable_update', 'variables_update', 'variables', 'variable',
  'jsonpatch', 'json_patch', 'json-patch',
  'mvu', 'mvu_update', 'mvu-update',
  'story_choices',
  'ta_hub', 'tw_hub'
])
const HIDDEN_BOUNDARY_REGEXES = new Map(Array.from(HIDDEN_PROTOCOL_TAGS, tag => [tag, new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi')]))

function isNarrativeTag(tag, token) {
  return tag && !HTML_ELEMENTS.has(tag) && !/[-:]/.test(tag) && /^<\/?[a-z][\w]*\s*\/?\s*>$/i.test(token)
}

function splitHtmlBoundaries(source, editing = false) {
  const segments = []
  const stack = []
  const tokens = /<!--[\s\S]*?(?:-->|$)|<!doctype\b[^>]*>|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*?>|(`+)[\s\S]*?\2/gi
  let cursor = 0
  let start = -1
  function append(kind, value) {
    if (!value) return
    const previous = segments[segments.length - 1]
    if (previous && (previous.kind === kind || !value.trim())) {
      previous[previous.kind === 'html' ? 'content' : 'text'] += value
    } else segments.push(kind === 'html' ? { kind, content: value } : { kind, text: value })
  }
  let token
  while ((token = tokens.exec(source))) {
    if (token[2]) continue // Inline code is prose, never executable HTML.
    const tag = (token[1] || '').toLowerCase()
    const closing = token[0].charCodeAt(1) === 47
    // Variable protocols contain runtime data, not narrative prose. Keep the
    // complete block in editable/source history, but omit it from display.
    // Author HTML/script interiors and Markdown code examples stay opaque.
    // hidden reasoning/status protocols must not become stage prose.
    if (!editing && start < 0 && HIDDEN_PROTOCOL_TAGS.has(tag)) {
      append('text', source.slice(cursor, token.index))
      if (!closing && !/\/\s*>$/.test(token[0])) {
        const boundary = HIDDEN_BOUNDARY_REGEXES.get(tag)
        boundary.lastIndex = tokens.lastIndex
        let depth = 1, next
        while (depth && (next = boundary.exec(source))) {
          if (next[0].charCodeAt(1) === 47) depth--
          else if (!/\/\s*>$/.test(next[0])) depth++
        }
        // An unterminated block hides only its own tag. Swallowing the rest of
        // the reply hid a whole round: a stripping regex ate `</thinking>`, the
        // story text stayed in the reply, and the fold took it for protocol data.
        tokens.lastIndex = depth ? tokens.lastIndex : boundary.lastIndex
      }
      append('marker', source.slice(token.index, tokens.lastIndex))
      cursor = tokens.lastIndex
      continue
    }
    if (!editing && start < 0 && token[0].startsWith('<!--')) {
      append('text', source.slice(cursor, token.index))
      append('marker', token[0])
      cursor = tokens.lastIndex
      continue
    }
    if (isNarrativeTag(tag, token[0])) {
      if (start < 0) {
        append('text', source.slice(cursor, token.index))
        // Editing shows the card's protocol tags inline; splitting at each one
        // scattered one reply over many boxes (<now_plot>, <LiveRoom>, <pic>…).
        append(editing ? 'text' : 'marker', token[0])
        cursor = tokens.lastIndex
      }
      continue
    }
    if (start < 0) {
      append('text', source.slice(cursor, token.index))
      start = token.index
    }
    if (closing) {
      const index = stack.lastIndexOf(tag)
      if (index >= 0) stack.length = index
    } else if (tag && !VOID_TAGS.has(tag) && !/\/\s*>$/.test(token[0])) {
      stack.push(tag)
      // Script/style strings can contain arbitrary tags; only their end tag matters.
      const end = RAW_END_REGEXES.get(tag)
      if (end) {
        end.lastIndex = tokens.lastIndex
        const match = end.exec(source)
        if (!match) { tokens.lastIndex = source.length; break }
        tokens.lastIndex = end.lastIndex
        stack.pop()
      }
    }
    if (!stack.length) {
      append('html', source.slice(start, tokens.lastIndex))
      cursor = tokens.lastIndex
      start = -1
    }
  }
  if (start >= 0) append('html', source.slice(start)) // Unclosed UI remains isolated.
  else append('text', source.slice(cursor))
  return segments
}

// These are narrative protocol markers, not author-provided HTML UI containers.
function unwrapNarrativeContent(value) {
  const match = str(value).match(/^\s*<(content|gametxt)>\s*\r?\n?([\s\S]*?)\r?\n?\s*<\/\1>([\s\S]*)$/i)
  return match === null ? null : { body: match[2], rest: match[3] }
}

function splitPlainSegment(value, editing = false) {
  const source = str(value)
  const narrative = editing ? null : unwrapNarrativeContent(source)
  if (narrative !== null) {
    const parts = splitPlainSegment(narrative.body)
    if (narrative.rest.trim()) parts.push(...splitPlainSegment(narrative.rest))
    return parts.filter(part => (part.text ?? part.content).trim())
  }
  if (!RAW_HTML_QUICK_RE.test(source)) return [{ kind: 'text', text: source }]
  try {
    // Protect Markdown code blocks before scanning; retain exact source offsets.
    // Single marked.lexer pass serves both raw-HTML detection and code-block masking.
    const hasCR = source.includes('\r')
    const normalized = hasCR ? source.replace(/\r\n?/g, '\n') : source
    const tokens = marked.lexer(normalized, { gfm: true })
    if (!tokensHaveHtml(tokens)) return [{ kind: 'text', text: source }]
    let hasCode = false
    for (let i = 0; i < tokens.length; i++) if (tokens[i].type === 'code') { hasCode = true; break }
    let masked
    if (hasCode) {
      masked = tokens.map(token => token.type === 'code'
        ? str(token.raw).replace(/[^\r\n]/g, 'x') : str(token.raw)).join('')
      if (masked.length !== normalized.length) return [{ kind: 'html', content: source }]
    } else {
      let totalLen = 0
      for (let i = 0; i < tokens.length; i++) totalLen += str(tokens[i].raw).length
      if (totalLen !== normalized.length) return [{ kind: 'html', content: source }]
      masked = normalized
    }
    const split = splitHtmlBoundaries(masked, editing)
    if (!hasCR && !hasCode) return split
    let offset = 0
    return split.map(part => {
      const key = part.kind === 'html' ? 'content' : 'text'
      const len = part[key].length
      const start = offset
      if (hasCR) {
        for (let index = 0; index < len; index += 1) {
          offset += source.charCodeAt(offset) === 13 && source.charCodeAt(offset + 1) === 10 ? 2 : 1
        }
      } else {
        offset += len
      }
      const original = source.slice(start, offset)
      return { kind: part.kind, [key]: original }
    })
  } catch (_error) {
    return [{ kind: 'html', content: source }]
  }
}

/** Shared, lossless classification for editing, visible replies and template mirrors. */
export function displaySourceSegments(value, {editing = false} = {}) {
  return fencedSegments(value).flatMap(segment => segment.kind === 'html'
    ? [{...segment, fenced:true}]
    : splitPlainSegment(segment.text, editing))
}

/** Lossless editing ranges: HTML (including its fences) remains opaque. */
export function editableReplyParts(value) {
  return displaySourceSegments(value, {editing:true}).map(part => ({
    kind:part.kind, text:part.kind === 'html' ? (part.fenced ? part.raw : part.content) : part.text
  }))
}

/** Native prose and isolated HTML share one ordered projection. */
export function projectDisplayParts(value) {
  return {
    parts:displaySourceSegments(value).filter(part=>part.kind!=='marker').map(part=>part.kind==='html'
      ? {kind:'html',content:part.content} : {kind:'markdown',text:part.text}),
    warnings:[]
  }
}

/** Match renderable HTML regardless of whether it came from regex or model output. */
export function hasHtmlCodeBlock(value) {
  return fencedSegments(value).some(function (segment) { return segment.kind === 'html' })
}

/** Classify whether the display projection needs isolated rich rendering. */
export function displayModeOf(value) {
  return projectDisplayParts(value).parts.some(part => part.kind === 'html') ? 'html' : 'markdown'
}
