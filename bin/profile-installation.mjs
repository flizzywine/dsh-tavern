import { preserveInstallationFonts } from './preserve-font-assets.mjs'
import { beginDesktopProfileInstallation, clearUninstalledInstallationRecord } from './desktop-profile-installation.mjs'
import { assertLauncherSlotAvailable, hasNextTavern, LAUNCHER_BUNDLE, launcherBundles } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'
import { assertDesktopStopped, importUserHome } from './import-user-home.mjs'
import { randomUUID } from 'node:crypto'
import installationState from './installation-state.cjs'
import { recordInstallationReceipt } from './installation-receipt.mjs'
import { assertRuntimeDependencies } from './runtime-dependencies.mjs'
import { canReuseProfileDependencies, profileDependencyFingerprint, writeProfileDependencyStamp } from './dependency-fingerprint.mjs'
import { createUpdateState } from './update-state.mjs'
import { recordUpdateDiagnostic } from './update-diagnostics.mjs'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { stopService } from './service-lifecycle.mjs'
import { installCliRuntime, migrateCliHome } from './cli-runtime.mjs'
import { adaptedDshVersion, minNodeVersion, extractDshVersion, assertCompatibleDshVersion, dshCompatibilityNotice, isKeepCliRuntime } from './dsh-compatibility.mjs'
import { assertStorageCompatibleWithRuntime, backupPre04Storages, defaultStoragePaths, isDsh04OrLater, isDshBelow04, isRestorePre04StorageEnabled } from './storage-compatibility.mjs'
import { patchThemeFontLimit } from './theme-font-limit.mjs'
import { patchChatAnswerStep } from './chat-answer-step-patch.mjs'
import { patchChatReasoningFold } from './chat-reasoning-fold-patch.mjs'
import { patchSettingsModelsEndpoints, SETTINGS_MODELS_PATCHED_VERSION } from './settings-models-endpoints-patch.mjs'
import { patchChatToolReplyStream } from './chat-tool-reply-stream-patch.mjs'
import { patchChatStreamBatch } from './chat-stream-batch-patch.mjs'
import { patchChatTurnUsageTiming } from './chat-turn-usage-timing-patch.mjs'
import { patchHideContinue } from './hide-continue-patch.mjs'
import { patchDeepSeekStreamOption } from './deepseek-stream-option-patch.mjs'
import { patchPiAiGoogleStopReason, patchPiAiGoogleToolMode, patchPiAiNonStream, patchPiAiOpenAIStore, patchPiAiRequestPayload } from './pi-ai-nonstream-patch.mjs'
import { patchPiAiVertexStream, resolveVertexProject } from './pi-ai-vertex-stream-patch.mjs'
import { patchWebViewportMeta } from './web-viewport-patch.mjs'
import { installPluginDependencies, resolveHostAnchor, resolveHostDependencies } from './plugin-dependencies.mjs'
import { installBundledSceneImagePlugin } from './bundled-scene-image-plugin.mjs'
import { installBundledTavernPlugins } from './bundled-tavern-plugins.mjs'
import { isAsarPath } from './desktop-host-paths.mjs'
import { repairDirectoryLinksSync } from './portable-fs.mjs'
import { migrateLegacyTavernData, resolveTavernDataRoot } from '../tavern-plugin/lib/domain/tavern-data.js'
import { ensureUserExtensions } from '../tavern-plugin/lib/domain/user-extensions.js'
import { beginProfileConfigurationUpdate, loadProfileManifest, mergeProfileManifest, prepareProfilePatch, prepareProfileWorkspace, syncProfileDependencyPatches } from './profile-configuration.mjs'
import { ensureSidebarDefaults } from './launcher-settings.mjs'
import { assertProfileBundlesLoad } from './profile-bundle-check.mjs'
import { nextUpdatePreparation } from './prepared-next-profile.mjs'
import { swap as swapApp, rollback as rollbackApp, commit as commitApp } from './staged-app-install.mjs'
import { INSTALL_HOSTS, SOURCE_ROOT, DSH_ROOT, BACKUP_ROOT, persistInstallationFile, LEGACY_DSH_ROOT, CLI_RUNTIME_ROOT, RUNTIME_HOST, argsBeforeOptionTerminator, PROFILE_DIR, LOG_DIR, SCRIPT_PATH, PROFILE, RELEASE_FILE, DEFAULT_COMMIT_URL, REQUIRED_SOURCE_FILES, findDshCommand, pinnedDesktopDsh, requireCommand, run, runInstallCommand, runInstallDsh } from './launcher-environment.mjs'

// Own installation transaction and legacy-source discovery. Desktop never installs a CLI shim.
export { extractDshVersion } from './dsh-compatibility.mjs'

export function parseInstallHost(args = []) {
  const options = argsBeforeOptionTerminator(args)
  if (args.length > options.length + 1) throw new Error(`无法识别的安装参数：${args[options.length + 1]}`)
  let host = RUNTIME_HOST
  for (let index = 0; index < options.length; index += 1) {
    const argument = options[index]
    if (argument === '--host') {
      host = options[index + 1]
      index += 1
    } else if (argument.startsWith('--host=')) {
      host = argument.slice('--host='.length)
    } else {
      throw new Error(`无法识别的安装参数：${argument}`)
    }
  }
  if (!INSTALL_HOSTS.has(host)) throw new Error(`不支持的安装宿主：${host || '空值'}`)
  return host
}

function verifySource() {
  for (const relativePath of REQUIRED_SOURCE_FILES) {
    const absolutePath = path.join(SOURCE_ROOT, relativePath)
    if (!existsSync(absolutePath)) {
      throw new Error(`安装源不完整，缺少：${absolutePath}`)
    }
  }
}

export function prepareProfileConfiguration(host, dshVersion, { sourceRoot = SOURCE_ROOT, profileDir = PROFILE_DIR, dshHome = DSH_ROOT } = {}) {
  const source = JSON.parse(readFileSync(path.join(sourceRoot, 'package.json'), 'utf8'))
  let current = loadProfileManifest({ profileDir })
  const desktop = host === 'desktop' || host === 'next'
  const legacyNext = desktop && hasNextTavern(dshHome)
  if (desktop && current.dsh?.profile?.bundles?.includes('dsh-tavern-bundle') && !legacyNext) {
    throw new Error('无法核对现有 NEXT 酒馆包的来源，请先检查 tavern Profile。')
  }
  if (current.name && current.name !== 'dsh-profile-tavern' && !legacyNext && !(host === 'desktop' && current.name === 'dsh-profile-desktop')) {
    throw new Error(`目标 profile 已属于其他项目：${current.name}`)
  }

  const pluginPath = path.join(sourceRoot, 'tavern-plugin')
  const manifest = mergeProfileManifest({
    source,
    current,
    previousLaunchers: [
      ...launcherBundles(current, profileDir, 'desktop'),
      ...launcherBundles(current, profileDir, 'next'),
      ...(legacyNext ? ['dsh-tavern-bundle'] : []),
    ],
    pluginPath,
    dataRoot: resolveTavernDataRoot({ dshHome }),
    host,
    dshVersion,
  })
  let patchText = prepareProfilePatch({
    profileDir,
    templateText: readFileSync(path.join(sourceRoot, 'cordis.patch.yml'), 'utf8'),
    legacyManagedText: readFileSync(path.join(sourceRoot, 'config', 'legacy-profile-patch-v0.6.yml'), 'utf8'),
    host,
    profileConfigurationVersion: current.dshTavern && current.dshTavern.profileConfigurationVersion,
  })
  // Android's native package also installs with --host cli and owns its update UI.
  if (desktop || (host === 'cli' && process.env.DSH_TAVERN_MOBILE_LAYOUT !== '1')) {
    assertLauncherSlotAvailable(current, profileDir, { replaceNext: desktop })
    if (desktop) manifest.dshTavern.officialDesktop = true
    manifest.dshTavern.profileBridge = true
    if (!manifest.dsh.profile.bundles.includes(LAUNCHER_BUNDLE)) manifest.dsh.profile.bundles.push(LAUNCHER_BUNDLE)
    manifest.dependencies[LAUNCHER_BUNDLE] = `link:${path.join(pluginPath, 'packages/dsh-tavern').replaceAll(path.sep, '/')}`
    manifest.dshTavern.managedBundles.push(LAUNCHER_BUNDLE)
    manifest.dshTavern.managedDependencies.push(LAUNCHER_BUNDLE)
  }
  return { manifest, patchText }
}

export function renderWindowsLauncher(scriptPath) {
  // cmd.exe may decode batch files with an OEM code page. Keep path data ASCII,
  // then decode inside Node without changing cwd or relying on a fixed layout.
  const encoded = Buffer.from(scriptPath, 'utf8').toString('base64')
  const bootstrap = `const p=Buffer.from('${encoded}','base64').toString('utf8');process.argv.splice(1,0,p);import(require('node:url').pathToFileURL(p).href).catch(e=>{console.error(e.message);process.exitCode=1})`
  return `@echo off\r\nnode -e "${bootstrap}" -- %*\r\n`
}

function pathEntries() {
  return (process.env.PATH || '').split(path.delimiter).map((entry) => path.resolve(entry).toLowerCase())
}

function pathExistsNoFollow(targetPath) {
  try {
    lstatSync(targetPath)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

function installCommand() {
  if (process.platform === 'win32') {
    let binDir = process.env.DSH_TAVERN_BIN_DIR || process.env.PNPM_HOME
    if (!binDir) {
      try {
        binDir = run('pnpm', ['bin', '--global'], { capture: true })
      } catch {
        binDir = path.join(process.env.LOCALAPPDATA || os.homedir(), 'pnpm')
      }
    }
    mkdirSync(binDir, { recursive: true })
    const commandPath = path.join(binDir, 'dsh-tavern.cmd')
    if (pathExistsNoFollow(commandPath)) {
      if (readFileSync(commandPath, 'utf8') === renderWindowsLauncher(SCRIPT_PATH)) return
      const backupPath = `${commandPath}.backup.${timestamp()}`
      renameSync(commandPath, backupPath)
      console.log(`已备份原命令：${backupPath}`)
    }
    writeFileSync(commandPath, renderWindowsLauncher(SCRIPT_PATH), 'utf8')
    console.log(`已安装命令：${commandPath}`)
    if (!pathEntries().includes(path.resolve(binDir).toLowerCase())) {
      console.log(`提示：请把 ${binDir} 加入 PATH，然后重新打开 PowerShell。`)
    }
    return
  }

  const binDir = process.env.DSH_TAVERN_BIN_DIR || path.join(os.homedir(), '.local', 'bin')
  const commandPath = path.join(binDir, 'dsh-tavern')
  mkdirSync(binDir, { recursive: true })

  if (pathExistsNoFollow(commandPath)) {
    try {
      if (readlinkSync(commandPath) === SCRIPT_PATH) return
    } catch {
      // Existing regular file, handled by the backup below.
    }
    const backupPath = `${commandPath}.backup.${timestamp()}`
    renameSync(commandPath, backupPath)
    console.log(`已备份原命令：${backupPath}`)
  }
  symlinkSync(SCRIPT_PATH, commandPath)
  console.log(`已安装命令：${commandPath}`)
  if (!pathEntries().includes(path.resolve(binDir).toLowerCase())) {
    console.log(`提示：请把 ${binDir} 加入 PATH，然后重新打开终端。`)
  }
}

function timestamp() {
  const date = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function installedCommandSource() {
  if (process.platform === 'win32') return null
  const commandPath = path.join(process.env.DSH_TAVERN_BIN_DIR || path.join(os.homedir(), '.local', 'bin'), 'dsh-tavern')
  try {
    const target = readlinkSync(commandPath)
    const script = path.resolve(path.dirname(commandPath), target)
    return path.resolve(path.dirname(script), '..')
  } catch {
    return null
  }
}

function existingProfileSource(profileDir = PROFILE_DIR) {
  const manifest = path.join(profileDir, 'package.json')
  if (!existsSync(manifest)) return null
  try {
    const source = JSON.parse(readFileSync(manifest, 'utf8'))?.dshTavern?.source
    return typeof source === 'string' && source !== '' ? path.resolve(source) : null
  } catch {
    return null
  }
}

function legacyDataRoots() {
  const roots = []
  const seen = new Set()
  function add(candidate, explicitData = false) {
    if (typeof candidate !== 'string' || candidate === '') return
    const data = path.resolve(explicitData ? candidate : path.join(candidate, 'data'))
    if (seen.has(data) || !existsSync(data)) return
    seen.add(data)
    roots.push({ path: data, label: path.basename(path.dirname(data)) })
  }
  add(installedCommandSource())
  add(existingProfileSource())
  add(existingProfileSource(path.join(DSH_ROOT, 'profiles', 'tavern')))
  add(SOURCE_ROOT)
  for (const candidate of (process.env.DSH_TAVERN_LEGACY_DATA || '').split(path.delimiter)) add(candidate, true)
  return roots
}

export async function recordInstalledRelease(options = {}) {
  const sourceRoot = path.resolve(options.sourceRoot || SOURCE_ROOT)
  const dshRoot = path.resolve(options.dshRoot || DSH_ROOT)
  if (existsSync(path.join(sourceRoot, '.git'))) return { source: 'git', commit: '' }
  const releasePath = path.join(sourceRoot, RELEASE_FILE)
  if (existsSync(releasePath)) return JSON.parse(readFileSync(releasePath, 'utf8').replace(/^\uFEFF/, ''))
  let commit = String(options.targetCommit || process.env.DSH_TAVERN_TARGET_COMMIT || '')
  if (!/^[0-9a-f]{40}$/i.test(commit)) {
    const fetchHead = path.join(dshRoot, 'source-cache', 'dsh-tavern.git', 'FETCH_HEAD')
    if (existsSync(fetchHead)) commit = readFileSync(fetchHead, 'utf8').match(/^[0-9a-f]{40}/i)?.[0] || ''
  }
  if (!/^[0-9a-f]{40}$/i.test(commit)) {
    // 源码里自带的运行清单就记着这次安装对应的提交号；手机/内网常常连不上
    // GitHub，先本地取，能在没有网络时也留下安装记录（否则“检查更新”会一直
    // 报“无法确认当前构建或提交先后”）。
    try {
      const metadata = JSON.parse(readFileSync(path.join(sourceRoot, 'dsh-tavern-runtime.json'), 'utf8').replace(/^\uFEFF/, ''))
      const revision = String(metadata?.revision || '')
      if (/^[0-9a-f]{40}$/i.test(revision)) commit = revision
    } catch { /* 清单缺失或损坏时继续走网络 */ }
  }
  if (!/^[0-9a-f]{40}$/i.test(commit)) {
    const request = options.request || fetch
    const response = await request(options.commitUrl || process.env.DSH_TAVERN_COMMIT_URL || DEFAULT_COMMIT_URL, {
      cache: 'no-store', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(`GitHub commit HTTP ${response.status}`)
    commit = String((await response.json())?.sha || '')
  }
  if (!/^[0-9a-f]{40}$/i.test(commit)) throw new Error('GitHub 返回的提交号无效')
  const release = { commit, installedAt: new Date().toISOString() }
  const temporary = `${releasePath}.tmp-${process.pid}`
  writeFileSync(temporary, `${JSON.stringify(release, null, 2)}\n`, 'utf8')
  renameSync(temporary, releasePath)
  return release
}

export function guardProfileStorageForDshVersion({
  dshHome = DSH_ROOT,
  profile = PROFILE,
  dshVersion,
  fromVersion = '',
  restorePre04Backup = isRestorePre04StorageEnabled(),
  logger = console,
} = {}) {
  const { storagesRoot, backupRoot } = defaultStoragePaths(dshHome, profile)
  if (isDsh04OrLater(dshVersion)) {
    const normalizedFrom = isDshBelow04(fromVersion) ? String(fromVersion).trim() : ''
    const backup = backupPre04Storages({
      storagesRoot,
      backupRoot,
      fromVersion: normalizedFrom,
      toVersion: dshVersion,
    })
    if (backup.backedUp) {
      logger.log?.(`已自动备份升级前的存储域（v2 → DSH ${dshVersion}）：${backup.backupDir}`)
    }
    return { action: backup.backedUp ? 'backed-up' : (backup.reused ? 'backup-reused' : 'noop'), backup }
  }
  if (isDshBelow04(dshVersion)) {
    const check = assertStorageCompatibleWithRuntime({
      storagesRoot,
      backupRoot,
      targetVersion: dshVersion,
      restorePre04Backup: Boolean(restorePre04Backup),
    })
    if (check.restored) {
      logger.log?.(`已归档 v3 存储至 ${check.archivedV3Dir}，并从备份 ${check.restoredFromBackupDir} 恢复 v2 存储以兼容 DSH ${dshVersion}。`)
    }
    return { action: check.restored ? 'restored' : 'compatible', check }
  }
  return { action: 'skipped' }
}

export async function installProfile(host = RUNTIME_HOST, { guiRoot, restorePre04Backup = isRestorePre04StorageEnabled() } = {}) {
  const nextApp = host === 'next' && process.env.DSH_TAVERN_PREPARE_NEXT_APP
  const prepared = nextApp ? nextUpdatePreparation({
    app: nextApp, sourceRoot: SOURCE_ROOT, home: DSH_ROOT, profileDir: PROFILE_DIR, gate: process.env.DSH_TAVERN_PUBLISH_GATE,
  }) : null
  if (host === 'next') {
    for (const directory of [DSH_ROOT, path.dirname(PROFILE_DIR), PROFILE_DIR]) {
      if (pathExistsNoFollow(directory) && !lstatSync(directory).isDirectory()) throw new Error(`Next 需要真实的 Profile 目录：${directory}`)
    }
    const desktop = path.join(DSH_ROOT, 'profiles', 'desktop')
    if (pathExistsNoFollow(desktop) && !lstatSync(desktop).isDirectory()) {
      throw new Error('NEXT 需要真实的 desktop 目录。请先在官方桌面切回原版 DSH，再安装酒馆。')
    }
    if (!prepared) assertDesktopStopped([DSH_ROOT], { requireGuiClosed: true, guiRoot })
  }
  const attemptId = process.env.DSH_TAVERN_INSTALL_ATTEMPT || randomUUID()
  const lease = installationState.acquireInstallation({ dshHome: DSH_ROOT, sourceRoot: SOURCE_ROOT, host, attemptId })
  let safeToRelease = true
  const state = createUpdateState(path.join(resolveTavernDataRoot({ dshHome: DSH_ROOT }), 'update-status.json'), DSH_ROOT)
  async function stage(name, operation) {
    lease.update({ stage: name, progressAt: Date.now() })
    recordUpdateDiagnostic(resolveTavernDataRoot({ dshHome: DSH_ROOT }), { event: 'installer.stage.started', attemptId, step: name })
    try {
      const result = await operation()
      recordUpdateDiagnostic(resolveTavernDataRoot({ dshHome: DSH_ROOT }), { event: 'installer.stage.succeeded', attemptId, step: name })
      return result
    } catch (error) {
      recordUpdateDiagnostic(resolveTavernDataRoot({ dshHome: DSH_ROOT }), { event: 'installer.stage.failed', attemptId, step: name, error: String(error.message || error) })
      throw error
    }
  }
  const supervisedOptions = () => ({ processDirectory: path.join(lease.lockDir, 'processes', randomUUID()) })
  const runInstall = (command, args, options = {}) => stage(options.label || command, () => runInstallCommand(command, args, { ...options, ...supervisedOptions() }))
  const runDsh = (command, args, options = {}) => stage(args.includes('--dump-config') ? '验证 Tavern 配置' : '读取 DSH 版本', () => runInstallDsh(command, args, { ...options, ...supervisedOptions() }))
  try {
    const receipt = await installProfileOwned(host, { attemptId, runInstall, runDsh, guiRoot, prepared, restorePre04Backup })
    // A manual local install is authoritative only after the same complete
    // validation/finalization path succeeds. Nested installs leave final status
    // to their updater, which still has to verify the bootstrap outcome.
    if (lease.created) await state.write({ phase: 'completed', host, attemptId, completedAt: receipt.verifiedAt, requiresRestart: host === 'desktop' || host === 'next' }, { attemptId })
  } catch (error) {
    if (error.unsafeToRetry) { safeToRelease = false; lease.retain(String(error.message || error)) }
    if (lease.created) await state.write({ phase: safeToRelease ? 'failed' : 'blocked', host, attemptId, failedAt: Date.now(), repairSince: Date.now(), repairRequired: true, error: String(error.message || error) }, { attemptId })
    throw error
  } finally { if (safeToRelease) lease.release() }
}

async function installProfileOwned(host, { attemptId, runInstall, runDsh, guiRoot, prepared, restorePre04Backup }) {
  const publishGate = host === 'desktop' && process.env.DSH_TAVERN_LATE_PUBLISH === '1' ? process.env.DSH_TAVERN_PUBLISH_GATE : undefined
  const installInactive = Boolean(publishGate && process.env.DSH_TAVERN_INSTALL_INACTIVE === '1')
  const preparingForPid = publishGate ? Number(process.env.DSH_TAVERN_PREPARING_DESKTOP_PID) : undefined
  if (publishGate && (!Number.isInteger(preparingForPid) || preparingForPid <= 1)) throw Error('缺少正在准备安装的桌面进程。')
  requireCommand('node', `请安装 Node.js ${minNodeVersion} 或更高版本`)
  if (host === 'cli' && !isKeepCliRuntime()) assertCompatibleDshVersion(adaptedDshVersion, host)
  requireCommand('pnpm', '请运行 npm install -g pnpm')
  verifySource()
  if (existsSync(path.join(LOG_DIR, 'tavern.pid.json'))) {
    if (host === 'cli') await stopService()
    else if (host === 'desktop' || host === 'next') {
      try { await stopService({ onlyRecorded: true }) } catch (error) {
        console.warn(`停止已有独立酒馆服务失败（继续安装）：${error?.message || error}`)
      }
    }
  }
  if (host === 'cli' && migrateCliHome({ source: LEGACY_DSH_ROOT, target: DSH_ROOT })) {
    console.log(`已复制旧 CLI 配置与游戏数据到 ${DSH_ROOT}；原数据保持不变。`)
  }
  const runtime = host === 'cli' ? await installCliRuntime({ root: CLI_RUNTIME_ROOT, run: runInstall }) : null
  if (runtime?.reused) console.log('已复用版本匹配且可启动的独立 DSH，无需重新下载。')
  let bridge
  let appSwapped = false, published = false
  const profileDir = prepared?.directory ?? PROFILE_DIR
  const publishedSource = prepared?.app ?? SOURCE_ROOT
  try {
    const dsh = runtime?.command || pinnedDesktopDsh(host)?.bootstrap || findDshCommand(host)
    const dshVersion = extractDshVersion(await runDsh(dsh, ['--version'], { capture: true, host, timeoutMs: 30_000 }))
    assertCompatibleDshVersion(dshVersion, host)
    console.log(dshCompatibilityNotice(dshVersion, host))

    if (host === 'desktop' && process.env.DSH_TAVERN_IMPORT_HOME) {
      const imported = importUserHome({ source: process.env.DSH_TAVERN_IMPORT_HOME, target: DSH_ROOT })
      console.log(`${imported.alreadyImported ? '已继承过该目录，保留当前进度' : '旧目录数据继承完成'}；双方备份：${imported.backup}`)
    }
    let previousInstalledDshVersion = ''
    try {
      previousInstalledDshVersion = String(loadProfileManifest({ profileDir: PROFILE_DIR })?.dshTavern?.dshVersion || '')
    } catch {}
    guardProfileStorageForDshVersion({
      dshHome: DSH_ROOT,
      profile: PROFILE,
      dshVersion,
      fromVersion: previousInstalledDshVersion,
      restorePre04Backup,
    })
    // DSH_TAVERN_UNIFIED_DESKTOP: both desktop hosts publish the same profile and launcher.
    if (host === 'desktop' || host === 'next') {
      const launcherGate = host === 'next' && process.env.DSH_TAVERN_LAUNCHER_INSTALL === '1' ? process.env.DSH_TAVERN_PUBLISH_GATE : undefined
      const checkStopped = prepared ? allowedPid => assertDesktopStopped([DSH_ROOT], { requireGuiClosed: true, guiRoot, preparingForPid: allowedPid,
        nextUpdate: { app: prepared.app, profile: PROFILE_DIR, original: path.join(DSH_ROOT, 'profiles', 'desktop') } }) : undefined
      bridge = beginDesktopProfileInstallation({ home: DSH_ROOT, sourceRoot: SOURCE_ROOT, host, guiRoot,
        preparingForPid: prepared?.desktopPid ?? preparingForPid, launcherGate, prepareNext: Boolean(prepared), checkStopped })
      if (bridge) console.log(`${bridge.refreshOnly ? '原版切换组件备份' : 'Profile 完整备份'}：${bridge.backup}`)
    }
    prepared?.initialize()
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(LOG_DIR, { recursive: true })
    const dataRoot = resolveTavernDataRoot({ dshHome: DSH_ROOT })
    const migration = await migrateLegacyTavernData({
      targetRoot: dataRoot,
      backupRoot: path.join(BACKUP_ROOT, 'dsh-tavern-data-upgrade'),
      legacyRoots: legacyDataRoots(),
    })
    for (const directory of ['cards', 'chats', 'scripts', 'sources', 'skills', 'diffs']) {
      mkdirSync(path.join(dataRoot, directory), { recursive: true })
    }
    await preserveInstallationFonts(SOURCE_ROOT, { dataRoot, androidBackups: host === 'android' })
    await ensureUserExtensions(dataRoot)
    if (migration.migratedSources > 0) console.log(`已迁移 ${migration.migratedSources} 处旧数据；冲突保留 ${migration.conflicts} 个。`)

    const hostDependencies = await installPluginDependencies({ pluginDirectory: path.join(SOURCE_ROOT, 'tavern-plugin'), dsh, host, run: runInstall })
    for (const dependency of hostDependencies) console.log(`复用当前 DSH 依赖：${dependency.name} ${dependency.version}`)

    // 安装内置固定版本的剧情生图插件：只读发行包里随附的副本，全程不联网、不拉 latest。
    // 已装同一插件的旧版时就地升级代码、保留数据；更新的版本、别的来源和残缺目录不动。
    // 失败不阻断 Tavern 安装 —— 插件装不上只是少了接管方，Tavern 本身照常可用。
    try {
      const bundledPlugin = installBundledSceneImagePlugin({ sourceRoot: SOURCE_ROOT, dataRoot, profileDir: PROFILE_DIR })
      if (bundledPlugin.action === 'installed') console.log(`已内置剧情生图插件 ${bundledPlugin.version}：${bundledPlugin.target}`)
      else if (bundledPlugin.action === 'upgraded') {
        const detail = bundledPlugin.installedVersion && bundledPlugin.installedVersion !== bundledPlugin.version
          ? `从 ${bundledPlugin.installedVersion} 升级到 ${bundledPlugin.version}`
          : `已同步最新副本（${bundledPlugin.version}）`
        console.log(`已同步剧情生图插件：${detail}：${bundledPlugin.target}`)
      }
      else console.log(`内置剧情生图插件：${bundledPlugin.reason || bundledPlugin.action}`)
      if (bundledPlugin.hint) console.warn('[Tavern 插件] ' + bundledPlugin.hint)
    } catch (error) {
      console.warn('[Tavern 插件] 内置剧情生图插件安装失败（不影响 Tavern 使用）：' + (error?.message || error))
    }
    const configuration = prepareProfileConfiguration(host, dshVersion)
    prepared?.prepareManifest(configuration.manifest)

    // 带「酒馆插件」身份的内置插件（剧情罗盘）装进 plugins/ 目录：插件页据此列出、可停用，也随酒馆
    // 更新。判定「profile 里还有同名包」用刚算出来的清单，而不是磁盘上的 node_modules —— 从旧版本升上来时
    // 依赖是这次 pnpm install 才摘掉的，看磁盘会永远让位、插件永远装不上。
    for (const bundled of installBundledTavernPlugins({
      sourceRoot: SOURCE_ROOT, dataRoot, profileDependencies: configuration.manifest.dependencies || {},
    })) {
      if (bundled.action === 'installed') console.log(`已内置插件 ${bundled.packageName} ${bundled.version}：${bundled.target}`)
      else if (bundled.action === 'upgraded') console.log(`已把内置插件 ${bundled.packageName} 从 ${bundled.installedVersion} 更新到 ${bundled.version}`)
      else console.log('内置插件 ' + bundled.packageName + '：' + (bundled.reason || bundled.action))
    }
    const transaction = await beginProfileConfigurationUpdate({
      profileDir,
      manifest: configuration.manifest,
      patchText: configuration.patchText,
    })
    for (const backup of Object.values(transaction.backups)) {
      if (backup !== null) console.log(`已备份原配置：${backup}`)
    }
    try {
      const workspaceText = prepareProfileWorkspace(readFileSync(path.join(SOURCE_ROOT, 'pnpm-workspace.yaml'), 'utf8'), configuration.manifest)
      writeFileSync(path.join(profileDir, 'pnpm-workspace.yaml'), workspaceText)
      const patches = syncProfileDependencyPatches({ sourceRoot: SOURCE_ROOT, profileDir, workspaceText })
      // pnpm keeps an existing link whose target text matches, so untraversable Windows links
      // (they stop the desktop host at startup) must be replaced before it runs.
      const repairedLinks = []
      for (const directory of [profileDir, bridge?.refreshOnly || publishGate ? null : bridge?.desktopStage].filter(Boolean)) {
        for (const link of repairDirectoryLinksSync(path.join(directory, 'node_modules'))) {
          repairedLinks.push(link)
          console.log(`已修复无法访问的依赖链接：${link}`)
        }
      }
      const runPnpmWithFallback = async (args, { cwd, label }) => {
        try {
          await runInstall('pnpm', args, { cwd, label })
        } catch (error) {
          if (error.unsafeToRetry || process.env.DSH_TAVERN_NPM_REGISTRY) throw error
          const fallbackRegistry = 'https://registry.npmjs.org'
          console.warn(`默认镜像源安装依赖失败，正在切换官方源 ${fallbackRegistry} 重试：${error?.message || error}`)
          await runInstall('pnpm', args, {
            cwd, label: `${label}（官方源重试）`,
            env: { npm_config_registry: fallbackRegistry, pnpm_config_registry: fallbackRegistry },
          })
        }
      }
      // This generated profile changes dependencies and patch settings on upgrade.
      // Its previous lockfile is not the source repository's frozen lockfile, and may
      // reference transitive packages resolved with minimum-release-age=0 during install.
      const installProfileDeps = () => runPnpmWithFallback(
        ['install', '--no-frozen-lockfile', '--prefer-offline', '--config.minimum-release-age=0'],
        { cwd: profileDir, label: '安装 Profile 依赖' },
      )
      const profileReuse = !prepared && repairedLinks.length === 0
        ? canReuseProfileDependencies({ profileDir, manifest: configuration.manifest, workspaceText })
        : { ok: false, fingerprint: profileDependencyFingerprint({ manifest: configuration.manifest, workspaceText, profileDir }) }
      let skippedProfileInstall = false
      if (profileReuse.ok) {
        skippedProfileInstall = true
        console.log('已复用现有 Profile 依赖，跳过重复安装。')
      } else {
        await installProfileDeps()
      }
      const validateProfileAndStartup = async () => {
        if (host === 'desktop') await runInstall('node', [path.join(SOURCE_ROOT, 'bin', 'validate-desktop-profile.mjs')], { label: '验证桌面版配置', timeoutMs: 60_000 })
        else {
          await runDsh(dsh, ['--profile', PROFILE, '--dump-config'], { host, timeoutMs: 60_000,
            ...(prepared ? { env: { DSH_HOME: prepared.stageHome } } : {}) })
          // --dump-config passes even when DSH would skip a bundle at boot; the desktop validator already checks this.
          await assertProfileBundlesLoad({ dsh, host, profileDir, managedBundles: configuration.manifest.dshTavern.managedBundles })
        }
        // --dump-config never imports the plugin; a partial node_modules would only fail after restart.
        assertRuntimeDependencies(SOURCE_ROOT)
        if (host === 'desktop' || host === 'next') {
          await runInstall('node', [path.join(SOURCE_ROOT, 'bin', 'validate-desktop-startup.mjs'), profileDir, host], {
            label: '验证桌面酒馆启动', timeoutMs: 120_000,
          })
        }
      }
      try {
        await validateProfileAndStartup()
      } catch (error) {
        const reusedAppDeps = process.env.DSH_TAVERN_REUSED_APP_DEPS === '1'
        if (error.unsafeToRetry || (!skippedProfileInstall && !reusedAppDeps)) throw error
        console.warn(`复用本地依赖后验证未通过，正在自动补装依赖并重新验证：${error?.message || error}`)
        if (reusedAppDeps) {
          await runPnpmWithFallback(
            ['install', '--frozen-lockfile', '--prefer-offline', '--config.minimum-release-age=0'],
            { cwd: SOURCE_ROOT, label: '补装程序依赖' },
          )
        }
        if (skippedProfileInstall) {
          await installProfileDeps()
          skippedProfileInstall = false
        }
        await validateProfileAndStartup()
      }
      if (!prepared) writeProfileDependencyStamp(profileDir, profileReuse.fingerprint)
      ensureSidebarDefaults()
      const [theme] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-theme': null } })
      // 0.2.0-rc.2 适配：桌面把 dsh-client-ui-theme 打进 app.asar（只读归档），纯 Node 既读不到
      // 也改不了，字号补丁在 0.2.0 桌面上不可用。这里明确跳过并说明，而不是让
      // patchThemeFontLimit 抛错、被下面的 catch 捕获后 rollback 整个安装。
      if (isAsarPath(theme.directory)) console.log('0.2.0 桌面把 dsh-client-ui-theme 放在 app.asar 内（只读归档），字号上限补丁跳过；界面字号仍以宿主上限为准。')
      else {
        const patched = patchThemeFontLimit(theme.directory)
        if (patched === null) console.log('当前 DSH 的字号设置与补丁不符，已跳过；界面字号仍以宿主上限为准。')
        else if (patched) console.log('已将 DSH 原有字号上限放宽到 32px。')
      }
      const [chat, deepseek] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-chat': null, '@deepseek-ai/dsh-llm-deepseek': null } })
      // An asar host is read-only: the page applies the same patch when the chat view loads
      // (tavern-plugin/lib/domain/chat-answer-boot-patch.js). A mismatch is skipped, never rolled back.
      if (!isAsarPath(chat.directory)) {
        const patched = patchChatAnswerStep(chat.directory)
        if (patched === null) console.log('当前 DSH 的对话界面与回复步骤补丁不符，已跳过。')
        else if (patched) console.log('已修正 DSH 对话界面：整理过正文的回合不再被当作过程收起。')
        const folded = patchChatReasoningFold(chat.directory)
        if (folded === null) console.log('当前 DSH 的对话界面与思维链补丁不符，已跳过；思维链仍按宿主自己的展示规则。')
        else if (folded) console.log('已让 DSH 对话界面的思考行跟随流式展开，写完自动收起。')
        const toolStreamed = patchChatToolReplyStream(chat.directory)
        if (toolStreamed === null) console.log('当前 DSH 的对话界面与工具流式预览补丁不符，已跳过。')
        else if (toolStreamed) console.log('已启用 submit_story 工具调用期间的思维链与正文实时流式显示。')
        const turnTiming = patchChatTurnUsageTiming(chat.directory)
        if (turnTiming === null) console.log('当前 DSH 的对话界面与本轮用量计时补丁不符，已跳过。')
        else if (turnTiming) console.log('已为 DSH 本轮用量浮层加上总时长与首 token 延迟。')
      }
      // 会话流每个 chunk 都会走一次 store 更新；在慢设备上把连续的瞬态 chunk
      // 合并到一次提交，避免每个分片都触发一整轮 React 渲染和排版。
      try {
        const [sessionController] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-api-session-controller': null } })
        if (sessionController && !isAsarPath(sessionController.directory)) {
          const batched = patchChatStreamBatch(sessionController.directory)
          if (batched === null) console.log('当前 DSH 的会话流式分片合并补丁不符，已跳过。')
          else if (batched) console.log('已启用 DSH 会话流式分片合并，减少流式渲染提交。')
        }
      } catch (error) { console.log(`会话流式分片合并补丁没有打上：${error?.message ?? error}`) }
      // 「继续生成」是 dsh 0.2.2-rc.5 起的主按钮：上一轮以 429/超时等可续错误收尾、输入框
      // 又为空时它顶替发送键，点它会提交一条空的 retry 消息、重跑上一轮。酒馆不需要这个入口。
      try {
        const [conversation] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-conversation': null } })
        if (conversation && !isAsarPath(conversation.directory)) {
          const hidden = patchHideContinue(conversation.directory)
          if (hidden === null) console.log('当前 DSH 的输入框与「继续生成」补丁不符，已跳过；报错后仍可能显示该按钮。')
          else if (hidden) console.log('已隐藏 DSH 输入框报错后的「继续生成」按钮，发送键保持普通发送。')
        }
      } catch (error) { console.log(`「继续生成」补丁没有打上：${error?.message ?? error}`) }
      // An optional page addition: a host without this card (or with another shape) installs as before, and says so.
      try {
        const [models] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-settings-models': null } })
        const patched = isAsarPath(models.directory) ? null : patchSettingsModelsEndpoints(models.directory)
        if (patched === null) console.log(`当前 DSH 的「设置 › 模型」与最近网址补丁不符（补丁按 ${SETTINGS_MODELS_PATCHED_VERSION} 写），已跳过。`)
        else if (patched) console.log('已为 DSH「设置 › 模型」的 API 地址加上「最近用过的网址」。')
      } catch (error) { console.log(`「设置 › 模型」最近网址补丁没有打上：${error?.message ?? error}`) }      if (!isAsarPath(deepseek.directory)) {
        const patched = patchDeepSeekStreamOption(deepseek.directory)
        if (patched === null) console.log('当前 DSH 的 DeepSeek 适配器与流式设置补丁不符，已跳过；非流式仍在响应完成后一次性显示。')
        else if (patched) console.log('已为 DeepSeek 适配器启用流式/非流式请求切换。')
      }
      // 安卓 Chrome 默认只缩可视区（resizes-visual），键盘动画期间布局视口不动，页面只能等
      // visualViewport 的事件 —— 就是「输入法先弹、页面过一会才上移」。让浏览器把键盘算进
      // 窗口高度，页面按 100% 跟随就是同帧的。
      const viewport = patchWebViewportMeta(resolveHostAnchor({ dsh, host }))
      if (viewport === null) console.log('当前 DSH 的网页外壳与视口补丁不符，已跳过；安卓浏览器里键盘可能比页面先到。')
      else if (viewport) console.log('已让安卓浏览器把软键盘算进窗口高度：输入法弹出时页面与键盘同帧重排。')
      let piAi = null
      try {
        const [adapter] = resolveHostDependencies({ dsh, host, requiredExports: {
          '@deepseek-ai/dsh-llm-pi-ai': null,
        } })
        // pi-ai's package exports map has no CommonJS entry, so resolve it as a sibling
        // of the adapter instead of asking resolveHostDependencies for its main module.
        const sdkDirectory = [
          path.join(path.dirname(path.dirname(adapter.directory)), '@earendil-works', 'pi-ai'),
          path.join(adapter.directory, 'node_modules', '@earendil-works', 'pi-ai'),
        ].find(candidate => existsSync(path.join(candidate, 'package.json')))
        if (sdkDirectory) piAi = { adapter, sdkDirectory }
      } catch {}
      // pi-ai only needs this when an OpenAI-compatible provider is configured. Missing
      // packages are not an install failure; the common buffer remains the fallback.
      if (piAi && !isAsarPath(piAi.adapter.directory) && !isAsarPath(piAi.sdkDirectory)) {
        const patched = patchPiAiNonStream({ adapterDirectory: piAi.adapter.directory, sdkDirectory: piAi.sdkDirectory })
        if (patched === null) console.log('当前 DSH 的 pi-ai 适配器与非流式补丁不符，已跳过；非流式仍在响应完成后一次性显示。')
        else if (patched) console.log('已为 pi-ai 的 OpenAI 兼容模型启用上游非流式请求。')
        const payloadPatched = patchPiAiRequestPayload({ adapterDirectory: piAi.adapter.directory })
        if (payloadPatched === null) console.log('当前 DSH 的 pi-ai 适配器与请求体路由补丁不符，已跳过（NanoGPT 单选上游将自动降级使用 X-Provider 请求头）。')
        else if (payloadPatched) console.log('已为 pi-ai 适配器启用模型级上游提供商路由透传（llm-pi-ai/request-payload）。')
        const store = patchPiAiOpenAIStore({ sdkDirectory: piAi.sdkDirectory })
        if (store === null) console.log('当前 DSH 的 pi-ai 与 store 字段补丁不符，已跳过；OpenAI 兼容渠道可在 compat 里设 supportsStore: false。')
        else if (store) console.log('已让 pi-ai 的 OpenAI 兼容渠道只在声明支持时发送 store 字段。')
        const stopReason = patchPiAiGoogleStopReason({ sdkDirectory: piAi.sdkDirectory })
        if (stopReason === null) console.log('当前 DSH 的 pi-ai 与 Gemini 结束原因补丁不符，已跳过。')
        else if (stopReason) console.log('已让 pi-ai 把 Gemini 新增的结束原因当作普通报错。')
        const toolMode = patchPiAiGoogleToolMode({ sdkDirectory: piAi.sdkDirectory })
        if (toolMode === null) console.log('当前 DSH 的 pi-ai 与 Gemini 工具调用约束补丁不符，已跳过。')
        else if (toolMode) console.log('已让 pi-ai 对 Gemini 3 以上的工具调用默认按定义约束生成。')
      }
      if (piAi && !isAsarPath(piAi.sdkDirectory)) {
        // Gemini 3/4 answer only at `locations/global`, a resource path: the catalog can
        // carry it only with the project the profile's Vertex route already names.
        let profileText = ''
        try {
          profileText = readFileSync(path.join(PROFILE_DIR, 'cordis.patch.yml'), 'utf8')
        } catch {}
        const vertexProject = resolveVertexProject({ profileText })
        const vertexPatched = patchPiAiVertexStream({ sdkDirectory: piAi.sdkDirectory, project: vertexProject })
        if (vertexPatched === null) console.log('当前 DSH 的 pi-ai Vertex 适配器与流式工具调用补丁不符，已跳过。')
        else if (vertexPatched) console.log(vertexProject === null
          ? '已为 pi-ai Vertex 渠道启用工具调用流式参数与最新 Gemini 模型目录。'
          : `已为 pi-ai Vertex 渠道启用工具调用流式参数与最新 Gemini 模型目录（global 端点，project ${vertexProject}）。`)
        if (vertexPatched !== null && vertexProject === null) {
          console.log('pi-ai Vertex 目录未写入 global 端点：配置里没有可读的 project。Gemini 3/4 只在 locations/global 上线，请把 google-vertex 的 baseURL 设为 https://aiplatform.googleapis.com/v1/projects/<project>/locations/global，或设置 GOOGLE_CLOUD_PROJECT。')
        }
      }
      if (bridge) {
        // The ordinary installer publishes the bridge reversibly before validation.
        if (bridge.refreshOnly && !prepared) bridge.finish()
        await runInstall('node', [path.join(SOURCE_ROOT, 'bin', 'validate-desktop-profile.mjs'), bridge.desktopStage], { label: '验证原版 Desktop 切换入口', timeoutMs: 60_000 })
        if (prepared) {
          await recordInstalledRelease({ sourceRoot: SOURCE_ROOT })
          const profile = prepared.finalize(patches)
          if (existsSync(prepared.gate)) throw Error('NEXT 已退出，已取消配置切换。')
          writeFileSync(prepared.gate + '.progress', '新版已验证，重启后直接切换…')
          writeFileSync(prepared.gate + '.ready', '')
          const deadline = Date.now() + 15 * 60_000
          while (!existsSync(prepared.gate) && Date.now() < deadline) await delay(250)
          if (!existsSync(prepared.gate) || readFileSync(prepared.gate, 'utf8') !== 'publish') throw Error('未完成重启确认，已取消配置切换。')
          prepared.assertUnchanged()
          const { originalBridgeDeferred } = bridge.finish(profile, () => {
            swapApp(prepared.app, { nextBridge: bridge.bridgeUpdateId })
            appSwapped = true
          })
          if (originalBridgeDeferred) console.log('原版 DSH 正在使用独立的切换组件，留到原版空闲时更新。')
        }
        if (publishGate && !installInactive) {
          writeFileSync(publishGate + '.progress', '安装和验证完成，等待确认重启…')
          writeFileSync(publishGate + '.ready', '')
          const deadline = Date.now() + 15 * 60_000
          while (!existsSync(publishGate) && Date.now() < deadline) await delay(250)
          if (!existsSync(publishGate) || readFileSync(publishGate, 'utf8') !== 'publish') throw Error('未完成重启确认，已取消配置切换。')
        }
        if (!bridge.refreshOnly && !installInactive) bridge.finish()
      }
      transaction.commit()
    } catch (error) {
      if (!error.unsafeToRetry && !prepared) await transaction.rollback()
      throw error
    }
    if (host === 'cli') installCommand()
    try {
      if (!prepared) await recordInstalledRelease({ sourceRoot: publishedSource })
    } catch (error) {
      console.warn(`未能记录安装提交号，不影响本次安装：${String(error?.message || error)}`)
    }

    const markerPersisted = persistInstallationFile({ host, dshHome: DSH_ROOT,
      desktopExecutable: host === 'desktop' ? process.env.DSH_DESKTOP_APP_EXECUTABLE : undefined, sourceRoot: publishedSource })
    if (!markerPersisted) {
      console.log(`本次通过 DSH_TAVERN_CLI_HOME 安装到 ${DSH_ROOT}，保留源码目录原有的默认安装位置；后续运行请继续设置 DSH_TAVERN_CLI_HOME=${DSH_ROOT}。`)
    }
    runtime?.commit()
    const receipt = await recordInstallationReceipt({ sourceRoot: publishedSource, dshHome: DSH_ROOT, host, attemptId,
      bridgeUpdateId: bridge?.bridgeUpdateId, isolatedCli: !markerPersisted })
    bridge?.commit()
    published = true
    if (prepared) commitApp(prepared.app, { retainPrevious: true })
    if (!clearUninstalledInstallationRecord(DSH_ROOT)) console.warn('未能清除卸载标记：请检查 profile-bridge/installation.json；本次安装已完成。')
    console.log('DSH Tavern 已安装。')
    console.log(host === 'cli' ? `已安装独立 DSH ${dshVersion}：${CLI_RUNTIME_ROOT}；不使用全局 DSH。` : `已复用当前 DSH ${dshVersion} 的本地依赖；未升级或降级宿主。`)
    if (host === 'desktop') {
      console.log(`请重启官方桌面版 DeepSeek Harness，酒馆已安装到 ${path.basename(PROFILE_DIR)} 配置；原 Tavern 数据目录保持不变。`)
    } else if (host === 'next') {
      console.log('请在 DSH NEXT 的「设置 → 桌面设置 → Profile」选择 tavern。')
    } else if (host === 'android') {
      console.log('Android Tavern Profile 已配置。')
    } else {
      console.log('启动：dsh-tavern start')
    }
    if (host === 'cli' && process.platform === 'win32') {
      console.log('如果当前 PowerShell 尚未识别新命令，也可以在仓库目录运行：pnpm run start:tavern')
    }
    return receipt
  } catch (error) {
    if (!error.unsafeToRetry && !published) {
      bridge?.rollback()
      if (appSwapped) rollbackApp(prepared.app)
      runtime?.rollback()
    }
    throw error
  }
}
