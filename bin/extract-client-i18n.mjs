#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'acorn'

const root = fileURLToPath(new URL('..', import.meta.url))
const CLIENT_TARGETS = [
  { root: path.join(root, 'tavern-plugin/src/client'), prefix: '' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-tts/src/client.js'), prefix: 'tts/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-image-bundled/src/client'), prefix: 'image/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-audiobook/src/client'), prefix: 'audiobook/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-stage/src/client'), prefix: 'stage/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-fate-dice/src/client'), prefix: 'fateDice/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-narrative-damper/src/client'), prefix: 'narrativeDamper/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-plot-compass/src/client'), prefix: 'plotCompass/' },
  { root: path.join(root, 'tavern-plugin/packages/dsh-tavern-story-director/client.js'), prefix: 'storyDirector/' },
]
const zhLocalePath = path.join(root, 'tavern-plugin/locales/zh.json')
const enLocalePath = path.join(root, 'tavern-plugin/locales/en.json')

const ZH_RE = /[\u4e00-\u9fff]/
const FONT_OR_CODE_RE = /(?:PingFang SC|Microsoft YaHei|Hiragino Sans|Noto Sans|Source Han|WenQuanYi|SimSun|SimHei|KaiTi|FangSong|font-family\s*:|<!doctype|<style[\s>]|<script[\s>]|data:image\/|#version\s+300\s+es)/i

const SKIP_FILES = new Set([
  'i18n.js',
  'android-web-polyfills.js',
  'bubble-line.cjs',
  'stage-performance-kinds.cjs',
])

const SKIP_PREFIXES = [
  'widgets/',
]

const COMPARE_OPS = new Set(['===', '!==', '==', '!='])
const MATCH_METHODS = new Set([
  'includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf',
  'match', 'matchAll', 'search', 'split', 'test', 'exec',
])
const DOM_SELECTOR_METHODS = new Set([
  'querySelector', 'querySelectorAll', 'closest', 'matches',
  'getAttribute', 'hasAttribute', 'removeAttribute',
  'addEventListener', 'removeEventListener',
])
const CONSOLE_METHODS = new Set(['log', 'warn', 'error', 'info', 'debug', 'trace', 'group', 'groupCollapsed'])

function fileSlug(relPath) {
  const base = relPath
    .replace(/\.(js|cjs|mjs)$/, '')
    .replace(/^(features|modules|ui|host|runtime)\//, '')
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '')
  return base ? base[0].toLowerCase() + base.slice(1) : 'client'
}

function hashKey(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 8)
}

function isStringLiteral(node) {
  return node && node.type === 'Literal' && typeof node.value === 'string'
}

function containsChineseString(node) {
  if (!node) return false
  if (isStringLiteral(node)) return ZH_RE.test(node.value)
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return containsChineseString(node.left) || containsChineseString(node.right)
  }
  return false
}

function containsAnyStringLiteral(node) {
  if (!node) return false
  if (isStringLiteral(node)) return true
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return containsAnyStringLiteral(node.left) || containsAnyStringLiteral(node.right)
  }
  return false
}

// Flatten a left-associative `+` expression into string-concatenation parts while
// preserving exact JS numeric-addition semantics for non-string leading operands.
function flattenStringConcat(node) {
  if (node.type !== 'BinaryExpression' || node.operator !== '+') return [node]
  // Only split if this `+` is guaranteed to be string concatenation:
  // either `right` is a string literal, or `left` already contains a string literal.
  if (isStringLiteral(node.right) || containsAnyStringLiteral(node.left)) {
    return [...flattenStringConcat(node.left), node.right]
  }
  return [node]
}

function isBilingualObject(objNode) {
  if (!objNode || objNode.type !== 'ObjectExpression') return false
  let hasZh = false
  let hasEn = false
  for (const prop of objNode.properties) {
    if (prop.type !== 'Property' || prop.computed) continue
    const name = prop.key.type === 'Identifier' ? prop.key.name : (isStringLiteral(prop.key) ? prop.key.value : '')
    if (name === 'zh' || name === 'zh-CN') hasZh = true
    if (name === 'en' || name === 'en-US') hasEn = true
  }
  return hasZh && hasEn
}

function isDshTavernTMember(node) {
  return node && node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' && node.object.name === 'globalThis' &&
    !node.computed && node.property.type === 'Identifier' && node.property.name === '__dshTavernT'
}

function isDshTavernTCall(node) {
  if (!node) return false
  if (node.type === 'ChainExpression') return isDshTavernTCall(node.expression)
  return node.type === 'CallExpression' && (
    (node.callee.type === 'Identifier' && node.callee.name === 'tavernT') ||
    isDshTavernTMember(node.callee)
  )
}

function isSkippedContext(node, ancestors) {
  const parent = ancestors[ancestors.length - 1]
  if (!parent) return false

  // Inside an existing tavernT(...) or globalThis.__dshTavernT fallback expression
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const anc = ancestors[i]
    if (isDshTavernTCall(anc)) return true
    if (anc.type === 'LogicalExpression' && anc.operator === '??' && isDshTavernTCall(anc.left)) return true
    if (anc.type === 'ConditionalExpression' && isDshTavernTMember(anc.test)) return true
    if (anc.type === 'NewExpression' && anc.callee.type === 'Identifier' && anc.callee.name === 'RegExp') {
      return true
    }
    if (anc.type === 'CallExpression' && anc.callee.type === 'MemberExpression' &&
      anc.callee.object.type === 'Identifier' && anc.callee.object.name === 'console' &&
      anc.callee.property.type === 'Identifier' && CONSOLE_METHODS.has(anc.callee.property.name)) {
      return true
    }
  }

  // Object property key (non-computed) or method key
  if (parent.type === 'Property' && parent.key === node && !parent.computed) return true
  if (parent.type === 'MethodDefinition' && parent.key === node && !parent.computed) return true
  // Bilingual object `{ zh: "...", en: "..." }`
  if (parent.type === 'Property' && parent.value === node) {
    const grand = ancestors[ancestors.length - 2]
    if (isBilingualObject(grand)) return true
  }
  // Computed property lookup `obj["..."]`
  if (parent.type === 'MemberExpression' && parent.property === node && parent.computed) return true
  // Comparisons & switch cases
  if (parent.type === 'BinaryExpression' && COMPARE_OPS.has(parent.operator)) return true
  if (parent.type === 'SwitchCase' && parent.test === node) return true
  // Import / Export / Tagged template
  if (parent.type === 'ImportDeclaration' || parent.type === 'ExportNamedDeclaration' || parent.type === 'ExportAllDeclaration') return true
  if (parent.type === 'TaggedTemplateExpression' && parent.quasi === node) return true
  // Expression statement directive ("use strict")
  if (parent.type === 'ExpressionStatement' && parent.expression === node) return true

  // String matching / DOM selector / replace pattern arg
  if (parent.type === 'CallExpression' && parent.callee.type === 'MemberExpression' && !parent.callee.computed) {
    const method = parent.callee.property.name
    if (MATCH_METHODS.has(method)) return true
    if (DOM_SELECTOR_METHODS.has(method) && parent.arguments[0] === node) return true
    if ((method === 'replace' || method === 'replaceAll') && parent.arguments[0] === node) return true
    if (method === 'setAttribute' && parent.arguments[0] === node) return true
    if (method === 'localeCompare') return true
  }
  if (parent.type === 'CallExpression' && parent.callee.type === 'Identifier') {
    if (parent.callee.name === 'require' || parent.callee.name === 'RegExp') return true
  }

  return false
}

function shouldSkipText(text) {
  if (!text || !ZH_RE.test(text)) return true
  if (FONT_OR_CODE_RE.test(text)) return true
  return false
}

function analyzeFile(relPath, source, referencedKeys) {
  let ast
  let isModule = false
  try {
    ast = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true })
  } catch {
    ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' })
    isModule = true
  }

  const candidates = []

  function walk(node, ancestors) {
    if (!node || typeof node !== 'object') return

    if (referencedKeys && node.type === 'CallExpression' && isDshTavernTCall(node) && isStringLiteral(node.arguments[0])) {
      referencedKeys.add(node.arguments[0].value)
    }

    // 1. Fold string concatenation chains (`"a" + expr + "b"`)
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const parent = ancestors[ancestors.length - 1]
      const isTopOfPlusChain = !(parent && parent.type === 'BinaryExpression' && parent.operator === '+')
      if (isTopOfPlusChain && containsChineseString(node) && !isSkippedContext(node, ancestors)) {
        const parts = flattenStringConcat(node)
        const hasDynamic = parts.some(p => !isStringLiteral(p))
        const hasZhPart = parts.some(p => isStringLiteral(p) && ZH_RE.test(p.value))
        const dynamicCount = parts.filter(p => !isStringLiteral(p)).length
        if (hasZhPart && hasDynamic && dynamicCount <= 6) {
          // Build template with {p0}, {p1}, ...
          let template = ''
          const params = []
          let valid = true
          for (const part of parts) {
            if (isStringLiteral(part)) {
              if (FONT_OR_CODE_RE.test(part.value)) { valid = false; break }
              if (part.value.includes('\n') && /<[a-z]/i.test(part.value)) { valid = false; break }
              template += part.value
            } else {
              // If a dynamic part itself contains Chinese strings (e.g. a ternary), don't swallow it;
              // fall through to extract its inner literals instead!
              if (containsChineseInSubtree(part)) { valid = false; break }
              const pname = 'p' + params.length
              template += `{${pname}}`
              params.push({ name: pname, expr: source.slice(part.start, part.end) })
            }
          }
          if (valid && ZH_RE.test(template) && !shouldSkipText(template)) {
            candidates.push({
              start: node.start,
              end: node.end,
              text: template,
              params,
            })
            return // Don't descend into folded parts
          }
        }
      }
    }

    // 2. Template literals with Chinese
    if (node.type === 'TemplateLiteral') {
      const hasZh = node.quasis.some(q => ZH_RE.test(q.value.cooked ?? q.value.raw))
      if (hasZh && !isSkippedContext(node, ancestors)) {
        let template = ''
        const params = []
        let valid = true
        for (let i = 0; i < node.quasis.length; i++) {
          const chunk = node.quasis[i].value.cooked ?? node.quasis[i].value.raw
          if (FONT_OR_CODE_RE.test(chunk) || (chunk.includes('\n') && /<[a-z]/i.test(chunk))) {
            valid = false
            break
          }
          template += chunk
          if (i < node.expressions.length) {
            const exprNode = node.expressions[i]
            if (containsChineseInSubtree(exprNode)) { valid = false; break }
            const pname = 'p' + params.length
            template += `{${pname}}`
            params.push({ name: pname, expr: source.slice(exprNode.start, exprNode.end) })
          }
        }
        if (valid && ZH_RE.test(template) && !shouldSkipText(template)) {
          candidates.push({
            start: node.start,
            end: node.end,
            text: template,
            params,
          })
          return
        }
      }
    }

    // 3. Plain Chinese string literals
    if (isStringLiteral(node) && !shouldSkipText(node.value) && !isSkippedContext(node, ancestors)) {
      candidates.push({
        start: node.start,
        end: node.end,
        text: node.value,
        params: [],
      })
      return
    }

    ancestors.push(node)
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue
      const val = node[key]
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item === 'object' && item.type) walk(item, ancestors)
        }
      } else if (val && typeof val === 'object' && val.type) {
        walk(val, ancestors)
      }
    }
    ancestors.pop()
  }

  walk(ast, [])
  return { isModule, candidates }
}

function containsChineseInSubtree(node) {
  if (!node || typeof node !== 'object') return false
  if (isStringLiteral(node)) return ZH_RE.test(node.value)
  if (node.type === 'TemplateLiteral') {
    if (node.quasis.some(q => ZH_RE.test(q.value.cooked ?? q.value.raw))) return true
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue
    const val = node[key]
    if (Array.isArray(val)) {
      for (const item of val) if (item && typeof item === 'object' && item.type && containsChineseInSubtree(item)) return true
    } else if (val && typeof val === 'object' && val.type && containsChineseInSubtree(val)) {
      return true
    }
  }
  return false
}

async function listClientFiles() {
  const out = []
  async function walk(targetRoot, prefix, d) {
    const entries = await readdir(d, { withFileTypes: true })
    for (const ent of entries) {
      const full = path.join(d, ent.name)
      if (ent.isDirectory()) {
        await walk(targetRoot, prefix, full)
      } else if (/\.(js|cjs)$/.test(ent.name)) {
        const rel = prefix + path.relative(targetRoot, full).split(path.sep).join('/')
        if (SKIP_FILES.has(rel)) continue
        if (SKIP_PREFIXES.some(p => rel.startsWith(p))) continue
        out.push({ rel, full })
      }
    }
  }
  for (const target of CLIENT_TARGETS) {
    if (/\.(js|cjs)$/.test(target.root)) {
      const rel = target.prefix + path.basename(target.root)
      out.push({ rel, full: target.root })
    } else {
      await walk(target.root, target.prefix, target.root)
    }
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel))
  return out
}

function needsGuard(relPath, source) {
  if (relPath === 'main.js') return false
  if (source.includes('typeof globalThis.__dshTavernT === "function"')) return false
  return true
}

function insertGuard(source, isModule) {
  const guard = isModule ? TAVERN_T_GUARD_ESM : TAVERN_T_GUARD_SCRIPT
  // Keep leading shebang or `"use strict";` directive at top
  const strictMatch = source.match(/^((?:\s*\/\/[^\n]*\n|\s*\/\*[\s\S]*?\*\/\s*)*)(['"]use strict['"];?\s*\n)/)
  if (strictMatch) {
    const idx = strictMatch[0].length
    return source.slice(0, idx) + guard + source.slice(idx)
  }
  return guard + source
}

async function main() {
  const write = process.argv.includes('--write')
  const files = await listClientFiles()

  // Pass 1: collect all candidates and count which files each text appears in
  const filePlans = []
  const textFiles = new Map() // text -> Set<rel>
  for (const file of files) {
    const source = await readFile(file.full, 'utf8')
    if (!ZH_RE.test(source)) continue
    const { isModule, candidates } = analyzeFile(file.rel, source)
    if (candidates.length === 0) continue
    filePlans.push({ ...file, source, isModule, candidates })
    for (const c of candidates) {
      let set = textFiles.get(c.text)
      if (!set) { set = new Set(); textFiles.set(c.text, set) }
      set.add(file.rel)
    }
  }

  // Load existing zh.json and en.json to preserve existing keys & translations
  const existingZh = JSON.parse(await readFile(zhLocalePath, 'utf8').catch(() => '{}'))
  const existingEn = JSON.parse(await readFile(enLocalePath, 'utf8').catch(() => '{}'))
  const textToKey = new Map()
  for (const [k, v] of Object.entries(existingZh)) {
    if (typeof v === 'string' && !textToKey.has(v)) textToKey.set(v, k)
  }

  // Assign deterministic keys
  const nextZh = { ...existingZh }
  const usedKeys = new Set(Object.keys(nextZh))
  for (const [text, relSet] of [...textFiles.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (textToKey.has(text)) continue
    const prefix = relSet.size > 1 ? 'common' : fileSlug([...relSet][0])
    const base = `${prefix}.${hashKey(text)}`
    let key = base
    let suffix = 2
    while (usedKeys.has(key)) key = `${base}_${suffix++}`
    usedKeys.add(key)
    textToKey.set(text, key)
    nextZh[key] = text
  }

  // Build sorted zh.json and en.json
  const sortedKeys = Object.keys(nextZh).sort()
  const finalZh = {}
  const finalEn = {}
  for (const key of sortedKeys) {
    finalZh[key] = nextZh[key]
    finalEn[key] = typeof existingEn[key] === 'string' ? existingEn[key] : ''
  }

  let totalReplacements = 0
  let totalParameterized = 0
  for (const plan of filePlans) {
    totalReplacements += plan.candidates.length
    totalParameterized += plan.candidates.filter(c => c.params.length > 0).length
  }

  console.log(`Files to update: ${filePlans.length}`)
  console.log(`Total call sites: ${totalReplacements} (parameterized: ${totalParameterized})`)
  console.log(`Unique locale keys: ${sortedKeys.length} (reused across files: ${[...textFiles.values()].filter(s => s.size > 1).length})`)

  if (!write) {
    console.log('\nSample keys (first 20):')
    for (const key of sortedKeys.slice(0, 20)) {
      console.log(`  ${key}: ${JSON.stringify(finalZh[key])}`)
    }
    console.log('\nRun with --write to apply changes.')
    return
  }

  // Pass 2: rewrite source files bottom-to-top
  for (const plan of filePlans) {
    const sorted = [...plan.candidates].sort((a, b) => b.start - a.start)
    let updated = plan.source
    for (const c of sorted) {
      const key = textToKey.get(c.text)
      let replacement
      if (c.params.length > 0) {
        const paramPairs = c.params.map(p => `${p.name}: ${p.expr}`).join(', ')
        const originalExpr = plan.source.slice(c.start, c.end)
        replacement = `(globalThis.__dshTavernT ? globalThis.__dshTavernT(${JSON.stringify(key)}, { ${paramPairs} }) : (${originalExpr}))`
      } else {
        replacement = `(globalThis.__dshTavernT?.(${JSON.stringify(key)}) ?? ${JSON.stringify(c.text)})`
      }
      updated = updated.slice(0, c.start) + replacement + updated.slice(c.end)
    }
    // Verify syntax before writing!
    parse(updated, { ecmaVersion: 'latest', sourceType: plan.isModule ? 'module' : 'script', allowReturnOutsideFunction: !plan.isModule })
    await writeFile(plan.full, updated, 'utf8')
  }

  await writeFile(zhLocalePath, JSON.stringify(finalZh, null, 2) + '\n', 'utf8')
  await writeFile(enLocalePath, JSON.stringify(finalEn, null, 2) + '\n', 'utf8')
  console.log(`Wrote ${zhLocalePath} (${sortedKeys.length} keys) and ${enLocalePath}`)
}

export async function missingClientKeys(zh) {
  const missing = []
  for (const file of await listClientFiles()) {
    const source = await readFile(file.full, 'utf8')
    if (!source.includes('__dshTavernT') && !source.includes('tavernT')) continue
    const keys = new Set()
    analyzeFile(file.rel, source, keys)
    for (const key of keys) {
      if (!Object.hasOwn(zh, key) || !zh[key]) missing.push(file.rel + ': ' + key)
    }
  }
  return missing
}

if (import.meta.main) main().catch(err => {
  console.error(err)
  process.exitCode = 1
})
