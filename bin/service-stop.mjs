import { spawnSync } from 'node:child_process'
import { readFileSync, unlinkSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DEFAULT_BIND_HOST, resolveBindHost, resolveServicePort } from './service-address.mjs'
import { inspectRecordedProcess } from './service-process-identity.mjs'

// Installers also run this module from a freshly unpacked runtime, before pnpm.
export const servicePidFile = home => path.join(home, 'logs', 'tavern.pid.json')

export function readPidRecord(pidFile) {
  try {
    const record = JSON.parse(readFileSync(pidFile, 'utf8'))
    return Number.isInteger(record.pid) && record.pid > 0 ? record : null
  } catch {
    return null
  }
}

export function removePidRecord(pidFile, expected) {
  const current = readPidRecord(pidFile)
  if (!current || current.pid !== expected.pid || current.startedAt !== expected.startedAt ||
      current.startToken !== expected.startToken) return
  try { unlinkSync(pidFile) } catch (error) { if (error.code !== 'ENOENT') throw error }
}

export function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

export function isPortOpen(port, host = DEFAULT_BIND_HOST, timeout = 300) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    const finish = (open) => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

// A PID from outside this process's own namespace (or one owned by another user)
// cannot be signalled; say so instead of leaking the raw `kill EPERM`.
function stopPermissionMessage(pid, host, pidFile) {
  if (host === 'android' && process.platform === 'linux') {
    return `无法停止 DSH Tavern：PID ${pid} 权限不足；请从 Android 宿主停止服务后重试。`
  }
  return `无法停止 DSH Tavern：PID ${pid} 权限不足。该 PID 可能已被其他进程复用（例如在沙箱的临时 PID 命名空间里启动后留下的记录），请手动确认；确认不是酒馆服务时可删除 ${pidFile} 后重试。`
}

export function unverifiedService(pid, pidFile) {
  return new Error(`无法核实 PID ${pid} 是否为 DSH Tavern。请检查进程权限及 ${pidFile} 后重试。`)
}

export async function stopRecordedService({ home, host, fallbackPort = resolveServicePort(process.env.DSH_TAVERN_PORT),
  pidFile = servicePidFile(home) }) {
  const record = readPidRecord(pidFile)
  if (!record) return false
  const identity = inspectRecordedProcess(record, { host, home })
  if (identity === 'unknown') throw unverifiedService(record.pid, pidFile)
  if (identity !== 'owned') {
    removePidRecord(pidFile, record)
    console.log(`已清理不可用的服务记录：PID ${record.pid}（该 PID 不再指向本酒馆服务）。`)
    return false
  }
  const port = Number.isSafeInteger(record.port) ? record.port : fallbackPort
  const bindHost = resolveBindHost(record.bindHost ?? DEFAULT_BIND_HOST)
  return stopOwnedService({ port, bindHost, record }, { home, host, pidFile })
}

export async function stopOwnedService(state, { home, host, pidFile }) {
  // Recheck after any port probes and immediately before requesting termination.
  const identity = inspectRecordedProcess(state.record, { host, home })
  if (identity === 'unknown') throw unverifiedService(state.record.pid, pidFile)
  if (identity !== 'owned') return false
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(state.record.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    if (result.status !== 0 && isProcessAlive(state.record.pid)) {
      throw new Error(`无法停止 DSH Tavern 进程：PID ${state.record.pid}。`)
    }
  } else {
    try {
      process.kill(state.record.pid, 'SIGTERM')
    } catch (error) {
      if (error?.code === 'EPERM') {
        const current = inspectRecordedProcess(state.record, { host, home })
        if (current === 'owned' || current === 'unknown' || await isPortOpen(state.port, state.bindHost)) throw new Error(stopPermissionMessage(state.record.pid, host, pidFile))
      } else if (error?.code !== 'ESRCH') {
        throw error
      }
    }
  }

  let lastIdentity = 'owned'
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (!(await isPortOpen(state.port, state.bindHost))) {
      lastIdentity = inspectRecordedProcess(state.record, { host, home })
      if (lastIdentity === 'gone' || lastIdentity === 'foreign') {
        removePidRecord(pidFile, state.record)
        console.log('DSH Tavern 已停止。')
        return true
      }
    }
    await sleep(100)
  }
  if (lastIdentity === 'unknown') throw unverifiedService(state.record.pid, pidFile)
  throw new Error(`服务未能在 10 秒内停止；没有强制结束进程，请手动检查 PID ${state.record.pid}。`)
}
