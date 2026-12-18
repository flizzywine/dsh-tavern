import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readInstallerFailure, recordUpdateDiagnostic, readUpdateDiagnostics } from '../../bin/update-diagnostics.mjs'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { createUpdateState } from '../../bin/update-state.mjs'
import { verifyInstallationProcessesStopped } from '../../bin/installation-process.mjs'
import { readInstallationReceipt } from '../../bin/installation-receipt.mjs'
import { findStandaloneDesktopService } from '../../bin/desktop-update-preflight.mjs'
import installationState from '../../bin/installation-state.cjs'
import desktopRuntime from '../../bin/official-desktop-runtime.cjs'
import downloadModule from '../../bin/download.cjs'
import { appDependencyFingerprint, appDependencyFingerprintFromEntries } from '../../bin/dependency-fingerprint.mjs'
import { applySystemProxy, describeProxy, refreshSystemProxy, withoutAppliedSystemProxy } from '../../bin/system-proxy.mjs'
import { classifyDshVersion, compareDshVersions, dshRangeLabel, readHostCompatibility } from './domain/host-compatibility.js'

const { inspectOfflineArchive, compareVersions, normalizeUpdateSource, distPointerUrl, fetchDistPointer, pinnedManifestUrls } = downloadModule

const STATUS_FILE = 'update-status.json'
const UPDATE_CONFIG_FILE = 'update-config.json'
const CHECKED_MANIFEST_FILE = 'checked-manifest.json'
const RELEASE_FILE = '.dsh-tavern-release.json'
const UPDATE_SOURCES = new Set(['auto', 'github', 'cdn'])
const RUNNING_TIMEOUT_MS = 15 * 60 * 1000
// Matches the installation lock's stale-idle limit.
const ORPHAN_RECORD_MS = 60 * 60 * 1000
const COMPARE_URL = 'https://api.github.com/repos/flizzywine/dsh-tavern/compare'
const execFileAsync = promisify(execFile)
const UPDATE_CHECK_POLICY = 6
const BUSY_PHASES = new Set(['running', 'cancelling', 'blocked'])
const CDN_METADATA_URL = 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/dsh-tavern-runtime.json'
const JSDELIVR_HOSTS = ['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net']
const GITHUB_MANIFEST_URL = 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json'
const RUNTIME_FILES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml', 'install.ps1', 'install.sh'])
const RUNTIME_DIRECTORIES = ['android/', 'bin/', 'config/', 'presets/', 'tavern-plugin/', 'patches/']
const RUNTIME_COMPARE_BATCH_SIZE = 8

async function localCommitRelation(root, current, latest) {
  const ancestor = async (base, head) => {
    try {
      await execFileAsync('git', ['-C', root, 'merge-base', '--is-ancestor', base, head], { timeout: 3000, windowsHide: true })
      return true
    } catch (error) {
      if (error.code === 1) return false
      throw error
    }
  }
  try {
    if (await ancestor(current, latest)) return 'ahead'
    if (await ancestor(latest, current)) return 'behind'
    // Shallow repositories cannot prove divergence. Let GitHub resolve it.
  } catch { /* Git or either commit may be absent in an archive installation. */ }
  return null
}

function runtimePath(value) {
  const normalized = String(value || '').replace(/^\/+/, '').replaceAll('\\', '/')
  if (normalized === '' || normalized.includes('../') || path.posix.isAbsolute(normalized)) return ''
  return RUNTIME_FILES.has(normalized) || RUNTIME_DIRECTORIES.some((prefix) => normalized.startsWith(prefix)) ? normalized : ''
}

async function compareCdnRuntime(sourceRoot, metadata) {
  if (!/^[0-9a-f]{40}$/i.test(String(metadata?.revision || ''))) throw new Error('jsDelivr 运行清单缺少有效提交号')
  const files = Array.isArray(metadata?.files) ? metadata.files.map((file) => ({
    path: runtimePath(file?.path),
    hash: String(file?.sha256 || '').toLowerCase(),
    size: Number.isSafeInteger(file?.size) && file.size >= 0 ? file.size : null,
  })).filter((file) => file.path && /^[0-9a-f]{64}$/.test(file.hash)) : []
  if (files.length === 0) throw new Error('jsDelivr 未返回运行文件清单')
  files.sort((left, right) => left.path.localeCompare(right.path))
  let matches = true
  // Small bounded batches avoid thousands of serial open/read syscalls on Android
  // storage without opening the whole runtime tree at once.
  // Only the boolean is consumed; the first differing batch decides it.
  for (let offset = 0; matches && offset < files.length; offset += RUNTIME_COMPARE_BATCH_SIZE) {
    const batch = files.slice(offset, offset + RUNTIME_COMPARE_BATCH_SIZE)
    const localMatches = await Promise.all(batch.map(async file => {
      const target = path.join(sourceRoot, ...file.path.split('/'))
      try {
        if (file.size !== null && (await stat(target)).size !== file.size) return false
        return createHash('sha256').update(await readFile(target)).digest('hex') === file.hash
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        return false
      }
    }))
    if (localMatches.some(ok => !ok)) matches = false
  }
  const version = String(metadata?.version || '')
  const releaseSequence = Number(metadata?.releaseSequence)
  return {
    matches,
    revision: metadata.revision,
    version,
    releaseSequence: Number.isSafeInteger(releaseSequence) && releaseSequence > 0 ? releaseSequence : null,
    fileCount: files.length,
  }
}

async function readRuntimeMetadata(sourceRoot) {
  try {
    const metadata = JSON.parse(await readFile(path.join(sourceRoot, 'dsh-tavern-runtime.json'), 'utf8'))
    return await compareCdnRuntime(sourceRoot, metadata)
  } catch {
    return null
  }
}

async function readVerifiedRuntimeMetadata(sourceRoot) {
  const compared = await readRuntimeMetadata(sourceRoot)
  return compared?.matches ? compared : null
}

export function sanitizeUpdateError(value) {
  const message = String(value || '').trim()
  if (/PostQueuedCompletionStatus:\s*\(6\)/.test(message)) return '更新失败：Windows 安装子进程退出异常（PostQueuedCompletionStatus: 6，句柄无效）。请使用修复后的更新程序重试；原始详情见更新诊断日志。'
  const readable = message.split(/\r?\n/).filter(line => !line.includes('\uFFFD')).join('\n').trim()
  return readable || '更新失败，请查看更新诊断日志。'
}

function installHostOf(manifest) {
  const host = manifest?.dshTavern?.host
  return ['desktop', 'next', 'android'].includes(host) ? host : 'cli'
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

async function readRecordedCommit(sourceRoot, dshHome, comparedRuntime) {
  // loadLocalIdentity already compared the tree. Reuse that result when it was
  // not verified instead of hashing every runtime file a second time.
  const runtimeMetadata = comparedRuntime === undefined
    ? await readVerifiedRuntimeMetadata(sourceRoot)
    : comparedRuntime?.matches ? comparedRuntime : null
  if (runtimeMetadata) return runtimeMetadata.revision
  try {
    const content = await readFile(path.join(sourceRoot, RELEASE_FILE), 'utf8')
    const commit = String(JSON.parse(content.replace(/^\uFEFF/, ''))?.commit || '')
    if (/^[0-9a-f]{40}$/i.test(commit)) return commit
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  try {
    let gitRoot = path.join(sourceRoot, '.git')
    if ((await stat(gitRoot)).isFile()) {
      const target = (await readFile(gitRoot, 'utf8')).trim().match(/^gitdir:\s+(.+)$/)?.[1]
      if (!target) throw new Error('无法识别 Git 工作区元数据')
      gitRoot = path.resolve(sourceRoot, target)
    }
    const commonDir = await readFile(path.join(gitRoot, 'commondir'), 'utf8').catch(error => error?.code === 'ENOENT' ? '' : Promise.reject(error))
    const referenceRoot = commonDir.trim() ? path.resolve(gitRoot, commonDir.trim()) : gitRoot
    const head = (await readFile(path.join(gitRoot, 'HEAD'), 'utf8')).trim()
    if (/^[0-9a-f]{40}$/i.test(head)) return head
    const reference = head.match(/^ref:\s+(.+)$/)?.[1]
    if (reference) {
      try {
        const commit = (await readFile(path.join(referenceRoot, reference), 'utf8')).trim()
        if (/^[0-9a-f]{40}$/i.test(commit)) return commit
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      const packed = await readFile(path.join(referenceRoot, 'packed-refs'), 'utf8').catch((error) => error?.code === 'ENOENT' ? '' : Promise.reject(error))
      const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const commit = packed.match(new RegExp(`^([0-9a-f]{40}) ${escaped}$`, 'mi'))?.[1] || ''
      if (commit) return commit
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  try {
    const content = await readFile(path.join(dshHome, 'source-cache', 'dsh-tavern.git', 'FETCH_HEAD'), 'utf8')
    const commit = String(content.match(/^[0-9a-f]{40}/i)?.[0] || '')
    if (commit) return commit
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  // 压缩包/离线快照安装既没有 .git 也没有安装记录；源码里自带的运行清单仍然记着
  // 这次安装对应的提交号。清单没通过校验（例如安装后 regenerate 过文件）也用：
  // 它是本地唯一能说明「装的是哪一版」的线索，比让「检查更新」直接失败好。
  try {
    const metadata = JSON.parse(await readFile(path.join(sourceRoot, 'dsh-tavern-runtime.json'), 'utf8'))
    const revision = String(metadata?.revision || '')
    if (/^[0-9a-f]{40}$/i.test(revision)) return revision
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  return ''
}

export function createApplicationUpdater(options) {
  // A browser remount is not a Desktop restart. Keep the prompt until the host
  // process itself was started after the verified installation completed.
  const runtimeStartedAt = options.runtimeStartedAt ?? Date.now() - process.uptime() * 1000
  // 检查更新/下载都走 fetch：先把系统代理（WinINET / Android settings / GNOME）
  // 翻译成 HTTP(S)_PROXY 并切换全局 dispatcher，否则科学上网在进程里等于没开。
  const proxy = applySystemProxy()
  const dataRoot = path.resolve(options.dataRoot)
  const sourceRoot = path.resolve(options.sourceRoot)
  const dshHome = path.resolve(options.dshHome || path.join(dataRoot, '../../..'))
  const execPath = options.execPath || process.execPath
  const hostDependencyAnchor = options.hostDependencyAnchor || ''
  const platform = options.platform || process.platform
  const runtimeHost = options.runtimeHost || process.env.DSH_TAVERN_RUNTIME_HOST
    || (process.versions.electron && desktopRuntime.layout(process.execPath).name === 'dsh-desktop-next' ? 'next' : undefined)
  const profileManifest = path.join(dshHome, 'profiles', (runtimeHost || (process.versions.electron ? 'desktop' : 'cli')) === 'desktop' ? 'desktop' : 'tavern', 'package.json')
  const spawnProcess = options.spawnProcess || spawn
  const now = typeof options.now === 'function' ? options.now : Date.now
  const isProcessAlive = typeof options.isProcessAlive === 'function' ? options.isProcessAlive : processIsAlive
  const diagnosticContext = new AsyncLocalStorage()
  const record = (event, details = {}) => recordUpdateDiagnostic(dataRoot, { attemptId: diagnosticContext.getStore(), event, ...details })
  if (proxy?.source) record('proxy', { source: proxy.source, summary: proxy.summary ? proxy.summary.replace(/\/\/.*@/, '//') : undefined, note: describeProxy(proxy) })
  async function stage(name, operation) {
    const startedAt = now()
    record(name + '.started')
    try {
      const result = await operation()
      record(name + (['failed', 'check-failed'].includes(result?.phase) ? '.failed' : '.succeeded'), { durationMs: now() - startedAt })
      return result
    } catch (error) {
      record(name + '.failed', { durationMs: now() - startedAt, error: String(error?.message || error), errorName: error?.name, code: error?.code, cause: error?.cause ? { message: String(error.cause.message || error.cause), code: error.cause.code } : undefined })
      throw error
    }
  }
  async function diagnosticFetch(url, init, timeoutMs = 5000) {
    record('request', { url, timeoutMs })
    const startedAt = now()
    try {
      const response = await fetch(url, init)
      record('response', { url, status: response.status, durationMs: now() - startedAt })
      return response
    } catch (error) {
      record('request.failed', { url, durationMs: now() - startedAt, error: String(error?.message || error), code: error?.code,
        cause: error?.cause ? { message: String(error.cause.message || error.cause), code: error.cause.code } : undefined })
      throw error
    }
  }
  const updateConfigPath = path.join(dataRoot, UPDATE_CONFIG_FILE)
  function readConfiguredUpdateSource() {
    try {
      const saved = JSON.parse(readFileSync(updateConfigPath, 'utf8'))
      const value = String(saved?.updateSource || '').trim().toLowerCase()
      if (UPDATE_SOURCES.has(value)) return value
    } catch {}
    return ''
  }
  function resolveUpdateSource(override) {
    const explicit = String(override || '').trim().toLowerCase()
    if (UPDATE_SOURCES.has(explicit)) return explicit
    const configured = readConfiguredUpdateSource()
    if (configured) return configured
    return normalizeUpdateSource(options.updateSource ?? process.env.DSH_TAVERN_UPDATE_SOURCE)
  }
  function persistUpdateSource(source) {
    const normalized = String(source || '').trim().toLowerCase()
    if (!UPDATE_SOURCES.has(normalized)) throw new Error(`不支持的更新源：${source}（可选：auto、github、cdn）`)
    mkdirSync(dataRoot, { recursive: true })
    const temporary = `${updateConfigPath}.${process.pid}.${randomUUID()}.tmp`
    writeFileSync(temporary, `${JSON.stringify({ updateSource: normalized }, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, updateConfigPath)
    return normalized
  }
  const customManifestFetchers = Boolean(options.fetchGithubManifest || options.fetchCdnMetadata || options.githubMetadataUrl || options.cdnMetadataUrl || process.env.DSH_TAVERN_GITHUB_METADATA_URL || process.env.DSH_TAVERN_CDN_METADATA_URL)
  const fetchGithubManifest = options.fetchGithubManifest || async function (signal) {
    const timeout = AbortSignal.timeout(8000)
    const response = await diagnosticFetch(options.githubMetadataUrl || process.env.DSH_TAVERN_GITHUB_METADATA_URL || GITHUB_MANIFEST_URL, {
      cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }, 8000)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  }
  const fetchCdnMetadata = options.fetchCdnMetadata || async function (signal) {
    const primary = options.cdnMetadataUrl || process.env.DSH_TAVERN_CDN_METADATA_URL || CDN_METADATA_URL
    let urls = [primary]
    let usedPointer = false
    try {
      const parsed = new URL(primary)
      if (!options.cdnMetadataUrl && !process.env.DSH_TAVERN_CDN_METADATA_URL && parsed.hostname === JSDELIVR_HOSTS[0]) {
        const pointerEndpoint = options.distPointerUrl !== undefined ? options.distPointerUrl : distPointerUrl(primary)
        const pointer = pointerEndpoint ? await fetchDistPointer(pointerEndpoint, { fetch: (u, init) => diagnosticFetch(u, init, 2500), signal, timeoutMs: 2500 }) : null
        const pinned = pointer?.distCommit ? pinnedManifestUrls(primary, pointer.distCommit) : []
        if (pinned.length) usedPointer = true
        const branchNodes = JSDELIVR_HOSTS.map(host => { const each = new URL(parsed); each.hostname = host; return each.href })
        urls = [...pinned, ...branchNodes]
      }
    } catch {}
    const results = await Promise.allSettled(urls.map(async url => {
      const timeout = AbortSignal.timeout(8000)
      const response = await diagnosticFetch(url, {
        cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }, 8000)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const json = await response.json()
      if (!/^[0-9a-f]{40}$/i.test(String(json?.revision || ''))) throw new Error('jsDelivr 运行清单缺少有效提交号')
      return { json, pinned: usedPointer && !url.includes('@runtime-archive-') }
    }))
    const valid = results.filter(item => item.status === 'fulfilled').map(item => item.value)
    if (!valid.length) throw results[0]?.reason || new Error('jsDelivr 请求失败')
    const best = valid.reduce((newest, item) => (Number(item.json?.releaseSequence) || 0) > (Number(newest.json?.releaseSequence) || 0) ? item : newest)
    return Object.assign(best.json, best.pinned ? { __pinnedPointer: true } : {})
  }
  const compareCommits = options.compareCommits || async function (current, latest) {
    for (const root of [sourceRoot, path.join(dshHome, 'source-cache', 'dsh-tavern.git')]) {
      const relation = await localCommitRelation(root, current, latest)
      if (relation) return relation
    }
    const response = await diagnosticFetch(`${options.compareUrl || COMPARE_URL}/${current}...${latest}`, {
      cache: 'no-store', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(`无法确认提交先后（GitHub HTTP ${response.status}），请稍后重试`)
    const comparison = await response.json()
    if (String(comparison?.base_commit?.sha).toLowerCase() !== current) throw new Error('GitHub 提交比较返回的基准不符')
    return comparison.status
  }
  async function isNewerCommit(current, latest) {
    current = String(current || '').toLowerCase()
    latest = String(latest || '').toLowerCase()
    if (!/^[0-9a-f]{40}$/.test(current) || !/^[0-9a-f]{40}$/.test(latest)) throw new Error('无法确认当前构建或提交先后，请稍后重试或手动重新安装')
    if (current === latest) return false
    const relation = await stage('commit.compare', () => compareCommits(current, latest))
    if (relation === 'ahead') return true
    if (relation === 'behind' || relation === 'identical') return false
    throw new Error('无法确认远端是当前构建的后续更新（历史分叉或比较信息不完整），请稍后重试或手动重新安装')
  }
  const statusState = createUpdateState(path.join(dataRoot, STATUS_FILE), dshHome)
  const writeStatus = (value, guard) => statusState.write(value, guard)
  const loadLocalIdentity = typeof options.readLocalIdentity === 'function' ? options.readLocalIdentity : async function () {
    let local
    try {
      local = JSON.parse(await readFile(path.join(sourceRoot, 'package.json'), 'utf8'))
    } catch (error) {
      if (error?.code === 'ENOENT') return { currentVersion: 'unknown', currentCommit: '' }
      throw error
    }
    if (local.dshTavern?.distribution === 'plugin') {
      return { currentVersion: local.version, currentCommit: '', pluginManaged: true }
    }
    const runtimeMetadata = await readRuntimeMetadata(sourceRoot)
    const verified = runtimeMetadata?.matches ? runtimeMetadata : null
    return {
      currentVersion: String(local?.version || '') || 'unknown',
      currentCommit: verified?.revision || await readRecordedCommit(sourceRoot, dshHome, runtimeMetadata),
      ...(verified?.releaseSequence ? { currentReleaseSequence: verified.releaseSequence } : {}),
      // The manifest is published by a later commit, so a build installed before
      // its own publish carries the previous manifest. That sequence is still a
      // lower bound: any other published revision with a larger sequence is newer.
      ...(!verified && runtimeMetadata?.releaseSequence ? { releaseSequenceFloor: runtimeMetadata.releaseSequence } : {}),
    }
  }
  let identitySnapshot = null
  let identityLoad = null

  async function localIdentity(refresh = false) {
    if (!refresh && identitySnapshot !== null) return identitySnapshot
    if (identityLoad === null) {
      identityLoad = Promise.resolve().then(loadLocalIdentity).then(function (identity) {
        identitySnapshot = identity
        return identity
      }).finally(function () { identityLoad = null })
    }
    return await identityLoad
  }

  async function relationTo(identity, { revision: latest, releaseSequence: sequence }) {
    const { currentCommit, currentReleaseSequence, releaseSequenceFloor } = identity
    if (currentCommit.toLowerCase() === latest.toLowerCase()) return false
    if (sequence && currentReleaseSequence) return sequence > currentReleaseSequence
    try {
      return await isNewerCommit(currentCommit, latest)
    } catch (error) {
      if (sequence && releaseSequenceFloor) {
        record('commit.compare.sequence', { releaseSequenceFloor, latestSequence: sequence })
        // A floor only proves "newer"; an equal or lower sequence may be this very build.
        if (sequence > releaseSequenceFloor) return true
      }
      throw error
    }
  }

  let checkedManifest
  const checkedManifestPath = path.join(dataRoot, CHECKED_MANIFEST_FILE)
  function persistCheckedManifest(manifest) {
    checkedManifest = manifest
    if (!manifest || !/^[0-9a-f]{40}$/i.test(String(manifest.revision || ''))) return
    try {
      mkdirSync(dataRoot, { recursive: true })
      const temporary = `${checkedManifestPath}.${process.pid}.${randomUUID()}.tmp`
      writeFileSync(temporary, JSON.stringify(manifest), { mode: 0o600 })
      renameSync(temporary, checkedManifestPath)
    } catch { /* best-effort cache; in-memory copy still works */ }
  }
  function loadCheckedManifest(expectedCommit) {
    if (checkedManifest && checkedManifest.revision?.toLowerCase() === String(expectedCommit || '').toLowerCase()) return checkedManifest
    try {
      const saved = JSON.parse(readFileSync(checkedManifestPath, 'utf8'))
      if (saved && saved.revision?.toLowerCase() === String(expectedCommit || '').toLowerCase() && Array.isArray(saved.files) && saved.files.length > 0) {
        checkedManifest = saved
        return saved
      }
    } catch {}
    return null
  }
  async function versions(identity, updateSource = resolveUpdateSource()) {
    const { currentVersion, currentCommit } = identity
    if (currentVersion === 'unknown') throw new Error('无法确认当前构建，请手动重新安装')
    if (currentVersion === '') throw new Error('版本信息不完整')
    async function evaluateManifest(checkSource, manifest) {
      // Skip hashing all ~1,900 files a second time when localIdentity already verified
      // the local runtime manifest and remote points to the exact same revision.
      const alreadyVerifiedSame = Boolean(identity.currentReleaseSequence)
        && /^[0-9a-f]{40}$/i.test(String(manifest?.revision || ''))
        && String(manifest.revision).toLowerCase() === String(currentCommit || '').toLowerCase()
        && Array.isArray(manifest?.files) && manifest.files.length > 0
      const compared = alreadyVerifiedSame
        ? {
            matches: true,
            revision: manifest.revision,
            version: String(manifest?.version || ''),
            releaseSequence: Number.isSafeInteger(Number(manifest?.releaseSequence)) && Number(manifest?.releaseSequence) > 0 ? Number(manifest.releaseSequence) : null,
            fileCount: manifest.files.length,
          }
        : await compareCdnRuntime(sourceRoot, manifest)
      record('manifest.comparison', { ...identity, latestVersion: compared.version, latestCommit: compared.revision,
        latestReleaseSequence: compared.releaseSequence, matches: compared.matches, checkSource, updateSource })
      const updateAvailable = !compared.matches && await relationTo(identity, compared)
      const cleanManifest = manifest?.__pinnedPointer ? (({ __pinnedPointer, ...rest }) => rest)(manifest) : manifest
      persistCheckedManifest(cleanManifest)
      return {
        currentVersion, latestVersion: compared.version || 'unknown', currentCommit, latestCommit: compared.revision,
        ...(compared.releaseSequence ? { latestReleaseSequence: compared.releaseSequence } : {}),
        checkSource, updateAvailable,
      }
    }
    async function publishedVersion(checkSource, fetchManifest) {
      return evaluateManifest(checkSource, await fetchManifest())
    }
    if (updateSource === 'github') {
      try {
        return await publishedVersion('github-manifest', () => stage('github.manifest', fetchGithubManifest))
      } catch (githubError) {
        throw new Error(`GitHub 直连核实失败（${sanitizeUpdateError(githubError?.message || githubError)}）。请检查网络或代理设置，或在更新源中切换为「自动」或「CDN 加速」。`)
      }
    }
    if (updateSource === 'cdn') {
      try {
        const cdnManifest = await stage('cdn.manifest', fetchCdnMetadata)
        const published = await evaluateManifest(cdnManifest?.__pinnedPointer ? 'jsdelivr-pinned' : 'jsdelivr', cdnManifest)
        return cdnManifest?.__pinnedPointer
          ? published
          : { ...published, checkWarning: '已使用 jsDelivr 发布清单，可能有缓存延迟。' }
      } catch (cdnError) {
        throw new Error(`jsDelivr 运行清单检查失败（${sanitizeUpdateError(cdnError?.message || cdnError)}）。请检查网络或切换更新源。`)
      }
    }
    if (!customManifestFetchers) {
      // Query GitHub raw (short timeout) and all jsDelivr nodes concurrently so blocked
      // networks never sit through an 8s serial timeout before falling back to CDN.
      const cdnController = new AbortController()
      const githubPromise = stage('github.manifest', async () => {
        const response = await diagnosticFetch(GITHUB_MANIFEST_URL, { cache: 'no-store', signal: AbortSignal.timeout(4500) }, 4500)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.json()
      })
      const cdnPromise = stage('cdn.manifest', () => fetchCdnMetadata(cdnController.signal))
      // Prevent unhandled rejection if GitHub wins and aborts the CDN request.
      cdnPromise.catch(() => {})
      let githubError
      try {
        const githubManifest = await githubPromise
        cdnController.abort()
        return await evaluateManifest('github-manifest', githubManifest)
      } catch (error) {
        githubError = error
      }
      try {
        const cdnManifest = await cdnPromise
        const published = await evaluateManifest(cdnManifest?.__pinnedPointer ? 'jsdelivr-pinned' : 'jsdelivr', cdnManifest)
        return cdnManifest?.__pinnedPointer
          ? published
          : { ...published, checkWarning: '已使用 jsDelivr 发布清单，可能有缓存延迟。' }
      } catch (cdnError) {
        throw new Error('暂时无法确认已发布版本：GitHub 运行清单（' + sanitizeUpdateError(githubError?.message || githubError) + '）；jsDelivr 运行清单（' + sanitizeUpdateError(cdnError?.message || cdnError) + '）')
      }
    }
    let githubError
    try { return await publishedVersion('github-manifest', () => stage('github.manifest', fetchGithubManifest)) }
    catch (error) { githubError = error }
    try {
      const cdnManifest = await stage('cdn.manifest', fetchCdnMetadata)
      const published = await evaluateManifest(cdnManifest?.__pinnedPointer ? 'jsdelivr-pinned' : 'jsdelivr', cdnManifest)
      return cdnManifest?.__pinnedPointer
        ? published
        : { ...published, checkWarning: '已使用 jsDelivr 发布清单，可能有缓存延迟。' }
    } catch (cdnError) {
      throw new Error('暂时无法确认已发布版本：GitHub 运行清单（' + sanitizeUpdateError(githubError?.message || githubError) + '）；jsDelivr 运行清单（' + sanitizeUpdateError(cdnError?.message || cdnError) + '）')
    }
  }

  async function host() {
    if (runtimeHost === 'cli' || runtimeHost === 'desktop' || runtimeHost === 'next' || runtimeHost === 'android') return runtimeHost
    try {
      return installHostOf(JSON.parse(await readFile(profileManifest, 'utf8')))
    } catch (error) {
      if (error?.code === 'ENOENT') return process.versions.electron ? 'desktop' : 'cli'
      throw error
    }
  }

  async function statusWithIdentity(identity) {
    if (identity.pluginManaged) {
      return { ...identity, host: 'next', phase: 'package-managed' }
    }
    const saved = await statusState.read()
    const installHost = await host()
    const current = saved === undefined ? undefined : { ...saved, host: installHost }
    let owner = installationState.readInstallation(dshHome)
    const processDirectory = owner && path.join(owner.lockDir, 'processes')
    const supervisedAndroid = installHost === 'android' && owner?.supervised && existsSync(path.join(processDirectory, 'supervisor.json'))
    if (owner?.supervised && owner.pid > 0 && !isProcessAlive(owner.pid)) {
      const proof = await verifyInstallationProcessesStopped(processDirectory, supervisedAndroid ? { orphanedSupervisorPid: owner.pid } : {})
      if (proof.safe) {
        try {
          installationState.releaseStoppedInstallation({ dshHome, attemptId: owner.attemptId, generation: owner.generation, processesVerifiedStopped: true })
        } catch (error) {
          if (error.code === 'INSTALLATION_OWNERSHIP_LOST') return statusWithIdentity(identity)
          throw error
        }
        if (current?.phase === 'completed' && current.attemptId === owner.attemptId) return { ...current, ...identity }
        const interrupted = { phase: 'failed', attemptId: owner.attemptId, repairRequired: true, repairSince: now(), host: installHost, failedAt: now(), error: '更新已中断，已确认安装执行链停止，可以修复安装。' }
        await writeStatus(interrupted, { expectedAttemptId: current?.attemptId })
        return { ...interrupted, ...identity }
      }
    }
    // Status must apply the same stale-lock rule as a new install would; otherwise a
    // lock the installer would reclaim keeps the update button disabled forever.
    // A reservation is never adopted when the launched updater dies before its first
    // line of Tavern code; nothing inside it can report that, so say it here.
    const notAdopted = owner?.state === 'reserved' && owner.launcherPid > 1
    // A supervised Android registry can contain live process groups whose leaders
    // have exited. Preserve the lock while process-group verification is pending.
    if (owner && !supervisedAndroid && installationState.reclaimStaleInstallation(dshHome, owner)) {
      if (current?.phase === 'completed' && current.attemptId === owner.attemptId) return { ...current, ...identity }
      if (notAdopted) record('updater.notadopted', { attemptId: owner.attemptId, launcherPid: owner.launcherPid, reservedForMs: now() - (Number(owner.startedAt) || now()) })
      const interrupted = { phase: 'failed', attemptId: owner.attemptId, repairRequired: true, repairSince: now(), host: await host(), failedAt: now(),
        error: notAdopted ? '更新进程启动后没有开始安装就退出了，已解除安装锁。可以重试；仍失败时请从外部终端运行安装命令。'
          : '上次更新已中断（安装进程均已退出或超过 1 小时无进展），已解除安装锁，可以修复安装。' }
      await writeStatus(interrupted, { expectedAttemptId: current?.attemptId })
      return { ...interrupted, ...identity }
    }
    if (owner) {
      const active = current?.attemptId === owner.attemptId ? current : {}
      // Judge “no progress” by the last write the installer reported, not by when the
      // update started: a slow but working install must not be labelled stalled, and a
      // silent one should be.
      const progressAt = Number(owner.progressAt) || Number(active.progressAt) ||
        Number(owner.startedAt) || Date.parse(owner.startedAt) || Number(active.startedAt) || Date.parse(active.startedAt) || now()
      const idleMs = now() - progressAt
      const stale = idleMs >= RUNNING_TIMEOUT_MS || (owner.pid > 0 && !isProcessAlive(owner.pid))
      const blocked = owner.unsafeToRetry || owner.uncertain || (owner.pid > 0 && !isProcessAlive(owner.pid))
      const cancelling = installationState.cancellationRequested(dshHome, owner.attemptId)
      const publishGate = installationState.desktopPublishGate(owner.lockDir)
      const publishing = existsSync(publishGate)
      const awaitingDesktopExit = !blocked && !cancelling && !publishing && existsSync(publishGate + '.ready')
      return { ...active, ...identity, attemptId: owner.attemptId, host: await host(),
        phase: blocked ? 'blocked' : cancelling ? 'cancelling' : 'running',
        startedAt: owner.startedAt, pid: owner.pid, stage: owner.stage || active.stage,
        progressAt: owner.progressAt || active.progressAt,
        cancellable: !!owner.supervised && !blocked && !publishing, stalled: stale,
        ...(awaitingDesktopExit ? { awaitingDesktopExit: true, stage: '新版已准备好，等待桌面退出' } : {}),
        ...(blocked ? { error: '上次安装的执行链尚未确认停止，已阻止重复安装。请先确认旧安装进程全部退出，再恢复安装。' }
          : stale ? { error: `更新已经 ${Math.round(RUNNING_TIMEOUT_MS / 60000)} 分钟没有新进展；尚未确认执行链停止，请勿同时重新安装。` } : {}),
      }
    }
    if (current !== undefined) {
      const checkedAt = now()
      // A verified installation after this record (e.g. a terminal reinstall) supersedes it.
      async function reconcile(after) {
        const receipt = await readInstallationReceipt({ sourceRoot, dshHome, host: await host(), after })
        if (!receipt) return null
        const completed = { phase: 'completed', host: await host(), attemptId: receipt.attemptId, completedAt: receipt.verifiedAt, requiresRestart: await host() === 'desktop' && receipt.verifiedAt >= runtimeStartedAt, reconciled: true }
        return { ...await writeStatus(completed, { expectedAttemptId: current.attemptId }), ...identity }
      }
      if (current.repairRequired) {
        const reconciled = await reconcile(Number(current.repairSince || current.failedAt || current.startedAt || 0))
        if (reconciled) return reconciled
      }
      if (['update-available', 'repair-required', 'up-to-date'].includes(current.phase) && (current.checkPolicy !== UPDATE_CHECK_POLICY || current.checkedForCommit !== identity.currentCommit)) {
        const invalidated = { phase: current.repairRequired ? 'repair-required' : 'idle', host: await host(), ...identity,
          ...(current.repairRequired ? { repairRequired: true, repairSince: current.repairSince || current.failedAt, attemptId: current.attemptId } : {}) }
        await writeStatus(invalidated, { expectedAttemptId: current.attemptId })
        return invalidated
      }
      // Legacy updaters did not register their children. A missing parent PID or
      // an elapsed deadline cannot prove that an orphaned writer is stopped.
      if (BUSY_PHASES.has(current.phase)) {
        // No lock is held, so this record is left over: the lock rule already
        // covers live writers. Without these exits a record whose lock was
        // reclaimed by another installer kept the update button disabled forever.
        const since = Number(current.startedAt) || Date.parse(current.startedAt) || 0
        const reconciled = await reconcile(since)
        if (reconciled) return reconciled
        if (checkedAt - (Number(current.progressAt) || since) > ORPHAN_RECORD_MS) {
          const interrupted = { phase: 'failed', attemptId: current.attemptId, repairRequired: true, repairSince: checkedAt, host: await host(), failedAt: checkedAt, error: '上次更新已中断（超过 1 小时无进展且未持有安装锁），可以修复安装。' }
          await writeStatus(interrupted, { expectedAttemptId: current.attemptId })
          return { ...interrupted, ...identity }
        }
        return { ...current, ...identity, phase: 'blocked', repairRequired: true, cancellable: false,
          error: '旧更新器未记录完整执行链，无法安全确认已停止。请先确认旧安装进程全部退出，再从终端恢复安装；请勿同时启动第二次安装。' }
      }
      if (current.phase === 'installed-restart-required') {
        // Older installers inferred success from copied source files, which
        // does not prove dependency installation or profile setup succeeded.
        const recovered = {
          phase: 'failed', repairRequired: true, host: current.host, failedAt: checkedAt,
          targetCommit: current.targetCommit,
          error: '上次更新未确认安装完成，请重新检查并重试更新。',
        }
        await writeStatus(recovered, { expectedAttemptId: current.attemptId })
        return { ...recovered, ...identity }
      }
      if (current.phase === 'failed') {
        const details = String(current.error || '').includes('安装程序输出编码异常') ? readInstallerFailure(dataRoot, current.attemptId) : ''
        const error = sanitizeUpdateError(details || current.error)
        if (error !== current.error) {
          const readable = { ...current, error }
          await writeStatus(readable, { expectedAttemptId: current.attemptId })
          return { ...readable, ...identity }
        }
      }
      // Android standalone restarts the 3088 service in place after installing, so its
      // restart request must expire the same way Desktop's does; unlike CLI, where the
      // runtime never restarts and the request would describe the build it just loaded.
      if (current.phase === 'completed' && ['desktop', 'next', 'android'].includes(current.host) && current.requiresRestart && Number(current.completedAt) < runtimeStartedAt) {
        return { ...current, ...identity, requiresRestart: false }
      }
      return { ...current, ...identity }
    }
    return { phase: 'idle', host: await host(), ...identity }
  }

  async function isGitCheckout(installHost) {
    return installHost !== 'android' && await stat(path.join(sourceRoot, '.git')).then(() => true, () => false)
  }
  function gitCheckoutReason() {
    return `此酒馆从 Git 仓库运行（${sourceRoot}），应用内更新不会更新它。请在仓库里用 git pull 更新，然后重新启动酒馆。`
  }

  async function withGitCheckout(result) {
    if (await isGitCheckout(result.host)) {
      return { ...result, gitCheckout: true, inAppUpdateBlockedReason: gitCheckoutReason() }
    }
    return result
  }

  async function status() {
    const result = await statusWithIdentity(await localIdentity())
    return withGitCheckout({ ...result, updateSource: resolveUpdateSource() })
  }

  async function setUpdateSource(source) {
    persistUpdateSource(source)
    return await status()
  }

  async function check(checkOptions = {}) {
    const refreshedProxy = refreshSystemProxy()
    if (refreshedProxy?.source) record('proxy', { source: refreshedProxy.source, summary: refreshedProxy.summary ? refreshedProxy.summary.replace(/\/\/.*@/, '//') : undefined, note: describeProxy(refreshedProxy) })
    const identity = await localIdentity(true)
    record('identity', identity)
    const current = await statusWithIdentity(identity)
    const updateSource = resolveUpdateSource(checkOptions?.source)
    if (identity.pluginManaged) return { ...current, updateSource }
    if (BUSY_PHASES.has(current.phase)) {
      throw new Error('更新正在进行，暂时无法重新检查')
    }
    const installHost = await host()
    let version
    try {
      version = await versions(identity, updateSource)
    } catch (error) {
      const failed = {
        phase: 'check-failed', host: installHost, checkedAt: now(),
        ...(current.repairRequired ? { repairRequired: true, repairSince: current.repairSince || current.failedAt, attemptId: current.attemptId } : {}),
        currentVersion: current.currentVersion, currentCommit: current.currentCommit,
        error: `无法检查更新：${sanitizeUpdateError(error?.message || error)}`,
        updateSource,
      }
      return withGitCheckout(await writeStatus(failed, { expectedAttemptId: current.attemptId }))
    }
    const checked = {
      checkPolicy: UPDATE_CHECK_POLICY,
      checkedForCommit: identity.currentCommit,
      phase: version.updateAvailable ? 'update-available' : current.repairRequired ? 'repair-required' : 'up-to-date',
      ...(current.repairRequired ? { repairRequired: true, repairSince: current.repairSince || current.failedAt, attemptId: current.attemptId } : {}),
      host: installHost, checkedAt: now(),
      currentVersion: version.currentVersion, latestVersion: version.latestVersion,
      currentCommit: version.currentCommit, latestCommit: version.latestCommit,
      ...(version.latestReleaseSequence ? { latestReleaseSequence: version.latestReleaseSequence } : {}),
      checkSource: version.checkSource, checkWarning: version.checkWarning,
      updateSource,
    }
    return withGitCheckout(await writeStatus(checked, { expectedAttemptId: current.attemptId }))
  }

  async function start(startOptions = {}) {
    const refreshedProxy = refreshSystemProxy()
    if (refreshedProxy?.source) record('proxy', { source: refreshedProxy.source, summary: refreshedProxy.summary ? refreshedProxy.summary.replace(/\/\/.*@/, '//') : undefined, note: describeProxy(refreshedProxy) })
    const currentIdentity = await localIdentity()
    if (currentIdentity.pluginManaged) {
      throw new Error('请返回日常 Profile，通过酒馆启动器更新。')
    }
    const installHost = await host()
    if (installHost === 'next') throw new Error('请打开当前酒馆的「设置 → 酒馆启动器」进行更新。')
    // 安卓安装包由启动页统一负责增量与整包更新；酒馆内置更新器只做检查，不直接执行更新。
    if ((options.updateChannel ?? process.env.DSH_TAVERN_UPDATE_CHANNEL) === 'apk') {
      throw new Error('安卓版请在启动页更新：按返回键回到启动页后，点「检查更新」即可更新，存档和设置会保留。')
    }
    // A Git checkout is the developer's: the updater would install a separate copy (or replace this one
    // and drop its .git), never update what is running. Checking for updates still works.
    // Android is the exception: android/setup.sh installs a Git checkout and android/update.sh fast-forwards it.
    if (installHost !== 'android' && await stat(path.join(sourceRoot, '.git')).then(() => true, () => false)) {
      throw new Error(`此酒馆从 Git 仓库运行（${sourceRoot}），应用内更新不会更新它。请在仓库里用 git pull 更新，然后重新启动酒馆。`)
    }
    const identity = await localIdentity(true)
    record('identity', identity)
    const current = await statusWithIdentity(identity)
    if (BUSY_PHASES.has(current.phase)) {
      throw new Error('更新正在进行，请勿重复启动')
    }
    let version
    const reuseCheck = ['update-available', 'repair-required'].includes(current.phase)
      && current.host === installHost
      && current.checkPolicy === UPDATE_CHECK_POLICY
      && current.checkedForCommit === identity.currentCommit
      && /^[0-9a-f]{40}$/i.test(String(current.latestCommit || ''))
    const updateSource = resolveUpdateSource(startOptions?.source)
    if (reuseCheck) {
      // Install the exact build shown beside the confirmation. Its age does not
      // weaken the identity check; a changed local commit still revalidates.
      version = {
        currentVersion: identity.currentVersion,
        latestVersion: String(current.latestVersion || 'unknown'),
        currentCommit: identity.currentCommit,
        latestCommit: current.latestCommit,
        ...(Number.isSafeInteger(Number(current.latestReleaseSequence)) && Number(current.latestReleaseSequence) > 0 ? { latestReleaseSequence: Number(current.latestReleaseSequence) } : {}),
        updateAvailable: current.phase === 'update-available',
        checkSource: current.checkSource,
        checkWarning: current.checkWarning,
      }
      record('check.reused', { checkedAt: current.checkedAt, latestCommit: current.latestCommit })
    } else {
      try {
        version = await versions(identity, updateSource)
      } catch (error) {
        const failed = { phase: 'failed', ...(current.repairRequired ? { repairRequired: true, repairSince: current.repairSince || current.failedAt, attemptId: current.attemptId } : {}), host: installHost, failedAt: now(), error: `无法检查最新版，尚未开始下载：${sanitizeUpdateError(error?.message || error)}`, updateSource }
        await writeStatus(failed, { expectedAttemptId: current.attemptId })
        throw new Error(failed.error)
      }
    }
    const desktopPids = installHost === 'desktop' ? (options.nativeDesktopPids ??
      (process.versions.electron && typeof process.send === 'function' && process.ppid > 1
        ? [process.pid, process.ppid] : [])) : []
    const residual = platform === 'win32' && desktopPids.length === 2 && (version.updateAvailable || current.repairRequired)
      ? await (options.findStandaloneDesktopService || findStandaloneDesktopService)({ dshHome, sourceRoot, executable: execPath })
      : null
    // A fresh network check can take long enough for a terminal install to change
    // the running build. Keep the old second identity check only on that path.
    const refreshed = await statusWithIdentity(reuseCheck ? identity : await localIdentity(true))
    if (BUSY_PHASES.has(refreshed.phase)) throw new Error('更新正在进行，请勿重复启动')
    if (refreshed.attemptId !== current.attemptId || refreshed.currentCommit !== identity.currentCommit) return refreshed
    if (!version.updateAvailable && !current.repairRequired) {
      const upToDate = {
        phase: 'up-to-date', host: installHost, checkedAt: now(),
        currentVersion: version.currentVersion, latestVersion: version.latestVersion,
        currentCommit: version.currentCommit, latestCommit: version.latestCommit,
        checkSource: version.checkSource, checkWarning: version.checkWarning,
      }
      return await writeStatus(upToDate, { expectedAttemptId: current.attemptId })
    }
    // Keep the existing update/repair state for a retry; we have not started an installer.
    if (residual && !desktopPids.includes(residual.pid)) {
      throw Object.assign(new Error(`独立酒馆后台（PID ${residual.pid}）仍在运行。请保存并等正在进行的请求结束，再在系统 PowerShell 运行 dsh-tavern stop --host desktop，然后重试更新。如果命令不可用，可以重启 Windows，再直接打开原生酒馆更新。`), { code: 'DSH_TAVERN_STANDALONE_RUNNING' })
    }
    const attemptId = randomUUID()
    const lease = installationState.acquireInstallation({ dshHome, sourceRoot, statusFile: path.join(dataRoot, STATUS_FILE), attemptId, pid: 0, state: 'reserved' })
    const reservationGeneration = lease.owner.generation
    const running = {
      phase: 'running', attemptId, host: installHost, startedAt: now(), cancellable: false,
      ...(version.currentVersion === 'unknown' ? {} : {
        currentVersion: version.currentVersion, latestVersion: version.latestVersion,
        currentCommit: version.currentCommit, latestCommit: version.latestCommit,
        checkSource: version.checkSource, checkWarning: version.checkWarning,
      }),
    }
    try {
      const manifestToPin = installHost !== 'android' ? loadCheckedManifest(version.latestCommit) : null
      if (manifestToPin) {
        lease.withOwnership(() => writeFileSync(path.join(lease.lockDir, 'runtime-manifest.json'), JSON.stringify(manifestToPin), { flag: 'wx', mode: 0o600 }))
      }
      await writeStatus(running, { attemptId })
    } catch (error) {
      // No launch has been attempted; release this exact reservation even when
      // status persistence fails, rather than leaving an unadoptable pid:0 lock.
      lease.release()
      throw error
    }
    const statusFile = path.join(dataRoot, STATUS_FILE)
    const updaterArgs = [
      path.join(sourceRoot, 'bin', 'dsh-tavern.mjs'),
      'update',
      '--host', installHost,
      '--status-file', statusFile,
      '--attempt-id', attemptId,
      '--delay=800',
      ...(desktopPids.length === 2 ? ['--desktop-pids', desktopPids.join(',')] : []),
      ...(version.latestCommit ? ['--target-commit', version.latestCommit] : []),
      ...(updateSource !== 'auto' ? ['--source', updateSource] : []),
    ]
    const args = platform === 'win32'
      ? [path.join(sourceRoot, 'bin', 'dsh-tavern-update-helper.mjs'), execPath, ...updaterArgs]
      : updaterArgs
    // Plugin-side update checks may already have translated the system proxy.
    // The updater applies its own download proxy; do not promote these temporary
    // values to user-supplied settings that its restarted service would inherit.
    const launchEnvironment = withoutAppliedSystemProxy()
    for (const key of Object.keys(launchEnvironment)) {
      if (/^DSH_TAVERN_INSTALL_/i.test(key) || key === 'DSH_TAVERN_UPDATE_ATTEMPT') delete launchEnvironment[key]
    }
    let launchObserved = false
    try {
      const child = spawnProcess(execPath, args, {
        // Never start the update chain inside the app it replaces: on Windows a process
        // whose working directory is in there makes the final directory swap fail (EBUSY).
        cwd: dshHome,
        detached: true,
        windowsHide: true,
        stdio: platform === 'win32' ? ['ignore', 'pipe', 'pipe'] : 'ignore',
        env: process.versions.electron
          ? {
              ...launchEnvironment, DSH_HOME: dshHome, ...(installHost === 'cli' ? { DSH_TAVERN_CLI_HOME: dshHome } : {}),
              ...(hostDependencyAnchor ? { DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: hostDependencyAnchor } : {}),
              ...(version.latestReleaseSequence ? { DSH_TAVERN_MIN_RELEASE_SEQUENCE: String(version.latestReleaseSequence) } : {}),
              DSH_TAVERN_UPDATE_SOURCE: updateSource,
              ELECTRON_RUN_AS_NODE: '1',
            }
          : {
              ...launchEnvironment, DSH_HOME: dshHome, ...(installHost === 'cli' ? { DSH_TAVERN_CLI_HOME: dshHome } : {}),
              ...(hostDependencyAnchor ? { DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: hostDependencyAnchor } : {}),
              ...(version.latestReleaseSequence ? { DSH_TAVERN_MIN_RELEASE_SEQUENCE: String(version.latestReleaseSequence) } : {}),
              DSH_TAVERN_UPDATE_SOURCE: updateSource,
            },
      })
      let launcherPid = Number(child.pid)
      if (typeof child.once === 'function') {
        await new Promise(function (resolve, reject) {
          child.once('spawn', () => { launchObserved = true })
          if (platform === 'win32') {
            let launchError = '', launchOutput = ''
            child.stdout?.on('data', chunk => { launchOutput = (launchOutput + chunk.toString('utf8')).slice(-200) })
            child.stderr?.on('data', chunk => { launchError = (launchError + chunk.toString('utf8')).slice(-6000) })
            child.once('close', code => {
              // The helper prints the WMI-created updater's PID.
              launcherPid = Number(launchOutput.trim())
              code === 0 ? resolve() : reject(new Error(sanitizeUpdateError(launchError.trim() || `Windows 更新器启动失败（退出码 ${code}）`)))
            })
          } else child.once('spawn', resolve)
          child.once('error', reject)
        })
      }
      launchObserved = true
      child.unref()
      const childPid = Number(child.pid)
      // On Windows this PID belongs to the short-lived WMI launch helper.
      // The real updater writes its own PID before beginning the delayed update.
      if (platform !== 'win32' && Number.isInteger(childPid) && childPid > 0) {
        running.pid = childPid
        await writeStatus(value => ({ ...value, pid: childPid }), { attemptId, expectedAttemptId: attemptId, onlyIf: value => value?.phase === 'running' && !value?.supervisorReady })
      }
      // An updater that dies before adopting the reservation otherwise leaves a pid:0
      // lock that only the 1-hour idle limit clears; with its PID, status reclaims it.
      record('updater.launched', { launcherPid, execPath, electronNode: Boolean(process.versions.electron) })
      if (Number.isSafeInteger(launcherPid) && launcherPid > 1) {
        // Already adopted, or the lock is momentarily busy: the idle limit still applies.
        try { lease.update({ launcherPid }) } catch {}
      }
    } catch (error) {
      if (!launchObserved) {
        const failed = { ...running, phase: 'failed', error: String(error?.message || error) }
        await writeStatus(failed, { attemptId, expectedAttemptId: attemptId })
        lease.release()
        throw error
      }
      // WMI may have created the updater even when its helper lost the reply.
      // Keep the reservation fenced on ambiguous launch failures.
      const blocked = { ...running, phase: 'blocked', error: String(error?.message || error), repairRequired: true, repairSince: now() }
      const owner = installationState.readInstallation(dshHome)
      if (owner?.attemptId !== attemptId || owner.generation !== reservationGeneration) return await status()
      lease.update({ unsafeToRetry: true, state: 'blocked' })
      await writeStatus(blocked, { attemptId, expectedAttemptId: attemptId })
      throw error
    }
    return await status()
  }

  async function inspectOffline(archivePath) {
    if (!archivePath || typeof archivePath !== 'string') throw new Error('缺少离线安装包文件路径')
    const info = await inspectOfflineArchive(archivePath)
    const identity = await localIdentity(true)
    const installHost = await host()
    let relation = 'unknown'
    if (identity.currentCommit && identity.currentCommit.toLowerCase() === info.revision.toLowerCase()) {
      relation = 'reinstall'
    } else if (info.releaseSequence && identity.currentReleaseSequence) {
      relation = info.releaseSequence > identity.currentReleaseSequence ? 'upgrade'
        : info.releaseSequence < identity.currentReleaseSequence ? 'downgrade' : 'reinstall'
    } else if (identity.currentVersion && identity.currentVersion !== 'unknown') {
      const cmp = compareVersions(info.version, identity.currentVersion)
      relation = cmp > 0 ? 'upgrade' : cmp < 0 ? 'downgrade' : 'reinstall'
    }
    let compatible = true
    let compatibilityReason = ''
    if (info.compatibility) {
      const policy = info.compatibility
      const nodeVersion = String(options.nodeVersion || process.versions.node || '').replace(/^v/, '')
      if (installHost === 'cli') {
        const minNode = String(policy.minNodeVersion || '')
        if (minNode && nodeVersion && compareDshVersions(nodeVersion, minNode) < 0) {
          compatible = false
          compatibilityReason = `该版本需要 Node.js ${minNode} 或更高版本，当前为 Node.js ${nodeVersion}。`
        }
      } else {
        const currentDshVersion = String(options.currentDshVersion ?? readHostCompatibility().version ?? '')
        if (currentDshVersion) {
          const classified = classifyDshVersion(currentDshVersion, policy)
          if (classified.status !== 'allowed') {
            compatible = false
            compatibilityReason = `${classified.reason}。该离线包支持的 DSH 版本：${dshRangeLabel(policy)}。`
          }
        }
        const minNode = String(policy.minNodeVersion || '')
        if (compatible && minNode && nodeVersion && compareDshVersions(nodeVersion, minNode) < 0) {
          compatible = false
          compatibilityReason = `该版本需要 Node.js ${minNode} 或更高版本，当前宿主为 Node.js ${nodeVersion}。`
        }
      }
    }
    const gitCheckout = await isGitCheckout(installHost)
    if (compatible && gitCheckout) {
      compatible = false
      compatibilityReason = gitCheckoutReason()
    }
    const currentFp = appDependencyFingerprint(sourceRoot)
    const nextFp = appDependencyFingerprintFromEntries(info.entries)
    const depsChanged = !(currentFp && nextFp && currentFp === nextFp)
    return {
      version: info.version,
      revision: info.revision,
      releaseSequence: info.releaseSequence,
      fileCount: info.fileCount,
      currentVersion: identity.currentVersion,
      currentCommit: identity.currentCommit,
      relation,
      compatible,
      compatibilityReason,
      ...(gitCheckout ? { gitCheckout: true } : {}),
      depsChanged,
      host: installHost,
    }
  }

  async function startOffline(archivePath, { cleanupArchive = true } = {}) {
    const currentIdentity = await localIdentity()
    if (currentIdentity.pluginManaged) {
      throw new Error('请返回日常 Profile，通过酒馆启动器更新。')
    }
    const installHost = await host()
    if (installHost === 'next') throw new Error('请打开当前酒馆的「设置 → 酒馆启动器」导入离线包更新。')
    if ((options.updateChannel ?? process.env.DSH_TAVERN_UPDATE_CHANNEL) === 'apk') {
      throw new Error('安卓 APK 版请在启动页更新。')
    }
    if (await isGitCheckout(installHost)) {
      throw new Error(gitCheckoutReason())
    }
    const identity = await localIdentity(true)
    record('identity', identity)
    const current = await statusWithIdentity(identity)
    if (BUSY_PHASES.has(current.phase)) {
      throw new Error('更新正在进行，请勿重复启动')
    }
    const inspected = await inspectOffline(archivePath)
    if (!inspected.compatible) {
      throw new Error(inspected.compatibilityReason || '当前宿主版本与该离线安装包不兼容，已停止升级。')
    }
    const desktopPids = installHost === 'desktop' ? (options.nativeDesktopPids ??
      (process.versions.electron && typeof process.send === 'function' && process.ppid > 1
        ? [process.pid, process.ppid] : [])) : []
    const residual = platform === 'win32' && desktopPids.length === 2
      ? await (options.findStandaloneDesktopService || findStandaloneDesktopService)({ dshHome, sourceRoot, executable: execPath })
      : null
    if (residual && !desktopPids.includes(residual.pid)) {
      throw Object.assign(new Error(`独立酒馆后台（PID ${residual.pid}）仍在运行。请保存并等正在进行的请求结束，再在系统 PowerShell 运行 dsh-tavern stop --host desktop，然后重试更新。如果命令不可用，可以重启 Windows，再直接打开原生酒馆更新。`), { code: 'DSH_TAVERN_STANDALONE_RUNNING' })
    }
    const attemptId = randomUUID()
    const lease = installationState.acquireInstallation({ dshHome, sourceRoot, statusFile: path.join(dataRoot, STATUS_FILE), attemptId, pid: 0, state: 'reserved' })
    const reservationGeneration = lease.owner.generation
    const running = {
      phase: 'running', attemptId, host: installHost, startedAt: now(), cancellable: false,
      currentVersion: identity.currentVersion, latestVersion: inspected.version,
      currentCommit: identity.currentCommit, latestCommit: inspected.revision,
      checkSource: 'offline-archive',
    }
    try {
      await writeStatus(running, { attemptId })
    } catch (error) {
      lease.release()
      throw error
    }
    const statusFile = path.join(dataRoot, STATUS_FILE)
    const updaterArgs = [
      path.join(sourceRoot, 'bin', 'dsh-tavern.mjs'),
      'update',
      '--host', installHost,
      '--status-file', statusFile,
      '--attempt-id', attemptId,
      '--delay=800',
      '--offline-archive', path.resolve(archivePath),
      ...(cleanupArchive ? ['--cleanup-offline-archive'] : []),
      ...(desktopPids.length === 2 ? ['--desktop-pids', desktopPids.join(',')] : []),
      ...(inspected.revision ? ['--target-commit', inspected.revision] : []),
    ]
    const args = platform === 'win32'
      ? [path.join(sourceRoot, 'bin', 'dsh-tavern-update-helper.mjs'), execPath, ...updaterArgs]
      : updaterArgs
    const launchEnvironment = withoutAppliedSystemProxy()
    for (const key of Object.keys(launchEnvironment)) {
      if (/^DSH_TAVERN_INSTALL_/i.test(key) || key === 'DSH_TAVERN_UPDATE_ATTEMPT') delete launchEnvironment[key]
    }
    let launchObserved = false
    try {
      const child = spawnProcess(execPath, args, {
        cwd: dshHome,
        detached: true,
        windowsHide: true,
        stdio: platform === 'win32' ? ['ignore', 'pipe', 'pipe'] : 'ignore',
        env: process.versions.electron
          ? {
              ...launchEnvironment, DSH_HOME: dshHome, ...(installHost === 'cli' ? { DSH_TAVERN_CLI_HOME: dshHome } : {}),
              ...(hostDependencyAnchor ? { DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: hostDependencyAnchor } : {}),
              ELECTRON_RUN_AS_NODE: '1',
            }
          : {
              ...launchEnvironment, DSH_HOME: dshHome, ...(installHost === 'cli' ? { DSH_TAVERN_CLI_HOME: dshHome } : {}),
              ...(hostDependencyAnchor ? { DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: hostDependencyAnchor } : {}),
            },
      })
      let launcherPid = Number(child.pid)
      if (typeof child.once === 'function') {
        await new Promise(function (resolve, reject) {
          child.once('spawn', () => { launchObserved = true })
          if (platform === 'win32') {
            let launchError = '', launchOutput = ''
            child.stdout?.on('data', chunk => { launchOutput = (launchOutput + chunk.toString('utf8')).slice(-200) })
            child.stderr?.on('data', chunk => { launchError = (launchError + chunk.toString('utf8')).slice(-6000) })
            child.once('close', code => {
              launcherPid = Number(launchOutput.trim())
              code === 0 ? resolve() : reject(new Error(sanitizeUpdateError(launchError.trim() || `Windows 更新器启动失败（退出码 ${code}）`)))
            })
          } else child.once('spawn', resolve)
          child.once('error', reject)
        })
      }
      launchObserved = true
      child.unref()
      const childPid = Number(child.pid)
      if (platform !== 'win32' && Number.isInteger(childPid) && childPid > 0) {
        running.pid = childPid
        await writeStatus(value => ({ ...value, pid: childPid }), { attemptId, expectedAttemptId: attemptId, onlyIf: value => value?.phase === 'running' && !value?.supervisorReady })
      }
      record('updater.launched', { launcherPid, execPath, electronNode: Boolean(process.versions.electron), offline: true })
      if (Number.isSafeInteger(launcherPid) && launcherPid > 1) {
        try { lease.update({ launcherPid }) } catch {}
      }
    } catch (error) {
      if (!launchObserved) {
        const failed = { ...running, phase: 'failed', error: String(error?.message || error) }
        await writeStatus(failed, { attemptId, expectedAttemptId: attemptId })
        lease.release()
        throw error
      }
      const blocked = { ...running, phase: 'blocked', error: String(error?.message || error), repairRequired: true, repairSince: now() }
      const owner = installationState.readInstallation(dshHome)
      if (owner?.attemptId !== attemptId || owner.generation !== reservationGeneration) return await status()
      lease.update({ unsafeToRetry: true, state: 'blocked' })
      await writeStatus(blocked, { attemptId, expectedAttemptId: attemptId })
      throw error
    }
    return await status()
  }

  async function cancel() {
    if ((await localIdentity()).pluginManaged) throw new Error('请通过 DSH NEXT 插件管理取消更新。')
    const current = await status()
    if (!current.cancellable || !['running', 'cancelling'].includes(current.phase)) throw new Error('当前安装无法安全自动中止，请查看更新状态')
    installationState.requestCancellation(dshHome, current.attemptId)
    return { ...current, phase: 'cancelling' }
  }

  // Reserve the operation before its first await. Two simultaneous clicks can
  // otherwise both read idle before either persists its running status.
  let actionInFlight = false
  function traced(action, operation) {
    return async (...args) => {
      if (actionInFlight) throw new Error('检查或更新正在进行，请稍后重试')
      actionInFlight = true
      try {
        return await diagnosticContext.run(randomUUID(), () => stage(action, async () => {
          record('environment', { platform, arch: process.arch, nodeVersion: process.version, host: await host() })
          return operation(...args)
        }))
      } finally { actionInFlight = false }
    }
  }
  return {
    check: traced('check', check),
    start: traced('start', start),
    setUpdateSource,
    inspectOffline,
    startOffline: traced('startOffline', startOffline),
    cancel: traced('cancel', cancel),
    status,
    diagnostics: () => readUpdateDiagnostics(dataRoot),
  }
}
