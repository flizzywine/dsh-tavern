import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

const powershell = process.env.DSH_TEST_POWERSHELL || (process.platform === 'win32' ? 'powershell.exe' : '')

test('Windows installer preserves failure output and separates successful paths from stderr', { skip: !powershell }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'installer-command-'))
  try {
    const source = (await readFile(new URL('../install.ps1', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
    const logger = source.match(/WriteAllText\(\$UpdateLogger, @'\n([\s\S]*?)\n'@/)[1]
    await writeFile(path.join(root, 'logger.cjs'), logger)
    const functions = source.slice(source.indexOf('  function Write-UpdateLog'), source.indexOf("  Write-UpdateLog 'installer.started'"))
    await writeFile(path.join(root, 'fail.cjs'), 'console.log("setup started");console.error("DOWNLOAD_FAILED password=secret https://u:secret@example.com/file?token=secret");process.exitCode=42')
    await writeFile(path.join(root, 'ok.cjs'), 'console.log("D:\\u005c包管理 space\\u005cbin");console.error("warning only")')
    const probe = `
$ErrorActionPreference = 'Stop'
$TempDir = $PSScriptRoot
$UpdateLogRoot = Join-Path $PSScriptRoot 'logs'
$UpdateLogger = Join-Path $PSScriptRoot 'logger.cjs'
${functions}
try {
  Invoke-InstallCommand 'desktop.package-manager' 'node' @((Join-Path $PSScriptRoot 'fail.cjs')) -CaptureOutput
  throw 'Failure was swallowed'
} catch {
  if ($_.Exception.Message -notmatch 'DOWNLOAD_FAILED' -or $_.Exception.Message -notmatch '42') { throw }
}
$result = Invoke-InstallCommand 'desktop.package-manager' 'node' @((Join-Path $PSScriptRoot 'ok.cjs')) -CaptureOutput
if ($result -match 'warning' -or $result -notmatch 'space') { throw 'stderr contaminated path' }
try {
  Assert-InstallFiles $PSScriptRoot
  throw 'Missing file accepted'
} catch { if ($_.Exception.Message -notmatch 'package.json') { throw } }
function node { throw 'broken Desktop Node shim' }
$fallback = Join-Path $PSScriptRoot 'fallback.txt'
[IO.File]::WriteAllText($fallback, 'FALLBACK_ERROR password=secret https://u:secret@example.com/file?token=secret')
Write-UpdateLog 'installer.stage.failed' 'fallback.test' '17' '' $fallback
`
    await writeFile(path.join(root, 'probe.ps1'), '\ufeff' + probe)
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'probe.ps1')], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const logs = (await readFile(path.join(root, 'logs/update-diagnostics.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    const failure = logs.find(r => r.event === 'installer.stage.failed')
    assert.equal(failure.exitCode, 42)
    assert.equal(failure.step, 'desktop.package-manager')
    assert.match(failure.output, /DOWNLOAD_FAILED/)
    assert.match(failure.output, /setup started/)
    assert.doesNotMatch(JSON.stringify(logs), /secret/)
    assert.ok(logs.some(r => r.event === 'installer.stage.succeeded'))
    assert.match(logs.find(r => r.step === 'fallback.test').output, /FALLBACK_ERROR/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('installation path validation preserves resolver stderr instead of guessing migration failure', async () => {
  const source = await readFile(new URL('../install.ps1', import.meta.url), 'utf8')
  const validation = source.slice(source.indexOf("  $LocationErrorFile ="), source.indexOf('  $env:DSH_TAVERN_APP_DIR = $AppDir'))
  assert.match(validation, /\$ResolvedAppDir = & node .* 2> \$LocationErrorFile/)
  assert.match(validation, /\$LocationExitCode = \$LASTEXITCODE/)
  assert.match(validation, /Get-Content -LiteralPath \$LocationErrorFile/)
  assert.match(validation, /throw .*\$LocationReason/)
  assert.doesNotMatch(validation, /请先恢复迁移/)
})

test('Windows installer records the failed swap and shows the actual stager error', { skip: !powershell }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'installer-swap-'))
  try {
    const source = (await readFile(new URL('../install.ps1', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
    const logger = source.match(/WriteAllText\(\$UpdateLogger, @'\n([\s\S]*?)\n'@/)[1]
    await writeFile(path.join(root, 'logger.cjs'), logger)
    const start = source.indexOf("  function Write-UpdateLog")
    const functions = source.slice(start, source.indexOf("  Write-UpdateLog 'installer.started'", start))
    const swap = source.slice(source.indexOf("      Write-InstallStatus '本地处理：正在切换到新版本"), source.indexOf('      if (-not $DependenciesRelocated) {'))
    const renameError = "EPERM: operation not permitted, rename 'D:\\dsh-tavern\\app' -> 'D:\\dsh-tavern\\app.previous'"
    const missingStage = '缺少已准备的新版本'
    await writeFile(path.join(root, 'stager.cjs'), `
      console.error(process.argv.includes('--carry-node-modules') ? ${JSON.stringify(renameError)} : ${JSON.stringify(missingStage)})
      process.exitCode = 1
    `)
    const probe = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$TempDir = $PSScriptRoot
$UpdateLogRoot = Join-Path $PSScriptRoot 'logs'
$UpdateLogger = Join-Path $PSScriptRoot 'logger.cjs'
$Stager = Join-Path $PSScriptRoot 'stager.cjs'
$AppDir = Join-Path $PSScriptRoot 'app'
function Write-InstallStatus($Message) { Write-Host $Message }
function Assert-LastCommand($Message) { if ($LASTEXITCODE -ne 0) { throw $Message } }
${functions}
foreach ($ReuseAppDeps in @($true, $false)) {
  try { ${swap} } catch { Write-Output $_.Exception.Message }
}
`
    const script = path.join(root, 'probe.ps1')
    await writeFile(script, '\ufeff' + probe)
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8' })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const logs = (await readFile(path.join(root, 'logs/update-diagnostics.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    const failures = logs.filter(entry => entry.event === 'installer.stage.failed' && entry.step === 'files.swap')
    assert.deepEqual(failures.map(entry => [entry.exitCode, entry.output]), [[1, renameError], [1, missingStage]])
    assert.match(result.stdout, /files\.swap.*EPERM/)
    assert.match(result.stdout, /files\.swap.*缺少已准备的新版本/)
    assert.doesNotMatch(result.stdout, /已恢复原版本|安装目录可能被占用/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
