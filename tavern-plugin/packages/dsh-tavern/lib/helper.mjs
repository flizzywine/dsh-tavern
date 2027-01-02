import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { existsSync, mkdirSync, writeFileSync, lstatSync, renameSync, rmdirSync, symlinkSync, unlinkSync, readFileSync, readdirSync, realpathSync, statSync, rmSync, copyFileSync } from 'node:fs'
import { basename, join, dirname, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { trustedHome, withinPath } from './trusted-home.mjs'
import { relaunchEnvironment } from './startup-profile.mjs'
import { DESKTOP_EXIT_WAIT_MS } from './processes.mjs'
import { DESKTOP_QUIT_TIMEOUT_MS } from './quit.mjs'

const QUIT_RETRY_MARGIN_MS = 5000

/** A lock older than this without a live helper is safe to reclaim. */
const PENDING_STALE_MS = 3 * 60 * 1000
/** How many reclaimed lock directories to keep for diagnosis. */
const STALE_LIMIT = 5

function manifest(dir) {
  const doc = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  if (!Array.isArray(doc?.dsh?.profile?.bundles)) throw new Error('目标 profile 缺少有效的 bundle 列表')
  return doc
}
const samePath = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
const present = path => { try { lstatSync(path); return true } catch (e) { if (e.code === 'ENOENT') return false; throw e } }

// Only an explicitly registered Tavern profile may leave the profiles tree.
// Never generalize this exception to arbitrary external profiles or links.
export function registeredTavernTarget(profilesRoot, targetDir) {
  try {
    const trust = trustedHome(dirname(resolve(profilesRoot))), home = trust.home
    const recordFile = join(home, 'profile-bridge', 'installation.json')
    trust.ordinary(recordFile)
    const record = JSON.parse(readFileSync(recordFile, 'utf8'))
    const canonical = value => typeof value === 'string' && isAbsolute(value) && samePath(resolve(value), value) && !/[\0\r\n]/u.test(value)
    if (!canonical(record.appDir) || !canonical(record.destination)) return undefined
    record.appDir = trust.map(record.appDir); record.destination = trust.map(record.destination)
    if (Array.isArray(record.entries)) {
      if (record.entries.some(entry => !canonical(entry?.from) || !canonical(entry?.to))) return undefined
      record.entries = record.entries.map(entry => ({ ...entry, from: trust.map(entry.from), to: trust.map(entry.to) }))
    }
    if (record.schemaVersion !== 1 || record.phase !== 'completed' || !Array.isArray(record.entries) || record.entries.length !== 3) return undefined
    if (!samePath(trust.map(targetDir), join(home, 'profiles', 'tavern'))) return undefined
    if (typeof record.destination !== 'string' || resolve(record.destination) !== record.destination || !samePath(realpathSync(record.destination), record.destination)) return undefined
    if (lstatSync(recordFile).isSymbolicLink() || !samePath(realpathSync(dirname(recordFile)), dirname(recordFile))) return undefined
    const overlaps = (a, b) => withinPath(b, a)
    if (overlaps(home, record.destination) || overlaps(record.destination, home)) return undefined
    const expected = { app: record.appDir, profile: join(home, 'profiles', 'tavern'), data: join(home, 'profile-data', 'tavern') }
    for (const kind of ['app', 'profile', 'data']) {
      const entries = record.entries.filter(entry => entry.kind === kind)
      if (entries.length !== 1) return undefined
      const entry = entries[0]
      if (typeof entry.from !== 'string' || !isAbsolute(entry.from) || resolve(entry.from) !== entry.from || !samePath(entry.from, expected[kind]) || entry.to !== join(record.destination, kind)) return undefined
      if (overlaps(entry.from, record.destination) || overlaps(record.destination, entry.from)) return undefined
      if (!lstatSync(entry.from).isSymbolicLink() || !lstatSync(entry.to).isDirectory() || lstatSync(entry.to).isSymbolicLink()) return undefined
      if (!samePath(realpathSync(entry.to), entry.to) || !samePath(realpathSync(dirname(entry.from)), dirname(entry.from)) || !samePath(realpathSync(entry.from), realpathSync(entry.to))) return undefined
    }
    return realpathSync(join(record.destination, 'profile'))
  } catch { return undefined }
}

// Bind new switches to the exact backup. For older installs only inspect
// the newest candidate, never silently substitute an older one on failure.
export function originalBackup(profilesRoot, stateDir) {
  try {
    const file = stateDir && join(stateDir, 'desktop-backup.json')
    const name = file && present(file) ? readJson(file)?.name
      : readdirSync(profilesRoot).filter(name => name.startsWith('desktop.fresh-')).sort().at(-1)
    if (typeof name !== 'string' || !name.startsWith('desktop.fresh-') || basename(name) !== name) return undefined
    const dir = join(profilesRoot, name)
    if (!lstatSync(dir).isDirectory()) return undefined
    const doc = manifest(dir)
    if (doc.name === 'dsh-profile-tavern' || doc.dsh.profile.bundles.includes('dsh-tavern-plugin')) return undefined
    return dir
  } catch { return undefined }
}

// The caller must own the operation lock and have waited for Desktop and its Host to exit.
export async function switchProfile({ mode, profilesRoot, stateDir, liveDir, targetDir, stamp }, { rename = renameSync, link = symlinkSync, removeLink = unlinkSync, retry = {}, beforePublish = () => {} } = {}) {
  const move = (from, to, check = () => {}) => renameWithRetry(from, to, { ...retry, rename: (source, target) => {
    check()
    return rename(source, target)
  } })
  const root = realpathSync(profilesRoot)
  if (resolve(liveDir) !== join(resolve(profilesRoot), 'desktop')) throw new Error('只允许切换 desktop 入口')
  const linked = present(liveDir) && lstatSync(liveDir).isSymbolicLink()
  let destination
  if (mode === 'link') {
    destination = realpathSync(targetDir)
    if ((dirname(destination) !== root && registeredTavernTarget(profilesRoot, targetDir) !== destination) || destination === join(root, 'desktop') || /\.fresh-|\.switch-/.test(destination.slice(root.length))) throw new Error('目标必须是 profiles 下的独立 profile')
    manifest(destination)
    if (present(liveDir) && realpathSync(liveDir) === destination) return { changed: false }
  } else if (mode === 'unlink') {
    if (!linked) throw new Error('desktop 不是链接，无需还原')
    destination = originalBackup(profilesRoot, stateDir)
    if (!destination) throw new Error('找不到可用的原版 desktop 备份，未修改目录')
  } else throw new Error('未知切换操作')
  if (!present(liveDir)) throw new Error('desktop 入口不存在，未执行切换')
  const previous = join(profilesRoot, linked ? `desktop.switch-${stamp}` : `desktop.fresh-${stamp}`)
  const staged = join(profilesRoot, `desktop.switch-stage-${stamp}`)
  const receipt = stateDir && join(stateDir, 'desktop-backup.json')
  if (present(previous) || present(staged)) throw new Error('备份路径已存在')
  if (mode === 'link') link(registeredTavernTarget(profilesRoot, targetDir) === destination ? resolve(targetDir) : destination, staged, process.platform === 'win32' ? 'junction' : 'dir')
  let moved = false
  let failure
  try {
    await move(liveDir, previous)
    moved = true
    if (!linked && receipt) writeJsonAtomic(receipt, { name: basename(previous) })
    await move(mode === 'link' ? staged : destination, liveDir, beforePublish)
  } catch (error) {
    failure = error
    if (moved) {
      try { await move(previous, liveDir) } catch (rollback) {
        failure = Object.assign(new Error(`切换失败且自动恢复失败；请勿启动桌面或重新切换。原入口保存在 ${previous}，目标为 ${destination}：${rollback.message}`, { cause: error }), { code: 'recovery-required', recoveryRequired: true, previous, destination })
        throw failure
      }
      if (!linked && receipt) try { rmSync(receipt, { force: true }) } catch {}
    }
    throw error
  } finally {
    try {
      if (present(staged) && lstatSync(staged).isSymbolicLink()) removeLink(staged)
    } catch (cleanupError) {
      // Never mask recoveryRequired: restarting with a missing desktop can create
      // a new profile over the transaction we need to recover.
      if (failure) failure.message += `；临时链接未能清理 ${staged}：${cleanupError.message}`
      else throw cleanupError
    }
  }
  // Publication has committed. A leftover link must not be reported as a rollback.
  let warning
  if (mode === 'unlink' && receipt) try { rmSync(receipt, { force: true }) } catch {}
  if (linked) {
    try { removeLink(previous) } catch (error) { warning = `已切换，旧链接未能清理 ${previous}：${error.message}` }
  }
  return { changed: true, target: mode === 'link' ? destination : liveDir, backup: linked ? undefined : previous, warning }
}

/** Retry only Windows sharing/access errors, for a bounded period per move.
 * Rollback gets its own budget: a busy publish must not consume recovery time.
 */
export async function renameWithRetry(from, to, {
  rename = renameSync, platform = process.platform, timeout = 10000,
  interval = 250, now = Date.now, delay = ms => new Promise(r => setTimeout(r, ms)),
  onRetry = () => {},
} = {}) {
  const deadline = now() + timeout
  let attempt = 0
  for (;;) {
    try { return await rename(from, to) } catch (error) {
      if (platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
      if (now() >= deadline) {
        error.message = `目录仍被占用，未能移动 ${from} → ${to}（${error.code}）；请关闭使用该目录的终端/程序后重试。${error.message}`
        throw error
      }
      await onRetry({ from, to, code: error.code, attempt: ++attempt })
      await delay(Math.min(interval, Math.max(0, deadline - now())))
    }
  }
}

export function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}
export async function waitForExit(pids, { timeout = DESKTOP_EXIT_WAIT_MS, signal, alive = processAlive, delay = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const deadline = Date.now() + timeout
  while (pids.some(alive)) {
    signal?.throwIfAborted()
    if (Date.now() >= deadline) throw new Error('等待桌面退出超时，未修改 profile；请正常退出后重试')
    await delay(250)
  }
}

/**
 * Command that reopens Desktop once it has exited.
 * @param {string} exe - the running application binary.
 * @param {string} platform - process.platform.
 * @returns {[string, string[]]} command and arguments.
 */
export function relaunchCommand(exe, platform = process.platform) {
  // On macOS the binary sits inside the .app bundle; open the bundle so Launch Services owns it.
  const bundle = platform === 'darwin' ? /^(.*?\.app)(?:\/|$)/u.exec(exe)?.[1] : undefined
  return bundle === undefined ? [exe, []] : ['open', [bundle]]
}

/**
 * Reopen Desktop detached from the helper.
 * @param {string} exe - the running application binary.
 */
export function relaunchApp(exe, { continueProfile = false, env = process.env } = {}) {
  // Explicit restarts need to pass the session environment to the app itself,
  // rather than handing the launch to macOS Launch Services.
  const [command, args] = continueProfile && process.platform === 'darwin' && !exe.endsWith('.app')
    ? [exe, []] : relaunchCommand(exe)
  // Only the background worker should be hidden. SW_HIDE suppresses the
  // desktop's first ShowWindow call on Windows, leaving just the tray icon.
  const child = spawn(command, args, { windowsHide: false, detached: true, stdio: 'ignore', env: relaunchEnvironment(env, continueProfile) })
  child.unref()
  return child
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

function writeJsonAtomic(file, result) {
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify(result), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } finally {
    try { rmSync(temp, { force: true }) } catch {}
  }
}

export function publishResult(stateDir, result) {
  writeJsonAtomic(join(stateDir, 'last-result.json'), result)
}

/** Read the durable outcome, not log text (which may contain earlier failures). */
export function readLastResult(stateDir, { alive = processAlive, now = Date.now } = {}) {
  try {
    const result = JSON.parse(readFileSync(join(stateDir, 'last-result.json'), 'utf8'))
    if (!result || !['pending', 'succeeded', 'failed', 'cancelled'].includes(result.status)) return undefined
    if (result.status === 'pending') {
      let worker
      const lock = join(stateDir, result.mode === 'install' ? 'install-pending' : 'pending')
      try { worker = JSON.parse(readFileSync(join(lock, 'worker.json'), 'utf8')) } catch {}
      const hasWorker = Number.isInteger(worker?.pid) && worker.pid > 1
      const abandoned = hasWorker ? !alive(worker.pid) && (result.mode !== 'install' || !installerIsActive(lock, alive))
        : now() - statSync(join(stateDir, 'last-result.json')).mtimeMs > 3 * 60 * 1000
      if (abandoned) {
        // A helper may have died between moves: never claim the old entry is
        // intact or silently offer another transaction before manual inspection.
        result.status = 'failed'
        result.code = 'helper-exited'
        result.message = '切换助手已退出或未能启动，结果不确定；请检查日志、当前入口和备份目录。'
        result.recoveryRequired = true
        const install = result.mode === 'install' && interruptedInstall(lock, alive, result.stamp)
        if (install) {
          result.code = 'install-interrupted'
          result.retryableInstall = !install.appDir
          result.message = '安装助手已退出。重新安装时会先恢复上次未完成的安装。'
        }
      }
    }
    if (result.code === 'install-interrupted' && !present(join(stateDir, 'install-pending'))) {
      const journal = join(stateDir, 'install.json')
      if (!present(journal) || ['completed', 'rolled-back'].includes(readJson(journal)?.phase)) {
        result.recoveryRequired = false
        result.retryableInstall = false
        result.message = '上次安装助手已退出，未完成的安装事务已处理。'
      }
    }
    return {
      status: result.status,
      mode: result.mode,
      stamp: result.stamp,
      finishedAt: result.finishedAt,
      updated: result.updated === true,
      warning: typeof result.warning === 'string' ? result.warning : undefined,
      closesApp: result.status === 'pending' ? readPendingQuitStatus(stateDir, result) : undefined,
      message: typeof result.message === 'string' ? result.message : '',
      code: typeof result.code === 'string' ? result.code : undefined,
      recoveryRequired: result.recoveryRequired === true,
      ...(result.retryableInstall === true ? { retryableInstall: true } : {}),
      logPath: join(stateDir, 'last-run.log'),
    }
  } catch {
    return undefined
  }
}

function readPendingQuitStatus(stateDir, result) {
  const pending = readJson(join(stateDir, 'pending', 'request.json'))
  if (!result.stamp || pending?.stamp !== result.stamp || pending.mode !== result.mode) return undefined
  const quit = readJson(join(stateDir, 'pending-quit.json'))
  return quit?.stamp === result.stamp && typeof quit.closesApp === 'boolean' ? quit.closesApp : undefined
}

export function recordPendingQuitStatus(stateDir, stamp, closesApp) {
  // The worker alone publishes terminal results. A late quit callback can
  // publish this hint, which readers apply only to the matching pending job.
  const file = join(stateDir, 'pending-quit.json')
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    trustedHome(dirname(resolve(stateDir))).ordinary(file)
    const result = readJson(join(stateDir, 'last-result.json'))
    const pending = readJson(join(stateDir, 'pending', 'request.json'))
    if (result?.status !== 'pending' || result.stamp !== stamp || pending?.stamp !== stamp || pending.mode !== result.mode) return
    writeFileSync(temporary, JSON.stringify({ stamp, closesApp }), { flag: 'wx', mode: 0o600 })
    renameSync(temporary, file)
  } catch {} finally {
    try { rmSync(temporary, { force: true }) } catch {}
  }
}

// One permit per switch. Cancellation and publication compete for the same
// unlink, so a late click can never cancel a different job or a committed move.
export function switchPermit(lock, request) {
  if (!request.permit) return undefined // older requests
  if (!/^[0-9a-f-]{36}$/.test(request.permit)) throw Error('切换凭据无效')
  return join(lock, 'permit-' + request.permit)
}

export function cancelSwitch(paths, stamp) {
  const lock = join(paths.stateDir, 'pending')
  const file = join(lock, 'request.json')
  const trust = trustedHome(paths.home)
  trust.ordinary(file)
  const request = readJson(file)
  const expired = () => Object.assign(Error('本次切换已结束或无法取消，请刷新后查看结果。'), { code: 'switch-expired' })
  if (!stamp || request?.stamp !== stamp || !['link', 'unlink'].includes(request.mode)
      || paths.host === 'next' || request.host === 'next' || request.liveDir !== paths.activeDir
      || request.pids?.[0] !== process.pid || request.pids?.[1] !== process.ppid || !request.permit) throw expired()
  const permit = switchPermit(lock, request)
  trust.ordinary(permit)
  try { unlinkSync(permit) } catch (error) {
    if (error.code === 'ENOENT') throw expired()
    throw error
  }
  return { cancelled: true, stamp }
}

const quitObservationResets = new WeakMap()

export function resetQuitObservation(permit, host = process) {
  const resets = quitObservationResets.get(host)
  if (!resets) return
  for (const reset of resets) reset(permit)
}

// Desktop inspects tasks once per native quit dialog. A new inspection while
// the same switch is waiting means the previous quit did not go ahead.
export function observeQuitAttempts(paths, host = process) {
  let previous
  const reset = permit => {
    if (!permit || previous?.permit === permit) previous = undefined
  }
  const inspect = message => {
    if (message?.type !== 'quit-inspection' || !Number.isSafeInteger(message.requestId)) return
    const request = readJson(join(paths.stateDir, 'pending', 'request.json'))
    if (!request?.permit) return
    if (previous?.permit === request.permit && previous.id !== message.requestId) {
      try { cancelSwitch(paths, request.stamp) } catch { /* Already settled. */ }
    }
    previous = { permit: request.permit, id: message.requestId }
  }
  let resets = quitObservationResets.get(host)
  if (!resets) {
    resets = new Set()
    quitObservationResets.set(host, resets)
  }
  resets.add(reset)
  host.on('message', inspect)
  return () => {
    host.off('message', inspect)
    resets.delete(reset)
    if (resets.size === 0 && quitObservationResets.get(host) === resets) {
      quitObservationResets.delete(host)
    }
  }
}

export function stagesNextUpdate(request) {
  return request?.host === 'next' && request.mode === 'install' && Boolean(request.appDir)
}

export function installPublishGate(stateDir) {
  return join(stateDir, 'install-pending', 'runtime', 'publish')
}

export function nextUpdateRestartMarker(stateDir, stamp) {
  return installPublishGate(stateDir) + '.restart-' + stamp
}

export function nextUpdatePreparation(paths, lastResult = readLastResult(paths.stateDir)) {
  if (paths.host !== 'next' || lastResult?.status !== 'pending' || lastResult.mode !== 'install') return undefined
  const request = readJson(join(paths.stateDir, 'install-pending', 'request.json'))
  if (!stagesNextUpdate(request) || request.stamp !== lastResult.stamp || request.liveDir !== paths.activeDir
      || request.pids?.[0] !== process.pid || request.pids?.[1] !== process.ppid) return undefined
  const gate = installPublishGate(paths.stateDir)
  if (existsSync(nextUpdateRestartMarker(paths.stateDir, request.stamp))) return 'restarting'
  return existsSync(gate + '.ready') ? 'ready' : 'preparing'
}

export function confirmNextUpdate(paths, stamp) {
  const lastResult = readLastResult(paths.stateDir)
  const phase = nextUpdatePreparation(paths, lastResult)
  if (lastResult?.stamp !== stamp || !['ready', 'restarting'].includes(phase)) {
    throw Object.assign(new Error('新版尚未准备好，或当前更新已结束。请刷新后重试。'), { code: 'update-not-ready' })
  }
  try { writeFileSync(nextUpdateRestartMarker(paths.stateDir, lastResult.stamp), '', { flag: 'wx', mode: 0o600 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return { confirmed: true }
}

const SYNC_SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4))

function retryWin32Sync(fn) {
  for (let attempt = 0; attempt <= 5; attempt += 1) {
    try {
      return fn()
    } catch (error) {
      if (process.platform === 'win32' && attempt < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
        Atomics.wait(SYNC_SLEEP_BUFFER, 0, 0, 50)
        continue
      }
      throw error
    }
  }
}

const INSTALL_WRITERS = ['installer.json', 'publisher.json']

function installerIsActive(lock, alive) {
  return INSTALL_WRITERS.some(name => {
    const file = join(lock, name)
    if (!present(file)) return false
    const installer = readJson(file)
    return !Number.isSafeInteger(installer?.pid) || installer.pid <= 1 || alive(installer.pid)
  })
}

function interruptedInstall(lock, alive, stamp) {
  const trust = trustedHome(dirname(dirname(resolve(lock))))
  for (const name of ['request.json', 'worker.json', ...INSTALL_WRITERS]) trust.ordinary(join(lock, name))
  const request = readJson(join(lock, 'request.json'))
  const worker = readJson(join(lock, 'worker.json'))
  if (request?.mode === 'install' && (stamp === undefined || request.stamp === stamp)
      && Number.isSafeInteger(worker?.pid) && worker.pid > 1 && !alive(worker.pid) && !installerIsActive(lock, alive)) return request
}

function installLockIsStale(lock, alive, now, mtimeMs) {
  if (present(join(lock, 'worker.json'))) return interruptedInstall(lock, alive)
  // The handshake records the worker before permitting it to run. Preserve the
  // grace period for an abandoned reservation with no recorded writer.
  return !installerIsActive(lock, alive) && pendingIsStale(lock, alive, now, mtimeMs)
}

function pendingIsStale(lock, alive, now, mtimeMs) {
  const worker = readJson(join(lock, 'worker.json'))
  const pid = worker?.pid
  if (Number.isInteger(pid) && pid > 1) {
    if (worker.mode === 'next-switch' && worker.phase === 'native') {
      return !alive(pid) && !alive(worker.guiPid)
    }
    if (!alive(pid)) return true
    if (worker.mode === 'next-switch' && worker.phase === 'reserved') return nextReservationExpired(worker, now)
    return false
  }
  // Locks written by older versions carry no worker pid. Keep them while the
  // app they were waiting for is still running; otherwise only age can tell.
  const request = readJson(join(lock, 'request.json'))
  if (Array.isArray(request?.pids) && request.pids.some(candidate => alive(candidate))) return false
  const startedAt = Number.isFinite(worker?.startedAt) ? worker.startedAt : mtimeMs
  return now() - startedAt > PENDING_STALE_MS
}

function nextReservationExpired(worker, now) {
  return Number.isFinite(worker.startedAt) && now() - worker.startedAt > DESKTOP_EXIT_WAIT_MS
}

// Reclaim, dispatch and settlement all recheck ownership inside this gate.
// If the directory is detached, clean up the gate at its new path.
function withPendingMutation(lock, mutate) {
  const gate = join(lock, '.mutation')
  const before = lstatSync(lock)
  if (!before.isDirectory() || before.isSymbolicLink()) throw busyError(lock)
  mkdirSync(gate)
  let location = lock
  try {
    const current = lstatSync(lock)
    if (current.ino !== before.ino || current.dev !== before.dev || current.birthtimeMs !== before.birthtimeMs) return false
    return mutate(target => {
      retryWin32Sync(() => renameSync(lock, target))
      location = target
    }, before.mtimeMs)
  } finally {
    try { retryWin32Sync(() => rmdirSync(join(location, '.mutation'))) } catch {}
  }
}

function pruneStale(staleRoot, keep) {
  try {
    const entries = readdirSync(staleRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.startsWith('pending-'))
      .map(entry => {
        try { return { name: entry.name, at: statSync(join(staleRoot, entry.name)).mtimeMs } } catch { return undefined }
      })
      .filter(Boolean)
      .sort((left, right) => right.at - left.at)
    for (const entry of entries.slice(keep)) {
      try { rmSync(join(staleRoot, entry.name), { recursive: true, force: true }) } catch {}
    }
  } catch {}
}

function archiveStale(stateDir, now, detach) {
  const staleRoot = join(stateDir, 'stale')
  mkdirSync(staleRoot, { recursive: true })
  const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-')
  const target = join(staleRoot, `pending-${stamp}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`)
  detach(target)
  return target
}

function reclaimPending(lock, stateDir, stale, now, keep, beforeArchive = () => {}) {
  try {
    if (!stale(lstatSync(lock).mtimeMs)) return false
    const archived = withPendingMutation(lock, (detach, mtimeMs) => {
      if (!stale(mtimeMs)) return false
      beforeArchive()
      return archiveStale(stateDir, now, detach)
    })
    if (archived) pruneStale(join(stateDir, 'stale'), keep)
    return Boolean(archived)
  } catch (error) {
    if (error.code === 'ENOENT') return true
    if (['EEXIST', 'busy'].includes(error.code)) return false
    throw busyError(lock, `陈旧记录无法自动归档：${error.message}`)
  }
}

function busyError(lock, detail = '') {
  if (detail === '') {
    const mode = readJson(join(lock, 'worker.json'))?.mode ?? readJson(join(lock, 'request.json'))?.mode
    if (mode === 'standalone-start') {
      return Object.assign(new Error(`独立酒馆服务正在启动，请稍后再试；若启动已异常中断，重试时系统会自动清理陈旧记录（${lock}）。`), { code: 'busy' })
    }
    if (mode === 'next-switch') {
      return Object.assign(new Error(`NEXT 正在切换配置，请稍后再试；若切换已中断，重试时系统会自动清理陈旧记录（${lock}）。`), { code: 'busy' })
    }
    if (mode === 'install') {
      return Object.assign(new Error(`正在安装或更新桌面配置，请稍后再试；若安装已异常中断，重试时系统会自动清理陈旧记录（${lock}）。`), { code: 'busy' })
    }
  }
  const suffix = detail === '' ? '' : `；${detail}`
  return Object.assign(new Error(`已有一个切换在等待桌面退出（最长两分钟），请稍后再试${suffix}；若桌面已退出且超过三分钟，重试时系统会自动清理陈旧记录（${lock}）。`), { code: 'busy' })
}

/**
 * Claim the single pending slot, archiving a lock whose helper is gone.
 * @param {string} stateDir - profile-bridge state directory.
 * @param {{ alive?: Function, now?: Function, keep?: number, installing?: boolean, recoverInstall?: boolean, allowInterruptedInstall?: boolean }} [options] - lock and recovery options.
 * @returns {{ lock: string, reclaimed: boolean }} claimed lock and whether an old one was archived.
 */
export function acquirePendingLock(stateDir, { alive = processAlive, now = Date.now, keep = STALE_LIMIT, installing = false, recoverInstall = false, allowInterruptedInstall = false } = {}) {
  trustedHome(dirname(resolve(stateDir))).ordinary(stateDir)
  assertBridgeUpdateComplete(stateDir)
  if (!allowInterruptedInstall) {
    const blocker = installJournalBlocker(stateDir, alive)
    if (blocker) throw blocker
  }
  mkdirSync(stateDir, { recursive: true })
  // Both slots fence one another. Only an installer can recover the other
  // slot's interrupted installation, and only while holding its own slot.
  const lock = join(stateDir, installing ? 'install-pending' : 'pending')
  const other = join(stateDir, installing ? 'pending' : 'install-pending')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if ((installing || !recoverInstall) && present(other)) throw busyError(other)
    try {
      mkdirSync(lock)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const stale = mtimeMs => installing ? installLockIsStale(lock, alive, now, mtimeMs) : pendingIsStale(lock, alive, now, mtimeMs)
      if (attempt === 0 && reclaimPending(lock, stateDir, stale, now, keep)) continue
      throw busyError(lock)
    }
    try {
      let recoveredOther = false
      if (present(other)) {
        if (!installing && recoverInstall) {
          recoveredOther = reclaimPending(other, stateDir, () => interruptedInstall(other, alive), now, keep, () => {
            const result = readLastResult(stateDir, { alive, now })
            if (result?.code === 'install-interrupted') publishResult(stateDir, result)
          })
        }
        if (present(other)) throw busyError(other)
      }
      return { lock, reclaimed: attempt > 0 || recoveredOther }
    } catch (error) {
      try {
        // This slot is still empty. Recursive rmSync can abort on non-ASCII Windows paths.
        rmdirSync(lock)
      } catch (cleanupError) { if (cleanupError.code !== 'ENOENT') throw cleanupError }
      throw error
    }
  }
  throw busyError(lock)
}

export function beginNextSwitch(paths, { validate, alive = processAlive, now = Date.now }) {
  if (paths?.host !== 'next') {
    throw Object.assign(new Error('仅 NEXT 宿主支持原生配置切换锁。'), { code: 'bad-target' })
  }
  assertManagementJournalComplete(paths.stateDir)
  if (readLastResult(paths.stateDir, { alive, now })?.recoveryRequired) {
    throw Object.assign(new Error('上次切换需要检查入口与备份，未安排新切换。'), { code: 'recovery-required', recoveryRequired: true })
  }
  const { lock } = acquirePendingLock(paths.stateDir, { alive, now })
  try {
    const { name } = validate()
    const token = randomUUID()
    writeJsonAtomic(join(lock, 'worker.json'), {
      pid: process.pid, startedAt: now(), mode: 'next-switch', phase: 'reserved', target: name, token,
    })
    return { target: name, token }
  } catch (error) {
    rmSync(lock, { recursive: true, force: true })
    throw error
  }
}

function mutateNextSwitch(paths, token, mutate) {
  const value = String(token || '')
  if (!/^[0-9a-f-]{36}$/.test(value)) {
    throw Object.assign(new Error('切换凭据无效。'), { code: 'bad-request' })
  }
  const lock = join(paths.stateDir, 'pending')
  const file = join(lock, 'worker.json')
  trustedHome(paths.home).ordinary(file)
  const owns = worker => worker?.mode === 'next-switch' && worker.pid === process.pid && worker.token === value
  if (!owns(readJson(file))) return false
  try {
    return withPendingMutation(lock, detach => {
      const worker = readJson(file)
      if (!owns(worker) || present(join(lock, 'request.json'))) return false
      return mutate(worker, { detach, file })
    })
  } catch (error) {
    if (['ENOENT', 'EEXIST'].includes(error.code)) return false
    throw error
  }
}

export function startNextSwitch(paths, token) {
  const started = mutateNextSwitch(paths, token, (worker, { file }) => {
    if (worker.phase !== 'reserved' || nextReservationExpired(worker, Date.now)) return false
    writeJsonAtomic(file, { ...worker, phase: 'native', guiPid: process.ppid })
    return true
  })
  if (!started) throw Object.assign(new Error('切换请求已失效，请重试。'), { code: 'switch-expired' })
  return { started }
}

export function releaseNextSwitch(paths, token) {
  const releasing = join(paths.stateDir, `.pending-releasing-${process.pid}-${randomUUID()}`)
  const released = mutateNextSwitch(paths, token, (worker, { detach }) => {
    if (worker.phase === 'native') {
      // NEXT's native command resolves both on cancel and after writing the
      // selection and initiating relaunch. In the latter case the GUI still owns
      // the operation, even if the renderer or Host disconnects first.
      const file = join(paths.home, 'desktop-next.json')
      trustedHome(paths.home).ordinary(file)
      const selection = present(file) ? readJson(file)?.active : 'desktop'
      if (selection !== paths.activeName || selection === worker.target) return false
    }
    detach(releasing)
    return true
  })
  if (released) {
    try { rmSync(releasing, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  }
  return { released }
}

function assertBridgeUpdateComplete(stateDir) {
  const file = join(stateDir, 'bridge-update.json')
  if (!present(file)) return
  try {
    trustedHome(dirname(resolve(stateDir))).ordinary(file)
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (record.schemaVersion === 1 && ['completed', 'rolled-back'].includes(record.phase)) return
  } catch {}
  throw Object.assign(new Error(`原版切换组件更新尚未安全结束，未安排切换；重新运行安装器会自动恢复中断的更新（记录：${file}）。`), { code: 'recovery-required', recoveryRequired: true })
}

function liveInstallLock(stateDir, alive) {
  const trust = trustedHome(dirname(resolve(stateDir)))
  const pending = join(stateDir, 'pending')
  try {
    if (present(pending) && !present(join(pending, 'request.json'))) {
      const workerFile = join(pending, 'worker.json')
      trust.ordinary(workerFile)
      const worker = readJson(workerFile)
      if (worker?.mode === 'install' && Number.isInteger(worker.pid) && worker.pid > 1 && alive(worker.pid)) return pending
    }
  } catch {}
  const installPending = join(stateDir, 'install-pending')
  try {
    if (present(installPending)) {
      const requestFile = join(installPending, 'request.json')
      const workerFile = join(installPending, 'worker.json')
      trust.ordinary(requestFile)
      trust.ordinary(workerFile)
      const request = readJson(requestFile)
      const worker = readJson(workerFile)
      if (request?.mode === 'install' && ((Number.isInteger(worker?.pid) && worker.pid > 1 && alive(worker.pid))
          || installerIsActive(installPending, alive))) return installPending
    }
  } catch {}
  return undefined
}

export function installJournalBlocker(stateDir, alive = processAlive) {
  const file = join(stateDir, 'install.json')
  if (!present(file)) return
  let record
  try {
    trustedHome(dirname(resolve(stateDir))).ordinary(file)
    record = JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
  if (['completed', 'rolled-back'].includes(record?.phase)) return
  if (record?.phase === 'preparing') {
    const activeLock = liveInstallLock(stateDir, alive)
    if (activeLock) return busyError(activeLock)
  }
  return Object.assign(new Error(`桌面安装事务尚未安全结束，未安排切换或启动；重新运行安装器会自动恢复中断的安装（记录：${file}）。`), { code: 'recovery-required', recoveryRequired: true })
}

function assertManagementJournalComplete(stateDir) {
  const file = join(stateDir, 'installation-operation.json')
  if (!present(file)) return
  try {
    trustedHome(dirname(resolve(stateDir))).ordinary(file)
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (record.schemaVersion === 1 && ['completed', 'rolled-back'].includes(record.phase)) return
  } catch {}
  throw Object.assign(new Error(`安装管理记录尚未安全结束；请先检查备份与 ${file}，未安排切换。`), { code: 'recovery-required', recoveryRequired: true })
}

// A spawned process can still fail to import the worker. Wait for readiness
// before authorizing it to run, and before the Host asks Desktop to quit.
async function startWorker(worker, job, request, reclaimed) {
  const child = spawn(process.execPath, [worker, job, '--handshake'], {
    windowsHide: true, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    cwd: request.stateDir, env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
  })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  const options = { signal: controller.signal }
  try {
    const [message] = await Promise.race([once(child, 'message', options), once(child, 'exit', options), once(child, 'disconnect', options)])
    if (message !== 'ready' || !child.connected || !Number.isInteger(child.pid) || child.pid <= 1) throw Error('助手在就绪前退出')
    writeFileSync(join(dirname(job), 'worker.json'), JSON.stringify({ pid: child.pid, startedAt: Date.now() }), { flag: 'wx', mode: 0o600 })
    await new Promise((resolve, reject) => child.send('start', error => error ? reject(error) : resolve()))
    return { pid: child.pid, logPath: join(request.stateDir, 'last-run.log'), reclaimed, stamp: request.stamp }
  } finally {
    clearTimeout(timeout)
    controller.abort()
    if (child.connected) child.disconnect()
    child.unref()
  }
}

// Lock is acquired before responding, so repeated clicks cannot schedule competing switches.
export function scheduleSwitch(request, options = {}) {
  assertManagementJournalComplete(request.stateDir)
  const last = readLastResult(request.stateDir, options)
  const installing = request.mode === 'install'
  const firstInstall = installing && !request.appDir
  if (last?.recoveryRequired && !(firstInstall && last.retryableInstall)) {
    throw Object.assign(new Error(`上次切换需要检查入口与备份，未安排新切换：${last.message} 日志：${last.logPath}`), { code: 'recovery-required' })
  }
  const alive = options.alive ?? processAlive
  if (request.host !== 'next' && ['link', 'unlink'].includes(request.mode) && last?.status === 'pending' && last.closesApp === false) {
    const lock = join(request.stateDir, 'pending')
    const trust = trustedHome(dirname(resolve(request.stateDir)))
    trust.ordinary(join(lock, 'request.json'))
    trust.ordinary(join(lock, 'worker.json'))
    assertBridgeUpdateComplete(request.stateDir)
    const installLock = join(request.stateDir, 'install-pending')
    if (present(installLock)) throw busyError(installLock)
    const existing = readJson(join(lock, 'request.json'))
    const worker = readJson(join(lock, 'worker.json'))
    if (existing?.stamp === last.stamp && existing.mode === request.mode
        && (!existing.permit || present(switchPermit(lock, existing)))
        && (existing.host ?? 'desktop') === (request.host ?? 'desktop')
        && existing.liveDir === request.liveDir
        && existing.targetDir === request.targetDir
        && existing.backupDir === request.backupDir
        && Array.isArray(request.pids) && isDeepStrictEqual(existing.pids, request.pids)
        && isDeepStrictEqual(existing.ownership?.roots, request.ownership?.roots)
        && Number.isInteger(worker?.pid) && worker.pid > 1 && alive(worker.pid)) {
      const age = (options.now ?? Date.now)() - worker.startedAt
      if (!Number.isFinite(age) || age < 0 || age + DESKTOP_QUIT_TIMEOUT_MS + QUIT_RETRY_MARGIN_MS >= DESKTOP_EXIT_WAIT_MS) {
        throw busyError(lock, '等待即将结束，请等本次切换结束后重试')
      }
      resetQuitObservation(existing.permit, options.host)
      return { pid: worker.pid, logPath: join(request.stateDir, 'last-run.log'), reclaimed: false, reused: true, stamp: existing.stamp }
    }
  }
  const { lock, reclaimed } = acquirePendingLock(request.stateDir, { ...options, installing, allowInterruptedInstall: firstInstall })
  const job = join(lock, 'request.json')
  let jobWritten = false
  const failed = error => {
    const message = '无法启动切换助手：' + error.message
    const releasing = join(request.stateDir, `.pending-releasing-${process.pid}-${randomUUID()}`)
    try {
      withPendingMutation(lock, detach => {
        // An installer may have reclaimed the slot after the helper exited.
        if (jobWritten && readJson(job)?.stamp !== request.stamp) return
        try {
          publishResult(request.stateDir, { status: 'failed', mode: request.mode, stamp: request.stamp, code: 'worker-start-failed', message })
        } finally {
          detach(releasing)
        }
      })
    } catch (cleanupError) {
      if (!['ENOENT', 'EEXIST'].includes(cleanupError.code)) throw cleanupError
    } finally {
      rmSync(releasing, { recursive: true, force: true, maxRetries: 3 })
    }
    throw Object.assign(new Error(message, { cause: error }), { code: 'worker-start-failed' })
  }
  let worker = fileURLToPath(new URL('./worker.mjs', import.meta.url))
  try {
    if (['install', 'relocate', 'uninstall'].includes(request.mode)) {
      // Run from state storage: the transaction may quarantine the source that
      // originally loaded this plugin. All imports must survive that operation.
      const runtime = join(lock, 'runtime')
      mkdirSync(runtime)
      const library = dirname(fileURLToPath(import.meta.url))
      for (const name of readdirSync(library).filter(name => /\.(mjs|ps1)$/.test(name))) {
        copyFileSync(join(library, name), join(runtime, name))
      }
      if (request.mode !== 'install') copyFileSync(join(request.installation.appDir, 'bin', 'installation-state.cjs'), join(runtime, 'installation-state.cjs'))
      worker = join(runtime, 'worker.mjs')
    }
    if (['link', 'unlink'].includes(request.mode)) {
      request = { ...request, permit: randomUUID() }
      writeFileSync(switchPermit(lock, request), '', { flag: 'wx', mode: 0o600 })
    }
    writeFileSync(job, JSON.stringify(request), { flag: 'wx', mode: 0o600 })
    jobWritten = true
    publishResult(request.stateDir, { status: 'pending', mode: request.mode, stamp: request.stamp })
    return startWorker(worker, job, request, reclaimed).catch(failed)
  } catch (error) {
    return failed(error)
  }
}
