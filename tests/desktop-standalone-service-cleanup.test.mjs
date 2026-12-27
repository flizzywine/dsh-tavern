import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { openTavernWindow } from '../bin/tavern-window.mjs'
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
      start: () => calls.push('start'), stop: () => calls.push('stop'), open: () => calls.push('open'),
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
    stop: async () => { order.push('stop') },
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

test('桌面安装和更新也必须检查独立服务，不能静默停服', () => {
  const source = readFileSync(path.join(repoRoot, 'bin', 'profile-installation.mjs'), 'utf8')
  assert.match(source, /host === 'desktop' \|\| host === 'next'\) assertStandaloneIdle\(DSH_ROOT\)/)
  assert.doesNotMatch(source, /stopService\(\{ onlyRecorded: true \}\)/)
})
