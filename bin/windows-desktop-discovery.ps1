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
