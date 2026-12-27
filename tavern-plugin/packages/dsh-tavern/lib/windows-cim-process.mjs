export function windowsCimProcessProbe(pid, { includeCommandLine = false } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0xffffffff) throw new TypeError('Invalid process ID')
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $row = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'
    if ($null -eq $row) {
      [pscustomobject]@{pid = ${pid}; exited = $true} | ConvertTo-Json -Compress
    } else {
      if ($null -eq $row.CreationDate) { throw 'Win32_Process did not return a creation time' }
      $created = ([DateTime]$row.CreationDate).ToUniversalTime().ToString('o')
      [pscustomobject]@{pid = $row.ProcessId; created = $created${includeCommandLine ? '; command = $row.CommandLine' : ''}} | ConvertTo-Json -Compress
    }
  `
  // The deadline includes PowerShell startup and the first CIM provider load.
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 }]
}

export function readWindowsCimProcess(pid, { stdout, status, error }) {
  if (error || status !== 0 || typeof stdout !== 'string') return null
  let record
  try { record = JSON.parse(stdout.trim()) } catch { return null }
  if (record?.pid !== pid) return null
  if (record.exited === true) return { exited: true }
  return typeof record.created === 'string' && Number.isFinite(Date.parse(record.created)) ? record : null
}
