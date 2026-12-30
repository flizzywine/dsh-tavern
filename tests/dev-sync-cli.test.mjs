import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { sourceFunction } from './fixtures/source-function.mjs'

const source = readFileSync(new URL('../bin/dev-sync-cli.mjs', import.meta.url), 'utf8')
const home = '/fixture/home'
const app = home + '/apps/dsh-tavern'
const previousPid = 100
const record = { pid: 200, port: 4321, startedAt: '2026-12-27T00:00:00.000Z', startToken: 'fixture' }

function managedStart(platform, overrides = {}) {
  const calls = []
  let now = 0
  const sandbox = vm.createContext({
    Date: { now: () => now },
    setTimeout(fn, ms) { now += ms; fn() },
    process: { platform, execPath: '/fixture/node', pid: 42, getuid: () => 501 },
    randomUUID: () => 'fixture-unit',
    path: path.posix,
    tmpdir: () => '/fixture/tmp',
    escapeXml: value => value,
    existsSync: () => true,
    writeFileSync: (file, content) => calls.push(['write', file, content]),
    unlinkSync: file => calls.push(['unlink', file]),
    spawnSync(command, args, options) {
      calls.push([command, ...args])
      assert.ok(options.timeout > 0)
      return overrides.run?.(command, args) ?? { status: 0 }
    },
    async readyServiceRecord() {
      const probe = calls.some(call => call[1] === 'bootout') ? overrides.retained : overrides.wait
      return probe ? probe() : record
    },
    readPidRecord: () => record,
    stopOwnedService: async state => calls.push(['stopOwnedService', state.record.pid]),
    inspectRecordedProcess: () => 'gone',
    removePidRecord: (file, current) => calls.push(['removePidRecord', file, current.pid]),
  })
  for (const name of ['buildLaunchdPlist', 'runServiceManager', 'waitForServiceReady', 'startDetachedService']) {
    vm.runInContext(sourceFunction(source, name), sandbox)
  }
  const start = () => sandbox.startDetachedService({
    home, app, launcher: app + '/bin/dsh-tavern.mjs', previousPid, timeoutMs: 500,
    env: { HOME: home, DSH_TAVERN_CLI_HOME: home, DSH_TAVERN_PORT: '4321', DSH_TAVERN_START_TIMEOUT: '0.5' },
    fallback: () => assert.fail('must not start directly after a manager failure'),
  })
  return { start, calls }
}

test('launchd success removes the temporary job and rechecks the original new PID', async () => {
  const { start, calls } = managedStart('darwin', {
    retained: async () => { assert.equal(calls.at(-1).at(1), 'bootout'); return record },
  })
  await start()
  const plist = calls[0][2]
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/)
  assert.match(plist, /<key>KeepAlive<\/key><false\/>/)
  assert.match(plist, /<key>AbandonProcessGroup<\/key><true\/>/)
  assert.match(plist, /<key>HOME<\/key><string>\/fixture\/home<\/string>/)
  assert.deepEqual(calls.slice(1), [
    ['launchctl', 'bootstrap', 'gui/501', '/fixture/tmp/com.dsh-tavern.dev-sync-start-42.plist'],
    ['launchctl', 'bootout', 'gui/501/com.dsh-tavern.dev-sync-start-42'],
    ['unlink', '/fixture/tmp/com.dsh-tavern.dev-sync-start-42.plist'],
  ])
  for (const retained of [{ ...record, pid: previousPid }, { ...record, startToken: 'different' }, { ...record, startedAt: 'later' }, null]) {
    await assert.rejects(managedStart('darwin', { retained: async () => retained }).start(), /无法确认服务仍在运行/)
  }
})

test('launchd 移除启动任务后允许一次短暂的 HTTP 超时，仅接受同一个服务进程', async () => {
  for (const same of [true, false]) {
    let probes = 0
    const { start, calls } = managedStart('darwin', {
      retained: () => ++probes === 1 ? null : same ? record : { ...record, startToken: 'replaced' },
    })
    if (same) await start()
    else await assert.rejects(start(), /无法确认服务仍在运行/)
    assert.equal(probes, 2)
    assert.deepEqual(calls.map(call => call[1]).filter(command => ['bootstrap', 'bootout'].includes(command)), ['bootstrap', 'bootout'])
  }
})

test('launchd bootstrap rejection and readiness timeout never use direct startup', async () => {
  const rejected = managedStart('darwin', { run: () => ({ status: 5, stderr: 'bootstrap refused' }) })
  await assert.rejects(rejected.start(), /launchctl bootstrap 失败：bootstrap refused/)
  assert.deepEqual(rejected.calls.map(call => call[0]), ['write', 'launchctl', 'unlink'])

  const timedOut = managedStart('darwin', { wait: async () => null })
  await assert.rejects(timedOut.start(), /launchd 启动服务超时/)
  assert.deepEqual(timedOut.calls.slice(-3), [
    ['launchctl', 'bootout', 'gui/501/com.dsh-tavern.dev-sync-start-42'],
    ['stopOwnedService', record.pid],
    ['unlink', '/fixture/tmp/com.dsh-tavern.dev-sync-start-42.plist'],
  ])
})

test('systemd tracks the service cgroup beyond launcher exit and leaves a ready unit active', async () => {
  const { start, calls } = managedStart('linux')
  await start()
  assert.equal(calls.length, 1)
  const [command, ...args] = calls[0]
  assert.equal(command, 'systemd-run')
  for (const arg of ['--user', '--collect', '--property=Type=exec', '--property=ExitType=cgroup', '--setenv=DSH_TAVERN_PORT=4321']) {
    assert.ok(args.includes(arg), arg)
  }
  assert.deepEqual(args.slice(-4), ['--', '/fixture/node', app + '/bin/dsh-tavern.mjs', 'start'])
})

test('systemd rejection, command timeout and readiness timeout never use direct startup', async () => {
  const rejected = managedStart('linux', { run: () => ({ status: 1, stderr: 'Failed to connect to bus' }) })
  await assert.rejects(rejected.start(), /Failed to connect to bus/)
  assert.deepEqual(rejected.calls.map(call => call[0]), ['systemd-run'])

  for (const overrides of [
    { run: command => command === 'systemd-run' ? { error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) } : undefined },
    { wait: async () => null },
  ]) {
    const timedOut = managedStart('linux', overrides)
    await assert.rejects(timedOut.start(), /timed out|启动超时/)
    assert.deepEqual(timedOut.calls.slice(1), [
      ['systemctl', '--user', 'stop', 'dsh-tavern-dev-sync-start-fixture-unit.service'],
      ['removePidRecord', home + '/logs/tavern.pid.json', record.pid],
    ])
  }
})

test('systemd timeout accepts a collected unit and removes the dead PID record', async () => {
  const { start, calls } = managedStart('linux', {
    wait: async () => null,
    run: (_command, args) => {
      if (args.includes('stop')) return { status: 1, stderr: 'Unit not loaded' }
      if (args.includes('show')) return { status: 0, stdout: 'not-found\n' }
    },
  })
  await assert.rejects(start(), error => /启动超时/.test(error.message) && !/清理失败/.test(error.message))
  assert.deepEqual(calls.at(-1), ['removePidRecord', home + '/logs/tavern.pid.json', record.pid])
})

test('readiness ignores the old and foreign PIDs and rechecks ownership after HTTP', async () => {
  let current = record
  let identity = 'owned'
  let probes = 0
  const sandbox = vm.createContext({
    path: path.posix,
    readPidRecord: () => current,
    readFileSync: () => 'dsh web: http://127.0.0.1:4321/',
    inspectRecordedProcess: () => identity,
    resolveServiceWebUrl: async () => { probes++; identity = 'gone'; return 'http://127.0.0.1:4321/' },
  })
  vm.runInContext(sourceFunction(source, 'readyServiceRecord'), sandbox)
  current = { ...record, pid: previousPid }
  assert.equal(await sandbox.readyServiceRecord(home, previousPid), null)
  current = record
  identity = 'foreign'
  assert.equal(await sandbox.readyServiceRecord(home, previousPid), null)
  assert.equal(probes, 0)
  identity = 'owned'
  assert.equal(await sandbox.readyServiceRecord(home, previousPid), null)
  assert.equal(probes, 1)
})
