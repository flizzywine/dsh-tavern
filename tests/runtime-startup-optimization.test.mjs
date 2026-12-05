import test from 'node:test'
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { compileCacheEnv, deduplicateRuntimePackages, patchAppBootResolutionCache } from '../bin/runtime-startup-optimization.mjs'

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
