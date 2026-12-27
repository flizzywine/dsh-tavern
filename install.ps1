param([switch]$LauncherOnly, [string]$Source = '')

$ErrorActionPreference = 'Stop'
$PreviousConsoleOutputEncoding = [Console]::OutputEncoding
$PreviousOutputEncoding = $OutputEncoding

$InstallHost = if ($env:DSH_TAVERN_HOST) { $env:DSH_TAVERN_HOST } else { 'desktop' }
if ($InstallHost -notin @('desktop', 'next', 'cli')) { throw "不支持宿主：$InstallHost" }
if ($LauncherOnly -and $InstallHost -eq 'cli') { throw '--launcher-only 需要桌面宿主。' }
$UpdateSource = if ($Source) { $Source.Trim().ToLowerInvariant() } elseif ($env:DSH_TAVERN_UPDATE_SOURCE) { $env:DSH_TAVERN_UPDATE_SOURCE.Trim().ToLowerInvariant() } else { 'auto' }
if ($UpdateSource -notin @('auto', 'github', 'cdn')) { throw "不支持的更新源：$UpdateSource（可选：auto、github、cdn）" }
$env:DSH_TAVERN_UPDATE_SOURCE = $UpdateSource

$Repository = if ($env:DSH_TAVERN_REPOSITORY) { $env:DSH_TAVERN_REPOSITORY } else { 'flizzywine/dsh-tavern' }
$RepositoryUrl = if ($env:DSH_TAVERN_GIT_URL) { $env:DSH_TAVERN_GIT_URL } else { "https://github.com/$Repository.git" }
# This installer's release (package.json, written by bin/build-installer-scripts.mjs): never install older code.
$InstallerVersion = '3.7.0'
$MinNodeVersion = '24.9.0'
$CdnMetadataUrl = if ($env:DSH_TAVERN_CDN_METADATA_URL) { $env:DSH_TAVERN_CDN_METADATA_URL } else { "https://cdn.jsdelivr.net/gh/$Repository@runtime-archive-main/dsh-tavern-runtime.json" }
$CdnRootUrl = if ($env:DSH_TAVERN_CDN_ROOT_URL) { $env:DSH_TAVERN_CDN_ROOT_URL.TrimEnd('/') } else { "https://cdn.jsdelivr.net/gh/$Repository" }
$DshRoot = if ($env:DSH_HOME) { $env:DSH_HOME }
  elseif ($InstallHost -eq 'next' -and $env:DSH_DESKTOP_NEXT_HOME) { $env:DSH_DESKTOP_NEXT_HOME }
  else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dsh' }
$LegacyDshRoot = if ($env:DSH_TAVERN_LEGACY_DSH_HOME) { $env:DSH_TAVERN_LEGACY_DSH_HOME } else { $DshRoot }
if ($InstallHost -eq 'cli') {
  # CLI directory selection: explicit paths and existing installations never prompt.
  $DefaultCliRoot = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dsh-tavern'
  $CurrentCliRoot = (Get-Location).ProviderPath
  $DshRoot = $env:DSH_TAVERN_CLI_HOME
  if (-not $DshRoot) {
    if ((Test-Path -LiteralPath (Join-Path $CurrentCliRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $CurrentCliRoot '.dsh-tavern-install-root') -PathType Leaf)) { $DshRoot = $CurrentCliRoot }
    elseif ((Test-Path -LiteralPath (Join-Path $DefaultCliRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $DefaultCliRoot '.dsh-tavern-install-root') -PathType Leaf)) { $DshRoot = $DefaultCliRoot }
    else {
      if ([Console]::IsInputRedirected) { throw '无法交互选择安装目录。请设置 DSH_TAVERN_CLI_HOME 后重新运行。' }
      Write-Host "请选择 CLI 安装目录：`n  1. 默认目录：$DefaultCliRoot`n  2. 当前目录：$CurrentCliRoot（回车默认）`n  3. 其他目录"
      Write-Host '程序、运行时和游戏数据存入所选目录；命令入口和包管理器缓存可能位于目录外。'
      while (-not $DshRoot) {
        $Choice = Read-Host '请选择 [1/2/3，默认 2]'
        switch ($Choice) {
          '1' { $DshRoot = $DefaultCliRoot }
          '2' { $DshRoot = $CurrentCliRoot }
          '' { $DshRoot = $CurrentCliRoot }
          '3' {
            $SelectedCliRoot = Read-Host '请输入完整安装路径'
            if ($SelectedCliRoot -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)') { $DshRoot = $SelectedCliRoot }
            else { Write-Host '请输入完整路径，例如 D:\Games\dsh-tavern。' }
          }
          default { Write-Host '请输入 1、2 或 3。' }
        }
      }
    }
  }
  $DshRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($DshRoot)
  $WindowsRoot = [IO.Path]::GetFullPath($env:WINDIR).TrimEnd('\')
  if ($DshRoot.TrimEnd('\') -ieq $WindowsRoot -or $DshRoot.StartsWith($WindowsRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "不能将酒馆安装到 Windows 系统目录：$DshRoot。请重新运行并选择其他目录，例如 D:\Games\dsh-tavern。"
  }
  if (-not (Test-Path -LiteralPath (Join-Path $DshRoot 'apps/dsh-tavern/.dsh-tavern-local.json') -PathType Leaf) -and -not (Test-Path -LiteralPath (Join-Path $DshRoot '.dsh-tavern-install-root') -PathType Leaf)) {
    foreach ($Entry in @('apps', 'runtime', 'tools', 'profiles', 'profile-data', 'source-cache', 'logs', 'backups', 'settings.yaml')) {
      if (Test-Path -LiteralPath (Join-Path $DshRoot $Entry)) { throw "安装目录存在冲突：$DshRoot\$Entry。请选择空目录，或使用原有安装目录。" }
    }
  }
  Write-Host "CLI 安装目录：$DshRoot"
}

$InstallationLocationModuleSource = @'
// Dependency-free: embedded in standalone installers before downloaded code exists.
// A relocated installation keeps logical aliases for old shortcuts and profile links.
// Installers MUST write the physical app directory, never replace those aliases.
const fs = require('node:fs')
const path = require('node:path')
const fail = message => { throw Object.assign(new Error(`酒馆安装目录记录不安全，未修改安装：${message}`), { code: 'INSTALLATION_LOCATION_UNSAFE' }) }
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const inside = (child, root) => { const relative = path.relative(process.platform === 'win32' ? root.toLowerCase() : root, process.platform === 'win32' ? child.toLowerCase() : child); return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) }
const overlaps = (left, right) => same(left, right) || inside(left, right) || inside(right, left)
function ordinaryAncestors(directory) {
  let current = path.resolve(directory)
  for (;;) {
    try {
      const stat = fs.lstatSync(current)
      if (stat.isSymbolicLink() || !stat.isDirectory()) fail(`目录祖先不能是链接或文件：${current}`)
    } catch (error) {
      if (error.code !== 'ENOENT') {
        if (error.code === 'INSTALLATION_LOCATION_UNSAFE') throw error
        fail(`无法验证目录祖先：${current} (${error.code || error.name})`)
      }
    }
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}
// Only the configured home's parent chain is trusted to contain user-profile
// redirects. Never realpath a managed child: that would hide a replaced .dsh,
// state directory, or installation alias before it can be validated.
function trustedHome(dshHome) {
  const logical = path.resolve(dshHome)
  let ancestor = path.dirname(logical)
  const missing = []
  for (;;) {
    try {
      const physicalParent = fs.realpathSync(ancestor)
      if (!fs.statSync(physicalParent).isDirectory()) fail('用户目录祖先不是目录')
      const logicalParent = path.dirname(logical)
      const canonicalParent = path.join(physicalParent, ...missing.reverse())
      const physical = path.join(canonicalParent, path.basename(logical))
      ordinaryAncestors(physical)
      return { logical, physical, map(value) {
        const resolved = path.resolve(value)
        return same(resolved, logicalParent) || inside(resolved, logicalParent) ? path.join(canonicalParent, path.relative(logicalParent, resolved)) : resolved
      } }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        if (error.code === 'INSTALLATION_LOCATION_UNSAFE') throw error
        fail(`无法验证用户目录祖先：${ancestor} (${error.code || 'UNKNOWN'})`)
      }
      // An existing dangling redirect is not a missing ordinary directory.
      try { if (fs.lstatSync(ancestor).isSymbolicLink()) fail(`用户目录链接不可用：${ancestor}`) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      const parent = path.dirname(ancestor)
      if (parent === ancestor) fail('无法解析用户目录')
      missing.push(path.basename(ancestor)); ancestor = parent
    }
  }
}
function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\0\r\n]/u.test(value) || !same(path.resolve(value), value)) fail('路径不是规范的绝对路径')
  return value
}
// Reinstalling code does not move data that was retained on another disk.
// Only an exact, registered data alias may cross the managed-home boundary.
function resolveInstallationData({ dshHome, dataDir } = {}) {
  const trusted = trustedHome(dshHome), home = trusted.physical
  const from = path.join(home, 'profile-data', 'tavern')
  ordinaryAncestors(path.dirname(from))
  const to = dataDir === undefined ? from : trusted.map(absolute(dataDir))
  let stat
  try { stat = fs.lstatSync(from) } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (!stat?.isSymbolicLink()) {
    if (!same(from, to)) fail('保留的数据入口已改变')
    ordinaryAncestors(from)
    return null
  }
  if (same(from, to) || overlaps(to, home)) fail('外部数据位置未登记或与 DSH 目录重叠')
  ordinaryAncestors(to)
  if (!fs.lstatSync(to).isDirectory() || !same(fs.realpathSync(to), to)
    || !same(trusted.map(path.resolve(path.dirname(from), fs.readlinkSync(from))), to)
    || !same(fs.realpathSync(from), to)) fail('保留的数据链接已改变')
  return { kind: 'data', from, to }
}
function resolveInstallationApp({ dshHome, appDir } = {}) {
  const trusted = trustedHome(dshHome), home = trusted.physical
  ordinaryAncestors(path.join(home, 'profile-bridge'))
  const requested = appDir ? path.resolve(appDir) : path.join(trusted.logical, 'apps', 'dsh-tavern')
  const journal = path.join(home, 'profile-bridge', 'installation-operation.json')
  try {
    if (fs.lstatSync(journal).isSymbolicLink()) fail('安装管理事务记录不能是链接')
    const operation = JSON.parse(fs.readFileSync(journal, 'utf8'))
    if (operation?.schemaVersion !== 1 || !['completed', 'rolled-back'].includes(operation.phase)) fail('上次安装管理尚未安全结束，请先恢复事务与备份')
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (error.code === 'INSTALLATION_LOCATION_UNSAFE') throw error
      fail(`无法读取安装管理事务记录：${journal} (${error.code || error.name})`)
    }
  }
  const filename = path.join(home, 'profile-bridge', 'installation.json')
  let record
  try {
    if (fs.lstatSync(filename).isSymbolicLink()) fail('安装记录不能是链接')
    record = JSON.parse(fs.readFileSync(filename, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return requested
    if (error.code === 'INSTALLATION_LOCATION_UNSAFE') throw error
    fail(`无法读取 ${filename} (${error.code || error.name})`)
  }
  if (record?.schemaVersion === 1 && record.phase === 'uninstalled') {
    const data = resolveInstallationData({ dshHome, dataDir: record.dataDir })
    if (data && overlaps(data.to, trusted.map(requested))) fail('程序目录不能与保留的数据重叠')
    return requested
  }
  if (record?.schemaVersion !== 1 || record.phase !== 'completed' || !Array.isArray(record.entries)) fail('迁移尚未完成或记录格式不受支持')
  if (record.layout === 'retained-data') {
    const entry = record.entries[0]
    if (record.entries.length !== 1 || entry?.kind !== 'data') fail('保留的数据登记不完整')
    const data = resolveInstallationData({ dshHome, dataDir: absolute(entry.to) })
    if (!data || !same(trusted.map(absolute(entry.from)), data.from)) fail('保留的数据入口不匹配')
    if (overlaps(data.to, trusted.map(requested))) fail('程序目录不能与保留的数据重叠')
    return requested
  }
  if (record.layout !== undefined) fail('不支持的安装位置布局')
  const destination = trusted.map(absolute(record.destination))
  const logicalApp = trusted.map(absolute(record.appDir))
  if (overlaps(destination, home) || overlaps(destination, logicalApp)) fail('迁移目标不能与共享 DSH 或原安装目录重叠')
  ordinaryAncestors(destination)
  const entries = record.entries
  if (entries.length !== 3 || new Set(entries.map(e => e?.kind)).size !== 3 || entries.some(e => !['app', 'profile', 'data'].includes(e?.kind))) fail('迁移目录清单不完整')
  const seen = new Set()
  for (const entry of entries) {
    const from = trusted.map(absolute(entry.from)), to = trusted.map(absolute(entry.to))
    if (overlaps(destination, from)) fail('迁移目标不能与原目录重叠')
    ordinaryAncestors(path.dirname(from))
    const expected = entry.kind === 'app' ? logicalApp : entry.kind === 'profile' ? path.join(home, 'profiles', 'tavern') : path.join(home, 'profile-data', 'tavern')
    if (!same(from, expected) || !inside(to, destination) || !same(to, path.join(destination, entry.kind)) || seen.has(to)) fail('迁移目录不匹配')
    seen.add(to)
    try {
      // No aliased destination ancestors: copied trees must remain on the chosen volume.
      if (!same(fs.realpathSync(destination), destination) || !same(fs.realpathSync(to), to) || !fs.lstatSync(to).isDirectory()) fail('迁移目标包含链接或不是目录')
      if (!fs.lstatSync(from).isSymbolicLink() || !same(trusted.map(path.resolve(path.dirname(from), fs.readlinkSync(from))), to) || !same(fs.realpathSync(from), to)) fail('原目录入口已被更改')
    } catch (error) {
      if (error.code === 'INSTALLATION_LOCATION_UNSAFE') throw error
      fail(`目录不可用：${from} → ${to}`)
    }
  }
  const physicalApp = trusted.map(entries.find(entry => entry.kind === 'app').to)
  if (appDir && !same(trusted.map(requested), logicalApp) && !same(trusted.map(requested), physicalApp)) fail('指定目录与已迁移的酒馆冲突')
  return physicalApp
}
module.exports = { resolveInstallationApp, resolveInstallationData, trustedHome }
if (require.main === module) {
  try { console.log(resolveInstallationApp({ dshHome: process.argv[2], appDir: process.argv[3] || undefined })) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
'@
$AppDir = if ($env:DSH_TAVERN_APP_DIR) { $env:DSH_TAVERN_APP_DIR } else { Join-Path $DshRoot 'apps\dsh-tavern' }
$RuntimeRoot = Join-Path $DshRoot 'tools'
$PnpmVersion = '11.25.0'
$CommandBin = Join-Path $DshRoot 'bin'
$SourceCache = Join-Path $DshRoot 'source-cache\dsh-tavern.git'
$TempDir = Join-Path ([IO.Path]::GetTempPath()) ("dsh-tavern-install-" + [Guid]::NewGuid().ToString('N'))
$TargetCommit = if ($env:DSH_TAVERN_TARGET_COMMIT) { $env:DSH_TAVERN_TARGET_COMMIT } else { '' }
$RuntimePaths = @(
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'cordis.patch.yml',
  'install.ps1',
  'install.sh',
  'android',
  'bin',
  'config',
  'presets',
  'patches',
  'tavern-plugin'
)

# A program reading the output (the in-app updater) gets the DSH_STATUS lines it parses; a person
# at a console gets three numbered steps with one short line per update, and the details go to the
# diagnostics log only.
$FriendlyOutput = -not [Console]::IsOutputRedirected
$InstallStarted = Get-Date
$InstallSteps = @{ '下载代码' = 1; '安装依赖' = 2; '本地配置' = 3 }
$script:CurrentInstallStep = 0
function Write-InstallStatus([string]$Message) {
  if ($env:DSH_TAVERN_PUBLISH_GATE) {
    [IO.File]::WriteAllText(($env:DSH_TAVERN_PUBLISH_GATE + '.progress'), $Message, (New-Object Text.UTF8Encoding($false)))
  }
  if (-not $FriendlyOutput) { Write-Host ("DSH_STATUS " + $Message); return }
  $Stage = ($Message -split '[：（(，]', 2)[0]
  if ($Stage -like '下载代码*' -or $Stage -like '下载源*' -or $Stage -like '代码*') { $Stage = '下载代码' }
  $Number = $InstallSteps[$Stage]
  if ($Number -and $Number -ne $script:CurrentInstallStep) {
    $script:CurrentInstallStep = $Number
    Write-Host ''
    Write-Host ("[$Number/3] " + $Stage) -ForegroundColor Cyan
  }
  $Detail = if ($Message.StartsWith($Stage + '：')) { $Message.Substring($Stage.Length + 1) } else { $Message }
  Write-Host ('      ' + $Detail)
}

# The first desktop install links the desktop profile to Tavern, which needs DeepSeek Harness
# closed (later in-app updates rewrite the linked profile while it runs).
function Test-DesktopLinked {
  $Live = Join-Path $DshRoot 'profiles\desktop'
  $Tavern = Join-Path $DshRoot 'profiles\tavern'
  try {
    $Item = Get-Item -LiteralPath $Live -Force -ErrorAction Stop
    if (-not $Item.LinkType -or -not (Test-Path -LiteralPath $Tavern)) { return $false }
    $Target = [string]@($Item.Target)[0]
    if (-not [IO.Path]::IsPathRooted($Target)) { $Target = Join-Path (Split-Path -Parent $Live) $Target }
    return [IO.Path]::GetFullPath($Target).TrimEnd('\') -ieq [IO.Path]::GetFullPath($Tavern).TrimEnd('\')
  } catch { return $false }
}
# DeepSeek Harness processes, marking the installer's own launch chain: the in-app updater runs this
# script under the desktop executable in Electron's Node mode, and the desktop's own terminal under
# the desktop itself. Stopping either kills the install that is running.
function Get-DesktopProcesses {
  $All = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $Parents = @{}
  foreach ($Row in $All) { $Parents[[int]$Row.ProcessId] = [int]$Row.ParentProcessId }
  $Chain = @{}
  for ($Id = $PID; $Id -and -not $Chain.ContainsKey($Id); $Id = $Parents[$Id]) { $Chain[$Id] = $true }
  foreach ($Row in $All) {
    if ($Row.Name -ne 'DeepSeek Harness.exe') { continue }
    [pscustomobject]@{ Id = [int]$Row.ProcessId; Own = $Chain.ContainsKey([int]$Row.ProcessId); NodeMode = ([string]$Row.CommandLine -match '\.[cm]?js\b') }
  }
}
function Get-OtherDesktopProcesses { @(Get-DesktopProcesses | Where-Object { -not $_.Own }) }
# Close DeepSeek Harness for a first install, before minutes of downloads rather than at the end.
# Returns whether it was running, so the installer reopens it when done.
function Close-DesktopForFirstInstall {
  if ($InstallHost -ne 'desktop' -or (Test-DesktopLinked)) { return $false }
  if (@(Get-DesktopProcesses | Where-Object { $_.Own -and -not $_.NodeMode }).Count) { throw '首次安装需要先退出 DeepSeek Harness，但安装命令正运行在它的终端里：请完整退出 DeepSeek Harness，再在系统的 Windows PowerShell 里重新运行安装命令。' }
  $Others = Get-OtherDesktopProcesses
  if (-not $Others.Count) { return $false }
  if ($env:DSH_TAVERN_LAUNCHER_INSTALL -eq '1') { throw '安装期间检测到 DeepSeek Harness 正在运行。请退出后重新安装。' }
  Write-InstallStatus '首次安装需要先退出 DeepSeek Harness，正在关闭（装完会自动重新打开）…'
  foreach ($Process in $Others) { try { [void](Get-Process -Id $Process.Id -ErrorAction Stop).CloseMainWindow() } catch {} }
  for ($Wait = 0; $Wait -lt 10 -and (Get-OtherDesktopProcesses).Count; $Wait++) { Start-Sleep -Seconds 1 }
  foreach ($Process in Get-OtherDesktopProcesses) { Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
  if ((Get-OtherDesktopProcesses).Count) { throw '无法自动关闭 DeepSeek Harness：请在任务栏右下角托盘图标上右键退出，再重新运行安装命令。' }
  return $true
}

# BEGIN WINDOWS DESKTOP DISCOVERY
function Get-DesktopUninstallEntries($Hive, [string]$Path) {
  $UninstallKey = $null
  try {
    $UninstallKey = $Hive.OpenSubKey($Path)
    if ($null -eq $UninstallKey) { return }
    foreach ($KeyName in $UninstallKey.GetSubKeyNames()) {
      $EntryKey = $null
      try {
        $EntryKey = $UninstallKey.OpenSubKey($KeyName)
        if ($null -eq $EntryKey) { continue }
        # The PowerShell 5.1 provider can fail while converting an unrelated value.
        [pscustomobject]@{
          DisplayName = $EntryKey.GetValue('DisplayName')
          InstallLocation = $EntryKey.GetValue('InstallLocation')
          DisplayIcon = $EntryKey.GetValue('DisplayIcon')
          UninstallString = $EntryKey.GetValue('UninstallString')
        }
      } catch {
        Write-Verbose "Could not read uninstall entry ${KeyName}: $($_.Exception.Message)"
      } finally {
        if ($null -ne $EntryKey) { $EntryKey.Dispose() }
      }
    }
  } catch {
    Write-Verbose "Could not enumerate uninstall entries at ${Path}: $($_.Exception.Message)"
  } finally {
    if ($null -ne $UninstallKey) { $UninstallKey.Dispose() }
  }
}

function Get-DesktopUninstallRegistryEntries {
  $UninstallPath = 'Microsoft\Windows\CurrentVersion\Uninstall'
  @(
    Get-DesktopUninstallEntries ([Microsoft.Win32.Registry]::CurrentUser) ('Software\' + $UninstallPath)
    Get-DesktopUninstallEntries ([Microsoft.Win32.Registry]::LocalMachine) ('Software\' + $UninstallPath)
    Get-DesktopUninstallEntries ([Microsoft.Win32.Registry]::LocalMachine) ('Software\WOW6432Node\' + $UninstallPath)
  )
}

function Find-DesktopExecutable([string[]]$Names, [string[]]$Preferred, $DesktopUninstallEntries) {
  $DesktopCandidates = @($Preferred)
  foreach ($DesktopName in $Names) {
    if ($env:LOCALAPPDATA) { $DesktopCandidates += (Join-Path $env:LOCALAPPDATA ('Programs\' + $DesktopName + '\' + $DesktopName + '.exe')) }
    if ($env:ProgramFiles) { $DesktopCandidates += (Join-Path $env:ProgramFiles ($DesktopName + '\' + $DesktopName + '.exe')) }
    # NSIS entries may omit InstallLocation; the uninstaller and icon paths name the same folder.
    $DesktopCandidates += @($DesktopUninstallEntries |
      Where-Object { $_.DisplayName -like ($DesktopName + '*') } | ForEach-Object {
        $Folders = @()
        if ($_.InstallLocation -is [string]) { $Folders += $_.InstallLocation.Trim().Trim('"').Trim() }
        foreach ($Entry in @($_.DisplayIcon, $_.UninstallString)) {
          if ($Entry -isnot [string]) { continue }
          if ($Entry -match '^\s*"([^"]+)"' -or $Entry -match '^\s*([^,]+?\.(exe|ico))') {
            $Folders += (Split-Path -Parent $Matches[1] -ErrorAction SilentlyContinue)
          }
        }
        $Folders | Where-Object { $_ } | ForEach-Object {
          Join-Path $_ ($DesktopName + '.exe') -ErrorAction SilentlyContinue
        }
      })
    $DesktopCandidates += @(Get-Process -Name $DesktopName -ErrorAction SilentlyContinue | ForEach-Object { $_.Path })
    if ($DesktopName -eq 'DeepSeek Harness') {
      $Roots = @($env:ProgramFiles)
      if ($env:LOCALAPPDATA) { $Roots = @((Join-Path $env:LOCALAPPDATA 'Programs')) + $Roots }
      foreach ($Root in $Roots) {
        if (-not $Root) { continue }
        $DesktopCandidates += @(Get-ChildItem -LiteralPath $Root -Directory -ErrorAction SilentlyContinue |
          Where-Object { $_.Name -match '^DeepSeek ?Harness(?:-|$)' } |
          Sort-Object LastWriteTimeUtc -Descending |
          ForEach-Object { Join-Path $_.FullName 'DeepSeek Harness.exe' })
      }
    }
  }
  $DesktopCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf -ErrorAction SilentlyContinue) } | Select-Object -First 1
}
# END WINDOWS DESKTOP DISCOVERY

function Test-Command([string]$Name) {
  return $null -ne (Get-Command $Name -ErrorAction SilentlyContinue)
}

function Resolve-Command([string]$Name) {
  $WindowsShim = Get-Command "$Name.cmd" -ErrorAction SilentlyContinue
  if ($null -ne $WindowsShim) { return $WindowsShim.Source }
  $Command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($null -ne $Command) { return $Command.Source }
  return $null
}

function Assert-LastCommand([string]$Message) {
  if ($LASTEXITCODE -ne 0) { throw $Message }
}

function Invoke-SourceDownload([string]$Uri, [string]$Destination, [int]$DeadlineSec = 900) {
  # PowerShell 5.1's .NET sockets can be blocked while curl/Node still work.
  # Only publish a completed download; a failed transport must not leave bytes behind.
  # Bound an idle transfer separately from a slow transfer that keeps delivering data.
  $Partial = $Destination + '.download-' + [Guid]::NewGuid().ToString('N')
  $PreviousPreference = $ErrorActionPreference
  try {
    $Downloaded = $false
    $CurlCommand = Resolve-Command 'curl.exe'
    if ($null -ne $CurlCommand) {
      $ErrorActionPreference = 'Continue'
      $CurlOutput = & $CurlCommand --fail --location --silent --show-error --connect-timeout 12 --speed-limit 1 --speed-time 12 --max-time $DeadlineSec --output $Partial --url $Uri 2>&1
      $Downloaded = ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $Partial -PathType Leaf))
      $ErrorActionPreference = $PreviousPreference
    }
    if (-not $Downloaded) {
      if (Test-Path -LiteralPath $Partial) { Remove-Item -LiteralPath $Partial -Force }
      $ErrorActionPreference = 'Continue'
      $NodeOutput = & node (Get-DownloadModule) file $Partial --stall 12 --deadline $DeadlineSec --attempts 1 $Uri 2>&1
      $NodeCode = $LASTEXITCODE
      $ErrorActionPreference = $PreviousPreference
      if ($NodeCode -ne 0) { throw "下载失败，Node 退出码 ${NodeCode}：$($NodeOutput -join "`n")" }
    }
    Move-Item -LiteralPath $Partial -Destination $Destination -Force
  }
  finally {
    $ErrorActionPreference = $PreviousPreference
    if (Test-Path -LiteralPath $Partial) { Remove-Item -LiteralPath $Partial -Force }
  }
}

# Shared download module: bin/download.cjs, embedded by bin/build-installer-scripts.mjs.
$DownloadModuleSource = @'
'use strict'
// Shared network downloads for the installers and Windows Desktop package management.
// install.ps1 and install.sh embed this file verbatim because they run before any
// code is downloaded: edit it here, then run `node bin/build-installer-scripts.mjs`.
// Keep it dependency-free CommonJS for the standalone installers and Electron.
//
// Timeouts follow one rule: a transfer fails when no bytes arrive for `stallMs`
// (slow but moving downloads keep going); `deadlineMs` is only a generous upper bound.
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { inflateRawSync } = require('node:zlib')

const RUNTIME_PATH = /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|cordis\.patch\.yml|install\.ps1|install\.sh|android\/|bin\/|config\/|presets\/|patches\/|tavern-plugin\/)/
const EXCLUDED_PART = new Set(['.', '..', 'docs', 'tests', '__tests__', 'testsets'])

class DownloadError extends Error {
  constructor(message, { reason, attempts = [], cause } = {}) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'DownloadError'
    this.reason = reason
    this.attempts = attempts
  }
}

function failure(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra })
}

const NETWORK_REASONS = [
  [/^(ENOTFOUND|EAI_AGAIN)$/, '域名解析失败'],
  [/^ECONNREFUSED$/, '连接被拒绝'],
  [/^(ECONNRESET|EPIPE|UND_ERR_SOCKET|UND_ERR_CLOSED)$/, '连接被中断'],
  [/^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT)$/, '连接超时'],
  [/^(ENETUNREACH|EHOSTUNREACH)$/, '网络不可达'],
  [/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/, 'TLS 证书校验失败（可能被代理或安全软件拦截）'],
]

// One short Chinese reason per failure; the underlying error stays in `cause`.
function describeFailure(error) {
  if (!error) return '未知错误'
  if (error.code === 'STALLED' || error.code === 'DEADLINE' || error.code === 'HTTP' || error.code === 'CHECKSUM') return error.message
  if (error.name === 'TimeoutError') return '请求超时'
  if (error.name === 'AbortError') return '请求被中止'
  let current = error
  for (let depth = 0; current && depth < 4; depth++, current = current.cause) {
    const code = String(current.code || '')
    for (const [pattern, reason] of NETWORK_REASONS) if (pattern.test(code)) return `${reason}（${code}）`
  }
  return String(error.cause?.code || error.cause?.message || error.message || error)
}

const duration = ms => ms >= 60000 && ms % 60000 === 0 ? `${ms / 60000} 分钟` : `${Number((ms / 1000).toFixed(1))} 秒`

function hostOf(url) {
  try { return new URL(url).hostname } catch { return String(url) }
}

// Fetch one URL into memory, aborting when no data arrives for `stallMs`.
async function fetchBytes(url, { stallMs = 30000, signal, headers, onData, fetch: request = fetch } = {}) {
  const controller = new AbortController()
  let stalled = false, timer
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; controller.abort() }, stallMs) }
  const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
  let abort
  const canceled = new Promise((_, reject) => {
    abort = () => reject(combined.reason)
    combined.addEventListener('abort', abort, { once: true })
  })
  async function receive() {
    const response = await request(url, { signal: combined, headers, redirect: 'follow' })
    if (combined.aborted) {
      void response.body?.cancel().catch(() => {})
      combined.throwIfAborted()
    }
    if (!response.ok) {
      try { await response.body?.cancel() } catch {}
      throw failure('HTTP', `HTTP ${response.status}`, { status: response.status })
    }
    const total = Number(response.headers?.get?.('content-length')) || 0
    const chunks = []
    let received = 0
    if (response.body) for await (const chunk of response.body) {
      combined.throwIfAborted()
      arm()
      const bytes = Buffer.from(chunk)
      chunks.push(bytes); received += bytes.length
      onData?.(received, total)
    }
    return Buffer.concat(chunks)
  }
  try {
    combined.throwIfAborted()
    arm()
    return await Promise.race([receive(), canceled])
  } catch (error) {
    if (stalled) throw failure('STALLED', `${duration(stallMs)}没有收到数据`, { cause: error })
    throw error
  } finally {
    clearTimeout(timer)
    combined.removeEventListener('abort', abort)
  }
}

// Try `urls` in turn (cycling) until one returns bytes matching `sha256`/`size`.
async function download(urls, options = {}) {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean)
  if (!list.length) throw new TypeError('download() needs at least one URL')
  const { sha256, size, label = path.posix.basename(new URL(list[0]).pathname) || list[0], stallMs = 30000, deadlineMs,
    attempts = Math.max(2, list.length), retryDelayMs = 1000, signal, headers, onProgress, onAttempt, onRetry } = options
  const deadline = deadlineMs ? AbortSignal.timeout(deadlineMs) : undefined
  const limit = [signal, deadline].filter(Boolean)
  const combined = limit.length > 1 ? AbortSignal.any(limit) : limit[0]
  const records = []
  let last
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const url = list[(attempt - 1) % list.length]
    onAttempt?.({ url, host: hostOf(url), attempt, attempts })
    try {
      const bytes = await fetchBytes(url, { stallMs, signal: combined, headers, fetch: options.fetch,
        onData: (received, total) => onProgress?.({ url, host: hostOf(url), received, total, attempt, attempts }) })
      if (size !== undefined && bytes.length !== size) throw failure('CHECKSUM', `文件大小不符（应为 ${size} 字节，实际 ${bytes.length}）`)
      if (sha256 && createHash('sha256').update(bytes).digest('hex') !== String(sha256).toLowerCase()) throw failure('CHECKSUM', 'SHA-256 校验不符')
      return { bytes, url }
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      if (deadline?.aborted) {
        last = failure('DEADLINE', `超过总时长上限 ${duration(deadlineMs)}`, { cause: error })
        records.push({ url, reason: last.message })
        break
      }
      last = error
      const reason = describeFailure(error)
      records.push({ url, reason })
      const willRetry = attempt < attempts
      onRetry?.({ url, host: hostOf(url), attempt, attempts, reason, willRetry, error })
      if (willRetry) {
        try { await delay(retryDelayMs * attempt, undefined, combined ? { signal: combined } : undefined) }
        catch { if (signal?.aborted) throw signal.reason; break }
      }
    }
  }
  const reason = describeFailure(last)
  throw new DownloadError(`${label} 下载失败（已尝试 ${records.length} 次）：${reason}`, { reason, attempts: records, cause: last })
}

// Download to `destination`; only a verified, complete file is ever published there.
async function downloadFile(urls, destination, options = {}) {
  const result = await download(urls, options)
  await fs.mkdir(path.dirname(destination), { recursive: true })
  const partial = `${destination}.download-${process.pid}-${Date.now()}`
  try {
    await fs.writeFile(partial, result.bytes)
    await fs.rename(partial, destination)
  } finally { await fs.rm(partial, { force: true }) }
  return result
}

function runtimeFiles(metadata) {
  if (!/^[0-9a-f]{40}$/i.test(String(metadata?.revision || ''))) throw new Error('运行清单缺少有效提交号')
  const files = (Array.isArray(metadata.files) ? metadata.files : [])
    .map(file => ({ ...file, path: String(file?.path || '') }))
    .filter(file => RUNTIME_PATH.test(file.path) && !file.path.split('/').some(part => EXCLUDED_PART.has(part)))
  for (const file of files) {
    if (file.path.includes('\\') || file.path.includes(':') || file.path.split('/').some(part => !part) || !/^[0-9a-f]{64}$/i.test(String(file.sha256 || ''))) {
      throw new Error(`运行清单包含无效文件：${file.path}`)
    }
  }
  if (!files.length) throw new Error('运行清单没有可下载的运行文件')
  return files
}

// jsDelivr's nodes keep separate caches of the mutable @branch manifest, and a purge is often
// throttled after a release: ask all of them and keep the newest (CI's release sequence).
// raw.githubusercontent.com reads the branch/commit directly and has no such alias cache, so a
// jsDelivr `gh` URL is also asked at its raw equivalent, first, and raw wins when it is reachable.
const JSDELIVR_NODES = ['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net']
const RAW_HOST = 'raw.githubusercontent.com'
const RAW_ORIGIN = `https://${RAW_HOST}`
const UPDATE_SOURCES = new Set(['auto', 'github', 'cdn'])

function normalizeUpdateSource(value = process.env.DSH_TAVERN_UPDATE_SOURCE) {
  const normalized = String(value || '').trim().toLowerCase()
  return UPDATE_SOURCES.has(normalized) ? normalized : 'auto'
}

// <cdn.jsdelivr.net/gh/OWNER/REPO@ref/PATH> -> <raw.githubusercontent.com/OWNER/REPO/ref/PATH>.
// Keep `runtime-archive-<branch>` intact so raw reads the distribution branch manifest published atomically with runtime.zip.
function rawMirror(url) {
  let parsed
  try { parsed = new URL(url) } catch { return null }
  if (parsed.hostname !== JSDELIVR_NODES[0] || !parsed.pathname.startsWith('/gh/')) return null
  const parts = parsed.pathname.slice('/gh/'.length).split('/')
  const owner = parts[0]
  const repoRef = parts[1] || ''
  const at = repoRef.lastIndexOf('@')
  if (!owner || at <= 0) return null
  const repo = repoRef.slice(0, at)
  const ref = repoRef.slice(at + 1)
  const rest = parts.slice(2).join('/')
  if (!repo || !ref || !rest) return null
  return `${RAW_ORIGIN}/${owner}/${repo}/${ref}/${rest}`
}

function distPointerUrl(metadataUrl, override = process.env.DSH_TAVERN_DIST_POINTER_URL) {
  if (override !== undefined && String(override).trim() !== '') {
    const val = String(override).trim()
    return /^(0|false|off|none)$/i.test(val) ? '' : val
  }
  let parsed
  try { parsed = new URL(metadataUrl) } catch { return '' }
  if (parsed.hostname !== JSDELIVR_NODES[0]) return ''
  const match = /^\/gh\/([^/]+)\/([^/@]+)@runtime-archive-main\/dsh-tavern-runtime\.json$/.exec(parsed.pathname)
  if (!match) return ''
  return `https://${match[1]}.github.io/${match[2]}/dist-latest.json`
}

async function fetchDistPointer(pointerUrl, { fetch: request = fetch, signal, timeoutMs = 2500 } = {}) {
  if (!pointerUrl) return null
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const response = await request(pointerUrl, { cache: 'no-store', signal: combined, headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    const data = await response.json()
    const distCommit = String(data?.distCommit || '').trim()
    if (!/^[0-9a-f]{40}$/i.test(distCommit)) return null
    const releaseSequence = Number(data?.releaseSequence)
    return {
      distCommit,
      revision: /^[0-9a-f]{40}$/i.test(String(data?.revision || '')) ? String(data.revision) : '',
      releaseSequence: Number.isSafeInteger(releaseSequence) && releaseSequence > 0 ? releaseSequence : 0,
    }
  } catch {
    return null
  }
}

function pinnedManifestUrls(metadataUrl, distCommit) {
  if (!/^[0-9a-f]{40}$/i.test(String(distCommit || ''))) return []
  let parsed
  try { parsed = new URL(metadataUrl) } catch { return [] }
  const replaced = parsed.pathname.replace(/@[^/]+(\/dsh-tavern-runtime\.json)$/, `@${distCommit}$1`)
  if (replaced === parsed.pathname) return []
  return JSDELIVR_NODES.map(host => {
    const each = new URL(parsed)
    each.hostname = host
    each.pathname = replaced
    return each.href
  })
}

function manifestCandidates(metadataUrl, exact, { updateSource = normalizeUpdateSource(), distCommit = '' } = {}) {
  const url = new URL(metadataUrl)
  if (exact || url.hostname !== JSDELIVR_NODES[0] || !/@[^/]+\/dsh-tavern-runtime\.json$/.test(url.pathname)) return [metadataUrl]
  const raw = rawMirror(metadataUrl)
  if (updateSource === 'github') return raw ? [raw] : [metadataUrl]
  const pinned = pinnedManifestUrls(metadataUrl, distCommit)
  const nodes = JSDELIVR_NODES.map(host => { const each = new URL(url); each.hostname = host; return each.href })
  if (updateSource === 'cdn') return [...pinned, ...nodes]
  return raw ? [raw, ...pinned, ...nodes] : [...pinned, ...nodes]
}
function compareVersions(left, right) {
  const parts = value => String(value || '').split(/[-+]/)[0].split('.').map(part => Number(part) || 0)
  const [a, b] = [parts(left), parts(right)]
  for (let index = 0; index < 3; index++) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0)
  return 0
}
async function readManifest({ metadataUrl, exact, minVersion, targetCommit = '', minSequence = 0, stallMs = 30000, attempts = 2, fetch: request, status = () => {}, updateSource = normalizeUpdateSource(), pointerUrl } = {}) {
  const source = normalizeUpdateSource(updateSource)
  let distCommit = ''
  if (!exact && source !== 'github') {
    const resolvedPointerUrl = pointerUrl !== undefined ? pointerUrl : distPointerUrl(metadataUrl)
    if (resolvedPointerUrl) {
      const pointer = await fetchDistPointer(resolvedPointerUrl, { fetch: request || fetch })
      if (pointer?.distCommit) distCommit = pointer.distCommit
    }
  }
  const urls = manifestCandidates(metadataUrl, exact, { updateSource: source, distCommit })
  const controller = new AbortController()
  const requests = urls.map(async url => {
    // raw 在受限网络里可能完全不通：auto 模式下给它更短的等待，别让主源拖慢整次安装；
    // github 模式下只走 raw，给足超时和重试，失败时给出明确提示。
    const rawHost = hostOf(url) === RAW_HOST
    const { bytes } = await download([url], { label: '运行清单',
      stallMs: Math.min(stallMs, rawHost && source !== 'github' ? 4000 : 15000),
      attempts: rawHost && source !== 'github' ? 1 : attempts, signal: controller.signal, fetch: request,
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } })
    const metadata = JSON.parse(bytes.toString('utf8'))
    runtimeFiles(metadata)
    return { url, metadata }
  })
  if (targetCommit) {
    // The requested revision already fixes the result. A stalled mirror cannot
    // offer a newer eligible manifest, so release the others as soon as it arrives.
    try {
      const metadata = await Promise.any(requests.map(async pending => {
        const { metadata } = await pending
        if (metadata.revision.toLowerCase() !== targetCommit.toLowerCase()) throw new Error('运行清单版本不同')
        assertManifestVersion(metadata, minVersion)
        return metadata
      }))
      controller.abort()
      return metadata
    } catch (error) {
      const stale = error.errors.find(reason => reason.code === 'DSH_TAVERN_CDN_STALE')
      if (stale) throw stale
    }
  }
  const results = await Promise.allSettled(requests)
  const found = results.filter(result => result.status === 'fulfilled').map(result => result.value)
  if (!found.length) {
    if (source === 'github') {
      throw new Error(`GitHub 直连获取运行清单失败（${describeFailure(results[0].reason)}）。请检查网络或代理设置，或在更新源中切换为「自动」或「CDN 加速」。`, { cause: results[0].reason })
    }
    throw results[0].reason
  }
  const sequence = item => Number(item.metadata.releaseSequence) || 0
  const best = found.reduce((newest, item) => sequence(item) > sequence(newest) ? item : newest)
  const minSeq = Number(minSequence) || 0
  if (targetCommit) {
    // If CI published an even newer build after the user clicked "Check for updates",
    // advance cleanly instead of failing with a stale target commit error.
    if (minSeq > 0 && sequence(best) > minSeq) {
      assertManifestVersion(best.metadata, minVersion)
      status(`已发布更新版本（${best.metadata.revision.slice(0, 12)}），直接使用最新版`)
      return best.metadata
    }
    throw new Error(`运行清单不再提供目标提交 ${targetCommit.slice(0, 12)}，请重新检查更新。`)
  }
  if (minSeq > 0 && sequence(best) > 0 && sequence(best) < minSeq) {
    throw Object.assign(new Error(`运行清单缓存滞后（当前序号 ${sequence(best)}，需要至少 ${minSeq}），请稍后重试。`), { code: 'DSH_TAVERN_CDN_STALE' })
  }
  if (found.length > 1 && found.some(item => item.metadata.revision !== best.metadata.revision)) status(`下载源各节点版本不一，使用最新的 ${hostOf(best.url)}（v${best.metadata.version || '?'}）`)
  assertManifestVersion(best.metadata, minVersion)
  return best.metadata
}

function assertManifestVersion(metadata, minVersion) {
  // Never install code older than this installer: a stale CDN would hand back a release built for another host.
  if (minVersion && compareVersions(metadata.version, minVersion) < 0) {
    throw Object.assign(new Error(`运行清单还没更新到 v${minVersion}，当前只有 v${metadata.version || '未知'}。请稍后重试。`), { code: 'DSH_TAVERN_CDN_STALE' })
  }
}

async function verifyPublishedRuntime(directory, metadata) {
  for (const file of runtimeFiles(metadata)) {
    const content = await fs.readFile(path.join(directory, ...file.path.split('/')))
    if (content.length !== file.size || createHash('sha256').update(content).digest('hex') !== file.sha256.toLowerCase()) {
      throw new Error(`安装文件与发布清单不一致：${file.path}`)
    }
  }
  await fs.writeFile(path.join(directory, 'dsh-tavern-runtime.json'), `${JSON.stringify(metadata, null, 2)}\n`)
}

// The files of a zip (stored or deflated, no ZIP64): the runtime archive CI publishes holds well
// under 65535 entries and 4 GB.
function unzipEntries(buffer) {
  let end = -1
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65557); at--) if (buffer.readUInt32LE(at) === 0x06054b50) { end = at; break }
  if (end < 0) throw failure('ARCHIVE', '压缩包结构损坏（找不到目录）')
  const count = buffer.readUInt16LE(end + 10), offset = buffer.readUInt32LE(end + 16)
  const entries = new Map()
  let at = offset
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50) throw failure('ARCHIVE', '压缩包目录损坏')
    const method = buffer.readUInt16LE(at + 10), compressed = buffer.readUInt32LE(at + 20), size = buffer.readUInt32LE(at + 24)
    const nameLength = buffer.readUInt16LE(at + 28), local = buffer.readUInt32LE(at + 42)
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
    if (name.endsWith('/')) continue
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw failure('ARCHIVE', `压缩包内容损坏：${name}`)
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const data = buffer.subarray(start, start + compressed)
    const bytes = method === 0 ? data : method === 8 ? inflateRawSync(data) : null
    if (!bytes || bytes.length !== size) throw failure('ARCHIVE', `压缩包内容损坏：${name}`)
    entries.set(name, bytes)
  }
  return entries
}

// CI publishes the manifest's files as one zip at a pinned commit; one request instead of hundreds.
function runtimeArchive(metadata) {
  const archive = metadata?.archive
  if (!archive || !/^[0-9a-f]{40}$/i.test(String(archive.commit || '')) || !/^[0-9a-f]{64}$/i.test(String(archive.sha256 || ''))
    || !/^[A-Za-z0-9._-]+\.zip$/.test(String(archive.path || '')) || !Number.isSafeInteger(archive.size) || archive.size <= 0) return null
  return archive
}

// Every jsDelivr node, starting with the one the installer named, for the immutable archive URL.
function archiveUrls(rootUrl, archive, { updateSource = normalizeUpdateSource() } = {}) {
  const first = new URL(`${rootUrl}@${archive.commit}/${archive.path}`)
  const raw = rawMirror(first.href)
  if (updateSource === 'github') return raw ? [raw] : []
  if (!JSDELIVR_NODES.includes(first.hostname)) return raw ? [first.href, raw] : [first.href]
  const urls = [first.hostname, ...JSDELIVR_NODES.filter(host => host !== first.hostname)].map(host => { const each = new URL(first); each.hostname = host; return each.href })
  // 孤儿归档提交可能还没被 CDN 抓到；raw 按提交直读，放在最后兜底。
  if (raw) urls.push(raw)
  return urls
}

async function probeArchives(metadata, rootUrl, githubUrl, { fetch: request = fetch, timeoutMs = 5000, updateSource = normalizeUpdateSource() } = {}) {
  const source = normalizeUpdateSource(updateSource)
  const controller = new AbortController()
  const zipMagic = Buffer.from([0x50, 0x4b, 0x03, 0x04])
  async function transfersBytes(url, magic) {
    const response = await request(url, { signal: controller.signal, headers: { Range: 'bytes=0-4095' } })
    let reader
    try {
      if (!response.ok || !response.body) throw failure('HTTP', `HTTP ${response.status}`)
      reader = response.body.getReader()
      let prefix = Buffer.alloc(0)
      while (prefix.length < magic.length) {
        const { done, value } = await reader.read()
        if (done) throw failure('ARCHIVE', '压缩包响应不完整')
        prefix = Buffer.concat([prefix, value.subarray(0, magic.length - prefix.length)])
      }
      if (!prefix.equals(magic)) throw failure('ARCHIVE', '响应不是预期的压缩包')
      return url
    } finally {
      void (reader ? reader.cancel() : response.body?.cancel())?.catch(() => {})
    }
  }
  const githubMagic = /\/zip\/|\.zip$/i.test(new URL(githubUrl).pathname) ? zipMagic : Buffer.from([0x1f, 0x8b])
  let fallback = 'git'
  const github = transfersBytes(githubUrl, githubMagic).then(() => { fallback = 'github' }, () => {})
  const archive = source === 'github' ? null : runtimeArchive(metadata)
  const cdn = archive && Promise.any(archiveUrls(rootUrl, archive, { updateSource: source }).map(url => transfersBytes(url, zipMagic))).catch(() => undefined)
  let timer
  const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), timeoutMs) })
  try {
    const selected = source === 'github'
      ? github.then(() => fallback)
      : Promise.resolve(cdn).then(url => url || github.then(() => fallback))
    return await Promise.race([selected, deadline])
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

// Git's lazy blob fetch can outlive its parent subprocess and does not always
// honor the outer Git command's HTTP timeout. Stop the whole tree before fallback.
async function runGit(command, args, timeoutMs) {
  const windows = process.platform === 'win32'
  if (windows && /\.(?:bat|cmd)$/i.test(command)) {
    const quote = value => "'" + value.replaceAll("'", "''") + "'"
    const script = `& ${[command, ...args].map(quote).join(' ')}\nexit $LASTEXITCODE`
    command = 'powershell.exe'
    args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
  }
  const child = spawn(command, args, { detached: !windows, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    if (!child.pid) return
    if (windows) {
      try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 }) }
      catch { child.kill() }
    } else {
      try { process.kill(-child.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') child.kill() }
    }
  }, timeoutMs)
  try {
    const status = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', code => resolve(code))
    })
    if (!timedOut) return status ?? 1
    console.error(`Git 步骤超过 ${duration(timeoutMs)}，正在切换下载方式。`)
    return 124
  } finally { clearTimeout(timer) }
}

// Desktop bootstraps try incremental first, then retain their own source fallbacks.
// Other installers can use auto to let this module also handle those fallbacks.
async function downloadRuntime({ manifest: preloadedManifest, metadataUrl, rootUrl, destination, installed, concurrency = 16, stallMs = 30000,
  budgetMs = 300000, attempts = 2, status = () => {}, fetch: request, targetCommit = '', minVersion = '', exactManifest = false,
  mode = 'full', archiveUrl, updateSource = normalizeUpdateSource() } = {}) {
  if (!['full', 'incremental', 'auto', 'archive'].includes(mode)) throw new Error(`未知的运行文件下载模式：${mode}`)
  const source = normalizeUpdateSource(updateSource)
  const metadata = preloadedManifest || await readManifest({ metadataUrl, exact: exactManifest, minVersion, targetCommit, stallMs, attempts, fetch: request, status, updateSource: source })
  const files = runtimeFiles(metadata)
  // The @main manifest can lag (CDN cache, or CI not yet published). When the app
  // asked for a specific commit, refuse a different one rather than silently
  // installing an older build; the caller falls back to another source.
  const target = String(targetCommit || '').trim().toLowerCase()
  const minSeq = Number(process.env.DSH_TAVERN_MIN_RELEASE_SEQUENCE || 0) || 0
  const advancedBeyondChecked = minSeq > 0 && Number(metadata.releaseSequence) > minSeq
  if (/^[0-9a-f]{40}$/.test(target) && String(metadata.revision).toLowerCase() !== target && !advancedBeyondChecked) {
    throw new Error(`jsDelivr 运行清单（${String(metadata.revision).slice(0, 12)}）与目标版本（${target.slice(0, 12)}）不一致，可能尚未同步`)
  }
  const budget = AbortSignal.timeout(budgetMs)
  const write = runtimeWriter(destination, metadata.executables)
  const options = { files, revision: metadata.revision, rootUrl, installed, concurrency, stallMs, attempts, status, fetch: request, write, updateSource: source }
  try {
    if (mode === 'archive') {
      const archive = runtimeArchive(metadata)
      if (!archive || !archiveUrls(rootUrl, archive, { updateSource: source }).includes(archiveUrl)) throw new Error('缺少可用的发布压缩包地址。')
      await extractRuntimeArchive({ ...options, archive, archiveUrl, signal: budget })
    } else {
      await retrieveRuntimeFiles(options, { metadata, mode, budget })
    }
    budget.throwIfAborted()
  } catch (error) {
    if (budget.aborted) throw new Error(`下载超过 ${duration(budgetMs)}，将切换备用方案`, { cause: error })
    throw error
  }
  await fs.writeFile(path.join(destination, 'dsh-tavern-runtime.json'), `${JSON.stringify(metadata, null, 2)}\n`)
  return metadata
}

function runtimeWriter(destination, executableFiles) {
  const executables = new Set(Array.isArray(executableFiles) ? executableFiles : [])
  const directories = new Map()
  return async (file, content) => {
    const target = path.join(destination, ...file.split('/'))
    const directory = path.dirname(target)
    if (!directories.has(directory)) directories.set(directory, fs.mkdir(directory, { recursive: true }))
    await directories.get(directory)
    await fs.writeFile(target, content, { mode: executables.has(file) ? 0o755 : 0o644 })
  }
}

function assertIncrementalSize(count, bytes) {
  if (count > 64 || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 4 * 1024 * 1024) {
    throw new Error('需要下载的运行文件较多，改用完整下载。')
  }
}

async function checkInstalledManifest(installed, files) {
  let previous
  try { previous = JSON.parse(await fs.readFile(path.join(installed, 'dsh-tavern-runtime.json'), 'utf8')) } catch { return }
  if (!Array.isArray(previous?.files)) return
  const hashes = new Map(previous.files.map(file => [file?.path, file?.sha256]))
  const changed = files.filter(file => hashes.get(file.path) !== file.sha256)
  // A hint to skip large upgrades. Reused bytes are always hashed before writing.
  assertIncrementalSize(changed.length, changed.reduce((total, file) => total + file.size, 0))
}

async function retrieveRuntimeFiles(options, { metadata, mode, budget }) {
  const { installed, files, stallMs, status } = options
  // Legacy manifests never recorded executable bits. Git/tar preserves them.
  const incrementalSupported = installed && (process.platform === 'win32' || Array.isArray(metadata.executables))
  if (mode === 'incremental' && !incrementalSupported) throw new Error('缺少本地安装或发布清单未记录执行权限，改用完整下载。')
  if (mode !== 'full' && incrementalSupported) {
    try {
      const signal = AbortSignal.any([budget, AbortSignal.timeout(45000)])
      await checkInstalledManifest(installed, files)
      await downloadRuntimeFiles({ ...options, stallMs: Math.min(stallMs, 8000), signal, incremental: true })
      signal.throwIfAborted()
      return
    } catch (error) {
      if (mode === 'incremental' || budget.aborted) throw error
      status(`增量取源未完成（${describeFailure(error)}），改用完整下载…`)
    }
  }
  const archive = runtimeArchive(metadata)
  if (archive) {
    try {
      await extractRuntimeArchive({ ...options, archive, signal: budget })
      return
    } catch (error) {
      if (budget.aborted) throw error
      status(`代码压缩包不可用（${describeFailure(error)}），改为逐个文件下载…`)
    }
  }
  await downloadRuntimeFiles({ ...options, signal: budget })
}

function fileMirrors(url, incremental, { updateSource = normalizeUpdateSource() } = {}) {
  let parsed
  try { parsed = new URL(url) } catch { return [url] }
  const raw = rawMirror(url)
  if (updateSource === 'github') return raw ? [raw] : [url]
  if (!JSDELIVR_NODES.includes(parsed.hostname)) return raw ? (updateSource === 'cdn' ? [url, raw] : [raw, url]) : [url]
  const cdnNodes = [parsed.hostname, ...JSDELIVR_NODES.filter(host => host !== parsed.hostname)].map(host => {
    const each = new URL(parsed)
    each.hostname = host
    return each.href
  })
  if (updateSource === 'cdn') return [...cdnNodes, raw].filter(Boolean)
  return (incremental ? [raw, ...cdnNodes] : [raw, ...cdnNodes]).filter(Boolean)
}

async function downloadRuntimeFiles({ files, revision, rootUrl, installed, concurrency, stallMs, attempts, status, fetch: request, write, signal: budget, incremental = false, updateSource = normalizeUpdateSource() }) {
  const source = hostOf(rootUrl)
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, budget])
  let next = 0, done = 0, reused = 0, received = 0, reportedAt = 0
  let requestedFiles = 0, requestedBytes = 0
  // Remember failing/working mirrors across files so a blocked host only slows down once.
  const hostFailures = new Map()
  const hostSuccesses = new Map()
  const rankMirrors = list => {
    if (list.length <= 1) return list
    return list.map((href, index) => ({ href, index, host: hostOf(href) }))
      .sort((a, b) => {
        const scoreA = (hostFailures.get(a.host) || 0) - (hostSuccesses.get(a.host) || 0)
        const scoreB = (hostFailures.get(b.host) || 0) - (hostSuccesses.get(b.host) || 0)
        return scoreA !== scoreB ? scoreA - scoreB : a.index - b.index
      })
      .map(entry => entry.href)
  }
  // A progress line every five seconds at most: the Windows installer appends each line to its log
  // and echoes it, and a pipe it reads slower than we write stalls this process (and the download).
  const report = (force = false) => {
    const now = Date.now()
    if (!force && now - reportedAt < 5000) return
    reportedAt = now
    status(`下载代码（${incremental ? '增量' : source}）：${done}/${files.length} 文件，复用 ${reused}，已下载 ${(received / 1048576).toFixed(1)} MB`)
  }
  report(true)
  const worker = async () => {
    while (next < files.length) {
      signal.throwIfAborted()
      const file = files[next++]
      const parts = file.path.split('/')
      let content
      if (installed) {
        try {
          const local = await fs.readFile(path.join(installed, ...parts))
          if (createHash('sha256').update(local).digest('hex') === file.sha256.toLowerCase()) { content = local; reused++ }
        } catch {}
      }
      if (!content) {
        if (incremental) {
          requestedFiles++
          requestedBytes += Number.isSafeInteger(file.size) && file.size >= 0 ? file.size : NaN
          assertIncrementalSize(requestedFiles, requestedBytes)
        }
        const url = `${rootUrl}@${revision}/${parts.map(encodeURIComponent).join('/')}`
        const mirrors = rankMirrors(fileMirrors(url, incremental, { updateSource }))
        const result = await download(mirrors, { label: file.path, sha256: file.sha256, size: incremental ? file.size : undefined,
          stallMs, attempts: Math.max(attempts, mirrors.length), signal, fetch: request,
          onRetry: ({ host, attempt, attempts: total, reason, willRetry }) => {
            hostFailures.set(host, (hostFailures.get(host) || 0) + 1)
            status(`下载失败（${host}）：${file.path}，${reason}；尝试 ${attempt}/${total}${willRetry ? '，正在重试' : '，将切换备用方案'}。`)
          },
        })
        const okHost = hostOf(result.url)
        hostSuccesses.set(okHost, (hostSuccesses.get(okHost) || 0) + 1)
        content = result.bytes
        received += content.length
      }
      signal.throwIfAborted()
      await write(file.path, content)
      done++
      report()
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, files.length) }, worker)
  try {
    await Promise.all(workers)
    report(true)
  } catch (error) {
    controller.abort()
    await Promise.allSettled(workers)
    throw error
  }
}

// One zip, verified as a whole and then file by file against the manifest, before anything is written.
async function extractRuntimeArchive({ archive, files, rootUrl, archiveUrl, stallMs, signal, fetch: request, status, write, updateSource = normalizeUpdateSource() }) {
  const allUrls = archiveUrls(rootUrl, archive, { updateSource })
  if (!allUrls.length) throw failure('ARCHIVE', '当前更新源模式没有可用的压缩包地址')
  const urls = archiveUrl ? [archiveUrl, ...allUrls.filter(candidate => candidate !== archiveUrl)] : allUrls
  let reportedAt = 0
  const megabytes = bytes => (bytes / 1048576).toFixed(1)
  status(`下载代码压缩包（${hostOf(urls[0])}）：0/${megabytes(archive.size)} MB`)
  const { bytes, url } = await download(urls, { label: '代码压缩包', sha256: archive.sha256, size: archive.size, stallMs, signal, fetch: request,
    ...(archiveUrl && { attempts: urls.length }),
    onRetry: ({ host, attempt, attempts: total, reason, willRetry }) => {
      if (willRetry) status(`压缩包下载失败（${host}）：${reason}；正在切换备用节点（${attempt}/${total}）…`)
    },
    onProgress: ({ host, received }) => {
      const now = Date.now()
      if (now - reportedAt < 5000) return
      reportedAt = now
      status(`下载代码压缩包（${host}）：${megabytes(received)}/${megabytes(archive.size)} MB`)
    } })
  status(`下载代码压缩包（${hostOf(url)}）：${megabytes(archive.size)}/${megabytes(archive.size)} MB，正在解压 ${files.length} 个文件…`)
  const entries = unzipEntries(bytes)
  const verified = files.map(file => {
    const content = entries.get(file.path)
    if (!content || createHash('sha256').update(content).digest('hex') !== file.sha256.toLowerCase()) throw failure('ARCHIVE', `压缩包与运行清单不一致：${file.path}`)
    return { file, content }
  })
  for (const { file, content } of verified) {
    signal.throwIfAborted()
    await write(file.path, content)
  }
  status(`代码已就绪：${files.length} 个文件`)
}

async function readOfflineArchive(archivePath) {
  const bytes = await fs.readFile(archivePath)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw failure('OFFLINE_ARCHIVE', '文件不是有效的 ZIP 离线安装包（请从 GitHub Release 下载 dsh-tavern-vX.Y.Z-offline.zip）。')
  }
  const entries = unzipEntries(bytes)
  const manifestBytes = entries.get('dsh-tavern-runtime.json')
  if (!manifestBytes) {
    const names = [...entries.keys()]
    const roots = new Set(names.map(name => name.split('/')[0]))
    if (names.length > 0 && roots.size === 1 && names.every(name => name.includes('/'))) {
      throw failure('OFFLINE_SOURCE_ZIP', '这不是酒馆离线升级包（检测到 GitHub 自动生成的源码压缩包）。请从 Release 资产列表下载 dsh-tavern-vX.Y.Z-offline.zip。')
    }
    throw failure('OFFLINE_ARCHIVE', '离线安装包缺少 dsh-tavern-runtime.json 运行清单，请确认下载的是官方发布的离线升级包。')
  }
  let metadata
  try { metadata = JSON.parse(manifestBytes.toString('utf8')) }
  catch { throw failure('OFFLINE_ARCHIVE', '离线安装包内的 dsh-tavern-runtime.json 格式损坏。') }
  if (metadata?.schemaVersion !== 2) {
    throw failure('OFFLINE_ARCHIVE', `不支持的离线安装包清单版本（schemaVersion=${String(metadata?.schemaVersion ?? '未知')}）。`)
  }
  if (!/^[0-9a-f]{40}$/i.test(String(metadata?.revision || ''))) {
    throw failure('OFFLINE_ARCHIVE', '离线安装包运行清单缺少有效的提交号。')
  }
  if (!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(String(metadata?.version || ''))) {
    throw failure('OFFLINE_ARCHIVE', '离线安装包运行清单缺少有效的版本号。')
  }
  const files = runtimeFiles(metadata)
  for (const name of entries.keys()) {
    if (name === 'dsh-tavern-runtime.json') continue
    if (name.includes('\\') || name.startsWith('/') || name.split('/').some(part => EXCLUDED_PART.has(part)) || !RUNTIME_PATH.test(name)) {
      throw failure('OFFLINE_ARCHIVE', `离线安装包包含不允许的路径：${name}`)
    }
  }
  const verified = files.map(file => {
    const content = entries.get(file.path)
    if (!content || content.length !== file.size || createHash('sha256').update(content).digest('hex') !== file.sha256.toLowerCase()) {
      throw failure('OFFLINE_CHECKSUM', `离线安装包文件校验失败（可能已损坏或被篡改）：${file.path}`)
    }
    return { file, content }
  })
  let compatibility = null
  const compatBytes = entries.get('config/dsh-compatibility.json')
  if (compatBytes) {
    try { compatibility = JSON.parse(compatBytes.toString('utf8')) } catch {}
  }
  const releaseSequence = Number(metadata?.releaseSequence)
  return {
    metadata: {
      schemaVersion: 2,
      revision: metadata.revision,
      ...(Number.isSafeInteger(releaseSequence) && releaseSequence > 0 ? { releaseSequence } : {}),
      version: metadata.version,
      files: metadata.files,
      ...(Array.isArray(metadata.executables) ? { executables: metadata.executables } : {}),
    },
    files,
    verified,
    entries,
    compatibility,
  }
}

async function inspectOfflineArchive(archivePath) {
  const { metadata, files, entries, compatibility } = await readOfflineArchive(archivePath)
  return {
    version: metadata.version,
    revision: metadata.revision,
    releaseSequence: metadata.releaseSequence ?? null,
    fileCount: files.length,
    compatibility,
    entries,
    metadata,
  }
}

async function extractOfflineArchive(archivePath, manifestOutPath, destination, { status = () => {} } = {}) {
  status('离线安装：正在校验离线安装包完整性…')
  const { metadata, files, verified } = await readOfflineArchive(archivePath)
  status(`离线安装：正在解压 v${metadata.version}（${files.length} 个文件）…`)
  const write = runtimeWriter(destination, metadata.executables)
  for (const { file, content } of verified) {
    await write(file.path, content)
  }
  const serialized = `${JSON.stringify(metadata, null, 2)}\n`
  await fs.writeFile(path.join(destination, 'dsh-tavern-runtime.json'), serialized)
  if (manifestOutPath) {
    await fs.mkdir(path.dirname(manifestOutPath), { recursive: true })
    await fs.writeFile(manifestOutPath, serialized)
  }
  status(`离线代码已就绪：v${metadata.version}（${metadata.revision.slice(0, 12)}）`)
  return metadata
}

const PROXY_KEYS = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY']
const INTERNET_SETTINGS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const envValue = (env, name) => Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1]

function readInternetSettings() {
  const output = execFileSync('reg', ['query', INTERNET_SETTINGS], { encoding: 'utf8', windowsHide: true, timeout: 10000 })
  const values = {}
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(\S+)\s+REG_\w+\s+(.*?)\s*$/.exec(line)
    if (match) values[match[1]] = match[2]
  }
  return values
}

const validProxyHost = value => /^[A-Za-z0-9._-]+$/.test(String(value || ''))
const validProxyPort = value => /^\d{1,5}$/.test(String(value || '')) && Number(value) > 0 && Number(value) < 65536
const unquoteProxy = value => String(value ?? '').trim().replace(/^'(.*)'$/s, '$1')

function readMacProxySettings() {
  const output = execFileSync('scutil', ['--proxy'], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] })
  const settings = Object.fromEntries([...output.matchAll(/^\s+(\w+)\s*:\s*([^\r\n{}]+)$/gm)].map(match => [match[1], match[2].trim()]))
  const address = scheme => Number(settings[`${scheme}Enable`]) === 1 && validProxyHost(settings[`${scheme}Proxy`]) && validProxyPort(settings[`${scheme}Port`])
    ? `${settings[`${scheme}Proxy`]}:${settings[`${scheme}Port`]}` : ''
  const http = address('HTTP')
  const https = address('HTTPS') || http
  if (http || https) {
    const exceptions = output.match(/ExceptionsList\s*:\s*<array>\s*\{([^}]+)\}/)?.[1] || ''
    const bypass = [...exceptions.matchAll(/^\s*\d+\s*:\s*(\S+)/gm)].map(match => match[1])
      .filter(item => !item.includes('/') && !item.slice(1).includes('*')).map(item => item.replace(/^\*/, ''))
    return { http, https, bypass, source: 'system' }
  }
  if (Number(settings.ProxyAutoConfigEnable) === 1 || Number(settings.ProxyAutoDiscoveryEnable) === 1) return { source: 'pac', summary: '系统代理使用 PAC 自动配置脚本，安装程序无法读取；如下载失败，请在代理软件中开启 TUN 模式或设置 HTTPS_PROXY' }
  if (Number(settings.SOCKSEnable) === 1) return { source: 'unsupported', summary: '系统代理只提供 SOCKS，安装程序无法使用；请在代理软件中开启 HTTP 代理或 TUN 模式' }
  return null
}

function readGnomeProxySettings() {
  const run = args => unquoteProxy(execFileSync('gsettings', args, { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }))
  if (run(['get', 'org.gnome.system.proxy', 'mode']) !== 'manual') return null
  const host = run(['get', 'org.gnome.system.proxy.https', 'host'])
  const port = run(['get', 'org.gnome.system.proxy.https', 'port'])
  if (!validProxyHost(host) || !validProxyPort(port)) return null
  return { http: `${host}:${port}`, https: `${host}:${port}`, bypass: [], source: 'system' }
}

function proxyUrl(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`
}

// OS "system proxy" (WinINET / macOS scutil / GNOME) is invisible to Node fetch, curl, git and pnpm,
// which only read HTTP(S)_PROXY. Translate it into those variables when none is set.
// Returns the variables to add plus a display summary without credentials.
function proxyEnvironment(env = process.env, { platform = process.platform, readSettings = readInternetSettings, readMacProxy, readGnomeProxy } = {}) {
  const added = {}
  const useEnvProxy = () => { if (envValue(env, 'NODE_USE_ENV_PROXY') === undefined) added.NODE_USE_ENV_PROXY = '1' }
  if (PROXY_KEYS.some(key => envValue(env, key))) {
    useEnvProxy()
    return { added, source: 'environment' }
  }
  if (platform === 'darwin' || platform === 'linux') {
    const reader = platform === 'darwin'
      ? (readMacProxy || (readSettings === readInternetSettings ? readMacProxySettings : null))
      : (readGnomeProxy || (readSettings === readInternetSettings ? readGnomeProxySettings : null))
    if (!reader) return { added, source: null }
    let detected
    try { detected = reader() } catch { return { added, source: null } }
    if (!detected) return { added, source: null }
    if (detected.source === 'unsupported' || detected.source === 'pac') return { added, source: detected.source, summary: detected.summary }
    if (detected.http) added.HTTP_PROXY = proxyUrl(detected.http)
    if (detected.https) added.HTTPS_PROXY = proxyUrl(detected.https)
    if (envValue(env, 'NO_PROXY') === undefined) {
      added.NO_PROXY = [...new Set(['localhost', '127.0.0.1', '::1', ...(detected.bypass || [])])].join(',')
    }
    useEnvProxy()
    return { added, source: 'system', summary: new URL(added.HTTPS_PROXY || added.HTTP_PROXY).host }
  }
  if (platform !== 'win32') return { added, source: null }
  let settings
  try { settings = readSettings() } catch { return { added, source: null } }
  if (Number(settings.ProxyEnable) === 1 && settings.ProxyServer) {
    const entries = {}
    for (const part of settings.ProxyServer.split(';').map(item => item.trim()).filter(Boolean)) {
      const [scheme, address] = part.includes('=') ? part.split('=', 2) : ['*', part]
      entries[scheme.toLowerCase()] = address
    }
    const http = entries.http || entries['*']
    const https = entries.https || http
    if (http || https) {
      if (http) added.HTTP_PROXY = proxyUrl(http)
      if (https) added.HTTPS_PROXY = proxyUrl(https)
      if (envValue(env, 'NO_PROXY') === undefined) {
        const bypass = String(settings.ProxyOverride || '').split(';').map(item => item.trim())
          .filter(item => item && item !== '<local>' && !item.slice(1).includes('*'))
          .map(item => item.replace(/^\*/, ''))
        added.NO_PROXY = [...new Set(['localhost', '127.0.0.1', '::1', ...bypass])].join(',')
      }
      useEnvProxy()
      return { added, source: 'system', summary: new URL(added.HTTPS_PROXY || added.HTTP_PROXY).host }
    }
    if (entries.socks) return { added, source: 'unsupported', summary: '系统代理只提供 SOCKS，安装程序无法使用；请在代理软件中开启 HTTP 代理或 TUN 模式' }
  }
  if (settings.AutoConfigURL) return { added, source: 'pac', summary: '系统代理使用 PAC 自动配置脚本，安装程序无法读取；如下载失败，请在代理软件中开启 TUN 模式或设置 HTTPS_PROXY' }
  return { added, source: null }
}

// Apply proxyEnvironment() to `env` and, when env is this process's environment,
// to this process's own fetch (Node >= 24.5 can switch the global proxy at runtime).
function applyProxyEnvironment(env = process.env, options) {
  const result = proxyEnvironment(env, options)
  Object.assign(env, result.added)
  if (result.added.HTTPS_PROXY || result.added.HTTP_PROXY) {
    try { require('node:http').setGlobalProxyFromEnv?.(env) } catch {}
  }
  return result
}

function parseOptions(args) {
  const options = {}, rest = []
  for (let index = 0; index < args.length; index++) {
    const match = /^--([a-z0-9-]+)$/.exec(args[index])
    if (match) options[match[1]] = args[++index]
    else rest.push(args[index])
  }
  return { options, rest }
}

const seconds = (value, fallback) => (value === undefined ? fallback : Number(value) * 1000)

// CLI used by the installer scripts:
//   node download.cjs file <destination> [--sha256 H] [--stall S] [--deadline S] [--attempts N] <url>...
//   node download.cjs manifest <metadata-url> <destination> [--min-version V]
//   node download.cjs verify-runtime <manifest-file> <source-directory>
//   node download.cjs restore-executables <manifest-file> <installed-directory>
//   node download.cjs probe-archives <manifest-file> <root-url> <github-archive-url>
//   node download.cjs run-git <timeout-ms> <git-command> [arguments...]
//   node download.cjs runtime <metadata-url> <root-url> <destination> [<installed-dir>] [--stall S] [--budget S] [--min-version V] [--mode full|incremental|auto|archive] [--archive-url URL]
//     (DSH_TAVERN_CDN_METADATA_URL set: that manifest only, no other jsDelivr nodes)
//   node download.cjs proxy-env   prints KEY=VALUE lines to add (Windows system proxy)
async function main(argv) {
  const [command, ...args] = argv
  if (command === 'run-git') {
    const [timeout, executable, ...gitArgs] = args
    process.exitCode = await runGit(executable, gitArgs, Number(timeout))
    return
  }
  const { options, rest } = parseOptions(args)
  const status = message => console.log(`DSH_STATUS ${message}`)
  if (command === 'file') {
    const [destination, ...urls] = rest
    if (!destination || !urls.length) throw new Error('用法：download.cjs file <目标文件> <URL>...')
    await downloadFile(urls, destination, { sha256: options.sha256, stallMs: seconds(options.stall, 30000),
      deadlineMs: seconds(options.deadline, undefined), attempts: options.attempts ? Number(options.attempts) : undefined })
    return
  }
  if (command === 'manifest') {
    const [metadataUrl, destination] = rest
    if (!metadataUrl || !destination) throw new Error('用法：download.cjs manifest <清单 URL> <目标文件>')
    const targetCommit = process.env.DSH_TAVERN_TARGET_COMMIT || ''
    const minSequence = Number(options['min-sequence'] || process.env.DSH_TAVERN_MIN_RELEASE_SEQUENCE || 0) || 0
    const updateSource = normalizeUpdateSource(options.source)
    const checkedFile = targetCommit && process.env.DSH_TAVERN_INSTALL_MANIFEST
    const manifest = checkedFile ? JSON.parse(await fs.readFile(checkedFile, 'utf8')) : await readManifest({ metadataUrl, targetCommit,
      minSequence, minVersion: options['min-version'], exact: Boolean(process.env.DSH_TAVERN_CDN_METADATA_URL), status, updateSource })
    if (checkedFile) {
      runtimeFiles(manifest)
      if (manifest.revision.toLowerCase() !== targetCommit.toLowerCase()) throw new Error('已检查的运行清单与目标提交不符，请重新检查更新。')
      assertManifestVersion(manifest, options['min-version'])
    }
    await fs.writeFile(destination, JSON.stringify(manifest))
    return
  }
  if (command === 'verify-runtime') {
    const [manifestFile, directory] = rest
    await verifyPublishedRuntime(directory, JSON.parse(await fs.readFile(manifestFile, 'utf8')))
    return
  }
  if (command === 'restore-executables') {
    const [manifestFile, directory] = rest
    const metadata = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
    if (!Array.isArray(metadata.executables)) return
    const executables = new Set(metadata.executables)
    for (const { path: file } of runtimeFiles(metadata)) {
      if (!executables.has(file)) continue
      const target = path.join(directory, ...file.split('/'))
      const info = await fs.lstat(target)
      if (info.isFile() && !(info.mode & 0o100)) await fs.chmod(target, info.mode | 0o100)
    }
    return
  }
  if (command === 'probe-archives') {
    const [manifestFile, rootUrl, githubUrl] = rest
    const metadata = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
    console.log(await probeArchives(metadata, rootUrl.replace(/\/+$/, ''), githubUrl, { updateSource: normalizeUpdateSource(options.source) }))
    return
  }
  if (command === 'runtime') {
    const [metadataUrl, rootUrl, destination, installed] = rest
    if (!metadataUrl || !rootUrl || !destination) throw new Error('用法：download.cjs runtime <清单 URL> <CDN 根 URL> <目标目录> [已安装目录]')
    const manifest = options['manifest-file'] ? JSON.parse(await fs.readFile(options['manifest-file'], 'utf8')) : undefined
    const metadata = await downloadRuntime({ manifest, metadataUrl, rootUrl: rootUrl.replace(/\/+$/, ''), destination, installed,
      stallMs: seconds(options.stall, 30000), budgetMs: seconds(options.budget, 300000), status,
      targetCommit: process.env.DSH_TAVERN_TARGET_COMMIT, minVersion: options['min-version'] || '',
      exactManifest: Boolean(process.env.DSH_TAVERN_CDN_METADATA_URL), mode: options.mode, archiveUrl: options['archive-url'],
      updateSource: normalizeUpdateSource(options.source) })
    status(`下载代码完成：${metadata.revision.slice(0, 12)}`)
    return
  }
  if (command === 'inspect-offline') {
    const [archivePath] = rest
    if (!archivePath) throw new Error('用法：download.cjs inspect-offline <离线包.zip>')
    const info = await inspectOfflineArchive(archivePath)
    console.log(JSON.stringify({
      version: info.version,
      revision: info.revision,
      releaseSequence: info.releaseSequence,
      fileCount: info.fileCount,
      compatibility: info.compatibility,
    }))
    return
  }
  if (command === 'extract-offline') {
    const [archivePath, manifestOutPath, destination] = rest
    if (!archivePath || !manifestOutPath || !destination) throw new Error('用法：download.cjs extract-offline <离线包.zip> <清单输出文件> <目标目录>')
    await extractOfflineArchive(archivePath, manifestOutPath, destination, { status })
    return
  }
  if (command === 'proxy-env') {
    const { added, summary } = proxyEnvironment(process.env)
    for (const [key, value] of Object.entries(added)) console.log(`${key}=${value}`)
    if (summary) status(added.HTTPS_PROXY || added.HTTP_PROXY ? `使用系统代理：${summary}` : summary)
    return
  }
  throw new Error(`未知命令：${command || '(空)'}`)
}

module.exports = { download, downloadFile, downloadRuntime, unzipEntries, readManifest, manifestCandidates, archiveUrls, probeArchives, rawMirror, compareVersions, describeFailure, runtimeFiles, proxyEnvironment, applyProxyEnvironment, DownloadError, RUNTIME_PATH, inspectOfflineArchive, extractOfflineArchive, normalizeUpdateSource, distPointerUrl, fetchDistPointer, pinnedManifestUrls }

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 }).then(async () => {
    // Allow normal socket shutdown, but do not wait indefinitely for an
    // abandoned proxy tunnel after the standalone downloader has finished.
    await Promise.all([process.stdout, process.stderr].map(stream => new Promise(resolve => stream.write('', resolve))))
    setTimeout(() => process.exit(process.exitCode ?? 0), 1000).unref()
  })
}
'@
function Stop-PreviousCliService {
  $CliStopEntry = Join-Path $SourceDir.FullName 'bin\stop-recorded-cli.mjs'
  if (-not (Test-Path -LiteralPath $CliStopEntry -PathType Leaf)) {
    # A published 3.7.0 archive may predate the dependency-free stop entry.
    $CliStopDirectory = Join-Path $TempDir 'cli-stop'
    [void][IO.Directory]::CreateDirectory($CliStopDirectory)
    $CliStopEntry = Join-Path $CliStopDirectory 'bootstrap.cjs'
    $CliStopModuleSource = @'
const { mkdirSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const modules = {
  "bin/service-address.mjs": "import { isIP } from 'node:net'\n\nexport const DEFAULT_BIND_HOST = '127.0.0.1'\n\n// Accept only literal, concrete addresses: no DNS, URL syntax, wildcard or scope IDs.\n// WHATWG URLs do not support scoped IPv6, so accepting one would break access links.\nexport function resolveBindHost(value) {\n  const host = String(value ?? '').trim() || DEFAULT_BIND_HOST\n  const version = host.includes('%') ? 0 : isIP(host)\n  if (!version) throw new Error('DSH_TAVERN_BIND 必须是具体 IPv4 或 IPv6 地址（不含方括号、端口或作用域 ID）。')\n  const normalized = version === 6 ? new URL(`http://[${host}]/`).hostname.slice(1, -1) : host\n  if (['0.0.0.0', '::', '::ffff:0:0'].includes(normalized)) {\n    throw new Error('DSH_TAVERN_BIND 不支持通配地址；监听所有网卡会暴露远程代码执行能力，请指定一个可信内网或 VPN 的具体地址。')\n  }\n  return normalized\n}\n\nexport function serviceOrigin(host, port) {\n  const address = resolveBindHost(host)\n  return new URL(`http://${isIP(address) === 6 ? `[${address}]` : address}:${port}`).origin\n}\n\nexport function isLoopbackHost(host) {\n  const address = resolveBindHost(host)\n  return address.startsWith('127.') || address === '::1' || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]+$/.test(address)\n}\n\nexport function resolveServicePort(value, fallback = 3081) {\n  if (value === undefined || value === null || String(value).trim() === '') return fallback\n  const port = Number(value)\n  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {\n    throw new Error(`DSH_TAVERN_PORT 必须是 1 到 65535 之间的整数，当前值：${value}`)\n  }\n  return port\n}\n",
  "bin/service-process-identity.mjs": "import { isLoopbackHost, resolveBindHost, serviceOrigin } from './service-address.mjs'\nimport { readFileSync } from 'node:fs'\n\nimport { spawnSync } from 'node:child_process'\nimport path from 'node:path'\nimport desktopRuntime from './official-desktop-runtime.cjs'\nimport { readWindowsCimProcess, windowsCimProcessProbe } from '../tavern-plugin/packages/dsh-tavern/lib/windows-cim-process.mjs'\n\nconst probeOptions = { encoding: 'utf8', windowsHide: true, timeout: 3000, maxBuffer: 16 * 1024 }\n\nexport function windowsProcessProbe(pid) {\n  return windowsCimProcessProbe(pid, { includeCommandLine: true })\n}\n\nexport function windowsCommandArgs(command) {\n  if (typeof command !== 'string') return []\n  const text = command.trim()\n  const tokens = [...text.matchAll(/(?:^|\\s+)(?:\"([^\"]+)\"|([^\"\\s]+))(?=\\s|$)/g)]\n  return tokens.map(token => token[0]).join('') === text ? tokens.map(token => token[1] ?? token[2]) : []\n}\n\nfunction desktopProcess(pid, platform, run) {\n  try {\n    if (platform === 'win32') {\n      const value = readWindowsCimProcess(pid, run(...windowsProcessProbe(pid)))\n      return value?.exited || (typeof value?.command === 'string' && value.command) ? value : null\n    }\n    // -ww keeps the command intact even when its installation path is long.\n    const { stdout, status } = run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'state=', '-o', 'lstart=', '-o', 'command='],\n      { ...probeOptions, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } })\n    if (status !== 0) return null\n    if (/^Z\\S*\\s/.test(stdout.trim())) return { exited: true }\n    const match = stdout.trim().match(/^\\S+\\s+([A-Za-z]{3} [A-Za-z]{3} +\\d+ \\d{2}:\\d{2}:\\d{2} \\d{4}) +(.+)$/)\n    if (!match || !Number.isFinite(Date.parse(match[1] + ' UTC'))) return null\n    return { created: new Date(match[1] + ' UTC').toISOString(), command: match[2] }\n  } catch { return null }\n}\n\nexport function serviceProcessStartToken(pid, { platform = process.platform, run = spawnSync } = {}) {\n  if (platform === 'win32' || platform === 'darwin') return desktopProcess(pid, platform, run)?.created ?? null\n  return processStartToken(pid)\n}\n\nfunction matchesDesktopService(command, record, { platform, host, home }) {\n  const profile = record.profile || 'tavern'\n  if (profile !== 'tavern' || !Number.isSafeInteger(record.port) || record.port < 1 || record.port > 65535) return false\n  let bindHost\n  try { bindHost = resolveBindHost(record.bindHost) } catch { return false }\n  const suffix = ['--profile', profile, '--host', bindHost, '--port', String(record.port), '--no-open']\n  if (!isLoopbackHost(bindHost)) suffix.push('--trusted-host', `${new URL(serviceOrigin(bindHost, record.port)).hostname}:${record.port}`)\n  const windows = platform === 'win32'\n  const paths = windows ? path.win32 : path.posix\n  const normalize = file => windows ? paths.normalize(file).toLowerCase() : paths.normalize(file)\n  const args = windows ? windowsCommandArgs(command) : null\n  const expectedSuffix = windows ? suffix.every((arg, i) => args.at(i - suffix.length) === arg) : command.endsWith(' ' + suffix.join(' '))\n  if (!expectedSuffix) return false\n  const prefix = windows ? args.slice(0, -suffix.length) : command.slice(0, -suffix.join(' ').length - 1)\n  if (host === 'desktop') {\n    const parts = windows ? prefix : prefix.split(' --expose-internals ')\n    const [executable, entry] = windows ? [parts[0], parts[2]] : parts\n    if (parts.length !== (windows ? 3 : 2) || (windows && parts[1] !== '--expose-internals') ||\n        !paths.isAbsolute(executable || '') || !paths.isAbsolute(entry || '')) return false\n    // Accept both packed and unpacked installs, even when an old executable has since moved.\n    const resources = windows ? paths.join(paths.dirname(executable), 'resources') : paths.resolve(paths.dirname(executable), '../Resources')\n    const bundled = ['app.asar', 'app'].some(app => normalize(entry) === normalize(paths.join(resources, app, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')))\n    if (!bundled) return false\n    // Portable copies can rename the executable. Verify the adjoining host package in that case.\n    return paths.basename(executable).toLowerCase() === (windows ? 'deepseek harness.exe' : 'deepseek harness') ||\n      desktopRuntime.isOfficialDesktop(executable, platform)\n  }\n  if (host !== 'cli' || !home) return false\n  const runtime = paths.join(home, 'runtime')\n  if (windows) {\n    return /^node(?:\\.exe)?$/i.test(paths.basename(prefix[0] || '')) &&\n      normalize(prefix.at(-1) || '') === normalize(paths.join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))\n  }\n  // ps prints argv as a flat string, so match the full runtime path (including spaces).\n  return [paths.join(runtime, 'bin', 'dsh'), paths.join(runtime, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')]\n    .some(entry => prefix === entry || (prefix.endsWith(' ' + entry) && /(?:^|\\/)node(?: |$)/.test(prefix.slice(0, -entry.length))))\n}\n\nexport function processStartToken(pid, read = readFileSync) {\n  try {\n    const stat = read(`/proc/${pid}/stat`, 'utf8')\n    // comm may contain spaces and parentheses; starttime is field 22.\n    return stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\\s+/)[19] || null\n  } catch { return null }\n}\n\n/**\n * A PID record is only usable while the PID still names the process this\n * installation started. `kill(pid, 0)` alone cannot prove that: it also succeeds\n * for a same-user process that reused the PID, and fails with EPERM for a foreign\n * one. A record written inside a sandbox's temporary PID namespace becomes that\n * second case once the sandbox is gone: the PID then belongs to an unrelated\n * process outside it, often a root-owned one.\n *\n * Linux /proc carries the command line, startup environment and start token.\n * Windows and macOS use the process command and creation time available from\n * the operating system. A failed identity probe is inconclusive.\n */\nexport function inspectRecordedProcess(record, { platform = process.platform, host, home,\n  kill = process.kill.bind(process), read = readFileSync, run = spawnSync } = {}) {\n  if (!Number.isSafeInteger(record.pid) || record.pid <= 1) return 'unknown'\n  let denied = false\n  try { kill(record.pid, 0) } catch (error) {\n    if (error?.code === 'ESRCH') return 'gone'\n    if (error?.code !== 'EPERM') return 'unknown'\n    denied = true\n  }\n  if (platform === 'win32' || platform === 'darwin') {\n    const current = desktopProcess(record.pid, platform, run)\n    if (!current) return 'unknown'\n    if (current.exited) return 'gone'\n    if (!matchesDesktopService(current.command, record, { platform, host, home })) return 'foreign'\n    if (record.startToken) return record.startToken === current.created ? 'owned' : 'foreign'\n    // Older records only timestamped the write just after spawning the child.\n    // macOS ps reports whole seconds, so allow its rounding on top of that delay.\n    const age = Date.parse(record.startedAt) - Date.parse(current.created)\n    const grace = platform === 'darwin' ? 3000 : 2000\n    if (!Number.isFinite(age)) return 'unknown'\n    return age >= -1 && age <= grace ? 'owned' : 'foreign'\n  }\n  if (platform !== 'linux') return 'owned'\n  // Android/proot can hand out an unrelated, accessible PID after reuse, so it always\n  // compares /proc. Other Linux hosts only need a second opinion when the probe is\n  // denied: that is where the PID belongs to another user or to a record left behind\n  // by a process that ran in its own PID namespace (a sandbox).\n  if (!denied && host !== 'android') return 'owned'\n  try {\n    const args = read(`/proc/${record.pid}/cmdline`, 'utf8').split('\\0').filter(Boolean)\n    const option = name => {\n      const index = args.indexOf(name)\n      return index >= 0 ? args[index + 1] : args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1)\n    }\n    if (option('--profile') !== (record.profile || 'tavern')) return 'foreign'\n    if (record.port && option('--port') !== String(record.port)) return 'foreign'\n    if (record.bindHost) {\n      try { if (resolveBindHost(option('--host')) !== resolveBindHost(record.bindHost)) return 'foreign' } catch { return 'foreign' }\n    }\n    const env = read(`/proc/${record.pid}/environ`, 'utf8').split('\\0')\n    const dshHome = env.find(entry => entry.startsWith('DSH_HOME='))?.slice(9)\n    if (!dshHome) return 'unknown'\n    if (dshHome !== home) return 'foreign'\n    if (record.startToken) {\n      const current = processStartToken(record.pid, read)\n      if (!current) return 'unknown'\n      if (current !== record.startToken) return 'foreign'\n    }\n    return 'owned'\n  } catch (error) {\n    // A process can exit between kill(0) and reading proc; permission failures\n    // are unknown, not proof that the process has exited.\n    return error?.code === 'ENOENT' && !denied ? 'gone' : 'unknown'\n  }\n}\n",
  "bin/official-desktop-runtime.cjs": "// Bootstrap for official DeepSeek Harness only. Electron reads packaged app.asar files.\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst { spawnSync } = require('node:child_process');\nconst OFFICIAL = '@deepseek-ai/dsh-desktop';\nconst NEXT = 'dsh-desktop-next';\nconst APP_NAMES = ['DeepSeek Harness'];\n// Read archive metadata under plain Node as well, so unsupported hosts fail before mutation.\nfunction withoutAsar(fn) { const prev = process.noAsar; process.noAsar = true; try { return fn(); } finally { process.noAsar = prev; } }\nconst asarHeaderCache = new Map();\nfunction readAsarHeader(archive) {\n  const st = fs.statSync(archive);\n  const stamp = `${st.size}:${st.mtimeMs}`;\n  const cached = asarHeaderCache.get(archive);\n  if (cached && cached.stamp === stamp) return cached;\n  const fd = fs.openSync(archive, 'r');\n  try {\n    const sizes = Buffer.alloc(16);\n    fs.readSync(fd, sizes, 0, 16, 0);\n    const headerSize = sizes.readUInt32LE(4), jsonSize = sizes.readUInt32LE(12);\n    const json = Buffer.alloc(jsonSize);\n    fs.readSync(fd, json, 0, jsonSize, 16);\n    const parsed = { stamp, headerSize, header: JSON.parse(json.toString('utf8')) };\n    asarHeaderCache.set(archive, parsed);\n    return parsed;\n  } finally { fs.closeSync(fd); }\n}\nfunction asarRead(archive, relative, contents) { return withoutAsar(() => {\n  try {\n    const { headerSize, header } = readAsarHeader(archive);\n    let entry = header;\n    for (const part of relative.split(/[\\\\/]/).filter(Boolean)) entry = entry?.files?.[part];\n    if (!entry || entry.files) return null;\n    if (!contents) return '';\n    if (entry.unpacked || !Number.isSafeInteger(Number(entry.offset))) return null;\n    const fd = fs.openSync(archive, 'r');\n    try {\n      const data = Buffer.alloc(entry.size);\n      fs.readSync(fd, data, 0, entry.size, 8 + headerSize + Number(entry.offset));\n      return data.toString('utf8');\n    } finally { fs.closeSync(fd); }\n  } catch { return null; } });\n}\n// Split a path at the archive that contains it; null when it is not inside one. A directory named\n// *.asar is not told apart here: exists() finds its files directly, and asarRead fails on it.\n// (A trailing-separator check does not work: on Windows \"app.asar\\\\\" exists for the file too.)\nfunction inAsar(file) {\n  const match = /^(.*?\\.asar)[\\\\/](.+)$/.exec(file);\n  return match ? { archive: match[1], relative: match[2] } : null;\n}\n// A file the runner can load: on disk, or inside app.asar (readable under Electron only).\nfunction exists(file) {\n\n  const packed = inAsar(file);\n  if (packed !== null) return withoutAsar(() => fs.existsSync(packed.archive)) && asarRead(packed.archive, packed.relative, false) !== null;\n  return withoutAsar(() => fs.existsSync(file));\n\n\n}\nfunction packageName(app) {\n  try { if (app.endsWith('.asar')) return String(JSON.parse(asarRead(app, 'package.json', true) || '{}').name || ''); } catch { return ''; }\n  try { return withoutAsar(() => JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).name || ''); } catch { return ''; }\n\n}\nfunction layout(executable, platform = process.platform) {\n  const resources = platform === 'darwin' ? path.resolve(path.dirname(executable), '../Resources') : path.join(path.dirname(executable), 'resources');\n  const unpacked = path.join(resources, 'app'), packed = path.join(resources, 'app.asar');\n  const app = fs.existsSync(path.join(unpacked, 'package.json')) ? unpacked : packed;\n  const name = packageName(app);\n  if (name === NEXT) {\n    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';\n    const runtime = path.join(resources, 'runtime', arch, 'primary-runtime');\n    return { resources, app, name, host: app, bootstrap: path.join(app, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), pnpm: path.join(runtime, 'dependencies', 'pnpm', 'bin', 'pnpm.mjs') };\n  }\n  const host = path.join(app, 'dsh');\n  return { resources, app, name, host, bootstrap: path.join(host, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'), pnpm: path.join(resources, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs') };\n}\nfunction prepare({ executable, home, env = process.env, platform = process.platform, host = 'desktop' }) {\n  if (!executable || !home) throw Error('请先安装官方 DeepSeek Harness，并指定安装目录');\n  const paths = layout(executable, platform);\n  if (paths.name !== (host === 'next' ? NEXT : OFFICIAL)) throw Error((host === 'next' ? 'Next 安装需要 DSH NEXT：' : '桌面版仅支持官方 DeepSeek Harness：') + executable\n    + '（读到的应用包名：' + (paths.name || '无法读取') + '，应用目录：' + paths.app + '）');\n  const bootstrap = paths.bootstrap;\n  for (const file of [bootstrap, paths.pnpm]) if (!exists(file)) throw Error('桌面运行时不完整：' + file);\n  const runner = executable;\n  const dshRunner = runner, pnpmRunner = runner;\n  const runnerOf = name => name === 'dsh' ? dshRunner : name === 'pnpm' ? pnpmRunner : runner;\n  const variableOf = name => name === 'dsh' ? 'DSH_DESKTOP_DSH_RUNNER' : name === 'pnpm' ? 'DSH_DESKTOP_PNPM_RUNNER' : 'DSH_DESKTOP_NODE_EXECUTABLE';\n  const bin = path.join(home, 'tools', host === 'next' ? 'desktop-next' : 'official-desktop', 'bin');\n  fs.mkdirSync(bin, { recursive: true });\n  const quote = value => \"'\" + value.replaceAll(\"'\", \"'\\\\''\") + \"'\";\n  for (const [name, entry] of [['node', null], ['pnpm', paths.pnpm], ['dsh', bootstrap]]) {\n    const file = path.join(bin, name + (platform === 'win32' ? '.cmd' : ''));\n    const text = platform === 'win32'\n      ? '@echo off\\r\\nsetlocal DisableDelayedExpansion\\r\\nset \"ELECTRON_RUN_AS_NODE=1\"\\r\\n\"%' + variableOf(name) + '%\" --expose-internals ' + (entry ? '\"%' + (name === 'dsh' ? 'DSH_DESKTOP_DSH_BOOTSTRAP' : 'DSH_DESKTOP_PNPM_ENTRY') + '%\" ' : '') + '%*\\r\\nexit /b %errorlevel%\\r\\n'\n      : '#!/bin/sh\\nexport ELECTRON_RUN_AS_NODE=1\\nexec ' + quote(runnerOf(name)) + ' --expose-internals ' + (entry ? quote(entry) + ' ' : '') + '\"$@\"\\n';\n    let existing = null;\n    try { existing = fs.readFileSync(file, 'utf8'); } catch {}\n    if (existing !== text) fs.writeFileSync(file, text, { mode: 0o755 });\n  }\n  const key = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH';\n  // NODE_EXECUTABLE runs installer code and `node`; PNPM_RUNNER runs pnpm; DSH_RUNNER runs the DSH entry.\n  return { DSH_HOME: path.resolve(home), DSH_DESKTOP_NODE_EXECUTABLE: runner, DSH_DESKTOP_APP_EXECUTABLE: executable,\n    DSH_DESKTOP_PNPM_RUNNER: pnpmRunner, DSH_DESKTOP_DSH_RUNNER: dshRunner, DSH_DESKTOP_DSH_BOOTSTRAP: bootstrap, DSH_DESKTOP_PNPM_ENTRY: paths.pnpm,\n    DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: path.join(paths.host, 'package.json'),\n    [key]: bin + (platform === 'win32' ? ';' : ':') + (env[key] || '') };\n}\nfunction discoverNext(env = process.env) {\n  const executable = env.DSH_TAVERN_NEXT_EXECUTABLE || (process.versions.electron ? process.execPath : undefined);\n  if (!executable || !path.isAbsolute(executable) || !fs.existsSync(executable) || layout(executable).name !== NEXT) {\n    throw Error('请用 DSH_TAVERN_NEXT_EXECUTABLE 指定已安装的 DSH NEXT 程序绝对路径');\n  }\n  return executable;\n}\nfunction isOfficialDesktop(executable, platform) { return layout(executable, platform).name === OFFICIAL; }\nfunction discover(env = process.env, platform = process.platform, configuredExecutable) {\n  // A standalone node executable is not a desktop host.\n  const node = env.DSH_DESKTOP_NODE_EXECUTABLE && !/^node(\\.exe)?$/i.test(path.basename(env.DSH_DESKTOP_NODE_EXECUTABLE)) ? env.DSH_DESKTOP_NODE_EXECUTABLE : undefined;\n  const candidates = [env.DSH_DESKTOP_APP_EXECUTABLE, node, env === process.env && process.versions.electron ? process.execPath : undefined];\n  if (typeof configuredExecutable === 'string' && path.isAbsolute(configuredExecutable)) candidates.push(configuredExecutable);\n  for (const app of APP_NAMES) {\n    if (platform === 'darwin') candidates.push(`/Applications/${app}.app/Contents/MacOS/${app}`, path.join(require('node:os').homedir(), `Applications/${app}.app/Contents/MacOS/${app}`));\n    if (platform === 'win32' && process.platform !== 'win32') for (const root of [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles]) if (root) candidates.push(path.join(root, app, app + '.exe'));\n  }\n  const isFile = file => { try { return typeof file === 'string' && fs.statSync(file).isFile(); } catch { return false; } };\n  let executable = candidates.find(isFile);\n  if (!executable && platform === 'win32' && process.platform === 'win32') {\n    // Share registry and portable discovery with the standalone Windows installer.\n    const script = fs.readFileSync(path.join(__dirname, 'windows-desktop-discovery.ps1'), 'utf8')\n      + \"\\n[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Find-DesktopExecutable @('DeepSeek Harness') @() @(Get-DesktopUninstallRegistryEntries)\";\n    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],\n      { encoding: 'utf8', windowsHide: true, timeout: 5000, env });\n    const found = result.status === 0 && result.stdout.trim();\n    if (isFile(found)) executable = found;\n  }\n  if (!executable) throw Error('找不到官方 DeepSeek Harness；请先安装，或用 DSH_DESKTOP_APP_EXECUTABLE 指定程序路径');\n  return executable;\n}\n// Installer code always runs under the official app's Electron.\nfunction runner(executable) { return executable; }\nmodule.exports = { layout, prepare, discover, discoverNext, isOfficialDesktop, runner, APP_NAMES };\nif (require.main === module) {\n  try {\n    const host = process.argv.includes('--next') ? 'next' : 'desktop';\n    const result = prepare({ executable: process.versions.electron ? process.execPath : host === 'next' ? discoverNext() : discover(), home: process.argv[2], host });\n    if (process.argv.includes('--shell')) for (const [key, value] of Object.entries(result)) console.log('export ' + key + \"='\" + value.replaceAll(\"'\", \"'\\\\''\") + \"'\");\n    else console.log(JSON.stringify(result));\n  } catch (error) { console.error(error.message); process.exitCode = 1; }\n}\n",
  "bin/service-stop.mjs": "import { spawnSync } from 'node:child_process'\nimport { readFileSync, unlinkSync } from 'node:fs'\nimport net from 'node:net'\nimport path from 'node:path'\nimport { setTimeout as sleep } from 'node:timers/promises'\nimport { DEFAULT_BIND_HOST, resolveBindHost, resolveServicePort } from './service-address.mjs'\nimport { inspectRecordedProcess } from './service-process-identity.mjs'\n\n// Installers also run this module from a freshly unpacked runtime, before pnpm.\nexport const servicePidFile = home => path.join(home, 'logs', 'tavern.pid.json')\n\nexport function readPidRecord(pidFile) {\n  try {\n    const record = JSON.parse(readFileSync(pidFile, 'utf8'))\n    return Number.isInteger(record.pid) && record.pid > 0 ? record : null\n  } catch {\n    return null\n  }\n}\n\nexport function removePidRecord(pidFile, expected) {\n  const current = readPidRecord(pidFile)\n  if (!current || current.pid !== expected.pid || current.startedAt !== expected.startedAt ||\n      current.startToken !== expected.startToken) return\n  try { unlinkSync(pidFile) } catch (error) { if (error.code !== 'ENOENT') throw error }\n}\n\nexport function isProcessAlive(pid) {\n  try {\n    process.kill(pid, 0)\n    return true\n  } catch (error) {\n    return error?.code === 'EPERM'\n  }\n}\n\nexport function isPortOpen(port, host = DEFAULT_BIND_HOST, timeout = 300) {\n  return new Promise((resolve) => {\n    const socket = net.createConnection({ port, host })\n    const finish = (open) => {\n      socket.removeAllListeners()\n      socket.destroy()\n      resolve(open)\n    }\n    socket.setTimeout(timeout)\n    socket.once('connect', () => finish(true))\n    socket.once('timeout', () => finish(false))\n    socket.once('error', () => finish(false))\n  })\n}\n\n// A PID from outside this process's own namespace (or one owned by another user)\n// cannot be signalled; say so instead of leaking the raw `kill EPERM`.\nfunction stopPermissionMessage(pid, host, pidFile) {\n  if (host === 'android' && process.platform === 'linux') {\n    return `无法停止 DSH Tavern：PID ${pid} 权限不足；请从 Android 宿主停止服务后重试。`\n  }\n  return `无法停止 DSH Tavern：PID ${pid} 权限不足。该 PID 可能已被其他进程复用（例如在沙箱的临时 PID 命名空间里启动后留下的记录），请手动确认；确认不是酒馆服务时可删除 ${pidFile} 后重试。`\n}\n\nexport function unverifiedService(pid, pidFile) {\n  return new Error(`无法核实 PID ${pid} 是否为 DSH Tavern。请检查进程权限及 ${pidFile} 后重试。`)\n}\n\nexport async function stopRecordedService({ home, host, fallbackPort = resolveServicePort(process.env.DSH_TAVERN_PORT),\n  pidFile = servicePidFile(home) }) {\n  const record = readPidRecord(pidFile)\n  if (!record) return false\n  const identity = inspectRecordedProcess(record, { host, home })\n  if (identity === 'unknown') throw unverifiedService(record.pid, pidFile)\n  if (identity !== 'owned') {\n    removePidRecord(pidFile, record)\n    console.log(`已清理不可用的服务记录：PID ${record.pid}（该 PID 不再指向本酒馆服务）。`)\n    return false\n  }\n  const port = Number.isSafeInteger(record.port) ? record.port : fallbackPort\n  const bindHost = resolveBindHost(record.bindHost ?? DEFAULT_BIND_HOST)\n  return stopOwnedService({ port, bindHost, record }, { home, host, pidFile })\n}\n\nexport async function stopOwnedService(state, { home, host, pidFile }) {\n  // Recheck after any port probes and immediately before requesting termination.\n  const identity = inspectRecordedProcess(state.record, { host, home })\n  if (identity === 'unknown') throw unverifiedService(state.record.pid, pidFile)\n  if (identity !== 'owned') return false\n  if (process.platform === 'win32') {\n    const result = spawnSync('taskkill', ['/PID', String(state.record.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })\n    if (result.status !== 0 && isProcessAlive(state.record.pid)) {\n      throw new Error(`无法停止 DSH Tavern 进程：PID ${state.record.pid}。`)\n    }\n  } else {\n    try {\n      process.kill(state.record.pid, 'SIGTERM')\n    } catch (error) {\n      if (error?.code === 'EPERM') {\n        const current = inspectRecordedProcess(state.record, { host, home })\n        if (current === 'owned' || current === 'unknown' || await isPortOpen(state.port, state.bindHost)) throw new Error(stopPermissionMessage(state.record.pid, host, pidFile))\n      } else if (error?.code !== 'ESRCH') {\n        throw error\n      }\n    }\n  }\n\n  let lastIdentity = 'owned'\n  const deadline = Date.now() + 10_000\n  while (Date.now() < deadline) {\n    if (!(await isPortOpen(state.port, state.bindHost))) {\n      lastIdentity = inspectRecordedProcess(state.record, { host, home })\n      if (lastIdentity === 'gone' || lastIdentity === 'foreign') {\n        removePidRecord(pidFile, state.record)\n        console.log('DSH Tavern 已停止。')\n        return true\n      }\n    }\n    await sleep(100)\n  }\n  if (lastIdentity === 'unknown') throw unverifiedService(state.record.pid, pidFile)\n  throw new Error(`服务未能在 10 秒内停止；没有强制结束进程，请手动检查 PID ${state.record.pid}。`)\n}\n",
  "bin/stop-recorded-cli.mjs": "// Entry point for bootstraps running before the downloaded app has dependencies.\nimport path from 'node:path'\nimport { stopRecordedService } from './service-stop.mjs'\n\ntry {\n  if (process.argv.length !== 3 || !process.argv[2].trim()) throw new Error('缺少 CLI 安装目录。')\n  await stopRecordedService({ home: path.resolve(process.argv[2]), host: 'cli' })\n} catch (error) {\n  console.error(error.message)\n  process.exitCode = 1\n}\n",
  "tavern-plugin/packages/dsh-tavern/lib/windows-cim-process.mjs": "export function windowsCimProcessProbe(pid, { includeCommandLine = false } = {}) {\n  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0xffffffff) throw new TypeError('Invalid process ID')\n  const script = `\n    $ErrorActionPreference = 'Stop'\n    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n    $row = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'\n    if ($null -eq $row) {\n      [pscustomobject]@{pid = ${pid}; exited = $true} | ConvertTo-Json -Compress\n    } else {\n      if ($null -eq $row.CreationDate) { throw 'Win32_Process did not return a creation time' }\n      $created = ([DateTime]$row.CreationDate).ToUniversalTime().ToString('o')\n      [pscustomobject]@{pid = $row.ProcessId; created = $created${includeCommandLine ? '; command = $row.CommandLine' : ''}} | ConvertTo-Json -Compress\n    }\n  `\n  // The deadline includes PowerShell startup and the first CIM provider load.\n  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],\n    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 }]\n}\n\nexport function readWindowsCimProcess(pid, { stdout, status, error }) {\n  if (error || status !== 0 || typeof stdout !== 'string') return null\n  let record\n  try { record = JSON.parse(stdout.trim()) } catch { return null }\n  if (record?.pid !== pid) return null\n  if (record.exited === true) return { exited: true }\n  return typeof record.created === 'string' && Number.isFinite(Date.parse(record.created)) ? record : null\n}\n"
}
for (const [file, source] of Object.entries(modules)) {
  const destination = join(__dirname, file)
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
  writeFileSync(destination, source, { mode: 0o600 })
}
import('./bin/stop-recorded-cli.mjs')
'@
    [IO.File]::WriteAllText($CliStopEntry, $CliStopModuleSource, (New-Object Text.UTF8Encoding($false)))
  }
  & node $CliStopEntry $DshRoot
}

function Get-DownloadModule {
  $ModulePath = Join-Path $TempDir 'download.cjs'
  if (-not (Test-Path -LiteralPath $ModulePath)) { [IO.File]::WriteAllText($ModulePath, $DownloadModuleSource, (New-Object Text.UTF8Encoding($false))) }
  return $ModulePath
}

# Shared module: bin/installation-state.cjs, embedded by bin/build-installer-scripts.mjs.
$InstallationStateModuleSource = @'
'use strict'
// Dependency-free installation ownership, also embedded in standalone bootstraps.
// An abandoned lock is reclaimed only when every recorded writer (owner and
// registered stage processes) is gone. An idle lock can still have a live writer.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const LOCK_NAME = '.tavern-install.lock'
const sleep = milliseconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
const failure = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra })
const lockPath = dshHome => path.join(path.resolve(dshHome), LOCK_NAME)
const desktopPublishGate = lockDir => path.join(lockDir, 'desktop-publish')
const uncertain = lockDir => ({ lockDir, state: 'uncertain', unsafeToRetry: true })
// A dead owner may have just spawned descendants that registered nothing yet.
const DEAD_OWNER_GRACE_MS = 60 * 1000
// The launch helper may take time to report the detached updater's PID.
const RESERVATION_GRACE_MS = 2 * 60 * 1000

function readInstallation(dshHome) {
  const lockDir = lockPath(dshHome)
  try {
    if (!fs.lstatSync(lockDir).isDirectory()) return uncertain(lockDir)
    const owner = JSON.parse(fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8'))
    if (!owner || typeof owner.attemptId !== 'string' || !owner.attemptId || typeof owner.generation !== 'string' || !owner.generation) return uncertain(lockDir)
    return { ...owner, lockDir }
  } catch (error) {
    if (error.code === 'ENOENT') {
      try { fs.lstatSync(lockDir) } catch (missing) { if (missing.code === 'ENOENT') return null }
    }
    return uncertain(lockDir)
  }
}

function assertOwner(dshHome, attemptId, generation) {
  const owner = readInstallation(dshHome)
  if (!owner || owner.attemptId !== attemptId || (generation && owner.generation !== generation)) {
    throw failure('INSTALLATION_OWNERSHIP_LOST', '安装任务已失去所有权，已停止写入。', { owner })
  }
  return owner
}

// Serialize all metadata changes, cancellation, final file promotions and release.
// A crashed mutation also fails closed; there is no lease timeout/automatic eviction.
function withMutation(dshHome, attemptId, generation, callback, waitMs = 5000) {
  const lockDir = lockPath(dshHome)
  const gate = path.join(lockDir, '.mutation')
  const deadline = Date.now() + waitMs
  const gateToken = randomUUID()
  for (;;) {
    assertOwner(dshHome, attemptId, generation)
    try {
      fs.mkdirSync(gate)
    } catch (error) {
      // Windows can report a sharing/delete-pending violation while another
      // process removes this gate. Wait for mkdir to succeed; never remove a
      // competing gate or enter the callback without acquiring it ourselves.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
      if (Date.now() >= deadline) {
        // A permanent permissions failure must keep its original diagnostics.
        if (error.code !== 'EEXIST') throw error
        throw failure('INSTALLATION_STATE_BUSY', '安装状态正在写入或尚未安全结束，请勿并行重试。')
      }
      sleep(10)
      continue
    }
    // We own the directory now. A failed token write retains it conservatively
    // and must not be retried as if another process held the gate.
    fs.writeFileSync(path.join(gate, 'token'), gateToken, { flag: 'wx', mode: 0o600 })
    break
  }
  try {
    const result = callback(assertOwner(dshHome, attemptId, generation))
    if (result && typeof result.then === 'function') throw new TypeError('withOwnership callback must be synchronous')
    return result
  } finally {
    // release() renames the entire directory while holding this gate. Never touch
    // a gate belonging to an installation that appeared at the old path afterward.
    try {
      if (fs.readFileSync(path.join(gate, 'token'), 'utf8') === gateToken) {
        fs.unlinkSync(path.join(gate, 'token'))
        fs.rmdirSync(gate)
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

function writeRecord(lockDir, basename, value) {
  const filename = path.join(lockDir, basename)
  const temporary = path.join(lockDir, `.owner-${randomUUID()}.tmp`)
  let fd
  try {
    fd = fs.openSync(temporary, 'wx', 0o600)
    fs.writeFileSync(fd, `${JSON.stringify(value)}\n`)
    fs.fsyncSync(fd)
    fs.closeSync(fd); fd = undefined
    // Do not unlink the destination as an overwrite fallback: preserve the last
    // complete owner if antivirus/sharing violations prevent atomic replacement.
    renameWithRetry(temporary, filename)
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
    try { fs.unlinkSync(temporary) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

const writeOwner = (lockDir, owner) => writeRecord(lockDir, 'owner.json', owner)

function renameWithRetry(source, destination, check = () => {}) {
  for (let retry = 0; ; retry++) {
    check()
    try { fs.renameSync(source, destination); return } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || retry >= 8) throw error
      sleep(25 * (retry + 1))
    }
  }
}

function detachLock(lockDir, label, check) {
  const removed = `${lockDir}.${label}-${randomUUID()}`
  renameWithRetry(lockDir, removed, check)
  // The shared path was released at rename. A transient DLL or antivirus handle
  // on this unique tombstone cannot keep the install locked or affect a successor.
  try { fs.rmSync(removed, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }) } catch (error) {
    process.stderr.write(`无法清理已释放的安装锁目录 ${removed}（${error.code || '未知错误'}）\n`)
  }
  return true
}

function releaseOwner(dshHome, attemptId, generation, pid) {
  return withMutation(dshHome, attemptId, generation, owner => {
    if (pid !== undefined && owner.pid !== pid) throw failure('INSTALLATION_OWNERSHIP_LOST', '仅安装任务的所有者可以释放安装锁。')
    if (owner.unsafeToRetry || owner.state === 'blocked') throw failure('INSTALLATION_UNSAFE', '安装子进程尚未确认停止，已保留安装锁，禁止再次写入。', { owner, unsafeToRetry: true })
    return detachLock(lockPath(dshHome), 'released', () => assertOwner(dshHome, attemptId, generation))
  })
}

function makeHandle(dshHome, initialOwner, { created = false, adopted = false } = {}) {
  const { attemptId, generation } = initialOwner
  const mayRelease = created || adopted
  let released = false
  return {
    attemptId, lockDir: lockPath(dshHome), created, adopted, joined: !mayRelease,
    get owner() { return assertOwner(dshHome, attemptId, generation) },
    assertOwnership() { return assertOwner(dshHome, attemptId, generation) },
    withOwnership(callback) { return withMutation(dshHome, attemptId, generation, callback) },
    update(patch) {
      return withMutation(dshHome, attemptId, generation, owner => {
        // Only adoption can change PID/generation. A nested installer may mark the
        // shared task unsafe, but no later progress update can silently clear it.
        const next = { ...owner, ...patch, attemptId, generation, pid: owner.pid,
          dshHome: owner.dshHome, startedAt: owner.startedAt,
          unsafeToRetry: Boolean(owner.unsafeToRetry || patch.unsafeToRetry), updatedAt: Date.now() }
        if (owner.unsafeToRetry || next.unsafeToRetry) next.state = 'blocked'
        delete next.lockDir
        writeOwner(lockPath(dshHome), next)
        return { ...next, lockDir: lockPath(dshHome) }
      })
    },
    // ownerDone: the owner itself retains on its way out, so its PID (often the
    // user's interactive shell) no longer proves a writer is alive.
    retain(reason, { ownerDone = false } = {}) {
      return this.update({ state: 'blocked', unsafeToRetry: true, blockedReason: String(reason || 'Unverified process cleanup'), ...(ownerDone ? { ownerDone: true } : {}) })
    },
    release() {
      if (!mayRelease || released) return false
      const result = releaseOwner(dshHome, attemptId, generation, initialOwner.pid)
      released = true
      return result
    },
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}

// Older registries only recorded PIDs. A supervised stage records its launch
// gate and process tree; a dead wrapper alone cannot prove that tree stopped.
function installationProcessEvidence(lockDir, owner) {
  const pids = new Set(!owner?.ownerDone && Number.isSafeInteger(owner?.pid) && owner.pid > 1 ? [owner.pid] : [])
  const legacyPids = new Set(pids)
  const registries = []
  const completed = new Map()
  const base = path.join(lockDir, 'processes')
  const readDirectory = directory => {
    let entries
    try { entries = fs.readdirSync(directory) } catch (error) { return error.code === 'ENOENT' ? [] : null }
    const recorded = []
    let supervised = entries.some(name => /^(?:supervisor\.json|stopping(?:-\d+)?|stopped-\d+|windows-(?:job|stopped)-\d+(?:\.json)?)$/.test(name))
    for (const name of entries) {
      if (/^(\d+|supervisor)\.json$/.test(name)) {
        try {
          const { pid, ancestors } = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))
          if (!Number.isSafeInteger(pid) || pid <= 1) return null
          supervised ||= ancestors !== undefined
          pids.add(pid)
          recorded.push(pid)
        } catch (error) { if (error.code !== 'ENOENT') return null }
      }
    }
    if (supervised) {
      registries.push(directory)
      // A closed registry emptied by cleanTree has already passed the native
      // checks. Its stopped markers are written before registrations are removed.
      const receipts = entries.flatMap(name => /^stopped-(\d+)$/.exec(name)?.slice(1) ?? [])
      const jobs = entries.flatMap(name => /^windows-job-(\d+)\.json$/.exec(name)?.slice(1) ?? [])
      if (entries.includes('supervisor.json') && entries.includes('stopping') && receipts.length &&
          !entries.some(name => /^\d+\.json(?:\.tmp)?$/.test(name)) && jobs.every(pid => receipts.includes(pid))) {
        completed.set(directory, receipts)
      }
    } else for (const pid of recorded) legacyPids.add(pid)
    return entries
  }
  const topEntries = readDirectory(base)
  if (topEntries === null) return null
  for (const stage of topEntries) {
    if (/^(\d+|supervisor)\.json$/.test(stage)) continue
    let info
    try { info = fs.lstatSync(path.join(base, stage)) } catch (error) {
      if (error.code === 'ENOENT') continue
      return null
    }
    if (!info.isDirectory()) continue
    if (readDirectory(path.join(base, stage)) === null) return null
  }
  const updaterRoot = !!owner?.supervised || owner?.childPid > 1
  const rootReceipts = completed.get(base)
  const treesCompleted = completed.size === registries.length && (!updaterRoot ||
    (rootReceipts !== undefined && (!(owner.childPid > 1) || rootReceipts.includes(String(owner.childPid)))))
  return { pids, legacyPids, registries, treesCompleted }
}

const recordedPids = (lockDir, owner) => installationProcessEvidence(lockDir, owner)?.pids ?? null

function lastActivity(lockDir, owner) {
  let latest = Math.max(0, ...[owner?.updatedAt, owner?.progressAt, owner?.startedAt].filter(Number.isFinite))
  try { latest = Math.max(latest, fs.statSync(path.join(lockDir, 'owner.json')).mtimeMs) } catch {}
  return latest
}

function staleReason(lockDir, owner, now = Date.now()) {
  const idle = now - lastActivity(lockDir, owner)
  if (!owner?.generation || owner.state === 'uncertain') return ''
  // The launched updater adopts its reservation before writing anything. If that
  // process is gone and the reservation is still unadopted, nobody can be writing.
  if (owner.state === 'reserved') {
    if (Number.isSafeInteger(owner.launcherPid) && owner.launcherPid > 1) return alive(owner.launcherPid) ? '' : 'launcher-exited'
    return idle >= RESERVATION_GRACE_MS ? 'launcher-unrecorded' : ''
  }
  // A finished owner spawns nothing more; its stage processes register before running.
  if (!owner.ownerDone && (!Number.isSafeInteger(owner.pid) || owner.pid <= 1 || idle < DEAD_OWNER_GRACE_MS)) return ''
  const evidence = installationProcessEvidence(lockDir, owner)
  return evidence?.treesCompleted && (evidence.pids.size > 0 || owner.ownerDone) &&
    [...evidence.pids].every(pid => !alive(pid)) ? 'writers-exited' : ''
}

// Recheck under the same mutation gate used by adoption and release. An
// unreadable owner cannot fence a rename, even when the directory looks old.
function reclaimStale(dshHome, owner) {
  const lockDir = lockPath(dshHome)
  if (!staleReason(lockDir, owner)) return false
  try {
    return withMutation(dshHome, owner.attemptId, owner.generation, current => {
      const reason = staleReason(lockDir, current)
      if (!reason) return false
      detachLock(lockDir, 'stale', () => assertOwner(dshHome, owner.attemptId, owner.generation))
      const detail = { 'launcher-exited': '更新进程未开始安装就已退出', 'launcher-unrecorded': '更新进程未开始安装且未登记 PID' }
      process.stderr.write(`已清理残留的安装锁（${detail[reason] || '原安装进程均已退出'}）：${lockDir}\n`)
      return true
    }, 0)
  } catch { return false }
}

function busy(owner, lockDir) {
  const since = Number.isFinite(owner?.startedAt) ? `（开始于 ${new Date(owner.startedAt).toLocaleString()}）` : ''
  return failure('INSTALLATION_BUSY', `已有安装或更新任务占用此目录${since}，请等待其结束。若确认没有安装在运行，可删除 ${lockDir} 后重试。`, { owner, lockDir })
}

function acquireInstallation(options = {}) {
  const { dshHome, sourceRoot = '', statusFile = '', adopt = false, state = 'running' } = options
  if (typeof dshHome !== 'string' || !dshHome) throw new TypeError('dshHome is required')
  const explicitAttempt = typeof options.attemptId === 'string' && options.attemptId.length > 0
  const attemptId = explicitAttempt ? options.attemptId : randomUUID()
  const pid = options.pid === undefined ? (state === 'reserved' ? 0 : process.pid) : options.pid
  if (!Number.isSafeInteger(pid) || pid < 0) throw new TypeError('pid must be a non-negative integer')
  const lockDir = lockPath(dshHome)
  fs.mkdirSync(path.resolve(dshHome), { recursive: true })
  for (let reclaimed = false; ;) {
    try { fs.mkdirSync(lockDir); break } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const owner = readInstallation(dshHome)
      if (!explicitAttempt || owner?.attemptId !== attemptId) {
        if (!reclaimed && reclaimStale(dshHome, owner)) { reclaimed = true; continue }
        throw busy(owner, lockDir)
      }
      if (owner.unsafeToRetry || owner.state === 'blocked') throw failure('INSTALLATION_UNSAFE', '上次安装尚未安全结束，安装目录仍被锁定。', { owner, unsafeToRetry: true })
      if (!adopt) return makeHandle(dshHome, owner)
      const adoptedOwner = withMutation(dshHome, attemptId, owner.generation, current => {
        if (current.state !== 'reserved' || current.pid) throw failure('INSTALLATION_BUSY', '此安装任务已经开始，不能再次启动。', { owner: current })
        // Rotate fencing generation so the old reservation handle cannot release or
        // overwrite a running child, even if its delayed spawn callback fires.
        const next = { ...current, generation: randomUUID(), pid, state: 'running',
          sourceRoot: sourceRoot || current.sourceRoot, statusFile: statusFile || current.statusFile, updatedAt: Date.now() }
        delete next.lockDir
        writeOwner(lockDir, next)
        return next
      })
      return makeHandle(dshHome, adoptedOwner, { adopted: true })
    }
  }
  const owner = { attemptId, generation: randomUUID(), pid, startedAt: Date.now(),
    sourceRoot, statusFile, state, dshHome: path.resolve(dshHome) }
  // An initialization error retains the mkdir reservation conservatively. A
  // racing reader never treats an absent/partial owner file as an unlocked home.
  writeOwner(lockDir, owner)
  return makeHandle(dshHome, owner, { created: true })
}

function requestCancellation(dshHome, attemptId) {
  for (;;) {
    const owner = assertOwner(dshHome, attemptId)
    try {
      return withMutation(dshHome, attemptId, owner.generation, current => {
        if (fs.existsSync(desktopPublishGate(lockPath(dshHome)))) throw failure('INSTALLATION_PUBLISHING', '正在切换桌面版本，请等待安装结束。')
        const filename = path.join(lockPath(dshHome), 'cancel-request.json')
        const request = { attemptId, requestedAt: Date.now() }
        if (!fs.existsSync(filename)) writeRecord(lockPath(dshHome), 'cancel-request.json', request)
        return { ...request, owner: current }
      })
    } catch (error) {
      // Adoption rotates generation without changing this logical attempt. A
      // cancellation arriving at that exact boundary still belongs to the child.
      const current = readInstallation(dshHome)
      if (error.code === 'INSTALLATION_OWNERSHIP_LOST' && current?.attemptId === attemptId && current.generation !== owner.generation) continue
      throw error
    }
  }
}

function cancellationRequested(dshHome, attemptId) {
  const owner = readInstallation(dshHome)
  if (!owner || owner.attemptId !== attemptId) return false
  try {
    const request = JSON.parse(fs.readFileSync(path.join(lockPath(dshHome), 'cancel-request.json'), 'utf8'))
    return request.attemptId === attemptId && readInstallation(dshHome)?.generation === owner.generation
  } catch { return false }
}

// Explicit recovery only. The caller must first close and verify the complete
// durable process registry, including descendants; owner PID death is NOT proof.
function withRecoveryOwnership(dshHome, owner, closeGate) {
  return withMutation(dshHome, owner.attemptId, owner.generation, closeGate, 0)
}

function releaseStoppedInstallation({ dshHome, attemptId, generation, processesVerifiedStopped, verifiedRegistries } = {}) {
  if (processesVerifiedStopped !== true || !generation) throw failure('INSTALLATION_UNSAFE', '释放安装锁前必须确认所有安装子进程均已停止。', { unsafeToRetry: true })
  return withMutation(dshHome, attemptId, generation, owner => {
    if (verifiedRegistries) {
      const evidence = installationProcessEvidence(lockPath(dshHome), owner)
      if (!evidence || evidence.registries.length !== verifiedRegistries.length ||
          !evidence.registries.every(directory => verifiedRegistries.includes(directory)) || [...evidence.legacyPids].some(alive)) {
        throw failure('INSTALLATION_UNSAFE', '安装进程登记已变化，尚未确认所有执行链停止。', { unsafeToRetry: true })
      }
    }
    if (owner.pid && !owner.ownerDone) {
      try { process.kill(owner.pid, 0) } catch (error) {
        if (error.code === 'ESRCH') {
          return detachLock(lockPath(dshHome), 'released', () => assertOwner(dshHome, attemptId, generation))
        }
        throw failure('INSTALLATION_UNSAFE', '无法确认安装所有者已经停止。', { unsafeToRetry: true })
      }
      throw failure('INSTALLATION_BUSY', '安装所有者仍在运行，不能释放安装锁。', { owner })
    }
    return detachLock(lockPath(dshHome), 'released', () => assertOwner(dshHome, attemptId, generation))
  })
}

function main(argv) {
  const [command, ...args] = argv
  const flags = {}
  for (let index = 0; index < args.length; index += 2) flags[args[index].replace(/^--/, '')] = args[index + 1]
  const dshHome = flags.home
  if (command === 'acquire') {
    const handle = acquireInstallation({ dshHome, attemptId: flags.attempt, pid: Number(flags.pid), sourceRoot: flags.source || '', statusFile: flags.status || '' })
    const result = { attemptId: handle.attemptId, lockDir: handle.lockDir, created: handle.created, generation: handle.owner.generation }
    // Shells consume plain lines, not eval or executable text from user paths.
    if (flags.format === 'lines') console.log(`${result.attemptId}\n${result.lockDir}\n${result.created ? '1' : '0'}\n${result.generation}`)
    else console.log(JSON.stringify(result))
    return
  }
  if (command === 'release') {
    if (!flags.attempt || !flags.generation || !flags.pid) throw new TypeError('release requires attempt, generation and pid')
    return releaseOwner(dshHome, flags.attempt, flags.generation, Number(flags.pid))
  }
  if (command === 'check') {
    const owner = assertOwner(dshHome, flags.attempt)
    if (owner.unsafeToRetry || owner.state === 'blocked') throw failure('INSTALLATION_UNSAFE', '安装子进程尚未确认停止。', { unsafeToRetry: true })
    if (cancellationRequested(dshHome, flags.attempt)) throw failure('INSTALLATION_CANCELLED', '安装任务已请求中止。')
    return
  }
  if (command === 'retain') return acquireInstallation({ dshHome, attemptId: flags.attempt }).retain(flags.reason, { ownerDone: flags['owner-done'] === '1' })
  throw new Error(`Unknown installation-state command: ${command}`)
}

module.exports = { acquireInstallation, readInstallation, reclaimStaleInstallation: reclaimStale, requestCancellation, cancellationRequested, releaseStoppedInstallation, withRecoveryOwnership, installationProcessEvidence, desktopPublishGate, recordedPids, LOCK_NAME }
if (require.main === module) {
  try { main(process.argv.slice(2)) } catch (error) { console.error(`${error.code || 'INSTALLATION_ERROR'}: ${error.message}`); process.exitCode = 1 }
}
'@
$InstallationOwner = $null
$InstallFailure = $null
$InstallationCompleted = $false
$InstallationStateModule = Join-Path $TempDir 'installation-state.cjs'
$PreviousInstallationAttempt = $env:DSH_TAVERN_INSTALL_ATTEMPT
$PreviousInstallationLock = $env:DSH_TAVERN_INSTALL_LOCK

$PreviousTavernAppDir = $env:DSH_TAVERN_APP_DIR
$PreviousDshHome = $env:DSH_HOME
$PreviousCliHome = $env:DSH_TAVERN_CLI_HOME
$PreviousLegacyHome = $env:DSH_TAVERN_LEGACY_DSH_HOME
$PreviousPath = $env:Path
$PreviousUpdateAttempt = $env:DSH_TAVERN_UPDATE_ATTEMPT
$PreviousTargetCommit = $env:DSH_TAVERN_TARGET_COMMIT
$PreviousReusedAppDeps = $env:DSH_TAVERN_REUSED_APP_DEPS
$PreviousNpmRegistry = $env:npm_config_registry
$PreviousPnpmRegistry = $env:pnpm_config_registry
$PreviousPnpmUpdateNotifier = $env:pnpm_config_update_notifier
$AddedProxyNames = @()
function Clear-InstallerProxyVariables {
  foreach ($ProxyName in $AddedProxyNames) { Remove-Item -LiteralPath "Env:$ProxyName" -ErrorAction SilentlyContinue }
}
$StagedInstall = $false
$AppSwapped = $false
$StoppedPreviousCli = $false
$Stager = $null
try {
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
  $OutputEncoding = [Console]::OutputEncoding
  $env:DSH_HOME = $DshRoot
  if ($InstallHost -eq 'cli') {
    $env:DSH_TAVERN_CLI_HOME = $DshRoot
    $env:DSH_TAVERN_LEGACY_DSH_HOME = $LegacyDshRoot
  }
  # Child npm/pnpm processes, including Profile and plugin installs, inherit this.
  $env:npm_config_registry = if ($env:DSH_TAVERN_NPM_REGISTRY) { $env:DSH_TAVERN_NPM_REGISTRY } else { 'https://registry.npmmirror.com' }
  # pnpm 11 reads pnpm_config_* instead of npm_config_*.
  $env:pnpm_config_registry = $env:npm_config_registry
  # A pending optional version check can keep pnpm alive after it prints Done.
  $env:pnpm_config_update_notifier = 'false'
  if ($InstallHost -in @('desktop', 'next')) {
    # Custom install folders are found through the running app or its uninstall entry.
    $DesktopNames = if ($InstallHost -eq 'next') { @('DSH NEXT') } else { @('DeepSeek Harness') }
    $DesktopUninstallEntries = @(Get-DesktopUninstallRegistryEntries)
    $DesktopCandidates = @($env:DSH_DESKTOP_APP_EXECUTABLE)
    if ($InstallHost -eq 'next') { $DesktopCandidates = @($env:DSH_TAVERN_NEXT_EXECUTABLE) }
    else {
      if ($env:DSH_DESKTOP_NODE_EXECUTABLE -and (Split-Path -Leaf $env:DSH_DESKTOP_NODE_EXECUTABLE) -notmatch '^node(\.exe)?$') { $DesktopCandidates += $env:DSH_DESKTOP_NODE_EXECUTABLE }
      try {
        $ExistingConfig = Get-Content -Raw -LiteralPath (Join-Path $AppDir '.dsh-tavern-local.json') -ErrorAction Stop | ConvertFrom-Json
        if ($ExistingConfig.host -eq 'desktop' -and $ExistingConfig.desktopExecutable -is [string] -and [IO.Path]::IsPathRooted($ExistingConfig.desktopExecutable)) {
          $DesktopCandidates += $ExistingConfig.desktopExecutable
        }
      } catch {}
    }
    $OfficialDesktopExecutable = Find-DesktopExecutable $DesktopNames $DesktopCandidates $DesktopUninstallEntries
    if (-not $OfficialDesktopExecutable) {
      if ($InstallHost -eq 'next') { throw '请用 DSH_TAVERN_NEXT_EXECUTABLE 指定 DSH NEXT 的程序路径。' }
      # A community app installed instead of the official one gets told where its installer is.
      $CommunityDesktop = @('DSH NEXT', 'DSH Desktop') | Where-Object {
        $Name = $_
        (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA ('Programs\' + $Name + '\' + $Name + '.exe'))) -or
        ($env:ProgramFiles -and (Test-Path -LiteralPath (Join-Path $env:ProgramFiles ($Name + '\' + $Name + '.exe')))) -or
        @($DesktopUninstallEntries | Where-Object { $_.DisplayName -like ($Name + '*') }).Count -gt 0 -or
        @(Get-Process -Name $Name -ErrorAction SilentlyContinue).Count -gt 0
      } | Select-Object -First 1
      if ($CommunityDesktop) { throw ('检测到社区版 ' + $CommunityDesktop + '，当前版本只支持官方 DeepSeek Harness（https://deepseek.com/harness/）。继续用社区版请改用稳定版的安装命令：https://github.com/flizzywine/dsh-tavern/blob/stable/README.md') }
      throw '请先安装官方 DeepSeek Harness（https://deepseek.com/harness/）（装在其他位置时，可用 DSH_DESKTOP_APP_EXECUTABLE 指定程序路径）'
    }
    if ($LauncherOnly) {
      if (Get-Process -Name 'DeepSeek Harness', 'DSH NEXT' -ErrorAction SilentlyContinue) { throw '请先从托盘退出 DeepSeek Harness 和 DSH NEXT，再安装酒馆启动器。' }
      $DesktopProfile = Get-Item -LiteralPath (Join-Path $DshRoot 'profiles\desktop') -Force -ErrorAction SilentlyContinue
      if (-not $DesktopProfile -or -not $DesktopProfile.PSIsContainer) {
        throw '找不到原版 desktop 配置。请打开官方 DeepSeek Harness 完成初始设置，再从托盘退出。'
      }
      if ($DesktopProfile.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw '当前使用的是切换后的配置。请打开官方 DeepSeek Harness，在「设置 → 酒馆启动器」点「重启并切换到原版 DSH」。等原版窗口打开，再从托盘退出并重试命令。'
      }
      $LauncherProfile = Get-Content -Raw -LiteralPath (Join-Path $DesktopProfile.FullName 'package.json') | ConvertFrom-Json
      foreach ($BundleName in @($LauncherProfile.dsh.profile.bundles)) {
        if ($BundleName -eq 'dsh-tavern' -or $BundleName -in @('.', '..') -or $BundleName -notmatch '^(?:@[\w.-]+/)?[\w.-]+$') { continue }
        $BundlePackage = Join-Path $DesktopProfile.FullName "node_modules/$BundleName/package.json"
        if (-not (Test-Path -LiteralPath $BundlePackage -PathType Leaf)) { continue }
        $Bundle = Get-Content -Raw -LiteralPath $BundlePackage | ConvertFrom-Json
        $PatchFile = Join-Path $DesktopProfile.FullName "node_modules/$BundleName/cordis.patch.yml"
        $OwnNext = $Bundle.repository.url -eq 'git+https://github.com/flizzywine/dsh-tavern.git' -and $Bundle.dshTavern.profileHandoff -eq $true
        $UsesBridge = $Bundle.dsh.bundle.patch -eq './cordis.patch.yml' -and (Test-Path -LiteralPath $PatchFile -PathType Leaf) -and
          (Select-String -LiteralPath $PatchFile -Pattern '^\s*-\s+id:\s+profile-bridge\s*$' -Quiet)
        if ($OwnNext -or $UsesBridge) {
          throw "请在插件页移除旧启动器 $BundleName，再安装 dsh-tavern。"
        }
      }
      if ($LauncherProfile.dependencies.'dsh-tavern' -or $LauncherProfile.dsh.profile.bundles -contains 'dsh-tavern') {
        $InstalledLauncher = Get-Content -Raw -LiteralPath (Join-Path $DesktopProfile.FullName 'node_modules/dsh-tavern/package.json') -ErrorAction SilentlyContinue | ConvertFrom-Json
        if ($InstalledLauncher.repository.url -ne 'git+https://github.com/flizzywine/dsh-tavern.git' -or
            ($InstalledLauncher.repository.directory -ne 'tavern-plugin/packages/dsh-tavern' -and $InstalledLauncher.dshTavern.profileHandoff -ne $true)) {
          throw '当前 Profile 已有同名的 dsh-tavern 插件，请检查其来源后再安装酒馆。'
        }
      }
      $DesktopCli = if ($InstallHost -eq 'next') { 'resources\app.asar\node_modules\@deepseek-ai\dsh\lib\bin.js' } else { 'resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js' }
      $DesktopCli = Join-Path (Split-Path -Parent $OfficialDesktopExecutable) $DesktopCli
      $LauncherUrl = 'https://github.com/flizzywine/dsh-tavern/releases/download/launcher-current/dsh-tavern.tgz'
      $PreviousNodeMode = $env:ELECTRON_RUN_AS_NODE
      try {
        $env:ELECTRON_RUN_AS_NODE = '1'
        & $OfficialDesktopExecutable --expose-internals $DesktopCli plugin --profile desktop add $LauncherUrl | Out-Host
        Assert-LastCommand '安装酒馆启动器失败。'
      } finally {
        $env:ELECTRON_RUN_AS_NODE = $PreviousNodeMode
      }
      Write-Host '酒馆启动器已安装。打开桌面，进入「设置 → 酒馆启动器 → 安装酒馆」。'
      return
    }
    $FirstDesktopInstall = -not (Test-DesktopLinked)
    if (-not $env:DSH_TAVERN_PUBLISH_GATE) { $ReopenDesktop = Close-DesktopForFirstInstall }
    New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
    $OfficialDesktopModuleSource = @'
// Bootstrap for official DeepSeek Harness only. Electron reads packaged app.asar files.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const OFFICIAL = '@deepseek-ai/dsh-desktop';
const NEXT = 'dsh-desktop-next';
const APP_NAMES = ['DeepSeek Harness'];
// Read archive metadata under plain Node as well, so unsupported hosts fail before mutation.
function withoutAsar(fn) { const prev = process.noAsar; process.noAsar = true; try { return fn(); } finally { process.noAsar = prev; } }
const asarHeaderCache = new Map();
function readAsarHeader(archive) {
  const st = fs.statSync(archive);
  const stamp = `${st.size}:${st.mtimeMs}`;
  const cached = asarHeaderCache.get(archive);
  if (cached && cached.stamp === stamp) return cached;
  const fd = fs.openSync(archive, 'r');
  try {
    const sizes = Buffer.alloc(16);
    fs.readSync(fd, sizes, 0, 16, 0);
    const headerSize = sizes.readUInt32LE(4), jsonSize = sizes.readUInt32LE(12);
    const json = Buffer.alloc(jsonSize);
    fs.readSync(fd, json, 0, jsonSize, 16);
    const parsed = { stamp, headerSize, header: JSON.parse(json.toString('utf8')) };
    asarHeaderCache.set(archive, parsed);
    return parsed;
  } finally { fs.closeSync(fd); }
}
function asarRead(archive, relative, contents) { return withoutAsar(() => {
  try {
    const { headerSize, header } = readAsarHeader(archive);
    let entry = header;
    for (const part of relative.split(/[\\/]/).filter(Boolean)) entry = entry?.files?.[part];
    if (!entry || entry.files) return null;
    if (!contents) return '';
    if (entry.unpacked || !Number.isSafeInteger(Number(entry.offset))) return null;
    const fd = fs.openSync(archive, 'r');
    try {
      const data = Buffer.alloc(entry.size);
      fs.readSync(fd, data, 0, entry.size, 8 + headerSize + Number(entry.offset));
      return data.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; } });
}
// Split a path at the archive that contains it; null when it is not inside one. A directory named
// *.asar is not told apart here: exists() finds its files directly, and asarRead fails on it.
// (A trailing-separator check does not work: on Windows "app.asar\\" exists for the file too.)
function inAsar(file) {
  const match = /^(.*?\.asar)[\\/](.+)$/.exec(file);
  return match ? { archive: match[1], relative: match[2] } : null;
}
// A file the runner can load: on disk, or inside app.asar (readable under Electron only).
function exists(file) {

  const packed = inAsar(file);
  if (packed !== null) return withoutAsar(() => fs.existsSync(packed.archive)) && asarRead(packed.archive, packed.relative, false) !== null;
  return withoutAsar(() => fs.existsSync(file));


}
function packageName(app) {
  try { if (app.endsWith('.asar')) return String(JSON.parse(asarRead(app, 'package.json', true) || '{}').name || ''); } catch { return ''; }
  try { return withoutAsar(() => JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).name || ''); } catch { return ''; }

}
function layout(executable, platform = process.platform) {
  const resources = platform === 'darwin' ? path.resolve(path.dirname(executable), '../Resources') : path.join(path.dirname(executable), 'resources');
  const unpacked = path.join(resources, 'app'), packed = path.join(resources, 'app.asar');
  const app = fs.existsSync(path.join(unpacked, 'package.json')) ? unpacked : packed;
  const name = packageName(app);
  if (name === NEXT) {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const runtime = path.join(resources, 'runtime', arch, 'primary-runtime');
    return { resources, app, name, host: app, bootstrap: path.join(app, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), pnpm: path.join(runtime, 'dependencies', 'pnpm', 'bin', 'pnpm.mjs') };
  }
  const host = path.join(app, 'dsh');
  return { resources, app, name, host, bootstrap: path.join(host, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'), pnpm: path.join(resources, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs') };
}
function prepare({ executable, home, env = process.env, platform = process.platform, host = 'desktop' }) {
  if (!executable || !home) throw Error('请先安装官方 DeepSeek Harness，并指定安装目录');
  const paths = layout(executable, platform);
  if (paths.name !== (host === 'next' ? NEXT : OFFICIAL)) throw Error((host === 'next' ? 'Next 安装需要 DSH NEXT：' : '桌面版仅支持官方 DeepSeek Harness：') + executable
    + '（读到的应用包名：' + (paths.name || '无法读取') + '，应用目录：' + paths.app + '）');
  const bootstrap = paths.bootstrap;
  for (const file of [bootstrap, paths.pnpm]) if (!exists(file)) throw Error('桌面运行时不完整：' + file);
  const runner = executable;
  const dshRunner = runner, pnpmRunner = runner;
  const runnerOf = name => name === 'dsh' ? dshRunner : name === 'pnpm' ? pnpmRunner : runner;
  const variableOf = name => name === 'dsh' ? 'DSH_DESKTOP_DSH_RUNNER' : name === 'pnpm' ? 'DSH_DESKTOP_PNPM_RUNNER' : 'DSH_DESKTOP_NODE_EXECUTABLE';
  const bin = path.join(home, 'tools', host === 'next' ? 'desktop-next' : 'official-desktop', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  for (const [name, entry] of [['node', null], ['pnpm', paths.pnpm], ['dsh', bootstrap]]) {
    const file = path.join(bin, name + (platform === 'win32' ? '.cmd' : ''));
    const text = platform === 'win32'
      ? '@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"%' + variableOf(name) + '%" --expose-internals ' + (entry ? '"%' + (name === 'dsh' ? 'DSH_DESKTOP_DSH_BOOTSTRAP' : 'DSH_DESKTOP_PNPM_ENTRY') + '%" ' : '') + '%*\r\nexit /b %errorlevel%\r\n'
      : '#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ' + quote(runnerOf(name)) + ' --expose-internals ' + (entry ? quote(entry) + ' ' : '') + '"$@"\n';
    let existing = null;
    try { existing = fs.readFileSync(file, 'utf8'); } catch {}
    if (existing !== text) fs.writeFileSync(file, text, { mode: 0o755 });
  }
  const key = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH';
  // NODE_EXECUTABLE runs installer code and `node`; PNPM_RUNNER runs pnpm; DSH_RUNNER runs the DSH entry.
  return { DSH_HOME: path.resolve(home), DSH_DESKTOP_NODE_EXECUTABLE: runner, DSH_DESKTOP_APP_EXECUTABLE: executable,
    DSH_DESKTOP_PNPM_RUNNER: pnpmRunner, DSH_DESKTOP_DSH_RUNNER: dshRunner, DSH_DESKTOP_DSH_BOOTSTRAP: bootstrap, DSH_DESKTOP_PNPM_ENTRY: paths.pnpm,
    DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: path.join(paths.host, 'package.json'),
    [key]: bin + (platform === 'win32' ? ';' : ':') + (env[key] || '') };
}
function discoverNext(env = process.env) {
  const executable = env.DSH_TAVERN_NEXT_EXECUTABLE || (process.versions.electron ? process.execPath : undefined);
  if (!executable || !path.isAbsolute(executable) || !fs.existsSync(executable) || layout(executable).name !== NEXT) {
    throw Error('请用 DSH_TAVERN_NEXT_EXECUTABLE 指定已安装的 DSH NEXT 程序绝对路径');
  }
  return executable;
}
function isOfficialDesktop(executable, platform) { return layout(executable, platform).name === OFFICIAL; }
function discover(env = process.env, platform = process.platform, configuredExecutable) {
  // A standalone node executable is not a desktop host.
  const node = env.DSH_DESKTOP_NODE_EXECUTABLE && !/^node(\.exe)?$/i.test(path.basename(env.DSH_DESKTOP_NODE_EXECUTABLE)) ? env.DSH_DESKTOP_NODE_EXECUTABLE : undefined;
  const candidates = [env.DSH_DESKTOP_APP_EXECUTABLE, node, env === process.env && process.versions.electron ? process.execPath : undefined];
  if (typeof configuredExecutable === 'string' && path.isAbsolute(configuredExecutable)) candidates.push(configuredExecutable);
  for (const app of APP_NAMES) {
    if (platform === 'darwin') candidates.push(`/Applications/${app}.app/Contents/MacOS/${app}`, path.join(require('node:os').homedir(), `Applications/${app}.app/Contents/MacOS/${app}`));
    if (platform === 'win32' && process.platform !== 'win32') for (const root of [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles]) if (root) candidates.push(path.join(root, app, app + '.exe'));
  }
  const isFile = file => { try { return typeof file === 'string' && fs.statSync(file).isFile(); } catch { return false; } };
  let executable = candidates.find(isFile);
  if (!executable && platform === 'win32' && process.platform === 'win32') {
    // Share registry and portable discovery with the standalone Windows installer.
    const script = fs.readFileSync(path.join(__dirname, 'windows-desktop-discovery.ps1'), 'utf8')
      + "\n[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Find-DesktopExecutable @('DeepSeek Harness') @() @(Get-DesktopUninstallRegistryEntries)";
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true, timeout: 5000, env });
    const found = result.status === 0 && result.stdout.trim();
    if (isFile(found)) executable = found;
  }
  if (!executable) throw Error('找不到官方 DeepSeek Harness；请先安装，或用 DSH_DESKTOP_APP_EXECUTABLE 指定程序路径');
  return executable;
}
// Installer code always runs under the official app's Electron.
function runner(executable) { return executable; }
module.exports = { layout, prepare, discover, discoverNext, isOfficialDesktop, runner, APP_NAMES };
if (require.main === module) {
  try {
    const host = process.argv.includes('--next') ? 'next' : 'desktop';
    const result = prepare({ executable: process.versions.electron ? process.execPath : host === 'next' ? discoverNext() : discover(), home: process.argv[2], host });
    if (process.argv.includes('--shell')) for (const [key, value] of Object.entries(result)) console.log('export ' + key + "='" + value.replaceAll("'", "'\\''") + "'");
    else console.log(JSON.stringify(result));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
'@
    $OfficialDesktopModule = Join-Path $TempDir 'official-desktop-runtime.cjs'
    [IO.File]::WriteAllText($OfficialDesktopModule, $OfficialDesktopModuleSource, (New-Object Text.UTF8Encoding($false)))
    $PreviousElectronNode = $env:ELECTRON_RUN_AS_NODE
    try {
      $env:ELECTRON_RUN_AS_NODE = '1'
      # The desktop app is a GUI-subsystem program: & neither waits for it nor sets
      # $LASTEXITCODE, so the check failed every time. Run it as a waited child process.
      $DesktopStart = New-Object System.Diagnostics.ProcessStartInfo
      # Use the official desktop Electron runtime.
      $DesktopRunner = $OfficialDesktopExecutable
      $env:DSH_DESKTOP_APP_EXECUTABLE = $OfficialDesktopExecutable
      $DesktopStart.FileName = $DesktopRunner
      $DesktopArguments = @('--expose-internals', $OfficialDesktopModule, $DshRoot)
      if ($InstallHost -eq 'next') { $DesktopArguments += '--next' }
      $DesktopStart.Arguments = ($DesktopArguments | ForEach-Object { '"' + ($_ -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' }) -join ' '
      $DesktopStart.UseShellExecute = $false
      $DesktopStart.CreateNoWindow = $true
      $DesktopStart.RedirectStandardOutput = $true
      $DesktopStart.RedirectStandardError = $true
      $DesktopStart.StandardOutputEncoding = $DesktopStart.StandardErrorEncoding = New-Object Text.UTF8Encoding($false)
      $DesktopProcess = [System.Diagnostics.Process]::Start($DesktopStart)
      $DesktopErrors = $DesktopProcess.StandardError.ReadToEndAsync()
      $DesktopEnvironment = $DesktopProcess.StandardOutput.ReadToEnd()
      $DesktopProcess.WaitForExit()
      if ($DesktopProcess.ExitCode -ne 0) { throw ('桌面运行环境校验失败：' + $DesktopErrors.Result.Trim()) }
      ($DesktopEnvironment | ConvertFrom-Json).PSObject.Properties | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, [string]$_.Value, 'Process') }
    } finally { $env:ELECTRON_RUN_AS_NODE = $PreviousElectronNode }
  }
  if (-not (Test-Command 'node')) {
    Start-Process 'https://nodejs.org/'
    throw "未找到 Node.js。请安装 Node.js $MinNodeVersion 或更高版本，然后重新运行本命令。"
  }

  $NodeVersionText = (& node --version).Trim()
  $NodeVersion = [version]$NodeVersionText.TrimStart('v')
  if ($NodeVersion -lt [version]$MinNodeVersion) {
    throw "Node.js 版本过低，安装需要 $MinNodeVersion 或更高版本（当前：$NodeVersionText）。"
  }
  # Reserve before installation markers, persistent PATH, logs or source writes.
  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  [IO.File]::WriteAllText($InstallationStateModule, $InstallationStateModuleSource, (New-Object Text.UTF8Encoding($false)))
  $OwnerArguments = @($InstallationStateModule, 'acquire', '--home', $DshRoot, '--pid', [string]$PID, '--source', $AppDir)
  if ($env:DSH_TAVERN_INSTALL_ATTEMPT) { $OwnerArguments += @('--attempt', $env:DSH_TAVERN_INSTALL_ATTEMPT) }
  $OwnerJson = & node @OwnerArguments
  Assert-LastCommand '已有安装任务占用此目录，尚未安全结束。'
  $InstallationOwner = ($OwnerJson -join "`n") | ConvertFrom-Json
  $env:DSH_TAVERN_INSTALL_ATTEMPT = $InstallationOwner.attemptId
  $env:DSH_TAVERN_INSTALL_LOCK = $InstallationOwner.lockDir
  # Resolve under the installation lease before any source/profile writes.
  $InstallationLocationModule = Join-Path $TempDir 'installation-location.cjs'
  [IO.File]::WriteAllText($InstallationLocationModule, $InstallationLocationModuleSource, (New-Object Text.UTF8Encoding($false)))
  # Keep stdout exclusively for the resolved path; surface the resolver's actual
  # reason instead of classifying every filesystem failure as a migration error.
  $LocationErrorFile = Join-Path $TempDir 'installation-location-error.log'
  $PreviousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $ResolvedAppDir = & node $InstallationLocationModule $DshRoot $env:DSH_TAVERN_APP_DIR 2> $LocationErrorFile
    $LocationExitCode = $LASTEXITCODE
  } finally { $ErrorActionPreference = $PreviousPreference }
  if ($LocationExitCode -ne 0) {
    $LocationReason = (Get-Content -LiteralPath $LocationErrorFile -Raw -ErrorAction SilentlyContinue)
    if ([string]::IsNullOrWhiteSpace($LocationReason)) { $LocationReason = '无法验证安装目录；请检查目录权限与链接。' }
    throw "安装目录安全检查失败，未修改安装：$LocationReason"
  }
  $AppDir = ($ResolvedAppDir -join "`n").Trim()
  $env:DSH_TAVERN_APP_DIR = $AppDir
  if ($InstallHost -eq 'cli') {
    Set-Content -LiteralPath (Join-Path $DshRoot '.dsh-tavern-install-root') -Value 'cli-v1'
  }
  $GitCommand = Resolve-Command 'git'
  $NpmCommand = Resolve-Command 'npm'
  if ($InstallHost -eq 'cli' -and $null -eq $NpmCommand) { throw '未找到 npm，请重新安装 Node.js。' }

  if ($InstallHost -eq 'cli') {
    $env:Path = "$RuntimeRoot;$env:Path"
    $env:DSH_TAVERN_BIN_DIR = $CommandBin
    $env:Path = "$CommandBin;$env:Path"
    $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $UserEntries = @($UserPath -split ';' | Where-Object { $_ -ne '' })
    if (-not ($UserEntries | Where-Object { $_.TrimEnd('\') -ieq $CommandBin.TrimEnd('\') })) {
      $NewUserPath = (@($UserEntries) + $CommandBin) -join ';'
      [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
    }
  }

  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  # node, curl, git and pnpm ignore the Windows system proxy; export it as HTTP(S)_PROXY
  # when none is set (bin/download.cjs proxy-env). Detection must never block installation.
  $PreviousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    foreach ($ProxyLine in @(& node (Get-DownloadModule) proxy-env 2>$null)) {
      if ([string]$ProxyLine -match '^([A-Z_]+)=(.*)$') {
        $ProxyPath = "Env:$($Matches[1])"
        if (-not (Test-Path -LiteralPath $ProxyPath)) {
          Set-Item -LiteralPath $ProxyPath -Value $Matches[2]
          $AddedProxyNames += $Matches[1]
        }
      }
      elseif ([string]$ProxyLine -like 'DSH_STATUS *') { Write-InstallStatus ([string]$ProxyLine).Substring(11) }
    }
  } catch { Write-Warning "无法读取系统代理设置：$($_.Exception.Message)" }
  finally { $ErrorActionPreference = $PreviousPreference }
  $UpdateLogRoot = if ($env:DSH_TAVERN_UPDATE_LOG_ROOT) { $env:DSH_TAVERN_UPDATE_LOG_ROOT } else { Join-Path $DshRoot 'profile-data/tavern/data' }
  $UpdateAttempt = if ($env:DSH_TAVERN_UPDATE_ATTEMPT) { $env:DSH_TAVERN_UPDATE_ATTEMPT } else { $env:DSH_TAVERN_INSTALL_ATTEMPT }
  $env:DSH_TAVERN_UPDATE_ATTEMPT = $UpdateAttempt
  $UpdateLogger = Join-Path $TempDir 'update-log.cjs'
  [IO.File]::WriteAllText($UpdateLogger, @'
const fs=require('node:fs'),path=require('node:path');
try {
 const [root,event,step,exitCode,startedAt,file]=process.argv.slice(2).map(v=>v==='-'?'':v);
 const clean=value=>String(value||'').replace(/https?:\/\/[^\s<>"')]+/g,raw=>{try{const u=new URL(raw);return u.origin+u.pathname}catch{return '[URL]'}}).replace(/Bearer\s+[^\s,;]+/gi,'Bearer [redacted]').replace(/((?:authorization|token|password|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi,'$1[redacted]');
 let output=file&&fs.existsSync(file)?clean(fs.readFileSync(file,'utf8')):'';
 const outputCharacters=output.length;
 if(output.length>6000)output=output.slice(0,3000)+'\n[中间输出省略]\n'+output.slice(-3000);
 const record={at:new Date().toISOString(),pid:process.ppid,attemptId:process.env.DSH_TAVERN_UPDATE_ATTEMPT,event,step,exitCode:exitCode===''?undefined:Number(exitCode),durationMs:startedAt?Date.now()-Number(startedAt):undefined,output,outputCharacters};
 fs.mkdirSync(root,{recursive:true});const target=path.join(root,'update-diagnostics.jsonl');
 try{if(fs.statSync(target).size>1048576){try{fs.unlinkSync(target+'.1')}catch{}fs.renameSync(target,target+'.1')}}catch{}
 fs.appendFileSync(target,JSON.stringify(record)+'\n');
}catch{process.exitCode=1}
'@, (New-Object Text.UTF8Encoding($false)))
  function Write-UpdateLog([string]$Event, [string]$Step, [string]$Code = '', [string]$Started = '', [string]$OutputFile = '') {
    try {
      $LogArgs = @($UpdateLogRoot, $Event, $Step, $Code, $Started, $OutputFile) | ForEach-Object { if ($_ -eq '') { '-' } else { $_ } }
      & node $UpdateLogger @LogArgs *> $null
      if ($LASTEXITCODE -eq 0) { return }
    } catch {}
    # Logging must still work when the Desktop Node shim itself is broken.
    try {
      $Text = if ($OutputFile -and (Test-Path -LiteralPath $OutputFile)) { [IO.File]::ReadAllText($OutputFile) } else { '' }
      $Text = [regex]::Replace($Text, 'https?://[^\s<>"'')]+', { param($m) try { $u = [Uri]$m.Value; $u.GetLeftPart([UriPartial]::Authority) -replace '://[^/]*@', '://' } catch { '[URL]' } })
      $Text = $Text -replace '(?i)Bearer\s+[^\s,;]+', 'Bearer [redacted]' -replace '(?i)((?:authorization|token|password|api[_-]?key)\s*[:=]\s*)[^\s,;]+', '$1[redacted]'
      $Count = $Text.Length
      if ($Count -gt 6000) { $Text = $Text.Substring(0,3000) + "`n[中间输出省略]`n" + $Text.Substring($Count-3000) }
      $Record = @{ at = [DateTime]::UtcNow.ToString('o'); attemptId = $env:DSH_TAVERN_UPDATE_ATTEMPT; event = $Event; step = $Step; output = $Text; outputCharacters = $Count }
      if ($Code -ne '') { $Record.exitCode = [int]$Code }
      if ($Started -ne '') { $Record.durationMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$Started }
      New-Item -ItemType Directory -Force -Path $UpdateLogRoot | Out-Null
      $LogPath = Join-Path $UpdateLogRoot 'update-diagnostics.jsonl'
      if ((Test-Path -LiteralPath $LogPath) -and (Get-Item -LiteralPath $LogPath).Length -gt 1048576) { Move-Item -LiteralPath $LogPath -Destination "$LogPath.1" -Force }
      [IO.File]::AppendAllText($LogPath, (($Record | ConvertTo-Json -Compress) + "`n"), (New-Object Text.UTF8Encoding($false)))
    } catch { Write-Warning "诊断日志写入失败：$($_.Exception.Message)" }
  }
  function Assert-InstallFiles([string]$Root) {
    foreach ($Relative in @('package.json', 'pnpm-lock.yaml', 'bin\dsh-compatibility.mjs', 'tavern-plugin\lib\domain\host-compatibility.js', 'bin\dsh-tavern.mjs', 'config\dsh-compatibility.json')) {
      $Required = Join-Path $Root $Relative
      if (-not (Test-Path -LiteralPath $Required -PathType Leaf)) { throw "安装文件不完整，缺少：$Required" }
    }
  }
  function Invoke-UpdateGit([string]$Step, [string[]]$GitArgs) {
    $Started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $GitStatus = switch ($Step) { 'git.clone' { '下载代码：首次获取 GitHub 运行代码…' } 'git.fetch' { '下载代码：正在同步 GitHub 最新版本…' } 'git.archive' { '下载代码：正在准备 Git 运行文件…' } default { '下载代码：正在检查 Git 源…' } }
    Write-InstallStatus $GitStatus
    Write-UpdateLog 'installer.stage.started' $Step
    $PreviousPreference = $ErrorActionPreference
    $Output = @()
    $Code = 1
    try {
      $ErrorActionPreference = 'Continue'
      $LastGitProgress = ''
      $TimeoutMs = if ($Step -in @('git.fetch', 'git.archive')) { 60000 } else { 10000 }
      $Output = @(& node (Get-DownloadModule) run-git $TimeoutMs $GitCommand -c http.lowSpeedLimit=1024 -c http.lowSpeedTime=12 @GitArgs 2>&1 | ForEach-Object {
        $GitLine = [string]$_
        if ($GitLine -match '(Receiving objects|Resolving deltas):\s+(\d+)%') {
          $GitProgress = if ($Matches[1] -eq 'Receiving objects') { "GitHub 接收文件：$($Matches[2])%（当前步骤）" } else { "Git 整理文件：$($Matches[2])%（当前步骤）" }
          if ($GitProgress -ne $LastGitProgress) { Write-InstallStatus $GitProgress; $LastGitProgress = $GitProgress }
        }
        $_
      })
      $Code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $PreviousPreference }
    $OutputFile = Join-Path $TempDir 'git.output'
    [IO.File]::WriteAllText($OutputFile, ($Output -join "`n"), (New-Object Text.UTF8Encoding($false)))
    $Event = if ($Code -eq 0) { 'installer.stage.succeeded' } else { 'installer.stage.failed' }
    Write-UpdateLog $Event $Step ([string]$Code) ([string]$Started) $OutputFile
    if ($Code -ne 0) { throw "Git 步骤失败：$Step（退出码 $Code）：$($Output -join "`n")" }
    return ($Output -join "`n")
  }
  function Invoke-InstallCommand([string]$Step, [string]$Command, [string[]]$CommandArgs, [switch]$CaptureOutput, [int]$TimeoutMs = 600000) {
    $Started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    Write-UpdateLog 'installer.stage.started' $Step
    $OutputFile = Join-Path $TempDir 'command.output'
    $ErrorFile = Join-Path $TempDir 'command.error'
    [IO.File]::WriteAllText($OutputFile, '')
    [IO.File]::WriteAllText($ErrorFile, '')
    # The launcher start intentionally creates a long-lived service. The stager
    # performs the synchronous swap and recovery inside the existing installer.
    $Supervisor = $null
    if ($Step -notin @('service.start', 'files.swap')) {
      $SupervisorCandidates = @()
      if ($null -ne $SourceDir) { $SupervisorCandidates += (Join-Path $SourceDir.FullName 'bin\installation-process.mjs') }
      if ($AppDir) { $SupervisorCandidates += (Join-Path $AppDir 'bin\installation-process.mjs') }
      foreach ($Candidate in $SupervisorCandidates) {
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) { $Supervisor = $Candidate; break }
      }
    }
    if ($Supervisor) {
      $CommandArgs = @($Supervisor, '--run', $Step, [string]$TimeoutMs, $Command) + $CommandArgs
      $Command = 'node'
    }
    $PreviousPreference = $ErrorActionPreference
    $Code = 1
    $InvocationError = ''
    # At a console these steps show only their progress, every few seconds; everything else is logged.
    $Quiet = $FriendlyOutput -and $Step -in @('source.incremental', 'source.cdn-archive', 'source.files', 'dependencies.install', 'dependencies.relink', 'profile.install', 'profile.prepare-next')
    $PackageLabel = if ($Step -like 'profile.*') { '本地配置' } else { '安装依赖' }
    $ShownAt = [DateTime]::MinValue
    try {
      $ErrorActionPreference = 'Continue'
      & $Command @CommandArgs 2>&1 | ForEach-Object {
        $Line = [string]$_
        if ($_ -is [System.Management.Automation.ErrorRecord]) {
          [IO.File]::AppendAllText($ErrorFile, "$Line`n")
          if (-not $Quiet) { Write-Host $Line }
        } else {
          [IO.File]::AppendAllText($OutputFile, "$Line`n")
          if ($Line -like 'DSH_STATUS *') {
            $StatusText = $Line.Substring(11)
            if ($FriendlyOutput -or $Step -eq 'source.cdn-archive') { Write-InstallStatus $StatusText }
            else {
              if ($env:DSH_TAVERN_PUBLISH_GATE) {
                [IO.File]::WriteAllText(($env:DSH_TAVERN_PUBLISH_GATE + '.progress'), $StatusText, (New-Object Text.UTF8Encoding($false)))
              }
              if (-not $CaptureOutput) { Write-Host $Line }
            }
          }
          elseif ($Line -match '^Progress: resolved (\d+), reused (\d+), downloaded (\d+), added (\d+)') {
            if (($Quiet -or $env:DSH_TAVERN_PUBLISH_GATE) -and ($Line -like '*, done*' -or ([DateTime]::Now - $ShownAt).TotalSeconds -ge 5)) {
              $ShownAt = [DateTime]::Now
              Write-InstallStatus ("$PackageLabel：已装 $($Matches[4]) 个包（本地复用 $($Matches[2])，新下载 $($Matches[3])）")
            } elseif (-not $Quiet -and -not $CaptureOutput) { Write-Host $Line }
          }
          elseif (-not $Quiet -and -not $CaptureOutput) { Write-Host $Line }
        }
      }
      $Code = $LASTEXITCODE
    } catch { $InvocationError = $_.Exception.ToString() }
    finally { $ErrorActionPreference = $PreviousPreference }
    $Stdout = if (Test-Path $OutputFile) { [IO.File]::ReadAllText($OutputFile) } else { '' }
    $Stderr = if (Test-Path $ErrorFile) { [IO.File]::ReadAllText($ErrorFile) } else { '' }
    $Combined = "$Stdout`n$Stderr`n$InvocationError".Trim()
    [IO.File]::WriteAllText($OutputFile, $Combined, (New-Object Text.UTF8Encoding($false)))
    $Event = if ($Code -eq 0) { 'installer.stage.succeeded' } else { 'installer.stage.failed' }
    Write-UpdateLog $Event $Step ([string]$Code) ([string]$Started) $OutputFile
    if ($Code -ne 0) {
      # The output was shown as it ran and is in the diagnostics log: surface the actionable error tail.
      if ($CaptureOutput) { throw "步骤 $Step 失败（退出码 $Code）。`n$Combined" }
      $MeaningfulLines = @($Combined -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object {
        $_ -and $_ -notmatch '^(?:INSTALLATION_PROCESS_FAILED|DSH_STATUS |Progress:|Node\.js v\d|ELIFECYCLE|at\s+\S)'
      })
      $Reason = ($MeaningfulLines | Select-Object -Last 6) -join ' | '
      if ($Reason.Length -gt 600) { $Reason = $Reason.Substring($Reason.Length - 600) }
      throw ("步骤 $Step 失败（退出码 $Code）" + $(if ($Reason) { "：$Reason" } else { '。' }))
    }
    if ($CaptureOutput) { return $Stdout.Trim() }
  }
  function Invoke-PnpmInstall([string]$Step, [string[]]$PnpmArgs, [int]$TimeoutMs = 600000) {
    try {
      Invoke-InstallCommand $Step $PnpmCommand $PnpmArgs -TimeoutMs $TimeoutMs
    } catch {
      Assert-InstallationActive
      if (-not $env:DSH_TAVERN_NPM_REGISTRY -and $env:npm_config_registry -ne 'https://registry.npmjs.org') {
        Write-InstallStatus '安装依赖：默认镜像源安装失败，正在切换到官方源重试…'
        $SavedNpm = $env:npm_config_registry
        $SavedPnpm = $env:pnpm_config_registry
        try {
          $env:npm_config_registry = 'https://registry.npmjs.org'
          $env:pnpm_config_registry = 'https://registry.npmjs.org'
          Invoke-InstallCommand ($Step + '.fallback') $PnpmCommand $PnpmArgs -TimeoutMs $TimeoutMs
          return
        } finally {
          $env:npm_config_registry = $SavedNpm
          $env:pnpm_config_registry = $SavedPnpm
        }
      }
      throw
    }
  }
  function Assert-InstallationActive {
    & node $InstallationStateModule check --home $DshRoot --attempt $InstallationOwner.attemptId
    Assert-LastCommand '安装任务已中止或子进程尚未安全结束。'
  }
  function Get-GitHubArchive {
    Write-InstallStatus '下载代码：正在下载 GitHub 压缩包…'
    Write-UpdateLog 'installer.stage.started' 'source.github.archive'
    try {
      Invoke-SourceDownload $ArchiveUrl $ArchivePath
      Write-UpdateLog 'installer.stage.succeeded' 'source.github.archive' '0'
      return $true
    } catch {
      $ArchiveErrorFile = Join-Path $TempDir 'github-archive.error'
      [IO.File]::WriteAllText($ArchiveErrorFile, $_.Exception.Message)
      Write-UpdateLog 'installer.stage.failed' 'source.github.archive' '1' '' $ArchiveErrorFile
      Write-Warning ("GitHub 压缩包下载失败，正在切换下载方式：" + $_.Exception.Message)
      return $false
    }
  }
  Write-UpdateLog 'installer.started' 'bootstrap'
  if (-not $FriendlyOutput) { Write-Host "更新诊断日志：$UpdateLogRoot/update-diagnostics.jsonl" }
  $ArchivePath = Join-Path $TempDir 'app.zip'
  $ExtractDir = Join-Path $TempDir 'extract'
  $PublishedManifest = Join-Path $TempDir 'published-runtime.json'
  $UsedGit = $false
  $UsedArchive = $false
  $UsedCdn = $false
  if ($env:DSH_TAVERN_OFFLINE_ARCHIVE) {
    if (-not (Test-Path -LiteralPath $env:DSH_TAVERN_OFFLINE_ARCHIVE -PathType Leaf)) {
      throw "找不到离线安装包：$($env:DSH_TAVERN_OFFLINE_ARCHIVE)"
    }
    Write-InstallStatus '离线安装：正在校验并解压离线安装包…'
    $OfflineSource = Join-Path $TempDir 'offline-source'
    Invoke-InstallCommand 'source.offline' 'node' @((Get-DownloadModule), 'extract-offline', $env:DSH_TAVERN_OFFLINE_ARCHIVE, $PublishedManifest, $OfflineSource)
    $TargetCommit = [string]([IO.File]::ReadAllText($PublishedManifest) | ConvertFrom-Json).revision
    $env:DSH_TAVERN_TARGET_COMMIT = $TargetCommit
    $CdnSource = $OfflineSource
    $UsedCdn = $true
  } else {
    Write-InstallStatus '正在确认已发布的酒馆版本…'
    Invoke-InstallCommand 'source.manifest' 'node' @((Get-DownloadModule), 'manifest', $CdnMetadataUrl, $PublishedManifest, '--min-version', $InstallerVersion)
    $TargetCommit = [string]([IO.File]::ReadAllText($PublishedManifest) | ConvertFrom-Json).revision
    $env:DSH_TAVERN_TARGET_COMMIT = $TargetCommit
    $ArchiveUrl = if ($env:DSH_TAVERN_ARCHIVE_URL) { $env:DSH_TAVERN_ARCHIVE_URL } else { "https://codeload.github.com/$Repository/zip/$TargetCommit" }
  }
  if (-not $UsedCdn -and -not $env:DSH_TAVERN_ARCHIVE_URL -and (Test-Path -LiteralPath (Join-Path $AppDir 'package.json') -PathType Leaf)) {
    $IncrementalSource = Join-Path $TempDir 'incremental-source'
    try {
      Invoke-InstallCommand 'source.incremental' 'node' @((Get-DownloadModule), 'runtime', $CdnMetadataUrl, $CdnRootUrl, $IncrementalSource, $AppDir, '--manifest-file', $PublishedManifest, '--mode', 'incremental')
      $CdnSource = $IncrementalSource
      $UsedCdn = $true
    } catch {
      Assert-InstallationActive
      Write-InstallStatus '运行文件增量更新未完成，正在切换完整下载…'
    }
  }
  $PreferArchive = $false
  if (-not $UsedCdn -and -not $env:DSH_TAVERN_ARCHIVE_URL -and -not $env:DSH_TAVERN_GIT_URL) {
    Write-InstallStatus '下载代码：正在检测运行包下载地址…'
    $NetworkSource = & node (Get-DownloadModule) probe-archives $PublishedManifest $CdnRootUrl $ArchiveUrl
    if ($LASTEXITCODE -eq 0) {
      $PreferArchive = $NetworkSource -ne 'git'
      if ($NetworkSource -notin @('git', 'github')) {
        $CdnSource = Join-Path $TempDir 'cdn-archive-source'
        try {
          Invoke-InstallCommand 'source.cdn-archive' 'node' @((Get-DownloadModule), 'runtime', $CdnMetadataUrl, $CdnRootUrl, $CdnSource, '--manifest-file', $PublishedManifest, '--mode', 'archive', '--archive-url', $NetworkSource, '--stall', '12')
          $UsedCdn = $true
        } catch {
          Assert-InstallationActive
          Write-InstallStatus '发布压缩包下载未完成，正在切换下载方式…'
        }
      }
    }
  }
  if (-not $UsedCdn -and $PreferArchive) { $UsedArchive = Get-GitHubArchive }
  if (-not $UsedCdn -and -not $UsedArchive -and $null -ne $GitCommand) {
    try {
      Write-InstallStatus '下载代码：正在连接 GitHub，使用 Git 增量同步…'
      New-Item -ItemType Directory -Force -Path (Split-Path $SourceCache -Parent) | Out-Null
      if (-not (Test-Path (Join-Path $SourceCache 'HEAD'))) {
        Invoke-UpdateGit 'git.init' @('init', '--bare', $SourceCache) | Write-Host
      }
      Invoke-UpdateGit 'git.remote' @("--git-dir=$SourceCache", 'config', 'remote.origin.url', $RepositoryUrl) | Write-Host
      Invoke-UpdateGit 'git.fetch' @("--git-dir=$SourceCache", 'fetch', '--progress', '--filter=blob:none', '--depth', '1', 'origin', $TargetCommit) | Write-Host
      Invoke-UpdateGit 'git.archive' (@('-c', 'core.autocrlf=false', '-c', 'core.eol=lf', "--git-dir=$SourceCache", 'archive', '--format=zip', "--output=$ArchivePath", $TargetCommit, '--') + $RuntimePaths) | Write-Host
      $UsedGit = $true
    }
    catch {
      Write-InstallStatus 'Git 同步失败或连接过慢，正在切换下载方式…'
      Write-Warning ("Git 增量同步失败：" + $_.Exception.Message)
    }
  }
  if (-not $UsedCdn -and -not $UsedArchive -and $null -eq $GitCommand) {
    Write-UpdateLog 'installer.stage.failed' 'git.unavailable' '127'
    Write-InstallStatus '下载代码：未找到 Git，正在尝试备用源…'
  }
  if (-not $UsedCdn -and -not $UsedGit -and -not $PreferArchive) { $UsedArchive = Get-GitHubArchive }
  if (-not $UsedCdn -and -not $UsedGit -and -not $UsedArchive -and $UpdateSource -ne 'github') {
    try {
      Write-InstallStatus '下载代码：GitHub 压缩包不可用，正在连接 jsDelivr 备用源…'
      Write-UpdateLog 'installer.stage.started' 'source.jsdelivr'
      $CdnSource = Join-Path $TempDir 'cdn-source'
      New-Item -ItemType Directory -Force -Path $CdnSource | Out-Null
      Invoke-InstallCommand 'source.files' 'node' @((Get-DownloadModule), 'runtime', $CdnMetadataUrl, $CdnRootUrl, $CdnSource, $AppDir, '--manifest-file', $PublishedManifest, '--stall', '12')
      Write-UpdateLog 'installer.stage.succeeded' 'source.jsdelivr' '0'
      $UsedCdn = $true
    }
    catch {
      $CdnErrorFile = Join-Path $TempDir 'cdn.error'
      [IO.File]::WriteAllText($CdnErrorFile, $_.Exception.ToString(), (New-Object Text.UTF8Encoding($false)))
      Write-UpdateLog 'installer.stage.failed' 'source.jsdelivr' '1' '' $CdnErrorFile
      Write-InstallStatus 'jsDelivr 备用源也不可用；详细原因见日志。'
      Write-Warning ("jsDelivr 备用源不可用：" + $_.Exception.Message)
    }
  }
  if (-not $UsedGit -and -not $UsedArchive -and -not $UsedCdn) {
    if ($UpdateSource -eq 'github') {
      throw 'GitHub 直连（Git 与压缩包）未能取到源码（已跳过 CDN）。请检查网络或代理设置，或切换更新源为 auto/cdn 后重试。'
    }
    throw 'Git、GitHub 压缩包与 jsDelivr 均未能取到源码，请检查网络后重试。'
  }
  if (-not $UsedCdn) {
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    Write-InstallStatus '本地处理：下载完成，正在解压运行文件…'
    # The fresh extraction directory needs no overwrite support. Use the overload
    # common to Windows PowerShell and PowerShell 7, independent of PSModulePath.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($ArchivePath, $ExtractDir)
    # Only the temporary download is pruned; never remove installed user files.
    @(Get-ChildItem -LiteralPath $ExtractDir -Directory -Recurse -Filter 'docs') |
      Sort-Object { $_.FullName.Length } -Descending |
      ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
  }
  Write-InstallStatus '本地处理：正在校验安装文件…'
  $SourceDir = if ($UsedCdn) {
    Get-Item -LiteralPath $CdnSource
  } elseif ($UsedGit) {
    Get-Item -LiteralPath $ExtractDir
  } else {
    Get-ChildItem -LiteralPath $ExtractDir -Directory | Select-Object -First 1
  }
  if ($null -eq $SourceDir) { throw '下载内容不完整。' }
  if (-not (Test-Path (Join-Path $SourceDir.FullName 'package.json'))) {
    throw '下载内容不完整。'
  }
  if (-not $UsedCdn) {
    Invoke-InstallCommand 'source.verify' 'node' @((Get-DownloadModule), 'verify-runtime', $PublishedManifest, $SourceDir.FullName)
  }
  Assert-InstallFiles $SourceDir.FullName
  if ($InstallHost -eq 'next' -and -not (Select-String -Quiet -SimpleMatch 'DSH_TAVERN_UNIFIED_DESKTOP' -LiteralPath (Join-Path $SourceDir.FullName 'bin/profile-installation.mjs'))) {
    throw '下载源尚未同步统一桌面安装支持，请稍后重试。'
  }
  if ($env:DSH_TAVERN_INSTALL_INACTIVE -eq '1' -and -not (Select-String -Quiet -SimpleMatch 'DSH_TAVERN_INSTALL_INACTIVE' -LiteralPath (Join-Path $SourceDir.FullName 'bin/profile-installation.mjs'))) {
    throw '下载源尚未同步独立安装支持，请稍后重试。'
  }
  if ($env:DSH_TAVERN_LATE_PUBLISH -eq '1' -and -not (Select-String -Quiet -SimpleMatch 'DSH_TAVERN_LATE_PUBLISH' -LiteralPath (Join-Path $SourceDir.FullName 'bin/profile-installation.mjs'))) {
    throw '下载源尚未同步重启前安装支持，请稍后重试。'
  }
  if ($env:DSH_TAVERN_REQUIRE_NEXT_MIGRATION -eq '1' -and -not (Select-String -Quiet -SimpleMatch 'hasNextTavern' -LiteralPath (Join-Path $SourceDir.FullName 'bin/desktop-profile-installation.mjs'))) {
    throw '下载源尚未同步 NEXT 迁移支持，请稍后重试。'
  }

  # Read compatibility from the downloaded release before installing missing tools.
  $CompatibilityScript = Join-Path $SourceDir.FullName 'bin\dsh-compatibility.mjs'
  $AdaptedDshVersion = (& node $CompatibilityScript --version)
  Assert-LastCommand '读取 DSH 适配版本失败。'
  $AdaptedDshVersion = $AdaptedDshVersion.Trim()
  & node $CompatibilityScript --notice $InstallHost
  Assert-LastCommand '读取 DSH 兼容提示失败。'
  $MissingPackages = @()
  $PnpmCommand = Resolve-Command 'pnpm'
  $PnpmNeedsInstall = $false
  if ($InstallHost -eq 'cli') {
    & node $CompatibilityScript --check $InstallHost $AdaptedDshVersion
    Assert-LastCommand '当前 Node.js 版本不满足 CLI 运行时要求。'
    if ($null -eq $PnpmCommand) {
      $PnpmNeedsInstall = $true
    }
    else {
      try { $PnpmNeedsInstall = ((Invoke-InstallCommand 'dependencies.version' $PnpmCommand @('--version') -CaptureOutput -TimeoutMs 30000).Trim() -ne $PnpmVersion) }
      catch { $PnpmNeedsInstall = $true }
    }
  }
  Assert-InstallationActive
  if ($PnpmNeedsInstall) { $MissingPackages += "pnpm@$PnpmVersion" }
  if ($MissingPackages.Count -gt 0) {
    Write-Host ("正在安装缺失依赖：" + ($MissingPackages -join '、') + '……')
    New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null
    Invoke-InstallCommand 'tooling.install' $NpmCommand (@('install', '--global', '--prefix', $RuntimeRoot) + $MissingPackages)
  }
  $PnpmCommand = Resolve-Command 'pnpm'
  if ($null -eq $PnpmCommand) { throw '未找到 pnpm。Desktop 版请先安装官方 DeepSeek Harness，再重新运行安装命令。' }
  $DshCommand = Resolve-Command 'dsh'
  if ($InstallHost -ne 'cli' -and $null -eq $DshCommand) { throw '未找到 DSH。Desktop 版请先安装官方 DeepSeek Harness，再重新运行安装命令。' }

  # Validate before replacing any installed application files.
  if ($InstallHost -ne 'cli') {
    $CurrentDshVersion = Invoke-InstallCommand 'host.version' $DshCommand @('--version') -CaptureOutput -TimeoutMs 30000
    & node $CompatibilityScript --check $InstallHost ($CurrentDshVersion -join "`n")
    Assert-LastCommand '宿主 DSH 版本不可用，尚未覆盖程序文件。'
  }

  $Stager = Join-Path $SourceDir.FullName 'bin\staged-app-install.mjs'
  $OldLauncher = Join-Path $AppDir 'bin\dsh-tavern.mjs'
  if ($env:DSH_TAVERN_PUBLISH_GATE -or (Test-Path -LiteralPath $Stager -PathType Leaf)) {
    # Prepare beside the running app; only the final switch stops the service, and a
    # failure after it restores the previous directory (see bin/staged-app-install.mjs).
    $StagedInstall = $true
    Write-InstallStatus '本地处理：正在准备新版本，当前版本继续运行…'
    & node $Stager prepare --app $AppDir --source $SourceDir.FullName --commit $TargetCommit | Out-Null
    Assert-LastCommand '准备新版本失败，当前版本未改动。'
    $IsPrepareNext = ($InstallHost -eq 'next' -and $env:DSH_TAVERN_PUBLISH_GATE -and -not (Test-Path -LiteralPath $env:DSH_TAVERN_PUBLISH_GATE))
    $ReuseAppDeps = $false
    if (-not $IsPrepareNext) {
      & node $Stager can-reuse-dependencies --app $AppDir *> $null
      if ($LASTEXITCODE -eq 0) { $ReuseAppDeps = $true }
    }
    if ($ReuseAppDeps) {
      Write-InstallStatus '安装依赖：依赖未变化，复用已有程序依赖…'
    } else {
      Write-InstallStatus '安装依赖：正在连接软件包仓库，已有缓存将直接复用…'
      Invoke-PnpmInstall 'dependencies.install' @('--dir', "$AppDir.staging", 'install', '--frozen-lockfile', '--prefer-offline', '--config.minimum-release-age=0', '--reporter=append-only', '--fetch-timeout=30000', '--fetch-retries=2', '--fetch-retry-mintimeout=1000', '--fetch-retry-maxtimeout=5000')
    }

    if ($IsPrepareNext) {
      Write-InstallStatus '本地配置：正在准备并验证新版 Tavern Profile…'
      if (-not (Test-Path -LiteralPath (Join-Path "$AppDir.staging" 'bin\prepared-next-profile.mjs') -PathType Leaf)) {
        throw '下载源尚未同步 NEXT 重启前准备支持，请稍后重试。'
      }
      Set-Location -LiteralPath ([System.IO.Path]::GetTempPath())
      # The staged installer owns publication. Remove the download and extracted copy before readiness.
      $SourceDir = Get-Item -LiteralPath "$AppDir.staging"
      $StagedInstall = $false
      foreach ($Download in @($ArchivePath, $ExtractDir, $CdnSource)) {
        if ($Download -and (Test-Path -LiteralPath $Download)) { Remove-Item -LiteralPath $Download -Recurse -Force }
      }
      $env:DSH_TAVERN_PREPARE_NEXT_APP = $AppDir
      try {
        Invoke-InstallCommand 'profile.prepare-next' 'node' @((Join-Path "$AppDir.staging" 'bin\dsh-tavern.mjs'), 'install', '--host', 'next') -TimeoutMs 1800000
      } finally {
        Remove-Item Env:DSH_TAVERN_PREPARE_NEXT_APP -ErrorAction SilentlyContinue
      }
    } else {
      $DependenciesRelocated = $false
      if ($ReuseAppDeps) {
        $DependenciesRelocated = $true
      } elseif (Test-Path -LiteralPath (Join-Path $SourceDir.FullName 'bin\relocate-pnpm-install.mjs') -PathType Leaf) {
        Write-InstallStatus '本地处理：正在准备新版的依赖链接…'
        try {
          Invoke-InstallCommand 'dependencies.prepare-links' 'node' @($Stager, 'relocate-dependencies', '--app', $AppDir) -TimeoutMs 60000
          $DependenciesRelocated = $true
        } catch {
          Assert-InstallationActive
          Write-InstallStatus '将在切换后由 pnpm 重建依赖链接。'
        }
      }
      if ($env:DSH_TAVERN_LATE_PUBLISH -ne '1' -and $env:DSH_TAVERN_PUBLISH_GATE) {
        Write-InstallStatus '准备完成，等待确认重启…'
        [IO.File]::WriteAllText(($env:DSH_TAVERN_PUBLISH_GATE + '.ready'), '')
        $Deadline = [DateTime]::UtcNow.AddMinutes(15)
        while (-not (Test-Path -LiteralPath $env:DSH_TAVERN_PUBLISH_GATE)) {
          if ([DateTime]::UtcNow -ge $Deadline) { throw '等待重启确认或桌面退出超时，尚未切换 Profile。' }
          Start-Sleep -Milliseconds 500
        }
        if ([IO.File]::ReadAllText($env:DSH_TAVERN_PUBLISH_GATE) -ne 'publish') { throw '桌面未能退出，尚未切换 Profile。' }
      } elseif ($env:DSH_TAVERN_LATE_PUBLISH -ne '1' -and (Test-Path $OldLauncher)) {
        if ($InstallHost -eq 'cli') {
          $StopOutput = @(Stop-PreviousCliService)
          Assert-LastCommand '无法安全停止现有 Tavern CLI 服务，尚未切换版本。'
          $StoppedPreviousCli = $StopOutput -contains 'DSH Tavern 已停止。'
        }
      }
      Write-InstallStatus '本地处理：正在切换到新版本，保留用户数据…'
      # Windows refuses to rename a directory that is any process's working directory.
      Set-Location -LiteralPath ([System.IO.Path]::GetTempPath())
      $AppSwapped = $true
      $SwapArgs = @($Stager, 'swap', '--app', $AppDir)
      if ($ReuseAppDeps) { $SwapArgs += '--carry-node-modules' }
      Invoke-InstallCommand 'files.swap' 'node' $SwapArgs
      if (-not $DependenciesRelocated) {
        Invoke-InstallCommand 'dependencies.relink' $PnpmCommand @('--dir', $AppDir, 'install', '--offline', '--frozen-lockfile', '--config.minimum-release-age=0', '--reporter=append-only', '--fetch-timeout=30000', '--fetch-retries=2', '--fetch-retry-mintimeout=1000', '--fetch-retry-maxtimeout=5000') -TimeoutMs 300000
      }

      Write-InstallStatus '本地配置：正在注册 Tavern 并检查兼容性…'
      if ($env:DSH_TAVERN_DESKTOP_UPDATE -ne '1' -and $env:DSH_TAVERN_LATE_PUBLISH -ne '1' -and (Close-DesktopForFirstInstall)) { $ReopenDesktop = $true }
      $env:DSH_TAVERN_REUSED_APP_DEPS = if ($ReuseAppDeps) { '1' } else { '0' }
      try {
        Invoke-InstallCommand 'profile.install' 'node' @((Join-Path $AppDir 'bin\dsh-tavern.mjs'), 'install', '--host', $InstallHost) -TimeoutMs 1200000
      } finally {
        $env:DSH_TAVERN_REUSED_APP_DEPS = $PreviousReusedAppDeps
      }
      & node $Stager commit --app $AppDir
      Assert-LastCommand '无法完成新版文件切换。'
      $AppSwapped = $false
    }
  }
  else {
    $OldLauncher = Join-Path $AppDir 'bin\dsh-tavern.mjs'
    if ($InstallHost -eq 'cli' -and (Test-Path $OldLauncher)) {
      Stop-PreviousCliService
      Assert-LastCommand '无法安全停止现有 Tavern CLI 服务。'
    }

    Write-InstallStatus '本地处理：正在更新程序文件，保留用户数据…'
    New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
    # 覆盖程序文件但不删除旧目录，因此未被发布包跟踪的 data\ 用户数据会保留。
    # 新版本自带的清理脚本只删除上次安装放入、而新版本已不再包含的文件；失败不影响安装。
    $PruneScript = Join-Path $SourceDir.FullName 'bin\prune-installed-files.mjs'
    if (Test-Path -LiteralPath $PruneScript) {
      & node $PruneScript $SourceDir.FullName $AppDir
      if ($LASTEXITCODE -ne 0) { Write-Warning '旧版本遗留文件清理失败，继续安装。' }
    }
    Get-ChildItem -LiteralPath $SourceDir.FullName -Force | Copy-Item -Destination $AppDir -Recurse -Force
    Assert-InstallFiles $AppDir
    $PathsFile = Join-Path $TempDir 'install-paths.txt'
    [IO.File]::WriteAllText($PathsFile, "Host=$InstallHost`nDSH_HOME=$DshRoot`nAppDir=$AppDir`nSource=$($SourceDir.FullName)`nCommit=$TargetCommit`nNode=$((Get-Command node).Source)", (New-Object Text.UTF8Encoding($false)))
    Write-UpdateLog 'installer.paths' 'files.copy' '0' '' $PathsFile
    if ($UsedCdn -and (Test-Path (Join-Path $AppDir '.dsh-tavern-release.json'))) {
      Remove-Item -LiteralPath (Join-Path $AppDir '.dsh-tavern-release.json') -Force
    }
    if ($TargetCommit -match '^[0-9a-fA-F]{40}$') {
      $ReleaseJson = @{ commit = $TargetCommit; installedAt = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json
      [IO.File]::WriteAllText((Join-Path $AppDir '.dsh-tavern-release.json'), $ReleaseJson, (New-Object Text.UTF8Encoding($false)))
    }

    Write-InstallStatus '安装依赖：正在连接软件包仓库，已有缓存将直接复用…'
    Invoke-PnpmInstall 'dependencies.install' @('--dir', $AppDir, 'install', '--frozen-lockfile', '--prefer-offline', '--config.minimum-release-age=0', '--reporter=append-only', '--fetch-timeout=30000', '--fetch-retries=2', '--fetch-retry-mintimeout=1000', '--fetch-retry-maxtimeout=5000')

    Write-InstallStatus '本地配置：正在注册 Tavern 并检查兼容性…'
    if (Close-DesktopForFirstInstall) { $ReopenDesktop = $true }
    Invoke-InstallCommand 'profile.install' 'node' @((Join-Path $AppDir 'bin\dsh-tavern.mjs'), 'install', '--host', $InstallHost) -TimeoutMs 1200000
  }
  if ($InstallHost -eq 'desktop') {
    $Elapsed = (Get-Date) - $InstallStarted
    Write-Host ''
    Write-Host ('DSH Tavern 安装完成，用时 ' + [int][math]::Floor($Elapsed.TotalMinutes) + ' 分 ' + $Elapsed.Seconds + ' 秒。') -ForegroundColor Green
    Write-Host '酒馆装在独立的 tavern 配置里；首次安装保留原版默认入口，更新保留已有选择。需要默认打开酒馆时，请在设置 → 酒馆启动器中主动选择。'
    if ($env:DSH_TAVERN_LAUNCHER_INSTALL -ne '1' -and ($FirstDesktopInstall -or $ReopenDesktop) -and -not (Get-OtherDesktopProcesses).Count -and $OfficialDesktopExecutable) {
      Write-Host '正在打开 DeepSeek Harness…'
      Start-Process -FilePath $OfficialDesktopExecutable
    } else { Write-Host '请重新打开官方 DeepSeek Harness；默认配置由你在酒馆启动器中选择。' }
  } elseif ($InstallHost -eq 'next') {
    Write-Host 'DSH Tavern 安装完成。请打开 DSH NEXT，进入「设置 → 酒馆启动器」切换到酒馆。'
  } else {
    if ($env:DSH_TAVERN_DEFER_SERVICE_START -ne '1') {
      Clear-InstallerProxyVariables
      Invoke-InstallCommand 'service.start' 'node' @((Join-Path $AppDir 'bin\dsh-tavern.mjs'), 'start')
    }
    Write-Host 'DSH Tavern 安装完成。请使用上方完整访问地址，或运行 dsh-tavern open 打开网页。'
    Write-Host '以后可以使用：dsh-tavern start、open、stop、restart、status、update（新 PowerShell 生效）'
  }
  Write-UpdateLog 'installer.finished' 'bootstrap' '0'
  $InstallationCompleted = $true
}
catch {
  $InstallFailure = $_
  if ($StagedInstall) {
    try {
      if ($AppSwapped) {
        Write-Host '安装未完成，正在恢复原版本……'
        & node $Stager rollback --app $AppDir
        Assert-LastCommand '目录恢复命令执行失败，请查看上方错误。'
        # UI updates restart the service from the updater after this job has ended.
        if ($InstallHost -eq 'cli' -and $StoppedPreviousCli -and $env:DSH_TAVERN_DEFER_SERVICE_START -ne '1') {
          Clear-InstallerProxyVariables
          & node (Join-Path $AppDir 'bin\dsh-tavern.mjs') start
          if ($LASTEXITCODE -ne 0) { Write-Warning '原版本已恢复，但服务启动失败，请运行 dsh-tavern start。' }
        }
      }
      else {
        # The running app was never touched; only drop the unused staging copy.
        & node $Stager discard --app $AppDir
      }
    } catch { Write-Warning ('恢复原版本失败：' + $_.Exception.Message) }
  }
  try {
    if (Test-Path $UpdateLogger) {
      $FailureFile = Join-Path $TempDir 'installer.error'
      [IO.File]::WriteAllText($FailureFile, $InstallFailure.Exception.ToString(), (New-Object Text.UTF8Encoding($false)))
      Write-UpdateLog 'installer.finished' 'bootstrap' '1' '' $FailureFile
    }
  } catch {}
  if ($UpdateLogRoot) { Write-Host "安装失败，请提供诊断日志：$UpdateLogRoot/update-diagnostics.jsonl" }
  throw
}
finally {
  if ($null -ne $InstallationOwner -and $InstallationOwner.created) {
    # A nested Profile retains this lock if descendant termination is uncertain.
    # Release verifies token, generation and the owning PowerShell PID.
    if (-not $InstallationCompleted -and ($null -eq $InstallFailure -or $InstallFailure.Exception -is [System.Management.Automation.PipelineStoppedException])) {
      & node $InstallationStateModule retain --home $DshRoot --attempt $InstallationOwner.attemptId --reason 'Bootstrap interrupted; descendant cleanup is unverified' --owner-done 1
    } else {
      & node $InstallationStateModule release --home $DshRoot --attempt $InstallationOwner.attemptId --generation $InstallationOwner.generation --pid $PID
    }
    if ($LASTEXITCODE -ne 0) { Write-Warning '安装任务尚未安全结束，已保留安装锁。' }
  }
  $env:DSH_TAVERN_INSTALL_ATTEMPT = $PreviousInstallationAttempt
  $env:DSH_TAVERN_INSTALL_LOCK = $PreviousInstallationLock
  [Console]::OutputEncoding = $PreviousConsoleOutputEncoding
  $OutputEncoding = $PreviousOutputEncoding
  $env:npm_config_registry = $PreviousNpmRegistry
  $env:pnpm_config_registry = $PreviousPnpmRegistry
  $env:pnpm_config_update_notifier = $PreviousPnpmUpdateNotifier
  $env:DSH_TAVERN_APP_DIR = $PreviousTavernAppDir
  $env:DSH_HOME = $PreviousDshHome
  $env:DSH_TAVERN_CLI_HOME = $PreviousCliHome
  $env:DSH_TAVERN_LEGACY_DSH_HOME = $PreviousLegacyHome
  $env:Path = $PreviousPath
  $env:DSH_TAVERN_UPDATE_ATTEMPT = $PreviousUpdateAttempt
  $env:DSH_TAVERN_TARGET_COMMIT = $PreviousTargetCommit
  $env:DSH_TAVERN_REUSED_APP_DEPS = $PreviousReusedAppDeps
  Clear-InstallerProxyVariables
  if (Test-Path $TempDir) {
    Remove-Item -LiteralPath $TempDir -Recurse -Force
  }
}
