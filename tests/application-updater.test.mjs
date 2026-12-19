import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter, once } from 'node:events'

import test, { beforeEach, afterEach, mock } from 'node:test'

import { createApplicationUpdater as createUpdater } from '../tavern-plugin/lib/application-updater.js'

// Never let fixtures accidentally consume a real release. Local HTTP fixtures
// still exercise the production fetch path; every other request fails the test,
// even if the updater catches the error and falls back to another source.
const nativeFetch = globalThis.fetch
let unexpectedRequests = []
beforeEach(() => {
  unexpectedRequests = []
  mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return nativeFetch(input, init)
    unexpectedRequests.push(url.origin + url.pathname)
    throw new Error('External network is disabled in updater tests')
  })
})
afterEach(() => {
  mock.restoreAll()
  assert.deepEqual(unexpectedRequests, [], '更新器测试必须显式模拟远端请求')
})

function createApplicationUpdater(options) {
  return createUpdater({
    // Most fixtures model a direct child; Windows broker fixtures opt in below.
    platform: 'linux', dshHome: options.sourceRoot,
    // CDN fallback is explicit in each fixture; never fetch live metadata.
    fetchCdnMetadata: async () => { throw new Error('CDN unavailable in GitHub fixture') },
    // GitHub raw 发布清单不可用时回退到 jsDelivr。
    // 测试默认把 raw 清单置为不可用，需要它的用例自己传 fetchGithubManifest。
    fetchGithubManifest: async () => { throw new Error('GitHub manifest unavailable in fixtures') },
    ...options,
  })
}

const publication = (revision, version = '1.1.0') => ({
  revision, version, files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
})
const knownIdentity = { currentVersion: '1.1.0', currentCommit: 'a'.repeat(40) }
const verifiedUpdate = {
  readLocalIdentity: async () => knownIdentity,
  fetchGithubManifest: async () => publication('b'.repeat(40)),
  compareCommits: async () => 'ahead',
}

test('Next 插件分发将更新交给宿主，忽略同一数据目录的旧更新状态', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-next-plugin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '3.2.0', dshTavern: { distribution: 'plugin' } }))
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'running', host: 'desktop' }))
  const updater = createApplicationUpdater({ dataRoot: root, sourceRoot: root })
  const status = await updater.status()
  assert.equal(status.phase, 'package-managed')
  assert.equal(status.pluginManaged, true)
  assert.equal(status.currentVersion, '3.2.0')
  assert.equal(status.updateCommand, undefined)
  assert.deepEqual(await updater.check(), status)
  await assert.rejects(updater.start(), /酒馆启动器/)
  await assert.rejects(updater.cancel(), /DSH NEXT 插件管理/)
})

test('桌面安装完成只在旧运行时要求重启，重启后解除提示', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-desktop-restart-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'completed', host: 'desktop', requiresRestart: true, completedAt: 200 }))
  const updater = runtimeStartedAt => createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'desktop', runtimeStartedAt, ...verifiedUpdate })
  assert.equal((await updater(100).status()).requiresRestart, true)
  assert.equal((await updater(300).status()).requiresRestart, false)
})

test('Android standalone 安装完成后，重启的 3088 服务不再要求重启 DSHA', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-android-restart-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'completed', host: 'android', requiresRestart: true, completedAt: 200 }))
  const updater = runtimeStartedAt => createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'android', runtimeStartedAt, ...verifiedUpdate })
  // The page that ran the update still needs the hint: same runtime, completion already reported.
  assert.equal((await updater(100).status()).requiresRestart, true)
  // Installing restarts the service; the new runtime is newer than the completion, so the hint expires.
  const restarted = await updater(300).status()
  assert.equal(restarted.requiresRestart, false)
  assert.equal(restarted.phase, 'completed')
})

test('真实 Git 历史可离线识别新旧，包括 archive 安装的 bare source-cache', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-order-git-'))
  try {
    const repo = path.join(root, 'repo')
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    git('init', repo)
    git('-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'old')
    const old = git('-C', repo, 'rev-parse', 'HEAD')
    git('-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'new')
    const recent = git('-C', repo, 'rev-parse', 'HEAD')
    const dshHome = path.join(root, 'dsh')
    await mkdir(path.join(dshHome, 'source-cache'), { recursive: true })
    git('clone', '--bare', repo, path.join(dshHome, 'source-cache/dsh-tavern.git'))
    for (const sourceRoot of [repo, root]) {
      for (const [currentCommit, latestCommit, expected] of [[old, recent, 'update-available'], [recent, old, 'up-to-date']]) {
        const updater = createApplicationUpdater({
          dataRoot: path.join(root, 'data'), sourceRoot, dshHome, runtimeHost: 'desktop',
          readLocalIdentity: async () => ({ currentVersion: '1.1.0', currentCommit }),
          fetchGithubManifest: async () => publication(latestCommit),
          compareUrl: 'http://127.0.0.1:1/no-network-expected',
          fetchCdnMetadata: async () => { throw new Error('no fallback expected') },
        })
        assert.equal((await updater.check()).phase, expected)
      }
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

{
  for (const relation of ['behind', 'diverged', 'unavailable', 'ahead']) {
    test(`发布清单根据提交先后判断更新：${relation}，检查和安装使用同一保护`, async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-order-'))
      try {
        const currentCommit = '59aabc3ac90055e017065fceb1d0855fc94ad60e'
        const latestCommit = '5f68b3423908a593239a19e07359cef5d53aaaab'
        await writeFile(path.join(root, 'package.json'), '{"version":"1.1.0"}')
        let spawned = 0
        const updater = createApplicationUpdater({
          dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'desktop',
          readLocalIdentity: async () => ({ currentVersion: '1.1.0', currentCommit }),
          fetchGithubManifest: async () => publication(latestCommit),
          compareCommits: async (current, latest) => {
            assert.equal(current, currentCommit)
            assert.equal(latest, latestCommit)
            if (relation === 'unavailable') throw new Error('无法确认提交先后')
            return relation
          },
          spawnProcess() { spawned += 1; return { unref() {} } },
        })
        const checked = await updater.check()
        assert.equal(checked.phase, relation === 'ahead' ? 'update-available' : relation === 'behind' ? 'up-to-date' : 'check-failed')
        if (relation === 'unavailable' || relation === 'diverged') {
          await assert.rejects(() => updater.start(), /尚未开始下载/)
        } else {
          assert.equal((await updater.start()).phase, relation === 'ahead' ? 'running' : 'up-to-date')
        }
        assert.equal(spawned, relation === 'ahead' ? 1 : 0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })
  }
}

test('开始更新复用已有检查结果，不重复请求或刷新本地身份', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-reuse-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const latest = 'b'.repeat(40)
  let identityReads = 0
  let networkChecks = 0
  let launchedArguments
  const child = { pid: process.pid, once(event, listener) { if (event === 'spawn') queueMicrotask(listener); return this }, unref() {} }
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, dshHome: root, runtimeHost: 'cli', now: () => 1000,
    readLocalIdentity: async () => { identityReads += 1; return knownIdentity },
    fetchGithubManifest: async () => { networkChecks += 1; return publication(latest) },
    compareCommits: async () => { networkChecks += 1; return 'ahead' },
    spawnProcess(_command, args) { launchedArguments = args; return child },
  })
  assert.equal((await updater.check()).phase, 'update-available')
  assert.equal(networkChecks, 2)
  assert.equal((await updater.start()).phase, 'running')
  assert.equal(networkChecks, 2, 'start 不得重复整套远端检查')
  assert.equal(identityReads, 2, 'check 一次，start 只刷新一次身份')
  assert.equal(launchedArguments[launchedArguments.indexOf('--target-commit') + 1], latest)
  assert.deepEqual(JSON.parse(await readFile(path.join(root, '.tavern-install.lock', 'runtime-manifest.json'), 'utf8')), publication(latest))
  assert.ok(updater.diagnostics().records.some(entry => entry.event === 'check.reused'))
})

test('检查后隔很久仍直接启动固定提交，不让灰按钮等待第二次远端检查', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-reuse-expired-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let clock = 1000
  let identityReads = 0
  let networkChecks = 0
  const child = { pid: process.pid, once(event, listener) { if (event === 'spawn') queueMicrotask(listener); return this }, unref() {} }
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli', now: () => clock,
    readLocalIdentity: async () => { identityReads += 1; return knownIdentity },
    fetchGithubManifest: async () => { networkChecks += 1; return publication('b'.repeat(40)) },
    compareCommits: async () => { networkChecks += 1; return 'ahead' },
    spawnProcess() { return child },
  })
  await updater.check()
  clock += 5 * 60 * 1000 + 1
  assert.equal((await updater.start()).phase, 'running')
  assert.equal(networkChecks, 2, '检查年龄不影响已固定提交的安全性')
  assert.equal(identityReads, 2)
  assert.ok(updater.diagnostics().records.some(entry => entry.event === 'check.reused'))
})

test('本地提交变化后不复用旧检查，重新核实远端和本地身份', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-reuse-identity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let identity = knownIdentity
  let identityReads = 0
  let networkChecks = 0
  const child = { pid: process.pid, once(event, listener) { if (event === 'spawn') queueMicrotask(listener); return this }, unref() {} }
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli', now: () => 1000,
    readLocalIdentity: async () => { identityReads += 1; return identity },
    fetchGithubManifest: async () => { networkChecks += 1; return publication('b'.repeat(40)) },
    compareCommits: async () => { networkChecks += 1; return 'ahead' },
    spawnProcess() { return child },
  })
  await updater.check()
  identity = { ...knownIdentity, currentCommit: 'c'.repeat(40) }
  assert.equal((await updater.start()).phase, 'running')
  assert.equal(networkChecks, 4)
  assert.equal(identityReads, 3)
  assert.ok(!updater.diagnostics().records.some(entry => entry.event === 'check.reused'))
})

test('修复安装复用同提交的已有检查，仍然启动重装', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-reuse-repair-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  await mkdir(dataRoot, { recursive: true })
  await writeFile(path.join(dataRoot, 'update-status.json'), JSON.stringify({ phase: 'failed', host: 'cli', repairRequired: true, repairSince: 1, error: 'interrupted' }))
  let networkChecks = 0
  let spawned = 0
  const child = { pid: process.pid, once(event, listener) { if (event === 'spawn') queueMicrotask(listener); return this }, unref() {} }
  const updater = createApplicationUpdater({
    dataRoot, sourceRoot: root, runtimeHost: 'cli', now: () => 1000,
    readLocalIdentity: async () => knownIdentity,
    fetchGithubManifest: async () => { networkChecks += 1; return publication(knownIdentity.currentCommit) },
    spawnProcess() { spawned += 1; return child },
  })
  assert.equal((await updater.check()).phase, 'repair-required')
  assert.equal((await updater.start()).phase, 'running')
  assert.equal(networkChecks, 1)
  assert.equal(spawned, 1)
})

test('GitHub 发布清单用发布序号判断更新', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-raw-first-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = 'a'.repeat(40)
  const latest = 'b'.repeat(40)
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '3.2.0' }))
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli',
    readLocalIdentity: async () => ({ currentVersion: '3.2.0', currentCommit: installed, currentReleaseSequence: 100 }),
    fetchGithubManifest: async () => ({
      schemaVersion: 2, revision: latest, releaseSequence: 101, version: '3.2.0',
      files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
    }),
    compareCommits: async () => { throw new Error('提交比较不该被调用') },
  })
  const checked = await updater.check()
  assert.equal(checked.phase, 'update-available')
  assert.equal(checked.checkSource, 'github-manifest')
  assert.equal(checked.latestCommit, latest)
  assert.equal(checked.checkWarning, undefined)
})

test('main 有未发布的新提交时仍使用当前发布清单', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-raw-lag-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = 'a'.repeat(40)
  const newer = 'b'.repeat(40)
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '3.2.0' }))
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli',
    readLocalIdentity: async () => ({ currentVersion: '3.2.0', currentCommit: installed, currentReleaseSequence: 100 }),
    // 模拟主干有新提交，只有清单上的已安装提交可分发。
    fetchGithubManifest: async () => ({
      schemaVersion: 2, revision: installed, releaseSequence: 100, version: '3.2.0',
      files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
    }),
    compareCommits: async () => { throw new Error('发布清单与当前提交相同') },
  })
  const checked = await updater.check()
  assert.equal(checked.phase, 'up-to-date')
  assert.equal(checked.checkSource, 'github-manifest')
  assert.equal(checked.latestCommit, installed)
  assert.notEqual(checked.latestCommit, newer)
})

test('GitHub 发布清单可用时无需请求 jsDelivr', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-raw-current-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = 'a'.repeat(40)
  const packageText = JSON.stringify({ version: '3.2.0' })
  await writeFile(path.join(root, 'package.json'), packageText)
  let cdnRequests = 0
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli',
    fetchGithubManifest: async () => ({
      schemaVersion: 2, revision: installed, releaseSequence: 100, version: '3.2.0',
      files: [{ path: 'package.json', sha256: createHash('sha256').update(packageText).digest('hex') }],
    }),
    fetchCdnMetadata: async () => { cdnRequests += 1; throw new Error('jsDelivr 不该被问到') },
  })
  const checked = await updater.check()
  assert.equal(checked.phase, 'up-to-date')
  assert.equal(checked.checkSource, 'github-manifest')
  assert.equal(cdnRequests, 0, '主源判得动时不发 CDN 请求')
})


test('jsDelivr 发布序号阻止缓存倒退，并允许无 GitHub 更新', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-cdn-'))
  try {
    const packageText = JSON.stringify({ version: '0.7.2' })
    await writeFile(path.join(root, 'package.json'), packageText)
    await writeFile(path.join(root, 'dsh-tavern-runtime.json'), JSON.stringify({
      schemaVersion: 2, revision: 'a'.repeat(40), releaseSequence: 42, version: '0.7.2',
      files: [{ path: 'package.json', sha256: createHash('sha256').update(packageText).digest('hex') }],
    }))
    const metadata = {
      schemaVersion: 2, revision: '9'.repeat(40), releaseSequence: 43, version: '0.7.2',
      files: [{ path: 'package.json', sha256: createHash('sha256').update(packageText).digest('hex') }],
    }
    const common = {
      dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli',
      fetchCdnMetadata: async () => metadata,
      compareCommits: async () => { throw new Error('GitHub 不应参与 CDN 发布序号判断') },
      now: () => 321,
    }
    const current = await createApplicationUpdater(common).check()
    assert.equal(current.phase, 'up-to-date')
    assert.match(current.checkWarning, /缓存延迟/)

    metadata.files[0].sha256 = createHash('sha256').update('new package').digest('hex')
    metadata.releaseSequence = 41
    assert.equal((await createApplicationUpdater(common).check()).phase, 'up-to-date')

    metadata.releaseSequence = 43
    // A live PID: the launched updater is still running when status is read.
    const child = { pid: process.pid, once(event, listener) { if (event === 'spawn') queueMicrotask(listener); return this }, unref() {} }
    let launchCwd
    const home = path.join(root, 'home')
    const changed = await createApplicationUpdater({ ...common, dshHome: home, platform: 'linux', spawnProcess(_command, _args, options) { launchCwd = options.cwd; return child } }).start()
    assert.equal(changed.phase, 'running')
    assert.equal(launchCwd, home, '更新链不能以被替换的程序目录作为工作目录（Windows 会 EBUSY）')
    assert.equal(changed.checkSource, 'jsdelivr')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('更新诊断跨检查保留回退和网络原因，并可在重启后读取', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tavern-update-diagnostics-'))
  try {
    const networkError = () => Object.assign(new Error('fetch failed https://user:secret@example.test/meta?token=secret'), { cause: Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' }) })
    const options = { dataRoot: root, sourceRoot: root, runtimeHost: 'desktop', ...verifiedUpdate,
      fetchGithubManifest: async () => { throw networkError() },
      fetchCdnMetadata: async () => { throw new Error('清单缺少发布序号') },
    }
    const updater = createApplicationUpdater(options)
    assert.equal((await updater.check()).phase, 'check-failed')
    const recovered = createApplicationUpdater({ ...options, fetchCdnMetadata: async () => publication('b'.repeat(40)) })
    const checked = await recovered.check()
    assert.equal(checked.phase, 'update-available')
    assert.equal(checked.latestVersion, '1.1.0')
    const records = recovered.diagnostics().records
    assert.equal(new Set(records.filter(r => r.event === 'check.started').map(r => r.attemptId)).size, 2)
    assert.ok(records.some(r => r.event === 'github.manifest.failed' && r.cause.code === 'ETIMEDOUT' && r.durationMs >= 0))
    assert.ok(records.some(r => r.event === 'cdn.manifest.failed'))
    assert.ok(records.some(r => r.event === 'status' && r.phase === 'check-failed'))
    assert.ok(records.some(r => r.event === 'status' && r.phase === 'update-available'))
    assert.ok(!JSON.stringify(records).includes('secret'))
  } finally { await rm(root, { recursive: true, force: true }) }
})

for (const mode of ['relative-loose', 'absolute-packed', 'detached']) test('Git worktree 正确读取独立 HEAD 与共享 refs：' + mode, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-worktree-'))
  try {
    const source = path.join(root, 'checkout')
    const common = path.join(root, 'repository.git')
    const metadata = path.join(common, 'worktrees', 'trial')
    const commit = 'd'.repeat(40)
    await mkdir(source, { recursive: true })
    await mkdir(metadata, { recursive: true })
    await mkdir(path.join(common, 'refs', 'heads'), { recursive: true })
    await writeFile(path.join(source, '.git'), 'gitdir: ' + (mode.startsWith('absolute') ? metadata : path.relative(source, metadata)) + '\n')
    await writeFile(path.join(metadata, 'commondir'), '../..\n')
    await writeFile(path.join(metadata, 'HEAD'), mode === 'detached' ? commit + '\n' : 'ref: refs/heads/trial\n')
    if (mode.endsWith('packed')) await writeFile(path.join(common, 'packed-refs'), commit + ' refs/heads/trial\n')
    else await writeFile(path.join(common, 'refs', 'heads', 'trial'), commit + '\n')
    await writeFile(path.join(source, 'package.json'), JSON.stringify({ version: '0.7.2' }))
    const updater = createApplicationUpdater({ dataRoot: path.join(root, 'data'), sourceRoot: source, runtimeHost: 'android',
      fetchGithubManifest: async () => publication(commit, '0.7.2') })
    const result = await updater.check()
    assert.equal(result.phase, 'up-to-date')
    assert.equal(result.currentCommit, commit)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('jsDelivr 兜底：本地清单未核验时用提交比较，比较不可达时以本地清单序号为下界 (#125)', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-floor-'))
  try {
    const current = 'c'.repeat(40)
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '2.4.0' }))
    await writeFile(path.join(root, '.dsh-tavern-release.json'), JSON.stringify({ commit: current }))
    // Installed before its own manifest was published: local files do not match.
    await writeFile(path.join(root, 'dsh-tavern-runtime.json'), JSON.stringify({
      revision: 'a'.repeat(40), releaseSequence: 42, version: '2.4.0', files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
    }))
    const metadata = { revision: '9'.repeat(40), releaseSequence: 44, version: '2.4.0', files: [{ path: 'package.json', sha256: 'e'.repeat(64) }] }
    const offline = async () => { throw new Error('fetch failed') }
    const common = { dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli',
      fetchCdnMetadata: async () => metadata }
    const compared = []
    const viaCompare = await createApplicationUpdater({ ...common, compareCommits: async (a, b) => { compared.push([a, b]); return 'ahead' } }).check()
    assert.equal(viaCompare.phase, 'update-available')
    assert.deepEqual(compared, [[current, metadata.revision]])
    const viaFloor = await createApplicationUpdater({ ...common, compareCommits: offline }).check()
    assert.equal(viaFloor.phase, 'update-available')
    metadata.releaseSequence = 42
    assert.equal((await createApplicationUpdater({ ...common, compareCommits: offline }).check()).phase, 'check-failed')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('备用清单按发布序号比较，无需比较提交', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-lag-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = 'b'.repeat(40)
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '3.1.0' }))
  await writeFile(path.join(root, 'dsh-tavern-runtime.json'), JSON.stringify({
    revision: installed, releaseSequence: 900, version: '3.1.0', files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
  }))
  const metadata = { revision: 'c'.repeat(40), releaseSequence: 914, version: '3.1.0', files: [{ path: 'package.json', sha256: 'e'.repeat(64) }] }
  const common = {
    dataRoot: path.join(root, 'data'), sourceRoot: root, dshHome: path.join(root, 'home'), runtimeHost: 'android',
    fetchCdnMetadata: async () => metadata,
    compareCommits: async () => { throw new Error('提交号不可比时不该阻塞') },
  }
  const behind = await createApplicationUpdater(common).check()
  assert.equal(behind.phase, 'update-available')
  assert.equal(behind.latestVersion, '3.1.0')
})

test('压缩包安装没有 .git 和安装记录时，用源码自带运行清单的提交号判断更新', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-updater-archive-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = 'b'.repeat(40)
  const latest = 'd'.repeat(40)
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '3.1.0' }))
  // 清单里的哈希与本地文件不一致（安装后 regenerate 过），但提交号仍是这一版。
  await writeFile(path.join(root, 'dsh-tavern-runtime.json'), JSON.stringify({
    revision: installed, releaseSequence: 900, version: '3.1.0', files: [{ path: 'package.json', sha256: 'f'.repeat(64) }],
  }))
  const updater = createApplicationUpdater({
    dataRoot: path.join(root, 'data'), sourceRoot: root, dshHome: path.join(root, 'home'), runtimeHost: 'android',
    fetchGithubManifest: async () => publication(latest, '3.1.0'),
    compareCommits: async (current, target) => { assert.deepEqual([current, target], [installed, latest]); return 'ahead' },
  })
  const checked = await updater.check()
  assert.equal(checked.phase, 'update-available')
  assert.equal(checked.currentCommit, installed)
})

test('状态查询按与安装相同的规则回收残留锁，更新按钮不再永久卡在「等待安全停止」', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-stale-lock-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '2.5.0' }))
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'running', attemptId: 'old' }))
  const dead = 2 ** 22 + 12345 // well above any live PID on test hosts
  const lock = path.join(root, '.tavern-install.lock')
  await mkdir(path.join(lock, 'processes', 'install'), { recursive: true })
  const old = Date.now() - 5 * 60_000
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ attemptId: 'old', generation: 'g', pid: dead, state: 'blocked', unsafeToRetry: true, startedAt: old, updatedAt: old }))
  await writeFile(path.join(lock, 'processes', 'install', `${dead + 1}.json`), JSON.stringify({ pid: dead + 1 }))
  const { utimes } = await import('node:fs/promises')
  for (const file of [path.join(lock, 'owner.json'), lock]) await utimes(file, new Date(old), new Date(old))
  const status = await createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'cli' }).status()
  assert.equal(status.phase, 'failed')
  assert.equal(status.repairRequired, true)
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' })
})

test('Android 更新被强杀后关闭启动门，等安装进程组退出就解除锁', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-android-dead-supervisor-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  const exited = once(live, 'exit')
  t.after(() => { live.kill('SIGKILL') })
  await once(live, 'spawn')

  const lock = path.join(root, '.tavern-install.lock')
  const registry = path.join(lock, 'processes')
  const dead = 2 ** 22 + 12345
  const startedAt = Date.now()
  await mkdir(registry, { recursive: true })
  await writeFile(path.join(registry, 'supervisor.json'), JSON.stringify({ pid: dead, startedAt }))
  await writeFile(path.join(registry, `${live.pid}.json`), JSON.stringify({ pid: live.pid, ancestors: [] }))
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ attemptId: 'a', generation: 'g', pid: dead,
    launcherPid: dead, childPid: live.pid, state: 'running', supervised: true, startedAt }))
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'running', attemptId: 'a', startedAt, cancellable: true }))
  const updater = createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'android', readLocalIdentity: async () => knownIdentity })
  assert.equal((await updater.status()).phase, 'blocked')
  assert.equal(await readFile(path.join(registry, 'stopping'), 'utf8'), '')

  live.kill('SIGKILL')
  await exited
  // The first status request may arrive only after both processes were killed.
  await rm(path.join(registry, 'stopping'))
  const status = await updater.status()
  assert.equal(status.phase, 'failed')
  assert.equal(status.repairRequired, true)
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' })
  assert.equal((await updater.status()).phase, 'failed')
})

test('CLI 安装的进程组组长退出后，仍等待组内写入进程停止', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-dead-group-leader-'))
  const stop = path.join(root, 'stop-writer')
  t.after(async () => {
    await writeFile(stop, '')
    await new Promise(resolve => setTimeout(resolve, 100))
    await rm(root, { recursive: true, force: true })
  })
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '2.5.0' }))
  const script = `const { spawn } = require('node:child_process');
    const code = ${JSON.stringify(`const fs = require('node:fs'); setInterval(() => { if (fs.existsSync(${JSON.stringify(stop)})) process.exit(0) }, 10)`)};
    spawn(process.execPath, ['-e', code], { stdio: 'ignore' }).unref()`
  const wrapper = spawn(process.execPath, ['-e', script], { detached: true, stdio: 'ignore' })
  await once(wrapper, 'exit')
  assert.throws(() => process.kill(wrapper.pid, 0), { code: 'ESRCH' })
  const lock = path.join(root, '.tavern-install.lock')
  const registry = path.join(lock, 'processes')
  const ownerPid = 2 ** 22 + 12345
  const startedAt = Date.now() - 5 * 60_000
  await mkdir(registry, { recursive: true })
  await writeFile(path.join(registry, 'supervisor.json'), JSON.stringify({ pid: ownerPid }))
  await writeFile(path.join(registry, `${wrapper.pid}.json`), JSON.stringify({ pid: wrapper.pid, ancestors: [] }))
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ attemptId: 'a', generation: 'g', pid: ownerPid,
    childPid: wrapper.pid, state: 'running', supervised: true, startedAt }))
  const updater = createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'cli', readLocalIdentity: async () => knownIdentity })
  assert.equal((await updater.status()).phase, 'blocked')
  assert.equal(await readFile(path.join(registry, 'stopping'), 'utf8'), '')
  await writeFile(stop, '')
  let status
  for (let attempt = 0; attempt < 30; attempt++) {
    status = await updater.status()
    if (status.phase !== 'blocked') break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.equal(status.phase, 'failed')
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' })
})

test('Windows CLI 更新只在登记的 Job 有停止收据时回收锁', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-windows-job-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }))
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '2.5.0' }))
  const lock = path.join(root, '.tavern-install.lock')
  const registry = path.join(lock, 'processes')
  const dead = 2 ** 22 + 12345
  const wrapper = dead + 1
  const startedAt = Date.now() - 5 * 60_000
  await mkdir(registry, { recursive: true })
  for (const [file, value] of [
    ['supervisor.json', { pid: dead }], [`${wrapper}.json`, { pid: wrapper, ancestors: [] }],
    [`windows-job-${wrapper}.json`, { pid: wrapper }], ['stopping', ''],
  ]) await writeFile(path.join(registry, file), typeof value === 'string' ? value : JSON.stringify(value))
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ attemptId: 'a', generation: 'g', pid: dead,
    childPid: wrapper, state: 'running', supervised: true, startedAt }))
  const updater = createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'cli', readLocalIdentity: async () => knownIdentity })
  assert.equal((await updater.status()).phase, 'blocked')
  await writeFile(path.join(registry, `windows-stopped-${wrapper}`), '')
  assert.equal((await updater.status()).phase, 'failed')
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' })
})

test('没有安装锁的遗留「进行中」记录：超过 1 小时转为可修复，不再永久禁用更新', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-orphan-record-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '2.5.0' }))
  const updater = createApplicationUpdater({ dataRoot: root, sourceRoot: root, runtimeHost: 'cli' })
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'running', attemptId: 'a', startedAt: Date.now() - 5 * 60_000 }))
  assert.equal((await updater.status()).phase, 'blocked', 'a recent record stays fenced')
  await writeFile(path.join(root, 'update-status.json'), JSON.stringify({ phase: 'blocked', attemptId: 'a', startedAt: Date.now() - 2 * 60 * 60_000 }))
  const status = await updater.status()
  assert.equal(status.phase, 'failed')
  assert.equal(status.repairRequired, true)
})

test('Windows 更新器启动后，预留锁记下它的进程号，进程未接管就退出时不必等 1 小时', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-launcher-pid-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const updater = createApplicationUpdater({ ...verifiedUpdate, dataRoot: root, sourceRoot: root, dshHome: root, platform: 'win32',
    spawnProcess() {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.unref = () => {}
      queueMicrotask(() => { child.emit('spawn'); child.stdout.emit('data', Buffer.from(launcherPid + '\r\n')); child.emit('close', 0) })
      return child
    },
  })
  let launcherPid = process.pid
  assert.equal((await updater.start()).phase, 'running')
  const owner = JSON.parse(await readFile(path.join(root, '.tavern-install.lock', 'owner.json'), 'utf8'))
  assert.equal(owner.state, 'reserved')
  assert.equal(owner.launcherPid, process.pid)
  // A dead updater that never adopted the reservation: status releases it right away.
  await writeFile(path.join(root, '.tavern-install.lock', 'owner.json'), JSON.stringify({ ...owner, launcherPid: 2 ** 22 + 12345 }))
  const interrupted = await updater.status()
  assert.equal(interrupted.phase, 'failed')
  assert.equal(interrupted.repairRequired, true)
  assert.match(interrupted.error, /没有开始安装就退出/)
  const events = updater.diagnostics().records.map(entry => entry.event)
  assert.ok(events.includes('updater.launched'))
  assert.ok(events.includes('updater.notadopted'))
})

test('从 Git 仓库运行时不启动应用内更新，提示用 git pull；检查更新照常', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-checkout-'))
  try {
    await mkdir(path.join(root, '.git'), { recursive: true })
    const updater = createApplicationUpdater({ dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli', ...verifiedUpdate })
    await assert.rejects(updater.start(), /Git 仓库运行.*git pull/)
    // Android installs are Git checkouts by design; android/update.sh updates them in place.
    const android = createApplicationUpdater({ dataRoot: path.join(root, 'data-android'), sourceRoot: root, runtimeHost: 'android',
      ...verifiedUpdate, fetchGithubManifest: async () => publication(knownIdentity.currentCommit) })
    assert.equal((await android.start()).phase, 'up-to-date')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('Windows 原生更新提前提示独立后台，不改变可更新状态，关闭后可直接重试', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'update-standalone-preflight-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const statusFile = path.join(root, 'update-status.json')
  let residual = { pid: 20260 }, probes = 0, launches = 0, launchArgs
  const updater = createApplicationUpdater({ ...verifiedUpdate, dataRoot: root, sourceRoot: root, dshHome: root,
    runtimeHost: 'desktop', platform: 'win32', nativeDesktopPids: [125, 126],
    async findStandaloneDesktopService() { probes++; return residual },
    spawnProcess(_command, args) {
      launches++
      launchArgs = args
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.unref = () => {}
      queueMicrotask(() => { child.emit('spawn'); child.stdout.emit('data', Buffer.from(String(process.pid))); child.emit('close', 0) })
      return child
    },
  })
  assert.equal((await updater.check()).phase, 'update-available')
  assert.equal(probes, 0, '只检查版本时仍可看到更新')
  const before = await readFile(statusFile, 'utf8')
  await assert.rejects(updater.start(), {
    code: 'DSH_TAVERN_STANDALONE_RUNNING', message: /独立酒馆后台（PID 20260）.*PowerShell.*dsh-tavern stop --host desktop/,
  })
  assert.equal(launches, 0)
  assert.equal(probes, 1)
  assert.equal(await readFile(statusFile, 'utf8'), before)
  await assert.rejects(readFile(path.join(root, '.tavern-install.lock', 'owner.json')), { code: 'ENOENT' })
  await assert.rejects(updater.cancel(), /当前安装无法安全自动中止/)
  residual = null
  assert.equal((await updater.start()).phase, 'running')
  assert.equal(launches, 1)
  assert.equal(launchArgs[launchArgs.indexOf('--desktop-pids') + 1], '125,126')
})

test('APK 整体分发时不启动应用内更新，提示在启动页更新；检查更新照常', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-apk-'))
  try {
    let spawned = false
    const updater = createApplicationUpdater({ dataRoot: path.join(root, 'data'), sourceRoot: root, runtimeHost: 'cli', updateChannel: 'apk',
      ...verifiedUpdate, spawnProcess() { spawned = true; throw new Error('must not spawn') } })
    await assert.rejects(updater.start(), /启动页.*检查更新.*存档和设置会保留/)
    assert.equal(spawned, false)
    assert.ok(['update-available', 'up-to-date'].includes((await updater.check()).phase))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('checked-manifest.json is persisted across updater instances and forwards DSH_TAVERN_MIN_RELEASE_SEQUENCE', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-checked-manifest-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const latestCommit = 'd'.repeat(40)
  const manifest = { ...publication(latestCommit), releaseSequence: 777 }
  let fetches = 0
  const checker = createApplicationUpdater({
    dataRoot, sourceRoot: root, dshHome: root, runtimeHost: 'cli',
    ...verifiedUpdate,
    fetchGithubManifest: async () => { fetches += 1; return manifest },
  })
  const checked = await checker.check()
  assert.equal(checked.phase, 'update-available')
  assert.equal(checked.latestReleaseSequence, 777)
  assert.equal(fetches, 1)

  // A brand-new updater instance (e.g. after page/plugin reload or Launcher <-> Sidebar handoff)
  // reuses the persisted checked-manifest.json without re-fetching and pins it into the lockDir.
  let spawnedEnv = null
  let pinnedManifest = null
  const starter = createApplicationUpdater({
    dataRoot, sourceRoot: root, dshHome: root, runtimeHost: 'cli',
    ...verifiedUpdate,
    fetchGithubManifest: async () => { assert.fail('must reuse persisted check without fetching') },
    spawnProcess(_cmd, _args, options) {
      spawnedEnv = options.env
      const lockManifestPath = path.join(root, '.tavern-install.lock', 'runtime-manifest.json')
      pinnedManifest = JSON.parse(readFileSync(lockManifestPath, 'utf8'))
      const child = new EventEmitter()
      child.unref = () => {}
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
  })
  const started = await starter.start()
  assert.equal(started.phase, 'running')
  assert.equal(pinnedManifest?.revision, latestCommit)
  assert.equal(pinnedManifest?.releaseSequence, 777)
  assert.equal(spawnedEnv?.DSH_TAVERN_MIN_RELEASE_SEQUENCE, '777')
})

test('setUpdateSource persists preference, github mode skips CDN and forwards --source github', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-update-source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const latestCommit = 'e'.repeat(40)
  const manifest = { ...publication(latestCommit), releaseSequence: 888 }
  let cdnCalls = 0
  const updater = createApplicationUpdater({
    dataRoot, sourceRoot: root, dshHome: root, runtimeHost: 'cli',
    ...verifiedUpdate,
    fetchGithubManifest: async () => { throw new Error('network timeout') },
    fetchCdnMetadata: async () => { cdnCalls += 1; return manifest },
  })
  const switched = await updater.setUpdateSource('github')
  assert.equal(switched.updateSource, 'github')
  const failed = await updater.check()
  assert.equal(failed.phase, 'check-failed')
  assert.equal(cdnCalls, 0)
  assert.match(failed.error, /GitHub 直连核实失败/)

  let spawnedArgs = null
  let spawnedEnv = null
  const reloaded = createApplicationUpdater({
    dataRoot, sourceRoot: root, dshHome: root, runtimeHost: 'cli',
    ...verifiedUpdate,
    fetchGithubManifest: async () => manifest,
    fetchCdnMetadata: async () => { assert.fail('github mode must not call CDN') },
    spawnProcess(_cmd, args, options) {
      spawnedArgs = args
      spawnedEnv = options.env
      const child = new EventEmitter()
      child.unref = () => {}
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
  })
  assert.equal((await reloaded.status()).updateSource, 'github')
  const checked = await reloaded.check()
  assert.equal(checked.phase, 'update-available')
  await reloaded.start()
  assert.ok(spawnedArgs.includes('--source'))
  assert.equal(spawnedArgs[spawnedArgs.indexOf('--source') + 1], 'github')
  assert.equal(spawnedEnv.DSH_TAVERN_UPDATE_SOURCE, 'github')
})
