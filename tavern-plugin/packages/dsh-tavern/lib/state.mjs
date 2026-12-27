/**
 * Profile discovery and validation for the Host half.
 *
 * The Desktop app resolves its profile directory as `<DSH_HOME>/profiles/desktop`
 * and offers no way to point it somewhere else, so the only supported way to make
 * it use an existing profile is to make that directory a link to the profile you
 * want. Everything in this module is read-only: it inspects the profiles tree and
 * reports what a switch would do. The actual file surgery happens in the generated
 * helper script, which runs after the app has exited.
 *
 * @module dsh-tavern/state
 */
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readlinkSync, readSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { homedir } from 'node:os'
import { inspectInstallation } from './installation.mjs'
import { readDefaultProfile } from './startup-profile.mjs'
import { installPublishGate, nextUpdatePreparation, originalBackup, readLastResult } from './helper.mjs'
import { defaultStoragePaths, guardStorageActivation, isDsh04OrLater } from './storage-compatibility.mjs'
export { readLastResult } from './helper.mjs'

/** Throw a coded bridge error the RPC layer turns into a structured failure. */
export function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}

export function isDesktopApp() {
  return Boolean(process.versions.electron && typeof process.send === 'function' && process.ppid > 1)
}

export function isOfficialDesktopApp() {
  if (!isDesktopApp()) return false
  const resources = process.platform === 'darwin' ? resolve(dirname(process.execPath), '../Resources') : join(dirname(process.execPath), 'resources')
  return ['app', 'app.asar'].some(dir => readManifest(join(resources, dir))?.name === '@deepseek-ai/dsh-desktop')
}

export function launcherPaths(ctx, env = process.env) {
  const profile = ctx.get?.('profileContext') ?? ctx.profileContext
  const desktop = ctx.get?.('desktopProfiles')?.current
  if (desktop && profile && desktop.dir === profile.dir) {
    return { ...resolvePaths({ DSH_HOME: profile.home, DSH_PROFILE: profile.name, DSH_PROFILE_DIR: profile.dir }), host: 'next' }
  }
  if (env.DSH_TAVERN_RUNTIME_HOST === 'cli' && !isDesktopApp()) {
    return { ...resolvePaths(env), host: 'cli' }
  }
  if (env.DSH_TAVERN_RUNTIME_HOST === 'desktop' && !isDesktopApp() && profile?.name === 'tavern' &&
      typeof profile.home === 'string' && isAbsolute(profile.home) && typeof profile.dir === 'string' && isAbsolute(profile.dir)) {
    return resolvePaths({ DSH_HOME: profile.home, DSH_PROFILE: profile.name, DSH_PROFILE_DIR: profile.dir })
  }
  return resolvePaths(env)
}

export function isActiveTavern(paths, installation) {
  if (!installation.available) return false
  try { return relative(realpathSync(paths.activeDir), installation.profileDir) === '' } catch { return false }
}

export function isDesktopTavernWindow(paths, installation) {
  return process.env.DSH_TAVERN_RUNTIME_HOST === 'desktop' && isActiveTavern(paths, installation)
}

/**
 * Resolve every path this plugin works with.
 * @param {Record<string, string | undefined>} [env] - environment to read (defaults to process.env).
 * @returns {{ home: string, profilesDir: string, activeDir: string, activeName: string, stateDir: string }}
 */
export function resolvePaths(env = process.env) {
  const configured = env.DSH_HOME?.trim()
  const home = configured !== undefined && configured !== '' ? resolve(configured) : join(homedir(), '.dsh')
  const profilesDir = join(home, 'profiles')
  const activeDir = env.DSH_PROFILE_DIR?.trim() ? resolve(env.DSH_PROFILE_DIR) : join(profilesDir, 'desktop')
  const activeName = env.DSH_PROFILE?.trim() || basename(activeDir)
  return { home, profilesDir, activeDir, activeName, stateDir: join(home, 'profile-bridge') }
}

/**
 * Read a directory's link target.
 *
 * A Windows junction and a POSIX symlink are both reported by `lstat` as symbolic
 * links, so one code path covers every platform. A stored relative target (POSIX
 * only) is resolved against the link's own directory.
 * @param {string} dir - directory to inspect.
 * @returns {string | undefined} absolute link target, or undefined for a real directory.
 */
export function readLinkTarget(dir) {
  try {
    if (!lstatSync(dir).isSymbolicLink()) return undefined
    return resolve(dirname(dir), readlinkSync(dir))
  } catch {
    return undefined
  }
}

/**
 * Parse a profile manifest.
 * @param {string} dir - profile directory.
 * @returns {Record<string, any> | undefined} parsed manifest, or undefined when unreadable.
 */
export function readManifest(dir) {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined
  } catch {
    return undefined
  }
}

function profileFiles(dir) {
  const manifest = readManifest(dir)
  const dependencies = Object.keys(manifest?.dependencies ?? {})
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  return {
    exists: existsSync(join(dir, 'package.json')),
    packageName: typeof manifest?.name === 'string' ? manifest.name : undefined,
    dependencyCount: dependencies.length,
    dependencies,
    bundleCount: bundles.length,
    bundles,
    hasBridge: hasInstalledBridge(manifest, dir),
    hasNodeModules: existsSync(join(dir, 'node_modules')),
    hasPatch: existsSync(join(dir, 'cordis.patch.yml')),
  }
}

function physicalPath(dir) {
  try { return realpathSync(dir) } catch { return undefined }
}

// Only share file checks within one listing. Each alias has its own UI identity,
// and all switch and restore validations must read the disk again.
export function inspectProfile(dir, paths, files = new Map(), active = physicalPath(paths.activeDir)) {
  const linkTarget = readLinkTarget(dir)
  const physical = dir === paths.activeDir ? active : physicalPath(dir)
  const key = physical ?? dir
  if (!files.has(key)) files.set(key, profileFiles(dir))
  return {
    name: basename(dir),
    dir,
    isLink: linkTarget !== undefined,
    linkTarget,
    linkTargetName: linkTarget === undefined ? undefined : basename(linkTarget),
    isActive: physical && active ? physical === active : resolve(dir) === resolve(paths.activeDir),
    ...files.get(key),
  }
}

/**
 * List every profile directory, newest first by name.
 * @param {{ profilesDir: string, activeDir: string, activeName: string }} paths - resolved plugin paths.
 * @returns {object[]} profile records.
 */
export function listProfiles(paths) {
  let entries = []
  try {
    entries = readdirSync(paths.profilesDir, { withFileTypes: true })
  } catch {
    return []
  }
  const files = new Map()
  const active = physicalPath(paths.activeDir)
  return entries
    .filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !/\.fresh-|\.switch-/.test(entry.name))
    .map(entry => inspectProfile(join(paths.profilesDir, entry.name), paths, files, active))
    .filter(profile => profile.exists)
    .sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * List only the backup that the restore operation can actually use.
 * @param {{ profilesDir: string, stateDir: string }} paths - resolved plugin paths.
 * @returns {string[]} backup directory names.
 */
export function listBackups(paths) {
  const backup = originalBackup(paths.profilesDir, paths.stateDir)
  return backup ? [basename(backup)] : []
}

/**
 * Best-effort path of the running application, used to relaunch it after the switch.
 *
 * The Desktop Host process is spawned as `<app executable> --expose-internals …`,
 * so `process.execPath` is the application binary rather than node. A plain
 * `dsh web` CLI process reports node, which the name filter rejects.
 * @returns {string | undefined} absolute executable path, or undefined when unknown.
 */
export function detectAppExe() {
  const candidates = [process.env.DSH_DESKTOP_NODE_EXECUTABLE, process.execPath]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue
    const name = basename(candidate)
    if (/^node(\.exe)?$/iu.test(name)) continue
    if (/deepseek|harness|dsh/iu.test(name) && existsSync(candidate)) return candidate
  }
  const guesses = process.platform === 'win32'
    ? [join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')]
    : process.platform === 'darwin'
      ? ['/Applications/DeepSeek Harness.app']
      : []
  for (const guess of guesses) if (guess !== '' && existsSync(guess)) return guess
  return undefined
}

// The detached switch worker runs under the same Electron binary, so reads in
// app.asar follow the relaunch application's package layout in both processes.
function launcherRuntimeVersion(executable, host) {
  if (!executable) return ''
  const resources = executable.endsWith('.app') ? join(executable, 'Contents', 'Resources')
    : process.platform === 'darwin' ? resolve(dirname(executable), '../Resources')
    : join(dirname(executable), 'resources')
  const name = host === 'next' ? 'dsh-desktop-next' : '@deepseek-ai/dsh-desktop'
  for (const dir of ['app', 'app.asar']) {
    const app = join(resources, dir)
    if (readManifest(app)?.name !== name) continue
    const root = host === 'next' ? app : join(app, 'dsh')
    const version = readManifest(join(root, 'node_modules', '@deepseek-ai', 'dsh-app-boot'))?.version
    if (typeof version === 'string') return version
  }
  return ''
}

const SUPPORTED_HOST_PREVIEW_VERSIONS = ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1']

export function validateLauncherStorage(paths, profile, executable = detectAppExe()) {
  try {
    if (typeof profile !== 'string' || profile === '' || basename(profile) !== profile || ['.', '..'].includes(profile)) {
      fail('bad-target', '无法确认待启动的 Profile。')
    }
    const version = launcherRuntimeVersion(executable, paths.host)
    const home = paths.home ?? dirname(paths.profilesDir)
    if (isDsh04OrLater(version) && !SUPPORTED_HOST_PREVIEW_VERSIONS.includes(version)) {
      fail('unsupported-host-preview', `目前仅支持 DSH ${SUPPORTED_HOST_PREVIEW_VERSIONS.join('、')} 预览。`)
    }
    guardStorageActivation({ ...defaultStoragePaths(home, profile), targetVersion: version })
  } catch (error) {
    error.preventRelaunch = true
    throw error
  }
}

function probeStandaloneProcess(pid, { platform = process.platform } = {}) {
  try {
    if (platform === 'win32') {
      if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0xffffffff) return null
      const script = `
        $ErrorActionPreference = 'Stop'
        [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
        $row = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'
        if ($null -ne $row) {
          ([DateTime]$row.CreationDate).ToUniversalTime().ToString('o')
        }
      `
      const { stdout, status, error } = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
        { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024 },
      )
      if (error || status !== 0) return null
      const text = String(stdout ?? '').trim()
      if (!text) return { exited: true }
      if (!Number.isFinite(Date.parse(text))) return null
      return { created: text }
    }
    if (platform === 'darwin') {
      const { stdout, status, error } = spawnSync(
        '/bin/ps',
        ['-ww', '-p', String(pid), '-o', 'state=', '-o', 'lstart='],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } },
      )
      if (error) return null
      const text = String(stdout ?? '').trim()
      if (status === 0 && (!text || /^Z\S*(?:\s|$)/.test(text))) return { exited: true }
      if (status !== 0) return null
      const match = text.match(/^\S+\s+([A-Za-z]{3} [A-Za-z]{3} +\d+ \d{2}:\d{2}:\d{2} \d{4})$/)
      if (!match || !Number.isFinite(Date.parse(match[1] + ' UTC'))) return null
      return { created: new Date(match[1] + ' UTC').toISOString() }
    }
    if (platform === 'linux') {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
        const closeParen = stat.lastIndexOf(')')
        if (closeParen < 0) return null
        // comm may contain spaces and parentheses; starttime is field 22.
        const startToken = stat.slice(closeParen + 2).trim().split(/\s+/)[19] || null
        return startToken ? { startToken } : null
      } catch (error) {
        if (error?.code === 'ENOENT') return { exited: true }
        return null
      }
    }
  } catch {}
  return null
}

const ISO_TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](\d{2}):(\d{2}))$/
const LINUX_START_TOKEN_RE = /^[1-9]\d*$/

function isValidCalendarTimestamp(match, offsetHour, offsetMinute) {
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  if (hour > 23 || minute > 59 || second > 59) return false
  if (offsetHour !== undefined && (Number(offsetHour) > 23 || Number(offsetMinute) > 59)) return false
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function creationInstant(value, utcOnly = false) {
  if (typeof value !== 'string') return undefined
  const match = ISO_TIMESTAMP_RE.exec(value)
  if (match?.[0] !== value || !isValidCalendarTimestamp(match, match[9], match[10]) || (utcOnly && match[8] !== 'Z')) return undefined
  // Date.parse normalizes offsets, but truncates Windows' sub-millisecond creation time.
  const seconds = Date.parse(value.slice(0, 19) + match[8]) / 1000
  return Number.isFinite(seconds) ? { seconds, fraction: Number((match[7] ?? '').padEnd(9, '0')) } : undefined
}
const isValidLinuxStartToken = value => typeof value === 'string' && LINUX_START_TOKEN_RE.test(value)

// A recorded service may still have active sessions. Only a definitely dead
// PID or a process proven to have a different creation identity is harmless.
// Never stop a service or mutate tavern.pid.json when opening a Profile.
export function assertStandaloneIdle(home, { platform = process.platform, kill = process.kill.bind(process), probe } = {}) {
  const file = join(home, 'logs', 'tavern.pid.json')
  let record
  try { record = JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
    if (error.code === 'ENOENT') return
  }
  if (Number.isSafeInteger(record?.pid) && record.pid > 1 && record.pid <= 0x7fffffff) {
    try { kill(record.pid, 0) } catch (error) {
      if (error?.code === 'ESRCH') return
    }
    const hasStartTokenField = Object.hasOwn(record, 'startToken') && record.startToken !== undefined
    const hasStartedAtField = Object.hasOwn(record, 'startedAt') && record.startedAt !== undefined
    if (hasStartTokenField) {
      const instant = creationInstant(record.startToken, platform === 'darwin')
      const validToken = platform === 'linux'
        ? isValidLinuxStartToken(record.startToken)
        : (platform === 'win32' || platform === 'darwin') && instant
      if (!validToken) {
        fail('standalone-unknown', `服务记录中的启动标记无效，无法确认独立酒馆服务（PID ${record.pid}）是否已退出，请检查服务记录 ${file} 后重试。未结束任何进程。`)
      }
      const result = (probe ?? probeStandaloneProcess)(record.pid, { platform })
      if (result?.exited) return
      if (platform === 'linux') {
        if (isValidLinuxStartToken(result?.startToken) && result.startToken !== record.startToken) return
      } else if (platform === 'win32' || platform === 'darwin') {
        const created = creationInstant(result?.created, platform === 'darwin')
        if (created && (created.seconds !== instant.seconds || created.fraction !== instant.fraction)) return
      }
    } else if (hasStartedAtField) {
      if (!creationInstant(record.startedAt)) {
        fail('standalone-unknown', `服务记录中的启动时间无效，无法确认独立酒馆服务（PID ${record.pid}）是否已退出，请检查服务记录 ${file} 后重试。未结束任何进程。`)
      }
      if (platform === 'win32' || platform === 'darwin') {
        const result = (probe ?? probeStandaloneProcess)(record.pid, { platform })
        if (result?.exited) return
        if (creationInstant(result?.created, platform === 'darwin')) {
          const age = Date.parse(record.startedAt) - Date.parse(result.created)
          const grace = platform === 'darwin' ? 3000 : 2000
          if (Number.isFinite(age) && (age < -1 || age > grace)) return
        }
      }
    }
    fail('standalone-busy', `独立酒馆服务可能仍在运行（PID ${record.pid}）。请保存工作并确认任务已结束，再运行 dsh-tavern stop --host desktop 停止独立服务后重试；若确认已无独立服务，请检查服务记录 ${file}。未结束任何进程。`)
  }
  fail('standalone-unknown', `无法确认独立酒馆服务已退出，请检查服务记录 ${file} 后重试。`)
}

// Resolve the Profile the requested application will actually open.
export function validateDesktopLaunch(paths, executable) {
  if (paths.host === 'next') {
    let selected = 'desktop'
    try {
      selected = JSON.parse(readFileSync(join(paths.home, 'desktop-next.json'), 'utf8')).active ?? selected
    } catch (error) {
      if (error.code !== 'ENOENT') throw Object.assign(
        new Error('无法确认 NEXT 要启动的 Profile，请检查 desktop-next.json。', { cause: error }),
        { code: 'bad-target', preventRelaunch: true },
      )
    }
    validateLauncherStorage(paths, selected, executable)
    if (selected === 'tavern') assertStandaloneIdle(paths.home)
    return
  }
  validateLauncherStorage(paths, 'desktop', executable)
  const desktopDir = join(paths.profilesDir, 'desktop')
  const link = readLinkTarget(desktopDir)
  if (!link) return
  let name = basename(link)
  try {
    if (realpathSync(desktopDir) === realpathSync(join(paths.profilesDir, 'tavern'))) name = 'tavern'
  } catch { /* An ordinary link to another Profile needs no Tavern alias. */ }
  validateLauncherStorage(paths, name, executable)
  if (name === 'tavern') assertStandaloneIdle(paths.home)
}

export function validateOriginalRestore(paths, executable) {
  try {
    validateLauncherStorage(paths, 'desktop', executable)
  } catch (error) {
    error.message = '卸载已暂停：当前 desktop 入口仍指向酒馆。先使用与原版 Profile 资料兼容的宿主，再卸载酒馆。' + error.message
    throw error
  }
}

/**
 * Read the tail of the helper log so the UI can show the last operation.
 * @param {string} logPath - log file written by the helper script.
 * @param {number} [maxChars] - maximum characters to keep.
 * @returns {string} the tail, or an empty string when there is no log.
 */
export function readLogTail(logPath, maxChars = 4000) {
  if (maxChars <= 0) return ''
  let fd
  try {
    fd = openSync(logPath, 'r')
    const size = fstatSync(fd).size
    // Four bytes per character leaves room for a partial leading UTF-8 sequence.
    const length = Math.min(size, maxChars * 4)
    const buffer = Buffer.allocUnsafe(length)
    let offset = 0
    while (offset < length) {
      const count = readSync(fd, buffer, offset, length - offset, size - length + offset)
      if (!count) break
      offset += count
    }
    return buffer.toString('utf8', 0, offset).slice(-maxChars)
  } catch {
    return ''
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
  }
}

/**
 * Only an ongoing switch with the requested stamp can reuse the open panel.
 * Terminal results and changes of job always come with a fresh full status.
 * @param {ReturnType<typeof resolvePaths>} paths - resolved plugin paths.
 * @param {string} [pendingSwitch] - stamp of the switch the panel is waiting for.
 * @returns {object} JSON-safe status payload.
 */
export function statusPayload(paths, pendingSwitch) {
  const lastResult = readLastResult(paths.stateDir)
  if (typeof pendingSwitch === 'string' && pendingSwitch && paths.host !== 'next'
      && (!lastResult || (lastResult.status === 'pending' && lastResult.stamp === pendingSwitch && ['link', 'unlink'].includes(lastResult.mode)))) {
    return { progressOnly: true, lastResult }
  }
  const linkTarget = readLinkTarget(paths.activeDir)
  const profiles = listProfiles(paths)
  const appExe = detectAppExe()
  const backup = originalBackup(paths.profilesDir, paths.stateDir)
  const gate = installPublishGate(paths.stateDir)
  const installation = inspectInstallation(paths)
  const next = paths.host === 'next'
  let defaultProfile, defaultProfileError
  if (!next) {
    try { defaultProfile = readDefaultProfile(paths.home) } catch (error) { defaultProfileError = error.message }
  }
  return {
    installation,
    host: paths.host ?? 'desktop',
    defaultProfile, defaultProfileError,
    installAvailable: canInstallTavern(paths, lastResult),
    replacesNext: hasNextTavern(paths.home),
    platform: process.platform,
    dshHome: paths.home,
    profilesDir: paths.profilesDir,
    stateDir: paths.stateDir,
    activeName: paths.activeName,
    activeDir: paths.activeDir,
    activeIsLink: linkTarget !== undefined,
    linkTarget,
    linkTargetName: linkTarget === undefined ? undefined : basename(linkTarget),
    appExe,
    appKind: next || basename(paths.activeDir) === 'desktop' ? 'desktop' : 'cli',
    // Only the Desktop app's own host can switch; a standalone `dsh --profile …` (e.g. the DSH 酒馆 shortcut) cannot.
    desktopApp: next || isDesktopApp(),
    desktopTavernWindow: isDesktopTavernWindow(paths, installation),
    profiles,
    backups: backup ? [basename(backup)] : [],
    backupError: !next && linkTarget && backup ? backupError(backup) : undefined,
    lastResult,
    nextUpdatePreparation: nextUpdatePreparation(paths, lastResult),
    installProgress: readLogTail(gate + '.progress', 400),
    logPath: join(paths.stateDir, 'last-run.log'),
    logTail: readLogTail(join(paths.stateDir, 'last-run.log')),
    transcriptPath: join(paths.stateDir, 'last-run.log.out'),
    transcriptTail: readLogTail(join(paths.stateDir, 'last-run.log.out')),
    helperPath: join(paths.stateDir, process.platform === 'win32' ? 'switch.ps1' : 'switch.sh'),
  }
}

export function hasNextTavern(home) {
  const profile = join(home, 'profiles', 'tavern')
  try {
    if (!lstatSync(profile).isDirectory()) return false
    const bundle = 'dsh-tavern-bundle'
    const manifest = readManifest(profile)
    if (!manifest?.dsh?.profile?.bundles?.includes(bundle)) return false
    const spec = manifest.dependencies?.[bundle]
    const installed = readManifest(join(profile, 'node_modules', bundle))
    if (installed?.name === bundle && installed.repository?.url === tavernRepository && typeof spec === 'string'
      && /^(?:(?:github:flizzywine\/dsh-tavern|git\+https:\/\/github\.com\/flizzywine\/dsh-tavern\.git)#(?:plugin-market-next|[a-f0-9]{40})|https:\/\/(?:raw\.githubusercontent\.com\/|cdn\.jsdelivr\.net\/gh\/)flizzywine\/dsh-tavern(?:\/|@)[a-f0-9]{40}\/dsh-tavern-bundle\.tgz)$/iu.test(spec)) return true
    const receipt = JSON.parse(readFileSync(join(home, 'logs', 'tavern-installation.json'), 'utf8'))
    return receipt.host === 'next'
  } catch {
    return false
  }
}

export function canInstallTavern(paths, lastResult = readLastResult(paths.stateDir)) {
  if (!['win32', 'darwin'].includes(process.platform) || !process.versions.electron || !process.send || process.ppid <= 1) return false
  if (paths.activeDir !== join(paths.profilesDir, 'desktop')) return false
  try {
    if (!lstatSync(paths.activeDir).isDirectory()) return false
    lstatSync(join(paths.profilesDir, 'tavern'))
    if (!lastResult?.retryableInstall && !hasNextTavern(paths.home)) return false
  } catch (error) {
    if (error.code !== 'ENOENT' || !existsSync(paths.activeDir)) return false
  }
  return paths.host === 'next' || isOfficialDesktopApp()
}

export const LAUNCHER_BUNDLE = 'dsh-tavern'

const tavernRepository = 'git+https://github.com/flizzywine/dsh-tavern.git'
const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/

function launcherHost(manifest) {
  const repository = manifest?.repository?.url
  if (repository === tavernRepository && manifest.dshTavern?.profileHandoff === true) return 'next'
  if (manifest?.dsh?.bundle?.patch !== './cordis.patch.yml' || manifest.license !== 'MIT') return undefined
  if (repository === tavernRepository) return 'desktop'
  // Early Tavern builds retained the upstream bridge's repository metadata.
  if (manifest.name === 'dsh-profile-bridge' && repository === 'git+https://github.com/2NF/dsh-profile-bridge.git'
    && typeof manifest.version === 'string' && /^0\.2\.0-tavern\.[1-9]\d*$/.test(manifest.version)
    && manifest.dshTavern?.profileHandoff !== true) return 'desktop'
}

function managedLauncherLink(manifest, dir, name) {
  const source = manifest?.dshTavern?.source
  const spec = manifest?.dependencies?.[name]
  if (manifest?.dshTavern?.profileBridge !== true || typeof source !== 'string' || typeof spec !== 'string' || !spec.startsWith('link:')) return false
  const target = resolve(dir, spec.slice('link:'.length))
  return relative(join(resolve(source), 'tavern-plugin', 'packages'), dirname(target)) === ''
    && (basename(target) === LAUNCHER_BUNDLE || /-(?:bridge|launcher)$/.test(basename(target)))
}

export function launcherBundles(manifest, dir, host) {
  const bundles = manifest?.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) return []
  return bundles.filter(name => {
    if (typeof name !== 'string' || name === '.' || name === '..' || !packageName.test(name)) return false
    const installed = readManifest(join(dir, 'node_modules', name))
    return installed ? launcherHost(installed) === host : host === 'desktop' && managedLauncherLink(manifest, dir, name)
  })
}

export function assertLauncherSlotAvailable(manifest, dir, { replaceNext = false } = {}) {
  const occupied = Object.hasOwn(manifest?.dependencies ?? {}, LAUNCHER_BUNDLE)
    || manifest?.dsh?.profile?.bundles?.includes(LAUNCHER_BUNDLE)
    || existsSync(join(dir, 'node_modules', LAUNCHER_BUNDLE))
  const installed = readManifest(join(dir, 'node_modules', LAUNCHER_BUNDLE))
  const host = launcherHost(installed)
  if (occupied && !(host === 'desktop' || (replaceNext && host === 'next')
    || (!installed && managedLauncherLink(manifest, dir, LAUNCHER_BUNDLE)))) {
    throw Error('当前 Profile 已有同名的 dsh-tavern 插件，请检查其来源后再安装酒馆。')
  }
}

export function launcherBundle(manifest, dir) {
  const bundles = manifest?.dsh?.profile?.bundles
  if (!Array.isArray(bundles) || bundles.includes('dsh-tavern-bundle')) return undefined
  const enabled = launcherBundles(manifest, dir, 'desktop')
  return enabled.includes(LAUNCHER_BUNDLE) ? LAUNCHER_BUNDLE : enabled[0]
}

export function hasBridge(manifest, dir) {
  return launcherBundle(manifest, dir) !== undefined
}

// Installers can repair a declared link, but a switch requires a working
// Host, browser client, bundle patch and worker on disk.
export function hasInstalledBridge(manifest, dir) {
  const name = launcherBundle(manifest, dir)
  if (!name) return false
  const root = join(dir, 'node_modules', name)
  const installed = readManifest(root)
  if (launcherHost(installed) !== 'desktop') return false
  const files = new Set(['index.js', 'client.js', 'cordis.patch.yml'])
  if (installed.repository.url === tavernRepository) {
    for (const name of ['worker', 'helper', 'state', 'processes', 'quit']) files.add(join('lib', name + '.mjs'))
    // Older launchers have a smaller dependency graph. Follow the installed
    // launcher's relative imports without executing any code from the target.
    try {
      const modules = new Set(['index.js', join('lib', 'worker.mjs')])
      for (const file of modules) {
        const source = readFileSync(join(root, file), 'utf8')
        if (!source.trim()) return false
        for (const [, name] of source.matchAll(/\bfrom\s*['"]\.\/([\w./-]+\.m?js)['"]/g)) {
          if (name.includes('..')) return false
          modules.add(join(dirname(file), name))
        }
        if (file === 'index.js' && source.includes('achievement-art.css')) {
          files.add('assets/achievement-art.css')
          files.add('assets/dsh-tavern-app-icon-192.png')
          for (const asset of ['medal', 'badges', 'paper', 'icons']) files.add('assets/achievement-' + asset + '.webp')
        }
      }
      for (const file of modules) files.add(file)
    } catch { return false }
  }
  try {
    const nonempty = path => {
      const stat = statSync(path)
      return stat.isFile() && stat.size > 0
    }
    for (const file of files) if (!nonempty(join(root, file))) return false
    const plugin = 'dsh-tavern-plugin'
    if (manifest.name === 'dsh-profile-tavern' || manifest.dsh.profile.bundles.includes(plugin)) {
      const bundle = join(dir, 'node_modules', plugin)
      if (!manifest.dsh.profile.bundles.includes(plugin) || readManifest(bundle)?.name !== plugin) return false
      return ['lib/index.js', 'lib/client.js', 'cordis.patch.yml'].every(file => nonempty(join(bundle, file)))
    }
    return true
  } catch { return false }
}

export function validateSwitchBackup(paths) {
  const dir = originalBackup(paths.profilesDir, paths.stateDir)
  if (!dir) fail('no-backup', '找不到当前切换对应的原版 desktop 备份，未安排重启。')
  const error = backupError(dir)
  if (error) fail('no-bridge', error)
  return dir
}

function backupError(dir) {
  if (!hasInstalledBridge(readManifest(dir), dir)) {
    return `原版备份中的酒馆启动器缺失或不完整，请先修复启动器。备份已保留在 ${dir}`
  }
}

/**
 * Validate one switch request before anything is written.
 * @param {ReturnType<typeof resolvePaths>} paths - resolved plugin paths.
 * @param {unknown} name - requested profile directory name.
 * @returns {{ name: string, dir: string, warnings: string[] }} the validated target.
 */
export function validateTarget(paths, name, executable = detectAppExe()) {
  if (typeof name !== 'string' || name.trim() === '') fail('bad-target', 'A profile name is required.')
  const trimmed = name.trim()
  if (trimmed !== basename(trimmed) || trimmed === '.' || trimmed === '..') {
    fail('bad-target', `"${trimmed}" is not a plain profile directory name.`)
  }
  if (trimmed === paths.activeName) fail('bad-target', `"${trimmed}" is the profile the app is already using.`)
  const dir = join(paths.profilesDir, trimmed)
  if (!existsSync(join(dir, 'package.json'))) {
    fail('missing-profile', `No profile manifest at ${join(dir, 'package.json')}.`)
  }
  if (paths.host === 'next' && lstatSync(dir).isSymbolicLink()) fail('bad-target', 'NEXT 需要独立的 Profile 目录。')
  // A profile without this page has no way back from inside the app.
  const manifest = readManifest(dir)
  if (!hasInstalledBridge(manifest, dir)) {
    fail('no-bridge', `"${trimmed}" does not enable the Tavern launcher, so the app could not switch back from it.`)
  }
  validateLauncherStorage(paths, trimmed, executable)
  if (paths.host !== 'next' && trimmed !== 'desktop') validateLauncherStorage(paths, 'desktop', executable)
  const warnings = []
  const dependencyCount = Object.keys(manifest?.dependencies ?? {}).length
  if (dependencyCount === 0) {
    warnings.push('That profile installs no packages.')
  }
  const existing = readLinkTarget(paths.activeDir)
  if (existing !== undefined) {
    warnings.push(`The app profile is already a link to ${basename(existing)}; switching re-points it.`)
  }
  return { name: trimmed, dir, warnings }
}
