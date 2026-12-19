import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import download from '../bin/download.cjs'
import { serviceProcessStartToken } from '../bin/service-process-identity.mjs'

const run = promisify(execFile)
const repo = new URL('../', import.meta.url)
const windows = process.platform === 'win32'
const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath

test('installer stops the prior CLI from an unpacked runtime ZIP before dependencies exist', { timeout: 30_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'tavern-predependency-stop-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const root = await realpath(directory)
  const source = path.join(root, 'build')
  const downloads = path.join(root, 'new release')
  const home = path.join(root, 'old CLI home')
  await mkdir(path.join(source, 'bin'), { recursive: true })
  const files = []
  for (const file of [
    'package.json', 'install.sh', 'install.ps1', 'bin/stop-recorded-cli.mjs', 'bin/service-stop.mjs',
    'bin/service-address.mjs', 'bin/service-process-identity.mjs', 'bin/official-desktop-runtime.cjs',
  ]) {
    const bytes = await readFile(new URL(file, repo))
    files.push({ path: file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    await writeFile(path.join(source, file), bytes)
  }
  await writeFile(path.join(source, 'dsh-tavern-runtime.json'), JSON.stringify({
    schemaVersion: 2, revision: 'a'.repeat(40), version: '3.7.0', files,
  }))
  await run('git', ['init', '-q'], { cwd: source })
  await run('git', ['-c', 'core.autocrlf=false', 'add', '.'], { cwd: source })
  const { stdout: tree } = await run('git', ['write-tree'], { cwd: source })
  const archive = path.join(root, 'runtime.zip')
  await run('git', ['archive', '--format=zip', '--output', archive, tree.trim()], { cwd: source })
  await download.extractOfflineArchive(archive, path.join(root, 'manifest.json'), downloads)
  await assert.rejects(access(path.join(downloads, 'node_modules')), { code: 'ENOENT' })

  // Extract the real calls from the staged upgrade and overwrite branches of the
  // published installer. Everything outside stopping is left to installer tests.
  const installer = await readFile(path.join(downloads, windows ? 'install.ps1' : 'install.sh'), 'utf8')
  const calls = windows
    ? [...installer.matchAll(/& node \(Join-Path \$SourceDir\.FullName 'bin\\[^']+'\) \$DshRoot/g)]
    : [...installer.matchAll(/node "\$\{SOURCE_DIR\}\/bin\/[^"]+" "\$\{DSH_ROOT\}"/g)]
  assert.equal(calls.length, 2)
  assert.ok(calls.every(([call]) => call.includes('stop-recorded-cli.mjs')))

  const entry = windows ? path.join(home, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js') : path.join(home, 'runtime/bin/dsh')
  const pidFile = path.join(home, 'logs/tavern.pid.json')
  await mkdir(path.dirname(entry), { recursive: true })
  await mkdir(path.dirname(pidFile), { recursive: true })
  await writeFile(entry, 'console.log("ready"); setInterval(() => {}, 1000)')
  const env = { ...process.env, DSH_HOME: home, SOURCE_DIR: downloads, DSH_ROOT: home, TAVERN_TEST_NODE: node }
  delete env.NODE_OPTIONS
  const invoke = call => {
    if (!windows) return run('sh', ['-c', 'node() { "$TAVERN_TEST_NODE" "$@"; }; ' + call], { cwd: downloads, env, timeout: 15_000 })
    const script = [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '$SourceDir = Get-Item -LiteralPath $env:SOURCE_DIR',
      '$DshRoot = $env:DSH_ROOT',
      'function node { & $env:TAVERN_TEST_NODE @args }',
      call,
      'exit $LASTEXITCODE',
    ].join('\n')
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { cwd: downloads, env, timeout: 15_000, windowsHide: true })
  }

  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  for (const [index, [call]] of calls.entries()) {
    const child = spawn(node, [entry, '--profile', 'tavern', '--host', '127.0.0.1', '--port', String(port), '--no-open'],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
    const exited = once(child, 'exit')
    try {
      await once(child, 'spawn')
      const startedAt = new Date().toISOString()
      await once(child.stdout, 'data')
      // Older records timestamp the startup without the platform start token.
      const startToken = index ? serviceProcessStartToken(child.pid) : undefined
      if (index && (windows || process.platform === 'darwin')) assert.ok(startToken)
      await writeFile(pidFile, JSON.stringify({ pid: child.pid, port, profile: 'tavern', bindHost: '127.0.0.1', startedAt, startToken }))
      const { stdout } = await invoke(call)
      assert.match(stdout, /DSH Tavern 已停止。/)
      await exited
      await assert.rejects(access(pidFile), { code: 'ENOENT' })
    } finally {
      child.kill()
      await exited
    }
  }
  const { stdout } = await invoke(calls[0][0])
  assert.doesNotMatch(stdout, /DSH Tavern 已停止。/)
  await assert.rejects(access(path.join(downloads, 'node_modules')), { code: 'ENOENT' })
})
