import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readInstallerFailure, recordUpdateDiagnostic, redactUpdateDiagnostic } from './update-diagnostics.mjs'
import { randomUUID } from 'node:crypto'
import { runInstallationProcess } from './installation-process.mjs'
import installationState from './installation-state.cjs'
import installationLocation from './installation-location.cjs'
import { applySystemProxy, refreshSystemProxy, withoutAppliedSystemProxy } from './system-proxy.mjs'
import { createUpdateState } from './update-state.mjs'
import { readInstallationReceipt } from './installation-receipt.mjs'
import { closeSync, copyFileSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import os from 'node:os'
import path from 'node:path'
import { INSTALL_HOSTS, SOURCE_ROOT, DSH_ROOT, RUNTIME_HOST, argsBeforeOptionTerminator, runtimeEnvironment, commandExists, sleep } from './launcher-environment.mjs'
import { inspectRecordedProcess } from './service-process-identity.mjs'
import { startupTimeoutMs } from './service-startup.mjs'
import { assertDesktopStopped } from './import-user-home.mjs'
import { processAlive, relaunchApp } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { validateDesktopLaunch } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'
import { recordProfileContinuation } from '../tavern-plugin/packages/dsh-tavern/lib/startup-profile.mjs'

// Own update execution and durable terminal outcomes, including installed-but-needs-restart.
export function encodeWindowsPowerShellScript(source) {
  return `\uFEFF${source.replace(/^\uFEFF/, '')}`
}

export function decodeUpdateOutput(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value || '')
  let text
  if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) text = buffer.subarray(2).toString('utf16le')
  else text = buffer.toString('utf8')
  return text.replace(/^\uFEFF/, '').replaceAll('\u0000', '')
}

// The installers already print their steps, but the update only ever wrote them to
// a log: the sidebar showed “安装程序” from spawn to exit. Turn each step header
// (android/setup.sh, android/install.sh) and each `DSH_STATUS` line (install.sh,
// install.ps1, bin/download.cjs) into the stage the user sees.
const INSTALL_STEP_LINE = /^==\s*\[步骤\s*(\d+)\]\s*(.*?)\s*==$/
const STEP_ELAPSED = /\s*（已用\s*\d+s）\s*$/
const PACKAGE_PROGRESS = /^Progress: resolved (\d+), reused (\d+), downloaded (\d+), added (\d+)/
export function installStageFromLine(line) {
  const text = String(line ?? '').trim()
  const step = INSTALL_STEP_LINE.exec(text)
  if (step) return `第 ${step[1]} 步 · ${step[2].replace(STEP_ELAPSED, '')}`
  const status = /^DSH_STATUS\s+(.+)$/.exec(text)
  if (status) return status[1].trim()
  // 依赖安装往往是最慢的一步：把 pnpm 的计数写进阶段，用户能看出是在下载还是
  // 从本地 store 复制，而不是只有一个不动的步骤名。
  const progress = PACKAGE_PROGRESS.exec(text)
  if (progress) return `安装依赖：已装 ${progress[4]}，复用 ${progress[2]}，下载 ${progress[3]}`
  return ''
}

// Decode chunk boundaries safely (a Chinese character may be split across two
// writes) and report only when the stage changes. Any real output also refreshes
// progress, so “没有新进展” can actually mean silent.
export function createInstallStageReporter({ onStage, onProgress, now = Date.now, heartbeatMs = 5000 } = {}) {
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  let lastStage = ''
  let lastProgress = 0
  const progress = () => {
    if (now() - lastProgress < heartbeatMs) return
    lastProgress = now()
    onProgress?.()
  }
  const consume = line => {
    if (line.trim() === '') return
    progress()
    const stage = installStageFromLine(line)
    if (stage !== '' && stage !== lastStage) {
      lastStage = stage
      onStage?.(stage)
    }
  }
  return {
    push(chunk) {
      buffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      const lines = buffer.split(/\r\n|\r|\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) consume(line)
      // A stream without line breaks must not grow without bound.
      if (buffer.length > 8192) { consume(buffer); buffer = '' }
    },
    end() {
      buffer += decoder.end()
      if (buffer !== '') consume(buffer)
      buffer = ''
    },
  }
}


export function parseUpdateOptions(args) {
  const options = argsBeforeOptionTerminator(args)
  if (args.length > options.length + 1) throw new Error(`无法识别的更新参数：${args[options.length + 1]}`)
  let host = RUNTIME_HOST
  let statusFile = ''
  let delay = 0
  let targetCommit = ''
  let attemptId = ''
  let desktopPids
  let offlineArchive = ''
  let cleanupOfflineArchive = false
  let source = ''
  for (let index = 0; index < options.length; index += 1) {
    const value = options[index]
    if (value === '--host') host = options[++index]
    else if (value.startsWith('--host=')) host = value.slice('--host='.length)
    else if (value === '--status-file') statusFile = options[++index]
    else if (value.startsWith('--status-file=')) statusFile = value.slice('--status-file='.length)
    else if (value === '--delay') delay = Number(options[++index])
    else if (value.startsWith('--delay=')) delay = Number(value.slice('--delay='.length))
    else if (value === '--attempt-id') {
      attemptId = options[++index]
      if (attemptId === undefined) throw new Error('缺少更新参数值：--attempt-id')
    } else if (value.startsWith('--attempt-id=')) attemptId = value.slice('--attempt-id='.length)
    else if (value === '--target-commit') targetCommit = options[++index]
    else if (value.startsWith('--target-commit=')) targetCommit = value.slice('--target-commit='.length)
    else if (value === '--desktop-pids') desktopPids = (options[++index] || '').split(',').map(Number)
    else if (value === '--offline-archive') offlineArchive = options[++index] || ''
    else if (value.startsWith('--offline-archive=')) offlineArchive = value.slice('--offline-archive='.length)
    else if (value === '--cleanup-offline-archive') cleanupOfflineArchive = true
    else if (value === '--source') source = String(options[++index] || '').trim().toLowerCase()
    else if (value.startsWith('--source=')) source = value.slice('--source='.length).trim().toLowerCase()
    else throw new Error(`无法识别的更新参数：${value}`)
  }
  if (!INSTALL_HOSTS.has(host)) throw new Error(`不支持的安装宿主：${host}`)
  if (source !== '' && !['auto', 'github', 'cdn'].includes(source)) throw new Error(`不支持的更新源：${source}（可选：auto、github、cdn）`)
  if (statusFile !== '' && !path.isAbsolute(statusFile)) throw new Error('更新状态文件必须使用绝对路径')
  if (offlineArchive !== '' && !path.isAbsolute(offlineArchive)) throw new Error('离线安装包路径必须使用绝对路径')
  if (!Number.isInteger(delay) || delay < 0 || delay > 5000) throw new Error('更新延迟必须是 0 到 5000 毫秒的整数')
  if (targetCommit !== '' && !/^[0-9a-f]{40}$/i.test(targetCommit)) throw new Error('目标提交号无效')
  if (attemptId && !/^[a-zA-Z0-9-]{1,100}$/.test(attemptId)) throw new Error('更新尝试编号无效')
  if (desktopPids && (host !== 'desktop' || desktopPids.length !== 2 || !desktopPids.every(pid => Number.isSafeInteger(pid) && pid > 1) || desktopPids[0] === desktopPids[1])) {
    throw new Error('桌面更新进程编号无效')
  }
  return { host, statusFile, delay, targetCommit, ...(attemptId ? { attemptId } : {}), ...(desktopPids ? { desktopPids } : {}), ...(offlineArchive ? { offlineArchive } : {}), ...(cleanupOfflineArchive ? { cleanupOfflineArchive } : {}), ...(source ? { source } : {}) }
}


// Long-lived services must be born outside the installer Job/process group.
// The existing start command owns its readiness timeout and child cleanup.
export async function startUpdatedService({ sourceRoot, dshHome, log = console.log, noOpen = false, env = runtimeEnvironment({ installation: false }) }) {
  try {
    const result = await promisify(execFile)(process.execPath, [path.join(sourceRoot, 'bin/dsh-tavern.mjs'), 'start'], {
      cwd: sourceRoot, windowsHide: true, timeout: startupTimeoutMs('cli') + 15_000, maxBuffer: 4 * 1024 * 1024,
      env: { ...env, DSH_HOME: dshHome, DSH_TAVERN_CLI_HOME: dshHome, DSH_TAVERN_RUNTIME_HOST: 'cli', ...(noOpen ? { DSH_TAVERN_NO_OPEN: '1' } : {}) },
    })
    if (result.stdout) log(result.stdout.trim())
  } catch (error) {
    error.message = `安装后的服务启动未能确认完成：${error.stderr || error.message}`
    error.unsafeToRetry = true
    throw error
  }
}

// The lines that explain an installer failure: the end of its output without the
// progress stream and PowerShell's error-record boilerplate. Redact after taking the
// tail; redaction also truncates, and must not keep the head of a long download log.
export function installerFailureTail(output, lines = 12) {
  const meaningful = String(output ?? '').split(/\r?\n/).filter(line => line.trim() !== '' &&
    !/^DSH_STATUS\s/.test(line) && !/^Progress: /.test(line) &&
    !/^\s*\+/.test(line) && !/^\s*\d+\s*$/.test(line) && !/^\s*(所在位置|At )\S*/.test(line) &&
    !/^\s*(CategoryInfo|FullyQualifiedErrorId)\s*:/.test(line))
  return redactUpdateDiagnostic(meaningful.slice(-lines).join('\n'))
}

export async function updateApplication(options = { host: RUNTIME_HOST, statusFile: '', delay: 0 }) {
  // Keep the ordinary launch environment before adding download-only proxy settings.
  // Node reads NODE_USE_ENV_PROXY at startup; leaking it changes service networking
  // even when applySystemProxy() cannot change this updater's current dispatcher.
  // Preserve intentional user proxy/bypass/Node settings rather than stripping them.
  const serviceEnvironment = withoutAppliedSystemProxy(runtimeEnvironment({ installation: false }))
  // 更新器自己的诊断请求和随后的安装子进程都要能看到系统代理：先翻译成环境变量，
  // 子进程用同一份 env 启动（Windows 的 WinINET 设置对 Node/curl/git/pnpm 都不可见）。
  refreshSystemProxy()
  options = { statusFile: '', delay: 0, ...options }
  const sourceRoot = path.resolve(options.sourceRoot || SOURCE_ROOT)
  const log = typeof options.log === 'function' ? options.log : console.log
  const startedAt = Date.now()
  const attemptId = options.attemptId || randomUUID()
  const dshHome = path.resolve(options.dshHome || DSH_ROOT)
  // A working directory inside the app keeps Windows from swapping it (EBUSY), even
  // when the update was started from a terminal opened there.
  if (process.platform === 'win32' && !options.keepCwd) try { process.chdir(os.tmpdir()) } catch {}
  const lease = installationState.acquireInstallation({ dshHome, sourceRoot, statusFile: options.statusFile, attemptId, adopt: !!options.attemptId, supervised: true })
  let installedAppRoot
  try {
    installedAppRoot = options.host === 'android' ? (options.installedSourceRoot || sourceRoot)
      : installationLocation.resolveInstallationApp({ dshHome, appDir: options.installedSourceRoot || process.env.DSH_TAVERN_APP_DIR })
  } catch (error) { lease.release(); throw error }
  lease.update({ supervised: true, state: 'running' })
  const state = createUpdateState(options.statusFile, dshHome)
  const writeUpdateStatus = value => state.write(value, { attemptId })
  const controller = new AbortController()
  const desktopGate = options.host === 'desktop' && options.desktopPids ? installationState.desktopPublishGate(lease.lockDir) : ''
  const desktopPaths = { home: dshHome, profilesDir: path.join(dshHome, 'profiles') }
  const desktopExitGraceMs = Number.isFinite(options.desktopExitGraceMs) ? Math.max(0, options.desktopExitGraceMs) : 15_000
  let desktopPublishing = false
  let desktopExitedAt = 0
  let desktopGateError
  const poll = setInterval(() => {
    if (controller.signal.aborted || desktopPublishing) return
    try {
      if (installationState.cancellationRequested(dshHome, attemptId)) {
        controller.abort(new Error('用户请求中止更新'))
        return
      }
      if (!desktopGate || !existsSync(desktopGate + '.ready') || options.desktopPids.some(processAlive)) return
      const checkDesktopStopped = options.assertDesktopStopped || assertDesktopStopped
      try {
        checkDesktopStopped([dshHome], { requireGuiClosed: true, preparingForPid: process.pid })
      } catch (checkError) {
        // Electron's GPU/renderer/utility helpers frequently take 0.2s–5s to finish exiting
        // after the main and host PIDs disappear. Wait out that brief shutdown window
        // instead of aborting a prepared update on the first 200ms poll tick.
        if (checkError?.code === 'DSH_DESKTOP_RUNNING') {
          if (!desktopExitedAt) desktopExitedAt = Date.now()
          if (Date.now() - desktopExitedAt < desktopExitGraceMs) return
        }
        throw checkError
      }
      lease.withOwnership(() => {
        if (installationState.cancellationRequested(dshHome, attemptId)) return
        validateDesktopLaunch(desktopPaths, process.execPath)
        writeFileSync(desktopGate + '.tmp', 'publish', { flag: 'wx', mode: 0o600 })
        renameSync(desktopGate + '.tmp', desktopGate)
        desktopPublishing = true
      })
    } catch (error) {
      desktopGateError = error
      controller.abort(error)
    }
  }, 200)
  let previousServiceRunning = false
  let safeToRelease = true
  let reopenDesktop = false
  const targetCommit = String(options.targetCommit || '')
  let temporary = ''
  let outputFile = ''
  try {
    if (desktopGate && existsSync(path.join(installedAppRoot, '.dsh-tavern-swap.json'))) {
      throw new Error('上次桌面安装尚未恢复。请退出 DeepSeek Harness，再从终端修复安装。')
    }
    await writeUpdateStatus({
      phase: 'running', attemptId, host: options.host, startedAt, pid: process.pid, supervisorReady: true, cancellable: true,
      ...(targetCommit ? { targetCommit } : {}),
    })
    if (options.delay > 0) await sleep(options.delay)
    if (options.host === 'cli') {
      try {
        const record = JSON.parse(readFileSync(path.join(dshHome, 'logs', 'tavern.pid.json'), 'utf8'))
        previousServiceRunning = inspectRecordedProcess(record, { host: 'cli', home: dshHome }) === 'owned'
      } catch {}
    }
    log('正在更新 DSH Tavern……')
    const program = resolveUpdateProgram(options.host, process.platform, sourceRoot)
    const installer = program.script
    if (!existsSync(installer)) throw new Error(`当前安装缺少更新程序：${installer}`)
    const extension = path.extname(installer).slice(1) || 'sh'
    temporary = path.join(os.tmpdir(), `dsh-tavern-update-${process.pid}-${randomUUID()}.${extension}`)
    if (path.extname(installer).toLowerCase() === '.ps1') {
      writeFileSync(temporary, encodeWindowsPowerShellScript(readFileSync(installer, 'utf8')), 'utf8')
    } else {
      copyFileSync(installer, temporary)
    }
    const command = program.command
    const args = program.args.map((argument) => argument === installer ? temporary : argument)
    const reportToUi = options.statusFile !== ''
    const captureOutput = reportToUi || options.host === 'cli'
    const outputLogRoot = reportToUi ? path.dirname(options.statusFile)
      : process.env.DSH_TAVERN_UPDATE_LOG_ROOT || path.join(dshHome, 'profile-data', 'tavern', 'data')
    const checkedManifest = path.join(lease.lockDir, 'runtime-manifest.json')
    let outputDescriptor = null
    let stageReporter = null
    let result
    let commandError
    // Forward the installer's own step lines into the lock so the page shows what it
    // is doing, and refresh progressAt on real output so a silent hang is visible.
    const reportStage = patch => { try { lease.update({ ...patch, progressAt: Date.now() }) } catch {} }
    const writeOutput = chunk => { try { if (outputDescriptor !== null) writeSync(outputDescriptor, chunk) } catch {} }
    try {
      if (captureOutput) {
        // Diagnostic logging is best-effort, including when the temporary log cannot be opened.
        try {
          outputDescriptor = openSync(`${temporary}.log`, 'wx', 0o600)
          outputFile = `${temporary}.log`
        } catch {}
      }
      if (reportToUi) {
        stageReporter = createInstallStageReporter({ onStage: stage => reportStage({ stage }), onProgress: () => reportStage({}) })
      }
      result = await runInstallationProcess(command, args, {
        // Outside the app being replaced (Windows refuses to rename a directory in use as a cwd).
        cwd: os.tmpdir(),
        root: true, timeoutMs: options.timeoutMs || 30 * 60 * 1000, signal: controller.signal, label: '安装程序',
        processDirectory: path.join(lease.lockDir, 'processes'),
        onSpawn(child) { lease.update({ childPid: child.pid, stage: '安装程序', progressAt: Date.now() }) },
        env: {
          ...runtimeEnvironment(),
          DSH_TAVERN_HOST: options.host,
          ...(desktopGate ? { DSH_TAVERN_PUBLISH_GATE: desktopGate, DSH_TAVERN_LATE_PUBLISH: '0', DSH_TAVERN_DESKTOP_UPDATE: '1' } : {}),
          ...(desktopGate || options.host === 'cli' ? { DSH_TAVERN_DEFER_SERVICE_START: '1' } : {}),
          DSH_TAVERN_UPDATE_ATTEMPT: attemptId,
          DSH_TAVERN_SOURCE_ROOT: sourceRoot,
          DSH_TAVERN_APP_DIR: installedAppRoot,
          DSH_HOME: dshHome,
          ...(options.host === 'cli' ? { DSH_TAVERN_CLI_HOME: dshHome } : {}),
          DSH_TAVERN_INSTALL_ATTEMPT: attemptId,
          DSH_TAVERN_INSTALL_LOCK: lease.lockDir,
          DSH_TAVERN_INSTALL_MANIFEST: targetCommit && existsSync(checkedManifest) ? checkedManifest : '',
          ...(captureOutput ? { DSH_TAVERN_UPDATE_LOG_ROOT: outputLogRoot } : {}),
          ...(options.targetCommit ? { DSH_TAVERN_TARGET_COMMIT: options.targetCommit } : {}),
          ...(options.source ? { DSH_TAVERN_UPDATE_SOURCE: options.source } : {}),
          ...(options.offlineArchive ? { DSH_TAVERN_OFFLINE_ARCHIVE: options.offlineArchive } : {}),
          ...(reportToUi ? { DSH_TAVERN_NO_OPEN: '1' } : {}),
        },
        stdio: captureOutput ? [reportToUi ? 'ignore' : 'inherit', 'pipe', 'pipe'] : 'inherit',
        onStdout(chunk) {
          writeOutput(chunk)
          stageReporter?.push(chunk)
          if (!reportToUi) process.stdout.write(chunk)
        },
        onStderr(chunk) {
          writeOutput(chunk)
          stageReporter?.push(chunk)
          if (!reportToUi) process.stderr.write(chunk)
        },
        windowsHide: true,
      })
    } catch (error) { commandError = error; result = error } finally {
      stageReporter?.end()
      if (outputDescriptor !== null) closeSync(outputDescriptor)
    }
    let installerOutput
    if (outputFile !== '' && (reportToUi || commandError || result.status !== 0)) {
      try { installerOutput = decodeUpdateOutput(readFileSync(outputFile)) } catch {}
    }
    if (installerOutput !== undefined) {
      const output = redactUpdateDiagnostic(installerOutput, Infinity)
      recordUpdateDiagnostic(outputLogRoot, { event: 'installer.output', attemptId, exitCode: result.status, signal: result.signal,
        durationMs: Date.now() - startedAt, output: output.slice(-6000), outputHead: output.slice(0, 6000),
        omittedCharacters: Math.max(0, output.length - 12000) })
    }
    const details = reportToUi && (commandError || result.status !== 0)
      ? installerFailureTail(readInstallerFailure(outputLogRoot, attemptId) || installerOutput) : ''
    if (commandError) {
      if (desktopGateError) commandError.message += '\n' + desktopGateError.message
      if (details) commandError.message += '\n' + details
      throw commandError
    }
    if (result.error) throw new Error(`无法运行更新程序：${result.error.message}`)
    if (result.status !== 0) {
      throw new Error(`更新失败${details ? `：${details}` : '，请查看上方错误信息。'}`)
    }
    if (temporary !== '' && existsSync(temporary)) unlinkSync(temporary)
    temporary = ''
    if (outputFile !== '' && existsSync(outputFile)) unlinkSync(outputFile)
    outputFile = ''
    const installedSourceRoot = installedAppRoot
    const receipt = await readInstallationReceipt({ sourceRoot: installedSourceRoot, dshHome, host: options.host, attemptId, after: startedAt - 1 })
    if (!receipt) throw new Error('安装程序已退出，但未确认配置验证和安装完成；请修复安装。')
    if (desktopGate && !desktopPublishing) throw new Error('安装程序没有等待桌面退出，未确认安全切换。')
    if (controller.signal.aborted) throw Object.assign(new Error('更新已取消'), { code: 'INSTALLATION_ABORTED' })
    if (options.host === 'cli') {
      lease.update({ stage: '启动 Tavern 服务', supervised: false })
      if (installationState.cancellationRequested(dshHome, attemptId)) throw Object.assign(new Error('更新已取消'), { code: 'INSTALLATION_ABORTED' })
      await (options.startService || startUpdatedService)({ sourceRoot: installedSourceRoot, dshHome, log, noOpen: options.statusFile !== '', env: serviceEnvironment })
    }
    await writeUpdateStatus({
      phase: 'completed', attemptId, host: options.host, completedAt: Date.now(),
      requiresRestart: (options.host === 'desktop' && !desktopPublishing) || (options.host === 'android' && process.env.DSH_TAVERN_ANDROID_STANDALONE === '1'),
      ...(targetCommit ? { targetCommit } : {}),
    })
    reopenDesktop = desktopPublishing
  } catch (error) {
    let failure = error
    if (error.unsafeToRetry || installationState.readInstallation(dshHome)?.unsafeToRetry) {
      safeToRelease = false
      lease.retain(String(error?.message || error), { ownerDone: true })
    }
    if (temporary !== '' && existsSync(temporary)) {
      try { unlinkSync(temporary) } catch (cleanupError) {
        failure = new Error(`${String(error?.message || error)}；临时文件清理失败：${String(cleanupError?.message || cleanupError)}`)
      }
    }
    if (outputFile !== '' && existsSync(outputFile)) {
      try { unlinkSync(outputFile) } catch {}
    }
    // A staged CLI install restores the previous app when it fails after the switch.
    // Its earlier receipt still matching proves that build is intact. The installer
    // job has ended, so the service may be started outside it, as on success.
    let restored = false
    let serviceRestored = false
    if (desktopGate && safeToRelease) {
      const stager = [installedAppRoot, installedAppRoot + '.previous'].map(root => path.join(root, 'bin/staged-app-install.mjs')).find(file => existsSync(file))
      try {
        if (desktopPublishing) {
          const checkDesktopStopped = options.assertDesktopStopped || assertDesktopStopped
          for (let attempt = 0; ; attempt++) {
            try {
              checkDesktopStopped([dshHome], { requireGuiClosed: true, preparingForPid: process.pid })
              break
            } catch (checkError) {
              if (checkError?.code !== 'DSH_DESKTOP_RUNNING' || attempt >= 15) throw checkError
              await sleep(250)
            }
          }
        }
        if (stager) await promisify(execFile)(process.execPath, [stager, desktopPublishing ? 'rollback' : 'discard', '--app', installedAppRoot], { windowsHide: true, timeout: 120_000 })
        restored = !!await readInstallationReceipt({ sourceRoot: installedAppRoot, dshHome, host: options.host })
        reopenDesktop = desktopPublishing && restored
      } catch (recoveryError) {
        failure = new Error(`${String(failure?.message || failure)}\n检查原版本失败：${String(recoveryError?.stderr || recoveryError?.message || recoveryError)}`)
      }
    }
    if (options.host === 'cli' && safeToRelease) {
      const appRoot = installedAppRoot
      // Cancellation ends the whole installer tree, so its own cleanup may not run.
      // With the tree verified stopped, finish it here: undo an unfinished switch
      // (no-op when the installer already did) and drop a leftover staging copy.
      const stager = [appRoot, appRoot + '.previous'].map(root => path.join(root, 'bin/staged-app-install.mjs')).find(file => existsSync(file))
      if (stager) {
        try { await promisify(execFile)(process.execPath, [stager, 'rollback', '--app', appRoot], { windowsHide: true, timeout: 120_000 }) }
        catch (rollbackError) { failure = new Error(`${String(failure?.message || failure)}\n恢复原版本失败：${String(rollbackError?.stderr || rollbackError?.message || rollbackError)}`) }
      }
      restored = !!await readInstallationReceipt({ sourceRoot: appRoot, dshHome, host: options.host })
      if (restored && previousServiceRunning && existsSync(path.join(appRoot, 'bin/dsh-tavern.mjs'))) {
        try {
          await (options.startService || startUpdatedService)({ sourceRoot: appRoot, dshHome, log, noOpen: options.statusFile !== '', env: serviceEnvironment })
          serviceRestored = true
        }
        catch (startError) { failure = new Error(`${String(failure?.message || failure)}\n${String(startError?.message || startError)}`) }
      }
    }
    // Android swaps the source directory in place and only rolls back from the
    // installer's own trap. Cancellation ends that whole process tree, so the new
    // source would stay on disk with dependencies half installed while the app
    // still reports the old version (#388). Undo the swap here, once the tree is
    // verified stopped: setup.sh --restore-previous moves the backup back.
    if (options.host === 'android' && safeToRelease && !restored) {
      const appRoot = options.installedSourceRoot || process.env.DSH_TAVERN_ANDROID_APP_DIR || sourceRoot
      const setupScript = path.join(appRoot, 'android', 'setup.sh')
      let supportsRestore = false
      try { supportsRestore = readFileSync(setupScript, 'utf8').includes('--restore-previous') } catch {}
      if (supportsRestore) {
        try {
          const restoredRun = await promisify(execFile)('bash', [setupScript, '--restore-previous', appRoot], {
            windowsHide: true, timeout: 120_000, maxBuffer: 4 * 1024 * 1024, cwd: os.tmpdir(),
            env: { ...runtimeEnvironment(), DSH_HOME: dshHome, DSH_TAVERN_SOURCE_ROOT: appRoot, DSH_TAVERN_ANDROID_APP_DIR: appRoot },
          })
          if (restoredRun.stdout) log(restoredRun.stdout.trim())
          restored = true
        } catch (rollbackError) {
          // Exit code 3: the swap never completed, so there is nothing to undo.
          if (Number(rollbackError?.code) !== 3) {
            failure = new Error(`${String(failure?.message || failure)}\n恢复原版本失败：${String(rollbackError?.stderr || rollbackError?.message || rollbackError)}`)
          }
        }
      }
    }
    await writeUpdateStatus({
      phase: safeToRelease ? 'failed' : 'blocked', attemptId, ...(restored ? {} : { repairRequired: true, repairSince: Date.now() }), host: options.host, failedAt: Date.now(),
      error: (restored ? (serviceRestored ? '更新未完成，已恢复原版本并继续运行。' : '更新未完成，已恢复更新前的源码。') : '') + String(failure?.message || failure),
      ...(targetCommit ? { targetCommit } : {}),
    })
    throw failure
  } finally {
    clearInterval(poll)
    if (options.cleanupOfflineArchive && options.offlineArchive && existsSync(options.offlineArchive)) {
      try { unlinkSync(options.offlineArchive) } catch {}
    }
    if (safeToRelease) {
      try { lease.release() } catch (error) {
        const message = `无法释放安装锁：${error.message}`
        log(message)
        if (options.statusFile) recordUpdateDiagnostic(path.dirname(options.statusFile), { event: 'updater.lock-release.failed', attemptId, error: message })
        if (!reopenDesktop) throw error
      }
    }
    if (reopenDesktop) {
      const reportRelaunchError = error => {
        const hint = error.preventRelaunch ? '未重新打开桌面。请使用与当前 Profile 资料兼容的宿主。' : '请重新打开 DeepSeek Harness：'
        log(hint + error.message)
        if (options.statusFile) recordUpdateDiagnostic(path.dirname(options.statusFile), { event: 'updater.desktop-relaunch.failed', attemptId, error: error.message })
      }
      try {
        validateDesktopLaunch(desktopPaths, process.execPath)
        try { recordProfileContinuation(dshHome, 'tavern') } catch {}
        (options.relaunchDesktop || relaunchApp)(process.execPath, { continueProfile: true, env: withoutAppliedSystemProxy() })?.once('error', reportRelaunchError)
      } catch (error) { reportRelaunchError(error) }
    }
  }
}

function resolveWindowsPowerShell(options = {}) {
  const environment = options.env || process.env
  const fileExists = options.fileExists || existsSync
  const commandAvailable = options.commandAvailable || commandExists
  const windowsRoots = [
    environment.SystemRoot,
    environment.SYSTEMROOT,
    environment.WINDIR,
    environment.windir,
  ].filter(Boolean)

  for (const windowsRoot of new Set(windowsRoots)) {
    const candidate = path.win32.join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (fileExists(candidate)) return candidate
  }
  if (commandAvailable('powershell.exe')) return 'powershell.exe'
  if (commandAvailable('pwsh.exe')) return 'pwsh.exe'
  return ''
}

export function resolveUpdateProgram(host, platform = process.platform, sourceRoot = SOURCE_ROOT, options = {}) {
  if (host === 'android') {
    const script = path.join(sourceRoot, 'android', 'update.sh')
    return { script, command: 'bash', args: [script] }
  }
  if (platform === 'win32') {
    const script = path.join(sourceRoot, 'install.ps1')
    const command = resolveWindowsPowerShell(options)
    if (command === '') {
      const hostPrefix = host === 'desktop' ? "$env:DSH_TAVERN_HOST='desktop'; " : ''
      throw new Error(
        `找不到 Windows PowerShell 或 PowerShell 7。请在当前 PowerShell 中运行：${hostPrefix}irm https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/install.ps1 | iex`,
      )
    }
    return { script, command, args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script] }
  }
  const script = path.join(sourceRoot, 'install.sh')
  return { script, command: 'sh', args: [script] }
}
