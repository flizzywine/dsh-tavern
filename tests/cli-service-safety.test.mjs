import assert from 'node:assert/strict'
import childProcess, { spawn, spawnSync } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { inspectRecordedProcess, serviceProcessStartToken } from '../bin/service-process-identity.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'

const home = mkdtempSync(path.join(tmpdir(), 'tavern-cli-safety-'))
process.env.DSH_TAVERN_RUNTIME_HOST = 'cli'
process.env.DSH_TAVERN_CLI_HOME = home
delete process.env.DSH_TAVERN_NO_OPEN
const { bootstrapFrontendOnce, browserOpenCommand, restartBrowserTarget, runtimePatchesStampKey } = await import('../bin/service-lifecycle.mjs')
const { FRONTEND_BOOTSTRAP_FILE, FRONTEND_BOOTSTRAP_VERSION } = await import('../bin/launcher-environment.mjs')
test.after(() => rmSync(home, { recursive: true, force: true }))

const lifecycleSource = readFileSync(new URL('../bin/service-lifecycle.mjs', import.meta.url), 'utf8')
const stopSource = readFileSync(new URL('../bin/service-stop.mjs', import.meta.url), 'utf8')
const created = '2026-12-19T12:00:00.000Z'
const record = { pid: 41321, port: 3087, profile: 'tavern', bindHost: '127.0.0.1',
  startedAt: '2026-12-19T12:00:00.450Z', startToken: created }
const suffix = '--profile tavern --host 127.0.0.1 --port 3087 --no-open'
const windowsHome = String.raw`C:\Users\fixture\CLI home`
const macHome = '/Users/fixture/CLI home'
const windowsEntry = windowsHome + String.raw`\runtime\node_modules\@deepseek-ai\dsh\lib\bin.js`
const windowsCommand = `"C:\\Program Files\\Node\\node.exe" "${windowsEntry}" ${suffix}`
const macCommand = `node --optimize-for-size ${macHome}/runtime/bin/dsh ${suffix}`

for (const platform of ['win32', 'darwin']) {
  const windows = platform === 'win32'
  const command = windows ? windowsCommand : macCommand
  const probe = ({ cmd = command, newer = false, failed = false } = {}) => () =>
    failed ? { status: 1, stdout: '' } : windows
      ? { status: 0, stdout: JSON.stringify({ pid: record.pid, command: cmd, created: newer ? '2026-12-19T12:01:00.000Z' : created }) }
      : { status: 0, stdout: `S Sat Dec 19 12:${newer ? '01' : '00'}:00 2026     ${cmd}\n` }
  const serviceOptions = { platform, host: 'cli', home: windows ? windowsHome : macHome, kill() {} }
  const inspect = (_record, run) => inspectRecordedProcess(_record, { ...serviceOptions, run })

  test(`${platform}: verifies the service argv and creation time, including legacy records`, () => {
    assert.equal(inspect(record, probe()), 'owned')
    assert.equal(inspect({ ...record, startToken: undefined }, probe()), 'owned')
    assert.equal(inspect({ ...record, startToken: undefined, startedAt: undefined }, probe()), 'unknown')
    assert.equal(inspect(record, probe({ newer: true })), 'foreign')
    assert.equal(inspect(record, probe({ cmd: command.replace('3087', '3088') })), 'foreign')
    assert.equal(inspect(record, probe({ failed: true })), 'unknown')
    const executable = windows ? String.raw`C:\Custom Apps\DeepSeek Harness.exe` : '/Custom Apps/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
    const resources = windows ? String.raw`C:\Custom Apps\resources` : '/Custom Apps/DeepSeek Harness.app/Contents/Resources'
    const entry = windows ? resources + String.raw`\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js`
      : resources + '/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'
    const quoted = value => windows ? '"' + value + '"' : value
    assert.equal(inspectRecordedProcess(record, {
      ...serviceOptions, host: 'desktop',
      run: probe({ cmd: `${quoted(executable)} --expose-internals ${quoted(entry)} ${suffix}` }),
    }), 'owned')
  })

  test(`${platform}: stop only requests termination after rechecking the recorded service`, async () => {
    for (const [probes, expected, kept] of [
      [[probe({ cmd: 'node other.js' })], false, false],
      [[probe({ failed: true })], /无法核实/, true],
      [[probe(), probe({ newer: true })], false, true],
      [[probe(), probe()], true, false],
    ]) {
      let terminationCount = 0
      let stored = record
      const terminate = () => { terminationCount++ }
      const sandbox = vm.createContext({
        process: { platform, kill: terminate },
        spawnSync(command) { assert.equal(command, 'taskkill'); terminate(); return { status: 0 } },
        inspectRecordedProcess(value) { return terminationCount ? 'gone' : inspect(value, probes.shift()) },
        readPidRecord() { return stored },
        removePidRecord() { stored = null },
        resolveBindHost(value) { return value }, DEFAULT_BIND_HOST: '127.0.0.1',
        isPortOpen: async () => false, console: { log() {} }, PID_FILE: '/fixture/tavern.pid.json',
      })
      vm.runInContext(['unverifiedService', 'stopOwnedService', 'stopRecordedService'].map(name => sourceFunction(stopSource, name)).join('\n'), sandbox)
      const result = vm.runInContext("stopRecordedService({ home: '/fixture', host: 'cli', pidFile: PID_FILE, fallbackPort: 3081 })", sandbox)
      if (expected instanceof RegExp) await assert.rejects(result, expected)
      else assert.equal(await result, expected)
      assert.equal(terminationCount, expected === true ? 1 : 0)
      assert.equal(Boolean(stored), kept)
    }
  })
}

test('Windows CIM probe correlates the start time and command of an isolated CLI fixture', { skip: process.platform !== 'win32' }, async () => {
  const entry = path.join(home, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')
  mkdirSync(path.dirname(entry), { recursive: true })
  writeFileSync(entry, 'console.log("ready"); setInterval(() => {}, 1000)')
  // The suite itself can run under Desktop Electron. The CLI record belongs to Node.
  const child = spawn(process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath, [entry, ...suffix.split(' ')], { windowsHide: true })
  const exited = once(child, 'exit')
  try {
    await once(child.stdout, 'data')
    const startToken = serviceProcessStartToken(child.pid, { run(...args) {
      const result = spawnSync(...args)
      assert.ifError(result.error)
      assert.equal(result.status, 0, result.stderr)
      assert.ok(result.stdout.trim(), 'CIM returned no row for the fixture')
      return result
    } })
    assert.ok(startToken)
    assert.equal(inspectRecordedProcess({ ...record, pid: child.pid, startToken }, { host: 'cli', home }), 'owned')
  } finally {
    child.kill()
    await exited
  }
})

test('a renamed portable service is correlated through its bundled host package', { skip: !['win32', 'darwin'].includes(process.platform) }, () => {
  const windows = process.platform === 'win32'
  const bundle = path.join(home, 'portable', ...(windows ? [] : ['Fixture.app', 'Contents']))
  const executable = path.join(bundle, ...(windows ? ['Portable.exe'] : ['MacOS', 'Portable']))
  const app = path.join(bundle, windows ? 'resources' : 'Resources', 'app')
  mkdirSync(app, { recursive: true })
  writeFileSync(path.join(app, 'package.json'), '{"name":"@deepseek-ai/dsh-desktop"}')
  const entry = path.join(app, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
  const quote = value => windows ? '"' + value + '"' : value
  const command = `${quote(executable)} --expose-internals ${quote(entry)} ${suffix}`
  const stdout = windows ? JSON.stringify({ pid: record.pid, command, created }) : `S Sat Dec 19 12:00:00 2026 ${command}\n`
  assert.equal(inspectRecordedProcess(record, { host: 'desktop', kill() {}, run: () => ({ status: 0, stdout }) }), 'owned')
})

test('Windows browser receives the complete HTTP(S) URL and successful bootstrap is persisted once', async t => {
  const webUrl = 'http://127.0.0.1:3087/?token=fixture&view=cards'
  const target = restartBrowserTarget(3087, 'generation', webUrl)
  assert.equal(target, webUrl + '&tavern-boot=generation')
  const windowsTarget = browserOpenCommand(target, 'win32')
  assert.equal(windowsTarget.command, 'powershell.exe')
  assert.throws(() => browserOpenCommand('file:///tmp/fixture', 'win32'), /HTTP/)
  const script = Buffer.from(windowsTarget.args.at(-1), 'base64').toString('utf16le')
  if (process.platform === 'win32') {
    // Exercise Windows PowerShell's actual argument transfer with a browser substitute.
    const intercepted = 'function Start-Process([string]$FilePath) { [Console]::Write($FilePath) }; ' + script
    const result = spawnSync(windowsTarget.command, [...windowsTarget.args.slice(0, -1), Buffer.from(intercepted, 'utf16le').toString('base64')], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, target)
  } else {
    const data = script.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)[1]
    assert.equal(Buffer.from(data, 'base64').toString('utf8'), target)
  }
  let launches = 0
  t.mock.method(childProcess, 'spawn', (command, args, options) => {
    launches++
    assert.equal(options.shell, undefined)
    assert.deepEqual({ command, args }, browserOpenCommand(target))
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('exit', launches === 1 ? 1 : 0))
    return child
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const state = { webUrl, port: 3087, runtimeGeneration: 'generation' }
  assert.equal(await bootstrapFrontendOnce(state), false)
  assert.throws(() => readFileSync(FRONTEND_BOOTSTRAP_FILE), { code: 'ENOENT' })
  assert.equal(await bootstrapFrontendOnce(state), true)
  assert.equal(await bootstrapFrontendOnce(state), false)
  assert.equal(launches, 2)
  assert.equal(JSON.parse(readFileSync(FRONTEND_BOOTSTRAP_FILE)).version, FRONTEND_BOOTSTRAP_VERSION)
})

test('desktop management reaches the service path with no installed desktop runner', () => {
  const env = { ...process.env, DSH_HOME: home, DSH_DESKTOP_APP_EXECUTABLE: '', DSH_DESKTOP_NODE_EXECUTABLE: '' }
  const args = [path.resolve('bin/dsh-tavern.mjs')]
  for (const command of ['status', 'open']) {
    const result = spawnSync(process.execPath, [...args, command, '--host', 'desktop'], { env, encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /尚未安装/)
  }
  const result = spawnSync(process.execPath, [...args, 'stop', '--host', 'desktop', '--recorded-only'], { env, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
})

test('an in-place Tavern patch edit invalidates the startup patch stamp', () => {
  const fixture = path.join(home, 'stamp')
  mkdirSync(path.join(fixture, 'bin'), { recursive: true })
  const inputs = lifecycleSource.match(/const RUNTIME_PATCH_INPUTS = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)
  for (const [, file] of inputs) writeFileSync(path.join(fixture, 'bin', file), 'patch A')
  const entry = path.join(fixture, 'dsh.js')
  writeFileSync(entry, '')
  writeFileSync(path.join(fixture, 'package.json'), '{"version":"1.0.0"}')
  const options = { sourceRoot: fixture, home: fixture, profileDir: fixture }
  const initial = runtimePatchesStampKey(entry, options)
  writeFileSync(path.join(fixture, 'bin', 'hide-continue-patch.mjs'), 'patch B')
  assert.notEqual(runtimePatchesStampKey(entry, options), initial)
})
