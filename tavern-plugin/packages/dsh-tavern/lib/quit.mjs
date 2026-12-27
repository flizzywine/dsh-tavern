import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const DESKTOP_QUIT_TIMEOUT_MS = 10000

function runWindowsQuit(run, executable, args, options, done) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    fileURLToPath(new URL('./windows-quit.ps1', import.meta.url)), ...args, '-Executable', executable],
  { windowsHide: true, encoding: 'utf8', ...options }, done)
}

// Compile the tray helper while the host captures identities and starts the
// worker. Until the handshake succeeds it has no desktop PID to act on.
export function prepareWindowsQuit(executable, run = execFile) {
  const controller = new AbortController()
  let child
  const completed = new Promise(resolve => {
    child = runWindowsQuit(run, executable, ['-WaitForDesktop'], { signal: controller.signal }, resolve)
    // A failed helper may have closed its input before we write.
    child.stdin?.on('error', () => {})
  }).catch(error => error)
  return {
    cancel() { controller.abort() },
    async request(desktop, onError = () => {}) {
      // Give tray automation the full timeout even on a slow handshake.
      const timer = setTimeout(() => controller.abort(), DESKTOP_QUIT_TIMEOUT_MS)
      try {
        child?.stdin?.end(desktop.pid + ' ' + desktop.created + '\n')
        const error = await completed
        if (error) onError(error)
        return !error
      } finally { clearTimeout(timer) }
    },
  }
}

// Failure falls back to manual tray quit. A cancelled native task confirmation
// is never overridden; the switch worker still waits for the app to exit.
export async function requestDesktopQuit({ pid, executable, platform = process.platform }, { run = execFile, kill = process.kill, defer = setTimeout, onError = () => {} } = {}) {
  if (!Number.isInteger(pid) || pid <= 1 || !executable) return false
  if (platform !== 'win32') {
    defer(() => { try { kill(pid, 'SIGTERM') } catch {} }, 500)
    return true
  }
  return new Promise(resolve => {
    runWindowsQuit(run, executable, ['-DesktopProcessId', String(pid)], { timeout: DESKTOP_QUIT_TIMEOUT_MS }, error => {
      if (error) onError(error)
      resolve(!error)
    })
  })
}
