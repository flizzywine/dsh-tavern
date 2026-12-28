import { existsSync, readFileSync, writeFileSync, appendFileSync, rmSync, rmdirSync, lstatSync, realpathSync, unlinkSync, openSync, fsyncSync, closeSync, renameSync } from 'node:fs'
import { basename, join, dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { inflateRawSync } from 'node:zlib'
import { installPublishGate, nextUpdateRestartMarker, processAlive, publishResult, stagesNextUpdate, waitForExit, switchPermit, switchProfile, relaunchApp } from './helper.mjs'
import { waitForOwnedExit } from './processes.mjs'
import { assertStandaloneIdle, validateSwitchBackup, hasInstalledBridge, hasNextTavern, readManifest, validateDesktopLaunch, validateLauncherStorage, validateOriginalRestore } from './state.mjs'
import { downloadInstaller } from './installer-download.mjs'
import { recordProfileContinuation } from './startup-profile.mjs'

async function waitForSwitch(request, lock, wait) {
  const permit = switchPermit(lock, request)
  if (!permit) { await wait(); return true }
  if (!existsSync(permit)) return false
  const controller = new AbortController()
  const timer = setInterval(() => {
    if (!existsSync(permit)) controller.abort()
  }, 150)
  try {
    let failure
    try { await wait(controller.signal) } catch (error) { failure = error }
    // Last check is atomic even if the desktop exits between two polls.
    try { unlinkSync(permit) } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
    if (failure) throw failure
    return true
  } finally { clearInterval(timer) }
}

function summarizeTranscriptError(transcriptPath) {
  try {
    const raw = readFileSync(transcriptPath, 'utf8')
    const sanitized = raw
      .replace(/https?:\/\/[^\s<>"')]+/g, value => { try { const u = new URL(value); return u.origin + u.pathname } catch { return '[URL]' } })
      .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
      .replace(/((?:authorization|token|password|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
    const lines = sanitized.split(/\r?\n/).map(line => line.trim()).filter(line =>
      line !== ''
      && !/^DSH_STATUS\s/.test(line)
      && !/^Progress:\s/.test(line)
      && !/^\+/.test(line)
      && !/^(所在位置|At )\S*/.test(line)
      && !/^(CategoryInfo|FullyQualifiedErrorId)\s*:/.test(line)
      && !/^Node\.js v\d+/.test(line),
    )
    const tail = lines.slice(-6).join('\n').trim()
    return tail.length > 600 ? tail.slice(-600) : tail
  } catch {
    return ''
  }
}

function readZipTextEntry(zipPath, targetName) {
  const buffer = readFileSync(zipPath)
  let end = -1
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65557); at--) {
    if (buffer.readUInt32LE(at) === 0x06054b50) { end = at; break }
  }
  if (end < 0) throw new Error('离线安装包结构损坏')
  const count = buffer.readUInt16LE(end + 10)
  let at = buffer.readUInt32LE(end + 16)
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('离线安装包目录损坏')
    const method = buffer.readUInt16LE(at + 10)
    const compressed = buffer.readUInt32LE(at + 20)
    const size = buffer.readUInt32LE(at + 24)
    const nameLength = buffer.readUInt16LE(at + 28)
    const local = buffer.readUInt32LE(at + 42)
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
    if (name !== targetName) continue
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const data = buffer.subarray(start, start + compressed)
    const bytes = method === 0 ? data : method === 8 ? inflateRawSync(data) : null
    if (!bytes || bytes.length !== size) throw new Error(`离线安装包内容损坏：${name}`)
    return bytes.toString('utf8')
  }
  throw new Error(`离线安装包缺少 ${targetName}`)
}

async function installTavern(request, { log, waitForDesktop }) {
  const windows = process.platform === 'win32'
  const next = request.host === 'next'
  const replacesNext = hasNextTavern(request.home)
  const name = windows ? 'install.ps1' : 'install.sh'
  const lock = join(request.stateDir, 'install-pending')
  const script = join(lock, 'runtime', name)
  const gate = installPublishGate(request.stateDir)
  const transcriptPath = join(request.stateDir, 'last-run.log.out')
  writeFileSync(transcriptPath, '')
  let content
  let proxyEnv = {}
  if (request.offlineArchive) {
    if (!existsSync(request.offlineArchive)) throw new Error(`找不到离线安装包：${request.offlineArchive}`)
    writeFileSync(gate + '.progress', '离线安装：正在准备本地安装脚本…')
    content = readZipTextEntry(request.offlineArchive, name)
  } else {
    writeFileSync(gate + '.progress', '正在下载安装脚本…')
    ;({ content, proxyEnv } = await downloadInstaller(name, { log, preparingUpdate: Boolean(waitForDesktop), next, replacesNext, updateSource: request.updateSource }))
  }
  const normalizedContent = content.replace(/^\uFEFF/, '')
  writeFileSync(script, windows ? '\uFEFF' + normalizedContent : normalizedContent, { flag: 'wx', mode: 0o600 })
  const env = { ...process.env, ...proxyEnv, DSH_HOME: request.home, DSH_TAVERN_HOST: next ? 'next' : 'desktop',
    DSH_DESKTOP_APP_EXECUTABLE: request.relaunch, DSH_TAVERN_LAUNCHER_INSTALL: '1', DSH_TAVERN_PUBLISH_GATE: gate,
    ...(request.updateSource ? { DSH_TAVERN_UPDATE_SOURCE: request.updateSource } : {}),
    ...(request.offlineArchive ? { DSH_TAVERN_OFFLINE_ARCHIVE: request.offlineArchive } : {}) }
  if (next) {
    env.DSH_TAVERN_NEXT_EXECUTABLE = request.relaunch
    if (!waitForDesktop) writeFileSync(gate, 'publish', { flag: 'wx' })
  } else {
    env.DSH_TAVERN_LATE_PUBLISH = '1'
    env.DSH_TAVERN_INSTALL_INACTIVE = '1'
    env.DSH_TAVERN_PREPARING_DESKTOP_PID = String(request.pids[1])
  }
  if (request.appDir) env.DSH_TAVERN_APP_DIR = request.appDir
  writeFileSync(gate + '.progress', '正在下载酒馆文件…')
  if (replacesNext) env.DSH_TAVERN_REQUIRE_NEXT_MIGRATION = '1'
  for (const key of ['ELECTRON_RUN_AS_NODE', 'DSH_PROFILE', 'DSH_PROFILE_DIR']) delete env[key]
  const command = windows ? 'powershell.exe' : '/bin/bash'
  const args = windows ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] : [script]
  const transcript = openSync(transcriptPath, 'w', 0o600)
  try {
    const child = spawn(command, args, { env, stdio: ['ignore', transcript, transcript], windowsHide: true })
    let finished = false
    // Keep the outcome handled even if the installer exits while waiting for NEXT.
    const completion = new Promise(resolve => {
      child.once('error', resolve)
      child.once('exit', (code, signal) => {
        if (code === 0) return resolve(undefined)
        const detail = summarizeTranscriptError(transcriptPath)
        return resolve(new Error(`酒馆安装失败（${signal ?? code}）${detail ? `：${detail}` : '，请查看「说明与日志」。'}`))
      })
    }).then(error => { finished = true; return error })
    try {
      if (child.pid) writeFileSync(join(lock, 'installer.json'), JSON.stringify({ pid: child.pid }), { flag: 'wx', mode: 0o600 })
    } catch (error) {
      await completion
      throw error
    }
    if (waitForDesktop) {
      try {
        const restart = nextUpdateRestartMarker(request.stateDir, request.stamp)
        while (!finished && !existsSync(restart)) {
          if (!request.pids.every(processAlive)) throw new Error('NEXT 在确认更新前退出，已取消本次准备。')
          await delay(250)
        }
        if (!finished) {
          writeFileSync(gate + '.progress', '正在等待 NEXT 退出并应用更新…')
          await waitForDesktop()
          if (!finished) writeFileSync(gate, 'publish', { flag: 'wx' })
        }
      } catch (error) {
        if (!finished) writeFileSync(gate, 'cancel', { flag: 'wx' })
        await completion
        throw error
      }
    }
    const error = await completion
    if (error) throw error
  } finally {
    closeSync(transcript)
    if (request.offlineArchive && existsSync(request.offlineArchive)) {
      try { rmSync(request.offlineArchive, { force: true }) } catch {}
    }
  }
  return { installed: true }
}

async function performJob(request, options) {
  if (request.mode === 'install') return installTavern(request, options)
  if (['link', 'unlink'].includes(request.mode)) {
    const paths = { ...jobPaths(request), stateDir: request.stateDir }
    const check = () => {
      if (request.mode === 'unlink') {
        const backup = validateSwitchBackup(paths)
        if (request.backupDir && backup !== request.backupDir) throw Error('原版备份已变化，请重新确认后再切换。')
        return
      }
      if (!hasInstalledBridge(readManifest(request.targetDir), request.targetDir)) {
        throw Error('目标配置的酒馆启动器缺失或不完整，未修改当前入口。')
      }
      if (basename(request.targetDir) === 'tavern') assertStandaloneIdle(paths.home)
    }
    check()
    return switchProfile(request, { ...options, beforePublish: () => { check(); validateSwitchStorage(request) } })
  }
  if (!['relocate', 'uninstall'].includes(request.mode)) throw Error('未知切换操作')
  const require = createRequire(import.meta.url)
  const { acquireInstallation } = require('./installation-state.cjs')
  const lease = acquireInstallation({ dshHome: request.home, sourceRoot: request.installation.appDir })
  try {
    const { performInstallation, validateInstallationRequest } = await import('./installation.mjs')
    const fresh = validateInstallationRequest({ home: request.home, stateDir: request.stateDir, activeDir: request.liveDir }, request.mode, { confirmed: true, destination: request.destination })
    if (JSON.stringify(fresh.installation.entries) !== JSON.stringify(request.installation.entries)) throw new Error('安装目录已改变，请刷新后重试。')
    const { assertInstallationIdle } = await import('./installation-processes.mjs')
    await assertInstallationIdle(request)
    if (request.mode === 'uninstall' && lstatSync(request.liveDir).isSymbolicLink()) {
      validateOriginalRestore(jobPaths(request), request.relaunch ?? '')
      if (realpathSync(request.liveDir) !== realpathSync(fresh.installation.profileDir)) throw new Error('desktop 入口不是当前酒馆，未修改其他 profile。')
      // Record intent before the two-step desktop restore: a crash here must
      // also fence standalone installers, not only the bridge pending queue.
      const journalFile = join(request.stateDir, 'installation-operation.json')
      const writeRestore = phase => lease.withOwnership(() => {
        const temporary = journalFile + '.restore-' + process.pid + '.tmp'
        const fd = openSync(temporary, 'wx', 0o600)
        try { writeFileSync(fd, JSON.stringify({ schemaVersion: 1, mode: 'uninstall-restore', phase, stamp: request.stamp })); fsyncSync(fd) } finally { closeSync(fd) }
        renameSync(temporary, journalFile)
      })
      writeRestore('preparing')
      try {
        await switchProfile({ ...request, mode: 'unlink' }, {
          ...options, beforePublish: () => validateOriginalRestore(jobPaths(request), request.relaunch ?? ''),
          rename: (from, to) => lease.withOwnership(() => renameSync(from, to)),
        })
        writeRestore('completed')
      } catch (error) {
        if (!error.recoveryRequired) {
          try { writeRestore('rolled-back') } catch (journalError) {
            error = Object.assign(new Error(`原版恢复结果需要检查：${journalFile}；${journalError.message}`, { cause: error }), { recoveryRequired: true, code: 'recovery-required' })
          }
        }
        throw error
      }
    }
    return await performInstallation(request, { ...options, ownership: lease, afterCopy: () => assertInstallationIdle(request) })
  } catch (error) {
    if (error.recoveryRequired) {
      try { lease.retain(error.message, { ownerDone: true }) } catch { /* Never alter a replacement owner. */ }
    }
    throw error
  } finally {
    // Unsafe transactions retain the install fence until explicit recovery.
    for (let retry = 0; ; retry++) {
      try {
        if (!lease.owner.unsafeToRetry) lease.release()
        break
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || retry >= 5) {
          options.log(`安装锁清理未完成：${error.message}`)
          break
        }
        await delay(50 * (retry + 1))
      }
    }
  }
}

function jobPaths(request) {
  return { host: request.host, home: request.home ?? dirname(request.stateDir), profilesDir: request.profilesRoot }
}

function validateSwitchStorage(request) {
  const paths = jobPaths(request)
  const validate = name => validateLauncherStorage(paths, name, request.relaunch ?? '')
  if (request.mode === 'link' && request.targetDir) validate(basename(request.targetDir))
  if (['link', 'unlink'].includes(request.mode)) validate('desktop')
  if (request.host === 'next' && request.mode === 'install') {
    validate('tavern')
    validateDesktopLaunch(paths, request.relaunch ?? '')
  }
}

/** Run outside the profiles tree; never relaunch an app after failed recovery. */
export async function runSwitchJob(job, {
  wait = waitForExit, waitOwned = waitForOwnedExit, perform = performJob,
  relaunch = relaunchApp,
} = {}) {
  const lock = dirname(job)
  try { writeFileSync(join(lock, 'worker.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now() }), { flag: 'wx', mode: 0o600 }) } catch {}
  let request
  let exited = false
  let recoveryRequired = false
  let preventRelaunch = false
  let failed = false
  let outcome
  const persist = result => {
    outcome = { mode: request.mode, stamp: request.stamp, finishedAt: new Date().toISOString(),
      logPath: join(request.stateDir, 'last-run.log'), ...result }
    publishResult(request.stateDir, outcome)
  }
  let log = () => {}
  try {
    request = JSON.parse(readFileSync(job, 'utf8'))
    log = message => {
      try { appendFileSync(join(request.stateDir, 'last-run.log'), new Date().toISOString() + ' ' + message + '\n') } catch {}
    }
    log(`已排队 ${request.stamp} (${request.mode})。`)
    try {
      validateSwitchStorage(request)
      const stagedUpdate = stagesNextUpdate(request)
      const waitForDesktop = async () => {
        const proceed = await waitForSwitch(request, lock, signal => request.ownership
          ? waitOwned(request.ownership, { signal }) : wait(request.pids, { signal }))
        if (!proceed) {
          log('已取消切换，当前配置保持不变。')
          persist({ status: 'cancelled', message: '已取消切换。' })
          return false
        }
        exited = true
        // NEXT terminals can outlive the GUI. The installer independently checks
        // for other desktops and rolls back if an open handle blocks publication.
        if (!stagedUpdate && ['install', 'relocate', 'uninstall'].includes(request.mode) && request.ownership?.descendants?.length) {
          await waitOwned({ roots: request.ownership.descendants }, { timeout: 15000 })
        }
        validateSwitchStorage(request)
        return true
      }
      if (!stagedUpdate && (request.mode !== 'install' || request.host === 'next')) {
        if (!await waitForDesktop()) return 0
      }
      // Ancestry alone cannot identify the holder of a directory lock.
      const result = await perform(request, { log, waitForDesktop: stagedUpdate ? waitForDesktop : undefined, retry: { onRetry: ({ from, to, code, attempt }) => {
        log(`目录占用重试 ${attempt}: ${code} ${from} → ${to}`)
      } } })
      log(JSON.stringify(result))
      if (request.host !== 'next' && ['link', 'unlink'].includes(request.mode)) {
        try { recordProfileContinuation(request.home || dirname(resolve(request.stateDir)), request.mode === 'link' ? 'tavern' : 'desktop') } catch {}
      }
      const message = stagedUpdate ? '酒馆更新完成。' : request.mode === 'install' ? '酒馆安装完成。'
        : request.mode === 'uninstall' ? '酒馆已卸载，资料已保留。' : '切换完成。'
      if (result?.relaunchWarning) preventRelaunch = true
      const warning = result?.relaunchWarning ?? result?.warning
      persist({ status: 'succeeded', message, updated: stagedUpdate, warning })
      if (warning) log(warning)
      log(message)
    } catch (error) {
      failed = true
      recoveryRequired = error.recoveryRequired === true
      preventRelaunch = error.preventRelaunch === true
      log('ERROR: ' + error.message)
      persist({ status: 'failed', message: error.message, code: error.code, recoveryRequired })
    }
  } catch (error) {
    failed = true
    log('ERROR: ' + error.message)
  } finally {
    if (exited && !recoveryRequired && !preventRelaunch && request?.relaunch) {
      try {
        validateDesktopLaunch(jobPaths(request), request.relaunch)
        const child = relaunch(request.relaunch, { continueProfile: request.host !== 'next' })
        if (child) await once(child, 'spawn')
        log('已发起桌面启动。')
      } catch (error) {
        const blocked = error.preventRelaunch === true
        const standalone = Boolean(error.code?.startsWith('standalone-'))
        const message = standalone ? '未重新打开桌面。' + error.message
          : blocked ? '未重新打开桌面。请使用与当前 Profile 资料兼容的宿主。' + error.message
          : '无法重新打开桌面，请手动启动：' + error.message
        log('ERROR: ' + message)
        try {
          if (blocked && request.mode === 'uninstall' && outcome?.status === 'succeeded') {
            persist({ ...outcome, warning: message })
          } else {
            failed = true
            const code = outcome?.status === 'succeeded' ? ((blocked || standalone) && error.code || 'relaunch-failed') : outcome?.code
            persist({ ...outcome, status: 'failed', code, message: `${outcome?.message ?? ''} ${message}` })
          }
        } catch (writeError) {
          failed = true
          log('ERROR: 无法保存启动失败记录：' + writeError.message)
        }
      }
    }
    if (recoveryRequired) log('入口需要手动恢复，未重新打开桌面；请保留备份和日志。')
    try {
      if (request?.permit) rmSync(switchPermit(lock, request), { force: true })
      rmSync(job, { force: true })
      if (request?.mode === 'install') {
        rmSync(join(lock, 'installer.json'), { force: true })
        rmSync(join(lock, 'publisher.json'), { force: true })
      }
      rmSync(join(lock, 'worker.json'), { force: true })
      rmSync(join(lock, 'runtime'), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
      rmdirSync(lock)
    } catch (error) { log('助手临时文件保留，操作结果不变：' + error.message) }
  }
  return failed ? 1 : 0
}

// A redirected home can put a junction in argv[1], while Node has already
// resolved the physical file in import.meta.url.
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv[3] === '--handshake') {
    const accepted = Promise.race([once(process, 'message'), once(process, 'disconnect')])
    process.send('ready')
    const [command] = await accepted
    if (command !== 'start') process.exit(1)
  }
  process.exitCode = await runSwitchJob(process.argv[2])
}
