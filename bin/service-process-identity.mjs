import { isLoopbackHost, resolveBindHost, serviceOrigin } from './service-address.mjs'
import { readFileSync } from 'node:fs'

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import desktopRuntime from './official-desktop-runtime.cjs'

const probeOptions = { encoding: 'utf8', windowsHide: true, timeout: 3000, maxBuffer: 16 * 1024 }

export function windowsProcessProbe(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0xffffffff) throw new TypeError('Invalid process ID')
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $row = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'
    if ($null -ne $row) {
      $created = ([DateTime]$row.CreationDate).ToUniversalTime().ToString('o')
      [pscustomobject]@{pid = $row.ProcessId; command = $row.CommandLine; created = $created} | ConvertTo-Json -Compress
    }
  `
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], probeOptions]
}

export function windowsCommandArgs(command) {
  if (typeof command !== 'string') return []
  const text = command.trim()
  const tokens = [...text.matchAll(/(?:^|\s+)(?:"([^"]+)"|([^"\s]+))(?=\s|$)/g)]
  return tokens.map(token => token[0]).join('') === text ? tokens.map(token => token[1] ?? token[2]) : []
}

function desktopProcess(pid, platform, run) {
  try {
    if (platform === 'win32') {
      const { stdout, status } = run(...windowsProcessProbe(pid))
      if (status !== 0) return null
      if (!stdout.trim()) return { exited: true }
      const value = JSON.parse(stdout)
      if (value.pid !== pid || !Number.isFinite(Date.parse(value.created)) || typeof value.command !== 'string' || !value.command) return null
      return value
    }
    // -ww keeps the command intact even when its installation path is long.
    const { stdout, status } = run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'state=', '-o', 'lstart=', '-o', 'command='],
      { ...probeOptions, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } })
    if (status !== 0) return null
    if (/^Z\S*\s/.test(stdout.trim())) return { exited: true }
    const match = stdout.trim().match(/^\S+\s+([A-Za-z]{3} [A-Za-z]{3} +\d+ \d{2}:\d{2}:\d{2} \d{4}) +(.+)$/)
    if (!match || !Number.isFinite(Date.parse(match[1] + ' UTC'))) return null
    return { created: new Date(match[1] + ' UTC').toISOString(), command: match[2] }
  } catch { return null }
}

export function serviceProcessStartToken(pid, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'win32' || platform === 'darwin') return desktopProcess(pid, platform, run)?.created ?? null
  return processStartToken(pid)
}

function matchesDesktopService(command, record, { platform, host, home }) {
  const profile = record.profile || 'tavern'
  if (profile !== 'tavern' || !Number.isSafeInteger(record.port) || record.port < 1 || record.port > 65535) return false
  let bindHost
  try { bindHost = resolveBindHost(record.bindHost) } catch { return false }
  const suffix = ['--profile', profile, '--host', bindHost, '--port', String(record.port), '--no-open']
  if (!isLoopbackHost(bindHost)) suffix.push('--trusted-host', `${new URL(serviceOrigin(bindHost, record.port)).hostname}:${record.port}`)
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const normalize = file => windows ? paths.normalize(file).toLowerCase() : paths.normalize(file)
  const args = windows ? windowsCommandArgs(command) : null
  const expectedSuffix = windows ? suffix.every((arg, i) => args.at(i - suffix.length) === arg) : command.endsWith(' ' + suffix.join(' '))
  if (!expectedSuffix) return false
  const prefix = windows ? args.slice(0, -suffix.length) : command.slice(0, -suffix.join(' ').length - 1)
  if (host === 'desktop') {
    const parts = windows ? prefix : prefix.split(' --expose-internals ')
    const [executable, entry] = windows ? [parts[0], parts[2]] : parts
    if (parts.length !== (windows ? 3 : 2) || (windows && parts[1] !== '--expose-internals') ||
        !paths.isAbsolute(executable || '') || !paths.isAbsolute(entry || '')) return false
    // Accept both packed and unpacked installs, even when an old executable has since moved.
    const resources = windows ? paths.join(paths.dirname(executable), 'resources') : paths.resolve(paths.dirname(executable), '../Resources')
    const bundled = ['app.asar', 'app'].some(app => normalize(entry) === normalize(paths.join(resources, app, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')))
    if (!bundled) return false
    // Portable copies can rename the executable. Verify the adjoining host package in that case.
    return paths.basename(executable).toLowerCase() === (windows ? 'deepseek harness.exe' : 'deepseek harness') ||
      desktopRuntime.isOfficialDesktop(executable, platform)
  }
  if (host !== 'cli' || !home) return false
  const runtime = paths.join(home, 'runtime')
  if (windows) {
    return /^node(?:\.exe)?$/i.test(paths.basename(prefix[0] || '')) &&
      normalize(prefix.at(-1) || '') === normalize(paths.join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
  }
  // ps prints argv as a flat string, so match the full runtime path (including spaces).
  return [paths.join(runtime, 'bin', 'dsh'), paths.join(runtime, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')]
    .some(entry => prefix === entry || (prefix.endsWith(' ' + entry) && /(?:^|\/)node(?: |$)/.test(prefix.slice(0, -entry.length))))
}

export function processStartToken(pid, read = readFileSync) {
  try {
    const stat = read(`/proc/${pid}/stat`, 'utf8')
    // comm may contain spaces and parentheses; starttime is field 22.
    return stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[19] || null
  } catch { return null }
}

/**
 * A PID record is only usable while the PID still names the process this
 * installation started. `kill(pid, 0)` alone cannot prove that: it also succeeds
 * for a same-user process that reused the PID, and fails with EPERM for a foreign
 * one. A record written inside a sandbox's temporary PID namespace becomes that
 * second case once the sandbox is gone: the PID then belongs to an unrelated
 * process outside it, often a root-owned one.
 *
 * Linux /proc carries the command line, startup environment and start token.
 * Windows and macOS use the process command and creation time available from
 * the operating system. A failed identity probe is inconclusive.
 */
export function inspectRecordedProcess(record, { platform = process.platform, host, home,
  kill = process.kill.bind(process), read = readFileSync, run = spawnSync } = {}) {
  if (!Number.isSafeInteger(record.pid) || record.pid <= 1) return 'unknown'
  let denied = false
  try { kill(record.pid, 0) } catch (error) {
    if (error?.code === 'ESRCH') return 'gone'
    if (error?.code !== 'EPERM') return 'unknown'
    denied = true
  }
  if (platform === 'win32' || platform === 'darwin') {
    const current = desktopProcess(record.pid, platform, run)
    if (!current) return 'unknown'
    if (current.exited) return 'gone'
    if (!matchesDesktopService(current.command, record, { platform, host, home })) return 'foreign'
    if (record.startToken) return record.startToken === current.created ? 'owned' : 'foreign'
    // Older records only timestamped the write just after spawning the child.
    // macOS ps reports whole seconds, so allow its rounding on top of that delay.
    const age = Date.parse(record.startedAt) - Date.parse(current.created)
    const grace = platform === 'darwin' ? 3000 : 2000
    if (!Number.isFinite(age)) return 'unknown'
    return age >= -1 && age <= grace ? 'owned' : 'foreign'
  }
  if (platform !== 'linux') return 'owned'
  // Android/proot can hand out an unrelated, accessible PID after reuse, so it always
  // compares /proc. Other Linux hosts only need a second opinion when the probe is
  // denied: that is where the PID belongs to another user or to a record left behind
  // by a process that ran in its own PID namespace (a sandbox).
  if (!denied && host !== 'android') return 'owned'
  try {
    const args = read(`/proc/${record.pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
    const option = name => {
      const index = args.indexOf(name)
      return index >= 0 ? args[index + 1] : args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1)
    }
    if (option('--profile') !== (record.profile || 'tavern')) return 'foreign'
    if (record.port && option('--port') !== String(record.port)) return 'foreign'
    if (record.bindHost) {
      try { if (resolveBindHost(option('--host')) !== resolveBindHost(record.bindHost)) return 'foreign' } catch { return 'foreign' }
    }
    const env = read(`/proc/${record.pid}/environ`, 'utf8').split('\0')
    const dshHome = env.find(entry => entry.startsWith('DSH_HOME='))?.slice(9)
    if (!dshHome) return 'unknown'
    if (dshHome !== home) return 'foreign'
    if (record.startToken) {
      const current = processStartToken(record.pid, read)
      if (!current) return 'unknown'
      if (current !== record.startToken) return 'foreign'
    }
    return 'owned'
  } catch (error) {
    // A process can exit between kill(0) and reading proc; permission failures
    // are unknown, not proof that the process has exited.
    return error?.code === 'ENOENT' && !denied ? 'gone' : 'unknown'
  }
}
