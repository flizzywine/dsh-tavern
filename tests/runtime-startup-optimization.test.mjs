import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RUNTIME_MINIFY_PROTECTED_PACKAGES, buildTavernServerBundle, compileCacheEnv, deduplicateRuntimePackages, escapeNonAsciiToLatin1, hasExternalPatchMarker, lowMemoryNodeArgs, lowMemoryProcessEnv, minifyRuntimePackages, patchAppBootResolutionCache, patchClientModulesOnDemand, patchSessionProjectionCacheLazy, patchToolCordisLazyCatalog, patchToolWebLazyTurndown, patchZodLazyLocales } from '../bin/runtime-startup-optimization.mjs'

test('deduplicateRuntimePackages links identical nested copies and stays idempotent', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-dedupe-'))
  try {
    const nm = path.join(root, 'node_modules')
    for (const host of ['dsh-a', 'dsh-b', 'dsh-c']) {
      const zodDir = path.join(nm, '@deepseek-ai', host, 'node_modules', 'zod')
      mkdirSync(zodDir, { recursive: true })
      writeFileSync(path.join(zodDir, 'package.json'), JSON.stringify({ name: 'zod', version: '4.6.6' }))
      writeFileSync(path.join(zodDir, 'index.js'), 'export const z = 1\n')
    }
    // Different version must remain independent.
    const diffDir = path.join(nm, '@deepseek-ai', 'dsh-d', 'node_modules', 'zod')
    mkdirSync(diffDir, { recursive: true })
    writeFileSync(path.join(diffDir, 'package.json'), JSON.stringify({ name: 'zod', version: '4.6.7' }))

    const first = deduplicateRuntimePackages({ runtimeNodeModules: nm })
    assert.deepEqual(first, { deduplicated: 2, groups: 1 })

    const paths = ['dsh-a', 'dsh-b', 'dsh-c'].map(h => path.join(nm, '@deepseek-ai', h, 'node_modules', 'zod'))
    const reals = new Set(paths.map(p => realpathSync(p)))
    assert.equal(reals.size, 1)
    assert.equal(lstatSync(diffDir).isSymbolicLink(), false)

    const second = deduplicateRuntimePackages({ runtimeNodeModules: nm })
    assert.deepEqual(second, { deduplicated: 0, groups: 0 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('compileCacheEnv sets NODE_COMPILE_CACHE unless already configured or disabled', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-cc-'))
  try {
    const enabled = compileCacheEnv({ dshHome: root, env: {} })
    assert.equal(enabled.NODE_COMPILE_CACHE, path.join(root, '.cache', 'node-compile-cache'))
    assert.deepEqual(compileCacheEnv({ dshHome: root, env: { NODE_COMPILE_CACHE: '/custom' } }), {})
    assert.deepEqual(compileCacheEnv({ dshHome: root, env: { NODE_DISABLE_COMPILE_CACHE: '1' } }), {})
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchAppBootResolutionCache patches collectInstallationScopePackages idempotently', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-appboot-'))
  try {
    const nm = path.join(root, 'node_modules')
    const file = path.join(nm, '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'function collectInstallationScopePackages(installAnchor, skippedBundles) {',
      '\tconst links = new Map();',
      '\tconst declarers = new Map();',
      '\tconst versions = new Map();',
      '\treturn {',
      '\t\tpackageNames: new Set(links.keys()),',
      '\t\tpackageDirs: links,',
      '\t\tdeclarers,',
      '\t\tversions',
      '\t};',
      '}',
      '',
    ].join('\n'))

    assert.equal(patchAppBootResolutionCache({ runtimeNodeModules: nm }), true)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /dsh-tavern-install-scope-cache-v1/)
    assert.equal(patchAppBootResolutionCache({ runtimeNodeModules: nm }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('deduplicateRuntimePackages links matching packages across extraNodeModules to runtimeNodeModules', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-dedupe-extra-'))
  try {
    const runtimeNm = path.join(root, 'runtime', 'node_modules')
    const pluginNm = path.join(root, 'plugin', 'node_modules')
    for (const base of [runtimeNm, pluginNm]) {
      const dir = path.join(base, 'zod')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'zod', version: '4.6.7' }))
      writeFileSync(path.join(dir, 'index.js'), 'export const z = 1\n')
    }
    const res = deduplicateRuntimePackages({ runtimeNodeModules: runtimeNm, extraNodeModules: [pluginNm] })
    assert.deepEqual(res, { deduplicated: 1, groups: 1 })
    assert.equal(lstatSync(path.join(runtimeNm, 'zod')).isSymbolicLink(), false)
    assert.equal(lstatSync(path.join(pluginNm, 'zod')).isSymbolicLink(), true)
    assert.equal(realpathSync(path.join(pluginNm, 'zod')), realpathSync(path.join(runtimeNm, 'zod')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('deduplicateRuntimePackages unlinks nested symlinks/junctions via removeTreeSync without emptying targets', () => {
  const source = readFileSync(new URL('../bin/runtime-startup-optimization.mjs', import.meta.url), 'utf8')
  const fnMatch = source.match(/function replaceDirWithLink\([\s\S]*?\n\}/)
  assert.ok(fnMatch, 'replaceDirWithLink must exist')
  assert.match(fnMatch[0], /removeTreeSync\(backup\)/)
  assert.doesNotMatch(fnMatch[0], /\brmSync\s*\(/)

  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-dedupe-link-'))
  try {
    const runtimeNm = path.join(root, 'runtime', 'node_modules')
    const pluginNm = path.join(root, 'plugin', 'node_modules')
    const externalTarget = path.join(root, 'external-dep')
    mkdirSync(externalTarget, { recursive: true })
    writeFileSync(path.join(externalTarget, 'sentinel.txt'), 'keep-me\n')

    for (const base of [runtimeNm, pluginNm]) {
      const dir = path.join(base, 'zod')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'zod', version: '4.6.7' }))
      writeFileSync(path.join(dir, 'index.js'), 'export const z = 1\n')
    }
    const nested = path.join(pluginNm, 'zod', 'node_modules')
    mkdirSync(nested, { recursive: true })
    symlinkSync(externalTarget, path.join(nested, 'linked-dep'), process.platform === 'win32' ? 'junction' : 'dir')

    const res = deduplicateRuntimePackages({ runtimeNodeModules: runtimeNm, extraNodeModules: [pluginNm] })
    assert.deepEqual(res, { deduplicated: 1, groups: 1 })
    assert.equal(lstatSync(path.join(pluginNm, 'zod')).isSymbolicLink(), true)
    assert.equal(readFileSync(path.join(externalTarget, 'sentinel.txt'), 'utf8'), 'keep-me\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchClientModulesOnDemand snapshots replaceable bundles while reading installed packages on demand', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-cm-'))
  try {
    const nm = path.join(root, 'node_modules')
    const file = path.join(nm, '@deepseek-ai', 'dsh-client-modules', 'lib', 'index.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'function prepareSource(resource) {',
      '\tlet source = resource.bundle.toString("utf8");',
      '\treturn { source };',
      '}',
      'function lazyBody(produce) {',
      '\tlet result;',
      '\treturn () => {',
      '\t\tresult ??= Promise.resolve().then(produce).catch((error) => {',
      '\t\t\tresult = void 0;',
      '\t\t\tthrow error;',
      '\t\t});',
      '\t\treturn result;',
      '\t};',
      '}',
      'class C {',
      '\ttable = new Map();',
      '\treadClientBundle(packageName, clientPath, read) { return read(); }',
      '\trebuilt(record, id, rev, baseline) {',
      '\t\tconst bundle = readFileSync(record.meta.clientPath);',
      '\t\trecord.baseline = baseline;',
      '\t\trecord.entry = graphRow(id, rev, record.meta);',
      '\t\trecord.bundle = bundle;',
      '\t}',
      '\treconcilePackage(packageName, clientPath, source) {',
      '\t\tthis.table.set(packageName, {',
      '\t\t\tloaderName: source.loaderName,',
      '\t\t\tmeta: { clientPath },',
      '\t\t\tbundle: this.readClientBundle(packageName, clientPath, () => readFileSync(clientPath)),',
      '\t\t});',
      '\t}',
      '}',
    ].join('\n'))
    assert.equal(patchClientModulesOnDemand({ runtimeNodeModules: nm }), true)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /dsh-tavern-client-modules-ondemand-v2/)
    const loadFixture = new Function('readFileSync', 'isAbsolute', 'graphRow', content + '\nreturn { C, prepareSource };')
    const { C, prepareSource } = loadFixture(readFileSync, path.isAbsolute, (id, rev) => ({ id, rev }))
    const registry = new C()
    const clientPath = path.join(root, 'client.js')
    const installedPath = path.join(root, 'installed.js')
    const resource = record => ({ bundle: record.bundle, clientPath: record.meta.clientPath })
    writeFileSync(clientPath, 'old plugin')
    registry.reconcilePackage('demo-panel', clientPath, { loaderName: clientPath })
    const old = resource(registry.table.get('demo-panel'))
    writeFileSync(clientPath, 'new plugin')
    registry.rebuilt(registry.table.get('demo-panel'), 'demo-panel', 'new', {})
    const current = resource(registry.table.get('demo-panel'))
    rmSync(clientPath)
    assert.equal(prepareSource(old).source, 'old plugin')
    assert.equal(prepareSource(current).source, 'new plugin')
    registry.reconcilePackage('installed-package', installedPath, { loaderName: 'installed-package' })
    writeFileSync(installedPath, 'installed')
    const installed = resource(registry.table.get('installed-package'))
    assert.equal(installed.bundle, null)
    assert.equal(prepareSource(installed).source, 'installed')
    assert.equal(patchClientModulesOnDemand({ runtimeNodeModules: nm }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchZodLazyLocales replaces eager locales re-export with lazy Proxy', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-zod-'))
  try {
    const nm = path.join(root, 'node_modules')
    const extFile = path.join(nm, 'zod', 'v4', 'classic', 'external.js')
    const enCjs = path.join(nm, 'zod', 'v4', 'locales', 'en.cjs')
    mkdirSync(path.dirname(extFile), { recursive: true })
    mkdirSync(path.dirname(enCjs), { recursive: true })
    writeFileSync(path.join(nm, 'zod', 'package.json'), JSON.stringify({ name: 'zod', type: 'module' }))
    writeFileSync(extFile, 'export * as locales from "../locales/index.js";\n')
    writeFileSync(enCjs, 'module.exports = { default: () => ({ locale: "en" }) };\n')

    assert.equal(patchZodLazyLocales({ runtimeNodeModules: nm }), true)
    assert.equal(patchZodLazyLocales({ runtimeNodeModules: nm }), false)
    const mod = await import(`file://${extFile}`)
    assert.equal(typeof mod.locales.en, 'function')
    assert.deepEqual(mod.locales.en(), { locale: 'en' })
    assert.equal(mod.locales.nonexistent, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchToolWebLazyTurndown defers turndown import idempotently', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-tw-'))
  try {
    const nm = path.join(root, 'node_modules')
    const file = path.join(nm, '@deepseek-ai', 'dsh-tool-web', 'lib', 'index.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'import TurndownService from "turndown";',
      'import { gfm } from "@joplin/turndown-plugin-gfm";',
      'const turndown = new TurndownService({ headingStyle: "atx" });',
      'turndown.use(gfm);',
      'turndown.addRule("tableRowWithoutSpanExpansion", {',
      '\tfilter: "tr",',
      '\treplacement(content, node) {',
      '\t\tconst row = node;',
      '\t\tconst border = isTableHeadingRow(row) ? Array.from(row.cells, (cell, index) => renderTableCell(tableBorder(cell), index)).join("") : "";',
      '\t\treturn `\\n${content}${border.length > 0 ? `\\n${border}` : ""}`;',
      '\t}',
      '});',
      'function render(content) { return { text: turndown.turndown(content), sourceTruncated: false }; }',
    ].join('\n'))
    assert.equal(patchToolWebLazyTurndown({ runtimeNodeModules: nm }), true)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /dsh-tavern-lazy-turndown-v1/)
    assert.doesNotMatch(content, /import TurndownService from "turndown"/)
    assert.equal(patchToolWebLazyTurndown({ runtimeNodeModules: nm }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchSessionProjectionCacheLazy patches DomainFacility.open idempotently', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-proj-'))
  try {
    const nm = path.join(root, 'node_modules')
    const file = path.join(nm, '@deepseek-ai', 'dsh-storage-domain', 'lib', 'index.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'import z from "@deepseek-ai/schemastery";',
      'class DomainFacility {',
      '\tasync open(spec) {',
      '\t\t\tconst unit = await backend.kv.open(descriptorOf(spec));',
      '\t\t\ttry {',
      '\t\t\t\tconst snapshot = await unit.loadAll();',
      '\t\t\t} finally {}',
      '\t}',
      '}',
    ].join('\n'))
    assert.equal(patchSessionProjectionCacheLazy({ runtimeNodeModules: nm }), true)
    const patchedProj = readFileSync(file, 'utf8')
    assert.match(patchedProj, /dsh-tavern-lazy-projcache-v1/)
    assert.match(patchedProj, /__dshTavernLazyPerRecordMap:\s*true/)
    assert.equal(patchSessionProjectionCacheLazy({ runtimeNodeModules: nm }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('lowMemoryNodeArgs returns V8 low-memory flags unless disabled or already present', () => {
  assert.deepEqual(lowMemoryNodeArgs({ env: {} }), [
    '--optimize-for-size', '--max-semi-space-size=1', '--no-sparkplug', '--lazy-feedback-allocation', '--expose-gc',
  ])
  assert.deepEqual(lowMemoryNodeArgs({ env: { DSH_TAVERN_V8_LOW_MEM: '0' } }), [])
  assert.deepEqual(lowMemoryNodeArgs({ env: { NODE_OPTIONS: '--max-semi-space-size=4' } }), [
    '--optimize-for-size', '--no-sparkplug', '--lazy-feedback-allocation', '--expose-gc',
  ])
})

test('lowMemoryProcessEnv sets platform native allocator flags unless disabled or already set', () => {
  assert.deepEqual(lowMemoryProcessEnv({ platform: 'darwin', env: {} }), { MallocSpaceEfficient: '1' })
  assert.deepEqual(lowMemoryProcessEnv({ platform: 'darwin', env: { MallocSpaceEfficient: '0' } }), {})
  assert.deepEqual(lowMemoryProcessEnv({ platform: 'linux', env: {} }), { MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '131072' })
  assert.deepEqual(lowMemoryProcessEnv({ platform: 'darwin', env: { DSH_TAVERN_V8_LOW_MEM: '0' } }), {})
})

test('patchZodLazyLocales also patches nested @deepseek-ai/*/node_modules/zod copies', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-zod-nested-'))
  try {
    const nestedFile = path.join(root, '@deepseek-ai', 'dsh-action-cards', 'node_modules', 'zod', 'v4', 'classic', 'external.js')
    mkdirSync(path.dirname(nestedFile), { recursive: true })
    writeFileSync(nestedFile, 'export * as locales from "../locales/index.js";\n')
    assert.equal(patchZodLazyLocales({ runtimeNodeModules: root }), true)
    assert.equal(patchZodLazyLocales({ runtimeNodeModules: root }), false)
    assert.match(readFileSync(nestedFile, 'utf8'), /dsh-tavern-zod-lazy-locales-v1/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('patchToolCordisLazyCatalog defers api-catalog.js import idempotently', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-cordis-cat-'))
  try {
    const file = path.join(root, '@deepseek-ai', 'dsh-tool-cordis', 'lib', 'types', 'providers.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'import { EVENT_API, queryEventApi, queryServiceApi } from "./api-catalog.js";',
      "const HOST_EVENTS = EVENT_API.filter(event => !event.name.startsWith('cordis/'));",
      "export function hostInspectProviders() { return [input => queryServiceApi(readExact(input, 'service')), input => queryEventApi(readExact(input, 'event'), HOST_EVENTS)]; }",
    ].join('\n'))
    assert.equal(patchToolCordisLazyCatalog({ runtimeNodeModules: root }), true)
    assert.equal(patchToolCordisLazyCatalog({ runtimeNodeModules: root }), false)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /dsh-tavern-lazy-cordis-catalog-v1/)
    assert.match(content, /await import\("\.\/api-catalog\.js"\)/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('escapeNonAsciiToLatin1 converts non-ASCII regex literals to pure ASCII escapes', () => {
  const src = '/^【世界书】/u.test("【世界书】")'
  const escaped = escapeNonAsciiToLatin1(src)
  assert.equal(/[^\x00-\x7f]/.test(escaped), false)
  assert.equal(eval(escaped), true)
})

test('buildTavernServerBundle produces pure ASCII cached bundle and reuses cache on second call', async t => {
  const esbuildPath = path.resolve('node_modules', 'esbuild', 'lib', 'main.js')
  if (!existsSync(esbuildPath)) {
    t.skip('esbuild not installed in pure-node checkout')
    return
  }
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-bundle-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const cacheDir = path.join(root, 'cache')
    mkdirSync(path.join(pluginDir, 'lib'), { recursive: true })
    writeFileSync(path.join(pluginDir, 'lib', 'helper.js'), 'export const re = /^【测试】/;\nexport const url = import.meta.url;\n')
    writeFileSync(path.join(pluginDir, 'lib', 'index.js'), 'import { re, url } from "./helper.js";\nexport const match = s => re.test(s);\nexport const metaUrl = url;\n')
    const first = await buildTavernServerBundle({ tavernPluginDir: pluginDir, cacheDir, esbuildModulePath: esbuildPath })
    assert.ok(first)
    const bundleCode = readFileSync(first, 'utf8')
    assert.equal(/[^\x00-\x7f]/.test(bundleCode), false, 'bundle must be pure 1-byte ASCII')
    const loaded = await import(new URL(`file://${first}`).href)
    assert.equal(loaded.match('【测试】'), true)
    assert.match(loaded.metaUrl, /helper\.js$/)
    const second = await buildTavernServerBundle({ tavernPluginDir: pluginDir, cacheDir, esbuildModulePath: esbuildPath })
    assert.equal(second, first)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('RUNTIME_MINIFY_PROTECTED_PACKAGES protects 0.2.3+/0.3.0+ split session and anchor-patched packages', () => {
  for (const pkg of [
    'dsh-attachment-local',
    'dsh-session-store',
    'dsh-session-data',
    'dsh-session-data-persisted',
    'dsh-llm-deepseek',
    'dsh-client-ui-theme',
  ]) {
    assert.equal(RUNTIME_MINIFY_PROTECTED_PACKAGES.has(pkg), true, `${pkg} must be protected from minification`)
  }
})

test('patchClientModulesOnDemand supports DSH 0.3.0-alpha.1 rebuilt() layout and patchToolCordisLazyCatalog skips cleanly when providers.js is removed', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-cm-030-'))
  try {
    const nm = path.join(root, 'node_modules')
    const file = path.join(nm, '@deepseek-ai', 'dsh-client-modules', 'lib', 'index.js')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, [
      'function prepareSource(resource) {',
      '\tlet source = resource.bundle.toString("utf8");',
      '\treturn { source };',
      '}',
      'function lazyBody(produce) {',
      '\tlet result;',
      '\treturn () => {',
      '\t\tresult ??= Promise.resolve().then(produce).catch((error) => {',
      '\t\t\tresult = void 0;',
      '\t\t\tthrow error;',
      '\t\t});',
      '\t\treturn result;',
      '\t};',
      '}',
      'class C {',
      '\trebuilt(id) {',
      '\t\tconst bundle = readFileSync(record.meta.clientPath);',
      '\t\trecord.baseline = baseline;',
      '\t\trecord.entry = {',
      '\t\t\t...record.entry,',
      '\t\t\trev,',
      '\t\t\turl: comboReference([id], rev)',
      '\t\t};',
      '\t\trecord.bundle = bundle;',
      '\t}',
      '\treconcilePackage() {',
      '\t\tthis.table.set(packageName, {',
      '\t\t\tbundle: this.readClientBundle(packageName, clientPath, () => readFileSync(clientPath)),',
      '\t\t});',
      '\t}',
      '}',
    ].join('\n'))
    assert.equal(patchClientModulesOnDemand({ runtimeNodeModules: nm }), true)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /dsh-tavern-client-modules-ondemand-v2/)
    assert.match(content, /record\.bundle = bundle;/)
    assert.match(content, /dshTavernMutableClientSource\(source\.loaderName\)/)
    const v1 = content
      .replace(/function dshTavernMutableClientSource\(name\) \{[^}]+\}\n/, '')
      .replace('ondemand-v2', 'ondemand-v1')
      .replace(/^.*const bundle = dshTavernMutableClientSource.*\n/m, '')
      .replace('record.bundle = bundle;', 'record.bundle = null;')
      .replace(/^\t\t\tbundle: dshTavernMutableClientSource.*,$/m, '\t\t\tbundle: null,')
    writeFileSync(file, v1)
    assert.equal(patchClientModulesOnDemand({ runtimeNodeModules: nm }), true)
    assert.equal(readFileSync(file, 'utf8'), content)
    assert.equal(patchClientModulesOnDemand({ runtimeNodeModules: nm }), false)

    // DSH 0.2.3-alpha.2+ / 0.3.0-alpha.1 removed lib/types/providers.js from dsh-tool-cordis.
    mkdirSync(path.join(nm, '@deepseek-ai', 'dsh-tool-cordis', 'lib'), { recursive: true })
    assert.equal(patchToolCordisLazyCatalog({ runtimeNodeModules: nm }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hasExternalPatchMarker detects third-party patch and opt-out markers without false positives', () => {
  assert.equal(hasExternalPatchMarker('// [dsh-purge] patched\nexport const x = 1\n'), true)
  assert.equal(hasExternalPatchMarker('/* dsh-purge */\nexport const x = 1\n'), true)
  assert.equal(hasExternalPatchMarker('/* DSH-PURGE v2 */\nexport const x = 1\n'), true)
  assert.equal(hasExternalPatchMarker('/* dsh-no-minify */\nexport const x = 1\n'), true)
  assert.equal(hasExternalPatchMarker('// @dsh-no-minify\nexport const x = 1\n'), true)
  assert.equal(hasExternalPatchMarker('// @DSH-NO-MINIFY: keep original formatting\nexport const x = 1\n'), true)

  assert.equal(hasExternalPatchMarker('export function normalCode(value) {\n  return value + 1\n}\n'), false)
  assert.equal(hasExternalPatchMarker('const foo_dsh-no-minify = 1\n'), false)
  assert.equal(hasExternalPatchMarker(''), false)
  assert.equal(hasExternalPatchMarker(null), false)
})

test('minifyRuntimePackages skips externally patched files, honors env opt-out and exclude lists, and stays idempotent', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-minify-'))
  try {
    const nm = path.join(root, 'node_modules')
    const stubEsbuild = path.join(root, 'stub-esbuild.mjs')
    writeFileSync(stubEsbuild, [
      'export async function transform(code) {',
      '  const stripped = code.replace(/\\/\\*[\\s\\S]*?\\*\\//g, "").replace(/\\/\\/[^\\n]*/g, "").replace(/\\s+/g, " ").trim()',
      '  return { code: stripped }',
      '}',
      '',
    ].join('\n'))

    const padding = Array.from({ length: 20 }, (_, i) => `  const line${i} = "padding-value-${i}";`).join('\n')
    const normalSource = `// normal upstream comment\nexport function normal() {\n${padding}\n  return line0;\n}\n`
    const purgeSource = `// [dsh-purge] custom patch\nexport function purged() {\n${padding}\n  return line0;\n}\n`
    const noMinifySource = `/* dsh-no-minify */\nexport function optedOut() {\n${padding}\n  return line0;\n}\n`
    const excludedBareSource = `export function excludedBare() {\n${padding}\n  return line0;\n}\n`
    const excludedScopedSource = `export function excludedScoped() {\n${padding}\n  return line0;\n}\n`
    const excludedParamSource = `export function excludedParam() {\n${padding}\n  return line0;\n}\n`

    const writePkgFile = (pkg, rel, content) => {
      const file = path.join(nm, '@deepseek-ai', pkg, 'lib', rel)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, content, 'utf8')
      return file
    }

    const normalFile = writePkgFile('dsh-normal', 'index.js', normalSource)
    const purgeFile = writePkgFile('dsh-with-purge', 'index.js', purgeSource)
    const noMinifyFile = writePkgFile('dsh-with-optout', 'index.js', noMinifySource)
    const excludedBareFile = writePkgFile('dsh-exclude-bare', 'index.js', excludedBareSource)
    const excludedScopedFile = writePkgFile('dsh-exclude-scoped', 'index.js', excludedScopedSource)
    const excludedParamFile = writePkgFile('dsh-exclude-param', 'index.js', excludedParamSource)

    // DSH_TAVERN_RUNTIME_MINIFY=0 disables all minification.
    const disabled = await minifyRuntimePackages({
      runtimeNodeModules: nm,
      esbuildModulePath: stubEsbuild,
      env: { DSH_TAVERN_RUNTIME_MINIFY: '0' },
    })
    assert.deepEqual(disabled, { minified: 0 })
    assert.equal(readFileSync(normalFile, 'utf8'), normalSource)

    // Normal run minifies only unprotected, unpatched, non-excluded files.
    const first = await minifyRuntimePackages({
      runtimeNodeModules: nm,
      esbuildModulePath: stubEsbuild,
      excludePackages: ['dsh-exclude-param'],
      env: { DSH_TAVERN_MINIFY_EXCLUDE: 'dsh-exclude-bare, @deepseek-ai/dsh-exclude-scoped' },
    })
    assert.deepEqual(first, { minified: 1 })
    assert.match(readFileSync(normalFile, 'utf8'), /\/\*dsh-min1\*\/$/)
    assert.equal(readFileSync(purgeFile, 'utf8'), purgeSource)
    assert.equal(readFileSync(noMinifyFile, 'utf8'), noMinifySource)
    assert.equal(readFileSync(excludedBareFile, 'utf8'), excludedBareSource)
    assert.equal(readFileSync(excludedScopedFile, 'utf8'), excludedScopedSource)
    assert.equal(readFileSync(excludedParamFile, 'utf8'), excludedParamSource)

    // Second run is idempotent.
    const second = await minifyRuntimePackages({
      runtimeNodeModules: nm,
      esbuildModulePath: stubEsbuild,
      excludePackages: ['dsh-exclude-param'],
      env: { DSH_TAVERN_MINIFY_EXCLUDE: 'dsh-exclude-bare, @deepseek-ai/dsh-exclude-scoped' },
    })
    assert.deepEqual(second, { minified: 0 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('minifyRuntimePackages preserves externally patched files with real esbuild when installed', async t => {
  const esbuildPath = path.resolve('node_modules', 'esbuild', 'lib', 'main.js')
  if (!existsSync(esbuildPath)) {
    t.skip('esbuild not installed in pure-node checkout')
    return
  }
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-minify-esbuild-'))
  try {
    const nm = path.join(root, 'node_modules')
    const padding = Array.from({ length: 20 }, (_, i) => `  const line${i} = "padding-value-${i}";`).join('\n')
    const normalSource = `export function normal() {\n${padding}\n  return line0;\n}\n`
    const purgeSource = `// [dsh-purge]\nexport function purged() {\n${padding}\n  return line0;\n}\n`

    const normalFile = path.join(nm, '@deepseek-ai', 'dsh-normal', 'lib', 'index.js')
    const purgeFile = path.join(nm, '@deepseek-ai', 'dsh-purged', 'lib', 'index.js')
    mkdirSync(path.dirname(normalFile), { recursive: true })
    mkdirSync(path.dirname(purgeFile), { recursive: true })
    writeFileSync(normalFile, normalSource, 'utf8')
    writeFileSync(purgeFile, purgeSource, 'utf8')

    const res = await minifyRuntimePackages({
      runtimeNodeModules: nm,
      esbuildModulePath: esbuildPath,
      env: {},
    })
    assert.deepEqual(res, { minified: 1 })
    assert.match(readFileSync(normalFile, 'utf8'), /\/\*dsh-min1\*\/$/)
    assert.equal(readFileSync(purgeFile, 'utf8'), purgeSource)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
