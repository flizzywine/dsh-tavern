import { DEFAULT_BIND_HOST, resolveBindHost, resolveServicePort } from './service-address.mjs'
import { runInstallationProcess } from './installation-process.mjs'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDshCliEntry, resolveNpmCliEntry } from './plugin-dependencies.mjs'

export { resolveServicePort }

// Shared installation paths and process invocation; no install/start/update effects on import.
export const INSTALL_HOSTS = new Set(['cli', 'desktop', 'next', 'android'])
export const CLI_PORT = resolveServicePort(process.env.DSH_TAVERN_PORT)
export const SCRIPT_PATH = fileURLToPath(new URL('./dsh-tavern.mjs', import.meta.url))
export const SOURCE_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..')
export const INSTALLATION_FILE = path.join(SOURCE_ROOT, '.dsh-tavern-local.json')
const installation = readInstallationFile()
const launcherOptions = argsBeforeOptionTerminator(process.argv.slice(2))
const hostArgument = launcherOptions.find((arg) => arg.startsWith('--host='))?.slice(7)
  || (launcherOptions.includes('--host') ? launcherOptions[launcherOptions.indexOf('--host') + 1] : '')
export const RUNTIME_HOST = hostArgument || process.env.DSH_TAVERN_RUNTIME_HOST || process.env.DSH_TAVERN_HOST || installation.host || 'cli'
export const CLI_HOST = RUNTIME_HOST === 'cli' ? resolveBindHost(process.env.DSH_TAVERN_BIND) : DEFAULT_BIND_HOST
export const LEGACY_DSH_ROOT = process.env.DSH_TAVERN_LEGACY_DSH_HOME || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
export const DSH_ROOT = path.resolve(RUNTIME_HOST === 'cli'
  ? (process.env.DSH_TAVERN_CLI_HOME || (installation.host === 'cli' && installation.dshHome) || path.join(os.homedir(), '.dsh-tavern'))
  : (process.env.DSH_HOME || (RUNTIME_HOST === 'next' && process.env.DSH_DESKTOP_NEXT_HOME) || path.join(os.homedir(), '.dsh')))
export const BACKUP_ROOT = installationBackupRoot(installation, DSH_ROOT)

// The installer owns `host` and `dshHome` in .dsh-tavern-local.json. Other keys
// belong to the machine (for example `backupRoot`) and survive every reinstall.
export function readInstallationFile(file = INSTALLATION_FILE) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
export function writeInstallationFile({ host, dshHome, desktopExecutable }, file = INSTALLATION_FILE) {
  writeFileSync(file, JSON.stringify({ ...readInstallationFile(file), host, dshHome, ...(desktopExecutable ? { desktopExecutable } : {}) }) + '\n')
}
// `DSH_TAVERN_CLI_HOME` belongs to the current command. Installing into a
// throwaway home (benchmarks, CI) must not repoint a source checkout's default
// home, or the next plain `dsh-tavern` run looks in a directory that is gone.
// Apps living inside the chosen home (install.sh / install.ps1) and the default
// home still record it, as does an explicit reinstall of the recorded home.
export function shouldPersistInstallationFile({ host, dshHome, sourceRoot, file, env = process.env, homeDirectory = os.homedir() }) {
  if (host !== 'cli' || !env.DSH_TAVERN_CLI_HOME) return true
  const target = path.resolve(dshHome)
  const source = path.resolve(sourceRoot)
  const relative = path.relative(target, source)
  if (!relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) return true
  if (target === path.resolve(homeDirectory, '.dsh-tavern')) return true
  try {
    const recorded = readInstallationFile(file)
    return recorded.host === 'cli' && typeof recorded.dshHome === 'string' && path.resolve(recorded.dshHome) === target
  } catch { return false }
}
export function persistInstallationFile({ host = RUNTIME_HOST, dshHome = DSH_ROOT, desktopExecutable, sourceRoot = SOURCE_ROOT, env = process.env, homeDirectory = os.homedir() } = {}, file = path.join(sourceRoot, '.dsh-tavern-local.json')) {
  if (!shouldPersistInstallationFile({ host, dshHome, sourceRoot, file, env, homeDirectory })) return false
  writeInstallationFile({ host, dshHome, desktopExecutable }, file)
  return true
}
// Install-time migration backups go to `backupRoot` (absolute) when the machine
// keeps them on another disk; otherwise beside the profiles in <DSH home>/backups.
export function installationBackupRoot(installation, dshHome) {
  return path.resolve(installation.backupRoot || path.join(dshHome, 'backups'))
}

// All new testing installations own a separate tavern profile.
export function installedProfile() { return 'tavern' }
export const PROFILE = installedProfile(RUNTIME_HOST, DSH_ROOT)
export const CLI_RUNTIME_ROOT = path.join(DSH_ROOT, 'runtime')
export function runtimeEnvironment({ installation = true } = {}) {
  const environment = { ...process.env }
  // Match both installer scripts, including direct `dsh-tavern install` calls.
  // Windows treats these names case-insensitively; do not leave conflicting keys.
  for (const key of Object.keys(environment)) {
    if (['npm_config_registry', 'pnpm_config_registry'].includes(key.toLowerCase())) delete environment[key]
    if (installation && key.toLowerCase() === 'pnpm_config_minimum_release_age') delete environment[key]
    if (!installation && (/^DSH_TAVERN_INSTALL_/i.test(key) || key === 'DSH_TAVERN_UPDATE_ATTEMPT')) delete environment[key]
  }
  const registry = process.env.DSH_TAVERN_NPM_REGISTRY || 'https://registry.npmmirror.com'
  // pnpm's optional update check can keep Node alive after a completed install.
  // Disable pnpm 11's minimum-release-age gate during installation so fresh transitive
  // dependencies recorded in the profile lockfile do not abort upgrades.
  return { ...environment, npm_config_registry: registry, pnpm_config_registry: registry,
    pnpm_config_update_notifier: 'false',
    ...(installation ? { pnpm_config_minimum_release_age: '0' } : {}),
    DSH_HOME: DSH_ROOT, DSH_TAVERN_RUNTIME_HOST: RUNTIME_HOST,
    ...(RUNTIME_HOST === 'cli' ? { DSH_TAVERN_CLI_HOME: DSH_ROOT, DSH_TAVERN_LEGACY_DSH_HOME: LEGACY_DSH_ROOT } : {}) }
}
export const PROFILE_DIR = path.join(DSH_ROOT, 'profiles', PROFILE)
export const LOG_DIR = path.join(DSH_ROOT, 'logs')
export const LOG_FILE = path.join(LOG_DIR, 'tavern.log')
export const PID_FILE = path.join(LOG_DIR, 'tavern.pid.json')
export const FRONTEND_BOOTSTRAP_FILE = path.join(LOG_DIR, 'tavern.frontend-bootstrap.json')
export const FRONTEND_BOOTSTRAP_VERSION = 2
export const RELEASE_FILE = '.dsh-tavern-release.json'
export const DEFAULT_COMMIT_URL = 'https://api.github.com/repos/flizzywine/dsh-tavern/commits/main'
export const SETTINGS_FILE = path.join(DSH_ROOT, 'settings.yaml')
export const SIDEBAR_DEFAULTS_VERSION = 8
export const TAVERN_SIDEBAR_DEFAULTS = {
  tabsEnabled: {
    editor: true,
    git: false,
    subagent: false,
    terminal: false,
    browser: false,
    diff: false,
    'dsh-tavern:resources': true,
    'dsh-tavern:presets': true,
    'dsh-tavern:cards': true,
    'dsh-tavern:status': true,
  },
  viewersEnabled: {
    image: false,
    pdf: false,
    markdown: true,
    html: false,
    code: true,
    'binary-download': false,
  },
}
export const REQUIRED_SOURCE_FILES = [
  'package.json',
  'bin/desktop-profile-installation.mjs',
  'bin/original-bridge-update.mjs',
  'tavern-plugin/packages/dsh-tavern/lib/helper.mjs',
  'tavern-plugin/packages/dsh-tavern/lib/trusted-home.mjs',
  'cordis.patch.yml',
  path.join('config', 'legacy-profile-patch-v0.6.yml'),
  'pnpm-workspace.yaml',
  path.join('tavern-plugin', 'package.json'),
  path.join('tavern-plugin', 'cordis.patch.yml'),
  // 0.2.0-rc.2 适配：presets/tavern/preset.yml 已随 preset 容器模型变更移除，
  // preset 定义改由 tavern-plugin/cordis.patch.yml 的声明行承载。
  path.join('tavern-plugin', 'lib', 'user-tools-bridge.js'),
]

export function argsBeforeOptionTerminator(args) {
  const terminator = args.indexOf('--')
  return terminator === -1 ? args : args.slice(0, terminator)
}

export function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export function commandName(name, platform = process.platform) {
  return platform === 'win32' ? `${name}.cmd` : name
}

export function run(command, args, options = {}) {
  const nativeNpm = process.platform === 'win32' && command === 'npm'
  const result = spawnSync(nativeNpm ? process.execPath : commandName(command), nativeNpm ? [resolveNpmCliEntry(), ...args] : args, { windowsHide: true,
    cwd: options.cwd,
    env: runtimeEnvironment(),
    encoding: 'utf8',
    shell: process.platform === 'win32' && !nativeNpm,
    stdio: options.capture ? 'pipe' : 'inherit',
  })
  if (result.error) {
    throw new Error(`无法运行 ${command}：${result.error.message}`)
  }
  if (result.status !== 0) {
    const details = options.capture ? (result.stderr || result.stdout || '').trim() : ''
    throw new Error(`${command} 执行失败${details ? `：${details}` : ''}`)
  }
  return options.capture ? result.stdout.trim() : ''
}

export function commandExists(command) {
  const probe = process.platform === 'win32' ? ['where', [command]] : ['sh', ['-c', `command -v ${command}`]]
  return spawnSync(probe[0], probe[1], { windowsHide: true, stdio: 'ignore' }).status === 0
}

export function findDshCommand(host = RUNTIME_HOST) {
  if (host === 'cli') {
    const command = process.platform === 'win32' ? path.join(CLI_RUNTIME_ROOT, 'dsh.cmd') : path.join(CLI_RUNTIME_ROOT, 'bin', 'dsh')
    if (!existsSync(command)) throw new Error('Tavern 独立 DSH 尚未安装，请重新运行 Tavern 安装器；不会回退到全局 DSH。')
    return command
  }
  if (host === 'desktop' || host === 'next') {
    const pinned = pinnedDesktopDsh(host)
    if (pinned) return pinned.bootstrap
    throw new Error('未找到所选桌面宿主的 DSH 运行环境。')
  }
  if (commandExists('dsh')) {
    if (process.platform === 'win32') return 'dsh'
    return run('sh', ['-c', 'command -v dsh'], { capture: true })
  }

  if (process.platform !== 'win32') {
    const versionsDir = path.join(os.homedir(), '.nvm', 'versions', 'node')
    if (existsSync(versionsDir)) {
      const candidates = readdirSync(versionsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(versionsDir, entry.name, 'bin', 'dsh'))
        .filter(existsSync)
        .sort()
        .reverse()
      if (candidates.length > 0) return candidates[0]
    }
  }

  throw new Error('找不到 dsh，请先安装 DeepSeek Harness，并重新打开终端。')
}

// Official Desktop on both platforms names its own bundled DSH. Looking up `dsh` by name can reach an unrelated DSH the user
// installed elsewhere, so installs run this exact bootstrap instead.
export function pinnedDesktopDsh(host, env = process.env, platform = process.platform) {
  if (host !== 'desktop' && host !== 'next') return null
  // The official runtime pins the DSH entry to its Electron executable.
  const executable = env.DSH_DESKTOP_DSH_RUNNER || env.DSH_DESKTOP_NODE_EXECUTABLE || env.DSH_DESKTOP_APP_EXECUTABLE
  const bootstrap = env.DSH_DESKTOP_DSH_BOOTSTRAP
  if (!executable || !bootstrap || !existsSync(executable) || (!existsSync(bootstrap) && !bootstrap.includes('app.asar' + path.sep))) return null
  return { executable, bootstrap }
}

// 按物理内存给 Android 上的 DSH 主进程分档：标称 12 GB 机型内核/GPU 预留后常见 10.5–11.5 GiB，标称 8 GB 约 7.3–7.6 GiB。
export function defaultAndroidMaxOldSpaceMb(totalMemBytes = os.totalmem()) {
  const gib = 1024 ** 3
  if (totalMemBytes >= 10 * gib) return 1536
  if (totalMemBytes >= 7 * gib) return 1280
  return 1024
}

export function resolveDshInvocation(command, args, host = 'cli', nodePath = process.execPath, env = process.env, platform = process.platform, totalMemBytes = os.totalmem()) {
  const pinned = pinnedDesktopDsh(host, env, platform)
  if (pinned && command === pinned.bootstrap) {
    return { command: pinned.executable, args: ['--expose-internals', pinned.bootstrap, ...args], env: { ELECTRON_RUN_AS_NODE: '1' } }
  }
  if (host !== 'android') return { command, args }
  // 移动端限制 V8 老生代堆上限，避免 64 位 Android 上延迟触发 Full GC 导致 LMK 强杀。
  const hasHeapFlag = String(env.NODE_OPTIONS || '').includes('--max-old-space-size')
  const parsedHeap = Number(env.DSH_TAVERN_MAX_OLD_SPACE_MB || defaultAndroidMaxOldSpaceMb(totalMemBytes))
  const heapFlag = !hasHeapFlag && Number.isInteger(parsedHeap) && parsedHeap >= 256 && parsedHeap <= 4096
    ? [`--max-old-space-size=${parsedHeap}`]
    : []
  return { command: nodePath, args: [...heapFlag, '--expose-internals', command, ...args] }
}

export function requireCommand(command, installHint = '') {
  if (!commandExists(command)) {
    throw new Error(`缺少命令：${command}${installHint ? `。${installHint}` : ''}`)
  }
}

export function runDsh(command, args, options = {}) {
  const nativeCli = process.platform === 'win32' && (options.host || RUNTIME_HOST) === 'cli'
  const invocation = nativeCli
    ? { command: process.execPath, args: [resolveDshCliEntry({ dsh: command }), ...args] }
    : resolveDshInvocation(command, args, options.host)
  const spawnOptions = { ...options }
  delete spawnOptions.host
  const result = spawnSync(invocation.command, invocation.args, { windowsHide: true,
    encoding: 'utf8', shell: process.platform === 'win32' && !nativeCli && !invocation.env, env: { ...runtimeEnvironment(), ...invocation.env }, ...spawnOptions,
  })
  if (result.error) throw new Error(`无法运行 dsh：${result.error.message}`)
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout]
      .filter((value) => typeof value === 'string' && value.trim() !== '')
      .join('\n')
      .trim()
      .slice(-2000)
    throw new Error(`dsh 配置验证失败${detail ? `：\n${detail}` : '。'}`)
  }
  return options.capture ? result.stdout.trim() : ''
}

// Installer-only async boundary: unlike spawnSync, the supervisor can cancel and
// terminate the entire owned process tree before callers restore configuration.
export async function runInstallCommand(command, args, options = {}) {
  const nativeNpm = process.platform === 'win32' && command === 'npm'
  const result = await runInstallationProcess(nativeNpm ? process.execPath : commandName(command), nativeNpm ? [resolveNpmCliEntry(), ...args] : args, {
    ...options, env: { ...runtimeEnvironment(), ...options.env }, shell: process.platform === 'win32' && !nativeNpm,
    stdio: options.capture ? 'pipe' : 'inherit', timeoutMs: options.timeoutMs || 10 * 60 * 1000,
    label: options.label || command,
  })
  return options.capture ? result.stdout.trim() : ''
}
export async function runInstallDsh(command, args, options = {}) {
  const nativeCli = process.platform === 'win32' && (options.host || RUNTIME_HOST) === 'cli'
  const invocation = nativeCli ? { command: process.execPath, args: [resolveDshCliEntry({ dsh: command }), ...args] } : resolveDshInvocation(command, args, options.host)
  try {
    const result = await runInstallationProcess(invocation.command, invocation.args, {
      ...options, env: { ...runtimeEnvironment(), ...invocation.env, ...options.env }, shell: process.platform === 'win32' && !nativeCli && !invocation.env,
      timeoutMs: options.timeoutMs || 60_000, label: options.label || 'DSH 配置验证',
    })
    return options.capture ? result.stdout.trim() : ''
  } catch (error) {
    const details = [error.stderr, error.stdout].filter(Boolean).join('\n').trim().slice(-2000)
    if (details) error.message += `：\n${details}`
    throw error
  }
}
