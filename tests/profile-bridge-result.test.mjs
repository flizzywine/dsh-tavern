import test from 'node:test'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProfiles, readLastResult, readLogTail, resolvePaths, statusPayload } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'
import { captureOwnedProcesses } from '../tavern-plugin/packages/dsh-tavern/lib/processes.mjs'
import { waitForExit, acquirePendingLock, cancelSwitch, observeQuitAttempts, switchPermit, confirmNextUpdate, installPublishGate, nextUpdateRestartMarker, recordPendingQuitStatus, scheduleSwitch } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { consumeProfileContinuation, recordProfileContinuation } from '../tavern-plugin/packages/dsh-tavern/lib/startup-profile.mjs'
import { runSwitchJob } from '../tavern-plugin/packages/dsh-tavern/lib/worker.mjs'

test('NEXT accepts restart confirmation only for the prepared update in this session', t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'pb-update-'))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const paths = { ...resolvePaths({ DSH_HOME: stateDir }), host: 'next', stateDir }
  const stamp = 'update-one'
  const gate = installPublishGate(stateDir)
  const marker = nextUpdateRestartMarker(stateDir, stamp)
  mkdirSync(join(stateDir, 'install-pending', 'runtime'), { recursive: true })
  writeFileSync(join(stateDir, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'install', stamp }))
  writeFileSync(join(stateDir, 'install-pending', 'request.json'), JSON.stringify({
    mode: 'install', host: 'next', stamp, liveDir: paths.activeDir, appDir: join(stateDir, 'app'),
    pids: [process.pid, process.ppid],
  }))
  assert.equal(statusPayload(paths).nextUpdatePreparation, 'preparing')
  assert.throws(() => confirmNextUpdate(paths, stamp), { code: 'update-not-ready' })
  writeFileSync(gate + '.ready', '')
  assert.equal(statusPayload(paths).nextUpdatePreparation, 'ready')
  assert.throws(() => confirmNextUpdate(paths, 'stale'), { code: 'update-not-ready' })
  assert.throws(() => confirmNextUpdate({ ...paths, activeDir: join(stateDir, 'different') }, stamp), { code: 'update-not-ready' })
  assert.equal(existsSync(marker), false)
  assert.deepEqual(confirmNextUpdate(paths, stamp), { confirmed: true })
  assert.equal(existsSync(gate), false, 'only the worker can publish after NEXT exits')
  assert.deepEqual(confirmNextUpdate(paths, stamp), { confirmed: true })
  assert.equal(statusPayload(paths).nextUpdatePreparation, 'restarting')
})

test('corrupt startup preferences and an unrelated malformed profile do not block status', t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-preference-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const paths = resolvePaths({ DSH_HOME: home })
  mkdirSync(paths.stateDir)
  writeFileSync(join(paths.stateDir, 'startup-profile.json'), '{')
  const other = join(paths.profilesDir, 'other')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: {} } } }))
  const status = statusPayload(paths)
  assert.ok(status.defaultProfileError)
  assert.equal(status.profiles[0].hasBridge, false)
  assert.deepEqual(status.profiles[0].bundles, [])
  assert.equal(statusPayload({ ...paths, host: 'next' }).defaultProfileError, undefined)
})

test('启动器只读取日志末尾，短读和跨 UTF-8 边界仍与整份日志截取一致', t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-tail-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const log = join(home, 'last-run.log')
  assert.equal(readLogTail(log), '')
  const content = '旧记录🚀'.repeat(40000) + '已完成\r\n'
  writeFileSync(log, content)
  const read = fs.readSync
  let bytes = 0
  const shortRead = t.mock.method(fs, 'readSync', (fd, buffer, offset, size, position) => {
    const count = read(fd, buffer, offset, Math.min(size, 257), position)
    bytes += count
    return count
  })
  syncBuiltinESMExports()
  try {
    assert.equal(readLogTail(log), content.slice(-4000))
    assert.ok(bytes > 0 && bytes <= 16000)
    assert.equal(readLogTail(log, 0), '')
    assert.equal(readLogTail(log, 9), content.slice(-9))
  } finally {
    shortRead.mock.restore()
    syncBuiltinESMExports()
  }
})

test('一次列表查询只读取一次实际配置，跳过历史目录，下次查询重新检查', t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-list-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const paths = resolvePaths({ DSH_HOME: home })
  const target = join(paths.profilesDir, 'tavern')
  for (const dir of [target, join(paths.profilesDir, 'desktop.fresh-old'), join(paths.profilesDir, 'desktop.switch-old')]) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), '{}')
  }
  fs.symlinkSync(target, paths.activeDir, process.platform === 'win32' ? 'junction' : 'dir')
  const reads = t.mock.method(fs, 'readFileSync')
  syncBuiltinESMExports()
  try {
    const profiles = listProfiles(paths)
    assert.deepEqual(profiles.map(p => [p.name, p.isActive, p.isLink, p.linkTargetName]),
      [['desktop', true, true, 'tavern'], ['tavern', true, false, undefined]])
    assert.equal(reads.mock.callCount(), 1)
    writeFileSync(join(target, 'package.json'), '{"name":"changed"}')
    assert.deepEqual(listProfiles(paths).map(p => p.packageName), ['changed', 'changed'])
  } finally {
    reads.mock.restore()
    syncBuiltinESMExports()
  }
})

test('status reads the latest durable result, not previous log errors', t => {
  const root = mkdtempSync(join(tmpdir(), 'pb-result-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'last-result.json')
  assert.equal(readLastResult(root), undefined)
  for (const text of ['{', 'null', '{}', '{"status":"unknown"}']) {
    writeFileSync(file, text)
    assert.equal(readLastResult(root), undefined)
  }
  writeFileSync(file, JSON.stringify({ status: 'failed', stamp: 'one', message: 'EBUSY', recoveryRequired: true }))
  const paths = { ...resolvePaths({ DSH_HOME: root }), stateDir: root }
  assert.equal(statusPayload(paths).lastResult.message, 'EBUSY')
  assert.equal(statusPayload(paths).lastResult.recoveryRequired, true)
  writeFileSync(join(root, 'last-run.log'), 'ERROR: previous failure')
  writeFileSync(file, JSON.stringify({ status: 'succeeded', stamp: 'two' }))
  assert.equal(statusPayload(paths).lastResult.status, 'succeeded')
  assert.equal(statusPayload(paths).lastResult.stamp, 'two')
})


test('abandoned pending reports uncertainty without rewriting durable evidence or guessing rollback', t => {
  const root = mkdtempSync(join(tmpdir(), 'pb-abandoned-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'last-result.json')
  const pending = JSON.stringify({ status: 'pending', stamp: 'one' })
  writeFileSync(file, pending)
  assert.equal(readLastResult(root).status, 'pending', 'worker may not have registered yet')
  mkdirSync(join(root, 'pending'))
  writeFileSync(join(root, 'pending', 'worker.json'), JSON.stringify({ pid: 10000 }))
  assert.equal(readLastResult(root, { alive: () => true }).status, 'pending')
  const result = readLastResult(root, { alive: () => false })
  assert.equal(result.status, 'failed')
  assert.equal(result.recoveryRequired, true)
  assert.match(result.message, /结果不确定/)
  assert.equal(readFileSync(file, 'utf8'), pending, 'status is read-only')
  rmSync(join(root, 'pending', 'worker.json'))
  assert.equal(readLastResult(root, { now: () => Date.now() + 181000 }).recoveryRequired, true)
})

test('pending switch records manual quit fallback and reuses the same session worker on retry', t => {
  const root = mkdtempSync(join(tmpdir(), 'pb-quit-fallback-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stateDir = join(root, 'profile-bridge')
  const liveDir = join(root, 'profiles', 'desktop')
  const targetDir = join(root, 'profiles', 'tavern')
  mkdirSync(join(stateDir, 'pending'), { recursive: true })
  writeFileSync(join(stateDir, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'link', stamp: 'one' }))
  const job = join(stateDir, 'pending', 'request.json')
  const original = { mode: 'link', host: 'desktop', stamp: 'one', stateDir, liveDir, targetDir, pids: [101, 202] }
  const retry = { ...original, stamp: 'two' }
  const startedAt = Date.now()
  const options = { alive: pid => pid === 303, now: () => startedAt }
  writeFileSync(job, JSON.stringify(original))
  writeFileSync(join(stateDir, 'pending', 'worker.json'), JSON.stringify({ pid: 303, startedAt }))
  recordPendingQuitStatus(stateDir, 'one', false)
  assert.equal(readLastResult(stateDir, options).closesApp, false)
  const reused = scheduleSwitch(retry, options)
  assert.deepEqual(reused, {
    pid: 303, logPath: join(stateDir, 'last-run.log'), reclaimed: false, reused: true, stamp: 'one',
  })

  assert.throws(() => scheduleSwitch(retry, { ...options, now: () => startedAt + 119000 }), { code: 'busy' })
  assert.throws(() => scheduleSwitch({ ...retry, host: 'next' }, options), { code: 'busy' })
  writeFileSync(job, JSON.stringify({ ...original, stamp: 'different' }))
  assert.throws(() => scheduleSwitch(retry, options), { code: 'busy' })
  writeFileSync(job, JSON.stringify(original))
  writeFileSync(join(stateDir, 'bridge-update.json'), JSON.stringify({ schemaVersion: 1, phase: 'preparing' }))
  assert.throws(() => scheduleSwitch(retry, options), { code: 'recovery-required' })
})

function pendingSwitch(t, mode = 'unlink') {
  const home = mkdtempSync(join(tmpdir(), 'pb-cancel-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const paths = resolvePaths({ DSH_HOME: home })
  const lock = join(paths.stateDir, 'pending')
  mkdirSync(lock, { recursive: true })
  const file = join(lock, 'request.json')
  const request = { home, mode, stateDir: paths.stateDir, profilesRoot: paths.profilesDir, liveDir: paths.activeDir, stamp: 'current',
    permit: 'f12bdd91-b896-4288-a13e-400c499b5323', pids: [process.pid, process.ppid], relaunch: 'desktop' }
  writeFileSync(file, JSON.stringify(request))
  const permit = switchPermit(lock, request)
  writeFileSync(permit, '')
  return { paths, permit, file, lock, request }
}

test('只有等待同一次切换才省略完整配置，切换结束或任务更换后刷新配置和日志', t => {
  for (const mode of ['link', 'unlink']) {
    const { paths, request, lock } = pendingSwitch(t, mode)
    const file = join(paths.stateDir, 'last-result.json')
    const pending = { mode, stamp: request.stamp, status: 'pending' }
    writeFileSync(file, JSON.stringify(pending))
    writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: process.pid }))
    recordPendingQuitStatus(paths.stateDir, request.stamp, false)
    const poll = () => statusPayload(paths, request.stamp)
    assert.deepEqual(poll(), { progressOnly: true, lastResult: readLastResult(paths.stateDir) })
    assert.equal(poll().lastResult.closesApp, false)
    assert.ok(statusPayload(paths).profiles)
    assert.ok(statusPayload(paths, 'other').profiles)
    writeFileSync(file, '{')
    assert.deepEqual(poll(), { progressOnly: true, lastResult: undefined })
    writeFileSync(file, JSON.stringify({ ...pending, mode: 'install' }))
    assert.ok(poll().profiles)
    writeFileSync(join(paths.stateDir, 'last-run.log'), 'new log')
    for (const status of ['failed', 'cancelled', 'succeeded']) {
      writeFileSync(file, JSON.stringify({ ...pending, status }))
      const result = poll()
      assert.equal(result.lastResult.status, status)
      assert.equal(result.logTail, 'new log')
      assert.ok(result.profiles)
    }
  }
})

test('取消和退出同时发生时，旧请求、其他会话和管理操作都不能取消本次切换', async t => {
  const { paths, permit, file, lock, request } = pendingSwitch(t)
  assert.throws(() => cancelSwitch(paths, 'old'), { code: 'switch-expired' })
  assert.throws(() => cancelSwitch({ ...paths, host: 'next' }, request.stamp), { code: 'switch-expired' })
  for (const overrides of [{ pids: [12, 34] }, { mode: 'uninstall' }, { mode: 'install' }]) {
    writeFileSync(file, JSON.stringify({ ...request, ...overrides }))
    assert.throws(() => cancelSwitch(paths, request.stamp), { code: 'switch-expired' })
  }
  writeFileSync(file, JSON.stringify(request))
  const calls = []
  const code = await runSwitchJob(file, {
    wait: async () => {
      assert.ok(existsSync(permit))
      assert.equal(cancelSwitch(paths, request.stamp).cancelled, true)
      assert.throws(() => cancelSwitch(paths, request.stamp), { code: 'switch-expired' })
    },
    perform: () => calls.push('publish'), relaunch: () => { calls.push('launch') },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [])
  assert.equal(readLastResult(paths.stateDir).status, 'cancelled')
  assert.equal(existsSync(lock), false)
  assert.equal(existsSync(join(paths.stateDir, 'continue-profile.json')), false)
})

test('原生确认框取消后再次退出不会触发之前的切换', async t => {
  const { paths, permit, file } = pendingSwitch(t)
  const host = new EventEmitter()
  const dispose = observeQuitAttempts(paths, host)
  const inspect = requestId => host.emit('message', { type: 'quit-inspection', requestId })
  const result = await runSwitchJob(file, {
    wait: async () => {
      inspect(1)
      inspect(1)
      host.emit('message', { type: 'update-tasks', requestId: 2 })
      assert.equal(existsSync(permit), true)
      inspect(2)
    },
    perform: () => assert.fail('cancelled switch cannot publish'),
  })
  dispose()
  assert.equal(host.listenerCount('message'), 0)
  assert.equal(result, 0)
  assert.equal(readLastResult(paths.stateDir).status, 'cancelled')
})

test('重试复用待完成切换时会重置退出检查，且 backupDir 不一致时拒绝复用', t => {
  const { paths, permit, file, lock, request } = pendingSwitch(t)
  const startedAt = Date.now()
  const original = { ...request, host: 'desktop', backupDir: join(paths.profilesDir, 'desktop.fresh-one') }
  const retry = { ...original, stamp: 'retry' }
  const host = new EventEmitter()
  const options = { alive: pid => pid === 303, now: () => startedAt, host }
  writeFileSync(file, JSON.stringify(original))
  writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: 303, startedAt }))
  writeFileSync(join(paths.stateDir, 'last-result.json'), JSON.stringify({ status: 'pending', mode: 'unlink', stamp: original.stamp }))
  recordPendingQuitStatus(paths.stateDir, original.stamp, false)
  const dispose = observeQuitAttempts(paths, host)
  const inspect = requestId => host.emit('message', { type: 'quit-inspection', requestId })
  try {
    inspect(1)
    assert.equal(existsSync(permit), true)
    assert.throws(() => scheduleSwitch({ ...retry, backupDir: join(paths.profilesDir, 'desktop.fresh-two') }, options), { code: 'busy' })
    assert.equal(existsSync(permit), true)
    const reused = scheduleSwitch(retry, options)
    assert.equal(reused.reused, true)
    assert.equal(reused.stamp, original.stamp)
    inspect(2)
    assert.equal(existsSync(permit), true, 'reused switch must reset prior quit inspection')
    inspect(3)
    assert.equal(existsSync(permit), false, 'a subsequent quit inspection must still cancel the switch')
  } finally {
    dispose()
  }
  assert.equal(host.listenerCount('message'), 0)
})

test('pending 锁标记 standalone-start / next-switch / install 时 busy 错误提示准确，next-switch 支持 TTL 过期回收', t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'pb-standalone-busy-'))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const lock = join(stateDir, 'pending')
  const startedAt = 1_700_000_000_000
  mkdirSync(lock, { recursive: true })
  assert.throws(() => acquirePendingLock(stateDir, { alive: () => true }), error => {
    assert.equal(error.code, 'busy')
    assert.match(error.message, /已有一个切换在等待桌面退出/)
    return true
  })
  writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt, mode: 'standalone-start' }))
  assert.throws(() => acquirePendingLock(stateDir, { alive: () => true, now: () => startedAt }), error => {
    assert.equal(error.code, 'busy')
    assert.match(error.message, /独立酒馆服务正在启动，请稍后再试；若启动已异常中断，重试时系统会自动清理陈旧记录/)
    return true
  })
  writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt, mode: 'install' }))
  assert.throws(() => acquirePendingLock(stateDir, { alive: () => true, now: () => startedAt }), error => {
    assert.equal(error.code, 'busy')
    assert.match(error.message, /正在安装或更新桌面配置，请稍后再试；若安装已异常中断，重试时系统会自动清理陈旧记录/)
    return true
  })
  writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt, mode: 'next-switch', phase: 'reserved' }))
  assert.throws(() => acquirePendingLock(stateDir, { alive: () => true, now: () => startedAt + 120000 }), error => {
    assert.equal(error.code, 'busy')
    assert.match(error.message, /NEXT 正在切换配置，请稍后再试；若切换已中断，重试时系统会自动清理陈旧记录/)
    return true
  })
  const reclaimed = acquirePendingLock(stateDir, { alive: () => true, now: () => startedAt + 120001 })
  assert.equal(reclaimed.reclaimed, true)
  assert.equal(reclaimed.lock, lock)
})

test('切换成功后重启前发现独立服务运行中时保留 standalone-busy 错误码', async t => {
  const { paths, file } = pendingSwitch(t, 'link')
  const tavernDir = join(paths.profilesDir, 'tavern')
  mkdirSync(tavernDir, { recursive: true })
  mkdirSync(join(paths.home, 'logs'), { recursive: true })
  let relaunched = false
  const code = await runSwitchJob(file, {
    wait: async () => {},
    perform: () => {
      fs.symlinkSync(tavernDir, paths.activeDir, process.platform === 'win32' ? 'junction' : 'dir')
      writeFileSync(join(paths.home, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: process.pid }))
      return { changed: true }
    },
    relaunch: () => { relaunched = true },
  })
  assert.equal(code, 1)
  assert.equal(relaunched, false)
  const result = readLastResult(paths.stateDir)
  assert.equal(result.status, 'failed')
  assert.equal(result.code, 'standalone-busy')
  assert.match(result.message, /切换完成。 未重新打开桌面。.*独立酒馆服务可能仍在运行/)
})

test('开始发布后拒绝取消，不把已完成切换报告为已取消', async t => {
  const { paths, file, request } = pendingSwitch(t)
  const result = await runSwitchJob(file, {
    wait: async () => {},
    perform: () => {
      assert.throws(() => cancelSwitch(paths, request.stamp), { code: 'switch-expired' })
      return { changed: true }
    },
    relaunch: () => {},
  })
  assert.equal(result, 0)
  assert.equal(readLastResult(paths.stateDir).status, 'succeeded')
})

test('真实助手收到取消后无需等待桌面退出即可释放锁', { timeout: 45000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-cancel-worker-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const paths = resolvePaths({ DSH_HOME: home })
  const lock = join(paths.stateDir, 'pending')
  const pids = [process.pid, process.ppid]
  const ownership = await captureOwnedProcesses(pids)
  const receipt = await scheduleSwitch({ mode: 'link', home, stateDir: paths.stateDir, stamp: 'cancel',
    liveDir: paths.activeDir, pids, ownership })
  assert.equal(readLastResult(paths.stateDir).status, 'pending')
  cancelSwitch(paths, receipt.stamp)
  await waitForExit([receipt.pid], { timeout: 15000 })
  assert.equal(existsSync(lock), false)
  assert.equal(readLastResult(paths.stateDir).status, 'cancelled')
})

test('explicit switch records a one-shot continuation so reopening without env marker does not bounce back', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-continue-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const stateDir = join(home, 'profile-bridge')
  const lock = join(stateDir, 'pending')
  mkdirSync(lock, { recursive: true })
  const job = join(lock, 'request.json')
  writeFileSync(job, JSON.stringify({
    mode: 'unlink', stamp: 'switch-1', home, stateDir, pids: [11, 22],
  }))
  const code = await runSwitchJob(job, {
    wait: async () => {},
    perform: async () => ({ changed: true }),
    relaunch: () => {},
  })
  assert.equal(code, 0)
  assert.equal(consumeProfileContinuation(home, 'desktop'), true)
  assert.equal(consumeProfileContinuation(home, 'desktop'), false, 'continuation is consumed once')
  recordProfileContinuation(home, 'desktop', { now: () => 1000 })
  assert.equal(consumeProfileContinuation(home, 'desktop', { now: () => 1000 + 3 * 60 * 1000 }), false, 'expired continuation is ignored')
})


test('a quit callback cannot overwrite a terminal result published while the callback runs', t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'pb-quit-race-'))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const resultFile = join(stateDir, 'last-result.json')
  const quitFile = join(stateDir, 'pending-quit.json')
  const terminal = { status: 'failed', mode: 'unlink', stamp: 'one', message: 'waiting for Desktop timed out' }
  mkdirSync(join(stateDir, 'pending'))
  writeFileSync(join(stateDir, 'pending', 'request.json'), JSON.stringify({ mode: 'unlink', stamp: 'one' }))
  writeFileSync(resultFile, JSON.stringify({ status: 'pending', mode: 'unlink', stamp: 'one' }))

  const write = fs.writeFileSync
  const rename = fs.renameSync
  let published = false
  const publish = () => { published = true; write(resultFile, JSON.stringify(terminal)) }
  const onWrite = t.mock.method(fs, 'writeFileSync', (path, ...args) => {
    if (path === resultFile) publish()
    return write(path, ...args)
  })
  const onRename = t.mock.method(fs, 'renameSync', (source, target) => {
    if (target === quitFile) publish()
    return rename(source, target)
  })
  syncBuiltinESMExports()
  try {
    recordPendingQuitStatus(stateDir, 'one', false)
  } finally {
    onWrite.mock.restore()
    onRename.mock.restore()
    syncBuiltinESMExports()
  }

  assert.equal(published, true)
  assert.deepEqual(JSON.parse(readFileSync(resultFile, 'utf8')), terminal)
  const result = readLastResult(stateDir)
  assert.equal(result.status, 'failed')
  assert.equal(result.message, terminal.message)
  assert.equal(result.closesApp, undefined)
})

test('a claimed continuation cannot be consumed again even when cleanup fails', t => {
  const home = mkdtempSync(join(tmpdir(), 'pb-continue-claim-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  recordProfileContinuation(home, 'desktop')
  const remove = fs.rmSync
  const onRemove = t.mock.method(fs, 'rmSync', (path, ...args) => {
    if (path.includes('continue-profile.json')) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' })
    return remove(path, ...args)
  })
  syncBuiltinESMExports()
  try {
    assert.equal(consumeProfileContinuation(home, 'desktop'), true)
    assert.equal(consumeProfileContinuation(home, 'desktop'), false)
  } finally {
    onRemove.mock.restore()
    syncBuiltinESMExports()
  }
})
