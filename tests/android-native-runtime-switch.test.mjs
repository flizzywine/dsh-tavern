import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installCliRuntime } from '../bin/cli-runtime.mjs'
import { adaptedDshVersion, assertCompatibleDshVersion, dshCompatibilityNotice } from '../bin/dsh-compatibility.mjs'
import { installPluginDependencies } from '../bin/plugin-dependencies.mjs'
import { compareSemver, ensureRuntimeSlots, evaluateRuntimeCompatibility } from '../android/native/shims/source-update.mjs'

const TOOL = fileURLToPath(new URL('../android/native/shims/source-update.mjs', import.meta.url))
const REPO = fileURLToPath(new URL('..', import.meta.url))

function runTool(root, ...args) {
  const out = execFileSync(process.execPath, [TOOL, ...args, '--root', root], { encoding: 'utf8' })
  const line = out.trim().split(/\r?\n/).filter(l => l.startsWith('RESULT ')).pop()
  assert.ok(line, `工具未输出 RESULT：\n${out}`)
  return JSON.parse(line.slice(7))
}

async function readRuntimeLink(root) {
  return (await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))).replaceAll('\\', '/')
}

function findLatestAndroidJar(platformsDir) {
  return readdirSync(platformsDir)
    .filter(name => name.startsWith('android-'))
    .map(name => ({ name, jar: path.join(platformsDir, name, 'android.jar') }))
    .filter(({ jar }) => existsSync(jar))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .pop()?.jar || ''
}

async function put(file, content = '') {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
}

async function makeFakeDshRuntime(runtimeDir, version) {
  const dshDir = path.join(runtimeDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh')
  await put(path.join(dshDir, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh',
    version,
    bin: { dsh: 'lib/bin.js' },
  }, null, 2))
  await put(path.join(dshDir, 'lib', 'bin.js'), `#!/usr/bin/env node\nconsole.log(${JSON.stringify(version)})\n`)
  await mkdir(path.join(runtimeDir, 'bin'), { recursive: true })
  await symlink('../lib/node_modules/@deepseek-ai/dsh/lib/bin.js', path.join(runtimeDir, 'bin', 'dsh'))
  for (const [name, exp] of [
    ['dsh-agent', 'agentEvents'],
    ['dsh-tools', 'defineTool'],
    ['dsh-skill-filesystem', 'FileSystemSkillProvider'],
    ['dsh-subagent', 'snapshotSubagentDescriptor'],
    ['dsh-typert-protocol', 'TypertRemoteService'],
  ]) {
    const pkgDir = path.join(runtimeDir, 'lib', 'node_modules', '@deepseek-ai', name)
    await put(path.join(pkgDir, 'package.json'), JSON.stringify({
      name: `@deepseek-ai/${name}`, version, type: 'module', exports: './index.js',
    }))
    await put(path.join(pkgDir, 'index.js'), `export function ${exp}() { return ${JSON.stringify(version)} }\n`)
  }
}

async function makeApkRoot(t, { compat, legacyLayout = false, bundledVersion = '0.2.2-rc.5' } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-rt-switch-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const compatDoc = compat || JSON.parse(await readFile(path.join(REPO, 'config', 'dsh-compatibility.json'), 'utf8'))
  await put(path.join(root, 'src', 'config', 'dsh-compatibility.json'), JSON.stringify(compatDoc, null, 2))
  await put(path.join(root, 'src', '.native-source.json'), JSON.stringify({
    revision: '1'.repeat(40), sequence: 100, version: '3.7.0', fingerprint: 'fp-src-v1', branch: 'main', from: 'apk',
  }))
  await put(path.join(root, 'home', '.dsh-tavern', 'settings.yaml'), 'theme: warm\n')
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'cordis.patch.yml'), 'user-model: deepseek\n')
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'package.json'), JSON.stringify({
    name: 'dsh-profile-tavern', dshTavern: { dshVersion: bundledVersion },
  }))
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'pnpm-lock.yaml'), `lock: ${bundledVersion}\n`)
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'),
    JSON.stringify({ name: 'dsh-better-sidebar', version: bundledVersion.startsWith('0.3') ? '0.35.1' : '0.33.0' }))
  await put(path.join(root, 'src', 'tavern-plugin', 'node_modules', '.dsh-host-deps.json'),
    JSON.stringify({ version: 1, fingerprint: 'host-fp-old' }))

  if (legacyLayout) {
    await makeFakeDshRuntime(path.join(root, 'home', '.dsh-tavern', 'runtime'), bundledVersion)
  } else {
    const slotDir = path.join(root, 'runtimes', bundledVersion)
    await makeFakeDshRuntime(path.join(slotDir, 'runtime'), bundledVersion)
    await put(path.join(slotDir, '.runtime-meta.json'), JSON.stringify({
      id: bundledVersion, version: bundledVersion, label: `DSH ${bundledVersion}`, channel: 'stable', from: 'apk',
    }))
    await put(path.join(root, 'active-runtime.json'), JSON.stringify({ active: bundledVersion, bundled: bundledVersion }))
    await symlink(`../../runtimes/${bundledVersion}/runtime`, path.join(root, 'home', '.dsh-tavern', 'runtime'), 'dir')
  }
  return root
}

test('DSH_TAVERN_KEEP_CLI_RUNTIME=1 放行范围内 DSH 版本并按版本线校验 Node 要求', () => {
  assert.throws(() => assertCompatibleDshVersion('0.3.0-rc.2', 'cli', '24.24.0', { keepCliRuntime: false }), /独立 DSH 版本不符/)
  assert.doesNotThrow(() => assertCompatibleDshVersion('0.3.0-rc.2', 'cli', '24.24.0', { keepCliRuntime: true }))
  assert.doesNotThrow(() => assertCompatibleDshVersion('0.4.0-alpha.1', 'cli', '24.24.0', { keepCliRuntime: true }))
  assert.doesNotThrow(() => assertCompatibleDshVersion('0.4.0-alpha.2', 'cli', '24.24.0', { keepCliRuntime: true }))
  assert.throws(() => assertCompatibleDshVersion('0.3.0-rc.2', 'cli', '24.10.0', { keepCliRuntime: true }), /需要 Node\.js/)
  assert.throws(() => assertCompatibleDshVersion('0.4.0-alpha.1', 'cli', '24.10.0', { keepCliRuntime: true }), /需要 Node\.js/)
  assert.throws(() => assertCompatibleDshVersion('0.4.0-alpha.2', 'cli', '24.10.0', { keepCliRuntime: true }), /需要 Node\.js/)
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']) {
    assert.doesNotThrow(() => assertCompatibleDshVersion(version, 'cli', '24.24.0', { keepCliRuntime: true }))
    assert.throws(() => assertCompatibleDshVersion(version, 'cli', '24.10.0', { keepCliRuntime: true }), /需要 Node\.js/)
    assert.match(dshCompatibilityNotice(version, 'cli', { keepCliRuntime: true }), /在支持范围内/)
  }
  assert.throws(() => assertCompatibleDshVersion('0.4.0-rc.3', 'cli', '24.24.0', { keepCliRuntime: true }), /不在支持范围内/)
  assert.throws(() => assertCompatibleDshVersion('0.4.0-alpha.3', 'cli', '24.24.0', { keepCliRuntime: true }), /不在支持范围内/)
  assert.throws(() => assertCompatibleDshVersion('0.4.1-alpha.3', 'cli', '24.24.0', { keepCliRuntime: true }), /不在支持范围内/)
  assert.throws(() => assertCompatibleDshVersion('0.5.0-alpha.1', 'cli', '24.24.0', { keepCliRuntime: true }), /不在支持范围内/)
  assert.throws(() => assertCompatibleDshVersion('0.5.0', 'cli', '24.24.0', { keepCliRuntime: true }), /不在支持范围内/)
  assert.match(dshCompatibilityNotice('0.3.0-rc.2', 'cli', { keepCliRuntime: true }), /在支持范围内/)
  assert.match(dshCompatibilityNotice('0.4.0-alpha.1', 'cli', { keepCliRuntime: true }), /在支持范围内/)
  assert.match(dshCompatibilityNotice('0.4.0-alpha.2', 'cli', { keepCliRuntime: true }), /在支持范围内/)
  assert.equal(adaptedDshVersion.length > 0, true)
})

test('installCliRuntime 在 keepExisting=true 下复用范围内健康运行时，不触发 npm ci', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cli-keep-rt-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const runtimeRoot = path.join(dir, 'runtime')
  await makeFakeDshRuntime(runtimeRoot, '0.3.0-rc.2')

  const tx = await installCliRuntime({
    root: runtimeRoot,
    platform: 'linux',
    keepExisting: true,
    run() { assert.fail('keepExisting 模式下不应调用 npm ci') },
  })
  assert.equal(tx.reused, true)
  assert.equal(existsSync(tx.command), true)

  const missingRoot = path.join(dir, 'missing')
  await assert.rejects(() => installCliRuntime({
    root: missingRoot,
    platform: 'linux',
    keepExisting: true,
    run() { assert.fail('缺失时也不应静默调用 npm ci') },
  }), /缺失或不在支持范围内/)
})

test('installPluginDependencies 在非宿主依赖完整时原地离线更新 5 个宿主软链接，不调用 pnpm', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'plugin-relink-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rtA = path.join(dir, 'runtimes', '0.2.2-rc.5', 'runtime')
  const rtB = path.join(dir, 'runtimes', '0.3.0-rc.2', 'runtime')
  await makeFakeDshRuntime(rtA, '0.2.2-rc.5')
  await makeFakeDshRuntime(rtB, '0.3.0-rc.2')

  const pluginDir = path.join(dir, 'src', 'tavern-plugin')
  await put(path.join(pluginDir, 'package.json'), JSON.stringify({
    name: 'dsh-tavern-plugin',
    private: true,
    dependencies: {
      'local-extra': '1.0.0',
      '@deepseek-ai/dsh-agent': '>=0.2.0-rc.1 <0.5.0-0',
      '@deepseek-ai/dsh-tools': '>=0.2.0-rc.1 <0.5.0-0',
      '@deepseek-ai/dsh-skill-filesystem': '>=0.2.0-rc.1 <0.5.0-0',
      '@deepseek-ai/dsh-subagent': '>=0.2.0-rc.1 <0.5.0-0',
      '@deepseek-ai/dsh-typert-protocol': '>=0.2.0-rc.1 <0.5.0-0',
    },
  }))
  await put(path.join(pluginDir, 'node_modules', '.modules.yaml'), 'storeDir: /tmp/store\n')
  await put(path.join(pluginDir, 'node_modules', 'local-extra', 'package.json'), '{"name":"local-extra","version":"1.0.0","main":"index.js"}')
  await put(path.join(pluginDir, 'node_modules', 'local-extra', 'index.js'), 'module.exports = 1\n')

  let pnpmCalls = 0
  await installPluginDependencies({
    pluginDirectory: pluginDir,
    dsh: path.join(rtA, 'bin', 'dsh'),
    host: 'cli',
    run() { pnpmCalls++ },
  })
  assert.equal(pnpmCalls, 0, '初次原地更新 5 个宿主软链接不应调用 pnpm')
  assert.equal(
    await realpath(path.join(pluginDir, 'node_modules', '@deepseek-ai', 'dsh-agent')),
    await realpath(path.join(rtA, 'lib', 'node_modules', '@deepseek-ai', 'dsh-agent')),
  )

  await installPluginDependencies({
    pluginDirectory: pluginDir,
    dsh: path.join(rtB, 'bin', 'dsh'),
    host: 'cli',
    run() { pnpmCalls++ },
  })
  assert.equal(pnpmCalls, 0, '切换运行时后原地重连 5 个宿主软链接也不应调用 pnpm')
  assert.equal(
    await realpath(path.join(pluginDir, 'node_modules', '@deepseek-ai', 'dsh-agent')),
    await realpath(path.join(rtB, 'lib', 'node_modules', '@deepseek-ai', 'dsh-agent')),
  )
})

test('旧版单目录布局自动迁移为多槽位软链接，并准确评估运行时兼容性', async (t) => {
  const root = await makeApkRoot(t, { legacyLayout: true, bundledVersion: '0.2.2-rc.5' })
  const listed = runTool(root, 'runtime-list', '--node-version', '24.24.0')
  assert.equal(listed.kind, 'runtime-list')
  assert.equal(listed.active, '0.2.2-rc.5')
  assert.equal(listed.bundled, '0.2.2-rc.5')
  assert.equal(listed.installed.length, 1)
  assert.equal(listed.installed[0].active, true)
  assert.equal(listed.installed[0].compatible, true)

  const linkStat = await lstat(path.join(root, 'home', '.dsh-tavern', 'runtime'))
  assert.equal(linkStat.isSymbolicLink(), true)
  assert.equal(await readRuntimeLink(root), '../../runtimes/0.2.2-rc.5/runtime')

  const badNode = await evaluateRuntimeCompatibility(root, '0.3.0-rc.2', { nodeVersion: '24.10.0' })
  assert.equal(badNode.compatible, false)
  assert.equal(badNode.needsApkForNode, true)
  const goodNode = await evaluateRuntimeCompatibility(root, '0.3.0-rc.2', { nodeVersion: '24.24.0' })
  assert.equal(goodNode.compatible, true)
  const badNodeAlpha2 = await evaluateRuntimeCompatibility(root, '0.4.0-alpha.2', { nodeVersion: '24.10.0' })
  assert.equal(badNodeAlpha2.compatible, false)
  assert.equal(badNodeAlpha2.needsApkForNode, true)
  const goodNodeAlpha2 = await evaluateRuntimeCompatibility(root, '0.4.0-alpha.2', { nodeVersion: '24.24.0' })
  assert.equal(goodNodeAlpha2.compatible, true)
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']) {
    const badNode = await evaluateRuntimeCompatibility(root, version, { nodeVersion: '24.10.0' })
    assert.equal(badNode.compatible, false)
    assert.equal(badNode.needsApkForNode, true)
    const goodNode = await evaluateRuntimeCompatibility(root, version, { nodeVersion: '24.24.0' })
    assert.equal(goodNode.compatible, true)
  }
  const unsupportedAlpha3 = await evaluateRuntimeCompatibility(root, '0.4.0-alpha.3', { nodeVersion: '24.24.0' })
  assert.equal(unsupportedAlpha3.compatible, false)
  const unsupported041Alpha3 = await evaluateRuntimeCompatibility(root, '0.4.1-alpha.3', { nodeVersion: '24.24.0' })
  assert.equal(unsupported041Alpha3.compatible, false)
  assert.ok(compareSemver('0.2.2-rc.5', '0.3.0-rc.2') < 0)
  assert.ok(compareSemver('0.4.0-alpha.1', '0.4.0-alpha.2') < 0)
  assert.ok(compareSemver('0.4.0-alpha.2', '0.4.0-rc.1') < 0)
})

test('多槽位切换与离线切回：保留用户 cordis.patch.yml，二次互切复用离线 profile-slot', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.2.2-rc.5' })
  const slot03 = path.join(root, 'runtimes', '0.3.0-rc.2')
  await makeFakeDshRuntime(path.join(slot03, 'runtime'), '0.3.0-rc.2')
  await put(path.join(slot03, '.runtime-meta.json'), JSON.stringify({
    id: '0.3.0-rc.2', version: '0.3.0-rc.2', label: 'DSH 0.3.0-rc.2', channel: 'preview', from: 'download',
  }))

  // 1) 第一次从 0.2.2-rc.5 切到 0.3.0-rc.2
  const prep1 = runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  assert.equal(prep1.kind, 'runtime-switch-prepared')
  assert.equal(prep1.previous, '0.2.2-rc.5')
  assert.equal(prep1.target, '0.3.0-rc.2')
  assert.equal(prep1.reusedProfileSlot, false)
  assert.equal(await readRuntimeLink(root), '../../runtimes/0.3.0-rc.2/runtime')
  assert.equal(await readFile(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'cordis.patch.yml'), 'utf8'), 'user-model: deepseek\n')

  // 模拟安装器为 0.3.0-rc.2 装好 dsh-better-sidebar@0.35.1 后提交
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'package.json'), JSON.stringify({
    name: 'dsh-profile-tavern', dshTavern: { dshVersion: '0.3.0-rc.2' },
  }))
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'),
    JSON.stringify({ name: 'dsh-better-sidebar', version: '0.35.1' }))
  assert.equal(runTool(root, 'runtime-commit').active, '0.3.0-rc.2')

  // 2) 离线切回 0.2.2-rc.5：应直接命中已归档的 profile-slot，还原 0.33.0
  const prep2 = runTool(root, 'runtime-switch-prepare', '--id', '0.2.2-rc.5', '--node-version', '24.24.0')
  assert.equal(prep2.reusedProfileSlot, true)
  const restoredSidebar = JSON.parse(await readFile(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'), 'utf8'))
  assert.equal(restoredSidebar.version, '0.33.0')
  assert.equal(runTool(root, 'runtime-commit').active, '0.2.2-rc.5')

  // 3) 再次离线切回 0.3.0-rc.2：同样命中 0.3.0-rc.2 的 profile-slot，还原 0.35.1
  const prep3 = runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  assert.equal(prep3.reusedProfileSlot, true)
  const restored03Sidebar = JSON.parse(await readFile(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'), 'utf8'))
  assert.equal(restored03Sidebar.version, '0.35.1')
  assert.equal(runTool(root, 'runtime-commit').active, '0.3.0-rc.2')
})

test('归档槽位前按本机真实平台与路径刷新 .dsh-profile-deps.json，避免打包机跨平台指纹失效', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.2.2-rc.5' })
  await makeFakeDshRuntime(path.join(root, 'runtimes', '0.3.0-rc.2', 'runtime'), '0.3.0-rc.2')
  // 复制真实的 dependency-fingerprint.mjs 与 runtime-dependencies.mjs 到隔离测试根目录的 src/bin/
  for (const name of ['dependency-fingerprint.mjs', 'runtime-dependencies.mjs']) {
    await put(path.join(root, 'src', 'bin', name), await readFile(path.join(REPO, 'bin', name), 'utf8'))
  }
  const profileDir = path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern')
  await put(path.join(profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\n')
  await put(path.join(profileDir, 'node_modules', '.modules.yaml'), 'storeDir: /tmp/host-store\n')
  // 模拟打包机（另一平台/路径）写入的旧指纹戳
  await put(path.join(profileDir, 'node_modules', '.dsh-profile-deps.json'), JSON.stringify({
    version: 1, fingerprint: 'stale-linux-build-host-fingerprint',
  }))

  runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  const archivedStamp = JSON.parse(await readFile(
    path.join(root, 'runtimes', '0.2.2-rc.5', 'profile-slot', 'node_modules', '.dsh-profile-deps.json'), 'utf8',
  ))
  assert.notEqual(archivedStamp.fingerprint, 'stale-linux-build-host-fingerprint', '归档时应已按本机平台与路径刷新指纹')
  assert.match(archivedStamp.fingerprint, /^[0-9a-f]{64}$/)

  // 模拟 Android /data/user/0 与 /data/data 路径别名：通过目录软链接引用同一目标时，profile 指纹必须一致
  const { profileDependencyFingerprint } = await import('../bin/dependency-fingerprint.mjs')
  const aliasDir = path.join(root, 'alias-root')
  await symlink(path.join(root, 'src'), aliasDir, 'dir')
  const fpReal = profileDependencyFingerprint({
    profileDir,
    workspaceText: 'packages:\n  - .\n',
    manifest: { dependencies: { 'dsh-tavern-plugin': `link:${path.join(root, 'src')}` } },
  })
  const fpAlias = profileDependencyFingerprint({
    profileDir,
    workspaceText: 'packages:\n  - .\n',
    manifest: { dependencies: { 'dsh-tavern-plugin': `link:${aliasDir}` } },
  })
  assert.equal(fpAlias, fpReal, '同一物理目录的不同路径别名应算出相同的 profile 依赖指纹')
})

test('切换失败自动回滚：完整还原原软链接、profile 依赖、用户设置与宿主依赖戳', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.2.2-rc.5' })
  await makeFakeDshRuntime(path.join(root, 'runtimes', '0.3.0-rc.2', 'runtime'), '0.3.0-rc.2')

  runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  // 模拟安装器半途破坏 profile 与宿主戳
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'package.json'), '{"broken":true}')
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'), '{"version":"broken"}')
  await put(path.join(root, 'src', 'tavern-plugin', 'node_modules', '.dsh-host-deps.json'), '{"fingerprint":"broken"}')

  const rolled = runTool(root, 'runtime-rollback')
  assert.equal(rolled.kind, 'runtime-rolled-back')
  assert.equal(rolled.active, '0.2.2-rc.5')
  assert.equal(await readRuntimeLink(root), '../../runtimes/0.2.2-rc.5/runtime')
  const sidebar = JSON.parse(await readFile(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'), 'utf8'))
  assert.equal(sidebar.version, '0.33.0')
  const stamp = JSON.parse(await readFile(path.join(root, 'src', 'tavern-plugin', 'node_modules', '.dsh-host-deps.json'), 'utf8'))
  assert.equal(stamp.fingerprint, 'host-fp-old')
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup')), false)
})

test('runtime-remove 拒绝删除当前激活槽位，允许删除未激活槽位', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.2.2-rc.5' })
  await makeFakeDshRuntime(path.join(root, 'runtimes', '0.3.0-rc.2', 'runtime'), '0.3.0-rc.2')

  assert.throws(() => runTool(root, 'runtime-remove', '--id', '0.2.2-rc.5'))
  const removed = runTool(root, 'runtime-remove', '--id', '0.3.0-rc.2')
  assert.equal(removed.kind, 'runtime-removed')
  assert.equal(existsSync(path.join(root, 'runtimes', '0.3.0-rc.2')), false)
  const slots = await ensureRuntimeSlots(root)
  assert.deepEqual(slots.validIds, ['0.2.2-rc.5'])
})

test('覆盖安装新版 APK 后校对运行时：兼容则保持用户选择，不兼容则自动切回内置版本', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.2.2-rc.5' })
  await makeFakeDshRuntime(path.join(root, 'runtimes', '0.3.0-rc.2', 'runtime'), '0.3.0-rc.2')
  const rootModules = path.join(root, 'src/node_modules/.modules.yaml')
  await put(rootModules, '{"storeDir":"bundled-offline-store"}')

  // 1) 兼容场景：新 APK 内置 0.2.2-rc.5，用户之前选了 0.3.0-rc.2 → 保持 0.3.0-rc.2，并归档 0.2.2 的 profile-slot
  const kept = runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.3.0-rc.2', '--node-version', '24.24.0')
  assert.equal(kept.action, 'kept')
  assert.equal(kept.active, '0.3.0-rc.2')
  assert.equal(kept.bundled, '0.2.2-rc.5')
  assert.equal(kept.needsAlign, true)
  assert.equal(await readRuntimeLink(root), '../../runtimes/0.3.0-rc.2/runtime')
  assert.equal(existsSync(path.join(root, 'runtimes', '0.2.2-rc.5', 'profile-slot', 'node_modules')), true)

  // Mirror the Java failure branch after the installer has rewritten both
  // the active dependencies and the host dependency links.
  const profile = path.join(root, 'home/.dsh-tavern/profiles/tavern')
  const sidebar = path.join(profile, 'node_modules/dsh-better-sidebar/package.json')
  const manifest = path.join(profile, 'package.json')
  const deps = path.join(root, 'src/tavern-plugin/node_modules/@deepseek-ai')
  const stamp = path.join(root, 'src/tavern-plugin/node_modules/.dsh-host-deps.json')
  const files = [sidebar, manifest, stamp, rootModules]
  const original = await Promise.all(files.map(file => readFile(file, 'utf8')))
  for (const file of [...files, path.join(deps, 'failed-alignment')]) {
    await put(file, 'partly aligned for preferred host')
  }
  assert.throws(() => runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.2.2-rc.5'))
  assert.throws(() => runTool(root, 'runtime-guard'))
  const installerLock = path.join(root, 'home/.dsh-tavern/.tavern-install.lock')
  await mkdir(installerLock)
  assert.throws(() => runTool(root, 'runtime-rollback'), error => error.stdout.includes('Profile 安装尚未安全结束'))
  assert.equal(await readFile(stamp, 'utf8'), 'partly aligned for preferred host')
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup/meta.json')), true)
  await rm(installerLock, { recursive: true })
  assert.equal(runTool(root, 'runtime-rollback').active, '0.2.2-rc.5')
  assert.deepEqual(await Promise.all(files.map(file => readFile(file, 'utf8'))), original)
  assert.equal(existsSync(deps), false)
  assert.equal(runTool(root, 'runtime-guard').version, '0.2.2-rc.5')

  // 2) 不兼容场景：Node 版本过低无法支撑 0.3.0-rc.2 → 自动切回内置 0.2.2-rc.5
  const fallback = runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.3.0-rc.2', '--node-version', '24.10.0')
  assert.equal(fallback.action, 'fallback')
  assert.equal(fallback.active, '0.2.2-rc.5')
  assert.match(fallback.reason, /不兼容/)
  assert.equal(await readRuntimeLink(root), '../../runtimes/0.2.2-rc.5/runtime')
})

test('cold APK recovery fences live and uncertain installers and reclaims only an aged, exited owner', async t => {
  const root = await makeApkRoot(t)
  const dshHome = path.join(root, 'home/.dsh-tavern')
  const ownership = path.join(REPO, 'bin/installation-state.cjs')
  const { acquireInstallation } = createRequire(import.meta.url)(ownership)
  const ownerFile = path.join(dshHome, '.tavern-install.lock/owner.json')
  const pointer = path.join(root, 'active-runtime.json')
  const journal = path.join(root, 'runtime-switch-backup/meta.json')
  const workspace = path.join(dshHome, 'profile-data/tavern/storages/workspace.json')
  const schedule = path.join(dshHome, 'profile-data/tavern/storages/schedule.json')
  const deps = path.join(root, 'src/tavern-plugin/node_modules/.dsh-host-deps.json')
  const verify = files => Promise.all(files.map(file => readFile(file, 'utf8')))
  const changed = [workspace, schedule, deps]
  for (const file of [workspace, schedule]) await put(file, JSON.stringify({ unit: { version: 2 }, before: file }))
  await put(deps, 'bundled host dependencies')
  const original = await verify(changed)
  const preferred = '0.3.0-rc.2'
  await makeFakeDshRuntime(path.join(root, 'runtimes', preferred, 'runtime'), preferred)
  runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', preferred, '--node-version', '24.24.0')
  for (const file of changed) await put(file, 'incomplete alignment')
  const retained = [...changed, pointer, journal]
  const before = await verify(retained)
  const pending = message => assert.throws(() => runTool(root, 'runtime-recover'), error => error.stdout.includes(message))
  const ageOwner = async () => {
    const owner = JSON.parse(await readFile(ownerFile, 'utf8'))
    const earlier = Date.now() - 120_000
    await put(ownerFile, JSON.stringify({ ...owner, startedAt: earlier, updatedAt: earlier }))
    await utimes(ownerFile, earlier / 1000, earlier / 1000)
  }

  const live = acquireInstallation({ dshHome })
  await ageOwner()
  pending('尚未确认所有写入者均已退出')
  assert.equal(live.owner.pid, process.pid)
  assert.deepEqual(await verify(retained), before)
  live.release()

  await put(ownerFile, '{')
  pending('无法核实锁的所有者')
  assert.equal(await readFile(ownerFile, 'utf8'), '{')
  assert.deepEqual(await verify(retained), before)
  await rm(path.dirname(ownerFile), { recursive: true })

  const abandoned = spawnSync(process.execPath, ['-e',
    'require(process.argv[1]).acquireInstallation({dshHome:process.argv[2]}); process.kill(process.pid,"SIGKILL");',
    ownership, dshHome])
  assert.notEqual(abandoned.status, 0, String(abandoned.stderr))
  const owner = JSON.parse(await readFile(ownerFile, 'utf8'))
  assert.equal(owner.pid, abandoned.pid)
  assert.throws(() => process.kill(owner.pid, 0), { code: 'ESRCH' })
  pending('尚未确认所有写入者均已退出')
  assert.deepEqual(await verify(retained), before)
  await ageOwner()
  assert.equal(runTool(root, 'runtime-recover').active, '0.2.2-rc.5')
  assert.deepEqual(await verify(changed), original)
  assert.equal(existsSync(path.dirname(ownerFile)), false)
  assert.equal(existsSync(journal), false)
  assert.deepEqual(runTool(root, 'runtime-recover'), { kind: 'runtime-recovery', noop: true })
  assert.equal(runTool(root, 'runtime-guard').version, '0.2.2-rc.5')
})

test('APK Java alignment commits only after installation and rolls back before a bundled start', async () => {
  const source = await readFile(path.join(REPO, 'android/native/app/src/io/github/flizzywine/dshtavern/bionic/TavernService.java'), 'utf8')
  const body = source.slice(source.indexOf('private void reconcileRuntimeAfterUpgrade('), source.indexOf('private void loadRuntimeCatalog('))
  assert.match(body, /tool\("runtime-reconcile"[^]*tool\("install"[^]*"--runtime-switch"\);\s*tool\("runtime-commit"\);[^]*catch \(Throwable alignErr\)[^]*requireRuntimeWritersStopped\(\);\s*JSONObject fallback = tool\("runtime-rollback"\)/)
  assert.match(body, /if \(!bundledId\.equals\(fallback\.optString\("active"\)\)\)\s*\{\s*throw new IOException/)
  assert.match(source, /private void ensurePayload\([^)]*\)[^{]*\{\s*recoverInterruptedRuntimeSwitch\(\);/)
  assert.match(source, /private void repair\(\)[^{]*\{\s*recoverInterruptedRuntimeSwitch\(\);/)
  assert.match(source, /private void recoverInterruptedRuntimeSwitch\(\)[^{]*\{[^}]*requireRuntimeWritersStopped\(\);\s*tool\("runtime-recover"\);/)
})

test('0.3 ↔ 0.4 存储 v3 跨版本守卫：自动备份 v2、失败回滚 storages/、阻断直接降级并支持显式恢复', async (t) => {
  const root = await makeApkRoot(t, { bundledVersion: '0.3.0-rc.2' })
  await makeFakeDshRuntime(path.join(root, 'runtimes', '0.4.0-alpha.1', 'runtime'), '0.4.0-alpha.1')
  const storagesDir = path.join(root, 'home', '.dsh-tavern', 'profile-data', 'tavern', 'storages')
  const backupsDir = path.join(root, 'home', '.dsh-tavern', 'profile-data', 'tavern', 'storages-backups')
  const workspaceJson = path.join(storagesDir, 'workspace.json')
  await put(workspaceJson, JSON.stringify({ unit: { version: 2 }, workspaces: [{ id: 'w1', path: '/a' }] }))

  // 1) 0.3 → 0.4 prepare creates pre-0.4 backup; simulated mid-switch v3 upgrade + rollback restores v2.
  const prepFail = runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  assert.equal(prepFail.kind, 'runtime-switch-prepared')
  assert.ok(readdirSync(backupsDir).some(name => name.startsWith('pre-dsh-0.4-')))
  await put(workspaceJson, JSON.stringify({ unit: { version: 3 }, workspaces: [{ id: 'w1', defaultEnvironmentId: 'e1' }] }))
  const rolled = runTool(root, 'runtime-rollback')
  assert.equal(rolled.kind, 'runtime-rolled-back')
  assert.equal(JSON.parse(await readFile(workspaceJson, 'utf8')).unit.version, 2)

  // 2) Successful 0.3 → 0.4 commit + storage upgraded to v3; direct downgrade to 0.3 is blocked without mutation.
  runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  await put(workspaceJson, JSON.stringify({ unit: { version: 3 }, workspaces: [{ id: 'w1', defaultEnvironmentId: 'e1' }] }))
  assert.equal(runTool(root, 'runtime-commit').active, '0.4.0-alpha.1')
  let blockedErr = ''
  try {
    runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  } catch (error) {
    blockedErr = String(error?.stdout || error?.stderr || error?.message || error)
  }
  assert.match(blockedErr, /storageVersionMismatch|version.*3|v3/i)
  assert.equal(JSON.parse(await readFile(path.join(root, 'active-runtime.json'), 'utf8')).active, '0.4.0-alpha.1')

  // 3) Explicit --restore-pre-04-storage archives v3 and restores verified v2 before preparing 0.3.
  const restored = runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0', '--restore-pre-04-storage')
  assert.equal(restored.kind, 'runtime-switch-prepared')
  assert.equal(JSON.parse(await readFile(workspaceJson, 'utf8')).unit.version, 2)
  assert.ok(readdirSync(backupsDir).some(name => name.startsWith('v3-before-downgrade-')))
})

test('Java 侧 TavernService.isProgram 与 MainActivity.compareSemverSimple 契约一致', async (t) => {
  const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Android/Sdk')
  const platformsDir = path.join(sdk, 'platforms')
  const javac = existsSync('/home/hh/devtools/jdk-17.0.20.1+1/bin/javac') ? '/home/hh/devtools/jdk-17.0.20.1+1/bin/javac' : 'javac'
  const java = existsSync('/home/hh/devtools/jdk-17.0.20.1+1/bin/java') ? '/home/hh/devtools/jdk-17.0.20.1+1/bin/java' : 'java'
  if (!existsSync(platformsDir)) {
    t.skip('未检测到 Android SDK，跳过 Java 静态方法实测')
    return
  }
  const jars = findLatestAndroidJar(platformsDir)
  if (!jars) {
    t.skip('未找到 android.jar')
    return
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'native-rt-java-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const probeSrc = path.join(tmp, 'Probe.java')
  await writeFile(probeSrc, `package io.github.flizzywine.dshtavern.bionic;
public class Probe {
  public static void main(String[] args) {
    if (!TavernService.isProgram("runtimes/0.3.0-rc.2/runtime/bin/dsh")) throw new AssertionError("runtimes");
    if (!TavernService.isProgram("home/.dsh-tavern/runtime")) throw new AssertionError("runtime symlink");
    if (!TavernService.isProgram("active-runtime.json")) throw new AssertionError("active-runtime");
    if (TavernService.isProgram("home/.dsh-tavern/profiles/tavern/cordis.patch.yml")) throw new AssertionError("user config");
    if (TavernService.isProgram("home/.dsh-tavern/profile-data/tavern/data/index.json")) throw new AssertionError("user data");
    if (!(MainActivity.compareSemverSimple("0.2.2-rc.5", "0.3.0-rc.2") < 0)) throw new AssertionError("semver 0.2.2 < 0.3.0");
    if (!(MainActivity.compareSemverSimple("0.3.0-rc.2", "0.3.0") < 0)) throw new AssertionError("semver prerelease < release");
    if (MainActivity.compareSemverSimple("0.3.0-rc.2", "0.3.0-rc.2") != 0) throw new AssertionError("semver eq");
    System.out.println("JAVA_PROBE_OK");
  }
}
`)
  const appSrc = path.join(REPO, 'android', 'native', 'app', 'src', 'io', 'github', 'flizzywine', 'dshtavern', 'bionic')
  const javaFiles = readdirSync(appSrc)
    .filter(f => f.endsWith('.java'))
    .map(f => path.join(appSrc, f))
  execFileSync(javac, ['-nowarn', '-encoding', 'UTF-8', '-source', '11', '-target', '11', '-classpath', jars, '-d', tmp, ...javaFiles, probeSrc], { encoding: 'utf8' })
  const out = execFileSync(java, ['-cp', [tmp, jars].join(path.delimiter), 'io.github.flizzywine.dshtavern.bionic.Probe'], { encoding: 'utf8' })
  assert.match(out, /JAVA_PROBE_OK/)
})
