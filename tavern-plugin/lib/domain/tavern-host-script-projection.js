import { createHash } from 'node:crypto'
import { parse } from './lazy-acorn.js'

const hostNames = new Set(['TavernHelper', 'SillyTavern'])
const projectionCache = new Map()
let projectionCacheBytes = 0
const MAX_PROJECTION_CACHE_ENTRIES = 64
const MAX_PROJECTION_CACHE_BYTES = 16 * 1024 * 1024

function property(node) {
  return node?.computed ? (node.property?.type === 'Literal' ? node.property.value : null) : node?.property?.name
}
function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const key in node) {
    if (key === 'start' || key === 'end' || key === 'type' || key === 'loc' || key === 'range') continue
    const child = node[key]
    if (!child || typeof child !== 'object') continue
    if (Array.isArray(child)) {
      for (let i = 0; i < child.length; i++) {
        if (child[i] && typeof child[i] === 'object') walk(child[i], visit)
      }
    } else {
      walk(child, visit)
    }
  }
}
function bindingNames(pattern, names) {
  switch (pattern?.type) {
    case 'Identifier': names.add(pattern.name); break
    case 'AssignmentPattern': bindingNames(pattern.left, names); break
    case 'RestElement': bindingNames(pattern.argument, names); break
    case 'ArrayPattern': pattern.elements.forEach(item => bindingNames(item, names)); break
    case 'ObjectPattern': pattern.properties.forEach(item => bindingNames(item.value || item, names)); break
  }
}

function cachedImportUrl(value, moduleUrl) {
  if (typeof value !== 'string' || value.startsWith('/api/dsh-tavern/')) return value
  if (moduleUrl && /^(?:\.{1,2}\/|\/)/.test(value)) value = new URL(value, moduleUrl).href
  return /^https:\/\//i.test(value) ? '/api/dsh-tavern/static-assets?url=' + encodeURIComponent(value) + '&host=3' : value
}

/** Compile only known host-object accesses; never expose the real outer Window. */
export function projectTavernHostScript(source, { imports = false, moduleUrl = '', hostAccess = true } = {}) {
  if (typeof source !== 'string' || source.length === 0) return source
  // Fast-path: skip full acorn parse if no target construct appears anywhere in source.
  const mayHaveHostAccess = hostAccess && (source.includes('parent') || source.includes('top'))
  const mayHaveImports = imports && (source.includes('import') || source.includes('export'))
  if (!mayHaveHostAccess && !mayHaveImports) return source

  const cacheKey = source.length >= 256
    ? createHash('sha256').update(source).update('\0').update(imports ? '1' : '0').update('\0').update(moduleUrl).update('\0').update(hostAccess ? '1' : '0').digest('hex')
    : null
  if (cacheKey !== null && projectionCache.has(cacheKey)) {
    const entry = projectionCache.get(cacheKey)
    projectionCache.delete(cacheKey)
    projectionCache.set(cacheKey, entry)
    return entry.result
  }

  let tree
  try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true }) }
  catch { return source }
  // Preserve accesses through names the script binds itself. A local layout
  // variable named top must not disable unrelated window.parent accesses.
  const shadowed = new Set()
  walk(tree, node => {
    const type = node.type
    if (type === 'VariableDeclarator') { bindingNames(node.id, shadowed); return }
    if (type === 'FunctionDeclaration' || type === 'FunctionExpression' || type === 'ArrowFunctionExpression') {
      if (node.id) bindingNames(node.id, shadowed)
      if (node.params) for (let i = 0; i < node.params.length; i++) bindingNames(node.params[i], shadowed)
      return
    }
    if (type === 'ImportSpecifier' || type === 'ImportDefaultSpecifier' || type === 'ImportNamespaceSpecifier') {
      bindingNames(node.local, shadowed)
      return
    }
    if (type === 'CatchClause') bindingNames(node.param, shadowed)
  })
  if (shadowed.has('globalThis')) {
    if (cacheKey !== null) rememberProjection(cacheKey, source)
    return source
  }
  const edits = []
  walk(tree, node => {
    if (imports) {
      if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration' ||
          node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
        const argument = node.source
        let localAsset = false
        if (argument?.type === 'Literal') {
          const url = cachedImportUrl(argument.value, moduleUrl)
          if (url !== argument.value) edits.push({ start: argument.start, end: argument.end, text: JSON.stringify(url) })
          localAsset = typeof url === 'string' && url.startsWith('/api/dsh-tavern/')
        }
        if (node.type === 'ImportExpression' && (argument.type !== 'Literal' || localAsset) &&
            !source.startsWith('(globalThis.__dshTavernStaticAssetUrl || ', argument.start)) {
          // A card can choose a CDN or version after fetching its manifest.
          // Evaluate that choice once, using the same cache route as static imports.
          edits.push({ start: argument.start, end: argument.start,
            text: '(globalThis.__dshTavernStaticAssetUrl || (value => value))((' })
          edits.push({ start: argument.end, end: argument.end, text: '), ' + JSON.stringify(moduleUrl) + ')' })
        }
      }
      if (moduleUrl && node.type === 'MemberExpression' && property(node) === 'url' &&
          node.object?.type === 'MetaProperty' && node.object.meta?.name === 'import') {
        // Relative URLs authored against import.meta.url still use the CDN base.
        edits.push({ start: node.start, end: node.end, text: JSON.stringify(moduleUrl) })
      }
    }
    if (!hostAccess || node.type !== 'MemberExpression') return
    const prop = property(node)
    // Imported modules have their own lexical environment, so the entry module's
    // scoped window binding cannot protect their host DOM accesses.
    if ((prop === 'parent' || prop === 'top') && node.object?.type === 'Identifier'
      && (node.object.name === 'window' || node.object.name === 'globalThis') && !shadowed.has(node.object.name)) {
      edits.push({ start: node.start, end: node.end,
        text: '(globalThis.__dshTavernComposerWindow || ' + node.object.name + ').' + prop })
    }
    if (node.object?.type === 'Identifier' && (node.object.name === 'parent' || node.object.name === 'top') && !shadowed.has(node.object.name)) {
      edits.push({ start: node.object.start, end: node.object.end,
        text: '(globalThis.__dshTavernComposerWindow || globalThis).' + node.object.name })
    }
    if (!hostNames.has(prop)) return
    const owner = node.object
    const bare = owner?.type === 'Identifier' && (owner.name === 'parent' || owner.name === 'top') && !shadowed.has(owner.name)
    const qualified = owner?.type === 'MemberExpression' && (property(owner) === 'parent' || property(owner) === 'top') &&
      owner.object?.type === 'Identifier' && (owner.object.name === 'window' || owner.object.name === 'globalThis') && !shadowed.has(owner.object.name)
    if (bare || qualified) edits.push({ start: owner.start, end: owner.end, text: 'globalThis', helper: true })
  })
  let result = source
  if (edits.length > 0) {
    // Direct Helper accesses retain their local RPC facade; avoid overlapping the
    // parent/top edit contained in that same expression.
    const helpers = edits.filter(edit => edit.helper)
    const selected = helpers.length
      ? edits.filter(edit => edit.helper || !helpers.some(other => other.start <= edit.start && other.end >= edit.end))
      : edits
    // Apply in ascending order (exact reverse of descending sort b.start - a.start || b.end - a.end) in O(N).
    selected.sort((a, b) => a.start - b.start || a.end - b.end)
    const chunks = []
    let cursor = 0
    for (let i = 0; i < selected.length; i++) {
      const edit = selected[i]
      if (edit.start > cursor) chunks.push(source.slice(cursor, edit.start))
      chunks.push(edit.text)
      cursor = edit.end
    }
    if (cursor < source.length) chunks.push(source.slice(cursor))
    result = chunks.join('')
  }
  if (cacheKey !== null) rememberProjection(cacheKey, result)
  return result
}

function rememberProjection(key, result) {
  const bytes = result.length * 2 + 128
  if (bytes > 4 * 1024 * 1024) return
  while (projectionCache.size >= MAX_PROJECTION_CACHE_ENTRIES || projectionCacheBytes + bytes > MAX_PROJECTION_CACHE_BYTES) {
    const oldest = projectionCache.keys().next().value
    if (oldest === undefined) break
    projectionCacheBytes -= projectionCache.get(oldest).bytes
    projectionCache.delete(oldest)
  }
  projectionCache.set(key, { result, bytes })
  projectionCacheBytes += bytes
}

export function projectTavernHostHtml(html) {
  if (typeof html !== 'string' || !html.includes('<script') && !html.includes('<SCRIPT') && !/<script\b/i.test(html)) return html
  return html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,
    (_match, opening, script, closing) => opening + projectTavernHostScript(script) + closing)
}
