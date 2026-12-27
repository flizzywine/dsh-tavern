import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, realpathSync, renameSync, symlinkSync, unlinkSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { beginDesktopProfileInstallation, clearUninstalledInstallationRecord } from '../bin/desktop-profile-installation.mjs'
import { startService } from '../bin/service-lifecycle.mjs'
import { acquirePendingLock, installPublishGate, readLastResult, scheduleSwitch, switchProfile } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { removeTreeSync } from '../bin/portable-fs.mjs'
import { createFileSymlink } from './helpers/file-symlink.mjs'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { setTimeout as delay } from 'node:timers/promises'
function fixture(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'bridge-install-中文 '))
  t.after(() => removeTreeSync(home))
  const profiles = path.join(home, 'profiles'), desktop = path.join(profiles, 'desktop'), tavern = path.join(profiles, 'tavern')
  mkdirSync(desktop, { recursive: true })
  writeFileSync(path.join(desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['official'] } } }))
  writeFileSync(path.join(desktop, 'cordis.patch.yml'), '# original\n[]\n')
  mkdirSync(path.join(home, 'profile-data/tavern/data'), { recursive: true })
  writeFileSync(path.join(home, 'profile-data/tavern/data/story'), '正文与历史')
  return { home, profiles, desktop, tavern, sourceRoot: path.resolve('.'), checkStopped() {} }
}
function prepare(r) {
  const tx = beginDesktopProfileInstallation(r)
  writeFileSync(path.join(r.tavern, 'package.json'), JSON.stringify({ name: 'dsh-profile-tavern', dsh: { profile: { bundles: ['dsh-tavern-plugin'] } }, dshTavern: { profileBridge: true } }))
  return tx
}
test('首装遇到其他来源的同名 dsh-tavern 时保留该插件和 Profile', t => {
  const r = fixture(t)
  const manifest = path.join(r.desktop, 'package.json')
  const existing = JSON.stringify({ dependencies: { 'dsh-tavern': '2.8.1' }, dsh: { profile: { bundles: ['dsh-tavern'] } } })
  writeFileSync(manifest, existing)
  assert.throws(() => beginDesktopProfileInstallation(r), /已有同名的 dsh-tavern/)
  assert.equal(readFileSync(manifest, 'utf8'), existing)
  assert.equal(existsSync(r.tavern), false)
})

test('首次安装保留原版默认，主动选择酒馆后更新保留选择', async t => {
  const r = fixture(t)
  // A previous NEXT installation must not block the user's official Desktop choice.
  writeFileSync(path.join(r.home, 'desktop-next.json'), JSON.stringify({ active: 'desktop' }))
  const tx = prepare(r)
  tx.finish(); tx.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  assert.equal(lstatSync(r.desktop).isSymbolicLink(), false)
  assert.equal(readFileSync(path.join(r.desktop, 'cordis.patch.yml'), 'utf8'), '# original\n[]\n')
  assert.ok(existsSync(path.join(r.desktop, 'node_modules/dsh-tavern/index.js')))
  assert.ok(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).dsh.profile.bundles.includes('dsh-tavern'))
  const again = prepare(r); again.finish(); again.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  await switchProfile({ mode: 'link', profilesRoot: r.profiles, liveDir: r.desktop, targetDir: r.tavern, stamp: 'return-tavern' })
  // Already bridged: in-app updates run with the desktop open, so no profile switch and no stop check.
  const update = beginDesktopProfileInstallation({ ...r, checkStopped() { throw Error('不应要求退出桌面') } })
  assert.equal(update.refreshOnly, true)
  update.finish(); update.commit()
  assert.equal(realpathSync(r.desktop), realpathSync(r.tavern))
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
})
test('从 NEXT 安装到官方桌面时保留旧 Profile 备份和酒馆数据', t => {
  const r = fixture(t)
  writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: ['official', 'dsh-tavern'] } } }))
  const installed = path.join(r.desktop, 'node_modules/dsh-tavern')
  mkdirSync(installed, { recursive: true })
  const repository = { url: 'git+https://github.com/flizzywine/dsh-tavern.git' }
  writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ repository, dshTavern: { profileHandoff: true } }))
  mkdirSync(r.tavern)
  const archive = `https://raw.githubusercontent.com/flizzywine/dsh-tavern/${'a'.repeat(40)}/dsh-tavern-bundle.tgz`
  const oldManifest = JSON.stringify({ dependencies: { 'dsh-tavern-bundle': archive }, dsh: { profile: { bundles: ['dsh-tavern-bundle'] } } })
  writeFileSync(path.join(r.tavern, 'package.json'), oldManifest)
  mkdirSync(path.join(r.tavern, 'node_modules/dsh-tavern-bundle'), { recursive: true })
  writeFileSync(path.join(r.tavern, 'node_modules/dsh-tavern-bundle/package.json'), JSON.stringify({ name: 'dsh-tavern-bundle', repository }))
  writeFileSync(path.join(r.tavern, 'cordis.patch.yml'), '# user overrides\n[]\n')
  const tx = beginDesktopProfileInstallation(r)
  assert.equal(readFileSync(path.join(r.tavern, 'package.json'), 'utf8'), oldManifest)
  assert.equal(readFileSync(path.join(r.tavern, 'cordis.patch.yml'), 'utf8'), '# user overrides\n[]\n')
  assert.equal(readFileSync(path.join(tx.backup, 'previous-tavern/package.json'), 'utf8'), oldManifest)
  tx.rollback()
  assert.equal(readFileSync(path.join(r.tavern, 'package.json'), 'utf8'), oldManifest)
  const retry = prepare({ ...r, host: 'next' })
  retry.finish()
  retry.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  assert.equal(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).dependencies['dsh-tavern'], 'file:./vendor/dsh-tavern')
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
})
test('应用内安装保留原版默认和下载期间保存的配置', async t => {
  const r = fixture(t)
  const manifest = path.join(r.desktop, 'package.json')
  writeFileSync(manifest, JSON.stringify({ dsh: { profile: { bundles: ['official', 'dsh-tavern'] } } }))
  const installed = path.join(r.desktop, 'node_modules/dsh-tavern')
  mkdirSync(installed, { recursive: true })
  writeFileSync(path.join(installed, 'package.json'), readFileSync(path.join(r.sourceRoot, 'tavern-plugin/packages/dsh-tavern/package.json')))
  const checks = []
  const tx = prepare({ ...r, preparingForPid: 123, checkStopped: pid => checks.push(pid) })
  assert.equal(tx.desktopStage, r.desktop)
  assert.equal(lstatSync(r.desktop).isSymbolicLink(), false)
  writeFileSync(path.join(r.desktop, 'cordis.patch.yml'), '# saved before restart')
  tx.finish()
  tx.commit()
  assert.deepEqual(checks, [123, undefined])
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  assert.equal(lstatSync(r.desktop).isSymbolicLink(), false)
  assert.equal(readFileSync(path.join(r.desktop, 'cordis.patch.yml'), 'utf8'), '# saved before restart')
})
test('中断后下一次安装自动恢复未完成的目录事务', async t => {
  const r = fixture(t); const tx = prepare(r); tx.finish()
  assert.throws(() => prepare(r), { code: 'busy' })
  await assert.rejects(() => startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }), { code: 'busy' })
  writeFileSync(path.join(r.home, 'profile-bridge/pending/worker.json'), JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, startedAt: 0, mode: 'install' }))
  const next = prepare(r); next.rollback()
  assert.equal(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).name, 'dsh-profile-desktop')
  assert.equal(existsSync(r.tavern), false)
  assert.deepEqual(readdirSync(r.profiles).filter(name => name.startsWith('desktop.switch-stage-')), [])
})
test('旧版占用 desktop：保留酒馆配置并恢复匹配的原版备份', async t => {
  const r = fixture(t)
  for (const file of ['package.json', 'cordis.patch.yml']) writeFileSync(path.join(r.desktop, file + '.backup.1'), readFileSync(path.join(r.desktop, file)))
  writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-tavern', dsh: { profile: { bundles: ['dsh-tavern-plugin'] } } }))
  writeFileSync(path.join(r.desktop, 'cordis.patch.yml'), '# tavern\n[]')
  const tx = beginDesktopProfileInstallation(r)
  assert.equal(readFileSync(path.join(r.tavern, 'cordis.patch.yml'), 'utf8'), '# tavern\n[]')
  tx.finish(); tx.commit()
  assert.equal(lstatSync(r.desktop).isSymbolicLink(), false)
  assert.equal(readFileSync(path.join(r.desktop, 'cordis.patch.yml'), 'utf8'), '# original\n[]\n')
})

test('Windows 首次安装等待 desktop 短暂占用释放后完成切换，回滚也重试', t => {
  const r = fixture(t)
  let time = 0, publishAttempts = 0, rollbackAttempts = 0
  const tx = prepare({ ...r,
    retry: { platform: 'win32', timeout: 200, interval: 100, now: () => time, delay: ms => { time += ms } },
    rename(from, to) {
      if (from === r.desktop && ++publishAttempts <= 2) throw Object.assign(Error('sharing violation'), { code: 'EPERM' })
      if (path.basename(from) === 'previous-desktop' && ++rollbackAttempts <= 2) throw Object.assign(Error('busy'), { code: 'EBUSY' })
      renameSync(from, to)
    },
  })
  tx.finish()
  assert.equal(publishAttempts, 3)
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  tx.rollback()
  assert.equal(rollbackAttempts, 3)
  assert.equal(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).name, 'dsh-profile-desktop')
  assert.equal(existsSync(r.tavern), false)
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
})

test('Windows desktop 持续拒绝移动：限时退出并提示，原版配置及存档可回滚', t => {
  const r = fixture(t)
  let time = 0, attempts = 0
  const tx = prepare({ ...r,
    retry: { platform: 'win32', timeout: 200, interval: 100, now: () => time, delay: ms => { time += ms } },
    rename(from, to) {
      if (from === r.desktop) { attempts++; throw Object.assign(Error('access denied'), { code: 'EPERM' }) }
      renameSync(from, to)
    },
  })
  assert.throws(() => tx.finish(), error => error.code === 'EPERM' && error.message.includes(r.desktop) && /托盘/.test(error.message) && /权限/.test(error.message))
  assert.equal(attempts, 3)
  tx.rollback()
  assert.equal(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).name, 'dsh-profile-desktop')
  assert.equal(readFileSync(path.join(r.desktop, 'cordis.patch.yml'), 'utf8'), '# original\n[]\n')
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
  assert.equal(JSON.parse(readFileSync(path.join(r.home, 'profile-bridge/install.json'))).phase, 'rolled-back')
  assert.ok(existsSync(tx.backup))
  assert.deepEqual(readdirSync(r.profiles).filter(name => name.startsWith('desktop.switch-stage-')), [])
})

for (const failAt of ['previous-desktop', 'publish-desktop']) test(`中断后重装恢复临时链接和原版配置：${failAt}`, async t => {
  const r = fixture(t)
  const tx = prepare({ ...r, rename(from, to) {
    if ((failAt === 'previous-desktop' && from === r.desktop)
      || (failAt === 'publish-desktop' && path.basename(from) === 'prepared-desktop')) throw Error('模拟进程中断')
    renameSync(from, to)
  } })
  assert.throws(() => tx.finish(), /模拟进程中断/)
  assert.equal(readdirSync(r.profiles).filter(name => name.startsWith('desktop.switch-stage-')).length, 0)
  assert.throws(() => prepare(r), { code: 'busy' })
  await assert.rejects(() => startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }), { code: 'busy' })
  // A new installer recovers the on-disk journal once the previous installer process has exited.
  writeFileSync(path.join(r.home, 'profile-bridge/pending/worker.json'), JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, startedAt: 0, mode: 'install' }))
  const next = prepare(r)
  assert.deepEqual(readdirSync(r.profiles).filter(name => name.startsWith('desktop.switch-stage-')), [])
  assert.equal(JSON.parse(readFileSync(path.join(r.desktop, 'package.json'))).name, 'dsh-profile-desktop')
  next.finish(); next.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
})

test('重装仍能恢复旧安装器遗留的悬空链接事务', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  mkdirSync(state, { recursive: true })
  const link = path.join(r.profiles, 'desktop.switch-stage-legacy')
  symlinkSync(r.tavern, link, process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(path.join(state, 'install.json'), JSON.stringify({ phase: 'preparing', actions: [{ type: 'symlink', path: link, target: r.tavern }] }))
  unlinkSync(link); mkdirSync(link)
  assert.throws(() => prepare(r), /恢复路径冲突/)
  assert.ok(lstatSync(link).isDirectory())
  removeTreeSync(link)
  symlinkSync(r.tavern, link, process.platform === 'win32' ? 'junction' : 'dir')
  const next = prepare(r)
  assert.deepEqual(readdirSync(r.profiles).filter(name => name.startsWith('desktop.switch-stage-')), [])
  next.finish(); next.commit()
  assert.equal(lstatSync(r.desktop).isSymbolicLink(), false)
})

test('卸载记录存在时重新安装：重新建立独立酒馆 profile，并清理 uninstalled 标记', async t => {
  const r = fixture(t)
  mkdirSync(path.join(r.home, 'profile-bridge'), { recursive: true })
  const recordFile = path.join(r.home, 'profile-bridge', 'installation.json')
  writeFileSync(recordFile, JSON.stringify({
    schemaVersion: 1,
    phase: 'uninstalled',
    retained: [path.join(r.home, 'apps/dsh-tavern.switch-removed-1')],
    dataDir: path.join(r.home, 'profile-data/tavern')
  }))
  writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['official'] } } }))
  const tx = prepare(r)
  tx.finish()
  tx.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
  assert.equal(existsSync(recordFile), false)
})

test('酒馆 profile 缺失时，原版 desktop 已带切换组件也按首次安装重建', t => {
  const r = fixture(t)
  const installed = path.join(r.desktop, 'node_modules/dsh-tavern')
  mkdirSync(installed, { recursive: true })
  writeFileSync(path.join(installed, 'package.json'), readFileSync(path.join(r.sourceRoot, 'tavern-plugin/packages/dsh-tavern/package.json')))
  writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['official', 'dsh-tavern'] } } }))
  const tx = prepare(r)
  tx.finish(); tx.commit()
  assert.notEqual(realpathSync(r.desktop), realpathSync(r.tavern))
})

test('异常或损坏的安装位置记录阻止重装，避免覆盖未恢复的安装状态', t => {
  const r = fixture(t)
  mkdirSync(path.join(r.home, 'profile-bridge'), { recursive: true })
  const recordFile = path.join(r.home, 'profile-bridge', 'installation.json')
  writeFileSync(recordFile, JSON.stringify({ schemaVersion: 1, phase: 'preparing' }))
  assert.throws(() => beginDesktopProfileInstallation(r), /安装位置记录状态异常/)
  writeFileSync(recordFile, '{invalid')
  assert.throws(() => beginDesktopProfileInstallation(r), /安装位置记录不可读/)
})

test('清理卸载标记时不删除已完成的迁移登记', t => {
  const r = fixture(t)
  mkdirSync(path.join(r.home, 'profile-bridge'), { recursive: true })
  const recordFile = path.join(r.home, 'profile-bridge', 'installation.json')
  writeFileSync(recordFile, JSON.stringify({ schemaVersion: 1, phase: 'completed', entries: [] }))
  clearUninstalledInstallationRecord(r.home)
  assert.equal(existsSync(recordFile), true)
  writeFileSync(recordFile, JSON.stringify({ schemaVersion: 1, phase: 'uninstalled', retained: [] }))
  clearUninstalledInstallationRecord(r.home)
  assert.equal(existsSync(recordFile), false)
})


test('直接重装仍拒绝未恢复或损坏的卸载事务，不创建 profile 或清除标记', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  mkdirSync(state, { recursive: true })
  const registry = path.join(state, 'installation.json')
  const marker = JSON.stringify({ schemaVersion: 1, phase: 'uninstalled', retained: [] })
  writeFileSync(registry, marker)
  for (const operation of [
    JSON.stringify({ schemaVersion: 1, phase: 'preparing', mode: 'uninstall' }),
    JSON.stringify({ schemaVersion: 1, phase: 'unknown' }),
    '{broken'
  ]) {
    writeFileSync(path.join(state, 'installation-operation.json'), operation)
    assert.throws(() => beginDesktopProfileInstallation(r), /安装管理.*(?:尚未安全结束|无法读取)|无法读取安装管理/)
    assert.equal(existsSync(r.tavern), false)
    assert.equal(existsSync(path.join(state, 'install.json')), false)
    assert.equal(readFileSync(registry, 'utf8'), marker)
  }
})

test('存在但不是对象的安装位置记录不能按缺失记录放行', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  mkdirSync(state, { recursive: true })
  for (const value of [null, false, 0, '']) {
    writeFileSync(path.join(state, 'installation.json'), JSON.stringify(value))
    assert.throws(() => beginDesktopProfileInstallation(r), /安装位置记录状态异常/)
    assert.equal(existsSync(r.tavern), false)
  }
})


test('外部数据登记写入失败时保留卸载标记与数据，不留下无登记的成功状态', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const r = fixture(t)
  const external = mkdtempSync(path.join(tmpdir(), 'retained-tavern-data-'))
  t.after(() => removeTreeSync(external))
  const data = path.join(external, 'data'), alias = path.join(r.home, 'profile-data/tavern')
  renameSync(alias, data)
  symlinkSync(data, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const state = path.join(r.home, 'profile-bridge')
  mkdirSync(state, { recursive: true })
  const recordFile = path.join(state, 'installation.json')
  const record = { schemaVersion: 1, phase: 'uninstalled', dataDir: data, retained: [] }
  writeFileSync(recordFile, JSON.stringify(record))
  chmodSync(state, 0o555) // Inject a failure before atomic record publication.
  try { assert.equal(clearUninstalledInstallationRecord(r.home), false) }
  finally { chmodSync(state, 0o755) }
  assert.deepEqual(JSON.parse(readFileSync(recordFile, 'utf8')), record)
  assert.equal(readFileSync(path.join(alias, 'data/story'), 'utf8'), '正文与历史')
})

function writeLiveStandalonePid(home) {
  const pidFile = path.join(home, 'logs', 'tavern.pid.json')
  mkdirSync(path.dirname(pidFile), { recursive: true })
  writeFileSync(pidFile, JSON.stringify({ pid: process.pid }))
  return pidFile
}

test('首装持有 profile-bridge/pending（mode: install）阻塞独立服务启动，commit/rollback 后释放', async t => {
  for (const terminal of ['commit', 'rollback']) {
    const r = fixture(t)
    const state = path.join(r.home, 'profile-bridge')
    const tx = prepare(r)
    const worker = JSON.parse(readFileSync(path.join(state, 'pending/worker.json'), 'utf8'))
    assert.equal(worker.pid, process.pid)
    assert.equal(worker.mode, 'install')
    await assert.rejects(
      () => startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }),
      { code: 'busy' },
    )
    if (terminal === 'commit') tx.finish()
    tx[terminal]()
    assert.equal(existsSync(path.join(state, 'pending')), false)
    assert.equal(
      await startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }),
      'started',
    )
  }
})

test('桌面应用内首装复用 install-pending 不会自锁，且同时阻塞独立服务启动', async t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  const { lock } = acquirePendingLock(state, { installing: true })
  const launcherGate = installPublishGate(state)
  writeFileSync(path.join(lock, 'request.json'), JSON.stringify({ mode: 'install', host: 'desktop', stamp: 'desk-inapp' }))
  writeFileSync(path.join(lock, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now() }))
  writeFileSync(path.join(state, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'install', stamp: 'desk-inapp' }))
  await assert.rejects(
    () => startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }),
    { code: 'busy' },
  )
  const tx = prepare({ ...r, host: 'desktop', launcherGate })
  tx.finish()
  tx.commit()
  assert.equal(existsSync(lock), true)
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(existsSync(r.tavern), true)
  writeFileSync(path.join(lock, 'request.json'), JSON.stringify({ mode: 'install', host: 'next', stamp: 'desk-inapp' }))
  assert.throws(() => prepare({ ...r, host: 'desktop', launcherGate }), /发布许可/)
})

test('应用内首装进程退出后离线安装恢复同一事务', async t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  const { lock } = acquirePendingLock(state, { installing: true })
  const launcherGate = installPublishGate(state)
  const mark = pid => writeFileSync(path.join(lock, 'worker.json'), JSON.stringify({ pid }))
  mark(process.pid)
  writeFileSync(path.join(lock, 'request.json'), JSON.stringify({ mode: 'install', host: 'desktop', stamp: 'first' }))
  writeFileSync(path.join(state, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'install', stamp: 'first' }))
  prepare({ ...r, launcherGate })
  assert.throws(() => prepare(r), { code: 'busy' })
  mark(spawnSync(process.execPath, ['-e', '']).pid)
  // The bootstrap and its publisher can outlive the launcher independently.
  assert.throws(() => prepare(r), { code: 'busy' })
  unlinkSync(path.join(lock, 'publisher.json'))
  writeFileSync(path.join(lock, 'installer.json'), JSON.stringify({ pid: process.pid }))
  assert.throws(() => prepare(r), { code: 'busy' })
  assert.throws(() => acquirePendingLock(state, { installing: true, allowInterruptedInstall: true }), { code: 'busy' })
  assert.equal(readLastResult(state).status, 'pending')
  unlinkSync(path.join(lock, 'installer.json'))
  const retry = prepare(r)
  assert.equal(existsSync(lock), false)
  assert.throws(() => acquirePendingLock(state, { installing: true, allowInterruptedInstall: true }), { code: 'busy' })
  await assert.rejects(startService({ host: 'desktop', root: r.home, profileDir: r.tavern,
    startProfile: async () => assert.fail('installation holds the fence') }), { code: 'busy' })
  retry.finish()
  retry.commit()
  assert.equal(readLastResult(state).recoveryRequired, false)
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
})

test('应用内重试重新取得首装许可并回滚旧 Tavern 暂存', { timeout: 15000 }, async t => {
  const r = fixture(t)
  const initial = prepare(r)
  initial.finish(); initial.commit()
  removeTreeSync(r.tavern)
  const stateDir = path.join(r.home, 'profile-bridge')
  const { lock } = acquirePendingLock(stateDir, { installing: true })
  const launcherGate = installPublishGate(stateDir)
  writeFileSync(path.join(lock, 'worker.json'), JSON.stringify({ pid: process.pid }))
  writeFileSync(path.join(lock, 'request.json'), JSON.stringify({ mode: 'install', host: 'desktop', stamp: 'first' }))
  writeFileSync(path.join(stateDir, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'install', stamp: 'first' }))
  prepare({ ...r, launcherGate, preparingForPid: process.ppid })
  writeFileSync(path.join(r.tavern, 'interrupted-stage'), 'not published')
  const exited = JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid })
  writeFileSync(path.join(lock, 'worker.json'), exited)
  writeFileSync(path.join(lock, 'publisher.json'), exited)
  assert.equal(readLastResult(stateDir).retryableInstall, true)

  // Drive the real launcher worker with a local archive. The bootstrap fixture
  // runs the same install transaction under the launcher's publication gate.
  const bootstrap = path.join(r.home, 'bootstrap.mjs')
  writeFileSync(bootstrap, `
    import { beginDesktopProfileInstallation } from ${JSON.stringify(new URL('../bin/desktop-profile-installation.mjs', import.meta.url).href)}
    import { existsSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const home = process.env.DSH_HOME
    const tavern = join(home, 'profiles', 'tavern')
    const tx = beginDesktopProfileInstallation({ home, sourceRoot: ${JSON.stringify(r.sourceRoot)},
      preparingForPid: Number(process.env.DSH_TAVERN_PREPARING_DESKTOP_PID),
      launcherGate: process.env.DSH_TAVERN_PUBLISH_GATE, checkStopped() {} })
    if (existsSync(join(tavern, 'interrupted-stage'))) throw Error('previous staging was not rolled back')
    writeFileSync(join(tavern, 'package.json'), '{}')
    tx.commit()
  `)
  const offlineArchive = path.join(r.home, 'offline.zip')
  writeFileSync(offlineArchive, writeZipEntries([
    { path: 'install.sh', content: 'exec "${DSH_TEST_NODE_EXECUTABLE:-node}" "$DSH_HOME/bootstrap.mjs"\n' },
    { path: 'install.ps1', content: '$node = if ($env:DSH_TEST_NODE_EXECUTABLE) { $env:DSH_TEST_NODE_EXECUTABLE } else { "node" }\n& $node (Join-Path $env:DSH_HOME bootstrap.mjs)\nexit $LASTEXITCODE\n' },
  ]))
  const ticket = await scheduleSwitch({ mode: 'install', host: 'desktop', home: r.home,
    profilesRoot: r.profiles, liveDir: r.desktop, stateDir, stamp: 'retry', pids: [process.pid, process.ppid], offlineArchive })
  assert.equal(ticket.reclaimed, true)
  while (existsSync(lock)) await delay(25, undefined, { signal: t.signal })
  const result = readLastResult(stateDir)
  assert.equal(result?.status, 'succeeded', result?.message)
  assert.equal(result.stamp, 'retry')
  assert.equal(readFileSync(path.join(r.desktop, 'cordis.patch.yml'), 'utf8'), '# original\n[]\n')
  assert.equal(readFileSync(path.join(r.home, 'profile-data/tavern/data/story'), 'utf8'), '正文与历史')
})

test('重建路径持锁阻塞独立服务，并在锁内复核独立酒馆进程', async t => {
  const r = fixture(t)
  const installed = path.join(r.desktop, 'node_modules/dsh-tavern')
  mkdirSync(installed, { recursive: true })
  writeFileSync(path.join(installed, 'package.json'), readFileSync(path.join(r.sourceRoot, 'tavern-plugin/packages/dsh-tavern/package.json')))
  writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['official', 'dsh-tavern'] } } }))
  const state = path.join(r.home, 'profile-bridge')
  const pidFile = writeLiveStandalonePid(r.home)
  assert.throws(() => prepare(r), { code: 'standalone-busy' })
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(existsSync(path.join(state, 'install.json')), false)
  unlinkSync(pidFile)
  const tx = prepare(r)
  await assert.rejects(
    () => startService({ host: 'desktop', root: r.home, profileDir: r.tavern, startProfile: async () => 'started' }),
    { code: 'busy' },
  )
  writeLiveStandalonePid(r.home)
  assert.throws(() => tx.finish(), { code: 'standalone-busy' })
  tx.rollback()
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(JSON.parse(readFileSync(path.join(state, 'install.json'), 'utf8')).phase, 'rolled-back')
})

test('更新路径在锁内和 finish() 复核独立酒馆进程，拒绝后回滚并释放锁', t => {
  const r = fixture(t)
  const initial = prepare(r)
  initial.finish(); initial.commit()
  const state = path.join(r.home, 'profile-bridge')
  const pidFile = writeLiveStandalonePid(r.home)
  assert.throws(() => beginDesktopProfileInstallation(r), { code: 'standalone-busy' })
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(existsSync(path.join(state, 'bridge-update.json')), false)
  unlinkSync(pidFile)
  const tx = beginDesktopProfileInstallation(r)
  assert.equal(tx.refreshOnly, true)
  writeLiveStandalonePid(r.home)
  assert.throws(() => tx.finish(), { code: 'standalone-busy' })
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(JSON.parse(readFileSync(path.join(state, 'bridge-update.json'), 'utf8')).phase, 'rolled-back')
})

test('旧 install.json 事务恢复受锁与独立酒馆检查保护，损坏或链接记录被拒绝', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  const journalFile = path.join(state, 'install.json')
  mkdirSync(state, { recursive: true })
  const movedDesktop = path.join(r.home, 'backups', 'old-previous-desktop')
  mkdirSync(path.dirname(movedDesktop), { recursive: true })
  renameSync(r.desktop, movedDesktop)
  writeFileSync(journalFile, JSON.stringify({ phase: 'preparing', backup: path.dirname(movedDesktop), actions: [{ from: r.desktop, to: movedDesktop }] }))
  const pidFile = writeLiveStandalonePid(r.home)
  assert.throws(() => prepare(r), { code: 'standalone-busy' })
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(JSON.parse(readFileSync(journalFile, 'utf8')).phase, 'preparing')
  assert.equal(existsSync(movedDesktop), true)
  unlinkSync(pidFile)
  const tx = prepare(r)
  assert.equal(existsSync(r.desktop), true)
  assert.equal(existsSync(movedDesktop), false)
  tx.finish(); tx.commit()
  assert.equal(existsSync(path.join(state, 'pending')), false)
  assert.equal(JSON.parse(readFileSync(journalFile, 'utf8')).phase, 'completed')

  for (const raw of ['{broken', JSON.stringify({ phase: 'unknown' }), JSON.stringify({ phase: 'preparing' })]) {
    writeFileSync(journalFile, raw)
    assert.throws(() => beginDesktopProfileInstallation(r), error => error.unsafeToRetry === true && /桌面安装事务记录损坏或状态异常/.test(error.message))
  }
  writeFileSync(journalFile, JSON.stringify({ phase: 'completed' }))
  const saved = journalFile + '.saved'
  renameSync(journalFile, saved)
  if (createFileSymlink(t, saved, journalFile)) {
    assert.throws(() => beginDesktopProfileInstallation(r), error => error.unsafeToRetry === true && /桌面安装事务记录不能是链接/.test(error.message))
  }
})

test('旧 install.json 自动恢复失败时标记 unsafeToRetry，保留事务记录并释放 pending', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  const journalFile = path.join(state, 'install.json')
  mkdirSync(state, { recursive: true })
  const movedDesktop = path.join(r.home, 'backups', 'old-previous-desktop')
  mkdirSync(path.dirname(movedDesktop), { recursive: true })
  renameSync(r.desktop, movedDesktop)
  writeFileSync(journalFile, JSON.stringify({ phase: 'preparing', backup: path.dirname(movedDesktop), actions: [{ from: r.desktop, to: movedDesktop }] }))
  const rename = (from, to) => {
    if (from === movedDesktop) throw Object.assign(Error('injected recovery failure'), { code: 'EIO' })
    renameSync(from, to)
  }
  assert.throws(() => prepare({ ...r, rename }), error => error.unsafeToRetry === true && /injected recovery failure/.test(error.message))
  assert.equal(JSON.parse(readFileSync(journalFile, 'utf8')).phase, 'preparing')
  assert.equal(existsSync(movedDesktop), true)
  assert.equal(existsSync(path.join(state, 'pending')), false)
})

test('旧 install.json 部分恢复失败且清理 pending 也失败时，保留 unsafeToRetry 与原始恢复错误', t => {
  const r = fixture(t)
  const state = path.join(r.home, 'profile-bridge')
  const journalFile = path.join(state, 'install.json')
  mkdirSync(state, { recursive: true })
  const movedDesktop = path.join(r.home, 'backups', 'old-previous-desktop')
  const movedTavern = path.join(r.home, 'backups', 'old-previous-tavern')
  mkdirSync(path.dirname(movedDesktop), { recursive: true })
  renameSync(r.desktop, movedDesktop)
  mkdirSync(r.tavern)
  writeFileSync(path.join(r.tavern, 'package.json'), JSON.stringify({ name: 'dsh-profile-tavern' }))
  renameSync(r.tavern, movedTavern)
  writeFileSync(journalFile, JSON.stringify({ phase: 'preparing', backup: path.dirname(movedDesktop), actions: [
    { from: r.desktop, to: movedDesktop },
    { from: r.tavern, to: movedTavern },
  ] }))
  let failure
  assert.throws(() => prepare({
    ...r,
    rename(from, to) {
      if (from === movedTavern && to === r.tavern) {
        // 恢复 tavern 后留一个 desktop 路径冲突，让事务停在部分恢复状态。
        mkdirSync(r.desktop, { recursive: true })
        // 额外文件让随后的锁释放无法删除 pending 对应目录。
        writeFileSync(path.join(state, 'pending/unexpected-file'), 'prevent lock directory removal')
      }
      renameSync(from, to)
    },
  }), error => { failure = error; return true })
  assert.equal(failure.unsafeToRetry, true)
  assert.match(failure.message, /恢复路径冲突/)
  assert.match(failure.cause?.message ?? '', /恢复路径冲突/)
  assert.ok(failure.cleanupError)
  assert.notEqual(failure.cleanupError, failure.cause)
  assert.match(failure.message, /释放安装锁失败/)
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'))
  assert.equal(journal.phase, 'preparing')
  assert.equal(journal.actions[1].reverted, true)
  assert.equal(journal.actions[0].reverted, undefined)
  assert.equal(existsSync(r.tavern), true)
  assert.equal(existsSync(movedDesktop), true)
})

test('rollback 失败保留 pending 并标记 unsafeToRetry；commit 清理失败后再 rollback 失败会重新将 install.json 设为 preparing', t => {
  // 1. rollback 失败保留 pending
  {
    const r = fixture(t)
    const state = path.join(r.home, 'profile-bridge')
    let failRollback = false
    const tx = prepare({
      ...r,
      rename(from, to) {
        if (failRollback && path.basename(from) === 'previous-desktop') {
          throw Object.assign(Error('injected rollback failure'), { code: 'EIO' })
        }
        renameSync(from, to)
      },
    })
    tx.finish()
    failRollback = true
    assert.throws(() => tx.rollback(), error => error.unsafeToRetry === true)
    assert.equal(existsSync(path.join(state, 'pending')), true)
    assert.equal(JSON.parse(readFileSync(path.join(state, 'install.json'), 'utf8')).phase, 'preparing')
  }
  // 2. commit 清理失败后再 rollback 失败：重新围栏 install.json 为 preparing
  {
    const r = fixture(t)
    const state = path.join(r.home, 'profile-bridge')
    let failRollback = false
    const tx = prepare({
      ...r,
      rename(from, to) {
        if (failRollback && path.basename(from) === 'previous-desktop') {
          throw Object.assign(Error('injected rollback after commit failure'), { code: 'EIO' })
        }
        renameSync(from, to)
      },
    })
    tx.finish()
    writeFileSync(path.join(state, 'pending', 'unexpected-file'), 'block rmdir')
    assert.throws(() => tx.commit(), error => error.code === 'ENOTEMPTY' || error.code === 'EEXIST')
    assert.equal(JSON.parse(readFileSync(path.join(state, 'install.json'), 'utf8')).phase, 'completed')
    failRollback = true
    assert.throws(() => tx.rollback(), error => error.unsafeToRetry === true)
    assert.equal(JSON.parse(readFileSync(path.join(state, 'install.json'), 'utf8')).phase, 'preparing')
  }
})

test('反向互斥：独立酒馆启动持有 pending 时，首装、重建和更新全部拒绝且不写 install.json', async t => {
  // 1. 首装
  {
    const r = fixture(t)
    const state = path.join(r.home, 'profile-bridge')
    await startService({
      host: 'desktop',
      root: r.home,
      profileDir: r.tavern,
      startProfile: async () => {
        assert.throws(() => beginDesktopProfileInstallation(r), error => error.code === 'busy' && /独立酒馆服务正在启动/.test(error.message))
        assert.equal(existsSync(path.join(state, 'install.json')), false)
        assert.equal(existsSync(r.tavern), false)
      },
    })
  }
  // 2. 重建（原版带切换组件但缺少 tavern）
  {
    const r = fixture(t)
    const installed = path.join(r.desktop, 'node_modules/dsh-tavern')
    mkdirSync(installed, { recursive: true })
    writeFileSync(path.join(installed, 'package.json'), readFileSync(path.join(r.sourceRoot, 'tavern-plugin/packages/dsh-tavern/package.json')))
    writeFileSync(path.join(r.desktop, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['official', 'dsh-tavern'] } } }))
    const state = path.join(r.home, 'profile-bridge')
    await startService({
      host: 'desktop',
      root: r.home,
      profileDir: r.tavern,
      startProfile: async () => {
        assert.throws(() => beginDesktopProfileInstallation(r), error => error.code === 'busy' && /独立酒馆服务正在启动/.test(error.message))
        assert.equal(existsSync(path.join(state, 'install.json')), false)
        assert.equal(existsSync(r.tavern), false)
      },
    })
  }
  // 3. 更新（已安装原版与 tavern）
  {
    const r = fixture(t)
    const initial = prepare(r)
    initial.finish(); initial.commit()
    const state = path.join(r.home, 'profile-bridge')
    await startService({
      host: 'desktop',
      root: r.home,
      profileDir: r.tavern,
      startProfile: async () => {
        assert.throws(() => beginDesktopProfileInstallation(r), error => error.code === 'busy' && /独立酒馆服务正在启动/.test(error.message))
        assert.equal(existsSync(path.join(state, 'bridge-update.json')), false)
      },
    })
  }
})
