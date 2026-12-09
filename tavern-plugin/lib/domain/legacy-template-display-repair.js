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
export function mayHaveLegacyTemplateDamage(display) {
  return typeof display?.html === 'string' && /<(?:script|style)\b/i.test(display.html) && /<pre>\s*<code>/i.test(display.html)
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
