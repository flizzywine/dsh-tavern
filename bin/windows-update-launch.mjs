import { spawn, spawnSync } from 'node:child_process'
import { resolveUpdateProgram } from './application-update.mjs'

// CreateProcess command-line quoting, not PowerShell or cmd.exe interpolation.
export function quoteWindowsArgument(value) {
  return '"' + String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"'
}

// WMI is the parent of the updater, so stopping the old service cannot kill it
// through either taskkill /T or a third-party launcher's kill-on-close Job.
// Explicit environment transfer preserves proxy settings, DSH_HOME and Electron
// mode without putting credentials in command arguments or temporary files.
export const windowsUpdateLaunchScript = `
$ErrorActionPreference = 'Stop'
try {
  # A parent PowerShell 7 session may leave a module path incompatible with 5.1.
  Import-Module ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
  $OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $Encoded = [Console]::In.ReadToEnd()
  $Payload = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Encoded)) | ConvertFrom-Json
  Add-Type -AssemblyName System.Management
  $StartupClass = New-Object System.Management.ManagementClass -ArgumentList 'Win32_ProcessStartup'
  $Processes = New-Object System.Management.ManagementClass -ArgumentList 'Win32_Process'
  $Startup = $StartupClass.CreateInstance()
  # Break away from WMI provider Jobs too; preserve Unicode environment values.
  $Startup.CreateFlags = 0x01000000 -bor 0x08000000 -bor 0x00000400
  $Startup.ShowWindow = 0
  $Startup.EnvironmentVariables = [string[]]$Payload.environment
  $Parameters = $Processes.GetMethodParameters('Create')
  $Parameters.CommandLine = $Payload.commandLine
  $Parameters.CurrentDirectory = $Payload.cwd
  $Parameters.ProcessStartupInformation = $Startup
  $Result = $Processes.InvokeMethod('Create', $Parameters, $null)
  if ($Result.ReturnValue -ne 0) { throw ('WMI Create failed: ' + $Result.ReturnValue) }
  [Console]::Out.WriteLine($Result.ProcessId)
} catch {
  # Do not print the request or PowerShell invocation (they contain environment values).
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`

export function launchWindowsUpdater(command, args, options = {}) {
  const env = options.env || process.env
  const cwd = options.cwd || process.cwd()
  const execute = options.execute || spawnSync
  const spawnFallback = options.spawnFallback || spawn
  const powershell = options.powershell || resolveUpdateProgram('cli', 'win32').command
  const payload = {
    commandLine: [command, ...args].map(quoteWindowsArgument).join(' '), cwd,
    environment: Object.entries(env).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${value}`),
  }
  const result = execute(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(windowsUpdateLaunchScript, 'utf16le').toString('base64')], {
    cwd, env, windowsHide: true, timeout: 20000, encoding: 'utf8',
    input: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
  })
  if (!result.error && result.status === 0) {
    const pid = Number(result.stdout?.trim())
    if (Number.isInteger(pid) && pid > 0) return pid
  }
  const wmiReason = result.error?.message || result.stderr?.trim() || (result.status !== 0 ? `退出码 ${result.status}` : '未返回有效进程号')
  // WMI Win32_Process.Create is occasionally blocked by Windows antivirus/ASR rules or a
  // disabled Winmgmt service. Fall back to a detached child spawned from this short-lived
  // helper process, which exits immediately so taskkill /T on the old service does not trace it.
  if (options.disableFallback) {
    throw new Error(`无法独立启动 Windows 更新器：${wmiReason}。请先确认更新状态；未启动时可从外部终端运行 dsh-tavern update。`)
  }
  try {
    const child = spawnFallback(command, args, { cwd, env, detached: true, windowsHide: true, stdio: 'ignore' })
    const pid = Number(child?.pid)
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('detached spawn did not return a valid PID')
    child.unref?.()
    return pid
  } catch (fallbackError) {
    throw new Error(`无法独立启动 Windows 更新器（WMI：${wmiReason}；备用启动：${fallbackError?.message || fallbackError}）。请先确认更新状态；未启动时可从外部终端运行 dsh-tavern update。`)
  }
}
