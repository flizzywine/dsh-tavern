#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const root = path.resolve(import.meta.dirname, '..')
export const BASELINE_PATH = path.join(root, 'config/ui-architecture-baseline.json')

// Content slots driven by character cards / stage themes and external/feature
// plugins are explicitly exempt from engine UI guardrails (see docs/specs/ui-architecture.md §2.2).
export const CONTENT_SLOT_EXEMPT_RULES = [
  { id: 'stage-themes', test: p => p === 'tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css' },
  { id: 'phone-view', test: p => p.startsWith('tavern-plugin/mods/phone/view/') },
  { id: 'mod-stage-css', test: p => /^tavern-plugin\/mods\/[^/]+\/client\/stage\.css$/.test(p) },
  { id: 'external-plugins', test: p => /^tavern-plugin\/packages\/dsh-tavern-(?!stage\/)/.test(p) || p.startsWith('tavern-plugin/shared/plugin-workbench.css') },
]

// Canonical engine prefixes that are always permitted in new code.
export const CANONICAL_TOKEN_PREFIXES = new Set([
  '--dsh-ui',
  '--dsh-z',
  '--dsh-safe',
  '--dsh-motion',
])

// Host-shell adapter packages that legitimately integrate with host slots.
const HOST_SHELL_ADAPTER_PACKAGES = new Set([
  'dsh-web-mobile',
  'dsh-dream-skin',
])

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'vendor',
  'host-build',
  'artifact',
  '.git',
])

export function isContentSlotExempt(relPath) {
  return CONTENT_SLOT_EXEMPT_RULES.some(rule => rule.test(relPath))
}

function isGeneratedClientBundle(relPath) {
  if (relPath === 'tavern-plugin/lib/client.js') return true
  // check:client verifies the standalone bundle and the kit's concatenated
  // CSS byte for byte. Keep auditing the hand-written src/ui/mobile files.
  if (/^tavern-plugin\/lib\/client-assets\/mobile\/app\.(?:js|css)$/.test(relPath)) return true
  if (/^tavern-plugin\/packages\/[^/]+\/lib\/client\.js$/.test(relPath)) return true
  if (/^tavern-plugin\/packages\/dsh-tavern-stage\/lib\//.test(relPath)) return true
  return false
}

function walkFiles(baseDir, relDir, out = []) {
  const fullDir = path.join(baseDir, relDir)
  if (!existsSync(fullDir)) return out
  for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.legacy-node_modules-')) continue
    const rel = path.posix.join(relDir, entry.name)
    if (entry.isDirectory()) walkFiles(baseDir, rel, out)
    else out.push(rel)
  }
  return out
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '')
}

function tokenPrefixOf(varName) {
  if (varName.startsWith('--__P__-')) return '--__P__'
  // Keep two-segment prefixes under --dsh-* so --dsh-ui-* is distinguished from
  // legacy --dsh-tavern-* or accidental new --dsh-foo-* namespaces.
  const dshTwo = varName.match(/^(--dsh-[a-z0-9]+)(?:-|$)/)
  if (dshTwo) return dshTwo[1]
  const single = varName.match(/^(--[a-z0-9]+)(?:-|$)/)
  return single ? single[1] : varName
}

function isEngineStyleFile(relPath) {
  if (isContentSlotExempt(relPath)) return false
  if (relPath.endsWith('.css')) return true
  if (/^tavern-plugin\/packages\/dsh-web-mobile\/src\/client\/styles\/[^/]+\.css\.ts$/.test(relPath)) return true
  return false
}

function analyzeCssMetrics(source) {
  const clean = stripCssComments(source)
  const important = (clean.match(/!\s*important\b/gi) || []).length
  const hexColors = (clean.match(/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g) || []).length
  const fnColors = (clean.match(/\b(?:rgba?|hsla?)\s*\(/gi) || []).length
  let highZIndex = 0
  for (const match of clean.matchAll(/\bz-index\s*:\s*(-?\d+)\b/gi)) {
    if (Number(match[1]) > 100) highZIndex += 1
  }
  const prefixes = new Set()
  for (const match of clean.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
    prefixes.add(tokenPrefixOf(match[1]))
  }
  return {
    important,
    hardcodedColors: hexColors + fnColors,
    highZIndex,
    prefixes: [...prefixes].sort(),
  }
}

function observerBucketOf(relPath) {
  if (relPath.startsWith('tavern-plugin/src/client/')) return 'src/client'
  if (relPath.startsWith('tavern-plugin/packages/dsh-web-mobile/')) return 'packages/dsh-web-mobile'
  if (relPath.startsWith('tavern-plugin/packages/dsh-dream-skin/')) return 'packages/dsh-dream-skin'
  if (relPath.startsWith('tavern-plugin/packages/dsh-tavern-stage/')) return 'packages/dsh-tavern-stage'
  if (relPath.startsWith('tavern-plugin/mods/')) return 'mods'
  return 'packages/other'
}

export function scanUiArchitecture(baseDir = root) {
  const allFiles = walkFiles(baseDir, 'tavern-plugin').sort()
  const cssFiles = {}
  const tokenPrefixSet = new Set()
  const hostSlotBypasses = {}
  const mutationObservers = {}

  for (const relPath of allFiles) {
    if (isGeneratedClientBundle(relPath)) continue

    if (isEngineStyleFile(relPath)) {
      const content = readFileSync(path.join(baseDir, relPath), 'utf8')
      const metrics = analyzeCssMetrics(content)
      cssFiles[relPath] = {
        important: metrics.important,
        hardcodedColors: metrics.hardcodedColors,
        highZIndex: metrics.highZIndex,
      }
      for (const prefix of metrics.prefixes) tokenPrefixSet.add(prefix)
      continue
    }

    if (!/\.(?:[cm]?js|tsx?)$/.test(relPath)) continue
    if (isContentSlotExempt(relPath)) continue
    const content = readFileSync(path.join(baseDir, relPath), 'utf8')

    // Track MutationObserver count by module bucket (engine + client packages).
    const observerCount = (content.match(/\bnew\s+MutationObserver\b/g) || []).length
    if (observerCount > 0) {
      const bucket = observerBucketOf(relPath)
      mutationObservers[bucket] = (mutationObservers[bucket] || 0) + observerCount
    }

    // Track official/business packages bypassing ctx.tavernUi to hit host slots directly.
    const pkgMatch = relPath.match(/^tavern-plugin\/packages\/([^/]+)\//)
    if (pkgMatch && !HOST_SHELL_ADAPTER_PACKAGES.has(pkgMatch[1])) {
      const apis = []
      if (/\bslots\.register\s*\(/.test(content)) apis.push('slots.register')
      if (/\bbetterSidebar\.registerTab\s*\(/.test(content)) apis.push('betterSidebar.registerTab')
      if (apis.length) hostSlotBypasses[relPath] = apis.sort()
    }
  }

  const totals = Object.values(cssFiles).reduce(
    (acc, item) => ({
      important: acc.important + item.important,
      hardcodedColors: acc.hardcodedColors + item.hardcodedColors,
      highZIndex: acc.highZIndex + item.highZIndex,
    }),
    { important: 0, hardcodedColors: 0, highZIndex: 0 },
  )

  return {
    schemaVersion: 1,
    contentSlotExemptIds: CONTENT_SLOT_EXEMPT_RULES.map(r => r.id),
    totals,
    cssFiles,
    tokenPrefixes: [...tokenPrefixSet].sort(),
    hostSlotBypasses: Object.fromEntries(Object.entries(hostSlotBypasses).sort(([a], [b]) => a.localeCompare(b))),
    mutationObservers: Object.fromEntries(Object.entries(mutationObservers).sort(([a], [b]) => a.localeCompare(b))),
  }
}

export function compareWithBaseline(current, baseline) {
  const violations = []

  // 1. CSS per-file ratchet: existing files cannot increase; new files must start clean.
  for (const [file, metrics] of Object.entries(current.cssFiles)) {
    const base = baseline.cssFiles?.[file] || { important: 0, hardcodedColors: 0, highZIndex: 0 }
    for (const key of ['important', 'hardcodedColors', 'highZIndex']) {
      if (metrics[key] > base[key]) {
        violations.push(
          `[CSS ratchet] ${file}: ${key} increased (${metrics[key]} > baseline ${base[key]})`,
        )
      }
    }
  }

  // 2. Token prefix ratchet: no new non-canonical CSS variable namespaces.
  const allowedPrefixes = new Set([...(baseline.tokenPrefixes || []), ...CANONICAL_TOKEN_PREFIXES])
  for (const prefix of current.tokenPrefixes) {
    if (!allowedPrefixes.has(prefix)) {
      violations.push(
        `[Token namespace] Disallowed new CSS variable prefix "${prefix}-*". Use --dsh-ui-* / --dsh-z-* instead.`,
      )
    }
  }

  // 3. Plugin host-slot bypasses are informational only while plugin UI is exempt.

  // 4. MutationObserver ratchet per bucket.
  for (const [bucket, count] of Object.entries(current.mutationObservers)) {
    const baseCount = baseline.mutationObservers?.[bucket] ?? 0
    if (count > baseCount) {
      violations.push(
        `[MutationObserver ratchet] ${bucket}: count increased (${count} > baseline ${baseCount})`,
      )
    }
  }

  return violations
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = scanUiArchitecture(root)
  if (process.argv.includes('--write-baseline')) {
    writeFileSync(BASELINE_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(`Wrote UI architecture baseline to ${path.relative(root, BASELINE_PATH)}`)
    console.log(`Totals:`, report.totals)
    console.log(`Token prefixes (${report.tokenPrefixes.length}), Host bypass files (${Object.keys(report.hostSlotBypasses).length})`)
  } else {
    const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
    const violations = compareWithBaseline(report, baseline)
    if (violations.length) {
      console.error('UI architecture guard failed:\n' + violations.map(v => '  - ' + v).join('\n'))
      process.exitCode = 1
    } else {
      console.log('UI architecture guard passed. Current totals:', report.totals)
    }
  }
}
