import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  appDependencyFingerprint,
  canReuseAppDependencies,
  canReusePluginHostDependencies,
  canReuseProfileDependencies,
  writePluginHostDependencyStamp,
  writeProfileDependencyStamp,
} from '../bin/dependency-fingerprint.mjs'
import { prepare, swap, rollback, commit } from '../bin/staged-app-install.mjs'

function write(root, relative, text = relative) {
  const file = path.join(root, ...relative.split('/'))
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function makeAppFixture(root, { version = '3.5.0', depVersion = '1.0.0', patchBody = 'diff --git a/x b/x\n', codeBody = 'v1' } = {}) {
  write(root, 'package.json', JSON.stringify({
    name: 'dsh-profile-tavern',
    version,
    dependencies: { 'fake-runtime-dep': depVersion },
    devDependencies: { 'dsh-tavern-plugin': 'link:./tavern-plugin' },
  }, null, 2))
  write(root, 'pnpm-lock.yaml', `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      fake-runtime-dep: ${depVersion}\n`)
  write(root, 'pnpm-workspace.yaml', 'packages:\n  - .\n')
  write(root, 'patches/demo.patch', patchBody)
  write(root, 'tavern-plugin/package.json', JSON.stringify({
    name: 'dsh-tavern-plugin',
    version,
    dependencies: { 'fake-runtime-dep': depVersion },
  }, null, 2))
  write(root, 'tavern-plugin/lib/index.js', `export const code = ${JSON.stringify(codeBody)}\n`)
  write(root, 'bin/dsh-tavern.mjs', `// ${codeBody}\n`)
}

function installFakeNodeModules(appDir) {
  write(appDir, 'node_modules/.modules.yaml', 'layoutVersion: 5\n')
  write(appDir, 'node_modules/fake-runtime-dep/package.json', JSON.stringify({ name: 'fake-runtime-dep', version: '1.0.0', main: 'index.js' }))
  write(appDir, 'node_modules/fake-runtime-dep/index.js', 'module.exports = { ok: true }\n')
  symlinkSync(path.join(appDir, 'tavern-plugin'), path.join(appDir, 'node_modules', 'dsh-tavern-plugin'), process.platform === 'win32' ? 'junction' : 'dir')
  write(appDir, 'tavern-plugin/node_modules/host-marker.txt', 'kept-host-deps')
}

test('appDependencyFingerprint ignores code and version bumps but invalidates on dep, lockfile, workspace or patch edits', t => {
  const base = mkdtempSync(path.join(tmpdir(), 'tavern-dep-fp-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const a = path.join(base, 'a')
  const b = path.join(base, 'b')
  const c = path.join(base, 'c')
  const d = path.join(base, 'd')
  makeAppFixture(a, { version: '3.5.0', codeBody: 'old-code' })
  makeAppFixture(b, { version: '3.5.1', codeBody: 'new-code-with-bugfixes' })
  makeAppFixture(c, { version: '3.5.1', depVersion: '1.0.1' })
  makeAppFixture(d, { version: '3.5.1', patchBody: 'diff --git a/y b/y\n' })

  assert.equal(appDependencyFingerprint(a), appDependencyFingerprint(b))
  assert.notEqual(appDependencyFingerprint(a), appDependencyFingerprint(c))
  assert.notEqual(appDependencyFingerprint(a), appDependencyFingerprint(d))
})

test('canReuseAppDependencies + swap(carryNodeModules) reuses node_modules and rollback restores them identically', t => {
  const base = mkdtempSync(path.join(tmpdir(), 'tavern-carry-nm-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const app = path.join(base, 'apps', 'dsh-tavern')
  const v1 = path.join(base, 'source-v1')
  const v2 = path.join(base, 'source-v2')
  makeAppFixture(v1, { version: '3.5.0', codeBody: 'v1' })
  makeAppFixture(v2, { version: '3.5.1', codeBody: 'v2' })

  prepare({ app, source: v1 })
  swap(app)
  commit(app)
  installFakeNodeModules(app)

  const staging = prepare({ app, source: v2 })
  assert.equal(canReuseAppDependencies(app, staging).ok, true)
  assert.equal(canReuseAppDependencies(app, staging, { env: { DSH_TAVERN_FORCE_INSTALL_DEPS: '1' } }).ok, false)

  const checkCli = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'bin', 'staged-app-install.mjs'), 'can-reuse-dependencies', '--app', app], { encoding: 'utf8' })
  assert.equal(checkCli.status, 0, checkCli.stderr)

  const moved = swap(app, { carryNodeModules: true })
  assert.ok(moved.includes('node_modules'))
  assert.ok(moved.includes('tavern-plugin/node_modules'))
  assert.equal(readFileSync(path.join(app, 'tavern-plugin/lib/index.js'), 'utf8'), 'export const code = "v2"\n')
  assert.equal(readFileSync(path.join(app, 'node_modules/fake-runtime-dep/index.js'), 'utf8'), 'module.exports = { ok: true }\n')
  assert.equal(readFileSync(path.join(app, 'tavern-plugin/node_modules/host-marker.txt'), 'utf8'), 'kept-host-deps')
  assert.equal(existsSync(path.join(app + '.previous', 'node_modules')), false, 'previous directory no longer carries thousands of node_modules files')

  // Rollback restores both v1 code and node_modules identically.
  assert.equal(rollback(app), true)
  assert.equal(readFileSync(path.join(app, 'tavern-plugin/lib/index.js'), 'utf8'), 'export const code = "v1"\n')
  assert.equal(readFileSync(path.join(app, 'node_modules/fake-runtime-dep/index.js'), 'utf8'), 'module.exports = { ok: true }\n')
  assert.equal(readFileSync(path.join(app, 'tavern-plugin/node_modules/host-marker.txt'), 'utf8'), 'kept-host-deps')
})

test('plugin host and profile dependency stamps reuse unchanged installs and invalidate on dependency changes', t => {
  const base = mkdtempSync(path.join(tmpdir(), 'tavern-stamp-reuse-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))

  const pluginDir = path.join(base, 'tavern-plugin')
  write(pluginDir, 'package.json', JSON.stringify({ name: 'dsh-tavern-plugin', dependencies: { 'ordinary-dep': '1.0.0' } }))
  write(pluginDir, 'node_modules/ordinary-dep/package.json', JSON.stringify({ name: 'ordinary-dep', main: 'index.js' }))
  write(pluginDir, 'node_modules/ordinary-dep/index.js', 'module.exports = 1\n')
  write(pluginDir, 'node_modules/@deepseek-ai/dsh-agent/package.json', JSON.stringify({ name: '@deepseek-ai/dsh-agent' }))
  const overrides = { '@deepseek-ai/dsh-agent': 'link:/host/v1/dsh-agent' }
  const firstHost = canReusePluginHostDependencies({ pluginDirectory: pluginDir, overrides })
  assert.equal(firstHost.ok, false)
  writePluginHostDependencyStamp(pluginDir, firstHost.fingerprint)
  assert.equal(canReusePluginHostDependencies({ pluginDirectory: pluginDir, overrides }).ok, true)
  assert.equal(canReusePluginHostDependencies({ pluginDirectory: pluginDir, overrides: { '@deepseek-ai/dsh-agent': 'link:/host/v2/dsh-agent' } }).ok, false)

  const profileDir = path.join(base, 'profiles', 'tavern')
  const linkedPkg = path.join(base, 'linked-plugin')
  write(linkedPkg, 'package.json', JSON.stringify({ name: 'dsh-tavern-plugin', dependencies: { foo: '1.0.0' } }))
  const manifest = { name: 'dsh-profile-tavern', dependencies: { 'dsh-tavern-plugin': `link:${linkedPkg.replaceAll('\\', '/')}` } }
  const workspaceText = 'packages:\n  - .\n'
  write(profileDir, 'node_modules/.modules.yaml', 'layoutVersion: 5\n')
  write(profileDir, 'node_modules/dsh-tavern-plugin/package.json', JSON.stringify({ name: 'dsh-tavern-plugin' }))

  const firstProfile = canReuseProfileDependencies({ profileDir, manifest, workspaceText })
  assert.equal(firstProfile.ok, false)
  writeProfileDependencyStamp(profileDir, firstProfile.fingerprint)
  assert.equal(canReuseProfileDependencies({ profileDir, manifest, workspaceText }).ok, true)

  // Updating a dependency inside the linked plugin invalidates the profile stamp.
  write(linkedPkg, 'package.json', JSON.stringify({ name: 'dsh-tavern-plugin', dependencies: { foo: '2.0.0' } }))
  assert.equal(canReuseProfileDependencies({ profileDir, manifest, workspaceText }).ok, false)
})
