import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {Script} from 'node:vm'
import {marked} from 'marked'
import {copyJsonTree} from './copy-json-tree.js'
import {registerMemoryTrimmer} from './memory-budget.js'

const require = createRequire(import.meta.url)
let cachedParse5 = null
function parseHtml(text, options) {
  if (!cachedParse5) cachedParse5 = require('parse5')
  return cachedParse5.parse(text, options)
}

const cache = new Map()
let cacheBytes = 0
registerMemoryTrimmer('legacy-template-display-repair', () => {
  cache.clear()
  cacheBytes = 0
})
const damage = /<(?:pre|code|p|br)(?:\s[^>]*|)>/i
const LEADING_STYLE_BLOCKS_RE = /^((?:\s*<style\b[^>]*>[\s\S]*?<\/style\s*>)+)\s*/i
const OPENING_TAG_RE = /^<([a-z][\w:-]*)\b([^>]*)>/i

export function mayHaveLegacyTemplateDamage(display) {
  return typeof display?.html === 'string' && /<(?:script|style)\b/i.test(display.html) && /<pre>\s*<code>/i.test(display.html)
}

/**
 * st-prompt-template's escapePreContent parses message HTML via
 * DOMParser.parseFromString(html, 'text/html') and returns doc.body.innerHTML.
 * Per HTML5 parsing rules, leading <style> blocks are hoisted into doc.head and
 * silently dropped from doc.body.innerHTML.
 */
export function mayHaveDroppedLeadingStyle(display, regexScripts = [], sourceText = '') {
  if (typeof display?.html !== 'string' || /^\s*<style\b/i.test(display.html)) return false
  if (/^\s*<style\b/i.test(String(sourceText || ''))) return true
  if (!Array.isArray(regexScripts)) return false
  return regexScripts.some(rule => /^\s*<style\b/i.test(String(rule?.replaceString || '')))
}

function sameRootElement(candidateTail, displayHtml) {
  const expected = OPENING_TAG_RE.exec(candidateTail.trimStart())
  const actual = OPENING_TAG_RE.exec(displayHtml.trimStart())
  if (!expected || !actual) return false
  if (expected[1].toLowerCase() !== actual[1].toLowerCase()) return false
  const expectedId = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(expected[2])
  if (expectedId) {
    const id = expectedId[1] || expectedId[2] || expectedId[3]
    const actualId = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(actual[2])
    return Boolean(actualId && (actualId[1] || actualId[2] || actualId[3]) === id)
  }
  return expected[0] === actual[0]
}

export function restoreDroppedLeadingStyles(display, candidate) {
  if (typeof display?.html !== 'string' || /^\s*<style\b/i.test(display.html)) return display
  const firstHtml = Array.isArray(candidate?.displayParts)
    ? candidate.displayParts.find(part => part?.kind === 'html' && typeof part.content === 'string')
    : null
  if (!firstHtml) return display
  const match = LEADING_STYLE_BLOCKS_RE.exec(firstHtml.content)
  if (!match) return display
  const stylePrefix = match[1]
  if (/<%|&(?:amp;)*lt;%/.test(stylePrefix)) return display
  const tail = firstHtml.content.slice(match[0].length)
  if (!sameRootElement(tail, display.html)) return display
  // Avoid duplicating if the style content is already present later in the HTML.
  const firstStyleBody = stylePrefix.replace(/^[\s\S]*?<style\b[^>]*>/i, '').replace(/<\/style\s*>[\s\S]*$/i, '').trim()
  if (firstStyleBody && display.html.includes(firstStyleBody)) return display
  const prefix = stylePrefix + '\n'
  const result = { ...display, html: prefix + display.html }
  if (Array.isArray(display.parts) && display.parts.length > 0 && display.parts[0]?.kind === 'html' && typeof display.parts[0].content === 'string') {
    result.parts = display.parts.map((part, index) => index === 0 ? { ...part, content: prefix + part.content } : part)
  }
  return result
}
function validScript(text) { try { new Script(text); return true } catch { return false } }
function getAttr(node, name) {
  const attrs = node.attrs
  if (!attrs) return null
  for (let i = 0; i < attrs.length; i++) if (attrs[i].name === name) return attrs[i].value
  return null
}
function nodeText(node) {
  const children = node.childNodes
  if (!children || !children.length) return ''
  let out = ''
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.nodeName === '#text') out += child.value || ''
    else if (child.childNodes) out += nodeText(child)
  }
  return out
}
function collectScriptAndStyle(node, out) {
  const children = node.childNodes
  if (!children) return out
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.tagName === 'script' || child.tagName === 'style') out.push(child)
    // Match querySelectorAll: do not descend into <template> content fragments.
    if (child.childNodes) collectScriptAndStyle(child, out)
  }
  return out
}
function executable(node) {
  return !getAttr(node, 'src') && /^(?:|text\/javascript|application\/javascript)$/.test(getAttr(node, 'type') || '')
}
function key(node, text) {
  return node.tagName.toUpperCase() + '\0' + (getAttr(node, 'type') || '') + '\0' + text
}

/** Repair only byte-matching damage reproduced by the old Markdown formatter.
 * Never evaluate templates, change narrative/history, or substitute a newer card.
 */
export function repairLegacyTemplateDisplay(display, candidate) {
  if (!mayHaveLegacyTemplateDamage(display) || /<%|&(?:amp;)*lt;%/.test(candidate.displayText)
    || !candidate.displayParts.some(part => part.kind === 'html' && /<(?:script|style)\b/i.test(part.content))) return display
  const digest = createHash('sha256').update(JSON.stringify(display)).update(candidate.displayText).digest('hex')
  if (cache.has(digest)) return copyJsonTree(cache.get(digest).value)
  const legacyAst = parseHtml(marked.parse(candidate.displayText, {gfm:true}))
  const correctAst = parseHtml(candidate.displayParts.filter(part=>part.kind==='html').map(part=>part.content).join('\n'))
  const replacements = new Map(), ambiguous = new Set()
  const oldNodes = collectScriptAndStyle(legacyAst, [])
  const newNodes = collectScriptAndStyle(correctAst, [])
  if (oldNodes.length === newNodes.length) oldNodes.forEach((oldNode, index) => {
    const next = newNodes[index], oldText = nodeText(oldNode), newText = nodeText(next)
    if (oldNode.tagName !== next.tagName || oldText === newText || !damage.test(oldText)) return
    if (oldNode.tagName === 'script' && (!executable(oldNode) || !executable(next) || validScript(oldText) || !validScript(newText))) return
    if (oldNode.tagName === 'style' && damage.test(newText)) return
    const signature = key(oldNode, oldText)
    if (replacements.has(signature) && replacements.get(signature) !== newText) ambiguous.add(signature)
    replacements.set(signature, newText)
  })
  for (const signature of ambiguous) replacements.delete(signature)
  let changed = false
  function repair(html) {
    if (typeof html !== 'string' || !replacements.size) return html
    const ast = parseHtml(html, {sourceCodeLocationInfo:true})
    const edits = []
    for (const node of collectScriptAndStyle(ast, [])) {
      const replacement = replacements.get(key(node, nodeText(node)))
      const location = node.sourceCodeLocation
      if (replacement !== undefined && location?.startTag && location?.endTag) {
        edits.push({start:location.startTag.endOffset,end:location.endTag.startOffset,replacement})
      }
    }
    if (!edits.length) return html
    edits.sort((a,b)=>a.start-b.start)
    let out = '', pos = 0
    for (const edit of edits) {
      out += html.slice(pos, edit.start) + edit.replacement
      pos = edit.end
    }
    out += html.slice(pos)
    changed = true
    return out
  }
  const result = {...display,html:repair(display.html)}
  if (Array.isArray(display.parts)) result.parts = display.parts.map(part=>part.kind==='html' ? {...part,content:repair(part.content)} : part)
  const value = changed ? result : display
  const bytes = JSON.stringify(value).length * 2
  if (bytes <= 4 * 1024 * 1024) {
    while (cache.size >= 32 || cacheBytes + bytes > 4 * 1024 * 1024) {
      const first = cache.keys().next().value
      cacheBytes -= cache.get(first).bytes; cache.delete(first)
    }
    cache.set(digest,{value:copyJsonTree(value),bytes}); cacheBytes += bytes
  }
  return value
}
