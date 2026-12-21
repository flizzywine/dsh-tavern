import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

// main is the current release (DSH 0.2.1); the DSH 0.1.5 release lives on the stable branch.
const root = new URL('../', import.meta.url)
function runPowerShell(script) {
  const command = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return spawnSync(command, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' })
}

test('桌面安装脚本和更新检查使用 main 发布清单，下载跟随清单提交', () => {
  for (const file of ['install.sh', 'install.ps1', 'tavern-plugin/lib/application-updater.js']) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.doesNotMatch(source, /\/commits\/main|refs\/heads\/main/, file)
    assert.ok(source.includes('@runtime-archive-main/dsh-tavern-runtime.json'), file)
    if (file.startsWith('install.')) {
      assert.match(source, /'git\.fetch'|run_git git\.fetch/, file)
      assert.match(source, /origin["', ]+["']?\$(?:TargetCommit|\{TARGET_COMMIT\})/, file)
      assert.match(source, /verify-runtime/, file)
    }
  }
  assert.match(readFileSync(new URL('android/setup.sh', root), 'utf8'), /BRANCH="\$\{DSH_TAVERN_BRANCH:-main\}"/)
  for (const file of ['android/setup.sh', 'tavern-plugin/lib/application-updater.js']) {
    assert.ok(readFileSync(new URL(file, root), 'utf8').includes('@runtime-archive-main/dsh-tavern-runtime.json'), file)
  }
  assert.ok(readFileSync(new URL('tavern-plugin/lib/application-updater.js', root), 'utf8')
    .includes('https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json'))
  assert.ok(readFileSync(new URL('android/native/shims/source-update.mjs', root), 'utf8')
    .includes('https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-${branch}/dsh-tavern-runtime.json'))
  const workflow = readFileSync(new URL('.github/workflows/publish-runtime-manifest.yml', root), 'utf8')
  assert.match(workflow, /branches: \[main\]/)
  assert.doesNotMatch(workflow, /name: Commit manifest/)
  assert.doesNotMatch(workflow, /@main\/|@0\.2\.1/, 'CDN 刷新按推送的分支')
})

test('桌面与命令行安装入口拒绝 Android 宿主', { skip: process.platform === 'win32' }, () => {
  const result = spawnSync('sh', [new URL('install.sh', root).pathname], { encoding: 'utf8', env: { ...process.env, DSH_TAVERN_HOST: 'android' } })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /不支持宿主 android/)
})

test('安装脚本内嵌自己的版本号，jsDelivr 下载不接受比它旧的运行清单', () => {
  const version = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version
  const sh = readFileSync(new URL('install.sh', root), 'utf8')
  const ps1 = readFileSync(new URL('install.ps1', root), 'utf8')
  assert.ok(sh.includes(`INSTALLER_VERSION='${version}'`), 'install.sh 的版本号与 package.json 一致（node bin/build-installer-scripts.mjs）')
  assert.ok(ps1.includes(`$InstallerVersion = '${version}'`), 'install.ps1 的版本号与 package.json 一致')
  assert.match(sh, /download\.cjs" manifest [^\n]*--min-version "\$\{INSTALLER_VERSION\}"/)
  assert.match(ps1, /'manifest', [^\n]*'--min-version', \$InstallerVersion\)/)
})

test('Windows 桌面探测：环境变量里的 node.exe 不算桌面程序；卸载项缺 InstallLocation 时从卸载程序路径找（#250）', () => {
  const source = readFileSync(new URL('install.ps1', root), 'utf8')
  assert.match(source, /\$DesktopCandidates = @\(\$env:DSH_DESKTOP_APP_EXECUTABLE\)/, 'an explicit app path wins')
  assert.match(source, /DSH_DESKTOP_NODE_EXECUTABLE\) -notmatch '\^node\(\\\.exe\)\?\$'/)
  const candidates = readFileSync(new URL('bin/windows-desktop-discovery.ps1', root), 'utf8')
  assert.match(candidates, /UninstallString/)
  assert.match(candidates, /DisplayIcon/)
})

test('Windows 桌面探测接受带引号的安装目录并跳过无效的卸载路径（#1294）', { skip: process.platform !== 'win32' }, () => {
  const source = readFileSync(new URL('install.ps1', root), 'utf8')
  const registryScan = source.match(/^    \$DesktopCandidates \+= @\(\$DesktopUninstallEntries[\s\S]*?^      }\)/m)?.[0]
  assert.ok(registryScan, 'the installer’s uninstall registry scan must be exercised')
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$DesktopName = 'DeepSeek Harness'
$DesktopCandidates = @()
$QuotedFolder = "$env:SystemDrive\Quoted Harness"
$PartialQuoteFolder = "$env:SystemDrive\Partial Quote Harness"
$FallbackFolder = "$env:SystemDrive\Fallback Harness"
$DesktopUninstallEntries = @(
  [pscustomobject]@{ DisplayName = $DesktopName; InstallLocation = 'MissingHarnessDrive:\Missing'; DisplayIcon = '"MissingHarnessDrive:\Missing\shell.exe"' }
  [pscustomobject]@{ DisplayName = $DesktopName; InstallLocation = ' "' + $QuotedFolder + '" '; UninstallString = '"MissingHarnessDrive:\Missing\uninstall.exe" /S' }
  [pscustomobject]@{ DisplayName = $DesktopName; InstallLocation = '"' + $PartialQuoteFolder }
  [pscustomobject]@{ DisplayName = $DesktopName; UninstallString = '"' + $FallbackFolder + '\uninstall.exe" /S' }
)
${registryScan}
$DesktopCandidates | ConvertTo-Json -Compress
`
  const result = runPowerShell(script)
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), ['Quoted Harness', 'Partial Quote Harness', 'Fallback Harness']
    .map(folder => `${process.env.SystemDrive}\\${folder}\\DeepSeek Harness.exe`))
})

test('Windows discovery shares one order for versioned, registered, legacy and portable hosts', { skip: process.platform !== 'win32' }, () => {
  const functions = readFileSync(new URL('bin/windows-desktop-discovery.ps1', root), 'utf8')
  const script = String.raw`
$ErrorActionPreference = 'Stop'
${functions}
function Get-Process { param($Name, $ErrorAction) }
$Root = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$env:LOCALAPPDATA = $Root
$env:ProgramFiles = ''
function Add-Desktop([string]$Folder) {
  $Directory = Join-Path $Root $Folder
  New-Item -ItemType Directory -Path $Directory -Force | Out-Null
  $Path = Join-Path $Directory 'DeepSeek Harness.exe'
  [IO.File]::WriteAllText($Path, '')
  return $Path
}
try {
  $Versioned = Add-Desktop 'Programs\DeepSeekHarness-0.3.0-rc.2'
  if ((Find-DesktopExecutable @('DeepSeek Harness') @() @()) -ne $Versioned) { throw 'Versioned discovery failed' }
  $Registered = Add-Desktop 'Registered Apps'
  $Registry = @([pscustomobject]@{ DisplayName = 'DeepSeek Harness'; UninstallString = '"' + (Join-Path (Split-Path $Registered) 'uninstall.exe') + '" /S' })
  if ((Find-DesktopExecutable @('DeepSeek Harness') @() $Registry) -ne $Registered) { throw 'Registry precedence changed' }
  $Legacy = Add-Desktop 'Programs\DeepSeek Harness'
  if ((Find-DesktopExecutable @('DeepSeek Harness') @() $Registry) -ne $Legacy) { throw 'Legacy precedence changed' }
  $Portable = Add-Desktop 'Portable Apps'
  if ((Find-DesktopExecutable @('DeepSeek Harness') @($Portable) $Registry) -ne $Portable) { throw 'Configured portable precedence changed' }
} finally { Remove-Item -LiteralPath $Root -Recurse -Force }
`
  const result = runPowerShell(script)
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
})

test('PowerShell bootstrap removes only installer-added proxy variables before service start', { skip: process.platform !== 'win32' }, () => {
  const source = readFileSync(new URL('install.ps1', root), 'utf8')
  const clearProxy = source.match(/^function Clear-InstallerProxyVariables \{[\s\S]*?^}/m)?.[0]
  assert.ok(clearProxy)
  assert.match(source, /Clear-InstallerProxyVariables\s+Invoke-InstallCommand 'service.start'/)
  assert.match(source, /\$InstallHost -eq 'cli' -and \$StoppedPreviousCli[^\n]*\n\s*Clear-InstallerProxyVariables\s+& node/)
  const result = runPowerShell(`
    $ErrorActionPreference = 'Stop'
    $parseErrors = $null
    $tokens = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'install.ps1'), [ref]$tokens, [ref]$parseErrors)
    if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
    $env:HTTPS_PROXY = 'http://proxy.example:3128'
    $env:NO_PROXY = '.internal.test'
    $env:NODE_USE_ENV_PROXY = '1'
    $AddedProxyNames = @('NODE_USE_ENV_PROXY')
    ${clearProxy}
    Clear-InstallerProxyVariables
    if ($env:NODE_USE_ENV_PROXY -or $env:HTTPS_PROXY -ne 'http://proxy.example:3128' -or $env:NO_PROXY -ne '.internal.test') { throw 'Incorrect service proxy environment' }
  `)
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
})

test('Windows 桌面探测跳过无法读取的卸载项，仅访问所需字段（#1381）', t => {
  const source = readFileSync(new URL('install.ps1', root), 'utf8')
  const scan = source.match(/^function Get-DesktopUninstallEntries\([\s\S]*?^}/m)?.[0]
  assert.ok(scan, 'the installer’s uninstall registry reader must be exercised')
  const result = runPowerShell(String.raw`
$ErrorActionPreference = 'Stop'
class RegistryKeyFixture {
  [hashtable] $SubKeys = @{}
  [hashtable] $Values = @{}
  [bool] $Disposed

  [object] OpenSubKey([string]$Name) {
    if ($Name -eq 'unreadable') { throw [UnauthorizedAccessException]::new('fixture') }
    return $this.SubKeys[$Name]
  }
  [string[]] GetSubKeyNames() { return @('unreadable', 'removed', 'netbeans', 'desktop') }
  [object] GetValue([string]$Name) {
    if ($Name -notin @('DisplayName', 'InstallLocation', 'DisplayIcon', 'UninstallString')) {
      throw [InvalidCastException]::new('unrelated value')
    }
    return $this.Values[$Name]
  }
  [void] Dispose() { $this.Disposed = $true }
}
${scan}
$Registry = [RegistryKeyFixture]::new()
$Uninstall = [RegistryKeyFixture]::new()
$NetBeans = [RegistryKeyFixture]::new()
$NetBeans.Values = @{ DisplayName = 'Apache NetBeans IDE 11.3' }
$Desktop = [RegistryKeyFixture]::new()
$Desktop.Values = @{
  DisplayName = 'DeepSeek Harness'
  InstallLocation = 'D:\Apps\Harness'
  DisplayIcon = 'D:\Apps\Harness\icon.ico'
  UninstallString = 'D:\Apps\Harness\uninstall.exe'
}
$Registry.SubKeys = @{ Uninstall = $Uninstall }
$Uninstall.SubKeys = @{ netbeans = $NetBeans; desktop = $Desktop }
$Entries = @(Get-DesktopUninstallEntries $Registry 'Uninstall')
if (-not ($Uninstall.Disposed -and $NetBeans.Disposed -and $Desktop.Disposed) -or $Registry.Disposed) {
  throw 'Unexpected registry key lifetime'
}
$Entries | ConvertTo-Json -Compress
`)
  if (process.platform !== 'win32' && result.error?.code === 'ENOENT') return t.skip('PowerShell is unavailable')
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [
    { DisplayName: 'Apache NetBeans IDE 11.3', InstallLocation: null, DisplayIcon: null, UninstallString: null },
    { DisplayName: 'DeepSeek Harness', InstallLocation: 'D:\\Apps\\Harness', DisplayIcon: 'D:\\Apps\\Harness\\icon.ico', UninstallString: 'D:\\Apps\\Harness\\uninstall.exe' },
  ])
})
