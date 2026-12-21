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
import { runSwitchJob, stopStandaloneTavernService } from '../tavern-plugin/packages/dsh-tavern/lib/worker.mjs'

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

test('openTavernWindow 在 desktop 已链接 tavern 且存在 tavern.pid.json 时先停残留服务再打开桌面版', async t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'), { recursive: true })
  writeFileSync(path.join(root, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: 999999, port: 3081 }))

  const order = []
  await openTavernWindow({
    host: 'desktop',
    root,
    findDesktop: () => '/fake/DeepSeek Harness',
    start: async () => { order.push('start'); return { webUrl: 'http://127.0.0.1:3081/' } },
    stop: async () => { order.push('stop') },
    open: async (command, args) => { order.push(['open', command, args]) },
  })

  assert.deepEqual(order, ['stop', ['open', '/fake/DeepSeek Harness', []]])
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

test('openTavernWindow 清理残留服务失败时仅告警并继续打开桌面版', async t => {
  const root = createLinkedDesktopRoot(t)
  mkdirSync(path.join(root, 'logs'), { recursive: true })
  writeFileSync(path.join(root, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: 999999, port: 3081 }))

  const warnings = []
  t.mock.method(console, 'warn', message => warnings.push(String(message)))
  const opened = []
  await openTavernWindow({
    host: 'desktop',
    root,
    findDesktop: () => '/fake/DeepSeek Harness',
    stop: async () => { throw new Error('模拟权限不足') },
    open: async (command) => { opened.push(command) },
  })

  assert.deepEqual(opened, ['/fake/DeepSeek Harness'])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /模拟权限不足/)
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

test('stopStandaloneTavernService 仅在切换桌面到 tavern 且存在 tavern.pid.json 时停服', async t => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'tavern-worker-stop-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const profilesRoot = path.join(home, 'profiles')
  const tavernDir = path.join(profilesRoot, 'tavern')
  const otherDir = path.join(profilesRoot, 'other')
  const stateDir = path.join(home, 'profile-bridge')
  mkdirSync(tavernDir, { recursive: true })
  mkdirSync(otherDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })

  const calls = []
  const run = async (command, args, options) => { calls.push({ command, args, options }) }
  const resolveScript = () => '/fake/dsh-tavern.mjs'

  // 无 tavern.pid.json：不调用停服
  assert.equal(await stopStandaloneTavernService({
    mode: 'link', home, stateDir, profilesRoot, targetDir: tavernDir, relaunch: '/fake/DSH',
  }, { run, resolveScript }), false)
  assert.equal(calls.length, 0)

  // 有 tavern.pid.json 但目标是 other：不调用停服
  mkdirSync(path.join(home, 'logs'), { recursive: true })
  writeFileSync(path.join(home, 'logs', 'tavern.pid.json'), JSON.stringify({ pid: 12345, port: 3081 }))
  assert.equal(await stopStandaloneTavernService({
    mode: 'link', home, stateDir, profilesRoot, targetDir: otherDir, relaunch: '/fake/DSH',
  }, { run, resolveScript }), false)
  assert.equal(calls.length, 0)

  // 有 tavern.pid.json 且目标是 tavern：调用 dsh-tavern.mjs stop --recorded-only
  assert.equal(await stopStandaloneTavernService({
    mode: 'link', home, stateDir, profilesRoot, targetDir: tavernDir, relaunch: '/fake/DSH',
  }, { run, resolveScript }), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, process.execPath)
  assert.deepEqual(calls[0].args.slice(-3), ['/fake/dsh-tavern.mjs', 'stop', '--recorded-only'])
  assert.equal(calls[0].options.env.DSH_HOME, home)
  assert.equal(calls[0].options.env.DSH_TAVERN_RUNTIME_HOST, 'desktop')
  assert.equal(calls[0].options.env.DSH_DESKTOP_APP_EXECUTABLE, '/fake/DSH')
})

test('runSwitchJob 在切换到 tavern 后先清理独立服务再重启桌面，清理失败也不阻断切换', async t => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'tavern-worker-job-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const stateDir = path.join(home, 'profile-bridge')
  const lockDir = path.join(stateDir, 'pending')
  mkdirSync(lockDir, { recursive: true })
  const job = path.join(lockDir, 'request.json')
  writeFileSync(job, JSON.stringify({
    mode: 'link',
    stamp: 'test-1',
    home,
    stateDir,
    profilesRoot: path.join(home, 'profiles'),
    liveDir: path.join(home, 'profiles', 'desktop'),
    targetDir: path.join(home, 'profiles', 'tavern'),
    pids: [999999],
    relaunch: '/fake/DSH',
  }))

  const order = []
  const exitCode = await runSwitchJob(job, {
    wait: async () => { order.push('wait') },
    perform: async () => { order.push('perform'); return { changed: true } },
    stopStandalone: async () => { order.push('stopStandalone'); throw new Error('模拟停服异常') },
    relaunch: () => { order.push('relaunch'); return null },
  })

  assert.equal(exitCode, 0)
  assert.deepEqual(order, ['wait', 'perform', 'stopStandalone', 'relaunch'])
  const logText = readFileSync(path.join(stateDir, 'last-run.log'), 'utf8')
  assert.match(logText, /模拟停服异常/)
})

test('profile-installation 在 desktop/next 宿主安装时也会清理已有 tavern.pid.json 独立服务', () => {
  const source = readFileSync(path.join(repoRoot, 'bin', 'profile-installation.mjs'), 'utf8')
  assert.match(source, /host === 'desktop' \|\| host === 'next'[\s\S]*stopService\(\{ onlyRecorded: true \}\)/)
})
