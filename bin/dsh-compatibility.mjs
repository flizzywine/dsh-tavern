import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classifyDshVersion, compareDshVersions, dshRangeLabel } from '../tavern-plugin/lib/domain/host-compatibility.js'

// One release-specific source for bootstrap installers, the launcher and documentation checks.
const compatibility = JSON.parse(readFileSync(new URL('../config/dsh-compatibility.json', import.meta.url), 'utf8'))
export const { adaptedDshVersion, recommendedDesktopVersion, desktopReleasesUrl, recommendedDshaVersion, dshaReleasesUrl } = compatibility
export const { minDshVersion, belowDshVersion, minNodeVersion } = compatibility
export const blockedDshVersions = compatibility.blockedDshVersions || []
if (classifyDshVersion(adaptedDshVersion, compatibility).status !== 'allowed') throw new Error('DSH 适配版本配置无效：须在支持范围内')

// DSH skips bundles with unmet host peers. Select pins only on the host lines
// and prereleases their packages support.
export function hostLinePackages(dshVersion) {
  const normalized = String(dshVersion || '')
  if (classifyDshVersion(normalized, compatibility).status !== 'allowed') return {}
  const exactLine = normalized.match(/^\d+\.\d+\.\d+/)?.[0]
  const minorLine = normalized.match(/^\d+\.\d+/)?.[0]
  const table = compatibility.hostLinePackages || {}
  const packages = (exactLine && table[exactLine]) || (minorLine && table[minorLine]) || {}
  return Object.fromEntries(Object.entries(packages).filter(([, pin]) =>
    (!pin.minDshVersion || compareDshVersions(dshVersion, pin.minDshVersion) >= 0)
    && (!pin.belowDshVersion || compareDshVersions(normalized.replace(/-.*/, ''), pin.belowDshVersion) < 0)))
}

export function extractDshVersion(output) {
  const match = String(output || '').match(/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/)
  if (!match) throw new Error('无法识别当前 DSH 版本。')
  return match[1]
}

const STABLE_GUIDE = 'https://github.com/flizzywine/dsh-tavern/blob/stable/README.md#快速开始'

function hostGuidance(host) {
  return host === 'android'
    ? `推荐 DSHA ${recommendedDshaVersion}：${dshaReleasesUrl}`
    : `推荐官方 DeepSeek Harness ${recommendedDesktopVersion}：${desktopReleasesUrl}`
}

export function isKeepCliRuntime(env = process.env) {
  return env?.DSH_TAVERN_KEEP_CLI_RUNTIME === '1'
}

export function classifySupportedDshVersion(version) {
  return classifyDshVersion(version, compatibility)
}

// Host versions must be in the supported range and not blocked. CLI owns its private runtime, so it stays exact
// unless DSH_TAVERN_KEEP_CLI_RUNTIME=1 selects a pre-staged runtime within the supported range.
export function dshCompatibilityNotice(currentVersion = '', host = 'desktop', { keepCliRuntime = isKeepCliRuntime() } = {}) {
  if (host === 'cli' && !keepCliRuntime) return `命令行版独立安装并使用 DSH ${adaptedDshVersion}，不复用或修改全局 DSH。`
  const allowed = dshRangeLabel(compatibility)
  if (!currentVersion) return `支持的 DSH 版本：${allowed}；${hostGuidance(host)}`
  if (classifyDshVersion(currentVersion, compatibility).status === 'allowed') {
    return host === 'cli'
      ? `当前 DSH ${currentVersion} 在支持范围内（保留当前独立运行时）。`
      : `当前 DSH ${currentVersion} 在支持范围内。`
  }
  // DSH 0.1.x hosts (DSHA 0.1.5 and older desktop hosts): say first how to
  // get this release, then that the stable branch keeps serving the current host.
  if (/^0\.1\./.test(currentVersion)) {
    const upgrade = host === 'android'
      ? `先升级到 DSHA ${recommendedDshaVersion}（${dshaReleasesUrl}）`
      : `先安装官方 DeepSeek Harness ${recommendedDesktopVersion}（${desktopReleasesUrl}），打开一次后从托盘退出`
    return `已停止安装，现有酒馆、存档和宿主都没有改动。\n当前宿主是 DSH ${currentVersion}，装不了这个版本（需要 DSH ${allowed}）。\n要用这个版本：${upgrade}，再重新运行安装；原宿主的存档换宿主后按 https://github.com/flizzywine/dsh-tavern/wiki/%E4%BB%8E%E6%97%A7%E9%85%92%E9%A6%86%E7%BB%A7%E6%89%BF%E6%95%B0%E6%8D%AE%EF%BC%88%E6%B5%8B%E8%AF%95%E7%89%88%EF%BC%89 导入。\n想继续用现在的宿主：请改装稳定版，安装方法见 ${STABLE_GUIDE}`
  }
  return `${classifyDshVersion(currentVersion, compatibility).reason}；已停止安装，不会修改宿主版本。支持的版本：${allowed}；${hostGuidance(host)}`
}

function activeNodeRequirement(dshVersion) {
  let active = { minNodeVersion: compatibility.minNodeVersion }
  for (const rule of compatibility.nodeRequirements || []) {
    if (compareDshVersions(dshVersion, rule.fromDshVersion) >= 0) active = rule
  }
  return active
}

export function minimumNodeVersion(dshVersion) {
  return activeNodeRequirement(dshVersion).minNodeVersion
}

// Desktop wrappers and Electron own their Node; the shell's Node may be older.
export function hostNodeVersion(host, { env = process.env, run = spawnSync } = {}) {
  const desktopNode = (host === 'desktop' || host === 'next') && (env.DSH_DESKTOP_NODE_EXECUTABLE || env.DSH_DESKTOP_APP_EXECUTABLE)
  const command = desktopNode || 'node'
  const result = run(command, ['--version'], {
    env: desktopNode ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env,
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  })
  const version = result.stdout?.trim().replace(/^v/, '')
  if (result.error || result.status !== 0 || !/^\d+\.\d+\.\d+$/.test(version || '')) {
    throw new Error(`无法读取宿主 Node.js 版本（${command}）：${result.error?.message || result.stderr || '版本输出无效'}`)
  }
  return version
}

export function assertCompatibleNodeVersion(dshVersion, nodeVersion) {
  const rule = activeNodeRequirement(dshVersion)
  const minimum = rule.minNodeVersion
  const version = String(nodeVersion || '').replace(/^v/, '')
  const ranges = Array.isArray(rule.allowedRanges) && rule.allowedRanges.length > 0 ? rule.allowedRanges : null
  const valid = /^\d+\.\d+\.\d+$/.test(version) && (
    ranges
      ? ranges.some(range => compareDshVersions(version, range.min) >= 0 && (!range.below || compareDshVersions(version, range.below) < 0))
      : compareDshVersions(version, minimum) >= 0
  )
  if (!valid) {
    const requirement = ranges
      ? `${ranges.map(range => range.below ? `${range.min} ≤ 版本 < ${range.below}` : `≥ ${range.min}`).join(' 或 ')}${rule.requirementLabel ? `（${rule.requirementLabel}）` : ''}`
      : `${minimum} 或更高版本`
    throw new Error(`已停止安装：DSH ${dshVersion} 需要 Node.js ${requirement}，当前宿主 Node.js ${nodeVersion || '未知'}。请升级该宿主使用的 Node.js 后重试；官方桌面端请升级 DeepSeek Harness，命令行/Android 请升级 node。`)
  }
}

export function assertCompatibleDshVersion(currentVersion, host = 'cli', nodeVersion, { keepCliRuntime = isKeepCliRuntime() } = {}) {
  if (host === 'cli' && !keepCliRuntime) {
    if (currentVersion === adaptedDshVersion) {
      assertCompatibleNodeVersion(currentVersion, nodeVersion ?? hostNodeVersion(host))
      return
    }
    throw new Error(`已停止安装：独立 DSH 版本不符，当前 ${currentVersion || '未知'}，应为 ${adaptedDshVersion}。请重新安装独立运行时：设置 DSH_TAVERN_REINSTALL_RUNTIME=1 后重试安装或更新。`)
  }
  if (classifyDshVersion(currentVersion, compatibility).status === 'allowed') {
    assertCompatibleNodeVersion(currentVersion, nodeVersion ?? hostNodeVersion(host))
    return
  }
  throw new Error(dshCompatibilityNotice(currentVersion, host, { keepCliRuntime }))
}

// Installers run this from a temp directory whose path may be a symlink (macOS
// /var -> /private/var); compare real paths or the command silently does nothing.
let isEntryPoint = false
try { isEntryPoint = Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) } catch {}
if (isEntryPoint) {
  if (process.argv[2] === '--check') {
    // A refusal is an expected outcome: print the guidance, not a Node stack trace.
    try {
      const version = extractDshVersion(process.argv[4])
      assertCompatibleDshVersion(version, process.argv[3])
      if (process.argv[3] !== 'cli') console.log(dshCompatibilityNotice(version, process.argv[3]))
    } catch (error) {
      console.error(error.message)
      process.exit(1)
    }
  } else {
    console.log(process.argv[2] === '--version' ? adaptedDshVersion : dshCompatibilityNotice('', process.argv[3] || 'desktop'))
  }
}
