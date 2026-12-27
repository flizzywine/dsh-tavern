import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, realpathSync, existsSync, readdirSync, rmSync, copyFileSync, cpSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { removeTreeSync } from '../bin/portable-fs.mjs'
import { startService } from '../bin/service-lifecycle.mjs'
import { DESKTOP_EXIT_WAIT_MS } from '../tavern-plugin/packages/dsh-tavern/lib/processes.mjs'
import { switchProfile, renameWithRetry, readLastResult, scheduleSwitch, waitForExit } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { listBackups, validateTarget, validateSwitchBackup, statusPayload, listProfiles } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'
import { runSwitchJob } from '../tavern-plugin/packages/dsh-tavern/lib/worker.mjs'
import { validateInstallationRequest } from '../tavern-plugin/packages/dsh-tavern/lib/installation.mjs'
import { apply } from '../tavern-plugin/packages/dsh-tavern/index.js'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'pb-retry-'))
  t.after(() => removeTreeSync(home, { retries: 5 }))
  const profilesRoot = join(home, 'profiles')
  for (const name of ['desktop', 'tavern']) {
    mkdirSync(join(profilesRoot, name), { recursive: true })
    writeFileSync(join(profilesRoot, name, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: ['dsh-tavern'] } } }))
    writeFileSync(join(profilesRoot, name, 'save'), `${name} bytes`)
  }
  const stateDir = join(home, 'profile-bridge')
  for (const name of ['desktop', 'tavern']) {
    cpSync(new URL('../tavern-plugin/packages/dsh-tavern/', import.meta.url), join(profilesRoot, name, 'node_modules/dsh-tavern'), { recursive: true })
  }
  mkdirSync(stateDir)
  return { mode: 'link', profilesRoot, liveDir: join(profilesRoot, 'desktop'), targetDir: join(profilesRoot, 'tavern'), stateDir, stamp: 'test', pids: [], relaunch: 'fake-desktop' }
}
const busy = () => Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
function clock() {
  let time = 0
  return { platform: 'win32', timeout: 20, interval: 10, now: () => time, delay: async ms => { time += ms } }
}
function job(request) {
  const lock = join(request.stateDir, 'pending')
  mkdirSync(lock)
  const path = join(lock, 'request.json')
  writeFileSync(path, JSON.stringify(request))
  return path
}

function putJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value))
}

function launcherStorageFixture(t, host = 'desktop') {
  const request = fixture(t)
  const home = dirname(request.profilesRoot)
  const mac = process.platform === 'darwin'
  const resources = mac ? join(home, 'Harness.app/Contents/Resources') : join(home, 'Harness/resources')
  const executable = mac ? join(home, 'Harness.app/Contents/MacOS/Harness') : join(home, 'Harness/Harness.exe')
  const app = join(resources, 'app')
  const kernel = host === 'next' ? app : join(app, 'dsh')
  putJson(join(app, 'package.json'), { name: host === 'next' ? 'dsh-desktop-next' : '@deepseek-ai/dsh-desktop' })
  putJson(join(kernel, 'node_modules/@deepseek-ai/dsh-app-boot/package.json'), { name: '@deepseek-ai/dsh-app-boot', version: '0.3.0-rc.4' })
  return {
    request: { ...request, host, home, relaunch: executable },
    paths: { host, home, profilesDir: request.profilesRoot, activeDir: request.liveDir, activeName: 'desktop' },
    executable,
    writeStorage: (version, profile = 'tavern') => putJson(join(home, 'profile-data', profile, 'storages/workspace.json'), { unit: { version } }),
  }
}

test('desktop rejects v3 from the default/manual target and rechecks after the GUI exits', async t => {
  const { request, paths, executable, writeStorage } = launcherStorageFixture(t)
  writeStorage(3)
  assert.throws(() => validateTarget(paths, 'tavern', executable), { code: 'STORAGE_V3_DOWNGRADE_BLOCKED' })
  const callbacks = []
  const blocked = await runSwitchJob(job(request), {
    wait: async () => { callbacks.push('wait') },
    relaunch: () => { callbacks.push('relaunch') },
  })
  assert.equal(blocked, 1)
  assert.deepEqual(callbacks, [])
  assert.equal(readLastResult(request.stateDir).code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')

  writeStorage(2)
  assert.equal(validateTarget(paths, 'tavern', executable).name, 'tavern')
  assert.equal(await runSwitchJob(job(request), {
    wait: async () => { writeStorage(3) },
    relaunch: () => { callbacks.push('relaunch') },
  }), 1)
  assert.deepEqual(callbacks, [])
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')

  writeStorage(2)
  assert.equal(await runSwitchJob(job(request), {
    wait: async () => {},
    relaunch: () => { callbacks.push('relaunch') },
  }), 0)
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
  assert.deepEqual(callbacks, ['relaunch'])
})

test('NEXT managed install checks the runtime and storage before scheduling a restart', async t => {
  const { request, writeStorage } = launcherStorageFixture(t, 'next')
  writeStorage(3)
  const calls = []
  assert.equal(await runSwitchJob(job({ ...request, mode: 'install' }), {
    wait: async () => { calls.push('wait') },
    perform: async () => { calls.push('install') },
    relaunch: () => { calls.push('relaunch') },
  }), 1)
  assert.equal(readLastResult(request.stateDir).code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  assert.deepEqual(calls, [])
})

test('desktop revalidates the published Profile immediately before the relaunch callback', async t => {
  const { request, writeStorage } = launcherStorageFixture(t)
  writeStorage(2)
  let launched = false
  assert.equal(await runSwitchJob(job(request), {
    wait: async () => {},
    perform: async request => {
      const result = await switchProfile(request)
      writeStorage(3)
      return result
    },
    relaunch: () => { launched = true },
  }), 1)
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
  assert.equal(launched, false)
  assert.equal(readLastResult(request.stateDir).code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
})

test('openOriginal checks the effective desktop Profile before launching or focusing the app', async t => {
  const { request, executable, writeStorage } = launcherStorageFixture(t)
  putJson(executable, {})
  t.mock.property(process, 'env', { ...process.env, DSH_HOME: request.home, DSH_DESKTOP_NODE_EXECUTABLE: executable })
  if (typeof process.send === 'function') t.mock.property(process, 'send', undefined)
  let handle
  apply({
    connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
    effect() {},
  })
  let launches = 0
  t.mock.method(childProcess, 'spawn', () => {
    launches++
    const child = Object.assign(new EventEmitter(), { unref() {} })
    queueMicrotask(() => child.emit('spawn'))
    return child
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  writeStorage(3, 'desktop')
  assert.equal((await handle('openOriginal')).error.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  writeStorage(2, 'desktop')
  await switchProfile(request)
  writeStorage(3)
  assert.equal((await handle('openOriginal')).error.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  const relocated = join(request.home, 'relocated/profile')
  mkdirSync(dirname(relocated))
  renameSync(request.targetDir, relocated)
  unlinkSync(request.liveDir)
  for (const entry of [request.liveDir, request.targetDir]) {
    symlinkSync(relocated, entry, process.platform === 'win32' ? 'junction' : 'dir')
  }
  assert.equal((await handle('openOriginal')).error.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  assert.equal(launches, 0)
  writeStorage(2)
  assert.deepEqual(await handle('openOriginal'), { ok: true, value: { opened: true } })
  assert.equal(launches, 1)
})

for (const [host, linked, initialVersion, exitVersion] of [
  ['desktop', true, 2, 3], ['desktop', false, 3, 3], ['next', false, 2, 3],
  ['desktop', true, 2, 2], ['next', false, 2, 2],
]) test(`uninstall preserves both storage roots and fences original activation (${host}, linked=${linked}, v${exitVersion})`, async t => {
  const { request, paths, writeStorage } = launcherStorageFixture(t, host)
  const app = join(request.home, 'apps/dsh-tavern')
  putJson(join(app, 'package.json'), { name: 'dsh-profile-tavern' })
  putJson(join(app, '.dsh-tavern-local.json'), { host, dshHome: request.home })
  putJson(join(request.home, 'logs/tavern-installation.json'), { host, dshHome: request.home, sourceRoot: app })
  putJson(join(request.liveDir, 'package.json'), { name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } })
  putJson(join(request.targetDir, 'package.json'), { name: 'dsh-profile-tavern', dsh: { profile: { bundles: ['dsh-tavern'] } } })
  const worker = join(request.home, 'worker')
  cpSync(new URL('../tavern-plugin/packages/dsh-tavern/lib', import.meta.url), worker, { recursive: true })
  copyFileSync(new URL('../bin/installation-state.cjs', import.meta.url), join(worker, 'installation-state.cjs'))
  const { runSwitchJob: detached } = await import(pathToFileURL(join(worker, 'worker.mjs')).href)
  // Replace only native process inventory, the wait callback and GUI spawn.
  const inventory = process.platform === 'win32'
    ? '{"rows":[{"pid":42,"name":"fixture-idle.exe"}]}'
    : '42 /usr/bin/fixture-idle\n'
  const fakeInventory = () => assert.fail('use the promisified process inventory')
  fakeInventory[promisify.custom] = async () => ({ stdout: inventory, stderr: '' })
  t.mock.property(childProcess, 'execFile', fakeInventory)
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const selection = join(request.home, 'desktop-next.json')
  if (host === 'next') putJson(selection, { version: 1, active: 'tavern' })
  if (linked) await switchProfile(request)
  writeStorage(2)
  writeStorage(initialVersion, 'desktop')
  const activation = validateInstallationRequest({
    ...paths, activeDir: host === 'next' ? request.targetDir : request.liveDir, stateDir: request.stateDir,
  }, 'uninstall', { confirmed: true })
  let launches = 0
  const blocked = linked && exitVersion === 3
  const code = await detached(job({ ...request, ...activation }), {
    wait: async () => { writeStorage(exitVersion, 'desktop') },
    relaunch: () => { launches++ },
  })
  const status = readLastResult(request.stateDir)
  assert.equal(code, blocked ? 1 : 0, JSON.stringify(status))
  assert.equal(launches, exitVersion === 2 ? 1 : 0)
  assert.equal(existsSync(app), blocked)
  assert.equal(existsSync(request.targetDir), blocked)
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), blocked ? 'tavern bytes' : 'desktop bytes')
  assert.equal(readFileSync(join(request.home, 'profile-data/tavern/storages/workspace.json'), 'utf8'), '{"unit":{"version":2}}')
  assert.deepEqual(JSON.parse(readFileSync(join(request.home, 'profile-data/desktop/storages/workspace.json'), 'utf8')), { unit: { version: exitVersion } })
  assert.equal(status.status, blocked ? 'failed' : 'succeeded')
  if (blocked) assert.equal(status.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  if (exitVersion === 3) assert.match(blocked ? status.message : status.warning, /兼容/)
  if (host === 'next') assert.equal(JSON.parse(readFileSync(selection, 'utf8')).active, exitVersion === 2 ? 'desktop' : 'tavern')
})

test('Windows sharing retries are bounded; permanent and non-Windows errors are not retried', async () => {
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    let calls = 0
    await assert.rejects(renameWithRetry('a', 'b', { ...clock(), rename: () => { calls++; throw Object.assign(Error('locked'), { code }) } }), /目录仍被占用/)
    assert.equal(calls, 3)
  }
  for (const [platform, code] of [['win32', 'ENOENT'], ['linux', 'EBUSY']]) {
    let calls = 0
    await assert.rejects(renameWithRetry('a', 'b', { ...clock(), platform, rename: () => { calls++; throw Object.assign(Error('stop'), { code }) } }), /stop/)
    assert.equal(calls, 1)
  }
})

test('blocked first move preserves original bytes, target bytes and removes only staging link', async t => {
  const request = fixture(t)
  await assert.rejects(switchProfile(request, { retry: clock(), rename: () => { throw busy() } }), /目录仍被占用/)
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
  assert.equal(readFileSync(join(request.targetDir, 'save'), 'utf8'), 'tavern bytes')
  assert.deepEqual(readdirSync(request.profilesRoot).sort(), ['desktop', 'tavern'])
})

test('retry releases lock and round trip preserves both profiles; reverse publish failure rolls back junction', async t => {
  const request = fixture(t)
  let blocked = true
  await switchProfile(request, { retry: { ...clock(), onRetry: () => { blocked = false } }, rename: (a, b) => { if (blocked) throw busy(); renameSync(a, b) } })
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
  await assert.rejects(switchProfile({ ...request, mode: 'unlink', stamp: 'reverse' }, { retry: clock(), rename: (a, b) => { if (a.includes('.fresh-')) throw busy(); renameSync(a, b) } }), /目录仍被占用/)
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
  await switchProfile({ ...request, mode: 'unlink', stamp: 'again' })
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
  assert.equal(readFileSync(join(request.targetDir, 'save'), 'utf8'), 'tavern bytes')
})

test('worker retries a temporary lock without stopping descendants and persists success before relaunch', async t => {
  const request = { ...fixture(t), ownership: { roots: [], descendants: [] } }
  const order = []
  let blocked = true
  const result = await runSwitchJob(job(request), {
    waitOwned: async () => { order.push('exited') },
    perform: (r, options) => switchProfile(r, { retry: { ...options.retry, ...clock() }, rename: (a, b) => {
      if (blocked) { blocked = false; order.push('busy'); throw busy() }
      renameSync(a, b)
    } }),
    relaunch: () => { order.push('relaunch'); assert.equal(JSON.parse(readFileSync(join(request.stateDir, 'last-result.json'))).status, 'succeeded') },
  })
  assert.equal(result, 0)
  assert.deepEqual(order, ['exited', 'busy', 'relaunch'])
  assert.equal(existsSync(join(request.stateDir, 'pending')), false)
})

test('worker reports failed rollback with backup and never reopens missing entry', async t => {
  const request = fixture(t)
  let calls = 0
  const result = await runSwitchJob(job(request), {
    perform: r => switchProfile(r, { retry: clock(), rename: (a, b) => { if (++calls > 1) throw busy(); renameSync(a, b) } }),
    relaunch: () => assert.fail('must not reopen after failed recovery'),
  })
  assert.equal(result, 1)
  const status = JSON.parse(readFileSync(join(request.stateDir, 'last-result.json')))
  assert.equal(status.recoveryRequired, true)
  assert.match(status.message, /desktop.fresh-test/)
  assert.equal(existsSync(request.liveDir), false)
  assert.equal(readFileSync(join(request.profilesRoot, 'desktop.fresh-test', 'save'), 'utf8'), 'desktop bytes')
  assert.equal(readFileSync(join(request.targetDir, 'save'), 'utf8'), 'tavern bytes')
})

test('launcher finishes installation without waiting for or restarting Desktop', async t => {
  const request = { ...fixture(t), mode: 'install', ownership: { roots: [], descendants: [{ pid: 10 }] } }
  const order = []
  const result = await runSwitchJob(job(request), {
    waitOwned: async () => assert.fail('installation must not wait for Desktop'),
    perform: async () => {
      order.push('install')
      return { installed: true }
    },
    relaunch: () => assert.fail('installation must not relaunch Desktop'),
  })
  assert.equal(result, 0)
  assert.deepEqual(order, ['install'])
  const status = JSON.parse(readFileSync(join(request.stateDir, 'last-result.json')))
  assert.equal(status.mode, 'install')
  assert.equal(status.status, 'succeeded')
})

test('NEXT 在酒馆准备更新，只在应用时等待 GUI 和宿主退出', async t => {
  const request = { ...fixture(t), host: 'next', activeName: 'tavern', mode: 'install', appDir: '/managed/tavern', ownership: { roots: [{ pid: 10 }], descendants: [{ pid: 20 }] } }
  const order = []
  const result = await runSwitchJob(job(request), {
    waitOwned: async owner => order.push(owner.roots[0].pid),
    perform: async (_request, { waitForDesktop }) => {
      order.push('prepare')
      await waitForDesktop()
      order.push('install')
    },
    relaunch: (_exe, options) => {
      assert.equal(options.continueProfile, false)
      order.push('relaunch')
    },
  })
  assert.equal(result, 0)
  assert.deepEqual(order, ['prepare', 10, 'install', 'relaunch'])
  assert.equal(JSON.parse(readFileSync(join(request.stateDir, 'last-result.json'))).updated, true)
})

test('normal quit timeout never cleans descendants, changes directories, or relaunches', async t => {
  const request = fixture(t)
  assert.equal(await runSwitchJob(job(request), {
    wait: async () => { throw Error('quit timeout') },
    relaunch: () => assert.fail('not exited'),
  }), 1)
  assert.equal(JSON.parse(readFileSync(join(request.stateDir, 'last-result.json'))).message, 'quit timeout')
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
})

test('staging cleanup failure never masks failed rollback or permits relaunch', async t => {
  const request = fixture(t)
  let calls = 0
  const result = await runSwitchJob(job(request), {
    perform: r => switchProfile(r, {
      retry: clock(),
      rename: (a, b) => { if (++calls > 1) throw busy(); renameSync(a, b) },
      removeLink: () => { throw Object.assign(Error('staging locked'), { code: 'EPERM' }) },
    }),
    relaunch: () => assert.fail('must not reopen after failed recovery'),
  })
  assert.equal(result, 1)
  const status = JSON.parse(readFileSync(join(request.stateDir, 'last-result.json')))
  assert.equal(status.recoveryRequired, true)
  assert.match(status.message, /staging locked/)
  assert.equal(existsSync(request.liveDir), false)
})

test('scheduling rejects unresolved recovery instead of overwriting evidence', async t => {
  const { scheduleSwitch } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
  const request = fixture(t)
  const evidence = JSON.stringify({ status: 'failed', recoveryRequired: true, message: 'backup must be checked' })
  writeFileSync(join(request.stateDir, 'last-result.json'), evidence)
  assert.throws(() => scheduleSwitch(request), error => error.code === 'recovery-required')
  assert.equal(readFileSync(join(request.stateDir, 'last-result.json'), 'utf8'), evidence)
  assert.equal(existsSync(join(request.stateDir, 'pending')), false)
})

test('real standalone worker process switches and restores without losing profile data', async t => {
  const { execFileSync } = await import('node:child_process')
  const request = { ...fixture(t), relaunch: undefined }
  const alias = join(request.stateDir, 'launcher')
  const copy = join(request.targetDir, 'node_modules', 'dsh-tavern')
  symlinkSync(copy, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const worker = join(alias, 'lib/worker.mjs')
  try {
    for (const mode of ['link', 'unlink']) {
      execFileSync(process.execPath, [worker, job({ ...request, mode, stamp: mode })], { cwd: request.stateDir, timeout: 10000 })
      const status = JSON.parse(readFileSync(join(request.stateDir, 'last-result.json')))
      assert.equal(status.status, 'succeeded')
      assert.equal(status.mode, mode)
      assert.equal(existsSync(join(request.stateDir, 'pending')), false)
    }
  } finally { unlinkSync(alias) }
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
  assert.equal(readFileSync(join(request.targetDir, 'save'), 'utf8'), 'tavern bytes')
})

test('spawn failure or a worker exiting before readiness leaves the desktop intact and allows retry', async t => {
  const request = { ...fixture(t), relaunch: undefined }
  const spawn = childProcess.spawn
  for (const mode of ['missing', 'early-exit']) {
    const mock = t.mock.method(childProcess, 'spawn', (exe, args, options) => mode === 'missing'
      ? spawn(join(request.stateDir, 'missing-worker.exe'), args, options)
      : spawn(exe, ['-e', 'process.exit(1)'], options))
    syncBuiltinESMExports()
    try {
      await assert.rejects(scheduleSwitch(request), { code: 'worker-start-failed' })
    } finally {
      mock.mock.restore()
      syncBuiltinESMExports()
    }
    assert.equal(existsSync(join(request.stateDir, 'pending')), false)
    assert.equal(readLastResult(request.stateDir).code, 'worker-start-failed')
    assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
  }
  const receipt = await scheduleSwitch(request)
  assert.ok(receipt.pid > 1)
  await waitForExit([receipt.pid], { timeout: 15000 })
  assert.equal(existsSync(join(request.stateDir, 'pending')), false)
  assert.equal(readLastResult(request.stateDir).status, 'succeeded')
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
})

test('切入酒馆和切回原版时允许桌面首次显示窗口，并保留当前配置', async t => {
  const r = fixture(t)
  const launches = []
  const mock = t.mock.method(childProcess, 'spawn', (exe, args, options) => {
    launches.push({ exe, options })
    const child = new EventEmitter()
    child.unref = () => {}
    queueMicrotask(() => child.emit('spawn'))
    return child
  })
  syncBuiltinESMExports()
  try {
    for (const mode of ['link', 'unlink']) {
      assert.equal(await runSwitchJob(job({ ...r, mode, stamp: mode })), 0)
    }
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(launches.length, 2)
  for (const { exe, options } of launches) {
    assert.equal(exe, r.relaunch)
    assert.notEqual(options.windowsHide, true)
    assert.equal(options.detached, true)
    assert.equal(options.env.ELECTRON_RUN_AS_NODE, undefined)
    assert.equal(options.env.DSH_TAVERN_CONTINUE_PROFILE, '1')
  }
})

test('failed Desktop spawn reports the committed switch and the need for manual launch', async t => {
  const r = fixture(t)
  r.relaunch = join(r.stateDir, 'missing-desktop.exe')
  assert.equal(await runSwitchJob(job(r)), 1)
  assert.equal(realpathSync(r.liveDir), realpathSync(r.targetDir))
  const result = readLastResult(r.stateDir)
  assert.equal(result.code, 'relaunch-failed')
  assert.match(result.message, /切换完成.*手动启动/)
  assert.doesNotMatch(readFileSync(result.logPath, 'utf8'), /已重新打开|已发起桌面启动/)
})

test('a declared link cannot substitute for installed launcher files before or after quit', async t => {
  const r = fixture(t)
  const paths = { profilesDir: r.profilesRoot, activeDir: r.liveDir, activeName: 'desktop' }
  const pkg = join(r.targetDir, 'node_modules', 'dsh-tavern')
  const source = join(r.stateDir, 'app')
  writeFileSync(join(r.targetDir, 'package.json'), JSON.stringify({
    dsh: { profile: { bundles: ['dsh-tavern'] } }, dshTavern: { source, profileBridge: true },
    dependencies: { 'dsh-tavern': 'link:' + join(source, 'tavern-plugin', 'packages', 'dsh-tavern') },
  }))
  assert.equal(validateTarget(paths, 'tavern').name, 'tavern')
  const result = await runSwitchJob(job(r), {
    wait: async () => rmSync(join(pkg, 'lib/worker.mjs')),
    relaunch: () => {},
  })
  assert.equal(result, 1)
  assert.equal(readFileSync(join(r.liveDir, 'save'), 'utf8'), 'desktop bytes')
  for (const file of ['lib/worker.mjs', 'lib/startup-profile.mjs', 'lib/trusted-home.mjs', 'lib/proxy-environment.mjs',
    'assets/achievement-art.css', 'assets/achievement-badges.webp', 'client.js', 'package.json']) {
    const path = join(pkg, file)
    rmSync(path, { force: true })
    assert.throws(() => validateTarget(paths, 'tavern'), { code: 'no-bridge' })
    assert.equal(listProfiles(paths).find(p => p.name === 'tavern').hasBridge, false)
    cpSync(new URL('../tavern-plugin/packages/dsh-tavern/' + file, import.meta.url), path)
    assert.equal(validateTarget(paths, 'tavern').name, 'tavern')
  }
})

test('NEXT 在原生切换前重查目标插件文件和独立服务', async t => {
  const { request, paths } = launcherStorageFixture(t, 'next')
  const profile = { home: request.home, dir: request.liveDir, name: 'desktop' }
  let handle
  apply({
    get: key => ({ profileContext: profile, desktopProfiles: { current: profile } })[key],
    connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
    effect() {},
  })
  const check = () => handle('check-next-switch', { target: 'tavern' })
  const dir = join(request.targetDir, 'node_modules', 'dsh-tavern-plugin')
  putJson(join(request.targetDir, 'package.json'), { name: 'dsh-profile-tavern',
    dsh: { profile: { bundles: ['dsh-tavern', 'dsh-tavern-plugin'] } } })
  putJson(join(dir, 'package.json'), { name: 'dsh-tavern-plugin' })
  for (const name of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml']) putJson(join(dir, name), {})
  const ok = await check()
  assert.equal(ok.ok, true)
  assert.match(ok.value.token, /^[0-9a-f-]{36}$/)
  assert.equal((await handle('release-next-switch', { token: ok.value.token })).value.released, true)
  const pidFile = join(request.home, 'logs', 'tavern.pid.json')
  putJson(pidFile, { pid: process.pid })
  assert.equal((await check()).error.code, 'standalone-busy')
  assert.equal(existsSync(join(request.stateDir, 'pending')), false)
  unlinkSync(pidFile)
  unlinkSync(join(dir, 'lib/client.js'))
  assert.equal((await check()).error.code, 'no-bridge')
  assert.equal(existsSync(join(request.stateDir, 'pending')), false)
  assert.equal(listProfiles(paths).find(p => p.name === 'tavern').hasBridge, false)
})

test('NEXT 原生切换与 startService 双向互斥，支持显式释放、死进程与 TTL 过期回收', async t => {
  const { request } = launcherStorageFixture(t, 'next')
  const profile = { home: request.home, dir: request.liveDir, name: 'desktop' }
  let handle
  apply({
    get: key => ({ profileContext: profile, desktopProfiles: { current: profile } })[key],
    connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
    effect() {},
  })
  const dir = join(request.targetDir, 'node_modules', 'dsh-tavern-plugin')
  putJson(join(request.targetDir, 'package.json'), { name: 'dsh-profile-tavern',
    dsh: { profile: { bundles: ['dsh-tavern', 'dsh-tavern-plugin'] } } })
  putJson(join(dir, 'package.json'), { name: 'dsh-tavern-plugin' })
  for (const name of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml']) putJson(join(dir, name), {})
  const pending = join(request.stateDir, 'pending')
  const pidFile = join(request.home, 'logs', 'tavern.pid.json')

  // 1. startService 持有 standalone-start 锁（尚未写出 tavern.pid.json）-> check-next-switch（tavern/desktop）都报 busy。
  let enteredStart
  let allowStartFinish
  const startReady = new Promise(resolve => { enteredStart = resolve })
  const releaseStart = new Promise(resolve => { allowStartFinish = resolve })
  const startTask = startService({
    host: 'desktop',
    root: request.home,
    profileDir: request.targetDir,
    startProfile: async ({ onLockReleasable }) => {
      enteredStart()
      await releaseStart
      putJson(pidFile, { pid: process.pid })
      await onLockReleasable()
      return { started: true }
    },
  })
  await startReady
  for (const target of ['tavern', 'desktop']) {
    const blocked = await handle('check-next-switch', { target })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.error.code, 'busy')
    assert.match(blocked.error.message, /独立酒馆服务正在启动/)
  }
  allowStartFinish()
  assert.deepEqual(await startTask, { started: true })
  const afterPid = await handle('check-next-switch', { target: 'tavern' })
  assert.equal(afterPid.ok, false)
  assert.equal(afterPid.error.code, 'standalone-busy')
  assert.equal(existsSync(pending), false)
  unlinkSync(pidFile)

  // 2. check-next-switch 持有 next-switch 锁 -> startService 立即报 busy，不启动且不写 tavern.pid.json。
  const acquired = await handle('check-next-switch', { target: 'tavern' })
  assert.equal(acquired.ok, true)
  const token = acquired.value.token
  assert.match(token, /^[0-9a-f-]{36}$/)
  assert.equal((await handle('start-next-switch', { token })).value.started, true)
  assert.equal((await handle('start-next-switch', { token })).error.code, 'switch-expired')
  unlinkSync(join(dir, 'lib/client.js'))
  assert.equal((await handle('check-next-switch', { target: 'tavern' })).error.code, 'busy')
  putJson(join(dir, 'lib/client.js'), {})
  await assert.rejects(
    startService({
      host: 'desktop',
      root: request.home,
      profileDir: request.targetDir,
      startProfile: async () => assert.fail('must not start while NEXT is switching'),
    }),
    error => error.code === 'busy' && /NEXT 正在切换配置/.test(error.message),
  )
  assert.equal(existsSync(pidFile), false)

  // 3. release-next-switch 错误 token 不会释放；正确 token 可释放。
  const wrongRelease = await handle('release-next-switch', { token: '00000000-0000-0000-0000-000000000000' })
  assert.deepEqual(wrongRelease, { ok: true, value: { released: false } })
  assert.equal(existsSync(pending), true)
  const rightRelease = await handle('release-next-switch', { token })
  assert.deepEqual(rightRelease, { ok: true, value: { released: true } })
  assert.equal(existsSync(pending), false)

  // 4. 宿主 PID 已退出或 next-switch 锁超过 TTL 时，startService 可自动回收并成功启动。
  const deadAcquired = await handle('check-next-switch', { target: 'tavern' })
  assert.equal(deadAcquired.ok, true)
  const acceptedToken = deadAcquired.value.token
  assert.equal((await handle('start-next-switch', { token: acceptedToken })).value.started, true)
  const workerFile = join(pending, 'worker.json')
  const worker = JSON.parse(readFileSync(workerFile, 'utf8'))
  putJson(workerFile, { ...worker, startedAt: Date.now() - DESKTOP_EXIT_WAIT_MS - 1000 })
  // The native command wrote the Profile before returning and is still shutting down.
  putJson(join(request.home, 'desktop-next.json'), { version: 1, active: 'tavern' })
  assert.equal((await handle('release-next-switch', { token: acceptedToken })).value.released, false)
  await assert.rejects(startService({
    host: 'desktop', root: request.home, profileDir: request.targetDir,
    alive: pid => pid === worker.guiPid,
    startProfile: async () => assert.fail('NEXT GUI is still running'),
  }), { code: 'busy' })
  assert.deepEqual(await startService({
    host: 'desktop',
    root: request.home,
    profileDir: request.targetDir,
    alive: () => false,
    startProfile: async () => ({ reclaimed: 'dead-pid' }),
  }), { reclaimed: 'dead-pid' })
  assert.equal(existsSync(pending), false)

  const expiredAcquired = await handle('check-next-switch', { target: 'tavern' })
  assert.equal(expiredAcquired.ok, true)
  putJson(join(pending, 'worker.json'), {
    pid: process.pid,
    startedAt: Date.now() - DESKTOP_EXIT_WAIT_MS - 1000,
    mode: 'next-switch',
    phase: 'reserved',
    target: 'tavern',
    token: expiredAcquired.value.token,
  })
  assert.equal((await handle('start-next-switch', { token: expiredAcquired.value.token })).error.code, 'switch-expired')
  assert.deepEqual(await startService({
    host: 'desktop',
    root: request.home,
    profileDir: request.targetDir,
    alive: () => true,
    startProfile: async () => ({ reclaimed: 'ttl-expired' }),
  }), { reclaimed: 'ttl-expired' })
  assert.equal(existsSync(pending), false)
  const newest = await handle('check-next-switch', { target: 'tavern' })
  assert.equal(newest.ok, true)
  for (const oldToken of [token, acceptedToken, expiredAcquired.value.token]) {
    assert.equal((await handle('release-next-switch', { token: oldToken })).value.released, false)
    assert.equal((await handle('start-next-switch', { token: oldToken })).error.code, 'switch-expired')
  }
  assert.equal((await handle('release-next-switch', { token: newest.value.token })).value.released, true)
})

test('启动器破损的原版备份在退出前被拦截，等待期间损坏也不会覆盖当前入口', async t => {
  const { request, paths } = launcherStorageFixture(t)
  paths.stateDir = request.stateDir
  const { backup } = await switchProfile(request)
  assert.equal(validateSwitchBackup(paths), backup)
  const entry = join(backup, 'node_modules/dsh-tavern/index.js')
  const calls = []
  const code = await runSwitchJob(job({ ...request, mode: 'unlink', stamp: 'restore' }), {
    wait: async () => unlinkSync(entry),
    relaunch: () => { calls.push(realpathSync(request.liveDir)) },
  })
  assert.equal(code, 1)
  assert.equal(readLastResult(request.stateDir).code, 'no-bridge')
  assert.deepEqual(calls, [realpathSync(request.targetDir)])
  assert.equal(readFileSync(join(backup, 'save'), 'utf8'), 'desktop bytes')
  assert.throws(() => validateSwitchBackup(paths), { code: 'no-bridge' })
  assert.match(statusPayload(paths).backupError, /原版备份中的酒馆启动器/)
})

test('等待退出期间更换备份登记不会还原到其他历史配置', async t => {
  const { request } = launcherStorageFixture(t)
  const { backup } = await switchProfile(request)
  const other = 'desktop.fresh-older'
  cpSync(backup, join(request.profilesRoot, other), { recursive: true })
  const code = await runSwitchJob(job({ ...request, mode: 'unlink', stamp: 'restore', backupDir: backup }), {
    wait: async () => putJson(join(request.stateDir, 'desktop-backup.json'), { name: other }),
    relaunch: () => {},
  })
  assert.equal(code, 1)
  assert.match(readLastResult(request.stateDir).message, /备份已变化/)
  assert.equal(realpathSync(request.liveDir), realpathSync(request.targetDir))
  assert.ok(existsSync(backup))
})

test('独立服务在等待退出时启动会阻止切入，保留原版和服务记录', async t => {
  const { request } = launcherStorageFixture(t)
  const file = join(request.home, 'logs', 'tavern.pid.json')
  const code = await runSwitchJob(job(request), {
    wait: async () => putJson(file, { pid: process.pid }),
    relaunch: () => { assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes') },
  })
  assert.equal(code, 1)
  assert.equal(readLastResult(request.stateDir).code, 'standalone-busy')
  assert.equal(readFileSync(join(request.liveDir, 'save'), 'utf8'), 'desktop bytes')
  assert.equal(JSON.parse(readFileSync(file)).pid, process.pid)
  assert.equal(existsSync(join(request.stateDir, 'continue-profile.json')), false)
})

test('a damaged or missing active backup never falls through to a historical desktop', async t => {
  const r = fixture(t)
  const paths = { profilesDir: r.profilesRoot, stateDir: r.stateDir }
  const { backup } = await switchProfile(r)
  cpSync(backup, join(r.profilesRoot, 'desktop.fresh-older'), { recursive: true })
  cpSync(backup, join(r.profilesRoot, 'desktop.fresh-zzz'), { recursive: true })
  assert.deepEqual(listBackups(paths), ['desktop.fresh-test'])
  writeFileSync(join(backup, 'package.json'), '{')
  for (const missing of [false, true]) {
    if (missing) rmSync(backup, { recursive: true })
    assert.deepEqual(listBackups(paths), [])
    await assert.rejects(switchProfile({ ...r, mode: 'unlink' }), /备份/)
    assert.equal(realpathSync(r.liveDir), realpathSync(r.targetDir))
  }
  rmSync(join(r.stateDir, 'desktop-backup.json'))
  writeFileSync(join(r.profilesRoot, 'desktop.fresh-zzz', 'package.json'), '{}')
  assert.deepEqual(listBackups(paths), [])
})

test('failure to remove the old junction is a warning after a committed restore', async t => {
  const r = fixture(t)
  await switchProfile(r)
  const result = await runSwitchJob(job({ ...r, mode: 'unlink' }), {
    perform: request => switchProfile(request, { removeLink: () => { throw busy() } }),
    relaunch: () => {},
  })
  assert.equal(result, 0)
  const status = readLastResult(r.stateDir)
  assert.equal(status.status, 'succeeded')
  assert.match(status.warning, /desktop.switch-test/)
  assert.equal(readFileSync(join(r.liveDir, 'save'), 'utf8'), 'desktop bytes')
  assert.equal(readFileSync(join(r.targetDir, 'save'), 'utf8'), 'tavern bytes')
})
