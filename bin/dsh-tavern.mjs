#!/usr/bin/env node

import { realpathSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SCRIPT_PATH, RUNTIME_HOST, DSH_ROOT, readInstallationFile, argsBeforeOptionTerminator } from './launcher-environment.mjs'
import { recordUpdateDiagnostic } from './update-diagnostics.mjs'

// Keep the existing import surface while the executable only dispatches commands.
export { resolveServicePort, resolveDshInvocation } from './launcher-environment.mjs'
export { applySidebarDefaults, ensureSidebarDefaults } from './launcher-settings.mjs'
export { extractDshVersion, parseInstallHost, renderWindowsLauncher, recordInstalledRelease } from './profile-installation.mjs'
export { webUrlFromLogChunk, resolveServiceWebUrl, restartBrowserTarget, browserOpenCommand, needsFrontendBootstrap, isPortOpen, isServiceReady } from './service-lifecycle.mjs'
export { encodeWindowsPowerShellScript, decodeUpdateOutput, parseUpdateOptions, updateApplication, resolveUpdateProgram } from './application-update.mjs'

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

function failUnknown(action) {
  console.error('未知命令：' + action)
  console.error('运行 dsh-tavern help 查看可用命令。')
  process.exitCode = 2
}

// A detached in-app update has no console; keep its trail next to its status file.
function updateDiagnostic(event, details = {}) {
  if (process.argv[2] !== 'update') return
  // Read the two flags leniently: invalid arguments are themselves worth recording.
  const options = argsBeforeOptionTerminator(process.argv.slice(3))
  const flag = name => {
    const index = options.indexOf(name)
    return index >= 0 ? options[index + 1] : options.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1)
  }
  const statusFile = flag('--status-file')
  if (statusFile && path.isAbsolute(statusFile)) recordUpdateDiagnostic(path.dirname(statusFile), { attemptId: flag('--attempt-id'), event, ...details })
}

async function main() {
  const action = process.argv[2] || 'status'
  const args = process.argv.slice(3)
  if (action === '-v' || action === '-V' || action === '--version') {
    const { tavernVersion } = await import('./cli-help.mjs')
    console.log(('dsh-tavern ' + tavernVersion()).trim())
    return
  }
  const helpFlag = args[0] === '-h' || args[0] === '--help'
  const firstOperand = args[0] === '--' ? args[1] : args[0]
  if (action === 'help' || action === '-h' || action === '--help' || helpFlag) {
    const { renderHelp, renderCommandHelp, hasCommand } = await import('./cli-help.mjs')
    if (action === 'help' || action === '-h' || action === '--help' || hasCommand(action)) {
      const topic = action === 'help'
        ? (helpFlag ? '' : firstOperand)
        : (hasCommand(action) ? action : '')
      if (topic && !hasCommand(topic)) {
        failUnknown(topic)
        return
      }
      console.log(topic ? renderCommandHelp(topic) : renderHelp())
      return
    }
  }
  if (action === 'completion') {
    const { renderCompletion } = await import('./cli-completion.mjs')
    const shell = firstOperand
    if (!shell) {
      console.error('缺少 shell 参数：completion bash|zsh|fish|powershell')
      process.exitCode = 2
      return
    }
    const script = renderCompletion(shell)
    if (!script) {
      console.error('不支持的 shell：' + shell)
      console.error('支持的 shell：bash、zsh、fish、powershell。')
      process.exitCode = 2
      return
    }
    process.stdout.write(script)
    return
  }
  if (action === 'man') {
    const { renderManPage } = await import('./cli-man.mjs')
    process.stdout.write(renderManPage())
    return
  }
  if (action === 'update') process.once('exit', code => updateDiagnostic('updater.exit', { code }))
  const installHost = action === 'install' ? (await import('./profile-installation.mjs')).parseInstallHost(args) : undefined
  const updateOptions = action === 'update' ? (await import('./application-update.mjs')).parseUpdateOptions(args) : undefined
  if (RUNTIME_HOST === 'next' && action !== 'install' && action !== 'chat' && action !== 'card' && action !== 'play') {
    throw new Error('Next 由应用管理启动与切换。更新源码后重新运行 install --host next。')
  }
  updateDiagnostic('updater.started', { execPath: process.execPath, electron: process.versions.electron || '', runtimeHost: RUNTIME_HOST, cwd: process.cwd() })
  // Installation and service startup need the desktop host's own Node runtime.
  if ((RUNTIME_HOST === 'next' && action === 'install') || (RUNTIME_HOST === 'desktop' && ['install', 'update', 'start', 'restart', 'window'].includes(action))) {
    const { default: officialDesktop } = await import('./official-desktop-runtime.cjs')
    const executable = RUNTIME_HOST === 'next' ? officialDesktop.discoverNext() : officialDesktop.discover(process.env, process.platform, readInstallationFile().desktopExecutable)
    // Run installation and updates under the official app's Electron in Node mode.
    const runner = officialDesktop.runner(executable)
    if (path.resolve(process.execPath) !== path.resolve(runner)) {
      updateDiagnostic('updater.relaunch', { executable, runner })
      const setup = spawnSync(runner, ['--expose-internals', fileURLToPath(new URL('./official-desktop-runtime.cjs', import.meta.url)), DSH_ROOT, ...(RUNTIME_HOST === 'next' ? ['--next'] : [])],
        { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_DESKTOP_APP_EXECUTABLE: executable }, encoding: 'utf8' })
      if (setup.error || setup.status !== 0) throw new Error(setup.error?.message || setup.stderr || '桌面环境准备失败')
      const result = spawnSync(runner, ['--expose-internals', SCRIPT_PATH, ...process.argv.slice(2)],
        { windowsHide: true, env: { ...process.env, ...JSON.parse(setup.stdout), ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' })
      if (result.error) throw result.error
      process.exitCode = result.status ?? 1
      return
    }
    Object.assign(process.env, officialDesktop.prepare({ executable, home: DSH_ROOT, host: RUNTIME_HOST }))
  }
  switch (action) {
    case 'install':
      await (await import('./profile-installation.mjs')).installProfile(installHost)
      break
    case 'update':
      await (await import('./application-update.mjs')).updateApplication(updateOptions)
      break
    case 'start':
      {
        const { startService, bootstrapFrontendOnce } = await import('./service-lifecycle.mjs')
        const state = await startService()
        await bootstrapFrontendOnce(state)
      }
      break
    case 'stop':
      await (await import('./service-lifecycle.mjs')).stopService({ onlyRecorded: args.includes('--recorded-only') })
      break
    case 'restart':
      {
        const { stopService, startService, bootstrapFrontendOnce } = await import('./service-lifecycle.mjs')
        await stopService()
        const state = await startService()
        if (!await bootstrapFrontendOnce(state)) console.log('如页面未恢复连接，请运行 dsh-tavern open，或使用上方完整地址重新进入。')
      }
      break
    case 'status':
      await (await import('./service-lifecycle.mjs')).statusService()
      break
    case 'open':
      await (await import('./service-lifecycle.mjs')).openService()
      break
    case 'window':
      await (await import('./tavern-window.mjs')).openTavernWindow()
      break
    case 'chat':
      await (await import('./chat-cli.mjs')).runChatCommand(args)
      break
    case 'card':
      await (await import('./card-workbench-cli.mjs')).runCardCommand(args)
      break
    case 'play':
      await (await import('./play-cli.mjs')).runPlayCommand(args)
      break
    default:
      failUnknown(action)
  }
}

const isEntrypoint = process.argv[1] && realpathSync(SCRIPT_PATH) === realpathSync(path.resolve(process.argv[1]))
if (isEntrypoint) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    updateDiagnostic('updater.failed', { error: message })
    fail(message)
  })
}
