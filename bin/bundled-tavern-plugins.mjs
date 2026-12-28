import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { comparePluginVersions } from '../tavern-plugin/lib/domain/plugin-manifest.js'
import { bundledPluginRelease, bundledPluginRuntimeFiles, bundledPluginVendorHashes, bundledReleaseCompatibilityProblem, moveStcontextSettingsToPluginManager } from '../tavern-plugin/lib/domain/bundled-plugin-release.js'

/**
 * 随酒馆发行、但身份是「酒馆插件」的内置插件（第一个是剧情罗盘）。
 *
 * 这类插件必须真的躺在 `<data>/plugins/<文件夹>`：Tavern 只把这个目录写成 profile 补丁条目，
 * 宿主据此加载，插件页也只会把这里的文件夹列成插件。
 * `tavern-plugin/packages/<包>` 只是发行副本，安装/更新时复制过去；插件自己的数据走
 * plugin-data 存储，不在这个目录里，所以整目录替换不会碰到用户数据。
 *
 * 失败不阻断酒馆安装：返回 `action: 'failed'`，由调用方决定要不要提示。
 */

export const BUNDLED_TAVERN_PLUGINS = Object.freeze([
  {
    folder: 'dsh-tavern-plot-compass',
    packageName: 'dsh-tavern-plot-compass',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-plot-compass'],
  },
  {
    folder: 'dsh-tavern-narrative-damper',
    packageName: 'dsh-tavern-narrative-damper',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-narrative-damper'],
  },
  {
    folder: 'dsh-tavern-audiobook',
    packageName: 'dsh-tavern-audiobook',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-audiobook'],
  },
  {
    folder: 'dsh-tavern-fate-dice',
    packageName: 'dsh-tavern-fate-dice',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-fate-dice'],
  },
  {
    folder: 'dsh-tavern-story-director',
    packageName: 'dsh-tavern-story-director',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-story-director'],
  },
  {
    folder: 'dsh-tavern-achievements',
    packageName: 'dsh-tavern-achievements',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-achievements'],
    previousPackageName: 'dsh-tavern-adventure-medal',
  },
  {
    folder: 'dsh-tavern-STcontext',
    packageName: 'dsh-tavern-STcontext',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-STcontext'],
    preserveExternalInstalls: true,
  },
  {
    folder: 'dsh-tavern-pure-writer',
    packageName: 'dsh-tavern-pure-writer',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-pure-writer'],
  },
  {
    folder: 'dsh-tavern-memory-book',
    packageName: 'dsh-tavern-memory-book',
    source: ['tavern-plugin', 'packages', 'dsh-tavern-memory-book'],
    defaultDisabled: true,
    runtimeFiles: Object.freeze(['package.json', 'index.mjs', 'lib/book.mjs', 'client.js']),
  },
])

/** 已整合进酒馆核心或其他内置插件而废弃的旧内置插件目录；同步时仅清理带 builtin 标记的旧副本，保留用户自建或 Git 检出目录。 */
export const RETIRED_BUNDLED_TAVERN_PLUGINS = Object.freeze([
  'dsh-tavern-character-design',
  'dsh-tavern-style-recall',
])
const RETIRED_PLUGIN_REASONS = Object.freeze({
  'dsh-tavern-character-design': '已整合进侧边导演，移除旧内置插件副本',
  'dsh-tavern-style-recall': '已整合进剧本库，移除旧内置插件副本',
})

/** 与 image 插件一致：构建输入、测试、仓库元数据都不进插件目录。 */
const SKIP_NAMES = new Set(['node_modules', '.git', 'src', 'tests', 'build.mjs', '.github'])
/** 内置来源标记，插件页据此显示「内置插件」并拒绝删除。 */
export const SOURCE_FILE = '.tavern-source.json'
/** 插件页停用插件后会在目录内留下该标记；整目录替换升级时需原样保留。 */
const DISABLED_FILE = '.tavern-disabled'
/** Tavern 运行时生成的入口护栏与状态文件；热升级就地替换目录时保留护栏，避免重启首帧报 ERR_MODULE_NOT_FOUND。 */
const GUARD_FILE = '.tavern-entry.mjs'
const STATUS_FILE = '.tavern-status.json'
const RESTART_FILE = '.tavern-restart.json'

function resolveHostEntry(pkg) {
  return typeof pkg?.exports === 'string' ? pkg.exports
    : typeof pkg?.exports?.['.'] === 'string' ? pkg.exports['.']
      : typeof pkg?.exports?.['.']?.import === 'string' ? pkg.exports['.'].import
        : typeof pkg?.exports?.['.']?.default === 'string' ? pkg.exports['.'].default
          : typeof pkg?.main === 'string' ? pkg.main : ''
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function existsNoFollow(file) {
  try { lstatSync(file); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

function copyTree(from, to) {
  let captured = 0
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (SKIP_NAMES.has(entry.name)) continue
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isSymbolicLink()) throw new Error('内置插件副本包含不支持的符号链接：' + source)
    if (entry.isDirectory()) { mkdirSync(target, { recursive: true }); captured += copyTree(source, target); continue }
    if (!entry.isFile()) continue
    mkdirSync(path.dirname(target), { recursive: true })
    copyFileSync(source, target)
    captured += 1
  }
  return captured
}

/** Stat-only tree fingerprint so warm restarts skip staging copies when neither source nor target changed. */
function treeStatFingerprint(root, directory = root, ignore = null, list = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_NAMES.has(entry.name)) continue
    if (ignore && directory === root && ignore.has(entry.name)) continue
    const full = path.join(directory, entry.name)
    const relative = path.relative(root, full).split(path.sep).join('/')
    if (entry.isSymbolicLink()) return null
    if (entry.isDirectory()) {
      if (treeStatFingerprint(root, full, ignore, list) === null) return null
      continue
    }
    if (!entry.isFile()) continue
    const st = lstatSync(full)
    list.push(`${relative}\u0000${st.size}\u0000${st.mtimeMs}`)
  }
  return createHash('sha256').update(list.sort().join('\n')).digest('hex')
}
const TARGET_META_FILES = new Set([SOURCE_FILE, DISABLED_FILE, GUARD_FILE, STATUS_FILE, RESTART_FILE])

/** 内容摘要：酒馆更新时插件代码会变、版本号未必变，靠摘要决定要不要替换已装的副本。 */
export function installedPluginDigest(root) {
  return treeDigest(root, root, [], true)
}

function treeDigest(root, directory = root, list = [], installed = false) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_NAMES.has(entry.name)) continue
    const full = path.join(directory, entry.name)
    const relative = path.relative(root, full).split(path.sep).join('/')
    if (installed && directory === root && TARGET_META_FILES.has(entry.name)) continue
    if (entry.isDirectory()) { treeDigest(root, full, list, installed); continue }
    if (!entry.isFile()) continue
    list.push(relative + '\u0000' + createHash('sha256').update(readFileSync(full)).digest('hex'))
  }
  return createHash('sha256').update(list.sort().join('\n')).digest('hex')
}

function runtimeFilesMatch(expected, installed) {
  return readdirSync(expected, { withFileTypes: true }).every(entry => {
    const source = path.join(expected, entry.name)
    const target = path.join(installed, entry.name)
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (entry.isDirectory()) return stat?.isDirectory() && runtimeFilesMatch(source, target)
    return stat?.isFile() && readFileSync(source).equals(readFileSync(target))
  })
}

function runtimeProblem(directory, definition, runtimeImports = []) {
  try {
    const requiredFiles = definition.runtimeFiles || bundledPluginRuntimeFiles(definition.packageName)
    for (const file of [...requiredFiles, ...runtimeImports]) {
      if (typeof file !== 'string' || /[:\\]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) {
        return '无效的运行文件路径'
      }
      if (!lstatSync(path.join(directory, file), { throwIfNoEntry: false })?.isFile()) return '缺少运行文件 ' + file
    }
    const manifest = bundledPluginRelease(definition.folder, definition.packageName)?.vendorManifest
    if (manifest) {
      const hashes = bundledPluginVendorHashes(readFileSync(path.join(directory, manifest)))
      for (const [file, expected] of hashes) {
        const actual = createHash('sha256').update(readFileSync(path.join(directory, file))).digest('hex')
        if (actual !== expected) return '运行文件的 SHA-256 校验失败：' + file
      }
    }
    return ''
  } catch (error) { return error.message }
}

function otherInstallation(pluginsDir, definition) {
  if (!existsSync(pluginsDir)) return
  return readdirSync(pluginsDir, { withFileTypes: true }).find(entry => {
    if (entry.name.startsWith('.') || entry.name === definition.folder || !(entry.isDirectory() || entry.isSymbolicLink())) return false
    const pkg = readJson(path.join(pluginsDir, entry.name, 'package.json'))
    return pkg?.name === definition.packageName
  })?.name
}

/** 读发行副本并校验；不完整时返回 { ok: false, reason }。 */
export function readBundledTavernPlugin(sourceRoot, definition) {
  const directory = path.join(sourceRoot, ...definition.source)
  const pkg = readJson(path.join(directory, 'package.json'))
  const version = String(pkg?.version ?? '').trim()
  if (!pkg || pkg.name !== definition.packageName) return { ok: false, directory, reason: '内置插件副本的名称不是 ' + definition.packageName }
  if (!version) return { ok: false, directory, reason: '内置插件副本的 package.json 没有版本号' }
  const release = bundledPluginRelease(definition.folder, definition.packageName)
  const problem = runtimeProblem(directory, definition) || (release && bundledReleaseCompatibilityProblem(pkg))
  if (problem) return { ok: false, directory, reason: '内置插件副本不可用：' + problem }
  return { ok: true, directory, version, packageName: pkg.name, description: String(pkg.description ?? '') }
}

function installOne({ sourceRoot, dataRoot, profileDir, profileDependencies, definition }) {
  const bundled = readBundledTavernPlugin(sourceRoot, definition)
  if (!bundled.ok) return { action: 'unavailable', reason: bundled.reason, version: null, target: null, installedVersion: null, packageName: definition.packageName }

  const pluginsDir = path.join(dataRoot, 'plugins')
  const target = path.join(pluginsDir, definition.folder)
  const previousName = definition.previousPackageName
  const legacyPath = previousName && path.join(pluginsDir, previousName)
  const backupPath = previousName && path.join(dataRoot, 'plugin-backups', previousName + '-renamed')
  const legacy = legacyPath && lstatSync(legacyPath, { throwIfNoEntry: false })?.isDirectory()
    && readJson(path.join(legacyPath, 'package.json'))?.name === previousName
    ? legacyPath : null
  const replacing = existsNoFollow(target)
  // A backup also carries the old marker if installation was interrupted after the rename.
  const prior = replacing ? target : legacy || (backupPath && existsNoFollow(backupPath) ? backupPath : null)
  const installed = prior && readJson(path.join(prior, 'package.json'))
  const installedVersion = String(installed?.version ?? '').trim() || null
  const release = bundledPluginRelease(definition.folder, definition.packageName)

  // profile 侧还登记着同名包：让它做唯一来源，别放一份永远不会加载的副本（同一包两个来源会被跳过）。
  // 优先看这次算出来的 profile 清单；没有清单时才退回磁盘上的 node_modules。
  const registered = [definition.packageName, previousName].filter(Boolean).some(name => (
    profileDependencies && typeof profileDependencies === 'object'
      ? Object.hasOwn(profileDependencies, name)
      : Boolean(profileDir && (existsSync(path.join(profileDir, 'node_modules', name, 'package.json'))
        || ((definition.preserveExternalInstalls || name === previousName)
          && Object.hasOwn(readJson(path.join(profileDir, 'package.json'))?.dependencies || {}, name))))
  ))
  if (registered) {
    return { action: 'skipped', reason: 'profile 仍登记着同名插件包，保持单一来源', version: bundled.version, installedVersion, target, packageName: definition.packageName }
  }

  if (definition.preserveExternalInstalls || definition.packageName === 'dsh-tavern-pure-writer') {
    const other = otherInstallation(pluginsDir, definition)
    if (other) return { action: 'skipped', reason: '保留已有同名插件目录 ' + other, version: bundled.version, installedVersion, target, packageName: definition.packageName }
  }
  if (legacy && (existsNoFollow(path.join(legacy, '.git')) || existsNoFollow(path.join(legacy, '.dsh-card.json')))) {
    return { action: 'skipped', reason: '保留旧版插件的 Git 检出或人物卡安装', version: bundled.version, installedVersion, target, packageName: definition.packageName }
  }
  let recorded
  let installedRuntimeProblem
  if (replacing) {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isDirectory()) return { action: 'skipped', reason: '目标插件目录不是普通目录，保留现有内容', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    if (existsNoFollow(path.join(target, '.git'))) return { action: 'skipped', reason: '目标插件是 Git 检出，保留现有内容', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    if (installed?.name !== definition.packageName || !installedVersion) return { action: 'skipped', reason: '目标插件目录不是可识别的同名插件，保留现有内容', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    recorded = readJson(path.join(target, SOURCE_FILE))
    if (definition.preserveExternalInstalls && (recorded?.kind !== 'builtin' || existsNoFollow(path.join(target, '.dsh-card.json')))) {
      return { action: 'skipped', reason: '保留由用户或人物卡安装的同名插件', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    }
    const ownRelease = release && recorded?.kind === 'builtin' && (recorded.releaseRepo === release.owner + '/' + release.repo
      || (definition.preserveExternalInstalls && !recorded.releaseRepo))
    if (ownRelease) installedRuntimeProblem = runtimeProblem(target, definition,
      Array.isArray(recorded.runtimeImports) ? recorded.runtimeImports : [])
    if (ownRelease && comparePluginVersions(installedVersion, bundled.version) === 1
      && !bundledReleaseCompatibilityProblem(installed) && !installedRuntimeProblem) {
      return { action: 'skipped', reason: '保留已单独更新的兼容版本', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    }
    const defaultDisabledFast = definition.defaultDisabled ?? release?.defaultDisabled
    const restoreLoadDefaultFast = !defaultDisabledFast && recorded?.kind === 'builtin' && recorded.defaultDisabled === true
    if (!restoreLoadDefaultFast && !installedRuntimeProblem && recorded?.kind === 'builtin'
      && recorded.sourceStat && recorded.targetStat
      && comparePluginVersions(bundled.version, installedVersion || '') === 0) {
      const currentSourceStat = treeStatFingerprint(bundled.directory)
      const currentTargetStat = currentSourceStat && currentSourceStat === recorded.sourceStat
        ? treeStatFingerprint(target, target, TARGET_META_FILES)
        : null
      if (currentTargetStat && currentTargetStat === recorded.targetStat) {
        if (legacy) {
          mkdirSync(path.dirname(backupPath), { recursive: true })
          const backup = existsNoFollow(backupPath) ? path.join(mkdtempSync(backupPath + '-'), previousName) : backupPath
          renameSync(legacy, backup)
        }
        return { action: 'skipped', reason: '已装的插件与内置副本相同，保留现有内容', version: bundled.version, installedVersion, target, packageName: definition.packageName }
      }
    }
  }

  mkdirSync(pluginsDir, { recursive: true })
  const staging = mkdtempSync(path.join(pluginsDir, '.tavern-bundled-'))
  const retired = replacing ? path.join(pluginsDir, '.tavern-bundled-old-' + process.pid) : ''
  function retireLegacy() {
    if (!legacy) return null
    mkdirSync(path.dirname(backupPath), { recursive: true })
    const backup = existsNoFollow(backupPath)
      ? path.join(mkdtempSync(backupPath + '-'), previousName)
      : backupPath
    renameSync(legacy, backup)
    return backup
  }
  try {
    const files = copyTree(bundled.directory, staging)
    const staged = readJson(path.join(staging, 'package.json'))
    if (staged?.name !== definition.packageName || String(staged?.version ?? '').trim() !== bundled.version) throw new Error('内置插件复制后的包名或版本校验失败')
    const stagedProblem = runtimeProblem(staging, definition)
    if (stagedProblem) throw new Error('内置插件复制失败：' + stagedProblem)
    if (definition.packageName === 'dsh-tavern-STcontext') {
      const clientFile = path.join(staging, 'client.js')
      const client = readFileSync(clientFile, 'utf8')
      const adapted = moveStcontextSettingsToPluginManager(client)
      if (adapted !== client) writeFileSync(clientFile, adapted)
    }
    const digest = treeDigest(staging)
    // The old installer wrote an empty marker. The plugin manager records manual disables as JSON.
    const defaultDisabled = definition.defaultDisabled ?? release?.defaultDisabled
    const restoreLoadDefault = !defaultDisabled && recorded?.kind === 'builtin' && recorded.defaultDisabled === true
    const unchanged = replacing
      && !restoreLoadDefault
      && !installedRuntimeProblem
      && comparePluginVersions(bundled.version, installedVersion || '') === 0
      && String(recorded?.digest || '') === digest
      && (!release?.vendorManifest || runtimeFilesMatch(staging, target))
    if (unchanged) {
      retireLegacy()
      return { action: 'skipped', reason: '已装的插件与内置副本相同，保留现有内容', version: bundled.version, installedVersion, target, packageName: definition.packageName }
    }
    const sourceStat = treeStatFingerprint(bundled.directory)
    const targetStat = treeStatFingerprint(staging, staging, TARGET_META_FILES)
    writeFileSync(path.join(staging, SOURCE_FILE), JSON.stringify({
      kind: 'builtin', bundled: true, version: bundled.version, digest,
      ...(sourceStat && targetStat ? { sourceStat, targetStat } : {}),
      installedAt: new Date().toISOString(),
    }, null, 2) + '\n')
    const disabledFile = prior && path.join(prior, DISABLED_FILE)
    if (!prior && defaultDisabled) {
      writeFileSync(path.join(staging, DISABLED_FILE), JSON.stringify({ installedDisabled: true }) + '\n')
    } else if (disabledFile && existsNoFollow(disabledFile)) {
      const marker = lstatSync(disabledFile)
      if (marker.isFile() && (!restoreLoadDefault || marker.size > 0)) {
        copyFileSync(disabledFile, path.join(staging, DISABLED_FILE))
      }
    } else if (definition.packageName === 'dsh-tavern-memory-book' && prior && comparePluginVersions(installedVersion, '0.3.0') === -1
      && readJson(path.join(dataRoot, 'plugin-data', 'dsh-tavern-memory-book.json'))?.on === false) {
      writeFileSync(path.join(staging, DISABLED_FILE), JSON.stringify({ disabledAt: new Date().toISOString() }) + '\n')
    }
    const guardFile = replacing ? path.join(target, GUARD_FILE) : ''
    if (guardFile && existsNoFollow(guardFile) && resolveHostEntry(installed) === resolveHostEntry(staged)) {
      if (lstatSync(guardFile).isFile()) copyFileSync(guardFile, path.join(staging, GUARD_FILE))
    }
    if (replacing) {
      rmSync(retired, { recursive: true, force: true })
      renameSync(target, retired)
    }
    let legacyBackup
    try {
      legacyBackup = retireLegacy()
      renameSync(staging, target)
    } catch (error) {
      if (legacyBackup) renameSync(legacyBackup, legacy)
      if (replacing) renameSync(retired, target)
      throw error
    }
    if (replacing) rmSync(retired, { recursive: true, force: true })
    return {
      action: prior ? 'upgraded' : 'installed', reason: prior ? '已同步发行副本' : '首次安装',
      version: bundled.version, installedVersion, target, packageName: definition.packageName, files,
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function retireOne({ dataRoot, folder }) {
  const target = path.join(dataRoot, 'plugins', folder)
  if (!existsNoFollow(target)) return null
  const stat = lstatSync(target)
  if (stat.isSymbolicLink() || !stat.isDirectory()) return null
  if (existsNoFollow(path.join(target, '.git')) || existsNoFollow(path.join(target, '.dsh-card.json'))) return null
  const recorded = readJson(path.join(target, SOURCE_FILE))
  if (recorded?.kind !== 'builtin') return null
  const installed = readJson(path.join(target, 'package.json'))
  const installedVersion = String(installed?.version ?? '').trim() || null
  rmSync(target, { recursive: true, force: true })
  return {
    action: 'retired',
    reason: RETIRED_PLUGIN_REASONS[folder] || '已整合进酒馆，移除旧内置插件副本',
    version: null,
    installedVersion,
    target,
    packageName: folder,
  }
}

export function installBundledTavernPlugins({ sourceRoot, dataRoot, profileDir, profileDependencies, packageName, logger = console } = {}) {
  const results = []
  for (const definition of BUNDLED_TAVERN_PLUGINS) {
    if (packageName && definition.packageName !== packageName) continue
    try {
      results.push(installOne({ sourceRoot, dataRoot, profileDir, profileDependencies, definition }))
    } catch (error) {
      logger.warn?.('[Tavern 插件] 内置插件 ' + definition.packageName + ' 安装失败（不影响 Tavern 使用）：' + (error?.message || error))
      results.push({ action: 'failed', reason: String(error?.message || error), version: null, target: null, installedVersion: null, packageName: definition.packageName })
    }
  }
  for (const folder of RETIRED_BUNDLED_TAVERN_PLUGINS) {
    if (packageName && folder !== packageName) continue
    try {
      const retired = retireOne({ dataRoot, folder })
      if (retired) results.push(retired)
    } catch (error) {
      logger.warn?.('[Tavern 插件] 废弃内置插件 ' + folder + ' 清理失败（不影响 Tavern 使用）：' + (error?.message || error))
    }
  }
  return results
}
