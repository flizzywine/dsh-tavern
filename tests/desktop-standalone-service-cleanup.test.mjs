import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { openTavernWindow } from '../bin/tavern-window.mjs'
import { startService } from '../bin/service-lifecycle.mjs'
import { acquirePendingLock } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { assertStandaloneIdle } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'

const execFileAsync = promisify(execFile)
const launcher = fileURLToPath(new URL('../bin/dsh-tavern.mjs', import.meta.url))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

function createLinkedDesktopRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-window-cleanup-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const profiles = path.join(root, 'profiles')
  const tavern = path.join(profiles, 'tavern')
  const desktop = path.join(profiles, 'desktop')
  mkdirSync(tavern, { recursive: true })
  symlinkSync(tavern, desktop, process.platform === 'win32' ? 'junction' : 'dir')
  return root
}

test('快捷方式遇到运行中的独立酒馆或不明记录时不会停服或启动桌面', async t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'))
  const file = path.join(root, 'logs', 'tavern.pid.json')
  for (const value of [JSON.stringify({ pid: process.pid }), '{', '{}', '{"pid":1}']) {
    writeFileSync(file, value)
    const calls = []
    await assert.rejects(openTavernWindow({
      host: 'desktop', root, findDesktop: () => '/fake/DeepSeek Harness',
      start: () => calls.push('start'), open: () => calls.push('open'),
    }), /独立酒馆服务/)
    assert.deepEqual(calls, [])
    assert.equal(readFileSync(file, 'utf8'), value)
  }
})

test('openTavernWindow 在 desktop 已链接 tavern 且无 tavern.pid.json 时直接打开桌面版', async t => {
  const root = createLinkedDesktopRoot(t)
  const order = []
  await openTavernWindow({
    host: 'desktop',
    root,
    findDesktop: () => '/fake/DeepSeek Harness',
    start: async () => { order.push('start'); return { webUrl: 'http://127.0.0.1:3081/' } },
    open: async (command) => { order.push(['open', command]) },
  })

  assert.deepEqual(order, [['open', '/fake/DeepSeek Harness']])
})

test('确认服务进程已退出时允许打开桌面，不改写残留记录', async t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'))
  const file = path.join(root, 'logs', 'tavern.pid.json')
  const child = spawn(process.execPath, ['-e', ''], { windowsHide: true })
  await new Promise(resolve => child.once('exit', resolve))
  writeFileSync(file, JSON.stringify({ pid: child.pid }))
  assert.doesNotThrow(() => assertStandaloneIdle(root))
  assert.ok(existsSync(file))
})

test('dsh-tavern stop --recorded-only 仅清理记录服务，不因其他程序占用默认端口而报错', { skip: process.platform === 'win32', timeout: 20000 }, async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-stop-recorded-'))
  let child
  const foreign = createServer((_req, res) => res.writeHead(200).end('ok'))
  t.after(async () => {
    if (child && child.exitCode === null) { try { process.kill(child.pid, 'SIGTERM') } catch {} }
    await new Promise(resolve => foreign.close(resolve))
    rmSync(root, { recursive: true, force: true })
  })

  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve))
  const foreignPort = foreign.address().port

  const env = {
    ...process.env,
    DSH_TAVERN_RUNTIME_HOST: 'cli',
    DSH_HOME: root,
    DSH_TAVERN_CLI_HOME: root,
    DSH_TAVERN_PORT: String(foreignPort),
    DSH_TAVERN_NO_OPEN: '1',
  }

  // 1) 无 profile、无 pid 文件、默认端口已被外部进程占用：--recorded-only 应直接成功。
  await execFileAsync(process.execPath, [launcher, 'stop', '--recorded-only'], { env, timeout: 10000 })

  // 2) pid 文件指向已退出进程、默认端口仍被外部进程占用：应清理陈旧 pid 文件且不报错。
  const pidFile = path.join(root, 'logs', 'tavern.pid.json')
  mkdirSync(path.dirname(pidFile), { recursive: true })
  writeFileSync(pidFile, JSON.stringify({ pid: 99999999, port: foreignPort, bindHost: '127.0.0.1', profile: 'tavern' }))
  await execFileAsync(process.execPath, [launcher, 'stop', '--recorded-only'], { env, timeout: 10000 })
  assert.equal(existsSync(pidFile), false, '应清理失效的 tavern.pid.json')

  // 3) pid 文件指向存活服务：应停止该服务并删除 pid 文件。
  const reserve = createServer()
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve))
  const servicePort = reserve.address().port
  await new Promise(resolve => reserve.close(resolve))

  const serverScript = path.join(root, 'runtime', 'bin', 'dsh')
  mkdirSync(path.dirname(serverScript), { recursive: true })
  writeFileSync(serverScript, `import { createServer } from 'node:http'
const server = createServer((_req, res) => res.writeHead(200).end('ok'))
server.listen(${servicePort}, '127.0.0.1', () => console.log('ready'))
process.on('SIGTERM', () => server.close(() => process.exit(0)))
`)
  child = spawn(process.execPath, [serverScript, '--profile', 'tavern', '--host', '127.0.0.1', '--port', String(servicePort), '--no-open'],
    { env, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.stdout.once('data', resolve)
  })
  writeFileSync(pidFile, JSON.stringify({ pid: child.pid, port: servicePort, bindHost: '127.0.0.1', profile: 'tavern', startedAt: new Date().toISOString() }))

  await execFileAsync(process.execPath, [launcher, 'stop', '--recorded-only'], { env, timeout: 10000 })
  assert.equal(existsSync(pidFile), false, '停服后应删除 tavern.pid.json')
  assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' })
})

test('独立服务启动与切换互斥，已链接的桌面不能另起服务', async t => {
  const root = createLinkedDesktopRoot(t)
  const pending = path.join(root, 'profile-bridge/pending')
  const env = { ...process.env, DSH_HOME: root, DSH_TAVERN_RUNTIME_HOST: 'desktop' }
  const probe = () => execFileAsync(process.execPath, ['--input-type=module', '-e',
    "import { startService } from './bin/service-lifecycle.mjs'; await startService()"], { env, cwd: repoRoot, windowsHide: true })
  mkdirSync(pending, { recursive: true })
  await assert.rejects(probe(), /已有一个切换/)
  assert.ok(existsSync(pending))
  rmSync(pending, { recursive: true })
  await assert.rejects(probe(), /桌面已使用酒馆配置/)
  assert.equal(existsSync(pending), false)
})

test('Windows 根目录盘符大小写与链接目标不同时，仍识别 desktop 已链接 tavern', { skip: process.platform !== 'win32' }, async t => {
  const root = createLinkedDesktopRoot(t)
  const flipped = (root[0] === root[0].toLowerCase() ? root[0].toUpperCase() : root[0].toLowerCase()) + root.slice(1)
  for (const variant of [root, flipped]) {
    const order = []
    await openTavernWindow({
      host: 'desktop', root: variant, findDesktop: () => '/fake/DeepSeek Harness',
      start: async () => { order.push('start'); return { webUrl: 'http://127.0.0.1:3081/' } },
      open: async command => { order.push(['open', command]) },
    })
    assert.deepEqual(order, [['open', '/fake/DeepSeek Harness']], variant)
  }
})

test('kill 返回 EPERM 时告知探针进程存在，避免 hidepid 下的 ENOENT 被当作已退出', t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'))
  writeFileSync(path.join(root, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: process.pid, startToken: '12345' }))
  const seen = []
  const probe = (_pid, options) => { seen.push(options.denied); return null }
  const denied = () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }) }
  assert.throws(() => assertStandaloneIdle(root, { platform: 'linux', kill: denied, probe }), { code: 'standalone-busy' })
  assert.throws(() => assertStandaloneIdle(root, { platform: 'linux', kill: () => {}, probe }), { code: 'standalone-busy' })
  assert.deepEqual(seen, [true, false])
})

test('默认 Linux 探针在 EPERM 后读到 /proc ENOENT 仍视为进程可能在运行', t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'))
  // 该 PID 不存在，默认探针读取 /proc/<pid>/stat 会得到 ENOENT。
  writeFileSync(path.join(root, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: 0x7fffffff, startToken: '12345' }))
  const denied = () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }) }
  assert.throws(() => assertStandaloneIdle(root, { platform: 'linux', kill: denied }), { code: 'standalone-busy' })
  // 对照：kill 未报 EPERM 时，同一 ENOENT 仍可判定进程已退出。
  assert.doesNotThrow(() => assertStandaloneIdle(root, { platform: 'linux', kill: () => {} }))
})

test('assertStandaloneIdle 根据进程身份区分复用 PID、同进程与未知结果，且不修改服务记录', t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'))
  const file = path.join(root, 'logs', 'tavern.pid.json')
  const alive = () => {}

  // 最小记录（无 startToken / startedAt）直接 fail closed，不调用 probe。
  let probed = false
  writeFileSync(file, JSON.stringify({ pid: process.pid }))
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => { probed = true; return { exited: true } } }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )
  assert.equal(probed, false)

  // win32/darwin startToken 不匹配 -> 视为 PID 复用，放行且不删记录。
  const token = '2026-12-27T04:00:00.1234567Z'
  const rawToken = JSON.stringify({ pid: process.pid, startToken: token })
  writeFileSync(file, rawToken)
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ created: '2026-12-27T04:05:00.0000000Z' }),
  }))
  assert.equal(readFileSync(file, 'utf8'), rawToken)

  // startToken 匹配 -> standalone-busy，消息包含记录文件路径。
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => ({ created: token }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )

  for (const [platform, recorded, created] of [
    ['win32', '2026-12-27T12:00:00.123456700+08:00', token],
    ['win32', token, '2026-12-26T23:00:00.123456700-05:00'],
    ['darwin', '2026-12-27T04:00:00Z', '2026-12-27T04:00:00.000Z'],
  ]) {
    writeFileSync(file, JSON.stringify({ pid: process.pid, startToken: recorded }))
    assert.throws(() => assertStandaloneIdle(root, { platform, kill: alive, probe: () => ({ created }) }), { code: 'standalone-busy' })
  }
  writeFileSync(file, rawToken)
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ created: '2026-12-27T04:00:00.1234568Z' }),
  }))

  // 探测结果不确定（null）-> fail closed。
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => null }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )

  // 探测报告进程已退出 -> 放行且不删记录。
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ exited: true }),
  }))
  assert.equal(readFileSync(file, 'utf8'), rawToken)

  // startedAt 超出宽限窗口 -> 视为 PID 复用放行；在窗口内 -> standalone-busy。
  const startedAt = '2026-12-27T04:00:02.000Z'
  writeFileSync(file, JSON.stringify({ pid: process.pid, startedAt }))
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ created: '2026-12-27T03:59:59.500Z' }),
  }))
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => ({ created: '2026-12-27T04:00:00.000Z' }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ created: '2026-12-27T04:00:02.002Z' }),
  }))
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'darwin', kill: alive, probe: () => ({ created: '2026-12-27T03:59:59.000Z' }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'darwin', kill: alive, probe: () => ({ created: '2026-12-27T03:59:58.999Z' }),
  }))

  // linux startToken 不匹配放行；匹配则 fail closed。
  const linuxRecord = JSON.stringify({ pid: process.pid, startToken: '12345' })
  writeFileSync(file, linuxRecord)
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'linux', kill: alive, probe: () => ({ startToken: '67890' }),
  }))
  assert.equal(readFileSync(file, 'utf8'), linuxRecord)
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'linux', kill: alive, probe: () => ({ startToken: '12345' }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )

  // 格式损坏的 startToken（含错误类型、空值、无效日期、跨平台格式）必须 fail closed 为 standalone-unknown，
  // 不得视为 PID 复用，也不得回退到 startedAt 或调用 probe。
  const badStartTokens = [
    ['win32', 'corrupt'],
    ['win32', ''],
    ['win32', '   '],
    ['win32', 123],
    ['win32', null],
    ['win32', {}],
    ['win32', '2026-99-99T00:00:00Z'],
    ['win32', '2026-02-30T00:00:00Z'],
    ['win32', '2026-02-29T00:00:00Z'],
    ['win32', '2026-04-31T00:00:00Z'],
    ['win32', '2026-12-27T24:00:00Z'],
    ['win32', '12345'],
    ['darwin', '12345'],
    ['linux', '2026-12-27T04:00:00Z'],
    ['linux', '0'],
    ['freebsd', '12345'],
  ]
  for (const [platform, badToken] of badStartTokens) {
    const raw = JSON.stringify({ pid: process.pid, startToken: badToken, startedAt: '2026-12-27T04:00:00Z' })
    writeFileSync(file, raw)
    let called = false
    assert.throws(
      () => assertStandaloneIdle(root, {
        platform,
        kill: alive,
        probe: () => { called = true; return { created: '2026-12-27T05:00:00Z', startToken: '99999' } },
      }),
      error => error.code === 'standalone-unknown' && error.message.includes(file),
    )
    assert.equal(called, false, `platform=${platform} token=${JSON.stringify(badToken)} 不应调用 probe`)
    assert.equal(readFileSync(file, 'utf8'), raw)
  }

  // 缺少 startToken 但 startedAt 格式损坏时必须 fail closed 为 standalone-unknown。
  for (const badStartedAt of [
    'not-a-date', 123, null, '',
    '2026-02-30T00:00:00Z', '2026-02-29T00:00:00Z', '2026-04-31T00:00:00Z',
    '2026-12-27T24:00:00Z', '2026-12-27T23:59:59+24:00', '2026-12-27T23:59:59+08:60',
  ]) {
    const raw = JSON.stringify({ pid: process.pid, startedAt: badStartedAt })
    writeFileSync(file, raw)
    let called = false
    assert.throws(
      () => assertStandaloneIdle(root, {
        platform: 'win32',
        kill: alive,
        probe: () => { called = true; return { created: '2026-12-27T05:00:00Z' } },
      }),
      error => error.code === 'standalone-unknown' && error.message.includes(file),
    )
    assert.equal(called, false)
    assert.equal(readFileSync(file, 'utf8'), raw)
  }

  // probe 返回畸形结果（含不存在的日历日期或 24 点）时必须 fail closed 为 standalone-busy，不得当作 PID 复用。
  writeFileSync(file, JSON.stringify({ pid: process.pid, startToken: token }))
  for (const badCreated of ['garbage', '2026-02-30T00:00:00Z', '2026-02-29T00:00:00Z', '2026-04-31T00:00:00Z', '2026-12-27T24:00:00Z']) {
    assert.throws(
      () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => ({ created: badCreated }) }),
      error => error.code === 'standalone-busy' && error.message.includes(file),
    )
  }
  writeFileSync(file, JSON.stringify({ pid: process.pid, startToken: '12345' }))
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'linux', kill: alive, probe: () => ({ startToken: 'abc' }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )

  // 合法闰日 2024-02-29 正常放行/拦截。
  const leapToken = '2024-02-29T00:00:00Z'
  writeFileSync(file, JSON.stringify({ pid: process.pid, startToken: leapToken }))
  assert.doesNotThrow(() => assertStandaloneIdle(root, {
    platform: 'win32', kill: alive, probe: () => ({ created: '2024-03-01T00:00:00Z' }),
  }))
  assert.throws(
    () => assertStandaloneIdle(root, { platform: 'win32', kill: alive, probe: () => ({ created: leapToken }) }),
    error => error.code === 'standalone-busy' && error.message.includes(file),
  )
})

test('桌面安装和更新也必须检查独立服务，不能静默停服', () => {
  const source = readFileSync(path.join(repoRoot, 'bin', 'profile-installation.mjs'), 'utf8')
  assert.match(source, /host === 'desktop' \|\| host === 'next'\) assertStandaloneIdle\(DSH_ROOT\)/)
  assert.doesNotMatch(source, /stopService\(\{ onlyRecorded: true \}\)/)
})

test('startService 拦截未完成的安装管理记录，并允许已结束记录继续', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-journal-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stateDir = path.join(root, 'profile-bridge')
  const journal = path.join(stateDir, 'installation-operation.json')
  mkdirSync(stateDir, { recursive: true })
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  for (const content of [JSON.stringify({ schemaVersion: 1, phase: 'moving' }), '{', 'null']) {
    writeFileSync(journal, content)
    await assert.rejects(
      startService({ host: 'desktop', root, profileDir, startProfile: async () => assert.fail('must not start') }),
      error => error.code === 'recovery-required' && error.recoveryRequired === true && error.message.includes(journal),
    )
    assert.equal(existsSync(path.join(stateDir, 'pending')), false)
  }

  for (const phase of ['completed', 'rolled-back']) {
    writeFileSync(journal, JSON.stringify({ schemaVersion: 1, phase }))
    let started = false
    const result = await startService({
      host: 'desktop',
      root,
      profileDir,
      startProfile: async () => { started = true; return { ok: true } },
    })
    assert.equal(started, true)
    assert.deepEqual(result, { ok: true })
    assert.equal(existsSync(path.join(stateDir, 'pending')), false)
  }
})

test('startService 和 acquirePendingLock 拦截未完成的旧版 install.json（无 pending 目录），允许已结束记录继续', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-install-journal-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stateDir = path.join(root, 'profile-bridge')
  const journal = path.join(stateDir, 'install.json')
  mkdirSync(stateDir, { recursive: true })
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  for (const content of [JSON.stringify({ phase: 'preparing', actions: [] }), '{', 'null']) {
    writeFileSync(journal, content)
    assert.throws(
      () => acquirePendingLock(stateDir),
      error => error.code === 'recovery-required' && error.recoveryRequired === true && error.message.includes(journal),
    )
    await assert.rejects(
      startService({ host: 'desktop', root, profileDir, startProfile: async () => assert.fail('must not start') }),
      error => error.code === 'recovery-required' && error.recoveryRequired === true && error.message.includes(journal),
    )
    assert.equal(existsSync(path.join(stateDir, 'pending')), false)
  }

  for (const phase of ['completed', 'rolled-back']) {
    writeFileSync(journal, JSON.stringify({ phase, actions: [] }))
    const claimed = acquirePendingLock(stateDir)
    rmSync(claimed.lock, { recursive: true, force: true })
    let started = false
    const result = await startService({
      host: 'desktop',
      root,
      profileDir,
      startProfile: async () => { started = true; return { ok: true } },
    })
    assert.equal(started, true)
    assert.deepEqual(result, { ok: true })
    assert.equal(existsSync(path.join(stateDir, 'pending')), false)
  }

  // 正在进行的安装持有存活 pending（mode: 'install'）或 install-pending（request.json mode: 'install'）时，
  // 即使 install.json 为 preparing 也应报告 busy 而非 recovery-required；若 PID 已死则报告 recovery-required 且不归档。
  writeFileSync(journal, JSON.stringify({ phase: 'preparing', actions: [] }))
  const pendingDir = path.join(stateDir, 'pending')
  mkdirSync(pendingDir, { recursive: true })
  writeFileSync(path.join(pendingDir, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now(), mode: 'install' }))
  assert.throws(
    () => acquirePendingLock(stateDir, { alive: () => true }),
    error => error.code === 'busy' && /正在安装或更新桌面配置/.test(error.message),
  )
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, alive: () => true, startProfile: async () => assert.fail('must not start') }),
    error => error.code === 'busy' && /正在安装或更新桌面配置/.test(error.message),
  )
  assert.throws(
    () => acquirePendingLock(stateDir, { alive: () => false }),
    error => error.code === 'recovery-required' && error.recoveryRequired === true,
  )
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, alive: () => false, startProfile: async () => assert.fail('must not start') }),
    error => error.code === 'recovery-required' && error.recoveryRequired === true,
  )
  assert.equal(existsSync(pendingDir), true, '死进程的中断安装锁不应被 startService 归档')
  rmSync(pendingDir, { recursive: true, force: true })

  const installPendingDir = path.join(stateDir, 'install-pending')
  mkdirSync(installPendingDir, { recursive: true })
  writeFileSync(path.join(installPendingDir, 'request.json'), JSON.stringify({ mode: 'install' }))
  writeFileSync(path.join(installPendingDir, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now() }))
  assert.throws(
    () => acquirePendingLock(stateDir, { alive: () => true }),
    error => error.code === 'busy' && /正在安装或更新桌面配置/.test(error.message),
  )
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, alive: () => true, startProfile: async () => assert.fail('must not start') }),
    error => error.code === 'busy' && /正在安装或更新桌面配置/.test(error.message),
  )
  assert.throws(
    () => acquirePendingLock(stateDir, { alive: () => false }),
    error => error.code === 'recovery-required' && error.recoveryRequired === true,
  )
  rmSync(installPendingDir, { recursive: true, force: true })
})

test('startService 在 profiles/desktop 存在但 PROFILE_DIR 缺失时不会抛出 ENOENT', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-missing-profile-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'profiles', 'desktop'), { recursive: true })
  const env = { ...process.env, DSH_HOME: root, DSH_TAVERN_RUNTIME_HOST: 'desktop' }
  await assert.rejects(
    execFileAsync(process.execPath, ['--input-type=module', '-e',
      "import { startService } from './bin/service-lifecycle.mjs'; await startService()"], { env, cwd: repoRoot, windowsHide: true }),
    error => /DSH Tavern 尚未安装/.test(error.stderr || error.message) && !/\bENOENT\b/.test(error.stderr || error.message),
  )
  assert.equal(existsSync(path.join(root, 'profile-bridge', 'pending')), false)
})

test('startService 并发启动等待 standalone-start 锁，切换锁与空目录仍立即报 busy', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-lock-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pending = path.join(root, 'profile-bridge', 'pending')
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  // 空 pending 目录 -> 立即报 busy。
  mkdirSync(pending, { recursive: true })
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, pollMs: 20, timeoutMs: 2000, startProfile: async () => assert.fail('must not start') }),
    { code: 'busy' },
  )

  // 持有切换请求（无 mode: standalone-start 或含 request.json）-> 立即报 busy。
  writeFileSync(path.join(pending, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now() }))
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, pollMs: 20, timeoutMs: 2000, startProfile: async () => assert.fail('must not start') }),
    { code: 'busy' },
  )
  writeFileSync(path.join(pending, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now(), mode: 'standalone-start' }))
  writeFileSync(path.join(pending, 'request.json'), '{}')
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, pollMs: 20, timeoutMs: 2000, startProfile: async () => assert.fail('must not start') }),
    { code: 'busy' },
  )
  rmSync(path.join(pending, 'request.json'))

  // 另一份 standalone-start 锁在稍后释放 -> 当前启动等待并接续成功，且释放时写入模式。
  const releaseTimer = setTimeout(() => rmSync(pending, { recursive: true, force: true }), 80)
  t.after(() => clearTimeout(releaseTimer))
  let lockExistedBeforeCallback = null
  let lockExistedAfterCallback = null
  const result = await startService({
    host: 'desktop',
    root,
    profileDir,
    pollMs: 20,
    timeoutMs: 2000,
    startProfile: async ({ onLockReleasable }) => {
      assert.equal(JSON.parse(readFileSync(path.join(pending, 'worker.json'), 'utf8')).mode, 'standalone-start')
      lockExistedBeforeCallback = existsSync(pending)
      await onLockReleasable()
      lockExistedAfterCallback = existsSync(pending)
      return { started: true }
    },
  })
  assert.deepEqual(result, { started: true })
  assert.equal(lockExistedBeforeCallback, true)
  assert.equal(lockExistedAfterCallback, false)
})

test('startService 清理 pending 锁失败时重试且不掩盖原始启动异常', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-cleanup-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  const boom = new Error('original startup failure')
  let attempts = 0
  await assert.rejects(
    startService({
      host: 'desktop',
      root,
      profileDir,
      platform: 'win32',
      retryDelayMs: 1,
      removeDir: () => {
        attempts += 1
        throw Object.assign(new Error('dir locked'), { code: 'EPERM' })
      },
      startProfile: async () => { throw boom },
    }),
    error => error === boom,
  )
  assert.equal(attempts, 6)
})

test('startService 释放锁时 rename 重试期间保留 worker.json，并发启动不会误报 busy', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-rename-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pending = path.join(root, 'profile-bridge', 'pending')
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  let renameAttempts = 0
  let ownerIntactDuringRetries = true
  let releaseFirst
  const firstEntered = new Promise(resolve => { releaseFirst = resolve })
  const first = startService({
    host: 'desktop',
    root,
    profileDir,
    platform: 'win32',
    retryDelayMs: 25,
    renameDir: (from, to) => {
      renameAttempts += 1
      if (renameAttempts <= 2) {
        const owner = path.join(from, 'worker.json')
        ownerIntactDuringRetries &&= existsSync(owner) && JSON.parse(readFileSync(owner, 'utf8')).mode === 'standalone-start'
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      }
      renameSync(from, to)
    },
    startProfile: async () => {
      releaseFirst()
      await new Promise(resolve => setTimeout(resolve, 20))
      return { role: 'first' }
    },
  })
  await firstEntered
  const second = startService({
    host: 'desktop',
    root,
    profileDir,
    pollMs: 10,
    timeoutMs: 2000,
    startProfile: async () => ({ role: 'second' }),
  })
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.deepEqual(firstResult, { role: 'first' })
  assert.deepEqual(secondResult, { role: 'second' })
  assert.equal(renameAttempts, 3)
  assert.equal(ownerIntactDuringRetries, true)
  assert.equal(existsSync(pending), false)
})

test('startService rename 失败回退删目录时，已观察到 standalone-start 的并发启动可渡过短暂空目录窗口', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-start-grace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pending = path.join(root, 'profile-bridge', 'pending')
  const profileDir = path.join(root, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  let removeAttempts = 0
  let releaseFirst
  const firstEntered = new Promise(resolve => { releaseFirst = resolve })
  const first = startService({
    host: 'desktop',
    root,
    profileDir,
    platform: 'win32',
    retryDelayMs: 30,
    renameDir: () => { throw Object.assign(new Error('rename denied'), { code: 'EACCES' }) },
    removeDir: dir => {
      removeAttempts += 1
      if (removeAttempts <= 2) throw Object.assign(new Error('dir busy'), { code: 'EBUSY' })
      rmSync(dir, { recursive: true })
    },
    startProfile: async () => {
      releaseFirst()
      await new Promise(resolve => setTimeout(resolve, 20))
      return { role: 'first' }
    },
  })
  await firstEntered
  const second = startService({
    host: 'desktop',
    root,
    profileDir,
    pollMs: 10,
    retryDelayMs: 30,
    timeoutMs: 2000,
    startProfile: async () => ({ role: 'second' }),
  })
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.deepEqual(firstResult, { role: 'first' })
  assert.deepEqual(secondResult, { role: 'second' })
  assert.equal(removeAttempts, 3)
  assert.equal(existsSync(pending), false)

  // 初始就是空的 pending 目录仍应立即拒绝。
  mkdirSync(pending, { recursive: true })
  await assert.rejects(
    startService({ host: 'desktop', root, profileDir, pollMs: 10, retryDelayMs: 30, timeoutMs: 2000, startProfile: async () => assert.fail('must not start') }),
    { code: 'busy' },
  )
})
