import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess, { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureOwnedProcesses, selectOwnedProcesses, waitForOwnedExit } from '../tavern-plugin/packages/dsh-tavern/lib/processes.mjs'
import { readWindowsCimProcess } from '../tavern-plugin/packages/dsh-tavern/lib/windows-cim-process.mjs'
import { runSwitchJob } from '../tavern-plugin/packages/dsh-tavern/lib/worker.mjs'
import { renameWithRetry } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { prepareWindowsQuit } from '../tavern-plugin/packages/dsh-tavern/lib/quit.mjs'
import { assertStandaloneIdle } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'
import { serviceProcessStartToken } from '../bin/service-process-identity.mjs'

const row = (pid, parentPid, created) => ({ pid, parentPid, created: String(created) })
test('ownership follows pre-quit ancestry, not executable names or shared profile paths', () => {
  const rows = [row(10, 2, 100), row(11, 10, 110), row(12, 11, 120), row(20, 2, 90), row(21, 20, 130)]
  assert.deepEqual(selectOwnedProcesses(rows, [10]).descendants.map(p => p.pid), [11, 12])
})
test('stale parent PID, inaccessible identity, and inspector subtree are never owned', () => {
  const rows = [row(10, 2, 100), row(11, 10, 90), row(12, 11, 120), { pid: 13, parentPid: 10, created: null }, row(14, 13, 130), row(15, 10, 150), row(16, 15, 160), row(17, 10, 170)]
  assert.deepEqual(selectOwnedProcesses(rows, [10], [15]).descendants.map(p => p.pid), [17])
  assert.throws(() => selectOwnedProcesses(rows, [13]), /身份/)
  assert.throws(() => selectOwnedProcesses(rows, [999]), /身份/)
})
test('FILETIME ownership checks preserve precision beyond JS safe integers', () => {
  const rows = [row(10, 2, '133000000000000002'), row(11, 10, '133000000000000001'), row(12, 10, '133000000000000003')]
  assert.deepEqual(selectOwnedProcesses(rows, [10]).descendants.map(p => p.pid), [12])
})
test('capture excludes its own inspector; other platforms never invoke Windows tools', async () => {
  let called = false
  const inspect = async () => { called = true; return { inspectorPid: 11, rows: [row(2, 1, 90), row(10, 2, 100), row(11, 10, 110), row(12, 11, 120), row(13, 10, 130)] } }
  assert.equal(await captureOwnedProcesses([10], { platform: 'linux', inspect }), undefined)
  assert.equal(called, false)
  assert.deepEqual((await captureOwnedProcesses([10, 2], { platform: 'win32', inspect })).descendants.map(p => p.pid), [13])
})
test('capture refuses a recycled Desktop root PID and wrong parent relationship', async () => {
  for (const rows of [[row(10, 2, 100), row(2, 1, 101)], [row(10, 3, 100), row(2, 1, 90)]]) {
    await assert.rejects(captureOwnedProcesses([10, 2], { platform: 'win32', inspect: async () => ({ inspectorPid: 99, rows }) }), /父子进程身份/)
  }
})

test('identity waits are bounded and reject invalid identities', async () => {
  const ownership = { roots: [row(10, 2, 100)], descendants: [row(11, 10, 110)] }
  let script
  await waitForOwnedExit(ownership, { timeout: 123, inspect: async (body, options) => { script = body; assert.equal(options.timeout, 30123); return true } })
  assert.match(script, /WaitExit/)
  await assert.rejects(waitForOwnedExit(ownership, { inspect: async () => false }), /等待桌面退出超时/)
  await assert.rejects(waitForOwnedExit({ roots: [] }), /身份/)
})

test('Windows 托盘脚本在助手就绪前拿不到桌面 PID，放弃切换会终止预加载', async () => {
  const inputs = []
  const run = (_, args, options, done) => {
    assert.ok(args.includes('-WaitForDesktop'))
    assert.ok(!args.includes('-DesktopProcessId'))
    assert.equal(options.windowsHide, true)
    options.signal.addEventListener('abort', () => { inputs.push('aborted'); done(Error('aborted')) })
    return { stdin: { on() {}, end(value) { inputs.push(value); done(value ? null : Error('no identity')) } } }
  }
  const cancelled = prepareWindowsQuit('Desktop.exe', run)
  assert.deepEqual(inputs, [])
  cancelled.cancel()
  const prepared = prepareWindowsQuit('Desktop.exe', run)
  assert.deepEqual(inputs, ['aborted'])
  assert.equal(await prepared.request(row(42, 3, '133000000000000002'), assert.fail), true)
  assert.deepEqual(inputs, ['aborted', '42 133000000000000002\n'])
})

test('prepareWindowsQuit.request 省略 onError 时助手失败也不会抛错', async () => {
  const run = (_, __, ___, done) => ({
    stdin: { on() {}, end() { done(Error('helper failed')) } },
  })
  const prepared = prepareWindowsQuit('Desktop.exe', run)
  assert.equal(await prepared.request(row(42, 3, '133000000000000002')), false)
})

test('failed Windows CIM queries and invalid replies leave process identity unknown', () => {
  const pid = 1234
  const validReply = JSON.stringify({ pid, created: '2026-12-27T06:00:00.1234567Z' })
  for (const result of [
    { status: 0, stdout: validReply, error: Object.assign(Error(), { code: 'ETIMEDOUT' }) },
    { status: 1, stdout: validReply },
    { status: 0, stdout: '' },
    { status: 0, stdout: '{broken' },
    { status: 0, stdout: JSON.stringify({ pid: pid + 1, exited: true }) },
    { status: 0, stdout: JSON.stringify({ pid, created: null }) },
  ]) assert.equal(readWindowsCimProcess(pid, result), null)
  assert.deepEqual(readWindowsCimProcess(pid, { status: 0, stdout: JSON.stringify({ pid, exited: true }) }), { exited: true })
  assert.equal(readWindowsCimProcess(pid, { status: 0, stdout: validReply }).created, '2026-12-27T06:00:00.1234567Z')
})

test('Windows CIM: equivalent timestamps still identify a live standalone PID', { skip: process.platform !== 'win32' }, t => {
  const home = mkdtempSync(join(tmpdir(), 'pr2321-maintainer-fix-pid-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, 'logs'))
  const file = join(home, 'logs', 'tavern.pid.json')
  const record = start => writeFileSync(file, JSON.stringify({ pid: process.pid, ...start }))
  const samples = []
  const run = childProcess.spawnSync
  t.mock.method(childProcess, 'spawnSync', (...args) => {
    const start = performance.now()
    const result = run(...args)
    samples.push(result)
    t.diagnostic(`CIM query ${samples.length}: ${Math.round(performance.now() - start)} ms, status=${result.status}, spawnError=${result.error?.code ?? 'none'}`)
    return result
  })
  syncBuiltinESMExports()
  const assertSample = () => {
    const sample = samples.at(-1)
    assert.ok(sample, 'A native CIM query must have run')
    assert.ifError(sample.error)
    assert.equal(sample.status, 0, sample.stderr)
    const value = readWindowsCimProcess(process.pid, sample)
    assert.ok(value?.created, `CIM returned no creation time for live PID ${process.pid}`)
    return value.created
  }
  try {
    const startToken = serviceProcessStartToken(process.pid)
    assert.equal(startToken, assertSample())
    assert.match(startToken, /Z$/)
    record({ startToken: startToken.replace(/Z$/, '+00:00') })
    assert.throws(() => assertStandaloneIdle(home), { code: 'standalone-busy' })
    assert.equal(samples.length, 2)
    assert.equal(assertSample(), startToken)
    record({ startToken: '2000-01-01T00:00:00.0000000Z' })
    assert.doesNotThrow(() => assertStandaloneIdle(home))
    assert.equal(samples.length, 3)
    assert.equal(assertSample(), startToken)
    record({ startedAt: new Date(Date.parse(startToken) + 500).toISOString() })
    assert.throws(() => assertStandaloneIdle(home), { code: 'standalone-busy' })
    assert.equal(samples.length, 4)
    assert.equal(assertSample(), startToken)
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('Windows 托盘预加载在输入关闭或进程创建时间变化时拒绝退出', { skip: process.platform !== 'win32' }, async () => {
  let finish
  const stopped = new Promise(resolve => { finish = resolve })
  prepareWindowsQuit(process.execPath, (exe, args, options, done) => {
    const child = execFile(exe, args, { ...options, timeout: 15000 }, error => { finish(error); done(error) })
    child.stdin.end()
    return child
  })
  assert.match((await stopped).message, /Desktop quit was not authorized/)
  const stale = prepareWindowsQuit(process.execPath)
  let failure
  assert.equal(await stale.request(row(process.pid, process.ppid, '1'), error => { failure = error }), false)
  assert.match(failure.message, /Desktop process identity changed/)
})

test('Windows: a busy desktop directory leaves detached work and unrelated CLI alive', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'pb-cwd-lock-'))
  const live = join(root, 'desktop'); mkdirSync(live)
  const sleeper = 'setInterval(() => {}, 1000)'
  const hostCode = `const {spawn}=require('node:child_process'); const p=spawn(process.execPath,['-e',${JSON.stringify(sleeper)}],{cwd:${JSON.stringify(live)},detached:true,stdio:'ignore'}); p.unref(); console.log(p.pid); process.stdin.resume(); process.stdin.once('data',()=>process.exit(0));`
  const desktopCode = `const {spawn}=require('node:child_process'); const p=spawn(process.execPath,['-e',${JSON.stringify(hostCode)}],{stdio:['pipe','pipe','inherit']}); p.stdout.once('data',data=>console.log(JSON.stringify({hostPid:p.pid,orphanPid:Number(String(data).trim())}))); process.stdin.once('data',()=>{p.once('exit',()=>process.exit(0));p.stdin.write('quit')});`
  const host = spawn(process.execPath, ['-e', desktopCode], { stdio: ['pipe', 'pipe', 'inherit'] })
  let orphanPid, hostPid
  const unrelated = spawn(process.execPath, ['-e', sleeper], { cwd: root, stdio: 'ignore' })
  t.after(async () => {
    for (const pid of [host.pid, hostPid, orphanPid, unrelated.pid]) { try { process.kill(pid) } catch {} }
    await new Promise(resolve => setTimeout(resolve, 300))
    rmSync(root, { recursive: true, force: true })
  })
  const info = JSON.parse(String((await once(host.stdout, 'data'))[0]).trim())
  hostPid = info.hostPid
  orphanPid = info.orphanPid
  const owned = await captureOwnedProcesses([info.hostPid, host.pid])
  assert.ok(owned.descendants.some(p => p.pid === orphanPid))
  assert.ok(!owned.descendants.some(p => p.pid === unrelated.pid))
  const exited = once(host, 'exit'); host.stdin.write('quit'); await exited
  mkdirSync(join(root, 'pending'))
  const job = join(root, 'pending', 'request.json')
  writeFileSync(job, JSON.stringify({ mode: 'link', stateDir: root, ownership: owned }))
  const result = await runSwitchJob(job, {
    perform: (_, { retry }) => renameWithRetry(live, join(root, 'backup'), { ...retry, timeout: 300 }),
  })
  assert.equal(result, 1)
  assert.match(JSON.parse(readFileSync(join(root, 'last-result.json'))).message, /目录仍被占用/)
  process.kill(orphanPid, 0)
  process.kill(unrelated.pid, 0)
  process.kill(process.pid, 0)
})
