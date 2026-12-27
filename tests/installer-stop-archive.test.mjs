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
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'

const run = promisify(execFile)
const repo = new URL('../', import.meta.url)
const windows = process.platform === 'win32'
const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath

for (const legacy of [false, true]) test(`installer stops the prior CLI and can roll back from a ${legacy ? 'legacy' : 'current'} runtime ZIP`, { timeout: 30_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'tavern-predependency-stop-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const root = await realpath(directory)
  const downloads = path.join(root, 'new release')
  const home = path.join(root, 'old CLI home')
  // Like the release workflow, ZIP the exact file bytes used for the manifest.
  // git archive applies checkout conversions, including core.autocrlf on Windows.
  const entries = []
  const files = []
  const bootFiles = ['bin/stop-recorded-cli.mjs', 'bin/service-stop.mjs',
    'bin/service-address.mjs', 'bin/service-process-identity.mjs', 'bin/official-desktop-runtime.cjs',
    'tavern-plugin/packages/dsh-tavern/lib/windows-cim-process.mjs']
  for (const file of ['package.json', 'install.sh', 'install.ps1', ...(legacy ? [] : bootFiles)]) {
    const bytes = await readFile(new URL(file, repo))
    files.push({ path: file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    entries.push({ path: file, content: bytes })
  }
  entries.push({ path: 'dsh-tavern-runtime.json', content: JSON.stringify({
    schemaVersion: 2, revision: 'a'.repeat(40), version: '3.7.0', files,
  }) })
  const archive = path.join(root, 'runtime.zip')
  await writeFile(archive, writeZipEntries(entries))
  await download.extractOfflineArchive(archive, path.join(root, 'manifest.json'), downloads)
  await assert.rejects(access(path.join(downloads, 'node_modules')), { code: 'ENOENT' })

  // Use the current bootstrap with both manifest-valid archive layouts. Older
  // archives supply no stop helper and get the embedded copy from this bootstrap.
  const installer = (await readFile(new URL(windows ? 'install.ps1' : 'install.sh', repo), 'utf8')).replaceAll('\r\n', '\n')
  const stopHelper = windows
    ? installer.match(/^function Stop-PreviousCliService \{[\s\S]*?^\}(?=\n\nfunction Get-DownloadModule)/m)?.[0]
    : installer.match(/^stop_previous_cli\(\) \{[\s\S]*?^\}\n\ncleanup/m)?.[0]?.replace(/\n\ncleanup$/, '')
  assert.ok(stopHelper)
  const staged = windows
    ? installer.match(/\$StopOutput = @\(Stop-PreviousCliService\)[\s\S]*?\$StoppedPreviousCli = [^\r\n]*/)?.[0]
    : installer.match(/stop_output=\$\(stop_previous_cli\)[^\n]*\n[^\n]*STOPPED_PREVIOUS_CLI=1; fi/)?.[0]
  const overwrite = windows ? 'Stop-PreviousCliService' : 'stop_previous_cli'
  assert.ok(staged)
  const undo = windows
    ? installer.match(/        & node \$Stager rollback --app \$AppDir[\s\S]*?^        \}/m)?.[0]
    : installer.match(/^cleanup\(\) \{[\s\S]*?^\}/m)?.[0]
  assert.ok(undo)
  const temp = path.join(root, 'bootstrap')
  const app = path.join(home, 'previous app')
  await mkdir(temp)
  await mkdir(path.join(app, 'bin'), { recursive: true })
  const trace = path.join(root, 'rollback.log')
  const traceCode = "require('node:fs').appendFileSync(process.env.TAVERN_TEST_TRACE, process.argv[2] + '\\n')"
  const stager = path.join(root, 'stager.cjs')
  await writeFile(stager, traceCode)
  await writeFile(path.join(app, 'bin/dsh-tavern.mjs'), "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); " + traceCode)

  const entry = windows ? path.join(home, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js') : path.join(home, 'runtime/bin/dsh')
  const pidFile = path.join(home, 'logs/tavern.pid.json')
  await mkdir(path.dirname(entry), { recursive: true })
  await mkdir(path.dirname(pidFile), { recursive: true })
  await writeFile(entry, 'console.log("ready"); setInterval(() => {}, 1000)')
  const env = { ...process.env, DSH_HOME: home, SOURCE_DIR: downloads, DSH_ROOT: home, TAVERN_TEST_NODE: node,
    TEMP_DIR: temp, TAVERN_TEST_TRACE: trace, APP_DIR: app, STAGER: stager, INSTALL_HOST: 'cli',
    STAGED_INSTALL: '1', APP_SWAPPED: '1', INSTALL_LOCK_CREATED: '0', DSH_TAVERN_DEFER_SERVICE_START: '0' }
  delete env.NODE_OPTIONS
  const invoke = async (call, rollback = false) => {
    if (!windows) {
      const script = ['node() { "$TAVERN_TEST_NODE" "$@"; }; fail() { exit 7; }', stopHelper,
        ...(rollback ? [undo, call, 'printf "%s\\n" "$stop_output"; cleanup 23'] : [call])].join('\n')
      return run('sh', ['-c', script], { cwd: downloads, env, timeout: 15_000 })
    }
    const script = [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '$SourceDir = Get-Item -LiteralPath $env:SOURCE_DIR',
      '$DshRoot = $env:DSH_ROOT',
      '$TempDir = $env:TEMP_DIR',
      '$Stager = $env:STAGER; $AppDir = $env:APP_DIR; $InstallHost = $env:INSTALL_HOST',
      'function node { & $env:TAVERN_TEST_NODE @args }',
      'function Assert-LastCommand($Message) { if ($LASTEXITCODE -ne 0) { throw $Message } }',
      'function Clear-InstallerProxyVariables {}',
      stopHelper,
      call,
      ...(rollback ? ['$StopOutput', undo] : []),
      'exit $LASTEXITCODE',
    ].join('\n')
    // The embedded helper exceeds Windows' process-argument limit after Base64 encoding.
    // Windows PowerShell 5.1 also needs a BOM to read the UTF-8 diagnostic strings.
    const scriptFile = path.join(temp, 'installer-fixture.ps1')
    await writeFile(scriptFile, '\uFEFF' + script)
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptFile],
      { cwd: downloads, env, timeout: 15_000, windowsHide: true })
  }

  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  for (const [index, call] of [overwrite, staged].entries()) {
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
      const rollback = index === 1
      const { stdout } = await invoke(call, rollback).catch(error => {
        if (!windows && rollback && error.code === 23) return error
        throw error
      })
      assert.match(stdout, /DSH Tavern 已停止。/)
      await exited
      await assert.rejects(access(pidFile), { code: 'ENOENT' })
    } finally {
      child.kill()
      await exited
    }
  }
  assert.equal(await readFile(trace, 'utf8'), 'rollback\nstart\n')
  const embeddedEntry = path.join(temp, 'cli-stop', 'bootstrap.cjs')
  if (legacy) await access(embeddedEntry)
  else await assert.rejects(access(embeddedEntry), { code: 'ENOENT' })
  const { stdout } = await invoke(overwrite)
  assert.doesNotMatch(stdout, /DSH Tavern 已停止。/)
  await assert.rejects(access(path.join(downloads, 'node_modules')), { code: 'ENOENT' })
})
